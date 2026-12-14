"""Moat: does the company keep earning high returns that rivals can't compete away?

Everything comes from SEC filings (annual_history, business_facts). Scoring runs for
every company at once (score_all), so each one can be ranked against its industry
and shown next to its closest peers.

Score out of 10, from six sources:
  returns on capital (0-3)  staying power (0-2)  pricing power (0-2)
  scale (0-1)               customer lock-in (0-1)  steady margins (0-1)
Missing sources are left out and the rest scaled to 10.
"""
import datetime
import math
import re
import statistics

from phase_score import FINANCIAL_RE

# groups of customers ("Three Largest Customers") aren't one customer; anonymous labels get no name
GROUP_RE = re.compile(r"\b(two|three|four|five|customers|clients|top \d+)\b", re.I)
ANON_RE = re.compile(r"\b(customer|company|client|one|bottler)\b\s*([a-z]|one|two|three|\d+)?$", re.I)
GOOD = 0.10   # a return most investors would call good (above a typical cost of money)
LEVELS = [(7, "Wide moat", "A clear, lasting edge: high returns that rivals haven't been able to compete away."),
          (4, "Narrow moat", "Some lasting edge, but not across the board."),
          (0, "No moat", "Nothing in the numbers points to a lasting edge over rivals.")]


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


def is_financial(sector, industry):
    return sector == "Financial" and bool(FINANCIAL_RE.search(industry or ""))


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
        out.append({"fy": r["fiscal_year"], "ret": ret, "growth": g,
                    "gm": _margin(r, "gross_profit"),
                    "om": _margin(r, "net_income" if financial or r.get("operating_income") is None
                                  else "operating_income")})
    return out


def revenue_cagr(hist, years=5):
    rows = [r for r in hist if r.get("revenue") and r["revenue"] > 0]
    if len(rows) < years + 1:
        return None
    a, b = rows[-years - 1], rows[-1]
    if b["fiscal_year"] - a["fiscal_year"] != years:
        return None
    return (b["revenue"] / a["revenue"]) ** (1 / years) - 1


def _drawdown(vals):
    """Biggest fall from an earlier high."""
    peak, worst = vals[0], 0.0
    for v in vals:
        peak = max(peak, v)
        worst = max(worst, peak - v)
    return worst


def _clean(hist):
    return [r for r in hist if r.get("revenue") is not None or r.get("net_income") is not None]


def stats(hist, financial, facts=None):
    """Per-company figures, before comparing with the industry."""
    hist = _clean(hist)
    if not hist or not any(r.get("equity" if financial else "total_assets") is not None for r in hist):
        return None   # balances not loaded yet (filled by the financials job)
    s = series(hist, financial)[-10:]
    rets = [x["ret"] for x in s if x["ret"] is not None]
    last = s[-1]
    oms = [x["om"] for x in s if x["om"] is not None]
    gm_then = s[-6]["gm"] if len(s) >= 6 else None
    om_then = s[-6]["om"] if len(s) >= 6 else None
    facts = facts or {}
    lock = None
    if not financial and facts.get("revenue") and facts["revenue"] > 0:
        ahead = max(facts.get("rpo") or 0, facts.get("deferred_revenue") or 0)
        lock = ahead / facts["revenue"]
    top_cust = max(((c.get("pct") or 0, c.get("label")) for c in (facts.get("customers") or [])
                    if not GROUP_RE.search(c.get("label") or "")), default=(0, None))
    return {"fy": hist[-1]["fiscal_year"], "financial": financial, "series": s, "rets": rets,
            "med": statistics.median(rets[-5:]) if rets else None,
            "gm": last["gm"], "om": last["om"], "gm_then": gm_then, "om_then": om_then,
            "dip": _drawdown(oms) if len(oms) >= 5 else None,
            "om_med": statistics.median(oms) if oms else None,
            "om_min": min(oms) if oms else None, "om_max": max(oms) if oms else None, "n_om": len(oms),
            "cagr": revenue_cagr(hist), "revenue": hist[-1].get("revenue"), "lock": lock,
            "top_customer": top_cust if top_cust[0] >= 0.10 else None}


