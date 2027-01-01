"""Screener table: one row per active US stock, ~120 metrics, built from data we already store.

build() returns {"as_of", "keys", "cols": {key: [values in row order]}}. The column catalog
(labels, categories, formats) lives in screener-lib.js; keys here must match it.

matches() runs a screen's filters on the server (new-match alerts), with the same rules as
screener-lib.js.
"""
import bisect
import datetime as dt
import math

import business_score
import customer_split
import forecast
import ownership
import phase_score
import screener_more

CAPS = [(200e9, "mega"), (10e9, "large"), (2e9, "mid"), (300e6, "small"), (50e6, "micro"), (0, "nano")]

# The free screener filters on what the common free screeners offer; every other column is the
# advanced screener (plan feature "advanced_screener", Keyn Unlocked). /api/screener/data leaves paid
# columns out for users without it; screener-lib.js has the same FREE list: keep the two the same.
FREE_KEYS = frozenset((
    "sector", "industry", "exchange", "country", "cap", "market_cap", "in_index", "ipo_date",
    "price", "change_pct", "volume", "avg_volume", "rel_volume", "low_52w", "high_52w", "gap",
    "perf_1w", "perf_1m", "perf_3m", "perf_6m", "perf_ytd", "perf_1y", "off_high",
    "pe_ttm", "pe_fwd", "peg", "ps", "pb", "p_fcf", "ev_ebitda",
    "div_yield", "payout",
    "gross_margin", "op_margin", "net_margin", "roe", "roa",
    "rev_growth", "eps_growth", "rev_5y", "eps_5y",
    "de", "current_ratio", "quick_ratio",
    "shares_out", "float_shares", "inst_pct", "insider_pct", "short_pct", "short_float", "short_ratio",
    "wall_street", "analysts", "target", "upside", "earnings_at",
    "rsi", "vs_ma20", "vs_ma50", "vs_ma200", "beta_1y",
))


def is_paid(key):
    return key not in FREE_KEYS and key not in ("symbol", "name")


# Columns built from the nightly insider, 13F and analyst tables (see _extras)
EXTRA_KEYS = ("ins_buyers_90", "ins_buy_90", "inst_chg", "inst_holders_chg", "target_chg", "net_upgrades",
              "top_rating", "top_count", "top_target", "top_upside")
TOP_K = 70             # Top Analysts: Wall Street firms with a K score of 70 or more (the top 30% of the analyst leaderboard)
STRONG = {"strong buy", "conviction buy", "top pick", "strong outperform", "strong sell"}


def _cap(v):
    return next((k for lim, k in CAPS if (v or 0) >= lim), "nano")


def _div(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def _cagr(a, b, years):
    """Compound growth from a to b, only when both are positive."""
    if a is None or b is None or a <= 0 or b <= 0 or years <= 0:
        return None
    return (b / a) ** (1 / years) - 1


def _num(v, sig=4):
    """Round to `sig` significant digits so the payload stays small."""
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, int):
        return v
    try:
        v = float(v)   # floats and Decimals; anything else passes through
    except (TypeError, ValueError):
        return v
    if not math.isfinite(v):
        return None
    if v == 0:
        return 0
    return round(v, max(0, sig - 1 - int(math.floor(math.log10(abs(v))))))


def _perf(q, latest_day):
    """Price change since 1 week, 1/3/6 months ago and the start of the year, from price_daily."""
    out = {}
    if not latest_day:
        return out
    targets = {"perf_1w": 7, "perf_1m": 30, "perf_3m": 91, "perf_6m": 182, "perf_1y": 365}
    for key, days in targets.items():
        day = latest_day - dt.timedelta(days=days)
        for r in q("""SELECT DISTINCT ON (symbol) symbol, close FROM price_daily
                      WHERE day <= %s AND day >= %s ORDER BY symbol, day DESC""",
                   (day, day - dt.timedelta(days=6))):
            out.setdefault(r["symbol"], {})[key] = r["close"]
    ye = dt.date(latest_day.year - 1, 12, 31)
    for r in q("""SELECT DISTINCT ON (symbol) symbol, close FROM price_daily
                  WHERE day <= %s AND day >= %s ORDER BY symbol, day DESC""", (ye, ye - dt.timedelta(days=6))):
        out.setdefault(r["symbol"], {})["perf_ytd"] = r["close"]
    return out


PHASE_NAMES = {k: v[0] for k, v in phase_score.PHASES.items()}
VERDICT = {2: "Strong", 1: "Some", 0: "None"}
PREDICT = {2: "Steady", 1: "Mixed", 0: "Volatile"}


def _yoy_chg(a, b):
    return b / a - 1 if a and b is not None and a > 0 else None


