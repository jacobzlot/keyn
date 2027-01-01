/**
 * Stock page: Options, a profit calculator (window.KeynPages in stock-pages.js).
 *
 * The reader picks a strategy, strikes, an expiry day, how many and the price paid. The page shows at which share prices that
 * makes money, on any day until it expires: a chart, what it can make and lose, and a table by price and day.
 * Opens on a call about a month out, or on a trade from a link (options.html: ?trade=…), whatever its legs are.
 * Contracts come from /api/options (Yahoo, up to 15 minutes old), one expiry day at a time. What a trade is worth is worked
 * out by options-math.js, options-strategies.js and options-chain.js.
 */
(function () {
  'use strict';
  const { $, chart, tipFor, put, show, pct, fin, priceNow, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, M = window.KeynOptions, S = window.KeynStrategies, C = window.KeynChain, { topline } = window.KeynViews.parts;
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), LAY = window.__ol || 'a';
  const DAY = 864e5, CLOSE = 21 * 36e5, SIDE = 100, f1 = v => v.toFixed(1), px = v => cx.money(v).replace(/\.00$/, '');   // SIDE: shares in a contract
  const day = (ms, o = { month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }), full = { month: 'short', day: 'numeric', year: 'numeric' };
  const word = ms => day(ms, opt.far ? { month: 'short', year: 'numeric' } : undefined);
  const cash = v => { const a = Math.abs(v); return a === Infinity ? 'Unlimited' : a >= 99999.5 ? K.money(a) : '$' + Math.round(a).toLocaleString('en-US'); };
  const gain = v => (Math.round(Math.abs(v)) === 0 ? '' : v > 0 ? '+' : '−') + cash(v), tone = v => Math.round(v) === 0 ? '' : v > 0 ? 'up' : 'dn';
  const PICKS = [['long-call', 'Buy a call', 'bet on a rise'], ['long-put', 'Buy a put', 'bet on a fall'], ['bull-call-spread', 'Call spread', 'cheaper bet on a rise'], ['bear-put-spread', 'Put spread', 'cheaper bet on a fall'],
    ['long-straddle', 'Straddle', 'bet on a big move'], ['covered-call', 'Covered call', 'get paid on shares you own'], ['short-put', 'Sell a put', 'get paid if the price holds'], ['short-iron-condor', 'Iron condor', 'get paid if little happens']];

  // ── Loading: the first answer lists the expiry days, then the one about a month away opens ──
  const linked = C.fromLink(new URLSearchParams(location.search).get('trade')), got = {};
  let opt = null, req = null, want = 0, expiries = [], link = linked;
  const fetchDay = d => got[d] ? Promise.resolve(got[d]) : cx.getJSON(`/api/options?symbol=${encodeURIComponent(cx.SYM)}${d ? '&date=' + d : ''}`).then(j => {
    const r = j && j.optionChain && j.optionChain.result && j.optionChain.result[0], o = r && r.options && r.options[0];
    if (!o || !((o.calls || []).length + (o.puts || []).length)) throw new Error('empty');
    if (!expiries.length) expiries = (r.expirationDates || [o.expirationDate]).filter(e => e * 1000 + CLOSE > Date.now());
    return got[o.expirationDate] = { o, quote: r.quote || {} };
  });
  const host = $('pg-options'), GONE = '<div class="pg-load">Options aren’t available right now.</div>';
  function load() {
    if (opt) return B.legs && results(); if (req) return;
    put(host, '<div class="pg-load">Loading…</div>');
    req = fetchDay(0).then(first => {
      const far = e => Math.abs(e * 1000 - Date.now() - 30 * DAY), d = expiries.reduce((a, e) => far(e) < far(a) ? e : a, expiries[0] || first.o.expirationDate);
      want = linked && expiries.includes(linked.exp) ? linked.exp : d; return fetchDay(want).catch(() => first);
    }).then(use).catch(e => { console.error('[stock-options]', e); opt = req = null; put(host, GONE); });
  }
  function pick(d) {
    if (d === want) return; want = d; host.classList.add('busy');
    fetchDay(d).then(r => { if (want === d) use(r); }).catch(() => { if (want !== d) return; want = opt.exp; const b = host.querySelector('[data-f=exp]'); if (b) b.value = want; }).then(() => host.classList.remove('busy'));
  }

  // ── The trade ───────────────────────────────────────────────────────────
  // legs: [{ side, n, type, k, paid, vol }]; id: the strategy it is; own: the reader chose the strikes; mult: the whole thing this
  // many times; i: the day looked at, the last one to begin with; lo, hi: the share prices shown
  const B = { legs: null, id: null, own: false, mult: 1, i: 0, lo: 0, hi: 0 };
  const plain = l => l.type !== 'stock', last = () => opt.days.length - 1, near = (type, k) => opt.strikes(type).reduce((a, q) => a == null || Math.abs(q - k) < Math.abs(a - k) ? q : a, null);
  const ready = l => { l.vol = plain(l) ? opt.swing(l.type, l.k) : 0; if (!(l.paid >= 0) || l.paid == null) l.paid = +(plain(l) ? opt.price(l.type, l.k) : opt.p).toFixed(2); return l; };
  const worth = (s, t) => B.legs.reduce((a, l) => a + l.side * l.n * ((plain(l) ? M.value(l.type, s, l.k, t, Math.max(0.01, l.vol)) : s) - l.paid), 0) * SIDE * B.mult;
  const profit = (s, i) => worth(s, opt.left(i));
  function start(legs, id, own = false) { Object.assign(B, { legs: legs.map(l => ready({ ...l, paid: l.paid == null ? null : +l.paid.toFixed(2) })), id, own, i: last() }); range(); }
  function range() {
    const { p, move } = opt, ks = B.legs.filter(plain).map(l => l.k), w = Math.max(2.2 * (move || 0.1), 0.06) * p, st = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100].find(s => s >= w / 12) || 250, nice = v => +(Math.round(v / st) * st).toFixed(4);
    B.lo = Math.max(0, nice(Math.min(p - w, ...ks.map(k => k - w * 0.3)))); B.hi = nice(Math.max(p + w, ...ks.map(k => k + w * 0.3)));
  }
  // another expiry day: the same strategy is set up again, one with the reader's own strikes keeps the nearest
  function use(r) {
    opt = C.read(r, priceNow()); want = opt.exp;
    const was = B.legs, t = link; link = null;
    if (t && t.exp === opt.exp) {   // bought at the ask, sold at the bid
      const legs = t.legs.map(l => ({ ...l, paid: plain(l) ? (l.side > 0 ? opt.buy : opt.sell)(l.type, l.k) : opt.p }));
      if (legs.every(l => l.paid > 0)) { const x = S.named(legs); start(legs, x && x.id, true); return draw(); }
    }
    const fresh = B.own && was ? null : S.place(S.BY[B.id || 'long-call'], opt), kept = !fresh && was && was.map(l => ({ ...l, k: plain(l) ? near(l.type, l.k) : null, paid: null }));
    if (kept && kept.every(l => !plain(l) || l.k != null)) { const x = S.named(kept); start(kept, x && x.id, true); } else if (fresh) start(fresh, B.id || 'long-call');
    else { const x = PICKS.map(([id]) => [id, S.place(S.BY[id], opt)]).find(([, l]) => l); if (!x) { B.legs = null; return bare(); } start(x[1], x[0]); }
    draw();
  }

  // ── The fields ──────────────────────────────────────────────────────────
  const sel = (f, list, on, name) => `<select class="op-in" data-f="${f}" aria-label="${name}">${list.map(([v, l, off]) => `<option value="${v}"${v === on ? ' selected' : ''}${off ? ' disabled' : ''}>${l}</option>`).join('')}</select>`;
  const box = (f, v, name, pre) => `<span class="op-num">${pre ? `<i>${pre}</i>` : ''}<input class="op-in" data-f="${f}" type="text" inputmode="decimal" autocomplete="off" maxlength="8" value="${v}" aria-label="${name}"></span>`;
  const field = (l, html, c = '', tip) => `<div class="op-f ${c}"><span class="op-fn">${tip ? `<span class="sk-dotted"${cx.tipAttr(tip)}>${l}</span>` : l}</span>${html}</div>`;
  const dec = v => (+v).toFixed(2), PRICE = 'For one share. A contract covers 100 shares, so it costs 100 times this.';
  function expiry() {
    const now = C.today(), left = d => { const n = Math.max(0, Math.round((d * 1000 - now) / DAY)); return n === 0 ? 'today' : n === 1 ? '1 day' : n < 100 ? n + ' days' : Math.round(n / 30.4) + ' months'; }, l = expiries.includes(opt.exp) ? expiries : [...expiries, opt.exp].sort((a, b) => a - b);
    return field('Expires', sel('exp', l.map(d => [d, `${day(d * 1000, full)} (${left(d)})`]), opt.exp, 'Expiry day'), 'x');
  }
  function form() {
    const opts = B.legs.filter(plain), one = opts.length === 1 && B.legs.length === 1, known = PICKS.some(([id]) => id === B.id), x = S.BY[B.id];
    const list = [...(known ? [] : [['', x ? x.name : 'Your trade']]), ...PICKS.map(([id, l, w]) => [id, `${l} (${w})`, !S.place(S.BY[id], opt)])];
    const strike = (l, i) => sel('k' + i, opt.strikes(l.type).map(k => [k, px(k)]), l.k, 'Strike'), name = l => !plain(l) ? `${l.side > 0 ? 'Own' : 'Short'} ${l.n * SIDE} shares` : `${l.side > 0 ? 'Buy' : 'Sell'} ${l.n > 1 ? `${l.n} ${l.type}s` : l.type}`;
    return `<div class="op-form${one ? ' one' : ''}">${field('Strategy', sel('id', list, known ? B.id : '', 'Strategy'), 's')}${expiry()}${one ? field('Strike', strike(B.legs[0], 0), '', B.legs[0].type === 'call' ? 'The price at which a call lets you buy the shares.' : 'The price at which a put lets you sell the shares.') + field('Price', box('p0', dec(B.legs[0].paid), 'Price of the option', '$'), '', PRICE) : ''}${field('Contracts', box('mult', B.mult, 'Contracts'), 'c')}
      ${one ? '' : `<div class="op-legs">${B.legs.map((l, i) => field(name(l), `<span class="op-two">${plain(l) ? strike(l, i) : ''}${box('p' + i, dec(l.paid), plain(l) ? 'Price of the option' : 'Price of a share', '$')}</span>`, '', plain(l) ? `The strike, then the price. ${PRICE}` : 'The price of a share.')).join('')}</div>`}</div>`;
  }
  const bare = () => put(host, topline('Profit calculator') + `<div class="op-form">${expiry()}</div><div class="pg-load">No prices for this day yet. Try another day.</div>`);
  function draw() {
    const at = document.activeElement, f = host.contains(at) && at.dataset.f, fig = '<div class="op-main"><div class="kf-c" id="op-fig"></div><label class="op-day"><span>Profit on <b id="op-on"></b></span><input type="range" class="op-r" id="op-i" min="0"></label></div>', facts = '<div class="op-facts" id="op-facts"></div>';
    host.classList.toggle('op-b', LAY === 'b');
    put(host, `<div id="op-title"></div>${LAY === 'b' ? `<div class="op-split"><div class="op-side">${form()}${facts}</div>${fig}</div>` : `${form()}<div class="op-split">${fig}${facts}</div>`}<div class="op-sec"><div id="op-time"></div><table class="pg-heat op-map" id="op-map"></table></div>`);
    $('op-i').max = last(); $('op-i').value = B.i; if (f) { const e = host.querySelector(`[data-f="${f}"]`); if (e) e.focus({ preventScroll: true }); }
    results();
  }

  // ── What comes out ──────────────────────────────────────────────────────
  const evens = () => S.evens(B.legs).filter(x => x > 0).sort((a, b) => a - b), cent = x => px(+x.toFixed(2));
  // the share prices that make money on the last day, as [from, to]
  function wins() {
    const e = [0, ...evens(), Infinity], out = [];
    for (let i = 1; i < e.length; i++) { const m = e[i] === Infinity ? e[i - 1] * 2 + 1 : (e[i - 1] + e[i]) / 2; if (S.payoff(B.legs, m) > 1e-7) { const p = out[out.length - 1]; if (p && p[1] === e[i - 1]) p[1] = e[i]; else out.push([e[i - 1], e[i]]); } }
    return out;
  }
  function results() {
    const L = B.legs, n = SIDE * B.mult, c = S.cost(L) * n, b = S.bounds(L), odds = opt.vol ? S.chance(L, opt) : null, w = wins(), { p, t } = opt, back = b.min < 0 && b.min > -Infinity && b.max < Infinity ? b.max / -b.min : null;
    const where = w.map(([lo, hi]) => hi === Infinity ? `above ${cent(lo)}` : lo === 0 ? `below ${cent(hi)}` : `between ${cent(lo)} and ${cent(hi)}`).join(' or ');
    put($('op-title'), topline(!w.length ? 'This trade *can’t make money*' : w[0][0] === 0 && w[0][1] === Infinity ? 'This trade makes money *at any price*' : `You profit if ${cx.SYM} ends *${where}*`, '', w.length ? 'good' : 'bad'));
    const row = (l, v, tip, c2 = '') => `<div class="op-fr"><span class="sk-dotted"${cx.tipAttr(tip)}>${l}</span><b class="${c2}">${v}</b></div>`, inside = w.some(([lo, hi]) => p > lo && p < hi), gap = inside || !w.length ? null : w.flat().filter(x => x > 0 && x < Infinity).reduce((a, x) => Math.abs(x - p) < Math.abs(a - p) ? x : a) / p - 1;
    put($('op-facts'), row(c >= 0 ? 'You pay' : 'You collect', cash(c), c >= 0 ? 'What it costs to open, before fees.' : 'What you are paid for opening it. You need money set aside for the most you can lose.')
      + row('Most you can lose', b.min >= 0 ? 'Nothing' : cash(b.min * n), b.min === -Infinity ? 'The loss keeps growing as the price rises, without a limit.' : 'If you hold until the last day.', b.min < 0 ? 'dn' : '')
      + row('Most you can make', b.max <= 0 ? 'Nothing' : cash(b.max * n), `If you hold until the last day.${back ? ` That is ${pct(back)} of what you can lose.` : ''}`, b.max > 0 ? 'up' : '')
      + (fin(gap) ? row(gap > 0 ? 'Rise needed' : 'Fall needed', pct(Math.abs(gap), 1), `How far ${cx.SYM} has to move from ${px(p)} by ${day(opt.exp * 1000, full)} for you to start making money.`) : '')
      + (fin(odds) ? row('Chance of a profit', pct(odds), `If ${cx.SYM} moves as much as option prices expect, and you hold until the last day.`) : ''));
    const on = t > 1.5 / 365 ? worth(p, t - 1 / 365) - worth(p, t) : 0;
    put($('op-time'), topline(Math.abs(on) < 0.5 ? 'Your profit by price and day' : on < 0 ? `Waiting *costs you ${cash(on)} a day*` : `Waiting *earns you ${cash(on)} a day*`, '', on < 0 ? 'bad' : 'good', `<span class="sk-dotted"${cx.tipAttr(`What you would make or lose by selling on each day at each ${cx.SYM} price. The daily amount is at today’s price and changes over time.`)}>Profit by price and day</span>`));
    map(); chart('options', 'op-fig', graph);
  }

  // Profit up, share price across, for the day chosen. The dashed line is the last day
  function graph(hostBox) {
    const W = Math.round(hostBox.clientWidth), small = W < 460, H = small ? 300 : LAY === 'b' ? 440 : 380, end = last(), { lo, hi } = B, { p } = opt; if (W < 80) return;
    const at = B.i ? day(opt.days[B.i], opt.far ? full : undefined) : 'today', name = at + (B.i === end && end ? ', the last day' : ''), r = $('op-i'); $('op-on').textContent = name; r.setAttribute('aria-valuetext', name); r.style.setProperty('--u', B.i / Math.max(1, end));
    const x1 = W - (small ? 50 : 64), T = 26, Bt = H - 30, X = q => 2 + (q - lo) / (hi - lo) * (x1 - 2), N = 160, xs = [...new Set([...Array.from({ length: N + 1 }, (_, i) => lo + (hi - lo) * i / N), ...B.legs.filter(plain).map(l => l.k).filter(q => q > lo && q < hi)])].sort((a, b) => a - b), L = xs.map(q => profit(q, B.i)), E = xs.map(q => profit(q, end));
    let a = Math.min(0, ...L, ...E), b = Math.max(0, ...L, ...E); const pad = (b - a) * 0.08 || 1; a -= pad; b += pad;
    const Y = q => T + (b - q) / (b - a) * (Bt - T), z = Y(0), d = l => 'M' + l.map((q, i) => `${f1(X(xs[i]))},${f1(Y(q))}`).join('L'), area = `${d(L)}L${f1(x1)},${f1(z)}L2,${f1(z)}Z`;
    const cross = []; for (let i = 1; i < L.length; i++) if (L[i - 1] * L[i] < 0) cross.push(xs[i - 1] + (xs[i] - xs[i - 1]) * L[i - 1] / (L[i - 1] - L[i]));
    const marks = []; cross.forEach(q => { const w = cent(q).length * 8 + 10, x = Math.max(w / 2, Math.min(x1 - w / 2, X(q))); if (marks.every(m => Math.abs(m.x - x) > (m.w + w) / 2)) marks.push({ x, w, t: cent(q) }); });
    const now = `Now ${px(p)}`, nx = X(p), nr = nx + now.length * 7 + 12 > x1;
    put(hostBox, `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit on ${name} at every share price from ${px(lo)} to ${px(hi)}. The table below has the numbers."><defs><clipPath id="op-a"><rect x="0" y="0" width="${W}" height="${f1(z)}"/></clipPath><clipPath id="op-b"><rect x="0" y="${f1(z)}" width="${W}" height="${H}"/></clipPath></defs>
      ${K.ticks(a, b, 4).filter(q => q && Y(q) > T - 4 && Y(q) < Bt - 2 && Math.abs(Y(q) - z) > 15).map(q => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(q))}" y2="${f1(Y(q))}"/><text class="kx-y" x="${x1 + 8}" y="${f1(Y(q) + 4)}">${K.money(q)}</text>`).join('')}
      <path class="op-up" clip-path="url(#op-a)" d="${area}"/><path class="op-dn" clip-path="url(#op-b)" d="${area}"/>
      <line class="kx-g z" x1="0" x2="${x1}" y1="${f1(z)}" y2="${f1(z)}"/><text class="kx-y" x="${x1 + 8}" y="${f1(z + 4)}">$0</text>
      <line class="op-now" x1="${f1(nx)}" x2="${f1(nx)}" y1="${T - 10}" y2="${Bt}"/><text class="op-fl" x="${f1(nr ? nx - 7 : nx + 7)}" y="${T - 8}" style="text-anchor:${nr ? 'end' : 'start'}">${now}</text>
      ${B.i < end ? `<path class="op-end" d="${d(E)}"/>` : ''}<path class="op-l up" clip-path="url(#op-a)" d="${d(L)}"/><path class="op-l dn" clip-path="url(#op-b)" d="${d(L)}"/>
      ${cross.map(q => `<circle class="op-e" cx="${f1(X(q))}" cy="${f1(z)}" r="5"/>`).join('')}
      ${K.ticks(lo, hi, small ? 3 : 7).filter(q => X(q) > 16 && X(q) < x1 - 8 && marks.every(m => Math.abs(m.x - X(q)) > m.w / 2 + 24)).map(q => `<text class="kx-x" x="${f1(X(q))}" y="${H - 7}">${px(q)}</text>`).join('')}${marks.map(m => `<text class="kx-x cur" x="${f1(m.x)}" y="${H - 7}">${m.t}</text>`).join('')}
      <g class="op-hov" hidden><line class="kx-cross on" y1="${T}" y2="${Bt}"/><circle class="op-pt" r="6.5"/></g></svg>`);
    const svg = hostBox.firstChild, g = svg.querySelector('.op-hov'), [l, c] = g.children, tip = tipFor(hostBox, W), st = (hi - lo) / 100 >= 1 ? 1 : p >= 20 ? 0.1 : 0.01, risk = S.bounds(B.legs).min * -SIDE * B.mult;
    svg.onpointermove = svg.onpointerdown = e => {
      const mx = e.clientX - svg.getBoundingClientRect().left; if (mx < 0 || mx > x1 + 4) return svg.onpointerleave();
      const q = Math.max(lo, Math.min(hi, +(Math.round((lo + (mx - 2) / (x1 - 2) * (hi - lo)) / st) * st).toFixed(2))), v = profit(q, B.i), x = X(q); g.removeAttribute('hidden'); l.setAttribute('x1', x); l.setAttribute('x2', x); c.setAttribute('cx', x); c.setAttribute('cy', Y(v)); c.setAttribute('class', 'op-pt ' + tone(v));
      tip.show(x < W / 2 ? x + 14 : x - 14, Math.max(0, Math.min(Bt - 64, Y(v) - 70)), `<b class="${tone(v)}">${gain(v)}${risk > 0 && risk < Infinity ? ` (${K.spct(v / risk)})` : ''}</b><small>${cx.SYM} at ${px(q)} ${B.i ? 'on ' : ''}${at}</small>`);
    };
    svg.onpointerleave = svg.onpointercancel = () => { g.setAttribute('hidden', ''); tip.hide(); };
  }
  function map() {
    const end = last(), n = Math.min(innerWidth < 640 ? 4 : innerWidth < 1100 ? 6 : 8, end + 1), cs = n < 2 ? [end] : [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * end / (n - 1))))], { p } = opt;
    let rs = K.ticks(B.lo, B.hi, 11).filter(q => q > 0).map(q => +q.toFixed(4)); if (rs.length > 1) { const gap = rs[1] - rs[0]; rs = [...rs.filter(q => Math.abs(q - p) > gap * 0.45), p].sort((x, y) => y - x); }   // today's price has its own row
    const v = rs.map(q => cs.map(i => profit(q, i))), top = Math.max(1, ...v.flat()), low = Math.max(1, ...v.flat().map(x => -x));
    put($('op-map'), `<thead><tr><th scope="col"><span class="sr">Share price</span></th>${cs.map(i => `<th scope="col">${i ? word(opt.days[i]) : 'Today'}</th>`).join('')}</tr></thead><tbody>${rs.map((q, r) => `<tr${q === p ? ' class="now"' : ''}><th scope="row">${px(q)}</th>${cs.map((i, c) => `<td class="${v[r][c] >= 0 ? 'up' : 'dn'}" style="--a:${Math.round(v[r][c]) ? (0.06 + 0.5 * Math.min(1, Math.abs(v[r][c]) / (v[r][c] >= 0 ? top : low))).toFixed(2) : '.04'}">${gain(v[r][c])}</td>`).join('')}</tr>`).join('')}</tbody>`);
  }

  // ── What the reader does ────────────────────────────────────────────────
  const num = e => { const t = e.value.replace(/[$,\s]/g, ''); return /^(\d+\.?\d*|\.\d+)$/.test(t) ? +t : null; };
  const legAt = f => B.legs[+f.slice(1)], named = () => { const x = S.named(B.legs); B.id = x && x.id; };
  host.addEventListener('change', e => {
    const f = e.target.dataset.f, v = e.target.value; if (!f || !e.target.matches('select')) return;
    if (f === 'exp') return pick(+v);
    if (f === 'id') { const legs = S.BY[v] && S.place(S.BY[v], opt); if (legs) start(legs, v); }
    else { const l = legAt(f), i = B.i; l.k = +v; l.paid = null; ready(l); B.own = true; named(); range(); B.i = i; }
    draw();
  });
  host.addEventListener('input', e => {
    const t = e.target, f = t.dataset.f; if (!B.legs) return;
    if (t.id === 'op-i') { B.i = +t.value; return chart('options', 'op-fig', graph); }
    if (!f || t.matches('select')) return;
    const v = num(t), bad = v == null || (f === 'mult' && (!(v >= 1) || v % 1 !== 0)); if (bad) return t.setAttribute('aria-invalid', 'true'); t.removeAttribute('aria-invalid');
    if (f === 'mult') B.mult = v; else legAt(f).paid = v; results();
  });
  // text that isn't a number goes back to the last one that was
  host.addEventListener('focusout', e => { const t = e.target, f = t.dataset && t.dataset.f; if (!f || !t.hasAttribute('aria-invalid')) return; t.value = f === 'mult' ? B.mult : dec(legAt(f).paid); t.removeAttribute('aria-invalid'); });
  host.addEventListener('focusin', e => { if (e.target.matches('.op-num input')) e.target.select(); });

  add([() => show('pg-options', !!(state.S.extras && state.S.extras.put_call))], { options: load });
})();
