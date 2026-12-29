"""Moat: does the company keep earning returns that rivals can't compete away?

Everything comes from SEC filings (annual_history, business_facts) and runs for every company
at once (score_all), so each one is ranked against all others and its industry.

Moat Size: a weighted average of 14 signals, each ranked against every company. The signals
and weights come from research/moat (backtest over ~6,000 companies, 2012-2021): a moat shows
up as returns above the industry that last, so every signal was tested on whether it predicted
a company's returns over the following five years. Beyond today's returns, what helped most:
a large share of its industry's sales, steady margins, a long record of good returns, brand
spending, and gross or operating margins above the industry.

Moat Sources (each verdict: 0 none, 1 some, 2 strong, None = no data):
  pricing    can it charge more than rivals?   gross margin above the industry, brand spending
  cost       can it make it cheaper?           operating margin edge beyond the gross margin
  lockin     how hard is it to leave?          sales signed or paid ahead, sales that rarely fall
  scale      does size help?                   share of the industry's sales, margins rising with size
Network effects and counter-positioning need the 10-K text (research/moat/AI_PLAN.md).

Moat Direction: what changed over the last 3 years against the 3 before: returns, gross
margin and share of sales, each against the industry. Descriptive, not a forecast.

Pure Python: production has no numpy.
"""
import bisect
import datetime
import math
import re
import statistics

import customer_split
from phase_score import FINANCIAL_RE

GOOD = 0.10   # a return most investors would call good (above a typical cost of money)

# signal: (weight, higher is better). Fitted in research/moat/model.py; see research/moat/fit.json
WEIGHTS = {
    "ret_gap": (0.41, 1), "above": (0.07, 1), "gm_gap": (0.13, 1), "adv": (0.02, 1),
    "cost_gap": (0.11, 1), "defrev": (0.04, 1), "rev_down": (0.01, -1), "om_dd": (0.04, -1),
    "share": (0.06, 1), "lev": (0.04, 1), "n_years": (0.07, 1),
}
# Moat Size cut-offs on the 0-10 score, and what each level means
LEVELS = [(7.5, "Wide", "A strong, lasting edge: returns well above its industry that have held up for years."),
          (6.5, "Narrow", "A real edge, but smaller or less proven."),
          (5, "Thin", "Some advantage, but little that keeps rivals or customers out."),
          (0, "None", "Nothing in the numbers shows an edge rivals can't compete away.")]
# Backtest of these rules on 22,700 company-years, 2012-2021 (research/moat/model.py):
# median return on capital over the following 5 years, and share of those years at 10% or more
PROOF = {"period": "2012 to 2021", "measure": "Return on capital",
         "levels": [{"level": "Wide", "fut_ret": 0.226, "above": 0.855},
                    {"level": "Narrow", "fut_ret": 0.126, "above": 0.613},
                    {"level": "Thin", "fut_ret": 0.088, "above": 0.405},
                    {"level": "None", "fut_ret": 0.037, "above": 0.210}],
         "note": "Tested on about 5,000 US-listed companies, scoring each one with only the filings it had at the time."}
VERDICT = ["None", "Some", "Strong"]


def _tax_rate(r):
    t, ni = r.get("income_tax"), r.get("net_income")
    if t is None or ni is None or ni + t <= 0:
        return 0.21
    return min(max(t / (ni + t), 0.0), 0.35)


def _capital(r):
    """Money tied up in the business: assets less spare cash and the bills it owes suppliers."""
    ta, cl = r.get("total_assets"), r.get("current_liabilities")
    if ta is None or cl is None:
        return None
    return ta - (r.get("cash") or 0) - cl


def _avg(a, b):
    return (a + b) / 2 if a is not None and b is not None else a


def _margin(r, key):
    v, rev = r.get(key), r.get("revenue")
    return v / rev if v is not None and rev and rev > 0 else None


def _clip(v, lo, hi):
    return v if v is not None and lo <= v <= hi else None


def is_financial(sector, industry):
    return sector == "Financial" and bool(FINANCIAL_RE.search(industry or ""))


