/**
 * Stock page: Options, six pages of window.KeynPages (stock-pages.js) that look at one expiry day together.
 *
 *   options      #pg-options  how far the price could move, what people bet on, and a way into the finder
 *   chain        #op-chain    every contract; a click on a price adds it to a strategy   (stock-options-pages.js)
 *   strategies   #op-build    the ready-made strategies, and the builder                 (stock-options-build.js)
 *   finder       #op-find     which strategy pays best for the price you expect          (stock-options-pages.js)
 *   volatility   #op-vol      how much movement options are priced for                   (stock-options-pages.js)
 *   activity     #op-act      where the trading is, by price and day                     (stock-options-pages.js)
 *
 * This file loads the data, draws the bar above the pages (#op-bar: the pages and the expiry days) and the first page.
 * Contracts come from /api/options (Yahoo, up to 15 minutes old), one day at a time; /api/options/all has every day,
 * and only the pages that compare days ask for it. The split of bets is S.extras.put_call.
 */
(function () {
  'use strict';
  const { $, chart, tipFor, put, show, pct, fin, priceNow, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, M = window.KeynOptions, { topline } = window.KeynViews.parts, NA = '–', DAY = 864e5, CLOSE = 21 * 36e5, f1 = v => v.toFixed(1);
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), money = v => cx.money(v), px = v => money(v).replace(/\.00$/, '');
  const day = (ms, o = { month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }), full = { month: 'short', day: 'numeric', year: 'numeric' };
  const mid = x => !x ? null : x.bid > 0 && x.ask > 0 ? (x.bid + x.ask) / 2 : x.lastPrice > 0 ? x.lastPrice : null;
  const quoted = x => !!x && (x.bid > 0 || x.ask > 0);   // outside trading hours there may be no quotes
  // a sum in whole dollars, shortened from 100,000 up; gain: the same with its sign
  const cash = v => { const a = Math.abs(v); return a === Infinity ? 'Unlimited' : a >= 99999.5 ? K.money(a) : '$' + Math.round(a).toLocaleString('en-US'); };
  const gain = v => (Math.round(Math.abs(v)) === 0 ? '' : v > 0 ? '+' : '−') + cash(v);
  const tone = v => Math.round(v) === 0 ? '' : v > 0 ? 'up' : 'dn';

  // ── One expiry day ──────────────────────────────────────────────────────
  // by: { strike: { c, p } }, ks: strikes, p: share price, s0: the one its options point to, t: years left, move: expected move, vol: the swing it is priced for.
  // strikes, price, buy and sell are what options-strategies.js asks of it
  const today = () => { const t = {}; new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).forEach(x => { t[x.type] = +x.value; }); return Date.UTC(t.year, t.month - 1, t.day); };
  function read({ o, quote }) {
    const by = {}, p = priceNow() || quote.regularMarketPrice, exp = o.expirationDate; if (!(p > 0)) throw new Error('no price');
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

  // ── Loading: the first answer lists the expiries, then the one about a month away opens ──
  let opt = null, req = null, want = 0, allReq = null, view = 'options', expiries = [];
  const got = {}, VIEWS = {}, HOST = { options: 'pg-options', chain: 'op-chain', strategies: 'op-build', finder: 'op-find', volatility: 'op-vol', activity: 'op-act' };
  const url = (path, d) => `/api/options${path}?symbol=${encodeURIComponent(cx.SYM)}${d ? '&date=' + d : ''}`, open = e => e * 1000 + CLOSE > Date.now();
  const fetchDay = d => got[d] ? Promise.resolve(got[d]) : cx.getJSON(url('', d)).then(j => {
    const r = j && j.optionChain && j.optionChain.result && j.optionChain.result[0], o = r && r.options && r.options[0];
    if (!o || !((o.calls || []).length + (o.puts || []).length)) throw new Error('empty');
    if (!expiries.length) expiries = (r.expirationDates || [o.expirationDate]).filter(open);
    return got[o.expirationDate] = { o, quote: r.quote || {} };
  });
  // every expiry day, nearest first
  const all = () => allReq = allReq || cx.getJSON(url('/all')).then(j => {
    const row = r => Object.fromEntries(j.fields.map((f, i) => [f, r[i]]));
    const days = j.days.filter(d => open(d.exp)).map(d => { const x = { o: { expirationDate: d.exp, calls: d.calls.map(row), puts: d.puts.map(row) }, quote: j.quote || {} }; got[d.exp] = got[d.exp] || x; return read(x); });
    if (!days.length) throw new Error('empty'); return days;
  }).catch(e => { allReq = null; throw e; });
  const GONE = '<div class="pg-load">Options aren’t available right now.</div>', WAIT = '<div class="pg-load">Loading…</div>';
  function load(v) {
    view = v; bar(); window.KeynViews.loadPrices();
    if (opt) return render();
    put($(HOST[v]), WAIT);
    if (!req) req = fetchDay(0).then(first => {
      const d = expiries.reduce((a, e) => Math.abs(e * 1000 - Date.now() - 30 * DAY) < Math.abs(a * 1000 - Date.now() - 30 * DAY) ? e : a, expiries[0] || first.o.expirationDate);
      want = d; return fetchDay(d).catch(() => first);
    }).then(use).catch(() => { req = null; put($(HOST[view]), GONE); });
  }
  function pick(d) {
    if (d === want) return Promise.resolve(); want = d; bar(); const host = $(HOST[view]); host.classList.add('busy');
    return fetchDay(d).then(r => { if (want === d) use(r); }).catch(() => { if (want === d) { want = opt.exp; bar(); } }).then(() => host.classList.remove('busy'));
  }
  const heard = [];   // told when another day opens
  function use(r) { opt = read(r); want = opt.exp; heard.forEach(f => f()); bar(); render(); }
  function render() { if (opt) try { VIEWS[view](); } catch (e) { console.error('[stock-options]', view, e); put($(HOST[view]), GONE); } }   // one page's bad data must not take down the others

  // ── The bar above the pages ─────────────────────────────────────────────
  const PAGES = [['options', 'Overview'], ['chain', 'Chain'], ['strategies', 'Strategy builder'], ['finder', 'Strategy finder'], ['volatility', 'Volatility'], ['activity', 'Activity']];
  function bar() {
    put($('op-nav'), PAGES.map(([p, l]) => `<a href="#${p}" data-goto="${p}"${p === view ? ' class="on" aria-current="page"' : ''}>${l}</a>`).join(''));
    const box = $('op-days'), days = opt && !expiries.includes(opt.exp) ? [...expiries, opt.exp].sort((a, b) => a - b) : expiries, now = today(), yr = new Date(now).getUTCFullYear(); box.hidden = view === 'activity' || !days.length;
    const was = box._h; put(box, days.map(d => { const n = Math.max(0, Math.round((d * 1000 - now) / DAY)), t = new Date(d * 1000), y = t.getUTCFullYear(); return `<button type="button" data-exp="${d}" aria-pressed="${d === want}"${d === want ? ' class="on"' : ''}><b>${day(d * 1000)}${y > yr + 1 || (y > yr && n > 200) ? ' ’' + String(y).slice(2) : ''}</b><span>${n === 0 ? 'Today' : n === 1 ? '1 day' : n < 100 ? n + ' days' : Math.round(n / 30.4) + ' months'}</span></button>`; }).join(''));
    const on = box.querySelector('.on'); if (on && was !== box._h) { const l = on.offsetLeft - box.offsetLeft; if (l < box.scrollLeft + 30 || l + on.offsetWidth > box.scrollLeft + box.clientWidth - 30) box.scrollLeft = l - box.clientWidth / 2 + on.offsetWidth / 2; }
    const nav = $('op-nav'), cur = nav.querySelector('.on'); if (cur && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - 40;
  }
  $('op-days').addEventListener('click', e => { const b = e.target.closest('[data-exp]'); if (b) pick(+b.dataset.exp); });

  // ── Overview: how far could it move? ────────────────────────────────────
  const LOOKS = { up: 'A rise', flat: 'Little movement', down: 'A fall', move: 'A big move' };
  const ICON = { up: 'M3 17 10 10l4 4 7-8M15 6h6v6', down: 'M3 7l7 7 4-4 7 8M15 18h6v-6', flat: 'M3 12h18M17 8l4 4-4 4', move: 'M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5' }, icon = k => `<svg class="op-ic ${k}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;
  VIEWS.options = function () {
    const m = opt.move, pc = state.S.extras && state.S.extras.put_call, c = pc && pc.call_oi, q = pc && pc.put_oi, bets = c > 0 && q > 0, up = bets ? Math.round(c / (c + q) * 100) : 0;
    put($('pg-options'), topline('How far could it move?', fin(m) ? `±${pct(m, m < 0.1 ? 1 : 0)}` : '', '', `By ${day(opt.exp * 1000, full)}`) + `<div class="op-two${bets ? '' : ' n1'}">
      <div><h3 class="kf-t"><span class="sk-dotted" tabindex="0"${cx.tipAttr('Worked out from what traders pay for options. The price ends up inside the range a little more often than not.')}>The range traders expect</span></h3><div class="kf-c" id="op-cone"></div></div>
      ${bets ? `<div class="op-bets"><h3 class="kf-t"><span class="sk-dotted" tabindex="0"${cx.tipAttr('Open options over the next six expiry days. A call gains when the price rises, a put when it falls. Some are bought as insurance.')}>What people bet on</span></h3>
        <div class="op-bar"><div class="up" style="flex:${up}"><b>${up}%</b><span>A rise <em>calls</em></span></div><div class="dn" style="flex:${100 - up}"><b>${100 - up}%</b><span>A fall <em>puts</em></span></div></div></div>` : ''}</div>
      <div class="op-ask"><h3 class="kf-t">What do you expect?</h3><div>${['up', 'flat', 'down', 'move'].map(k => `<button type="button" data-expect="${k}">${icon(k)}<b>${LOOKS[k]}</b><span>${{ up: 'Strategies that gain when it rises', flat: 'Strategies that pay when it stays put', down: 'Strategies that gain when it falls', move: 'Strategies that pay either way' }[k]}</span></button>`).join('')}</div></div>`);
    cone();
  };
  function cone() { if (opt && $('op-cone')) chart('options', 'op-cone', b => drawCone(b)); }
  // The price so far, then where it could go: the shade is strongest where the price is most likely to be, the two lines
  // are the range in the title, and past them it fades out
  // aim (the strategy finder): { lo, hi, scale } the prices the reader expects on the last day, drawn as a wedge with
  // handles; drag(which, price) is told where they are pulled
  const shown = {};   // the expiry last drawn in each box: a new one opens like a fan
  function drawCone(box, aim) {
    const W = Math.round(box.clientWidth), H = aim ? 320 : 300, id = box.id, small = W < 460; if (W < 80) return;
    const { p, move: m } = opt, now = opt.days[0], end = opt.exp * 1000, D = Math.max(1, (end - now) / DAY), back = Math.max(aim ? 8 : 12, D * (aim ? 0.75 : 1.7));   // the finder is about what comes: less of the past
    if (!fin(m)) return put(box, '<div class="pg-load">No prices for this day yet.</div>');
    // the last close stands at today, so a weekend leaves no flat piece; a long history is thinned to what the width can show
    let h = (window.KeynViews.prices() || []).filter(([t]) => t >= now - back * DAY && t < now + DAY); const n = Math.ceil(h.length / (small ? 60 : 130)); h = h.filter((_, i) => (h.length - 1 - i) % n === 0);
    const gap = h.length ? now - h[h.length - 1][0] : 0; h = h.map(([t, q], i) => [t + gap, i === h.length - 1 ? p : q, t]); if (!h.length) h = [[now, p, now]];
    const t0 = h.length > 1 ? h[0][0] : now - back * DAY * 0.2, hi = p * (1 + m), lo = p * (1 - m), v = h.map(x => x[1]), T = 8, B = H - 30, x1 = W - (small ? 84 : 108), OUT = 1.45;
    let a = Math.min(p * (1 - m * OUT), ...v), b = Math.max(p * (1 + m * OUT), ...v); if (aim) { a = Math.min(a, aim.lo); b = Math.max(b, aim.hi); } const pad = (b - a) * 0.03; a = Math.max(0, a - pad); b += pad;
    if (aim) { if (aim.scale) [a, b] = aim.scale; else aim.last = [a, b]; }   // the scale stands still while a handle is pulled
    const X = t => 1 + (t - t0) / (end - t0) * (x1 - 1), Y = q => T + (b - q) / (b - a) * (B - T), xn = X(now), N = 40;
    const side = s => Array.from({ length: N + 1 }, (_, i) => { const u = (i / N) ** 2; return `${f1(xn + (x1 - xn) * u)},${f1(Y(p * (1 + s * m * i / N)))}`; });   // widens with the square root of time
    const fan = s => `M${side(s).join('L')}L${side(-s).reverse().join('L')}Z`, layers = Array.from({ length: 36 }, (_, i) => OUT * (1 - i / 36));   // thin sheets, one on the other: together a smooth shade
    const pts = h.map(([t, q]) => [X(t), Y(q)]), line = xn / h.length > 10 ? K.curve(pts) : 'M' + pts.map(q => q.map(f1).join()).join('L'), tag = small ? 60 : 72;
    // the three prices on the right stay a line apart, however narrow the range
    const top = aim ? aim.hi : hi, low = aim ? aim.lo : lo, tw = Math.max(tag, px(p).length * 8.2 + 18), R = [[Y(top), 17, 'up', top], [Y(p), 13, 'p', p], [Y(low), 17, 'dn', low]].sort((x, y) => x[0] - y[0]);
    for (let i = 0; i < 3; i++) R[i][0] = Math.max(R[i][0], i ? R[i - 1][0] + R[i - 1][1] + R[i][1] + 5 : T + 14);
    for (let i = 2; i >= 0; i--) R[i][0] = Math.min(R[i][0], i < 2 ? R[i + 1][0] - R[i + 1][1] - R[i][1] - 5 : B - 10);
    const word = ([y, , c, q]) => c === 'p' ? `<rect class="op-tag" x="${x1 + 8}" y="${f1(y - 13)}" width="${tw}" height="26" rx="8"/><text class="op-tag-t" x="${x1 + 8 + tw / 2}" y="${f1(y + 5)}">${px(p)}</text>`
      : `<text class="op-m ${aim ? (q > p ? 'up' : 'dn') : c}" x="${x1 + 14}" y="${f1(y - 1)}"><tspan class="v">${px(q)}</tspan><tspan x="${x1 + 14}" dy="17">${K.spct(q / p - 1, 1)}</tspan></text>`;
    const side0 = !aim ? '' : aim.lo >= p ? 'up' : aim.hi <= p ? 'dn' : '';
    // dates under it: the first of a month (or a few), as long as they keep clear of today and the last day
    const far1 = opt.far, brief = ms => day(ms, opt.far ? { month: 'short', year: 'numeric' } : undefined), xs = [[xn, 'Today', 'cur'], [x1, brief(end), 'cur']], months = (end - t0) / DAY / 30.4 / (small ? 4 : 9), every = [1, 2, 3, 4, 6].find(k => k >= months) || 12, d = new Date(t0), w = far1 ? 66 : 50;
    for (let k = 1; k < 200; k++) { const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1); if (t >= end) break; if (new Date(t).getUTCMonth() % every) continue; const x = X(t); if (x > w / 2 && xs.every(([z]) => Math.abs(z - x) > w)) xs.push([x, day(t, far1 ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' }), '']); }
    if (xs.length < 3 && h.length > 1 && xn > 110) xs.push([1, brief(h[0][2]), 'first']);
    const html = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Traders expect the price to stay between ${money(lo)} and ${money(hi)} until ${day(end, full)}">
      <defs><linearGradient id="${id}-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="op-g0"/><stop offset="1" class="op-g1"/></linearGradient><clipPath id="${id}-c"><rect class="op-open" x="${f1(xn)}" y="0" width="${f1(x1 - xn + 8)}" height="${H}"/></clipPath></defs>
      ${K.ticks(a, b, 4).filter(q => Y(q) > T + 4 && Y(q) < B - 6).map(q => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(q))}" y2="${f1(Y(q))}"/>`).join('')}<line class="kx-g z" x1="0" x2="${x1}" y1="${B}" y2="${B}"/>
      ${h.length > 1 ? `<path fill="url(#${id}-g)" d="${line}L${f1(xn)},${B}L${f1(X(h[0][0]))},${B}Z"/>` : ''}
      <g clip-path="url(#${id}-c)">${layers.map(s => `<path class="op-fan${s > 1 ? ' out' : ''}" d="${fan(s)}"/>`).join('')}<path class="op-edge" d="M${side(1).join('L')}"/><path class="op-edge" d="M${side(-1).join('L')}"/><line class="op-mid" x1="${f1(xn)}" x2="${x1}" y1="${f1(Y(p))}" y2="${f1(Y(p))}"/>${aim ? '' : `<circle class="op-tip" cx="${x1}" cy="${f1(Y(hi))}" r="4"/><circle class="op-tip" cx="${x1}" cy="${f1(Y(lo))}" r="4"/>`}</g>
      <line class="op-today" x1="${f1(xn)}" x2="${f1(xn)}" y1="${T}" y2="${B}"/><path class="op-line" d="${line}"/><circle class="op-halo" cx="${f1(xn)}" cy="${f1(Y(p))}" r="11"/><circle class="op-dot" cx="${f1(xn)}" cy="${f1(Y(p))}" r="5.5"/>
      ${aim ? `<path class="op-aim ${side0}" d="M${f1(xn)},${f1(Y(p))}L${x1},${f1(Y(aim.hi))}L${x1},${f1(Y(aim.lo))}Z"/><rect class="op-aim-e ${side0}" x="${x1 - 3}" y="${f1(Y(aim.hi))}" width="6" height="${f1(Math.max(1, Y(aim.lo) - Y(aim.hi)))}" rx="3"/>` : ''}${R.map(word).join('')}
      ${xs.map(([x, l, c]) => `<text class="kx-x ${c}" x="${f1(x)}" y="${H - 7}"${c === 'first' ? ' style="text-anchor:start"' : ''}>${l}</text>`).join('')}
      <g class="op-hov" hidden><line class="kx-cross on" y1="${T}" y2="${B}"/><circle class="op-dot" r="5"/><circle class="op-dot" r="5"/></g>
      ${aim ? `<rect class="op-pull" data-pull="both" x="${x1 - 14}" y="${f1(Y(aim.hi))}" width="28" height="${f1(Math.max(1, Y(aim.lo) - Y(aim.hi)))}"/>` + [['hi', aim.hi], ['lo', aim.lo]].map(([w2, q]) => `<g class="op-pull ${side0}" data-pull="${w2}"><circle class="hit" cx="${x1}" cy="${f1(Y(q))}" r="18"/><circle class="op-h" cx="${x1}" cy="${f1(Y(q))}" r="8"/></g>`).join('') : ''}</svg>`;
    const same = box._h === html; put(box, html); if (same) return;
    const svg = box.firstChild; if (shown[id] !== opt.exp) { shown[id] = opt.exp; svg.classList.add('go'); }
    if (aim) box._price = y => Math.max(a, b - (y - box.getBoundingClientRect().top - T) / (B - T) * (b - a));
    // pointing at the past shows the price that day, at the future the range by then
    const g = svg.querySelector('.op-hov'), [c, d1, d2] = g.children, tip = tipFor(box, W), set = (e, x, y) => { e.setAttribute('cx', x); e.setAttribute('cy', y); }, clear = () => { g.setAttribute('hidden', ''); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = e => {
      const mx = e.clientX - svg.getBoundingClientRect().left; if (mx < 0 || mx > x1 + 4 || (aim && (aim.scale || mx > x1 - 14))) return clear();
      let x, y, y2, text;
      if (mx <= xn) { const r = h.reduce((q, z) => Math.abs(X(z[0]) - mx) < Math.abs(X(q[0]) - mx) ? z : q); x = X(r[0]); y = y2 = Y(r[1]); text = `<b>${money(r[1])}</b><small>${day(r[2], full)}</small>`; }
      else { const t = Math.min(end, now + Math.max(1, Math.round((now + (mx - xn) / (x1 - xn) * (end - now) - now) / DAY)) * DAY), w2 = m * Math.sqrt((t - now) / (end - now)); x = X(t); y = Y(p * (1 + w2)); y2 = Y(p * (1 - w2)); text = `<b>${px(p * (1 - w2))} to ${px(p * (1 + w2))}</b><small>Expected by ${day(t, full)}</small>`; }
      g.removeAttribute('hidden'); c.setAttribute('x1', x); c.setAttribute('x2', x); set(d1, x, y); set(d2, x, y2); tip.show(x < W / 2 ? x + 14 : x - 14, Math.max(0, Math.min(B - 60, y - 62)), text);
    };
    svg.onpointerleave = svg.onpointercancel = clear;
  }


  // ── A strategy's payoff on the last day, in small ──
  function spark(legs, { W = 220, H = 96, aim } = {}) {
    const S = window.KeynStrategies, { p } = opt, ks = legs.filter(l => l.k != null).map(l => l.k), w = Math.max((opt.move || 0.1) * p * 1.7, ...ks.map(k => Math.abs(k - p) * 1.35)), lo = Math.max(0, p - w), hi = p + w;
    const xs = [...new Set([lo, hi, ...ks, ...S.evens(legs)])].filter(x => x >= lo && x <= hi).sort((a, b) => a - b), v = xs.map(x => { const y = S.payoff(legs, x); return Math.abs(y) < 1e-7 ? 0 : y; });
    const b = Math.max(...v, 0), a = Math.min(...v, 0), pad = (b - a) * 0.12 || 1, X = x => (x - lo) / (hi - lo) * W, Y = y => (b + pad - y) / (b - a + 2 * pad) * H, z = f1(Y(0));
    const area = f => `M0,${z}L${xs.map((x, i) => `${f1(X(x))},${f1(Y(f(v[i], 0)))}`).join('L')}L${W},${z}Z`, line = up => xs.slice(1).map((x, i) => (up ? v[i] >= 0 && v[i + 1] >= 0 && v[i] + v[i + 1] > 0 : v[i] <= 0 && v[i + 1] <= 0) ? `M${f1(X(xs[i]))},${f1(Y(v[i]))}L${f1(X(x))},${f1(Y(v[i + 1]))}` : '').join('');
    return `<svg class="op-sp" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${aim ? `<rect class="aim" x="${f1(X(Math.max(lo, aim.lo)))}" width="${f1(Math.max(2, X(Math.min(hi, aim.hi)) - X(Math.max(lo, aim.lo))))}" y="0" height="${H}"/>` : ''}<path class="op-up" d="${area(Math.max)}"/><path class="op-dn" d="${area(Math.min)}"/><line class="z" x1="0" x2="${W}" y1="${z}" y2="${z}"/><line class="now" x1="${f1(X(p))}" x2="${f1(X(p))}" y1="0" y2="${H}"/><path class="op-l up" d="${line(true)}"/><path class="op-l dn" d="${line(false)}"/></svg>`;
  }
  // the contracts of a strategy, as small tags
  const tags = legs => legs.map(l => `<span class="op-lg ${l.side > 0 ? 'b' : 's'}">${l.side > 0 ? 'Buy' : 'Sell'} ${l.type === 'stock' ? l.n * 100 + ' shares' : `${l.n > 1 ? l.n + ' × ' : ''}${px(l.k)} ${l.type}`}</span>`).join('');

  window.KeynOpt = {
    $, K, M, S: window.KeynStrategies, cx, chart, tipFor, put, show, pct, fin, state, topline, NA, DAY, f1, money, px, day, full, mid, quoted, cash, gain, tone, LOOKS, icon, GONE, WAIT,
    get opt() { return opt; }, get view() { return view; }, VIEWS, HOST, heard, pick, all, render, drawCone, spark, tags,
    word: ms => day(ms, opt.far ? { month: 'short', year: 'numeric' } : undefined),   // a day on charts and in tables
    brief: c => c.far ? `${day(c.exp * 1000, { month: 'short' })} ’${String(new Date(c.exp * 1000).getUTCFullYear()).slice(2)}` : day(c.exp * 1000),   // an expiry day in little room
    go(p) { const a = $('op-nav').querySelector(`[data-goto="${p}"]`); if (a) a.click(); },
    // the ticks of a switch: [[value, words], ...]
    sw: (name, list, on, label) => `<span class="kv-sw" role="group" aria-label="${label}">${list.map(([v, l]) => `<button type="button" data-${name}="${v}"${String(v) === String(on) ? ' class="on"' : ''} aria-pressed="${String(v) === String(on)}">${l}</button>`).join('')}</span>`,
  };

  function options() {
    const on = !!(state.S.extras && state.S.extras.put_call); Object.values(HOST).forEach(id => show(id, on));
    if (on && opt && view === 'options' && !$('pg-options').parentNode.hidden) VIEWS.options();
  }
  add([options], Object.fromEntries(Object.keys(HOST).map(v => [v, () => load(v)])));
  $('pg-options').addEventListener('click', e => { const b = e.target.closest('[data-expect]'); if (b) window.KeynOpt.expect(b.dataset.expect); });
})();
