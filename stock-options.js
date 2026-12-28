/**
 * Stock page: Options, a profit calculator (#pg-options), one page of window.KeynPages (stock-pages.js).
 *
 * Pick a strategy, a day and the strikes; it says what you make or lose at any share price on any day. It opens on a
 * call at today's price that expires in about a month, or on the trade in the address (?trade=, from options.html).
 * Contracts come from /api/options (Yahoo, up to 15 minutes old), one expiry day at a time.
 * options-math.js works out what an option is worth, options-strategies.js what each strategy is made of.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, fin, priceNow, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, M = window.KeynOptions, S = window.KeynStrategies, C = window.KeynChain, { topline } = window.KeynViews.parts;
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), NA = '–', DAY = 864e5, CLOSE = 21 * 36e5, SIDE = 100, f1 = v => v.toFixed(1);   // SIDE: shares in a contract
  const money = v => cx.money(v), px = v => money(v).replace(/\.00$/, ''), { mid, today } = C, host = $('pg-options');
  const day = (ms, o = { month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }), full = { month: 'short', day: 'numeric', year: 'numeric' };
  // a sum in whole dollars, shortened from 100,000 up; gain: the same with its sign
  const cash = v => { const a = Math.abs(v); return a === Infinity ? 'Unlimited' : a >= 99999.5 ? K.money(a) : '$' + Math.round(a).toLocaleString('en-US'); };
  const gain = v => Math.round(Math.abs(v)) === 0 ? '$0' : (v > 0 ? '+' : '−') + cash(v), tone = v => Math.round(v) === 0 ? '' : v > 0 ? 'up' : 'dn';

  // ── Loading: the first answer lists the expiry days, then the one about a month away opens ──
  let link = C.fromLink(new URLSearchParams(location.search).get('trade'));   // a trade opened from options.html
  let opt = null, req = null, want = 0, days = [];
  const got = {}, open = e => e * 1000 + CLOSE > Date.now();
  const fetchDay = d => got[d] ? Promise.resolve(got[d]) : cx.getJSON(`/api/options?symbol=${encodeURIComponent(cx.SYM)}${d ? '&date=' + d : ''}`).then(j => {
    const r = j && j.optionChain && j.optionChain.result && j.optionChain.result[0], o = r && r.options && r.options[0];
    if (!o || !((o.calls || []).length + (o.puts || []).length)) throw new Error('empty');
    if (!days.length) days = (r.expirationDates || [o.expirationDate]).filter(open);
    return got[o.expirationDate] = { o, quote: r.quote || {} };
  });
  const GONE = '<div class="pg-load">Options aren’t available right now.</div>';
  function load() {
    if (opt) return page();
    put(host, '<div class="pg-load">Loading…</div>');
    if (!req) req = fetchDay(0).then(first => {
      const far = e => Math.abs(e * 1000 - Date.now() - 30 * DAY), d = days.reduce((a, e) => far(e) < far(a) ? e : a, days[0] || first.o.expirationDate);
      want = link && days.includes(link.exp) ? link.exp : d; return fetchDay(want).catch(() => first);
    }).then(use).catch(e => { console.error('[stock-options]', e); req = null; put(host, GONE); });
  }
  function pick(d) {
    if (d === want) return; want = d; host.classList.add('busy');
    fetchDay(d).then(r => { if (want === d) use(r); }).catch(() => { if (want === d) { want = opt.exp; $('op-exp').value = want; } })
      .then(() => { host.classList.remove('busy'); const e = $('op-exp'); if (e && document.activeElement === document.body) e.focus({ preventScroll: true }); });
  }

  // ── The trade ───────────────────────────────────────────────────────────
  // legs: [{ side, n, type, k, paid, vol }]; id: the strategy they came from; mult: how many times; lo, hi: the prices shown;
  // at, i: the share price and the day looked at
  const T = { legs: [], id: 'long-call', mult: 1, lo: 0, hi: 0, at: 0, i: 0 };
  let over = null;   // the price under the pointer
  const plain = l => l.type !== 'stock', last = () => opt.days.length - 1, nice = (v, st) => +(Math.round(v / st) * st).toFixed(4);
  const stepOf = w => [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100].find(s => s >= w) || 250, fine = () => stepOf((T.hi - T.lo) / 100);
  const near = (type, k) => opt.strikes(type).reduce((a, q) => a == null || Math.abs(q - k) < Math.abs(a - k) ? q : a, null);
  const ready = l => { l.vol = plain(l) ? opt.swing(l.type, l.k) : 0; if (!(l.paid >= 0) || l.paid == null) l.paid = +(plain(l) ? mid(opt.leg(l.type, l.k)) : opt.p).toFixed(2); return l; };
  const profit = (s, i) => T.legs.reduce((a, l) => a + l.side * l.n * ((plain(l) ? M.value(l.type, s, l.k, opt.left(i), Math.max(0.01, l.vol)) : s) - l.paid), 0) * SIDE * T.mult;
  function range() {
    const { p, move } = opt, ks = T.legs.filter(plain).map(l => l.k), w = Math.max(2.2 * (move || 0.1), 0.06) * p, st = stepOf(w / 12);
    T.lo = Math.max(0, nice(Math.min(p - w, ...ks.map(k => k - w * 0.3)), st)); T.hi = nice(Math.max(p + w, ...ks.map(k => k + w * 0.3)), st);
    T.at = T.at ? Math.max(T.lo, Math.min(T.hi, T.at)) : nice(p + (S.BY[T.id] && S.BY[T.id].look[0] === 'down' ? -1 : 1) * p * (move || 0.1) * (S.BY[T.id] && S.BY[T.id].look[0] === 'flat' ? 0 : 1), fine());
  }
  // a strategy that has no strikes to stand on that day gives way to one that has
  function start(id) { const legs = S.BY[id] && S.place(S.BY[id], opt); if (!legs) return false; T.id = id; T.legs = legs.map(l => ready({ ...l })); T.at = 0; T.i = last(); range(); return true; }
  function use(r) {
    const old = opt, { at } = T, days0 = old && T.i === last(); opt = C.read(r, priceNow()); want = opt.exp;
    if (link && link.exp === opt.exp) {   // bought at the ask, sold at the bid
      const all = link.legs.map(l => ({ ...l, paid: plain(l) ? (l.side > 0 ? opt.buy : opt.sell)(l.type, l.k) : opt.p })); link = null;
      if (all.every(l => l.paid > 0)) { const x = S.named(all); Object.assign(T, { id: x ? x.id : '', legs: all.map(ready), at: 0, i: last() }); range(); return page(); }
    }
    link = null;
    if (T.id || !old) { if (!start(T.id || 'long-call') && !start('long-call') && !start('long-put')) return put(host, GONE); }
    else { T.legs = T.legs.map(l => plain(l) ? { ...l, k: near(l.type, l.k), paid: null } : { ...l, paid: null }).filter(l => !plain(l) || l.k != null).map(ready); if (!T.legs.length) return put(host, GONE); range(); }
    if (at) T.at = Math.max(T.lo, Math.min(T.hi, at));
    T.i = !old || days0 ? last() : Math.min(T.i, last()); page();
  }

  // ── The page ────────────────────────────────────────────────────────────
  const COMMON = [['long-call', 'Buy a call'], ['long-put', 'Buy a put'], ['covered-call', 'Covered call'], ['short-put', 'Sell a put'], ['bull-call-spread', 'Call spread'], ['bear-put-spread', 'Put spread'], ['long-straddle', 'Straddle']];
  const field = (l, body, c = '') => `<label class="op-f ${c}"><span>${l}</span>${body}</label>`, select = (a, list, on) => `<select class="op-in" ${a}>${list.map(([v, l]) => `<option value="${v}"${v === on ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  const box = (a, v, pre) => `<span class="op-num">${pre ? `<i>${pre}</i>` : ''}<input class="op-in" ${a} type="text" inputmode="decimal" autocomplete="off" value="${v}"></span>`;
  const left = d => { const n = Math.max(0, Math.round((d * 1000 - today()) / DAY)); return n === 0 ? 'today' : n === 1 ? '1 day' : n < 100 ? n + ' days' : Math.round(n / 30.4) + ' months'; };
  function legBox(l, i) {
    const n = l.n > 1 ? `${l.n} ` : '', name = `${l.side > 0 ? 'Buy' : 'Sell'} ${plain(l) ? `${n}${l.type}${l.n > 1 ? 's' : ''}` : `${l.n * SIDE} shares`}`;
    return `<fieldset class="op-f op-two${plain(l) ? '' : ' one'}" data-leg="${i}"><legend>${name}</legend>${plain(l) ? select(`data-f="k" aria-label="${name}: strike"`, opt.strikes(l.type).map(k => [k, px(k)]), l.k) : ''}${box(`data-f="paid" aria-label="${name}: price a share"`, l.paid.toFixed(2), '$')}</fieldset>`;
  }
  function page() {
    if (!opt) return;
    const x = S.BY[T.id], days2 = days.includes(opt.exp) ? days : [...days, opt.exp].sort((a, b) => a - b), other = !COMMON.some(([id]) => id === T.id);
    put(host, topline('Options profit calculator') + `
      <div class="op-pick"><div class="pg-chips" role="group" aria-label="Strategy">${COMMON.map(([id, l]) => `<button type="button" class="pg-chip${id === T.id ? ' on' : ''}" data-pick="${id}" aria-pressed="${id === T.id}">${l}</button>`).join('')}</div>
        <select class="op-more${other ? ' on' : ''}" id="op-more" aria-label="More strategies"><option value="">${other && !x ? 'Your trade' : 'More strategies'}</option>${S.GROUPS.map(g => `<optgroup label="${g.name}">${g.list.filter(s => !COMMON.some(([id]) => id === s.id)).map(s => `<option value="${s.id}"${s.id === T.id ? ' selected' : ''}>${s.name}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <p class="kv-sub">${x ? x.text : 'The trade you opened, at today’s prices.'}</p>
      <div class="op-form">${field('Expires', select('id="op-exp"', days2.map(d => [d, `${day(d * 1000, full)} (${left(d)})`]), opt.exp), 'wide')}${T.legs.map(legBox).join('')}${field(T.legs.length > 1 ? 'How many' : 'Contracts', box('id="op-n" maxlength="4"', T.mult), 'thin')}</div>
      <div class="op-out">
        <div><div id="op-fig" tabindex="0" role="slider" aria-label="Share price"></div>
          <label class="op-day"><span>On <b id="op-pill"></b></span><input type="range" class="op-r" id="op-i" min="0" max="${last()}" step="1" value="${T.i}" aria-label="Day"><span class="op-ends"><i>Today</i><i>${day(opt.exp * 1000)}</i></span></label></div>
        <div class="op-res"><p id="op-if"></p><div class="op-big" id="op-big" aria-live="polite"></div><dl id="op-facts"></dl></div>
      </div>
      <details class="kfd" id="op-tab"><summary><h2 class="sk-card-title">Profit by price and day</h2></summary><table class="pg-heat op-map" id="op-map"></table></details>
      <p class="op-foot">Before fees. Prices can be 15 minutes old. Until the last day, profit assumes options stay priced for as much movement as now.</p>`);
    results();
  }
  function results() { facts(); map(); chart('options', 'op-fig', graph); }
  function facts() {
    const L = T.legs, m = SIDE * T.mult, c = S.cost(L) * m, b = S.bounds(L), e = S.evens(L).filter(x => x > 0), odds = opt.vol ? S.chance(L, opt) : null;
    const row = (l, tip, v, cl = '') => `<div><dt><span class="sk-dotted"${cx.tipAttr(tip)}>${l}</span></dt><dd class="${cl}">${v}</dd></div>`;
    put($('op-facts'), row(c >= 0 ? 'You pay' : 'You collect', c >= 0 ? 'What it costs to open, before fees.' : 'What you are paid for opening it. You need money set aside for the most you can lose.', cash(c))
      + row('Most you can make', 'If you hold it until it expires.', b.max <= 0 ? 'Nothing' : cash(b.max * m)) + row('Most you can lose', b.min === -Infinity ? 'The loss keeps growing as the price rises, without a limit.' : 'If you hold it until it expires.', b.min >= 0 ? 'Nothing' : cash(b.min * m), b.min === -Infinity ? 'dn' : '')
      + row('Breaks even at', 'The share price on the last day at which you neither make nor lose money.', e.length ? e.map(x => px(+x.toFixed(2))).join(' and ') : NA)
      + (fin(odds) ? row('Chance of a profit', 'If the price moves as much as traders expect and you hold until it expires.', pct(odds)) : ''));
  }
  const word = i => i === 0 ? 'today' : day(opt.days[i], opt.far ? full : undefined);
  function say() {
    const s = over ?? T.at, v = profit(s, T.i), c = S.cost(T.legs) * SIDE * T.mult, up = s / opt.p - 1;
    put($('op-if'), `If ${K.esc(cx.SYM)} is at <b>${px(s)}</b> ${T.i ? 'on ' : ''}${word(T.i)}`);
    put($('op-big'), `<b class="${tone(v)}">${gain(v)}</b><span>${c > 0 && Math.round(v) ? `${K.spct(v / c)} on what you paid` : v < 0 ? 'You lose' : v > 0 ? 'You make' : 'You break even'}</span>`);
    $('op-pill').textContent = word(T.i); const r = $('op-i'); r.setAttribute('aria-valuetext', word(T.i)); r.style.setProperty('--u', T.i / Math.max(1, last()));
    const g = $('op-fig'); [['min', T.lo], ['max', T.hi], ['now', T.at]].forEach(([a, x]) => g.setAttribute('aria-value' + a, x)); g.setAttribute('aria-valuetext', `${money(T.at)}: ${gain(profit(T.at, T.i))}`);
    return { s, v, up };
  }

  // Profit up, share price across: one line for the day chosen, green above zero and red below
  const FIG = 380, side = W => W < 460 ? 54 : 58;
  function graph(el) {
    const { s, v, up } = say(), W = Math.round(el.clientWidth), H = W < 460 ? 280 : FIG; if (W < 80) return;
    const { lo, hi } = T, { p } = opt, x1 = W - side(W), X = q => 2 + (q - lo) / (hi - lo) * (x1 - 2), top = 34, Bt = H - 30, N = 160;
    const xs = [...new Set([...Array.from({ length: N + 1 }, (_, i) => lo + (hi - lo) * i / N), ...T.legs.filter(plain).map(l => l.k).filter(q => q > lo && q < hi)])].sort((a, b) => a - b), L = xs.map(q => profit(q, T.i)), E = xs.map(q => profit(q, last()));
    let a = Math.min(0, ...L, ...E), b = Math.max(0, ...L, ...E); const pad = (b - a) * 0.07 || 1; a -= pad; b += pad;   // one scale for every day
    const Y = q => top + (b - q) / (b - a) * (Bt - top), z = Y(0), d = 'M' + L.map((q, i) => `${f1(X(xs[i]))},${f1(Y(q))}`).join('L'), area = `${d}L${f1(x1)},${f1(z)}L2,${f1(z)}Z`;
    const sx = Math.max(2, Math.min(x1, X(s))), tag = px(s) + (Math.abs(up) < 0.0005 ? '' : ` ${K.spct(up)}`), pw = tag.length * 7.3 + 20, tx = Math.max(0, Math.min(x1 - pw, sx - pw / 2)), nx = X(p), clear = Math.abs(nx - (tx + pw / 2)) > pw / 2 + 24;
    put(el, `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><clipPath id="op-a"><rect width="${W}" height="${f1(z)}"/></clipPath><clipPath id="op-b"><rect y="${f1(z)}" width="${W}" height="${H}"/></clipPath></defs>
      ${K.ticks(a, b, 4).filter(q => q && Y(q) > top - 4 && Y(q) < Bt - 2 && Math.abs(Y(q) - z) > 15).map(q => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(q))}" y2="${f1(Y(q))}"/><text class="kx-y" x="${x1 + 8}" y="${f1(Y(q) + 4)}">${K.money(q)}</text>`).join('')}
      <path class="op-up" clip-path="url(#op-a)" d="${area}"/><path class="op-dn" clip-path="url(#op-b)" d="${area}"/>
      <line class="kx-g z" x1="0" x2="${x1}" y1="${f1(z)}" y2="${f1(z)}"/><text class="kx-y" x="${x1 + 8}" y="${f1(z + 4)}">$0</text>
      <line class="op-now" x1="${f1(nx)}" x2="${f1(nx)}" y1="${top}" y2="${Bt}"/>${clear ? `<text class="op-fl" x="${f1(nx)}" y="20">Now</text>` : ''}
      <path class="op-l up" clip-path="url(#op-a)" d="${d}"/><path class="op-l dn" clip-path="url(#op-b)" d="${d}"/>
      ${K.ticks(lo, hi, W < 460 ? 3 : 6).filter(q => X(q) > 16 && X(q) < x1 - 8).map(q => `<text class="kx-x" x="${f1(X(q))}" y="${H - 7}">${px(q)}</text>`).join('')}
      <line class="kx-cross on" x1="${f1(sx)}" x2="${f1(sx)}" y1="${top - 6}" y2="${Bt}"/><circle class="op-pt ${tone(v)}" cx="${f1(sx)}" cy="${f1(Y(v))}" r="6.5"/>
      <g class="op-tag"><rect x="${f1(tx)}" y="2" width="${f1(pw)}" height="26" rx="8"/><text x="${f1(tx + pw / 2)}" y="19.5">${tag}</text></g></svg>`);
  }
  function map() {
    const end = last(), n = Math.min(innerWidth < 640 ? 4 : 7, end + 1), cs = n < 2 ? [0] : [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * end / (n - 1))))], rs = K.ticks(T.lo, T.hi, 12).filter(q => q > 0).map(q => +q.toFixed(4)).reverse();
    const v = rs.map(q => cs.map(i => profit(q, i))), top = Math.max(1, ...v.flat()), low = Math.max(1, ...v.flat().map(x => -x));
    put($('op-map'), `<thead><tr><th></th>${cs.map(i => `<th>${i ? word(i) : 'Today'}</th>`).join('')}</tr></thead><tbody>${rs.map((q, r) => `<tr><th>${px(q)}</th>${cs.map((i, c) => `<td class="${v[r][c] >= 0 ? 'up' : 'dn'}" style="--a:${(0.05 + 0.4 * Math.min(1, Math.abs(v[r][c]) / (v[r][c] >= 0 ? top : low))).toFixed(2)}">${gain(v[r][c])}</td>`).join('')}</tr>`).join('')}</tbody>`);
  }
  const redraw = () => { const b = $('op-fig'); if (b && b.offsetParent) graph(b); };

  // ── What the reader does ────────────────────────────────────────────────
  const val = e => { const t = e.value.replace(/[$,\s]/g, ''); return /^\d*\.?\d+$|^\d+\.$/.test(t) ? parseFloat(t) : null; }, bad = (e, on) => { if (on) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid'); return on; };
  const legOf = e => { const r = e.closest('[data-leg]'); return r && T.legs[+r.dataset.leg]; }, pickOne = id => { if (start(id)) page(); };
  host.addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (!b) return; const id = b.dataset.pick; pickOne(id); const n = host.querySelector(`[data-pick="${id}"]`); if (n) n.focus({ preventScroll: true }); });
  host.addEventListener('change', e => {
    const t = e.target; if (t.id === 'op-exp') return pick(+t.value);
    if (t.id === 'op-more') { if (t.value) { pickOne(t.value); $('op-more').focus({ preventScroll: true }); } return; }
    if (t.dataset.f !== 'k') return; const l = legOf(t); l.k = +t.value; l.paid = null; ready(l); range();
    t.closest('[data-leg]').querySelector('[data-f="paid"]').value = l.paid.toFixed(2); results();
  });
  host.addEventListener('input', e => {
    const t = e.target, v = val(t);
    if (t.id === 'op-i') { T.i = +t.value; redraw(); }
    else if (t.dataset.f === 'paid') { if (!bad(t, v == null)) { legOf(t).paid = v; results(); } }
    else if (t.id === 'op-n') { if (!bad(t, !(v >= 1) || v % 1 !== 0)) { T.mult = v; results(); } }
  });
  // text that isn't a number goes back to the last one that was
  host.addEventListener('focusout', e => { const t = e.target; if (!t.hasAttribute || !t.hasAttribute('aria-invalid')) return; t.value = t.id === 'op-n' ? T.mult : legOf(t).paid.toFixed(2); bad(t); });
  host.addEventListener('focusin', e => { if (e.target.matches('.op-num input')) e.target.select(); });
  // pointing looks at a price, a click or a tap keeps it, the arrow keys move it
  const priceAt = (fig, e) => { const r = fig.getBoundingClientRect(), u = (e.clientX - r.left - 2) / (r.width - side(r.width) - 2); return u < -0.03 || u > 1.03 ? null : Math.max(T.lo, Math.min(T.hi, nice(T.lo + u * (T.hi - T.lo), fine()))); };
  host.addEventListener('pointerdown', e => { const f = e.target.closest('#op-fig'), v = f && priceAt(f, e); if (v != null && f) { T.at = v; redraw(); } });
  host.addEventListener('pointermove', e => { const f = e.target.closest('#op-fig'), v = f ? priceAt(f, e) : null; if (f && e.pointerType !== 'mouse') { if (v != null) { T.at = v; redraw(); } } else if (v !== over) { over = v; redraw(); } });
  host.addEventListener('pointerleave', () => { if (over != null) { over = null; redraw(); } });
  host.addEventListener('keydown', e => {
    if (e.target.id !== 'op-fig') return; const st = fine() * (e.shiftKey ? 10 : 1), d = { ArrowRight: st, ArrowUp: st, ArrowLeft: -st, ArrowDown: -st }[e.key];
    if (d) { e.preventDefault(); T.at = Math.max(T.lo, Math.min(T.hi, nice(T.at + d, fine()))); redraw(); }
  });

  add([function options() { show('pg-options', !!(state.S.extras && state.S.extras.put_call)); }], { options: load });
})();