def _clean(hist):
    """One row per fiscal year (the latest period), oldest first, with revenue or profit."""
    by = {}
    for r in sorted(hist, key=lambda r: r["period_end"]):
        if r.get("fiscal_year") is not None:
            by[r["fiscal_year"]] = r
    return [by[k] for k in sorted(by) if by[k].get("revenue") is not None or by[k].get("net_income") is not None]


def series(hist, financial=False):
    out = []
    for i, r in enumerate(hist):
        prev = hist[i - 1] if i and 300 <= (r["period_end"] - hist[i - 1]["period_end"]).days <= 430 else None
        ret = None
        if financial:
            eq = _avg(r.get("equity"), prev.get("equity") if prev else None)
            if eq and eq > 0 and r.get("net_income") is not None:
                ret = r["net_income"] / eq
        else:
            # after-tax operating profit; companies without an operating line (e.g. Eli Lilly) use net income
            op = r.get("operating_income")
            nopat = op * (1 - _tax_rate(r)) if op is not None else r.get("net_income")
            ic = _avg(_capital(r), _capital(prev) if prev else None)
            if nopat is not None and ic and ic > 0:
                ret = nopat / ic
        g = None
        if prev and prev.get("revenue") and r.get("revenue") and prev["revenue"] > 0:
            g = r["revenue"] / prev["revenue"] - 1
        rev = r.get("revenue") if r.get("revenue") and r["revenue"] > 0 else None
        out.append({"fy": r["fiscal_year"], "ret": _clip(ret, -2, 3), "growth": _clip(g, -1, 5),
                    "gm": _clip(_margin(r, "gross_profit"), -2, 1),
                    "om": _clip(_margin(r, "net_income" if financial or r.get("operating_income") is None
                                        else "operating_income"), -3, 1),
                    "rev": rev, "sga": _clip(_margin(r, "sga"), 0, 3), "adv": _clip(_margin(r, "advertising"), 0, 1),
                    "defrev": _clip(_margin(r, "deferred_revenue"), 0, 5)})
    return out


def _drawdown(vals):
    """Biggest fall from an earlier high."""
    peak, worst = vals[0], 0.0
    for v in vals:
        peak = max(peak, v)
        worst = max(worst, peak - v)
    return worst


def _mean(v):
    v = [x for x in v if x is not None]
    return sum(v) / len(v) if v else None


def _same_money(series, revenue):
    """Whether the yearly sales are in the same currency as the filing's own total. Some filings add a dollar
    column to figures in pesos or rupees: the filing reads as dollars while the yearly sales are not."""
    past = [x["rev"] for x in series if x["rev"] and x["rev"] > 0]
    return not past or not revenue or revenue <= 0 or any(1 / 3 <= r / revenue <= 3 for r in past)


def in_dollars(st, m):
    """Only these companies' sales can be added up, ranked and shown as a share of the industry."""
    return (m or {}).get("currency") == "USD" and st.get("same_money", True)


def stats(hist, financial, facts=None):
    """Per-company yearly figures, before comparing with the industry."""
    hist = _clean(hist)
    if not hist or not any(r.get("equity" if financial else "total_assets") is not None for r in hist):
        return None   # balances not loaded yet (filled by the financials job)
    s = series(hist, financial)[-11:]
    facts = facts or {}
    ahead = None
    if facts.get("revenue") and facts["revenue"] > 0:
        a = max(facts.get("rpo") or 0, facts.get("deferred_revenue") or 0)
        ahead = a / facts["revenue"] if a else None
    top = customer_split.largest(facts.get("customers"))
    return {"fy": hist[-1]["fiscal_year"], "financial": financial, "series": s,
            "rets": [x["ret"] for x in s if x["ret"] is not None],
            "revenue": hist[-1].get("revenue"), "ahead": ahead, "same_money": _same_money(s, facts.get("revenue")),
            "top_customer": top if top and top[0] >= 0.10 else None}


