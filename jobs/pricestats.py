"""
Price statistics per stock for the screener, rebuilt nightly from stored prices only (price_daily:
two years of daily bars; price_long: weekly bars back to the first trade) into price_stats.

  technicals   RSI (daily, weekly, monthly), ATR, 20/50/150/200-day averages, relative strength
  performance  price change and total return from 1 week to 20 years and since the first trade,
               yearly growth rates (CAGR), all-time and 52-week highs and lows with dates
  risk         beta (1, 2, 5 years), volatility, Sharpe, Sortino, max drawdown, Calmar
  dividends    last payment, frequency, trailing 12 months, years of increases (Yahoo history)
  statements   per company, into fin_stats: TTM lines, growth, ratios, scores (statements.py)

Daily bars give the last two years exactly; older points come from weekly closes, chained to the
daily series where they overlap, so a split or dividend adjustment made after one of the two was
fetched can't distort a long return. Returns and risk use dividend-adjusted closes ("total
return"), price changes the split-adjusted close. Safe to re-run.
"""
import bisect
import json
import math
from datetime import date, timedelta

import statements
from jobs.common import log

BATCH = 200
WINDOW_DAYS = 800      # daily bars loaded per stock
STALE_DAYS = 10        # no price for this long: not computed (delisted or halted)
BENCH = "SPY"
RF_DEFAULT = 0.04      # risk-free rate when market_rates has no T-bill yield

# Published dividend-growth streaks longer than Yahoo's dividend history can show (it starts in 1962 at the
# earliest; Walmart's in 1974): (consecutive years of increases through RECORDS_THROUGH, per the companies'
# own announcements). Used only while the computed streak still runs unbroken back to within 3 years of the
# data start, so a cut ends it as usual, and years after RECORDS_THROUGH come from the data, not this list.
# Upkeep: none for these; add a company when its streak outgrows its data.
RECORDS_THROUGH = 2025
DIV_RECORDS = {"AWR": 71, "DOV": 70, "NWN": 70, "GPC": 69, "PG": 69, "EMR": 69, "PH": 69, "CINF": 65,
               "KO": 63, "JNJ": 63, "WMT": 52}


# ── small helpers ───────────────────────────────────────────────────────────
def back(d, years=0, months=0, days=0):
    """The calendar date `years`/`months`/`days` before d (Feb 29 -> Feb 28)."""
    m = d.year * 12 + d.month - 1 - years * 12 - months
    y, mo = divmod(m, 12)
    day = d.day
    while True:
        try:
            out = date(y, mo + 1, day)
            break
        except ValueError:
            day -= 1
    return out - timedelta(days=days)


def at(days, vals, d):
    """Value at the last point on or before d, or None if d is before the series."""
    i = bisect.bisect_right(days, d) - 1
    return vals[i] if i >= 0 else None


def rsi(closes, n=14):
    """Wilder's RSI of the last point."""
    if len(closes) < n + 1:
        return None
    ag = sum(max(closes[i] - closes[i - 1], 0) for i in range(1, n + 1)) / n
    al = sum(max(closes[i - 1] - closes[i], 0) for i in range(1, n + 1)) / n
    for i in range(n + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (n - 1) + max(d, 0)) / n
        al = (al * (n - 1) + max(-d, 0)) / n
    if al == 0:
        return 100.0 if ag > 0 else 50.0
    return 100 - 100 / (1 + ag / al)


def atr(highs, lows, closes, n=14):
    if len(closes) < n + 1:
        return None
    trs = [max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
           for i in range(1, len(closes))]
    a = sum(trs[:n]) / n
    for t in trs[n:]:
        a = (a * (n - 1) + t) / n
    return a


def rets(vals):
    return [vals[i] / vals[i - 1] - 1 for i in range(1, len(vals)) if vals[i - 1] > 0]


