"""
Build the point-in-time monthly panel: one row per (month-end, stock) with
factor values that only use data public on that date, plus the stock's
next-12-month return and the S&P 500's (SPY) over the same window.

  python -m research.score.build            → DATA/panel.parquet

Point-in-time rules:
  - prices: closes up to the month-end
  - SEC facts: the first-filed value of each period, usable from its filing date
    (later restatements are ignored, so the test never sees revised numbers early)
  - analyst actions / insider filings: dated on announcement / SEC filing date
Survivorship: the universe is today's listed stocks, so companies that were
delisted are missing. That biases absolute returns up; the cross-sectional
ranking test is less affected but not immune.
"""
import bisect
import math
import os
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, timezone

import numpy as np
import pandas as pd

from jobs.sic import sector_for
from research.score.fetch import DATA, load, path

FIRST, LAST_FWD = os.environ.get("FIRST", "2010-12-31"), None  # first formation month-end
MIN_CAP = 300e6
MIN_PRICE = 3.0
# research: KEEP_SMALL=1 also keeps months below the training universe (flagged elig=False), to test
# how the rating does on stocks it was not trained on; PANEL names the output file
KEEP_SMALL = os.environ.get("KEEP_SMALL") == "1"

REV = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet",
       "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet", "RevenuesNetOfInterestExpense",
       "RegulatedAndUnregulatedOperatingRevenue"]
COGS = ["CostOfRevenue", "CostOfGoodsAndServicesSold"]


def _d(s):
    return date.fromisoformat(s)


