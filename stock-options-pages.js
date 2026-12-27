/**
 * Stock page: Options > Chain, Strategy finder, Volatility and Activity, on top of stock-options.js.
 *
 *   chain        both sides of every strike; clicking an ask buys, a bid sells, and the picks add up to a strategy
 *   finder       pull the wedge to where you think the price goes; the strategies that pay best there, best first
 *   volatility   the swing options are priced for by strike and by day, next to how much the price really moved
 *   activity     contracts traded or open, by share price and expiry day
 */
(function () {
  'use strict';
  const O = window.KeynOpt, { $, K, M, S, cx, chart, tipFor, put, pct, fin, topline, NA, DAY, f1, money, px, day, full, mid, quoted, cash, gain, tone, LOOKS } = O;
  const num = v => v > 0 ? v.toLocaleString('en-US') : NA, two = v => v > 0 ? v.toFixed(2) : NA, small = () => innerWidth <= 760;

  // ══ Chain ═══════════════════════════════════════════════════════════════
  const Ch = { side: null, n: 10 };
  O.VIEWS.chain = function () {
    const c = O.opt, { ks, p, by } = c, which = Ch.side || (small() ? 'call' : 'both'), split = ks.filter(k => k < p).length, a = Ch.n ? Math.max(0, split - Ch.n) : 0, list = Ch.n ? ks.slice(a, split + Ch.n) : ks;
    const picked = O.basket.legs, on = (t, k, s) => picked.some(l => l.type === t && l.k === k && l.side === s), most = Math.max(1, ...list.flatMap(k => [by[k].c, by[k].p].map(x => (x && x.openInterest) || 0)));
    // one side of a strike, as { heading: cell }
    const cells = (type, k) => {
      const x = c.leg(type, k), v = mid(x), iv = c.iv(k), C = type === 'call', q = quoted(x);
      const deal = (s, v2) => `<button type="button" class="${s > 0 ? 'b' : 's'}${on(type, k, s) ? ' on' : ''}" data-t="${type}" data-k="${k}" data-s="${s}" aria-pressed="${on(type, k, s)}" aria-label="${s > 0 ? 'Buy' : 'Sell'} the ${px(k)} ${type}"${v2 > 0 ? '' : ' disabled'}>${two(v2)}</button>`;
      const legs = v ? [{ side: 1, n: 1, type, k, paid: v }] : null, oi = (x && x.openInterest) || 0;
      return {
        'Delta': iv ? M.delta(type, c.s0, k, c.t, iv).toFixed(2).replace('-', '−') : NA, 'Breaks even': v ? px(+(C ? k + v : k - v).toFixed(2)) : NA,
        'Chance': legs && c.vol ? pct(S.chance(legs, { p, t: c.t, vol: iv || c.vol })) : NA, 'Per day': v && iv && c.t > 1 / 365 ? gain((M.value(type, p, k, c.t - 1 / 365, iv) - M.value(type, p, k, c.t, iv)) * 100) || '$0' : NA,
        'Traded': num(x && x.volume), 'Open': `<span class="op-oi"><b>${num(oi)}</b><i style="--w:${Math.sqrt(oi / most).toFixed(3)}"></i></span>`,
        'Sell': deal(-1, x && (q ? x.bid : x.lastPrice)), 'Buy': deal(1, x && (q ? x.ask : x.lastPrice)),
      };
    };
    const TIP = { 'Delta': 'How much the option’s price moves when the share price moves $1.', 'Breaks even': 'The share price at which buying it pays for itself on the last day.', 'Chance': 'The chance that buying it makes money, if held until it expires.', 'Per day': 'What one contract loses each day that nothing happens.', 'Traded': 'Contracts traded on the last trading day.', 'Open': 'Contracts that are open right now.', 'Sell': 'The best price a buyer offers (the bid). Click to sell one.', 'Buy': 'The best price a seller asks. Click to buy one.' };
    const heads = which === 'both' ? (innerWidth <= 960 ? ['Open', 'Delta', 'Sell', 'Buy'] : ['Open', 'Traded', 'Breaks even', 'Delta', 'Sell', 'Buy']) : small() ? ['Buy', 'Sell', 'Breaks even'] : ['Buy', 'Sell', 'Delta', 'Breaks even', 'Chance', 'Per day', 'Traded', 'Open'];
    const left = which === 'both' ? heads : [], right = which === 'both' ? [...heads.slice(0, -2).reverse()] : heads, R = which === 'both' ? ['Sell', 'Buy', ...right] : right, mainSide = which === 'both' ? 'put' : which;
    const td = (o, t, itm) => h => `<td class="${itm ? 'itm ' : ''}${h === 'Buy' || h === 'Sell' ? 'deal' : h === 'Open' ? 'oi ' + t : ''}">${o[h]}</td>`, th = h => `<th class="${h === 'Buy' || h === 'Sell' ? 'dh' : h === 'Open' ? 'oi' : ''}"><span class="sk-dotted"${cx.tipAttr(TIP[h])}>${h}</span></th>`;
    const span = left.length + R.length + 2, nowRow = `<tr class="now"><td colspan="${span}"><span>${cx.SYM} ${money(p)}</span></td></tr>`;
    let marked = false;
    const body = list.map(k => { const line = !marked && k >= p; if (line) marked = true; const iv = c.iv(k), r = cells(mainSide, k); return `${line ? nowRow : ''}<tr>${left.length ? left.map(td(cells('call', k), 'call', k < p)).join('') : ''}<td class="k">${px(k)}</td><td class="iv">${iv ? pct(iv) : NA}</td>${R.map(td(r, mainSide, mainSide === 'call' ? k < p : k > p)).join('')}</tr>`; }).join('') + (marked ? '' : nowRow);
    const wrap = $('op-chain').querySelector('.sk-table-wrap'), sx = wrap ? wrap.scrollLeft : 0;
    put($('op-chain'), topline('Option chain', '', '', O.sw('cside', small() ? [['call', 'Calls'], ['put', 'Puts']] : [['both', 'Calls and puts'], ['call', 'Calls'], ['put', 'Puts']], which, 'Calls or puts')) + `
      <p class="kv-sub">Click a price to buy or sell it. Your picks add up to a strategy.${Object.values(by).some(x => quoted(x.c) || quoted(x.p)) ? '' : ' The market is closed, so these are the last prices paid.'}</p>
      <div class="sk-table-wrap"><table class="op-chain-t ${which}"><thead>${which === 'both' ? `<tr class="g"><th colspan="${heads.length}">Calls</th><th colspan="2"></th><th colspan="${heads.length}">Puts</th></tr>` : ''}<tr>${left.map(th).join('')}<th class="k">Strike</th><th class="iv"><span class="sk-dotted"${cx.tipAttr('Implied volatility: the yearly swing this strike is priced for. Higher means dearer options.')}>IV</span></th>${R.map(th).join('')}</tr></thead><tbody>${body}</tbody></table></div>
      ${ks.length > 20 ? `<div class="op-more">${O.sw('cn', [[6, '12 strikes'], [10, '20'], [20, '40'], [0, `All ${ks.length}`]], Ch.n, 'How many strikes')}</div>` : ''}
      ${tray(picked)}`);
    const w2 = $('op-chain').querySelector('.sk-table-wrap'); if (w2) w2.scrollLeft = sx;
  };
  // what the picks add up to, always in view
  function tray(legs) {
    if (!legs.length) return '';
    const c = S.cost(legs) * 100, b = S.bounds(legs), x = S.named(legs);
    return `<div class="op-tray" role="status"><div><b>${x ? x.name : 'Your strategy'}</b><span class="op-lgs">${O.tags(legs)}</span></div><span class="op-tray-n"><span>${c >= 0 ? 'Costs' : 'Pays you'} <b>${cash(c)}</b></span><span>Can lose <b>${b.min >= 0 ? '$0' : cash(b.min * 100)}</b></span></span><button type="button" class="op-ghost" data-clear>Clear</button><button type="button" class="op-go" data-build>See the profit</button></div>`;
  }
  $('op-chain').addEventListener('click', e => {
    const q = s => e.target.closest(s); let x;
    if ((x = q('[data-cside]'))) Ch.side = x.dataset.cside; else if ((x = q('[data-cn]'))) Ch.n = +x.dataset.cn;
    else if ((x = q('[data-t]'))) { const { t, k, s } = x.dataset; O.basket.toggle(+s, t, +k); O.VIEWS.chain(); $('op-chain').querySelector(`[data-t="${t}"][data-k="${k}"][data-s="${s}"]`).focus({ preventScroll: true }); return; }
    else if (q('[data-clear]')) O.basket.clear(); else if (q('[data-build]')) return O.basket.open(); else return;
    O.VIEWS.chain();
  });

  // ══ Strategy finder ═════════════════════════════════════════════════════
  // lo, hi: where the reader thinks the price ends; key: the expectation picked, which moves along with the day
  const F = { key: 'up', lo: 0, hi: 0, by: 'both', most: null, open: false, all: false }, WISH = { UP: [0.8, 1.5, 'A big rise'], up: [0.2, 0.8, 'A rise'], flat: [-0.3, 0.3, 'Little movement'], down: [-0.8, -0.2, 'A fall'], DOWN: [-1.5, -0.8, 'A big fall'] };
  const round = v => { const st = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10].find(x => x >= O.opt.p / 400) || 25; return +(Math.max(0, Math.round(v / st) * st)).toFixed(2); };
  const wish = () => { if (!WISH[F.key]) return; const { p, move } = O.opt, w = (move || 0.1) * p; F.lo = round(p + WISH[F.key][0] * w); F.hi = round(p + WISH[F.key][1] * w); };
  const tidy = v => v % 1 ? v.toFixed(2) : String(v);
  O.heard.push(wish);
  // from the Overview: a move either way has no single place to end, so it opens the strategies that pay for one
  O.expect = k => { if (k === 'move') return O.browse('move'); F.key = k; if (O.opt) wish(); O.go('finder'); };
  let scale = null, found = null, foundFor = '';
  O.VIEWS.finder = function () {
    if (!F.hi) wish();
    const inp = (id, v, l) => `<span class="op-num"><i>$</i><input class="op-in" id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${typeof v === 'number' ? tidy(v) : v}" aria-label="${l}"></span>`;
    put($('op-find'), topline('What do you expect?', '', '', '') + `<div class="op-filter"><span class="op-chips" role="group" aria-label="What you expect">${Object.entries(WISH).map(([k, [, , l]]) => `<button type="button" class="pg-chip${k === F.key ? ' on' : ''}" data-wish="${k}" aria-pressed="${k === F.key}">${O.icon(k.toLowerCase())}${l}</button>`).join('')}</span></div>
      <p class="op-line">${cx.SYM} ends between ${inp('op-fl', F.lo, 'Lowest price')} and ${inp('op-fh', F.hi, 'Highest price')} on <b>${day(O.opt.exp * 1000, full)}</b></p>
      <div class="kf-c" id="op-aim"></div>
      <div class="op-res"><div class="op-res-h"><h3 class="kf-t">Strategies that pay best</h3>${O.sw('by', [['both', 'Best balance'], ['back', 'Highest return'], ['chance', 'Most likely'], ['min', 'Smallest loss']], F.by, 'Order')}</div>
        <div class="op-res-f"><label>I can lose at most ${inp('op-most', F.most || '', 'The most you can lose')}</label><label class="op-ck"><input type="checkbox" id="op-open"${F.open ? ' checked' : ''}><span>Include unlimited risk</span></label></div><div id="op-list"></div></div>`);
    chart('finder', 'op-aim', aim); results();
  };
  function aim(b) { const a = { lo: F.lo, hi: F.hi, scale }; O.drawCone(b, a); if (!scale) b._scale = a.last; }
  function results() {
    const c = O.opt, key = [c.exp, F.lo, F.hi].join(); if (key !== foundFor) { found = S.find(c, F.lo, F.hi); foundFor = key; }
    const rows = S.best(found, c, { by: F.by, most: F.most || Infinity, open: F.open }), show = F.all ? rows : rows.slice(0, 8), h = (l, t) => `<span class="sk-dotted"${cx.tipAttr(t)}>${l}</span>`;
    put($('op-list'), !rows.length ? `<div class="pg-load">${F.most ? 'Nothing fits that budget. Raise it, or pick another day.' : 'Nothing pays off at these prices. Try a wider range or another day.'}</div>` : `
      <div class="op-row head"><span></span><span>Strategy</span>${h('Cost', 'At today’s prices: bought at the ask, sold at the bid. “Pays” means you are paid to open it.')}${h('Profit if right', 'The average profit if the price ends in your range.')}${h('Most you can lose', 'If you hold it until it expires.')}${h('Return', 'The profit if you are right, next to the most you can lose.')}${h('Chance', 'The chance of any profit, if the price moves as much as traders expect.')}</div>
      ${show.map((r, i) => `<button type="button" class="op-row" data-r="${i}"><span class="op-row-c">${O.spark(r.legs, { W: 120, H: 56, aim: F })}</span><span class="op-row-n"><b>${r.x.name}</b><span class="op-lgs">${O.tags(r.legs)}</span></span>
        <span class="v" data-l="Cost">${r.cost >= 0 ? cash(r.cost * 100) : `Pays ${cash(r.cost * 100)}`}</span><span class="v up" data-l="If right">${gain(r.avg * 100)}</span><span class="v" data-l="Can lose">${cash(r.min * 100)}</span><span class="v" data-l="Return"><b>${r.back == null ? NA : K.spct(r.back)}</b></span><span class="v" data-l="Chance"><span class="op-ch"><i style="--w:${r.chance.toFixed(3)}"></i>${pct(r.chance)}</span></span></button>`).join('')}
      ${rows.length > 8 ? `<button type="button" class="sk-read-more" data-fall>${F.all ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}`);
    $('op-list')._rows = show;
  }
  const own = () => { F.key = ''; $('op-find').querySelectorAll('[data-wish]').forEach(b => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); }); };
  const pane = $('op-find'), val = e => { const t = e.value.replace(/[$,\s]/g, ''), v = /^\d*\.?\d+$|^\d+\.$/.test(t) ? parseFloat(t) : NaN; return isFinite(v) ? v : null; }, bad = (e, on) => { if (on) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid'); return on; };
  pane.addEventListener('click', e => {
    const q = s => e.target.closest(s); let x;
    if ((x = q('[data-wish]'))) { F.key = x.dataset.wish; wish(); O.VIEWS.finder(); } else if ((x = q('[data-by]'))) { F.by = x.dataset.by; O.VIEWS.finder(); }
    else if (q('[data-fall]')) { F.all = !F.all; results(); } else if ((x = q('[data-r]'))) O.build($('op-list')._rows[+x.dataset.r].legs);
  });
  pane.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'op-open') { F.open = t.checked; results(); }
    else if (t.id === 'op-most') { const v = val(t); if (!bad(t, t.value.trim() !== '' && !(v > 0))) { F.most = v; results(); } }
    else if (t.id === 'op-fl' || t.id === 'op-fh') {
      const a = val($('op-fl')), b = val($('op-fh')), no = a == null || b == null || !(b > a) || b > O.opt.p * 20; bad($('op-fl'), no); bad($('op-fh'), no);
      if (!no) { F.lo = a; F.hi = b; own(); chart('finder', 'op-aim', aim); results(); }
    }
  });
  // text that isn't a price goes back to the last one that was
  pane.addEventListener('focusout', e => { const t = e.target, two = t.id === 'op-fl' || t.id === 'op-fh'; if (!t.hasAttribute || !t.hasAttribute('aria-invalid') || (two && e.relatedTarget && /^op-f[lh]$/.test(e.relatedTarget.id))) return; if (two) { $('op-fl').value = tidy(F.lo); $('op-fh').value = tidy(F.hi); bad($('op-fl')); bad($('op-fh')); } else { t.value = F.most || ''; bad(t); } });
  pane.addEventListener('focusin', e => { if (e.target.matches('.op-num input')) e.target.select(); });
  // pulling an end of the wedge moves that price, pulling its edge moves both
  pane.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-pull]'), b = $('op-aim'); if (!h) return; e.preventDefault();
    const which = h.dataset.pull, y0 = b._price(e.clientY), from = [F.lo, F.hi], gap = O.opt.p * 0.005; let ask = 0; scale = b._scale; document.documentElement.classList.add('op-drag', 'y');
    const move = ev => {
      const y = b._price(ev.clientY), [a, z] = scale, dy = Math.max(a - from[0], Math.min(z - from[1], y - y0));
      if (which === 'both') { F.lo = round(from[0] + dy); F.hi = round(from[1] + dy); } else if (which === 'hi') F.hi = round(Math.min(z, Math.max(F.lo + gap, y))); else F.lo = round(Math.max(a, Math.min(F.hi - gap, y)));
      if (!(F.hi > F.lo)) F.hi = +(F.lo + gap).toFixed(2);
      own(); $('op-fl').value = tidy(F.lo); $('op-fh').value = tidy(F.hi); if (!ask) ask = requestAnimationFrame(() => { ask = 0; aim(b); results(); });
    };
    const up = () => { cancelAnimationFrame(ask); scale = null; document.documentElement.classList.remove('op-drag', 'y'); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); aim(b); results(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });

  // ══ Volatility ══════════════════════════════════════════════════════════
  // The swing each strike is priced for. Strikes without a usable quote are left out; the line is a local average, the dots
  // are the strikes themselves
  function smile(c) {
    if (c._smile) return c._smile;
    const { p } = c, m = c.move || 0.1, live = c.ks.some(k => quoted(c.leg('call', k))), out = [];
    c.ks.filter(k => Math.abs(k / p - 1) < Math.max(0.12, Math.min(0.75, m * 2.6))).forEach(k => { const x = c.leg(k < c.s0 ? 'put' : 'call', k), v = mid(x); if (!v || (live && !(x.bid > 0 && x.ask > 0 && (x.ask - x.bid) / v < 0.7))) return; const iv = c.iv(k); if (iv) out.push([k, iv]); });
    const mids = out.map(([k, v], i) => { const n = out.slice(Math.max(0, i - 2), i + 3).map(x => x[1]).sort((a, b) => a - b), md = n[n.length >> 1]; return Math.abs(v / md - 1) > 0.2 ? null : [k, v]; }).filter(Boolean);
    const gaps = mids.slice(1).map((x, i) => x[0] - mids[i][0]).sort((a, b) => a - b), bw = Math.max(m * p * 0.14, (gaps[gaps.length >> 1] || 1) * 1.2);
    const at = x => { let a = 0, b = 0, s0 = 0, s1 = 0, s2 = 0; mids.forEach(([k, v]) => { const d = k - x, w = Math.exp(-(d * d) / (2 * bw * bw)); s0 += w; s1 += w * d; s2 += w * d * d; a += w * v; b += w * d * v; }); const det = s0 * s2 - s1 * s1; return det > 1e-9 * s0 * s0 * bw * bw ? (s2 * a - s1 * b) / det : a / s0; };
    return c._smile = { pts: mids, at: mids.length ? at : null };
  }
  const mean = c => { const s = smile(c); return s.pts.length > 2 ? s.at(c.p) : c.vol; };   // at today's price
  // the swing for a stretch of n days, between the expiry days around it
  function ahead(days, n) {
    const t = n / 365, l = days.map(c => [c.t, mean(c)]).filter(([x, v]) => x > 1 / 365 && v), j = l.findIndex(([x]) => x >= t); if (!l.length) return null;
    if (j < 0) return l[l.length - 1][1]; if (j === 0) return l[0][1]; const [t0, a] = l[j - 1], [t1, b] = l[j], u = (t - t0) / (t1 - t0); return Math.sqrt((a * a * t0 * (1 - u) + b * b * t1 * u) / t);
  }
  // how much the price really moved: the yearly swing of the last 21 trading days, for every day of the past year
  function real() {
    const h = window.KeynViews.prices() || [], n = 21; if (h.length < n + 40) return null; const r = h.slice(1).map((x, i) => Math.log(x[1] / h[i][1])), out = [];
    for (let i = Math.max(n, r.length - 252); i <= r.length; i++) { const s = r.slice(i - n, i), m = s.reduce((a, b) => a + b, 0) / n; out.push([h[i][0], Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1) * 252)]); }
    return out;
  }
  let days = null, gone = false;
  function everyDay(id) {
    if (days) return true; if (gone) { put($(id), O.GONE); return false; }
    put($(id), O.WAIT); O.all().then(d => { days = d; }).catch(() => { gone = true; setTimeout(() => { gone = false; }, 30000); }).then(() => O.render()); return false;
  }
  O.VIEWS.volatility = function () {
    if (!everyDay('op-vol')) return;
    const c = days.find(d => d.exp === O.opt.exp) || O.opt, iv = ahead(days, 30), h = real(), hv = h && h[h.length - 1][1], ratio = iv && hv ? iv / hv : null, say = !ratio ? '' : ratio > 1.25 ? 'More than it has moved lately, so options look dear. That favors strategies that sell them.' : ratio < 0.8 ? 'Less than it has moved lately, so options look cheap. That favors strategies that buy them.' : 'About as much as it has moved lately, so options look neither dear nor cheap.';
    const s = smile(c), w = Math.min(0.4, (c.move || 0.1) * 0.6), low = s.pts.length > 4 ? s.at(c.p * (1 - w)) : null, high = low ? s.at(c.p * (1 + w)) : null, skew = low && high ? low - high : null, share = h && iv ? h.filter(x => x[1] < iv).length / h.length : null;
    const st = (l, v, tip, d = '') => `<div class="kv-s"><span class="kv-sl sk-dotted"${cx.tipAttr(tip)}>${l}</span><b>${v}${d ? ` <small>${d}</small>` : ''}</b></div>`;
    put($('op-vol'), topline('How much movement is priced in?', '', '', '') + (say ? `<p class="kv-sub">${say}</p>` : '') + `
      <div class="kv-stats op-stats">${iv ? st('Priced in, next 30 days', pct(iv), 'Implied volatility: the yearly swing that option prices point to.', `±${pct(iv / Math.sqrt(252), 1)} a day`) : ''}${hv ? st('Really moved, past 30 days', pct(hv), 'The yearly swing of the daily closes over the last 21 trading days.', `±${pct(hv / Math.sqrt(252), 1)} a day`) : ''}${skew != null ? st('Costs more to bet on', Math.abs(skew) < 0.02 ? 'Neither' : skew > 0 ? 'A fall' : 'A rise', 'Options that gain in a fall against options that gain in an equally big rise.', Math.abs(skew) < 0.02 ? '' : `+${Math.round(Math.abs(skew) * 100)} points`) : ''}</div>
      ${h ? `<div class="op-vh"><h3 class="kf-t">What it really did, and what is priced in now</h3><div class="kf-c" id="op-v-h"></div>${share == null ? '' : `<p class="op-note">Over the past year it moved less than what is priced in now ${pct(share)} of the time.</p>`}</div>` : ''}
      <div class="kv-grid op-vg"><div><h3 class="kf-t"><span class="sk-dotted"${cx.tipAttr('Each dot is a strike. Where the line is higher, options cost more for the same distance.')}>By strike</span> <small>${day(c.exp * 1000, full)}</small></h3><div class="kf-c" id="op-v-k"></div></div>
        <div><h3 class="kf-t"><span class="sk-dotted"${cx.tipAttr('A high point is a day by which traders expect news, often earnings. Click a day to open it.')}>By expiry day</span></h3><div class="kf-c" id="op-v-t"></div></div></div>`);
    if (h) chart('volatility', 'op-v-h', b => lineFig(b, h.map(([t, v]) => ({ x: t, v })), { flat: iv, flatName: 'Priced in now', X: t => day(t, { month: 'short', year: 'numeric' }), tip: q => `<b>${pct(q.v)}</b><small>30 days to ${day(q.x, full)}</small>`, H: 230, label: 'How much the price really moved over the past year' }));
    chart('volatility', 'op-v-k', b => { if (s.pts.length < 4) return put(b, '<div class="pg-load">Too few prices for this day.</div>'); const a = s.pts[0][0], z = s.pts[s.pts.length - 1][0]; lineFig(b, Array.from({ length: 61 }, (_, i) => { const x = a + (z - a) * i / 60; return { x, v: s.at(x) }; }), { dots: s.pts, now: c.p, X: px, tip: q => `<b>${pct(q.v)}</b><small>${px(+q.x.toFixed(c.p < 50 ? 1 : 0))} strike</small>`, H: 280, label: 'Implied volatility by strike' }); });
    const T = days.map(d => ({ x: Math.sqrt(Math.max(d.t, 0.5 / 365)), v: mean(d), d })).filter(q => q.v); chart('volatility', 'op-v-t', b => lineFig(b, T, { pts: true, cur: T.findIndex(q => q.d.exp === c.exp), X: null, names: T.map(q => O.brief(q.d)), tip: q => `<b>${pct(q.v)}</b><small>${day(q.d.exp * 1000, full)}${q.d.move ? `, ±${pct(q.d.move, q.d.move < 0.1 ? 1 : 0)} by then` : ''}</small>`, H: 280, click: q => O.pick(q.d.exp), label: 'Implied volatility by expiry day' }));
  };
  // A line with a soft fill in percent. flat: a level across it; dots: the readings behind the line; now: a price to mark;
  // pts: a dot on every point; cur: the one that is open; names: words under the points
  function lineFig(box, q, { flat, flatName, dots = [], now, pts, cur, names, X: word, tip, H, click, label }) {
    const W = Math.round(box.clientWidth), sm = W < 460; if (W < 80 || q.length < 2) return; const x1 = W - 48, x0 = pts ? 14 : 2, T = 16, B = H - 28, all = [...q.map(a => a.v), ...dots.map(a => a[1]), ...(flat ? [flat] : [])];
    let hi = Math.max(...all), lo = Math.min(...all); const pad = Math.max(0.01, (hi - lo) * 0.14); hi += pad; lo = Math.max(0, lo - pad); const a = q[0].x, b = q[q.length - 1].x, X = x => x0 + (x - a) / (b - a || 1) * (x1 - x0 - (pts ? 12 : 0)), Y = v => T + (hi - v) / (hi - lo) * (B - T), id = box.id, P = q.map(r => [X(r.x), Y(r.v)]), d = K.curve(P);
    let ends = [], xs = '';
    if (names) q.forEach((r, i) => { const w = names[i].length * 6.4 + 10, x = Math.max(w / 2 - 6, Math.min(W - w / 2, P[i][0])); if (i !== cur && Math.abs(P[i][0] - P[cur >= 0 ? cur : 0][0]) < w && cur >= 0) return; if (ends.some(([l, r2]) => x - w / 2 < r2 && x + w / 2 > l)) return; ends.push([x - w / 2, x + w / 2]); xs += `<text class="kx-x${i === cur ? ' cur' : ''}" x="${f1(x)}" y="${H - 7}">${names[i]}</text>`; });
    else if (now) xs = K.ticks(a, b, sm ? 3 : 6).filter(x => X(x) > 14 && X(x) < x1 - 10 && Math.abs(X(x) - X(now)) > 44).map(x => `<text class="kx-x" x="${f1(X(x))}" y="${H - 7}">${word(x)}</text>`).join('') + `<text class="kx-x cur" x="${f1(X(now))}" y="${H - 7}">${word(now)}</text>`;
    else { const n = sm ? 3 : 6; xs = Array.from({ length: n }, (_, i) => { const x = a + (b - a) * (i + 0.5) / n; return `<text class="kx-x" x="${f1(X(x))}" y="${H - 7}">${word(x)}</text>`; }).join(''); }
    const html = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}"${click ? ' class="tap"' : ''}><defs><linearGradient id="${id}-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="op-g0"/><stop offset="1" class="op-g1"/></linearGradient></defs>
      ${K.ticks(lo, hi, 4).filter(v => Y(v) > T - 2 && Y(v) < B - 4).map(v => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(Y(v))}" y2="${f1(Y(v))}"/><text class="kx-y" x="${x1 + 8}" y="${f1(Y(v) + 4)}">${pct(v)}</text>`).join('')}<line class="kx-g z" x1="0" x2="${x1}" y1="${B}" y2="${B}"/>
      ${now ? `<line class="op-now" x1="${f1(X(now))}" x2="${f1(X(now))}" y1="${T}" y2="${B}"/>` : ''}<path fill="url(#${id}-g)" d="${d}L${f1(P[P.length - 1][0])},${B}L${f1(P[0][0])},${B}Z"/>${dots.map(([x, v]) => `<circle class="op-dt" cx="${f1(X(x))}" cy="${f1(Y(v))}" r="2.6"/>`).join('')}
      <path class="op-line" d="${d}"/>${flat ? `<line class="op-flat" x1="0" x2="${x1}" y1="${f1(Y(flat))}" y2="${f1(Y(flat))}"/><text class="op-flat-t" x="4" y="${f1(Y(flat) - 7)}">${flatName} ${pct(flat)}</text>` : ''}
      ${pts ? P.map(([x, y], i) => `<circle class="op-pp${i === cur ? ' on' : ''}" cx="${f1(x)}" cy="${f1(y)}" r="${i === cur ? 6.5 : 4}"/>`).join('') : ''}${xs}<g class="op-hov" hidden><line class="kx-cross on" y1="${T}" y2="${B}"/><circle class="op-dot" r="5"/></g></svg>`;
    const same = box._h === html; put(box, html); if (same) return; const svg = box.firstChild, g = svg.querySelector('.op-hov'), [l, dot] = g.children, t = tipFor(box, W);
    const near = e => { const mx = e.clientX - svg.getBoundingClientRect().left; return P.reduce((m, p, i) => Math.abs(p[0] - mx) < Math.abs(P[m][0] - mx) ? i : m, 0); }, off = () => { g.setAttribute('hidden', ''); t.hide(); };
    svg.onpointermove = svg.onpointerdown = e => { const i = near(e), [x, y] = P[i]; g.removeAttribute('hidden'); l.setAttribute('x1', x); l.setAttribute('x2', x); dot.setAttribute('cx', x); dot.setAttribute('cy', y); t.show(x < W / 2 ? x + 14 : x - 14, Math.max(0, Math.min(B - 60, y - 62)), tip(q[i])); };
    svg.onpointerleave = svg.onpointercancel = off; if (click) svg.onclick = e => { off(); click(q[near(e)]); };
  }

  // ══ Activity ════════════════════════════════════════════════════════════
  const A = { what: 'volume', by: 'map', all: false }, WHAT = { volume: 'Traded', openInterest: 'Open' };
  O.VIEWS.activity = function () {
    if (!everyDay('op-act')) return;
    const w = A.what, p = O.opt.p, every = days.flatMap(d => ['call', 'put'].flatMap(t => d.ks.map(k => ({ d, t, k, x: d.leg(t, k) })).filter(q => q.x))), n = x => (x && x[w]) || 0, sum = f => every.reduce((a, q) => a + (f(q) ? n(q.x) : 0), 0), C = sum(q => q.t === 'call'), P = sum(q => q.t === 'put'), T = C + P;
    const top = every.filter(q => q.x[w] > 0).sort((a, b) => b.x[w] - a.x[w]).slice(0, 6), when = every.reduce((a, q) => Math.max(a, q.x.lastTradeDate || 0), 0);
    put($('op-act'), topline('Where the bets are', '', '', O.sw('what', Object.entries(WHAT), w, 'What to count')) + (T ? `
      <p class="kv-sub">${w === 'volume' ? 'Contracts traded on the last trading day.' : 'Contracts that are open right now, from every day before.'}${days.length < 2 ? '' : ` ${days.length} expiry days together.`}</p>
      <div class="op-act-t"><div class="op-share"><div class="up" style="flex:${C}"><b>${pct(C / T)}</b> calls <span>${K.short(C)}</span></div><div class="dn" style="flex:${P}"><span>${K.short(P)}</span> puts <b>${pct(P / T)}</b></div></div></div>
      <div class="op-top6">${top.map(q => { const v = q.x.volume || 0, o = q.x.openInterest || 0, r = o ? v / o : 0; return `<button type="button" data-go="${q.d.exp}|${q.t}|${q.k}"><span class="${q.t === 'call' ? 'up' : 'dn'}">${px(q.k)} ${q.t}</span><b>${num(q.x[w])}</b><small>${O.brief(q.d)}${w === 'volume' && r > 1.5 ? ` · <em${cx.tipAttr('More traded in a day than was open before it: new bets, not old ones changing hands.').replace(' tabindex="0"', '')}>${r >= 100 ? '100+' : r >= 10 ? Math.round(r) : r.toFixed(1)}× what was open</em>` : ''}</small></button>`; }).join('')}</div>
      <div class="op-res-h"><h3 class="kf-t">${{ map: 'By price and day', day: 'By expiry day', price: 'By share price' }[A.by]}</h3>${O.sw('aby', [['map', 'Both'], ['day', 'Day'], ['price', 'Price']], A.by, 'Split by')}</div><div id="op-heat" class="kf-c"></div>` : '<div class="pg-load">Nothing traded yet today.</div>'));
    if (!T) return;
    if (A.by === 'map') return heat(every, n, p);
    const items = A.by === 'day' ? days.map(d => ({ l: O.brief(d), f: day(d.exp * 1000, full), c: 0, p: 0, d })) : null;
    if (items) every.forEach(q => { const i = items.find(z => z.d === q.d); i[q.t === 'call' ? 'c' : 'p'] += n(q.x); });
    chart('activity', 'op-heat', b => bars(b, items || byPrice(every, n, p, b.clientWidth), items ? null : p));
  };
  // strikes put together in steps wide enough to read
  function byPrice(every, n, p, W) {
    const lo = p * 0.5, hi = p * 1.6, st = [0.5, 1, 2.5, 5, 10, 25, 50, 100].find(s => (hi - lo) / s <= Math.max(12, W / 26)) || 250, m = new Map();
    every.forEach(q => { if (q.k < lo || q.k > hi) return; const k = Math.round(q.k / st) * st, x = m.get(k) || { k, l: px(k), f: `Around ${px(k)}`, c: 0, p: 0 }; x[q.t === 'call' ? 'c' : 'p'] += n(q.x); m.set(k, x); });
    const out = [...m.values()].sort((a, b) => a.k - b.k), top = Math.max(...out.map(x => x.c + x.p)); while (out.length > 6 && out[0].c + out[0].p < top * 0.01) out.shift(); while (out.length > 6 && out[out.length - 1].c + out[out.length - 1].p < top * 0.01) out.pop(); return out;
  }
  // calls up, puts down
  function bars(box, items, now) {
    const W = Math.round(box.clientWidth), H = 340, x1 = W - 52, T = now ? 24 : 14, B = H - 28; if (W < 80 || !items.length) return; const u = Math.max(...items.map(i => i.c), 1), dn = Math.max(...items.map(i => i.p), 1), h = (B - T) / (u + dn), z = T + u * h, w = x1 / items.length, bw = Math.max(3, Math.min(46, w * 0.68)), every = Math.ceil(Math.max(...items.map(i => i.l.length)) * 7.2 / w);
    const j = now ? items.findIndex(i => i.k >= now) : -1, nx = j > 0 ? w * (j - 0.5 + (now - items[j - 1].k) / (items[j].k - items[j - 1].k)) : null, r = Math.min(5, bw / 3), bar = (x, y, hh, up, c) => hh < 0.5 ? '' : `<path class="${c}" d="${up ? `M${f1(x)},${f1(y + hh)}v${f1(-Math.max(0, hh - r))}q0,${f1(-Math.min(r, hh))} ${r},${f1(-Math.min(r, hh))}h${f1(bw - 2 * r)}q${r},0 ${r},${f1(Math.min(r, hh))}v${f1(Math.max(0, hh - r))}z` : `M${f1(x)},${f1(y)}v${f1(Math.max(0, hh - r))}q0,${f1(Math.min(r, hh))} ${r},${f1(Math.min(r, hh))}h${f1(bw - 2 * r)}q${r},0 ${r},${f1(-Math.min(r, hh))}v${f1(-Math.max(0, hh - r))}z`}"/>`;
    const tk = K.ticks(-dn, u, 5).filter(v => Math.abs(v) > (u + dn) / 40);
    const html = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Calls above the line, puts below it">${tk.map(v => `<line class="kx-g" x1="0" x2="${x1}" y1="${f1(z - v * h)}" y2="${f1(z - v * h)}"/><text class="kx-y" x="${x1 + 8}" y="${f1(z - v * h + 4)}">${K.short(Math.abs(v))}</text>`).join('')}
      ${items.map((i, m) => { const x = w * (m + 0.5) - bw / 2; return `<g data-i="${m}">${bar(x, z - 1 - i.c * h, i.c * h, true, 'op-bc')}${bar(x, z + 1, i.p * h, false, 'op-bp')}</g>${m % every ? '' : `<text class="kx-x" x="${f1(Math.max(i.l.length * 3.4, x + bw / 2))}" y="${H - 7}">${i.l}</text>`}`; }).join('')}<line class="kx-g z" x1="0" x2="${x1}" y1="${f1(z)}" y2="${f1(z)}"/>
      ${nx != null ? `<line class="op-now" x1="${f1(nx)}" x2="${f1(nx)}" y1="4" y2="${B}"/><text class="op-fl" x="${f1(nx + 7)}" y="13">Now ${px(now)}</text>` : ''}</svg>`;
    const same = box._h === html; put(box, html); if (same) return; const svg = box.firstChild, t = tipFor(box, W);
    svg.onpointermove = svg.onpointerdown = e => { const i = Math.floor((e.clientX - svg.getBoundingClientRect().left) / w), q = items[i]; svg.querySelectorAll('g').forEach((g, m) => g.classList.toggle('dim', !!q && m !== i)); if (!q) return t.hide(); const x = w * (i + 0.5); t.show(x < W / 2 ? x + bw / 2 + 10 : x - bw / 2 - 10, 8, `<b>${q.f}</b><span>${num(q.c)} calls</span><span>${num(q.p)} puts</span>`); };
    svg.onpointerleave = svg.onpointercancel = () => { svg.querySelectorAll('.dim').forEach(g => g.classList.remove('dim')); t.hide(); };
  }
  // one cell for each price and day: the side with more contracts gives it its colour, their number how strong it is
  function heat(every, n, p) {
    const sums = new Map(); every.forEach(q => { const r = sums.get(q.k) || sums.set(q.k, { k: q.k, t: 0, d: new Map() }).get(q.k), c = r.d.get(q.d.exp) || r.d.set(q.d.exp, { call: 0, put: 0 }).get(q.d.exp), v = n(q.x); c[q.t] += v; r.t += v; });
    let rows = [...sums.values()].filter(r => r.t > 0); const total = rows.length; if (!A.all) rows = rows.filter(r => Math.abs(r.k / p - 1) < 0.6).sort((a, b) => b.t - a.t).slice(0, 18); rows.sort((a, b) => a.k - b.k);
    const cols = days.filter(d => rows.some(r => { const c = r.d.get(d.exp); return c && c.call + c.put > 0; })), top = Math.max(1, ...rows.flatMap(r => cols.map(d => { const c = r.d.get(d.exp); return c ? c.call + c.put : 0; }))); let marked = false;
    const line = `<tr class="now"><td colspan="${cols.length + 1}"><span>${cx.SYM} ${money(p)}</span></td></tr>`, box = $('op-heat'), was = box.querySelector('.sk-table-wrap'), sx = was ? was.scrollLeft : 0;
    put(box, `<div class="sk-table-wrap"><table class="op-heat"><thead><tr><th></th>${cols.map(d => `<th>${O.brief(d)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => { const cut = !marked && r.k >= p; if (cut) marked = true;
      return `${cut ? line : ''}<tr><th>${px(r.k)}</th>${cols.map(d => { const c = r.d.get(d.exp), t = c ? c.call + c.put : 0; return t ? `<td class="${c.call >= c.put ? 'up' : 'dn'}" style="--a:${(0.05 + 0.55 * Math.sqrt(t / top)).toFixed(2)}" data-go="${d.exp}|${c.call >= c.put ? 'call' : 'put'}|${r.k}" data-tip="${num(c.call).replace(NA, 'No')} calls, ${num(c.put).replace(NA, 'no')} puts">${t >= 1e5 ? K.short(t) : num(t)}</td>` : '<td class="no"></td>'; }).join('')}</tr>`; }).join('')}${marked ? '' : line}</tbody></table></div>
      <div class="op-key"><span><i class="q up"></i>More calls</span><span><i class="q dn"></i>More puts</span></div>${total > 18 ? `<button type="button" class="sk-read-more" data-aall>${A.all ? 'Show the busiest strikes' : `Show all ${total} strikes`}</button>` : ''}`);
    const w2 = box.querySelector('.sk-table-wrap'); if (w2) w2.scrollLeft = sx;
  }
  $('op-act').addEventListener('click', e => {
    const q = s => e.target.closest(s); let x;
    if ((x = q('[data-what]'))) A.what = x.dataset.what; else if ((x = q('[data-aby]'))) A.by = x.dataset.aby; else if (q('[data-aall]')) A.all = !A.all;
    else if ((x = q('[data-go]'))) { const [d, t, k] = x.dataset.go.split('|'); return O.pick(+d).then(() => { if (O.opt.exp === +d) O.build([{ side: 1, n: 1, type: t, k: +k, paid: O.opt.price(t, +k) }]); }); } else return;
    O.VIEWS.activity();
  });
})();
