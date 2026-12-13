"""Moat: does the company keep earning high returns that rivals can't compete away?

Built from annual_history (SEC filings) plus industry medians. Each signal is a
question with a ladder of answers; the verdict blends them, with returns on
capital and how long they've lasted counting double.
"""
import statistics

from phase_score import FINANCIAL_RE

GOOD = 0.10   # a return most investors would call good (above a typical cost of money)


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


def _pct(v):
    return f"{round(v * 100)}%".replace("-", "−")


def _row(key, q, labels, on, verdict, nums, weight=1):
    return {"key": key, "q": q, "labels": labels, "on": on, "verdict": verdict,
            "nums": nums, "weight": weight}


def moat(hist, sector=None, industry=None, peer=None, industry_growth=None, currency="USD"):
    """hist: annual_history rows, oldest first. peer: _peer_margins() output."""
    hist = [r for r in hist if r.get("revenue") is not None or r.get("net_income") is not None]
    if not hist:
        return None
    financial = sector == "Financial" and bool(FINANCIAL_RE.search(industry or ""))
    if not any(r.get("equity" if financial else "total_assets") is not None for r in hist):
        return None   # balances not loaded yet (filled by the financials job)
    usd = (currency or "USD") == "USD"
    s = series(hist, financial)[-10:]
    rets = [x["ret"] for x in s if x["ret"] is not None]
    out = {"fy": hist[-1]["fiscal_year"], "financial": financial, "series": s,
           "measure": "Return on equity" if financial else "Return on invested capital",
           "good": GOOD}
    if len(rets) < 5:
        out.update(name="Too early to tell", desc="Needs at least 5 years of results.", rows=[])
        return out

    rows = []
    ret_label = "Return on equity" if financial else "Return on capital"
    med = statistics.median(rets[-5:])
    if financial:
        v = f"Typically earns {_pct(med)} a year on shareholders' money."
    elif usd and 0 <= med < 1:
        v = f"Typically earns {round(med * 100)} cents a year on every dollar invested in the business."
    else:
        v = f"Typically earns {_pct(med)} a year on the money invested in the business."
    rows.append(_row("returns", "Does it earn high returns on its money?", ["Low", "Average", "High"],
                     0 if med < 0.08 else 1 if med < 0.15 else 2, v, [[ret_label, "ret", "pct"]], 2))

    k, n = sum(r >= GOOD for r in rets), len(rets)
    rows.append(_row("lasting", "Has it kept that up for years?", ["Rarely", "Most years", "Every year"],
                     2 if k == n else 1 if k / n >= 0.6 else 0,
                     f"Above {_pct(GOOD)} in {k} of the last {n} years.", [[ret_label, "ret", "pct"]], 2))

    last = s[-1]
    for key, col, name in (("gm", "gross_margin", "Gross margin"),
                           ("om", "net_margin" if financial else "operating_margin",
                            "Profit margin" if financial else "Operating margin")):
        mine, theirs = last.get(key), (peer or {}).get(col)
        if mine is None or theirs is None:
            continue
        d = mine - theirs
        grp = (peer or {}).get("group") or "industry"
        rows.append(_row("rivals", "Is it more profitable than its rivals?", ["Less", "About the same", "More"],
                         2 if d >= 0.05 else 1 if d >= -0.05 else 0,
                         f"{name} of {_pct(mine)}, vs {_pct(theirs)} for the typical company in {grp}.",
                         [[name, key, "pct"]]))
        break

    mine = revenue_cagr(hist)
    if mine is not None and industry_growth is not None:
        d = mine - industry_growth
        rows.append(_row("share", "Is it growing faster than its industry?", ["Slower", "About the same", "Faster"],
                         2 if d >= 0.03 else 1 if d >= -0.03 else 0,
                         f"Sales {'up' if mine >= 0 else 'down'} {_pct(abs(mine))} a year over 5 years, "
                         f"vs {_pct(industry_growth)} for its industry.",
                         [["Sales growth", "growth", "signed"]]))

    oms = [x["om"] for x in s if x["om"] is not None]
    if len(oms) >= 5:
        sd = statistics.pstdev(oms)
        name = "profit margin" if financial else "operating margin"
        rows.append(_row("steady", "Do its margins hold steady?", ["Swing a lot", "Fairly steady", "Very steady"],
                         2 if sd < 0.03 else 1 if sd < 0.07 else 0,
                         f"Its {name} ranged from {_pct(min(oms))} to {_pct(max(oms))} over the last {len(oms)} years.",
                         [[name.capitalize(), "om", "pct"]]))

    got = sum(r["on"] * r["weight"] for r in rows)
    score = got / sum(2 * r["weight"] for r in rows)
    on = {r["key"]: r["on"] for r in rows}
    if score >= 0.75 and on["returns"] == 2 and on["lasting"] >= 1:
        name, desc = "Strong moat", "High returns year after year. Rivals haven't been able to compete them away."
    elif score >= 0.45:
        name, desc = "Some moat", "Some signs of a lasting edge, but not across the board."
    else:
        name, desc = "No clear moat", "Nothing in the numbers points to a lasting edge over rivals."
    out.update(name=name, desc=desc, score=round(score, 2), rows=rows)
    return out