def _pdate(s):
    for fmt in ("%d-%b-%Y", "%m-%d-%Y", "%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except (TypeError, ValueError):
            pass
    return None


def _days(a, b):
    return (b - a).days


# ── SEC facts → point-in-time series ─────────────────────────────────────────
def _first_filed(rows):
    """Keep the first-filed value for each (start, end)."""
    best = {}
    for start, end, val, filed, form in rows:
        if val is None or filed is None:
            continue
        k = (start, end)
        if k not in best or filed < best[k][1]:
            best[k] = (val, filed)
    return best


def quarters(rows):
    """Flow concept → {quarter_end: (value, known_date)} from direct quarters,
    and from differences of year-to-date figures (Q4 = FY − 9M, cash flow YTD...)."""
    best = _first_filed(rows)
    q = {}
    by_start = defaultdict(list)
    for (start, end), (val, filed) in best.items():
        if not start:
            continue
        s, e = _d(start), _d(end)
        n = _days(s, e)
        if 75 <= n <= 105:
            if e not in q or _d(filed) < q[e][1]:
                q[e] = (val, _d(filed))
        if 75 <= n <= 380:
            by_start[s].append((e, val, _d(filed)))
    for s, lst in by_start.items():
        lst.sort()
        for (e1, v1, f1), (e2, v2, f2) in zip(lst, lst[1:]):
            if 75 <= _days(e1, e2) <= 105 and e2 not in q:
                q[e2] = (v2 - v1, max(f1, f2))
    return q


def share_avgs(rows):
    """Weighted-average share counts → [(end, value, known_date)], from the shortest period reported
    for each end date. Averages don't add up, so no Q4 = FY − 9M differencing as in quarters(),
    which turns two ~550M averages into a ~60K "share count"."""
    best = {}
    for (start, end), (val, filed) in _first_filed(rows).items():
        if not start or not val:
            continue
        n, e = _days(_d(start), _d(end)), _d(end)
        if 75 <= n <= 380 and (e not in best or n < best[e][0]):
            best[e] = (n, val, _d(filed))
    return [(e, val, k) for e, (n, val, k) in best.items()]


def instants(rows):
    """Balance-sheet concept → sorted [(end, value, known_date)]."""
    best = {}
    for start, end, val, filed, form in rows:
        if val is None or filed is None:
            continue
        if end not in best or filed < best[end][1]:
            best[end] = (val, filed)
    return sorted((_d(e), v, _d(f)) for e, (v, f) in best.items())


def annuals(rows):
    """Flow concept → {fiscal_year_end: (value, known_date)} for full-year periods."""
    out = {}
    for (start, end), (val, filed) in _first_filed(rows).items():
        if start and 350 <= _days(_d(start), _d(end)) <= 380:
            e = _d(end)
            if e not in out or _d(filed) < out[e][1]:
                out[e] = (val, _d(filed))
    return out


def ttm_series(q, annual=None):
    """{quarter_end: (value, known)} → sorted [(end, ttm, known)] where four
    consecutive quarters exist; full-year figures fill in where quarters don't
    (foreign filers report only annually)."""
    ends = sorted(q)
    out = []
    for i in range(3, len(ends)):
        win = ends[i - 3:i + 1]
        if all(75 <= _days(a, b) <= 105 for a, b in zip(win, win[1:])):
            out.append((win[-1], sum(q[e][0] for e in win), max(q[e][1] for e in win)))
    have = {e for e, _, _ in out}
    for e, (v, k) in (annual or {}).items():
        if not any(abs(_days(e, h)) <= 20 for h in have):
            out.append((e, v, k))
    return sorted(out)


def merged_annual(facts, names):
    a = {}
    for n in names:
        for e, v in annuals(facts.get(n, [])).items():
            a.setdefault(e, v)
    return a


def merged_flow(facts, names):
    """First available concept wins per quarter (companies switch revenue tags)."""
    q = {}
    for n in names:
        for e, v in quarters(facts.get(n, [])).items():
            q.setdefault(e, v)
    return q


class PIT:
    """Point-in-time lookup: latest record whose known date ≤ t."""

    def __init__(self, recs, max_age=550):
        # recs: [(end, value, known)]
        self.recs = sorted(recs, key=lambda r: r[2])
        self.known = [r[2] for r in self.recs]
        self.max_age = max_age

    def at(self, t, back=0):
        """Value as of t; back=k → the record ending ~k quarters before the latest one."""
        i = bisect.bisect_right(self.known, t)
        if i == 0:
            return None
        avail = self.recs[:i]
        latest = max(avail, key=lambda r: r[0])
        if _days(latest[0], t) > self.max_age:
            return None
        if back == 0:
            return latest[1]
        target = latest[0].toordinal() - back * 91
        cands = [r for r in avail if abs(r[0].toordinal() - target) <= 20]
        return max(cands, key=lambda r: r[2])[1] if cands else None

    def latest(self, t):
        i = bisect.bisect_right(self.known, t)
        if i == 0:
            return None
        r = max(self.recs[:i], key=lambda r: r[0])
        return r if _days(r[0], t) <= self.max_age else None


def same_units(rows, now, abroad=False):
    """Share counts [(end, n, known)] in today's units: some were filed in thousands (Hub Group), and a foreign company counts
    ordinary shares where one traded here can stand for several, in a ratio that may have changed (Honda). Read from the
    newest back, each count is taken in the unit nearest to the one after it. A thousand times off counts as a unit only when
    it then fits closely (Berkshire counts in A shares, 1,500 B shares each)."""
    units, out, ref = (1,), [], now
    if abroad and now and rows and max(rows)[1] and not 0.6 <= max(rows)[1] / now <= 1.7:
        units = (now / max(rows)[1], 1)
    for e, n, k in sorted(rows, reverse=True):
        if n and n > 0 and ref:
            off = lambda x: abs(np.log(x / ref))
            best = min((n * u for u in units), key=off)
            if off(best) > np.log(30):
                x = min((n * u * m for u in units for m in (1e3, 1e-3, 1e6, 1e-6)), key=off)
                best = x if off(x) < np.log(1.35) else best
            n = best
            ref = n if off(n) < np.log(3) else ref
        elif n and n > 0:
            ref = n
        out.append((e, n, k))
    return out[::-1]


def share_count(pts, now, today, t):
    """Shares on day t where SEC's figures have no recent count: a straight line between the counts before and after it.
    pts: [(date, shares)] ascending; now: today's (fetch.shares). None before the first count, or when the two are too
    far apart to be the same thing."""
    if t >= today:
        return now
    i = bisect.bisect_right(pts, (t, float("inf")))
    if i == 0:
        return None
    (d0, n0), (d1, n1) = pts[i - 1], pts[i] if i < len(pts) else (today, now)
    if not n0 or not n1 or not 0.5 <= n1 / n0 <= 2:
        return None
    return n0 + (n1 - n0) * _days(d0, t) / max(1, _days(d0, d1))


_FX = {}


def fx_rate(ccy, t):
    """Units of the currency per dollar on day t; None when unknown."""
    if not _FX:
        _FX.update({"": 1}, **(load(path("fx.json.gz")) if os.path.exists(path("fx.json.gz")) else {}))
    rows, n = _FX.get(ccy) or [], (t - date(1970, 1, 1)).days
    i = bisect.bisect_right(rows, [n, float("inf")])
    return rows[i - 1][1] if i and n - rows[i - 1][0] <= 30 else None


# ── per-stock panel ─────────────────────────────────────────────────────────
# FREQ=W builds a weekly panel (formation date: each week's last trading day) for research on
# how fresh the rating needs to be; horizons are then in weeks (1 month = 4, 12 months = 52).
# FREQ=D builds a daily one (every trading day; horizons in trading days), for research on how
# much the score moves from one day to the next; set FIRST (and UNTIL) to keep it to a few months.
WEEKLY = os.environ.get("FREQ") == "W"
DAILY = os.environ.get("FREQ") == "D"
UNTIL = os.environ.get("UNTIL", "9999")   # last formation date (research)
STEP = ({1: 4, 3: 13, 6: 26, 12: 52} if WEEKLY else {1: 21, 3: 63, 6: 126, 12: 252} if DAILY
        else {1: 1, 3: 3, 6: 6, 12: 12})


def month_ends(ts):
    """Indices of the last trading day of each month (each week with FREQ=W)."""
    d = pd.to_datetime(ts, unit="s")
    if DAILY:
        return np.arange(len(ts))
    if WEEKLY:
        key = (d - pd.to_timedelta(d.day_of_week, unit="D")).normalize().asi8
    else:
        key = d.year * 12 + d.month
    return np.where(np.r_[key[1:] != key[:-1], True])[0]


def build_one(args):
    tick, meta = args
    try:
        return _build_one(tick, meta)
    except Exception as e:  # one broken stock shouldn't kill the build
        return f"{tick}: {e}"


_SPY = {}


def _spy():
    """SPY adjusted closes by day (once per worker process), for beta and correlation."""
    if not _SPY:
        P = load(path("prices", "SPY.json.gz"))
        for t, x in zip(P["t"], P["a"]):
            if x:
                _SPY[datetime.fromtimestamp(t, timezone.utc).date()] = float(x)
    return _SPY


_SPY_ME = []


def _spy_month_ends():
    """Last SPY trading day of each month (the panel's formation dates)."""
    if not _SPY_ME:
        d = sorted(_spy())
        key = (lambda x: x) if DAILY else (lambda x: x.isocalendar()[:2]) if WEEKLY else (lambda x: (x.year, x.month))
        _SPY_ME.extend(x for x, y in zip(d, d[1:] + [None]) if y is None or key(y) != key(x))
    return _SPY_ME


def price_behavior(i, a, c, v, ra, rs):
    """Trading-behaviour features over the past year at day i (ra/rs: stock and SPY daily returns,
    ra[j] = return into day j+1). Same definitions as research/score/extra.py, used by the lab tests."""
    out = dict.fromkeys(PRICE_BEHAVIOR, np.nan)
    lo = max(0, i - 252)
    x, m = ra[lo:i], rs[lo:i]
    ok = ~np.isnan(x) & ~np.isnan(m)
    x, m = x[ok], m[ok]
    if len(x) < 60:
        return out
    vm = m.var(ddof=1)
    beta = np.cov(x, m)[0, 1] / vm if vm > 0 else np.nan
    res = x - beta * m
    n, d = len(x), x - x.mean()
    m2, m3 = (d ** 2).mean(), (d ** 3).mean()
    out.update(beta=beta, idio_vol=float(np.std(res, ddof=1)) * math.sqrt(252),
               max_ret=float(np.nanmax(ra[max(0, i - 21):i])) if i > 0 else np.nan,
               skew=math.sqrt(n * (n - 1)) / (n - 2) * m3 / m2 ** 1.5 if m2 > 0 else np.nan,
               corr_spy=beta * math.sqrt(vm) / x.std(ddof=1) if x.std(ddof=1) > 0 else np.nan,
               log_price=math.log(c[i]) if c[i] > 0 else np.nan,
               dd_52w=a[i] / np.max(a[lo:i + 1]) - 1)
    j = max(0, i - 63)
    dv = c[j + 1:i + 1] * v[j + 1:i + 1]
    am = np.abs(ra[j:i]) / np.where(dv > 0, dv, np.nan)
    am = np.nanmean(am) if np.isfinite(am).any() else np.nan
    out["amihud"] = math.log(am * 1e6) if am and am > 0 else np.nan
    v21, v252 = v[max(0, i - 20):i + 1].mean(), v[max(0, i - 251):i + 1].mean()
    out["vol_chg"] = math.log(v21 / v252) if v21 > 0 and v252 > 0 else np.nan
    return out


PRICE_BEHAVIOR = ["beta", "idio_vol", "max_ret", "skew", "corr_spy", "amihud", "vol_chg", "log_price", "dd_52w"]


def technicals(i, c, a):
    """Price-only data points of the technical rating (technical.py), on trading days, at day i:
    total returns over 1, 3, 6, 9 and 12 months (21-day months), the 50-day trend, the 200-day
    average's slope, 14-day RSI and the distance from the 52-week low."""
    out = {}
    for k, n in (("ret_1m", 21), ("ret_3m", 63), ("ret_6m", 126), ("ret_9m", 189), ("ret_12m", 252)):
        out[k] = a[i] / a[i - n] - 1 if i >= n and a[i - n] > 0 else np.nan
    out["ret_12_1"] = a[i - 21] / a[i - 252] - 1 if i >= 252 and a[i - 252] > 0 else np.nan
    m50 = np.mean(c[max(0, i - 49):i + 1])
    m200 = np.mean(c[max(0, i - 199):i + 1])
    out["sma50"] = c[i] / m50 - 1 if i >= 49 else np.nan
    out["sma50_200"] = m50 / m200 - 1 if i >= 199 else np.nan
    out["sma200_slope"] = m200 / np.mean(c[i - 220:i - 20]) - 1 if i >= 220 else np.nan
    d = np.diff(a[max(0, i - 14):i + 1])
    up, dn = d[d > 0].sum(), -d[d < 0].sum()
    out["rsi14"] = 100.0 if dn == 0 and up > 0 else 100 - 100 / (1 + up / dn) if dn > 0 else np.nan
    lo = max(0, i - 252)
    out["lo52"] = c[i] / np.min(c[lo:i + 1]) - 1
    return out


def earnings_reaction(days, a, v, sa, q_end, filed, t):
    """Abnormal 3-day return (vs SPY) around the latest earnings release: the heaviest-volume day
    between the quarter's end and its 10-Q/10-K filing (the release comes first, by 8-K)."""
    if q_end is None or filed is None or _days(filed, t) > 100:
        return np.nan
    lo = bisect.bisect_right(days, q_end)
    hi = min(bisect.bisect_right(days, filed) + 1, bisect.bisect_right(days, t))
    if hi - lo < 1 or lo < 60:
        return np.nan
    j = lo + int(np.argmax(v[lo:hi] / max(1.0, float(np.mean(v[lo - 60:lo])))))
    j0, j1 = j - 2, min(j + 1, len(a) - 1, bisect.bisect_right(days, t) - 1)
    if j0 < 0 or j1 <= j0 or not (a[j0] > 0 and sa[j0] > 0):
        return np.nan
    return (a[j1] / a[j0] - 1) - (sa[j1] / sa[j0] - 1)


def residual_momentum(i, ra, rs):
    """12-1 momentum of the stock's own moves (market moves taken out), per unit of their volatility."""
    lo, hi = max(0, i - 252), i - 21
    if hi - lo < 150:
        return np.nan
    x, m = ra[lo:i], rs[lo:i]
    ok = ~np.isnan(x) & ~np.isnan(m)
    if ok.sum() < 150:
        return np.nan
    vm = m[ok].var(ddof=1)
    beta = np.cov(x[ok], m[ok])[0, 1] / vm if vm > 0 else 0.0
    res = (x - beta * m)[: hi - lo]
    res = res[~np.isnan(res)]
    sd = res.std(ddof=1)
    return float(res.sum() / (sd * math.sqrt(len(res)))) if sd > 0 else np.nan


def _build_one(tick, meta):
    pp = path("prices", tick + ".json.gz")
    if not os.path.exists(pp):
        return None
    P = load(pp)
    if P.get("missing") or P.get("type") not in ("EQUITY", None) or len(P["t"]) < 25:
        return None
    ts = np.array(P["t"], dtype=np.int64)
    c = np.array([np.nan if x is None else x for x in P["c"]], dtype=float)
    a = np.array([np.nan if x is None else x for x in P["a"]], dtype=float)
    v = np.array([0 if x is None else x for x in P["v"]], dtype=float)
    ok = ~np.isnan(c) & ~np.isnan(a) & (c > 0)
    ts, c, a, v = ts[ok], c[ok], a[ok], v[ok]
    if len(ts) < 25:
        return None
    splits = P.get("splits") or []
    days = pd.to_datetime(ts, unit="s").date

    def split_factor(d):
        """Product of splits after date d (raw shares/price units → today's)."""
        f = 1.0
        for sd, r in splits:
            if datetime.fromtimestamp(sd, timezone.utc).date() > d:
                f *= r
        return f

    # SEC facts
    F = load(path("facts", f"{meta['cik']}.json.gz")) if os.path.exists(path("facts", f"{meta['cik']}.json.gz")) else {}
    rev_q = merged_flow(F, REV)
    ni_q = quarters(F.get("NetIncomeLoss", []))
    oi_q = quarters(F.get("OperatingIncomeLoss", []))
    gp_q = quarters(F.get("GrossProfit", []))
    if not gp_q:
        cg = merged_flow(F, COGS)
        gp_q = {e: (rev_q[e][0] - cg[e][0], max(rev_q[e][1], cg[e][1])) for e in rev_q if e in cg}
    cfo_q = quarters(F.get("NetCashProvidedByUsedInOperatingActivities", []))
    rd_q = quarters(F.get("ResearchAndDevelopmentExpense", []))
    ann = lambda n: annuals(F.get(n, []))
    REVt = PIT(ttm_series(rev_q, merged_annual(F, REV)))
    NIt = PIT(ttm_series(ni_q, ann("NetIncomeLoss")))
    OIt = PIT(ttm_series(oi_q, ann("OperatingIncomeLoss")))
    GPt = PIT(ttm_series(gp_q, ann("GrossProfit")))
    CFOt = PIT(ttm_series(cfo_q, ann("NetCashProvidedByUsedInOperatingActivities")))
    RDt = PIT(ttm_series(rd_q, ann("ResearchAndDevelopmentExpense")))
    ccy = F.get("_ccy")   # the currency of the figures, if not dollars: the market value is turned into it for the price-based ratios
    NIq = PIT([(e, val, k) for e, (val, k) in ni_q.items()])
    # SUE input: quarterly NI with its year-ago change history
    ni_sorted = sorted(ni_q.items())
    ASS = PIT(instants(F.get("Assets", [])))
    EQ = PIT(instants(F.get("StockholdersEquity", [])))
    DEBT = PIT(instants(F.get("LongTermDebt", []) or F.get("LongTermDebtNoncurrent", [])))
    sh_rows = F.get("EntityCommonStockSharesOutstanding") or F.get("CommonStockSharesOutstanding") or []
    # shares in today's split-adjusted units
    counts = [(e, val * split_factor(e), k) for e, val, k in instants(sh_rows)]
    # multi-class companies (META, V, MA…) have no single cover-page count: use diluted weighted shares
    avgs = [(e, val * split_factor(e), k) for e, val, k in share_avgs(F.get("WeightedAverageNumberOfDilutedSharesOutstanding", []))]
    now = meta.get("shares")
    # depositary shares: the filings count ordinary shares, several to each one traded here (Toyota: 10)
    abroad = any(str(r[4]).startswith(("20-F", "40-F")) for r in sh_rows[-3:] or F.get("NetIncomeLoss", [])[-3:])
    counts, avgs = same_units(counts, now, abroad), same_units(avgs, now, abroad)
    SH, SHd = PIT(counts, max_age=400), PIT(avgs, max_age=400)
    all_counts = sorted({**{e: n for e, n, _ in avgs if n}, **{e: n for e, n, _ in counts if n}}.items())

    def real_shares(n, i):
        """None for a share count below the stock's median daily volume: a filing error, such as a
        pre-IPO or SPAC shell's 1, 100 or 1,000 shares, or a count tagged in thousands."""
        return n if n and n > 0 and n >= np.median(v[max(0, i - 62):i + 1]) else None

    # analysts
    A = load(path("analysts", tick + ".json.gz")) if os.path.exists(path("analysts", tick + ".json.gz")) else []
    A = sorted(A, key=lambda r: r.get("epochGradeDate") or 0)
    A_t = [r.get("epochGradeDate") or 0 for r in A]

    # insiders (issuer CIK → [(filing date, buy, sell)])
    INS = meta.get("ins") or []
    INS_d = [r[0] for r in INS]

    # FINRA short interest, usable ~2 weeks after the settlement date
    SI = [(_d(d), q * split_factor(_d(d)), adv * split_factor(_d(d))) for d, q, adv in meta.get("si") or []]
    SI_k = [date.fromordinal(d.toordinal() + 14) for d, _, _ in SI]
    # 13F institutional holdings, usable 50 days after quarter end (filing deadline is 45)
    INST = [(d, sh * split_factor(d), n) for d, (sh, n) in meta.get("inst") or []]
    INST_k = [date.fromordinal(d.toordinal() + 50) for d, _, _ in INST]

    me = month_ends(ts)
    # delisted stock (survivorship-free data): forward returns run to its last trade, less a penalty for
    # bankruptcy or forced delisting, with the proceeds then held in SPY; a part-month at the end is no formation date
    dl = meta.get("delist_pen")
    if dl is not None:
        sme = _spy_month_ends()
        if len(me) and days[me[-1]] not in set(sme):
            me = me[:-1]
        spy_d = sorted(_spy())

    def forward(k, h):
        if k + h < len(me):
            return a[me[k + h]] / a[me[k]] - 1, days[me[k + h]]
        if dl is None:
            return np.nan, None
        t0 = days[me[k]]
        j = bisect.bisect_left(sme, t0) + h
        if j >= len(sme) or days[-1] >= sme[j]:
            return np.nan, None
        sp = _spy()
        s_last = sp[spy_d[bisect.bisect_right(spy_d, days[-1]) - 1]]
        return a[-1] * (1 + dl) / a[me[k]] * sp[sme[j]] / s_last - 1, sme[j]

    rows = []
    lr = np.diff(np.log(np.where(a > 0, a, np.nan)))
    ra = a[1:] / a[:-1] - 1
    spy = _spy()
    sa = np.array([spy.get(d, np.nan) for d in days], dtype=float)
    sa = pd.Series(sa).ffill().values
    rs = sa[1:] / sa[:-1] - 1
    for k, i in enumerate(me):
        t = days[i]
        is_live = k == len(me) - 1 and dl is None  # latest month: score every stock, not just the training universe
        if str(t) < FIRST or str(t) > UNTIL or (k < STEP[12] and not is_live):
            continue
        raw_price = c[i] * split_factor(t)
        sh = real_shares(SH.at(t), i) or real_shares(SHd.at(t), i) or real_shares(share_count(all_counts, now, days[-1], t), i)
        # no count for the day (Ares: several share classes, one counted): today's tells its size well enough to be rated, not
        # what it's worth, so the price ratios stay empty
        size = None if sh or is_live or not all_counts or all_counts[0][0] > t else real_shares(now or all_counts[-1][1], i)
        mcap = c[i] * (sh or size) if sh or size else None
        elig = k >= STEP[12] and raw_price >= MIN_PRICE and bool(mcap) and mcap >= MIN_CAP
        if not elig and not is_live and not (KEEP_SMALL and k >= STEP[12] and mcap):
            continue
        r = {"date": t, "ticker": tick, "cik": meta["cik"], "sector": meta.get("sector"), "sic": meta.get("sic"), "mcap": mcap, "elig": elig,
             "price": raw_price}
        # Yahoo's adjusted close turns negative when a payout tops the prior close: no return there
        ret = lambda j1, j2: a[me[j1]] / a[me[j2]] - 1 if j2 >= 0 and a[me[j1]] > 0 and a[me[j2]] > 0 else np.nan
        # forward 12m total return (month-end to month-end)
        r["fwd"], r["fwd_end"] = forward(k, STEP[12])
        for h in (1, 3, 6):
            r[f"fwd{h}"], r[f"fwd_end{h}"] = forward(k, STEP[h])
        if WEEKLY:   # next week's return, for weekly rebalancing
            r["fwd_w"], _ = forward(k, 1)
        # price factors
        r["mom_12_1"] = ret(k - STEP[1], k - STEP[12])
        r["mom_6_1"] = ret(k - STEP[1], k - STEP[6])
        r["mom_3"] = ret(k, k - STEP[3])
        r["rev_1m"] = ret(k, k - STEP[1])
        lo = max(0, i - 252)
        r["vol_1y"] = float(np.std(lr[lo:i])) * math.sqrt(252) if i - lo > 100 else np.nan
        r["hi52"] = c[i] / np.max(c[lo:i + 1])
        r["sma200"] = c[i] / np.mean(c[max(0, i - 199):i + 1]) - 1
        r["sma20_200"] = np.mean(c[max(0, i - 19):i + 1]) / np.mean(c[max(0, i - 199):i + 1]) - 1
        r.update(technicals(i, c, a))
        r["dollar_vol"] = math.log1p(max(0.0, float(np.mean(v[max(0, i - 62):i + 1] * c[max(0, i - 62):i + 1]))))
        r["log_mcap"] = math.log(mcap) if mcap and mcap > 0 else np.nan
        r.update(price_behavior(i, a, c, v, ra, rs))
        # denominator for price-based ratios. A foreign company's shares can be ordinary ones, several to each one traded
        # here: without today's count to tell, it has none
        mc = (mcap if not ccy else mcap * (fx_rate(ccy, t) or 0) if now else 0) or None
        # fundamentals
        rev, ni, oi, gp, cfo, rd = (X.at(t) for X in (REVt, NIt, OIt, GPt, CFOt, RDt))
        ass, eq, debt = ASS.at(t), EQ.at(t), DEBT.at(t)
        rev4 = REVt.at(t, 4)
        r["sales_g"] = rev / rev4 - 1 if rev and rev4 and rev4 > 0 else np.nan
        rev1, rev5 = REVt.at(t, 1), REVt.at(t, 5)
        r["sales_accel"] = (r["sales_g"] - (rev1 / rev5 - 1)) if rev1 and rev5 and rev5 > 0 and r["sales_g"] == r["sales_g"] else np.nan
        ni4 = NIt.at(t, 4)
        r["ni_g"] = (ni - ni4) / abs(ni4) if ni is not None and ni4 else np.nan
        r["gross_m"] = gp / rev if gp is not None and rev and rev > 0 else np.nan
        r["op_m"] = oi / rev if oi is not None and rev and rev > 0 else np.nan
        r["gp_assets"] = gp / ass if gp is not None and ass else np.nan
        r["roe"] = ni / eq if ni is not None and eq and eq > 0 else np.nan
        r["accruals"] = (ni - cfo) / ass if ni is not None and cfo is not None and ass else np.nan
        ass4 = ASS.at(t, 4)
        r["asset_g"] = ass / ass4 - 1 if ass and ass4 else np.nan
        sh4 = real_shares(SH.at(t, 4), i)
        # beyond 10x either way, a split the filings didn't restate (GIBO showed +75 billion %)
        r["share_g"] = sh / sh4 - 1 if sh and sh4 and 0.1 <= sh / sh4 <= 10 else np.nan
        r["ey"] = ni / mc if ni is not None and mc else np.nan
        r["sy"] = rev / mc if rev and mc else np.nan
        r["bm"] = eq / mc if eq is not None and mc else np.nan
        r["cfy"] = cfo / mc if cfo is not None and mc else np.nan
        r["rd_cap"] = (rd / mc if rd else 0.0 if rev else np.nan) if mc else np.nan
        r["lev"] = debt / ass if debt is not None and ass else np.nan
        # SUE: latest quarter's year-over-year NI change ÷ std of the last 8 such changes
        lat = NIq.latest(t)
        r["sue"] = np.nan
        r["days_since_q"] = np.nan
        if lat:
            known = [(e, val) for e, (val, kd) in ni_sorted if kd <= t]
            ch = []
            for j in range(len(known)):
                e, val = known[j]
                prev = [vv for ee, vv in known if 350 <= _days(ee, e) <= 380]
                if prev:
                    ch.append((e, val - prev[0]))
            ch = [x for x in ch if x[0] <= lat[0]][-9:]
            if len(ch) >= 5 and ch[-1][0] == lat[0]:
                sd = np.std([x[1] for x in ch[:-1]])
                r["sue"] = ch[-1][1] / sd if sd > 0 else np.nan
            r["days_since_q"] = _days(lat[2], t)
        r["ear"] = earnings_reaction(days, a, v, sa, lat[0], lat[2], t) if lat else np.nan
        r["res_mom"] = residual_momentum(i, ra, rs)
        # analysts
        tt = int(datetime(t.year, t.month, t.day, 23, 59, tzinfo=timezone.utc).timestamp())
        j = bisect.bisect_right(A_t, tt)
        w90 = [x for x in A[bisect.bisect_left(A_t, tt - 90 * 86400):j]]
        w365 = A[bisect.bisect_left(A_t, tt - 365 * 86400):j]
        up = sum(x.get("action") == "up" for x in w90)
        dn = sum(x.get("action") == "down" for x in w90)
        pr = sum(x.get("priceTargetAction") == "Raises" for x in w90)
        pl = sum(x.get("priceTargetAction") == "Lowers" for x in w90)
        r["an_net"] = (up - dn) / (len(w90) + 2)
        r["an_pt_net"] = (pr - pl) / (len(w90) + 2)
        r["an_cov"] = len({x.get("firm") for x in w365})
        tg = {}
        for x in w365:
            if x.get("currentPriceTarget"):
                # a target set before a split is in that day's share units: restate it in today's
                d0 = datetime.fromtimestamp(x.get("epochGradeDate") or 0, timezone.utc).date()
                tg[x.get("firm")] = x["currentPriceTarget"] * split_factor(t) / split_factor(d0)
        up = (np.median(list(tg.values())) / raw_price - 1) if len(tg) >= 2 else np.nan
        r["an_upside"] = up if -0.9 <= up <= 10 else np.nan   # beyond that, stale or mistyped targets
        # insiders: last 180 days of open-market trades
        ds = str(t)
        lo_i = bisect.bisect_left(INS_d, str(date.fromordinal(t.toordinal() - 180)))
        hi_i = bisect.bisect_right(INS_d, ds)
        # one Form 4 worth over half the company is a typo in its price or share count (SLBT showed $10T)
        ok = lambda x: not mcap or x[1] + x[2] <= 0.5 * mcap
        buys = [x for x in INS[lo_i:hi_i] if x[1] > 0 and ok(x)]
        sells = sum(x[2] for x in INS[lo_i:hi_i] if ok(x))
        r["ins_buyers"] = len(buys)
        r["ins_net"] = (sum(x[1] for x in buys) - sells) / mcap if mcap else np.nan
        lo90 = bisect.bisect_left(INS_d, str(date.fromordinal(t.toordinal() - 90)))
        r["ins_net_90"] = sum(x[1] - x[2] for x in INS[lo90:hi_i] if ok(x)) / mcap if mcap else np.nan
        # short interest: % of shares, days to cover, change vs ~3 months earlier
        j = bisect.bisect_right(SI_k, t) - 1
        r["si_pct"] = r["si_dtc"] = r["si_chg"] = np.nan
        if j >= 0 and _days(SI[j][0], t) <= 60:
            q = SI[j][1]
            # short interest above all shares outstanding means a bad share count, not a real position
            r["si_pct"] = q / sh if sh and 0 <= q <= sh else np.nan
            r["si_dtc"] = q / SI[j][2] if SI[j][2] else np.nan
            if j >= 6 and SI[j - 6][1]:
                r["si_chg"] = q / SI[j - 6][1] - 1
        # institutions: ownership % of shares and its change over the last quarter
        j = bisect.bisect_right(INST_k, t) - 1
        r["inst_own"] = r["inst_chg"] = r["inst_holders_chg"] = np.nan
        if j >= 0 and _days(INST[j][0], t) <= 200 and sh:
            r["inst_own"] = INST[j][1] / sh
            if j >= 1 and 80 <= _days(INST[j - 1][0], INST[j][0]) <= 100:
                r["inst_chg"] = (INST[j][1] - INST[j - 1][1]) / sh
                r["inst_holders_chg"] = INST[j][2] / INST[j - 1][2] - 1 if INST[j - 1][2] else np.nan
        rows.append(r)
    return rows


def industry_momentum(df):
    """Average 6-month momentum of the stock's industry peers (3-digit SIC; 2-digit when the
    industry has under 5 stocks that month), the stock itself left out."""
    m = df["mom_6_1"]
    sic = pd.to_numeric(df["sic"], errors="coerce")
    out = {}
    for digits in (3, 2):
        g = m.groupby([df["date"], sic // 10 ** (4 - digits)])
        peers = g.transform("count") - m.notna()
        out[digits] = ((g.transform("sum") - m.fillna(0)) / peers).where(peers >= 4)
    return out[3].fillna(out[2])


def main():
    tick = load(path("tickers.json.gz"))
    sic = load(path("sic.json.gz")) if os.path.exists(path("sic.json.gz")) else {}
    ins = defaultdict(list)
    idir = path("insiders", "x")[:-1]
    for fn in sorted(os.listdir(idir)):
        for cik, fdate, acc, buy, sell, rel in load(os.path.join(idir, fn)):
            try:
                fdate = datetime.strptime(fdate, "%d-%b-%Y").date().isoformat() if "-" in fdate and not fdate[:4].isdigit() else fdate
            except ValueError:
                continue
            ins[cik].append((fdate, buy, sell))
    # daily Form 4 files cover the months after the newest quarterly set (skip any it now covers)
    seen = {acc for fn in sorted(os.listdir(idir)) for _, _, acc, *_ in load(os.path.join(idir, fn))}
    ddir = path("insiders_daily", "x")[:-1]
    for fn in sorted(os.listdir(ddir)) if os.path.isdir(ddir) else []:
        for cik, fdate, acc, buy, sell, rel in load(os.path.join(ddir, fn)):
            if acc not in seen:
                ins[cik].append((fdate, buy, sell))
    for v in ins.values():
        v.sort()
    # institutional holdings: (ticker) → {period_end: [shares, holders]}
    inst = defaultdict(dict)
    cm_p = path("cusip_map.json.gz")
    cmap = load(cm_p) if os.path.exists(cm_p) else {}
    fdir = path("13f", "x")[:-1]
    for fn in sorted(os.listdir(fdir)) if os.path.isdir(fdir) else []:
        for per, cu, sh, n, fd in load(os.path.join(fdir, fn)):
            sym = (cmap.get(cu) or "").replace(".", "-")
            d = _pdate(per)
            if not sym or not d:
                continue
            v = inst[sym].setdefault(d, [0.0, 0])
            v[0] += sh
            v[1] += n
    # FINRA short interest: per-date files → per-ticker [(date, short, adv)]
    si = defaultdict(list)
    sdir = path("shortint", "x")[:-1]
    for fn in sorted(os.listdir(sdir)) if os.path.isdir(sdir) else []:
        if not fn[:4].isdigit():
            continue
        d = fn[:10]
        for sym, (q, adv) in load(os.path.join(sdir, fn)).items():
            si[sym].append((d, q, adv))
    seen, jobs = set(), []
    for t in tick:
        if t["ticker"] in seen:
            continue
        seen.add(t["ticker"])
        s = sic.get(str(t["cik"])) or [None, None]
        sector = sector_for(int(s[0])) if s[0] else None
        jobs.append((t["ticker"], {"cik": t["cik"], "sector": sector, "sic": int(s[0]) if s[0] else None, "delist_pen": t.get("delist_pen"), "ins": ins.get(t["cik"], []),
                                   "inst": sorted(inst.get(t["ticker"], {}).items()), "si": si.get(t["ticker"], [])}))
    p = path("shares.json.gz")
    fresh = str(date.fromordinal(date.today().toordinal() - 10))
    now = {t: n for t, (n, day) in load(p).items() if day >= fresh} if os.path.exists(p) else {}
    for t, m in jobs:
        m["shares"] = now.get(t)
    rows, errs = [], []
    with ProcessPoolExecutor(max(1, os.cpu_count() - 1)) as ex:
        for res in ex.map(build_one, jobs, chunksize=20):
            if isinstance(res, str):
                errs.append(res)
            elif res:
                rows.extend(res)
    df = pd.DataFrame(rows)
    # benchmark: SPY forward 12m return over the same month-end window
    S = load(path("prices", "SPY.json.gz"))
    spy = pd.Series(S["a"], index=pd.to_datetime(S["t"], unit="s").date).dropna()
    df["spy_fwd"] = [spy.get(e) / spy.get(d) - 1 if e is not None and spy.get(e) and spy.get(d) else np.nan
                     for d, e in zip(df["date"], df["fwd_end"])]
    df["xret"] = df["fwd"] - df["spy_fwd"]
    for h in (3, 6):
        sp = [spy.get(e) / spy.get(d) - 1 if e is not None and spy.get(e) and spy.get(d) else np.nan
              for d, e in zip(df["date"], df[f"fwd_end{h}"])]
        df[f"xret{h}"] = df[f"fwd{h}"] - np.array(sp, dtype=float)
    df["date"] = pd.to_datetime(df["date"])
    df["ind_mom"] = industry_momentum(df)
    df.drop(columns=["fwd_end", "fwd_end1", "fwd_end3", "fwd_end6"]).to_parquet(path(os.environ.get("PANEL", "panel.parquet")))
    print(f"panel: {len(df)} rows, {df['ticker'].nunique()} stocks, {df['date'].nunique()} months; "
          f"{len(errs)} errors {errs[:5]}")


if __name__ == "__main__":
    main()