def industry_context(all_stats, meta):
    """Per industry (and per sector, as a fallback): medians by year, and sales totals by year. A company that
    hasn't reported the newest years yet counts in their totals with its latest sales: without it, the first to
    report a year would look like most of the industry."""
    recent = datetime.date.today().year - 2
    groups = {}
    for cik, st in all_stats.items():
        m = meta.get(cik) or {}
        if st and st["fy"] >= recent:
            if m.get("industry"):
                groups.setdefault(m["industry"], []).append((cik, st))
            if m.get("sector"):
                groups.setdefault("sector:" + m["sector"], []).append((cik, st))
    ctx = {}
    for ind, members in groups.items():
        by, newest = {}, max(st["series"][-1]["fy"] for _, st in members)
        for cik, st in members:
            usd = in_dollars(st, meta.get(cik))
            for x in st["series"]:
                y = by.setdefault(x["fy"], {"ret": [], "gm": [], "om": [], "sga": [], "rev": 0.0, "n": 0})
                for k in ("ret", "gm", "om", "sga"):
                    if x[k] is not None:
                        y[k].append(x[k])
                if usd and x["rev"]:
                    y["rev"] += x["rev"]
                    y["n"] += 1
            last = next((x for x in reversed(st["series"]) if x["rev"]), None) if usd else None
            for fy in range(last["fy"] + 1, newest + 1) if last else ():
                y = by.setdefault(fy, {"ret": [], "gm": [], "om": [], "sga": [], "rev": 0.0, "n": 0})
                y["rev"] += last["rev"]
                y["n"] += 1
        med = {fy: {k: statistics.median(v[k]) if len(v[k]) >= 5 else None for k in ("ret", "gm", "om", "sga")}
               for fy, v in by.items()}
        usd = sorted(((st["revenue"], cik) for cik, st in members
                      if st.get("revenue") and in_dollars(st, meta.get(cik))), reverse=True)
        ahead = [st["ahead"] for _, st in members if st.get("ahead")]   # only companies that report it
        grew = [g for g in (_grew(_n_growth(st["series"])) for _, st in members) if g is not None]
        ctx[ind] = {"med": med, "rev": {fy: v["rev"] for fy, v in by.items() if v["n"] >= 5},
                    "n": {fy: v["n"] for fy, v in by.items() if v["n"] >= 5},
                    "ahead": statistics.median(ahead) if len(ahead) >= 5 else None,
                    "grew": statistics.median(grew) if len(grew) >= 5 else None,
                    "top": usd[:6], "rank": {cik: i + 1 for i, (_, cik) in enumerate(usd)}, "count": len(usd), "size": len(members),
                    "ret_by_year": {fy: m["ret"] for fy, m in med.items() if m["ret"] is not None}}
    return ctx


def pick_context(ctxs, industry, sector, nice_industry=None):
    """The industry when it has enough companies to compare with, else the whole sector."""
    c = ctxs.get(industry)
    if c and c["size"] >= 8:
        return c, nice_industry or industry
    s = ctxs.get("sector:" + (sector or ""))
    if s and s["size"] >= 8:
        return s, f"the {sector} sector"
    return c, nice_industry or industry


def signals(st, ctx, usd=True):
    """The 14 Moat Size signals at the latest year, from that year and earlier only."""
    s, ctx = st["series"], ctx or {}
    med, tot = ctx.get("med") or {}, ctx.get("rev") or {}
    t = s[-1]["fy"]
    last = lambda k: [x for x in s if x["fy"] > t - k]
    gap = lambda rows, k: _mean([x[k] - med[x["fy"]][k] for x in rows
                                 if x[k] is not None and (med.get(x["fy"]) or {}).get(k) is not None])
    l5, l3 = last(5), last(3)
    rets10 = [x["ret"] for x in last(10) if x["ret"] is not None]
    r5 = [x["ret"] for x in l5 if x["ret"] is not None]
    om = [x["om"] for x in last(10) if x["om"] is not None]
    share = lambda x: x["rev"] / tot[x["fy"]] if usd and x["rev"] and tot.get(x["fy"]) else None
    sh = share(s[-1])
    prev = [x for x in s if t - 6 < x["fy"] <= t - 3]
    lev = None
    pr = [(x["om"], math.log(x["rev"])) for x in last(10) if x["om"] is not None and x["rev"]]
    if len(pr) >= 5:
        try:
            lev = statistics.correlation([a for a, _ in pr], [b for _, b in pr])
        except statistics.StatisticsError:
            lev = None
    gm_gap, om_gap = gap(l3, "gm"), gap(l3, "om")
    growth = [x["growth"] for x in last(10) if x["growth"] is not None]
    return {
        "ret_gap": gap(l5, "ret"), "ret_med": statistics.median(r5) if r5 else None,
        "above": sum(r >= GOOD for r in rets10) / len(rets10) if rets10 else None,
        "ret_min": min(r5) if r5 else None,
        "gm_gap": gm_gap, "om_gap": om_gap, "cost_gap": om_gap - gm_gap if None not in (om_gap, gm_gap) else None,
        "sga_gap": gap(l3, "sga"), "adv": _mean([x["adv"] for x in l3]), "defrev": _mean([x["defrev"] for x in l3]),
        "rev_down": sum(g < 0 for g in growth) / len(growth) if growth else None,
        "om_dd": _drawdown(om) if len(om) >= 3 else None,
        "share": sh, "lev": lev,
        "d_share": sh - share(prev[-1]) if sh is not None and prev and share(prev[-1]) is not None else None,
        "n_years": len(rets10),
    }


