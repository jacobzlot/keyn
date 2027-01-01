"""The screener's wider measures (015): price and volume detail, extended hours, technicals and risk,
long-run returns, company facts, index weights, earnings, estimates, dividends, share statistics,
statement lines and growth, balance-sheet strength, fair-value formulas and quality scores.

Most come precomputed: price_stats (jobs/pricestats.py), fin_stats (statements.py via the same
job) and company_profile (jobs/profiles.py). row() fills one screener row; finish() adds the
measures that compare stocks with each other. Keys must match the catalog in screener-lib.js.
"""
import datetime
import math
from zoneinfo import ZoneInfo

import forecast
import ownership

ET = ZoneInfo("America/New_York")
INDEXES = {"sp500": "S&P 500", "ndx": "Nasdaq-100", "dji": "Dow Jones", "rut": "Russell 2000"}

# copied as they are from price_stats
STATS = ["rsi", "rsi_w", "rsi_m", "rs", "atr", "atr_pct", "ma20", "ma150",
         "beta_1y", "beta_2y", "beta_5y", "sharpe_1y", "sharpe_3y", "sharpe_5y", "sortino_1y", "sortino_3y",
         "sortino_5y", "calmar_1y", "calmar_3y", "calmar_5y", "mdd_1y", "mdd_3y", "mdd_5y", "mdd_all",
         "vol_3y", "vol_5y", "vol_10y", "perf_3y", "perf_5y", "perf_10y", "perf_15y", "perf_20y",
         "tr_1w", "tr_1m", "tr_3m", "tr_6m", "tr_ytd", "tr_1y", "tr_3y", "tr_5y", "tr_10y", "tr_15y", "tr_20y", "tr_all",
         "cagr_1y", "cagr_3y", "cagr_5y", "cagr_10y", "cagr_15y", "cagr_20y", "cagr_all",
         "ath", "atl", "last_div", "div_1y", "div_up_years", "div_freq", "div_ttm", "pe_avg_3y", "pe_avg_5y", "pe_avg_10y",
         "ps_rel"]   # its usual price / sales as a multiple of today's (jobs/pricestats.py)
STATS_DAYS = {"hi52_day": "hi52_day", "lo52_day": "lo52_day", "ath_day": "ath_day", "atl_day": "atl_day"}
# copied as they are from fin_stats
FIN = ["gp", "op_income", "ebit", "ocf", "da", "capex", "cfi", "cff", "net_cf", "net_borrowing", "sbc", "rnd", "tax",
       "pretax_margin", "ebitda_margin", "ebit_margin", "sbc_pct", "tax_rev", "capex_rev", "tax_rate", "ocf_sbc", "fcf_sbc",
       "capex_da", "fcf_payout", "rev_g_qy", "rev_qoq", "rev_10y", "rev_q_streak", "ni_growth", "ni_g_qy", "ni_qoq",
       "ni_3y", "ni_5y", "ni_streak", "ni_q_streak", "profit_run_y", "profit_run_q", "eps_g_qy", "eps_qoq", "eps_5y",
       "eps_10y", "eps_streak", "eps_q_streak", "gp_g_qy", "gp_3y", "gp_5y", "oi_growth", "oi_g_qy", "oi_3y", "oi_5y",
       "fcf_growth", "fcf_g_qy", "fcf_qoq", "fcf_5y", "ocf_growth", "ocf_g_qy", "ocf_qoq", "ocf_3y", "ocf_5y", "ocf_10y",
       "div_10y", "assets", "equity", "cur_assets", "cur_liab", "liabilities", "ppe", "goodwill", "total_cash",
       "lt_assets", "lt_liab", "tbv", "wc", "nwc", "quick_ratio", "net_cash", "debt_fcf", "nd_fcf", "nd_ebitda",
       "nd_equity", "cash_debt", "asset_turnover", "gp_assets", "sloan", "roce", "inv_turnover", "dio", "dso", "dpo",
       "ccc", "wc_turnover", "debt_g_yoy", "debt_g_qoq", "net_cash_g", "shares_qoq", "debt_3y", "debt_5y", "bvps_3y",
       "bvps_5y", "bvps_10y", "roe_5y", "roa_5y", "roic_5y", "roic_chg_3y", "roic_chg_5y", "roic_chg_10y", "piotroski",
       "report_date", "last_10k", "nm_5y"]
