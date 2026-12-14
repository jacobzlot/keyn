"""
Technical rating, 1 (Strong Sell) to 5 (Strong Buy), from daily prices only.

Four parts, each ranked against US stocks 2011–2026 (data/technical_ref.json, built by
research/score/tech_ref.py), then combined with fixed weights:
  high       price vs its 52-week high             weight 2
  calm       1-year volatility (lower is better)    weight 2
  trend      price vs its 200-day average           weight 1
  momentum   6-month return, skipping the last month  weight 1
The weights follow the backtest: nearness to the 52-week high and low volatility carried
almost all of the edge; RSI, MACD and moving-average crossovers on their own did not.
"""
import bisect
import json
import math
import os

PARTS = {"high": 2, "calm": 2, "trend": 1, "momentum": 1}
LABELS = ((1.5, "Strong Sell"), (2.5, "Sell"), (3.5, "Hold"), (4.5, "Buy"), (9, "Strong Buy"))
YEAR = 252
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


def raw(c, a, i):
    """Raw values on day i. c: split-adjusted closes, a: closes adjusted for dividends too."""
    if i < YEAR or not c[i] or not a[i]:
        return None
    lo = i - YEAR
    win = [x for x in c[lo:i + 1] if x]
    lr = [math.log(a[k] / a[k - 1]) for k in range(lo + 1, i + 1) if a[k] and a[k - 1]]
    if len(lr) < 100:
        return None
    m = sum(lr) / len(lr)
    s200 = [x for x in c[i - 199:i + 1] if x]
    return {
        "high": c[i] / max(win),
        "calm": math.sqrt(sum((x - m) ** 2 for x in lr) / len(lr)) * math.sqrt(YEAR),
        "trend": c[i] / (sum(s200) / len(s200)) - 1,
        "momentum": a[i - 21] / a[i - 126] - 1 if a[i - 21] and a[i - 126] else None,
    }


def rate(vals):
    """Raw values -> {rating, label, parts: {name: percentile 0..1}}."""
    R = ref()
    pct, tw, tot = {}, 0, 0
    for k, w in PARTS.items():
        v = vals.get(k)
        if v is None:
            continue
        p = _pct(R["q"][k], v)
        pct[k] = 1 - p if k == "calm" else p
        tot += w * pct[k]
        tw += w
    if tw < 4:
        return None
    r = round(1 + 4 * _pct(R["q"]["combined"], tot / tw), 2)
    return {"rating": r, "label": label(r), "parts": {k: round(v, 3) for k, v in pct.items()}}


def series(c, a, days=YEAR):
    """Rating for each of the last `days` trading days: list of (index, result)."""
    out = []
    for i in range(max(YEAR, len(c) - days), len(c)):
        v = raw(c, a, i)
        res = v and rate(v)
        if res:
            out.append((i, res))
    return out