def _annual(q):
    """Per company, from up to 20 years of annual_history: long-run growth, dividends, share count,
    spending mix, margin trend, lifecycle phase and how steady sales have been."""
    meta = {r["cik"]: r for r in q("""SELECT DISTINCT ON (cik) cik, sec_sector, sec_industry FROM tickers
                                       WHERE cik IS NOT NULL AND active ORDER BY cik, symbol""")}
    cur_of = {r["cik"]: r["currency"] for r in q("SELECT cik, currency FROM business_facts")}
    out = {}

    def one(cik, rows):
        by = {}
        for r in rows:   # one row per fiscal year, the latest filing wins
            if r["fiscal_year"] is not None:
                by[r["fiscal_year"]] = r
        ys = sorted(by)
        if not ys:
            return
        hist = [by[y] for y in ys]
        last, prev, d = hist[-1], by.get(ys[-1] - 1), {}
        for n in (3, 5):
            if ys[-1] - n in by:
                d[f"rev_{n}y"] = _cagr(by[ys[-1] - n]["revenue"], last["revenue"], n)
        streak = 0   # consecutive years paid, counting back from the latest
        for i, y in enumerate(reversed(ys)):
            if (by[y]["dividends_paid"] or 0) <= 0 or y != ys[-1] - i:
                break
            streak += 1
        d["div_years"] = streak
        if (last["dividends_paid"] or 0) > 0 and (last["net_income"] or 0) > 0:
            d["payout"] = last["dividends_paid"] / last["net_income"]
        # sales up every year, counting back from the latest
        run = 0
        for i in range(len(ys) - 1, 0, -1):
            a, b = by[ys[i - 1]], by[ys[i]]
            if ys[i] - ys[i - 1] != 1 or not a["revenue"] or not b["revenue"] or b["revenue"] <= a["revenue"]:
                break
            run += 1
        d["rev_streak"] = run if last["revenue"] else None
        if prev:
            d["gp_growth"] = _yoy_chg(prev["gross_profit"], last["gross_profit"])
            sh0, sh1 = prev["shares_diluted"], last["shares_diluted"]
            if sh0 and sh1 and 0.5 < sh1 / sh0 < 2:   # outside that, a split the filing didn't restate
                d["shares_1y"] = sh1 / sh0 - 1
        b3 = by.get(ys[-1] - 3)
        if b3:
            sh0, sh1 = b3["shares_diluted"], last["shares_diluted"]
            if sh0 and sh1 and 0.4 < sh1 / sh0 < 2.5:
                d["shares_3y"] = (sh1 / sh0) ** (1 / 3) - 1
            f0, f1 = [(r["op_cash_flow"] - (r["capex"] or 0)) if r["op_cash_flow"] is not None else None for r in (b3, last)]
            d["fcf_3y"] = _cagr(f0, f1, 3)
            g0, g1 = _div(b3["gross_profit"], b3["revenue"]), _div(last["gross_profit"], last["revenue"])
            if g0 is not None and g1 is not None and b3["revenue"] > 0 and last["revenue"] > 0 and -1 <= g0 <= 1 and -1 <= g1 <= 1:
                d["gm_trend"] = g1 - g0
        last5 = [by[y] for y in ys[-5:] if y > ys[-1] - 5]
        if len(last5) == 5 and all(r["net_income"] is not None for r in last5):
            d["profit_years"] = sum(r["net_income"] > 0 for r in last5)
        rev = last["revenue"]
        if rev and rev > 0:
            for k, col in (("rnd_pct", "rnd"), ("sga_pct", "sga")):
                if last[col] is not None and 0 <= last[col] / rev <= 3:
                    d[k] = last[col] / rev
        d["ocf"] = last["op_cash_flow"]
        d["buybacks"] = abs(last["buybacks"]) if last["buybacks"] is not None else None
        d["hist_end"] = last["period_end"]   # foreign filers' history is in their own currency: see build()
        m = meta.get(cik) or {}
        fin = m.get("sec_sector") == "Financial" and bool(phase_score.FINANCIAL_RE.search(m.get("sec_industry") or ""))
        if m.get("sec_industry") not in (None, "", "Blank Checks"):
            ph = [x for x in hist if x["revenue"] is not None or x["net_income"] is not None]
            if ph:
                p = phase_score.classify(phase_score.metrics(ph, len(ph) - 1, fin), (cur_of.get(cik) or "USD") == "USD")
                d["phase"] = PHASE_NAMES.get(p)
            pr = business_score.predictability(hist)["grade"]
            d["predictability"] = PREDICT.get(pr)
            d["recession"] = business_score.worst_recession_growth(hist)
        out[cik] = d

    cur, rows = None, []
    for r in q("""SELECT cik, period_end, fiscal_year, revenue, gross_profit, operating_income, net_income,
                         op_cash_flow, capex, dividends_paid, buybacks, shares_diluted, rnd, sga
                  FROM annual_history ORDER BY cik, period_end"""):
        if r["cik"] != cur:
            if cur is not None and rows:
                one(cur, rows)
            cur, rows = r["cik"], []
        rows.append(r)
    if cur is not None and rows:
        one(cur, rows)

    cur, rows = None, []

    def flush2():
        if cur is None or not rows:
            return
        by = {r["fiscal_year"]: r for r in rows if r["fiscal_year"] is not None}
        ys = sorted(by)
        if not ys:
            return
        last, d = by[ys[-1]], out.setdefault(cur, {})
        if ys[-1] - 3 in by:
            d["eps_3y"] = _cagr(by[ys[-1] - 3]["eps_diluted"], last["eps_diluted"], 3)
            d["div_3y"] = _cagr(by[ys[-1] - 3]["dividends_per_share"], last["dividends_per_share"], 3)
        if ys[-1] - 5 in by:
            d["div_5y"] = _cagr(by[ys[-1] - 5]["dividends_per_share"], last["dividends_per_share"], 5)
        ie = last["interest_expense"]
        if ie and ie > 0 and last["operating_income"] is not None:
            d["int_cover"] = last["operating_income"] / ie

    for r in q("""SELECT cik, fiscal_year, eps_diluted, dividends_per_share, interest_expense, operating_income
                  FROM financials WHERE period_type = 'A' ORDER BY cik, period_end"""):
        if r["cik"] != cur:
            flush2()
            cur, rows = r["cik"], []
        rows.append(r)
    flush2()
    return out


def _band(v, cuts):
    """Points for v: cuts = [(threshold, points), ...] tried in order with v >= threshold."""
    return next((p for t, p in cuts if v >= t), 0)


def health_score(r, fin):
    """Financial health, 0-100 (higher is safer): leverage, interest cover, liquidity, cash generation
    and profit record. Banks and insurers are left out: their balance sheets are built on debt.
    Weights from research/verdicts (2009-2023, dead companies included): cash generation and a
    profit record told most about later dilution, losses, dividend cuts and deep drawdowns, and
    having no debt only counts in full when the business pays its own way."""
    if fin or r["market_cap"] is None:
        return None
    nd, eb, fcf = r["net_debt"], r["ebitda"], r["fcf"]
    have = sum(x is not None for x in (nd, eb, fcf, r["current_ratio"], r["profit_years"]))
    if have < 3:
        return None
    burning, losing = fcf is not None and fcf < 0, (r["net_income"] or 0) <= 0
    if nd is not None and nd <= 0:
        lev = 10 if burning else 20          # net cash, but a cash burner is spending it
    elif nd is None or eb is None:
        lev = 8
    elif eb <= 0:
        lev = 0
    else:
        lev = _band(-nd / eb, [(-1, 17), (-2, 12), (-3, 7), (-4, 3)])
    ic = r["int_cover"]
    cov = ((8 if losing else 15) if r["debt"] == 0 else 8 if ic is None
           else _band(ic, [(10, 15), (5, 11), (3, 8), (1.5, 4)]))
    cr = r["current_ratio"]
    liq = 8 if cr is None else _band(cr, [(2, 15), (1.5, 12), (1, 8), (-1e9, 2)])
    if fcf is None:
        cash = 12
    elif fcf > 0:
        cash = 25
    else:
        cash = _band(r["cash_runway"] or 0, [(3, 12), (1.5, 6)])
    py = r["profit_years"]
    prof = (_band(py, [(5, 25), (4, 20), (3, 13), (2, 7)]) if py is not None
            else 17 if (r["net_income"] or 0) > 0 else 0)
    return lev + cov + liq + cash + prof


