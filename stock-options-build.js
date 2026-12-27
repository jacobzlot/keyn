/**
 * Stock page: Options > Strategy builder (#op-build), on top of stock-options.js.
 *
 * Opens on the ready-made strategies, each with today's prices in it. Picking one, or starting from scratch, opens the
 * builder: its legs, what it costs and can make or lose, and the profit at any share price on any day. Strikes can be
 * dragged along the chart. Contracts clicked in the chain and trades from the finder land here too.
 */
(function () {
  'use strict';
  const O = window.KeynOpt, { $, K, M, S, cx, chart, put, pct, fin, topline, DAY, f1, money, px, day, full, mid, cash, gain, tone, LOOKS } = O;
  const esc = K.esc, SIDE = 100;   // shares in a contract

  // legs: [{ side, n, type, k, paid, vol }]; id: the ready-made strategy, while its strikes are still the ones it came with;
  // free: started from scratch, so the chain adds to it; mult: the whole thing this many times; lo, hi: the prices shown;
  // at, i: the price and day looked at; dv: change in volatility; range: the reader typed the prices
  const B = { legs: null, id: null, free: false, mult: 1, lo: 0, hi: 0, at: 0, i: 0, dv: 0, range: false }, G = { look: '', type: '' };
  let over = null, hold = false;   // the price under the pointer; a strike is being dragged
  const nice = (v, st) => +(Math.round(v / st) * st).toFixed(4), stepOf = w => [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100].find(s => s >= w) || 250;
  const fine = () => stepOf((B.hi - B.lo) / 100), last = () => O.opt.days.length - 1, plain = l => l.type !== 'stock';
  const today$ = l => plain(l) ? mid(O.opt.leg(l.type, l.k)) : O.opt.p, near = (type, k) => O.opt.strikes(type).reduce((a, q) => a == null || Math.abs(q - k) < Math.abs(a - k) ? q : a, null);
  const ready = l => { l.vol = plain(l) ? O.opt.swing(l.type, l.k) : 0; if (!(l.paid >= 0) || l.paid == null) l.paid = +today$(l).toFixed(3); return l; };

  // ── Worth on a day ──
  const worth = (s, t, dv = B.dv) => B.legs.reduce((a, l) => a + l.side * l.n * ((plain(l) ? M.value(l.type, s, l.k, t, Math.max(0.01, l.vol + dv)) : s) - l.paid), 0) * SIDE * B.mult;
  const profit = (s, i) => worth(s, O.opt.left(i));

  // ── Setting it up ──
  function range() {
    const { p, move } = O.opt, ks = B.legs.filter(plain).map(l => l.k), w = Math.max(2.2 * (move || 0.1), 0.06) * p, st = stepOf(w / 12);
    if (!B.range) { B.lo = Math.max(0, nice(Math.min(p - w, ...ks.map(k => k - w * 0.3)), st)); B.hi = nice(Math.max(p + w, ...ks.map(k => k + w * 0.3)), st); }
    B.at = p;
  }
  function start(legs, { id = null, free = false } = {}) {
    Object.assign(B, { legs: legs.map(l => ready({ ...l })), id, free, i: 0, dv: 0, range: false }); if (!free) B.mult = 1; range();
  }
  const show = () => { over = null; if (O.view === 'strategies') O.render(); else O.go('strategies'); };
  // another day: a ready-made strategy is set up again, one the reader changed keeps the nearest strikes
  O.heard.push(() => {
    if (!B.legs) return; const x = B.id && S.BY[B.id], legs = x && S.place(x, O.opt), free = B.free, m = B.mult;
    const kept = legs || B.legs.map(l => plain(l) ? { ...l, k: near(l.type, l.k), paid: null } : { ...l, paid: null }).filter(l => !plain(l) || l.k != null);
    const was = { range: B.range, lo: B.lo, hi: B.hi }; start(kept, { id: legs ? B.id : null, free }); B.mult = m; if (was.range) { Object.assign(B, was); B.at = Math.max(B.lo, Math.min(B.hi, O.opt.p)); }
  });
  O.build = legs => { start(legs); show(); };
  // the chain: bought at the ask, sold at the bid. A second click takes it out again
  O.basket = {
    get legs() { return B.free && B.legs ? B.legs : []; },
    toggle(side, type, k) {
      if (!B.free || !B.legs) start([], { free: true });
      const i = B.legs.findIndex(l => l.type === type && l.k === k), same = i >= 0 && B.legs[i].side === side; if (i >= 0) B.legs.splice(i, 1);
      if (!same) B.legs.push(ready({ side, n: 1, type, k, paid: (side > 0 ? O.opt.buy : O.opt.sell)(type, k) || null }));
      B.id = null; range();
    },
    clear() { B.legs = null; B.free = false; }, open: show,
  };

  // ── The ready-made strategies ───────────────────────────────────────────
  function gallery() {
    const chip = (name, list, on) => `<span class="op-chips" role="group">${list.map(([v, l, ic]) => `<button type="button" class="pg-chip${v === on ? ' on' : ''}" data-${name}="${v}" aria-pressed="${v === on}">${ic || ''}${l}</button>`).join('')}</span>`;
    const card = x => {
      const legs = S.place(x, O.opt); if (!legs) return `<div class="op-card off"><div class="op-card-c"></div><b>${x.name}</b><p>${x.text}</p><span class="op-card-f">No prices for it on this day</span></div>`;
      const c = S.cost(legs) * SIDE, b = S.bounds(legs);
      return `<button type="button" class="op-card" data-pick="${x.id}"><div class="op-card-c">${O.spark(legs)}</div><b>${x.name}</b><p>${x.text}</p>
        <span class="op-card-f"><span>${c >= 0 ? 'Costs' : 'Pays you'} <b>${cash(c)}</b></span><span>Risk <b class="${b.min === -Infinity ? 'dn' : ''}">${cash(b.min * SIDE)}</b></span></span></button>`;
    };
    const groups = S.GROUPS.filter(g => !G.type || g.id === G.type).map(g => [g, g.list.filter(x => !G.look || x.look.includes(G.look))]).filter(([, l]) => l.length);
    put($('op-build'), topline(`Strategies for ${cx.SYM}`, '', '', `Prices for ${day(O.opt.exp * 1000, full)}`) + `
      <div class="op-filter"><div><span>You expect</span>${chip('look', [['', 'Anything'], ...Object.entries(LOOKS).map(([k, l]) => [k, l, O.icon(k)])], G.look)}</div><div><span>Type</span>${chip('kind', [['', 'All'], ...S.GROUPS.map(g => [g.id, g.name])], G.type)}</div></div>
      <button type="button" class="op-new" data-new><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span><b>Build from scratch</b><span>Start empty and add your own calls, puts and shares</span></span></button>
      ${groups.map(([g, l]) => `<section class="op-group"><h3 class="kf-t">${g.name}</h3><p>${g.text}</p><div class="op-cards">${l.map(card).join('')}</div></section>`).join('') || '<div class="pg-load">No strategy fits both. Try another type.</div>'}`);
  }

  // ── The builder ─────────────────────────────────────────────────────────
  const box = (id, v, pre, o = '') => `<span class="op-num">${pre ? `<i>${pre}</i>` : ''}<input class="op-in" ${id} type="text" inputmode="decimal" autocomplete="off" value="${v}"${o}></span>`;
  const show3 = v => String(+(+v).toFixed(3)).replace(/^(\d+\.\d)$/, '$10'), dot = l => { const c = -l.side * l.n * l.paid * SIDE * B.mult; return `${c <= 0 ? 'Costs' : 'Pays'} <b>${cash(c)}</b>`; };
  function legRow(l, i) {
    const f = (name, html) => `<label class="op-lf ${name[0]}"><span>${name[1]}</span>${html}</label>`, g = (name, html) => `<div class="op-lf ${name[0]}"><span>${name[1]}</span>${html}</div>`;
    return `<div class="op-leg ${l.side > 0 ? 'b' : 's'}" data-leg="${i}">
      ${g(['side', 'Side'], O.sw('side', [[1, 'Buy'], [-1, 'Sell']], l.side, 'Buy or sell'))}
      ${f(['n', plain(l) ? 'Contracts' : 'Shares'], box('data-f="n"', plain(l) ? l.n : l.n * SIDE, '', ' maxlength="6"'))}
      ${g(['type', 'What'], plain(l) ? O.sw('type', ['call', 'put'].filter(t => O.opt.strikes(t).length).map(t => [t, t === 'call' ? 'Call' : 'Put']), l.type, 'Call or put') : `<b class="op-sh">${esc(cx.SYM)} shares</b>`)}
      ${plain(l) ? f(['k', 'Strike'], `<select class="op-in" data-f="k">${O.opt.strikes(l.type).map(k => `<option value="${k}"${k === l.k ? ' selected' : ''}>${px(k)}</option>`).join('')}</select>`) : '<div class="op-lf k"></div>'}
      ${f(['paid', plain(l) ? 'Price' : 'Share price'], box('data-f="paid"', show3(l.paid), '$'))}
      <div class="op-lc">${dot(l)}</div><button type="button" class="op-x" data-del aria-label="Remove this leg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>`;
  }
  function builder() {
    const x = S.named(B.legs), some = B.legs.length > 0, full2 = B.legs.length >= 8;
    put($('op-build'), `<button type="button" class="op-back" data-back><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>All strategies</button>
      ${topline(x ? x.name : some ? 'Your strategy' : 'Build from scratch', '', '', `Expires ${day(O.opt.exp * 1000, full)}`)}
      <p class="kv-sub">${x ? x.text : some ? 'Your own mix of calls, puts and shares.' : 'Add a call, a put or shares, or click prices in the <a href="#chain" data-goto="chain">chain</a>.'}</p>
      <div class="op-legs">${B.legs.map(legRow).join('')}</div>
      <div class="op-add">${['call', 'put', 'stock'].map(t => `<button type="button" class="pg-chip" data-new-leg="${t}"${full2 || (t !== 'stock' && !O.opt.strikes(t).length) ? ' disabled' : ''}>+ ${{ call: 'Call', put: 'Put', stock: '100 shares' }[t]}</button>`).join('')}
        ${some ? `<label class="op-mult"><span class="sk-dotted"${cx.tipAttr('Trades the whole strategy this many times.')}>Times</span>${box('id="op-n"', B.mult, '', ' maxlength="4"')}</label>` : ''}</div>
      ${some ? `<div class="kv-stats op-stats" id="op-stats"></div><p class="op-now-l" id="op-now"></p>
      <div class="op-out"><div><div class="kf-r" id="op-say" aria-live="polite"></div><div class="kf-c" id="op-fig" tabindex="0" role="slider" aria-label="Share price"></div>
          <div class="op-slide"><div class="op-day"><output id="op-pill"></output><input type="range" class="op-r" id="op-i" min="0" max="${last()}" step="1" value="${B.i}" aria-label="Day"><div><span>Today</span><span>${last() ? O.word(O.opt.days[last()]) : ''}</span></div></div>
          <div class="op-day"><output id="op-vp"></output><input type="range" class="op-r mid" id="op-dv" min="-50" max="50" step="1" value="${Math.round(B.dv * 100)}" aria-label="Change in volatility"><div><span>Calmer</span><span>Wilder</span></div></div></div></div>
        <div><div class="op-mh"><h3 class="kf-t">Profit by price and day</h3><span class="op-rg">${box('id="op-lo"', B.lo, '$', ' aria-label="Lowest share price"')}<em>to</em>${box('id="op-hi"', B.hi, '$', ' aria-label="Highest share price"')}</span></div><table class="pg-heat op-map" id="op-map"></table></div></div>` : ''}`);
    if (some) results();
  }
  O.browse = look => { G.look = look; G.type = ''; B.legs = null; B.free = false; show(); };
  O.VIEWS.strategies = () => B.legs ? builder() : gallery();

  function results() { stats(); map(); chart('strategies', 'op-fig', b => { map(); graph(b); }); }
  function stats() {
    const L = B.legs, c = S.cost(L) * SIDE * B.mult, b = S.bounds(L), e = S.evens(L).filter(x => x > 0), odds = O.opt.vol ? S.chance(L, O.opt) : null, back = b.min < 0 && b.min > -Infinity && b.max < Infinity ? b.max / -b.min : null;
    const st = (l, v, tip, cl = '', d = '') => `<div class="kv-s"><span class="kv-sl sk-dotted"${cx.tipAttr(tip)}>${l}</span><b class="${cl}">${v}${d ? ` <small>${d}</small>` : ''}</b></div>`;
    put($('op-stats'), st(c >= 0 ? 'You pay' : 'You collect', cash(c), c >= 0 ? 'What it costs to open, before fees.' : 'What you are paid for opening it. You need money set aside for the most you can lose.')
      + st('Most you can make', b.max <= 0 ? 'Nothing' : cash(b.max * SIDE * B.mult), 'If you hold it until it expires.', b.max > 0 ? 'up' : '', back ? K.spct(back) : '')
      + st('Most you can lose', b.min >= 0 ? 'Nothing' : cash(b.min * SIDE * B.mult), b.min === -Infinity ? 'The loss keeps growing as the price rises, without a limit.' : 'If you hold it until it expires.', b.min < 0 ? 'dn' : '')
      + st('Breaks even at', e.length ? e.map(x => px(+x.toFixed(2))).join(' and ') : O.NA, 'The share price on the last day at which you neither make nor lose money.')
      + (fin(odds) ? st('Chance of a profit', pct(odds), 'If the price moves as much as traders expect and you hold until it expires.') : ''));
    // what moves it from here
    const { p, t } = O.opt, w = p >= 400 ? 10 : 1, now = worth(p, t, 0), up = worth(p + w / 2, t, 0) - worth(p - w / 2, t, 0), dayOn = t > 1 / 365 ? worth(p, t - 1 / 365, 0) - now : null, vol = worth(p, t, 0.01) - now, part = (v, l) => `<span><b class="${tone(v)}">${gain(v) || '$0'}</b> ${l}</span>`;
    put($('op-now'), part(up, `if the price rises $${w}`) + (dayOn == null ? '' : part(dayOn, 'for each day that passes')) + part(vol, 'if volatility rises a point'));
  }
  function say() {
    const s = over ?? B.at, v = profit(s, B.i), b = S.bounds(B.legs), risk = b.min < 0 && b.min > -Infinity ? -b.min * SIDE * B.mult : 0, end = B.i === last(), name = B.i ? O.word(O.opt.days[B.i]) : 'today';
    put($('op-say'), `<span class="kf-k"><span class="kf-n">At ${money(s)} ${B.i ? 'on ' : ''}${name}</span><b class="${tone(v)}">${gain(v) || '$0'}</b>${risk && Math.round(v) ? `<em class="${tone(v)}">${K.spct(v / risk)} of your risk</em>` : ''}</span>`);
    pill($('op-i'), $('op-pill'), B.i / Math.max(1, last()), end && B.i ? `${O.word(O.opt.days[B.i])}, expires` : B.i ? name : 'Today'); $('op-i').setAttribute('aria-valuetext', name);
    pill($('op-dv'), $('op-vp'), B.dv + 0.5, Math.round(B.dv * 100) ? `Volatility ${K.spct(B.dv).replace('%', '')} points` : 'Volatility as now');
    const g = $('op-fig'); [['min', B.lo], ['max', B.hi], ['now', B.at]].forEach(([a, x]) => g.setAttribute('aria-value' + a, x)); g.setAttribute('aria-valuetext', `${money(B.at)}: ${gain(profit(B.at, B.i)) || '$0'}`);
    return { s, v };
  }
  // the words above a slider follow its handle, and stay inside its ends
  function pill(i, o, u, text) {
    i.style.setProperty('--u', u); o.textContent = text; o.style.left = `calc(${(u * 100).toFixed(2)}% + ${(9 - u * 18).toFixed(1)}px)`;
    const w = i.offsetWidth, half = o.offsetWidth / 2, x = 9 + u * (w - 18); o.style.setProperty('--dx', Math.round(Math.max(half - x, Math.min(0, w - half - x))) + 'px');
  }

  // Profit up, share price across. The strong line is the day chosen, the dashed one the day it expires, the soft hill
  // behind them where the price is likely to be. Each strike hangs from the top and can be dragged
  const FIG = 356, side = W => W < 460 ? 48 : 58;
  function graph(host) {
    const { s, v } = say(), W = Math.round(host.clientWidth), H = FIG, small = W < 460; if (W < 80) return;
    const { lo, hi } = B, { p, vol, days } = O.opt, end = last(), x1 = W - side(W), X = q => 2 + (q - lo) / (hi - lo) * (x1 - 2), on = q => q > lo && q < hi;
    // the strikes, on as many rows as keep them apart
    const rows = [], pins = B.legs.map((l, i) => ({ l, i })).filter(({ l }) => plain(l) && l.k >= lo && l.k <= hi).sort((a, b) => a.l.k - b.l.k).map(({ l, i }) => {
      const text = `${l.side > 0 ? '+' : '−'}${l.n > 1 ? l.n + ' ' : ''}${px(l.k).replace('$', '')}${l.type === 'call' ? 'C' : 'P'}`, w = text.length * 7.3 + 14, x = Math.max(0, Math.min(x1 - w, X(l.k) - w / 2)); let r = 0; while (rows[r] != null && x < rows[r] + 4) r++; rows[r] = x + w; return { l, i, text, w, x, r };
    });
    const T = 26 + Math.max(1, rows.length) * 26, Bt = H - 28, N = 160, xs = [...new Set([...Array.from({ length: N + 1 }, (_, i) => lo + (hi - lo) * i / N), ...B.legs.filter(plain).map(l => l.k).filter(on)])].sort((a, b) => a - b), L = xs.map(q => profit(q, B.i)), E = xs.map(q => profit(q, end));
    let a = Math.min(0, ...L, ...E), b = Math.max(0, ...L, ...E); const pad = (b - a) * 0.07 || 1; a -= pad; b += pad;
    const Y = q => T + (b - q) / (b - a) * (Bt - T), z = Y(0), d = l => 'M' + l.map((q, i) => `${f1(X(xs[i]))},${f1(Y(q))}`).join('L'), area = `${d(L)}L${f1(x1)},${f1(z)}L2,${f1(z)}Z`;
    const xt = K.ticks(lo, hi, small ? 3 : 6).filter(q => X(q) > 16 && X(q) < x1 - 8), tag = px(s), pw = tag.length * 7.4 + 16, sx = Math.max(2, Math.min(x1, X(s))), px0 = Math.max(0, Math.min(x1 - pw, sx - pw / 2));
    const now = `Now ${px(p)}`, nx = X(p), nr = nx + now.length * 6.6 + 8 > x1;
    // how likely each price is by the day chosen (by the last day while that is today)
    const t = O.opt.t - (B.i ? O.opt.left(B.i) : 0), sw = (vol || 0.4) * Math.sqrt(Math.max(t, 1e-4)), hill = xs.map(q => q > 0 ? Math.exp(-((Math.log(q / p) + sw * sw / 2) ** 2) / (2 * sw * sw)) / q : 0), top = Math.max(...hill) || 1;
    // where the chosen day's line crosses zero
    const cross = []; for (let i = 1; i < L.length; i++) if (L[i - 1] * L[i] < 0) cross.push(xs[i - 1] + (xs[i] - xs[i - 1]) * L[i - 1] / (L[i - 1] - L[i]));
    put(host, `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><clipPath id="op-a"><rect x="0" y="0" width="${W}" height="${f1(z)}"/></clipPath><clipPath id="op-b"><rect x="0" y="${f1(z)}" width="${W}" height="${H}"/></clipPath></defs>
      <path class="op-hill" d="M2,${Bt}L${hill.map((q, i) => `${f1(X(xs[i]))},${f1(Bt - q / top * (Bt - T) * 0.5)}`).join('L')}L${f1(x1)},${Bt}Z"/>
      ${K.ticks(a, b, 4).filter(q => q && Y(q) > T - 4 && Y(q) < Bt - 2 && Math.abs(Y(q) - z) > 15).map(q => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(q))}" y2="${f1(Y(q))}"/><text class="kx-y" x="${x1 + 8}" y="${f1(Y(q) + 4)}">${K.money(q)}</text>`).join('')}
      ${pins.map(({ l }) => `<line class="op-pin-l" x1="${f1(X(l.k))}" x2="${f1(X(l.k))}" y1="22" y2="${Bt}"/>`).join('')}
      <path class="op-up" clip-path="url(#op-a)" d="${area}"/><path class="op-dn" clip-path="url(#op-b)" d="${area}"/>
      <line class="kx-g z" x1="0" x2="${x1}" y1="${f1(z)}" y2="${f1(z)}"/><text class="kx-y" x="${x1 + 8}" y="${f1(z + 4)}">$0</text>
      ${on(p) ? `<line class="op-now" x1="${f1(nx)}" x2="${f1(nx)}" y1="${T - 12}" y2="${Bt}"/><text class="op-fl" x="${f1(nr ? nx - 7 : nx + 7)}" y="${T - 4}" style="text-anchor:${nr ? 'end' : 'start'}">${now}</text>` : ''}
      ${B.i < end ? `<path class="op-end" d="${d(E)}"/>` : ''}<path class="op-l up" clip-path="url(#op-a)" d="${d(L)}"/><path class="op-l dn" clip-path="url(#op-b)" d="${d(L)}"/>
      ${cross.map(q => `<circle class="op-e" cx="${f1(X(q))}" cy="${f1(z)}" r="4.5"/>`).join('')}
      ${xt.filter(q => Math.abs(X(q) - (px0 + pw / 2)) > pw / 2 + 22).map(q => `<text class="kx-x" x="${f1(X(q))}" y="${H - 7}">${px(q)}</text>`).join('')}
      <line class="kx-cross on" x1="${f1(sx)}" x2="${f1(sx)}" y1="${T}" y2="${Bt}"/><circle class="op-pt ${tone(v)}" cx="${f1(sx)}" cy="${f1(Y(v))}" r="6.5"/>
      <rect class="op-pr" x="${f1(px0)}" y="${H - 23}" width="${f1(pw)}" height="23" rx="7"/><text class="op-pt-l" x="${f1(px0 + pw / 2)}" y="${H - 7}">${tag}</text>
      ${pins.map(({ l, i, text, w, x, r }) => `<g class="op-pin ${l.side > 0 ? 'b' : 's'}" data-pin="${i}"><title>Drag to change the strike</title><rect x="${f1(x)}" y="${r * 26}" width="${f1(w)}" height="22" rx="7"/><text x="${f1(x + w / 2)}" y="${r * 26 + 15.5}">${text}</text></g>`).join('')}</svg>
      <div class="op-key">${B.i < end ? `<span><i class="both"></i>${B.i ? O.word(days[B.i]) : 'Today'}</span><span><i class="e"></i>When it expires</span>` : ''}<span><i class="h"></i>Where the price is likely to be${B.i ? '' : ' by then'}</span></div>`);
    mark();
  }
  function map() {
    const end = last(), n = Math.min(innerWidth < 640 ? 4 : 5, end + 1), cs = n < 2 ? [0] : [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * end / (n - 1))))], rs = K.ticks(B.lo, B.hi, 14).filter(q => q > 0).map(q => +q.toFixed(4)).reverse();
    const v = rs.map(q => cs.map(i => profit(q, i))), top = Math.max(1, ...v.flat()), low = Math.max(1, ...v.flat().map(x => -x));
    put($('op-map'), `<thead><tr><th></th>${cs.map(i => `<th>${i ? O.word(O.opt.days[i]) : 'Today'}</th>`).join('')}</tr></thead><tbody>${rs.map((q, r) => `<tr><th>${px(q)}</th>${cs.map((i, c) => `<td class="${v[r][c] >= 0 ? 'up' : 'dn'}" style="--a:${(0.06 + 0.5 * Math.min(1, Math.abs(v[r][c]) / (v[r][c] >= 0 ? top : low))).toFixed(2)}" data-at="${q}" data-i="${i}">${gain(v[r][c]) || '$0'}</td>`).join('')}</tr>`).join('')}</tbody>`);
  }
  // the same price and day in the table, when it has them
  function mark() { const m = $('op-map'), t = m.querySelector(`[data-at="${over ?? B.at}"][data-i="${B.i}"]`), was = m.querySelector('.cur'); if (was !== t) { if (was) was.classList.remove('cur'); if (t) t.classList.add('cur'); } }
  const redraw = () => { const b = $('op-fig'); if (b && b.offsetParent) graph(b); };

  // ── What the reader does ────────────────────────────────────────────────
  const host = $('op-build'), val = e => { const t = e.value.replace(/[$,\s]/g, ''), v = /^\d*\.?\d+$|^\d+\.$/.test(t) ? parseFloat(t) : NaN; return isFinite(v) ? v : null; }, bad = (e, on) => { if (on) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid'); return on; };
  const legOf = e => { const r = e.closest('[data-leg]'); return r && B.legs[+r.dataset.leg]; };
  const changed = (redo = true) => { B.id = null; const at = B.at; range(); if (B.range) B.at = Math.max(B.lo, Math.min(B.hi, at)); if (redo) builder(); };
  const toTop = () => { const y = $('sk-nav-mark').getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kh-h')) || 0); if (scrollY > y) scrollTo({ top: y }); };
  host.addEventListener('change', e => {
    const l = e.target.dataset.f === 'k' && legOf(e.target); if (!l) return; const i = +e.target.closest('[data-leg]').dataset.leg;
    l.k = +e.target.value; l.paid = null; ready(l); changed(); host.querySelector(`[data-leg="${i}"] select`).focus();
  });
  host.addEventListener('input', e => {
    const t = e.target, f = t.dataset.f; if (!B.legs) return;
    if (t.id === 'op-i') { B.i = +t.value; redraw(); } else if (t.id === 'op-dv') { B.dv = +t.value / 100; map(); redraw(); }
    else if (f === 'n' || f === 'paid') {
      const l = legOf(t), v = val(t), u = f === 'n' && !plain(l) ? v / SIDE : v; if (bad(t, v == null || (f === 'n' && (!(v > 0) || (plain(l) && v % 1 !== 0))))) return;
      l[f] = u; if (f === 'n') B.id = null; t.closest('[data-leg]').querySelector('.op-lc').innerHTML = dot(l); results(); title();
    } else if (t.id === 'op-n') { const v = val(t); if (!bad(t, !(v >= 1) || v % 1 !== 0)) { B.mult = v; host.querySelectorAll('[data-leg]').forEach((r, i) => { r.querySelector('.op-lc').innerHTML = dot(B.legs[i]); }); results(); } }
    else if (t.id === 'op-lo' || t.id === 'op-hi') {
      const a = val($('op-lo')), b = val($('op-hi')), no = a == null || b == null || !(b > a) || b > O.opt.p * 100; bad($('op-lo'), no); bad($('op-hi'), no);
      if (!no) { B.range = true; B.lo = a; B.hi = b; B.at = Math.max(a, Math.min(b, B.at)); map(); redraw(); }
    }
  });
  const title = () => { const x = S.named(B.legs); host.querySelector('.sk-card-title').textContent = x ? x.name : 'Your strategy'; host.querySelector('.kv-sub').textContent = x ? x.text : 'Your own mix of calls, puts and shares.'; };
  // text that isn't a number goes back to the last one that was
  host.addEventListener('focusout', e => {
    const t = e.target, two = t.id === 'op-lo' || t.id === 'op-hi'; if (!B.legs || !t.hasAttribute || !t.hasAttribute('aria-invalid') || (two && e.relatedTarget && /^op-(lo|hi)$/.test(e.relatedTarget.id))) return;
    if (two) { $('op-lo').value = B.lo; $('op-hi').value = B.hi; bad($('op-lo')); bad($('op-hi')); return; }
    const l = legOf(t); if (t.id === 'op-n') t.value = B.mult; else if (l) t.value = t.dataset.f === 'paid' ? show3(l.paid) : plain(l) ? l.n : l.n * SIDE; bad(t);
  });
  host.addEventListener('focusin', e => { if (e.target.matches('.op-num input')) e.target.select(); });
  host.addEventListener('click', e => {
    const t = e.target, q = s => t.closest(s), l = q('[data-leg]') && legOf(t); let x;
    if ((x = q('[data-look]'))) { G.look = x.dataset.look; gallery(); }
    else if ((x = q('[data-kind]'))) { G.type = x.dataset.kind; gallery(); }
    else if ((x = q('[data-pick]'))) { const s = S.BY[x.dataset.pick]; start(S.place(s, O.opt), { id: s.id }); builder(); toTop(); }
    else if (q('[data-new]')) { start([], { free: true }); B.mult = 1; builder(); toTop(); }
    else if (q('[data-back]')) { B.legs = null; B.free = false; gallery(); toTop(); }
    else if ((x = q('[data-new-leg]'))) {
      const type = x.dataset.newLeg, k = type === 'stock' ? null : near(type, O.opt.p); B.legs.push(ready({ side: 1, n: 1, type, k, paid: null })); B.free = true; changed();
      const f = host.querySelector(`[data-leg="${B.legs.length - 1}"] [data-side]`); if (f) f.focus({ preventScroll: true });
    } else if (q('[data-del]')) { B.legs.splice(B.legs.indexOf(l), 1); if (!B.legs.length) B.free = true; changed(); }
    else if (l && (x = q('[data-side]'))) { if (l.side !== +x.dataset.side) { l.side = +x.dataset.side; const i = B.legs.indexOf(l); changed(); host.querySelector(`[data-leg="${i}"] [data-side="${l.side}"]`).focus({ preventScroll: true }); } }
    else if (l && (x = q('[data-type]'))) { if (l.type !== x.dataset.type) { const i = B.legs.indexOf(l); l.type = x.dataset.type; l.k = near(l.type, l.k); l.paid = null; ready(l); changed(); host.querySelector(`[data-leg="${i}"] [data-type="${l.type}"]`).focus({ preventScroll: true }); } }
    else if ((x = q('.op-map [data-at]'))) { B.at = +x.dataset.at; B.i = +x.dataset.i; $('op-i').value = B.i; redraw(); }
  });
  // on the chart: pointing looks at a price, a click or a tap keeps it, the arrow keys move it, a strike can be dragged
  const priceAt = (fig, e, st = fine(), inside = true) => { const r = fig.getBoundingClientRect(), u = (e.clientX - r.left - 2) / (r.width - side(r.width) - 2); return inside && (u < -0.02 || u > 1.02 || e.clientY > r.top + FIG) ? null : Math.max(B.lo, Math.min(B.hi, nice(B.lo + u * (B.hi - B.lo), st))); };
  host.addEventListener('pointerdown', e => {
    const f = e.target.closest('#op-fig'), pin = e.target.closest('[data-pin]'); if (!f) return;
    if (pin) {
      e.preventDefault(); hold = true; over = null; const l = B.legs[+pin.dataset.pin], was = l.k, r = B.range; B.range = true; document.documentElement.classList.add('op-drag');
      const move = ev => { const k = near(l.type, priceAt(f, ev, 0.0001, false)); if (k !== l.k) { l.k = k; l.paid = null; ready(l); B.id = null; results(); title(); const row = host.querySelector(`[data-leg="${pin.dataset.pin}"]`); row.querySelector('select').value = k; row.querySelector('[data-f="paid"]').value = show3(l.paid); row.querySelector('.op-lc').innerHTML = dot(l); } };
      const up = () => { hold = false; B.range = r; document.documentElement.classList.remove('op-drag'); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (l.k !== was) changed(); };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); return;
    }
    const v = priceAt(f, e); if (v != null) { B.at = v; redraw(); }
  });
  host.addEventListener('pointermove', e => { if (hold) return; const f = e.target.closest('#op-fig'), v = f && !e.target.closest('[data-pin]') ? priceAt(f, e) : null; if (f && e.pointerType !== 'mouse') { if (v != null) { B.at = v; redraw(); } } else if (v !== over) { over = v; if (B.legs) redraw(); } });
  host.addEventListener('pointerleave', () => { if (over != null) { over = null; redraw(); } });
  host.addEventListener('keydown', e => {
    if (e.target.id !== 'op-fig') return; const st = fine() * (e.shiftKey ? 10 : 1), d = { ArrowRight: st, ArrowUp: st, ArrowLeft: -st, ArrowDown: -st }[e.key];
    if (d) { e.preventDefault(); B.at = Math.max(B.lo, Math.min(B.hi, nice(B.at + d, fine()))); redraw(); }
  });
})();
