/**
 * Stock page: Options. A page of window.KeynPages (stock-pages.js), in three parts:
 *
 *   #pg-options   how far the price could move by an expiry day, and what people are betting on
 *   #op-calc      profit calculator: an option you bought, a range of share prices and a day, and what you'd make
 *   #op-chain     every contract of that expiry; a click puts one in the calculator
 *
 * Contracts come from /api/options (Yahoo, up to 15 minutes old), the split of bets from S.extras.put_call.
 * One expiry is open at a time, and every "Expires" box on the page shows it.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, fin, priceNow, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, M = window.KeynOptions, { topline } = window.KeynViews.parts, NA = '–', DAY = 864e5, CLOSE = 21 * 36e5, f1 = v => v.toFixed(1);
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), money = v => cx.money(v), px = v => money(v).replace(/\.00$/, '');
  const day = (ms, o = { month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }), full = { month: 'short', day: 'numeric', year: 'numeric' };
  const mid = x => !x ? null : x.bid > 0 && x.ask > 0 ? (x.bid + x.ask) / 2 : x.lastPrice > 0 ? x.lastPrice : null;
  const num = v => fin(v) ? v.toLocaleString('en-US') : NA;
  // profit in whole dollars, shortened from 100,000 up
  const gain = v => { const a = Math.abs(v), n = a >= 99999.5 ? K.money(a) : '$' + Math.round(a).toLocaleString('en-US'); return (Math.round(a) === 0 ? '' : v > 0 ? '+' : '−') + n; };
  const tone = v => Math.round(v) === 0 ? '' : v > 0 ? 'up' : 'dn';

  // ── Loading: the first answer lists the expiries, then the one about a month away opens ──
  let opt = null, req = null, want = 0, all = false;   // opt: { exp, p, by: { strike: { c, p } }, ks, days, atm, move }
  const got = {}; let expiries = [];
  const fetchDay = d => got[d] ? Promise.resolve(got[d]) : cx.getJSON(`/api/options?symbol=${encodeURIComponent(cx.SYM)}${d ? '&date=' + d : ''}`).then(j => {
    const r = j && j.optionChain && j.optionChain.result && j.optionChain.result[0], o = r && r.options && r.options[0];
    if (!o || !((o.calls || []).length + (o.puts || []).length)) throw new Error('empty');
    if (!expiries.length) expiries = (r.expirationDates || [o.expirationDate]).filter(e => e * 1000 + CLOSE > Date.now());
    return got[o.expirationDate] = { o, quote: r.quote || {} };
  });
  function load() {
    window.KeynViews.loadPrices().then(cone);
    if (req) return;
    put($('pg-options'), '<div class="pg-load">Loading…</div>');
    req = fetchDay(0).then(first => {
      const d = expiries.reduce((a, e) => Math.abs(e * 1000 - Date.now() - 30 * DAY) < Math.abs(a * 1000 - Date.now() - 30 * DAY) ? e : a, expiries[0] || first.o.expirationDate);
      want = d; return fetchDay(d).catch(() => first);
    }).then(use).catch(() => { req = null; put($('pg-options'), '<div class="pg-load">Options aren’t available right now.</div>'); });
  }
  function pick(d) {
    want = d; const parts = ['pg-options', 'op-calc', 'op-chain'].map($); parts.forEach(e => e.classList.add('busy')); syncExpiry(d);
    fetchDay(d).then(r => { if (want === d) use(r); }).catch(() => { if (want === d) syncExpiry(want = opt.exp); }).then(() => { if (want === d || want === opt.exp) parts.forEach(e => e.classList.remove('busy')); });
  }
  function use({ o, quote }) {
    const by = {}, p = priceNow() || quote.regularMarketPrice; if (!(p > 0)) throw new Error('no price');
    (o.calls || []).forEach(c => { (by[c.strike] = by[c.strike] || {}).c = c; }); (o.puts || []).forEach(c => { (by[c.strike] = by[c.strike] || {}).p = c; });
    const ks = Object.keys(by).map(Number).sort((a, b) => a - b), near = ks.filter(k => mid(by[k].c) && mid(by[k].p));
    const atm = near.length ? near.reduce((a, k) => Math.abs(k - p) < Math.abs(a - p) ? k : a) : null;
    opt = { exp: o.expirationDate, p, by, ks, atm, move: atm == null ? null : (mid(by[atm].c) + mid(by[atm].p)) / p, days: days(o.expirationDate) };
    opt.vol = atm == null ? null : M.swing('call', p, atm, left(0), mid(by[atm].c)) || M.swing('put', p, atm, left(0), mid(by[atm].p));
    move(); calc(); chain();
  }

  // ── Days: today, then every weekday until it expires ──
  function days(exp) {
    const t = {}; new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).forEach(x => { t[x.type] = +x.value; });
    const now = Date.UTC(t.year, t.month - 1, t.day), end = exp * 1000, out = [now];
    for (let d = now + DAY; d < end; d += DAY) { const w = new Date(d).getUTCDay(); if (w && w < 6) out.push(d); }
    out.push(end); return out;
  }
  const left = i => i >= opt.days.length - 1 ? 0 : (opt.exp * 1000 + CLOSE - (i ? opt.days[i] + CLOSE : Date.now())) / DAY / 365;   // years left at that day's close
  const name = i => i ? day(opt.days[i], far() ? full : undefined) : 'Today';

  const far = () => opt.exp * 1000 - opt.days[0] > 300 * DAY, brief = ms => day(ms, far() ? { month: 'short', year: 'numeric' } : undefined);   // on charts and in the table
  const expiry = id => `<select class="op-in op-exp" ${id ? `id="${id}" ` : ''}aria-label="Expiry date">${[...new Set([...expiries, opt.exp])].sort((a, b) => a - b).map(d => `<option value="${d}"${d === opt.exp ? ' selected' : ''}>${day(d * 1000, full)}</option>`).join('')}</select>`;
  const syncExpiry = d => document.querySelectorAll('.op-exp').forEach(e => { e.value = d; });

  // ── How far could it move? ──────────────────────────────────────────────
  function move() {
    const m = opt.move, pc = state.S.extras && state.S.extras.put_call, c = pc && pc.call_oi, q = pc && pc.put_oi, bets = c > 0 && q > 0, up = bets ? Math.round(c / (c + q) * 100) : 0;
    put($('pg-options'), topline('How far could it move?', fin(m) ? `±${pct(m, m < 0.1 ? 1 : 0)}` : '', '', `<label class="op-by">By ${expiry()}</label>`) + `<div class="op-two${bets ? '' : ' n1'}">
      <div><h3 class="kf-t"><span class="sk-dotted" tabindex="0"${cx.tipAttr('Worked out from what traders pay for options. The price ends up inside the range a little more often than not.')}>The range traders expect</span></h3><div class="kf-c" id="op-cone"></div></div>
      ${bets ? `<div class="op-bets"><h3 class="kf-t"><span class="sk-dotted" tabindex="0"${cx.tipAttr('Open options over the next six expiry days. A call gains when the price rises, a put when it falls. Some are bought as insurance.')}>What people bet on</span></h3>
        <div class="op-bar"><div class="up" style="flex:${up}"><b>${up}%</b><span>A rise <em>calls</em></span></div><div class="dn" style="flex:${100 - up}"><b>${100 - up}%</b><span>A fall <em>puts</em></span></div></div></div>` : ''}</div>`);
    cone();
  }
  function cone() { if (opt && $('op-cone')) chart('options', 'op-cone', drawCone); }
  function drawCone(box) {
    const W = Math.round(box.clientWidth), H = 300, small = W < 460; if (W < 80) return;
    const { p, move: m } = opt, now = opt.days[0], end = opt.exp * 1000, D = Math.max(1, (end - now) / DAY);
    const back = Math.max(10, D * 1.7), hist = (window.KeynViews.prices() || []).filter(([t]) => t >= now - back * DAY && t < now + DAY).concat([[now, p]]);
    if (!fin(m)) return put(box, '<div class="pg-load">No prices for this day yet.</div>');
    const hi = p * (1 + m), lo = p * (1 - m), v = hist.map(x => x[1]), t0 = Math.min(hist[0][0], now - (hist.length > 1 ? 0 : back * DAY)), T = 16, B = H - 30, x1 = W - (small ? 82 : 104);
    let a = Math.min(lo, ...v), b = Math.max(hi, ...v); const pad = (b - a) * 0.08; a -= pad; b += pad;
    const X = t => 2 + (t - t0) / (end - t0) * (x1 - 2), Y = q => T + (b - q) / (b - a) * (B - T), N = 24, side = s => Array.from({ length: N + 1 }, (_, i) => `${f1(X(now + (end - now) * i / N))},${f1(Y(p * (1 + s * m * Math.sqrt(i / N))))}`);
    // the three prices on the right stay a line apart, however narrow the range
    const mark = [[hi, `+${pct(m, 1)}`, 'up'], [p, 'Now', ''], [lo, `−${pct(m, 1)}`, 'dn']], ys = mark.map(x => Y(x[0])), gap = 38; ys[0] = Math.max(T + 4, Math.min(ys[0], ys[1] - gap)); ys[2] = Math.min(B - 14, Math.max(ys[2], ys[1] + gap));
    const xs = [[X(t0), brief(hist[0][0]), 'start'], [X(now), 'Today', 'middle'], [x1, brief(end), 'middle']].filter(([x], i) => i || X(now) - x > 80).filter(([x], i, l) => i === l.length - 1 || x1 - x > 64 || !i);
    put(box, `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Traders expect the price to stay between ${money(lo)} and ${money(hi)} until ${day(end, full)}">
      <path class="op-fan" d="M${side(1).join('L')}L${side(-1).reverse().join('L')}Z"/><path class="op-edge" d="M${side(1).join('L')}"/><path class="op-edge" d="M${side(-1).join('L')}"/>
      <line class="kx-g z" x1="${f1(X(now))}" x2="${f1(X(now))}" y1="${T}" y2="${B}"/><line class="op-now" x1="${f1(X(now))}" x2="${f1(x1)}" y1="${f1(Y(p))}" y2="${f1(Y(p))}"/>
      <path class="kx-l main" d="M${hist.map(([t, q]) => `${f1(X(t))},${f1(Y(q))}`).join('L')}"/><circle class="kx-dot" cx="${f1(X(now))}" cy="${f1(Y(p))}" r="5"/>
      ${mark.map(([q, l, c], i) => `<text class="op-m ${c}" x="${x1 + 10}" y="${f1(ys[i] - 2)}"><tspan class="v">${px(q)}</tspan><tspan x="${x1 + 10}" dy="17">${l}</tspan></text>`).join('')}
      ${xs.map(([x, l, s]) => `<text class="kx-x" x="${f1(x)}" y="${H - 7}" style="text-anchor:${s}">${l}</text>`).join('')}</svg>`);
  }

  // ── Profit calculator ───────────────────────────────────────────────────
  // C: what was bought, the prices to look at, and the price and day being looked at. set: what the reader typed, kept
  const C = { type: 'call', k: null, paid: null, n: 1, lo: null, hi: null, at: null, i: 0, vol: null, set: {} };
  let over = null;   // the price under the pointer, while there is one
  const leg = (k = C.k, t = C.type) => (opt.by[k] || {})[t === 'put' ? 'p' : 'c'], strikes = () => opt.ks.filter(k => mid(leg(k)));
  const profit = (s, i) => (M.value(C.type, s, C.k, left(i), C.vol) - C.paid) * 100 * C.n;
  const nice = (v, st) => +(Math.round(v / st) * st).toFixed(4), stepOf = w => [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100].find(s => s >= w) || 250;
  // a different contract: start from what it costs now, and from the prices around it
  function contract() {
    const ks = strikes(); if (!ks.length) return false;
    if (!ks.includes(C.k)) C.k = ks.reduce((a, k) => Math.abs(k - (C.k ?? opt.p)) < Math.abs(a - (C.k ?? opt.p)) ? k : a);
    const now = mid(leg()), y = leg().impliedVolatility; C.paid = +now.toFixed(2);
    C.vol = M.swing(C.type, opt.p, C.k, left(0), now) || (y > 0.05 ? y : null) || opt.vol || 0.4;
    if (!C.set.range) {
      const w = Math.max(2.2 * (opt.move || 0.1), 0.06) * opt.p, st = stepOf(w / 12);
      C.lo = Math.max(0, nice(Math.min(opt.p - w, C.k - w * 0.3), st)); C.hi = nice(Math.max(opt.p + w, C.k + w * 0.3), st);
      C.at = nice(opt.p * (1 + (C.type === 'call' ? 1 : -1) * Math.max(opt.move || 0.05, 0.02)), stepOf((C.hi - C.lo) / 100));
    }
    return true;
  }
  function calc() {
    if (!strikes().length) C.type = C.type === 'call' ? 'put' : 'call';
    if (!contract()) return show('op-calc', false);
    const last = opt.days.length - 1; start(true);
    const f = (l, html, tip) => `<label class="op-f"><span${tip ? ` class="sk-dotted"${cx.tipAttr(tip)}` : ''}>${l}</span>${html}</label>`, box = (id, v, pre, o = '') => `<span class="op-num">${pre ? `<i>${pre}</i>` : ''}<input class="op-in" id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${v}"${o}></span>`;
    show('op-calc', true);
    put($('op-calc'), topline('Profit calculator') + `<div class="op-form">
        <div class="op-f"><span>I bought a</span><span class="kv-sw" role="group" aria-label="Call or put">${['call', 'put'].map(t => `<button type="button" data-type="${t}">${t === 'call' ? 'Call' : 'Put'}</button>`).join('')}</span></div>
        ${f('Strike', '<select class="op-in" id="op-k"></select>', 'The price the option lets you buy at (a call) or sell at (a put).')}${f('Expires', expiry('op-e'))}
        ${f('Price I paid', box('op-paid', '', '$'), 'As it is quoted, for one share. A contract covers 100 shares, so $2.50 costs $250.')}${f('Contracts', box('op-n', C.n, '', ' maxlength="5"'))}
        <div class="op-f op-rg"><span>Share prices to look at</span><span>${box('op-lo', '', '$', ' aria-label="Lowest share price"')}<em>to</em>${box('op-hi', '', '$', ' aria-label="Highest share price"')}</span></div></div>
      <div class="op-out"><div><div class="kf-r" id="op-say" aria-live="polite"></div><div class="kf-c" id="op-fig" tabindex="0" role="slider" aria-label="Share price"></div>
        <div class="op-day"><output id="op-pill"></output><input type="range" id="op-i" min="0" max="${last}" step="1" aria-label="Day"><div><span>Today</span><span>${name(last)}</span></div></div></div>
        <div><h3 class="kf-t">Profit by price and day</h3><table class="pg-heat op-map" id="op-map"></table></div></div>`);
    fields(); results();
  }
  function fields() {
    document.querySelectorAll('#op-calc [data-type]').forEach(b => { const on = b.dataset.type === C.type; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = !on && !opt.ks.some(k => mid(leg(k, b.dataset.type))); });
    put($('op-k'), strikes().map(k => `<option value="${k}">${px(k)}</option>`).join('')); $('op-k').value = C.k;
    $('op-paid').value = C.paid.toFixed(2); $('op-lo').value = C.lo; $('op-hi').value = C.hi; $('op-i').value = C.i;
    document.querySelectorAll('#op-calc [aria-invalid]').forEach(e => e.removeAttribute('aria-invalid'));
  }
  function results() { map(); chart('options', 'op-fig', b => { map(); graph(b); }); }
  function say() {
    const s = over ?? C.at, v = profit(s, C.i), cost = C.paid * 100 * C.n, last = C.i === opt.days.length - 1, e = M.even(C.type, C.k, left(C.i), C.vol, C.paid);
    const k = (l, val, c = '', d = '') => `<span class="kf-k"><span class="kf-n">${l}</span><b class="${c}">${val}</b>${d ? `<em class="${c}">${d}</em>` : ''}</span>`;
    put($('op-say'), k(`At ${money(s)} ${C.i ? 'on ' + name(C.i) : 'today'}`, gain(v), tone(v), cost > 0 ? K.spct(v / cost) : '') + k('You paid', gain(cost).replace('+', '')) + (e == null ? '' : k(last ? 'Breaks even at' : 'Breaks even that day at', money(e))));
    const i = $('op-i'), u = C.i / Math.max(1, +i.max); i.style.setProperty('--u', u); i.setAttribute('aria-valuetext', name(C.i));
    const pill = $('op-pill'); pill.textContent = last ? `${name(C.i)}, expires` : name(C.i); pill.style.left = `calc(${(u * 100).toFixed(2)}% + ${(9 - u * 18).toFixed(1)}px)`;
    const w = i.offsetWidth, half = pill.offsetWidth / 2, x = 9 + u * (w - 18); pill.style.setProperty('--dx', Math.round(Math.max(half - x, Math.min(0, w - half - x))) + 'px');
    const g = $('op-fig'); [['min', C.lo], ['max', C.hi], ['now', C.at]].forEach(([a, x2]) => g.setAttribute('aria-value' + a, x2)); g.setAttribute('aria-valuetext', `${money(C.at)}: ${gain(profit(C.at, C.i))}`);
    return { s, v, e };
  }
  // Profit up, share price across. The strong line is the day chosen, the dashed one the day it expires
  function graph(box) {
    const { s, v, e } = say(), W = Math.round(box.clientWidth), H = 320, small = W < 460; if (W < 80) return;
    const { lo, hi } = C, last = opt.days.length - 1, T = 22, B = H - 28, x1 = W - (small ? 48 : 58), N = 140, at = Array.from({ length: N + 1 }, (_, i) => lo + (hi - lo) * i / N), L = at.map(q => profit(q, C.i)), E = at.map(q => profit(q, last));
    let a = Math.min(0, ...L, ...E), b = Math.max(0, ...L, ...E); const pad = (b - a) * 0.07 || 1; a -= pad; b += pad;
    const X = q => 2 + (q - lo) / (hi - lo) * (x1 - 2), Y = q => T + (b - q) / (b - a) * (B - T), z = Y(0), d = l => 'M' + l.map((q, i) => `${f1(X(at[i]))},${f1(Y(q))}`).join('L'), area = `${d(L)}L${f1(x1)},${f1(z)}L2,${f1(z)}Z`, on = q => q > lo && q < hi;
    const xt = K.ticks(lo, hi, small ? 3 : 6).filter(q => X(q) > 16 && X(q) < x1 - 8), pill = px(s), pw = pill.length * 7.4 + 16, sx = Math.max(2, Math.min(x1, X(s))), px0 = Math.max(0, Math.min(x1 - pw, sx - pw / 2));
    const flag = (q, l, y, c) => { const x = X(q), w = l.length * 6.6 + 8, r = x + w > x1; return `<text class="op-fl ${c}" x="${f1(r ? x - 7 : x + 7)}" y="${f1(y)}" style="text-anchor:${r ? 'end' : 'start'}">${l}</text>`; };
    put(box, `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><clipPath id="op-a"><rect x="0" y="0" width="${W}" height="${f1(z)}"/></clipPath><clipPath id="op-b"><rect x="0" y="${f1(z)}" width="${W}" height="${H}"/></clipPath></defs>
      ${K.ticks(a, b, 4).filter(q => q && Y(q) > T - 4 && Y(q) < B - 2).map(q => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(q))}" y2="${f1(Y(q))}"/><text class="kx-y" x="${x1 + 8}" y="${f1(Y(q) + 4)}">${K.money(q)}</text>`).join('')}
      <path class="op-up" clip-path="url(#op-a)" d="${area}"/><path class="op-dn" clip-path="url(#op-b)" d="${area}"/>
      <line class="kx-g z" x1="0" x2="${x1}" y1="${f1(z)}" y2="${f1(z)}"/><text class="kx-y" x="${x1 + 8}" y="${f1(z + 4)}">$0</text>
      ${on(opt.p) ? `<line class="op-now" x1="${f1(X(opt.p))}" x2="${f1(X(opt.p))}" y1="${T - 12}" y2="${B}"/>${flag(opt.p, `Now ${px(opt.p)}`, T - 5, '')}` : ''}
      ${C.i < last ? `<path class="op-end" d="${d(E)}"/>` : ''}<path class="op-l up" clip-path="url(#op-a)" d="${d(L)}"/><path class="op-l dn" clip-path="url(#op-b)" d="${d(L)}"/>
      ${e != null && on(e) ? `<circle class="op-e" cx="${f1(X(e))}" cy="${f1(z)}" r="4.5"/>` : ''}
      ${xt.filter(q => Math.abs(X(q) - (px0 + pw / 2)) > pw / 2 + 22).map(q => `<text class="kx-x" x="${f1(X(q))}" y="${H - 7}">${px(q)}</text>`).join('')}
      <line class="kx-cross on" x1="${f1(sx)}" x2="${f1(sx)}" y1="${T}" y2="${B}"/><circle class="op-pt ${tone(v)}" cx="${f1(sx)}" cy="${f1(Y(v))}" r="6.5"/>
      <rect class="op-pr" x="${f1(px0)}" y="${H - 23}" width="${f1(pw)}" height="23" rx="7"/><text class="op-pt-l" x="${f1(px0 + pw / 2)}" y="${H - 7}">${pill}</text></svg>
      ${C.i < last ? `<div class="op-key"><span><i class="${tone(v) || 'up'}"></i>${name(C.i)}</span><span><i class="e"></i>When it expires</span></div>` : '<div class="op-key"></div>'}`);
    near();
  }
  function grid() {
    const last = opt.days.length - 1, n = Math.min(innerWidth < 640 ? 4 : 5, last + 1), cs = [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * last / (n - 1))))];
    return [K.ticks(C.lo, C.hi, 9).filter(q => q > 0).map(q => +q.toFixed(4)).reverse(), cs];
  }
  const close = (l, q) => l.reduce((a, x) => Math.abs(x - q) < Math.abs(a - q) ? x : a, l[0]);
  // start on a price and a day that are in the table too
  function start(days) { const [rs, cs] = grid(); if (rs.length) C.at = close(rs, C.at); if (days) C.i = cs[Math.floor(cs.length / 2)]; }
  function map() {
    const last = opt.days.length - 1, [rs, cs] = grid();
    const v = rs.map(q => cs.map(i => profit(q, i))), top = Math.max(1, ...v.flat()), low = Math.max(1, C.paid * 100 * C.n);
    put($('op-map'), `<thead><tr><th></th>${cs.map(i => `<th>${i ? brief(opt.days[i]) : 'Today'}</th>`).join('')}</tr></thead><tbody>${rs.map((q, r) => `<tr><th>${px(q)}</th>${cs.map((i, c) => `<td class="${v[r][c] >= 0 ? 'up' : 'dn'}" style="--a:${(0.06 + 0.5 * Math.min(1, Math.abs(v[r][c]) / (v[r][c] >= 0 ? top : low))).toFixed(2)}" data-at="${q}" data-i="${i}">${gain(v[r][c])}</td>`).join('')}</tr>`).join('')}</tbody>`);
  }
  // the same price and day in the table, when it has them
  function near() {
    const t = $('op-map').querySelector(`[data-at="${over ?? C.at}"][data-i="${C.i}"]`), was = $('op-map').querySelector('.cur');
    if (was !== t) { if (was) was.classList.remove('cur'); if (t) t.classList.add('cur'); }
  }
  const redraw = () => { const b = $('op-fig'); if (b && b.offsetParent) graph(b); };

  // ── Every contract ──────────────────────────────────────────────────────
  function chain() {
    const { by, p } = opt, total = opt.ks.length, at = opt.ks.findIndex(k => k >= p); let ks = opt.ks, marked = false;
    if (!all && total > 20) { const a = Math.max(0, Math.min(total - 20, (at < 0 ? total : at) - 10)); ks = ks.slice(a, a + 20); }
    const two = v => fin(v) ? v.toFixed(2) : NA, iv = x => x && x.impliedVolatility > 0.005 ? pct(x.impliedVolatility) : NA, quoted = x => x && (x.bid > 0 || x.ask > 0);   // outside trading hours there are no quotes
    const side = (x, itm, k, t) => { const go = mid(x) ? ` data-k="${k}" data-t="${t}"` : '', td = (h, c = '') => `<td class="${itm ? 'itm ' : ''}${c}"${go}>${h}</td>`; return [td(go ? `<button type="button">${two(x.lastPrice)}</button>` : NA), td(quoted(x) ? two(x.bid) : NA, 'pg-om'), td(quoted(x) ? two(x.ask) : NA, 'pg-om'), td(num(x && x.volume), 'pg-om'), td(num(x && x.openInterest)), td(iv(x))]; };
    const H = ['Last', 'Bid', 'Ask', 'Volume', 'Open', 'IV'], th = (l, i) => `<th class="${i > 0 && i < 4 ? 'pg-om' : ''}">${l}</th>`;
    show('op-chain', true);
    put($('op-chain'), `<div class="pg-obar"><h2 class="sk-card-title"><span class="sk-dotted" tabindex="0"${cx.tipAttr('Click a price to put it in the calculator. Shaded options are already worth something if used today. Prices are up to 15 minutes old.')}>Option chain</span></h2><label class="op-by">Expires ${expiry()}</label></div>
      <div class="sk-table-wrap"><table class="pg-chain"><thead>${[6, 3].map(n => `<tr class="g g${n}"><th colspan="${n}">Calls</th><th></th><th colspan="${n}">Puts</th></tr>`).join('')}<tr>${H.map(th).reverse().join('')}<th class="k">Strike</th>${H.map(th).join('')}</tr></thead><tbody>
      ${ks.map(k => { const line = !marked && k >= p, x = by[k]; if (line) marked = true; return (line ? `<tr class="now"><td colspan="3" class="pg-om"></td><td colspan="3"></td><td class="k"><span>${money(p)}</span></td><td colspan="3"></td><td colspan="3" class="pg-om"></td></tr>` : '') + `<tr>${side(x.c, k < p, k, 'call').reverse().join('')}<td class="k">${k % 1 ? k.toFixed(2) : k}</td>${side(x.p, k > p, k, 'put').join('')}</tr>`; }).join('')}</tbody></table></div>
      ${total > 20 ? `<button type="button" class="sk-read-more" id="op-all">${all ? 'Show fewer strikes' : `Show all ${total} strikes`}</button>` : ''}`);
  }

  // ── What the reader does ────────────────────────────────────────────────
  const pane = $('pg-options').parentNode, val = e => { const v = parseFloat(e.value.replace(/[$,\s]/g, '')); return isFinite(v) && v >= 0 ? v : null; };
  const bad = (e, on) => { if (on) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid'); return on; };
  const buy = (type, k) => { C.type = type; C.k = k; contract(); if (!C.set.range) start(); fields(); results(); };
  pane.addEventListener('change', e => {
    const t = e.target; if (!opt) return;
    if (t.classList.contains('op-exp')) pick(+t.value); else if (t.id === 'op-k') buy(C.type, +t.value);
  });
  pane.addEventListener('input', e => {
    const t = e.target, v = t.id && t.type === 'text' ? val(t) : null; if (!opt) return;
    if (t.id === 'op-i') { C.i = +t.value; redraw(); }
    else if (t.id === 'op-paid') { if (!bad(t, v == null)) { C.paid = v; results(); } }
    else if (t.id === 'op-n') { if (!bad(t, !(v >= 1) || v % 1 !== 0)) { C.n = v; results(); } }
    else if (t.id === 'op-lo' || t.id === 'op-hi') {
      const a = val($('op-lo')), b = val($('op-hi')), no = a == null || b == null || !(b > a) || b > opt.p * 100; bad($('op-lo'), no); bad($('op-hi'), no);
      if (!no) { C.set.range = true; C.lo = a; C.hi = b; C.at = Math.max(a, Math.min(b, C.at)); results(); }
    }
  });
  pane.addEventListener('focusin', e => { if (e.target.matches('.op-num input')) e.target.select(); });
  pane.addEventListener('click', e => {
    const t = e.target; if (!opt) return;
    const ty = t.closest('[data-type]'), cell = t.closest('.op-map [data-at]'), c = t.closest('.pg-chain [data-k]');
    if (ty) { if (ty.dataset.type !== C.type) buy(ty.dataset.type, C.k); }
    else if (cell) { C.at = +cell.dataset.at; C.i = +cell.dataset.i; $('op-i').value = C.i; redraw(); }
    else if (c) { buy(c.dataset.t, +c.dataset.k); const bar = $('sk-nav').offsetHeight + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kh-h')) || 0); scrollTo({ top: $('op-calc').getBoundingClientRect().top + scrollY - bar - 24, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    else if (t.id === 'op-all') { all = !all; chain(); }
  });
  // on the chart: pointing looks at a price, a click or a tap keeps it, the arrow keys move it
  const priceAt = (fig, e) => { const r = fig.getBoundingClientRect(), w = r.width - (r.width < 460 ? 48 : 58), u = (e.clientX - r.left - 2) / (w - 2), st = stepOf((C.hi - C.lo) / 100); return u < -0.02 || u > 1.02 || e.clientY > r.top + 322 ? null : Math.max(C.lo, Math.min(C.hi, nice(C.lo + u * (C.hi - C.lo), st))); };
  pane.addEventListener('pointermove', e => { const f = e.target.closest('#op-fig'), v = f ? priceAt(f, e) : null; if (f && e.pointerType !== 'mouse') { if (v != null) { C.at = v; redraw(); } } else if (v !== over) { over = v; if (opt) redraw(); } });
  pane.addEventListener('pointerleave', () => { if (over != null) { over = null; redraw(); } });
  pane.addEventListener('pointerdown', e => { const f = e.target.closest('#op-fig'), v = f && priceAt(f, e); if (v != null && f) { C.at = v; redraw(); } });
  pane.addEventListener('keydown', e => {
    if (e.target.id !== 'op-fig') return; const st = stepOf((C.hi - C.lo) / 100) * (e.shiftKey ? 10 : 1), d = { ArrowRight: st, ArrowUp: st, ArrowLeft: -st, ArrowDown: -st }[e.key];
    if (d) { e.preventDefault(); C.at = Math.max(C.lo, Math.min(C.hi, nice(C.at + d, stepOf((C.hi - C.lo) / 100)))); redraw(); }
  });

  function options() {
    const on = !!(state.S.extras && state.S.extras.put_call); show('pg-options', on);
    if (on && opt) move();
  }
  add([options], { options: load });
})();