def risk_score(r):
    """How much could go wrong, 0-100 (higher is riskier): price swings, financial health, losses,
    how steady sales are, reliance on one customer, and how heavily the stock is shorted.
    Price swings carry the most weight: in research/verdicts (2009-2023) past volatility told the
    most about the next year's swings and worst drop; health and losses add the risk of a
    company getting into trouble."""
    v, h = r["vol_1y"], r["health_score"]
    if v is None and h is None:
        return None
    pts = 22 if v is None else _band(v, [(0.65, 45), (0.45, 36), (0.30, 24), (0.20, 12)])
    pts += 10 if h is None else _band(-h, [(-20, 20), (-40, 16), (-60, 10), (-80, 4)])
    pts += 10 if (r["net_income"] or 0) <= 0 else 0
    pts += {"Steady": 0, "Mixed": 5, "Volatile": 10}.get(r["predictability"], 5)
    pts += _band(r["top_customer"] or 0, [(0.25, 5), (0.10, 2)])
    pts += _band(r["short_pct"] or 0, [(0.20, 10), (0.10, 5)])
    return pts


def mgmt_score(r, m):
    """Capital allocation, 0-100: what management has done with shareholders' money. Returns on
    capital and their trend, share count discipline, cash behind reported profit, insider buying
    and debt discipline. The parts of management quality that show up in the numbers."""
    ret = r["roic"] if r["roic"] is not None else r["roe"]
    if ret is None:
        return None
    pts = _band(ret, [(0.25, 30), (0.15, 24), (0.10, 16), (0.05, 8)])
    a, b = m.get("roic_3y_ago"), m.get("roic")
    pts += 7 if a is None or b is None else _band(b - a, [(0.03, 15), (-0.03, 10)])
    sh = r["shares_3y"]
    pts += 10 if sh is None else _band(-sh, [(0.02, 20), (-0.005, 15), (-0.03, 8)])
    fc = r["fcf_conv"]
    pts += 7 if fc is None else _band(fc, [(0.9, 15), (0.6, 10), (0, 5)])
    net, cap = r["ins_net"], r["market_cap"]
    pts += 5 if net is None else 10 if net > 0 else 0 if cap and net < -0.005 * cap else 5
    nd, de = r["net_debt"], r["debt_ebitda"]
    pts += 10 if nd is not None and nd <= 0 else 5 if de is None else _band(-de, [(-2, 10), (-4, 5)])
    return pts


def _label(v, cuts):
    return None if v is None else next(l for t, l in cuts if v >= t)


def verdicts(r, m, b, f, read10k, fin):  # noqa: ARG001 (b, f kept for future inputs)
    """Plain-language verdicts and Keyn composites, from the row's own numbers (see docs/KEYN-Metrics.pdf)."""
    r["val_view"] = _label(r["valuation"], [(0.8, "Cheap"), (0.6, "Slightly cheap"), (0.4, "In line"),
                                            (0.2, "Slightly expensive"), (-1, "Expensive")])
    g = [x for x in (r["rev_growth"], r["rev_3y"]) if x is not None]
    r["growth_view"] = _label(sum(g) / len(g) if g else None,
                              [(0.4, "Hypergrowth"), (0.15, "Fast"), (0.05, "Steady"), (0, "Slow"), (-9, "Shrinking")])
    ni = r["net_income"]
    r["profitable"] = None if ni is None else "Yes" if ni > 0 else "No"
    r["health_score"] = health_score(r, fin)
    r["health"] = _label(r["health_score"], [(80, "Strong"), (60, "Solid"), (40, "Fair"), (20, "Weak"), (0, "Distressed")])
    r["risk_score"] = risk_score(r)
    r["risk"] = _label(r["risk_score"], [(60, "Very high"), (40, "High"), (20, "Moderate"), (0, "Low")])
    r["mgmt_score"] = mgmt_score(r, m)
    r["mgmt"] = _label(r["mgmt_score"], [(75, "Excellent"), (55, "Good"), (35, "Mixed"), (0, "Poor")])
    r["resilience"] = _label(r["recession"], [(-0.02, "Resilient"), (-0.12, "Cyclical"), (-9, "Highly cyclical")])
    tc = r["top_customer"]
    r["concentration"] = ("Concentrated" if tc is not None and tc >= 0.25 else "Some" if tc is not None
                          else "Diversified" if read10k else None)
    dy, yrs, d3, d5 = r["div_yield"], r["div_years"], r["div_3y"], r["div_5y"]
    if not dy and not yrs:
        r["div_status"] = "None" if yrs is not None or dy is not None else None
    elif d3 is not None and d3 < -0.02:
        r["div_status"] = "Cut"
    elif (yrs or 0) >= 10 and (d5 or 0) > 0:
        r["div_status"] = "Grower"
    elif (yrs or 0) >= 5:
        r["div_status"] = "Established"
    else:
        r["div_status"] = "Starter"
    # composites
    if r["rev_3y"] is not None and r["shares_3y"] is not None:
        r["rps_3y"] = (1 + r["rev_3y"]) / (1 + r["shares_3y"]) - 1
    if r["ev_sales"] is not None and r["rev_growth"] is not None and r["rev_growth"] > 0.01:
        r["gevs"] = r["ev_sales"] / (r["rev_growth"] * 100)
    if r["perf_1y"] is not None and r["vol_1y"]:
        r["ret_risk"] = r["perf_1y"] / r["vol_1y"]
    if r["net_debt"] is not None and r["market_cap"]:
        r["net_cash_pct"] = max(-5.0, -r["net_debt"] / r["market_cap"])
    if r["fcf_yield"] is not None and r["shares_1y"] is not None:   # new shares (mostly stock pay) dilute the yield
        r["adj_fcf_yield"] = r["fcf_yield"] - max(0.0, r["shares_1y"])
    if r["ins_net"] is not None and r["market_cap"]:
        r["ins_cap"] = r["ins_net"] / r["market_cap"]
    if r["analysts"] and r["eps_up"] is not None and r["eps_down"] is not None:
        r["net_rev"] = max(-1.0, min(1.0, (r["eps_up"] - r["eps_down"]) / r["analysts"]))


