"""
Statement measures for the screener, from the financials table (SEC XBRL: 11 fiscal years and 12
quarters per company): trailing-twelve-month totals, growth over quarters and years, growth
streaks, balance-sheet ratios, returns on capital, quality scores (Piotroski, Sloan) and per-share
values on today's share basis.

Per-share values and share counts are put on today's basis with the stock's splits: SEC keeps a
period's figure as last reported, and a period stops being reported (as a prior-year comparative)
about two years after a fiscal year ends, one year after a quarter. A split after that wasn't
applied to it, so it is applied here. A share count that still jumps after that (a split we don't
know about) ends the series there rather than show a fake 10x change.
"""
import math
from datetime import date, timedelta

A_FIELDS = ["revenue", "cost_of_revenue", "gross_profit", "operating_income", "net_income", "ebitda", "d_and_a",
            "interest_expense", "income_tax", "eps_diluted", "op_cash_flow", "capex", "free_cash_flow",
            "dividends_per_share", "total_assets", "current_assets", "total_liabilities", "current_liabilities",
            "equity", "cash", "total_debt", "shares_out", "sbc", "ncf_investing", "ncf_financing", "ncf_net",
            "net_borrowing", "pretax_income", "inventory", "receivables", "payables", "ppe", "retained_earnings",
            "short_investments", "long_debt", "goodwill", "intangibles", "rnd", "buybacks", "dividends_paid",
            "shares_diluted", "filed"]
FLOW = ["revenue", "cost_of_revenue", "gross_profit", "operating_income", "net_income", "ebitda", "d_and_a",
        "interest_expense", "income_tax", "eps_diluted", "op_cash_flow", "capex", "free_cash_flow", "sbc",
        "ncf_investing", "ncf_financing", "ncf_net", "net_borrowing", "pretax_income", "rnd", "dividends_paid",
        "buybacks"]


def ratio_of(s):
    """Yahoo split ratio "4:1" -> 4.0, "1:10" -> 0.1."""
    try:
        a, b = str(s).split(":")
        a, b = float(a), float(b)
        return a / b if a > 0 and b > 0 else None
    except (ValueError, TypeError):
        return None


def split_factors(rows, splits, latest_filed, years_reported):
    """rows: newest first (period_end, shares_diluted). splits: [(date, ratio)]. Factor per row
    (multiply share counts, divide per-share values), or None once the basis can't be trusted.
    A period was last reported `years_reported` after it ended, or in the latest filing if sooner."""
    out, prev_sh = [], None
    for r in rows:
        last = r["period_end"] + timedelta(days=round(365.25 * years_reported) + 75)
        if latest_filed and latest_filed < last:
            last = latest_filed
        f = 1.0
        for d, x in splits:
            if d > last:
                f *= x
        sh = r.get("shares_diluted")
        if sh and sh > 0:
            sh *= f
            if prev_sh and not 0.6 <= prev_sh / sh <= 1.7:   # unexplained jump: stop here
                out.extend([None] * (len(rows) - len(out)))
                return out
            prev_sh = sh
        out.append(f)
    return out


def _g(a, b):
    """Growth from a to b; only from a positive base."""
    return b / a - 1 if a is not None and b is not None and a > 0 else None


def _cagr(a, b, years):
    return (b / a) ** (1 / years) - 1 if a and b and a > 0 and b > 0 and years > 0 else None


