"""
Technical ratings for every active ticker, computed from stored daily prices (price_daily) and
saved to technical_ratings (latest) and technical_history (one row per trading day, ~1 year).

Incremental: each run rates only the trading days a ticker doesn't have yet, so a normal night is
one day per ticker and a missed night catches up on its own. A ticker whose history was re-fetched
since its last rating (splits, corrections) is re-rated for the whole year.

Guard against unadjusted splits: a one-day move above SPLIT_JUMP in bars stored after the last
history fetch skips the ticker and queues its history for re-fetch, so a split can't show up as a
crash in its rating. Safe to re-run.
"""
import json
import math
from datetime import timedelta

import technical
from jobs.common import log

BATCH = 200            # tickers per price query
WINDOW_DAYS = 800      # calendar days of prices loaded: a year of ratings needs ~2 years of bars
KEEP_DAYS = 400        # technical_history older than this is pruned
STALE_DAYS = 10        # no price for this long: not rated (delisted or halted)
SPLIT_JUMP = math.log(1.6)


def _series(rows):
    """[(day, close, adj_close)] ascending -> days, closes, adjusted closes. Days without an adjusted
    close (written after the last history fetch) reuse the latest known adjustment factor."""
    days, c, a, f = [], [], [], None
    for d, cl, adj in rows:
        if adj and cl:
            f = adj / cl
        days.append(d)
        c.append(cl)
        a.append(cl * f if f else cl)
    return days, c, a


def run(conn, limit=None):
    latest = conn.execute("SELECT max(day) FROM price_daily").fetchone()[0]
    if latest is None:
        raise RuntimeError("no prices stored; run the prices or history job first")
    symbols = [r[0] for r in conn.execute(
        "SELECT symbol FROM tickers WHERE active ORDER BY symbol" + (" LIMIT %s" % int(limit) if limit else ""))]
    have = dict(conn.execute("SELECT symbol, max(day) FROM technical_history GROUP BY symbol").fetchall())
    rated = dict(conn.execute("SELECT symbol, computed_at FROM technical_ratings").fetchall())
    # ratings from before technical.py v2 (no "x_6m" data point) are redone for the whole year
    old = {r[0] for r in conn.execute("SELECT symbol FROM technical_ratings WHERE NOT (parts ? 'x_6m')")}
    spy_rows = conn.execute("SELECT day, close, adj_close FROM price_daily WHERE symbol = 'SPY' AND day >= %s "
                            "ORDER BY day", (latest - timedelta(days=WINDOW_DAYS),)).fetchall()
    sd, _, sa = _series(spy_rows)
    spy = dict(zip(sd, sa))
    if len(spy) < technical.YEAR:
        log("technicals: no SPY history; returns are rated without the market taken out")
        spy = None
    fetched = dict(conn.execute("SELECT symbol, refreshed_at FROM price_history_state").fetchall())
    start = latest - timedelta(days=WINDOW_DAYS)
    log(f"technicals: {len(symbols)} tickers, prices through {latest}")

    up_rating = ("INSERT INTO technical_ratings (symbol, day, rating, label, parts, raw, computed_at) "
                 "VALUES (%s, %s, %s, %s, %s, %s, now()) ON CONFLICT (symbol) DO UPDATE SET day = EXCLUDED.day, "
                 "rating = EXCLUDED.rating, label = EXCLUDED.label, parts = EXCLUDED.parts, raw = EXCLUDED.raw, "
                 "computed_at = now()")
    up_hist = ("INSERT INTO technical_history (symbol, day, rating) VALUES (%s, %s, %s) "
               "ON CONFLICT (symbol, day) DO UPDATE SET rating = EXCLUDED.rating")

    n_rated = n_days = 0
    suspect = []
    for b in range(0, len(symbols), BATCH):
        batch = symbols[b:b + BATCH]
        by = {}
        for sym, d, cl, adj in conn.execute(
                "SELECT symbol, day, close, adj_close FROM price_daily WHERE symbol = ANY(%s) AND day >= %s "
                "ORDER BY symbol, day", (batch, start)):
            by.setdefault(sym, []).append((d, cl, adj))
        ratings, hist, redo = [], [], []
        for sym in batch:
            rows = by.get(sym)
            if not rows or len(rows) < technical.YEAR + 2 or (latest - rows[-1][0]).days > STALE_DAYS:
                continue
            days, c, a = _series(rows)
            f = fetched.get(sym)
            tail = 1 if f is None else next((i for i, d in enumerate(days) if d > f.date()), len(days))
            if any(c[i] and c[i - 1] and abs(math.log(c[i] / c[i - 1])) > SPLIT_JUMP for i in range(max(1, tail), len(c))):
                suspect.append(sym)
                continue
            full = sym not in have or sym in old or (f is not None and sym in rated and f > rated[sym])
            s = [spy.get(d) for d in days] if spy else None
            first = len(c) - technical.YEAR
            if not full:
                first = max(first, next((i for i, d in enumerate(days) if d > have[sym]), len(days)))
            if full:
                redo.append(sym)
            for i in range(max(first, technical.YEAR), len(c)):
                v = technical.raw(c, a, i, s)
                res = v and technical.rate(v)
                if res:
                    hist.append((sym, days[i], res["rating"]))
            v = technical.raw(c, a, len(c) - 1, s)
            res = v and technical.rate(v)
            if res:
                ratings.append((sym, days[-1], res["rating"], res["label"], json.dumps(res["parts"]),
                                json.dumps({k: round(x, 4) for k, x in v.items() if x is not None})))
        with conn.cursor() as cur:
            if redo:
                cur.execute("DELETE FROM technical_history WHERE symbol = ANY(%s)", (redo,))
            cur.executemany(up_hist, hist)
            cur.executemany(up_rating, ratings)
        conn.commit()
        n_rated += len(ratings)
        n_days += len(hist)

    with conn.cursor() as cur:
        cur.execute("DELETE FROM technical_history WHERE day < %s", (latest - timedelta(days=KEEP_DAYS),))
        if suspect:   # re-fetch these first on the next history run
            cur.executemany("INSERT INTO price_history_state (symbol, refreshed_at) VALUES (%s, 'epoch') "
                            "ON CONFLICT (symbol) DO UPDATE SET refreshed_at = 'epoch'", [(s,) for s in suspect])
    conn.commit()
    log(f"technicals: {n_rated} rated, {n_days} rating-days written, {len(suspect)} queued for history re-fetch")
    if symbols and not n_rated and not limit:
        raise RuntimeError("no tickers could be rated")
    return n_rated