def quality_value(cols):
    """Quality + Value score (0-100): the average of each stock's percentile on earnings yield
    (EBIT / EV) and on return on invested capital, over stocks that have both. Greenblatt's idea:
    good businesses at cheap prices."""
    ev, roic = cols["ev_ebit"], cols["roic"]
    idx = [i for i in range(len(ev)) if ev[i] is not None and ev[i] > 0 and roic[i] is not None]
    if len(idx) < 20:
        return
    ey = sorted(1 / ev[i] for i in idx)
    rr = sorted(roic[i] for i in idx)
    n = len(idx)
    for i in idx:
        a = bisect.bisect_left(ey, 1 / ev[i]) / n
        b = bisect.bisect_left(rr, roic[i]) / n
        cols["quality_value"][i] = round((a + b) / 2 * 100)


def _closes(q, day):
    """Each symbol's last stored close on or before day (within a week)."""
    return {r["symbol"]: r["close"] for r in q(
        """SELECT DISTINCT ON (symbol) symbol, close FROM price_daily
           WHERE day <= %s AND day >= %s ORDER BY symbol, day DESC""", (day, day - dt.timedelta(days=7)))}


def _split(p0, c0, p1, c1):
    """True when the stock likely split between two dates: prices as quoted then (p0, p1) against
    stored closes, which history refreshes restate in today's shares (c0, c1)."""
    if not (p0 and c0 and p1 and c1):
        return False
    s = (p0 / c0) / (p1 / c1)
    return not 0.8 <= s <= 1.25


def _one_quarter_funds(q, p1, p0):
    """{(symbol, quarter): {holders, shares}} held by funds that listed their holdings in only one of the two quarters.
    One that hasn't filed yet, or keeps its holdings confidential for now, has not sold; one that is new to the filings
    has not bought (ownership.funds follows the same rule for one stock)."""
    n = {p1: {}, p0: {}}
    for r in q("""SELECT period, filer_cik, sum(positions)::int AS n FROM inst_filings
                  WHERE effective AND period IN (%s, %s) GROUP BY 1, 2""", (p1, p0)):
        n[r["period"]][r["filer_cik"]] = r["n"]
    out = {}
    for p, other in ((p1, p0), (p0, p1)):
        only = sorted(set(n[p]) - ownership.reported(n[other], n[p]))
        for r in q("""SELECT m.symbol, count(DISTINCT f.filer_cik) AS holders, sum(h.shares)::bigint AS shares
                      FROM inst_filings f JOIN inst_holdings h USING (accession) JOIN cusip_map m USING (cusip)
                      WHERE f.effective AND f.period = %s AND f.filer_cik = ANY(%s) AND m.symbol IS NOT NULL
                      GROUP BY 1""", (p, only)) if only else ():
            out[r["symbol"], p] = r
    return out


def _extras(q, inst_periods, target_days):
    """Inputs of the advanced screener's extra columns (EXTRA_KEYS), from the nightly tables:
    open-market insider purchases (Form 4 code P), 13F totals of the last two reported quarters,
    analyst price targets 90 days ago, and rating upgrades and downgrades. target_days: the days
    of the current price targets, for the split check."""
    from features.ratings import K_SCORE_SQL, grade_to_rating
    x = {"ins": {}, "inst": {}, "tgt_then": {}, "moves": {}, "periods": inst_periods, "top": {}}
    for r in q("""SELECT issuer_cik, COALESCE(owner_cik::text, lower(owner_name)) AS who,
                         COALESCE(value, shares * price) AS v
                  FROM insider_trades
                  WHERE code = 'P' AND trade_date > CURRENT_DATE - 90 AND trade_date <= CURRENT_DATE"""):
        if r["v"] and r["v"] > 0:
            x["ins"].setdefault(r["issuer_cik"], []).append((r["who"], r["v"]))
    # companies that file Form 4s at all (foreign filers don't): no purchase there means 0, not unknown
    x["ins_cov"] = {r["issuer_cik"] for r in q(
        "SELECT DISTINCT issuer_cik FROM insider_trades WHERE trade_date > CURRENT_DATE - 730")}
    if inst_periods:
        for r in q("SELECT symbol, period, holders, shares, value FROM inst_summary WHERE period IN (%s, %s)",
                   tuple(inst_periods)):
            x["inst"].setdefault(r["symbol"], {})[r["period"]] = r
        x["one_quarter"] = _one_quarter_funds(q, *inst_periods)
    for r in q("""SELECT DISTINCT ON (symbol) symbol, day, target_mean, price FROM analyst_consensus
                  WHERE day BETWEEN CURRENT_DATE - 100 AND CURRENT_DATE - 90 AND target_mean > 0
                  ORDER BY symbol, day DESC"""):
        x["tgt_then"][r["symbol"]] = r
    for r in q("""SELECT symbol, count(*) FILTER (WHERE action = 'up') - count(*) FILTER (WHERE action = 'down') AS n
                  FROM analyst_actions WHERE graded_at > now() - interval '90 days' GROUP BY symbol"""):
        x["moves"][r["symbol"]] = r["n"]
    # Top Analysts: each top-rated firm's latest call on the stock in the last year, from after its last split
    for r in q(f"""SELECT DISTINCT ON (a.symbol, btrim(a.firm)) a.symbol, a.to_grade, a.pt_current
                  FROM analyst_actions a
                  JOIN analyst_scores s ON s.kind = 'firm' AND s.entity = btrim(a.firm) AND {K_SCORE_SQL} >= %s
                  LEFT JOIN company_profile p ON p.symbol = a.symbol
                  WHERE a.graded_at > now() - interval '365 days'
                    AND (p.split_date IS NULL OR a.graded_at::date >= p.split_date)
                  ORDER BY a.symbol, btrim(a.firm), a.graded_at DESC""", (TOP_K,)):
        rt = grade_to_rating(r["to_grade"])
        if rt:
            g = (r["to_grade"] or "").strip().lower().replace("-", " ")
            v = {"buy": 4, "hold": 3, "sell": 2}[rt] + (0 if g not in STRONG else 1 if rt == "buy" else -1)
            x["top"].setdefault(r["symbol"], []).append((v, r["pt_current"]))
    days = {*target_days, *(r["day"] for r in x["tgt_then"].values()), *(inst_periods or ())}
    x["closes"] = {d: _closes(q, d) for d in days}
    return x


