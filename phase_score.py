"""Company lifecycle phase from up to 20 years of annual figures (annual_history).

Six phases: 1 Startup, 2 Hypergrowth, 3 Self-funding, 4 Scaling profits,
5 Mature, 6 Declining. Each year is classified from a trailing window
(growth over up to 3 years, margins, free cash flow, cash paid out), which
also gives the "how it got here" timeline.
"""
import re
import statistics

PHASES = {
    1: ("Startup", "Building the product. Little or no revenue yet."),
    2: ("Hypergrowth", "Sales growing fast, still burning cash to grow."),
    3: ("Self-funding", "Still growing fast, now paying its own way."),
    4: ("Scaling profits", "Profits growing faster than sales."),
    5: ("Mature", "Slow growth, steady profits."),
    6: ("Declining", "Sales shrinking year after year."),
}
FINANCIAL_RE = re.compile(r"bank|savings|insur|broker|credit|financ|lending|mortgage|trust", re.I)
TINY_REVENUE = 25e6     # below this (USD) a loss-making company is still a startup


def _cagr(a, b, years):
    if a is None or b is None or a <= 0 or b <= 0 or years <= 0:
        return None
    return (b / a) ** (1 / years) - 1


def _margin(r, field):
    rev = r.get("revenue")
    v = r.get(field)
    return v / rev if v is not None and rev and rev > 0 else None


def _fcf(r, financial):
    if financial:
        return r.get("net_income")
    if r.get("op_cash_flow") is None:
        return None
    return r["op_cash_flow"] - (r.get("capex") or 0)


def _returned(r):
    b, d = r.get("buybacks"), r.get("dividends_paid")
    return None if b is None and d is None else abs(b or 0) + abs(d or 0)


def metrics(hist, i, financial=False):
    """Inputs for year hist[i] (hist oldest first), from a window of up to 3 earlier years."""
    cur = hist[i]
    back = min(3, i)
    base = hist[i - back] if back else None
    g = _cagr(base.get("revenue"), cur.get("revenue"), back) if base else None
    # banks that report no revenue line: profit growth stands in for sales growth
    proxy = financial and cur.get("revenue") is None and cur.get("net_income") is not None
    if proxy:
        g = _cagr(base.get("net_income"), cur["net_income"], back) if base else None
    g5 = _cagr(hist[i - 5].get("revenue"), cur.get("revenue"), 5) if i >= 5 else None
    om = _margin(cur, "operating_income")
    if om is None:
        om = _margin(cur, "net_income")
    om_prev = (_margin(base, "operating_income") if base else None)
    if om_prev is None and base:
        om_prev = _margin(base, "net_income")
    fcf = _fcf(cur, financial)
    fcf_m = fcf / cur["revenue"] if fcf is not None and cur.get("revenue") else None
    window = hist[max(0, i - 2): i + 1]
    fcf3 = [_fcf(r, financial) for r in window]
    ret3 = [_returned(r) for r in window]
    payout = None
    if all(v is not None for v in fcf3) and sum(fcf3) > 0 and any(v is not None for v in ret3):
        payout = sum(v or 0 for v in ret3) / sum(fcf3)
    if proxy:
        fcf_m = 1.0 if cur["net_income"] > 0 else -1.0   # sign only: profitable or not
    return {"g": g, "g5": g5, "years": back, "om": om, "om_prev": om_prev, "fcf_m": fcf_m,
            "payout": payout, "revenue": cur.get("revenue"), "proxy": proxy,
            "profitable": (cur.get("net_income") or 0) > 0}