def industry_context(all_stats, meta):
    """all_stats: {cik: stats}; meta: {cik: {industry, currency, ...}}.
    Medians per industry over companies with a recent record, plus sales rank."""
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
        def med(key, lo=-5, hi=5):
            v = [st[key] for _, st in members if st.get(key) is not None and lo < st[key] < hi]
            return statistics.median(v) if len(v) >= 5 else None
        by_year = {}
        for _, st in members:
            for x in st["series"]:
                if x["ret"] is not None and -2 < x["ret"] < 3:
                    by_year.setdefault(x["fy"], []).append(x["ret"])
        usd = sorted(((st["revenue"], cik) for cik, st in members
                      if st.get("revenue") and (meta.get(cik) or {}).get("currency") == "USD"),
                     reverse=True)
        ctx[ind] = {"gm": med("gm"), "om": med("om"), "cagr": med("cagr", -0.5, 2),
                    "ret_by_year": {fy: statistics.median(v) for fy, v in by_year.items() if len(v) >= 5},
                    "rank": {cik: i + 1 for i, (_, cik) in enumerate(usd)},
                    "total": sum(v for v, _ in usd), "count": len(usd), "size": len(members)}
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


def _pct(v):
    return f"{round(v * 100)}%".replace("-", "−")


def score(st, ctx=None, industry_name=None, cik=None):
    """Score one company. ctx: industry_context()[its industry] or None."""
    if st is None:
        return None
    ctx = ctx or {}
    fin = st["financial"]
    out = {"fy": st["fy"], "financial": fin, "series": st["series"], "good": GOOD,
           "measure": "Return on equity" if fin else "Return on invested capital"}
    rets = st["rets"]
    if len(rets) < 5:
        out.update(name="Too early to tell", desc="Needs at least 5 years of results.", sources=[], warnings=[])
        return out
    grp = industry_name or "its industry"
    src = []

    med = st["med"]
    src.append({"key": "returns", "title": "Returns on capital", "max": 3,
                "pts": 0 if med < 0.08 else 1 if med < 0.12 else 2 if med < 0.20 else 3,
                "value": _pct(med), "note": f"Typical yearly return over the last 5 years. {_pct(GOOD)} or more is good."})

    k, n = sum(r >= GOOD for r in rets), len(rets)
    src.append({"key": "lasting", "title": "Staying power", "max": 2,
                "pts": 2 if k == n and n >= 7 else 1 if k / n >= 0.6 else 0,
                "value": f"{k} of {n} years", "note": f"Years with returns above {_pct(GOOD)}."})

    # operating margin first: gross margin is defined differently from one company to the next
    for key, name in (("om", "profit margin" if fin else "operating margin"), ("gm", "gross margin")):
        mine, theirs = st.get(key), ctx.get(key)
        if mine is None or theirs is None:
            continue
        d = mine - theirs
        src.append({"key": "pricing", "title": "Pricing power", "max": 2,
                    "pts": 2 if d >= 0.08 else 1 if d >= -0.02 else 0,
                    "value": f"{_pct(mine)} {name}", "note": f"Versus {_pct(theirs)} for the typical company in {grp}."})
        break

    rank, count = (ctx.get("rank") or {}).get(cik), ctx.get("count") or 0
    if rank and count >= 5 and st.get("revenue"):
        share = st["revenue"] / ctx["total"] if ctx.get("total") else 0
        src.append({"key": "scale", "title": "Scale", "max": 1,
                    "pts": 1 if rank <= 3 or share >= 0.15 else 0,
                    "value": "Largest by sales" if rank == 1 else f"#{rank} by sales",
                    "note": f"Of {count} companies in {grp}, with {_pct(share)} of the group's sales."})

    if st.get("lock") is not None and st["lock"] >= 0.25:   # only a strength when it's there
        lk = st["lock"]
        months = round(lk * 12)
        src.append({"key": "lockin", "title": "Customer lock-in", "max": 1, "pts": 1 if lk >= 0.4 else 0,
                    "value": "Under a month of sales" if months < 1 else "1 month of sales" if months == 1
                    else f"{months} months of sales" if months < 24 else f"{lk:.1f} years of sales",
                    "note": "Already signed or paid for in advance, so customers are committed."})

    if st.get("dip") is not None:
        # only dips count against it: a margin that keeps rising is fine
        steady = st["om_min"] > 0 and st["dip"] <= max(0.03, 0.3 * st["om_max"])
        src.append({"key": "steady", "title": "Steady margins", "max": 1, "pts": 1 if steady else 0,
                    "value": f"{_pct(st['om_min'])} to {_pct(st['om_max'])}",
                    "note": f"Range of its {'profit' if fin else 'operating'} margin over {st['n_om']} years."})

    pts = sum(s["pts"] for s in src)
    total = sum(s["max"] for s in src)
    sc = round(pts / total * 10)
    name, desc = next((nm, ds) for lo, nm, ds in LEVELS if sc >= lo)

    # trend: average return of the last 3 years against the 3 before
    trend = None
    if len(rets) >= 6 and sc >= 4:   # a moat that isn't there can't widen
        now, before = statistics.mean(rets[-3:]), statistics.mean(rets[-6:-3])
        step = max(0.03, 0.15 * abs(before))
        trend = "Widening" if now - before >= step else "Narrowing" if before - now >= step else "Holding steady"

    warn = []
    if len(rets) >= 4 and rets[-1] < rets[-2] < rets[-3] < rets[-4]:
        warn.append(f"Returns on capital have fallen 3 years in a row, to {_pct(rets[-1])}.")
    for key, label in (("gm", "Gross margin"), ("om", "Operating margin")):
        a, b = st.get(f"{key}_then"), st.get(key)
        if a is not None and b is not None and b - a <= -0.05:
            warn.append(f"{label} is down from {_pct(a)} to {_pct(b)} in 5 years.")
            break
    if st.get("cagr") is not None and ctx.get("cagr") is not None and st["cagr"] < ctx["cagr"] - 0.03:
        warn.append(f"Growing slower than its industry: sales {_pct(st['cagr'])} a year over 5 years, "
                    f"vs {_pct(ctx['cagr'])}.")
    if st.get("top_customer"):
        pct, label = st["top_customer"]
        who = "Its largest customer" if not label or ANON_RE.search(label) else label
        warn.append(f"{who} brings in {_pct(pct)} of sales. Losing it would hurt.")

    ry = ctx.get("ret_by_year") or {}
    for x in out["series"]:
        x["ind"] = ry.get(x["fy"])
    out.update(name=name, desc=desc, score=sc, trend=trend, sources=src, warnings=warn)
    return out


def score_all(stats_by_cik, meta):
    """stats_by_cik: {cik: stats()}; meta: {cik: {industry, sector, currency}}.
    Returns ({cik: result}, industry contexts)."""
    ctx = industry_context(stats_by_cik, meta)
    out = {}
    for cik, st in stats_by_cik.items():
        if st:
            m = meta.get(cik) or {}
            out[cik] = score(st, pick_context(ctx, m.get("industry"), m.get("sector"))[0], None, cik)
    return out, ctx


def percentile(value, values):
    """Share of values below `value` (ties count half)."""
    if not values:
        return None
    below = sum(v < value for v in values)
    same = sum(v == value for v in values)
    return (below + same / 2) / len(values)


def closest_peers(cik, cap, members, k=5):
    """members: [(cik, cap)] in the same industry. The k closest by market cap (log scale)."""
    if not cap or cap <= 0:
        return []
    others = [(abs(math.log(c / cap)), m) for m, c in members if m != cik and c and c > 0]
    return [m for _, m in sorted(others)[:k]]