def _extra_cols(row, x, sym, cik, cap, tgt_now, covered):
    """EXTRA_KEYS values for one stock (see _extras). tgt_now: its current consensus row with a price
    target; covered: analysts cover it. A split between the two dates compared leaves the share and
    price target changes empty rather than wrong."""
    def close(day):
        return (x["closes"].get(day) or {}).get(sym)

    if cik in x["ins_cov"]:
        buys = [(w, v) for w, v in x["ins"].get(cik, ()) if not cap or v <= 0.5 * cap]   # half the company: a typo
        row["ins_buyers_90"] = len({w for w, _ in buys})
        row["ins_buy_90"] = sum(v for _, v in buys)
    if x["periods"]:
        p1, p0 = x["periods"]
        iq = x["inst"].get(sym) or {}
        a, z = iq.get(p0), iq.get(p1)
        # the change is like for like: only funds that listed their holdings in both quarters
        both = lambda r, p: [r[k] - x["one_quarter"].get((sym, p), {}).get(k, 0) for k in ("holders", "shares")]
        (ah, ash), (zh, zsh) = both(a, p0) if a else (0, 0), both(z, p1) if z else (0, 0)
        if ash > 0 and ah >= 5 and z:
            hc = zh / ah - 1
            row["inst_holders_chg"] = hc if -0.9 <= hc <= 10 else None
            pa = a["value"] / a["shares"] if a["value"] else None
            pz = z["value"] / z["shares"] if z["value"] and z["shares"] else None
            ch = zsh / ash - 1
            if not _split(pa, close(p0), pz, close(p1)) and -0.9 <= ch <= 10:
                row["inst_chg"] = ch
    then = x["tgt_then"].get(sym)
    if then and tgt_now:
        ch = tgt_now["target_mean"] / then["target_mean"] - 1
        if (not _split(then["price"], close(then["day"]), tgt_now["price"], close(tgt_now["day"]))
                and -0.9 <= ch <= 5):
            row["target_chg"] = ch
    row["net_upgrades"] = x["moves"].get(sym, 0 if covered else None)
    top, p = x["top"].get(sym) or [], row.get("price")
    row["top_count"] = len(top) if covered or top else None
    if top:
        row["top_rating"] = sum(v for v, _ in top) / len(top)
        pts = [t for _, t in top if t and p and 0.2 * p <= t <= 5 * p]   # outside that: a unit or split slip
        if pts:
            row["top_target"] = sum(pts) / len(pts)
            row["top_upside"] = row["top_target"] / p - 1