def stdev(xs):
    if len(xs) < 2:
        return None
    m = sum(xs) / len(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def beta(a, b):
    """Beta of returns a against market returns b (same length)."""
    if len(a) < 30:
        return None
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    var = sum((y - mb) ** 2 for y in b)
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / var if var > 0 else None


def mdd(vals):
    """Largest fall from a running peak, as a negative fraction."""
    peak, worst = None, 0.0
    for v in vals:
        if peak is None or v > peak:
            peak = v
        elif peak > 0:
            worst = min(worst, v / peak - 1)
    return worst


def cagr(ratio, years):
    return ratio ** (1 / years) - 1 if ratio and ratio > 0 and years > 0 else None


# ── series ──────────────────────────────────────────────────────────────────
def daily_series(rows):
    """[(day, open, high, low, close, volume, adj)] ascending -> dict of lists. Days without an
    adjusted close (stored after the last history fetch) reuse the latest adjustment factor."""
    out = {k: [] for k in ("days", "open", "high", "low", "close", "volume", "adj")}
    f = None
    for d, o, h, l, c, v, a in rows:
        if not c or c <= 0:
            continue
        if a and a > 0:
            f = a / c
        out["days"].append(d)
        out["close"].append(c)
        out["open"].append(o if o and o > 0 else c)
        out["high"].append(h if h and h > 0 else c)
        out["low"].append(l if l and l > 0 else c)
        out["volume"].append(v or 0)
        out["adj"].append(c * f if f else c)
    return out


def week_end(d):
    """Weekly bars are dated their Monday and hold Friday's close; the partial last bar is dated its trade."""
    return d + timedelta(days=4) if d.weekday() == 0 else d


def combined(long_days, long_vals, dd, dv):
    """Weekly series (older) joined to daily (recent) on one basis: (days, vals, scale) where the
    daily part is multiplied by `scale` so the two meet at the first week-end inside the daily range.
    Returns weekly points up to the join, then every daily point."""
    if not dd:
        return [], [], 1.0
    if not long_days:
        return list(dd), list(dv), 1.0
    j = bisect.bisect_left(long_days, dd[0])
    if j >= len(long_days):          # weekly ends before the daily series starts: no overlap
        return list(dd), list(dv), 1.0
    jd = long_days[j]
    dvj = at(dd, dv, jd)
    if not dvj or not long_vals[j]:
        return list(dd), list(dv), 1.0
    k = long_vals[j] / dvj
    i = bisect.bisect_right(dd, jd)
    return long_days[:j + 1] + dd[i:], long_vals[:j + 1] + [v * k for v in dv[i:]], k


def weekly(days, vals):
    """Last value per ISO week."""
    out_d, out_v, key = [], [], None
    for d, v in zip(days, vals):
        k = d.isocalendar()[:2]
        if k == key:
            out_d[-1], out_v[-1] = d, v
        else:
            out_d.append(d)
            out_v.append(v)
            key = k
    return out_d, out_v


def monthly(days, vals):
    out_d, out_v, key = [], [], None
    for d, v in zip(days, vals):
        k = (d.year, d.month)
        if k == key:
            out_d[-1], out_v[-1] = d, v
        else:
            out_d.append(d)
            out_v.append(v)
            key = k
    return out_d, out_v


def since(days, vals, start):
    i = bisect.bisect_left(days, start)
    return days[i:], vals[i:]


def aligned(a_days, a_vals, b_days, b_vals):
    """Returns of a and b over the points both have (by date)."""
    bm = dict(zip(b_days, b_vals))
    pts = [(v, bm[d]) for d, v in zip(a_days, a_vals) if d in bm]
    ra, rb = [], []
    for (a0, b0), (a1, b1) in zip(pts, pts[1:]):
        if a0 > 0 and b0 > 0:
            ra.append(a1 / a0 - 1)
            rb.append(b1 / b0 - 1)
    return ra, rb


def weekly_keyed(days, vals):
    """Week-end series keyed by ISO week, for lining stocks up with the benchmark."""
    wd, wv = weekly(days, vals)
    return [d.isocalendar()[:2] for d in wd], wv


# ── one stock ───────────────────────────────────────────────────────────────
HORIZONS = {"1w": (0, 0, 7), "1m": (0, 1, 0), "3m": (0, 3, 0), "6m": (0, 6, 0), "1y": (1, 0, 0),
            "3y": (3, 0, 0), "5y": (5, 0, 0), "10y": (10, 0, 0), "15y": (15, 0, 0), "20y": (20, 0, 0)}
YEARS = {"1y": 1, "3y": 3, "5y": 5, "10y": 10, "15y": 15, "20y": 20}


def _ratio(days, vals, now_v, d, first_day):
    """now / value at d, or None when the stock has no price that far back."""
    if first_day and d < first_day:
        return None
    v = at(days, vals, d)
    return now_v / v if v and v > 0 else None


def pe_avgs(pdays, pvals, px, eps_hist):
    """Average P/E over the last 3, 5 and 10 fiscal years: price at each year end (today's share
    basis) over that year's diluted EPS (same basis); loss years are left out."""
    out = {}
    if not pvals or not pvals[-1]:
        return out
    pes = []
    for end, eps in eps_hist:   # newest first
        p = at(pdays, pvals, end)
        pes.append(min(300.0, p / pvals[-1] * px / eps) if p and eps and eps > 0 else None)
    for n in (3, 5, 10):
        if len(pes) >= n:
            v = [x for x in pes[:n] if x is not None]
            if len(v) >= math.ceil(n * 0.6):
                out[f"pe_avg_{n}y"] = sum(v) / len(v)
    return out


def ps_rel(pdays, pvals, sales):
    """The usual price / sales over the last 3 to 5 years (the middle of its quarterly readings), as a multiple of
    today's. Both come from the same series, so currencies and share classes cancel out. sales: oldest first."""
    if len(sales) < 2 or not pvals or (pdays[-1] - sales[-1][0]).days > 550:
        return None
    ends = [e for e, _ in sales]

    def ratio(d):
        p, t = at(pdays, pvals, d), d - timedelta(days=60)   # sales are public about two months after a period ends
        if p is None or d < pdays[0] or t < ends[0]:
            return None
        i = bisect.bisect_right(ends, t)
        s = sales[i - 1][1]
        if i < len(sales):
            s += (sales[i][1] - s) * (t - ends[i - 1]).days / (ends[i] - ends[i - 1]).days
        return p / s

    now = pvals[-1] / sales[-1][1]
    v = sorted(x for x in (ratio(pdays[-1] - timedelta(days=91 * k)) for k in range(1, 21)) if x)
    if len(v) < 12 or now <= 0:      # under three years of trading there is no usual (SanDisk)
        return None
    return max(0.02, min(50.0, (v[(len(v) - 1) // 2] + v[len(v) // 2]) / 2 / now))


def compute(dly, lng, bench, rf, eps_hist=(), sales=()):
    """dly: daily_series(); lng: price_long row dict or None; bench: prepared benchmark series;
    eps_hist: [(fiscal year end, EPS on today's share basis)] newest first; sales: statements.sales_history()."""
    s = {}
    dd, close, adj = dly["days"], dly["close"], dly["adj"]
    today, px = dd[-1], close[-1]
    first_day = (lng or {}).get("first_day")
    ldays = [week_end(d) for d in (lng or {}).get("days") or []]
    pdays, pvals, _ = combined(ldays, (lng or {}).get("closes") or [], dd, close)
    adays, avals, _ = combined(ldays, (lng or {}).get("adj") or [], dd, adj)
    pnow, anow = pvals[-1], avals[-1]
    if not first_day:
        first_day = dd[0] if len(dd) < 400 else None   # under two years of bars: listed recently

    # technicals (daily)
    s["rsi"] = rsi(close[-300:])
    s["rsi_w"] = rsi(weekly(pdays, pvals)[1][-120:])
    s["rsi_m"] = rsi(monthly(pdays, pvals)[1][-120:])
    a = atr(dly["high"][-300:], dly["low"][-300:], close[-300:])
    s["atr"] = a
    s["atr_pct"] = a / px if a else None
    for n in (20, 50, 150, 200):
        s[f"ma{n}"] = sum(close[-n:]) / n if len(close) >= n else None
    # relative strength input: IBD's weighting of the last four quarters (latest counted twice)
    r = [_ratio(dd, close, px, back(today, months=m), None) for m in (3, 6, 9, 12)]
    s["rs_raw"] = 0.4 * r[0] + 0.2 * r[1] + 0.2 * r[2] + 0.2 * r[3] if all(r) else None

    # performance
    for k, (y, m, dys) in HORIZONS.items():
        d = back(today, y, m, dys)
        pr, tr = _ratio(pdays, pvals, pnow, d, first_day), _ratio(adays, avals, anow, d, first_day)
        if k not in ("1w", "1m", "3m", "6m", "1y"):
            s[f"perf_{k}"] = pr - 1 if pr else None
        s[f"tr_{k}"] = tr - 1 if tr else None
        if k in YEARS:
            s[f"cagr_{k}"] = cagr(tr, YEARS[k])
    ye = date(today.year - 1, 12, 31)
    tr = _ratio(adays, avals, anow, ye, first_day)
    s["tr_ytd"] = tr - 1 if tr else None
    if first_day:
        s["first_day"] = first_day.isoformat()
        near = lambda ds: ds and ds[0] <= first_day + timedelta(days=7)   # series reaches back to the first trade
        if lng and (lng.get("first_open") or 0) > 0 and near(pdays):
            s["ret_first_open"] = pnow / lng["first_open"] - 1      # both on the weekly basis
        if near(adays) and avals[0] > 0:
            yrs = (today - first_day).days / 365.25
            s["tr_all"] = anow / avals[0] - 1
            s["cagr_all"] = cagr(anow / avals[0], yrs) if yrs >= 1 else None

    if eps_hist and pdays and pdays[0] <= eps_hist[-1][0]:
        s.update(pe_avgs(pdays, pvals, px, eps_hist))
    s["ps_rel"] = ps_rel(pdays, pvals, sales)

    # 52-week and all-time highs and lows (intraday)
    i0 = bisect.bisect_left(dd, back(today, 1))
    hs, ls = dly["high"][i0:], dly["low"][i0:]
    if hs:
        ih, il = max(range(len(hs)), key=hs.__getitem__), min(range(len(ls)), key=ls.__getitem__)
        s["hi52_day"], s["lo52_day"] = dd[i0 + ih].isoformat(), dd[i0 + il].isoformat()
    dh = max(range(len(dd)), key=dly["high"].__getitem__)
    dl = min(range(len(dd)), key=dly["low"].__getitem__)
    ath, ath_day, atl, atl_day = dly["high"][dh], dd[dh], dly["low"][dl], dd[dl]
    if lng and lng.get("ath"):
        k = pvals[-1] / close[-1] if close[-1] else 1   # weekly basis per daily unit
        lath, latl = lng["ath"] / k, (lng.get("atl") or 0) / k
        if lath > ath:
            ath, ath_day = lath, lng["ath_day"]
        if latl and latl < atl:
            atl, atl_day = latl, lng["atl_day"]
    s["ath"], s["ath_day"], s["atl"], s["atl_day"] = ath, ath_day.isoformat(), atl, atl_day.isoformat()

    # risk: daily for one and two years, weekly beyond
    y1 = since(dd, adj, back(today, 1))
    r1 = rets(y1[1])
    if len(r1) >= 200:
        v1 = stdev(r1) * math.sqrt(252)
        s["vol_1y_d"] = v1
        tr1 = y1[1][-1] / y1[1][0]
        s["mdd_1y"] = mdd(y1[1])
        down = [min(0.0, x - rf / 252) for x in r1]
        dd1 = math.sqrt(sum(x * x for x in down) / len(down)) * math.sqrt(252)
        s["sharpe_1y"] = (tr1 - 1 - rf) / v1 if v1 > 0 else None
        s["sortino_1y"] = (tr1 - 1 - rf) / dd1 if dd1 > 0 else None
        s["calmar_1y"] = (tr1 - 1) / -s["mdd_1y"] if s["mdd_1y"] < 0 else None
        if bench:
            ra, rb = aligned(y1[0], y1[1], *since(bench["dd"], bench["adj"], back(today, 1)))
            s["beta_1y"] = beta(ra, rb) if len(ra) >= 200 else None
    y2 = since(dd, adj, back(today, 2))
    if bench and len(y2[0]) >= 400:
        ra, rb = aligned(y2[0], y2[1], *since(bench["dd"], bench["adj"], back(today, 2)))
        s["beta_2y"] = beta(ra, rb) if len(ra) >= 400 else None
    wdays, wv = weekly(adays, avals)
    wk = [d.isocalendar()[:2] for d in wdays]
    bk = dict(zip(bench["wk"], bench["wv"])) if bench else {}
    for yrs in (3, 5, 10):
        d0 = back(today, yrs)
        if not wdays or wdays[0] > d0 + timedelta(days=14):   # not listed that long
            continue
        i = bisect.bisect_left(wdays, d0)
        w = wv[i:]
        r = rets(w)
        if len(r) < yrs * 52 * 0.9:
            continue
        vol = stdev(r) * math.sqrt(52)
        s[f"vol_{yrs}y"] = vol
        if yrs == 10:
            continue
        g, m = cagr(w[-1] / w[0], yrs), mdd(w)
        s[f"mdd_{yrs}y"] = m
        down = [min(0.0, x - rf / 52) for x in r]
        dv = math.sqrt(sum(x * x for x in down) / len(down)) * math.sqrt(52)
        if g is not None:
            s[f"sharpe_{yrs}y"] = (g - rf) / vol if vol > 0 else None
            s[f"sortino_{yrs}y"] = (g - rf) / dv if dv > 0 else None
            s[f"calmar_{yrs}y"] = g / -m if m < 0 else None
        if yrs == 5 and bk:
            pts = [(x, bk[k]) for k, x in zip(wk[i:], w) if k in bk]
            pairs = [(p1, p0) for p0, p1 in zip(pts, pts[1:]) if p0[0] > 0 and p0[1] > 0]
            ra = [p1[0] / p0[0] - 1 for p1, p0 in pairs]
            rb = [p1[1] / p0[1] - 1 for p1, p0 in pairs]
            s["beta_5y"] = beta(ra, rb) if len(ra) >= 200 else None
    s["mdd_all"] = mdd(avals) if len(avals) > 50 else None

    # dividends (ex-dates and amounts, split-adjusted by Yahoo)
    divs = [(date.fromisoformat(d), a) for d, a in json.loads((lng or {}).get("divs") or "[]") if a]
    if divs:
        s["last_div"], s["last_div_day"] = divs[-1][1], divs[-1][0].isoformat()
        ttm = sum(a for d, a in divs if d > back(today, 1))
        prior = sum(a for d, a in divs if back(today, 2) < d <= back(today, 1))
        s["div_ttm"] = ttm or None
        s["div_1y"] = ttm / prior - 1 if ttm and prior else None
        n2 = sum(1 for d, _ in divs if d > back(today, 2))
        per = n2 / 2
        s["div_freq"] = (None if not n2 else "Monthly" if per >= 10 else "Quarterly" if per >= 3.5
                         else "Semi-Annual" if per >= 1.75 else "Annual" if per >= 0.9 else "Irregular")
        pay = {}
        for d, a_ in divs:
            pay.setdefault(d.year, []).append(a_)
        # a year's regular rate is its average payment, leaving out specials and stray duplicates
        # (over 1.5x the median) and payments Yahoo left unadjusted for a split (under 0.6x): comparing
        # rates rather than yearly sums, a payment landing in the next calendar year can't look like a
        # cut, and a raise mid-year still counts
        def rate(xs):
            med = sorted(xs)[len(xs) // 2]
            reg = [x for x in xs if 0.6 * med <= x <= 1.5 * med]
            return sum(reg) / len(reg)
        by = {y_: rate(xs) for y_, xs in pay.items()}
        y, up = today.year - 1, 0   # full calendar years only
        while y - 1 in by and y in by and by[y] > by[y - 1] * 1.0001:
            up += 1
            y -= 1
        s["div_up_years"] = up if (today.year - 1) in by else 0
        if s["div_up_years"] and y <= min(by) + 3:   # the streak breaks only within 3 years of the data start
            s["div_up_full"] = True
        y, paid = today.year - 1, 0
        while y in by:
            paid += 1
            y -= 1
        s["div_pay_years"] = paid
    return {k: (round(v, 6) if isinstance(v, float) else v) for k, v in s.items() if v is not None}


def div_record(sym, s, last_year):
    """The published streak where the data runs out before the streak does (DIV_RECORDS)."""
    full = s.pop("div_up_full", False)
    if full and sym in DIV_RECORDS and last_year >= RECORDS_THROUGH:
        s["div_up_years"] = max(s["div_up_years"], DIV_RECORDS[sym] + last_year - RECORDS_THROUGH)
    return s


# ── job ─────────────────────────────────────────────────────────────────────
def _load_daily(conn, symbols, start):
    by = {}
    for sym, *row in conn.execute(
            "SELECT symbol, day, open, high, low, close, volume, adj_close FROM price_daily "
            "WHERE symbol = ANY(%s) AND day >= %s ORDER BY symbol, day", (symbols, start)):
        by.setdefault(sym, []).append(row)
    return by


def _load_long(conn, symbols):
    cols = ["days", "closes", "adj", "first_day", "first_open", "ath", "ath_day", "atl", "atl_day", "divs", "splits"]
    out = {}
    for r in conn.execute(f"SELECT symbol, {', '.join(cols)} FROM price_long WHERE symbol = ANY(%s)", (symbols,)):
        d = dict(zip(cols, r[1:]))
        if d["days"]:
            d["divs"] = json.dumps(d["divs"]) if not isinstance(d["divs"], str) else d["divs"]
            out[r[0]] = d
    return out


def _load_history(conn, symbols, longs):
    """Per symbol, on today's share basis: (yearly diluted EPS, newest first; sales per share, oldest first)."""
    rows = {}
    for r in conn.execute(
            "SELECT t.symbol, f.period_type, f.period_end, f.eps_diluted, f.shares_diluted, f.filed, f.revenue FROM financials f "
            "JOIN tickers t ON t.cik = f.cik WHERE t.symbol = ANY(%s) AND f.period_type IN ('A', 'Q')", (symbols,)):
        rows.setdefault(r[0], {"A": [], "Q": []})[r[1]].append(
            {"period_end": r[2], "eps_diluted": r[3], "shares_diluted": r[4], "filed": r[5], "revenue": r[6]})
    out = {}
    for sym, x in rows.items():
        splits = statements.parse_splits((longs.get(sym) or {}).get("splits"))
        out[sym] = statements.eps_history(x["A"], splits), statements.sales_history(x["A"], x["Q"], splits)
    return out


def _rf(conn):
    r = conn.execute("SELECT value FROM market_rates WHERE key = 'irx'").fetchone()
    return r[0] / 100 if r and r[0] is not None and 0 <= r[0] < 25 else RF_DEFAULT


def fin_run(conn, ciks=None):
    """Statement measures per company (statements.compute) into fin_stats."""
    splits = {}
    for cik, js in conn.execute(
            """SELECT DISTINCT ON (t.cik) t.cik, p.splits FROM price_long p JOIN tickers t USING (symbol)
               WHERE t.active AND t.cik IS NOT NULL AND jsonb_array_length(coalesce(p.splits, '[]')) > 0
               ORDER BY t.cik, t.symbol"""):
        splits[cik] = statements.parse_splits(js)
    cols = ["period_type", "period_end", "period_start", *statements.A_FIELDS]
    sql = f"SELECT cik, {', '.join(cols)} FROM financials" + (" WHERE cik = ANY(%s)" if ciks else "") + " ORDER BY cik"
    out, cur_cik, rows, failed = [], None, [], 0

    def flush():
        nonlocal failed
        if cur_cik is None or not rows:
            return
        try:
            v = statements.compute([r for r in rows if r["period_type"] == "A"],
                                   [r for r in rows if r["period_type"] == "Q"], splits.get(cur_cik, ()))
            v = {k: (round(x, 6) if isinstance(x, float) else x) for k, x in v.items()
                 if x is not None and not (isinstance(x, float) and not math.isfinite(x))}
            out.append((cur_cik, json.dumps(v, default=str)))
        except Exception as e:
            failed += 1
            if failed <= 20:
                log(f"  CIK {cur_cik}: {type(e).__name__}: {e}")

    for r in conn.execute(sql, (ciks,) if ciks else ()):
        if r[0] != cur_cik:
            flush()
            cur_cik, rows = r[0], []
        rows.append(dict(zip(cols, r[1:])))
    flush()
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO fin_stats (cik, s, computed_at) VALUES (%s, %s, now()) ON CONFLICT (cik) "
                        "DO UPDATE SET s = EXCLUDED.s, computed_at = now()", out)
        if not ciks:
            cur.execute("DELETE FROM fin_stats WHERE computed_at < now() - interval '3 days'")
    conn.commit()
    log(f"pricestats: statement measures for {len(out)} companies, {failed} failed")
    return len(out)


def run(conn, limit=None):
    latest = conn.execute("SELECT max(day) FROM price_daily").fetchone()[0]
    if latest is None:
        raise RuntimeError("no prices stored; run the prices or history job first")
    start = latest - timedelta(days=WINDOW_DAYS)
    rf = _rf(conn)
    bench = None
    bd = daily_series(_load_daily(conn, [BENCH], start).get(BENCH) or [])
    if bd["days"]:
        bl = _load_long(conn, [BENCH]).get(BENCH)
        ldays = [week_end(d) for d in (bl or {}).get("days") or []]
        cd, cv, _ = combined(ldays, (bl or {}).get("adj") or [], bd["days"], bd["adj"])
        wk, wv = weekly_keyed(cd, cv)
        bench = {"dd": bd["days"], "adj": bd["adj"], "wk": wk, "wv": wv}
    else:
        log(f"pricestats: no {BENCH} prices: betas left empty")
    symbols = [r[0] for r in conn.execute(
        "SELECT symbol FROM tickers WHERE active ORDER BY symbol" + (" LIMIT %s" % int(limit) if limit else ""))]
    log(f"pricestats: {len(symbols)} tickers, prices through {latest}, risk-free {rf:.2%}")
    stats, failed = {}, 0
    for b in range(0, len(symbols), BATCH):
        batch = symbols[b:b + BATCH]
        daily, longs = _load_daily(conn, batch, start), _load_long(conn, batch)
        hist = _load_history(conn, batch, longs)
        for sym in batch:
            rows = daily.get(sym)
            if not rows or (latest - rows[-1][0]).days > STALE_DAYS or len(rows) < 2:
                continue
            try:
                stats[sym] = div_record(sym, compute(daily_series(rows), longs.get(sym), bench, rf, *hist.get(sym, ())),
                                        rows[-1][0].year - 1)
            except Exception as e:   # one odd series must not sink the job
                failed += 1
                if failed <= 20:
                    log(f"  {sym}: {type(e).__name__}: {e}")
    # relative strength: percentile of the weighted return among all stocks, 1-99
    raw = sorted(v["rs_raw"] for v in stats.values() if "rs_raw" in v)
    for v in stats.values():
        x = v.pop("rs_raw", None)
        if x is not None and raw:
            v["rs"] = max(1, min(99, round(bisect.bisect_left(raw, x) / len(raw) * 100)))
    sql = ("INSERT INTO price_stats (symbol, day, s, computed_at) VALUES (%s, %s, %s, now()) "
           "ON CONFLICT (symbol) DO UPDATE SET day = EXCLUDED.day, s = EXCLUDED.s, computed_at = now()")
    with conn.cursor() as cur:
        cur.executemany(sql, [(sym, latest, json.dumps(v)) for sym, v in stats.items()])
        cur.execute("DELETE FROM price_stats WHERE day < %s", (latest - timedelta(days=STALE_DAYS),))
    conn.commit()
    log(f"pricestats: {len(stats)} saved, {failed} failed")
    fin_run(conn)
    if symbols and failed > max(50, len(symbols) // 10):
        raise RuntimeError(f"{failed} of {len(symbols)} tickers failed")
    return len(stats)
