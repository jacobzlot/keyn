/**
 * Stock page: the pages built from several sources at once (window.KeynPages).
 *
 *   Business > Management           who runs it, and how well they use the money
 *   Valuation > Forecast            Wall Street's targets and ratings, firm by firm
 *   Valuation > Keyn rating         Keyn's own rating: what it is made of, and how past ratings did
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
  let fc = null, fcReq = null, fcFail = false, fcPick = '', fcSort = 0, fcAll = false;
  const SAY = [[1.5, 'Strong Buy', 5], [2.5, 'Buy', 4], [3.5, 'Hold', 3], [4.5, 'Sell', 2], [9, 'Strong Sell', 1]];
  const RATE = { buy: ['Buy', 'gd'], hold: ['Hold', 'g'], sell: ['Sell', 'neg'] }, T5 = ['worst', 'bad', 'ok', 'good', 'best'];
  const tint = v => cls(Math.abs(v) < 0.005 ? 0 : v);   // what reads as 0% gets no colour
  const px = v => cx.money(v).replace(/\.00$/, ''), step = (v, t) => t.findIndex(x => v < x);
  // what an average target says about the next 12 months, by how far it is from today's price
  const MOVE_AT = [-0.25, -0.1, 0.1, 0.25, Infinity], MOVES = ['A big drop', 'A drop', 'Little change', 'A rise', 'A big rise'];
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
    const say = fin(mean) ? SAY.find(x => mean < x[0]) : null, avg = c.target_mean, u = up(avg), top = fc && fc.top, on = fin(u) ? step(u, MOVE_AT) : -1;
    const many = c.target_high > c.target_low, few = Math.max(total, c.analysts || 0) === 1;
    const some = !!(say || avg), chg = v => fin(v) ? ` <small class="${tint(v)}">${spct(v)}</small>` : '';
    const hist = (fc && fc.history) || [], firms = (fc && fc.firms) || [], wait = !fc && !fcFail,
      tg = firms.filter(f => f.target && (!many || (f.target >= c.target_low * 0.99 && f.target <= c.target_high * 1.01)));   // outside the published range: no longer counted, so out of date
    const sp = spread(tg.map(f => f.target));
    if (some) put($('pg-forecast'), topline('What does Wall Street expect?', on < 0 ? say[1] : MOVES[on], T5[on < 0 ? say[2] - 1 : on], few ? 'One analyst' : total > 1 ? `${total} analysts` : '') + stats([
      stat('Average target', avg ? cx.money(avg) + chg(u) : null, 'Where analysts expect the price to be in 12 months.'), many ? stat('Range', `${px(c.target_low)} to ${px(c.target_high)}`, 'The lowest and the highest target.') : '',
      sp ? stat('Agreement', `<span style="color:var(--k-${AGREE[sp.on][1]})">${AGREE[sp.on][0]}</span>`, `How close the targets are to each other. A typical one is ${pct(sp.off)} from the average.`) : '',
      top && top.n > 1 ? stat('Best-scored firms', cx.money(top.target) + chg(up(top.target)), `The average of ${top.n} firms with a K score of ${fc.top_k} or more. It ranks firms from 0 to 100 on how their past calls did against the S&P 500.`) : '']));
    show('pg-forecast', some);

    show('pg-fc', on >= 0 && (wait || hist.length > 1));
    if (on >= 0 && hist.length > 1) chart('forecast', 'pg-fc-chart', b => targets(b, { hist, c, p, tg }));
    else if (wait) $('pg-fc-chart').innerHTML = '<div class="pg-load">Loading…</div>';

    why(c, n, total, say, p, hist, tg, sp);
    show('pg-fc-firms', firms.length > 0 || fcFail);
    if (firms.length) firmList(firms, up, p); else if (fcFail) put($('pg-fc-firms'), '<div class="pg-load">Each firm’s calls aren’t available right now. <button type="button" class="sk-read-more" data-retry>Try again</button></div>');
    $('pg-fc-firms').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if ('retry' in b.dataset) return loadForecast();
      if (b.dataset.k != null) { fcPick = b.dataset.k; fcAll = false; } else if (b.dataset.o) fcSort = +b.dataset.o; else if ('all' in b.dataset) fcAll = !fcAll; else return;
      forecast();
    };
  }
  // How far a typical target is from the average of all. The levels are from 91 large stocks (December 2026): a third
  // are within 8%, a third are more than 13% off. Fewer than five firms are too few to tell
  const AGREE = [['Low', 'bad', 'bad'], ['Medium', 'ok-ink', 'ok'], ['High', 'good', 'good']];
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
      add('Were they right last year?', `The average target of ${y.n} firms a year ago was for about now. One year is a small test, so take it as a hint.`, lbl(`Average target, ${y.n} firms`) + bar('Price a year ago', y.p / top, 'g', cx.money(y.p)) + bar('They expected', y.t / top, 'v', cx.money(y.t)) + bar('Price today', p / top, 'g', cx.money(p)), i, ['bad', 'ok', 'good', 'ok', 'bad'][i], ['Far too low', 'Too low', 'About right', 'Too high', 'Far too high'], 'Too low', 'Too high');
    }
    put($('pg-fc-grid'), out.join('')); $('pg-fc-grid').className = 'kv-grid n' + (out.length || 1); show('pg-fc-why', out.length > 0);
  }
  // Every firm's latest call: a bar from today's price to its target, all on one scale. The pale part is what a cut took off
  function firmList(firms, up, p) {
    const is = k => f => !k || (k === 'top' ? f.k >= fc.top_k : f.rating === k), low = s => String(s || '').toLowerCase();
    const kinds = [['', 'All'], ['buy', 'Buy'], ['hold', 'Hold'], ['sell', 'Sell'], ['top', 'Best-scored']].map(([k, l]) => [k, l, firms.filter(is(k)).length]).filter(x => x[2]);
    const rows = firms.filter(is(fcPick)); if (fcSort) rows.sort((a, b) => (b.target || 0) - (a.target || 0));
    const list = fcAll ? rows : rows.slice(0, 10), cut = f => f.target && f.prior > f.target * 1.001, raised = f => f.target && f.prior && f.target > f.prior * 1.001;
    const did = f => f.action === 'up' && f.was ? ['up', `Upgraded from ${f.was}`] : f.action === 'down' && f.was ? ['dn', `Downgraded from ${f.was}`] : f.action === 'init' ? ['', 'Started coverage']
      : raised(f) ? ['up', `Target raised from ${px(f.prior)}`] : cut(f) ? ['dn', `Target cut from ${px(f.prior)}`] : ['', 'No change'];
    const who = f => ({ name: f.firm, firm: true, k: f.k, right: f.right == null ? null : f.right * 100, beat: f.beat == null ? null : f.beat * 100, calls: f.calls, rank: f.rank,
      on: { symbol: cx.SYM, calls: [f, ...(f.before || [])].map(c => ({ at: cx.date(c.at), rating: RATE[c.rating] ? c.rating : '', word: RATE[c.rating] ? RATE[c.rating][0] : c.grade, target: c.target ? px(c.target) : '', did: did(c).map((w, i) => i ? w.replace(/^Target (.)/, (_, x) => x.toUpperCase()) : w) })) } });
    // the scale is the same whatever is picked; one far-off target doesn't squeeze the rest
    const us = firms.map(f => up(f.target)).filter(fin).sort((a, b) => a - b), q9 = us[Math.floor((us.length - 1) * 0.9)] || 0;
    const hi = Math.max(0.1, Math.min(us[us.length - 1] || 0, Math.max(0.5, q9 * 1.5))), lo = Math.min(0, us[0] || 0), X = v => (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 100, z = X(0);
    const span = (a, b) => `left:${Math.min(a, b).toFixed(2)}%;width:${Math.abs(b - a).toFixed(2)}%`;
    const bar = f => { const v = up(f.target); if (!fin(v)) return '<span class="fr-no">No target given</span>'; const was = cut(f) ? up(f.prior) : null, t = v < -0.1 ? 'bad' : v < 0.1 ? 'ok' : 'good';   // how far is the bar's length
      return `${was != null && was > 0 ? `<i class="fr-was" style="${span(z, X(was))}"></i>` : ''}<i class="fr-b ${t}${v > hi ? ' far' : ''}" style="${span(z, X(v))}"></i>`; };
    put($('pg-fc-firms'), `<div class="sk-card-hdr"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr('Each firm’s latest call from the past 12 months. Not every call is made public, so there can be fewer here than analysts above.')}>What each firm says</span></h2><span class="sk-card-note"><a class="sk-ranklink" href="community.html#firms">Firm rankings</a></span></div>
      <div class="fr-top"><div class="pg-chips" role="group" aria-label="Which firms">${kinds.map(([k, l, m]) => `<button type="button" class="pg-chip${k === fcPick ? ' on' : ''}" data-k="${k}" aria-pressed="${k === fcPick}">${l} ${m}</button>`).join('')}</div>
        <div class="fr-sort" role="group" aria-label="Order">${['Newest', 'Highest target'].map((l, i) => `<button type="button" data-o="${i}" aria-pressed="${i === fcSort}">${l}</button>`).join('')}</div></div>
      <div class="fr-h" aria-hidden="true"><span>Firm</span><span>Rating</span><span class="fr-ax"><b style="${z < 14 ? 'left:0' : `left:${z.toFixed(2)}%;transform:translateX(-50%)`}">Today ${cx.money(p)}</b>${list.some(f => cut(f) && up(f.prior) > 0) ? '<span class="fr-key"><i></i>Cut from the last target</span>' : ''}</span><span>Target</span><span>Latest call</span></div>
      <ul class="fr-l">${list.map(f => { const r = RATE[f.rating], v = up(f.target), [c, w] = did(f), a = who(f); return `<li><div class="fr-w"${KScore.attr(a)}><span class="fr-av" aria-hidden="true">${esc(KScore.initials(f.firm))}</span><span><a href="${esc(KScore.firmUrl(f.firm))}">${esc(f.firm)}</a>${f.k != null ? KScore.chip(a, { bare: true }) : ''}</span></div>
        <div class="fr-r"><b class="${f.rating || ''}">${r ? r[0] : esc(f.grade || NA)}</b>${r && low(f.grade) !== f.rating ? `<small>${esc(f.grade)}</small>` : ''}</div>
        <div class="fr-t" style="--z:${z.toFixed(2)}%">${bar(f)}</div>
        <div class="fr-p"><b>${f.target ? cx.money(f.target) : NA}</b><small class="${tint(v)}">${fin(v) ? spct(v) : ''}</small></div>
        <div class="fr-d"><span class="${c}">${esc(w)}</span><small>${cx.date(f.at)}</small></div></li>`; }).join('')}</ul>
      ${rows.length > 10 ? `<button type="button" class="sk-read-more" data-all>${fcAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}`);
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
  // /api/score/<sym>: seven factors scored 0–100 (50 = typical), weighed into one number; its rank among all stocks is
  // the rating. /api/stock/<sym>/ratings adds the sector rank and the technical and Wall Street ratings beside it
  const WORDS = ['Strong Sell', 'Sell', 'Hold', 'Buy', 'Strong Buy'], INK = ['worst', 'bad', 'ok-ink', 'good', 'best'];
  // In the order they stand around the score: its name here, the key in the sector data, a word per level, and the facts that
  // can explain it (row, what it says, the sector's figure), the plainest first. way: 1 where the factor is strong, −1 where
  // it is weak, 0 where it is average, so good news is never given as the reason for a poor score
  const p1 = v => { const a = Math.abs(v * 100); return `${a.toFixed(a < 9.95 ? 1 : 0).replace(/\.0$/, '')}%`; }, x1 = v => v.toFixed(v < 9.95 ? 1 : 0).replace(/\.0$/, ''), sp1 = v => (v < 0 ? '−' : '') + p1(v), up1 = v => (p1(v) === '0%' ? '' : v < 0 ? '−' : '+') + p1(v);
  const cents = v => Math.abs(v) < 0.995 ? `${Math.round(Math.abs(v) * 100)} cent${Math.round(Math.abs(v) * 100) === 1 ? '' : 's'}` : `$${Math.abs(v).toFixed(2)}`, moved = (v, a, b) => `${v < 0 ? b : a} ${p1(v)}`, five = (a, b) => [`Very ${a}`, a[0].toUpperCase() + a.slice(1), 'Average', b[0].toUpperCase() + b.slice(1), `Very ${b}`];
  const FACTORS = [
    ['Profitability', 'Profitability', 'profitability', five('low', 'high'), [['net_margin', v => v < 0 ? `Loses ${cents(v)} on every $1 of sales` : `Keeps ${cents(v)} of every $1 of sales`, v => (v < 0 ? '−' : '') + cents(v)], ['roic', v => v > 0 && `Earns ${p1(v)} a year on the money invested in it`, sp1], ['fcf_margin', v => v > 0 && `Turns ${p1(v)} of sales into free cash`, sp1]]],
    ['Growth', 'Growth', 'growth', five('slow', 'fast'), [['rev_growth', v => `Sales ${moved(v, 'grew', 'fell')} in a year`, up1], ['rev_fwd', v => `Sales are expected to ${moved(v, 'grow', 'fall')} this year`, up1], ['eps_growth', v => `Profit per share ${moved(v, 'grew', 'fell')} in a year`, up1], ['rev_3y', v => `Sales ${moved(v, 'grew', 'fell')} a year over 3 years`, up1]]],
    ['Momentum', 'Momentum', 'momentum', five('weak', 'strong'), [['perf_1y', v => `The price is ${moved(v, 'up', 'down')} in a year`, up1], ['perf_6m', v => `The price is ${moved(v, 'up', 'down')} in 6 months`, up1], ['off_high', v => `${p1(v)} below its high of the past year`, p1], ['perf_3m', v => `The price is ${moved(v, 'up', 'down')} in 3 months`, up1]]],
    ['Estimate Revisions', 'Profit estimates', 'revisions', five('weak', 'strong'), [['eps_rev', (v, way) => Math.abs(v) >= 0.0005 && v * way >= 0 && `Analysts ${v < 0 ? 'cut' : 'raised'} them ${p1(v)} in 3 months`, up1], ['net_rev', (v, way) => v && v * way >= 0 && `More analysts ${v < 0 ? 'cut' : 'raised'} them than ${v < 0 ? 'raised' : 'cut'} them this month`], ['eps_surprise', (v, way) => v * way >= 0 && `Last quarter’s result ${moved(v, 'beat them by', 'missed them by')}`, up1]]],
    ['Valuation', 'Valuation', 'valuation', ['Very expensive', 'Expensive', 'Average', 'Cheap', 'Very cheap'], [['pe_ttm', v => `Costs ${x1(v)} times its yearly profit`, x1], ['pe_fwd', v => `Costs ${x1(v)} times this year’s expected profit`, x1], ['p_fcf', v => `Costs ${x1(v)} times its free cash flow`, x1], ['ps', v => `Costs ${x1(v)} times its yearly sales`, x1], ['pb', v => `Costs ${x1(v)} times what it owns after debts`, x1]]],
    ['Financial Health', 'Financial health', 'health', five('weak', 'strong'), [['int_cover', v => v > 0 && `Earns ${x1(v)} times its interest bill`, x1], ['current_ratio', v => `Has $${v.toFixed(2)} for every $1 due within a year`, v => `$${v.toFixed(2)}`], ['net_cash_pct', (v, way) => v * way >= 0 && (v > 0 ? 'Has more cash than debt' : `Has ${v > -0.03 ? 'a little ' : ''}more debt than cash`)], ['debt_ebitda', v => v >= 0 && `Debt is ${x1(v)} times its yearly operating profit`, x1]]],
    ['Capital Allocation', 'Use of cash', 'capital', five('poor', 'good'), [['shares_1y', (v, way) => Math.abs(v) >= 0.0005 && v * way <= 0 && (v < 0 ? `Cut its share count ${p1(v)} in a year` : `Issued new shares: ${p1(v)} more in a year`), up1], ['sh_yield', v => v > 0 && `Paid out ${p1(v)} of its value in a year`, sp1], ['roic_chg_3y', (v, way) => v * way >= 0 && `Return on investment ${v < 0 ? 'fell' : 'rose'} ${p1(v).slice(0, -1)} points in 3 years`], ['div_3y', v => v > 0 && `Dividend grew ${p1(v)} a year`, sp1]]],
  ];
  const band = v => step(v, [30, 40, 60, 70, Infinity]);
  // The plainest fact that points the same way as the factor's own score, else any other figure of the section that does,
  // else how it compares. all: the factor is ranked against every stock, not the sector
  function fact(key, v, list, all) {
    const sec = S.sections && (S.sections.sections || []).find(x => x.key === key), at = band(v), way = at > 2 ? 1 : at < 2 ? -1 : 0, side = n => n > 55 ? 1 : n < 45 ? -1 : 0, full = (sec && sec.rows) || [], peers = all ? 'most stocks' : 'most of its sector';
    // better or worse than the sector's middle in the same direction, not only by rank: loss-makers rank below any price
    const rows = full.filter(x => !x.nm && fin(x.value) && fin(x.score) && side(x.score) === way && Math.abs(x.value) < (x.fmt === 'pct' || x.fmt === 'pp' ? 10 : 1000) && (!way || !fin(x.median) || (x.value - x.median) * (x.better === 'low' ? -1 : 1) * way > 0)
      && !(x.key === 'eps_rev' && x.value > 1));
    const join = (t, a, b) => way && a === b ? '' : `${t}. <u>Sector: ${b}</u>`;
    for (const [k, say, med] of list) {
      const x = rows.find(y => y.key === k), t = x && say(x.value, way), out = t && (med && fin(x.median) ? join(t, med(x.value), med(x.median)) : t);
      if (out) return out;
    }
    if (!way) return `In line with ${peers}`;
    for (const x of rows) {
      if (/_score$|^ins_cap$|^net_upgrades$/.test(x.key) || !fin(x.median) || list.some(l => l[0] === x.key)) continue;
      const f = q => x.fmt === 'pct' || x.fmt === 'pp' ? sp1(q) : x1(q).replace('-', '−'), out = join(`${x.name.replace(/ \((YoY|1Y)\)/, '').replace(/ [A-Z](?=[a-z])/g, c => c.toLowerCase())}: ${f(x.value)}`, f(x.value), f(x.median));
      if (out) return out;
    }
    return `${way > 0 ? 'Better' : 'Worse'} than ${peers}`;
  }
  function rating() {
    const d = S.score, k = (S.ratings && S.ratings.keyn) || null, ok = !!(d && d.s && d.sec && d.weights), b = (d && d.backtest) || {};
    show('sk-score', ok); show('kr-more', ok); if (!ok) { show('kr-time', false); return show('kr-why', false); }
    const on = label(d.s), r = k && k.rank;
    put($('kr-top'), topline('What does Keyn think?', WORDS[on], T5[on], `Updated ${cx.date(d.as_of)}${d.cov < 0.5 ? ', limited data' : ''} <a class="sk-ranklink" href="screener.html?sort=keyn">View rankings</a>`));
    const parts = FACTORS.map(([n, l, key, words, facts], i) => ({ i, l, v: d.sec[n], w: words, f: fin(d.sec[n]) ? fact(key, d.sec[n], facts, n === 'Momentum' || n === 'Estimate Revisions') : '' })).filter(p => fin(p.v));
    chart('score', 'kr-bloom', box => bloom(box, parts, d.s, on));
    put($('kr-rank'), [fin(d.n) ? `Better than <b>${Math.max(1, Math.min(99, Math.round(d.n / 10)))}%</b> of US stocks` : '', r ? `<b>#${r.n}</b> of ${r.of} in ${esc(r.sector)}` : ''].filter(Boolean).map(x => `<span>${x}</span>`).join(''));
    put($('kr-facts'), [...parts].sort((x, y) => y.v - x.v).map(p => `<li data-f="${p.i}"><b>${p.l}</b><em style="color:var(--k-${INK[band(p.v)]})">${p.w[band(p.v)]}</em>${p.f ? `<span>${p.f}</span>` : ''}</li>`).join(''));
    // a petal and its line in the list light up together
    const hero = $('kr-hero');
    hero.onpointerover = e => { const t = e.target.closest('[data-f]'); hero.classList.toggle('on', !!t); hero.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('cur', !!t && x.dataset.f === t.dataset.f)); };
    hero.onpointerleave = () => { hero.classList.remove('on'); hero.querySelectorAll('.cur').forEach(x => x.classList.remove('cur')); };
    behind(d, k, on, b);
    course(d);
  }
  // The rating with a petal per factor around it: the longer, the better the company does on it. The factors keep their
  // places, so every stock has its own shape
  function bloom(box, parts, score, on) {
    const W = Math.round(box.clientWidth), key = W + '|' + score + JSON.stringify(parts.map(p => p.v)); if (W < 80 || box._key === key) return; box._key = key;   // live prices redraw the page; the same shape is left alone
    const sm = W < 480, R = Math.min(178, W / 2 - (sm ? 84 : 96)), r0 = R * 0.36, n = parts.length, gap = 0.05, H = 2 * R + (sm ? 64 : 76), f2 = q => q.map(v => v.toFixed(1)).join(',');
    const at = (r, a) => [r * Math.sin(a), -r * Math.cos(a)];
    const petal = (r1, a, z, c0) => { const c = Math.min(c0, (r1 - r0) / 2), i = c / r0, o = c / r1; return `M${f2(at(r0, a + i))}Q${f2(at(r0, a))} ${f2(at(r0 + c, a))}L${f2(at(r1 - c, a))}Q${f2(at(r1, a))} ${f2(at(r1, a + o))}A${f2([r1, r1])} 0 0 1 ${f2(at(r1, z - o))}Q${f2(at(r1, z))} ${f2(at(r1 - c, z))}L${f2(at(r0 + c, z))}Q${f2(at(r0, z))} ${f2(at(r0, z - i))}A${f2([r0, r0])} 0 0 0 ${f2(at(r0, a + i))}Z`; };
    // its firm edge: the whole outer side and round both corners, kept inside the shape
    const edge = (r1, a, z, c0) => { const h = 1.75, c = Math.min(c0, (r1 - r0) / 2), e = r1 - h, s = Math.max(r1 - c - 3, r0 + c), o = c / r1, q = r => h / r; return `M${f2(at(s, a + q(s)))}L${f2(at(r1 - c, a + q(r1 - c)))}Q${f2(at(e, a + q(e)))} ${f2(at(e, a + o))}A${f2([e, e])} 0 0 1 ${f2(at(e, z - o))}Q${f2(at(e, z - q(e)))} ${f2(at(r1 - c, z - q(r1 - c)))}L${f2(at(s, z - q(s)))}`; };
    let defs = '', g = '';
    parts.forEach((p, i) => {
      const a = (i - 0.5) / n * 2 * Math.PI + gap / 2, z = a + 2 * Math.PI / n - gap, r1 = r0 + R * 0.07 + (R * 0.93 - r0) * p.v / 100, c = T5[band(p.v)], m = (a + z) / 2, [x, y] = at(R + (sm ? 11 : 16), m), w = p.l.split(' '), two = w.length === 2, ln = two ? w : [p.l], up = Math.cos(m);
      defs += `<radialGradient id="kr-g${i}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${r1.toFixed(1)}" style="--c:var(--k-${c})"><stop offset="${(r0 / r1).toFixed(3)}" stop-opacity=".16"/><stop offset="1" stop-opacity=".62"/></radialGradient>`;
      g += `<g data-f="${p.i}" style="--c:var(--k-${c});--d:${i * 45}ms"><path d="${petal(R, a, z, 10)}" class="kb-0"/><g class="kb-1"><path d="${petal(r1, a, z, 10)}" fill="url(#kr-g${i})"/><path d="${edge(r1, a, z, 10)}" class="kb-2"/></g>
        <text text-anchor="${Math.abs(x) < 20 ? 'middle' : x > 0 ? 'start' : 'end'}">${ln.map((t, q) => `<tspan x="${x.toFixed(1)}" y="${(y + 5 + (q - (ln.length - 1) * (0.5 + up / 2)) * 17 - (up < -0.5 ? -4 : 0)).toFixed(1)}">${t}</tspan>`).join('')}</text></g>`;
    });
    box.innerHTML = `<svg class="kb-s" width="${W}" height="${H.toFixed(0)}" viewBox="${-W / 2} ${(-R - (sm ? 26 : 30)).toFixed(1)} ${W} ${H.toFixed(1)}" role="img" aria-label="Keyn rating ${score} of 10, ${WORDS[on]}. ${parts.map(p => `${p.l}: ${p.w[band(p.v)].toLowerCase()}`).join(', ')}"><defs>${defs}</defs>${g}
      <text class="kb-n" y="${sm ? 5 : 9}" text-anchor="middle" style="fill:var(--k-${INK[on]})">${score}</text><text class="kb-o" y="${sm ? 21 : 30}" text-anchor="middle">of 10</text></svg>`;
  }

  // The share price in the colour of the rating the stock had at the time, for as long as it has been rated. d.h: [day, rating, day, rating, ...],
  // the days it changed, counted from d.hist.from (research/score/history.py; 0 = not rated)
  let past = null, pastReq = null;
  const DAY = 864e5, label = s => s <= 2 ? 0 : s === 3 ? 1 : s <= 7 ? 2 : s === 8 ? 3 : 4;
  function loadPast() {
    if (pastReq || !(S.score && S.score.h)) return;
    const bars = (iv, rng) => cx.getJSON(`/api/chart?symbol=${encodeURIComponent(cx.SYM)}&interval=${iv}&range=${rng}`).then(j => {
      const q = j && j.chart && j.chart.result && j.chart.result[0], cl = (q && q.indicators.quote[0].close) || [], off = ((q && q.meta && q.meta.gmtoffset) || 0);
      return ((q && q.timestamp) || []).map((t, i) => ({ d: Math.floor((t + off) / 86400), p: cl[i] })).filter(x => fin(x.p));   // d: days since 1970
    });
    // five years by day; before that by week, whose bars carry Monday's date and Friday's price
    pastReq = Promise.all([bars('1d', '5y'), bars('1wk', 'max').catch(() => [])]).then(([near, far]) => {
      if (!near.length) return;
      past = [...far.map(x => ({ d: x.d + 4, p: x.p })).filter(x => x.d < near[0].d), ...near]; rating();
    }).catch(() => { pastReq = null; });
  }
  function course(d) {
    if (d.h && $('kr-more').offsetParent) loadPast();
    const zero = d.hist && Date.parse(d.hist.from) / DAY, live = d.hist && d.hist.live && Date.parse(d.hist.live) / DAY, h = d.h || [], pts = [];
    // before Keyn published ratings they are worked out for the last trading day of each week, after that for every day
    // a new listing starts on its first day: it gets a rating once it has a year of prices
    const fresh = h.length && past && past.length && zero + h[0] - past[0].d < 430;
    let k = -2;
    (h.length && past || []).forEach((q, i) => {
      const n = past[i + 1], week = x => Math.floor((x.d + 3) / 7); while (k + 2 < h.length && zero + h[k + 2] <= q.d) k += 2;
      if ((k >= 0 || fresh) && (q.d >= live || !n || week(n) !== week(q))) pts.push({ ...q, s: k < 0 ? 0 : h[k + 1] });
    });
    const ok = pts.length >= 26; show('kr-time', ok); if (!ok) return;
    const l = pts[pts.length - 1]; l.s = d.s;
    const was = pts.find(q => q.s && q.d >= l.d - 366) || l;   // a year ago, or the first rating of a newer listing
    put($('kr-time-top'), topline('How has the rating changed?', !was.s ? '' : was.s === d.s ? 'Stayed the same' : d.s > was.s ? 'Increased' : 'Decreased', !was.s || was.s === d.s ? 'ok' : d.s > was.s ? 'good' : 'bad'));
    put($('kr-key'), T5.map((t, i) => pts.some(q => q.s && label(q.s) === i) ? `<span class="${t}"><i></i>${WORDS[i]}</span>` : '').join('') + (pts.some(q => !q.s) ? '<span class="none"><i></i>Not rated</span>' : ''));
    chart('score', 'kr-course', box => tinted(box, pts));
  }
  function tinted(box, all) {
    const W = Math.round(box.clientWidth), l = all[all.length - 1], key = [W, all.length, l.d, l.p, l.s].join('|'); if (W < 80 || box._key === key) return; box._key = key;
    // no more points than the width can show as a smooth line
    const every = Math.ceil(all.length / (W / 2.4)), pts = all.filter((q, i) => (all.length - 1 - i) % every === 0);
    const sm = W < 620, H = sm ? 250 : 330, T = 14, B = H - 32, f1 = v => v.toFixed(1), a = pts[0].d, vs = pts.map(q => q.p), lo = Math.min(...vs), hi = Math.max(...vs), low = lo - (hi - lo) * (hi > lo * 8 ? 0.22 : 0.12);   // the cheap early years of a stock that rose a lot still show their colour
    const X = d => 2 + (d - a) / (l.d - a) * (W - 6), Y = v => T + (hi - v) / ((hi - low) || 1) * (B - T), line = K.curve(pts.map(q => [X(q.d), Y(q.p)])), tone = q => q.s ? T5[label(q.s)] : 'none';
    // where the rating changes, one colour flows into the next: quickly on the line, wider in the shade below it. Each still
    // reaches its full strength in the middle of its stretch, so every change can be seen
    const runs = pts.filter((q, i) => !i || tone(q) !== tone(pts[i - 1])).map(q => ({ x: X(q.d), t: tone(q) }));
    const grad = (id, soft) => `<linearGradient id="${id}" class="ky-c" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0">${runs.flatMap((q, i) => {
      if (!i) return [[0, q.t]]; const p = runs[i - 1], z = runs[i + 1] ? runs[i + 1].x : W;
      const x0 = q.x - Math.min(soft, (q.x - p.x) / 2), x1 = q.x + Math.min(soft, (z - q.x) / 2), v = t => t === 'none' ? (id === 'ky-w' ? 'transparent' : 'var(--k-g)') : `var(--k-${t})`;
      // eased, not straight: a straight blend leaves a visible streak where it starts and ends
      return [[x0, p.t], ...[[0.2, 10], [0.35, 28], [0.5, 50], [0.65, 72], [0.8, 90]].map(([k, m]) => [x0 + (x1 - x0) * k, q.t, `color-mix(in srgb, ${v(q.t)} ${m}%, ${v(p.t)})`]), [x1, q.t]];
    }).map(([x, t, mix]) => `<stop offset="${(x / W).toFixed(4)}" class="${t}"${mix ? ` style="stop-color:${mix}"` : ''}/>`).join('')}</linearGradient>`;
    // the scale below: every year, or every second, third or fifth where they'd crowd; under three years, months too
    const y0 = new Date(a * DAY).getUTCFullYear(), y1 = new Date(l.d * DAY).getUTCFullYear(), gap = sm ? 42 : 52, yr = 365.25 / (l.d - a) * (W - 6), each = [1, 2, 3, 5, 10].find(n => yr * n >= gap) || 20, mon = l.d - a < 1100 ? [1, 2, 3, 6].find(n => yr / 12 * n >= gap * (sm ? 1 : 1.8)) || 12 : 12, axis = [];
    for (let y = y0; y <= y1; y++) for (let m = 0; m < 12; m += mon) {
      const x = X(Date.UTC(y, m, 1) / DAY); if (x >= 14 && x <= W - 16 && (m || (y1 - y) % each === 0) && !(axis.length === 1 && axis[0][2] === 'start' && x < axis[0][1] + 84)) axis.push(m && !axis.length ? [`${MONTHS[m]} ${y}`, x - 14, 'start'] : [m ? MONTHS[m] : y, x, 'middle']);
    }
    const day = q => new Date(q.d * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    box.innerHTML = `<svg class="ky-s" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share price since ${day(pts[0])}, coloured by the Keyn rating at the time: ${pts[0].s || 'not rated'} then, ${l.s} of 10 now">
      <defs>${grad('ky-c', sm ? 5 : 12)}${grad('ky-w', sm ? 16 : 44)}<linearGradient id="ky-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".62"/><stop offset="1" stop-color="#fff" stop-opacity=".3"/></linearGradient><mask id="ky-m" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${B}"><rect y="${T}" width="${W}" height="${B - T}" fill="url(#ky-f)"/></mask></defs>
      <path d="${line}L${f1(X(l.d))},${B}L${f1(X(a))},${B}Z" fill="url(#ky-w)" mask="url(#ky-m)"/><path d="${line}" class="ky-l"/>${axis.map(([t, x, at]) => `<text x="${f1(x)}" y="${H - 8}" text-anchor="${at}" class="pt-l">${t}</text>`).join('')}
      <line class="kx-cross" y1="${T}" y2="${B}"/><circle r="5" class="kx-hd"/></svg>`;
    const svg = box.firstChild, cross = svg.querySelector('.kx-cross'), dot = svg.querySelector('.kx-hd'), tip = tipFor(box, W), clear = () => { cross.classList.remove('on'); dot.classList.remove('on'); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = ev => {
      const mx = ev.clientX - svg.getBoundingClientRect().left, q = pts.reduce((m, c) => Math.abs(X(c.d) - mx) < Math.abs(X(m.d) - mx) ? c : m), x = X(q.d);
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); dot.setAttribute('cx', x); dot.setAttribute('cy', Y(q.p)); dot.setAttribute('class', `kx-hd on ${tone(q)}`); cross.classList.add('on');
      tip.show(x < W / 2 ? x + 14 : x - 14, T, `<b>${q.s ? `${q.s} of 10, ${WORDS[label(q.s)]}` : 'Not rated'}</b><span>${cx.money(q.p)}</span><small>${day(q)}</small>`);
    };
    svg.onpointerleave = clear;
  }

  // What else to weigh: other ratings, the latest signs, how past ratings like it did, and how badly it can go
  function behind(d, k, on, b) {
    const out = [], lbl = t => `<span class="kf-n">${t}</span>`, T3 = ['bad', 'ok', 'good'];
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
    // what $10,000 became in this stock's group, in a test on past data
    const pf = b.portfolios, G = ['Strong Sell', 'Sell or worse', 'Hold', 'Buy or better', 'Strong Buy'][on], st = (pf && pf.stats) || {}, mine = st[G], every = pf && st[pf.peers];
    if (mine && every) {
      const at = step(mine.vs_peers_yr, [-0.05, -0.005, 0.005, 0.05, Infinity]), w = Math.max(mine.total, every.total) + 1, usd = x => `$${(Math.round((x.total + 1) * 100) * 100).toLocaleString('en-US')}`;
      add('Have past ratings worked?', `What $10,000 became in stocks rated ${G}, ${b.period}, after trading costs. The verdict compares them with owning every US stock worth $300M or more in equal amounts. This is a test on past data, not live results.`,
        lbl(`What $10,000 became, ${b.period}`) + [[G, mine, T5[on]], ['All stocks', every, 'g']].map(([l, x, c]) => bar(l, (x.total + 1) / w, c, usd(x))).join(''), 5, at, T5[at], ['Far behind the average', 'Behind the average', 'Average', 'Ahead of the average', 'Far ahead of the average'][at], 'Behind', 'Ahead');
    }
    const me = ((b.by_score_tier || {})[d.z] || {})[d.s];
    const oc = (b.outcomes || {}).by_score, h = oc && oc[d.s] && oc[d.s].halved, all = b.outcomes && b.outcomes.All && b.outcomes.All.halved;
    if (fin(h) && fin(all)) {
      // by the worst 1 in 10 for its size where there are enough of them, else by how often its rating lost half; a company
      // more likely to fail than most is never low risk
      const bad = me && me.n >= 100 ? -me.p10 : null, at = Math.min({ 'Very high': 0, High: 1, Elevated: 2 }[d.f] ?? 3, 3 - (bad != null ? step(bad, [0.3, 0.4, 0.6, Infinity]) : step(h, [0.035, 0.12, 0.18, Infinity]))), w = Math.max(h, all) * 1.15, fail = k && k.failure && k.failure.level;
      add('How badly can it go?', 'How often stocks with this rating lost half their value within 12 months, in the same test on past data. The verdict also counts the company’s size and how likely it is to fail.',
        lbl('Lost half within a year') + bar(`Stocks rated ${d.s}`, h / w, h > all ? 'bad' : 'v', pct(h, 1)) + bar('All stocks', all / w, 'g', pct(all, 1)) + (fail && fail !== 'Low' ? `<p class="fm-n">The risk of the company failing is ${fail.toLowerCase()}.</p>` : ''), 4, at, ['worst', 'bad', 'ok', 'good'][at], ['Very high risk', 'High risk', 'Medium risk', 'Low risk'][at], 'High', 'Low');
    }
    const hold = (pf && pf.hold) || {};
    put($('kr-how'), `Keyn compares each company with others in its sector on seven factors, or with all stocks for momentum and profit estimates, and ranks the results from 1 to 10. Only the best and worst 2% of stocks get a 10 or a 1. Ratings are updated every night and move gradually, so one quiet day can’t change them.${pf ? `
      The test on past data bought every stock worth $300M or more with a rating, in equal amounts, and rebalanced monthly after ${pct(pf.cost, 1)} trading costs${hold['Buy or better'] ? `. Buy stocks were kept until they fell below ${hold['Buy or better']}` : ''}. It used only what was known at the time and includes companies that later went bust or were bought out. Profit estimates joined the rating in December 2026 and are not part of it.` : ''}
      ${d.h && d.hist.live ? `In the price chart, ratings before ${new Date(d.hist.live + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} were worked out later, week by week, with today’s method and only what was known at the time, without profit estimates. ` : ''}Past results don’t guarantee future returns. <a href="stock.html?s=%5EKEYN">See the Keyn Top Rated index</a>.`);
    put($('kr-grid'), out.join('')); $('kr-grid').className = 'kv-grid n' + (out.length || 1); show('kr-why', out.length > 0);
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
      const made = by.length ? `Founded by ${esc(by.join(', ').replace(/, ([^,]*)$/, ' and $1'))}` : '', one = yrs.length === 1 && yrs[0], n = one ? now - one : 0;
      const role = ceos.length > 1 ? 'Chief executives' : /chair/i.test(ceos[0].title || '') ? 'Chief executive and chair' : 'Chief executive';
      put($('mg-ceo'), `<div class="mg-c"><div class="mg-c-id"><span class="mg-c-p">${ceos.slice(0, 2).map(c => face(c.name)).join('')}</span><div><h2>${esc(ceos.map(c => c.name).join(' and '))}</h2><p>${role}</p></div>
        ${f == null ? '' : `<div class="mg-c-f">${f ? '<b>Founder still in charge</b>' : `<span>The founder isn’t in charge</span>${made ? `<small>${made}</small>` : ''}`}</div>`}</div>${stats([
        stat('In charge since', both(yrs, y => y) && both(yrs, y => y) + (n > 0 ? `<small>${n} year${n === 1 ? '' : 's'}</small>` : '')),
        stat('Age', both(ceos.map(c => c.age || null), a => a)),
        stat('Pay last year', both(ceos.map(c => c.pay || null), p => cx.pay(p)), 'Salary, bonus and other pay in the latest yearly report. Stock awards are often not counted.'),
        stat('Held by insiders', fin(own) ? pct(own, own < 0.1 ? 1 : 0) : null, 'The share of the company its executives and directors own.')])}</div>`);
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
    if (ppl.length) team(ppl.map(o => ({ ...o, show: (ceos.find(c => c.filed === o.name) || {}).name || person(o.name) })));
  }
  const face = name => { const w = name.replace(/,.*$/, '').replace(/\b(Jr|Sr|II|III|IV|Ph\.?D|J\.?D|M\.?B\.?A|CPA|LCA)\b\.?/g, '').trim().split(/\s+/); return `<span class="mg-f" aria-hidden="true">${esc((w[0] || '')[0] || '')}${w.length > 1 ? esc(w[w.length - 1][0]) : ''}</span>`; };

  // The team as a tree: the chief executive, then one branch for each part of the company with its most senior person first.
  // Companies don't publish who reports to whom, so people are placed by their job title
  const BRANCH = [['Finance', /financ|\bcfo\b|account|controller|treasur|investor relations/i], ['Legal and people', /legal|counsel|secretary|\bpeople\b|human|\bchro\b|compliance|government|public affairs|administrative/i],
    ['Business and operations', /\bcoo\b|operat|\bpresident\b|\bceo of\b|chief executive|manufactur|supply|construction/i], ['Products and technology', /\bct?io\b|\bcto\b|technolog|engineer|product|design|scien|research|information|software|hardware|medical|digital|\bdata\b/i],
    ['Sales and marketing', /sales|marketing|\bc[mr]o\b|commercial|customer|consumer|retail|revenue|brand|communications|merchandis/i]];
  const ORDER = [2, 3, 4, 0, 1], bare = t => (t || '').replace(/(senior |executive |corporate )?vice president|\b[es]?vp\b/gi, ' ');
  const branch = o => { const t = /retail|sales/i.test(o.title || '') && !/\bc[a-z]o\b|chief/i.test(o.title) ? 4 : BRANCH.findIndex(b => b[1].test(bare(o.title))); return t < 0 ? 2 : t; };
  const rank = o => { const t = o.title || ''; return /chief accounting|principal accounting/i.test(t) ? 2 : /\bchief\b|\bc[a-z]o\b/i.test(t) ? 5 : /\bpresident\b/i.test(bare(t)) ? 5 : /general counsel/i.test(t) ? 4 : /executive (vice president|vp)|\bevp\b/i.test(t) ? 3.5 : /senior (vice president|vp)|\bsvp\b/i.test(t) ? 3 : /vice president|\bvp\b|head/i.test(t) ? 1.5 : 1; };
  const HUE = ['#0e9384', '#e58a00', '#2f6bdc', '#7a2fe6', '#d63fa8'];   // a colour for each part of the company, in the order of BRANCH
  function team(ppl) {
    const top = ppl.filter(isCeo), chair = ppl.filter(o => !isCeo(o) && /chair/i.test(o.title || '') && !/vice.chair/i.test(o.title)), rest = ppl.filter(o => !top.includes(o) && !chair.includes(o));
    const groups = ORDER.map(i => ({ l: BRANCH[i][0], c: HUE[i], p: rest.filter(o => branch(o) === i).sort((a, b) => rank(b) - rank(a) || (b.pay || 0) - (a.pay || 0)) })).filter(g => g.p.length);
    put($('pg-people-key'), groups.map(g => `<span style="--c:${g.c}"><i></i>${g.l}</span>`).join(''));
    chart('management', 'pg-people-tree', box => tree(box, chair, top, groups));
  }
  // The tree: whoever leads the company at the top, limbs flowing down from there, and a face at the end of each. With room, people
  // sit in one row, or in two rows that alternate so that the limbs to the lower one pass between the faces above. Without it,
  // the limbs become stems with people along them
  function tree(box, chair, top, groups) {
    const W = Math.round(box.clientWidth), all = groups.flatMap((g, i) => g.p.map(o => ({ o, g, i }))), n = all.length, key = W + JSON.stringify([chair, top, all.map(q => q.o)]); if (W < 80 || box._key === key) return; box._key = key;
    const f1 = v => v.toFixed(1), one = W / n >= 168, step = one ? Math.min(250, W / n) : W / (n + 1), wide = W >= 620 && (one || step >= 78), root = !chair.length && !top.length;
    const text = o => `<div><b>${esc(o.show)}</b>${o.title ? `<span title="${esc(o.title)}">${esc(o.title)}</span>` : ''}${o.age || o.pay ? `<small>${[o.age && `Age ${o.age}`, o.pay && `${cx.pay(o.pay)} last year`].filter(Boolean).map(t => `<i>${t}</i>`).join('')}</small>` : ''}</div>`;
    // the leaders stand side by side, the chief executive in the middle
    const heads = root ? [{ o: { show: cx.SYM }, ceo: true }] : top.map(o => ({ o, ceo: true })); chair.forEach((o, i) => heads[top.length ? i % 2 ? 'push' : 'unshift' : 'push']({ o, ceo: !top.length }));
    const gap = Math.min(290, W / heads.length), lead = heads.filter(h => h.ceo), mid = heads.reduce((a, h, i) => a + (h.ceo ? i : 0), 0) / lead.length;
    const x0 = Math.max(gap / 2, Math.min(W - gap * (heads.length - 0.5), W / 2 - mid * gap)), hx = i => x0 + i * gap, rx = x0 + mid * gap;
    const cols = wide ? 1 : Math.max(1, Math.floor(W / 310)), per = Math.ceil(n / cols), cw = W / cols, stem = i => cw * Math.floor(i / per) + 9;
    box.className = `tr ${wide ? '' : 'vine'}`;
    box.innerHTML = `<svg aria-hidden="true"></svg>${heads.map((h, i) => `<div class="tr-h${h.ceo ? ' ceo' : ''}" style="left:${f1(hx(i))}px;width:${f1(gap - 16)}px">${root ? '' : text(h.o)}${root ? `<span class="mg-f" style="font-size:22px">${esc(cx.SYM)}</span>` : face(h.o.show)}</div>`).join('')}${all.map((q, i) => `<div class="tr-p" data-i="${i}" style="--c:${q.g.c};width:${f1(wide ? (one ? step - 16 : step * 2 - 20) : cw - 58)}px">${face(q.o.show)}${text(q.o)}</div>`).join('')}`;
    const hs = [...box.querySelectorAll('.tr-h')], ps = [...box.querySelectorAll('.tr-p')], svg = box.firstChild, R = hs.map(e => e.querySelector('.mg-f').offsetHeight / 2), big = Math.max(...R);
    const hy = Math.max(...hs.map((e, i) => e.offsetHeight - R[i])); hs.forEach((e, i) => { e.style.top = `${f1(hy + R[i] - e.offsetHeight)}px`; });   // faces on one line, their words above
    const y0 = hy, size = ps.map(e => e.offsetHeight), face0 = n ? ps[0].querySelector('.mg-f').offsetHeight : 0; let H = hy + big, limbs = '', defs = '';
    const link = heads.length > 1 ? `<path class="ln" d="M${f1(hx(0))},${f1(hy)}H${f1(hx(heads.length - 1))}"/>` : '';
    if (wide && n) {
      const X = i => W / 2 + (i - (n - 1) / 2) * step, low = i => !one && i % 2 === 1, hub = hy + big + 56 + Math.max(...groups.map((_, k) => { const m = all.map((q, i) => i).filter(i => all[i].i === k); return Math.abs(m.reduce((a, i) => a + X(i), 0) / m.length - rx); })) * 0.11, r1 = hub + (one ? 66 : 76), r2 = r1 + Math.max(0, ...size.filter((_, i) => !low(i))) + 30;
      ps.forEach((e, i) => { const y = low(i) ? r2 : r1; e.style.left = `${f1(X(i))}px`; e.style.top = `${f1(y)}px`; H = Math.max(H, y + size[i]); });
      groups.forEach((g, k) => {
        const mine = all.map((q, i) => i).filter(i => all[i].i === k), gx = mine.reduce((a, i) => a + X(i), 0) / mine.length, s0 = hy + big * 0.9, h = hub - s0;
        defs += `<linearGradient id="tr${k}" gradientUnits="userSpaceOnUse" x1="0" y1="${f1(hy + big * 0.8)}" x2="0" y2="${f1(hub)}"><stop offset="0" stop-color="#7a2fe6"/>${g.c === HUE[1] ? '<stop offset=".5" stop-color="#e0559a"/>' : ''}<stop offset="1" stop-color="${g.c}"/></linearGradient>`;
        limbs += `<path class="lb" data-g="${mine.join(' ')}" pathLength="1" style="stroke:url(#tr${k});stroke-width:${(2.5 + mine.length * 1.3).toFixed(1)}" d="M${f1(rx)},${f1(y0)}V${f1(hy + big * 0.9)}C${f1(rx)},${f1(s0 + h * 0.72)} ${f1(gx + 0.01)},${f1(s0 + h * 0.22)} ${f1(gx + 0.01)},${f1(hub)}"/>`
          + mine.map(i => `<path class="tw" data-g="${i}" pathLength="1" style="stroke:${g.c}" d="M${f1(gx)},${f1(hub - 1)}C${f1(gx)},${f1(hub + (r1 - hub) * 0.62)} ${f1(X(i))},${f1(hub + (r1 - hub) * 0.3)} ${f1(X(i))},${f1(r1)}${low(i) ? `V${f1(r2 + 3)}` : 'v3'}"/>`).join('');
      });
    } else if (n) {
      const y1 = hy + big + 44, at = []; let y = y1;
      ps.forEach((e, i) => { if (i % per === 0) y = y1; e.style.left = `${f1(stem(i) + 38)}px`; e.style.top = `${f1(y)}px`; at[i] = y + face0 / 2; y += size[i] + 22; H = Math.max(H, y - 22); });
      for (let c = 0; c < cols; c++) { const a = c * per, z = Math.min(n, a + per) - 1; if (z < a) break; const s = stem(a), top0 = hy + big * 0.9;
        limbs += `<path class="lb st" pathLength="1" d="M${f1(rx)},${f1(y0)}V${f1(top0)}C${f1(rx)},${f1(top0 + 34)} ${f1(s)},${f1(top0 + 6)} ${f1(s)},${f1(top0 + 46)}V${f1(at[z] - 20)}"/>`; }
      ps.forEach((_, i) => { const s = stem(i); limbs += `<path class="tw" data-g="${i}" pathLength="1" style="stroke:${all[i].g.c}" d="M${f1(s)},${f1(at[i] - 24)}C${f1(s)},${f1(at[i] - 4)} ${f1(s + 12)},${f1(at[i])} ${f1(s + 42)},${f1(at[i])}"/>`; });
    }
    H = Math.ceil(H); box.style.height = H + 'px'; svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = `<defs>${defs}</defs>${link}${limbs}`;
    // pointing at someone follows their limb up to the top
    const lit = i => { box.classList.toggle('hot', i != null); ps.forEach((e, k) => e.classList.toggle('on', k === i)); svg.querySelectorAll('[data-g]').forEach(e => e.classList.toggle('on', i != null && e.dataset.g.split(' ').includes(String(i)))); };
    ps.forEach((e, i) => { e.onpointerenter = ev => { if (ev.pointerType === 'mouse') lit(i); }; e.onpointerleave = () => lit(null); });
  }

  // Every buy and sale of one quarter, newest first
  const TR_ROWS = 5;   // the list is always this tall, whatever quarter is picked: only "Show all" makes it longer
  let tr = null, trReq = null, trFail = false, trQ = null, trAll = false;
  function trades(q, qn) {
    const box = $('mg-ins-l'); if (!box) return;
    if (!tr && !trReq) { trFail = false; trReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/insider-trades`).then(j => { tr = j.trades || []; }).catch(() => { trFail = true; trReq = null; }).then(() => paint()); }
    const paint = () => {
      const on = q.find(r => r.start === trQ) || q.find(r => r.buys || r.sells) || q[0], rows = (tr || []).filter(x => x.quarter === on.start), list = trAll || rows.length <= TR_ROWS ? rows : rows.slice(0, TR_ROWS - 1), held = (on.trades || rows.length) - rows.length;
      put(box, `<div class="kf-t mg-tr-t">Each buy and sale</div>${q.length > 1 ? `<div class="mg-qs" role="group" aria-label="Quarter">${q.map(r => `<button type="button" class="pg-chip${r === on ? ' on' : ''}" data-q="${r.start}" aria-pressed="${r === on}">${qn(r).replace(' 20', ' ’')}</button>`).join('')}</div>` : ''}`
        + `<div class="mg-list" style="--n:${TR_ROWS}">` + (trFail ? '<p class="mg-tr-n">These could not be loaded. <button type="button" class="sk-read-more" data-retry>Try again</button></p>' : !tr ? '<p class="mg-tr-n">Loading…</p>' : !rows.length ? `<p class="mg-tr-n">No insider bought or sold on the market in ${qn(on)}.</p>`
          : list.map(x => `<div${K.src(x.url).replace('k-src', 'mg-tr k-src') || ' class="mg-tr"'}><span>${K.from(x.url, `<b>${esc(filed(x.owner_name))}</b>`, 'Open the filing')}<small>${esc(x.relationship || '')}</small></span><span><b class="${x.code === 'P' ? 'up' : 'dn'}">${x.code === 'P' ? 'Bought' : 'Sold'} ${x.value ? cx.big(x.value) : NA}</b><small>${x.shares ? `${Math.round(x.shares).toLocaleString('en-US')} shares${x.value ? `<i> at ${cx.money(x.value / x.shares)}</i>` : ''} · ` : ''}${cx.date(x.trade_date)}</small></span></div>`).join('')
            + (rows.length > TR_ROWS ? `<div class="mg-tr more"><button type="button" class="sk-read-more" data-all>${trAll ? 'Show fewer' : `Show all ${rows.length}`}</button></div>` : '') + (trAll && held > 0 ? `<p class="mg-tr-n">And ${held} earlier in the quarter.</p>` : '')) + '</div>');
      box.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.q) { trQ = b.dataset.q; trAll = false; paint(); const o = box.querySelector('.pg-chip.on'); if (o) o.focus({ preventScroll: true }); } else if (b.dataset.all != null) { trAll = !trAll; paint(); const o = box.querySelector('[data-all]'); if (o) o.focus({ preventScroll: true }); } else if (b.dataset.retry != null) trades(q, qn); };
    };
    paint();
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
  const PAGES = [forecast, rating, management];
  const OPEN = { score: loadPast, forecast: loadForecast, management: loadLeaders, seasonals: loadSeasonals, options: () => loadOptions(), filings: loadFilings, ideas: loadIdeas };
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
    // for the pages kept in their own file (stock-ownership.js)
    kit: { $, chart, tipFor, put, show, pct, spct, fin, T5, step, priceNow, filed, state: { get S() { return S; }, get cx() { return cx; } }, add(pages, open) { PAGES.push(...pages); Object.assign(OPEN, open); } },
    open(page) { if (!cx) return; S = cx.get(); if (OPEN[page]) OPEN[page](); draw(page); },
  };
})();
