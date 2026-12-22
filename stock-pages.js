/**
 * Stock page: the pages built from several sources at once (window.KeynPages).
 *
 *   Business > Management           who runs it, and how well they use the money
 *   Financials > Dividends, Risk    cash returned to shareholders; crashes and price swings
 *   Growth, Valuation > Fair value  past and expected growth; what the stock is worth on each yardstick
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
  const mult = v => fin(v) ? (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + '×' : NA;
  const cls = v => !fin(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'dn';
  // short dollar axis labels: $480B
  const short = v => { if (!v) return '$0'; const a = Math.abs(v), s = v < 0 ? '−' : ''; return s + '$' + (a >= 1e12 ? +(a / 1e12).toFixed(1) + 'T' : a >= 1e9 ? +(a / 1e9).toFixed(a >= 1e11 ? 0 : 1) + 'B' : a >= 1e6 ? +(a / 1e6).toFixed(0) + 'M' : a >= 100 ? a.toFixed(0) : a.toFixed(2)); };
  const row = (sec, key) => { const x = S.sections && (S.sections.sections || []).find(s => s.key === sec); return (x && x.rows.find(r => r.key === key)) || {}; };
  const sector = () => (S.sections && S.sections.sector) || (S.glance && S.glance.sector) || '';
  // banks and insurers: customers' money runs through their cash flow and debt, so those figures say nothing
  const isBank = () => !!(S.phase && S.phase.financial) || /^financ/i.test(sector());
  const priceNow = () => (S.live && S.live.price) ?? (S.stock && S.stock.quote && S.stock.quote.price);
  // set markup only when it changed, so a data refresh never resets a scroll or an open tooltip
  function put(el, html) { if (el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }

  // The top of a page: the answer in words, one sentence of evidence, then the figures behind it
  function head(id, { word, tone, text, tiles }) {
    const el = $(id), t = (tiles || []).filter(x => x && x[1] != null && x[1] !== NA);
    const on = !!word && (t.length > 1 || !!text);
    if (on) put(el, `<div class="pg-hd"><div class="pg-v"><b class="t${tone || 0}">${esc(word)}</b>${text ? `<p>${text}</p>` : ''}</div>${t.length > 1 ? `
      <div class="pg-tiles n${t.length}">${t.map(([l, v, s, c, tip]) => `<div class="pg-t"><span class="pg-tl${tip ? ' sk-dotted' : ''}"${cx.tipAttr(tip)}>${l}</span><b class="${c || ''}">${v}</b>${s ? `<span class="pg-ts">${s}</span>` : ''}</div>`).join('')}</div>` : ''}</div>`);
    show(id, on);
  }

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
  // Rounded at the data end only, square on the baseline
  function bar(x, y0, y1, w, c, extra = '') {
    const up = y1 <= y0, h = Math.abs(y1 - y0), r = Math.min(4, w / 2, h);
    if (h < 0.5) return `<rect x="${x}" y="${y0 - 1}" width="${w}" height="1" class="${c}"/>`;
    const d = up ? `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`
      : `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
    return `<path d="${d}" class="${c}"${extra}/>`;
  }
  // cols: [{ l, v: [n…], est, tip }]. More than one value in a column is stacked.
  function bars(box, { cols, fmt, axis, names, label, classes = ['pg-b1', 'pg-b2'], H = 230, top }) {
    const W = Math.round(box.clientWidth), L = 46, T = 24, sums = cols.map(c => c.v.reduce((a, b) => a + (b || 0), 0));
    const B = H - (top && sums.some(v => v < 0) ? 46 : 26);   // room for a value under a falling bar
    if (W < 80 || !cols.length) return;
    let hi = Math.max(0, ...sums), lo = Math.min(0, ...sums);
    if (hi === lo) hi = 1;
    const tk = ticks(lo, hi, 3), Y = v => T + (hi - v) / (hi - lo) * (B - T), step = (W - L) / cols.length, bw = Math.min(44, Math.max(5, step * 0.62));
    const every = Math.ceil(34 / step);
    let g = tk.map(v => `<line x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" class="pg-gl${v === 0 ? ' z' : ''}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="pg-ax">${axis(v)}</text>`).join('');
    cols.forEach((c, i) => {
      const x = L + step * i + (step - bw) / 2;
      let acc = 0;
      const live = c.v.map((v, k) => [v, k]).filter(([v]) => v);
      live.forEach(([v, k], n) => {
        const a = Y(acc) - (n ? 2 : 0), b = Y(acc + v), k2 = `${classes[k]}${v < 0 ? ' neg' : ''}${c.est ? ' est' : ''}`;   // 2px gap between stacked parts
        acc += v;
        g += n === live.length - 1 ? bar(x, a, v > 0 ? Math.min(b, a - 0.5) : b, bw, k2)
          : `<rect x="${x}" y="${Math.min(a, b)}" width="${bw}" height="${Math.max(0.5, Math.abs(a - b))}" class="${k2}"/>`;
      });
      if ((cols.length - 1 - i) % every === 0) g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" class="pg-ax">${esc(c.l)}</text>`;
      if (top && step > 42 && fin(sums[i])) g += `<text x="${x + bw / 2}" y="${(sums[i] >= 0 ? Y(sums[i]) - 7 : Y(sums[i]) + 15)}" text-anchor="middle" class="pg-dl">${top(sums[i], i)}</text>`;
    });
    g += cols.map((c, i) => `<rect x="${L + step * i}" y="${T - 20}" width="${step}" height="${B - T + 20}" fill="transparent" data-i="${i}"/>`).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${g}</svg>`;
    const tip = tipFor(box, W, H), svg = box.firstChild;
    svg.onpointermove = svg.onpointerdown = e => {
      const i = e.target.dataset && e.target.dataset.i;
      if (i == null) return tip.hide();
      const c = cols[i];
      tip.show(L + step * (+i + 0.5), Y(Math.max(0, sums[i])), `<b>${esc(c.t || c.l)}</b>` + c.v.map((v, k) => fin(v) ? `<span>${names[k] ? `<i class="${classes[k]}"></i>${esc(names[k])} ` : ''}<em>${fmt(v)}</em></span>` : '').join('') + (c.tip ? `<small>${esc(c.tip)}</small>` : ''));
    };
    svg.onpointerleave = () => tip.hide();
  }
  // pts: [{ d: ms, v }]
  function line(box, { pts, fmt, axis, label, H = 230, zero = true, when }) {
    const W = Math.round(box.clientWidth), L = 46, R = 8, T = 16, B = H - 26;
    if (W < 80 || pts.length < 2) return;
    const vs = pts.map(p => p.v), hi0 = Math.max(...vs), lo0 = Math.min(...vs), pad = (hi0 - lo0) * 0.15 || hi0 * 0.1 || 1;
    const lo = zero ? 0 : lo0 - pad, hi = hi0 + pad, d0 = pts[0].d, d1 = pts[pts.length - 1].d;
    const X = d => L + 4 + (d - d0) / (d1 - d0) * (W - L - R - 4), Y = v => T + (hi - v) / (hi - lo) * (B - T);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.d).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
    const n = Math.max(2, Math.min(5, Math.floor(W / 130))), xl = Array.from({ length: n }, (_, i) => pts[Math.round(i / (n - 1) * (pts.length - 1))]);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
      ${ticks(lo, hi, 3).map(v => `<line x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" class="pg-gl${v === 0 ? ' z' : ''}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="pg-ax">${axis(v)}</text>`).join('')}
      <path d="${path}L${X(d1)},${B}L${X(d0)},${B}Z" class="pg-area"/><path d="${path}" class="pg-line"/>
      <circle cx="${X(d1)}" cy="${Y(vs[vs.length - 1])}" r="4.5" class="pg-dot"/>
      ${xl.map((p, i) => `<text x="${X(p.d)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" class="pg-ax">${when(p.d, true)}</text>`).join('')}
      <line class="pg-x" y1="${T}" y2="${B}" visibility="hidden"/><circle r="4" class="pg-dot" visibility="hidden"/></svg>`;
    const svg = box.firstChild, x = svg.querySelector('.pg-x'), c = svg.querySelectorAll('.pg-dot')[1], tip = tipFor(box, W, H);
    const hide = () => { tip.hide(); x.setAttribute('visibility', 'hidden'); c.setAttribute('visibility', 'hidden'); };
    svg.onpointermove = svg.onpointerdown = e => {
      const px = e.clientX - svg.getBoundingClientRect().left;
      const p = pts.reduce((a, b) => Math.abs(X(b.d) - px) < Math.abs(X(a.d) - px) ? b : a);
      x.setAttribute('x1', X(p.d)); x.setAttribute('x2', X(p.d)); c.setAttribute('cx', X(p.d)); c.setAttribute('cy', Y(p.v));
      x.setAttribute('visibility', 'visible'); c.setAttribute('visibility', 'visible');
      tip.show(X(p.d), Y(p.v), `<b>${when(p.d)}</b><span><em>${fmt(p.v)}</em></span>`);
    };
    svg.onpointerleave = hide;
  }
  const legend = (id, items) => put($(id), items.map(([c, l]) => `<span><i class="pg-key ${c}"></i>${esc(l)}</span>`).join(''));

  // ── Growth ──────────────────────────────────────────────────────────────
  const GROWTH = { Hypergrowth: 5, Fast: 4, Steady: 3, Slow: 2, Shrinking: 1 };
  const GROWTH_W = { Hypergrowth: 'Hypergrowth', Fast: 'Growing fast', Steady: 'Growing steadily', Slow: 'Growing slowly', Shrinking: 'Shrinking' };
  // The last fiscal years plus the analysts' estimates. EPS from before a split (a filing's old share
  // basis) is dropped: the share count it implies jumps against the year after it.
  function yearly(key, est) {
    const all = ((S.stock && S.stock.financials) || []).filter(r => r.period_type === 'A' && r[key] != null).slice(0, 6);
    const rows = [];
    for (const r of all) {
      const next = rows[rows.length - 1];
      if (key === 'eps_diluted' && next && r.net_income && next.net_income && r.eps_diluted && next.eps_diluted) {
        const jump = (next.net_income / next.eps_diluted) / (r.net_income / r.eps_diluted);
        if (jump > 1.9 || (jump > 0 && jump < 1 / 1.9)) break;
      }
      rows.push(r);
    }
    const cols = rows.reverse().map(r => ({ l: "FY" + r.period_end.slice(2, 4), v: [r[key]], end: r.period_end }));
    const last = cols.length ? cols[cols.length - 1].end : '';
    (((S.stock && S.stock.analysts) || {}).estimates || []).filter(e => /y$/.test(e.period) && e[est] != null && e.end_date > last)
      .forEach(e => cols.push({ l: 'FY' + e.end_date.slice(2, 4), v: [e[est]], est: true, tip: 'Analysts’ average estimate' }));
    cols.forEach((c, i) => { const p = i && cols[i - 1].v[0]; c.g = p > 0 ? c.v[0] / p - 1 : null; if (c.g != null) c.tip = `${spct(c.g)} from the year before${c.est ? '. Analysts’ average estimate' : ''}`; });
    return cols;
  }
  function growth() {
    const g = S.glance || {}, isEtf = S.stock && S.stock.is_etf;
    const rev = isEtf ? [] : yearly('revenue', 'rev_avg'), eps = isEtf ? [] : yearly('eps_diluted', 'eps_avg');
    const ry = row('growth', 'rev_growth'), r3 = row('growth', 'rev_3y'), ey = row('growth', 'eps_growth'), rf = row('growth', 'rev_fwd');
    const vs = r => fin(r.median) ? `Sector ${spct(r.median)}` : '';
    head('pg-growth', { word: GROWTH_W[g.growth_view], tone: GROWTH[g.growth_view],
      text: fin(ry.value) && fin(ry.median) ? `Sales ${ry.value >= 0 ? 'grew' : 'fell'} ${pct(Math.abs(ry.value))} over the last year. The typical ${esc(sector())} stock ${ry.median >= 0 ? 'grew' : 'shrank'} ${pct(Math.abs(ry.median))}.` : '',
      tiles: [['Sales, last year', spct(ry.value), vs(ry), cls(ry.value)], ['Sales, 3 years', fin(r3.value) ? spct(r3.value) + '<small>/yr</small>' : NA, vs(r3), cls(r3.value)],
        ['Earnings per share, last year', spct(ey.value), vs(ey), cls(ey.value)], ['Sales, next year', spct(rf.value), fin(rf.median) ? vs(rf) : 'Analyst estimate', cls(rf.value), 'Analysts’ average estimate for the next 12 months.']] });
    const on = rev.length > 2 || eps.length > 2;
    show('pg-growth-charts', on);
    if (!on) return;
    chart('growth', 'pg-growth-rev', b => bars(b, { cols: rev, names: [''], fmt: v => cx.big(v), axis: short, label: 'Sales by fiscal year, with estimates', top: (v, i) => rev[i].g != null && Math.abs(rev[i].g) < 10 ? spct(rev[i].g) : '' }));
    chart('growth', 'pg-growth-eps', b => bars(b, { cols: eps, names: [''], fmt: v => (v < 0 ? '−' : '') + '$' + Math.abs(v).toFixed(2), axis: v => (v < 0 ? '−' : '') + '$' + +Math.abs(v).toFixed(2), label: 'Earnings per share by fiscal year, with estimates', top: (v, i) => eps[i].g != null && Math.abs(eps[i].g) < 10 ? spct(eps[i].g) : '' }));
    legend('pg-growth-legend', [['pg-b1', 'Reported'], ...(rev.concat(eps).some(c => c.est) ? [['pg-b1 est', 'Analysts expect']] : [])]);
  }

  // ── Fair value ──────────────────────────────────────────────────────────
  const VAL = { Cheap: ['Cheap', 5], 'Slightly cheap': ['Slightly cheap', 4], 'In line': ['Fairly priced', 3], 'Slightly expensive': ['Slightly expensive', 2], Expensive: ['Expensive', 1] };
  function valuation() {
    const g = S.glance || {}, p = priceNow(), v = VAL[g.val_view] || [];
    const pe = row('valuation', 'pe_ttm'), pf = row('valuation', 'pe_fwd'), ps = row('valuation', 'ps'), fy = row('valuation', 'fcf_yield'), eb = row('valuation', 'ev_ebitda'), es = row('valuation', 'ev_sales');
    const sec = r => fin(r.median) ? `Sector ${mult(r.median)}` : '';
    const lead = pe.value > 0 && pe.median ? [pe, 'the past year’s earnings'] : ps.value > 0 && ps.median ? [ps, 'yearly sales'] : null;
    head('pg-valuation', { word: v[0], tone: v[1],
      text: lead ? `The price is ${mult(lead[0].value)} ${lead[1]}. The typical ${esc(sector())} stock costs ${mult(lead[0].median)}.` : '',
      tiles: [['Price / earnings (P/E)', pe.value > 0 ? mult(pe.value) : 'Loss', sec(pe)], ['Price / next year’s earnings', pf.value > 0 ? mult(pf.value) : NA, sec(pf)],
        ['Price / sales', ps.value > 0 ? mult(ps.value) : NA, sec(ps)], ['Free cash flow yield', fin(fy.value) && !isBank() ? pct(fy.value, 1) : NA, fin(fy.median) ? `Sector ${pct(fy.median, 1)}` : '', '', 'Cash left after all spending, as a share of what the whole company costs. Higher is cheaper.']] });
    if (!p) return show('pg-worth', false);
    // Each yardstick: the price at which the stock would sit on it
    const w = [], add = (l, x, tip) => { if (fin(x) && x > 0 && x < p * 6) w.push({ l, x, up: x / p - 1, tip }); };
    const ok = r => r.value > 0 && r.median > 0;
    if (ok(pe)) add('Sector’s P/E', p * pe.median / pe.value, `The price if it traded at ${mult(pe.median)} earnings like the typical ${sector()} stock, instead of ${mult(pe.value)}.`);
    if (ok(pf)) add('Sector’s P/E on next year’s earnings', p * pf.median / pf.value, `At ${mult(pf.median)} next year’s expected earnings instead of ${mult(pf.value)}.`);
    if (ok(fy) && !isBank()) add('Sector’s free cash flow yield', p * fy.value / fy.median, `At a ${pct(fy.median, 1)} cash flow yield instead of ${pct(fy.value, 1)}.`);
    if (ok(eb) && ok(es) && ok(ps) && !isBank()) {   // enterprise value counts debt, so take it back out: EV / market value = EV/sales ÷ price/sales
      const ev = es.value / ps.value; add('Sector’s EV / EBITDA', p * (ev * eb.median / eb.value - (ev - 1)), `At ${mult(eb.median)} operating profit before depreciation, debt included, instead of ${mult(eb.value)}.`);
    }
    if (g.pe_avg_5y > 0 && pe.value > 0) add('Its own 5-year average P/E', p * g.pe_avg_5y / pe.value, `At ${mult(g.pe_avg_5y)} earnings, its average over the last 5 fiscal years.`);
    const c = S.stock && S.stock.analysts && S.stock.analysts.consensus;
    if (c && c.target_mean) add('Wall Street’s average target', c.target_mean, `The average 12-month price target${c.analysts ? ` of ${c.analysts} analysts` : ''}.`);
    show('pg-worth', w.length > 2);
    if (w.length < 3) return;
    const s = w.map(x => x.x).sort((a, b) => a - b), mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2, up = mid / p - 1;
    const span = Math.max(0.2, ...w.map(x => Math.abs(x.up)));
    put($('pg-worth-body'), `<div class="pg-mid"><span>Middle of ${w.length} yardsticks</span><b>${cx.money(mid)}</b><em class="${cls(up)}">${spct(up)} from ${cx.money(p)}</em></div>
      <div class="pg-wl"><div class="pg-wr h"><span></span><span class="pg-wb"><i>Worth less</i><i>Worth more</i></span><span></span></div>${w.map(x => `<div class="pg-wr"><span class="sk-dotted"${cx.tipAttr(x.tip)}>${esc(x.l)}</span>
        <span class="pg-wb"><i class="${x.up >= 0 ? 'up' : 'dn'}" style="${x.up >= 0 ? 'left' : 'right'}:50%;width:${(Math.min(1, Math.abs(x.up) / span) * 50).toFixed(1)}%"></i></span>
        <span class="pg-wn"><b>${cx.money(x.x)}</b><em class="${cls(x.up)}">${spct(x.up)}</em></span></div>`).join('')}</div>`);
    $('pg-worth-note').textContent = 'Sector yardsticks ignore quality: a company that grows faster or earns more than its peers usually deserves a higher price than these show.';
  }

  // ── Forecast: Wall Street's targets and ratings ─────────────────────────
  // stock.analysts has the averages; /api/stock/<sym>/forecast adds each firm's call and a year of targets
  let fc = null, fcReq = null, fcFail = false, fcPick = '', fcAll = false;
  const SAY = [[1.5, 'Strong Buy', 5], [2.5, 'Buy', 4], [3.5, 'Hold', 3], [4.5, 'Sell', 2], [9, 'Strong Sell', 1]];
  const RATE = { buy: ['Buy', 'pg-rb'], hold: ['Hold', 'pg-rh'], sell: ['Sell', 'pg-rs'] };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const tint = v => cls(Math.abs(v) < 0.005 ? 0 : v);   // what reads as 0% gets no colour
  const em = (v, after = '') => `<em class="${tint(v)}">${spct(v)}</em>${after}`;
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
    head('pg-forecast', { word: say ? `${few ? 'One analyst says' : 'Wall Street says'} ${say[1]}` : avg ? 'Wall Street’s target' : null, tone: say ? say[2] : 3,
      text: [avg && fin(u) ? `The ${c.analysts === 1 ? 'only' : 'average'} 12-month price target is ${cx.money(avg)}, ${Math.abs(u) < 0.005 ? 'about today’s price' : `${pct(Math.abs(u))} ${u > 0 ? 'above' : 'below'} today’s price`}.` : '',
        total > 1 ? `${n.buy} of ${total} analysts rate it a buy.` : ''].filter(Boolean).join(' '),
      tiles: [['Average target', avg ? cx.money(avg) : NA, em(u, ' from today')], many ? ['Highest', cx.money(c.target_high), em(up(c.target_high))] : null, many ? ['Lowest', cx.money(c.target_low), em(up(c.target_low))] : null,
        top && top.n > 1 ? ['Best-scored firms', cx.money(top.target), em(up(top.target), `, average of ${top.n}`), '', `Firms with ${fc.top_stars} stars or more from Keyn, scored on how their past calls did against the S&P 500.`] : null] });

    // Price target: the year behind and the year ahead on one time scale
    const hist = (fc && fc.history) || [], wait = !fc && !fcFail;
    show('pg-fc', !!avg && (wait || hist.length > 1));
    if (avg && hist.length > 1) {
      const last = hist[hist.length - 1];
      const line = hist.filter(x => x.t).length > 7 && last.t && Math.abs(last.t / avg - 1) <= 0.1;   // the firms we can see must speak for the whole average
      chart('forecast', 'pg-fc-chart', b => outlook(b, { hist, c, p, line }));
      legend('pg-fc-legend', [['ln', cx.SYM], line ? ['ln av', 'Average target'] : null, many ? ['cone', 'From the lowest to the highest target'] : null].filter(Boolean));
      const f = line && hist.find(x => x.t), old = f && Date.now() - Date.parse(f.d) > 330 * 864e5, off = old && p / f.t - 1;
      put($('pg-fc-note'), old ? `A year ago the average target was ${cx.money(f.t)}. The stock is at ${cx.money(p)} now, ${Math.abs(off) < 0.005 ? 'right on it' : `${pct(Math.abs(off))} ${off > 0 ? 'above' : 'below'} it`}.` : '');
    } else if (wait) $('pg-fc-chart').innerHTML = '<div class="pg-load">Loading…</div>';

    // Ratings now and by month
    const firms = (fc && fc.firms) || [],
      tg = firms.filter(f => f.target && (!many || (f.target >= c.target_low * 0.99 && f.target <= c.target_high * 1.01)));   // outside the published range: no longer counted, so out of date
    $('pg-fc-two').classList.toggle('one', !(total > 1 && tg.length > 2));   // before drawing: it sets the charts' width
    show('pg-fc-two', total > 1 || tg.length > 2);
    const months = (c.trend || []).filter(t => /^(0|-\d+)m$/.test(t.period)).sort((a, b) => parseInt(a.period, 10) - parseInt(b.period, 10));
    show('pg-fc-rate', total > 1);
    if (total > 1) {
      put($('pg-fc-split'), Object.keys(RATE).map(k => `<div><span><i class="pg-key ${RATE[k][1]}"></i>${RATE[k][0]}</span><b>${n[k]}</b><small>${pct(n[k] / total)}</small></div>`).join(''));
      show('pg-fc-months', months.length > 1);
      if (months.length > 1) {
        const at = t => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + parseInt(t.period, 10), 1).getMonth(); };
        const cols = months.map(t => ({ l: MONTHS[at(t)], t: FULL[at(t)], v: [(t.strongBuy || 0) + (t.buy || 0), t.hold || 0, (t.sell || 0) + (t.strongSell || 0)] }));
        chart('forecast', 'pg-fc-months', b => bars(b, { cols, names: ['Buy', 'Hold', 'Sell'], classes: ['pg-rb', 'pg-rh', 'pg-rs'], fmt: v => String(v), axis: v => v % 1 ? '' : String(v), label: 'Buy, hold and sell ratings by month', H: 200 }));
      }
      $('pg-fc-count').textContent = c.analysts && c.analysts !== total ? `${plural(total, 'analyst')} rate it. ${c.analysts} publish${c.analysts === 1 ? 'es' : ''} a price target.` : `${plural(total, 'analyst')} rate it.`;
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
    put($('pg-fc-firms'), `<div class="sk-card-hdr"><h2 class="sk-card-title">What each firm says</h2><span class="sk-card-note"><a class="sk-ranklink" href="community.html#firms">Firm rankings</a></span></div>
      <div class="pg-chips" role="group" aria-label="Which firms">${kinds.map(([k, l, m]) => `<button type="button" class="pg-chip${k === fcPick ? ' on' : ''}" data-k="${k}" aria-pressed="${k === fcPick}">${l} ${m}</button>`).join('')}</div>
      <table class="sk-table pg-firms"><thead><tr><th>Firm</th><th>Rating</th><th>Target</th><th class="pg-om">Vs. today</th><th>Latest call</th></tr></thead><tbody>
      ${list.map(f => { const r = RATE[f.rating], v = up(f.target); return `<tr><td><b>${esc(f.firm)}</b>${f.stars ? `<small${cx.tipAttr(`Keyn’s score for this firm. Its last ${f.calls} calls ${f.beat < 0 ? 'trailed' : 'beat'} the S&P 500 by ${pct(Math.abs(f.beat))} on average, and ${pct(f.right)} of them came out ahead.`)}><i>★ ${f.stars.toFixed(1)}</i><span class="pg-om"> ${spct(f.beat)} vs. S&amp;P 500</span></small>` : ''}</td>
        <td><span class="pg-rate ${f.rating || ''}">${r ? r[0] : esc(f.grade || NA)}</span>${r && low(f.grade) !== f.rating ? `<small>${esc(f.grade)}</small>` : ''}</td>
        <td><b>${f.target ? cx.money(f.target) : NA}</b><small class="pg-on ${tint(v)}">${fin(v) ? spct(v) : ''}</small></td><td class="pg-om ${tint(v)}">${spct(v)}</td>
        <td><span class="pg-did">${did(f)}</span><small>${cx.date(f.at)}</small></td></tr>`; }).join('')}</tbody></table>
      ${rows.length > 10 ? `<button type="button" class="sk-read-more">${fcAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}
      <p class="sk-tr-note">Each firm’s latest call from the past 12 months. Not every analyst’s call is made public, so this list can be shorter than the count above.</p>`);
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

  // ── Risk ────────────────────────────────────────────────────────────────
  const RISK = { Low: ['Low risk', 5], Moderate: ['Moderate risk', 3], High: ['High risk', 2], 'Very high': ['Very high risk', 1] };
  function risk() {
    const g = S.glance || {}, r = RISK[g.risk] || [], vol = row('stability', 'vol_1y'), dd = row('stability', 'mdd_1y'), beta = row('stability', 'beta_1y');
    const f = S.ratings && S.ratings.keyn && S.ratings.keyn.failure, de = row('health', 'debt_ebitda');
    head('pg-risk', { word: r[0], tone: r[1],
      text: fin(vol.value) && fin(vol.median) ? `The price swings about ${pct(vol.value)} a year. The typical ${esc(sector())} stock swings ${pct(vol.median)}.` : '',
      tiles: [['Biggest fall, past year', spct(dd.value), fin(dd.median) ? `Sector ${spct(dd.median)}` : '', '', 'The largest drop from a high to a later low in the past 12 months.'],
        ['Moves with the market', fin(beta.value) ? beta.value.toFixed(2) + '×' : NA, fin(beta.median) ? `Sector ${beta.median.toFixed(2)}×` : '', '', 'Beta: how much it moves when the S&P 500 moves 1%.'],
        ['Debt', isBank() ? NA : g.net_debt != null && g.net_debt <= 0 ? 'Net cash' : fin(de.value) ? mult(de.value) : NA, g.net_debt != null && g.net_debt <= 0 ? 'More cash than debt' : 'yearly EBITDA', '', 'Total debt compared with a year of operating profit before depreciation. Over 4× is heavy.'],
        ['Failure risk', f && f.level ? esc(f.level) : NA, f && fin(f.rate) ? `${f.rate < 0.01 ? (f.rate * 100).toFixed(1) : Math.round(f.rate * 100)}% of similar firms delisted in a year` : '', f && f.level !== 'Low' ? 'dn' : '', 'The share of companies with similar finances that were delisted within a year.']] });
    const rec = ((S.biz && S.biz.scorecard) || []).find(x => x.key === 'recession'), falls = [], facts = [];
    ((rec && rec.rows) || []).forEach(([l, t]) => {
      const m = /^([−-]?\+?\d+)%? vs S&P ([−-]?\+?\d+)%/.exec(t), n = x => +x.replace('−', '-');
      if (m) falls.push({ l, a: n(m[1]), b: n(m[2]) }); else if (!/debt/i.test(l)) facts.push([l, t]);
    });
    show('pg-crash', falls.length > 0);
    if (!falls.length) return;
    const mx = Math.max(...falls.flatMap(x => [Math.abs(x.a), Math.abs(x.b)]), 1), b = (v, c) => `<span class="pg-cb"><i class="${c}" style="width:${Math.abs(v) / mx * 100}%"></i><b>${v > 0 ? '+' : '−'}${Math.abs(v)}%</b></span>`;
    put($('pg-crash-body'), falls.map(x => `<div class="pg-cr"><span class="pg-cl">${esc(x.l)}</span><span class="pg-cs">${b(x.a, 'pg-b1')}${b(x.b, 'pg-b0')}</span></div>`).join('')
      + `<div class="sk-legend"><span><i class="pg-key pg-b1"></i>${esc(cx.SYM)}</span><span><i class="pg-key pg-b0"></i>S&amp;P 500</span></div>`
      + (facts.length ? `<div class="pg-facts">${facts.map(([l, t]) => `<div><span>${esc(l)}</span><b>${esc(t)}</b></div>`).join('')}</div>` : ''));
  }

  // ── Dividends & buybacks ────────────────────────────────────────────────
  function dividends() {
    const g = S.glance || {}, st = (S.prof && S.prof.stats) || {}, q = (S.stock && S.stock.quote) || {}, d = S.phase, ser = (d && d.series) || [];
    const usd = !d || !d.currency || d.currency === 'USD', last = ser[ser.length - 1];
    const yld = q.dividend_yield != null ? q.dividend_yield / 100 : null, bb = row('capital', 'buyback_yield').value;
    const W = { Grower: ['Raises its dividend', 5], Established: ['Steady dividend', 4], Starter: ['Pays a dividend', 3], Cut: ['Cut its dividend', 1], None: ['No dividend', 0] }[g.div_status] || [];
    const m = v => usd ? cx.big(v) : cx.big(v, false) + ' ' + d.currency;
    const paid = last && (last.dividends || last.buybacks);
    const word = g.div_status === 'None' && last && last.buybacks > 0 ? 'Buys back shares' : W[0];
    head('pg-dividends', { word, tone: word === 'Buys back shares' ? 3 : W[1],
      text: paid ? `Paid out ${m((last.dividends || 0) + (last.buybacks || 0))} in fiscal ${last.fy}: ${[last.buybacks ? `${m(last.buybacks)} buying back shares` : '', last.dividends ? `${m(last.dividends)} in dividends` : ''].filter(Boolean).join(' and ')}.` : g.div_status === 'None' ? 'It pays shareholders nothing today, so the return has to come from the share price.' : '',
      tiles: [['Dividend yield', yld ? pct(yld, 2) : g.div_status === 'None' ? '0%' : NA, st.dividend_rate ? `$${st.dividend_rate.toFixed(2)} a share each year` : ''],
        ['Share of profit paid', st.payout_ratio > 0 ? pct(st.payout_ratio) : NA, 'Payout ratio', st.payout_ratio > 1 ? 'dn' : '', 'Dividends as a share of profit. Over 100% can’t last.'],
        ['Buyback yield', fin(bb) ? pct(bb, 1) : NA, 'Past year', '', 'Shares bought back in the past year as a share of the company’s value.'],
        ['Last ex-dividend date', st.ex_dividend ? cx.date(new Date(st.ex_dividend * 1000).toISOString()) : NA, 'Own it before this day to be paid']] });
    const has = ser.filter(x => x.dividends || x.buybacks);
    show('pg-returned', has.length > 1);
    if (has.length > 1) {
      const cols = ser.map(x => ({ l: 'FY' + String(x.fy).slice(2), t: 'Fiscal ' + x.fy, v: [x.dividends || 0, x.buybacks || 0] }));
      chart('dividends', 'pg-returned-chart', b => bars(b, { cols, names: ['Dividends', 'Buybacks'], fmt: m, axis: v => usd ? short(v) : short(v).replace('$', ''), label: 'Dividends and buybacks by fiscal year', top: v => v ? (usd ? short(v) : short(v).replace('$', '')) : '' }));
      legend('pg-returned-legend', [['pg-b1', 'Dividends'], ['pg-b2', 'Buybacks']]);
    }
    // share count: only the stretch on one share basis
    const sh = []; for (const x of ser.filter(y => y.shares > 0).reverse()) { const n = sh[0]; if (n && (n.shares / x.shares > 1.9 || n.shares / x.shares < 1 / 1.9)) break; sh.unshift(x); }
    show('pg-shares', sh.length > 2);
    if (sh.length > 2) {
      const ch = sh[sh.length - 1].shares / sh[0].shares - 1, yrs = sh[sh.length - 1].fy - sh[0].fy;
      chart('dividends', 'pg-shares-chart', b => bars(b, { cols: sh.map(x => ({ l: 'FY' + String(x.fy).slice(2), t: 'Fiscal ' + x.fy, v: [x.shares] })), names: [''], classes: ['pg-b1'], fmt: v => cx.big(v, false) + ' shares', axis: v => v ? short(v).replace('$', '') : '0', label: 'Shares outstanding by fiscal year', H: 200 }));
      $('pg-shares-note').textContent = Math.abs(ch) < 0.01 ? `Flat over ${yrs} years.` : ch < 0 ? `${pct(-ch)} fewer shares than ${yrs} years ago, so each one owns more of the company.` : `${pct(ch)} more shares than ${yrs} years ago, so each one owns less of the company.`;
    }
  }

  // ── Management ──────────────────────────────────────────────────────────
  function management() {
    const g = S.glance || {}, ppl = ((S.prof && S.prof.profile && S.prof.profile.officers) || []).filter(o => o.name)
      .sort((a, b) => /\bCEO\b|chief executive/i.test(b.title) - /\bCEO\b|chief executive/i.test(a.title));
    const w = { Excellent: 5, Good: 4, Average: 3, Mixed: 3, Weak: 2, Poor: 1 }, roic = row('capital', 'roic_chg_3y'), sh = row('capital', 'shares_1y'), mg = row('capital', 'mgmt_score');
    const bought = S.stock && S.stock.insider_summary;
    head('pg-management', { word: g.mgmt ? `${g.mgmt} use of money` : null, tone: w[g.mgmt] || 3,
      text: 'How well the people in charge invest the company’s cash and treat its shareholders.',
      tiles: [['Keyn capital score', fin(mg.value) ? `${mg.value.toFixed(0)}<small>/100</small>` : NA, fin(mg.median) ? `Sector ${mg.median.toFixed(0)}` : ''],
        ['Return on investment, 3 years', fin(roic.value) ? `${roic.value >= 0 ? '+' : '−'}${Math.abs(roic.value * 100).toFixed(0)}<small> pts</small>` : NA, 'Change in ROIC', cls(roic.value), 'Whether each dollar put into the business earns more or less profit than 3 years ago.'],
        ['Share count, past year', spct(sh.value, 1), sh.value < 0 ? 'Fewer shares: good for owners' : sh.value > 0.001 ? 'More shares: dilutes owners' : '', cls(-sh.value)],
        ['Insider buying, 90 days', bought && bought.trades ? cx.big(bought.buys_90).replace(/\.00$/, '') : NA, bought ? `${cx.big(bought.sells_90).replace(/\.00$/, '')} sold` : '', bought && bought.buys_90 > 0 ? 'up' : '']] });
    show('pg-people', ppl.length > 0);
    if (ppl.length) put($('pg-people-table'), `<thead><tr><th>Name</th><th>Role</th><th>Age</th><th>Pay</th></tr></thead><tbody>${ppl.map(o =>
      `<tr><td><b>${esc(o.name.replace(/\s+/g, ' ').replace(/^(Mr|Ms|Mrs|Dr|Prof)\.?\s/, ''))}</b></td><td>${esc(o.title || NA)}</td><td>${o.age || NA}</td><td>${o.pay ? cx.big(o.pay) : NA}</td></tr>`).join('')}</tbody>`);
  }

  // ── Short interest ──────────────────────────────────────────────────────
  function shorts() {
    const si = S.extras && S.extras.short_interest, h = ((si && si.history) || []).filter(x => fin(x.pct));
    show('pg-short', h.length > 3);
    if (h.length < 4) return;
    const pts = h.map(x => ({ d: Date.parse(x.date + 'T12:00:00'), v: x.pct })), now = pts[pts.length - 1].v, avg = si.avg_pct;
    chart('short', 'pg-short-chart', b => line(b, { pts, fmt: v => v.toFixed(2) + '% of shares sold short', axis: v => +v.toFixed(2) + '%', label: 'Share of the company sold short over the past year', when: (d, s) => new Date(d).toLocaleDateString('en-US', s ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }) }));
    $('pg-short-note').textContent = avg ? `${now.toFixed(2)}% of shares are sold short, ${Math.abs(now / avg - 1) < 0.1 ? 'about its' : now > avg ? 'above its' : 'below its'} one-year average of ${avg.toFixed(2)}%. A high or rising figure means more traders bet on a fall.` : '';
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
    const t = (l, s, i) => [l, `${FULL[i]}`, `${spct(s.avg, 1)} on average, up ${s.up} of ${s.n} years`];
    put(el, `<div class="pg-hd"><div class="pg-v"><b class="t3">${FULL[best.i]} has been the best month</b><p>Average return by calendar month over the last ${Math.max(...st.map(s => s.n))} years, without dividends. A pattern in the past, not a forecast.</p></div>
      <div class="pg-tiles n4">${[t('Best month', best, best.i), t('Worst month', worst, worst.i), t('This month', cur, ci), t('Next month', nx, (ci + 1) % 12)].map(([l, v, s]) => `<div class="pg-t"><span class="pg-tl">${l}</span><b>${v}</b><span class="pg-ts">${s}</span></div>`).join('')}</div></div>
      <h2 class="sk-card-title pg-h2">Average by month</h2><div class="pg-chart" id="pg-seas-chart"></div>
      <h2 class="sk-card-title pg-h2">Every month, in %</h2><div class="sk-table-wrap"><table class="pg-heat"><thead><tr><th></th>${MONTHS.map(m => `<th>${m}</th>`).join('')}<th>Year</th></tr></thead><tbody>
      ${years.map(y => `<tr><th>${y}</th>${MONTHS.map((_, i) => { const x = seas.find(z => z.y === y && z.m === i); return cell(x && x.r, x); }).join('')}${(v => `<td class="pg-yr ${cls(v)}">${spct(v, 0).replace('%', '')}</td>`)(total(y))}</tr>`).join('')}
      <tr class="avg"><th>Average</th>${st.map(s => cell(s.avg)).join('')}<td></td></tr><tr class="ups"><th>Years up</th>${st.map(s => `<td>${s.n ? Math.round(s.up / s.n * 100) + '%' : ''}</td>`).join('')}<td></td></tr></tbody></table></div>`);
    chart('seasonals', 'pg-seas-chart', b => bars(b, { cols: st.map((s, i) => ({ l: b.clientWidth < 460 ? MONTHS[i][0] : MONTHS[i], t: FULL[i], v: [s.avg], tip: `Up ${s.up} of ${s.n} years` })), names: [''], classes: ['pg-updn'], fmt: v => spct(v, 1), axis: v => spct(v, Math.abs(v * 100) % 1 ? 1 : 0), label: 'Average return by calendar month', top: v => spct(v, 1), H: 240 }));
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
    const side = (x, itm) => [`<td class="${itm ? 'itm' : ''}"><b>${px(x && x.lastPrice)}</b></td>`, `<td class="${itm ? 'itm ' : ''}pg-om">${px(x && x.bid)}</td>`, `<td class="${itm ? 'itm ' : ''}pg-om">${px(x && x.ask)}</td>`, `<td class="${itm ? 'itm ' : ''}pg-om">${n(x && x.volume)}</td>`, `<td class="${itm ? 'itm' : ''}">${n(x && x.openInterest)}</td>`, `<td class="${itm ? 'itm ' : ''}">${iv(x)}</td>`];
    const H = ['Last', 'Bid', 'Ask', 'Volume', 'Open', 'IV'], th = (l, i) => `<th class="${i > 0 && i < 4 ? 'pg-om' : ''}">${l}</th>`;
    const lean = pc && pc.oi_ratio ? (pc.oi_ratio > 1.1 ? 'More bets on a fall' : pc.oi_ratio < 0.7 ? 'More bets on a rise' : 'Evenly split') : null;
    let marked = false;
    put(el, `<div class="pg-hd"><div class="pg-v"><b class="t3">${fin(move) ? `Options expect a ${pct(move, 1)} move` : 'Options'}</b>${fin(move) ? `<p>What traders are paying for: up or down by ${optDay(exp, { month: 'long', day: 'numeric' })}, between ${cx.money(p * (1 - move))} and ${cx.money(p * (1 + move))}.</p>` : ''}</div>
      <div class="pg-tiles n3">${[['Expires in', `${days}<small> day${days === 1 ? '' : 's'}</small>`, optDay(exp)], atm != null && iv(by[atm].c) !== NA ? ['Implied volatility', iv(by[atm].c), 'At the current price, per year'] : null, pc && pc.oi_ratio ? ['Puts per call', pc.oi_ratio.toFixed(2), lean] : null].filter(Boolean).map(([l, v, s]) => `<div class="pg-t"><span class="pg-tl">${l}</span><b>${v}</b><span class="pg-ts">${s}</span></div>`).join('')}</div></div>
      <div class="pg-obar"><h2 class="sk-card-title">Option chain</h2><label>Expires <select id="pg-exp" aria-label="Expiry date">${(opt.expirationDates || [exp]).map(d => `<option value="${d}"${d === exp ? ' selected' : ''}>${optDay(d)}</option>`).join('')}</select></label></div>
      <div class="sk-table-wrap"><table class="pg-chain"><thead>${[6, 3].map(n2 => `<tr class="g g${n2}"><th colspan="${n2}">Calls</th><th></th><th colspan="${n2}">Puts</th></tr>`).join('')}<tr>${H.map(th).reverse().join('')}<th class="k">Strike</th>${H.map(th).join('')}</tr></thead><tbody>
      ${ks.map(k => { const line = !marked && k >= p; if (line) marked = true; const x = by[k]; return (line ? `<tr class="now"><td colspan="3" class="pg-om"></td><td colspan="3"></td><td class="k"><span>${cx.money(p)}</span></td><td colspan="3"></td><td colspan="3" class="pg-om"></td></tr>` : '') + `<tr>${side(x.c, k < p).reverse().join('')}<td class="k">${k % 1 ? k.toFixed(2) : k}</td>${side(x.p, k > p).join('')}</tr>`; }).join('')}</tbody></table></div>
      ${total > 20 ? `<button type="button" class="sk-read-more" id="pg-oall">${optAll ? 'Show fewer strikes' : `Show all ${total} strikes`}</button>` : ''}
      <p class="sk-tr-note">Shaded contracts are already worth something if used today. “Open” is contracts still open. Prices delayed up to 15 minutes.</p>`);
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
  const PAGES = [growth, valuation, forecast, risk, dividends, management, shorts];
  const OPEN = { forecast: loadForecast, seasonals: loadSeasonals, options: () => loadOptions(), filings: loadFilings, ideas: loadIdeas };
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
