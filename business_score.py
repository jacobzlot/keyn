"""
Business section of the stock page: revenue mix + a quality scorecard.

Everything here is computed from data we already store (SEC annual history,
quarterly financials, the latest annual report's revenue breakdowns) plus the
stock's price in past market crashes. Each scorecard item is
  {"key", "name", "grade": 0|1|2|None, "label", "rows": [[text, value], ...], "tip"}
where grade 2 is the good end (resilient, steady, diversified ...).
"""
import re
import statistics
from datetime import date, timedelta

import customer_split

# S&P 500 peak -> trough of the last three bear markets
CRASHES = [("2008 crash", date(2007, 10, 9), date(2009, 3, 9)),
           ("2020 crash", date(2020, 2, 19), date(2020, 3, 23)),
           ("2022 selloff", date(2022, 1, 3), date(2022, 10, 12))]
# fiscal years whose end falls in these windows felt the recession
RECESSIONS = [("2008–09", date(2008, 7, 1), date(2010, 6, 30)),
              ("2020", date(2020, 4, 1), date(2021, 6, 30))]
RECURRING_RE = re.compile(r"subscri|service|recurring|maintenance|support|membership|saas|cloud|"
                          r"royalt|rental|lease|fee|interest|premium|insurance|contract", re.I)
FINANCIAL_RE = re.compile(r"bank|savings|insur|broker|credit|financ|lending|mortgage|trust", re.I)


def _fmt_pct(x, sign=True):
    if x is None:
        return "–"
    v = round(x * 100)
    return f"{'+' if sign and v > 0 else ''}{v}%".replace("-", "−")


def _yoy(hist, key="revenue"):
    """[(period_end, growth)] for consecutive annual rows about a year apart."""
    out = []
    for a, b in zip(hist, hist[1:]):
        va, vb = a.get(key), b.get(key)
        if va and vb is not None and va > 0 and 330 <= (b["period_end"] - a["period_end"]).days <= 400:
            out.append((b["period_end"], vb / va - 1))
    return out


def down_month_capture(stock, spx, min_months=4, min_drop=-0.02):
    """stock, spx: {month: close}. Stock's average move in months the S&P fell, as a
    multiple of the S&P's (1.0 = falls as much, 0.5 = half as much)."""
    months = sorted(set(stock) & set(spx))
    s_ret, m_ret = [], []
    for a, b in zip(months, months[1:]):
        m = spx[b] / spx[a] - 1
        if m <= min_drop:  # small dips are mostly noise
            s_ret.append(stock[b] / stock[a] - 1)
            m_ret.append(m)
    if len(m_ret) < min_months:
        return None
    return sum(s_ret) / sum(m_ret)


def _item(key, name, grade, labels, rows, tip):
    return {"key": key, "name": name, "grade": grade,
            "label": labels[grade] if grade is not None else "Not enough data",
            "labels": labels or [], "rows": rows, "tip": tip}


def _blend(pts):
    s = statistics.mean(pts)
    return 2 if s >= 1.5 else 1 if s >= 0.75 else 0


# ── Scorecard items ──────────────────────────────────────────────────────────

