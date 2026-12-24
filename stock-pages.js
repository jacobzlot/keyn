/**
 * Stock page: the pages built from several sources at once (window.KeynPages).
 *
 *   Business > Management           who runs it, and how well they use the money
 *   Valuation > Forecast            Wall Street's targets and ratings, firm by firm
 *   Valuation > Keyn rating         Keyn's own rating: what it is made of, and how past ratings did
 *   Ownership > Short interest      the past year of short selling
 *   Technicals > Seasonals, Options month-by-month returns; the option chain
 *   News > Filings, Community > Ideas
 *
 * stock.js drives it: init(ctx) once, render() whenever a dataset lands, open(page) when a page opens
 * (loads what only that page needs), draw(page) after a resize. A page with nothing to say stays hidden.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fin = v => v != null && isFinite(v);
  const NA = '–';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let cx = null, esc = String, S = {};

  const pct = (v, dp = 0) => fin(v) ? (v * 100).toFixed(dp) + '%' : NA;
  const spct = (v, dp = 0) => { if (!fin(v)) return NA; const t = Math.abs(v * 100).toFixed(dp); return (+t === 0 ? '' : v > 0 ? '+' : '−') + t + '%'; };
  const cls = v => !fin(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'dn';
  const row = (sec, key) => { const x = S.sections && (S.sections.sections || []).find(s => s.key === sec); return (x && x.rows.find(r => r.key === key)) || {}; };
  const priceNow = () => (S.live && S.live.price) ?? (S.stock && S.stock.quote && S.stock.quote.price);
  const K = window.KeynKit, { topline, stat, stats, shareRun, sharesFig } = window.KeynViews.parts;
  // set markup only when it changed, so a data refresh never resets a scroll or an open tooltip
  function put(el, html) { if (el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }

  // ── Charts: SVG at the box's own pixel width, so text is never scaled ──
  const drawn = {};   // box id -> [page, draw]
  function chart(page, id, fn) { drawn[id] = [page, fn]; const b = $(id); if (b && b.offsetParent) fn(b); }
  function tipFor(box, W) {
    const tip = document.createElement('div'); tip.className = 'pg-tip'; tip.hidden = true; box.appendChild(tip);
    return { show(x, y, html) { tip.innerHTML = html; tip.hidden = false; tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, x < W / 2 ? x : x - tip.offsetWidth)) + 'px'; tip.style.top = y + 'px'; }, hide() { tip.hidden = true; } };
  }

  // ── Forecast: Wall Street's targets and ratings ─────────────────────────
  // stock.analysts has the averages; /api/stock/<sym>/forecast adds each firm's call and a year of targets
  let fc = null, fcReq = null, fcFail = false, fcPick = '', fcAll = false;
  const SAY = [[1.5, 'Strong Buy', 5], [2.5, 'Buy', 4], [3.5, 'Hold', 3], [4.5, 'Sell', 2], [9, 'Strong Sell', 1]];
  const RATE = { buy: ['Buy', 'gd'], hold: ['Hold', 'g'], sell: ['Sell', 'neg'] }, T5 = ['bad', 'weak', 'ok', 'fair', 'good'];
  const tint = v => cls(Math.abs(v) < 0.005 ? 0 : v);   // what reads as 0% gets no colour
  const px = v => cx.money(v).replace(/\.00$/, ''), step = (v, t) => t.findIndex(x => v < x);
  // what an average target says about the next 12 months, by how far it is from today's price
  const MOVES = ['A big drop', 'A drop', 'Little change', 'A rise', 'A big rise'];
  function loadForecast() {
    if (fcReq || !(S.stock && S.stock.analysts)) return;
    fcFail = false;
    fcReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/forecast`).then(j => { fc = j; }).catch(e => {
      fcFail = e.status !== 404;   // 404: no firm has published a call, which is an answer
      if (fcFail) fcReq = null; else fc = { firms: [], history: [] };
    }).then(forecast);
  }
  function forecast() {
    const c = ((S.stock && S.stock.analysts) || {}).consensus || {}, p = priceNow(), up = v => v && p ? v / p - 1 : null;
    const n = { buy: (c.strong_buy || 0) + (c.buy || 0), hold: c.hold || 0, sell: (c.sell || 0) + (c.strong_sell || 0) }, total = n.buy + n.hold + n.sell;
    const mean = c.rating_mean ?? (total ? ((c.strong_buy || 0) + 2 * (c.buy || 0) + 3 * n.hold + 4 * (c.sell || 0) + 5 * (c.strong_sell || 0)) / total : null);
    const say = fin(mean) ? SAY.find(x => mean < x[0]) : null, avg = c.target_mean, u = up(avg), top = fc && fc.top, on = fin(u) ? step(u, [-0.25, -0.1, 0.1, 0.25, Infinity]) : -1;
    const many = c.target_high > c.target_low, few = Math.max(total, c.analysts || 0) === 1;
    const some = !!(say || avg), chg = v => fin(v) ? ` <small class="${tint(v)}">${spct(v)}</small>` : '';
    const hist = (fc && fc.history) || [], firms = (fc && fc.firms) || [], wait = !fc && !fcFail,
      tg = firms.filter(f => f.target && (!many || (f.target >= c.target_low * 0.99 && f.target <= c.target_high * 1.01)));   // outside the published range: no longer counted, so out of date
    const sp = spread(tg.map(f => f.target));
    if (some) put($('pg-forecast'), topline('What does Wall Street expect?', on < 0 ? say[1] : MOVES[on], T5[on < 0 ? say[2] - 1 : on], few ? 'One analyst' : total > 1 ? `${total} analysts` : '') + stats([
      stat('Average target', avg ? cx.money(avg) + chg(u) : null, 'Where analysts expect the price to be in 12 months.'), many ? stat('Range', `${px(c.target_low)} to ${px(c.target_high)}`, 'The lowest and the highest target.') : '',
      sp ? stat('Agreement', `<span style="color:var(--k-${AGREE[sp.on][1]})">${AGREE[sp.on][0]}</span>`, `How close the targets are to each other. A typical one is ${pct(sp.off)} from the average.`) : '',
      top && top.n > 1 ? stat('Best-scored firms', cx.money(top.target) + chg(up(top.target)), `The average of ${top.n} firms with ${fc.top_stars} stars or more from Keyn, scored on how their past calls did against the S&P 500.`) : '']));
    show('pg-forecast', some);

    show('pg-fc', on >= 0 && (wait || hist.length > 1));
    if (on >= 0 && hist.length > 1) chart('forecast', 'pg-fc-chart', b => targets(b, { hist, c, p, tg }));
    else if (wait) $('pg-fc-chart').innerHTML = '<div class="pg-load">Loading…</div>';

    why(c, n, total, say, p, hist, tg, sp);
    show('pg-fc-firms', firms.length > 0 || fcFail);
    if (firms.length) firmTable(firms, up); else if (fcFail) put($('pg-fc-firms'), '<div class="pg-load">Each firm’s calls aren’t available right now. <button type="button" class="sk-read-more" data-retry>Try again</button></div>');
    $('pg-fc-firms').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if ('retry' in b.dataset) return loadForecast();
      if (b.dataset.k != null) { fcPick = b.dataset.k; fcAll = false; } else fcAll = !fcAll;
      forecast();
    };
  }
  // How far a typical target is from the average of all. The levels are from 91 large stocks (December 2026): a third
  // are within 8%, a third are more than 13% off. Fewer than five firms are too few to tell
  const AGREE = [['Low', 'weak-ink', 'weak'], ['Medium', 'ok-ink', 'ok'], ['High', 'good', 'good']];
  function spread(ts) {
    if (ts.length < 5) return null;
    const s = [...ts].sort((a, b) => a - b), avg = s.reduce((a, b) => a + b, 0) / s.length, off = s.reduce((a, t) => a + Math.abs(t - avg), 0) / s.length / avg;
    const q = f => { const i = (s.length - 1) * f, j = Math.floor(i); return s[j] + (s[Math.min(j + 1, s.length - 1)] - s[j]) * (i - j); };
    return { n: s.length, avg, off, lo: s[0], hi: s[s.length - 1], q1: q(0.25), q3: q(0.75), on: off > 0.13 ? 0 : off > 0.08 ? 1 : 2 };
  }
  // What the average rests on: how they rate it, how much they agree, which way their targets move, and how last year's
  // target turned out
  function why(c, n, total, say, p, hist, tg, sp) {
    const out = [], lbl = t => `<span class="kf-n">${esc(t)}</span>`;
    const bar = (l, w, k, v) => `<div class="kb-r"><span>${esc(l)}</span><span class="kb-t"><i class="${k}" style="width:${w ? Math.max(1.5, Math.min(100, w * 100)).toFixed(1) : 0}%"></i></span><b>${v}</b></div>`;
    const add = (title, tip, body, on, tn, words, a, b) => out.push(`<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h3><div class="kb-m">${body}</div>${K.meter(words.length, on, tn, words[on], a, b)}</div>`);
    if (total > 1 && say) {
      const old = (c.trend || []).filter(t => /^-\d+m$/.test(t.period)).map(t => ({ m: -parseInt(t.period, 10), b: (t.strongBuy || 0) + (t.buy || 0), all: (t.strongBuy || 0) + (t.buy || 0) + (t.hold || 0) + (t.sell || 0) + (t.strongSell || 0) })).filter(t => t.all > 1).sort((x, y) => y.m - x.m)[0];
      add('Is it a buy?', 'What analysts tell their clients to do with the stock. The verdict is the average of all of them.', lbl(`${total} analysts`) + Object.keys(RATE).map(k => bar(RATE[k][0], n[k] / total, RATE[k][1], n[k])).join('')
        + (old && total > 4 ? `<p class="fm-n">${pct(n.buy / total)} say buy, ${pct(n.buy / total) === pct(old.b / old.all) ? 'the same as' : `against ${pct(old.b / old.all)}`} ${old.m === 1 ? 'a month' : `${old.m} months`} ago.</p>` : ''), say[2] - 1, T5[say[2] - 1], ['Strong Sell', 'Sell', 'Hold', 'Buy', 'Strong Buy'], 'Sell', 'Buy');
    }
    if (sp) {
      // the track is the average with 60% either side for every stock, so a wide band means a wide spread
      const at = v => Math.max(0, Math.min(100, 50 + (v / sp.avg - 1) / 1.2 * 100)).toFixed(1), band = (a, b, k) => `<i class="${k}" style="left:${at(a)}%;right:${(100 - at(b)).toFixed(1)}%"></i>`, hi = tg.filter(f => f.target > p).length, lo = tg.length - hi, min = c.target_low || sp.lo, max = c.target_high || sp.hi;
      add('Do they agree?', 'How far apart the targets are. The darker band is the middle half of them, the mark is the average. The further apart, the less any one target means.', `<div class="ex-g">${lbl('Lowest to highest target')}<div class="ex-t">${band(min, max, '')}${band(sp.q1, sp.q3, 'mid')}<u></u></div><div class="ex-e"><span><b>${px(min)}</b></span><span><b>${px(max)}</b></span></div></div>
        <div class="ex-g">${lbl(`${sp.n} firms against today’s price`)}<div class="ex-ud" aria-hidden="true">${hi ? `<i class="good" style="flex:${hi}"></i>` : ''}${lo ? `<i class="bad" style="flex:${lo}"></i>` : ''}</div><div class="ex-e"><span><b>${hi}</b> higher</span><span><b>${lo}</b> lower</span></div></div><p class="fm-n">A typical target is ${pct(sp.off)} from the average.</p>`, sp.on, AGREE[sp.on][2], AGREE.map(x => x[0] + ' agreement'), 'Far apart', 'Close');
    }
    const rv = (fc && fc.revisions) || [], r = rv.find(x => x.days === 90);
    if (r) {
      const i = step(r.change, [-0.1, -0.02, 0.02, 0.1, Infinity]), top = Math.max(0.1, ...rv.map(x => Math.abs(x.change))), same = r.n - r.up - r.down;
      add('Are they raising their targets?', 'The same firms’ targets now and then. The verdict is from the past 3 months.', `<div class="ex-g">${lbl('Average change')}${rv.map(x => bar(x.days === 90 ? 'Past 3 months' : 'Past year', Math.abs(x.change) / top, Math.abs(x.change) < 0.005 ? 'g' : x.change < 0 ? 'neg' : 'gd', spct(x.change))).join('')}</div>
        <div class="ex-g">${lbl(`${r.n} firms, past 3 months`)}<div class="ex-ud" aria-hidden="true">${r.up ? `<i class="good" style="flex:${r.up}"></i>` : ''}${same ? `<i class="same" style="flex:${same}"></i>` : ''}${r.down ? `<i class="bad" style="flex:${r.down}"></i>` : ''}</div><div class="ex-e"><span><b>${r.up}</b> raised</span>${same ? `<span><b>${same}</b> unchanged</span>` : ''}<span><b>${r.down}</b> cut</span></div></div>`, i, T5[i], ['Cutting fast', 'Cutting', 'Holding steady', 'Raising', 'Raising fast'], 'Cutting', 'Raising');
    }
    // a target is for 12 months, so last year's can be checked against today's price
    const y = hist[0], ago = y && (Date.now() - Date.parse(y.d)) / 864e5;
    if (y && y.t && y.p && p && ago > 350 && ago < 380) {
      const v = y.t / p - 1, i = step(v, [-0.25, -0.1, 0.1, 0.25, Infinity]), top = Math.max(y.t, y.p, p);
      add('Were they right last year?', `The average target of ${y.n} firms a year ago was for about now. One year is a small test, so take it as a hint.`, lbl(`Average target, ${y.n} firms`) + bar('Price a year ago', y.p / top, 'g', cx.money(y.p)) + bar('They expected', y.t / top, 'v', cx.money(y.t)) + bar('Price today', p / top, 'g', cx.money(p)), i, ['weak', 'ok', 'good', 'ok', 'weak'][i], ['Far too low', 'Too low', 'About right', 'Too high', 'Far too high'], 'Too low', 'Too high');
    }
    put($('pg-fc-grid'), out.join('')); $('pg-fc-grid').className = 'kv-grid n' + (out.length || 1); show('pg-fc-why', out.length > 0);
  }
  function firmTable(firms, up) {
    const star = fc.top_stars || 4, is = k => f => !k || (k === 'top' ? f.stars >= star : f.rating === k);
    const kinds = [['', 'All'], ['buy', 'Buy'], ['hold', 'Hold'], ['sell', 'Sell'], ['top', 'Best-scored']].map(([k, l]) => [k, l, firms.filter(is(k)).length]).filter(x => x[2]);
    const rows = firms.filter(is(fcPick)), list = fcAll ? rows : rows.slice(0, 10), low = s => esc(String(s || '').toLowerCase());
    const did = f => f.action === 'up' && f.was ? `Upgraded from ${esc(f.was)}` : f.action === 'down' && f.was ? `Downgraded from ${esc(f.was)}` : f.action === 'init' ? 'Started coverage'
      : f.target && f.prior && f.target > f.prior ? `<span class="pg-om">target </span>raised from ${px(f.prior)}` : f.target && f.prior && f.target < f.prior ? `<span class="pg-om">target </span>cut from ${px(f.prior)}` : 'No change';
    put($('pg-fc-firms'), `<div class="sk-card-hdr"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr('Each firm’s latest call from the past 12 months. Not every call is made public, so there can be fewer here than analysts above.')}>What each firm says</span></h2><span class="sk-card-note"><a class="sk-ranklink" href="community.html#firms">Firm rankings</a></span></div>
      <div class="pg-chips" role="group" aria-label="Which firms">${kinds.map(([k, l, m]) => `<button type="button" class="pg-chip${k === fcPick ? ' on' : ''}" data-k="${k}" aria-pressed="${k === fcPick}">${l} ${m}</button>`).join('')}</div>
      <table class="sk-table pg-firms"><thead><tr><th>Firm</th><th>Rating</th><th>Target</th><th class="pg-om">Vs. today</th><th>Latest call</th></tr></thead><tbody>
      ${list.map(f => { const r = RATE[f.rating], v = up(f.target); return `<tr><td><b>${esc(f.firm)}</b>${f.stars ? `<small${cx.tipAttr(`Keyn’s score for this firm. Its last ${f.calls} calls ${f.beat < 0 ? 'trailed' : 'beat'} the S&P 500 by ${pct(Math.abs(f.beat))} on average, and ${pct(f.right)} of them came out ahead.`)}><i>★ ${f.stars.toFixed(1)}</i><span class="pg-om"> ${spct(f.beat)} vs. S&amp;P 500</span></small>` : ''}</td>
        <td><span class="pg-rate ${f.rating || ''}">${r ? r[0] : esc(f.grade || NA)}</span>${r && low(f.grade) !== f.rating ? `<small>${esc(f.grade)}</small>` : ''}</td>
        <td><b>${f.target ? cx.money(f.target) : NA}</b><small class="pg-on ${tint(v)}">${fin(v) ? spct(v) : ''}</small></td><td class="pg-om ${tint(v)}">${spct(v)}</td>
        <td><span class="pg-did">${did(f)}</span><small>${cx.date(f.at)}</small></td></tr>`; }).join('')}</tbody></table>
      ${rows.length > 10 ? `<button type="button" class="sk-read-more">${fcAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}`);
  }
  // The past year's price running into a column of price targets on the same scale. The column is split at today's price:
  // green above it, red below. All of it is the range, the solid part is the gap from today to the average
  function targets(box, { hist, c, p, tg }) {
    const W = Math.round(box.clientWidth), sm = W < 620, H = sm ? 290 : 350, T = 20, B = H - 34; if (W < 80) return;
    const avg = c.target_mean, lo = Math.min(c.target_low || avg, avg), hi = Math.max(c.target_high || avg, avg), many = hi > lo, u = avg / p - 1, flat = Math.abs(u) < 0.005;
    const wide = Math.max(...[lo, avg, hi].map(v => cx.money(v).length)) * (sm ? 9.3 : 11.2), LW = Math.ceil(wide + (sm ? 0 : 58)), cw = sm ? 46 : 132, gap = Math.max(sm ? 66 : 116, cx.money(p).length * (sm ? 8.2 : 10) + 12), x1 = W - LW - cw - gap - (sm ? 12 : 24), cl = x1 + gap;
    const pts = [...hist.map(x => ({ d: Date.parse(x.d + 'T16:00:00-05:00'), p: x.p })), { d: Date.now(), p }].filter((x, k, l) => k === l.length - 1 || x.d < l[l.length - 1].d);
    const vs = [...pts.map(x => x.p), lo, hi], a = Math.min(...vs), z = Math.max(...vs), pad = (z - a) * 0.04 || z * 0.05, Y = v => T + (z + pad - v) / (z - a + 2 * pad) * (B - T), X = d => (d - pts[0].d) / (pts[pts.length - 1].d - pts[0].d) * x1, f1 = v => v.toFixed(1);
    const y = Y(p), top = Math.min(Y(hi), y), bot = Math.max(Y(lo), y), ya = Y(avg), line = K.curve(pts.map(x => [X(x.d), Y(x.p)])), tn = u > 0 ? 'up' : 'dn', gapBy = Math.abs(avg - p), diff = (u > 0 ? '+' : '−') + px(sm && gapBy >= 10 ? Math.round(gapBy) : gapBy), tall = Math.abs(y - ya) >= 30 && (!sm || diff.length < 7);
    // the labels keep their order and stay clear of each other, inside the chart
    const lab = (many ? [['High', hi], ['Average', avg], ['Low', lo]] : [['Average', avg]]).map(([l, v]) => ({ l, v, y: Y(v) })), step = sm ? 38 : 48, mid = many ? 1 : 0;
    if (many) { lab[0].y = Math.min(lab[0].y, lab[1].y - step); lab[2].y = Math.max(lab[2].y, lab[1].y + step); }
    const off = Math.max(0, T + 6 - lab[0].y) - Math.max(0, lab[lab.length - 1].y - B + 12); lab.forEach(q => { q.y += off; });
    const ty = y < T + 44 ? [y + 19, y + 38] : [y - 28, y - 9], move = v => { const t = v / p - 1; return `<tspan class="pt-${Math.abs(t) < 0.005 ? 'na' : t > 0 ? 'up' : 'dn'}" dx="6">${spct(t)}</tspan>`; };
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Today’s price is ${cx.money(p)}. ${many ? `Price targets run from ${cx.money(lo)} to ${cx.money(hi)}, on average` : 'The price target is'} ${cx.money(avg)}, ${spct(u)} from today">
      <defs><linearGradient id="pt-g" class="kg-v" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient><clipPath id="pt-c"><rect x="${f1(cl)}" y="${f1(top)}" width="${cw}" height="${f1(Math.max(4, bot - top))}" rx="${sm ? 10 : 14}"/></clipPath></defs>
      <path d="${line}L${f1(x1)},${B}L0,${B}Z" fill="url(#pt-g)"/><path d="${line}" class="kn-l on"/>
      <g clip-path="url(#pt-c)"><rect x="${f1(cl)}" y="0" width="${cw}" height="${f1(y)}" class="pt-r up"/><rect x="${f1(cl)}" y="${f1(y)}" width="${cw}" height="${H}" class="pt-r dn"/>${flat ? '' : `<rect x="${f1(cl)}" y="${f1(Math.min(y, ya))}" width="${cw}" height="${f1(Math.max(3, Math.abs(y - ya)))}" class="pt-s ${tn}"/>`}</g>${tall && !flat ? `<text x="${f1(cl + cw / 2)}" y="${f1((y + ya) / 2 + 5)}" text-anchor="middle" class="pt-d">${diff}</text>` : ''}
      <line x1="${f1(x1)}" x2="${f1(cl + cw)}" y1="${f1(y)}" y2="${f1(y)}" class="pt-now"/>
      <text x="${f1(x1 + gap / 2)}" y="${f1(ty[0])}" text-anchor="middle" class="pt-l">Today</text><text x="${f1(x1 + gap / 2)}" y="${f1(ty[1])}" text-anchor="middle" class="pt-v">${cx.money(p)}</text>
      ${lab.map((q, k) => `<text x="${f1(cl + cw + (sm ? 12 : 24))}" y="${f1(q.y - (k === mid ? 7 : 5))}" class="pt-l">${q.l}</text><text x="${f1(cl + cw + (sm ? 12 : 24))}" y="${f1(q.y + 14)}" class="pt-v${k === mid ? ' a' : ''}">${cx.money(q.v)}${sm ? '' : move(q.v)}</text>`).join('')}
      <text x="0" y="${H - 8}" class="pt-l">${new Date(pts[0].d).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</text><text x="${f1(cl + cw / 2)}" y="${H - 8}" text-anchor="middle" class="pt-l">In 12 months</text>
      <line class="kx-cross" y1="${T}" y2="${B}"/><circle r="4.5" class="kx-hd main"/><line class="pt-at" x1="${f1(cl)}" x2="${f1(cl + cw)}"/></svg>`;
    // pointing at the year shows the price that day, at the column the firms with the nearest target
    const svg = box.firstChild, [cross, dot, at] = [svg.querySelector('.kx-cross'), svg.querySelector('.kx-hd'), svg.querySelector('.pt-at')], tip = tipFor(box, W), set = (el, o) => Object.entries(o).forEach(([k, v]) => el.setAttribute(k, v));
    const clear = () => { [cross, dot, at].forEach(e => e.classList.remove('on')); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = ev => {
      const b = svg.getBoundingClientRect(), mx = ev.clientX - b.left, my = ev.clientY - b.top; clear();
      if (mx <= x1) {
        const q = pts.reduce((m, n) => Math.abs(X(n.d) - mx) < Math.abs(X(m.d) - mx) ? n : m), xq = X(q.d);
        set(cross, { x1: xq, x2: xq }); set(dot, { cx: xq, cy: Y(q.p) }); cross.classList.add('on'); dot.classList.add('on');
        tip.show(xq < W / 2 ? xq + 12 : xq - 12, Math.max(0, Y(q.p) - 62), `<b>${cx.money(q.p)}</b><small>${new Date(q.d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</small>`);
      } else if (mx >= cl && mx <= cl + cw && tg.length) {
        const q = tg.reduce((m, n) => Math.abs(Y(n.target) - my) < Math.abs(Y(m.target) - my) ? n : m), same = tg.filter(n => n.target === q.target), yq = Y(q.target), h = 40 + 19 * Math.min(5, same.length), t0 = yq - 22;
        set(at, { y1: yq, y2: yq }); at.classList.add('on');
        tip.show(cl - 10, Math.max(0, t0 + h > ty[0] - 14 && t0 < ty[1] + 12 ? (yq < y ? ty[0] - 16 - h : ty[1] + 16) : t0), `<b>${px(q.target)} ${spct(q.target / p - 1)}</b>${same.slice(0, 4).map(n => `<span>${esc(n.firm)}</span>`).join('')}${same.length > 4 ? `<small>and ${same.length - 4} more</small>` : ''}`);
      }
    };
    svg.onpointerleave = clear;
  }

  // ── Keyn rating ─────────────────────────────────────────────────────────
  // /api/score/<sym>: seven sections scored 0–100 (50 = typical), weighed into one number; its rank among all stocks is
  // the rating. /api/stock/<sym>/ratings adds the sector rank and the technical and Wall Street ratings beside it
  const WORDS = ['Strong Sell', 'Sell', 'Hold', 'Buy', 'Strong Buy'], INK = ['bad', 'weak-ink', 'ok-ink', 'fair-ink', 'good'];
  const SEC = { Valuation: 'valuation', Profitability: 'profitability', Momentum: 'momentum', Growth: 'growth', 'Capital Allocation': 'capital', 'Financial Health': 'health', 'Estimate Revisions': 'revisions' };
  const ALL = ['Momentum', 'Estimate Revisions'];   // ranked against every stock, the rest against the sector
  const SIZE = { Mega: 'Mega caps', Large: 'Large caps', Mid: 'Mid caps', Small: 'Small caps', Micro: 'Micro caps', Nano: 'Nano caps' };
  const low = s => s.charAt(0) + s.slice(1).toLowerCase(), band = v => step(v, [30, 40, 60, 70, Infinity]);
  function rating() {
    const d = S.score, k = (S.ratings && S.ratings.keyn) || null, ok = !!(d && d.s && d.sec && d.weights), b = (d && d.backtest) || {};
    show('sk-score', ok); if (!ok) { show('kr-why', false); return show('kr-past', false); }
    const on = d.s <= 2 ? 0 : d.s === 3 ? 1 : d.s <= 7 ? 2 : d.s === 8 ? 3 : 4, r = k && k.rank, big = b.large && b.large.n, trend = fin(d.nr) && fin(d.n) ? d.nr - d.n : 0;
    put($('kr-top'), topline('What does Keyn think?', WORDS[on], T5[on], `Updated ${cx.date(d.as_of)}${d.cov < 0.5 ? ', limited data' : ''} <a class="sk-ranklink" href="screener.html?sort=keyn">View rankings</a>`) + stats([
      stat('Keyn rating', `${d.s} <small>of 10</small>`, `1 to 10, by where the stock ranks among all US stocks. Only the best and worst 2% get a 10 or a 1.${fin(d.cov) ? ` ${pct(d.cov)} of the data it uses is available for this stock.` : ''}`),
      fin(d.n) ? stat('Better than', `${Math.max(1, Math.min(99, Math.round(d.n / 10)))}% <small>of stocks</small>`, `Moves a little each night toward what the day’s data says, so one quiet day can’t change the rating.${Math.abs(trend) >= 8 ? ` It is ${trend > 0 ? 'rising' : 'falling'} now.` : ''}`) : '',
      r ? stat('Sector rank', `#${r.n} <small>of ${r.of}</small>`, `Its place among the rated stocks in ${esc(r.sector)}. #1 is the best.`) : '',
      d.L && big ? stat('Large-company rank', `#${d.L} <small>of ${big}</small>`, `Its place among the ${big} largest US stocks. #1 is the best.`) : '']));
    const parts = Object.entries(d.weights).filter(([n]) => fin(d.sec[n])).map(([n, w]) => ({ n, w, v: d.sec[n] })).sort((x, y) => (y.v - 50) * y.w - (x.v - 50) * x.w);
    chart('score', 'kr-pull', box => pull(box, parts));
    behind(d, k, on, b);
    past(d, b, on);
  }
  // Each section stands above or below the line of a typical company. Its width is how much it counts, so its area is
  // what it adds to the rating or takes away
  function pull(box, parts) {
    const W = Math.round(box.clientWidth), sm = W < 720, top = Math.max(25, ...parts.map(p => p.v - 50)), bot = Math.max(12, ...parts.map(p => 50 - p.v)), px1 = 250 / (top + bot);
    // live prices redraw the page every half minute; the same blocks are left alone, or an open tip would go
    const key = W + JSON.stringify(parts); if (box._key === key) return; box._key = key;
    const nm = p => `<b>${esc(low(p.n))}</b><small>Counts ${pct(p.w)}</small>`, bar = p => `--c:var(--k-${T5[band(p.v)]})`;
    box.innerHTML = sm ? `<div class="krb-l"><div class="krb-lh"><span>Hurts</span><span>Typical</span><span>Helps</span></div>${parts.map((p, i) => { const a = Math.abs(p.v - 50); return `<div class="krb-r" data-i="${i}" tabindex="0"><span class="krb-n">${nm(p)}</span><span class="krb-t"><i style="${bar(p)};height:${(6 + p.w * 90).toFixed(0)}px;${p.v >= 50 ? 'left' : 'right'}:50%;width:${Math.max(1, a).toFixed(1)}%"></i></span><b>${p.v}</b></div>`; }).join('')}</div>`
      : `<div class="krb" style="grid-template-columns:${parts.map(p => `minmax(0,${(p.w * 100).toFixed(1)}fr)`).join(' ')} 62px"><span class="krb-z" style="top:${(top * px1 + 26).toFixed(0)}px"><em>Typical</em></span>${parts.map((p, i) => { const up = p.v >= 50, h = Math.max(3, Math.abs(p.v - 50) * px1); return `<div class="krb-c" data-i="${i}" tabindex="0"><div class="krb-u" style="height:${(top * px1 + 26).toFixed(0)}px">${up ? `<b>${p.v}</b><i style="${bar(p)};height:${h.toFixed(0)}px"></i>` : ''}</div><div class="krb-d" style="height:${(bot * px1 + 26).toFixed(0)}px">${up ? '' : `<i style="${bar(p)};height:${h.toFixed(0)}px"></i><b>${p.v}</b>`}</div><span class="krb-n">${nm(p)}</span></div>`; }).join('')}</div>`;
    const tip = tipFor(box, W), hide = () => tip.hide();
    box.querySelectorAll('[data-i]').forEach(el => {
      const p = parts[el.dataset.i], go = () => { const x = el.offsetLeft; tip.show(sm ? 0 : x + el.offsetWidth / 2 < W / 2 ? x + el.offsetWidth + 8 : x - 8, sm ? el.offsetTop + el.offsetHeight : 26, facts(p)); };
      el.onpointerenter = el.onfocus = go; el.onpointerleave = el.onblur = hide;
    });
  }
  // The data points that say most about a section's score: its best where it helps, its worst where it hurts
  function facts(p) {
    const sec = S.sections && (S.sections.sections || []).find(x => x.key === SEC[p.n]), up = p.v >= 50, rows = ((sec && sec.rows) || []).filter(r => fin(r.value) && fin(r.score) && fin(r.median) && !/_score$/.test(r.key));
    const f = (r, v) => r.fmt === 'x' ? `${v.toFixed(Math.abs(v) >= 100 ? 0 : 1)}×` : r.fmt === 'int' ? v.toFixed(0) : r.fmt === 'ratio' ? v.toFixed(2) : `${v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`;
    const best = rows.sort((x, y) => up ? y.score - x.score : x.score - y.score).slice(0, 3);
    return `<b>${esc(low(p.n))}: ${p.v} of 100</b><small>50 is typical for ${ALL.includes(p.n) ? 'all stocks' : 'its sector'}</small>${best.length ? `<div class="krb-f"><small></small><small>${esc(cx.SYM)}</small><small>Sector</small>${best.map(r => `<span>${esc(r.name)}</span><em>${f(r, r.value)}</em><span>${f(r, r.median)}</span>`).join('')}</div>` : ''}`;
  }

  // What else to weigh: other ratings, the latest signs, what came next for stocks like it, and how badly it can go
  function behind(d, k, on, b) {
    const out = [], lbl = t => `<span class="kf-n">${t}</span>`, T3 = ['weak', 'ok', 'good'];
    const bar = (l, w, c, v) => `<div class="kb-r"><span>${l}</span><span class="kb-t"><i style="background:var(--k-${c});width:${Math.max(1.5, Math.min(100, w * 100)).toFixed(1)}%"></i></span><b>${v}</b></div>`;
    const add = (title, tip, body, n, at, tn, word, x, y) => out.push(`<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h3><div class="kb-m">${body}</div>${K.meter(n, at, tn, word, x, y)}</div>`);
    const R = S.ratings || {}, others = [['Keyn', on], ['Wall Street', R.wall_street && WORDS.indexOf(R.wall_street.label)], ['Price trend', R.technical && WORDS.indexOf(R.technical.label)]].filter(x => fin(x[1]) && x[1] >= 0);
    if (others.length > 1) {
      const v = others.map(x => x[1]), gap = Math.max(...v) - Math.min(...v), at = gap <= 1 ? 2 : gap === 2 ? 1 : 0;
      add('Do others agree?', 'Keyn’s rating next to the average of Wall Street’s analysts, and what the price alone says.', others.map(([l, i]) => bar(l, (i + 1) / 5, T5[i], WORDS[i])).join(''), 3, at, T3[at], ['They disagree', 'Partly', 'They agree'][at], 'Disagree', 'Agree');
    }
    // each sign counts +1, 0 or −1
    const q = d.k || {}, cap = (S.live && S.live.marketCap) ?? (S.stock && S.stock.quote && S.stock.quote.market_cap), signs = [], sign = (l, s, v, tip) => signs.push({ l, s, v, tip });
    if (fin(q.est)) sign('Profit estimates', q.est >= 0.6 ? 1 : q.est <= 0.4 ? -1 : 0, q.est >= 0.6 ? 'Raised' : q.est <= 0.4 ? 'Cut' : 'Mixed', 'How analysts changed their profit estimates over the past 90 days, compared with other stocks.');
    if (fin(q.ins_net_90)) { const n = q.ins_net_90, small = !n || (cap && Math.abs(n) / cap < 0.0002); sign('Insiders', small ? 0 : n > 0 ? 1 : -1, n ? `${n > 0 ? 'Bought' : 'Sold'} ${cx.big(Math.abs(n))}` : 'No trades', 'What insiders bought and sold on the open market over the past 90 days, net. Amounts under 0.02% of the company’s value count as neutral.'); }
    if (fin(q.si_pct)) sign('Bets against it', q.si_pct >= 0.1 ? -1 : q.si_pct < 0.03 ? 1 : 0, `${pct(q.si_pct, 1)} of shares`, 'Shares sold short. Under 3% is low, 10% or more is high.');
    if (q.news && fin(q.news.p)) sign('News', q.news.p >= 0.7 ? 1 : q.news.p <= 0.3 ? -1 : 0, q.news.p >= 0.7 ? 'Positive' : q.news.p <= 0.3 ? 'Negative' : 'Neutral', 'The tone of the past 30 days of news, compared with the 6 months before. It doesn’t count toward the rating.');
    if (signs.length > 1) {
      const m = signs.reduce((a, x) => a + x.s, 0) / signs.length, at = step(m, [-0.6, -0.3, 0.3001, 0.6, Infinity]);
      add('What are the latest signs?', 'What has happened around the stock lately. Not all of it counts toward the rating.', signs.map(x => `<div class="kb-r plain"><span class="sk-dotted"${cx.tipAttr(x.tip)}>${x.l}</span><b class="${x.s > 0 ? 'up' : x.s < 0 ? 'dn' : 'na'}">${x.v}</b></div>`).join(''), 5, at, T5[at], ['Negative', 'Mostly negative', 'Mixed', 'Mostly positive', 'Positive'][at], 'Negative', 'Positive');
    }
    // the test's stocks of this size: those with this rating, against all of them
    const tier = (b.by_score_tier || {})[d.z], me = tier && tier[d.s], from = String(b.period || '').split('–')[0];
    if (me && me.n >= 100) {
      const all = Object.values(tier), N = all.reduce((a, x) => a + x.n, 0), beat = all.reduce((a, x) => a + x.beat * x.n, 0) / N, e = me.beat - beat, at = step(e, [-0.06, -0.025, 0.025, 0.06, Infinity]), w = Math.max(me.beat, beat, 0.6), size = SIZE[d.z];
      add('What usually came next?', `What happened over the next 12 months to stocks this size with this rating, ${me.n.toLocaleString('en-US')} times since ${from}, including those that later went bust. A test on past data, not live results.`,
        lbl('Beat the S&amp;P 500 within a year') + bar(`${size} rated ${d.s}`, me.beat / w, 'v', pct(me.beat)) + bar(`All ${size.toLowerCase()}`, beat / w, 'g', pct(beat)) + `<p class="fm-n">Half of them ${me.median < 0 ? 'lost' : 'returned'} ${pct(Math.abs(me.median))} or more.</p>`, 5, at, T5[at], ['Worse', 'Slightly worse', 'About the same', 'Slightly better', 'Better'][at], 'Worse', 'Better');
    }
    const oc = (b.outcomes || {}).by_score, h = oc && oc[d.s] && oc[d.s].halved, all = b.outcomes && b.outcomes.All && b.outcomes.All.halved;
    if (fin(h) && fin(all)) {
      // by the worst 1 in 10 for its size where there are enough of them, else by how often its rating lost half; a company
      // more likely to fail than most is never low risk
      const bad = me && me.n >= 100 ? -me.p10 : null, at = Math.min({ 'Very high': 0, High: 1, Elevated: 2 }[d.f] ?? 3, 3 - (bad != null ? step(bad, [0.3, 0.4, 0.6, Infinity]) : step(h, [0.035, 0.12, 0.18, Infinity]))), w = Math.max(h, all) * 1.15, fail = k && k.failure && k.failure.level;
      add('How badly can it go?', 'How often stocks with this rating lost half their value within 12 months, in the same test on past data.',
        lbl('Lost half within a year') + bar(`Stocks rated ${d.s}`, h / w, h > all ? 'bad' : 'v', pct(h, 1)) + bar('All stocks', all / w, 'g', pct(all, 1)) + (bad != null || (fail && fail !== 'Low') ? `<p class="fm-n">${bad != null ? `The worst 1 in 10 this size lost ${pct(bad)} or more.` : ''}${fail && fail !== 'Low' ? ` The risk of the company failing is ${fail.toLowerCase()}.` : ''}</p>` : ''), 4, at, ['bad', 'weak', 'ok', 'good'][at], ['Very high risk', 'High risk', 'Medium risk', 'Low risk'][at], 'High', 'Low');
    }
    put($('kr-grid'), out.join('')); $('kr-grid').className = 'kv-grid n' + (out.length || 1); show('kr-why', out.length > 0);
  }

  // How past ratings did: what $10,000 became in each group, with this stock's group lit
  function past(d, b, on) {
    const pf = b.portfolios, G = ['Strong Sell', 'Sell or worse', 'Hold', 'Buy or better', 'Strong Buy'], st = pf && pf.stats, me = st && st[G[on]], peer = st && st[pf.peers], sp = st && st['S&P 500'];
    show('kr-past', !!(me && peer && sp)); if (!me || !peer || !sp) return;
    const from = b.period.split('–')[0], yr = v => pct(v, 1).replace('-', '−'), sg = v => `<span class="${tint(v)}">${spct(v, 1)}</span>`, e = me.vs_peers_yr, at = step(e, [-0.05, -0.005, 0.005, 0.05, Infinity]);
    put($('kr-past-top'), topline(`How did past ${WORDS[on]} ratings do?`, ['Far behind the average', 'Behind the average', 'Average', 'Ahead of the average', 'Far ahead of the average'][at], T5[at], `Test on past data, ${b.period}`) + stats([
      stat(`${G[on]}, a year`, yr(me.cagr), `The yearly return of owning every stock rated ${G[on]}, after trading costs.`),
      stat('Against all stocks', sg(e), 'A year, against owning every US stock worth $300M or more in equal amounts.'),
      stat('Against the S&amp;P 500', sg(me.vs_spy_yr), 'A year, against the S&P 500 with dividends. A few very large companies make up much of that index.'),
      stat('Worst fall', spct(me.max_dd), 'The largest fall from a high along the way.')]));
    const list = [...G.map((g, i) => ({ l: g, v: 1 + st[g].total, c: i === on ? T5[on] : '' })), { l: 'All stocks', v: 1 + peer.total, x: 1 }, { l: 'S&amp;P 500', v: 1 + sp.total }], top = Math.max(...list.map(x => x.v));
    put($('kr-grew'), `<span class="kf-n">What $10,000 became, ${b.period}</span><div class="kgw" role="img" aria-label="${list.map(x => `${x.l} $${Math.round(x.v * 1e4).toLocaleString('en-US')}`).join(', ')}">${list.map(x => `<div class="${x.c ? 'on ' : ''}${x.x ? 'x' : ''}"><div class="kgw-b"><b>$${Math.round(x.v * 100) * 100 >= 1e4 ? `${(x.v * 10).toFixed(1)}K` : (Math.round(x.v * 100) * 100).toLocaleString('en-US')}</b><i style="height:${(x.v / top * 190).toFixed(0)}px${x.c ? `;--c:var(--k-${x.c})` : ''}"></i></div><span>${x.l}</span></div>`).join('')}</div>`);
    const oc = b.outcomes || {}, hold = pf.hold || {}, B = oc['Buy or better'], Z = oc['Sell or worse'];
    put($('kr-how'), `Each section compares the stock’s data with other companies in its sector, or with all stocks for ${ALL.map(x => x.toLowerCase()).join(' and ')}. They count ${Object.entries(d.weights).sort((x, y) => y[1] - x[1]).map(([n, w]) => `${esc(low(n))} ${pct(w)}`).join(', ')}. Ratings are updated every night.
      The test bought every stock worth $300M or more with that rating in equal amounts, from ${from}, rebalanced monthly after ${pct(pf.cost, 1)} trading costs${hold['Buy or better'] ? `. Buy stocks were kept until they fell below ${hold['Buy or better']}, Strong Buy until below ${hold['Strong Buy']}` : ''}. It used only data known at the time and includes companies that later went bust or were bought out.${B && Z ? ` Stocks rated Buy or better beat the typical stock their size ${pct(B.beat_peers)} of the time over the next 12 months, those rated Sell or worse ${pct(Z.beat_peers)}.` : ''}${st[pf.ew] ? ` The S&amp;P 500 with every company in equal amounts returned ${yr(st[pf.ew].cagr)} a year.` : ''}${d.weights['Estimate Revisions'] ? ' Estimate revisions joined the rating in December 2026 and are not part of the test.' : ''}
      Past results don’t guarantee future returns. <a href="stock.html?s=%5EKEYN">See the Keyn Top Rated index</a>.`);
  }

  // ── Management ──────────────────────────────────────────────────────────
  // Who is in charge and whether they founded it, how often they miss what was expected of them,
  // what happens to the share count, and what insiders do with their own money
  let ld = null, ldReq = null, ldFail = false;
  function loadLeaders() {
    if (ldReq) return;
    ldFail = false;
    ldReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/leaders`).then(j => { ld = j; }).catch(() => { ldFail = true; ldReq = null; }).then(() => { S = cx.get(); management(); draw('management'); });
  }
  const person = s => (s || '').replace(/\s+/g, ' ').replace(/^(Mr|Ms|Mrs|Dr|Prof|Sir)\.?\s/, '').trim();
  // SEC forms put the surname first: "TETER TIMOTHY S." is Timothy S. Teter. Firms and two-word surnames stay as filed
  const filed = s => {
    const w = (s || '').trim().split(/\s+/).map(x => x === x.toUpperCase() && !/^(LLC|LP|II|III|IV)$/.test(x) ? x[0] + x.slice(1).toLowerCase() : x), tail = /^(jr|sr|ii|iii|iv)\.?$/i.test(w[w.length - 1]) ? w.pop() : '';
    const flip = w.length > 1 && w.length < 4 && !/\b(llc|lp|inc|corp|trust|fund|partners|capital|holdings?|group|company|co|ltd|plc|management|foundation)\b/i.test(s) && !/^(van|von|de|del|della|di|da|la|le|el|st|ter|den|dos|du)$/i.test(w[0]);
    return [...(flip ? [...w.slice(1), w[0]] : w), tail].filter(Boolean).join(' ');
  };
  const both = (l, f) => l.length && l.every(x => x != null) ? l.map(f).join(' and ') : null;
  const isCeo = o => /\bCEO\b|chief executive/i.test(o.title || '') && !/(CEO|chief executive( officer)?) of (?!the (company|board))/i.test(o.title);
  function management() {
    const ppl = ((S.prof && S.prof.profile && S.prof.profile.officers) || []).filter(o => o.name).sort((a, b) => isCeo(b) - isCeo(a)), known = !!ld || ldFail;
    const own = S.prof && S.prof.stats && S.prof.stats.insiders_pct;
    // the chief executive
    const ceos = ld && ld.ceos.length ? ld.ceos : ppl.filter(isCeo).slice(0, 1).map(o => ({ ...o, name: person(o.name) }));
    show('mg-ceo', known && ceos.length > 0);
    if (known && ceos.length) {
      const by = ((ld && ld.founders) || []).slice(0, 3), f = ld && ld.founder, now = new Date().getFullYear(), yrs = ceos.map(c => c.since || null);
      put($('mg-ceo'), topline(ceos.length > 1 ? 'Chief executives' : 'Chief executive', ceos.map(c => c.name).join(' and '), 'ink') + stats([
        f == null ? '' : stat('Founder still in charge', f ? 'Yes' : `No${by.length ? `<small class="mg-by">Founded by ${esc(by.join(', ').replace(/, ([^,]*)$/, ' and $1'))}</small>` : ''}`),
        stat('In charge since', both(yrs, y => y) && both(yrs, y => y) + (yrs.length === 1 && now - yrs[0] > 0 ? `<small class="mg-by">${now - yrs[0]} year${now - yrs[0] === 1 ? '' : 's'}</small>` : '')),
        stat('Age', both(ceos.map(c => c.age || null), a => a)),
        stat('Pay last year', both(ceos.map(c => c.pay || null), p => cx.pay(p)), 'Salary, bonus and other pay in the latest yearly report. Stock awards are often not counted.'),
        stat('Held by insiders', fin(own) ? pct(own, own < 0.1 ? 1 : 0) : null, 'The share of the company its executives and directors own.')]));
    }
    // reported against expected
    const rec = (ld ? ld.eps.map(x => ({ l: x.l, e: x.e, a: x.a }))
      : ((S.prof && S.prof.earnings && S.prof.earnings.history) || []).map(x => { const m = /^(\d)Q(\d{4})$/.exec(x.quarter || ''); return { l: m ? `Q${m[1]} ${m[2]}` : x.quarter || '', e: x.estimate, a: x.actual }; }))
      .filter(x => fin(x.a) && fin(x.e)).map(x => ({ ...x, miss: Math.round(x.a * 100) < Math.round(x.e * 100), s: x.e ? (x.a - x.e) / Math.abs(x.e) : 0 }));
    const n = rec.length, miss = rec.filter(x => x.miss).length;
    show('mg-eps', known && n > 1);
    if (known && n > 1) {
      put($('mg-eps-top'), topline('Do they miss earnings?', miss ? `${miss} of ${n}` : 'Never', miss / n <= 0.15 ? 'good' : miss / n <= 0.35 ? 'ok' : 'bad'));
      const TOP = 0.5, eps = v => K.perShare(v, cx.homeCur() || K.epsCur(S.stock)), at = i => rec[i == null ? n - 1 : i];
      chart('management', 'mg-eps-chart', b => K.figure(b, { title: `Last ${n} quarters`, tip: 'Earnings per share each quarter, above or below what analysts expected.', when: i => at(i).l,
        read: i => [{ k: 'Reported', v: eps(at(i).a), d: spct(at(i).s, 1), dc: at(i).miss ? 'dn' : 'up' }, { k: 'Expected', v: eps(at(i).e) }],
        draw: (box, pick) => K.cols(box, { items: rec, series: [{ v: rec.map(x => Math.max(-TOP, Math.min(TOP, x.s))), look: 'solid' }], axis: v => spct(v, Math.abs(v * 100 % 1) > 0.01 && Math.abs(v * 100 % 1) < 0.99 ? 1 : 0), top: n <= 8 ? i => spct(rec[i].s) : null, H: 210, label: 'Reported earnings against expected, by quarter', pick }) }));
    }
    // share count
    const sh = shareRun(); show('mg-shares', sh.length > 2);
    if (sh.length > 2) {
      const last = sh.slice(-6), a = Math.pow(last[last.length - 1].shares / last[0].shares, 1 / (last.length - 1)) - 1;   // a year, over the last five
      put($('mg-shares-top'), topline('Are they diluting you?', a < 0.005 ? 'No' : a < 0.03 ? 'Slightly' : 'Yes', a < 0.005 ? 'good' : a < 0.03 ? 'ok' : 'bad'));
      chart('management', 'mg-shares-chart', b => sharesFig(b, sh, 'Number of shares'));
    }
    show('mg-two', (known && n > 1) || sh.length > 2); $('mg-two-g').className = 'kv-grid' + (known && n > 1 && sh.length > 2 ? '' : ' n1');
    // insiders
    const t = S.stock && S.stock.insider_summary, on = !!(t && t.first_trade); show('mg-ins', on);
    if (on) {
      // by the day of the trade: up to 8 quarters in the chart, the answer from the last 4, each trade of the picked one beside it
      const q = t.quarters || [], tot = l => l.reduce((a, r) => ({ buys: a.buys + r.buys, sells: a.sells + r.sells }), { buys: 0, sells: 0 }), all = tot(q), { buys: buy, sells: sell } = tot(q.slice(-4));
      const at = r => new Date(r.start + 'T12:00:00'), qn = r => `Q${Math.floor(at(r).getMonth() / 3) + 1} ${at(r).getFullYear()}`, cash = v => v ? cx.big(v) : '$0', n = k => k ? `${k} ${k === 1 ? 'person' : 'people'}` : '', any = !!(all.buys || all.sells);
      const since = q.length > 4 ? 'Based on the last 4 quarters' : q.length > 3 ? 'Last 4 quarters' : t.quarters_from ? 'Since ' + new Date(t.quarters_from + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
      put($('mg-ins'), topline('Are insiders buying?', buy > sell ? 'Yes' : sell ? 'No, selling' : 'No trades', buy > sell ? 'good' : 'ok', since)
        + (any ? '<div class="kv-grid"><div id="mg-ins-q"></div><div id="mg-ins-l"></div></div>' : ''));
      if (any) {
        chart('management', 'mg-ins-q', b => K.figure(b, { title: 'Bought and sold each quarter',
          read: i => { const r = i == null ? all : q[i]; return [{ k: 'Bought', sw: 'gd', v: cash(r.buys), d: n(r.buyers) }, { k: 'Sold', sw: 'r', v: cash(r.sells), d: n(r.sellers) }]; },
          when: i => i == null ? (q.length > 1 ? `Last ${q.length} quarters` : '') : qn(q[i]) + (i === q.length - 1 ? ' so far' : ''),
          draw: (box, pick) => K.cols(box, { items: q.map(r => ({ l: box.clientWidth < 560 && q.length > 4 ? qn(r).replace(' 20', ' ’') : qn(r) })), mode: 'split', series: [{ v: q.map(r => r.buys), look: 'good' }, { v: q.map(r => -r.sells), look: 'solid' }], axis: v => cash(Math.abs(v)), H: 260, label: `What insiders bought and sold on the market. ${q.map(r => `${qn(r)}: bought ${cash(r.buys)}, sold ${cash(r.sells)}`).join('. ')}`, pick }) }));
        trades(q.slice().reverse(), qn);
      }
    }
    show('pg-people', ppl.length > 0);
    if (ppl.length) put($('pg-people-table'), `<thead><tr><th>Name</th><th>Role</th><th>Age</th><th>Pay last year</th></tr></thead><tbody>${ppl.map(o =>
      `<tr><td><b>${esc((ceos.find(c => c.filed === o.name) || {}).name || person(o.name))}</b></td><td>${esc(o.title || NA)}</td><td>${o.age || NA}</td><td>${o.pay ? cx.pay(o.pay) : NA}</td></tr>`).join('')}</tbody>`);
  }

  // Every buy and sale of one quarter, newest first
  let tr = null, trReq = null, trFail = false, trQ = null, trAll = false;
  function trades(q, qn) {
    const box = $('mg-ins-l'); if (!box) return;
    if (!tr && !trReq) { trFail = false; trReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/insider-trades`).then(j => { tr = j.trades || []; }).catch(() => { trFail = true; trReq = null; }).then(() => paint()); }
    const paint = () => {
      const on = q.find(r => r.start === trQ) || q.find(r => r.buys || r.sells) || q[0], rows = (tr || []).filter(x => x.quarter === on.start), list = trAll ? rows : rows.slice(0, 6), held = (on.trades || rows.length) - rows.length;
      put(box, `<div class="kf-t mg-tr-t">Each buy and sale</div>${q.length > 1 ? `<div class="mg-qs" role="group" aria-label="Quarter">${q.map(r => `<button type="button" class="pg-chip${r === on ? ' on' : ''}" data-q="${r.start}" aria-pressed="${r === on}">${qn(r).replace(' 20', ' ’')}</button>`).join('')}</div>` : ''}`
        + (trFail ? '<p class="mg-tr-n">These could not be loaded. <button type="button" class="sk-read-more" data-retry>Try again</button></p>' : !tr ? '<p class="mg-tr-n">Loading…</p>' : !rows.length ? `<p class="mg-tr-n">No insider bought or sold on the market in ${qn(on)}.</p>`
          : list.map(x => `<div class="mg-tr"><span><b>${esc(filed(x.owner_name))}</b><small>${esc(x.relationship || '')}</small></span><span><b class="${x.code === 'P' ? 'up' : 'dn'}">${x.code === 'P' ? 'Bought' : 'Sold'} ${x.value ? cx.big(x.value) : NA}</b><small>${x.shares ? `${Math.round(x.shares).toLocaleString('en-US')} shares${x.value ? ` at ${cx.money(x.value / x.shares)}` : ''}<i> · </i>` : ''}${cx.date(x.trade_date)}</small></span></div>`).join('')
            + (rows.length > 6 ? `<button type="button" class="sk-read-more" data-all>${trAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : '') + (trAll && held > 0 ? `<p class="mg-tr-n">And ${held} earlier in the quarter.</p>` : '')));
      box.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.q) { trQ = b.dataset.q; trAll = false; paint(); const o = box.querySelector('.pg-chip.on'); if (o) o.focus({ preventScroll: true }); } else if (b.dataset.all != null) { trAll = !trAll; paint(); } else if (b.dataset.retry != null) trades(q, qn); };
    };
    paint();
  }

  // ── Short interest ──────────────────────────────────────────────────────
  function shorts() {
    const si = S.extras && S.extras.short_interest, h = ((si && si.history) || []).filter(x => fin(x.pct));
    show('pg-short', h.length > 3);
    if (h.length < 4) return;
    const day = (d, o) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', o), avg = si.avg_pct, n = h.length - 1, f = v => v.toFixed(2) + '%';
    const items = h.map((x, i) => ({ l: h[i + 1] && h[i + 1].date.slice(0, 7) === x.date.slice(0, 7) ? '' : day(x.date, { month: 'short', year: '2-digit' }).replace(' ', ' ’'), t: day(x.date, { month: 'short', day: 'numeric', year: 'numeric' }) }));
    chart('short', 'pg-short-chart', b => K.figure(b, { title: 'Past year', read: i => [{ k: 'Sold short', sw: 'v', v: f(h[i == null ? n : i].pct) }, avg ? { k: 'Year’s average', sw: 'g', v: f(avg) } : null], when: i => items[i == null ? n : i].t,
      draw: (box, pick) => K.lines(box, { items, series: [{ name: 'Sold short', v: h.map(x => x.pct), look: 'main' }, ...(avg ? [{ name: 'Average', v: h.map(() => avg), look: 'grey' }] : [])], ends: false, axis: v => +v.toFixed(2) + '%', fmt: f, H: 280, label: 'Share of the company sold short over the past year', pick }) }));
  }

  // ── Seasonals ───────────────────────────────────────────────────────────
  let seas = null, seasReq = null;
  function loadSeasonals() {
    if (seasReq) return; const el = $('pg-seasonals');
    put(el, '<div class="pg-load">Loading…</div>');
    seasReq = cx.getJSON(`/api/chart?symbol=${encodeURIComponent(cx.SYM)}&interval=1mo&range=10y`).then(j => {
      const r = j && j.chart && j.chart.result && j.chart.result[0], cl = (r && r.indicators.quote[0].close) || [], tz = (r && r.meta && r.meta.exchangeTimezoneName) || 'America/New_York';
      const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric' }), by = {};
      ((r && r.timestamp) || []).forEach((t, i) => { if (!fin(cl[i])) return; const o = {}; f.formatToParts(new Date(t * 1000)).forEach(p => { o[p.type] = +p.value; }); by[o.year * 12 + o.month - 1] = cl[i]; });   // the last bar of a month wins
      const keys = Object.keys(by).map(Number).sort((a, b) => a - b), m = [];
      keys.forEach(k => { if (by[k - 1] > 0) m.push({ y: Math.floor(k / 12), m: k % 12, r: by[k] / by[k - 1] - 1, live: k === keys[keys.length - 1] }); });
      seas = m; drawSeasonals();
    }).catch(() => { seasReq = null; put(el, '<div class="pg-load">Price history isn’t available right now.</div>'); });
  }
  function drawSeasonals() {
    const el = $('pg-seasonals'), years = [...new Set(seas.map(x => x.y))].sort((a, b) => b - a);
    const done = seas.filter(x => !x.live);   // the running month isn't over: shown, never averaged
    const st = MONTHS.map((_, i) => { const v = done.filter(x => x.m === i).map(x => x.r); return { n: v.length, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, up: v.filter(x => x > 0).length }; });
    const good = st.map((s, i) => ({ ...s, i })).filter(s => s.n >= 3);
    if (good.length < 12) return put(el, '<div class="pg-load">It takes 3 years of trading to show how the months compare. This one hasn’t traded that long.</div>');
    const best = good.reduce((a, b) => b.avg > a.avg ? b : a), worst = good.reduce((a, b) => b.avg < a.avg ? b : a), cur = st[new Date().getMonth()], ci = new Date().getMonth(), nx = st[(ci + 1) % 12];
    const mx = Math.max(...seas.map(x => Math.abs(x.r)), 0.01), cap = Math.min(mx, 0.2);
    const cell = (v, x) => fin(v) ? `<td class="${v >= 0 ? 'up' : 'dn'}${x && x.live ? ' live' : ''}" style="--a:${(Math.min(1, Math.abs(v) / cap) * 0.62 + 0.06).toFixed(2)}"${x && x.live ? ' title="Month so far"' : ''}>${spct(v, 1).replace('%', '')}</td>` : '<td class="na"></td>';
    const total = y => { const v = seas.filter(x => x.y === y); return v.length > 1 ? v.reduce((a, x) => a * (1 + x.r), 1) - 1 : null; };
    const t = (l, s, i) => stat(l, `${FULL[i]} <small class="${cls(s.avg)}">${spct(s.avg, 1)}</small>`, `Up in ${s.up} of ${s.n} years.`);
    put(el, `${topline('Seasonals')}${stats([t('Best month', best, best.i), t('Worst month', worst, worst.i), t('This month', cur, ci), t('Next month', nx, (ci + 1) % 12)])}
      <div class="kv-panel" id="pg-seas-chart"></div>
      <div class="kv-panel"><h3 class="kf-t">Every month, in %</h3><div class="sk-table-wrap"><table class="pg-heat"><thead><tr><th></th>${MONTHS.map(m => `<th>${m}</th>`).join('')}<th>Year</th></tr></thead><tbody>
      ${years.map(y => `<tr><th>${y}</th>${MONTHS.map((_, i) => { const x = seas.find(z => z.y === y && z.m === i); return cell(x && x.r, x); }).join('')}${(v => `<td class="pg-yr ${cls(v)}">${spct(v, 0).replace('%', '')}</td>`)(total(y))}</tr>`).join('')}
      <tr class="avg"><th>Average</th>${st.map(s => cell(s.avg)).join('')}<td></td></tr><tr class="ups"><th>Years up</th>${st.map(s => `<td>${s.n ? Math.round(s.up / s.n * 100) + '%' : ''}</td>`).join('')}<td></td></tr></tbody></table></div></div>`);
    const back = Math.max(...st.map(x => x.n));
    chart('seasonals', 'pg-seas-chart', b => K.figure(b, { title: 'Average by month', tip: `The average price change in each month over the last ${back} years, without dividends. What happened before may not happen again.`,
      read: i => { const k = i == null ? ci : i; return [{ k: FULL[k], v: spct(st[k].avg, 1), c: cls(st[k].avg), d: `up in ${st[k].up} of ${st[k].n} years` }]; },
      draw: (box, pick) => K.cols(box, { items: MONTHS.map(m => ({ l: box.clientWidth < 460 ? m[0] : m })), series: [{ v: st.map(x => x.avg), look: 'soft' }], axis: v => spct(v), top: k => spct(st[k].avg, 1), H: 250, label: 'Average return by calendar month', pick }) }));
  }

  // ── Options ─────────────────────────────────────────────────────────────
  let opt = null, optReq = null, optDate = '', optAll = false;
  const optDay = (s, o = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(s * 1000).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  function loadOptions(date) {
    const el = $('pg-options'); if (!date && optReq) return;
    if (!opt) put(el, '<div class="pg-load">Loading…</div>'); else el.classList.add('busy');
    const want = optDate = date || '';
    optReq = cx.getJSON(`/api/options?symbol=${encodeURIComponent(cx.SYM)}${want ? '&date=' + want : ''}`).then(j => {
      if (want !== optDate) return;   // a later pick is on its way
      const r = j && j.optionChain && j.optionChain.result && j.optionChain.result[0];
      if (!r || !r.options || !r.options.length) throw new Error('empty');
      opt = r; el.classList.remove('busy'); drawOptions();
    }).catch(() => { el.classList.remove('busy'); if (want !== optDate) return; if (!opt) { optReq = null; put(el, '<div class="pg-load">Options aren’t available right now.</div>'); } });
  }
  function drawOptions() {
    const el = $('pg-options'), o = opt.options[0], p = priceNow() || (opt.quote && opt.quote.regularMarketPrice), exp = o.expirationDate, pc = S.extras && S.extras.put_call;
    const by = {}; (o.calls || []).forEach(c => { (by[c.strike] = by[c.strike] || {}).c = c; }); (o.puts || []).forEach(c => { (by[c.strike] = by[c.strike] || {}).p = c; });
    let ks = Object.keys(by).map(Number).sort((a, b) => a - b);
    const atm = ks.filter(k => by[k].c && by[k].p).reduce((a, k) => a == null || Math.abs(k - p) < Math.abs(a - p) ? k : a, null);
    const mid = x => x ? (x.bid > 0 && x.ask > 0 ? (x.bid + x.ask) / 2 : x.lastPrice) : null;
    const move = atm != null && p ? (mid(by[atm].c) + mid(by[atm].p)) / p : null, days = Math.max(0, Math.ceil((exp * 1000 - Date.now()) / 864e5));
    const at = ks.findIndex(k => k >= p), total = ks.length;
    if (!optAll && total > 20) { const i = at < 0 ? total : at; const a = Math.max(0, Math.min(total - 20, i - 10)); ks = ks.slice(a, a + 20); }
    const n = v => fin(v) ? v.toLocaleString('en-US') : NA, px = v => fin(v) ? v.toFixed(2) : NA, iv = x => x && x.impliedVolatility > 0.005 ? pct(x.impliedVolatility) : NA;
    const quoted = x => x && (x.bid > 0 || x.ask > 0);   // outside trading hours there are no quotes
    const side = (x, itm) => [`<td class="${itm ? 'itm' : ''}"><b>${px(x && x.lastPrice)}</b></td>`, `<td class="${itm ? 'itm ' : ''}pg-om">${quoted(x) ? px(x.bid) : NA}</td>`, `<td class="${itm ? 'itm ' : ''}pg-om">${quoted(x) ? px(x.ask) : NA}</td>`, `<td class="${itm ? 'itm ' : ''}pg-om">${n(x && x.volume)}</td>`, `<td class="${itm ? 'itm' : ''}">${n(x && x.openInterest)}</td>`, `<td class="${itm ? 'itm ' : ''}">${iv(x)}</td>`];
    const H = ['Last', 'Bid', 'Ask', 'Volume', 'Open', 'IV'], th = (l, i) => `<th class="${i > 0 && i < 4 ? 'pg-om' : ''}">${l}</th>`;
    const lean = pc && pc.oi_ratio ? (pc.oi_ratio > 1.1 ? 'More bets on a fall' : pc.oi_ratio < 0.7 ? 'More bets on a rise' : 'Evenly split') : null;
    let marked = false;
    put(el, `${topline('Options')}${stats([
        fin(move) ? stat(`Expected move by ${optDay(exp, { month: 'short', day: 'numeric' })}`, `±${pct(move, 1)}`, 'How far traders are paying for the price to move, up or down, before these options expire.') : '',
        fin(move) ? stat('Expected range', `${cx.money(p * (1 - move))} to ${cx.money(p * (1 + move))}`) : '', days ? stat('Expires in', `${days} <small>day${days === 1 ? '' : 's'}</small>`) : stat('Expires', 'Today'),
        atm != null && iv(by[atm].c) !== NA ? stat('Implied volatility', iv(by[atm].c), 'The yearly price swing these options are priced for, at the current price.') : '',
        pc && pc.oi_ratio ? stat('Puts per call', `${pc.oi_ratio.toFixed(2)} <small>${lean}</small>`, 'Puts gain when the price falls, calls when it rises.') : ''])}
      <div class="pg-obar"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr('Shaded contracts are already worth something if used today. Prices are up to 15 minutes old.')}>Option chain</span></h2><label>Expires <select id="pg-exp" aria-label="Expiry date">${(opt.expirationDates || [exp]).map(d => `<option value="${d}"${d === exp ? ' selected' : ''}>${optDay(d)}</option>`).join('')}</select></label></div>
      <div class="sk-table-wrap"><table class="pg-chain"><thead>${[6, 3].map(n2 => `<tr class="g g${n2}"><th colspan="${n2}">Calls</th><th></th><th colspan="${n2}">Puts</th></tr>`).join('')}<tr>${H.map(th).reverse().join('')}<th class="k">Strike</th>${H.map(th).join('')}</tr></thead><tbody>
      ${ks.map(k => { const line = !marked && k >= p; if (line) marked = true; const x = by[k]; return (line ? `<tr class="now"><td colspan="3" class="pg-om"></td><td colspan="3"></td><td class="k"><span>${cx.money(p)}</span></td><td colspan="3"></td><td colspan="3" class="pg-om"></td></tr>` : '') + `<tr>${side(x.c, k < p).reverse().join('')}<td class="k">${k % 1 ? k.toFixed(2) : k}</td>${side(x.p, k > p).join('')}</tr>`; }).join('')}</tbody></table></div>
      ${total > 20 ? `<button type="button" class="sk-read-more" id="pg-oall">${optAll ? 'Show fewer strikes' : `Show all ${total} strikes`}</button>` : ''}`);
    $('pg-exp').onchange = e => loadOptions(e.target.value);
    const all = $('pg-oall'); if (all) all.onclick = () => { optAll = !optAll; drawOptions(); };
  }

  // ── Filings ─────────────────────────────────────────────────────────────
  let fil = null, filReq = null, filKind = '', filAll = false;
  const KINDS = [['', 'All'], ['earnings', 'Earnings'], ['annual', 'Annual reports'], ['quarterly', 'Quarterly reports'], ['news', 'Company news'], ['proxy', 'Votes and pay'], ['offering', 'New stock or debt'], ['holder', 'Big investors']];
  function loadFilings() {
    if (filReq) return; const el = $('pg-filings');
    put(el, '<div class="pg-load">Loading…</div>');
    filReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/filings`).then(j => { fil = j; drawFilings(); })
      .catch(e => { filReq = null; put(el, `<div class="pg-load">${e.status === 404 ? 'No SEC filings for this company.' : 'SEC filings aren’t available right now.'}</div>`); });
  }
  function drawFilings() {
    const el = $('pg-filings'), all = fil.filings || [], has = KINDS.filter(([k]) => !k || all.some(f => f.kind === k)), rows = all.filter(f => !filKind || f.kind === filKind), show30 = filAll ? rows : rows.slice(0, 30);
    put(el, `<div class="sk-card-hdr"><h2 class="sk-card-title">SEC filings</h2><span class="sk-card-note"><a class="sk-ranklink" href="${esc(fil.all_url)}" target="_blank" rel="noopener">All on SEC.gov</a></span></div>
      <div class="pg-chips" role="group" aria-label="Kind of filing">${has.map(([k, l]) => `<button type="button" class="pg-chip${k === filKind ? ' on' : ''}" data-k="${k}" aria-pressed="${k === filKind}">${l}</button>`).join('')}</div>
      ${show30.length ? `<ul class="pg-fl">${show30.map(f => `<li><a href="${esc(f.url)}" target="_blank" rel="noopener"><span class="pg-ff">${esc(f.form)}</span><span class="pg-ft"><b>${esc(f.title)}</b>${f.period && (f.kind === 'annual' || f.kind === 'quarterly') ? `<small>Period ended ${cx.date(f.period)}</small>` : ''}</span><time>${cx.date(f.filed)}</time></a></li>`).join('')}</ul>` : '<div class="pg-load">No filings.</div>'}
      ${rows.length > 30 ? `<button type="button" class="sk-read-more" data-more>${filAll ? 'Show fewer' : `Show ${rows.length - 30} more`}</button>` : ''}`);
    el.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => { filKind = b.dataset.k; filAll = false; drawFilings(); }; });
    const more = el.querySelector('[data-more]'); if (more) more.onclick = () => { filAll = !filAll; drawFilings(); };
  }

  // ── Ideas: members' written analysis ────────────────────────────────────
  let ideaReq = null;
  function loadIdeas() {
    if (ideaReq || !window.KC) return; const el = $('pg-ideas'), write = `<a class="cm-btn ink" href="thesis.html?s=${encodeURIComponent(cx.SYM)}">Write analysis</a>`;
    el.classList.add('cm');
    put(el, '<div class="pg-load">Loading…</div>');
    ideaReq = KC.api('/api/theses?limit=20&symbol=' + encodeURIComponent(cx.SYM), { auth: KC.signedIn() }).then(t => {
      const it = (t && t.theses) || [];
      put(el, it.length ? `<div class="sk-card-hdr"><h2 class="sk-card-title">Ideas</h2>${write}</div><div class="cm-calls">${it.map(KC.thesisRow).join('')}</div>`
        : `<div class="pg-empty"><b>No written analysis of ${esc(cx.SYM)} yet</b><p>Make the case to buy, hold or sell. It stays on the record and is scored against the S&amp;P 500.</p>${write}</div>`);
    }).catch(() => { ideaReq = null; put(el, '<div class="pg-load">Ideas aren’t available right now.</div>'); });
  }

  // ── Driver ──────────────────────────────────────────────────────────────
  const PAGES = [forecast, rating, management, shorts];
  const OPEN = { forecast: loadForecast, management: loadLeaders, seasonals: loadSeasonals, options: () => loadOptions(), filings: loadFilings, ideas: loadIdeas };
  function render() {
    if (!cx || cx.isOther) return;
    S = cx.get();
    PAGES.forEach(f => { try { f(); } catch (e) { console.error('[stock-pages]', f.name, e); } });   // one page's bad data must not take down the rest
    show('pg-options', !!(S.extras && S.extras.put_call));
    show('pg-filings', !!(S.stock && !S.stock.is_etf && S.stock.fundamentals));
  }
  function draw(page) { Object.entries(drawn).forEach(([id, [p, fn]]) => { const b = $(id); if (p === page && b && b.offsetParent) fn(b); }); }
  window.KeynPages = {
    init(c) { cx = c; esc = c.esc; },
    render, draw,
    open(page) { if (!cx) return; S = cx.get(); if (OPEN[page]) OPEN[page](); draw(page); },
  };
})();