def _rank(ref, v):
    """Share of companies at or below v (ties count half)."""
    if not ref:
        return None
    lo, hi = bisect.bisect_left(ref, v), bisect.bisect_right(ref, v)
    return (lo + hi) / 2 / len(ref)


def size_score(sig, ref):
    """0-10: weighted average of the signal ranks the company has."""
    num = den = 0.0
    for k, (w, sign) in WEIGHTS.items():
        v = sig.get(k)
        if v is None or not ref.get(k):
            continue
        p = _rank(ref[k], v)
        num += w * (p if sign > 0 else 1 - p)
        den += w
    return round(num / den * 10, 1) if den >= 0.5 else None


# ── Words ─────────────────────────────────────────────────────────────────────
def _p(v):
    if v is None:
        return "n/a"
    s = f"{v * 100:.1f}%" if abs(v) < 0.1 else f"{round(v * 100)}%"
    return s.replace("-", "−")


def _pts(v, word="pts"):
    n = round(v * 100)
    return f"{'+' if n > 0 else ''}{n} {word}".replace("-", "−")


def _months(x):
    m = round(x * 12)
    return "under a month" if m < 1 else "1 month" if m == 1 else f"{m} months" if m < 24 else f"{x:.1f} years"


def _n_growth(s):
    return [x["growth"] for x in s[-10:] if x["growth"] is not None]


def _grew(gr):
    """Share of years in which sales grew, once there are 3 to judge by."""
    return sum(x >= 0 for x in gr) / len(gr) if len(gr) >= 3 else None


