"""
Each stock's Keyn rating on every day since FIRST, for the chart on the stock page.

Kept in data/score.json: "hist" {"from": day 0, "live": the first day recorded as published} and "past"
{ticker: [day, rating, day, rating, ...]}, only the days the rating changed (counted from "from"; 0 = no rating).

The first run works the past out week by week with today's method and only what was known at the time,
as the backtest does (without estimate revisions, which have no history). It builds weekly panels a
year at a time, ranked against the same stocks as the live rating, about a minute each. After that
every night adds the rating the site shows, and past days are never touched again. If FIRST is moved
back, the next run works out the days before "from" and leaves the rest as it is.
"""
import os
import subprocess
import sys
from datetime import date, timedelta

# prices go back to 2009, and SEC's company figures cover most stocks of size only from the reports of 2011
FIRST = date(2012, 1, 2)
SETTLE = 70       # days worked out before the first one kept: points carry over from week to week
BLIP = 7          # a stock missing for up to this many days keeps its line unbroken
GONE = 35         # ... and one missing for longer than this had no rating in between


def load(prev):
    """(past, meta) from the last score.json; None if it has none."""
    if not prev or not prev.get("hist") or not prev.get("past"):
        return None
    return {t: list(h) for t, h in prev["past"].items()}, dict(prev["hist"])


def add(past, meta, as_of, ratings):
    """Records the ratings published on `as_of` ({ticker: 1-10})."""
    n = (date.fromisoformat(as_of) - date.fromisoformat(meta["from"])).days
    for t in set(past) | set(ratings):
        h, r = past.setdefault(t, []), int(ratings.get(t) or 0)
        if h and h[-2] >= n:                     # a second run on the same day replaces the first
            del h[-2:]
        if r and len(h) >= 4 and h[-1] == 0 and n - h[-2] <= BLIP:
            del h[-2:]
        if r != (h[-1] if h else 0):
            h += [n, r]
        if not any(h[1::2]):
            del past[t]
    meta.setdefault("live", as_of)
    return past, meta


def _week_scores(first, until, cy):
    """[ticker, date, raw points] for the weeks in between, each week ranked as the live rating is."""
    import pandas as pd

    from research.score.fetch import path
    from research.score.model import universe, verdict_inputs
    from research.score.v3_lab import SHIP, data_points, score_sections, ship
    name = "panel_history.parquet"
    subprocess.run([sys.executable, "-m", "research.score.build"], check=True,
                   env={**os.environ, "FREQ": "W", "KEEP_SMALL": "1", "PANEL": name, "FIRST": str(first), "UNTIL": str(until)})
    d = pd.read_parquet(path(name))
    os.remove(path(name))
    d["sector"] = d["sector"].fillna("Other")
    f, _ = verdict_inputs(d, cy)                 # filings out by each stock's own last trading day of the week
    x = data_points(d, f)
    x["date"] = d["date"].dt.to_period("W").dt.start_time          # one cross-section a week
    peers = ((x["mcap"] >= 300e6) & (x["price"] >= 3)).fillna(False)
    _, S = score_sections(x, peers)
    _, pct, _ = ship(S, x["date"], ref=universe(x), weights=SHIP)
    return pd.DataFrame({"t": d["ticker"], "d": d["date"].dt.date, "raw": pct * 1000}).dropna()


def rebuild(cy, start, end):
    """{ticker: [day, rating, ...]} for the weeks from `start` to `end`, days counted from `start`."""
    import pandas as pd

    from research.score.stability import step
    parts, a = [], start - timedelta(days=SETTLE)
    a -= timedelta(days=a.weekday())             # whole weeks, so none is split between two panels
    while a <= end:
        b = min(end, a + timedelta(weeks=53, days=-1))
        parts.append(_week_scores(a, b, cy))
        print(f"rating history: {a} to {b}, {parts[-1]['t'].nunique()} stocks", flush=True)
        a = b + timedelta(days=1)
    past = {}
    for t, g in pd.concat(parts).sort_values("d").groupby("t"):
        state, prev, h = None, None, []
        for day, raw in zip(g["d"], g["raw"]):
            gap = (day - prev).days if prev else 7
            if h and gap > GONE:
                h += [(prev - start).days + 7, 0]
                state = None
            state, prev = step(state, float(raw), max(1, round(gap * 5 / 7))), day
            if not h or h[-1] != state[1]:
                h += [(day - start).days, int(state[1])]
        if (end - prev).days > GONE:
            h += [(prev - start).days + 7, 0]
        while len(h) >= 4 and h[2] <= 0:
            del h[:2]
        if any(h[1::2]):
            past[t] = h
    return past


def join(older, past, days):
    """`older` followed by `past`, whose day 0 is day `days` of `older`."""
    out = {}
    for t in set(older) | set(past):
        h, new = list(older.get(t, [])), past.get(t, [])
        if h and h[-1] and (not new or new[0] > GONE):
            h += [days, 0]
        for day, r in zip(new[::2], new[1::2]):
            if r != (h[-1] if h else 0):
                h += [max(day, 0) + days, r]
        out[t] = h
    return out


def ready(prev, cy, as_of):
    """(past, meta) up to the last run, reaching back to FIRST."""
    have = load(prev)
    if not have:
        today = date.fromisoformat(as_of)
        return rebuild(cy, FIRST, today - timedelta(days=today.weekday() + 1)), {"from": str(FIRST)}
    past, meta = have
    day0 = date.fromisoformat(meta["from"])
    if day0 <= FIRST:
        return have
    try:
        older = rebuild(cy, FIRST, day0 - timedelta(days=1))
    except Exception as e:      # what is already kept can't be worked out again: never lose it
        print(f"rating history before {day0} FAILED: {type(e).__name__}: {e}")
        return have
    return join(older, past, (day0 - FIRST).days), {**meta, "from": str(FIRST)}
