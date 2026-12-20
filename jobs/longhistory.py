"""
Long price history: weekly bars back to each stock's first trade (Yahoo chart, 1900 to now), with every
dividend and split, into price_long. price_daily keeps two years of daily bars; this covers 3-, 5-,
10-, 15- and 20-year returns, long-run risk, all-time highs and lows, and dividend history.

Weekly closes are stored as arrays (one row per stock), so 20+ years for every stock stays small.
Each run fetches stocks with no long history (up to NEW_PER_RUN), stocks that split since their
last fetch, then the oldest-fetched REFRESH_PER_RUN (dividend adjustments change old adjusted
closes, so every stock is refetched about monthly). A split also queues the stock's daily history
for re-fetch. Safe to re-run.
"""
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from jobs.common import log, num

NEW_PER_RUN = 1500
REFRESH_PER_RUN = 250
WORKERS = 4


def _date(t):
    return (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=t)).date()


def parse(d):
    """Yahoo chart (range=max, 1wk, events=div,split) -> price_long row dict, or None."""
    r = ((d.get("chart") or {}).get("result") or [None])[0] or {}
    q = ((r.get("indicators") or {}).get("quote") or [{}])[0] or {}
    adj = (((r.get("indicators") or {}).get("adjclose") or [{}])[0] or {}).get("adjclose") or []
    tss = r.get("timestamp") or []
    col = lambda k, i: num((q.get(k) or [None] * (i + 1))[i]) if i < len(q.get(k) or []) else None
    days, closes, adjs = [], [], []
    ath = atl = ath_day = atl_day = first_open = None
    for i, t in enumerate(tss):
        c = col("close", i)
        if c is None or c <= 0:
            continue
        day = _date(t)
        a = num(adj[i]) if i < len(adj) else None
        if days and (day - days[-1]).days < 7:   # Yahoo adds the current week again, dated its last trade
            days.pop(), closes.pop(), adjs.pop()
        days.append(day)
        closes.append(c)
        adjs.append(a if a and a > 0 else (adjs[-1] / closes[-2] * c if adjs and len(closes) > 1 else c))
        hi, lo = col("high", i), col("low", i)
        hi = hi if hi and hi > 0 else c
        lo = lo if lo and lo > 0 else c
        if first_open is None:
            o = col("open", i)
            first_open = o if o and o > 0 else c
        if ath is None or hi > ath:
            ath, ath_day = hi, day
        if atl is None or lo < atl:
            atl, atl_day = lo, day
    if len(days) < 2:
        return None
    ev = r.get("events") or {}
    divs = sorted([_date(v["date"]).isoformat(), num(v.get("amount"))] for v in (ev.get("dividends") or {}).values()
                  if v.get("date") is not None and num(v.get("amount")))
    splits = sorted([_date(v["date"]).isoformat(), v.get("splitRatio") or f"{v.get('numerator')}:{v.get('denominator')}"]
                    for v in (ev.get("splits") or {}).values() if v.get("date") is not None)
    ft = (r.get("meta") or {}).get("firstTradeDate")
    first = _date(ft) if isinstance(ft, (int, float)) and days[0] <= _date(ft) <= days[0] + timedelta(days=7) else days[0]
    return {"days": days, "closes": closes, "adj": adjs, "first_day": first, "first_open": first_open,
            "ath": ath, "ath_day": ath_day, "atl": atl, "atl_day": atl_day,
            "divs": json.dumps(divs[-600:]), "splits": json.dumps(splits)}


def fetch(sym, yahoo_get):
    try:
        # explicit bounds: with range=max Yahoo turns long histories into monthly or quarterly bars
        d = yahoo_get(f"/v8/finance/chart/{sym}", {"period1": -2208988800, "period2": int(time.time()),
                                                    "interval": "1wk", "events": "div,split"}, timeout=20)
        return sym, parse(d), None
    except Exception as e:
        return sym, None, e


COLS = ["days", "closes", "adj", "first_day", "first_open", "ath", "ath_day", "atl", "atl_day", "divs", "splits"]


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get
    new = [r[0] for r in conn.execute(
        """SELECT t.symbol FROM tickers t LEFT JOIN price_long p USING (symbol)
           WHERE t.active AND p.symbol IS NULL ORDER BY t.symbol LIMIT %s""", (limit or NEW_PER_RUN,))]
    split = [] if limit else [r[0] for r in conn.execute(
        """SELECT p.symbol FROM price_long p JOIN company_profile c USING (symbol)
           WHERE c.split_date IS NOT NULL AND c.split_date > p.fetched_at::date""")]
    old = [] if limit else [r[0] for r in conn.execute(
        """SELECT p.symbol FROM price_long p JOIN tickers t USING (symbol)
           WHERE t.active ORDER BY p.fetched_at LIMIT %s""", (REFRESH_PER_RUN,))]
    symbols = list(dict.fromkeys(new + split + old))
    log(f"longhistory: {len(new)} new, {len(split)} split since last fetch, {len(symbols) - len(new) - len(split)} to refresh")
    if split:   # daily bars before the split are stale too: put them first in the history job's queue
        conn.execute("UPDATE price_history_state SET refreshed_at = '2000-01-01' WHERE symbol = ANY(%s)", (split,))
        conn.commit()

    sql = (f"INSERT INTO price_long (symbol, {', '.join(COLS)}, fetched_at) "
           f"VALUES (%s, {', '.join(['%s'] * len(COLS))}, now()) ON CONFLICT (symbol) DO UPDATE SET "
           + ", ".join(f"{c} = EXCLUDED.{c}" for c in COLS) + ", fetched_at = now()")
    done = failed = 0
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        for sym, row, err in ex.map(lambda s: fetch(s, yahoo_get), symbols):
            if err is not None or row is None:
                failed += 1
                if err is not None and failed <= 20:
                    log(f"  {sym}: {type(err).__name__}: {err}")
                if err is not None and "429" in str(err):
                    time.sleep(5)
                if row is None and err is None:   # no bars: don't retry it every night
                    conn.execute("INSERT INTO price_long (symbol, days, closes, adj) VALUES (%s, '{}', '{}', '{}') "
                                 "ON CONFLICT (symbol) DO UPDATE SET fetched_at = now()", (sym,))
                    conn.commit()
                continue
            conn.execute(sql, (sym, *[row[c] for c in COLS]))
            done += 1
            if done % 100 == 0:
                conn.commit()
    conn.commit()
    log(f"longhistory: {done} saved, {failed} failed")
    if symbols and failed > max(50, len(symbols) // 2):
        raise RuntimeError(f"{failed} of {len(symbols)} long histories failed")
    return done
