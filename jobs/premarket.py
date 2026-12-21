"""
Premarket prices, run on weekday mornings before the open (the site's background worker
starts it at 7:00, 7:30, 8:00, 8:30, 9:00, 9:15 and 9:27 am New York time).

Updates quotes.pre_price / pre_change_pct / pre_time for every active ticker with a
premarket trade today. The last run before the open (9:20-9:30 am) also saves that price as
pre_close (the screener's Premarket Close). Nothing else in quotes changes.

  python -m jobs.run premarket
"""
import time
from datetime import datetime

from jobs.common import log, num, ts
from jobs.prices import BATCH, ET, fetch_batch

SLOTS = ((7, 0), (7, 30), (8, 0), (8, 30), (9, 0), (9, 15), (9, 27))   # ET; the last one is final


def is_final(now):
    return now.weekday() < 5 and (9, 20) <= (now.hour, now.minute) < (9, 30)


def run(conn, limit=None, yahoo_get=None, now=None):
    if yahoo_get is None:
        from app import yahoo_get  # the site's crumb-aware Yahoo client
    now = (now or datetime.now(ET)).astimezone(ET)
    final = is_final(now)
    symbols = [r[0] for r in conn.execute("SELECT symbol FROM tickers WHERE active ORDER BY symbol").fetchall()]
    if limit:
        symbols = symbols[:limit]
    sql = ("UPDATE quotes SET pre_price = %s, pre_change_pct = %s, pre_time = %s"
           + (", pre_close = %s, pre_close_at = %s" if final else "") + " WHERE symbol = %s")
    written = failed = 0
    for i in range(0, len(symbols), BATCH):
        batch = symbols[i:i + BATCH]
        try:
            results = fetch_batch(batch, yahoo_get)
        except Exception as e:
            failed += 1
            log(f"  batch {i // BATCH + 1} failed: {e}")
            time.sleep(5)
            continue
        wanted, rows = set(batch), []
        for q in results:
            p, at = num(q.get("preMarketPrice")), ts(q.get("preMarketTime"))
            if q.get("symbol") not in wanted or p is None or at is None or at.astimezone(ET).date() != now.date():
                continue   # no premarket trade today (or a holiday: Yahoo still shows the last one)
            vals = (p, num(q.get("preMarketChangePercent")), at)
            rows.append((*vals, p, at, q["symbol"]) if final else (*vals, q["symbol"]))
        with conn.cursor() as cur:
            cur.executemany(sql, rows)
        conn.commit()
        written += len(rows)
        time.sleep(0.5)
    log(f"premarket{' (final)' if final else ''}: {written}/{len(symbols)} prices, {failed} failed batches")
    if symbols and failed * BATCH >= len(symbols) / 2:
        raise RuntimeError(f"{failed} of {-(-len(symbols) // BATCH)} batches failed")
    return written