OWN = [  # computed in row()
    "open", "day_low", "day_high", "prev_close", "price_date", "dollar_vol", "pre_price", "pre_chg", "pre_close",
    "post_price", "post_chg", "low_52w", "high_52w", "gap", "chg_open", "day_pos", "avg_volume_10d", "chg_52w_low",
    "ath_chg", "atl_chg", "ret_first", "ipo_price", "ipo_ret", "vs_ma20", "vs_ma150", "ma50_200", "yield_ttm",
    "country", "state", "employees", "emp_chg", "emp_growth", "founded", "ipo_date", "fy_end", "is_spac", "primary",
    "options", "in_index", "themes", "w_sp500", "w_ndx", "w_dji", "w_rut", "price_cur", "fin_cur", "split_type", "split_date",
    "last_earnings", "earnings_time", "est_eps_q", "est_rev_q", "eps_surprise", "beat_streak", "eps_adj_ttm", "pe_adj",
    "target", "target_median", "target_low", "target_high", "upside_low", "upside_high",
    "eps_g_q", "eps_g_nq", "eps_g_ny", "eps_g_2y", "rev_g_q", "rev_g_nq", "rev_g_ny", "rev_g_2y",
    "dps", "ex_div", "pay_date", "avg_yield_5y", "net_buyback",
    "float_shares", "float_pct", "insider_pct", "short_float", "short_ratio", "short_chg",
    "eps_ttm", "bvps", "tbvps", "fcf_ps", "net_cash_ps", "cash_cap", "ev_earnings", "ev_fcf", "p_ebitda", "fcf_ev",
    "p_tbv", "p_fcf_sbc", "p_ocf_sbc", "ps_fwd", "ev_sales_fwd", "ffo", "p_ffo", "cape", "ncav_ps", "p_ncav",
    "lynch_fv", "lynch_up", "graham_num", "graham_up", "graham_fv", "graham_fv_up", "wacc", "altman_z",
    "rev_per_emp", "profit_per_emp", "sector_pe", "sector_pe_fwd", "industry_pe", "industry_pe_fwd"]
KEYS = list(dict.fromkeys(STATS + list(STATS_DAYS) + FIN + OWN))
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def load(q):
    """Everything row() needs beyond the base query, keyed by symbol (or CIK)."""
    out = {"stats": {r["symbol"]: r["s"] for r in _try(q, "SELECT symbol, s FROM price_stats")},
           "fin": {r["cik"]: r["s"] for r in _try(q, "SELECT cik, s FROM fin_stats")},
           "prof": {r["symbol"]: r for r in _try(q, "SELECT * FROM company_profile")},
           "rates": {r["key"]: r["value"] for r in _try(q, "SELECT key, value FROM market_rates")},
           "sec": {r["cik"]: r for r in _try(q, "SELECT * FROM sec_events")},
           "splits": {r["symbol"]: r["splits"] for r in _try(q, "SELECT symbol, splits FROM price_long WHERE splits <> '[]'")},
           "themes": {r["symbol"]: r["themes"] for r in _try(q, "SELECT symbol, themes FROM company_text WHERE themes <> '{}'")},
           "idx": {}}
    for r in _try(q, "SELECT index_code, symbol, weight FROM index_members"):
        out["idx"].setdefault(r["symbol"], {})[r["index_code"]] = r["weight"]
    return out


def _try(q, sql):
    """Tables from migration 015 may be empty or not there yet: the screener still loads."""
    try:
        return q(sql)
    except Exception:
        return []