def build(q, score=None, grade_ranks=None, grade_keys=(), grade_val=None, moat=None, inst_periods=None):
    """q(sql, params) -> list of dict rows. score: data/score.json. moat: {cik: {score, level}}.
    inst_periods: (latest 13F quarter whose filing deadline has passed, the quarter before)."""
    score = score or {}
    stocks = score.get("stocks") or {}
    base = q("""SELECT t.symbol, t.name, t.sector, t.sec_sector, t.industry, t.sec_industry, t.exchange, t.cik,
                       q.price, q.change_pct, q.volume, q.avg_volume_3m, q.market_cap::float8 AS market_cap,
                       q.shares_out, q.pe_ttm, q.pe_fwd, q.price_to_book, q.dividend_yield, q.high_52w, q.low_52w,
                       q.ma50, q.ma200, q.earnings_at, q.eps_ttm, t.sic, t.has_options,
                       q.open, q.day_high, q.day_low, q.prev_close, q.market_time, q.pre_price, q.pre_change_pct,
                       q.pre_time, q.pre_close, q.pre_close_at,
                       q.post_price, q.post_change_pct, q.div_rate, q.div_rate_ttm, q.div_pay_date, q.first_trade,
                       q.last_earnings_at, q.earnings_estimated, q.currency, q.fin_currency, q.avg_volume_10d
                FROM tickers t JOIN quotes q USING (symbol)
                WHERE t.active AND NOT t.is_etf AND q.market_cap > 0 AND q.price > 0
                ORDER BY q.market_cap DESC""")
    fund = {r["cik"]: r for r in q("SELECT * FROM fundamentals")}
    hist = _annual(q)
    top_cust, read10k = {}, set()
    for r in q("SELECT cik, customers FROM business_facts WHERE accession IS NOT NULL"):
        read10k.add(r["cik"])
        share = customer_split.floor(r["customers"])
        if share:
            top_cust[r["cik"]] = share
    cons = {r["symbol"]: r for r in q(
        """SELECT DISTINCT ON (symbol) symbol, rating_mean, analysts FROM analyst_consensus
           WHERE day >= CURRENT_DATE - 14 ORDER BY symbol, day DESC""")}
    tgt_rows = {r["symbol"]: r for r in q(   # a day's run can store ratings without targets
        """SELECT DISTINCT ON (symbol) symbol, day, target_mean, target_median, target_low, target_high, price
           FROM analyst_consensus
           WHERE day >= CURRENT_DATE - 14 AND target_mean > 0 ORDER BY symbol, day DESC""")}
    targets = {s: r["target_mean"] for s, r in tgt_rows.items()}
    extra = _extras(q, inst_periods, {r["day"] for r in tgt_rows.values()})
    est = {}
    for r in q("""SELECT DISTINCT ON (symbol, period) symbol, period, end_date, eps_avg, eps_year_ago, eps_growth,
                         rev_avg, rev_year_ago, rev_growth, up_30d, down_30d
                  FROM analyst_estimates WHERE period IN ('0q', '+1q', '0y', '+1y') AND day >= CURRENT_DATE - 14
                  ORDER BY symbol, period, day DESC"""):
        est.setdefault(r["symbol"], {})[r["period"]] = r
    inst = {r["symbol"]: r for r in q(
        "SELECT DISTINCT ON (symbol) symbol, period, holders, shares FROM inst_summary ORDER BY symbol, period DESC")}
    # nightly technical ratings from jobs/technicals.py; the score file's copy fills any gaps
    tech = {r["symbol"]: r["rating"] for r in q(
        "SELECT symbol, rating FROM technical_ratings WHERE day >= CURRENT_DATE - 7")}
    latest = q("SELECT max(day) AS d FROM price_daily")
    perf = _perf(q, latest[0]["d"] if latest else None)
    more = screener_more.load(q)

    # sec_sector, sec_industry: the SEC code's, for what depends on the kind of business and the rating (jobs/sectors.py)
    keys = ["symbol", "name", "sector", "sec_sector", "industry", "sec_industry", "exchange", "cap", "market_cap", "ev", "shares_out",
            "phase", "keyn", "fail_risk", "technical", "wall_street", "analysts", "upside",
            "moat", "moat_level", "moat_dir", "pricing", "cost_adv", "lockin", "scale_adv",
            "predictability", "recession", "top_customer",
            *[n.lower() for n, _ in grade_keys],
            "price", "change_pct", "volume", "avg_volume", "rel_volume",
            "perf_1w", "perf_1m", "perf_3m", "perf_6m", "perf_ytd", "perf_1y", "mom_12m", "off_high", "range_52w",
            "vs_ma50", "vs_ma200", "ma50", "ma200", "trend",
            "pe_ttm", "pe_fwd", "peg", "ps", "p_gp", "pb", "ev_sales", "ev_ebitda", "ev_ebit", "p_fcf", "p_ocf",
            "fcf_yield", "earn_yield",
            "div_yield", "payout", "div_3y", "div_5y", "div_years", "buyback_yield", "sh_yield", "shares_1y", "shares_3y",
            "rev_growth", "rev_fwd", "rev_3y", "rev_5y", "rev_streak", "gp_growth", "eps_growth", "eps_fwd", "eps_3y",
            "fcf_3y", "rule40", "gm_trend",
            "revenue", "net_income", "fcf", "ebitda", "gross_margin", "op_margin", "net_margin", "fcf_margin",
            "roe", "roa", "roic", "profit_years", "fcf_conv", "rnd_pct", "sga_pct",
            "earnings_at", "eps_up", "eps_down", "eps_rev",
            "short_pct", "vol_1y",
            "inst_pct", "inst_holders", "ins_net", "ins_buyers", *EXTRA_KEYS,
            "debt", "cash", "net_debt", "de", "current_ratio", "debt_ebitda", "int_cover", "cash_runway",
            "val_view", "growth_view", "profitable", "health", "health_score", "risk", "risk_score", "mgmt", "mgmt_score",
            "resilience", "concentration", "div_status",
            "rps_3y", "quality_value", "gevs", "ret_risk", "net_cash_pct", "adj_fcf_yield", "ins_cap", "net_rev",
            *screener_more.KEYS]
    cols = {k: [] for k in keys}
    ranks = grade_ranks or {}
    for b in base:
        sym, cik = b["symbol"], b["cik"]
        f, h = fund.get(cik) or {}, hist.get(cik) or {}
        st, kk = stocks.get(sym) or {}, (stocks.get(sym) or {}).get("k") or {}
        c, e0, e1 = cons.get(sym), (est.get(sym) or {}).get("0y") or {}, (est.get(sym) or {}).get("+1y") or {}
        p, cap = b["price"], b["market_cap"]
        if (f.get("cash") or 0) > 50 * cap:   # cash 50x the company's value: a units or currency error in the filing
            f = {}
        if f.get("period_end") and (dt.date.today() - f["period_end"]).days > 550:   # stopped filing in dollars: old, not current
            f = {}
        # annual_history is in the filer's own currency (TLK: rupiah). Its dollar amounts only go
        # against a USD market cap when the USD fundamentals cover the same period
        usd_h = bool(f.get("period_end") and h.get("hist_end") and abs((f["period_end"] - h["hist_end"]).days) <= 400)
        tgt = targets.get(sym)
        tgt = tgt if tgt and 0.1 <= tgt / p <= 10 else None   # beyond 10x either way, stale or mistyped targets
        eq = f.get("equity")
        debt, cash = f.get("total_debt"), f.get("cash")
        ev = cap + debt - (cash or 0) if debt is not None else None   # debt not given: unknown, not none
        ebitda, fcf, rev = f.get("ebitda_ttm"), f.get("fcf_ttm"), f.get("revenue_ttm")
        gp, ebit = f.get("gross_profit_ttm"), f.get("operating_income_ttm")
        hi, lo = b["high_52w"], b["low_52w"]
        m = (moat or {}).get(cik) or {}
        sr = ranks.get(b["sec_sector"]) or {}
        grades = []
        for name, key in grade_keys:
            v, ref = grade_val(st, key) if grade_val else None, sr.get(name) or []
            grades.append(None if v is None or len(ref) < 20 else
                          (bisect.bisect_left(ref, v) + bisect.bisect_right(ref, v)) / 2 / len(ref))
        pf = perf.get(sym) or {}
        ws = c and 1 <= (c["rating_mean"] or 0) <= 5
        ins = inst.get(sym)
        so = b["shares_out"] or f.get("shares_out")
        pe = b["pe_ttm"] if b["pe_ttm"] and b["pe_ttm"] >= 1 else None   # under 1x: Yahoo EPS in the wrong units
        eg = f.get("eps_growth")
        ma50, ma200 = b["ma50"], b["ma200"]
        row = {
            "symbol": sym, "name": b["name"], "sector": b["sector"], "sec_sector": b["sec_sector"], "industry": b["industry"],
            "sec_industry": b["sec_industry"],
            "exchange": b["exchange"], "cap": _cap(cap), "market_cap": cap, "ev": ev, "shares_out": so,
            "keyn": st.get("s"), "fail_risk": st.get("f"), "technical": tech.get(sym, st.get("t")),
            "wall_street": 6 - c["rating_mean"] if ws else None, "analysts": c["analysts"] if c else None,
            "upside": tgt / p - 1 if tgt else None,
            "moat": m.get("score"), "moat_level": m.get("level") if m.get("score") is not None else None,
            "moat_dir": m.get("trend") if m.get("score") is not None else None,
            "pricing": VERDICT.get(m.get("pricing")), "cost_adv": VERDICT.get(m.get("cost")),
            "lockin": VERDICT.get(m.get("lockin")), "scale_adv": VERDICT.get(m.get("scale")),
            "roic": m.get("roic") if not m.get("financial") else None,
            "phase": h.get("phase"), "predictability": h.get("predictability"), "recession": h.get("recession"),
            "top_customer": top_cust.get(cik),
            "price": p, "change_pct": b["change_pct"] / 100 if b["change_pct"] is not None else None, "volume": b["volume"], "avg_volume": b["avg_volume_3m"],
            "rel_volume": _div(b["volume"], b["avg_volume_3m"]),
            "mom_12m": kk.get("mom_12_1"),
            "off_high": p / hi - 1 if hi else None,
            "range_52w": (p - lo) / (hi - lo) if hi and lo is not None and hi > lo else None,
            "vs_ma50": p / ma50 - 1 if ma50 else None, "vs_ma200": p / ma200 - 1 if ma200 else None,
            "ma50": ma50, "ma200": ma200,
            "trend": (1 if p > ma50 > ma200 else -1 if p < ma50 < ma200 else 0) if ma50 and ma200 else None,
            "pe_ttm": pe, "pe_fwd": b["pe_fwd"] if b["pe_fwd"] and b["pe_fwd"] >= 1 else None,
            "peg": pe / (eg * 100) if pe and eg and eg >= 0.01 else None,
            "ps": _div(cap, rev) if rev and rev > 0 else None,
            # our own SEC equity first: Yahoo's P/B mixes share classes (BRK-B 0.001) and currencies (EC)
            "pb": _div(cap, eq) if eq and eq > 0 else
                  b["price_to_book"] if b["price_to_book"] and b["price_to_book"] >= 0.05 else None,
            "ev_sales": _div(ev, rev) if rev and rev > 0 and ev else None,
            "ev_ebitda": _div(ev, ebitda) if ebitda and ebitda > 0 and ev else None,
            "p_fcf": _div(cap, fcf) if fcf and fcf > 0 else None,
            "fcf_yield": _div(fcf, cap),
            "p_gp": _div(cap, gp) if gp and gp > 0 else None,
            "ev_ebit": _div(ev, ebit) if ebit and ebit > 0 and ev else None,
            "p_ocf": _div(cap, h.get("ocf")) if usd_h and (h.get("ocf") or 0) > 0 else None,
            "earn_yield": _div(b["eps_ttm"], p) if b["eps_ttm"] is not None else None,
            "buyback_yield": _div(h.get("buybacks"), cap) if usd_h else None,
            "shares_1y": h.get("shares_1y"), "shares_3y": h.get("shares_3y"),
            "rev_streak": h.get("rev_streak"), "gp_growth": h.get("gp_growth"), "fcf_3y": h.get("fcf_3y"),
            "gm_trend": h.get("gm_trend"), "profit_years": h.get("profit_years"),
            "rnd_pct": h.get("rnd_pct"), "sga_pct": h.get("sga_pct"),
            "fcf_conv": _div(fcf, f.get("net_income_ttm")) if (f.get("net_income_ttm") or 0) > 0 and fcf is not None else None,
            "cash_runway": cash / -fcf if fcf is not None and fcf < 0 and cash is not None else None,
            "div_yield": (b["dividend_yield"] or 0) / 100,
            "payout": h.get("payout"), "div_3y": h.get("div_3y"), "div_5y": h.get("div_5y"),
            "div_years": h.get("div_years"),
            "rev_growth": f.get("revenue_growth"), "rev_fwd": e0.get("rev_growth"),
            "rev_3y": h.get("rev_3y"), "rev_5y": h.get("rev_5y"),
            "eps_growth": eg, "eps_fwd": e0.get("eps_growth") if e0 else e1.get("eps_growth"),
            "eps_3y": h.get("eps_3y"),
            "revenue": rev, "net_income": f.get("net_income_ttm"), "fcf": fcf, "ebitda": ebitda,
            "gross_margin": f.get("gross_margin"), "op_margin": f.get("operating_margin"),
            "net_margin": f.get("net_margin"), "fcf_margin": _div(fcf, rev) if rev and rev > 0 else None,
            "roe": f.get("roe"), "roa": f.get("roa"),
            "earnings_at": b["earnings_at"].date().isoformat() if b["earnings_at"] else None,
            "eps_up": e0.get("up_30d"), "eps_down": e0.get("down_30d"), "eps_rev": kk.get("eps_rev"),
            "short_pct": kk.get("si_pct"), "vol_1y": kk.get("vol_1y"),
            # a split since the quarter ended: the filings still count the old shares
            "inst_pct": min(1.0, ins["shares"] * ownership.factor(forecast.all_splits(more["splits"].get(sym), more["prof"].get(sym)), ins["period"]) / so)
            if ins and so and ins["shares"] else None,
            "inst_holders": ins["holders"] if ins else None,
            "ins_net": kk.get("ins_net_90"), "ins_buyers": kk.get("ins_buyers"),
            "debt": debt, "cash": cash, "net_debt": debt - cash if None not in (debt, cash) else None,
            "de": f.get("debt_to_equity"), "current_ratio": f.get("current_ratio"),
            "debt_ebitda": _div(debt, ebitda) if ebitda and ebitda > 0 else None,
            "int_cover": h.get("int_cover"),
        }
        for k in ("gross_margin", "op_margin", "net_margin", "fcf_margin"):
            if row[k] is not None and not -10 <= row[k] <= 1:
                row[k] = None
        if row["div_yield"] > 0.4:   # bad quote data (special payouts, reverse splits)
            row["div_yield"] = None
        for k in ("roe", "roa"):
            if row[k] is not None and abs(row[k]) > 10:
                row[k] = None
        if row["rev_growth"] is not None and row["fcf_margin"] is not None:
            row["rule40"] = row["rev_growth"] + row["fcf_margin"]
        row["sh_yield"] = (row["div_yield"] or 0) + (row["buyback_yield"] or 0) if row["buyback_yield"] is not None else None
        if row["fcf_conv"] is not None and not -5 <= row["fcf_conv"] <= 5:
            row["fcf_conv"] = None
        if row["earn_yield"] is not None and not -1 <= row["earn_yield"] <= 1:
            row["earn_yield"] = None
        if row["buyback_yield"] is not None and row["buyback_yield"] > 0.3:   # currency or unit mismatch
            row["buyback_yield"] = row["sh_yield"] = None
        for (name, _), g in zip(grade_keys, grades):
            row[name.lower()] = g
        _extra_cols(row, extra, sym, cik, cap, tgt_rows.get(sym), c is not None)
        for k in ("perf_1w", "perf_1m", "perf_3m", "perf_6m", "perf_ytd", "perf_1y"):
            row[k] = p / pf[k] - 1 if pf.get(k) else None
        fin_co = b["sec_sector"] == "Financial" and bool(phase_score.FINANCIAL_RE.search(b["sec_industry"] or ""))
        screener_more.row(row, b, more, c, tgt_rows.get(sym), est.get(sym) or {}, kk, fin_co)
        verdicts(row, m, b, f, cik in read10k, fin=fin_co)
        for k in keys:
            cols[k].append(_num(row.get(k)))
    quality_value(cols)
    screener_more.finish(cols, [b["cik"] for b in base])
    counts = {k: sum(v is not None for v in cols[k]) for k in keys}   # stocks with a value, per column
    return {"as_of": score.get("as_of"), "n": len(base), "keys": keys, "cols": cols, "counts": counts, "rates": more["rates"]}


