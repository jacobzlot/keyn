"""
Keyn Score v4: the nightly update of each stock's 0–1000 points and its 1–10 rating.

The points are where the stock's composite (the weighted section scores, research/score/v3_lab.py)
ranks among all scored stocks, ×1000. v3 recomputed that rank from scratch every night, so a stock
near a rating's edge flipped on a 1% price move or a peer's. v4 carries the points over: each
night they move part of the way (ALPHA) toward that day's reading, and further when the reading
jumps (FAST), which takes news: a quarterly report, a big estimate revision, a price shock. A
rating changes only once the points are BUFFER past its band's edge. research/score/v4_lab.py
replays this on a daily panel and picks the settings.
"""
import bisect
import math

# lower edge (points) of ratings 2–10: the v3 bell shape, so 10 and 1 are the top and bottom 2%
BANDS = [20, 70, 170, 335, 500, 665, 830, 930, 980]
ALPHA = 0.15         # share of the gap to the day's reading closed on an ordinary day
FAST = (60, 300)     # a gap beyond 60 points closes faster, all of it from 300
BUFFER = 15          # points past a band edge before the rating changes


def rating_from_points(p):
    return 1 + bisect.bisect_right(BANDS, p)


def step(prev, raw, gap=1, alpha=ALPHA, fast=FAST, buffer=BUFFER):
    """(points, rating) after one night. prev: (points, rating) from the last run, or None for a
    new stock; raw: the day's reading (0–1000); gap: trading days since the last run."""
    if raw is None or (isinstance(raw, float) and math.isnan(raw)):
        return prev if prev else (None, None)
    if not prev or prev[0] is None:
        return raw, rating_from_points(raw)
    p0, r0 = prev
    d = raw - p0
    a = alpha
    if fast:
        lo, hi = fast
        a += (1 - alpha) * min(1.0, max(0.0, (abs(d) - lo) / (hi - lo)))
    a = 1 - (1 - a) ** max(1, gap)
    p = p0 + a * d
    r = rating_from_points(p)
    if buffer and r != r0 and r0:
        lo_edge = BANDS[r0 - 2] if r0 >= 2 else -math.inf
        hi_edge = BANDS[r0 - 1] if r0 <= 9 else math.inf
        if lo_edge - buffer <= p < hi_edge + buffer:
            r = r0
    return p, r


def nightly(prev, as_of, raw):
    """One night's update for every stock. prev: the last data/score.json (or None); as_of: the
    day being scored (YYYY-MM-DD); raw: {ticker: that day's reading, 0–1000}.
    Returns ({ticker: (points, rating)}, base_as_of, base). base is the state the update started
    from, saved in the file, so a second run for the same day starts from it again instead of
    moving the points twice. A v3 file starts it from its percentile, the same reading."""
    import numpy as np
    base_as_of, base = None, {}
    if prev:
        if prev.get("as_of") == as_of and prev.get("base") is not None:   # a re-run of the same day
            base_as_of = prev.get("base_as_of")
            base = {t: (v[0], v[1]) for t, v in prev["base"].items()}
        else:
            base_as_of = prev.get("as_of")
            for t, st in (prev.get("stocks") or {}).items():
                if st.get("n") is not None and st.get("s"):
                    base[t] = (float(st["n"]), int(st["s"]))
                elif st.get("p") is not None and st.get("s"):
                    base[t] = (float(st["p"]) * 1000, int(st["s"]))
    gap = 1
    if base_as_of and base_as_of < as_of:
        gap = max(1, int(np.busday_count(base_as_of, as_of)))
    state = {t: step(base.get(t), r, gap) for t, r in raw.items()}
    return state, base_as_of, {t: [round(p, 1), r] for t, (p, r) in base.items() if t in raw}