def _div(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def _pos(a, b):
    """a / b when b is positive."""
    return a / b if a is not None and b is not None and b > 0 else None


def _borrowing_rate(interest, debt, tnx):
    """What borrowing costs a company: its interest over its debt. With none, or under 1% (a convertible's coupon, or
    interest that leaves out a finance arm's, like Ford Credit's), what a sound company pays: the 10-year rate and 1.5%."""
    rate = _pos(interest, debt)
    return min(0.15, rate) if rate is not None and rate >= 0.01 else tnx / 100 + 0.015


def _chg(a, b):
    return a / b - 1 if a is not None and b is not None and b > 0 else None


def _date(v):
    if v is None:
        return None
    if hasattr(v, "astimezone") and hasattr(v, "hour"):
        return v.astimezone(ET).date().isoformat()
    return v.isoformat() if hasattr(v, "isoformat") else str(v)


def _day(v):
    try:
        return datetime.date.fromisoformat(_date(v)[:10]) if v is not None else None
    except ValueError:
        return None


def _fresh(at, session):
    """A premarket time on or after the latest session's day (so not a stock that had none today)."""
    a, s = _day(at), _day(session)
    return a is not None and (s is None or a >= s)


def _last_earnings(yahoo, sec):
    """Yahoo's date, or the 8-K's when Yahoo has none or an older report. The 8-K can come a day or
    two after a weekend release (Berkshire), so a Yahoo date up to 5 days before it is kept."""
    if yahoo and sec and 0 <= (sec - yahoo).days <= 5:
        return yahoo.isoformat()
    best = max((d for d in (yahoo, sec) if d), default=None)
    return best.isoformat() if best else None


def _ratio(f):
    try:
        a, b = (float(x) for x in str(f).split(":"))
        return a / b if a > 0 and b > 0 else None
    except ValueError:
        return None


def _split_adjust(price, since, splits):
    """An offer price on today's share basis: divided by every split after the IPO."""
    if not price or not since:
        return None
    since = _day(since)
    for d, f in splits or ():
        k = _ratio(f)
        if k and _day(d) and _day(d) > since:
            price /= k
    return price


def _emp_pair(se, yahoo):
    """The counts from the last two annual reports, when they look like the company's total:
    about a year apart, within half to double of each other, and near Yahoo's count if it has one."""
    a, b, fa, fb = se.get("emp"), se.get("emp_prev"), _day(se.get("emp_fy")), _day(se.get("emp_prev_fy"))
    if not (a and b and fa and fb and 300 <= (fa - fb).days <= 430 and 0.5 <= a / b <= 2):
        return False
    return not yahoo or 0.5 <= a / yahoo <= 2.5


def _split_text(f):
    try:
        a, b = (float(x) for x in str(f).split(":"))
    except (TypeError, ValueError):
        return None
    if a <= 0 or b <= 0:
        return None
    n = lambda x: f"{x:g}"
    return f"{n(a)}-for-{n(b)} split" if a >= b else f"{n(a)}-for-{n(b)} reverse split"


def _earn_time(at, estimated):
    if at is None or estimated:
        return "Not confirmed" if at is not None else None
    t = at.astimezone(ET)
    h = t.hour + t.minute / 60
    return "Before open" if h < 9.5 else "After close" if h >= 16 else "During market"


def _adj_eps(hist, split_at, now):
    """Adjusted EPS over the last 4 reported quarters (the basis analysts estimate: one-offs excluded).
    None unless all 4 are there, the latest ended within ~200 days, and no split came after the first.
    Yahoo sometimes records a quarter's GAAP figure instead (GOOGL's 9.11 against a 2.90 estimate, a
    one-off gain left in): a quarter more than double off its estimate leaves the measure blank."""
    last4 = [h for h in hist if h.get("q")][-4:]
    if len(last4) < 4 or any(h.get("a") is None or h.get("e") is None for h in last4):
        return None
    if any(abs(h["a"] - h["e"]) > 2 * abs(h["e"]) + 0.05 for h in last4):
        return None
    first, latest = _day(last4[0]["q"]), _day(last4[-1]["q"])
    today = _day(now) or datetime.date.today()
    if not first or not latest or (today - latest).days > 200:
        return None
    split = _day(split_at)
    if split and split > first:
        return None
    return sum(h["a"] for h in last4)


def _cagr(a, b, years):
    return (b / a) ** (1 / years) - 1 if a and b and a > 0 and b > 0 else None


def row(r, b, more, cons, tg, est, kk, fin_co):
    """Fill r (one screener row, base measures already set) with the wider measures."""
    sym, p, cap, ev = r["symbol"], r["price"], r["market_cap"], r["ev"]
    st = more["stats"].get(sym) or {}
    fs = more["fin"].get(b["cik"]) or {}
    pr = more["prof"].get(sym) or {}
    for k in KEYS:   # every column exists, even where a branch below doesn't apply
        r.setdefault(k, None)
    for k in STATS:
        r[k] = st.get(k)
    for k, sk in STATS_DAYS.items():
        r[k] = st.get(sk)
    for k in FIN:
        r[k] = fs.get(k)
    # split-adjusted versions replace the raw SEC ones
    for k, fk in (("eps_3y", "eps_3y_adj"), ("div_3y", "div_3y_adj"), ("div_5y", "div_5y_adj")):
        if fk in fs:
            r[k] = fs[fk]
    if r.get("vol_1y") is None:
        r["vol_1y"] = st.get("vol_1y_d")

    # price and volume
    o, lo, hi, pc = b["open"], b["day_low"], b["day_high"], b["prev_close"]
    r.update(open=o, day_low=lo, day_high=hi, prev_close=pc, price_date=_date(b["market_time"]),
             dollar_vol=p * b["volume"] if b["volume"] is not None else None,
             pre_close=b["pre_close"] if _fresh(b["pre_close_at"], b["market_time"]) else None,
             post_price=b["post_price"], post_chg=b["post_change_pct"] / 100 if b["post_change_pct"] is not None else None,
             low_52w=b["low_52w"], high_52w=b["high_52w"], gap=_chg(o, pc), chg_open=_chg(p, o),
             day_pos=(p - lo) / (hi - lo) if lo is not None and hi is not None and hi > lo else None,
             avg_volume_10d=b["avg_volume_10d"], chg_52w_low=_chg(p, b["low_52w"]),
             ath_chg=_chg(p, st.get("ath")), atl_chg=_chg(p, st.get("atl")), ret_first=st.get("ret_first_open"),
             vs_ma20=_chg(p, st.get("ma20")), vs_ma150=_chg(p, st.get("ma150")), ma50_200=_chg(b["ma50"], b["ma200"]))
    if _fresh(b["pre_time"], b["market_time"]):   # a premarket trade since the last session's start
        r["pre_price"] = b["pre_price"]
        r["pre_chg"] = b["pre_change_pct"] / 100 if b["pre_change_pct"] is not None else None
    if r["ath"] is not None and p > r["ath"]:   # today's price is above the stored high
        r["ath"], r["ath_chg"], r["ath_day"] = p, 0.0, r["price_date"]
    r["yield_ttm"] = _pos(st.get("div_ttm"), p)
    if st.get("div_pay_years") is not None:
        r["div_years"] = st["div_pay_years"]

    # company
    country = pr.get("country")
    emp, emp0 = pr.get("employees"), pr.get("employees_prev")
    se = more["sec"].get(b["cik"]) or {}
    if _emp_pair(se, emp):   # the last two annual reports: a change we can show now, not after the next count
        emp, emp0 = se["emp"], se["emp_prev"]
    fy = pr.get("fy_end")
    w = more["idx"].get(sym) or {}
    r.update(country=country, state=pr.get("state") if country == "United States" else None,
             employees=pr.get("employees") if pr.get("employees") is not None else se.get("emp"),
             emp_chg=emp - emp0 if emp is not None and emp0 is not None else None,
             emp_growth=_chg(emp, emp0), founded=pr.get("founded") or se.get("founded_wd"),
             ipo_date=_date(b["first_trade"]) or st.get("first_day") or _date(se.get("ipo_filed")),
             fy_end=MONTHS[fy.month - 1] if fy else None,
             is_spac="Yes" if (b["sec_industry"] == "Blank Checks" or b["sic"] == 6770) else "No",
             options=None if b["has_options"] is None else "Yes" if b["has_options"] else "No",
             in_index=", ".join(INDEXES[c] for c in INDEXES if c in w) or "None",
             themes=", ".join(more["themes"].get(sym) or []) or None,
             w_sp500=w.get("sp500"), w_ndx=w.get("ndx"), w_dji=w.get("dji"), w_rut=w.get("rut"),
             price_cur=b["currency"], fin_cur=b["fin_currency"],
             split_type=_split_text(pr.get("split_factor")), split_date=_date(pr.get("split_date")))

    # earnings and estimates
    r["last_earnings"] = _last_earnings(_day(b["last_earnings_at"]), _day(se.get("earnings_at")))
    ipo_px = _split_adjust(se.get("ipo_price"), se.get("ipo_filed"), more["splits"].get(sym))
    r.update(ipo_price=ipo_px, ipo_ret=_chg(p, ipo_px))
    r["earnings_time"] = _earn_time(b["earnings_at"], b["earnings_estimated"])
    e0q, e1q, e0, e1 = (est.get(k) or {} for k in ("0q", "+1q", "0y", "+1y"))
    r.update(est_eps_q=e0q.get("eps_avg"), est_rev_q=e0q.get("rev_avg"),
             eps_g_q=e0q.get("eps_growth"), eps_g_nq=e1q.get("eps_growth"), eps_g_ny=e1.get("eps_growth"),
             rev_g_q=e0q.get("rev_growth"), rev_g_nq=e1q.get("rev_growth"), rev_g_ny=e1.get("rev_growth"),
             eps_g_2y=_cagr(e0.get("eps_year_ago"), e1.get("eps_avg"), 2),
             rev_g_2y=_cagr(e0.get("rev_year_ago"), e1.get("rev_avg"), 2))
    hist = pr.get("earnings") or []
    if hist:
        a, e = hist[-1].get("a"), hist[-1].get("e")
        r["eps_surprise"] = (a - e) / abs(e) if a is not None and e else None
        n = 0
        for h in reversed(hist[-4:]):
            if h.get("a") is None or h.get("e") is None or h["a"] <= h["e"]:
                break
            n += 1
        r["beat_streak"] = n
        r["eps_adj_ttm"] = eps_adj = _adj_eps(hist, pr.get("split_date"), b["market_time"])
        r["pe_adj"] = p / eps_adj if eps_adj and eps_adj > 0 and p / eps_adj < 1e4 else None
    if tg and r["upside"] is not None:   # the mean target passed the base row's sanity check
        r.update(target=tg["target_mean"], target_median=tg["target_median"], target_low=tg["target_low"],
                 target_high=tg["target_high"], upside_low=_chg(tg["target_low"], p), upside_high=_chg(tg["target_high"], p))

    # dividends and shares
    r.update(dps=b["div_rate"], ex_div=_date(pr.get("ex_div_date")),
             pay_date=_date(b["div_pay_date"] or pr.get("div_pay_date")), avg_yield_5y=pr.get("avg_yield_5y"),
             net_buyback=-r["shares_1y"] if r.get("shares_1y") is not None else None)
    so = r["shares_out"]
    ipo_n = se.get("ipo_shares")
    if ipo_n:
        ipo_n *= ownership.factor(forecast.all_splits(more["splits"].get(sym), pr), se["ipo_filed"])
    short, listed = pr.get("shares_short"), _day(b["first_trade"]) or _day(st.get("first_day"))
    fl = ownership.free_float(pr.get("float_shares"), so, cap / p if cap and p else None, pr.get("insider_pct"), short,
                              pr.get("short_pct_float"), ipo_n, listed)
    r.update(float_shares=round(fl) if fl else None, float_pct=min(1.0, fl / so) if fl and so else None,
             insider_pct=pr.get("insider_pct"), short_float=short / fl if short and fl and short / fl <= 1.5 else None,
             short_ratio=pr.get("short_ratio"), short_chg=_chg(short, pr.get("shares_short_prior")))
    if pr.get("short_pct_shares") is not None:
        r["short_pct"] = pr["short_pct_shares"]

    # per share and valuation
    # market cap over price counts every share class in this class's units (BRK-B: 2.2B, not the 1.4B B shares)
    sh = cap / p if cap and p else fs.get("_shares") or so
    eps = b["eps_ttm"] if b["eps_ttm"] is not None else fs.get("_eps_ttm")
    ni, fcf, rev, ebitda = r["net_income"], r["fcf"], r["revenue"], r["ebitda"]
    eq, tbv, nc = fs.get("equity"), fs.get("tbv"), fs.get("net_cash")
    r.update(eps_ttm=eps, bvps=_div(eq, sh), tbvps=_div(tbv, sh), fcf_ps=_div(fcf, sh), net_cash_ps=_div(nc, sh),
             cash_cap=_div(fs.get("total_cash"), cap),
             ev_earnings=_pos(ev, ni), ev_fcf=_pos(ev, fcf), p_ebitda=_pos(cap, ebitda), fcf_ev=_pos(fcf, ev),
             p_tbv=_pos(cap, tbv), p_fcf_sbc=_pos(cap, fs.get("fcf_sbc")), p_ocf_sbc=_pos(cap, fs.get("ocf_sbc")),
             cape=_pos(cap, fs.get("_ni_10y_avg")))
    if ev is not None and ev <= 0:
        r["ev_earnings"] = r["ev_fcf"] = r["fcf_ev"] = None
    # forward sales: the next fiscal year once the current one is more than half over
    fwd = e1.get("rev_avg") or e0.get("rev_avg")
    r["ps_fwd"], r["ev_sales_fwd"] = _pos(cap, fwd), _pos(ev, fwd) if ev and ev > 0 else None
    reit = b["sic"] == 6798 or "Real Estate Investment Trust" in (b["sec_industry"] or "")
    if reit and ni is not None and fs.get("da") is not None:
        r["ffo"] = ni + fs["da"]
        r["p_ffo"] = _pos(cap, r["ffo"])
    ca, tl = fs.get("cur_assets"), fs.get("liabilities")
    if ca is not None and tl is not None and sh:
        r["ncav_ps"] = (ca - tl) / sh
        r["p_ncav"] = _pos(p, r["ncav_ps"])
    for k in ("ev_earnings", "ev_fcf", "p_ebitda", "p_tbv", "p_fcf_sbc", "p_ocf_sbc", "ps_fwd", "ev_sales_fwd", "p_ffo",
              "cape", "p_ncav"):
        if r[k] is not None and r[k] > 1e4:
            r[k] = None

    # fair value
    rates = more["rates"]
    tnx = rates.get("tnx")
    aaa = rates.get("aaa") or (tnx + 0.75 if tnx is not None else None)
    g5 = r.get("eps_5y")
    if eps and eps > 0 and g5 is not None and g5 > 0:
        r["lynch_fv"] = eps * max(5.0, min(25.0, g5 * 100))
        r["lynch_up"] = r["lynch_fv"] / p - 1
    bv = r["bvps"]
    if eps and eps > 0 and bv and bv > 0:
        r["graham_num"] = math.sqrt(22.5 * eps * bv)
        r["graham_up"] = r["graham_num"] / p - 1
    g = r["eps_g_2y"] if r["eps_g_2y"] is not None else g5
    if eps and eps > 0 and g is not None and aaa:
        r["graham_fv"] = eps * (8.5 + 2 * max(0.0, min(15.0, g * 100))) * 4.4 / aaa
        r["graham_fv_up"] = r["graham_fv"] / p - 1
    beta = st.get("beta_5y") or st.get("beta_2y")
    debt = r["debt"]
    if None not in (tnx, beta, debt) and cap:
        re_ = tnx / 100 + max(0.5, min(2.5, beta)) * 0.05
        rd = _borrowing_rate(fs.get("_int"), debt, tnx)
        t = r.get("tax_rate")
        t = t if t is not None and 0 <= t <= 0.35 else 0.21
        r["wacc"] = (cap * re_ + debt * rd * (1 - t)) / (cap + debt)
    ta = fs.get("assets")
    if not fin_co and ta and ta > 0 and tl and tl > 0 and None not in (fs.get("wc"), fs.get("_re"), fs.get("ebit"), rev):
        r["altman_z"] = (1.2 * fs["wc"] + 1.4 * fs["_re"] + 3.3 * fs["ebit"] + rev) / ta + 0.6 * cap / tl
    n_emp = r["employees"]
    if n_emp and n_emp > 0:
        r["rev_per_emp"] = _div(rev, n_emp)
        r["profit_per_emp"] = _div(ni, n_emp)


def _median(xs):
    xs = sorted(xs)
    n = len(xs)
    return None if not n else xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def finish(cols, ciks):
    """Measures that compare stocks: sector and industry P/E (median of positive P/Es, at least 5
    stocks), and which share class is a company's primary listing (the one with the most dollar volume)."""
    n = len(cols["symbol"])
    for grp, pre in (("sector", "sector_pe"), ("industry", "industry_pe")):
        for src, dst in (("pe_ttm", pre), ("pe_fwd", pre + "_fwd")):
            by = {}
            for i in range(n):
                g, v = cols[grp][i], cols[src][i]
                if g and v is not None and 0 < v < 1000:
                    by.setdefault(g, []).append(v)
            med = {g: _median(v) for g, v in by.items() if len(v) >= 5}
            cols[dst] = [med.get(cols[grp][i]) for i in range(n)]
    best = {}
    for i in range(n):
        key = ciks[i] or cols["symbol"][i]
        dv = (cols["avg_volume"][i] or 0) * (cols["price"][i] or 0)
        if key not in best or dv > best[key][1]:
            best[key] = (i, dv)
    prim = {i for i, _ in best.values()}
    cols["primary"] = ["Yes" if i in prim else "No" for i in range(n)]