def sources(st, sig, ctx, grp, cik):
    """The four edges. "pair" is the picture: the company's figure and its industry's ("them" is None
    when too few companies report it)."""
    s, med = st["series"], (ctx or {}).get("med") or {}
    last = s[-1]
    lm = med.get(last["fy"]) or {}
    out = []

    # Pricing power: gross margin above the industry; brand spending helps it last
    g, adv = sig.get("gm_gap"), sig.get("adv")
    if g is not None and last.get("gm") is not None and lm.get("gm") is not None and not st["financial"]:
        v = 2 if g >= 0.15 else 1 if g >= 0.05 else 0
        if v == 1 and adv and adv >= 0.03:
            v = 2
        pts = [{"lead": "Above the industry" if g >= 0.05 else "In line with the industry" if g > -0.05 else "Below the industry",
                "text": f"Gross margin of {_p(last['gm'])} in FY{last['fy']}, against {_p(lm['gm'])} for the typical "
                        f"company in {grp}."}]
        if adv and adv >= 0.01:
            pts.append({"lead": "Spends to build its brand",
                        "text": f"Advertising took {_p(adv)} of sales over the last 3 years. In our tests, "
                                "brand spending helped high margins last."})
        elif v == 0:
            pts.append({"lead": "No premium in the price",
                        "text": "Customers don't pay more here than at rivals, so nothing shows a brand or product "
                                "they'd pay extra for."})
        out.append({"key": "pricing", "title": "Pricing power", "q": "Can it charge more than rivals?",
                    "verdict": v, "value": f"{_pts(g)} gross margin vs. industry", "points": pts,
                    "pair": {"name": "Gross margin", "me": last["gm"], "them": lm["gm"]}})

    # Cost edge: keeps more of each sale than rivals, beyond what pricing explains
    c, og = sig.get("cost_gap"), sig.get("om_gap")
    if og is not None and last.get("om") is not None and lm.get("om") is not None:
        edge = c if c is not None else og
        v = 2 if og > 0 and edge >= 0.08 else 1 if og > 0 and edge >= 0.03 else 0
        pts = [{"lead": "Keeps more of each sale" if og > 0.02 else "Keeps about the same" if og > -0.02 else "Keeps less of each sale",
                "text": f"{'Profit' if st['financial'] else 'Operating'} margin of {_p(last['om'])} in FY{last['fy']}, "
                        f"against {_p(lm['om'])} for the typical company in {grp}."}]
        if c is not None:
            pts.append({"lead": "Leaner than rivals" if c >= 0.03 else "Costs in line with rivals" if c > -0.03 else "Heavier costs than rivals",
                        "text": "Its other costs take about the same share of sales as the typical rival's."
                        if abs(c) < 0.01 else
                        f"After the cost of what it sells, its other costs take {abs(round(c * 100))} points "
                        f"{'less' if c > 0 else 'more'} of sales than the typical rival's."})
        out.append({"key": "cost", "title": "Cost edge", "q": "Can it make it cheaper?",
                    "verdict": v, "value": f"{_pts(og)} operating margin vs. industry", "points": pts,
                    "pair": {"name": "Profit margin" if st["financial"] else "Operating margin",
                             "me": last["om"], "them": lm["om"]}})

    # Customer lock-in: money signed or paid ahead, and sales that rarely fall
    ahead, down, gr = st.get("ahead"), sig.get("rev_down"), _n_growth(s)
    if ahead is not None or (down is not None and len(gr) >= 3):
        steady = down is not None and down == 0 and len(gr) >= 4
        v = 2 if ahead and ahead >= 0.5 else 1 if (ahead and ahead >= 0.17) or steady else 0
        pts = []
        if ahead:
            pts.append({"lead": "Sales already committed" if ahead >= 0.17 else "Little signed ahead",
                        "text": f"Contracts signed or paid for in advance cover {_months(ahead)} of sales."})
        if down is not None and gr:
            k = sum(x < 0 for x in gr)
            pts.append({"lead": "Customers keep buying" if k == 0 else "Sales dip at times" if down <= 0.3 else "Sales fall often",
                        "text": f"Sales fell in {k} of the last {len(gr)} years." if k else f"Sales grew every year for {len(gr)} years."})
        tc = st.get("top_customer")
        if tc and tc[0] >= 0.25:
            v = min(v, 1)
            who = _buyer(tc[1])
            pts.append({"lead": "Depends on one buyer", "text": f"{who} brings in {_p(tc[0])} of sales, which gives that buyer leverage."})
        pair = ({"name": "Sales signed ahead, share of a year", "me": ahead, "them": (ctx or {}).get("ahead")} if ahead
                else {"name": "Share of years sales grew", "me": _grew(gr), "them": (ctx or {}).get("grew")})
        out.append({"key": "lockin", "title": "Customer lock-in", "q": "How hard is it to leave?", "verdict": v,
                    "value": f"{_months(ahead)} of sales signed ahead" if ahead else
                             ("Sales grew every year" if not down else f"Sales fell in {sum(x < 0 for x in gr)} of {len(gr)} years"),
                    "points": pts[:3], "ahead": ahead, "years": [x >= 0 for x in gr], "pair": pair})

    # Scale: a big share of the industry's sales, and margins that rise as it grows
    sh, rank, count = sig.get("share"), ((ctx or {}).get("rank") or {}).get(cik), (ctx or {}).get("count") or 0
    if sh is not None and rank and count >= 5:
        v = 2 if sh >= 0.25 or rank == 1 else 1 if sh >= 0.08 or rank <= 3 else 0
        pts = [{"lead": "Leader in its industry" if rank == 1 else f"#{rank} by sales" if rank <= 10 else "A small player",
                "text": f"{_p(sh)} of all sales in {grp}, {'the most' if rank == 1 else f'#{rank}'} of {count} companies."}]
        if sig.get("lev") is not None:
            pts.append({"lead": "Margins rise with size" if sig["lev"] >= 0.5 else "Size isn't lifting margins",
                        "text": "Its margin has tended to rise as sales grew." if sig["lev"] >= 0.5
                        else "Bigger sales haven't brought fatter margins."})
        if sig.get("d_share") is not None and abs(sig["d_share"]) >= 0.005:
            pts.append({"lead": "Gaining share" if sig["d_share"] > 0 else "Losing share",
                        "text": f"Share of industry sales {'up' if sig['d_share'] > 0 else 'down'} "
                                f"{abs(round(sig['d_share'] * 100, 1))} points over 3 years."})
        out.append({"key": "scale", "title": "Scale", "q": "Does size help?", "verdict": v,
                    "value": f"{_p(sh)} of industry sales", "points": pts[:3], "share": sh, "place": rank, "of": count,
                    # the biggest sellers, itself with the share above: [[cik, share of the industry's sales], ...]
                    "top": [[c, sh if c == cik else rev / tot] for rev, c in (ctx or {}).get("top") or []
                            if (tot := ((ctx or {}).get("rev") or {}).get(last["fy"]))],
                    # the average share is an equal split between the companies counted that year
                    "pair": {"name": "Share of its industry’s sales", "me": sh, "them_name": "Industry average",
                             "them": 1 / n if (n := ((ctx or {}).get("n") or {}).get(last["fy"])) else None}})
    return out