def classify(m, usd=True):
    """Phase number (1-6) for one year's metrics, or None when it fits no phase."""
    g, rev = m["g"], m["revenue"]
    if not m["proxy"] and (not rev or rev <= 0):
        return 1 if not m["profitable"] else None   # no sales yet
    cash = m["fcf_m"] if m["fcf_m"] is not None else m["om"]
    if cash is None:
        return None
    # negative free cash flow from heavy investment (e.g. data centers) isn't "burning cash"
    # when the business itself is solidly profitable
    losing = cash < 0 and not (m["om"] is not None and m["om"] >= 0.05)
    if not m["proxy"] and usd and rev < TINY_REVENUE and losing:
        return 1
    if g is None:
        return None
    if g <= -0.03 and (g <= -0.08 if m["g5"] is None else m["g5"] <= 0):
        return 6
    if losing:
        if g >= 0.15:
            return 2
        return 6 if g < 0 else None   # losing money while growing slowly fits no phase
    om = m["om"] if m["om"] is not None else cash
    if om < 0:
        return 3 if g >= 0.10 else 5   # cash positive, not yet profitable on paper
    if g >= 0.15:
        return 3 if cash < 0.08 and om < 0.08 else 4
    if g >= 0.07:
        return 5 if (m["payout"] or 0) >= 0.75 else 4
    return 5


def _clamp(v):
    return max(0.0, min(1.0, v))


def progress(m, p):
    """How far through its phase (0 = just entered, 1 = about to leave)."""
    g = m["g"] or 0
    cash = m["fcf_m"] if m["fcf_m"] is not None else (m["om"] or 0)
    om = m["om"] if m["om"] is not None else cash
    if p == 1:
        return 0.3 if not m["revenue"] else 0.75
    if p == 2:   # cash burn shrinking toward break-even
        return _clamp((cash + 0.6) / 0.6)
    if p == 3:   # paper losses shrinking toward a real profit
        return (_clamp((om + 0.3) / 0.38) + _clamp(cash / 0.2)) / 2
    if p == 4:   # growth slowing toward mature rates
        return _clamp(1 - (g - 0.07) / 0.30)
    if p == 5:   # growth fading toward zero
        return _clamp((0.10 - g) / 0.12)
    if p == 6:   # how steep the shrinking is
        return _clamp(-g / 0.15)
    return 0.5


def stage(t):
    return "Early" if t < 0.34 else "Late" if t > 0.66 else "Mid"


def whole_shares(counts):
    """Yearly share counts, all in single shares: some years are filed in thousands or millions of shares (McDonald's)."""
    have = [c for c in counts if c and c > 0]
    if len(have) < 2:
        return list(counts)
    top = max(have)
    big = [c for c in have if c > top / 300]
    ref = top if len(big) > 1 or len(have) == 2 else statistics.median(c for c in have if c != top)   # one alone up there is the wrong one

    def one(c):
        if not c or c <= 0 or ref / 300 < c < ref * 300:
            return c
        return next((c * f for f in (1e3, 1e6, 1e-3, 1e-6) if ref / 5 < c * f < ref * 5), None)
    return [one(c) for c in counts]


def level_splits(counts, profits):
    """Yearly share counts of a company listed abroad, oldest first, on its newest shares. Known splits are those of its
    US shares (ADRs); one of its own shares shows only as a count that becomes 3, 5 or 10 times the year before's (or a
    tenth) while it earns a profit. A company that sells that many new shares is losing money."""
    out = list(counts)
    k, after = 1, None      # what the years before a split are multiplied by; the year after
    for i in range(len(out) - 1, -1, -1):
        if not out[i]:
            continue
        out[i] *= k
        if after is not None:
            q = out[after] / out[i]
            n = round(max(q, 1 / q))
            if n >= 3 and abs(max(q, 1 / q) / n - 1) <= 0.05 and (profits[i] or 0) > 0 and (profits[after] or 0) > 0:
                f = n if q > 1 else 1 / n
                out[i] *= f
                before = next((c * k for c in reversed(out[:i]) if c), None)
                if not (before and 2 / 3 < before / out[after] < 1.5):   # else that one year alone is off
                    k *= f
        after = i
    return out


