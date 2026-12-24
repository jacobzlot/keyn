/**
 * Stock page: the pages built from several sources at once (window.KeynPages).
 *
 *   Business > Management           who runs it, and how well they use the money
 *   Valuation > Forecast            Wall Street's targets and ratings, firm by firm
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
  function ticks(lo, hi, n) {
    const raw = (hi - lo) / n || 1, mag = Math.pow(10, Math.floor(Math.log10(raw))), st = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw * 0.999);
    const out = []; for (let v = Math.ceil(lo / st - 1e-9) * st; v <= hi + st * 1e-6; v += st) out.push(Math.abs(v) < st * 1e-6 ? 0 : v);
    return out;
  }
  function tipFor(box, W, H) {
    const tip = document.createElement('div'); tip.className = 'pg-tip'; tip.hidden = true; box.appendChild(tip);
    return { show(x, y, html) { tip.innerHTML = html; tip.hidden = false; const w = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(W - w, x - w / 2)) + 'px'; tip.style.top = Math.max(0, y - tip.offsetHeight - 10) + 'px'; }, hide() { tip.hidden = true; } };
  }
  const legend = (id, items) => put($(id), items.map(([c, l]) => `<span><i class="pg-key ${c}"></i>${esc(l)}</span>`).join(''));

  // ── Forecast: Wall Street's targets and ratings ─────────────────────────
  // stock.analysts has the averages; /api/stock/<sym>/forecast adds each firm's call and a year of targets
  let fc = null, fcReq = null, fcFail = false, fcPick = '', fcAll = false;
  const SAY = [[1.5, 'Strong Buy', 5], [2.5, 'Buy', 4], [3.5, 'Hold', 3], [4.5, 'Sell', 2], [9, 'Strong Sell', 1]];
  const RATE = { buy: ['Buy', 'pg-rb', 'gd'], hold: ['Hold', 'pg-rh', 'g2'], sell: ['Sell', 'pg-rs', 'r'] };
  const tint = v => cls(Math.abs(v) < 0.005 ? 0 : v);   // what reads as 0% gets no colour
  const px = v => cx.money(v).replace(/\.00$/, '');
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
    const say = fin(mean) ? SAY.find(x => mean < x[0]) : null, avg = c.target_mean, u = up(avg), top = fc && fc.top;
    const many = c.target_high > c.target_low, few = Math.max(total, c.analysts || 0) === 1;
    const some = !!(say || avg), chg = v => fin(v) ? ` <small class="${tint(v)}">${spct(v)}</small>` : '';
    if (some) put($('pg-forecast'), topline('What Wall Street says', say && say[1], say ? ['', 'bad', 'bad', 'ok', 'good', 'good'][say[2]] : '', few ? 'One analyst' : total > 1 ? `${total} analysts` : '') + stats([
      stat('Average target', avg ? cx.money(avg) + chg(u) : null, 'Where analysts expect the price to be in 12 months.'), many ? stat('Highest', cx.money(c.target_high) + chg(up(c.target_high))) : '', many ? stat('Lowest', cx.money(c.target_low) + chg(up(c.target_low))) : '',
      top && top.n > 1 ? stat('Best-scored firms', cx.money(top.target) + chg(up(top.target)), `The average of ${top.n} firms with ${fc.top_stars} stars or more from Keyn, scored on how their past calls did against the S&P 500.`) : '']));
    show('pg-forecast', some);

    // Price target: the year behind and the year ahead on one time scale
    const hist = (fc && fc.history) || [], wait = !fc && !fcFail;
    show('pg-fc', !!avg && (wait || hist.length > 1));
    if (avg && hist.length > 1) {
      const last = hist[hist.length - 1];
      const line = hist.filter(x => x.t).length > 7 && last.t && Math.abs(last.t / avg - 1) <= 0.1;   // the firms we can see must speak for the whole average
      chart('forecast', 'pg-fc-chart', b => outlook(b, { hist, c, p, line }));
      legend('pg-fc-legend', [['ln', cx.SYM], line ? ['ln av', 'Average target'] : null, many ? ['cone', 'From the lowest to the highest target'] : null].filter(Boolean));
    } else if (wait) $('pg-fc-chart').innerHTML = '<div class="pg-load">Loading…</div>';

    // Ratings now and by month
    const firms = (fc && fc.firms) || [],
      tg = firms.filter(f => f.target && (!many || (f.target >= c.target_low * 0.99 && f.target <= c.target_high * 1.01)));   // outside the published range: no longer counted, so out of date
    $('pg-fc-two').classList.toggle('one', !(total > 1 && tg.length > 2));   // before drawing: it sets the charts' width
    show('pg-fc-two', total > 1 || tg.length > 2);
    const months = (c.trend || []).filter(t => /^(0|-\d+)m$/.test(t.period)).sort((a, b) => parseInt(a.period, 10) - parseInt(b.period, 10));
    show('pg-fc-rate', total > 1);
    if (total > 1) {
      put($('pg-fc-split'), Object.keys(RATE).map(k => `<span class="kf-k"><span class="kf-n"><i class="ksw ${RATE[k][2]}"></i>${RATE[k][0]}</span><b>${n[k]}</b><em>${pct(n[k] / total)}</em></span>`).join(''));
      // one bar per analyst, this month on top and the months before it underneath
      const at = t => { const d = new Date(); return MONTHS[new Date(d.getFullYear(), d.getMonth() + parseInt(t.period, 10), 1).getMonth()]; };
      const rows = [['Now', [n.buy, n.hold, n.sell]], ...months.filter(t => t.period !== '0m').reverse().map(t => [at(t), [(t.strongBuy || 0) + (t.buy || 0), t.hold || 0, (t.sell || 0) + (t.strongSell || 0)]])].filter(([, v]) => v.some(Boolean));
      const most = Math.max(...rows.map(([, v]) => v[0] + v[1] + v[2]));
      put($('pg-fc-months'), rows.map(([l, v], i) => `<div class="pa-r${i ? '' : ' now'}"><span>${l}</span><div class="pa" role="img" aria-label="${v[0]} buy, ${v[1]} hold, ${v[2]} sell" style="grid-template-columns:repeat(${most},minmax(0,1fr))">${Object.keys(RATE).map((k, j) => `<i class="${RATE[k][1]}"></i>`.repeat(v[j])).join('')}</div></div>`).join(''));
    }

    // Each firm's target against today's price, then the calls themselves
    show('pg-fc-spread', tg.length > 2);
    if (tg.length > 2) {
      chart('forecast', 'pg-fc-dots', b => dots(b, tg, p));
      legend('pg-fc-dotkey', Object.keys(RATE).filter(k => tg.some(f => f.rating === k)).map(k => ['rd ' + RATE[k][1], RATE[k][0]]));
    }
    show('pg-fc-firms', firms.length > 0 || fcFail);
    if (firms.length) firmTable(firms, up); else if (fcFail) put($('pg-fc-firms'), '<div class="pg-load">Each firm’s calls aren’t available right now. <button type="button" class="sk-read-more" data-retry>Try again</button></div>');
    $('pg-fc-firms').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if ('retry' in b.dataset) return loadForecast();
      if (b.dataset.k != null) { fcPick = b.dataset.k; fcAll = false; } else fcAll = !fcAll;
      forecast();
    };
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
  // The price for a year back, then the range of targets for a year ahead
  function outlook(box, { hist, c, p, line }) {
    const W = Math.round(box.clientWidth), sm = W < 620, H = sm ? 280 : 360, wide = cx.money(c.target_high || c.target_mean).length * 8.4, L = 50, R = Math.ceil(16 + wide + (sm ? 0 : 52)), T = 28, B = H - 28, day = 864e5;
    if (W < 80) return;
    const now = Date.now(), pts = hist.map(x => ({ d: Date.parse(x.d + 'T16:00:00-05:00'), p: x.p, t: x.t, n: x.n })).filter(x => x.d < now);
    pts.push({ d: now, p, t: pts[pts.length - 1].t, n: pts[pts.length - 1].n });
    const ends = [['High', c.target_high, 'e'], ['Average', c.target_mean, 'a'], ['Low', c.target_low, 'e']].filter((x, i) => x[1] && (i === 1 || c.target_high > c.target_low));
    const vs = [...pts.map(x => x.p), ...(line ? pts.map(x => x.t).filter(Boolean) : []), ...ends.map(x => x[1])], a = Math.min(...vs), z = Math.max(...vs), pad = (z - a) * 0.07 || z * 0.05;
    const lo = Math.max(0, a - pad), hi = z + pad, d0 = pts[0].d, d1 = now + 365 * day, X = d => L + 4 + (d - d0) / (d1 - d0) * (W - L - R - 4), Y = v => T + (hi - v) / (hi - lo) * (B - T);
    const path = (k, l) => { let on = false; return l.map(x => { if (!x[k]) { on = false; return ''; } const q = `${on ? 'L' : 'M'}${X(x.d).toFixed(1)},${Y(x[k]).toFixed(1)}`; on = true; return q; }).join(''); };
    const xn = X(now), xe = X(d1), yn = Y(p), when = (d, o) => new Date(d).toLocaleDateString('en-US', o || { month: 'short', year: 'numeric' });
    // end labels: kept apart, inside the box
    const gap = sm ? 32 : 36, ys = ends.map(x => Y(x[1]));
    if (ys.length === 3) { ys[0] = Math.min(ys[0], ys[1] - gap); ys[2] = Math.max(ys[2], ys[1] + gap); }
    const shift = Math.max(0, T - 4 - ys[0]) - Math.max(0, ys[ys.length - 1] - (B - 8)); ys.forEach((_, i) => { ys[i] += shift; });
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price over the past year and analysts’ price targets for the next: ${ends.map(x => `${x[0].toLowerCase()} ${cx.money(x[1])}`).join(', ')}">
      ${ticks(lo, hi, 4).map(v => `<line x1="${L}" x2="${xe}" y1="${Y(v)}" y2="${Y(v)}" class="pg-gl"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="pg-ax">${px(v)}</text>`).join('')}
      ${ends.length === 3 ? `<path d="M${xn},${yn}L${xe},${Y(ends[0][1])}V${Y(ends[2][1])}Z" class="pg-cone"/>` : ''}
      <line x1="${xn}" x2="${xn}" y1="${T}" y2="${B}" class="pg-now"/>
      ${ends.map(x => `<line x1="${xn}" y1="${yn}" x2="${xe}" y2="${Y(x[1])}" class="pg-to ${x[2]}"/><circle cx="${xe}" cy="${Y(x[1])}" r="${x[2] === 'a' ? 4.5 : 3}" class="pg-end ${x[2]}"/>`).join('')}
      ${line ? `<path d="${path('t', pts)}" class="pg-line"/>` : ''}<path d="${path('p', pts)}" class="pg-price"/><circle cx="${xn}" cy="${yn}" r="4.5" class="pg-pdot"/>
      ${ends.map((x, i) => `<text x="${xe + 12}" y="${ys[i] - 3}" class="pg-ax">${x[0]}</text><text x="${xe + 12}" y="${ys[i] + 14}" class="pg-ev${x[2] === 'a' ? ' a' : ''}">${cx.money(x[1])}${sm ? '' : `<tspan dx="6" class="${tint(x[1] / p - 1)}">${spct(x[1] / p - 1)}</tspan>`}</text>`).join('')}
      <text x="${xn}" y="${T - 10}" text-anchor="middle" class="pg-dl">Today ${cx.money(p)}</text>
      <text x="${X(d0)}" y="${H - 6}" class="pg-ax">${when(d0)}</text><text x="${xe}" y="${H - 6}" text-anchor="end" class="pg-ax">${when(d1)}</text>
      <line class="pg-x" y1="${T}" y2="${B}" visibility="hidden"/><circle r="4" class="pg-pdot" visibility="hidden"/><circle r="4" class="pg-dot" visibility="hidden"/></svg>`;
    const svg = box.firstChild, x = svg.querySelector('.pg-x'), cs = [...svg.querySelectorAll('circle')].slice(-2), tip = tipFor(box, W, H), vis = (e, on) => e.setAttribute('visibility', on ? 'visible' : 'hidden');
    svg.onpointermove = svg.onpointerdown = e => {
      const px = e.clientX - svg.getBoundingClientRect().left, on = px <= xn + 6;
      if (!on) { tip.hide(); [x, ...cs].forEach(k => vis(k, false)); return; }
      const q = pts.reduce((m, b) => Math.abs(X(b.d) - px) < Math.abs(X(m.d) - px) ? b : m), xq = X(q.d), t = line && q.t;
      x.setAttribute('x1', xq); x.setAttribute('x2', xq); vis(x, true);
      [[cs[0], q.p], [cs[1], t]].forEach(([k, v]) => { if (v) { k.setAttribute('cx', xq); k.setAttribute('cy', Y(v)); } vis(k, !!v); });
      tip.show(xq, Math.min(Y(q.p), t ? Y(t) : 1e9), `<b>${when(q.d, { month: 'short', day: 'numeric', year: 'numeric' })}</b><span>Price <em>${cx.money(q.p)}</em></span>${t ? `<span>Average target <em>${cx.money(t)}</em></span><small>${q.n} firms</small>` : ''}`);
    };
    svg.onpointerleave = () => { tip.hide(); [x, ...cs].forEach(k => vis(k, false)); };
  }
  // One dot per firm along the price scale, stacked where they would overlap
  function dots(box, tg, p) {
    const W = Math.round(box.clientWidth), r = W < 460 ? 6 : 8, d = r * 2 + 2, L = r + 14, xs = tg.map(f => f.target);
    if (W < 80) return;
    const a = Math.min(...xs, p), z = Math.max(...xs, p), pad = (z - a) * 0.03 || 1, lo = a - pad, hi = z + pad, X = v => L + (v - lo) / (hi - lo) * (W - 2 * L), rowsX = [];
    const at = [...tg].sort((m, n) => m.target - n.target).map(f => { const x = X(f.target); let k = rowsX.findIndex(e => x - e >= d); if (k < 0) k = rowsX.push(0) - 1; rowsX[k] = x; return { f, x, k }; });
    const H = Math.max(150, rowsX.length * d + 84), B = H - 28, xp = X(p), side = xp < 56 ? 'start' : xp > W - 56 ? 'end' : 'middle';
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${tg.length} firms’ price targets, from ${cx.money(Math.min(...xs))} to ${cx.money(Math.max(...xs))}">
      <line x1="0" x2="${W}" y1="${B}" y2="${B}" class="pg-gl z"/>${ticks(lo, hi, W < 460 ? 3 : 5).filter(v => X(v) > 16 && X(v) < W - 16).map(v => `<text x="${X(v)}" y="${H - 8}" text-anchor="middle" class="pg-ax">${px(v)}</text>`).join('')}
      <line x1="${xp}" x2="${xp}" y1="22" y2="${B}" class="pg-now"/><text x="${side === 'start' ? 0 : side === 'end' ? W : xp}" y="14" text-anchor="${side}" class="pg-dl">Today ${cx.money(p)}</text>
      ${at.map(({ f, x, k }, i) => `<circle cx="${x.toFixed(1)}" cy="${B - r - 3 - k * d}" r="${r}" class="${(RATE[f.rating] || [0, 'pg-b0'])[1]} pg-fd" data-i="${i}"/>`).join('')}</svg>`;
    const tip = tipFor(box, W, H), svg = box.firstChild;
    svg.onpointermove = svg.onpointerdown = e => {
      const b = svg.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, gapTo = o => Math.hypot(o.x - mx, B - r - 3 - o.k * d - my);
      const o = at.reduce((m, n) => gapTo(n) < gapTo(m) ? n : m), f = o.f;
      svg.querySelectorAll('.pg-fd.on').forEach(c => c.classList.remove('on'));
      if (gapTo(o) > 22) return tip.hide();   // a target larger than the dot, for fingers
      svg.querySelector(`[data-i="${at.indexOf(o)}"]`).classList.add('on');
      tip.show(o.x, B - r - 3 - o.k * d - r, `<b>${esc(f.firm)}</b><span><em>${cx.money(f.target)}</em> ${spct(f.target / p - 1)}</span><small>${f.rating ? RATE[f.rating][0] + ', ' : ''}${cx.date(f.at)}</small>`);
    };
    svg.onpointerleave = () => { tip.hide(); svg.querySelectorAll('.pg-fd.on').forEach(c => c.classList.remove('on')); };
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
  const PAGES = [forecast, management, shorts];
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