def _div(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def _ago(rows, end, years, tol=50):
    """Row whose period ended about `years` before `end`."""
    t = end - timedelta(days=round(365.25 * years))
    return next((r for r in rows if abs((r["period_end"] - t).days) <= tol), None)


def _contig(qs):
    """Leading run of quarters with no gaps (newest first)."""
    run = qs[:1]
    for b in qs[1:]:
        a = run[-1]
        if not a.get("period_start") or abs((a["period_start"] - b["period_end"]).days) > 10:
            break
        run.append(b)
    return run


def _ttm(qs, f, off=0):
    q = qs[off:off + 4]
    if len(q) < 4:
        return None
    v = [x.get(f) for x in q]
    return sum(v) if all(x is not None for x in v) else None


def _streak(vals):
    """Consecutive increases counting back from the newest (vals newest first)."""
    n = 0
    for a, b in zip(vals, vals[1:]):
        if a is None or b is None or a <= b:
            break
        n += 1
    return n


def _q_streak(qs, f):
    """Consecutive quarters (newest back) above the same quarter a year earlier."""
    n = 0
    for q in qs:
        p = _ago(qs, q["period_end"], 1, 20)
        if p is None or q.get(f) is None or p.get(f) is None or q[f] <= p[f]:
            break
        n += 1
    return n


def _run(vals, test):
    n = 0
    for v in vals:
        if v is None or not test(v):
            break
        n += 1
    return n


def _roic(r):
    oi, eq, debt, cash = r.get("operating_income"), r.get("equity"), r.get("total_debt"), r.get("cash")
    if None in (oi, eq, debt):
        return None
    t = _div(r.get("income_tax"), r.get("pretax_income"))
    t = t if t is not None and 0 <= t <= 0.5 else 0.21
    ic = eq + debt - (cash or 0)
    return oi * (1 - t) / ic if ic > 0 else None


def compute(A, Q, splits=()):
    """A, Q: annual and quarterly rows (dicts with A_FIELDS + period_end, period_start), any order.
    splits: [(date, ratio)] ascending. Returns {measure: value}."""
    A = sorted(A, key=lambda r: r["period_end"], reverse=True)
    Q = _contig(sorted((q for q in Q if q.get("period_start")), key=lambda r: r["period_end"], reverse=True))
    if not A and not Q:
        return {}
    filed = [r["filed"] for r in A + Q if r.get("filed")]
    latest_filed = max(filed) if filed else None
    fa = split_factors(A, splits, latest_filed, 2)
    fq = split_factors(Q, splits, latest_filed, 1)
    adj = lambda r, f, k, per_share: (None if f is None or r.get(k) is None else r[k] / f if per_share else r[k] * f)
    for rows, fs in ((A, fa), (Q, fq)):
        for r, f in zip(rows, fs):
            r["eps"] = adj(r, f, "eps_diluted", True)
            r["dps"] = adj(r, f, "dividends_per_share", True)
            r["sh"] = adj(r, f, "shares_diluted", False)
            r["sho"] = adj(r, f, "shares_out", False)
    la, lq = (A[0] if A else None), (Q[0] if Q else None)
    use_q = lq is not None and (la is None or lq["period_end"] >= la["period_end"])
    bs = lq if use_q else la
    o = {}

    def ttm(f, prior=False):   # as jobs/financials.py builds fundamentals
        if use_q:
            v = _ttm(Q, f, 4 if prior else 0)
            if v is not None or prior:
                return v
        if prior:
            return A[1].get(f) if len(A) > 1 else None
        return la.get(f) if la else None

    t = {f: ttm(f) for f in FLOW}
    p = {f: ttm(f, True) for f in ("revenue", "net_income", "operating_income", "free_cash_flow", "op_cash_flow")}
    o["_eps_ttm"] = ttm("eps")
    o["report_date"] = latest_filed.isoformat() if latest_filed else None
    o["last_10k"] = la["filed"].isoformat() if la and la.get("filed") else None
    rev, ni = t["revenue"], t["net_income"]

    # amounts (TTM) and margins
    o["gp"], o["op_income"], o["ocf"], o["da"] = t["gross_profit"], t["operating_income"], t["op_cash_flow"], t["d_and_a"]
    o["ebit"] = (t["pretax_income"] + t["interest_expense"]) if t["pretax_income"] is not None and t["interest_expense"] is not None else t["operating_income"]
    o["capex"] = abs(t["capex"]) if t["capex"] is not None else None
    o["cfi"], o["cff"], o["net_cf"], o["net_borrowing"] = t["ncf_investing"], t["ncf_financing"], t["ncf_net"], t["net_borrowing"]
    o["sbc"], o["rnd"], o["tax"], o["pretax"] = t["sbc"], t["rnd"], t["income_tax"], t["pretax_income"]
    if rev and rev > 0:
        for k, v in (("pretax_margin", t["pretax_income"]), ("ebitda_margin", t["ebitda"]), ("ebit_margin", o["ebit"]),
                     ("sbc_pct", t["sbc"]), ("tax_rev", t["income_tax"]), ("capex_rev", o["capex"])):
            m = _div(v, rev)
            o[k] = m if m is not None and -10 <= m <= 10 else None
    o["tax_rate"] = _div(t["income_tax"], t["pretax_income"]) if (t["pretax_income"] or 0) > 0 else None
    if o["tax_rate"] is not None and not -1 <= o["tax_rate"] <= 1:
        o["tax_rate"] = None
    if t["op_cash_flow"] is not None and t["sbc"] is not None:
        o["ocf_sbc"] = t["op_cash_flow"] - t["sbc"]
    if t["free_cash_flow"] is not None and t["sbc"] is not None:
        o["fcf_sbc"] = t["free_cash_flow"] - t["sbc"]
    o["capex_da"] = _div(o["capex"], t["d_and_a"]) if (t["d_and_a"] or 0) > 0 else None
    o["fcf_payout"] = _div(t["dividends_paid"], t["free_cash_flow"]) if (t["free_cash_flow"] or 0) > 0 and t["dividends_paid"] else None
    if o["fcf_payout"] is not None and o["fcf_payout"] > 10:
        o["fcf_payout"] = None

    # growth: TTM vs the year before, latest quarter vs a year earlier and vs the quarter before
    def qv(f, i=0):
        return Q[i].get(f) if len(Q) > i else None

    def q_yoy(f):
        if not Q:
            return None
        prev = _ago(Q, Q[0]["period_end"], 1, 20)
        return _g(prev.get(f) if prev else None, Q[0].get(f))

    def ann(f, years):
        if not A:
            return None
        old = _ago(A, A[0]["period_end"], years)
        return _cagr(old.get(f) if old else None, A[0].get(f), years)

    o["rev_g_qy"], o["rev_qoq"], o["rev_10y"] = q_yoy("revenue"), _g(qv("revenue", 1), qv("revenue")), ann("revenue", 10)
    o["rev_q_streak"] = _q_streak(Q, "revenue") if Q else None
    o["ni_growth"], o["ni_g_qy"], o["ni_qoq"] = _g(p["net_income"], ni), q_yoy("net_income"), _g(qv("net_income", 1), qv("net_income"))
    o["ni_3y"], o["ni_5y"] = ann("net_income", 3), ann("net_income", 5)
    o["ni_streak"] = _streak([r.get("net_income") for r in A]) if A else None
    o["ni_q_streak"] = _q_streak(Q, "net_income") if Q else None
    o["profit_run_y"] = _run([r.get("net_income") for r in A], lambda v: v > 0) if A else None
    o["profit_run_q"] = _run([q.get("net_income") for q in Q], lambda v: v > 0) if Q else None
    o["eps_g_qy"], o["eps_qoq"] = q_yoy("eps"), _g(qv("eps", 1), qv("eps"))
    o["eps_3y_adj"], o["eps_5y"], o["eps_10y"] = ann("eps", 3), ann("eps", 5), ann("eps", 10)
    o["eps_streak"] = _streak([r.get("eps") for r in A]) if A else None
    o["eps_q_streak"] = _q_streak(Q, "eps") if Q else None
    o["gp_g_qy"], o["gp_3y"], o["gp_5y"] = q_yoy("gross_profit"), ann("gross_profit", 3), ann("gross_profit", 5)
    o["oi_growth"], o["oi_g_qy"] = _g(p["operating_income"], t["operating_income"]), q_yoy("operating_income")
    o["oi_3y"], o["oi_5y"] = ann("operating_income", 3), ann("operating_income", 5)
    o["fcf_growth"], o["fcf_g_qy"] = _g(p["free_cash_flow"], t["free_cash_flow"]), q_yoy("free_cash_flow")
    o["fcf_qoq"], o["fcf_5y"] = _g(qv("free_cash_flow", 1), qv("free_cash_flow")), ann("free_cash_flow", 5)
    o["ocf_growth"], o["ocf_g_qy"] = _g(p["op_cash_flow"], t["op_cash_flow"]), q_yoy("op_cash_flow")
    o["ocf_qoq"] = _g(qv("op_cash_flow", 1), qv("op_cash_flow"))
    o["ocf_3y"], o["ocf_5y"], o["ocf_10y"] = ann("op_cash_flow", 3), ann("op_cash_flow", 5), ann("op_cash_flow", 10)
    o["div_3y_adj"], o["div_5y_adj"], o["div_10y"] = ann("dps", 3), ann("dps", 5), ann("dps", 10)

    # balance sheet (latest report)
    if bs:
        g = bs.get
        cash_all = (g("cash") or 0) + (g("short_investments") or 0) if g("cash") is not None else None
        o.update({"assets": g("total_assets"), "equity": g("equity"), "cur_assets": g("current_assets"),
                  "cur_liab": g("current_liabilities"), "liabilities": g("total_liabilities"), "ppe": g("ppe"),
                  "goodwill": g("goodwill"), "total_cash": cash_all, "inventory": g("inventory")})
        if g("total_assets") is not None and g("current_assets") is not None:
            o["lt_assets"] = g("total_assets") - g("current_assets")
        if g("total_liabilities") is not None and g("current_liabilities") is not None:
            o["lt_liab"] = g("total_liabilities") - g("current_liabilities")
        if g("equity") is not None:
            o["tbv"] = g("equity") - (g("goodwill") or 0) - (g("intangibles") or 0)
        if g("current_assets") is not None and g("current_liabilities") is not None:
            o["wc"] = g("current_assets") - g("current_liabilities")
            short_debt = (g("total_debt") or 0) - (g("long_debt") or 0) if g("total_debt") is not None else 0
            o["nwc"] = (g("current_assets") - (cash_all or 0)) - (g("current_liabilities") - max(0, short_debt))
            if (g("current_liabilities") or 0) > 0 and cash_all is not None:
                o["quick_ratio"] = (cash_all + (g("receivables") or 0)) / g("current_liabilities")
        debt = g("total_debt")
        nd = debt - cash_all if None not in (debt, cash_all) else None
        o["net_cash"] = -nd if nd is not None else None
        fcf, ebitda, eq = t["free_cash_flow"], t["ebitda"], g("equity")
        o["debt_fcf"] = _div(debt, fcf) if debt is not None and (fcf or 0) > 0 else None
        o["nd_fcf"] = _div(nd, fcf) if nd is not None and (fcf or 0) > 0 else None
        o["nd_ebitda"] = _div(nd, ebitda) if nd is not None and (ebitda or 0) > 0 else None
        o["nd_equity"] = _div(nd, eq) if nd is not None and (eq or 0) > 0 else None
        o["cash_debt"] = _div(cash_all, debt) if cash_all is not None and (debt or 0) > 0 else None
        ta = g("total_assets")
        if ta and ta > 0:
            o["asset_turnover"] = _div(rev, ta)
            o["gp_assets"] = _div(t["gross_profit"], ta)
            if ni is not None and t["op_cash_flow"] is not None and t["ncf_investing"] is not None:
                o["sloan"] = (ni - t["op_cash_flow"] - t["ncf_investing"]) / ta
            cl = g("current_liabilities")
            if o["ebit"] is not None and cl is not None and ta - cl > 0:
                o["roce"] = o["ebit"] / (ta - cl)
        if (g("inventory") or 0) > 0 and t["cost_of_revenue"]:
            o["inv_turnover"] = t["cost_of_revenue"] / g("inventory")
            o["dio"] = g("inventory") / t["cost_of_revenue"] * 365
        if rev and rev > 0:
            if g("receivables") is not None:
                o["dso"] = g("receivables") / rev * 365
            if o.get("wc") and o["wc"] > 0:
                o["wc_turnover"] = rev / o["wc"]
        if g("payables") is not None and (t["cost_of_revenue"] or 0) > 0:
            o["dpo"] = g("payables") / t["cost_of_revenue"] * 365
        if all(o.get(k) is not None for k in ("dso", "dio", "dpo")):
            o["ccc"] = o["dso"] + o["dio"] - o["dpo"]
        o["_shares"] = bs.get("sho") or bs.get("sh")
        o["_re"], o["_int"] = g("retained_earnings"), t["interest_expense"]
        # growth of debt and net cash against a year (and a quarter) earlier
        rows = Q if use_q else A
        yr = _ago(rows, bs["period_end"], 1, 50)
        o["debt_g_yoy"] = _g(yr.get("total_debt") if yr else None, debt)
        o["debt_g_qoq"] = _g(Q[1].get("total_debt"), Q[0].get("total_debt")) if use_q and len(Q) > 1 else None
        if yr and None not in (yr.get("cash"), yr.get("total_debt"), nd):
            prior_nc = (yr.get("cash") or 0) + (yr.get("short_investments") or 0) - yr["total_debt"]
            o["net_cash_g"] = _g(prior_nc, -nd)
        if use_q and len(Q) > 1 and Q[0].get("sho") and Q[1].get("sho"):
            o["shares_qoq"] = Q[0]["sho"] / Q[1]["sho"] - 1
    o["debt_3y"], o["debt_5y"] = ann("total_debt", 3), ann("total_debt", 5)

    # per share on today's basis (annual), and its growth
    for r in A:
        r["bvps"] = r["equity"] / r["sh"] if r.get("equity") is not None and r.get("sh") else None
    o["bvps_3y"], o["bvps_5y"], o["bvps_10y"] = ann("bvps", 3), ann("bvps", 5), ann("bvps", 10)

    # returns over five years, return on capital and its change
    for r in A:
        r["roic"] = _roic(r)
    def avg5(f):
        vals = [f(r) for r in A[:5]]
        vals = [v for v in vals if v is not None]
        return sum(vals) / len(vals) if len(vals) >= 3 else None
    o["roe_5y"] = avg5(lambda r: _div(r.get("net_income"), r.get("equity")) if (r.get("equity") or 0) > 0 else None)
    o["roa_5y"] = avg5(lambda r: _div(r.get("net_income"), r.get("total_assets")) if (r.get("total_assets") or 0) > 0 else None)
    o["roic_5y"] = avg5(lambda r: r["roic"])
    for n in (3, 5, 10):
        old = _ago(A, A[0]["period_end"], n) if A else None
        o[f"roic_chg_{n}y"] = A[0]["roic"] - old["roic"] if old and A[0]["roic"] is not None and old["roic"] is not None else None
    # the usual profit margin: the middle one of the last five years, so one boom or one bad year doesn't move it
    nm = sorted(r["net_income"] / r["revenue"] for r in A[:5] if r.get("net_income") is not None and (r.get("revenue") or 0) > 0)
    if len(nm) >= 3:
        o["nm_5y"] = max(-5.0, min(5.0, (nm[(len(nm) - 1) // 2] + nm[len(nm) // 2]) / 2))
    for k in ("roe_5y", "roa_5y", "roic_5y"):
        if o[k] is not None and abs(o[k]) > 5:
            o[k] = None
    nis = [r.get("net_income") for r in A[:10]]
    if len(nis) == 10 and all(v is not None for v in nis):
        o["_ni_10y_avg"] = sum(nis) / 10

    # Piotroski F-score (latest fiscal year against the one before)
    if len(A) > 1:
        a, b = A[0], A[1]
        need = ("net_income", "op_cash_flow", "total_assets", "revenue", "current_assets", "current_liabilities")
        if all(a.get(k) is not None and b.get(k) is not None for k in need) and a["total_assets"] > 0 and b["total_assets"] > 0 \
                and b["current_liabilities"] > 0 and a["current_liabilities"] > 0:
            roa, roa0 = a["net_income"] / a["total_assets"], b["net_income"] / b["total_assets"]
            lev, lev0 = (a.get("long_debt") or 0) / a["total_assets"], (b.get("long_debt") or 0) / b["total_assets"]
            cr, cr0 = a["current_assets"] / a["current_liabilities"], b["current_assets"] / b["current_liabilities"]
            gm = _div(a.get("gross_profit"), a["revenue"]) if a["revenue"] > 0 else None
            gm0 = _div(b.get("gross_profit"), b["revenue"]) if b["revenue"] > 0 else None
            at, at0 = a["revenue"] / a["total_assets"], b["revenue"] / b["total_assets"]
            o["piotroski"] = sum([roa > 0, a["op_cash_flow"] > 0, roa > roa0, a["op_cash_flow"] > a["net_income"],
                                  lev <= lev0, cr > cr0,
                                  bool(a.get("sh") and b.get("sh") and a["sh"] <= b["sh"] * 1.001),
                                  bool(gm is not None and gm0 is not None and gm > gm0), at > at0])
    return o


def eps_history(A, splits):
    """[(period_end, eps on today's basis)] for annual rows, newest first (for average P/E)."""
    A = sorted(A, key=lambda r: r["period_end"], reverse=True)
    filed = [r["filed"] for r in A if r.get("filed")]
    fs = split_factors(A, splits, max(filed) if filed else None, 2)
    return [(r["period_end"], r["eps_diluted"] / f) for r, f in zip(A, fs)
            if f is not None and r.get("eps_diluted") is not None]


def sales_history(A, Q, splits):
    """[(period_end, sales per share on today's basis)], oldest first: every fiscal year, then the last four quarters
    when they end later."""
    A, Q = (sorted(x, key=lambda r: r["period_end"], reverse=True) for x in (A, Q))
    filed = [r["filed"] for r in A + Q if r.get("filed")]
    last = max(filed) if filed else None
    out = [(r["period_end"], r["revenue"] / (r["shares_diluted"] * f)) for r, f in zip(A, split_factors(A, splits, last, 2))
           if f and (r.get("shares_diluted") or 0) > 0 and (r.get("revenue") or 0) > 0]
    ttm = _ttm(Q, "revenue")
    if ttm and ttm > 0 and (not out or Q[0]["period_end"] > out[0][0]):
        f = split_factors(Q[:1], splits, last, 1)[0]
        if f and (Q[0].get("shares_diluted") or 0) > 0:
            out.insert(0, (Q[0]["period_end"], ttm / (Q[0]["shares_diluted"] * f)))
    return out[::-1]


def parse_splits(js):
    """price_long.splits JSON list [[date, "4:1"], ...] -> [(date, 4.0)] ascending."""
    out = []
    for d, s in js or []:
        x = ratio_of(s)
        if x and x != 1:
            out.append((date.fromisoformat(d) if isinstance(d, str) else d, x))
    return sorted(out)


def finite(v):
    return v if v is None or not isinstance(v, float) or math.isfinite(v) else None