def series(hist, financial=False, n=10):
    """Per-year figures for the proof charts (newest n years)."""
    out = []
    for i, r in enumerate(hist):
        prev = hist[i - 1] if i else None
        g = None
        if prev and prev.get("revenue") and r.get("revenue") and prev["revenue"] > 0:
            g = r["revenue"] / prev["revenue"] - 1
        earned = "net_income" if financial or r.get("operating_income") is None else "operating_income"
        out.append({"fy": r["fiscal_year"], "growth": g, "revenue": r.get("revenue"), "profit": r.get(earned), "margin": _margin(r, earned),
                    "fcf": None if financial else (lambda f: f / r["revenue"] if f is not None and r.get("revenue") else None)(_fcf(r, False)),
                    "returned": _returned(r),
                    "rnd": None if financial else r.get("rnd"),
                    "buybacks": abs(r["buybacks"]) if r.get("buybacks") is not None else None,
                    "dividends": abs(r["dividends_paid"]) if r.get("dividends_paid") is not None else None,
                    "shares": r.get("shares_diluted"),
                    "ocf": None if financial else r.get("op_cash_flow"),
                    "capex": abs(r["capex"]) if not financial and r.get("capex") is not None else None,
                    "debt_change": None if financial else _debt_change(prev, r)})
    return out[-n:]


def _debt_change(prev, r):
    """How much the total debt grew over the year (below zero: paid down); None without both year ends."""
    a, b = (prev or {}).get("total_debt"), r.get("total_debt")
    return None if a is None or b is None else b - a


def _pct(v, signed=False):
    s = f"{v * 100:+.0f}%" if signed else f"{v * 100:.0f}%"
    return s.replace("-", "−")


def evidence(m, financial=False):
    rows = []
    if m["g"] is not None:
        label = "Profit growth" if m["proxy"] else "Sales growth"
        span = f"over {m['years']} years" if m["years"] > 1 else "last year"
        rows.append([label, f"{_pct(m['g'], True)} a year", span])
    if m["om"] is not None:
        change = ""
        if m["om_prev"] is not None and abs(m["om"] - m["om_prev"]) >= 0.01:
            change = f"{'up' if m['om'] > m['om_prev'] else 'down'} from {_pct(m['om_prev'])}"
        rows.append(["Profit margin" if financial else "Operating margin", _pct(m["om"]), change])
    if not financial and m["fcf_m"] is not None:
        rows.append(["Free cash flow", _pct(m["fcf_m"]), "of sales"])
    if m["payout"] is not None:
        rows.append(["Paid to shareholders", _pct(min(m["payout"], 9.99)),
                     "of profit, 3 years" if financial else "of free cash flow, 3 years"])
    return rows


def _nums(m, r):
    r4 = lambda v: None if v is None else round(v, 4)
    return {"fy": r["fiscal_year"], "g": r4(m["g"]), "om": r4(m["om"]),
            "fcf": None if m["proxy"] else r4(m["fcf_m"]), "payout": r4(m["payout"])}


def phase(hist, sector=None, industry=None, currency="USD"):
    """hist: annual_history rows, oldest first."""
    hist = [r for r in hist if r.get("revenue") is not None or r.get("net_income") is not None]
    # a newest year without revenue when earlier years have it is a filing quirk: skip it
    while len(hist) > 1 and hist[-1].get("revenue") is None and any(r.get("revenue") for r in hist[:-1]):
        hist = hist[:-1]
    if not hist:
        return None
    financial = sector == "Financial" and bool(FINANCIAL_RE.search(industry or ""))
    usd = (currency or "USD") == "USD"
    timeline = []
    for i in range(len(hist)):
        mi = metrics(hist, i, financial)
        p = classify(mi, usd)
        timeline.append({"fy": hist[i]["fiscal_year"], "phase": p,
                         "t": round(progress(mi, p), 2) if p else None})
    m = metrics(hist, len(hist) - 1, financial)
    p = timeline[-1]["phase"]
    out = {"phase": p, "fy": hist[-1]["fiscal_year"], "evidence": evidence(m, financial),
           "timeline": timeline[-12:], "years": len(hist), "financial": financial,
           "series": series(hist, financial), "now": _nums(m, hist[-1])}
    if p:
        out["name"], out["desc"] = PHASES[p]
        out["t"] = timeline[-1]["t"]
        out["stage"] = stage(out["t"])
    elif m["g"] is None:
        out["name"], out["desc"] = "Too new to tell", "Needs at least two years of results."
    else:
        out["name"], out["desc"] = "Unclear", "Losing money while growing slowly. Doesn't fit a normal phase."
    return out
