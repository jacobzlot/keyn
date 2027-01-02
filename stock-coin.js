/**
 * Stock page: what only a coin has. Data: /api/stock/<sym>/coin (coins.py), S.coin. Pages of window.KeynPages (stock-pages.js):
 *
 *   Overview      a dial for its risk, the ETFs that hold it, and the other big coins. stock.js has the figures and About
 *   Performance   $10,000 against the S&P 500 (drawn by stock-fund.js), and its years
 *   Risk          how risky it is and against the other coins (drawn by stock-views.js), and how far it has fallen before
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, fin, state, coin } = window.KeynPages.kit;
  const K = window.KeynKit, { topline, graphs } = window.KeynViews.parts, { gain, em, table, swing } = window.KeynFund, NA = '–';
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), esc = s => state.cx.esc(s), day = (d, o) => cx.date(d, o), MY = { month: 'short', year: 'numeric' };
  let C = null;

  // ── Overview ────────────────────────────────────────────────────────────
  function etfs() {
    const l = C.etfs || []; show('co-etfs', l.length > 0); if (!l.length) return;
    put($('co-etfs'), `<div class="sk-sec-hdr"><h2 class="sk-sec-title">${l.length > 1 ? 'ETFs that hold' : 'An ETF that holds'} ${esc(cx.TK)}</h2></div><div class="ot lk s"><div class="ot-h">${[['Fund', 'n'], ['Yearly fee'], ['Size', 'om'], ['Past year']].map(([t, c = '']) => `<span class="${c}">${t}</span>`).join('')}</div>${l.map(r => `<div class="ot-r"><span class="n"><b><a class="ot-a" href="stock.html?s=${encodeURIComponent(r.symbol)}">${esc(r.symbol)}</a></b><small>${esc(r.name)}</small></span><span><b>${fin(r.fee) ? r.fee ? pct(r.fee, 2) : 'None' : NA}</b></span><span class="om">${K.money(r.size)}</span><span>${em(r.year)}</span></div>`).join('')}</div>`);
  }
  function others() {
    const l = C.like || []; show('sk-peers-card', l.length > 3); if (l.length < 4) return;
    $('sk-peers-card').querySelector('.sk-card-title').textContent = 'Other big coins'; put($('sk-peers-key'), C.line && !C.steady ? `<i class="ksw us"></i>${esc(cx.TK)}` : '');
    K.cards($('sk-peers'), l.map(r => ({ sym: r.symbol, tk: r.ticker, logo: `svg/coins/${r.ticker.toLowerCase()}.svg`, name: r.name, v: gain(r.year), c: K.dir(r.year), s: 'Past year', pic: K.race(r.line, C.steady ? null : C.line) })));
  }

  // ── Performance ─────────────────────────────────────────────────────────
  function returns() { KeynFund.returns({ growth: C.growth }); }
  // A coin can rise a hundredfold in a year, which would flatten the others: a doubling is drawn as tall as a halving
  function years() {
    const now = new Date(), all = C.years || [], rows = all.filter(r => r[0] < now.getFullYear() || now.getMonth() > 0).slice(-9), whole = rows.filter(r => r[0] < now.getFullYear()), up = whole.filter(r => r[1] > 0).length, n = whole.length;
    show('co-yr', n > 1); if (n < 2) return;
    put($('co-yr-t'), topline(`${cx.TK} rose in *${up === n ? 'all' : up || 'none'}* of the past ${n} years`, '', up * 2 > n ? 'good' : up * 2 === n ? 'ok' : 'bad'));
    const big = v => v >= 9.95 ? `${Math.round(1 + v)}×` : gain(v), tall = v => Math.log(1 + Math.max(-0.99, v));
    chart('performance', 'co-yr-g', b => K.cols(b, { items: rows.map(r => ({ l: r[0] === now.getFullYear() ? 'Now' : String(r[0]) })), series: [{ v: rows.map(r => tall(r[1])), look: 'move' }], top: i => big(rows[i][1]), H: 280, label: `${cx.TK} by year: ${rows.map(r => `${r[0]} ${big(r[1])}`).join(', ')}` }));
  }

  // ── Risk ────────────────────────────────────────────────────────────────
  const took = (a, b) => { const m = Math.round((new Date(b) - new Date(a)) / 864e5 / 30.44); return m < 1 ? 'Under a month' : m < 24 ? `${m} month${m === 1 ? '' : 's'}` : `${+(m / 12).toFixed(1)} years`; };
  function falls() {
    const f = C.falls, rows = (f && f.rows) || []; show('co-fall', rows.length > 0); if (!rows.length) return;
    const now = f.now, p = f.path; let was = '';
    put($('co-fall-t'), topline(now > -0.01 ? `${cx.TK} is *at its peak*` : `${cx.TK} is *${pct(-now)}* below its peak`, '', now > -0.1 ? 'good' : now > -0.3 ? 'ok' : 'bad'));
    const items = p.map(([d], i) => { const y = d.slice(0, 4), l = y !== was && i ? `’${y.slice(2)}` : ''; was = y; return { l, t: day(d) }; });
    graphs('risk', 'co-fall-g', 'cf', [{ key: 'dip', name: 'Below its highest price so far', word: '', tone: '', say: 'How far the price stood below the highest it had been until then. 0% is a new high.', card: [], g: { H: 300, dates: true, fmt: v => v > -0.005 ? '0%' : gain(v), items, lines: [{ n: cx.TK, c: 'v', v: p.map(x => x[1]) }] } }]);
    put($('co-fall-l'), table(['Peak', 'Fell', 'Back after'], rows.map(r => [day(r.peak, MY), em(r.fell), r.back ? took(r.peak, r.back) : 'Not yet'])));
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  coin([etfs, others, returns, years, falls].map(f => ({ [f.name]() { C = state.S.coin; if (C) f(); } })[f.name]));
  window.KeynCoin = { dials: c => ({ use: c.about.use ? { word: c.about.use.word, at: c.about.use.at + 0.5 } : null, swing: fin(c.vol) ? swing(c.vol) : null }) };
})();
