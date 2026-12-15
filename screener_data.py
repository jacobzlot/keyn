"""Screener table: one row per active US stock, ~70 metrics, built from data we already store.

build() returns {"as_of", "keys", "cols": {key: [values in row order]}}. The column catalog
(labels, categories, formats) lives in screener-lib.js; keys here must match it.
"""
import bisect
import datetime as dt
import math

CAPS = [(200e9, "mega"), (10e9, "large"), (2e9, "mid"), (300e6, "small"), (50e6, "micro"), (0, "nano")]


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


def _history(q):
    """Per company: revenue CAGRs, dividend streak and payout from annual_history; EPS and
    dividend-per-share growth and interest cover from annual financials."""
    out = {}
    cur, rows = None, []

    def flush():
        if cur is None or not rows:
            return
        by = {}
        for r in rows:   # one row per fiscal year, the latest filing wins
            if r["fiscal_year"] is not None:
                by[r["fiscal_year"]] = r
        ys = sorted(by)
        if not ys:
            return
        last, d = by[ys[-1]], {}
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
        out[cur] = d

    for r in q("""SELECT cik, fiscal_year, revenue, net_income, dividends_paid
                  FROM annual_history ORDER BY cik, period_end"""):
        if r["cik"] != cur:
            flush()
            cur, rows = r["cik"], []
        rows.append(r)
    flush()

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


