"""
Daily price history: two years of daily bars (with dividend-adjusted closes) for every active ticker in `price_daily`, so charts,
performance columns and technicals have stored data and don't depend on Yahoo being up.

Each run fills tickers with no history yet (up to NEW_PER_RUN), then re-fetches the oldest-refreshed
REFRESH_PER_RUN tickers so splits and corrections reach stored history within about a month.
Safe to re-run.
"""
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from jobs.common import log, num

NEW_PER_RUN = 2500
REFRESH_PER_RUN = 250
MIN_ROWS = 300          # fewer stored days than this counts as "no history yet"
WORKERS = 4


def _bars(sym, yahoo_get):
    d = yahoo_get(f"/v8/finance/chart/{sym}", {"range": "2y", "interval": "1d"}, timeout=15)
    r = ((d.get("chart") or {}).get("result") or [None])[0] or {}
    ind = r.get("indicators") or {}
    q = ((ind.get("quote") or [{}])[0]) or {}
    adj = (((ind.get("adjclose") or [{}])[0]) or {}).get("adjclose") or []
    out = []
    for i, t in enumerate(r.get("timestamp") or []):
        c = num((q.get("close") or [None] * (i + 1))[i])
        if c is None or c <= 0:
            continue
        g = lambda k: num((q.get(k) or [None] * (i + 1))[i])
        v = g("volume")
        ac = num(adj[i]) if i < len(adj) else None
        out.append((sym, datetime.fromtimestamp(t, timezone.utc).date(), g("open"), g("high"), g("low"), c,
                    int(v) if v is not None else None, ac if ac and ac > 0 else None))
    return out


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get
    new = [r[0] for r in conn.execute(
        """SELECT t.symbol FROM tickers t
           LEFT JOIN price_history_state s USING (symbol)
           LEFT JOIN (SELECT symbol, count(*) n FROM price_daily GROUP BY symbol) p USING (symbol)
           WHERE t.active AND s.symbol IS NULL AND coalesce(p.n, 0) < %s
           ORDER BY t.symbol LIMIT %s""", (MIN_ROWS, limit or NEW_PER_RUN))]
    old = [] if limit else [r[0] for r in conn.execute(
        """SELECT s.symbol FROM price_history_state s JOIN tickers t USING (symbol)
           WHERE t.active ORDER BY s.refreshed_at LIMIT %s""", (REFRESH_PER_RUN,))]
    symbols = new + [s for s in old if s not in set(new)]
    log(f"history: {len(new)} new, {len(symbols) - len(new)} to refresh")

    sql = ("INSERT INTO price_daily (symbol, day, open, high, low, close, volume, adj_close) "
           "VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (symbol, day) DO UPDATE SET "
           "open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low, "
           "close = EXCLUDED.close, volume = EXCLUDED.volume, adj_close = EXCLUDED.adj_close")

    def fetch(sym):
        try:
            return sym, _bars(sym, yahoo_get), None
        except Exception as e:
            return sym, None, e

    written = failed = 0
    with ThreadPoolExecutor(WORKERS) as ex:
        for i, (sym, rows, err) in enumerate(ex.map(fetch, symbols), 1):
            if err is not None:
                failed += 1
                continue
            with conn.cursor() as cur:
                if rows:
                    cur.executemany(sql, rows)
                cur.execute("""INSERT INTO price_history_state (symbol, refreshed_at) VALUES (%s, now())
                               ON CONFLICT (symbol) DO UPDATE SET refreshed_at = now()""", (sym,))
            conn.commit()
            written += len(rows)
            if i % 250 == 0:
                log(f"history: {i}/{len(symbols)} tickers, {written} rows, {failed} failed")
                time.sleep(1)   # be polite to Yahoo
    log(f"history: {len(symbols) - failed}/{len(symbols)} tickers, {written} rows, {failed} failed")
    if symbols and failed >= len(symbols) / 2:
        raise RuntimeError(f"{failed} of {len(symbols)} tickers failed")
    return written
