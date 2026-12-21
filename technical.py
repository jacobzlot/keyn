"""
Technical rating, 1 (Strong Sell) to 5 (Strong Buy): how a stock's price action compares with the
S&P 500's (SPY) on the same day, from daily prices only.

Three pillars, each the average percentile of its measures, every measure taken as the stock's
value minus SPY's and ranked against the 3,000 most traded US stocks 1999–2026
(data/technical_ref.json, built by research/score/tech_ref.py):
  trend      price vs its 200-day average, 50-day vs 200-day average, 200-day average's 1-month slope
  momentum   3-, 6- and 12-month total return
  high       price vs its 52-week high
A fourth, risk, only docks the most volatile fifth of stocks (1-year volatility above the 80th
percentile, about 66% a year); average or low volatility earns nothing, since in large caps it has
not paid since 2015. The four count equally. A quarter of the result is its value 21 trading days
earlier (fewer label flips at no cost in the backtest), then it is mapped to 1–5 by its percentile.

Why (research/score/tech_lab.py, Sharadar daily prices with delisted stocks, 1999–2026): trend,
momentum and nearness to the high each separated next-6-month returns in large, mid and small caps;
RSI, MACD, ADX and volume measures (OBV, money flow, up/down volume) added little on top. The old
rating (half its weight on low volatility) rated volatile leaders Sell and lost its large-cap edge
after 2015.
"""
import bisect
import json
import math
import os

YEAR = 252
LAG = 21                                   # smoothing: the combined value 21 trading days earlier
SMOOTH = 0.25
RETURNS = ("r3", "r6", "r12")
PILLARS = {"trend": ("trend200", "cross", "slope200"), "momentum": RETURNS, "high": ("high",)}
WEIGHTS = {"trend": 1, "momentum": 1, "high": 1, "risk": 1}
RISK_FROM = 0.8                            # volatility percentile above which the risk pillar falls
LABELS = ((1.5, "Strong Sell"), (2.5, "Sell"), (3.5, "Hold"), (4.5, "Buy"), (9, "Strong Buy"))
_REF = {}


def ref():
    fp = os.path.join(os.path.dirname(__file__), "data", "technical_ref.json")
    mt = os.path.getmtime(fp)
    if _REF.get("mtime") != mt:
        with open(fp) as f:
            _REF.update(mtime=mt, data=json.load(f))
    return _REF["data"]


def label(r):
    return next(name for cut, name in LABELS if r < cut)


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


def measures(c, a, i):
    """A price series' measures on day i. c: split-adjusted closes, a: closes adjusted for dividends
    too (no gaps). None before a year of history."""
    if i < YEAR or i >= len(c) or not c[i] or not a[i]:
        return None
    s200 = sum(c[i - 199:i + 1]) / 200
    s200_ago = sum(c[i - 220:i - 20]) / 200
    s50 = sum(c[i - 49:i + 1]) / 50
    lr = [math.log(a[k] / a[k - 1]) for k in range(i - YEAR + 1, i + 1) if a[k] and a[k - 1]]
    if len(lr) < 200 or not s200 or not s200_ago:
        return None
    m = sum(lr) / len(lr)
    return {
        "trend200": c[i] / s200 - 1,
        "cross": s50 / s200 - 1,
        "slope200": s200 / s200_ago - 1,
        "r3": a[i] / a[i - 63] - 1,
        "r6": a[i] / a[i - 126] - 1,
        "r12": a[i] / a[i - YEAR] - 1,
        "high": c[i] / max(c[i - YEAR + 1:i + 1]),
        "vol": math.sqrt(sum((x - m) ** 2 for x in lr) / len(lr)) * math.sqrt(YEAR),
    }


def benchmark(days, c, a):
    """SPY's measures by day ({day: measures}), to line up with any stock's days."""
    out = {}
    for i in range(YEAR, len(c)):
        m = measures(c, a, i)
        if m:
            out[days[i]] = m
    return out


def _point(c, a, i, bench):
    """(combined value 0–1, pillar percentiles, raw measures) on day i, or None."""
    if i < YEAR or bench[i] is None:
        return None
    v, m = measures(c, a, i), bench[i]
    if not v:
        return None
    q = ref()["q"]
    pct = {"vol": _pct(q["vol"], v["vol"])}
    for k in v:
        if k != "vol":
            rel = math.log1p(v[k]) - math.log1p(m[k]) if k in RETURNS else v[k] - m[k]
            pct[k] = _pct(q[k], rel)
    parts = {p: sum(pct[k] for k in keys) / len(keys) for p, keys in PILLARS.items()}
    parts["risk"] = 1 - max(0.0, pct["vol"] - RISK_FROM) / (1 - RISK_FROM)
    x = sum(parts[p] * w for p, w in WEIGHTS.items()) / sum(WEIGHTS.values())
    raw = {**v, **{"spy_" + k: m[k] for k in ("trend200", "r6", "high")}}
    return x, parts, raw


def series(c, a, bench, start=None, days=YEAR):
    """Ratings from day `start` (default: the last `days` days) to the end: list of (index, result),
    result = {rating, label, parts: {pillar: 0–1}, raw: {measure: value}}. bench[i] is SPY's
    measures on the stock's day i (None where SPY has none)."""
    first = max(YEAR, len(c) - days if start is None else start)
    seen = {}

    def point(i):
        if i not in seen:
            seen[i] = _point(c, a, i, bench) if i >= YEAR else None
        return seen[i]

    comb = ref()["q"]["combined"]
    out = []
    for i in range(first, len(c)):
        now = point(i)
        if not now:
            continue
        x, parts, raw = now
        before = point(i - LAG)
        xs = (1 - SMOOTH) * x + SMOOTH * (before[0] if before else x)
        r = round(1 + 4 * _pct(comb, xs), 2)
        out.append((i, {"rating": r, "label": label(r), "parts": {k: round(p, 3) for k, p in parts.items()},
                        "raw": {k: round(val, 4) for k, val in raw.items()}}))
    return out


def latest(c, a, bench):
    """Rating on the last day, or None."""
    got = series(c, a, bench, start=len(c) - 1)
    return got[-1][1] if got and got[-1][0] == len(c) - 1 else None
