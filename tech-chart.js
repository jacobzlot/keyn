/* The Technicals chart: candles that can be dragged and zoomed, studies over and under them, and drawing tools.
   technicals.js builds the page around it (menus, the guide, the sections) and hands it candles:
     const c = KeynChart.create(host, { sym, money, onHover(i, price), onDraw(shapes) });
     c.source(src); c.window(from, to); c.studies(state); c.lesson(id | null); c.look({ type, log, full, lead })   lead: the chart the keys work on
     c.cross({ t, day, step, v } | null) shows where the pointer is on another chart; c.rest() puts the tool away
     c.source(src, true) swaps in fresher candles and c.tick() repaints after the last one changed, both without moving the view
   src: { key, iv, step (days in a candle, 0 under a day), s: { o h l c v, vwap?, and tech_analysis.py's own studies }, T: [ms], at: [{ y m d wd hm }], from, unit, when(i), levels, pivots, cross: [{ i, kind }], events: [{ i, tone, say }], vs: [{ s, n, c, v: [closes on these candles] }] }
   Drawings are kept by time and price, so they stay in place on every candle size, and saved in this browser per stock. */
(() => {
  'use strict';
  const M = window.KeynMath, fin = M.fin, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), NA = '–';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COL = { up: '#3dbb6a', dn: '#f0705f', text: '#f2f4f7', mid: '#d0d5dd', muted: '#98a2b3', faint: '#7b8494', grid: 'rgba(255,255,255,.055)', rule: 'rgba(255,255,255,.09)', bg: '#0b0d11', accent: '#b794ff',
    amber: '#f5b546', violet: '#c084fc', blue: '#60a5fa', cyan: '#22d3ee', slate: '#94a3b8', pink: '#f472b6', line: '#c7cbd3' };
  const RGB = { up: '61,187,106', dn: '240,112,95' };
  const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ── Studies ─────────────────────────────────────────────────────────────
  // where: over the candles or in a pane of their own. say: what it answers, in plain words. set: the lengths that can be changed.
  const N = (k, label, lo = 2, hi = 400) => ({ k, label, lo, hi }), T = { k: 'type', pick: ['SMA', 'EMA'] };
  const STUDIES = [
    { id: 'ma0', g: 'Trend', name: 'Fast average', say: 'The last week or two, smoothed', c: COL.pink, def: { n: 9, type: 'EMA' }, set: [N('n', 'Candles'), T] },
    { id: 'ma1', g: 'Trend', name: 'Short average', say: 'The last month, smoothed', c: COL.blue, def: { n: 20, type: 'SMA' }, set: [N('n', 'Candles'), T] },
    { id: 'ma2', g: 'Trend', name: 'Medium average', say: 'The last few months, smoothed', c: COL.amber, def: { n: 50, type: 'SMA' }, set: [N('n', 'Candles'), T] },
    { id: 'ma3', g: 'Trend', name: 'Long average', say: 'The most watched line of all', c: COL.violet, def: { n: 200, type: 'SMA' }, set: [N('n', 'Candles'), T] },
    { id: 'st', g: 'Trend', name: 'Supertrend', say: 'One line: green under the price when up, red above when down', c: COL.up, def: { n: 10, k: 3 }, set: [N('n', 'Candles'), N('k', 'Width', 1, 10)] },
    { id: 'sar', g: 'Trend', name: 'Parabolic SAR', say: 'Dots that trail the trend and flip when it ends', c: COL.mid, def: {} },
    { id: 'ichi', g: 'Trend', name: 'Ichimoku cloud', say: 'Above the cloud is up, inside is undecided', c: COL.cyan, def: { x: 9, y: 26, z: 52 }, set: [N('x', 'Fast'), N('y', 'Base'), N('z', 'Slow')] },
    { id: 'adx', g: 'Trend', pane: 1, name: 'ADX', say: 'How strong the trend is, up or down', c: COL.line, def: { n: 14 }, set: [N('n', 'Candles')] },
    { id: 'levels', g: 'Price levels', name: 'Support and resistance', say: 'Prices where it turned before', c: COL.mid, def: {} },
    { id: 'vp', g: 'Price levels', name: 'Volume by price', say: 'Which prices most shares changed hands at', c: COL.slate, def: { rows: 28 }, set: [N('rows', 'Rows', 8, 80)] },
    { id: 'vwap', g: 'Price levels', name: 'VWAP', say: 'The average price paid today. Up to 1-hour candles', c: COL.cyan, def: {} },
    { id: 'piv', g: 'Price levels', name: 'Pivot points', say: 'Yesterday’s range turned into levels for today', c: COL.amber, def: {} },
    { id: 'rsi', g: 'Momentum', pane: 1, name: 'RSI', say: 'Has it moved too far, too fast?', c: COL.line, def: { n: 14 }, set: [N('n', 'Candles')] },
    { id: 'macd', g: 'Momentum', pane: 1, name: 'MACD', say: 'Is the move speeding up or slowing down?', c: COL.blue, def: { a: 12, b: 26, s: 9 }, set: [N('a', 'Fast'), N('b', 'Slow'), N('s', 'Signal')] },
    { id: 'stoch', g: 'Momentum', pane: 1, name: 'Stochastic', say: 'Is it closing near its recent high or low?', c: COL.amber, def: { n: 14, m: 3 }, set: [N('n', 'Candles'), N('m', 'Smooth', 1)] },
    { id: 'cci', g: 'Momentum', pane: 1, name: 'CCI', say: 'How far from its usual price', c: COL.cyan, def: { n: 20 }, set: [N('n', 'Candles')] },
    { id: 'willr', g: 'Momentum', pane: 1, name: 'Williams %R', say: 'Stochastic, counted down from the high', c: COL.pink, def: { n: 14 }, set: [N('n', 'Candles')] },
    { id: 'vol', g: 'Volume', name: 'Volume', say: 'How many shares traded', c: COL.faint, def: {} },
    { id: 'obv', g: 'Volume', pane: 1, name: 'On-balance volume', say: 'Volume added on up days, taken off on down days', c: COL.blue, def: {} },
    { id: 'mfi', g: 'Volume', pane: 1, name: 'Money flow index', say: 'RSI that counts volume too', c: COL.up, def: { n: 14 }, set: [N('n', 'Candles')] },
    { id: 'cmf', g: 'Volume', pane: 1, name: 'Chaikin money flow', say: 'Are closes near the high on heavy trading?', c: COL.up, def: { n: 20 }, set: [N('n', 'Candles')] },
    { id: 'bb', g: 'Swings', name: 'Bollinger Bands', say: 'Where most closes land', c: COL.slate, def: { n: 20, k: 2 }, set: [N('n', 'Candles'), N('k', 'Width', 1, 5)] },
    { id: 'kc', g: 'Swings', name: 'Keltner Channels', say: 'Bands built from the usual daily range', c: COL.cyan, def: { n: 20, k: 2 }, set: [N('n', 'Candles'), N('k', 'Width', 1, 10)] },
    { id: 'dc', g: 'Swings', name: 'Donchian Channels', say: 'The highest high and lowest low lately', c: COL.blue, def: { n: 20 }, set: [N('n', 'Candles')] },
    { id: 'atr', g: 'Swings', pane: 1, name: 'ATR', say: 'How much it moves in one candle', c: COL.amber, def: { n: 14 }, set: [N('n', 'Candles')] },
    { id: 'earn', g: 'Events', name: 'Earnings reports', say: 'Green beat what was expected, red missed', c: COL.up, def: {} },
  ];
  const BY = Object.fromEntries(STUDIES.map(s => [s.id, s]));
  const fresh = on => Object.fromEntries(STUDIES.map(s => [s.id, { on: on.includes(s.id), ...s.def }]));

  // ── Drawing tools ───────────────────────────────────────────────────────
  const TOOLS = [
    { id: 'move', name: 'Move', key: 'Esc', say: 'Drag the chart, pick a drawing to change it.', d: 'M5 3.5 15.5 10l-4.6 1.2L8.6 16Z' },
    { id: 'trend', name: 'Trend line', key: 'Alt T', say: 'Join two lows in a rise, or two highs in a fall. A close through the line warns the trend is ending.', d: 'M5.2 14.8 14.8 5.2M4 16a1.6 1.6 0 1 0 0-.01M16 4a1.6 1.6 0 1 0 0-.01' },
    { id: 'ray', name: 'Extended line', key: 'Alt R', say: 'A trend line that carries on into the future.', d: 'M5.2 14.8 17 3M4 16a1.6 1.6 0 1 0 0-.01M10.4 9.6a1.6 1.6 0 1 0 0-.01M17 7V3h-4' },
    { id: 'hline', name: 'Price line', key: 'Alt H', say: 'Click a price where it turned more than once: support under it, resistance over it.', d: 'M2.5 10h15M10 10a1.6 1.6 0 1 0 0-.01' },
    { id: 'alert', name: 'Price alert', key: 'Alt A', say: 'Click a price. We tell you when the stock gets there.', d: 'M5 14V9.5a5 5 0 0 1 10 0V14l1.5 1.500h-13ZM8.500 17.500h3M10 4.500V3' },
    { id: 'vline', name: 'Date line', key: 'Alt V', say: 'Mark a day, such as an earnings report.', d: 'M10 2.5v15M10 10a1.6 1.6 0 1 0 0-.01' },
    { id: 'chan', name: 'Channel', key: 'Alt C', say: 'Click along the lows, then once at a high. Prices often travel between the two lines.', d: 'M3 12.5 13 4M7 16 17 7.5' },
    { id: 'rect', name: 'Zone', key: 'Alt Z', say: 'Drag over an area where the price keeps turning.', d: 'M3.5 5.5h13v9h-13Z' },
    { id: 'fib', name: 'Fibonacci', key: 'Alt F', say: 'Drag from the start of a move to its end. Pullbacks often pause at 38%, 50% or 62% of the way back.', d: 'M3 4h14M3 8.5h14M3 12h14M3 16h14' },
    { id: 'pos', name: 'Trade plan', key: 'Alt P', say: 'Click where you would buy, then drag the target and the stop. It shows what you could gain for each dollar at risk.', d: 'M3.5 4h13v6h-13ZM3.5 10h13v5h-13Z' },
    { id: 'meas', name: 'Measure', key: 'Alt M', say: 'Drag between two points to see the change in dollars, percent and time.', d: 'M3 13.5 13.5 3l3.5 3.5L6.5 17ZM7 9.5l1.6 1.6M9.8 6.7l1.6 1.6' },
    { id: 'avwap', name: 'VWAP from here', key: 'Alt W', say: 'Click a day, such as a big low. The line is the average price everyone has paid since.', d: 'M4 5v11M4 14c4 0 4-6 7-6s3 2 6-2' },
    { id: 'brush', name: 'Brush', key: 'Alt B', say: 'Draw freely.', d: 'M3.5 16.5c0-3 1.5-3.5 3-3.5s2 1.2 1 2.5-4 1-4 1ZM8 12.5 16.5 3.5' },
    { id: 'text', name: 'Note', key: 'Alt N', say: 'Click where the note should go.', d: 'M4.5 5h11M10 5v11' },
  ];
  const TOOL = Object.fromEntries(TOOLS.map(t => [t.id, t]));
  const NEED = { hline: 1, vline: 1, avwap: 1, text: 1, pos: 1, trend: 2, ray: 2, rect: 2, fib: 2, meas: 2, chan: 3 };
  const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1], INK = ['#b794ff', '#60a5fa', '#3dbb6a', '#f5b546', '#f0705f', '#f2f4f7'];

  // ── Number and tick helpers ─────────────────────────────────────────────
  const px = v => !fin(v) ? NA : Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Math.abs(v) >= 1 ? v.toFixed(2) : String(+v.toPrecision(3));
  const axisFmt = v => Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 1 || !v ? v.toFixed(2) : String(+v.toPrecision(2));
  const big = v => { if (!fin(v)) return NA; const a = Math.abs(v), s = v < 0 ? '−' : ''; return s + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : String(Math.round(a))); };
  const pct = (v, dp = 1) => !fin(v) ? NA : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}%`;
  function niceTicks(lo, hi, count) {
    const s0 = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(s0)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(x => x >= s0) || 10 * mag, out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toFixed(10));
    return out;
  }
  function logTicks(lo, hi, max) {
    if (hi / lo < 4) return niceTicks(lo, hi, max);
    for (const ms of [[1, 2, 5], [1, 3], [1]]) { const out = []; for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) ms.forEach(m => { const v = m * 10 ** k; if (v >= lo && v <= hi) out.push(+v.toPrecision(6)); }); if (out.length <= max) return out; }
    return [];
  }
  const still = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function create(host, opts) {
    const money = opts.money || (v => '$' + px(v)), KEY = `keyn.tx.draw:${opts.sym}`;
    host.classList.add('txc');
    host.innerHTML = `<div class="txc-rail" role="toolbar" aria-label="Drawing tools"><div class="txc-tools">${TOOLS.map(t => `<button type="button" data-tool="${t.id}" aria-label="${t.name}" aria-pressed="${t.id === 'move'}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="${t.d}"/></svg></button>`).join('')}</div>
        <div class="txc-acts">${[['magnet', 'Snap to candles', 'Points land on the nearest open, high, low or close.', 'M5 3v7a5 5 0 0 0 10 0V3h-3.5v7a1.5 1.5 0 0 1-3 0V3ZM5 6.5h3.5M11.5 6.5H15'], ['hide', 'Hide drawings', '', 'M2.5 10S5 5 10 5s7.5 5 7.5 5-2.5 5-7.5 5-7.5-5-7.5-5ZM10 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'], ['undo', 'Undo', '', 'M7 4 3.5 7.5 7 11M4 7.5h8a4.2 4.2 0 0 1 0 8.5H8'], ['redo', 'Redo', '', 'M13 4l3.5 3.5L13 11M16 7.5H8A4.2 4.2 0 0 0 8 16h4'], ['clear', 'Delete all drawings', '', 'M4 6h12M8 6V4h4v2M5.5 6l.8 10.5h7.4L14.5 6M8.5 9v4.5M11.5 9v4.5']].map(([k, n, s, d]) => `<button type="button" data-act="${k}" data-name="${n}" data-say="${s}" aria-label="${n}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg></button>`).join('')}</div></div>
      <div class="txc-v"><canvas tabindex="0" role="img"></canvas><div class="txc-zoom">${[['in', 'Zoom in', 'M10 5v10M5 10h10'], ['out', 'Zoom out', 'M5 10h10'], ['fit', 'Back to the range', 'M4 8a6.5 6.5 0 1 1-.5 4M4 3.5V8h4.5']].map(([k, n, d]) => `<button type="button" data-zoom="${k}" aria-label="${n}" title="${n}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg></button>`).join('')}</div>
        <div class="txc-hint" hidden></div><div class="txc-sel" hidden></div><input class="txc-note" maxlength="120" aria-label="Note" hidden></div><div class="txc-tip" role="tooltip" hidden></div>`;
    const $ = q => host.querySelector(q), stage = $('.txc-v'), cv = $('canvas'), ctx = cv.getContext('2d'), hint = $('.txc-hint'), bar = $('.txc-sel'), note = $('.txc-note'), tip = $('.txc-tip');

    let src = null, state = fresh([]), lesson = null, type = 'candle', log = false, full = false, lead = true, ghost = null, view = { a: 0, b: 1 }, home = { a: 0, b: 1 }, ys = null, geo = null, hov = null, raf = 0, anim = 0, cache = {};
    let tool = 'move', draft = null, sel = null, act = null, magnet = true, hidden = false, H = 560, sig = 0;
    let shapes = [], past = [], next = [], bells = [];
    const saved = () => { try { return (JSON.parse(localStorage.getItem(KEY) || '[]') || []).filter(o => o && (NEED[o.k] || o.k === 'brush') && Array.isArray(o.p) && o.p.length && o.p.every(q => fin(q.t) && fin(q.v))); } catch (e) { return []; } }; shapes = saved();
    try { magnet = localStorage.getItem('keyn.tx.magnet') !== '0'; } catch (e) { /* private mode */ }

    const ask = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
    const calc = (id, fn) => { const p = state[id] || {}, k = id + JSON.stringify(p); return k in cache ? cache[k] : (cache[k] = fn(p)); };

    // ── Time and place ──
    const n = () => src.s.c.length, gapMs = () => src.gap || (src.gap = (src.T[n() - 1] - src.T[0]) / Math.max(1, n() - 1) || 864e5);
    const timeAt = i => { const L = n() - 1; return i < 0 ? src.T[0] + i * gapMs() : i > L ? src.T[L] + (i - L) * gapMs() : src.T[i]; };
    function indexOf(t) {
      const A = src.T, L = A.length - 1; if (t <= A[0]) return (t - A[0]) / gapMs(); if (t >= A[L]) return L + (t - A[L]) / gapMs();
      let lo = 0, hi = L; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (A[m] <= t) lo = m; else hi = m; }
      return lo + (t - A[lo]) / (A[hi] - A[lo]);
    }
    const X = i => (i + 0.5 - view.a) / (view.b - view.a) * geo.pw, iAt = x => Math.floor(view.a + x / geo.pw * (view.b - view.a));
    const xy = q => [X(indexOf(q.t)), geo.Y(q.v)];
    function pointAt(x, y) {
      const i = iAt(clamp(x, 0, geo.pw)); let v = geo.V(clamp(y, geo.y0 - 30, geo.y1 + 30));
      if (magnet && i >= 0 && i < n()) { const s = src.s; let d = 13; [s.o[i], s.h[i], s.l[i], s.c[i]].forEach(q => { const e = Math.abs(geo.Y(q) - y); if (e < d) { d = e; v = q; } }); }
      return { t: timeAt(i), v: +v.toPrecision(9) };
    }

    // ── Drawings: keep, undo ──
    function keep() { try { if (shapes.length) localStorage.setItem(KEY, JSON.stringify(shapes)); else localStorage.removeItem(KEY); } catch (e) { /* private mode or full */ } sync(); if (opts.onDraw) opts.onDraw(); }
    const before = () => { past.push(JSON.stringify(shapes)); if (past.length > 60) past.shift(); next = []; };
    function step(from, to) { if (!from.length) return; to.push(JSON.stringify(shapes)); shapes = JSON.parse(from.pop()); sel = null; keep(); pickBar(); ask(); }
    function remove(o) { if (o.k === 'alert') { sel = null; pickBar(); ask(); return opts.onUnalert(o); } before(); shapes = shapes.filter(q => q !== o); sel = null; keep(); pickBar(); ask(); }
    function sync() {
      host.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
      const a = k => $(`[data-act="${k}"]`); a('magnet').setAttribute('aria-pressed', String(magnet)); a('hide').setAttribute('aria-pressed', String(hidden)); a('undo').disabled = !past.length; a('redo').disabled = !next.length; a('clear').disabled = !shapes.length; a('hide').disabled = !shapes.length && !hidden;
      stage.classList.toggle('drawing', tool !== 'move'); hint.hidden = tool === 'move'; if (tool !== 'move') hint.innerHTML = `<b>${TOOL[tool].name}</b> ${TOOL[tool].say}`;
    }
    function setTool(t) { tool = t; draft = null; if (t !== 'move') { sel = null; hidden = false; } sync(); pickBar(); ask(); }
    // Colour, thickness, dashes and delete for the drawing that is picked
    function pickBar() {
      bar.hidden = !sel || !!draft; if (bar.hidden) return;
      const plain = sel.k !== 'pos'; if (sel.k === 'alert') { bar.innerHTML = `<b>Alert at ${esc(money(sel.price))}</b><button type="button" data-del>Delete</button>`; return; }
      bar.innerHTML = `<b>${TOOL[sel.k].name}</b>${plain ? `<span class="txc-ink">${INK.map(c => `<button type="button" data-ink="${c}" aria-label="Color" aria-pressed="${sel.c === c}" style="--c:${c}"></button>`).join('')}</span>` : ''}${sel.k === 'text' ? '<button type="button" data-edit>Edit</button>' : plain && sel.k !== 'meas' ? `<button type="button" data-w aria-label="Thickness"><i style="height:${sel.w}px"></i></button><button type="button" data-dash aria-label="Dashes" aria-pressed="${!!sel.d}"><i class="dash"></i></button>` : ''}<button type="button" data-del>Delete</button>`;
    }
    bar.onclick = e => {
      const b = e.target.closest('button'); if (!b || !sel) return;
      if (b.dataset.del != null) return remove(sel);
      if (b.dataset.edit != null) return write(sel);
      before(); if (b.dataset.ink) sel.c = b.dataset.ink; else if (b.dataset.w != null) sel.w = sel.w % 4 + 1; else sel.d = sel.d ? 0 : 1;
      keep(); pickBar(); ask();
    };
    function write(o) {   // the words of a note, typed where it stands
      const [x, y] = xy(o.p[0]), isNew = !shapes.includes(o); note.hidden = false; note.value = o.txt || ''; note.style.left = clamp(x, 4, geo.pw - 200) + 'px'; note.style.top = clamp(y - 17, 4, H - 40) + 'px'; note.focus();
      let done = false; const end = ok => { if (done) return; done = true; const v = note.value.trim(); const held = document.activeElement === note; note.onblur = note.onkeydown = null; note.hidden = true; if (held) cv.focus({ preventScroll: true }); if (ok && v && v !== o.txt) { before(); o.txt = v; if (isNew) shapes.push(o); sel = o; keep(); } pickBar(); ask(); };
      note.onblur = () => end(true); note.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); };
    }

    // ── Shapes on the canvas ──
    const lineAt = (a, b, x) => a[0] === b[0] ? a[1] : a[1] + (x - a[0]) / (b[0] - a[0]) * (b[1] - a[1]);
    const font = (w, s = 12) => { ctx.font = `${w} ${s}px Inter, sans-serif`; };
    const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
    const seg = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
    function pill(x, y, text, fg, bg, { align = 'left', size = 12, weight = 600 } = {}) {   // a word on a dark patch, kept inside the plot
      font(weight, size); const w = ctx.measureText(text).width + 12; x = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x; x = clamp(x, 2, geo.pw - w - 2);
      ctx.fillStyle = bg; rr(x, y - 10, w, 20, 5); ctx.fill(); ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(text, x + 6, y + 0.5); return [x, y - 10, w, 20];
    }
    const DARK = 'rgba(11,13,17,.82)';
    // Draws one shape and says where it can be grabbed: lines, filled areas and handles
    function shape(o, on) {
      const P = o.p.map(xy), pw = geo.pw, g = { L: [], A: [], P }; if (!on && !['ray', 'hline', 'avwap'].includes(o.k) && (Math.max(...P.map(q => q[0])) < 0 || Math.min(...P.map(q => q[0])) > pw)) return { L: [], A: [], P: [] };   // nothing of it in view
      const L = (a, b, c, d) => { seg(a, b, c, d); g.L.push([a, b, c, d]); };
      ctx.strokeStyle = o.c; ctx.lineWidth = o.w || 2; ctx.setLineDash(o.d ? [6, 5] : []); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const [a, b, c] = P, alpha = (h, x) => h + Math.round(x * 255).toString(16).padStart(2, '0');
      if (o.k === 'trend') L(...a, ...b);
      else if (o.k === 'ray') { const far = b[0] >= a[0] ? pw : 0; L(...a, ...(Math.abs(b[0] - a[0]) < 0.5 ? [a[0], b[1] < a[1] ? 0 : geo.y1] : [far, lineAt(a, b, far)])); }
      else if (o.k === 'hline') { L(0, a[1], pw, a[1]); g.tag = [a[1], o.p[0].v, o.c]; }
      else if (o.k === 'vline') { L(a[0], 0, a[0], geo.bottom); const i = Math.round(indexOf(o.p[0].t)); ctx.setLineDash([]); if (i >= 0 && i < n()) pill(a[0], geo.bottom - 12, src.when(i), COL.text, DARK, { align: 'center' }); }
      else if (o.k === 'chan') {
        L(...a, ...b);
        if (c) { const off = c[1] - lineAt(a, b, c[0]); ctx.fillStyle = alpha(o.c, 0.1); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(b[0], b[1] + off); ctx.lineTo(a[0], a[1] + off); ctx.closePath(); ctx.fill(); L(a[0], a[1] + off, b[0], b[1] + off); ctx.globalAlpha = 0.5; ctx.setLineDash([5, 5]); ctx.lineWidth = 1; seg(a[0], a[1] + off / 2, b[0], b[1] + off / 2); ctx.globalAlpha = 1; }
      } else if (o.k === 'rect') { const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]); ctx.fillStyle = alpha(o.c, 0.13); ctx.fillRect(x, y, w, h); L(x, y, x + w, y); L(x + w, y, x + w, y + h); L(x + w, y + h, x, y + h); L(x, y + h, x, y); }
      else if (o.k === 'fib') {
        const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0], x0 + 150), v0 = o.p[1].v, d = o.p[0].v - v0; let prev = null;
        FIB.forEach((f, i) => { const v = v0 + d * f, y = geo.Y(v), key = f === 0.382 || f === 0.5 || f === 0.618; if (prev != null) { ctx.fillStyle = alpha(o.c, i % 2 ? 0.05 : 0.1); ctx.fillRect(x0, Math.min(prev, y), x1 - x0, Math.abs(y - prev)); } prev = y; ctx.globalAlpha = key ? 1 : 0.55; ctx.lineWidth = key ? o.w || 2 : 1; L(x0, y, x1, y); ctx.globalAlpha = 1; });
        ctx.setLineDash([]); FIB.forEach(f => { const v = v0 + d * f; pill(x1 + 4, geo.Y(v), `${+(f * 100).toFixed(1)}%  ${px(v)}`, COL.mid, DARK, { size: 11.5 }); });
        ctx.lineWidth = 1; ctx.setLineDash([3, 4]); seg(...a, ...b);
      } else if (o.k === 'pos') {
        const [e, t, s] = o.p.map(q => q.v), x0 = a[0], x1 = Math.max(b[0], x0 + 30), yE = a[1], yT = b[1], yS = c[1], long = t >= e, mid = (x0 + x1) / 2, risk = Math.abs(e - s), rr2 = risk ? Math.abs(t - e) / risk : 0;
        ctx.fillStyle = `rgba(${RGB.up},.17)`; ctx.fillRect(x0, Math.min(yE, yT), x1 - x0, Math.abs(yT - yE)); ctx.fillStyle = `rgba(${RGB.dn},.17)`; ctx.fillRect(x0, Math.min(yE, yS), x1 - x0, Math.abs(yS - yE));
        ctx.setLineDash([]); ctx.lineWidth = 2; ctx.strokeStyle = COL.up; seg(x0, yT, x1, yT); ctx.strokeStyle = COL.dn; seg(x0, yS, x1, yS); ctx.strokeStyle = COL.mid; seg(x0, yE, x1, yE); g.A.push([x0, Math.min(yT, yS), x1 - x0, Math.abs(yT - yS)]);
        const up = yT < yE ? -13 : 13, gap = v => pct((v / e - 1) * 100);
        pill(mid, yT + up, `Target ${px(t)}  ${gap(t)}`, COL.up, DARK, { align: 'center' }); pill(mid, yS - up, `Stop ${px(s)}  ${gap(s)}`, COL.dn, DARK, { align: 'center' }); pill(x0 + 11, yE, `${long ? 'Buy' : 'Sell short'} ${px(e)}  ·  ${rr2.toFixed(1)} to gain for 1 at risk`, COL.text, DARK);
        P[0] = [x0, yE]; P[1] = [x1, yT]; P[2] = [x0, yS];
      } else if (o.k === 'meas') {
        const dv = o.p[1].v - o.p[0].v, up = dv >= 0, k = up ? 'up' : 'dn', bars = Math.round(indexOf(o.p[1].t) - indexOf(o.p[0].t)), days = Math.round(Math.abs(o.p[1].t - o.p[0].t) / 864e5), x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]), m = (a[0] + b[0]) / 2;
        ctx.fillStyle = `rgba(${RGB[k]},.13)`; ctx.fillRect(x, y, w, h); g.A.push([x, y, Math.max(w, 8), Math.max(h, 8)]); ctx.strokeStyle = COL[k]; ctx.lineWidth = 1.5; ctx.setLineDash([]); seg(m, a[1], m, b[1]); const q = up ? 6 : -6; if (h > 12) { seg(m - 5, b[1] + q, m, b[1]); seg(m + 5, b[1] + q, m, b[1]); }
        pill(m, up ? y - 14 : y + h + 14, `${dv < 0 ? '−' : '+'}${px(Math.abs(dv))}  ${pct(dv / o.p[0].v * 100)}  ·  ${Math.abs(bars)} candle${Math.abs(bars) === 1 ? '' : 's'}${days > 1 ? `, ${days} days` : ''}`, COL[k], DARK, { align: 'center' });
      } else if (o.k === 'avwap') {
        const i0 = clamp(Math.round(indexOf(o.p[0].t)), 0, n() - 1), v = cache['av' + i0] || (cache['av' + i0] = M.vwapFrom(src.s, i0)), i1 = clamp(Math.floor(view.b), 0, n() - 1); let q = null, last = null; ctx.beginPath();
        for (let i = Math.max(i0, Math.floor(view.a) - 1); i <= i1; i++) if (fin(v[i])) { const z = [X(i), geo.Y(v[i])]; if (q) { ctx.lineTo(...z); g.L.push([...q, ...z]); } else ctx.moveTo(...z); q = z; last = v[i]; }
        ctx.stroke(); if (last != null) { ctx.setLineDash([]); pill(q[0] + 6, q[1], `Paid since ${px(last)}`, o.c, DARK); } P[0] = [X(i0), geo.Y(fin(v[i0]) ? v[i0] : o.p[0].v)];
      } else if (o.k === 'brush') { ctx.beginPath(); P.forEach((q, i) => { if (!i) ctx.moveTo(...q); else { const m = [(P[i - 1][0] + q[0]) / 2, (P[i - 1][1] + q[1]) / 2]; ctx.quadraticCurveTo(...P[i - 1], ...m); g.L.push([...P[i - 1], ...q]); } }); ctx.stroke(); g.P = []; }
      else if (o.k === 'text' && o.txt) { ctx.setLineDash([]); g.A.push(pill(a[0], a[1], o.txt, o.c, DARK, { size: 14 })); g.P = []; if (on) { const q = g.A[0]; ctx.lineWidth = 1; rr(...q, 5); ctx.stroke(); } }
      ctx.setLineDash([]); ctx.lineWidth = 1; ctx.lineCap = 'butt';
      if (on) g.P.forEach(q => { ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, 7); ctx.fillStyle = COL.bg; ctx.fill(); ctx.strokeStyle = o.k === 'pos' ? COL.mid : o.c; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1; });
      return g;
    }
    const toSeg = (x, y, [a, b, c, d]) => { const l = (c - a) ** 2 + (d - b) ** 2, t = l ? clamp(((x - a) * (c - a) + (y - b) * (d - b)) / l, 0, 1) : 0; return Math.hypot(x - a - t * (c - a), y - b - t * (d - b)); };
    function hit(x, y, slack = 6) {   // the drawing under the pointer, the one picked first
      if (hidden || !geo || x > geo.pw) return null;
      const list = shapes.slice().reverse(); if (sel) list.unshift(sel);
      for (const o of list) { const g = o._g; if (!g) continue; if (o === sel) { const h = g.P.findIndex(q => Math.hypot(q[0] - x, q[1] - y) < slack + 4); if (h >= 0) return { o, h }; } if (g.L.some(s => toSeg(x, y, s) < slack) || g.A.some(q => x >= q[0] && x <= q[0] + q[2] && y >= q[1] && y <= q[1] + q[3])) return { o }; }
      const a = lesson ? null : bells.find(q => Math.abs(geo.Y(q.price) - y) < slack && y < geo.y1 + 10); return a ? { o: a } : null;
    }

    // ── Studies: series for the candles and for each pane ──
    const own = (id, p) => { const s = src.s; if (/^ma/.test(id)) return p.type === 'SMA' && s['sma' + p.n] ? s['sma' + p.n] : M.ma(s.c, p.n, p.type); return null; };
    const maOf = id => calc(id, p => own(id, p));
    const rsiOf = () => calc('rsi', p => p.n === 14 && src.s.rsi ? src.s.rsi : M.rsi(src.s.c, p.n));
    const macdOf = () => calc('macd', p => p.a === 12 && p.b === 26 && p.s === 9 && src.s.macd ? { line: src.s.macd, signal: src.s.macd_sig, hist: src.s.macd_hist } : M.macd(src.s.c, p.a, p.b, p.s));
    const bbOf = () => calc('bb', p => M.bands(src.s.c, p.n, p.k));
    const f1 = v => fin(v) ? v.toFixed(1) : NA, f2 = v => fin(v) ? v.toFixed(2) : NA;
    // zone: [low, high, its word below, its word above]; now: the reading in words
    const PANES = {
      rsi: () => { const v = rsiOf(); return { t: `RSI ${state.rsi.n}`, lo: 0, hi: 100, zone: [30, 70, 'Oversold', 'Overbought'], lines: [[v, COL.line, 1.6]], fmt: f1, now: i => { const x = v[i]; return [[f1(x), x >= 70 ? COL.dn : x <= 30 ? COL.up : COL.text], [!fin(x) ? '' : x >= 70 ? 'Overbought' : x >= 55 ? 'Strong' : x > 45 ? 'Neutral' : x > 30 ? 'Weak' : 'Oversold', COL.muted]]; } }; },
      macd: () => { const m = macdOf(), p = state.macd; return { t: `MACD ${p.a} ${p.b} ${p.s}`, sym: 1, refs: [0], hist: m.hist, lines: [[m.line, COL.blue, 1.6], [m.signal, COL.amber, 1.6]], fmt: f2, now: i => { const h = m.hist[i], q = m.hist[i - 1]; return [[f2(m.line[i]), COL.blue], ['Signal ' + f2(m.signal[i]), COL.amber], [!fin(h) ? '' : `${h >= 0 ? 'Buyers' : 'Sellers'} ${fin(q) && Math.abs(h) < Math.abs(q) ? 'slowing' : 'gaining'}`, h >= 0 ? COL.up : COL.dn]]; } }; },
      stoch: () => { const k = calc('stoch', p => M.stochastic(src.s, p.n, p.m)); return { t: `Stochastic ${state.stoch.n} ${state.stoch.m}`, lo: 0, hi: 100, zone: [20, 80, 'Oversold', 'Overbought'], lines: [[k.k, COL.line, 1.6], [k.d, COL.amber, 1.4]], fmt: f1, now: i => [[f1(k.k[i]), COL.line], ['Average ' + f1(k.d[i]), COL.amber]] }; },
      adx: () => { const a = calc('adx', p => p.n === 14 && src.s.adx ? { adx: src.s.adx, pdi: src.s.pdi, mdi: src.s.mdi } : M.adx(src.s, p.n)); return { t: `ADX ${state.adx.n}`, lo: 0, min: 50, refs: [25], word: [25, 'Strong trend above 25'], lines: [[a.pdi, COL.up, 1.2], [a.mdi, COL.dn, 1.2], [a.adx, COL.line, 1.8]], fmt: f1, now: i => [[f1(a.adx[i]), COL.line], ['Buyers ' + f1(a.pdi[i]), COL.up], ['Sellers ' + f1(a.mdi[i]), COL.dn]] }; },
      cci: () => { const v = calc('cci', p => M.cci(src.s, p.n)); return { t: `CCI ${state.cci.n}`, sym: 1, min: 150, refs: [0], zone: [-100, 100, 'Unusually low', 'Unusually high'], lines: [[v, COL.cyan, 1.6]], fmt: v2 => fin(v2) ? v2.toFixed(0) : NA, now: i => [[fin(v[i]) ? v[i].toFixed(0) : NA, COL.cyan]] }; },
      willr: () => { const v = calc('willr', p => M.willr(src.s, p.n)); return { t: `Williams %R ${state.willr.n}`, lo: -100, hi: 0, zone: [-80, -20, 'Oversold', 'Overbought'], lines: [[v, COL.pink, 1.6]], fmt: f1, now: i => [[f1(v[i]), COL.pink]] }; },
      obv: () => { const v = calc('obv', () => M.obv(src.s)); return { t: 'On-balance volume', lines: [[v, COL.blue, 1.6]], fmt: big, now: i => { const b = v[Math.max(0, i - 20)]; return [[v[i] >= b ? 'Rising' : 'Falling', v[i] >= b ? COL.up : COL.dn], ['over 20 candles', COL.muted]]; } }; },
      mfi: () => { const v = calc('mfi', p => M.mfi(src.s, p.n)); return { t: `Money flow ${state.mfi.n}`, lo: 0, hi: 100, zone: [20, 80, 'Oversold', 'Overbought'], lines: [[v, COL.up, 1.6]], fmt: f1, now: i => [[f1(v[i]), COL.up]] }; },
      cmf: () => { const v = calc('cmf', p => M.cmf(src.s, p.n)); return { t: `Chaikin money flow ${state.cmf.n}`, sym: 1, refs: [0], area: v, lines: [[v, COL.line, 1.4]], fmt: f2, now: i => [[f2(v[i]), v[i] >= 0 ? COL.up : COL.dn], [!fin(v[i]) ? '' : v[i] > 0.05 ? 'Buying' : v[i] < -0.05 ? 'Selling' : 'Balanced', COL.muted]] }; },
      atr: () => { const v = calc('atr', p => M.atr(src.s, p.n)); return { t: `ATR ${state.atr.n}`, lo: 0, lines: [[v, COL.amber, 1.6]], fmt: px, now: i => [[money(v[i]), COL.amber], [`${f1(v[i] / src.s.c[i] * 100)}% of the price`, COL.muted]] }; },
    };
    const paneIds = () => STUDIES.filter(s => s.pane && state[s.id].on).map(s => s.id);
    const maName = id => `${state[id].n}-${src.unit} average`, MAS = ['ma0', 'ma1', 'ma2', 'ma3'];

    // ── Paint ──
    // No stock yet: the paper the candles will be drawn on
    function bare(W) {
      const w = W - 66, h = H - 28, nx = Math.max(3, Math.round(w / 120)), ny = Math.max(3, Math.round(h / 110)); ctx.strokeStyle = COL.grid; ctx.lineWidth = 1; ctx.beginPath();
      for (let i = 1; i < nx; i++) { const x = Math.round(i * w / nx) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h); }
      for (let i = 1; i <= ny; i++) { const y = Math.round(i * h / ny) - 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y); }
      ctx.stroke();
    }
    function paint() {
      const W = Math.round(stage.clientWidth); if (W < 120) return;
      const DPR = Math.min(3, window.devicePixelRatio || 1); H = Math.round(stage.clientHeight);
      if (cv.width !== Math.round(W * DPR) || cv.height !== Math.round(H * DPR)) { cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); }
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H); ctx.textBaseline = 'middle';
      stage.classList.toggle('loading', !src); if (src && src.blank) { geo = null; return bare(W); }
      if (!src || src.error) { geo = null; if (src) { font(500, 14); ctx.fillStyle = COL.muted; ctx.textAlign = 'center'; ctx.fillText('No candles for this range right now.', W / 2, H / 2); } return; }
      const s = src.s, N0 = n(), small = W < 560, AX = small ? 54 : 66, XB = 28, GAP = 14, pw = W - AX, ids = paneIds(), paneH = ids.length ? lesson && ids.length === 1 ? clamp((H - XB) * 0.27, 90, 190) : clamp((H - XB) * 0.17, 66, 110) : 0, mainH = H - XB - ids.length * (paneH + GAP), bottom = H - XB;
      const step = pw / (view.b - view.a), i0 = clamp(Math.floor(view.a), 0, N0 - 1), i1 = clamp(Math.ceil(view.b) - 1, 0, N0 - 1), shown = type === 'heikin' ? calc('heikin', () => M.heikin(s)) : s;
      const over = MAS.filter(id => state[id].on).map(id => ({ id, v: maOf(id), c: BY[id].c, w: 1.8 })), bandsOn = ['bb', 'kc', 'dc'].filter(id => state[id].on).map(id => ({ id, c: BY[id].c, b: id === 'bb' ? bbOf() : id === 'kc' ? calc('kc', p => M.keltner(s, p.n, p.k)) : calc('dc', p => M.donchian(s, p.n)) }));
      const vwap = state.vwap.on && s.vwap ? s.vwap : null, volOn = state.vol.on, volH = volOn ? Math.round(mainH * (lesson === 'volume' ? 0.3 : 0.16)) : 0, y0 = small ? 62 : 50, y1 = mainH - volH - 10;
      // the scale: the candles, and lines near them; a line far away doesn't flatten the candles
      let lo = Infinity, hi = -Infinity; for (let i = i0; i <= i1; i++) { lo = Math.min(lo, shown.l[i]); hi = Math.max(hi, shown.h[i]); }
      if (!(hi > lo)) { hi = hi * 1.01 || 1; lo = lo * 0.99 || 0; }
      const room = (hi - lo) * 0.45, l0 = lo - room, h0 = hi + room, take = v => { if (fin(v) && v >= l0 && v <= h0) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }; if (sel && sel.k === 'pos') (act && act.o === sel ? act.p : sel.p).forEach(q => { if (q.v > lo * 0.5 && q.v < hi * 2) { lo = Math.min(lo, q.v); hi = Math.max(hi, q.v); } });   // a selected plan is seen whole
      for (let i = i0; i <= i1; i++) { over.forEach(q => take(q.v[i])); bandsOn.forEach(q => { take(q.b.up[i]); take(q.b.lo[i]); }); if (vwap) take(vwap[i]); }
      if (lesson === 'levels') (src.levels || []).forEach(l => take(l.price));
      // the compared stocks: all start from this one's price at the first candle in view that every one of them has, and are seen whole
      const vs = lesson ? [] : (src.vs || []).filter(q => q.v && q.v.slice(i0, i1 + 1).some(fin)), vb = vs.length ? (() => { for (let i = i0; i < i1; i++) if (vs.every(q => fin(q.v[i]))) return i; return -1; })() : -1, rival = vb < 0 ? [] : vs.map(q => ({ ...q, y: q.v.map((v, i) => i >= vb && fin(v) ? v / q.v[vb] * s.c[vb] : null), since: i => i >= vb && fin(q.v[i]) ? (q.v[i] / q.v[vb] - 1) * 100 : null }));
      rival.forEach(q => { for (let i = vb; i <= i1; i++) if (fin(q.y[i])) { lo = Math.min(lo, q.y[i]); hi = Math.max(hi, q.y[i]); } });
      const isLog = log && lo > 0, f = isLog ? Math.log : v => v, inv = isLog ? Math.exp : v => v; let F0 = f(lo), F1 = f(hi); { const p = (F1 - F0) * 0.05 || 0.5; F0 -= p; F1 += p; } if (ys) { F0 = ys.lo; F1 = ys.hi; }
      const Y = v => y0 + (1 - (f(isLog ? Math.max(v, 1e-9) : v) - F0) / (F1 - F0)) * (y1 - y0), V = y => inv(F0 + (1 - (y - y0) / (y1 - y0)) * (F1 - F0)); lo = inv(F0); hi = inv(F1);
      geo = { pw, W, AX, step, y0, y1, Y, V, F0, F1, mainH, bottom, i0, i1 };
      const twin = !hov && ghost ? M.twin(src.T, src.days || (src.days = src.at.map(p => Date.UTC(p.y, p.m, p.d))), src.step || 0, ghost) : null, aim = hov || twin != null;   // twin: the candle pointed at on another chart
      const j = hov && hov.i != null ? clamp(hov.i, 0, N0 - 1) : twin != null ? twin : N0 - 1, tf = v => px(v).length <= (small ? 7 : 8) ? px(v) : axisFmt(v);
      const each = fn => { for (let i = i0; i <= i1; i++) fn(i); };
      const curve = (v, c, w = 1.8, YY = Y, dash) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineJoin = 'round'; if (dash) ctx.setLineDash(dash); ctx.beginPath(); let pen = false; for (let i = Math.max(0, i0 - 1); i <= Math.min(v.length - 1, Math.ceil(view.b)); i++) { if (!fin(v[i])) { pen = false; continue; } if (pen) ctx.lineTo(X(i), YY(v[i])); else ctx.moveTo(X(i), YY(v[i])); pen = true; } ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1; };
      const between = (a, b, fill) => { ctx.beginPath(); let pen = false; const to = Math.min(a.length - 1, Math.ceil(view.b)); for (let i = Math.max(0, i0 - 1); i <= to; i++) if (fin(a[i]) && fin(b[i])) { if (pen) ctx.lineTo(X(i), Y(a[i])); else ctx.moveTo(X(i), Y(a[i])); pen = true; } for (let i = to; i >= Math.max(0, i0 - 1); i--) if (fin(a[i]) && fin(b[i])) ctx.lineTo(X(i), Y(b[i])); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
      // up and down stretches between two lines
      const split = (a, b, op = 0.13) => { for (let i = Math.max(1, i0); i <= Math.min(a.length - 1, Math.ceil(view.b)); i++) if (fin(a[i]) && fin(b[i]) && fin(a[i - 1]) && fin(b[i - 1])) { ctx.fillStyle = `rgba(${a[i] >= b[i] ? RGB.up : RGB.dn},${op})`; ctx.beginPath(); ctx.moveTo(X(i - 1), Y(a[i - 1])); ctx.lineTo(X(i) + 0.3, Y(a[i])); ctx.lineTo(X(i) + 0.3, Y(b[i])); ctx.lineTo(X(i - 1), Y(b[i - 1])); ctx.fill(); } };

      // grid and axes
      font(500); const tags = [];
      ctx.strokeStyle = COL.grid; ctx.textAlign = 'left'; const ticksY = (isLog ? logTicks : niceTicks)(lo, hi, small ? 4 : 7);
      ticksY.forEach(v => { const y = Math.round(Y(v)) + 0.5; if (y > 8 && y < y1 + 8) seg(0, y, pw, y); });
      const marks = []; for (let i = Math.max(1, i0); i <= i1; i++) { const p = src.at[i], q = src.at[i - 1]; let r = 0, t = ''; if (p.y !== q.y) { r = 6; t = String(p.y); } else if (p.m !== q.m) { r = p.m % 3 ? 4 : 5; t = MONTH[p.m]; } else if (p.d !== q.d) { r = p.wd < q.wd ? 3 : 2; t = `${MONTH[p.m]} ${p.d}`; } else if (p.hm && p.hm.slice(0, 2) !== q.hm.slice(0, 2)) { r = 1.5; t = p.hm; } else if (p.hm) { r = 1; t = p.hm; } if (r) marks.push({ i, r, t, x: X(i) }); }
      const put = []; marks.sort((a, b) => b.r - a.r || a.i - b.i).forEach(m => { if (m.x > 16 && m.x < pw - 16 && !put.some(q => Math.abs(q.x - m.x) < (small ? 52 : 74))) put.push(m); });
      ctx.textAlign = 'center'; put.forEach(m => { ctx.strokeStyle = COL.grid; const x = Math.round(m.x) + 0.5; seg(x, 0, x, bottom); font(m.r >= 6 ? 600 : 500); ctx.fillStyle = m.r >= 6 ? COL.mid : COL.faint; ctx.fillText(m.t, m.x, H - XB / 2 + 2); });

      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, mainH); ctx.clip();
      // under the candles
      if (lesson === 'rsi' || lesson === 'bands') { const R = lesson === 'rsi' ? rsiOf() : null, B = lesson === 'bands' ? bbOf() : null; each(i => { const u = R ? R[i] >= 70 : fin(B.up[i]) && s.c[i] > B.up[i], d = R ? fin(R[i]) && R[i] <= 30 : fin(B.lo[i]) && s.c[i] < B.lo[i]; if (u || d) { ctx.fillStyle = `rgba(${u ? RGB.dn : RGB.up},.16)`; ctx.fillRect(X(i) - step / 2, 0, step + 0.5, mainH); } }); }
      let busiest = null; if (state.vp.on) { const p = M.profile(s, i0, i1, state.vp.rows || 28); if (p) { const m = Math.max(...p.tot), w = pw * 0.2; p.tot.forEach((t, k) => { const y = Y(p.lo + p.st * (k + 1)), h = Math.max(1, Y(p.lo + p.st * k) - y - 1), inn = k >= p.from && k <= p.to, u = p.up[k] / m * w, d = p.dn[k] / m * w; ctx.fillStyle = `rgba(${RGB.up},${inn ? 0.36 : 0.16})`; ctx.fillRect(pw - u - d, y, u, h); ctx.fillStyle = `rgba(${RGB.dn},${inn ? 0.36 : 0.16})`; ctx.fillRect(pw - d, y, d, h); }); const y = Y(p.lo + p.st * (p.poc + 0.5)); ctx.strokeStyle = COL.amber; ctx.setLineDash([2, 3]); seg(0, y, pw, y); ctx.setLineDash([]); busiest = () => pill(pw - w - 8, y - 12, `Busiest price ${px(p.lo + p.st * (p.poc + 0.5))}`, COL.amber, DARK, { align: 'right', size: 11.5 }); } }
      if (state.ichi.on) { const q = calc('ichi', p => M.ichimoku(s, p.x, p.y, p.z)); split(q.a, q.b, 0.15); curve(q.a, `rgba(${RGB.up},.6)`, 1); curve(q.b, `rgba(${RGB.dn},.6)`, 1); curve(q.conv, COL.cyan, 1.4); curve(q.base, COL.pink, 1.4); }
      bandsOn.forEach(q => { between(q.b.up, q.b.lo, q.c + '14'); curve(q.b.up, q.c + 'b0', 1.3); curve(q.b.lo, q.c + 'b0', 1.3); curve(q.b.mid, q.c + '66', 1, Y, [4, 4]); });
      if (volOn) {
        const vs = []; each(i => { if (s.v[i] > 0) vs.push(s.v[i]); }); vs.sort((a, b) => a - b); const cap = (lesson === 'volume' ? vs[vs.length - 1] : vs[Math.floor(vs.length * 0.97)]) * (lesson === 'volume' ? 1.12 : 1.15) || 1, bw = Math.max(1, Math.min(18, step * 0.7)), Yv = v => mainH - Math.min(1, v / cap) * volH, op = lesson === 'volume' ? 0.75 : 0.28;
        each(i => { ctx.fillStyle = `rgba(${s.c[i] >= s.o[i] ? RGB.up : RGB.dn},${op})`; const y = Yv(s.v[i] || 0); ctx.fillRect(X(i) - bw / 2, y, bw, mainH - y); });
        if (lesson === 'volume') {
          const av = calc('v50', () => M.sma(s.v, 50)); curve(av, COL.amber, 1.8, Yv); const hot = []; each(i => { if (fin(av[i]) && s.v[i] >= av[i] * 1.5) hot.push(i); });
          hot.sort((a, b) => s.v[b] / av[b] - s.v[a] / av[a]); const used = []; hot.forEach(i => { if (used.length < (small ? 3 : 6) && !used.some(k => Math.abs(X(k) - X(i)) < 92)) used.push(i); }); used.forEach(i => pill(X(i), Yv(s.v[i]) - 12, `${(s.v[i] / av[i]).toFixed(1)}× usual`, COL.text, DARK, { align: 'center', size: 11.5 })); if (fin(av[i1])) pill(X(i1), Yv(av[i1]) - 12, 'Usual', COL.amber, DARK, { align: 'center', size: 11.5 });
        }
      }
      // support and resistance: how often the price turned there, written on the line
      const lv = !state.levels.on || src.iv === '1mo' ? [] : (src.levels || []).filter(l => l.price > lo && l.price < hi);
      lv.forEach(l => {
        const y = Math.round(Y(l.price)) + 0.5, k = l.side === 'res' ? 'dn' : 'up'; ctx.strokeStyle = COL[k]; if (lesson === 'levels') { ctx.fillStyle = `rgba(${RGB[k]},.12)`; const h = Math.max(6, Math.abs(Y(l.price * 1.006) - Y(l.price * 0.994))); ctx.fillRect(0, y - h / 2, pw, h); }
        ctx.globalAlpha = 0.65; ctx.setLineDash([5, 5]); seg(0, y, pw, y); ctx.setLineDash([]); ctx.globalAlpha = 1; tags.push({ y, t: tf(l.price), fg: COL[k], bg: COL.bg, line: 1 });
        if (lesson === 'levels') src.turns(l.price).filter(i => i >= i0 && i <= i1).forEach(i => { ctx.beginPath(); ctx.arc(X(i), y, 7, 0, 7); ctx.strokeStyle = COL.text; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1; });
      });
      if (state.piv.on && src.pivots) Object.entries(src.pivots).forEach(([k, v]) => { if (!(v > lo && v < hi)) return; const y = Math.round(Y(v)) + 0.5; ctx.strokeStyle = COL.amber; ctx.globalAlpha = 0.5; seg(0, y, pw, y); ctx.globalAlpha = 1; pill(6, y, k === 'P' ? 'Pivot' : k, COL.amber, DARK, { size: 11 }); });
      if (lesson === 'trend') split(maOf('ma2'), maOf('ma3'), 0.12);

      // the candles
      const bw = Math.max(1, Math.min(18, step * 0.68)), one = lesson === 'candles' ? j : -1;
      if (type === 'line' || type === 'area') {
        if (type === 'area') { ctx.beginPath(); for (let i = Math.max(0, i0 - 1); i <= i1; i++) { if (i === Math.max(0, i0 - 1)) ctx.moveTo(X(i), Y(s.c[i])); else ctx.lineTo(X(i), Y(s.c[i])); } ctx.lineTo(X(i1), y1 + 10); ctx.lineTo(X(Math.max(0, i0 - 1)), y1 + 10); const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, 'rgba(183,148,255,.28)'); g.addColorStop(1, 'rgba(183,148,255,0)'); ctx.fillStyle = g; ctx.fill(); }
        curve(s.c, COL.accent, 2.2);
      } else each(i => {
        const o = shown.o[i], c = shown.c[i], up = c >= o, col = up ? COL.up : COL.dn, x = Math.round(X(i)) + 0.5; ctx.globalAlpha = one >= 0 && i !== one ? 0.42 : 1; ctx.strokeStyle = ctx.fillStyle = col; ctx.lineWidth = step > 9 ? 1.5 : 1;
        seg(x, Y(shown.h[i]), x, Y(shown.l[i]));
        if (type === 'bar') { if (bw > 2) { seg(x - bw / 2, Y(o), x, Y(o)); seg(x, Y(c), x + bw / 2, Y(c)); } }
        else if (bw >= 2) { const a = Y(Math.max(o, c)), b = Y(Math.min(o, c)); if (bw >= 6) { rr(X(i) - bw / 2, a, bw, Math.max(1.5, b - a), Math.min(1.5, Math.max(0.7, (b - a) / 2))); ctx.fill(); } else ctx.fillRect(Math.round(X(i) - bw / 2), Math.round(a), Math.round(bw), Math.max(1, Math.round(b - a))); }
      });
      ctx.globalAlpha = 1; ctx.lineWidth = 1;
      over.forEach(q => curve(q.v, q.c, q.w)); if (vwap) curve(vwap, COL.cyan, 1.8);
      if (state.st.on) { const q = calc('st', p => M.supertrend(s, p.n, p.k)); curve(q.v.map((v, i) => q.up[i] ? v : null), COL.up, 2); curve(q.v.map((v, i) => q.up[i] === false ? v : null), COL.dn, 2); }
      if (state.sar.on) { const q = calc('sar', () => M.psar(s)); each(i => { if (!fin(q.v[i])) return; ctx.fillStyle = q.up[i] ? COL.up : COL.dn; ctx.beginPath(); ctx.arc(X(i), Y(q.v[i]), clamp(step * 0.18, 1.1, 2.6), 0, 7); ctx.fill(); }); }

      if (rival.length) {
        rival.forEach(q => { curve(q.y, q.c, 2); if (fin(q.y[i1])) tags.push({ y: Y(q.y[i1]), t: pct(q.since(i1), Math.abs(q.since(i1)) >= 100 ? 0 : 1), fg: COL.bg, bg: q.c }); });
      }

      // earnings: a mark under the candle each report came out on, and what it said when that candle is pointed at
      if (state.earn.on && src.events) {
        let last = -1e9; const my = mainH - 11, said = aim ? src.events.find(q => q.i === j) : null;
        src.events.forEach(q => { if (q.i < i0 || q.i > i1) return; const x = X(q.i), c = q.tone === 'up' ? COL.up : q.tone === 'dn' ? COL.dn : COL.muted, wide = x - last >= 18; last = x; ctx.beginPath(); ctx.arc(x, my, wide ? 8 : 3, 0, 7); ctx.fillStyle = wide ? COL.bg : c; ctx.fill(); if (!wide) return; ctx.strokeStyle = c; ctx.lineWidth = q === said ? 2.4 : 1.5; ctx.stroke(); ctx.lineWidth = 1; font(700, 10.5); ctx.fillStyle = c; ctx.textAlign = 'center'; ctx.fillText('E', x, my + 0.5); });
        if (said) pill(X(said.i), my - 24, said.say, COL.text, DARK, { align: 'center', size: small ? 11 : 12.5 });
      }

      // what the lesson points at
      if (one >= i0 && one <= i1) { const x = X(one), side = x + bw / 2 + (small ? 108 : 128) > pw ? -1 : 1, at = (y, t, c) => pill(x + side * (bw / 2 + 12), y, t, c, 'rgba(11,13,17,.92)', { align: side < 0 ? 'right' : 'left' }), up = s.c[one] >= s.o[one], P4 = [['High', s.h[one], COL.mid], [up ? 'Close' : 'Open', Math.max(s.o[one], s.c[one]), up ? COL.up : COL.mid], [up ? 'Open' : 'Close', Math.min(s.o[one], s.c[one]), up ? COL.mid : COL.dn], ['Low', s.l[one], COL.mid]]; let y = -1e9; const ysv = P4.map(q => (y = Math.max(Y(q[1]), y + 22))), shift = Math.max(0, ysv[3] - (y1 + 4)); P4.forEach((q, k) => { const yy = ysv[k] - shift; ctx.strokeStyle = COL.faint; seg(x + side * bw / 2, Y(q[1]), x + side * (bw / 2 + 12), yy); at(yy, `${q[0]} ${px(q[1])}`, q[2]); }); }
      if (lesson === 'macd') { const h = macdOf().hist, m = []; for (let i = Math.max(1, i0); i <= i1; i++) if (fin(h[i]) && fin(h[i - 1]) && h[i] >= 0 !== h[i - 1] >= 0) m.push(i); m.forEach(i => { const up = h[i] >= 0, x = X(i), y = up ? Y(s.l[i]) + 14 : Y(s.h[i]) - 14, d = up ? 1 : -1; ctx.fillStyle = up ? COL.up : COL.dn; ctx.beginPath(); ctx.moveTo(x, y - 6 * d); ctx.lineTo(x + 6, y + 5 * d); ctx.lineTo(x - 6, y + 5 * d); ctx.fill(); }); }
      // golden and death crosses, named where they happened
      if (busiest) busiest();
      if (state.ma2.on && state.ma3.on || lesson === 'trend') (src.cross || []).forEach(q => { if (q.i < i0 || q.i > i1) return; const gold = q.kind === 'golden', m = maOf('ma2')[q.i], y = fin(m) ? Y(m) : Y(s.c[q.i]), c = gold ? COL.up : COL.dn; ctx.beginPath(); ctx.arc(X(q.i), y, 5, 0, 7); ctx.fillStyle = COL.bg; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1; if (!small || lesson === 'trend') pill(X(q.i), y + 20, gold ? 'Golden cross' : 'Death cross', c, DARK, { align: 'center', size: 11.5 }); });
      if (lesson === 'levels') lv.forEach(l => pill(8, Y(l.price) - 13, `${l.side === 'res' ? 'Resistance' : 'Support'}: turned here ${l.touches} time${l.touches === 1 ? '' : 's'}`, l.side === 'res' ? COL.dn : COL.up, DARK));
      if (lesson && i1 === N0 - 1) { const e = [...over.map(q => ({ y: Y(q.v[i1]), t: maName(q.id), c: q.c })), ...(lesson === 'bands' ? [{ y: Y(bbOf().up[i1]), t: 'Upper band', c: COL.slate }, { y: Y(bbOf().lo[i1]), t: 'Lower band', c: COL.slate }] : [])].filter(q => fin(q.y)).sort((a, b) => a.y - b.y); let y = -1e9; e.forEach(q => { y = Math.max(q.y, y + 22); pill(X(i1) + 8, y, q.t, q.c, DARK); }); }

      // price alerts that are waiting
      if (!lesson) bells.forEach(o => { const y = Y(o.price); if (y < 4 || y > y1 + 10) return; ctx.strokeStyle = COL.amber; ctx.lineWidth = o === sel ? 2 : 1.2; ctx.setLineDash([7, 5]); seg(0, Math.round(y) + 0.5, pw, Math.round(y) + 0.5); ctx.setLineDash([]); ctx.lineWidth = 1; pill(8, y, 'Alert', COL.amber, DARK, { size: 11.5 }); tags.push({ y, t: tf(o.price), fg: COL.bg, bg: COL.amber }); });
      // drawings
      if (!hidden) { shapes.forEach(o => { const g = shape(o, o === sel); Object.defineProperty(o, '_g', { value: g, writable: true, configurable: true, enumerable: false }); if (g.tag) tags.push({ y: g.tag[0], t: px(g.tag[1]), fg: COL.bg, bg: g.tag[2] }); }); if (draft) shape(draft.o, true); }
      ctx.restore();

      // the price axis
      const lc = s.c[N0 - 1], pv = fin(s.c[N0 - 2]) ? s.c[N0 - 2] : s.o[N0 - 1], lcol = lc >= pv ? COL.up : COL.dn, ly = Y(lc);
      if (ly > 4 && ly < mainH) { ctx.strokeStyle = lcol; ctx.globalAlpha = 0.7; ctx.setLineDash([1, 3]); seg(0, Math.round(ly) + 0.5, pw, Math.round(ly) + 0.5); ctx.setLineDash([]); ctx.globalAlpha = 1; tags.unshift({ y: ly, t: tf(lc), fg: COL.bg, bg: lcol, fix: 1 }); }
      const T0 = tags.filter(t => t.y > 0 && t.y < mainH); { const fix = T0.find(t => t.fix), base = fix ? fix.y : (y0 + y1) / 2; T0.filter(t => !t.fix && t.y < base).sort((a, b) => b.y - a.y).reduce((lim, t) => (t.y = Math.min(t.y, lim - 21)), fix ? base : 1e9); T0.filter(t => !t.fix && t.y >= base).sort((a, b) => a.y - b.y).reduce((lim, t) => (t.y = Math.max(t.y, lim + 21)), fix ? base : -1e9); }
      font(500); ctx.textAlign = 'left'; ctx.fillStyle = COL.faint; ticksY.forEach(v => { const y = Y(v); if (y > 8 && y < y1 + 8 && !T0.some(t => Math.abs(t.y - y) < 18)) ctx.fillText(isLog ? String(+v.toPrecision(3)) : axisFmt(v), pw + 9, y); });
      const tag = t => { font(600); const w = Math.min(AX - 3, ctx.measureText(t.t).width + 12); ctx.fillStyle = t.bg; rr(pw + 2, t.y - 10, w, 20, 5); ctx.fill(); ctx.fillStyle = t.fg; ctx.textAlign = 'left'; ctx.fillText(t.t, pw + 8, t.y + 0.5); }; T0.slice().reverse().forEach(tag);

      // panes
      const panes = ids.map((id, k) => {
        const q = PANES[id](), a = mainH + GAP + k * (paneH + GAP), b = a + paneH; let L = Infinity, U = -Infinity; const see = v => { if (fin(v)) { L = Math.min(L, v); U = Math.max(U, v); } }; each(i => { q.lines.forEach(l => see(l[0][i])); if (q.hist) see(q.hist[i]); });
        if (q.sym) { const m = Math.max(Math.abs(L), Math.abs(U), q.min || 0) * 1.1 || 1; L = -m; U = m; } else { const p = (U - L) * 0.08 || 1; L = q.lo ?? L - p; U = q.hi ?? Math.max(U + p, q.min || -Infinity); }
        const Yp = v => a + 22 + (1 - (v - L) / (U - L)) * (paneH - 26); ctx.strokeStyle = COL.rule; seg(0, Math.round(a - GAP / 2) + 0.5, W, Math.round(a - GAP / 2) + 0.5); ctx.save(); ctx.beginPath(); ctx.rect(0, a - 2, W, paneH + 4); ctx.clip();
        font(500, 11.5); const ref = (v, w) => { const y = Math.round(Yp(v)) + 0.5; ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.setLineDash(v ? [3, 4] : []); seg(0, y, pw, y); ctx.setLineDash([]); ctx.fillStyle = COL.faint; ctx.textAlign = 'left'; ctx.fillText(String(v), pw + 9, y); if (w && !small) { ctx.textAlign = 'right'; ctx.fillText(w, pw - 6, y - 9); } };
        if (q.zone) { const [zl, zh, wl, wh] = q.zone; ctx.fillStyle = `rgba(${RGB.dn},.1)`; ctx.fillRect(0, a, pw, Math.max(0, Yp(zh) - a)); ctx.fillStyle = `rgba(${RGB.up},.1)`; ctx.fillRect(0, Yp(zl), pw, b - Yp(zl)); ref(zh, wh); ref(zl); if (!small) { ctx.textAlign = 'right'; ctx.fillStyle = COL.faint; ctx.fillText(wl, pw - 6, Math.min(b - 6, Yp(zl) + 9)); } } (q.refs || []).forEach(v => ref(v, q.word && q.word[0] === v ? q.word[1] : ''));
        if (q.hist || q.area) { const h = q.hist || q.area, z = Yp(0), w = Math.max(1, Math.min(18, step * 0.62)); each(i => { if (!fin(h[i])) return; const up = h[i] >= 0, slow = fin(h[i - 1]) && Math.abs(h[i]) < Math.abs(h[i - 1]); ctx.fillStyle = `rgba(${up ? RGB.up : RGB.dn},${slow ? 0.32 : 0.62})`; ctx.fillRect(X(i) - w / 2, Math.min(z, Yp(h[i])), w, Math.max(1, Math.abs(Yp(h[i]) - z))); }); }
        q.lines.forEach(([v, c, w]) => { ctx.save(); ctx.beginPath(); ctx.rect(0, a, pw, paneH); ctx.clip(); curve(v, c, w, Yp); ctx.restore(); });
        let x = 2; [[q.t, COL.muted, 500], ...q.now(j).map(z => [...z, 600])].forEach(([t, c, w]) => { if (!t) return; font(w, small ? 11 : 12); const m = ctx.measureText(t).width; ctx.fillStyle = DARK; ctx.fillRect(x - 2, a, m + 10, 18); ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.fillText(t, x, a + 9); x += m + 10; }); ctx.restore();
        return { a, b, V: y => L + (1 - (y - a - 22) / (paneH - 26)) * (U - L), fmt: q.fmt };
      });
      ctx.strokeStyle = COL.rule; seg(0, bottom + 0.5, W, bottom + 0.5);

      // the reading of the candle pointed at, or the last one: always in the same place
      const chg = j ? (s.c[j] / s.c[j - 1] - 1) * 100 : fin(s.base) ? (s.c[j] / s.base - 1) * 100 : null, up = (chg ?? 0) >= 0; let x = 2, y = 12; font(600, small ? 11 : 12.5);
      const say = (t, c, w = 500, g = 12) => { font(w, small ? 11 : 12.5); const m = ctx.measureText(t).width; if (x + m > pw - 4) { x = 2; y += 19; } ctx.fillStyle = DARK; ctx.fillRect(x - 2, y - 9, m + 6, 18); ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.fillText(t, x, y); x += m + g; };
      const words = small ? ['O', 'H', 'L', 'C'] : ['Open', 'High', 'Low', 'Close']; say(src.when(j), COL.text, 600, 16); [s.o, s.h, s.l, s.c].forEach((v, k) => { say(words[k], COL.faint, 500, 5); say(px(v[j]), COL.mid, 600); }); if (chg != null) say(pct(chg, 2), up ? COL.up : COL.dn, 600); if (!small) { say('Volume', COL.faint, 500, 5); say(big(s.v[j]), COL.mid, 600); }
      x = 2; y += 20; over.forEach(q => { say(`${small ? state[q.id].n : maName(q.id)}`, q.c, 500, 5); say(px(q.v[j]), COL.mid, 600); }); if (vwap) { say('VWAP', COL.cyan, 500, 5); say(px(vwap[j]), COL.mid, 600); } bandsOn.forEach(q => { say(small ? BY[q.id].name.split(' ')[0] : BY[q.id].name, q.c, 500, 5); say(`${px(q.b.lo[j])} to ${px(q.b.up[j])}`, COL.mid, 600); });
      if (rival.length) { const k = Math.max(vb, Math.min(j, i1)); if (x > 2) { x = 2; y += 20; } say(opts.sym.replace(/^\^/, ''), COL.text, 500, 5); say(pct((s.c[k] / s.c[vb] - 1) * 100), COL.mid, 600); rival.forEach(q => { say(q.n, q.c, 500, 5); say(pct(q.since(k)), COL.mid, 600); }); }

      // crosshair
      if (twin != null && twin >= view.a - 1 && twin < view.b) {
        const cx = Math.round(X(j)) + 0.5, gy = fin(ghost.v) ? Y(ghost.v) : -1; ctx.strokeStyle = 'rgba(208,213,221,.38)'; ctx.setLineDash([3, 3]); if (cx > 0 && cx < pw) seg(cx, 0, cx, bottom); if (gy > 0 && gy < y1 + 10) seg(0, Math.round(gy) + 0.5, pw, Math.round(gy) + 0.5); ctx.setLineDash([]);
      }
      if (hov && hov.x != null && !(act && act.pan)) {
        const cx = Math.round(X(j)) + 0.5; ctx.strokeStyle = 'rgba(208,213,221,.5)'; ctx.setLineDash([3, 3]); if (tool === 'move' || draft) seg(cx, 0, cx, bottom); if (hov.y < bottom && hov.x <= pw) seg(0, Math.round(hov.y) + 0.5, pw, Math.round(hov.y) + 0.5); ctx.setLineDash([]);
        const p = panes.find(q => hov.y >= q.a && hov.y <= q.b), v = hov.y < y1 + 10 ? px(V(hov.y)) : p ? p.fmt(p.V(hov.y)) : null; if (v != null) tag({ y: hov.y, t: v, fg: COL.bg, bg: COL.mid });
        font(600); const t = src.when(j), w = ctx.measureText(t).width + 14, tx = clamp(cx - w / 2, 0, pw - w); ctx.fillStyle = COL.mid; rr(tx, bottom + 4, w, 21, 5); ctx.fill(); ctx.fillStyle = COL.bg; ctx.textAlign = 'center'; ctx.fillText(t, tx + w / 2, bottom + 15);
      }
      cv.setAttribute('aria-label', `${opts.sym} price chart. ${src.when(j)}: open ${px(s.o[j])}, high ${px(s.h[j])}, low ${px(s.l[j])}, close ${px(s.c[j])}. Arrow keys move along the candles, plus and minus zoom.`);
    }

    // ── Moving about ──
    const bound = v => { const w = clamp(v.b - v.a, 8, n() * 1.4 + 10), c = (v.a + v.b) / 2; let a = c - w / 2; a = clamp(a, Math.min(-w * 0.3, 0), n() - Math.min(5, w * 0.5)); return { a, b: a + w }; };
    function go(to, quick) {
      cancelAnimationFrame(anim); to = bound(to); if (quick || still() || !geo) { view = to; ask(); return; }
      const from = { ...view }, t0 = performance.now(), tick = t => { const k = Math.min(1, (t - t0) / 280), e = 1 - (1 - k) ** 3; view = { a: from.a + (to.a - from.a) * e, b: from.b + (to.b - from.b) * e }; paint(); if (k < 1) anim = requestAnimationFrame(tick); }; anim = requestAnimationFrame(tick);
    }
    function zoom(k, x = geo ? geo.pw * 0.7 : 0, quick) { if (!geo) return; const w = view.b - view.a, at = view.a + x / geo.pw * w; go({ a: at - (at - view.a) * k, b: at + (view.b - at) * k }, quick); }
    const tell = () => { if (opts.onHover) opts.onHover(hov ? clamp(hov.i, 0, n() - 1) : null, hov && geo && hov.y > 0 && hov.y < geo.y1 + 10 ? geo.V(hov.y) : null); };
    const spot = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    function point(x, y) { if (!geo) return; hov = { x, y, i: clamp(iAt(clamp(x, 0, geo.pw - 1)), 0, n() - 1) }; tell(); }

    const fingers = new Map(); let pinch = null;
    function finish() { const o = draft.o; draft = null; tool = 'move'; if (o.k === 'text') { sync(); return write(o); } before(); shapes.push(o); sel = o; keep(); pickBar(); ask(); }
    cv.addEventListener('mousedown', e => e.preventDefault());   // keeps the note's own focus
    cv.addEventListener('pointerdown', e => {
      if (!geo || e.button > 0) return; cv.focus({ preventScroll: true }); const [x, y] = spot(e); fingers.set(e.pointerId, [x, y]); try { cv.setPointerCapture(e.pointerId); } catch (er) { /* already gone */ } cancelAnimationFrame(anim);
      if (fingers.size === 2) { const [p, q] = [...fingers.values()]; pinch = { d: Math.max(20, Math.abs(p[0] - q[0]) || Math.hypot(p[0] - q[0], p[1] - q[1])), x: (p[0] + q[0]) / 2, v: { ...view } }; act = null; draft = null; return; }
      point(x, y);
      if (tool !== 'move') {
        if (x > geo.pw) return; const p = pointAt(x, y); if (tool === 'alert') { act = { bell: p.v }; return ask(); }
        if (draft) { draft.o.p[draft.at] = p; if (++draft.at >= NEED[tool]) finish(); else draft.o.p.push({ ...p }); return ask(); }
        const o = { k: tool, p: [p], c: tool === 'text' ? INK[5] : tool === 'fib' || tool === 'avwap' ? INK[3] : INK[0], w: 2, d: 0 };
        if (tool === 'pos') { const i = clamp(Math.round(indexOf(p.t)), 0, n() - 1), a = (M.atr(src.s, 14)[i] || p.v * 0.02) * 2, w = Math.max(4, Math.round((view.b - view.a) * 0.18)); o.p = [p, { t: timeAt(i + w), v: p.v + a * 2 }, { t: p.t, v: Math.max(p.v * 0.01, p.v - a) }]; }
        draft = { o, at: 1, x, y }; if (tool === 'brush') { draft.free = true; return ask(); } if (tool === 'text') return ask(); if (NEED[tool] === 1) return finish(); o.p.push({ ...p }); return ask();
      }
      if (x > geo.pw && y < geo.mainH) { act = { axis: 1, y, lo: geo.F0, hi: geo.F1 }; return; }
      const h = hit(x, y, e.pointerType === 'touch' ? 12 : 6);
      if (h && h.o.k === 'alert') { sel = h.o; act = null; pickBar(); return ask(); }
      if (h) { sel = h.o; act = { o: h.o, h: h.h, x, y, p: JSON.parse(JSON.stringify(h.o.p)), snap: JSON.stringify(shapes) }; pickBar(); return ask(); }
      act = { pan: 0, x, y, v: { ...view }, ys: ys && { ...ys }, drop: sel };
    });
    cv.addEventListener('pointermove', e => {
      if (!geo) return; const [x, y] = spot(e); if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [x, y]);
      if (pinch && fingers.size === 2) { const [p, q] = [...fingers.values()], d = Math.max(20, Math.abs(p[0] - q[0]) || Math.hypot(p[0] - q[0], p[1] - q[1])), w = pinch.v.b - pinch.v.a, at = pinch.v.a + pinch.x / geo.pw * w, k = pinch.d / d; view = bound({ a: at - (at - pinch.v.a) * k, b: at + (pinch.v.b - at) * k }); return ask(); }
      if (draft) { point(x, y); const p = pointAt(x, y); if (draft.o.k === 'text') draft.o.p[0] = p; else if (draft.free) { const l = draft.o._xy || [draft.x, draft.y]; if (e.buttons && Math.hypot(x - l[0], y - l[1]) > 3) { const w = view.a + x / geo.pw * (view.b - view.a) - 0.5, i = Math.floor(w), t0 = timeAt(i); draft.o.p.push({ t: t0 + (w - i) * (timeAt(i + 1) - t0), v: geo.V(y) }); Object.defineProperty(draft.o, '_xy', { value: [x, y], writable: true, configurable: true, enumerable: false }); } } else draft.o.p[draft.at] = p; return ask(); }
      if (act && act.bell != null) { act.bell = pointAt(x, y).v; point(x, y); return ask(); }
      if (act && act.axis) { const k = Math.exp((y - act.y) / 180), m = (act.lo + act.hi) / 2; ys = { lo: m - (m - act.lo) * k, hi: m + (act.hi - m) * k }; return ask(); }
      if (act && act.o) {
        if (!act.moved && Math.hypot(x - act.x, y - act.y) < 3) return; if (!act.moved) { act.moved = 1; past.push(act.snap); next = []; } point(x, y);
        const o = act.o; if (act.h != null) { const p = pointAt(x, y); if (o.k === 'pos') { if (act.h === 0) { const dv = p.v - act.p[0].v; o.p = act.p.map((q, k) => ({ t: k === 1 ? q.t : p.t, v: q.v + (k ? 0 : dv) })); } else if (act.h === 1) o.p[1] = p; else o.p[2] = { t: o.p[0].t, v: p.v }; } else o.p[act.h] = p; }
        else { const di = Math.round((x - act.x) / geo.step), r = geo.V(y) , r0 = geo.V(act.y); o.p = act.p.map(q => { const i = indexOf(q.t) + di, k = Math.floor(i + 1e-6), fr = i - k; return { t: fr < 1e-3 ? timeAt(k) : timeAt(k) + fr * (timeAt(k + 1) - timeAt(k)), v: log ? q.v * r / r0 : q.v + r - r0 }; }); }
        return ask();
      }
      if (act && act.pan != null) { if (!act.pan && Math.abs(x - act.x) < 4 && (!ys || Math.abs(y - act.y) < 4)) return; act.pan = 1; const d = (x - act.x) / geo.pw * (act.v.b - act.v.a); view = bound({ a: act.v.a - d, b: act.v.b - d }); if (act.ys) { const k = (y - act.y) / (geo.y1 - geo.y0) * (act.ys.hi - act.ys.lo); ys = { lo: act.ys.lo + k, hi: act.ys.hi + k }; } stage.classList.add('drag'); if (hov) { hov = null; tell(); } return ask(); }
      point(x, y); stage.classList.toggle('over', tool === 'move' && !!hit(x, y)); stage.classList.toggle('axis', x > geo.pw && y < geo.mainH); ask();
    });
    const up = e => {
      const had = fingers.delete(e.pointerId); if (pinch) { if (!fingers.size) pinch = null; act = null; return; } if (!had) return; const [x, y] = spot(e);
      if (draft && draft.o.k === 'text') { if (e.type === 'pointerup') finish(); else draft = null; return ask(); }   // typed once the finger is up, so the keyboard opens
      if (draft && draft.free) { if (e.type === 'pointerup' && draft.o.p.length > 2) finish(); else { draft = null; ask(); } return; }
      if (draft && draft.at === 1 && !draft.up) { draft.up = 1; if (e.type === 'pointerup' && Math.hypot(x - draft.x, y - draft.y) > 8) { if (++draft.at >= NEED[tool]) finish(); else draft.o.p.push(pointAt(x, y)); } ask(); return; }
      if (act && act.bell != null) { const v = act.bell; act = null; setTool('move'); if (e.type === 'pointerup' && x <= geo.pw) setTimeout(() => opts.onAlert(v >= 1 ? +v.toFixed(2) : +v.toPrecision(4))); return; }   // once the click is over: it would close what opens
      if (act && act.moved) keep(); if (act && act.pan === 0 && act.drop) { sel = null; pickBar(); }
      act = null; stage.classList.remove('drag'); if (e.type === 'pointercancel' && hov) { hov = null; tell(); } ask();
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', e => { if (e.pointerType === 'touch' || act || draft) return; hov = null; tell(); ask(); });
    cv.addEventListener('dblclick', e => { const [x] = spot(e); if (!geo || tool !== 'move') return; const h = hit(...spot(e)); if (h && h.o.k === 'text') return write(h.o); if (h) return; ys = null; if (x <= geo.pw) fit(); else ask(); });
    // the wheel still scrolls the page: sideways moves the chart, and it zooms with a pinch, Ctrl or ⌘, or when the chart fills the screen
    cv.addEventListener('wheel', e => { if (!geo) return; const [x] = spot(e); if (e.ctrlKey || e.metaKey || full && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -60, 60) * (e.ctrlKey ? 0.012 : 0.004)), clamp(x, 0, geo.pw), true); } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); const d = e.deltaX / geo.pw * (view.b - view.a); cancelAnimationFrame(anim); view = bound({ a: view.a + d, b: view.b + d }); ask(); } }, { passive: false });
    function fit() { ys = null; go(home); }
    const KEYS = { KeyT: 'trend', KeyR: 'ray', KeyH: 'hline', KeyA: 'alert', KeyV: 'vline', KeyC: 'chan', KeyZ: 'rect', KeyF: 'fib', KeyP: 'pos', KeyM: 'meas', KeyW: 'avwap', KeyB: 'brush', KeyN: 'text' };
    const onKey = e => {
      if (!host.offsetParent && !full || e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return; const cmd = e.metaKey || e.ctrlKey, near = lead && (host.contains(document.activeElement) || full || !!hov);
      if (e.key === 'Escape') { if (!lead) return; if (tool !== 'move' || draft) { e.stopPropagation(); setTool('move'); } else if (sel) { sel = null; pickBar(); ask(); } return; }
      if (!near) return;
      if (cmd && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) step(next, past); else step(past, next); return; }
      if (cmd && e.code === 'KeyY') { e.preventDefault(); step(next, past); return; }
      if (e.altKey && !cmd && KEYS[e.code]) { e.preventDefault(); setTool(KEYS[e.code]); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); remove(sel); return; }
      if (document.activeElement !== cv || !geo) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const i = clamp((hov ? hov.i : n() - 1) + (e.key === 'ArrowLeft' ? -1 : 1), 0, n() - 1); if (i < view.a + 1 || i > view.b - 2) { const d = e.key === 'ArrowLeft' ? -1 : 1; view = bound({ a: view.a + d, b: view.b + d }); } hov = { i, x: X(i), y: geo.Y(src.s.c[i]) }; tell(); ask(); }
      else if (e.key === '+' || e.key === '=') zoom(0.75); else if (e.key === '-') zoom(1.33);
    };
    document.addEventListener('keydown', onKey);
    host.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tool) { setTool(b.dataset.tool === tool ? 'move' : b.dataset.tool); tip.hidden = true; }
      else if (b.dataset.zoom) { if (b.dataset.zoom === 'fit') fit(); else zoom(b.dataset.zoom === 'in' ? 0.65 : 1.55); }
      else if (b.dataset.act) { const a = b.dataset.act; if (a === 'magnet') { magnet = !magnet; try { localStorage.setItem('keyn.tx.magnet', magnet ? '1' : '0'); } catch (er) { /* private mode */ } } if (a === 'hide') { hidden = !hidden; sel = null; pickBar(); } if (a === 'undo') step(past, next); if (a === 'redo') step(next, past); if (a === 'clear' && shapes.length) { before(); shapes = []; sel = null; keep(); pickBar(); } sync(); ask(); }
    });
    // a tool's name and what it is for, beside it
    const rail = $('.txc-rail'), show = e => { const b = e.target.closest('button'); if (!b || e.pointerType === 'touch') { tip.hidden = true; return; } const t = TOOL[b.dataset.tool], name = t ? t.name : b.dataset.name, say = t ? t.say : b.dataset.say; tip.innerHTML = `<b>${esc(name)}</b>${t ? `<kbd>${t.key}</kbd>` : ''}${say ? `<p>${esc(say)}</p>` : ''}`; tip.hidden = false; const r = b.getBoundingClientRect(), h = (tip.offsetParent || host).getBoundingClientRect(), flat = rail.offsetWidth > rail.offsetHeight; tip.style.left = (flat ? clamp(r.left - h.left - 60, 0, h.width - tip.offsetWidth) : r.right - h.left + 10) + 'px'; tip.style.top = (flat ? r.top - h.top - tip.offsetHeight - 8 : clamp(r.top - h.top + r.height / 2 - tip.offsetHeight / 2, 0, h.height - tip.offsetHeight)) + 'px'; };
    rail.addEventListener('pointerover', show); rail.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) show(e); }); rail.addEventListener('pointerleave', () => { tip.hidden = true; }); rail.addEventListener('focusout', () => { tip.hidden = true; });
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => { if (stage.clientWidth !== sig) sig = stage.clientWidth; ask(); }) : null; if (ro) ro.observe(stage);
    sync();

    const seen = () => !ys && Math.abs(view.a - home.a) < 0.01 && Math.abs(view.b - home.b) < 0.01;
    return {
      source(q, fresher) {
        const same = src && q && src.key === q.key;
        if (same && fresher && !q.error) {   // the same candles, fetched again: some may have dropped off the front, so the view moves with them
          const L = n() - 1, t = src.T[L]; src = q; cache = {}; hov = null; const d = Math.round(indexOf(t)) - L; view = { a: view.a + d, b: view.b + d }; home = { a: home.a + d, b: home.b + d }; ask(); return;
        }
        src = q; if (!same) { cache = {}; ys = null; hov = null; act = null; draft = null; } if (q && !q.error && !same) { view = { a: 0, b: q.s.c.length }; geo = null; } ask(); },
      window(from, to, quick) { if (!src || src.error) return; const w = to - from + 1; home = { a: from, b: to + 1 + Math.max(1.5, w * (lesson === 'candles' ? stage.clientWidth < 560 ? 0.7 : 0.25 : stage.clientWidth < 560 ? 0.05 : 0.08)) }; ys = null; go(home, quick); },
      studies(s) { state = s; ask(); }, lesson(id) { lesson = id; ask(); }, look(o) { if (o.type) type = o.type; if (o.log != null && o.log !== log) { log = o.log; ys = null; } if (o.full != null) full = o.full; if (o.lead != null) lead = o.lead; ask(); },
      cross(q) { if (!q && !ghost) return; ghost = q; ask(); }, rest() { act = null; draft = null; sel = null; if (tool !== 'move') setTool('move'); pickBar(); ask(); },
      tick() { cache = {}; ask(); }, atHome: seen, busy: () => !!(act || draft || fingers.size), holding: () => tool !== 'move' || !!draft || !!sel,
      // the drawings changed somewhere else: on another chart of the same stock, or on another device
      // (away: true). One that is being moved here right now stays in hand
      reload(away) {
        const now = saved(), held = act && act.o; if (JSON.stringify(now) === JSON.stringify(shapes)) return; if (away) { past = []; next = []; } else before();
        if (held) { const was = JSON.stringify({ ...held, p: act.p }), i = now.findIndex(o => JSON.stringify(o) === was); if (i < 0) now.push(held); else now[i] = held; } else if (sel && sel.k !== 'alert') sel = null;
        shapes = now; sync(); pickBar(); ask();
      },
      // the price alerts waiting on this stock: [{ id, price }]
      alerts(list) { bells = list.map(a => ({ ...a, k: 'alert' })); if (sel && sel.k === 'alert') { sel = bells.find(a => a.id === sel.id) || null; pickBar(); } ask(); },
      tool: setTool, draw: ask, panes: () => paneIds().length, count: () => shapes.length,
      picture() { const c = document.createElement('canvas'), x = c.getContext('2d'), k = cv.width / stage.clientWidth, pad = Math.round(34 * k); hov = null; paint(); c.width = cv.width + pad; c.height = cv.height + pad * 1.6; x.fillStyle = COL.bg; x.fillRect(0, 0, c.width, c.height); x.fillStyle = COL.text; x.font = `700 ${16 * k}px Inter, sans-serif`; x.textBaseline = 'middle'; x.fillText(`${opts.sym}  ·  ${opts.ivName ? opts.ivName(src.iv) : src.iv}`, pad / 2, pad * 0.7); x.textAlign = 'right'; x.fillStyle = COL.accent; x.fillText('keyninvest.com', c.width - pad / 2, pad * 0.7); x.drawImage(cv, pad / 2, pad * 1.2); return new Promise(r => c.toBlob(r, 'image/png')); },
      destroy() { document.removeEventListener('keydown', onKey); if (ro) ro.disconnect(); cancelAnimationFrame(raf); cancelAnimationFrame(anim); host.innerHTML = ''; host.classList.remove('txc'); },
    };
  }
  window.KeynChart = { create, STUDIES, BY, fresh, esc, COL, px, big, pct, axisFmt };
})();