def direction(st, ctx, usd=True):
    """Last 3 years against the 3 before: returns, gross margin and share, each against the industry."""
    s, med, tot = st["series"], (ctx or {}).get("med") or {}, (ctx or {}).get("rev") or {}
    t = s[-1]["fy"]
    now = [x for x in s if x["fy"] > t - 3]
    then = [x for x in s if t - 6 < x["fy"] <= t - 3]
    if len(then) < 2:
        return None

    def lead(x, k):
        m = (med.get(x["fy"]) or {}).get(k)
        return x[k] - m if x[k] is not None and m is not None else None

    def gap(rows, k):
        return _mean([lead(x, k) for x in rows])

    def yearly(f):
        return [{"fy": x["fy"], "v": v} for x in then + now if (v := f(x)) is not None]
    moves, pts, nums = [], [], []   # nums: each measure 3 years ago and now, against the industry, and year by year
    a, b = gap(then, "ret"), gap(now, "ret")
    if None not in (a, b):
        moves.append(1 if b - a >= 0.03 else -1 if b - a <= -0.03 else 0)
        nums.append({"key": "ret", "then": a, "now": b, "move": moves[-1], "years": yearly(lambda x: lead(x, "ret"))})
        pts.append({"lead": "Returns pulling ahead" if moves[-1] > 0 else "Returns slipping back" if moves[-1] < 0 else "Returns holding",
                    "text": f"Return on capital ran {_pts(b, 'points')} against the industry over the last 3 years, "
                            f"from {_pts(a, 'points')} in the 3 before."})
    a, b = gap(then, "gm"), gap(now, "gm")
    if None not in (a, b) and not st["financial"]:
        moves.append(1 if b - a >= 0.02 else -1 if b - a <= -0.02 else 0)
        nums.append({"key": "gm", "then": a, "now": b, "move": moves[-1], "years": yearly(lambda x: lead(x, "gm"))})
        pts.append({"lead": "Pricing edge growing" if moves[-1] > 0 else "Pricing edge shrinking" if moves[-1] < 0 else "Pricing edge steady",
                    "text": f"Gross margin {_pts(b, 'points')} against the industry, from {_pts(a, 'points')}."})
    share = lambda x: x["rev"] / tot[x["fy"]] if usd and x["rev"] and tot.get(x["fy"]) else None
    sa, sb = share(then[-1]), share(s[-1])
    if None not in (sa, sb) and max(sa, sb) >= 0.005:
        d, step = sb - sa, max(0.005, 0.1 * sa)
        moves.append(1 if d >= step else -1 if d <= -step else 0)
        nums.append({"key": "share", "then": sa, "now": sb, "move": moves[-1], "years": yearly(share)})
        pts.append({"lead": "Taking share" if moves[-1] > 0 else "Losing share" if moves[-1] < 0 else "Share steady",
                    "text": f"{_p(sb)} of industry sales, from {_p(sa)} three years earlier."})
    if not moves:
        return None
    m = sum(moves)
    level = ("Widening" if m >= 2 or (m >= 1 and -1 not in moves) else
             "Narrowing" if m <= -2 or (m <= -1 and 1 not in moves) else "Stable")
    summary = {"Widening": "The edge is growing", "Narrowing": "The edge is shrinking", "Stable": "Little has changed"}[level]
    return {"level": level, "summary": summary + " against the industry over the last 3 years.", "points": pts, "nums": nums}


