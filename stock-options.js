/**
 * Stock page: Options, six pages of window.KeynPages (stock-pages.js) that look at one expiry day together.
 *
 *   options      #pg-options  how far the price could move, what is behind that range, and a few strategies
 *   chain        #op-chain    every contract; a click on a price adds it to a strategy   (stock-options-pages.js)
 *   strategies   #op-build    the ready-made strategies, and the builder                 (stock-options-build.js)
 *   finder       #op-find     which strategy pays best for the price you expect          (stock-options-pages.js)
 *   volatility   #op-vol      how much movement options are priced for                   (stock-options-pages.js)
 *   activity     #op-act      where the trading is, by price and day                     (stock-options-pages.js)
 *
 * This file loads the data and draws the first page. Each page has the expiry day at the right of its title (dayBox).
 * Contracts come from /api/options (Yahoo, up to 15 minutes old), one day at a time; /api/options/all has every day,
 * and only the pages that compare days ask for it. The split of bets is S.extras.put_call.
 */
(function () {
  'use strict';
  const { $, chart, tipFor, put, show, pct, fin, priceNow, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, M = window.KeynOptions, { topline } = window.KeynViews.parts, NA = '–', DAY = 864e5, CLOSE = 21 * 36e5, f1 = v => v.toFixed(1);
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), money = v => cx.money(v), px = v => money(v).replace(/\.00$/, '');
  const day = (ms, o = { month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }), full = { month: 'short', day: 'numeric', year: 'numeric' };
  const { mid, quoted, today } = window.KeynChain;
  // a sum in whole dollars, shortened from 100,000 up; gain: the same with its sign
  const cash = v => { const a = Math.abs(v); return a === Infinity ? 'Unlimited' : a >= 99999.5 ? K.money(a) : '$' + Math.round(a).toLocaleString('en-US'); };
  const gain = v => (Math.round(Math.abs(v)) === 0 ? '' : v > 0 ? '+' : '−') + cash(v);
  const tone = v => Math.round(v) === 0 ? '' : v > 0 ? 'up' : 'dn';

  // One expiry day, with today's share price: options-chain.js
  const read = r => window.KeynChain.read(r, priceNow());

  // ── Loading: the first answer lists the expiries, then the one about a month away opens ──
  const linked = window.KeynChain.fromLink(new URLSearchParams(location.search).get('trade'));   // a trade opened from options.html
  let opt = null, req = null, want = 0, allReq = null, expiries = [];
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
  const shownNow = () => Object.keys(HOST).filter(v => !$(HOST[v]).parentNode.hidden);   // the pages on the screen: one, or all of them
  function load(v) {
    window.KeynViews.loadPrices();
    if (opt) return render([v]);
    put($(HOST[v]), WAIT);
    if (!req) req = fetchDay(0).then(first => {
      const d = expiries.reduce((a, e) => Math.abs(e * 1000 - Date.now() - 30 * DAY) < Math.abs(a * 1000 - Date.now() - 30 * DAY) ? e : a, expiries[0] || first.o.expirationDate);
      want = linked && expiries.includes(linked.exp) ? linked.exp : d; return fetchDay(want).catch(() => first);
    }).then(use).catch(() => { req = null; shownNow().forEach(w => put($(HOST[w]), GONE)); });
  }
  function pick(d) {
    if (d === want) return Promise.resolve(); want = d; const at = document.activeElement, hosts = shownNow().map(v => $(HOST[v])), host = hosts.find(h => h.contains(at)) || hosts[0], had = host.contains(at) && at.matches('[data-exp]'); hosts.forEach(h => h.classList.add('busy'));
    return fetchDay(d).then(r => { if (want === d) use(r); }).catch(() => { if (want === d) { want = opt.exp; hosts.forEach(h => { const b = h.querySelector('[data-exp]'); if (b) b.value = want; }); } }).then(() => { hosts.forEach(h => h.classList.remove('busy')); const b = had && host.querySelector('[data-exp]'); if (b) b.focus({ preventScroll: true }); });
  }
  const heard = [];   // told when another day opens
  function use(r) { opt = read(r); want = opt.exp; heard.forEach(f => f()); render(); }
  function render(pages = shownNow()) { if (opt) pages.forEach(v => { try { VIEWS[v](); } catch (e) { console.error('[stock-options]', v, e); put($(HOST[v]), GONE); } }); }   // one page's bad data must not take down the others

  // ── The expiry day, next to each page's title ───────────────────────────
  function dayBox() {
    const days = expiries.includes(opt.exp) ? expiries : [...expiries, opt.exp].sort((a, b) => a - b), now = today(), left = d => { const n = Math.max(0, Math.round((d * 1000 - now) / DAY)); return n === 0 ? 'today' : n === 1 ? '1 day' : n < 100 ? n + ' days' : Math.round(n / 30.4) + ' months'; };
    return `<label class="op-exp"><span>Expires</span><select data-exp aria-label="Expiry day">${days.map(d => `<option value="${d}"${d === opt.exp ? ' selected' : ''}>${day(d * 1000, full)} (${left(d)})</option>`).join('')}</select></label>`;
  }
  Object.values(HOST).forEach(id => $(id).addEventListener('change', e => { if (e.target.matches('[data-exp]')) pick(+e.target.value); }));

  // ── Overview: how far could it move? ────────────────────────────────────
  const LOOKS = { up: 'A rise', flat: 'Little movement', down: 'A fall', move: 'A big move' };
  // one question: its bars, then the answer on a scale
  const bar = (l, w, c, v) => `<div class="kb-r"><span>${l}</span><span class="kb-t"><i style="background:var(--k-${c});width:${Math.max(1.5, Math.min(100, w * 100)).toFixed(1)}%"></i></span><b>${v}</b></div>`;
  const block = (says, tip, bars, on, tones, a, b) => `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${K.said(says[on], tones[on])}</span></h3><div class="kb-m">${bars}</div>${K.meter(5, on, tones[on], '', a, b)}</div>`;
  const step = (v, l) => l.filter(x => v > x).length, OK = ['ok', 'ok', 'ok', 'ok', 'ok'];
  // how much the price really moved: the yearly swing of the last 21 trading days, for every day of the past year
  function real() {
    const h = window.KeynViews.prices() || [], n = 21; if (h.length < n + 40) return null; const r = h.slice(1).map((x, i) => Math.log(x[1] / h[i][1])), out = [];
    for (let i = Math.max(n, r.length - 252); i <= r.length; i++) { const s = r.slice(i - n, i), m = s.reduce((a, b) => a + b, 0) / n; out.push([h[i][0], Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1) * 252)]); }
    return out;
  }
  const LATELY = ['far smaller', 'smaller', 'the usual', 'bigger', 'far bigger'].map(x => `Options expect *${x} swings*`), lately = r => step(r, [0.55, 0.8, 1.25, 1.8]);
  function behind() {
    const pc = state.S.extras && state.S.extras.put_call, c = pc && pc.call_oi, q = pc && pc.put_oi, up = c / (c + q), h = real(), hv = h && h[h.length - 1][1], iv = window.KeynOpt.mean(opt), sk = window.KeynOpt.skew(opt), out = [];
    if (c > 0 && q > 0) out.push(block(['a fall', 'a fall more than a rise', 'both ways equally', 'a rise more than a fall', 'a rise'].map(x => `People bet on *${x}*`), 'Open options over the next six expiry days. A call gains when the price rises, a put when it falls. Some are bought as insurance.', bar('A rise (calls)', up, 'good', pct(up)) + bar('A fall (puts)', 1 - up, 'bad', pct(1 - up)), step(up, [0.35, 0.45, 0.55, 0.65]), ['worst', 'bad', 'ok', 'good', 'best'], 'A fall', 'A rise'));
    if (iv && hv) out.push(block(LATELY, 'The yearly swing that option prices point to, next to how much the price swung over the last 21 trading days.', bar('Priced in', iv / Math.max(iv, hv), 'v', pct(iv)) + bar('Past 30 days', hv / Math.max(iv, hv), 'g', pct(hv)), lately(iv / hv), OK, 'Less', 'More'));
    if (sk) { const top = Math.max(sk.low, sk.high), d = sk.low - sk.high; out.push(block(['Betting on *a rise* costs more', 'Betting on *a rise* costs a bit more', 'Both bets cost *the same*', 'Betting on *a fall* costs a bit more', 'Betting on *a fall* costs more'], 'The swing priced into options that gain in a fall, and into options that gain in an equally big rise.', bar('A rise', sk.high / top, 'g', pct(sk.high)) + bar('A fall', sk.low / top, 'g', pct(sk.low)), step(d, [-0.08, -0.02, 0.02, 0.08]), OK, 'A rise', 'A fall')); }
    return out;
  }
  VIEWS.options = function () {
    const m = opt.move, S = window.KeynStrategies, b = behind(), cards = [['bull-call-spread', 'If it rises'], ['bear-put-spread', 'If it falls'], ['short-iron-condor', 'If it stays put'], ['long-straddle', 'If it moves a lot']].map(([id, l]) => [S.BY[id], l, S.place(S.BY[id], opt)]).filter(x => x[2]);
    put($('pg-options'), topline(fin(m) ? `${cx.SYM} could move *±${pct(m, m < 0.1 ? 1 : 0)}*` : `How far ${cx.SYM} could move`, '', 'v', dayBox()) + `<div class="kf-c" id="op-cone"></div>
      ${b.length ? `<div class="op-sec">${topline('Behind the range')}<div class="kv-grid n${b.length}">${b.join('')}</div></div>` : ''}
      ${cards.length ? `<div class="op-sec">${topline('Strategies', '', '', '<a href="#strategies" data-goto="strategies">All strategies</a>')}<div class="op-cards">${cards.map(([x, l, legs]) => card(x, legs, l)).join('')}</div></div>` : ''}`);
    cone();
  };
  // a strategy on a card: its name, what it is for, what it costs and its payoff on the last day
  function card(x, legs, words) {
    if (!legs) return `<div class="kcd-c op-card off"><span class="kcd-h"><b>${x.name}</b></span><span class="kcd-n"><span>No prices for this day</span></span></div>`;
    const S = window.KeynStrategies, c = S.cost(legs) * 100, b = S.bounds(legs);
    return `<button type="button" class="kcd-c op-card" data-pick="${x.id}"><span class="kcd-h"><b>${x.name}</b></span><span class="op-card-t">${words || x.text}</span><span class="kcd-n"><span>${c >= 0 ? 'Costs' : 'Pays'} ${cash(c)}</span><span>${b.min >= 0 ? 'No risk' : b.min === -Infinity ? 'Unlimited risk' : `Risk ${cash(b.min * 100)}`}</span></span><span class="kcd-p">${spark(legs)}</span></button>`;
  }
  function cone() { if (opt && $('op-cone')) chart('options', 'op-cone', b => drawCone(b)); }
  // The price so far, then the range it could end up in, which widens with time.
  // aim (the strategy finder): { lo, hi, scale } the prices the reader expects on the last day, as a wedge with handles
  const shown = {};   // the expiry last drawn in each box: a new one opens like a fan
  function drawCone(box, aim) {
    const W = Math.round(box.clientWidth), H = aim ? 320 : 300, id = box.id, small = W < 460; if (W < 80) return;
    const { p, move: m } = opt, now = opt.days[0], end = opt.exp * 1000, D = Math.max(1, (end - now) / DAY), back = Math.max(aim ? 8 : 12, D * (aim ? 0.75 : 1.7));   // the finder is about what comes: less of the past
    if (!fin(m)) return put(box, '<div class="pg-load">No prices for this day yet.</div>');
    // the last close stands at today, so a weekend leaves no flat piece; a long history is thinned to what the width can show
    let h = (window.KeynViews.prices() || []).filter(([t]) => t >= now - back * DAY && t < now + DAY); const n = Math.ceil(h.length / (small ? 60 : 130)); h = h.filter((_, i) => (h.length - 1 - i) % n === 0);
    const gap = h.length ? now - h[h.length - 1][0] : 0; h = h.map(([t, q], i) => [t + gap, i === h.length - 1 ? p : q, t]); if (!h.length) h = [[now, p, now]];
    const t0 = h.length > 1 ? h[0][0] : now - back * DAY * 0.2, hi = p * (1 + m), lo = p * (1 - m), v = h.map(x => x[1]), T = 8, B = H - 30, OUT = 1.15, x1 = W - Math.max(small ? 116 : 128, px(hi).length * 9.4 + 68);
    let a = Math.min(p * (1 - m * OUT), ...v), b = Math.max(p * (1 + m * OUT), ...v); if (aim) { a = Math.min(a, aim.lo); b = Math.max(b, aim.hi); } const pad = (b - a) * 0.03; a = Math.max(0, a - pad); b += pad;
    if (aim) { if (aim.scale) [a, b] = aim.scale; else aim.last = [a, b]; }   // the scale stands still while a handle is pulled
    const X = t => 1 + (t - t0) / (end - t0) * (x1 - 1), Y = q => T + (b - q) / (b - a) * (B - T), xn = X(now), N = 40;
    const side = s => Array.from({ length: N + 1 }, (_, i) => { const u = (i / N) ** 2; return `${f1(xn + (x1 - xn) * u)},${f1(Y(p * (1 + s * m * i / N)))}`; });   // widens with the square root of time
    const fan = s => `M${side(s).join('L')}L${side(-s).reverse().join('L')}Z`;
    const pts = h.map(([t, q]) => [X(t), Y(q)]), line = xn / h.length > 10 ? K.curve(pts) : 'M' + pts.map(q => q.map(f1).join()).join('L');
    // the three prices on the right stay a line apart, however narrow the range
    const top = aim ? aim.hi : hi, low = aim ? aim.lo : lo, R = [[Y(top), top, 'High'], [Y(p), p, 'Today'], [Y(low), low, 'Low']].sort((x, y) => x[0] - y[0]), GAP = 42;
    for (let i = 0; i < 3; i++) R[i][0] = Math.max(R[i][0], i ? R[i - 1][0] + GAP : T + 16);
    for (let i = 2; i >= 0; i--) R[i][0] = Math.min(R[i][0], i < 2 ? R[i + 1][0] - GAP : B - 8);
    const word = ([y, q, l]) => `<text class="op-m" x="${x1 + 16}" y="${f1(y - 4)}">${l}<tspan class="v" x="${x1 + 16}" dy="18">${px(q)}</tspan>${l === 'Today' ? '' : `<tspan class="${q >= p ? 'up' : 'dn'}" dx="6">${K.spct(q / p - 1, Math.abs(q / p - 1) < 0.095 ? 1 : 0)}</tspan>`}</text>`;
    const side0 = !aim ? '' : aim.lo >= p ? 'up' : aim.hi <= p ? 'dn' : '';
    // dates under it: the first of a month (or a few), as long as they keep clear of today and the last day
    const far1 = opt.far, brief = ms => day(ms, opt.far ? { month: 'short', year: 'numeric' } : undefined), xs = [[xn, 'Today', 'cur'], [x1, brief(end), 'cur']], months = (end - t0) / DAY / 30.4 / (small ? 4 : 9), every = [1, 2, 3, 4, 6].find(k => k >= months) || 12, d = new Date(t0), w = far1 ? 66 : 50;
    for (let k = 1; k < 200; k++) { const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1); if (t >= end) break; if (new Date(t).getUTCMonth() % every) continue; const x = X(t); if (x > w / 2 && xs.every(([z]) => Math.abs(z - x) > w)) xs.push([x, day(t, far1 ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' }), '']); }
    if (xs.length < 3 && h.length > 1 && xn > 110) xs.push([1, brief(h[0][2]), 'first']);
    const html = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Traders expect the price to stay between ${money(lo)} and ${money(hi)} until ${day(end, full)}">
      <defs><linearGradient id="${id}-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="op-g0"/><stop offset="1" class="op-g1"/></linearGradient><clipPath id="${id}-c"><rect class="op-open" x="${f1(xn)}" y="0" width="${f1(x1 - xn + 8)}" height="${H}"/></clipPath></defs>
      ${K.ticks(a, b, 4).filter(q => Y(q) > T + 4 && Y(q) < B - 6).map(q => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(q))}" y2="${f1(Y(q))}"/>`).join('')}<line class="kx-g z" x1="0" x2="${x1}" y1="${B}" y2="${B}"/>
      ${h.length > 1 ? `<path fill="url(#${id}-g)" d="${line}L${f1(xn)},${B}L${f1(X(h[0][0]))},${B}Z"/>` : ''}
      <g clip-path="url(#${id}-c)"><path class="op-fan" d="${fan(1)}"/>${aim ? '' : `<path class="op-edge" d="M${side(1).join('L')}"/><path class="op-edge" d="M${side(-1).join('L')}"/>`}<line class="op-mid" x1="${f1(xn)}" x2="${x1}" y1="${f1(Y(p))}" y2="${f1(Y(p))}"/></g>
      <path class="op-line" d="${line}"/>${aim ? `<path class="op-aim ${side0}" d="M${f1(xn)},${f1(Y(p))}L${x1},${f1(Y(aim.hi))}L${x1},${f1(Y(aim.lo))}Z"/>` : ''}<circle class="op-dot" cx="${f1(xn)}" cy="${f1(Y(p))}" r="5.5"/>${R.map(word).join('')}
      ${xs.map(([x, l, c]) => `<text class="kx-x ${c}" x="${f1(x)}" y="${H - 7}"${c === 'first' ? ' style="text-anchor:start"' : ''}>${l}</text>`).join('')}
      <g class="op-hov" hidden><line class="kx-cross on" y1="${T}" y2="${B}"/><circle class="op-dot" r="5"/><circle class="op-dot" r="5"/></g>
      ${aim ? `<rect class="op-pull" data-pull="both" x="${x1 - 14}" y="${f1(Y(aim.hi))}" width="28" height="${f1(Math.max(1, Y(aim.lo) - Y(aim.hi)))}"/>` + [['hi', aim.hi], ['lo', aim.lo]].map(([w2, q]) => `<g class="op-pull ${side0}" data-pull="${w2}"><circle class="hit" cx="${x1}" cy="${f1(Y(q))}" r="18"/><circle class="op-h" cx="${x1}" cy="${f1(Y(q))}" r="10"/></g>`).join('') : ''}</svg>`;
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


  const spark = (legs, o) => window.KeynChain.spark(legs, opt, o), words = legs => window.KeynChain.words(legs, px);

  window.KeynOpt = {
    $, K, M, S: window.KeynStrategies, cx, chart, tipFor, put, show, pct, fin, state, topline, NA, DAY, f1, money, px, day, full, mid, quoted, cash, gain, tone, LOOKS, GONE, WAIT,
    linked, get opt() { return opt; }, only: v => shownNow().join() === v, VIEWS, HOST, heard, pick, all, render, drawCone, spark, words, dayBox, card, real, LATELY, lately,
    word: ms => day(ms, opt.far ? { month: 'short', year: 'numeric' } : undefined),   // a day on charts and in tables
    brief: c => c.far ? `${day(c.exp * 1000, { month: 'short' })} ’${String(new Date(c.exp * 1000).getUTCFullYear()).slice(2)}` : day(c.exp * 1000),   // an expiry day in little room
    go(p) { const a = document.createElement('a'); a.dataset.goto = p; document.body.append(a); a.click(); a.remove(); },   // stock.js opens the page
    // three ways to choose, each a list of [value, words]: chips to filter, words to sort, a switch between two views
    chips: (name, list, on, label) => `<div class="pg-chips" role="group" aria-label="${label}">${list.map(([v, l]) => `<button type="button" class="pg-chip${v === on ? ' on' : ''}" data-${name}="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`,
    sort: (name, list, on, label) => `<div class="fr-sort" role="group" aria-label="${label}">${list.map(([v, l]) => `<button type="button" data-${name}="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`,
    sw: (name, list, on, label) => `<span class="kv-sw" role="group" aria-label="${label}">${list.map(([v, l]) => `<button type="button" data-${name}="${v}"${String(v) === String(on) ? ' class="on"' : ''} aria-pressed="${String(v) === String(on)}">${l}</button>`).join('')}</span>`,
  };

  function options() {
    const on = !!(state.S.extras && state.S.extras.put_call); Object.values(HOST).forEach(id => show(id, on));
    if (on && opt) render(shownNow().filter(v => v === 'options' || v === 'volatility'));   // the prices or the bets have landed
  }
  add([options], Object.fromEntries(Object.keys(HOST).map(v => [v, () => load(v)])));
  $('pg-options').addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) window.KeynOpt.ready(b.dataset.pick); });
})();
