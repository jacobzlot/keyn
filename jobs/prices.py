"""
F-3: price snapshot.

Pulls Yahoo v7 quotes for every active ticker (250 per request) and
  - upserts the latest values into `quotes`
  - writes one `price_daily` row per ticker for the quote's trading day.
Safe to re-run; the same day is overwritten.
"""
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from jobs.common import int_or_none, log, num, ts

BATCH = 250
ET = ZoneInfo("America/New_York")

QUOTE_COLS = ["price", "change", "change_pct", "prev_close", "open", "day_high", "day_low",
              "volume", "avg_volume_3m", "market_cap", "shares_out", "pe_ttm", "pe_fwd",
              "eps_ttm", "eps_fwd", "price_to_book", "book_value", "dividend_yield",
              "high_52w", "low_52w", "ma50", "ma200", "analyst_rating", "earnings_at",
              "currency", "market_time"]


def _row(q):
    """Yahoo quote dict -> tuple in QUOTE_COLS order (None where missing)."""
    dy = num(q.get("dividendYield"))  # Yahoo gives percent units here (0.41 = 0.41%)
    return (
        num(q.get("regularMarketPrice")), num(q.get("regularMarketChange")),
        num(q.get("regularMarketChangePercent")), num(q.get("regularMarketPreviousClose")),
        num(q.get("regularMarketOpen")), num(q.get("regularMarketDayHigh")),
        num(q.get("regularMarketDayLow")), int_or_none(q.get("regularMarketVolume")),
        int_or_none(q.get("averageDailyVolume3Month")), int_or_none(q.get("marketCap")),
        int_or_none(q.get("sharesOutstanding")), num(q.get("trailingPE")),
        num(q.get("forwardPE")), num(q.get("epsTrailingTwelveMonths")),
        num(q.get("epsForward")), num(q.get("priceToBook")), num(q.get("bookValue")),
        dy, num(q.get("fiftyTwoWeekHigh")), num(q.get("fiftyTwoWeekLow")),
        num(q.get("fiftyDayAverage")), num(q.get("twoHundredDayAverage")),
        q.get("averageAnalystRating"), ts(q.get("earningsTimestamp")),
        q.get("currency"), ts(q.get("regularMarketTime")),
    )


def fetch_batch(symbols, yahoo_get):
    data = yahoo_get("/v7/finance/quote", {"symbols": ",".join(symbols)}, crumb=True, timeout=20)
    return (data.get("quoteResponse") or {}).get("result") or []


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get  # reuse the site's crumb-aware Yahoo client
    with conn.cursor() as cur:
        cur.execute("SELECT symbol FROM tickers WHERE active ORDER BY symbol")
        symbols = [r[0] for r in cur.fetchall()]
    if limit:
        symbols = symbols[:limit]
    if not symbols:
        raise RuntimeError("no active tickers; run the universe job first")

    placeholders = ", ".join(["%s"] * (len(QUOTE_COLS) + 1))
    updates = ", ".join(f"{c} = EXCLUDED.{c}" for c in QUOTE_COLS)
    quote_sql = (f"INSERT INTO quotes (symbol, {', '.join(QUOTE_COLS)}) VALUES ({placeholders}) "
                 f"ON CONFLICT (symbol) DO UPDATE SET {updates}, updated_at = now()")
    daily_sql = ("INSERT INTO price_daily (symbol, day, open, high, low, close, volume) "
                 "VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT (symbol, day) DO UPDATE SET "
                 "open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low, "
                 "close = EXCLUDED.close, volume = EXCLUDED.volume")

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
        wanted = set(batch)
        qrows, drows = [], []
        for q in results:
            sym = q.get("symbol")
            if sym not in wanted:
                continue
            r = _row(q)
            if r[0] is None:  # no price
                continue
            qrows.append((sym, *r))
            mt = r[-1]
            if mt:
                day = mt.astimezone(ET).date()
                drows.append((sym, day, r[4], r[5], r[6], r[0], r[7]))
        with conn.cursor() as cur:
            cur.executemany(quote_sql, qrows)
            cur.executemany(daily_sql, drows)
        conn.commit()
        written += len(qrows)
        time.sleep(0.5)  # be polite to Yahoo

    log(f"prices: {written}/{len(symbols)} quotes written, {failed} failed batches")
    if failed and failed * BATCH >= len(symbols) / 2:
        raise RuntimeError(f"{failed} of {-(-len(symbols) // BATCH)} batches failed")
    return written
