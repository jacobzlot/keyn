/* The Macro page (macro.html): one indicator on a world map, ranked, and over time.
   Data: /api/macro (the indicators), /api/macro/<id> (every country's history), /data/world-macro.json (the map).
   The address keeps the view: ?i=indicator&r=region&c=US,CN */
(function () {
  'use strict';
  const M = window.MacroMath, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const UP = ['#dccbfb', '#c3a4f6', '#a679f0', '#874de6', '#6a25cf', '#43128f'];   // light to dark; class 6 is the most
  const DOWN = ['#8f3a08', '#cf6a1d', '#f0a35e', '#fad9b8'];                        // furthest below zero first
  const NONE = '#eceef2';
  const LINES = ['#7a2fe6', '#e07a10', '#0e8f86', '#2f6bdc', '#c11574'];           // checked for colour blindness in this order
  const G20 = 'AR AU BR CA CN FR DE IN ID IT JP KR MX RU SA ZA TR GB US'.split(' ');
  const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' ');
  const REGIONS = [['g20', 'G20', c => G20.includes(c.id)], ['world', 'World', () => true], ['eu', 'European Union', c => EU.includes(c.id)],
    ['na', 'North America', c => c.r === 'NA'], ['sa', 'South America', c => c.r === 'SA'], ['europe', 'Europe', c => c.r === 'EU'],
    ['me', 'Middle East', c => c.r === 'ME'], ['africa', 'Africa', c => c.r === 'AF'], ['asia', 'Asia-Pacific', c => c.r === 'AP']];
  const FAR = new Set(['RU', 'GL', 'NZ', 'FJ', 'US']);   // left out when framing a region: they would push the rest to a corner
  const SPANS = [[5, '5Y'], [10, '10Y'], [25, '25Y'], [0, 'Max']];
  const SRC = { wb: '<a href="https://data.worldbank.org/" target="_blank" rel="noopener">World Bank</a> (CC BY 4.0)', oecd: '<a href="https://data-explorer.oecd.org/" target="_blank" rel="noopener">OECD</a> (CC BY 4.0)',
    imf: '<a href="https://www.imf.org/en/Publications/WEO" target="_blank" rel="noopener">IMF World Economic Outlook</a>' };
  const FAV = 'keyn_macro_favs';
  const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z"/></svg>';
  const X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

  const url = new URLSearchParams(location.search);
  const st = { id: url.get('i') || 'inflation', region: url.get('r') || 'g20', sel: [], desc: true, span: 25, month: null };
  let cat = null, byId = {}, map = null, C = {}, ind = null, data = null, ext = null, scale = null, colors = [], values = new Map();
  let paths = {}, view = { k: 1, x: 0, y: 0 }, playing = 0, wanted = 0;
  const series = new Map();
  const col = {};   // country -> its line colour, kept while it is selected

  async function getJSON(u) {
    const r = await fetch(u);
    if (!r.ok) throw new Error(u + ' → HTTP ' + r.status);
    return r.json();
  }
  function load(id) {
    if (!series.has(id)) {
      const p = getJSON('/api/macro/' + encodeURIComponent(id));
      p.catch(() => series.delete(id));   // the next try asks again
      series.set(id, p);
    }
    return series.get(id);
  }
  const favs = () => { try { return JSON.parse(localStorage.getItem(FAV) || '[]').filter(k => byId[k]); } catch (e) { return []; } };
  const flag = c => `<img src="svg/flags/${c.toLowerCase()}.svg" alt="" loading="lazy" />`;
  const region = () => REGIONS.find(r => r[0] === st.region) || REGIONS[0];
  const stale = () => ind.stale || 5;

  function remember() {
    const q = new URLSearchParams({ i: st.id, r: st.region, c: st.sel.join(',') });
    history.replaceState(null, '', location.pathname + '?' + q.toString().replace(/%2C/g, ','));
  }

  // ── Indicators: pills and the full list ───────────────────────────────────
  function drawPills() {
    const ids = [...new Set([...cat.featured, ...favs(), st.id])];
    $('mc-tabs').innerHTML = ids.map(k => `<button type="button" data-i="${k}" aria-pressed="${k === st.id}">${esc(byId[k].short || byId[k].name)}</button>`).join('');
    const on = $('mc-tabs').querySelector('[aria-pressed="true"]'), box = $('mc-tabs');
    if (on) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }
  const star = k => `<button type="button" class="mc-star" data-star="${k}" aria-pressed="${favs().includes(k)}" aria-label="Keep ${esc(byId[k].name)} in the top row" title="Keep in the top row">${STAR}</button>`;
  function toggleStar(k) {
    const f = favs();
    try { localStorage.setItem(FAV, JSON.stringify(f.includes(k) ? f.filter(x => x !== k) : [...f, k])); } catch (e) { return; }
    document.querySelectorAll(`[data-star="${k}"]`).forEach(b => b.setAttribute('aria-pressed', String(favs().includes(k))));
    drawPills();
  }
  let dlgCat = null;
  function drawPicker() {
    const q = $('mc-q').value.trim().toLowerCase(), words = q.split(/\s+/);
    const hits = cat.indicators.filter(x => (q ? words.every(w => `${x.name} ${x.about} ${x.cat}`.toLowerCase().includes(w)) : x.cat === dlgCat));
    if (q) hits.sort((a, b) => b.name.toLowerCase().includes(q) - a.name.toLowerCase().includes(q));
    $('mc-dlg').querySelector('.mc-dlg-b').classList.toggle('q', !!q);
    $('mc-cats').innerHTML = cat.categories.map(c => `<button type="button" data-cat="${esc(c)}" aria-pressed="${c === dlgCat}">${esc(c)}</button>`).join('');
    $('mc-inds').innerHTML = hits.map(x => `<div class="mc-ind${x.id === st.id ? ' on' : ''}"><button type="button" data-i="${x.id}"><b>${esc(x.name)}</b>${esc(x.about)}</button>${star(x.id)}</div>`).join('')
      || '<p class="mc-empty">Nothing matches. Try a shorter word, like “debt” or “trade”.</p>';
  }
  function openPicker() { dlgCat = ind ? ind.cat : cat.categories[0]; $('mc-q').value = ''; drawPicker(); $('mc-dlg').showModal(); $('mc-q').focus(); }

  // ── The map ───────────────────────────────────────────────────────────────
  function drawMap() {
    const big = map.c.filter(c => !c.s), small = map.c.filter(c => c.s);
    $('mc-map').innerHTML = `<svg viewBox="0 0 ${map.w} ${map.h}" role="img" aria-label="World map; the same numbers are in the ranking"><g class="mc-g">${
      big.map(c => `<path class="mc-c" data-c="${c.id}" d="${c.d}"/>`).join('')}${
      small.map(c => `<circle class="mc-c" data-c="${c.id}" cx="${c.x}" cy="${c.y}" r="2.6"/>`).join('')}</g></svg>`;
    $('mc-map').querySelectorAll('.mc-c').forEach(p => { paths[p.dataset.c] = p; });
    $('mc-map').removeAttribute('aria-busy');
  }
  function setView(v) {
    const k = Math.min(12, Math.max(1, v.k)), cl = (p, size) => Math.min(0, Math.max(size * (1 - k), p));
    view = { k, x: cl(v.x, map.w), y: cl(v.y, map.h) };
    $('mc-map').querySelector('.mc-g').style.transform = `translate(${view.x / map.w * 100}%, ${view.y / map.h * 100}%) scale(${k})`;
    $('mc-map').classList.toggle('zoomed', k > 1);
    $('mc-map').querySelectorAll('circle').forEach(c => c.setAttribute('r', (2.6 / Math.sqrt(k) * (k > 1 ? 0.8 : 1)).toFixed(2)));
    $('mc-out').disabled = k <= 1; $('mc-in').disabled = k >= 12;
  }
  // zoom by f, keeping the map point (px, py) where it is
  const zoom = (f, px = map.w / 2, py = map.h / 2) => {
    const k = Math.min(12, Math.max(1, view.k * f)), r = k / view.k;
    setView({ k, x: px - (px - view.x) * r, y: py - (py - view.y) * r });
  };
  function frame() {
    if (['g20', 'world'].includes(st.region)) return setView({ k: 1, x: 0, y: 0 });
    const b = map.c.filter(c => region()[2](c) && c.b && !c.s && (!FAR.has(c.id) || (st.region === 'na' && c.id === 'US'))).map(c => c.b);
    const x0 = Math.min(...b.map(q => q[0])), y0 = Math.min(...b.map(q => q[1])), x1 = Math.max(...b.map(q => q[2])), y1 = Math.max(...b.map(q => q[3]));
    const k = Math.min(9, 0.94 * Math.min(map.w / (x1 - x0), map.h / (y1 - y0)));
    setView({ k, x: map.w / 2 - k * (x0 + x1) / 2, y: map.h / 2 - k * (y0 + y1) / 2 });
  }
  function initMap() {
    const box = $('mc-map'), pts = new Map();
    let moved = false, gap = 0;
    const at = e => { const r = box.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * map.w, (e.clientY - r.top) / r.height * map.h]; };
    $('mc-in').onclick = () => zoom(1.7); $('mc-out').onclick = () => zoom(1 / 1.7);
    // a plain wheel keeps scrolling the page; pinching a trackpad (or ctrl + wheel) zooms
    box.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.01), ...at(e)); }, { passive: false });
    box.addEventListener('dblclick', e => zoom(2, ...at(e)));
    box.addEventListener('pointerdown', e => { if (e.button) return; pts.set(e.pointerId, at(e)); moved = false; gap = 0; });
    box.addEventListener('pointermove', e => {
      const from = pts.get(e.pointerId);
      if (!from) { if (e.pointerType === 'mouse') hover(e.target.dataset.c, e); return; }
      const to = at(e);
      if (pts.size === 2) {
        pts.set(e.pointerId, to);
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (gap) zoom(d / gap, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        gap = d; moved = true; return;
      }
      if (!moved && Math.hypot(to[0] - from[0], to[1] - from[1]) < 5) return;
      if (view.k <= 1) return;
      if (!moved) { moved = true; box.setPointerCapture(e.pointerId); box.classList.add('drag'); hover(null); }
      setView({ k: view.k, x: view.x + to[0] - from[0], y: view.y + to[1] - from[1] });
      pts.set(e.pointerId, to);
    });
    const up = e => { pts.delete(e.pointerId); gap = 0; box.classList.remove('drag'); };
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
    box.addEventListener('pointerleave', e => { if (!box.classList.contains('drag')) up(e); if (e.pointerType === 'mouse') hover(null); });
    box.addEventListener('click', e => {
      const c = e.target.dataset.c;
      if (moved || !c || !data[c]) return;
      const touch = e.pointerType === 'touch';
      toggle(c);
      const row = $('mc-list').querySelector(`[data-c="${c}"]`);
      if (row) $('mc-list').scrollTo({ top: row.parentNode.offsetTop - $('mc-list').clientHeight / 2 + 25, behavior: 'smooth' });
      if (touch) { hover(c, e); clearTimeout(box._t); box._t = setTimeout(() => hover(null), 2500); }
    });
  }

  // ── Tooltip and highlight, shared by the map and the ranking ──────────────
  let tip = null;
  function showTip(html, e) {
    if (!html) { if (tip) tip.hidden = true; return; }
    if (!tip) { tip = document.createElement('div'); tip.className = 'mc-tip'; document.body.appendChild(tip); }
    tip.hidden = false; tip.innerHTML = html;
    const r = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, e.clientX + 16 + r.width > innerWidth - 8 ? e.clientX - r.width - 14 : e.clientX + 16) + 'px';
    tip.style.top = Math.max(8, Math.min(innerHeight - r.height - 8, e.clientY + 16)) + 'px';
  }
  let hovered = null;
  function hover(c, e) {
    if (hovered !== c) {
      document.querySelectorAll('.hov').forEach(x => x.classList.remove('hov'));
      hovered = c;
      if (c) {
        if (paths[c]) { paths[c].classList.add('hov'); if (!C[c].s) lift(c); }
        const row = $('mc-list').querySelector(`[data-c="${c}"]`); if (row) row.classList.add('hov');
      }
    }
    if (!c || !e) return showTip(null);
    const o = values.get(c), n = values.size;
    const rank = o ? 1 + [...values.values()].filter(x => x.v > o.v).length : 0;
    showTip(`<div class="h">${flag(c)}<b>${esc(C[c].n)}</b></div>` + (o
      ? `<div class="v">${M.fmt(o.v, ind.unit, true)}</div><div>${M.label(o.f, o.p)} · number ${rank} of ${n}</div>` : '<div>No data</div>'), e);
  }
  const lift = c => { const p = paths[c], first = p.parentNode.querySelector('circle'); if (p.nextSibling !== first) p.parentNode.insertBefore(p, first); };   // its outline over its neighbours'

  // ── One moment in time: colours, facts, ranking ───────────────────────────
  const fill = v => (v == null ? NONE : colors[M.classOf(v, scale.cuts)]);
  function paint() {
    const now = st.month == null ? ext.max : st.month;
    values = new Map();
    for (const c in data) { const o = C[c] && M.at(data[c], now, stale()); if (o) values.set(c, o); }
    for (const c in paths) {
      const o = values.get(c), p = paths[c];
      p.style.fill = fill(o && o.v);
      p.classList.toggle('none', !data[c]);
      p.classList.toggle('sel', st.sel.includes(c));
    }
    st.sel.forEach(c => { if (paths[c] && !C[c].s) lift(c); });
    const f = ext.step === 12 ? 'A' : ext.step === 3 ? 'Q' : 'M';
    $('mc-now').textContent = M.label(f, M.periodAt(f, now));
    const rg = $('mc-range'); rg.value = now; rg.setAttribute('aria-valuetext', $('mc-now').textContent);
    rg.style.setProperty('--p', (ext.max > ext.min ? (now - ext.min) / (ext.max - ext.min) * 100 : 100) + '%');
    const rows = map.c.filter(c => region()[2](c) && values.has(c.id)).map(c => [c, values.get(c.id)]).sort((a, b) => b[1].v - a[1].v || (a[0].n < b[0].n ? -1 : 1));
    drawFacts(rows); drawList(rows);
  }
  function drawFacts(rows) {
    const one = (t, r) => `<div><dt>${t}</dt><dd>${flag(r[0].id)}${M.fmt(r[1].v, ind.unit)}<span>${esc(r[0].n)}</span></dd></div>`;
    $('mc-facts').innerHTML = rows.length < 2 ? '' : one('Highest', rows[0])
      + `<div><dt>Median</dt><dd>${M.fmt(M.median(rows.map(r => r[1].v)), ind.unit)}</dd></div>` + one('Lowest', rows[rows.length - 1]);
  }
  function drawList(rows) {
    const keep = $('mc-list').scrollTop;
    $('mc-list').innerHTML = (st.desc ? rows : rows.slice().reverse()).map(([c, o]) => {
      const ch = M.change(o.v, M.yearBefore(data[c.id], o.p), ind.unit), on = st.sel.includes(c.id);
      return `<li><button type="button" class="mc-row" data-c="${c.id}" aria-pressed="${on}"${on ? ` style="--c:${col[c.id]}"` : ''}><i>${1 + rows.findIndex(r => r[0] === c)}</i>${flag(c.id)}
        <span><b>${esc(c.n)}</b><small>${M.label(o.f, o.p)}</small></span><span><b>${M.fmt(o.v, ind.unit)}</b><small${ch ? ' title="Change from a year earlier"' : ''}>${ch ? ch + ' in a year' : ''}</small></span></button></li>`;
    }).join('') || '<li class="mc-empty">None of these countries report this for that date.</li>';
    $('mc-list').scrollTop = keep;
    $('mc-sort').textContent = st.desc ? 'Highest first' : 'Lowest first';
  }
  function drawLegend() {
    $('mc-legend').innerHTML = `<ol>${colors.map((c, i) => `<li data-k="${i}"><i style="background:${c}"></i>${i < scale.cuts.length ? `<b>${M.fmtCut(scale.cuts[i], ind.unit)}</b>` : ''}</li>`).join('')}</ol><span><i style="background:${NONE}"></i>No data</span>`;
  }
  function drawYears() {
    const a = Math.ceil(ext.min / 12), b = Math.floor(ext.max / 12), n = $('mc-range').clientWidth / 90, all = b - a;
    const step = [1, 2, 5, 10, 20, 25, 50].find(s => all / s <= n) || 100, out = [];
    for (let y = Math.ceil(a / step) * step; y <= b; y += step) out.push(y);
    $('mc-years').innerHTML = ext.max > ext.min ? out.map(y => `<span style="left:${(y * 12 - ext.min) / (ext.max - ext.min) * 100}%">${y}</span>`).join('') : '';
  }

  // ── Region menu ───────────────────────────────────────────────────────────
  function drawRegions() {
    $('mc-region').firstElementChild.textContent = region()[1];
    $('mc-regions').innerHTML = REGIONS.map(([k, n, f]) => `<button type="button" class="kh-mi" role="menuitemradio" data-r="${k}" aria-checked="${k === st.region}"><span>${n}</span><em>${map.c.filter(c => f(c) && data[c.id]).length}</em></button>`).join('');
  }
  function openRegions(open) {
    $('mc-regions').hidden = !open; $('mc-region').setAttribute('aria-expanded', String(open));
    if (open) $('mc-regions').querySelector('[aria-checked="true"]').focus();
  }

  // ── Playing through time ──────────────────────────────────────────────────
  const ICON = { play: '<path d="M5 3.2v9.6l7.6-4.8z"/>', pause: '<path d="M4 3h3v10H4zM9 3h3v10H9z"/>' };
  function play(on) {
    clearInterval(playing); playing = 0;
    $('mc-play').firstElementChild.innerHTML = on ? ICON.pause : ICON.play;
    $('mc-play').setAttribute('aria-label', on ? 'Pause' : 'Play through time');
    if (!on) { if (ext) drawChart(); return; }
    if (st.month == null || st.month >= ext.max) st.month = ext.min;
    const steps = (ext.max - ext.min) / ext.step, by = Math.max(1, Math.round(steps / 110)) * ext.step;   // the whole range in 11 to 15 seconds
    playing = setInterval(() => {
      st.month = Math.min(ext.max, st.month + by);
      paint();
      if (st.month >= ext.max) { st.month = null; play(false); }
    }, steps < 70 ? 220 : 110);
    paint();
  }

  // ── Countries on the chart ────────────────────────────────────────────────
  function toggle(c) {
    if (st.sel.includes(c)) st.sel = st.sel.filter(x => x !== c);
    else { if (st.sel.length >= LINES.length) st.sel.shift(); st.sel.push(c); }
    dress(); paint(); drawChart(); remember();
  }
  function dress() {   // a country keeps its colour for as long as it is on the chart
    for (const c in col) if (!st.sel.includes(c)) delete col[c];
    st.sel.forEach(c => { if (!col[c]) col[c] = LINES.find(l => !Object.values(col).includes(l)); });
  }
  let drawn = null;
  function drawChart() {
    const el = $('mc-chart'), W = el.clientWidth, H = el.clientHeight, on = st.sel.filter(c => data[c]);
    $('mc-spans').innerHTML = SPANS.map(([y, n]) => `<button type="button" data-y="${y}" aria-pressed="${y === st.span}">${n}</button>`).join('');
    $('mc-chips').innerHTML = st.sel.map(c => `<button type="button" class="mc-chip" data-c="${c}" style="--c:${col[c]}" aria-label="Remove ${esc(C[c].n)}"><i></i>${esc(C[c].n)}${data[c] ? '' : ' <em>no data</em>'}${X}</button>`).join('')
      + `<span class="mc-key" style="--c:#b6bdc9"><i></i>Median of ${Object.keys(data).length} countries</span>${st.sel.length < LINES.length ? '<span>Pick a country on the map or in the ranking to add it.</span>' : ''}`;
    const x1 = ext.max, x0 = Math.max(ext.min, st.span ? x1 - st.span * 12 : ext.min);
    const pts = s => {
      const out = [];
      for (let p = Math.max(s[1], M.periodAt(s[0], x0 + M.span(s[0]) - 1)); p <= M.last(s); p++) { const v = M.period(s, p); if (v !== null) out.push([M.monthOf(s[0], p), v, p]); }
      return out;
    };
    const lines = on.map(c => ({ c, f: data[c][0], p: pts(data[c]) })).filter(l => l.p.length);
    const mid = [], every = Math.max(ext.step, Math.ceil((x1 - x0) / 240 / ext.step) * ext.step), all = Object.values(data);
    for (let m = x1; m >= x0; m -= every) { const v = all.map(s => M.at(s, m, 1.5)).filter(Boolean).map(o => o.v); if (v.length >= 5) mid.unshift([m, M.median(v)]); }
    const vals = [...lines.flatMap(l => l.p.map(p => p[1])), ...mid.map(p => p[1])];
    if (!vals.length) { drawn = null; el.innerHTML = '<div class="mc-err">No history for these countries in this period.</div>'; return; }
    const ty = M.ticks(Math.min(...vals), Math.max(...vals), 5), lo = ty[0], hi = ty[ty.length - 1];
    const L = 8 + Math.max(...ty.map(t => M.fmtCut(t, ind.unit).length)) * 7, wide = W > 620, R = wide ? 120 : 10, T = 10, B = 28;
    const X_ = m => L + (x1 > x0 ? (m - x0) / (x1 - x0) : 0.5) * (W - L - R), Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const path = p => 'M' + p.map(q => X_(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('L');
    const yrs = (x1 - x0) / 12, n = Math.max(2, (W - L - R) / 90), ys = [1, 2, 5, 10, 20, 50].find(s => yrs / s <= n) || 50;
    let xs = ''; for (let y = Math.ceil(x0 / 12 / ys) * ys; y * 12 <= x1; y += ys) xs += `<text x="${X_(y * 12)}" y="${H - 6}" text-anchor="middle">${y}</text>`;
    // names at the ends of the lines, pushed apart where they would overlap
    const ends = wide ? lines.map(l => ({ c: l.c, y: Y(l.p[l.p.length - 1][1]) })).sort((a, b) => a.y - b.y) : [];
    ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 16); });
    for (let i = ends.length - 1, max = H - B; i >= 0; i--, max -= 16) ends[i].y = Math.min(ends[i].y, max);
    const cut = s => (s.length > 15 ? s.slice(0, 14).trim() + '…' : s);
    el.innerHTML = `<svg role="img" aria-label="${esc(ind.name)} over time">${ty.map(t => `<line class="${t === 0 && lo < 0 ? 'zl' : 'gl'}" x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}"/><text x="0" y="${Y(t) + 4}">${M.fmtCut(t, ind.unit)}</text>`).join('')}${xs}
      ${st.month != null && st.month >= x0 ? `<line class="at" x1="${X_(st.month)}" x2="${X_(st.month)}" y1="${T}" y2="${H - B}"/>` : ''}
      ${mid.length ? `<path class="md" d="${path(mid)}"/>` : ''}${lines.map(l => (l.p.length > 1 ? `<path d="${path(l.p)}" stroke="${col[l.c]}"/>` : `<circle cx="${X_(l.p[0][0])}" cy="${Y(l.p[0][1])}" r="4" fill="${col[l.c]}"/>`)).join('')}
      ${ends.map(e => `<text class="nm" x="${W - R + 10}" y="${e.y + 4}">${esc(cut(C[e.c].n))}</text>`).join('')}<g class="hv"></g></svg>`;
    drawn = { X_, Y, x0, x1, L, R, T, B, W, H, lines, mid };
  }
  function chartHover(e) {
    const d = drawn, g = $('mc-chart').querySelector('.hv');
    if (!d || !g) return;
    if (!e) { g.innerHTML = ''; return showTip(null); }
    const r = $('mc-chart').getBoundingClientRect(), px = Math.min(d.W - d.R, Math.max(d.L, e.clientX - r.left));
    let m = d.x0 + (px - d.L) / (d.W - d.L - d.R) * (d.x1 - d.x0);
    m = Math.min(d.x1, Math.round(m / ext.step) * ext.step);
    const hits = d.lines.map(l => ({ c: l.c, o: M.at(data[l.c], m, 1.5) })).filter(h => h.o).sort((a, b) => b.o.v - a.o.v);
    const md = d.mid.length ? d.mid.reduce((a, b) => (Math.abs(b[0] - m) < Math.abs(a[0] - m) ? b : a)) : null;
    const f = ext.step === 12 ? 'A' : ext.step === 3 ? 'Q' : 'M', x = d.X_(m);
    g.innerHTML = `<line class="cx" x1="${x}" x2="${x}" y1="${d.T}" y2="${d.H - d.B}"/>` + hits.map(h => { const at = d.X_(M.monthOf(h.o.f, h.o.p)); return at >= d.L ? `<circle cx="${at}" cy="${d.Y(h.o.v)}" r="5" fill="${col[h.c]}"/>` : ''; }).join('');
    showTip(`<b>${M.label(f, M.periodAt(f, m))}</b>` + hits.map(h => `<div class="r" style="--c:${col[h.c]}"><i></i>${esc(C[h.c].n)}<b>${M.fmt(h.o.v, ind.unit)}</b></div>`).join('')
      + (md ? `<div class="r" style="--c:#b6bdc9"><i></i>Median<b>${M.fmt(md[1], ind.unit)}</b></div>` : ''), e);
  }

  // ── Showing an indicator ──────────────────────────────────────────────────
  function fail(retry) {
    $('mc-map').removeAttribute('aria-busy');
    const box = document.createElement('div'); box.className = 'mc-err';
    box.innerHTML = 'This indicator could not be loaded.<button type="button">Try again</button>';
    box.lastChild.onclick = () => { $('mc-map').setAttribute('aria-busy', 'true'); retry(); };
    $('mc-map').replaceChildren(box); paths = {}; data = null;
    ['mc-legend', 'mc-list', 'mc-facts', 'mc-chart', 'mc-chips', 'mc-src'].forEach(i => { $(i).innerHTML = ''; });
    $('mc-time').hidden = true; $('mc-sort').textContent = '';
  }
  async function show(id) {
    const turn = ++wanted;
    if (playing) play(false);
    showTip(null);
    st.id = id; ind = byId[id];
    drawPills();
    document.title = `Keyn – ${ind.name} by country`;
    $('mc-title').innerHTML = esc(ind.name) + star(id); $('mc-about').textContent = ind.about;
    $('mc-main').style.opacity = data ? 0.45 : ''; remember();
    let got;
    try { got = await load(id); } catch (e) { if (turn === wanted) { $('mc-main').style.opacity = ''; fail(() => show(id)); } return; }
    if (turn !== wanted) return;   // another one was picked meanwhile
    $('mc-main').style.opacity = '';
    data = got.data; st.month = null; ext = M.extent(data);
    const latest = Object.keys(data).filter(c => C[c]).map(c => M.at(data[c], ext.max, stale())).filter(Boolean).map(o => o.v);
    scale = M.scale(latest, ind.div);
    const up = scale.cuts.length + 1 - scale.neg, spread = (r, n) => (n === 1 ? [r[Math.floor(r.length / 2)]] : Array.from({ length: n }, (_, i) => r[Math.round(i * (r.length - 1) / (n - 1))]));
    colors = [...(scale.neg === 1 ? [DOWN[2]] : scale.neg ? spread(DOWN, scale.neg) : []), ...spread(UP, up)];
    if (!Object.keys(paths).length) { drawMap(); frame(); }
    Object.assign($('mc-range'), { min: ext.min, max: ext.max, step: ext.step });
    $('mc-time').hidden = ext.max <= ext.min;
    drawRegions(); drawLegend(); paint(); drawYears(); drawChart();
    $('mc-src').innerHTML = `Source: ${ind.src.map(k => SRC[k]).join(', ')}. Updated ${new Date(got.updated + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}. Countries report at different times, so each value shows its own date.`;
  }

  // ── Start ─────────────────────────────────────────────────────────────────
  function wire() {
    initMap();
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-star]'); if (b) return toggleStar(b.dataset.star);
      const i = e.target.closest('[data-i]'); if (i) { $('mc-dlg').close(); show(i.dataset.i); }
      if (!e.target.closest('.mc-pick')) openRegions(false);
    });
    $('mc-more').onclick = openPicker;
    $('mc-dlg-x').onclick = () => $('mc-dlg').close();
    $('mc-dlg').addEventListener('click', e => { if (e.target === $('mc-dlg')) $('mc-dlg').close(); });
    $('mc-cats').onclick = e => { const b = e.target.closest('[data-cat]'); if (b) { dlgCat = b.dataset.cat; drawPicker(); $('mc-inds').scrollTop = 0; } };
    $('mc-q').oninput = drawPicker;
    $('mc-q').onkeydown = e => { const f = $('mc-inds').querySelector('[data-i]'); if (e.key === 'Enter' && $('mc-q').value.trim() && f) f.click(); };
    $('mc-region').onclick = () => openRegions($('mc-regions').hidden);
    $('mc-regions').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; st.region = b.dataset.r; openRegions(false); $('mc-region').focus(); drawRegions(); frame(); $('mc-list').scrollTop = 0; paint(); remember(); };
    $('mc-regions').onkeydown = e => {
      const all = [...$('mc-regions').children], i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
      if (e.key === 'Escape') { openRegions(false); $('mc-region').focus(); }
    };
    $('mc-sort').onclick = () => { st.desc = !st.desc; $('mc-list').scrollTop = 0; paint(); };
    const list = $('mc-list');
    list.onclick = e => { const b = e.target.closest('.mc-row'); if (b) { const c = b.dataset.c; toggle(c); const again = list.querySelector(`[data-c="${c}"]`); if (again) again.focus({ preventScroll: true }); } };
    list.onmouseover = e => { const b = e.target.closest('.mc-row'); hover(b ? b.dataset.c : null); }; list.onmouseleave = () => hover(null);
    $('mc-chips').onclick = e => { const b = e.target.closest('.mc-chip'); if (b) toggle(b.dataset.c); };
    $('mc-spans').onclick = e => { const b = e.target.closest('[data-y]'); if (b) { st.span = +b.dataset.y; drawChart(); } };
    let raf = 0;
    $('mc-range').oninput = e => { if (playing) play(false); const v = +e.target.value; st.month = v >= ext.max ? null : v; cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { paint(); drawChart(); }); };
    $('mc-play').onclick = () => play(!playing);
    $('mc-legend').onmouseover = e => {
      const k = e.target.closest('[data-k]'), box = $('mc-map'); box.classList.toggle('dim', !!k);
      if (k) for (const c in paths) { const o = values.get(c); paths[c].classList.toggle('lit', !!o && M.classOf(o.v, scale.cuts) === +k.dataset.k); }
    };
    $('mc-legend').onmouseleave = () => $('mc-map').classList.remove('dim');
    $('mc-chart').addEventListener('pointermove', chartHover); $('mc-chart').addEventListener('pointerdown', chartHover);
    $('mc-chart').addEventListener('pointerleave', () => chartHover(null));
    let rs = 0; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { if (data) { drawYears(); drawChart(); } }, 120); });
    addEventListener('scroll', () => hover(null), { passive: true });
  }
  async function start() {
    load(st.id).catch(() => {});   // ahead of the rest: it is the slowest
    try { [cat, map] = await Promise.all([getJSON('/api/macro'), getJSON('/data/world-macro.json?v=1')]); } catch (e) { return fail(start); }
    byId = Object.fromEntries(cat.indicators.map(x => [x.id, x]));
    C = Object.fromEntries(map.c.map(c => [c.id, c]));
    if (!byId[st.id]) st.id = cat.featured[0];
    st.sel = (url.has('c') ? url.get('c') : 'US,CN,DE,JP').split(',').filter((c, i, a) => C[c] && a.indexOf(c) === i).slice(0, LINES.length);
    dress();
    if (!wire.done) { wire(); wire.done = true; }
    show(st.id);
  }
  start();
})();
