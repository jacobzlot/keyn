"""
Technical rating, 1 (Strong Sell) to 5 (Strong Buy), from daily prices only (v2, Dec 2026).

Fifteen data points in five groups, each ranked against US stocks 2013–2026 (data/technical_ref.json,
built by research/score/tech_ref.py), combined with fixed group weights (GROUP_W) chosen in
walk-forward tests of the next 3–6 months (research/score/tech_lab.py):
  Momentum      return vs. the S&P 500 over 3, 6, 9 and 12 months, and 12 months skipping the last
  Trend         price vs. its 50- and 200-day averages, 50- vs. 200-day, the 200-day's slope
  Position      distance from the 52-week high and from the 52-week low
  Short term    last month vs. the S&P 500 and 14-day RSI (both mean-revert, so lower scores higher)
  Volatility    yearly volatility and the biggest one-day jump of the last month (lower scores higher)
Returns are measured against the S&P 500, so a market-wide slide doesn't turn every stock into a
Sell. The scale is bell-shaped: about 5% of stocks rate Strong Buy, 20% Buy, 50% Hold, 20% Sell and
5% Strong Sell, so the ends are kept for stocks that are strong or weak on most data points at once.

v1 (to Dec 2026) used four parts (52-week high ×2, low volatility ×2, 200-day trend, 6-month
momentum) and spread stocks evenly over 1–5, so one stock in eight was a Strong Sell; a stock up
236% in a year but down 60% in three months rated 1.
"""
import bisect
import math
import os
import json

LABELS = ((1.5, "Strong Sell"), (2.5, "Sell"), (3.5, "Hold"), (4.5, "Buy"), (9, "Strong Buy"))
# share of stocks below each label's top edge; rating 1.5, 2.5, 3.5, 4.5 sit at these percentiles
CUTS = (0.05, 0.25, 0.75, 0.95)
YEAR = 252
# data point → (group, direction: +1 higher is better)
POINTS = {
    "x_3m": ("Momentum", 1), "x_6m": ("Momentum", 1), "x_9m": ("Momentum", 1), "x_12m": ("Momentum", 1),
    "x_12_1": ("Momentum", 1),
    "sma50": ("Trend", 1), "sma200": ("Trend", 1), "sma50_200": ("Trend", 1), "sma200_slope": ("Trend", 1),
    "hi52": ("Position", 1), "lo52": ("Position", 1),
    "x_1m": ("Short term", -1), "rsi14": ("Short term", -1),
    "vol_1y": ("Volatility", -1), "max_ret": ("Volatility", -1),
}
# share of the rating per group, split equally among its data points (research/score/tech_lab.py)
GROUP_W = {"Momentum": 0.25, "Trend": 0.15, "Position": 0.25, "Volatility": 0.25, "Short term": 0.10}
# volatility only counts against the more volatile half of stocks: a calm stock isn't a buy for being calm
VOL_CAP = 0.5
_REF = {}


def weights():
    n = {}
    for g, _ in POINTS.values():
        n[g] = n.get(g, 0) + 1
    return {k: GROUP_W[g] / n[g] for k, (g, _) in POINTS.items()}


W = weights()


def score(k, p):
    """A data point's percentile (0–1, higher is better) as it counts toward the rating."""
    return min(1.0, p / VOL_CAP) if POINTS[k][0] == "Volatility" else p


def ref():
    fp = os.path.join(os.path.dirname(__file__), "data", "technical_ref.json")
    mt = os.path.getmtime(fp)
    if _REF.get("mtime") != mt:
        with open(fp) as f:
            _REF.update(mtime=mt, data=json.load(f))
    return _REF["data"]


def label(r):
    return next(name for cut, name in LABELS if r < cut)


def scale(p):
    """Percentile (0–1) of the combined score → rating 1–5 on the bell-shaped scale."""
    xs, ys = (0.0,) + CUTS + (1.0,), (1.0, 1.5, 2.5, 3.5, 4.5, 5.0)
    p = min(1.0, max(0.0, p))
    j = max(1, bisect.bisect_left(xs, p))
    j = min(j, len(xs) - 1)
    x0, x1 = xs[j - 1], xs[j]
    return ys[j - 1] + (ys[j] - ys[j - 1]) * ((p - x0) / (x1 - x0) if x1 > x0 else 0)