def crashes(px, spx):
    """What the stock did in each of the CRASHES it traded through. px, spx: {day: close}, the stock and the S&P 500.
    -> [{name, fell and market (from the day the market peaked to its bottom), months (until the stock was back where it
    stood at the peak, None if not yet, 0 if it never fell), path: [[day, stock, S&P 500]] since the peak, up to a year
    after the bottom, about 120 points}]"""
    days = sorted(d for d in px if d in spx)
    out = []
    for name, lo, hi in CRASHES:
        lo, hi = (max((d for d in days if x - timedelta(days=7) < d <= x), default=None) for x in (lo, hi))
        if not lo or not hi:   # listed later, or gone before the bottom
            continue
        run = [d for d in days if d >= lo]
        fell, market = px[hi] / px[lo] - 1, spx[hi] / spx[lo] - 1
        low = min((d for d in run if d <= hi), key=px.get)
        back = next((d for d in run if d >= low and px[d] >= px[lo]), None)
        months = 0 if fell >= 0 else None if back is None else max(1, round((back - lo).days / 30.44))
        seen = [d for d in run if d <= hi + timedelta(days=366)]
        step = max(1, len(seen) // 120)
        out.append({"name": name, "fell": round(fell, 4), "market": round(market, 4), "months": months,
                    "path": [[d.isoformat(), round(px[d] / px[lo] - 1, 4), round(spx[d] / spx[lo] - 1, 4)]
                             for i, d in enumerate(seen) if i % step == 0 or d in (low, hi, seen[-1])]})
    return out


def worst_recession_growth(hist):
    """Worst yearly sales change in a fiscal year that ended in a recession window, or None."""
    g = [v for end, v in _yoy(hist) if any(lo <= end <= hi for _, lo, hi in RECESSIONS)]
    return min(g) if g else None


def _sales_pts(w):
    return 2 if w >= -0.02 else 1 if w >= -0.12 else 0


def recession(hist, crashes, down_capture=None, industry_worst=None, fund=None, financial=False):
    """Blends whatever applies, so recent IPOs still get a grade:
      own sales in 2008-09 / 2020        (companies old enough)
      stock vs S&P in the last 3 crashes (listed then)
      stock vs S&P in down months, 5y    (about a year of trading is enough)
      industry's sales in past recessions (only when the company has no record of its own)
      cash cushion: runway if burning cash, else net debt / EBITDA (not banks)"""
    rows, pts = [], []
    growth = _yoy(hist)
    for name, lo, hi in RECESSIONS:
        g = [v for end, v in growth if lo <= end <= hi]
        if g:
            rows.append([f"Sales in {name}", _fmt_pct(min(g))])
    own = worst_recession_growth(hist)
    if own is not None:
        pts.append(_sales_pts(own))
    elif industry_worst is not None:
        rows.append(["Industry sales in recessions", _fmt_pct(industry_worst)])
        pts.append(_sales_pts(industry_worst))
    caps = []
    for name, stock_ret, spx_ret in crashes:
        rows.append([name, f"{_fmt_pct(stock_ret)} vs S&P {_fmt_pct(spx_ret)}"])
        caps.append(stock_ret / spx_ret)
    if caps:
        c = statistics.median(caps)
        pts.append(2 if c <= 0.75 else 1 if c <= 1.1 else 0)
    if down_capture is not None:
        rows.append(["When the S&P drops 2%+",
                     "Rises on average" if down_capture < 0.05 else f"Falls {down_capture:.1f}× as much"])
        pts.append(2 if down_capture <= 0.7 else 1 if down_capture <= 1.1 else 0)
    if fund and not financial:
        cash, debt = fund.get("cash") or 0, fund.get("total_debt")
        fcf, ebitda = fund.get("fcf_ttm"), fund.get("ebitda_ttm")
        if fcf is not None and fcf < 0:
            runway = cash / -fcf
            rows.append(["Cash runway", f"{runway:.1f} years" if runway < 10 else "10+ years"])
            pts.append(2 if runway >= 3 else 1 if runway >= 1.5 else 0)
        elif debt is None:   # it borrows, but its filings give no total
            pass
        elif ebitda and ebitda > 0:
            nd = (debt - cash) / ebitda
            rows.append(["Net debt", "Net cash" if nd <= 0 else "Under 0.1× EBITDA" if nd < 0.1 else f"{nd:.1f}× EBITDA"])
            pts.append(2 if nd <= 1 else 1 if nd <= 3 else 0)
        elif fcf is not None or ebitda is not None:
            # cash-flow positive but no operating profit yet: what matters is cash vs debt
            rows.append(["Net debt", "Net cash" if cash >= debt else "Losing money with debt"])
            pts.append(2 if cash >= debt else 0)
    return _item("recession", "Recession resistance", _blend(pts) if len(pts) >= 2 else None,
                 ["Cyclical", "Average", "Resilient"], rows,
                 "How it held up in past recessions and crashes. For younger companies: how the stock "
                 "moves when the market falls, how its industry did in past recessions, and whether "
                 "it has the cash or low debt to get through one.")


def _quarter_yoy(quarters):
    """[(period_end, growth vs the same quarter a year earlier)]"""
    q = [(e, v) for e, v in quarters if v and v > 0]
    out = []
    for i, (e, v) in enumerate(q):
        prev = next((pv for pe, pv in q[:i] if 350 <= (e - pe).days <= 380), None)
        if prev:
            out.append((e, v / prev - 1))
    return out


def predictability(hist, quarters=()):
    tip = "How smooth sales growth and profit margins have been over the last 10 years."
    growth = [v for _, v in _yoy(hist)][-10:]
    unit = "Years"
    if len(growth) < 5 and len(_quarter_yoy(quarters)) >= 4:
        # younger companies: growth of each quarter vs the same quarter a year before
        growth = [v for _, v in _quarter_yoy(quarters)][-8:]
        unit = "Quarters"
        tip = "How smooth sales growth has been: each recent quarter against the same quarter a year earlier."
    if len(growth) < (4 if unit == "Quarters" else 3):
        return _item("predictable", "Predictability", None, None, [], "")
    down = sum(1 for g in growth if g < 0)
    sd = statistics.pstdev(growth)
    lim = len(growth) / 10
    grade = 2 if sd < 0.08 and down <= 2 * lim else 1 if sd < 0.2 and down <= 4 * lim else 0
    rows = [[f"{unit} sales fell", f"{down} of {len(growth)}"],
            ["Typical swing in growth", f"±{round(sd * 100)}%"]]
    margins = [h["operating_income"] / h["revenue"] for h in hist[-10:]
               if h.get("operating_income") is not None and h.get("revenue") and h["revenue"] > 0]
    if len(margins) >= 5:
        rows.append(["Operating margin",
                     f"{round(min(margins) * 100)}% to {round(max(margins) * 100)}%".replace("-", "−")])
        # sharp margin drops hurt; steady improvement doesn't
        if min(b - a for a, b in zip(margins, margins[1:])) < -0.08 and grade:
            grade -= 1
    # growth: each period's own figure, for the chart; ends: when each quarter closed
    return {**_item("predictable", "Predictability", grade, ["Volatile", "Mixed", "Steady"], rows, tip),
            "growth": [round(g, 3) for g in growth],
            **({"ends": [e.isoformat() for e, _ in _quarter_yoy(quarters)][-8:]} if unit == "Quarters" else {})}


RECURRING_TIP = ("Revenue that repeats without a new sale: subscriptions, services, rent, premiums and "
                 "fees, plus orders customers have signed or paid for but not yet received.")

# industries whose revenue repeats by nature, when the filing has no breakdown to go on
INDUSTRY_RECURRING = [
    (re.compile(r"real estate investment trust|lessors of real property", re.I), 2, "Rent from leases"),
    (re.compile(r"insur", re.I), 2, "Policy premiums"),
    (re.compile(r"electric services|gas (transmission|distribution)|water supply|cogeneration|"
                r"electric & other services", re.I), 2, "Utility bills"),
    (re.compile(r"telephone communications|cable & other pay television", re.I), 2, "Monthly service plans"),
    (re.compile(r"bank|savings institution", re.I), 1, "Interest on loans"),
]


def recurring_figures(mix, facts, industry=None):
    """How much of sales repeats: the share from subscriptions and services, and the contracted backlog and the
    money paid in advance as shares of a year's sales. None where the filing doesn't say."""
    prod, rev = mix.get("product") or mix.get("segment"), facts.get("revenue")
    ahead = lambda k: facts[k] / rev if rev and rev > 0 and facts.get(k) else None
    return {"share": sum(x["share"] for x in prod["items"] if _repeats(x["label"], industry)) if prod else None,
            "rpo": ahead("rpo"), "deferred_revenue": ahead("deferred_revenue")}


RECURRING_NAMES = {"share": "Subscriptions and services, share of sales",
                   "rpo": "Sales signed, not yet delivered, share of a year",
                   "deferred_revenue": "Sales paid in advance, share of a year"}


def recurring(mix, facts, industry=None, base=None):
    """base: the industry's typical figures (industry_figures), for the "pair" and for companies that report nothing."""
    base = base or {}
    item = _recurring(mix, facts, industry)
    if item["grade"] is not None:
        fig = {k: v for k, v in recurring_figures(mix, facts, industry).items() if v is not None}
        k = max(fig, key=fig.get)   # the measure that shows the most, on a tie the first
        item["pair"] = {"name": RECURRING_NAMES[k], "me": fig[k], "them": base.get(k)}
        item["pairs"] = [{"key": k, "me": v, "them": base.get(k)} for k, v in fig.items()]
        return item
    industry_grade = base.get("grade")
    for pat, grade, what in INDUSTRY_RECURRING:
        if pat.search(industry or ""):
            item.update(grade=grade, label=["Low", "Some", "High"][grade], labels=["Low", "Some", "High"],
                        rows=[["Main income", what]])
            return item
    if industry_grade is not None:
        item.update(grade=industry_grade, label=["Low", "Some", "High"][industry_grade], labels=["Low", "Some", "High"],
                    rows=[["Typical for its industry", ["Low", "Some", "High"][industry_grade]]])
    return item


# a maker's "Cloud" line is hardware sold to cloud companies, not a subscription
MAKER_RE = re.compile(r"storage devices|semiconductor|electronic computers|office equipment|communications equipment|circuit|"
                      r"electronic components|optical instruments", re.I)


def _repeats(label, industry):
    if MAKER_RE.search(industry or ""):
        label = re.sub("cloud", "", label, flags=re.I)
    return bool(RECURRING_RE.search(label))


def _recurring(mix, facts, industry=None):
    fig = recurring_figures(mix, facts, industry)
    if all(v is None for v in fig.values()):
        return _item("recurring", "Recurring revenue", None, None, [], RECURRING_TIP)
    rows = [["Subscriptions and services", _fmt_pct(fig["share"], False)]] if fig["share"] is not None else []
    for k, name in (("rpo", "Contracted backlog"), ("deferred_revenue", "Paid in advance")):
        if fig[k]:
            rows.append([name, f"{fig[k]:.1f}× yearly sales" if fig[k] >= 1 else f"{round(fig[k] * 100)}% of yearly sales"])
    s, c = fig["share"] or 0, max(fig["rpo"] or 0, fig["deferred_revenue"] or 0)
    grade = 2 if s >= 0.5 or c >= 0.5 else 1 if s >= 0.2 or c >= 0.15 else 0
    return _item("recurring", "Recurring revenue", grade, ["Low", "Some", "High"], rows, RECURRING_TIP)


def concentration(mix, customers, annual_read=False):
    rows, grades = [], []
    who = customer_split.split(customers)
    top = who["parts"][0] if who and who["parts"] else None
    if top and top["n"]:
        # filings sometimes give only a group ("Ten largest customers"): grade the average per customer
        n = top["n"]
        rows.append([f"Top {n} customers" if n > 1 else "Largest customer", f"{top['pct']}%"])
        each = top["pct"] / 100 / n
        grades.append(2 if each < 0.1 else 1 if each < 0.25 else 0)
    none_big = who is not None and not (top and top["n"])
    prod = mix.get("product") or mix.get("segment")
    if prod and prod["items"]:
        top = prod["items"][0]
        rows.append(["Largest product line", f"{round(top['share'] * 100)}%"])
        grades.append(2 if top["share"] < 0.4 else 1 if top["share"] < 0.75 else 0)
        if none_big:
            rows.insert(0, ["Customers over 10%", "None"])
    elif annual_read:
        # the annual report breaks revenue into no products or segments: one line of business
        rows.append(["Business segments", "One"])
        grades.append(1)
        if none_big:
            rows.insert(0, ["Customers over 10%", "None"])
    geo = mix.get("geo")
    if geo and geo["items"]:
        rows.append(["Largest region", f"{round(geo['items'][0]['share'] * 100)}%"])
    return _item("diversified", "Diversification", min(grades) if grades else None,
                 ["Concentrated", "Moderate", "Diversified"], rows if grades else [],
                 "How much of revenue depends on a single customer or product line. "
                 "Companies must disclose any customer that is 10% or more of sales.")


def pricing_power(hist, peer, fund=None):
    """Gross margin vs industry and its hold through 2021-23 inflation. Companies that
    don't report gross profit (many service and software firms) use operating margin.
    A margin series counts only if it's current (some companies stopped reporting one)."""
    fund = fund or {}
    last_year = max((h["period_end"].year for h in hist if h.get("revenue")), default=None)
    for key, col, name in (("gross_profit", "gross_margin", "Gross margin"),
                           ("operating_income", "operating_margin", "Operating margin")):
        m = {h["period_end"].year: h[key] / h["revenue"] for h in hist
             if h.get(key) is not None and h.get("revenue") and h["revenue"] > 0}
        latest = fund.get(col)
        if latest is None and m and max(m) >= (last_year or 0) - 1:
            latest = m[max(m)]
        if latest is None:
            continue
        rows, pts = [[name, f"{round(latest * 100)}%".replace("-", "−")]], []
        pm = (peer or {}).get(col)
        if pm is not None:
            rows.append(["Industry median", f"{round(pm * 100)}%".replace("-", "−")])
            d = latest - pm
            pts.append(2 if d >= 0.1 else 1 if d >= -0.05 else 0)
        if 2021 in m and 2023 in m:
            ch = round((m[2023] - m[2021]) * 100)
            rows.append(["Change in 2021–23", f"{'+' if ch >= 0 else '−'}{abs(ch)} pts"])
            pts.append(2 if ch >= -1 else 1 if ch >= -4 else 0)
        if pts:
            return _item("pricing", "Pricing power", _blend(pts), ["Weak", "Average", "Strong"], rows,
                         "Can it charge well above its costs? A margin above its industry, held "
                         "steady when costs jumped in 2021–23, points to pricing power.")
    return _item("pricing", "Pricing power", None, None, [], "")


def capital_share(hist):
    """Capital spending as a share of sales over the last 3 years."""
    last = [h for h in hist[-3:] if h.get("capex") is not None and h.get("revenue") and h["revenue"] > 0]
    return sum(abs(h["capex"]) for h in last) / sum(h["revenue"] for h in last) if last else None


def capital(hist, base=None):
    r = capital_share(hist)
    if r is None:
        return _item("capital", "Capital needs", None, None, [], "")
    item = _item("capital", "Capital needs", 2 if r < 0.05 else 1 if r < 0.15 else 0,
                 ["Heavy", "Moderate", "Light"], [["Capital spending", f"{round(r * 100)}% of sales"]],
                 "How much of each dollar of sales is reinvested in factories, stores and equipment "
                 "(capital spending, last 3 years). Less leaves more cash for owners.")
    item["pair"] = {"name": "Reinvested in equipment for every $1 of sales", "me": r, "them": (base or {}).get("capex")}
    return item


def industry_figures(companies):
    """companies: [{industry, sec_industry, sector, facts, mix, hist}] -> {("industry"|"sector", name): {figure: the median of the
    companies that report it, 5 or more}}; industries also carry their typical recurring-revenue "grade"."""
    groups = {}
    for c in companies:
        words = c.get("sec_industry") or c["industry"]   # the patterns are the SEC's names; the groups are c["industry"]
        fig = recurring_figures(c["mix"], c["facts"], words) if c["facts"] else {}
        fig["capex"] = capital_share(c["hist"])
        grade = _recurring(c["mix"], c["facts"], words)["grade"] if c["facts"] else None
        for kind in ("industry", "sector"):
            g = groups.setdefault((kind, c[kind]), {})
            for k, v in {**fig, "grade": grade if kind == "industry" else None}.items():
                if v is not None:
                    g.setdefault(k, []).append(v)
    med = {key: {k: statistics.median(v) for k, v in g.items() if len(v) >= 5} for key, g in groups.items() if key[1]}
    for g in med.values():
        if "grade" in g:
            g["grade"] = round(g["grade"])
    return med


def years(hist, n=10):
    """The last n fiscal years behind the answers, oldest first: sales growth, operating margin, equipment spending
    as a share of sales, profit and free cash flow (None where the filings don't say)."""
    grew = dict(_yoy(hist))
    out = []
    for h in hist[-n:]:
        rev, capex, ocf = h.get("revenue"), h.get("capex"), h.get("op_cash_flow")
        share = lambda v: round(v / rev, 4) if v is not None and rev and rev > 0 else None
        g = grew.get(h["period_end"])
        out.append({"fy": h.get("fiscal_year") or h["period_end"].year, "growth": None if g is None else round(g, 4),
                    "margin": share(h.get("operating_income")), "capex": share(None if capex is None else abs(capex)),
                    "profit": h.get("net_income"), "cash": None if ocf is None else ocf - abs(capex or 0)})
    return out


def cash_conversion(hist, fund=None):
    tip = ("Free cash flow for each dollar of reported profit over the last 3 years. Near or above "
           "$1 means the profits are real cash.")
    last = [h for h in hist[-3:] if None not in (h.get("op_cash_flow"), h.get("net_income"))]
    if last:
        ni = sum(h["net_income"] for h in last)
        fcf = sum(h["op_cash_flow"] - abs(h.get("capex") or 0) for h in last)
        span = "last 3 years"
    elif fund and None not in (fund.get("fcf_ttm"), fund.get("net_income_ttm")):
        ni, fcf, span = fund["net_income_ttm"], fund["fcf_ttm"], "last 12 months"
        tip = tip.replace("last 3 years", "last 12 months")
    else:
        return _item("cash", "Cash conversion", None, None, [], tip)
    if ni <= 0:
        it = _item("cash", "Cash conversion", 1 if fcf > 0 else 0, ["Burning cash", "Cash positive", ""],
                   [[f"Profit, {span}", "Loss"], ["Free cash flow", "Positive" if fcf > 0 else "Negative"]], tip)
        return it
    r = fcf / ni
    return _item("cash", "Cash conversion", 2 if r >= 0.9 else 1 if r >= 0.6 else 0,
                 ["Weak", "Fair", "Strong"], [["Cash per $1 of profit", f"${r:.2f}".replace("$-", "−$")]], tip)


SEASONAL_TIP = ("How much sales jump or dip in particular quarters of the year, "
                "ignoring the company's overall growth.")


def seasonality(quarters, last4=None, annual_growth=None):
    """quarters: [(period_end, revenue)] ascending, quarterly. Each quarter is compared
    with the average of the quarters either side, so steady growth doesn't count.
    Foreign filers send the SEC no quarterly reports: then the last 4 quarters (from
    Yahoo) are used, with the yearly growth taken out."""
    q = [(e, v) for e, v in quarters if v and v > 0][-13:]
    if len(q) >= 7:
        dev = [(q[i][0], q[i][1] / ((q[i - 1][1] + q[i + 1][1]) / 2) - 1) for i in range(1, len(q) - 1)]
        s = statistics.mean(abs(d) for _, d in dev[-8:])
        grade = 2 if s < 0.06 else 1 if s < 0.15 else 0
        peak = max(dev[-4:], key=lambda x: x[1])[0]
    elif last4 and len(last4) == 4 and all(v and v > 0 for _, v in last4):
        g = max(-0.5, min(annual_growth or 0, 2))
        adj = [(e, v / (1 + g) ** (i / 4)) for i, (e, v) in enumerate(sorted(last4))]
        vals = [v for _, v in adj]
        s = (max(vals) - min(vals)) / statistics.mean(vals) / 2.5  # same scale as above
        grade = 2 if s < 0.06 else 1 if s < 0.15 else 0
        peak = max(adj, key=lambda x: x[1])[0]
    else:
        return _item("seasonal", "Seasonality", None, None, [], "")
    rows = [["Quarterly swing", f"{round(s * 100)}%"]]
    if grade < 2:
        rows.append(["Peak quarter", peak.strftime("%B")])
    return _item("seasonal", "Seasonality", grade, ["Very seasonal", "Somewhat seasonal", "Steady"], rows, SEASONAL_TIP)


# ── Revenue mix ──────────────────────────────────────────────────────────────

def _tidy(label):
    return label.title() if label.isupper() and len(label) > 4 else label


def revenue_mix(rows, max_items=8):
    """rows: dicts (fiscal_end, axis, member, label, value, is_parent).
    -> {axis: {"fiscal_end", "items": [{label, value, share, growth}]}} using the
    latest year's leaf members; negative members (eliminations) are dropped."""
    by_axis = {}
    for r in rows:
        by_axis.setdefault(r["axis"], {}).setdefault(r["fiscal_end"], []).append(r)
    out = {}
    for axis, years in by_axis.items():
        ends = sorted(years, reverse=True)
        cur = [r for r in years[ends[0]] if not r["is_parent"] and r["value"] > 0]
        if len(cur) < 2:
            continue
        prev = {}
        if len(ends) > 1 and 330 <= (ends[0] - ends[1]).days <= 400:
            prev = {r["member"]: r["value"] for r in years[ends[1]]}
        tot = sum(r["value"] for r in cur)
        items = sorted(({"label": _tidy(r["label"]), "value": r["value"], "share": r["value"] / tot,
                         "growth": (r["value"] / prev[r["member"]] - 1) if prev.get(r["member"], 0) > 0 else None}
                        for r in cur), key=lambda x: -x["value"])
        rest = items[max_items:]
        items = items[:max_items]
        if rest:
            items.append({"label": "Other", "value": sum(x["value"] for x in rest),
                          "share": sum(x["share"] for x in rest), "growth": None, "rest": True})
        out[axis] = {"fiscal_end": ends[0], "items": items}
    return out


def has_revenue(hist, facts, fund):
    rev = next((h["revenue"] for h in reversed(hist) if h.get("revenue") is not None), None)
    rev = rev if rev is not None else (fund or {}).get("revenue_ttm")
    rev = rev if rev is not None else (facts or {}).get("revenue")
    return rev is not None and rev >= 1e6


def scorecard(hist, quarters, facts, mix, peer, crashes, sector=None, industry=None,
              down_capture=None, industry_worst=None, fund=None, industry_base=None, last4=None):
    # sector, industry: the SEC code's, which the patterns here are written for
    facts = facts or {}
    financial = sector == "Financial" and bool(FINANCIAL_RE.search(industry or ""))
    rec = recession(hist, crashes, down_capture, industry_worst, fund, financial)
    if not has_revenue(hist, facts, fund):
        return [rec]  # pre-revenue: the other checks are about sales
    items = [rec, predictability(hist, quarters), recurring(mix, facts, industry, industry_base),
             concentration(mix, facts.get("customers") or [], bool(facts.get("form"))),
             pricing_power(hist, peer, fund), capital(hist, industry_base), cash_conversion(hist, fund),
             seasonality(quarters, last4, ([g for _, g in _yoy(hist)] or [None])[-1])]
    # banks and insurers: gross margin, capex and cash flow (deposits, loans) mean something else
    if financial:
        items = [i for i in items if i["key"] not in ("pricing", "capital", "cash")]
    return items
