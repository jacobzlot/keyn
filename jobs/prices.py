"""
F-3: price snapshot.

Pulls Yahoo v7 quotes for every active ticker (250 per request) and
  - upserts the latest values into `quotes`
  - writes one `price_daily` row per ticker for the quote's trading day.
Safe to re-run; the same day is overwritten.
"""
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from jobs.common import int_or_none, log, num, ts

BATCH = 250
ET = ZoneInfo("America/New_York")

QUOTE_COLS = ["price", "change", "change_pct", "prev_close", "open", "day_high", "day_low",
              "volume", "avg_volume_3m", "market_cap", "shares_out", "pe_ttm", "pe_fwd",
              "eps_ttm", "eps_fwd", "price_to_book", "book_value", "dividend_yield",
              "high_52w", "low_52w", "ma50", "ma200", "analyst_rating", "earnings_at",
              "currency", "market_time",
              # 015: extended hours, dividends, first trade, earnings dates
              "pre_price", "pre_change_pct", "pre_time", "post_price", "post_change_pct", "post_time",
              "div_rate", "div_rate_ttm", "div_pay_date", "first_trade", "last_earnings_at",
              "earnings_estimated", "fin_currency", "avg_volume_10d"]
MT = QUOTE_COLS.index("market_time")


def _day(v):
    t = ts(v)
    return t.astimezone(ET).date() if t else None


def _earnings(q, now=None):
    """(next, last) earnings times. Yahoo's earningsTimestamp is the last report once it has
    passed, and earningsTimestampStart the next expected one."""
    now = now if now is not None else time.time()
    cand = [v for v in (q.get("earningsTimestamp"), q.get("earningsTimestampStart")) if isinstance(v, (int, float))]
    nxt = min((v for v in cand if v >= now - 86400), default=None)
    last = max((v for v in cand if v < now - 3600), default=None)
    return ts(nxt), ts(last)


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
        q.get("averageAnalystRating"), _earnings(q)[0],
        q.get("currency"), ts(q.get("regularMarketTime")),
        num(q.get("preMarketPrice")), num(q.get("preMarketChangePercent")), ts(q.get("preMarketTime")),
        num(q.get("postMarketPrice")), num(q.get("postMarketChangePercent")), ts(q.get("postMarketTime")),
        num(q.get("dividendRate")), num(q.get("trailingAnnualDividendRate")), _day(q.get("dividendDate")),
        _first_trade(q.get("firstTradeDateMilliseconds")), _earnings(q)[1],
        bool(q.get("isEarningsDateEstimate")) if q.get("isEarningsDateEstimate") is not None else None,
        q.get("financialCurrency"), int_or_none(q.get("averageDailyVolume10Day")),
    )


def _first_trade(ms):
    """Yahoo's first trading day; negative for listings before 1970 (KO: 1962)."""
    if not isinstance(ms, (int, float)):
        return None
    return (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=ms)).astimezone(ET).date()


RATES = {"^IRX": "irx", "^TNX": "tnx"}   # 13-week T-bill and 10-year Treasury yields, in percent
FRED_AAA = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DAAA"   # Moody's Aaa corporate, daily


def rates(conn, yahoo_get):
    """Yields for the fair-value formulas and risk measures (market_rates). Never fails the job."""
    rows = []
    try:
        for q in fetch_batch(list(RATES), yahoo_get):
            v = num(q.get("regularMarketPrice"))
            if q.get("symbol") in RATES and v is not None and 0 <= v < 25:
                rows.append((RATES[q["symbol"]], v))
    except Exception as e:
        log(f"  rates: Yahoo: {e}")
    try:
        from jobs.common import get
        last = [ln.split(",") for ln in get(FRED_AAA, timeout=20, tries=2).text.strip().splitlines()[1:]]
        v = next((float(x[1]) for x in reversed(last) if len(x) > 1 and x[1] not in ("", ".")), None)
        if v is not None and 0 < v < 25:
            rows.append(("aaa", v))
    except Exception as e:
        log(f"  rates: FRED Aaa: {type(e).__name__}")
    if rows:
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO market_rates (key, value, day) VALUES (%s, %s, CURRENT_DATE) "
                            "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, day = EXCLUDED.day, "
                            "updated_at = now()", rows)
        conn.commit()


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
    # after the close Yahoo can drop the premarket fields: keep the morning's (jobs/premarket.py) until new ones come
    pre = ("pre_price", "pre_change_pct", "pre_time")
    updates = ", ".join(f"{c} = CASE WHEN EXCLUDED.pre_time IS NULL THEN quotes.{c} ELSE EXCLUDED.{c} END" if c in pre
                        else f"{c} = EXCLUDED.{c}" for c in QUOTE_COLS if c != "last_earnings_at")
    # Yahoo drops the last report date once the next one is confirmed: keep a confirmed date that has passed
    updates += (", last_earnings_at = COALESCE(EXCLUDED.last_earnings_at, CASE WHEN quotes.earnings_at < now() - interval '1 hour' "
                "AND NOT COALESCE(quotes.earnings_estimated, true) THEN quotes.earnings_at END, quotes.last_earnings_at)")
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
            mt = r[MT]
            if mt:
                day = mt.astimezone(ET).date()
                drows.append((sym, day, r[4], r[5], r[6], r[0], r[7]))
        with conn.cursor() as cur:
            cur.executemany(quote_sql, qrows)
            cur.executemany(daily_sql, drows)
        conn.commit()
        written += len(qrows)
        time.sleep(0.5)  # be polite to Yahoo

    rates(conn, yahoo_get)
    log(f"prices: {written}/{len(symbols)} quotes written, {failed} failed batches")
    if failed and failed * BATCH >= len(symbols) / 2:
        raise RuntimeError(f"{failed} of {-(-len(symbols) // BATCH)} batches failed")
    return written