def score(st, ctx=None, industry_name=None, cik=None, ref=None, usd=True, name="It"):
    """Score one company. ctx: its industry_context(); ref: sorted signal values over all companies."""
    if st is None:
        return None
    ctx, grp = ctx or {}, industry_name or "its industry"
    fin = st["financial"]
    out = {"fy": st["fy"], "financial": fin, "series": [dict(x) for x in st["series"]], "good": GOOD,
           "measure": "Return on equity" if fin else "Return on invested capital"}
    ry = ctx.get("ret_by_year") or {}
    for x in out["series"]:
        x["ind"] = ry.get(x["fy"])
        for k in ("gm", "om"):
            x[k + "_ind"] = ((ctx.get("med") or {}).get(x["fy"]) or {}).get(k)
    rets = st["rets"]
    sig = signals(st, ctx, usd) if len(rets) >= 2 else None
    sc = size_score(sig, ref or {}) if sig else None
    if sc is None:
        out.update(level="Too early to tell", desc="Needs at least 2 years of results.", score=None)
        return out
    level, desc = next((nm, ds) for lo, nm, ds in LEVELS if sc >= lo)
    n = sig["n_years"]
    if level == "Wide" and (n < 5 or (sig["above"] or 0) < 0.6):   # a short or patchy record can't prove a wide moat
        level, desc = "Narrow", LEVELS[1][2]
    src = sources(st, sig, ctx, grp, cik)

    # Moat Size: summary + points (returns, strongest source, what's missing, short record)
    g5, k = sig["ret_gap"], round((sig["above"] or 0) * n)
    pts = [{"lead": "Returns well above its industry" if g5 is not None and g5 >= 0.08 else
                    "Returns above its industry" if g5 is not None and g5 >= 0.02 else
                    "Returns in line with its industry" if g5 is not None and g5 > -0.02 else
                    "Returns below its industry" if g5 is not None else "Returns",
            "text": (f"{out['measure']} was typically {_p(sig['ret_med'])} over the last {min(5, n)} years"
                     if sig["ret_med"] is not None else f"No {out['measure'].lower()} figures in the last 5 years")
                    + (f", {_pts(g5, 'points')} against the typical company in {grp}" if g5 is not None else "")
                    + f". It earned {_p(GOOD)} or more in {k} of {n} years."}]
    strong = sorted([x for x in src if x["verdict"]], key=lambda x: -x["verdict"])
    weak = [x for x in src if x["verdict"] == 0]
    if strong:
        x = strong[0]
        pts.append({"lead": f"{x['title']}: {VERDICT[x['verdict']].lower()}", "text": x["points"][0]["text"]})
    if weak:
        what = {"pricing": "a price premium", "cost": "a cost edge", "lockin": "customers locked in",
                "scale": "an edge from size"}
        pts.append({"lead": "Nothing keeps rivals out" if len(weak) >= 3 else "Gaps in the moat",
                    "text": "No sign of " + ", ".join(what[x["key"]] for x in weak[:-1])
                            + (" or " if len(weak) > 1 else "") + what[weak[-1]["key"]] + "."})
    if n < 5:
        pts.append({"lead": "Short record", "text": f"Only {n} years of results so far, so the edge isn't proven over time yet."})
    lead = {"Wide": "returns well above its industry that have lasted",
            "Narrow": "returns above its industry from a real but less proven edge",
            "Thin": "some edge in the numbers, but little that keeps rivals or customers out",
            "None": "returns that don't beat its industry, and nothing that keeps rivals out"}[level]
    srcs = [x["title"].lower() for x in strong]
    summary = (f"{name} has {'a ' + level.lower() + ' moat' if level != 'None' else 'no moat'}: {lead}"
               + (f", backed by {' and '.join(srcs[:2])}." if srcs and level in ("Wide", "Narrow") else "."))

    # What to watch: what would change the verdict
    watch = []
    if len(rets) >= 4 and rets[-1] < rets[-2] < rets[-3] < rets[-4]:
        watch.append({"lead": "Falling returns", "text": f"Returns on capital have fallen 3 years in a row, to {_p(rets[-1])}. "
                                                         "Another drop would point to a narrowing moat."})
    say = {"pricing": ("Gross margin against rivals", "Pricing is a main edge. A gross margin sliding toward the industry's would mean it is fading."),
           "cost": ("The cost lead", "Leaner costs are a main edge. Rivals closing the operating margin gap would shrink it."),
           "lockin": ("Committed sales", "Sales signed ahead keep customers in. A shrinking backlog would loosen that hold."),
           "scale": ("Share of industry sales", "Size is a main edge. Losing share to rivals would weaken it.")}
    for x in strong[:2]:
        watch.append({"lead": say[x["key"]][0], "text": say[x["key"]][1]})
    tc = st.get("top_customer")
    if tc and tc[0] <= 1:
        who = _buyer(tc[1])
        watch.append({"lead": "One big customer", "text": f"{who} brings in {_p(tc[0])} of sales. Losing it would hurt."})
    if not strong:
        watch.append({"lead": "Signs of an edge forming", "text": "A gross or operating margin pulling above the industry's, "
                                                                  "or a growing share of its sales, would be the first signs of a moat."})

    dirn = direction(st, ctx, usd)
    out.update(level=level, desc=desc, score=sc,
               size={"level": level, "summary": summary, "points": pts, "years": n},
               direction=dirn, trend=dirn and dirn["level"], sources=src, watch=watch[:3], proof=PROOF)
    return out


