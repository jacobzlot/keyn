// ── KEYN — shared data utility ────────────────────────────────────────────────
// All calls go to /api/... — served by app.py locally, or a deployed backend.
// No CORS issues, no proxy tricks, no keys in the browser.

(function() {

  // ── fetchYahooChart ─────────────────────────────────────────────────────────
  // Returns { prices, times, open, currentPrice, symbol }

  async function getChart(symbol, interval, range, signal) {
    const url  = `/api/chart?symbol=${encodeURIComponent(symbol)}&interval=${interval}&range=${range}`;
    const res  = await fetch(url, signal ? { signal } : undefined);
    if (!res.ok) throw new Error(`Chart API ${res.status}: ${symbol}`);
    const data = await res.json();
    const result = data?.chart?.result?.[0];
    if (!result) throw new Error(`No chart data for ${symbol}`);
    const meta     = result.meta || {};
    const rawTS    = result.timestamp || [];
    const rawClose = result.indicators?.quote?.[0]?.close || [];
    const pairs = rawTS
      .map((ts, i) => ({ ts, price: rawClose[i] }))
      .filter(p  => p.price != null);
    return { meta, pairs };
  }

  // Last trading session in a multi-day series: the points after the last gap
  // longer than 45 min (overnight / daily futures break), capped at 24h for
  // assets that never stop trading (crypto). Returns { session, before }.
  function lastSession(pairs) {
    let start = 0;
    for (let i = pairs.length - 1; i > 0; i--) {
      if (pairs[i].ts - pairs[i - 1].ts > 45 * 60) { start = i; break; }
    }
    const end = pairs.length ? pairs[pairs.length - 1].ts : 0;
    while (start < pairs.length - 1 && end - pairs[start].ts > 24 * 3600) start++;
    return { session: pairs.slice(start), before: start > 0 ? pairs[start - 1].price : null };
  }

  async function fetchYahooChart(symbol, interval, range, signal) {
    interval = interval || '5m';
    range    = range    || '1d';

    let { meta, pairs } = await getChart(symbol, interval, range, signal);
    let open = meta.chartPreviousClose ?? meta.regularMarketOpen ?? pairs[0]?.price;

    // Weekends, holidays and before a futures session opens, '1d' can come back
    // (nearly) empty. Fall back to the most recent session from the last 5 days.
    if (range === '1d' && pairs.length < 5) {
      const wide = await getChart(symbol, interval, '5d', signal);
      const { session, before } = lastSession(wide.pairs);
      if (session.length >= 2) {
        meta  = wide.meta;
        pairs = session;
        open  = before ?? meta.chartPreviousClose ?? session[0].price;
      }
    }

    const tz     = meta.exchangeTimezoneName || 'America/New_York';
    const prices = pairs.map(p => p.price);
    const times  = pairs.map(p => {
      return new Date(p.ts * 1000).toLocaleTimeString('en-US', {
        hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz,
      });
    });
    const currentPrice = meta.regularMarketPrice ?? prices[prices.length - 1];

    return { prices, times, open, currentPrice, symbol };
  }


  // ── fetchYahooQuotes ────────────────────────────────────────────────────────
  // Batch quote fetch. Returns { [symbol]: quoteObject }

  async function fetchYahooQuotes(symbols, signal) {
    if (!symbols || !symbols.length) return {};

    const url  = `/api/quotes?symbols=${symbols.map(encodeURIComponent).join(',')}`;
    const res  = await fetch(url, signal ? { signal } : undefined);
    if (!res.ok) throw new Error(`Quotes API ${res.status}`);
    return res.json();
  }


  // ── fetchRegions ────────────────────────────────────────────────────────────
  // Returns the full region/ticker config from config.py

  async function fetchRegions() {
    const res = await fetch('/api/regions');
    if (!res.ok) throw new Error(`Regions API ${res.status}`);
    return res.json();
  }


  // ── Expose globally ─────────────────────────────────────────────────────────
  window.KeynYahoo = { fetchYahooChart, fetchYahooQuotes, fetchRegions };

})();