# ── Screens on the server ───────────────────────────────────────────────────
# The filter rules of screener-lib.js (kindOf, test, active, upgrade), for screens run without a
# browser (new-match alerts). Change both together.
RATING_COLS = {"keyn": "keyn", "technical": "five", "wall_street": "five"}   # filtered by label
GRADE_COLS = {"valuation", "growth", "profitability", "momentum", "revisions"}  # by letter
DATE_COLS = {"earnings_at"}                                                    # next N days
LETTERS = ["F", "D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"]
RENAMED = {"val_view": {"Undervalued": "Cheap", "Slightly undervalued": "Slightly cheap", "Fairly valued": "In line",
                        "Slightly overvalued": "Slightly expensive", "Overvalued": "Expensive"}}

# The points behind the rating are no longer a column: a filter saved on them goes by the rating they stood for
POINTS = ((0, "Strong Sell"), (70, "Sell"), (335, "Hold"), (665, "Buy"), (930, "Strong Buy"))


def _points_filter(f):
    lo, hi = f.get("min"), f.get("max")
    return {"k": "keyn", "in": [w for i, (a, w) in enumerate(POINTS) if (hi is None or a <= hi)
                                and (lo is None or i + 1 == len(POINTS) or POINTS[i + 1][0] > lo)]}


