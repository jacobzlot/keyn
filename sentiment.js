/**
 * The Sentiment page (sentiment.html): both readings of /api/sentiment (sentiment_model.py), what pushes them up and
 * down, their past year, and every indicator. The home page shows the same dials in a block (home.js).
 */
(function () {
  'use strict';
  const { BAND_NAMES, BAND_COLORS, BAND_TEXT, bandOf, dialSVG } = window.KEYNMood, $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const VIEWS = [['short', 'Short term', 'Measured in weeks', '#7a2fe6'], ['long', 'Long term', 'Measured in months', '#e07a10']];
  const fmtDay = (t, o) => new Date(t * 1000).toLocaleDateString('en-US', { timeZone: 'UTC', ...(o || { month: 'short', day: 'numeric', year: 'numeric' }) });
  const low = s => BAND_NAMES[bandOf(s)].toLowerCase();
  const val = v => (v == null ? '–' : esc(String(v).replace(/^-/, '−')));
  const reading = (p, years) => (p >= 50 ? `More bullish than ${p}% of the past ${years} years.` : `More bearish than ${100 - p}% of the past ${years} years.`);
  const about = n => (/^(vs|From) /.test(n) ? 'S&P 500 ' + n.replace('From', 'from') : n === '12-month return' ? 'S&P 500 ' + n : n);   // on their own, away from their group's title
  let data = null;

  // ── The reading in a sentence, and the two dials ──────────────────────────
  function lede() {
    const s = data.short.score, l = data.long.score, same = bandOf(s) === bandOf(l);
    $('ms-lede').textContent = (same ? `The market reads ${low(s)} over both weeks and months.` : `The market reads ${low(s)} over weeks and ${low(l)} over months.`)
      + ` As of ${fmtDay(Math.max(data.short.asof, data.long.asof))}.`;
  }
  function dial([key, name, sub]) {
    const m = data[key], z = bandOf(m.score), el = $(key);
    const was = [['A week ago', m.week], ['A month ago', m.month]].filter(x => x[1] != null)
      .map(([k, v]) => `<div><dt>${k}</dt><dd><b>${Math.round(v)}</b> <span style="color:${BAND_TEXT[bandOf(v)]}">${BAND_NAMES[bandOf(v)]}</span></dd></div>`).join('');
    el.innerHTML = `<div class="ms-dial-hd"><h2>${name}</h2><span>${sub}</span></div>
      <div class="ms-dial-bd"><div class="ms-dial-v">${dialSVG()}<b style="color:${BAND_TEXT[z]}">${BAND_NAMES[z]}</b></div>
      <dl><div class="now"><dt>Now</dt><dd><b>${Math.round(m.score)}</b> of 100</dd></div>${was}</dl></div>`;
    el.querySelectorAll('.hm-dial-seg').forEach(p => p.classList.toggle('on', +p.dataset.z === z));
    requestAnimationFrame(() => { el.querySelector('.hm-dial-needle').style.transform = `rotate(${(m.score * 1.8 - 90).toFixed(1)}deg)`; });
  }

  // ── What is moving it: the indicators furthest from the middle ────────────
  function pushes() {
    const all = VIEWS.flatMap(([k, name]) => data[k].groups.flatMap(g => g.items.filter(i => i.pct != null).map(i => ({ ...i, view: name, years: data[k].years }))));
    const up = all.filter(i => i.pct >= 60).sort((a, b) => b.pct - a.pct).slice(0, 4), dn = all.filter(i => i.pct <= 40).sort((a, b) => a.pct - b.pct).slice(0, 4);
    const card = (title, cls, d, list, none) => `<div class="ms-card ms-push ${cls}"><h3><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>${title}</h3>${list.length
      ? `<ul>${list.map(i => `<li><div><b>${esc(about(i.name))}</b><span>${i.view}</span></div><strong>${val(i.value)}</strong><p>${reading(i.pct, i.years)}</p></li>`).join('')}</ul>` : `<p class="ms-none">${none}</p>`}</div>`;
    $('ms-push').innerHTML = card('Bullish signs', 'up', 'M4.5 11.5l7-7M5.5 4.5h6v6', up, 'Nothing stands out as bullish right now.') + card('Bearish signs', 'dn', 'M4.5 4.5l7 7M11.5 5.5v6h-6', dn, 'Nothing stands out as bearish right now.');
  }

  // ── The past year: two lines on one 0 to 100 scale, the bands behind ──────
  let chart = null;
  function draw() {
    const box = $('ms-chart'), W = box.clientWidth, H = W < 640 ? 260 : 340, L = W < 640 ? 4 : 104, R = 40, T = 8, B = 28;
    if (!W) return;
    // the days both have, by date: the two series can end on different days
    const maps = VIEWS.map(([k]) => new Map(data[k].history)), days = [...new Set(maps.flatMap(m => [...m.keys()]))].sort((a, b) => a - b);
    const x = i => L + i / Math.max(1, days.length - 1) * (W - L - R), y = v => T + (1 - v / 100) * (H - T - B);
    const months = [];
    days.forEach((d, i) => { const m = fmtDay(d, { month: 'short' }); if (i && m !== fmtDay(days[i - 1], { month: 'short' })) months.push([i, m]); });
    const every = Math.ceil(months.length / Math.max(2, Math.floor(W / 90)));
    const line = m => { let on = false; return days.map((d, i) => { const v = m.get(d); if (v == null) return ''; const p = (on ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); on = true; return p; }).join(''); };
    const ends = VIEWS.map(([k, , , c]) => ({ c, v: data[k].history[data[k].history.length - 1][1] })), gap = 15;
    const [hi, lo] = ends.slice().sort((a, b) => b.v - a.v);
    hi.y = y(hi.v); lo.y = y(lo.v);
    if (lo.y - hi.y < gap) { const mid = (hi.y + lo.y) / 2; hi.y = mid - gap / 2; lo.y = mid + gap / 2; }
    box.innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true">
      ${BAND_COLORS.map((c, i) => `<rect x="${L}" y="${y(i * 20 + 20)}" width="${W - L - R}" height="${(H - T - B) / 5}" fill="${c}" opacity=".07"/>${L > 50 ? `<text x="0" y="${y(i * 20 + 10) + 4}">${BAND_NAMES[i]}</text>` : ''}`).join('')}
      ${[20, 40, 60, 80].map(v => `<path class="g" d="M${L} ${y(v)}H${W - R}"/>`).join('')}
      ${months.filter((_, i) => i % every === 0).map(([i, m]) => `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${m}</text>`).join('')}
      ${VIEWS.map(([, , , c], i) => `<path class="l" d="${line(maps[i])}" stroke="${c}"/>`).join('')}
      ${ends.map(e => `<circle cx="${x(days.length - 1)}" cy="${y(e.v)}" r="4" fill="${e.c}"/><text class="e" x="${W - R + 10}" y="${e.y + 4}">${Math.round(e.v)}</text>`).join('')}
      <g class="h" visibility="hidden"><path/>${VIEWS.map(([, , , c]) => `<circle r="4.5" fill="${c}"/>`).join('')}</g></svg><div class="ms-tip" hidden></div>`;
    chart = { days, maps, x, y, L, R, T, B, W, H, at: null };
  }
  function point(i) {
    const box = $('ms-chart'), h = box.querySelector('.h'), tip = box.querySelector('.ms-tip'), c = chart;
    if (!c || !h) return;
    c.at = i;
    h.setAttribute('visibility', i == null ? 'hidden' : 'visible'); tip.hidden = i == null;
    if (i == null) return;
    const X = c.x(i), vals = c.maps.map(m => m.get(c.days[i]));
    h.querySelector('path').setAttribute('d', `M${X} ${c.T}V${c.H - c.B}`);
    h.querySelectorAll('circle').forEach((o, k) => { o.setAttribute('visibility', vals[k] == null ? 'hidden' : 'inherit'); if (vals[k] != null) { o.setAttribute('cx', X); o.setAttribute('cy', c.y(vals[k])); } });
    tip.innerHTML = `<span>${fmtDay(c.days[i])}</span>` + VIEWS.map(([, n, , col], k) => (vals[k] == null ? '' : `<div><i style="background:${col}"></i><b>${Math.round(vals[k])}</b>${n}, ${low(vals[k])}</div>`)).join('');
    const w = tip.offsetWidth;
    tip.style.left = (X + 14 + w > c.W ? X - 14 - w : X + 14) + 'px';
  }
  function wireChart() {
    const box = $('ms-chart');
    box.addEventListener('pointermove', e => {
      if (!chart) return;
      const px = e.clientX - box.getBoundingClientRect().left, n = chart.days.length - 1;
      point(Math.max(0, Math.min(n, Math.round((px - chart.L) / (chart.W - chart.L - chart.R) * n))));
    });
    box.addEventListener('pointerleave', () => point(null));
    box.addEventListener('blur', () => { point(null); $('ms-say').textContent = ''; });
    box.addEventListener('keydown', e => {
      const step = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
      if (!step || !chart) return;
      e.preventDefault();
      const n = chart.days.length - 1;
      point(Math.max(0, Math.min(n, (chart.at == null ? n : chart.at) + step)));
      $('ms-say').textContent = box.querySelector('.ms-tip').innerText.replace(/\s+/g, ' ');
    });
    let width = 0;
    new ResizeObserver(() => { if (data && box.clientWidth !== width) { width = box.clientWidth; draw(); } }).observe(box);
  }

  // ── Every indicator ───────────────────────────────────────────────────────
  function lists() {
    $('ms-all').innerHTML = VIEWS.map(([k, name]) => `<div class="ms-list"><h3>${name}<span>against the past ${data[k].years} years</span></h3>${data[k].groups.map(g => {
      const z = g.score == null ? null : bandOf(g.score);
      return `<section class="ms-g"><h4>${esc(g.name)}${z == null ? '' : `<span style="color:${BAND_TEXT[z]}">${BAND_NAMES[z]}</span>`}</h4>${g.items.map(i => `<div class="ms-i">
        <div class="ms-i-t"><b>${esc(i.name)}</b><strong>${val(i.value)}</strong></div>
        <div class="ms-bar" role="img" aria-label="${i.pct == null ? 'No rank right now' : `Rank ${i.pct} of 100`}">${i.pct == null ? '' : `<i style="left:${i.pct}%;background:${BAND_COLORS[bandOf(i.pct)]}"></i>`}</div><span class="ms-i-r">${i.pct == null ? '' : i.pct}</span>
        <p>${esc(i.info)}</p></div>`).join('')}</section>`;
    }).join('')}</div>`).join('');
  }

  function render() {
    lede(); VIEWS.forEach(dial); pushes(); lists();
    $('ms-key').innerHTML = VIEWS.map(([, n, , c]) => `<span><i style="background:${c}"></i>${n}</span>`).join('');
    $('ms-rest').hidden = false;
    $('ms').removeAttribute('aria-busy');
    draw();
  }

  async function load() {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 45000);      // the first request of a day fetches 15 years of data
    try {
      const r = await fetch('/api/sentiment', { signal: stop.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (!d.short || !d.long || d.short.score == null || d.long.score == null) throw new Error('incomplete answer');
      if (data && data.short.asof === d.short.asof && data.short.score === d.short.score && data.long.score === d.long.score) return;
      data = d;
      render();
    } catch (e) {
      console.warn('[sentiment]', e.message);
      if (data) return;                       // keep what is on show
      $('ms').removeAttribute('aria-busy');
      $('ms-lede').textContent = 'The readings are unavailable right now.';
      $('ms-dials').innerHTML = '<div class="ms-card ms-off"><p>The data didn’t load. It usually comes back within a few minutes.</p><button type="button">Try again</button></div>';
      $('ms-dials').querySelector('button').addEventListener('click', () => location.reload());
    } finally { clearTimeout(timer); }
  }
  wireChart();
  load().then(() => { if (data && location.hash === '#long') $('long').scrollIntoView({ block: 'center' }); });
  setInterval(() => { if (!document.hidden && data) load(); }, 600000);
})();
