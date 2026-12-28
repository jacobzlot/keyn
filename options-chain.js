/* One expiry day of option contracts, read into what the Options pages work with, and the two ways a trade is shown in
   little: its payoff as a small picture and its contracts in words. Used by the stock page's Options tab
   (stock-options*.js) and by options.html. Load after options-math.js and options-strategies.js.
   Checked by tests/test_options_chain.py. */
(() => {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./options-math.js') : window.KeynOptions, S = node ? require('./options-strategies.js') : window.KeynStrategies;
  const DAY = 864e5, CLOSE = 21 * 36e5, f1 = v => v.toFixed(1);
  const mid = x => !x ? null : x.bid > 0 && x.ask > 0 ? (x.bid + x.ask) / 2 : x.lastPrice > 0 ? x.lastPrice : null;
  const quoted = x => !!x && (x.bid > 0 || x.ask > 0);   // outside trading hours there may be no quotes
  const today = () => { const t = {}; new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).forEach(x => { t[x.type] = +x.value; }); return Date.UTC(t.year, t.month - 1, t.day); };

  // o: Yahoo's options of one day { expirationDate, calls, puts }; quote: its quote; price: the share price, when a newer one is known.
  // by: { strike: { c, p } }, ks: strikes, p: share price, s0: the one its options point to, t: years left, move: expected move, vol: the swing it is priced for.
  // strikes, price, buy and sell are what options-strategies.js asks of it
  function read({ o, quote }, price) {
    const by = {}, p = price || quote.regularMarketPrice, exp = o.expirationDate; if (!(p > 0)) throw new Error('no price');
    (o.calls || []).forEach(c => { (by[c.strike] = by[c.strike] || {}).c = c; }); (o.puts || []).forEach(c => { (by[c.strike] = by[c.strike] || {}).p = c; });
    const ks = Object.keys(by).map(Number).sort((a, b) => a - b), near = ks.filter(k => mid(by[k].c) && mid(by[k].p));
    const atm = near.length ? near.reduce((a, k) => Math.abs(k - p) < Math.abs(a - p) ? k : a) : null, t = Math.max(0, exp * 1000 + CLOSE - Date.now()) / DAY / 365;
    const leg = (type, k) => (by[k] || {})[type === 'put' ? 'p' : 'c'], some = {};
    // the share price the options themselves point to (options-math.js: parity), from the three strikes nearest to it
    const at = near.slice().sort((a, b) => Math.abs(a - p) - Math.abs(b - p)).slice(0, 3).map(k => M.parity(mid(by[k].c), mid(by[k].p), k, t)).sort((a, b) => a - b), s0 = at.length && Math.abs(at[at.length >> 1] / p - 1) < 0.08 ? at[at.length >> 1] : p;
    const c = {
      exp, p, s0, by, ks, atm, t, leg, move: atm == null ? null : (mid(by[atm].c) + mid(by[atm].p)) / p,
      strikes: type => some[type] = some[type] || ks.filter(k => mid(leg(type, k))), price: (type, k) => mid(leg(type, k)),
      buy: (type, k) => { const x = leg(type, k); return !x ? null : quoted(x) ? x.ask : x.lastPrice; }, sell: (type, k) => { const x = leg(type, k); return !x ? null : quoted(x) ? x.bid : x.lastPrice; },
      // the swing one contract is priced for
      swing: (type, k) => { const x = leg(type, k); return M.swing(type, p, k, t, mid(x)) || (x && x.impliedVolatility > 0.05 ? x.impliedVolatility : null) || c.vol || 0.4; },
      // the swing a strike is priced for: read from the side that is worth nothing yet, whose price is all swing
      iv: k => { const a = k < s0 ? 'put' : 'call', b = k < s0 ? 'call' : 'put'; return M.swing(a, s0, k, t, mid(leg(a, k))) || M.swing(b, s0, k, t, mid(leg(b, k))); },
    };
    // days to look at: today, then every weekday until it expires
    const now = today(), end = exp * 1000; let list = null;
    Object.defineProperty(c, 'days', { get() { if (list) return list; list = [now]; for (let d = now + DAY; d < end; d += DAY) { const w = new Date(d).getUTCDay(); if (w && w < 6) list.push(d); } if (end > now) list.push(end); return list; } });
    c.left = i => i >= c.days.length - 1 ? 0 : (end + CLOSE - (i ? c.days[i] + CLOSE : Date.now())) / DAY / 365;   // years left at that day's close
    c.far = end - now > 300 * DAY; c.in = Math.max(0, Math.round((end - now) / DAY));
    c.vol = atm == null ? null : c.iv(atm);
    return c;
  }
  // The compact form of /api/options/day and /api/options/all: rows in the order of `fields`
  const unpack = (fields, d, quote) => { const row = r => Object.fromEntries(fields.map((f, i) => [f, r[i]])); return { o: { expirationDate: d.exp, calls: d.calls.map(row), puts: d.puts.map(row) }, quote: quote || {} }; };

  // ── A strategy's payoff on the last day, in small ──
  // c: { p, move } of the chain it belongs to
  function spark(legs, c, { W = 220, H = 70, aim } = {}) {
    const { p } = c, ks = legs.filter(l => l.k != null).map(l => l.k), w = Math.max((c.move || 0.1) * p * 1.7, ...ks.map(k => Math.abs(k - p) * 1.35)), lo = Math.max(0, p - w), hi = p + w;
    const xs = [...new Set([lo, hi, ...ks, ...S.evens(legs)])].filter(x => x >= lo && x <= hi).sort((a, b) => a - b), v = xs.map(x => { const y = S.payoff(legs, x); return Math.abs(y) < 1e-7 ? 0 : y; });
    const b = Math.max(...v, 0), a = Math.min(...v, 0), pad = (b - a) * 0.12 || 1, X = x => (x - lo) / (hi - lo) * W, Y = y => (b + pad - y) / (b - a + 2 * pad) * H, z = f1(Y(0));
    const area = f => `M0,${z}L${xs.map((x, i) => `${f1(X(x))},${f1(Y(f(v[i], 0)))}`).join('L')}L${W},${z}Z`, line = up => xs.slice(1).map((x, i) => (up ? v[i] >= 0 && v[i + 1] >= 0 && v[i] + v[i + 1] > 0 : v[i] <= 0 && v[i + 1] <= 0) ? `M${f1(X(xs[i]))},${f1(Y(v[i]))}L${f1(X(x))},${f1(Y(v[i + 1]))}` : '').join('');
    return `<svg class="op-sp" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${aim ? `<rect class="aim" x="${f1(X(Math.max(lo, aim.lo)))}" width="${f1(Math.max(2, X(Math.min(hi, aim.hi)) - X(Math.max(lo, aim.lo))))}" y="0" height="${H}"/>` : ''}<path class="op-up" d="${area(Math.max)}"/><path class="op-dn" d="${area(Math.min)}"/><line class="z" x1="0" x2="${W}" y1="${z}" y2="${z}"/><line class="now" x1="${f1(X(p))}" x2="${f1(X(p))}" y1="0" y2="${H}"/><path class="op-l up" d="${line(true)}"/><path class="op-l dn" d="${line(false)}"/></svg>`;
  }
  // the contracts of a strategy in words: Buy $30 put, sell $40 put
  const words = (legs, px) => { const t = legs.map(l => `${l.side > 0 ? 'buy' : 'sell'} ${l.type === 'stock' ? l.n * 100 + ' shares' : `${l.n > 1 ? l.n + ' × ' : ''}${px(l.k)} ${l.type}`}`).join(', '); return t.charAt(0).toUpperCase() + t.slice(1); };

  // A trade in an address: 1798416000.b1c180.s1c190 is that expiry day, one 180 call bought and one 190 call sold (x: shares)
  const link = (exp, legs) => [exp, ...legs.map(l => `${l.side > 0 ? 'b' : 's'}${l.n}${l.type === 'stock' ? 'x' : l.type[0] + String(l.k).replace('.', '_')}`)].join('.');
  function fromLink(t) {
    const [exp, ...parts] = String(t || '').split('.'), legs = parts.map(x => { const m = /^([bs])([1-9]\d?)(?:x|([cp])(\d{1,6}(?:_\d{1,3})?))$/.exec(x); return m && { side: m[1] === 'b' ? 1 : -1, n: +m[2], type: m[3] ? { c: 'call', p: 'put' }[m[3]] : 'stock', k: m[4] ? +m[4].replace('_', '.') : null }; });
    return /^\d{9,11}$/.test(exp) && legs.length && legs.length <= 8 && legs.every(Boolean) ? { exp: +exp, legs } : null;
  }

  const API = { mid, quoted, today, read, unpack, spark, words, link, fromLink };
  if (node) module.exports = API; else window.KeynChain = API;
})();