def build(q, score=None, grade_ranks=None, grade_keys=(), grade_val=None, moat=None):
    """q(sql, params) -> list of dict rows. score: data/score.json. moat: {cik: {score, level}}."""
    score = score or {}
    stocks = score.get("stocks") or {}
    base = q("""SELECT t.symbol, t.name, t.sector, t.industry, t.exchange, t.cik,
                       q.price, q.change_pct, q.volume, q.avg_volume_3m, q.market_cap::float8 AS market_cap,
                       q.shares_out, q.pe_ttm, q.pe_fwd, q.price_to_book, q.dividend_yield, q.high_52w, q.low_52w,
                       q.ma50, q.ma200, q.earnings_at, q.eps_ttm
                FROM tickers t JOIN quotes q USING (symbol)
                WHERE t.active AND NOT t.is_etf AND q.market_cap > 0 AND q.price > 0
                ORDER BY q.market_cap DESC""")
    fund = {r["cik"]: r for r in q("SELECT * FROM fundamentals")}
    hist = _history(q)
    cons = {r["symbol"]: r for r in q(
        """SELECT DISTINCT ON (symbol) symbol, rating_mean, analysts FROM analyst_consensus
           WHERE day >= CURRENT_DATE - 14 ORDER BY symbol, day DESC""")}
    targets = {r["symbol"]: r["target_mean"] for r in q(   # a day's run can store ratings without targets
        """SELECT DISTINCT ON (symbol) symbol, target_mean FROM analyst_consensus
           WHERE day >= CURRENT_DATE - 14 AND target_mean > 0 ORDER BY symbol, day DESC""")}
    est = {}
    for r in q("""SELECT DISTINCT ON (symbol, period) symbol, period, eps_growth, rev_growth, up_30d, down_30d
                  FROM analyst_estimates WHERE period IN ('0y', '+1y') AND day >= CURRENT_DATE - 14
                  ORDER BY symbol, period, day DESC"""):
        est.setdefault(r["symbol"], {})[r["period"]] = r
    inst = {r["symbol"]: r for r in q(
        "SELECT DISTINCT ON (symbol) symbol, holders, shares FROM inst_summary ORDER BY symbol, period DESC")}
    # nightly technical ratings from jobs/technicals.py; the score file's copy fills any gaps
    tech = {r["symbol"]: r["rating"] for r in q(
        "SELECT symbol, rating FROM technical_ratings WHERE day >= CURRENT_DATE - 7")}
    latest = q("SELECT max(day) AS d FROM price_daily")
    perf = _perf(q, latest[0]["d"] if latest else None)

    keys = ["symbol", "name", "sector", "industry", "exchange", "cap", "market_cap", "ev", "shares_out",
            "keyn", "technical", "wall_street", "analysts", "upside", "moat", "moat_level",
            *[n.lower() for n, _ in grade_keys],
            "price", "change_pct", "volume", "avg_volume", "rel_volume",
            "perf_1w", "perf_1m", "perf_3m", "perf_6m", "perf_ytd", "perf_1y", "mom_12m", "off_high", "range_52w",
            "vs_ma50", "vs_ma200", "ma50", "ma200", "trend",
            "pe_ttm", "pe_fwd", "peg", "ps", "pb", "ev_sales", "ev_ebitda", "p_fcf", "fcf_yield",
            "div_yield", "payout", "div_3y", "div_5y", "div_years",
            "rev_growth", "rev_fwd", "rev_3y", "rev_5y", "eps_growth", "eps_fwd", "eps_3y",
            "revenue", "net_income", "fcf", "ebitda", "gross_margin", "op_margin", "net_margin", "fcf_margin",
            "roe", "roa",
            "earnings_at", "eps_up", "eps_down", "eps_rev",
            "short_pct", "vol_1y",
            "inst_pct", "inst_holders", "ins_net", "ins_buyers",
            "debt", "cash", "net_debt", "de", "current_ratio", "debt_ebitda", "int_cover"]
    cols = {k: [] for k in keys}
    ranks = grade_ranks or {}
    for b in base:
        sym, cik = b["symbol"], b["cik"]
        f, h = fund.get(cik) or {}, hist.get(cik) or {}
        st, kk = stocks.get(sym) or {}, (stocks.get(sym) or {}).get("k") or {}
        c, e0, e1 = cons.get(sym), (est.get(sym) or {}).get("0y") or {}, (est.get(sym) or {}).get("+1y") or {}
        p, cap = b["price"], b["market_cap"]
        debt, cash = f.get("total_debt"), f.get("cash")
        ev = cap + (debt or 0) - (cash or 0) if f else None
        ebitda, fcf, rev = f.get("ebitda_ttm"), f.get("fcf_ttm"), f.get("revenue_ttm")
        hi, lo = b["high_52w"], b["low_52w"]
        m = (moat or {}).get(cik) or {}
        sr = ranks.get(b["sector"]) or {}
        grades = []
        for name, key in grade_keys:
            v, ref = grade_val(st, key) if grade_val else None, sr.get(name) or []
            grades.append(None if v is None or len(ref) < 20 else
                          (bisect.bisect_left(ref, v) + bisect.bisect_right(ref, v)) / 2 / len(ref))
        pf = perf.get(sym) or {}
        ws = c and 1 <= (c["rating_mean"] or 0) <= 5
        ins = inst.get(sym)
        so = b["shares_out"] or f.get("shares_out")
        pe = b["pe_ttm"] if b["pe_ttm"] and b["pe_ttm"] > 0 else None
        eg = f.get("eps_growth")
        ma50, ma200 = b["ma50"], b["ma200"]
        row = {
            "symbol": sym, "name": b["name"], "sector": b["sector"], "industry": b["industry"],
            "exchange": b["exchange"], "cap": _cap(cap), "market_cap": cap, "ev": ev, "shares_out": so,
            "keyn": st.get("s"), "technical": tech.get(sym, st.get("t")),
            "wall_street": 6 - c["rating_mean"] if ws else None, "analysts": c["analysts"] if c else None,
            "upside": targets[sym] / p - 1 if targets.get(sym) else None,
            "moat": m.get("score"), "moat_level": m.get("level") if m.get("score") is not None else None,
            "price": p, "change_pct": b["change_pct"] / 100 if b["change_pct"] is not None else None, "volume": b["volume"], "avg_volume": b["avg_volume_3m"],
            "rel_volume": _div(b["volume"], b["avg_volume_3m"]),
            "mom_12m": kk.get("mom_12_1"),
            "off_high": p / hi - 1 if hi else None,
            "range_52w": (p - lo) / (hi - lo) if hi and lo is not None and hi > lo else None,
            "vs_ma50": p / ma50 - 1 if ma50 else None, "vs_ma200": p / ma200 - 1 if ma200 else None,
            "ma50": ma50, "ma200": ma200,
            "trend": (1 if p > ma50 > ma200 else -1 if p < ma50 < ma200 else 0) if ma50 and ma200 else None,
            "pe_ttm": pe, "pe_fwd": b["pe_fwd"] if b["pe_fwd"] and b["pe_fwd"] > 0 else None,
            "peg": pe / (eg * 100) if pe and eg and eg > 0 else None,
            "ps": _div(cap, rev) if rev and rev > 0 else None,
            "pb": b["price_to_book"] if b["price_to_book"] and b["price_to_book"] > 0 else None,
            "ev_sales": _div(ev, rev) if rev and rev > 0 and ev else None,
            "ev_ebitda": _div(ev, ebitda) if ebitda and ebitda > 0 and ev else None,
            "p_fcf": _div(cap, fcf) if fcf and fcf > 0 else None,
            "fcf_yield": _div(fcf, cap),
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
            "inst_pct": min(1.0, ins["shares"] / so) if ins and so and ins["shares"] else None,
            "inst_holders": ins["holders"] if ins else None,
            "ins_net": kk.get("ins_net_90"), "ins_buyers": kk.get("ins_buyers"),
            "debt": debt, "cash": cash, "net_debt": (debt or 0) - cash if cash is not None else None,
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
        for (name, _), g in zip(grade_keys, grades):
            row[name.lower()] = g
        for k in ("perf_1w", "perf_1m", "perf_3m", "perf_6m", "perf_ytd", "perf_1y"):
            row[k] = p / pf[k] - 1 if pf.get(k) else None
        for k in keys:
            cols[k].append(_num(row.get(k)))
    counts = {k: sum(v is not None for v in cols[k]) for k in keys}   # stocks with a value, per column
    return {"as_of": score.get("as_of"), "n": len(base), "keys": keys, "cols": cols, "counts": counts}