def reference(stats_by_cik, ctxs, meta):
    """Sorted values of each signal over every company: the ranks behind the score."""
    ref = {k: [] for k in WEIGHTS}
    for cik, st in stats_by_cik.items():
        if not st or len(st["rets"]) < 2:
            continue
        m = meta.get(cik) or {}
        sig = signals(st, pick_context(ctxs, m.get("industry"), m.get("sector"))[0], in_dollars(st, m))
        for k in ref:
            if sig.get(k) is not None:
                ref[k].append(sig[k])
    for v in ref.values():
        v.sort()
    return ref


def score_all(stats_by_cik, meta):
    """stats_by_cik: {cik: stats()}; meta: {cik: {industry, sector, currency}}.
    Returns ({cik: result}, industry contexts, signal reference)."""
    ctx = industry_context(stats_by_cik, meta)
    ref = reference(stats_by_cik, ctx, meta)
    out, failed = {}, []
    for cik, st in stats_by_cik.items():
        if st:
            m = meta.get(cik) or {}
            try:   # one company's odd figures must not blank the moat for every company
                out[cik] = score(st, pick_context(ctx, m.get("industry"), m.get("sector"))[0], None, cik, ref,
                                 in_dollars(st, m))
            except Exception as e:
                failed.append((cik, f"{type(e).__name__}: {e}"))
    if failed:
        print(f"[moat] {len(failed)} companies failed to score, e.g. {failed[:3]}", flush=True)
    return out, ctx, ref


def _buyer(name):
    return "Its largest customer" if not name else f"The {name}" if name == "US government" else name


def percentile(value, values):
    """Share of values below `value` (ties count half)."""
    if not values:
        return None
    below = sum(v < value for v in values)
    same = sum(v == value for v in values)
    return (below + same / 2) / len(values)