def _pct(q, v):
    """Share of the reference at or below v, interpolated between stored quantiles."""
    n = len(q) - 1
    if v <= q[0]:
        return 0.0
    if v >= q[-1]:
        return 1.0
    j = bisect.bisect_right(q, v)
    lo, hi = q[j - 1], q[j]
    return ((j - 1) + (v - lo) / (hi - lo if hi > lo else 1)) / n


def _ret(a, i, n):
    return a[i] / a[i - n] - 1 if i >= n and a[i] and a[i - n] else None


def raw(c, a, i, s=None):
    """Data points on day i. c: split-adjusted closes, a: closes adjusted for dividends too,
    s: the S&P 500's (SPY) adjusted closes on the same days, or None (returns then stay absolute)."""
    if i < YEAR or not c[i] or not a[i]:
        return None
    lo = i - YEAR
    win = [x for x in c[lo:i + 1] if x]
    lr = [math.log(a[k] / a[k - 1]) for k in range(lo + 1, i + 1) if a[k] and a[k - 1]]
    if len(lr) < 100:
        return None
    m = sum(lr) / len(lr)
    mean = lambda xs: sum(xs) / len(xs) if xs else None
    s50 = mean([x for x in c[i - 49:i + 1] if x])
    s200 = mean([x for x in c[i - 199:i + 1] if x])
    s200_then = mean([x for x in c[i - 220:i - 20] if x]) if i >= 220 else None

    def x(n, skip=0):
        r = _ret(a, i - skip, n - skip)
        if r is None:
            return None
        if s is None:
            return r
        b = _ret(s, i - skip, n - skip)
        return r - b if b is not None else None
    d = [a[k] - a[k - 1] for k in range(i - 13, i + 1) if a[k] and a[k - 1]]
    up, dn = sum(v for v in d if v > 0), -sum(v for v in d if v < 0)
    jumps = [a[k] / a[k - 1] - 1 for k in range(i - 20, i + 1) if a[k] and a[k - 1]]
    return {
        "x_1m": x(21), "x_3m": x(63), "x_6m": x(126), "x_9m": x(189), "x_12m": x(252), "x_12_1": x(252, 21),
        "sma50": c[i] / s50 - 1 if s50 else None,
        "sma200": c[i] / s200 - 1 if s200 else None,
        "sma50_200": s50 / s200 - 1 if s50 and s200 else None,
        "sma200_slope": s200 / s200_then - 1 if s200 and s200_then else None,
        "hi52": c[i] / max(win),
        "lo52": c[i] / min(win) - 1,
        "rsi14": 100.0 if dn == 0 and up > 0 else (100 - 100 / (1 + up / dn) if dn > 0 else None),
        "vol_1y": math.sqrt(sum((v - m) ** 2 for v in lr) / len(lr)) * math.sqrt(YEAR),
        "max_ret": max(jumps) if jumps else None,
    }


def rate(vals):
    """Data points -> {rating, label, parts: {data point: score 0..1, higher is better},
    groups: {group: score 0..1}}. None when under half the weight has data."""
    Q = ref()["q"]
    pct, tot, tw = {}, 0.0, 0.0
    groups = {}
    for k, (grp, sgn) in POINTS.items():
        v = vals.get(k)
        if v is None or k not in Q:
            continue
        p = _pct(Q[k], v)
        p = p if sgn > 0 else 1 - p
        pct[k] = p
        tot += W[k] * score(k, p)
        tw += W[k]
        groups.setdefault(grp, []).append(p)
    if tw < 0.5 * sum(W.values()):
        return None
    r = round(scale(_pct(Q["combined"], tot / tw)), 2)
    return {"rating": r, "label": label(r), "parts": {k: round(v, 3) for k, v in pct.items()},
            "groups": {g: round(sum(v) / len(v), 3) for g, v in groups.items()}}


def series(c, a, days=YEAR, s=None):
    """Rating for each of the last `days` trading days: list of (index, result)."""
    out = []
    for i in range(max(YEAR, len(c) - days), len(c)):
        v = raw(c, a, i, s)
        res = v and rate(v)
        if res:
            out.append((i, res))
    return out