def kind_of(k, col, f=None):
    """set | rating | grade | date | num, like kindOf(): text, size and label columns (their values
    are text) and the trend (1, 0, -1) are picked from a list of values. A column with no values
    yet goes by the filter's own shape."""
    if k in RATING_COLS:
        return "rating"
    if k in GRADE_COLS:
        return "grade"
    if k in DATE_COLS:
        return "date"
    if k == "trend":
        return "set"
    v = next((v for v in col if v is not None), None)
    if v is None:
        return "set" if f and "in" in f else "num"
    return "set" if isinstance(v, str) else "num"


def keyn_label(s):
    """The words for a 1 to 10 rating; also in screener-lib.js (keynLabel), stock.js and stock-pages.js."""
    return "Strong Sell" if s <= 2 else "Sell" if s <= 4 else "Hold" if s <= 6 else "Buy" if s <= 8 else "Strong Buy"


def five_label(r):
    return ("Strong Sell" if r < 1.5 else "Sell" if r < 2.5 else "Hold" if r < 3.5
            else "Buy" if r < 4.5 else "Strong Buy")


def _js_str(v):
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def active(f, kind):
    if kind == "num":
        return f.get("min") is not None or f.get("max") is not None
    if kind == "date":
        return isinstance(f.get("days"), (int, float)) and f["days"] > 0
    return isinstance(f.get("in"), list) and len(f["in"]) > 0


def test(f, kind, v, now=None):
    """One filter against one value (test() in screener-lib.js)."""
    if v is None or v == "":
        return False
    if kind == "rating":
        return (keyn_label(v) if RATING_COLS[f["k"]] == "keyn" else five_label(v)) in f["in"]
    if kind == "grade":
        return 0 <= v and LETTERS[min(12, math.floor(v * 13))][0] in f["in"]
    if kind == "set":
        return _js_str(v) in f["in"]
    if kind == "date":
        try:
            d = dt.datetime.combine(dt.date.fromisoformat(str(v)[:10]), dt.time(12))
        except ValueError:
            return False
        days = (d - (now or dt.datetime.now())).total_seconds() / 86400
        return -1 <= days <= f["days"]
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return False
    return (f.get("min") is None or v >= f["min"]) and (f.get("max") is None or v <= f["max"])


def matches(filters, table, now=None):
    """Symbols of the table's rows that pass every active filter, in table order (biggest first).
    Filters on columns the table doesn't have are left out, as the screener does."""
    cols, fs = table["cols"], []
    for f in filters or []:
        if isinstance(f, dict) and f.get("k") == "keyn_pts":
            f = _points_filter(f)
        if not isinstance(f, dict) or f.get("k") not in cols or f["k"] in ("symbol", "name"):
            continue
        if f["k"] in RENAMED and isinstance(f.get("in"), list):
            f = {**f, "in": [RENAMED[f["k"]].get(v, v) for v in f["in"]]}
        kind = kind_of(f["k"], cols[f["k"]], f)
        if active(f, kind):
            fs.append((f, kind, cols[f["k"]]))
    now = now or dt.datetime.now()
    return [s for i, s in enumerate(cols["symbol"]) if all(test(f, kind, col[i], now) for f, kind, col in fs)]
