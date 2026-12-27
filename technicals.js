/* The Technicals page: a chart to read, study and draw on (tech-chart.js), a guide beside it that teaches one idea at a
   time on this stock's own candles, then one section per question and every signal in a table.
   "Open chart" gives the chart the whole screen (?chart=1), with tech-desk.js around it: there the stock can be switched in place.
   Data: /api/stock/<sym>/technicals (daily candles and readings), /technicals/bars (every other candle size), /live (the newest
   candle, kept up to date) and /profile (earnings dates).
   stock.js drives it: KeynTech.mount / redraw / unmount. The page is dark while it is open. */
(() => {
  'use strict';
  const C = window.KeynChart, M = window.KeynMath, { fin } = M, { px, pct } = C, NA = '–';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), dir = v => !fin(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'dn';
  const day = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  const store = { get(k, d) { try { const v = localStorage.getItem('keyn.tx.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('keyn.tx.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const CHEV = '<svg class="tx-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>', ico = d => `<svg class="tx-i" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // ── Ranges and candle sizes ──────────────────────────────────────────────
  // Daily candles come with the page, every other size from /technicals/bars. FIT: the ranges each size can show (Yahoo keeps
  // 1-min bars ~30 days, 5 to 30-min ~60, hourly ~2 years). AUTO: each range's own size until one is picked; a pick sticks wherever it fits.
  const RANGES = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL'], BARS = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '5Y': 1260 };
  const IVS = [['1m', '1 min'], ['5m', '5 min'], ['15m', '15 min'], ['30m', '30 min'], ['1h', '1 hour'], ['4h', '4 hour'], ['1d', '1 day'], ['1wk', '1 week'], ['1mo', '1 month']], IV_NAME = Object.fromEntries(IVS);
  const FIT = { '1m': ['1D', '5D'], '5m': ['1D', '5D'], '15m': ['1D', '5D', '1M'], '30m': ['1D', '5D', '1M'], '1h': ['5D', '1M', '3M', '6M'], '4h': ['1M', '3M', '6M', 'YTD', '1Y'], '1d': ['1M', '3M', '6M', 'YTD', '1Y', '5Y'], '1wk': ['6M', 'YTD', '1Y', '5Y', 'ALL'], '1mo': ['1Y', '5Y', 'ALL'] };
  const AUTO = { '1D': '5m', '5D': '15m', '1M': '1h', '3M': '1d', '6M': '1d', 'YTD': '1d', '1Y': '1d', '5Y': '1wk', 'ALL': '1mo' };
  let range = store.get('range', '1Y'), ivPref = store.get('iv2', null); if (!RANGES.includes(range)) range = '1Y'; if (!FIT[ivPref]) ivPref = null;
  const picked = r => !!ivPref && FIT[ivPref].includes(r), ivFor = r => picked(r) ? ivPref : AUTO[r];
  const nearest = iv => FIT[iv].slice().sort((a, b) => Math.abs(RANGES.indexOf(a) - RANGES.indexOf(range)) - Math.abs(RANGES.indexOf(b) - RANGES.indexOf(range)))[0];

  // ── What the visitor chose ───────────────────────────────────────────────
  // The chart starts simple: the candles, two averages and the volume. Everything else is one tap away under Studies
  const USUAL = ['ma2', 'ma3', 'vol', 'earn'], BEFORE = 'levels,ma2,ma3,macd,rsi,vol';   // BEFORE: the six it used to start with. A saved set that is still those six was never a choice
  const mine = (() => { const d = C.fresh(USUAL); let s = store.get('set', {}); if (s && Object.keys(s).filter(k => s[k] && s[k].on).sort().join() === BEFORE) s = {}; Object.keys(d).forEach(k => { const q = s && s[k]; if (!q) return; d[k].on = !!q.on; (C.BY[k].set || []).forEach(p => { if (p.pick ? p.pick.includes(q[p.k]) : q[p.k] >= p.lo && q[p.k] <= p.hi) d[k][p.k] = q[p.k]; }); }); return d; })();
  const TYPES = [['candle', 'Candles', 'Open, high, low and close'], ['bar', 'Bars', 'The same, drawn thinner'], ['heikin', 'Heikin Ashi', 'Averaged candles: calmer, not real prices'], ['line', 'Line', 'Closing prices only'], ['area', 'Area', 'Closing prices, filled']];
  let type = store.get('type', 'candle'), log = !!store.get('log', false), guide = false, lesson = store.get('lesson', 'candles'), full = false, lvl = 'levels';
  // The guide always starts closed, with its button glowing; it opens again on the lesson the visitor left
  if (!TYPES.some(t => t[0] === type)) type = 'candle';

  let root = null, opts = {}, data = null, req = 0, chart = null, src = null, hoverI = null, figs = [];
  const cache = {}, ext = {}, $ = q => root && root.querySelector(q);
  let page = '', desk = null, side = store.get('side', true) !== false;   // page: the stock this page is about. The full view can be on another one
  // An amount in what the stock on show trades in. The page's own stock has the page's own way of writing it
  function money(v) {
    if (opts.symbol === page && opts.money) return opts.money(v); if (!fin(v)) return NA;
    const c = window.KEYN && KEYN.currency ? KEYN.currency(live && live.currency) : null, t = v.toLocaleString('en-US', { minimumFractionDigits: c && c.whole ? 0 : 2, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 }); return /^\^/.test(opts.symbol) ? t : c ? c.price(t) : '$' + t;
  }

  // ── Opening and closing ──────────────────────────────────────────────────
  function mount(el, o) {
    root = el; opts = { ...o }; page = opts.symbol; codeRain(); root.innerHTML = skeleton(); addEventListener('popstate', onPop); document.addEventListener('visibilitychange', onSee);
    if (wanted()) fill(true);   // a link straight to the full view
    root.addEventListener('click', onClick); root.addEventListener('change', onChange); document.addEventListener('click', away); document.addEventListener('keydown', onKey); addEventListener('resize', size);
    begin();
  }
  // Everything for the stock on show: its candles first, then what is drawn on and beside them
  function begin() {
    const id = ++req, sym = opts.symbol; live = null; fails = 0; load(); if (desk) desk.symbol(sym); pulse(); earnings(sym);
    (cache[sym] ? Promise.resolve(cache[sym]) : fetch(`/api/stock/${encodeURIComponent(sym)}/technicals`).then(r => { if (!r.ok) { const e = new Error(r.status); e.status = r.status; throw e; } return r.json(); }))
      .then(d => { if (id !== req) return; cache[sym] = d; data = d; render(); })
      .catch(e => {
        if (id !== req) return;
        if ((e.status === 401 || e.status === 402) && window.KeynLock) {   // a Keyn Unlocked feature
          stopRain(); leave(); root.innerHTML = `<div class="tx-locked">${KeynLock.html({ feature: 'technicals', dark: true })}</div>`; if (opts.onLocked) opts.onLocked(); return;
        }
        if (!e.status && data) throw e;
        if (full) return trouble(sym, e.status === 404);
        root.innerHTML = `<div class="tx-empty">Technicals aren’t available for ${esc(sym)}.</div>`;
      });
  }
  // In the full view the bar and the lists stay, so there is always a way on: another stock, or another try
  function trouble(sym, none) {
    build(); const b = $('.tx-msg'); b.hidden = false;
    b.innerHTML = none ? `<p>There’s no chart for ${esc(sym)}. It may be too new, or not a stock we follow.</p>` : `<p>${esc(sym)} didn’t load. The connection may have dropped.</p><button type="button" class="tx-db" data-again>Try again</button>`;
  }
  // Another stock in the full view, without leaving it. The address follows, so a reload or a shared link opens the same chart
  function change(sym) {
    if (!root || !full || !sym || sym === opts.symbol) return;
    opts.symbol = sym; data = null; src = null; hoverI = null; figs = []; if (chart) chart.source(null); const m = $('.tx-msg'); if (m) m.hidden = true;
    history.replaceState(history.state, '', address(true)); document.title = `Keyn | ${sym}`; begin();
  }
  function unmount() {
    req++; clearTimeout(beat); stopRain(); leave(); if (chart) chart.destroy(); chart = null; removeEventListener('popstate', onPop); document.removeEventListener('visibilitychange', onSee);
    document.removeEventListener('click', away); document.removeEventListener('keydown', onKey); removeEventListener('resize', size);
    if (root) { root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.innerHTML = ''; }
    root = null; data = null; src = null; figs = []; hoverI = null;
  }
  function redraw() { if (!root || !data) return; size(); figs.forEach(f => f()); }

  // ── Candles ──────────────────────────────────────────────────────────────
  const extKey = r => `${opts.symbol}:${r}:${picked(r) ? ivPref : 'auto'}`;
  const barsURL = (sym, r) => `/api/stock/${encodeURIComponent(sym)}/technicals/bars?range=${r}${picked(r) ? '&interval=' + ivFor(r) : ''}&warm=1`;
  function load() {
    const sym = opts.symbol, r = range, key = extKey(r), iv = ivFor(r); if (iv === '1d' || ext[key]) return;
    ext[key] = { loading: true };
    fetch(barsURL(sym, r)).then(x => { if (!x.ok) throw new Error(x.status); return x.json(); })
      .then(j => { ext[key] = fromBars(j, key); }).catch(() => { ext[key] = { error: true }; })
      .then(() => { if (root && data && opts.symbol === sym && extKey(range) === key) show(); });
  }
  const UNIT = { '1d': 'day', '1wk': 'week', '1mo': 'month' };
  // the nearest two prices each way where it turned before
  function swings() { const L = data.levels, two = (a, side) => a.filter(x => x.kind === 'swing').slice(0, 2).map(x => ({ ...x, side })); return [...two(L.resistances, 'res'), ...two(L.supports, 'sup')]; }
  function daily() {
    const key = opts.symbol + ':1d'; if (cache[key]) return cache[key]; const now = () => cache[key].s.d, s = data.series, D = s.d, tol = Math.max((data.volatility.atr_pct || 1) * 0.6, 0.8) / 100;
    const turn = (() => { const out = [], n = s.c.length; for (let i = Math.max(5, n - 252); i < n - 4; i++) { const w = (a, f) => f(...a.slice(i - 5, i + 6)); if (s.h[i] === w(s.h, Math.max)) out.push([i, s.h[i]]); if (s.l[i] === w(s.l, Math.min)) out.push([i, s.l[i]]); } return out; })();
    return cache[key] = { key, iv: '1d', unit: 'day', s, T: D.map(d => Date.parse(d + 'T00:00:00Z')), at: D.map(d => { const x = new Date(d + 'T12:00:00Z'); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), wd: x.getUTCDay() }; }), when: i => now()[i] ? day(now()[i], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '', date: i => day(now()[i]),
      levels: swings(), pivots: data.levels.pivots, cross: data.crosses || [], spy: s.spy, turns: p => turn.filter(q => Math.abs(q[1] / p - 1) <= tol).map(q => q[0]) };
  }
  function fromBars(j, key) {
    const o = { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }; let f; try { f = new Intl.DateTimeFormat('en-US', { timeZone: j.tz, ...o }); } catch (e) { f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o }); }
    const iv = j.interval, intra = !UNIT[iv], at = j.t.map(t => { const p = {}; f.formatToParts(new Date(t * 1000)).forEach(x => { p[x.type] = x.value; }); return { y: +p.year, m: MON.indexOf(p.month), d: +p.day, wd: WD.indexOf(p.weekday), hm: intra ? `${p.hour}:${p.minute} ${p.dayPeriod}` : null }; });
    const when = i => { const p = at[i]; return !p ? '' : iv === '1mo' ? `${MON[p.m]} ${p.y}` : iv === '1wk' ? `Week of ${MON[p.m]} ${p.d}, ${p.y}` : `${WD[p.wd]}, ${MON[p.m]} ${p.d}, ${p.hm}`; };
    return { key, iv, unit: UNIT[iv] || 'candle', s: j, T: j.t.map(t => t * 1000), at, when, date: when, from: j.from || 0, bars: true, got: Date.now(), state: live && live.state };
  }
  // The candles of the range on show: null while they load
  function source() {
    if (ivFor(range) === '1d') { const q = daily(), D = q.s.d, n = D.length; q.from = Math.max(0, n - (range === 'YTD' ? Math.max(10, D.filter(x => x.startsWith(D[n - 1].slice(0, 4))).length) : BARS[range] || 252)); return q; }
    const e = ext[extKey(range)]; if (!e || e.loading) return null;
    if (e.bars && !e.levels) {   // the daily readings, placed on these candles
      e.levels = swings(); e.pivots = data.levels.pivots; e.turns = () => [];
      const a = M.sma(e.s.c, 50), b = M.sma(e.s.c, 200); e.cross = []; for (let i = 1; i < a.length; i++) if (fin(b[i - 1]) && a[i] > b[i] !== a[i - 1] > b[i - 1]) e.cross.push({ i, kind: a[i] > b[i] ? 'golden' : 'death' });   // of the lines on show, not the daily ones
    }
    return e;
  }
  function show() {
    load(); if (!data) return; src = source(); hoverI = null; if (opts.onHover) opts.onHover(null); if (!chart) return;
    freshen(src); dress(); chart.source(src); chart.tick(); apply(); frame(); sync(); teach();
  }
  // the part of the chart in view: the range, or a few candles from close up for the lesson about candles
  function frame(quick) { if (!src || src.error) return; const n = src.s.c.length; chart.window(guide && lesson === 'candles' ? Math.max(0, n - (innerWidth < 760 ? 18 : 32)) : src.from, n - 1, quick); }

  // ── Kept up to date ──────────────────────────────────────────────────────
  // One quote every 20 seconds while the market is open, seldom when it is closed, none while the page is out of view, and
  // further and further apart while they fail. The quote moves the last candle; candles under a day are also fetched again
  // now and then, since a quote knows nothing of the highs, lows and volume in between.
  const PACE = { REGULAR: 20, PRE: 60, POST: 60 }, MINUTES = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 };
  let live = null, beat = 0, fails = 0, turn = 0;
  const onSee = () => { if (!document.hidden) pulse(); };
  async function pulse() {
    clearTimeout(beat); if (!root || document.hidden) return; const id = req, me = ++turn, sym = opts.symbol; let next;
    try {
      const q = await KeynDesk.getJSON(`/api/stock/${encodeURIComponent(sym)}/live`); if (id !== req || me !== turn) return;
      if (!q || !fin(q.price)) throw new Error('no price'); live = q; fails = 0; next = PACE[q.state] || 300; if (desk) desk.quote(live); follow();
    } catch (e) {
      if (id !== req || me !== turn) return; next = Math.min(300, 20 * 2 ** fails++); if (live && fails >= 3 && !live.late) { live = { ...live, late: true }; if (desk) desk.quote(live); }
    }
    beat = setTimeout(pulse, next * 1000 * (0.9 + Math.random() * 0.2));
  }
  const dayIn = (t, tz) => { const f = z => new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t * 1000)); try { return f(tz || 'America/New_York'); } catch (e) { return f('America/New_York'); } };
  const iso = p => `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  // The last candle brought up to the latest quote. true when it changed. The studies sent along with the candles end at
  // the old price, so they are let go and the chart works them out itself
  function freshen(q) {
    if (!live || !fin(live.time) || !q || q.error) return false; const n = q.s.c.length, long = UNIT[q.iv]; let next = 0, on = '';
    if (long) { on = dayIn(live.time, live.tz); next = M.placeDay(q.s.d ? q.s.d[n - 1] : iso(q.at[n - 1]), on, q.iv); if (next == null) return false; }
    else if (live.time * 1000 < q.T[n - 1] || live.time * 1000 >= q.T[n - 1] + MINUTES[q.iv] * 6e4) return false;
    const s = q.mine ? q.s : { ...Object.fromEntries(['d', 'o', 'h', 'l', 'c', 'v', 'spy', 'vwap'].filter(k => q.s[k]).map(k => [k, q.s[k].slice()])), base: q.s.base };
    if (!M.live(s, live, q.iv === '1d' ? 'day' : long ? 'long' : 'part', next)) return false;
    if (next) { const x = new Date(on + 'T12:00:00Z'); q.T.push(Date.parse(on + 'T00:00:00Z')); q.at.push({ y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), wd: x.getUTCDay() }); if (s.d) s.d.push(on); if (s.spy) s.spy.push(null); if (s.vwap) s.vwap.push(null); }
    q.s = s; q.mine = true; if (q.spy) q.spy = s.spy; return true;
  }
  // A quote came in: move the last candle, or swap in candles that were fetched again. The view stays where it was put
  function follow() {
    if (!data || !chart || chart.busy()) return; if (src && src.error) { delete ext[extKey(range)]; return show(); }
    const q = source(); if (!q || q.error) return; const home = chart.atHome(), n = src ? src.s.c.length : 0, swap = q !== src; src = q; const moved = freshen(q);
    if (!moved && !swap) { again(); return; }
    dress(); if (swap) { hoverI = null; chart.source(q, true); } chart.tick(); if (home && q.s.c.length !== n) { source(); frame(true); } if (guide && !desk) teach(); again();
  }
  function again() {
    const key = extKey(range), q = ext[key], r = range, sym = opts.symbol; if (!live || !q || !q.bars || UNIT[q.iv] || q.asking) return;
    const every = MINUTES[q.iv] >= 60 ? 300000 : 60000, ended = q.state === 'REGULAR' && live.state !== 'REGULAR'; if (!ended && (live.state !== 'REGULAR' || Date.now() - q.got < every)) return;
    q.asking = true; q.got = Date.now();
    KeynDesk.getJSON(barsURL(sym, r)).then(j => { ext[key] = fromBars(j, key); if (root && opts.symbol === sym && extKey(range) === key) follow(); }, () => { q.asking = false; });   // on a failure the candles on show stay, and the next round asks again
  }

  // ── Earnings reports ─────────────────────────────────────────────────────
  const reports = {};
  function earnings(sym) {
    if (reports[sym]) return note(sym); if (/^\^|[=]|-USD$/.test(sym)) return;
    KeynDesk.getJSON(`/api/stock/${encodeURIComponent(sym)}/profile`, { ms: 20000 }).then(p => {
      const e = p && p.earnings || {}; reports[sym] = { past: (e.past || e.history || []).filter(x => fin(x.reported) && fin(x.actual)), next: fin(e.next_date) && e.next_date * 1000 > Date.now() - 864e5 ? e.next_date : null, sure: e.next_is_estimate === false, cur: e.currency }; note(sym);
    }, () => { /* the chart does without */ });
  }
  function note(sym) { if (!root || opts.symbol !== sym || !data) return; rate(); if (src && !src.error && chart) { dress(); chart.tick(); } }
  function rate() { if (!desk || !data) return; const r = reports[opts.symbol]; desk.rating(data.rating, r && r.next ? `${r.sure ? '' : 'around '}${day(dayIn(r.next), { month: 'short', day: 'numeric' })}` : ''); }
  // Each report on the candle it came out on: by the day for daily candles, by the clock for the rest
  function dress() {
    if (!src || src.error) return; const r = reports[opts.symbol], T = src.T, L = T.length - 1; if (!r) { src.events = null; return; }
    const c = window.KEYN && KEYN.currency ? KEYN.currency(r.cur) : null, eps = v => { const t = Math.abs(v).toFixed(2); return (v < 0 ? '−' : '') + (c ? c.sign + t : '$' + t); };
    src.events = r.past.map(x => {
      let i; if (src.s.d) { const d = dayIn(x.reported); i = src.s.d.findIndex(q => q >= d); } else { const t = x.reported * 1000; if (t < T[0] || t > T[L] + 45 * 864e5) return null; let lo = 0, hi = L; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (T[m] <= t) lo = m; else hi = m - 1; } i = lo; }
      if (i < 0 || (i === 0 && src.s.d && dayIn(x.reported) < src.s.d[0])) return null; const has = fin(x.estimate), gap = has ? x.actual - x.estimate : 0;
      return { i, tone: !has || Math.abs(gap) < 0.005 ? '' : gap > 0 ? 'up' : 'dn', say: `${String(x.quarter || '').replace(/^(\d)Q/, 'Q$1 ')} earnings ${eps(x.actual)} a share${has ? `, ${eps(x.estimate)} expected` : ''}` };
    }).filter(Boolean);
  }
  function setRange(r) { range = r; store.set('range', r); show(); }
  function setIv(iv) { ivPref = iv; store.set('iv2', iv); menu(); if (!FIT[iv].includes(range)) { range = nearest(iv); store.set('range', range); } show(); }

  // ── The page ─────────────────────────────────────────────────────────────
  function skeleton() { return `<div class="tx-boot"><div class="tx-bar"><i class="ksk" style="width:min(420px,80%);height:34px;border-radius:999px"></i></div><div class="tx-main"><div class="tx-cv tx-wait"><div class="sk-chart-skel"><svg viewBox="0 0 400 100" preserveAspectRatio="none"><path d="M0 86 C20 92 30 70 48 64 S70 44 88 40 104 52 122 30 C150 12 170 16 196 14 S230 22 262 20 300 26 330 18 372 20 400 16 V100 H0Z"/></svg></div></div></div></div>`; }
  // The bar and the chart's place are made once and stay while stocks are switched; the sections belong to the page's own stock
  function build() {
    if ($('.tx-box')) return;
    root.innerHTML = `<div class="tx-box${full ? ' full' : ''}">
        <div class="tx-bar"><div class="tx-rs" role="group" aria-label="Range">${RANGES.map(r => `<button type="button" data-range="${r}">${r}</button>`).join('')}</div>
          <div class="tx-ms">${drop('iv', `${ico('M6 3v2.500M6 13v4M14 3v4M14 14.500V17M4 5.500h4V13H4ZM12 7h4v7.500h-4Z')}<span></span>`, `<div class="tx-ivs">${IVS.map(([k, l]) => `<button type="button" data-iv="${k}">${l}</button>`).join('')}</div>`)}
            ${drop('type', '<span></span>', TYPES.map(([k, l, s]) => `<button type="button" class="tx-mi" data-type="${k}"><span><b>${l}</b><em>${s}</em></span></button>`).join('') + '<button type="button" class="tx-mi tx-rule" data-log><span><b>Log scale</b><em>Equal percent moves look equal</em></span><i class="tx-ck"></i></button>')}
            ${drop('set', `${ico('M3 14.5 7.5 9l3.5 3 6-7.5')}<span>Studies</span><b class="tx-n"></b>`, '<div class="tx-sts" id="tx-sts"></div>')}</div>
          <div class="tx-ends"><button type="button" class="tx-gb" data-guide>${ico('M10 5.500C8.5 4.3 6 4 3 4v11c3 0 5.5.3 7 1.5 1.5-1.2 4-1.5 7-1.500V4c-3 0-5.5.3-7 1.500ZM10 5.500v11')}Guide</button><button type="button" class="tx-ib" data-pic aria-label="Save a picture" title="Save a picture">${ico('M10 3.500v9M6.5 9.5 10 13l3.5-3.500M4 16.500h12')}</button><button type="button" class="tx-open" data-full>${ico('M7.5 3.500h-4v4M12.5 3.500h4v4M7.5 16.500h-4v-4M12.5 16.500h4v-4')}Open chart</button></div></div>
        <div class="tx-main"><div class="tx-cv"></div><div class="tx-msg" role="status" hidden></div><aside class="tx-guide" aria-label="How to read this chart"></aside></div></div><div class="tx-rest"></div>`;
    if (desk) place();
  }
  function render() {
    build(); $('.tx-msg').hidden = true; const mineToo = opts.symbol === page; if (mineToo) $('.tx-rest').innerHTML = `${ratingSec()}${levelSec()}
      <section class="tx-sec"><div class="kv-grid"><div id="tx-race"></div><div id="tx-ret"></div></div></section>
      <section class="tx-sec"><div class="kv-grid"><div id="tx-cone"></div><div id="tx-dd"></div></div></section>
      ${signalSec()}`;
    rate(); if (chart) chart.destroy();
    chart = C.create($('.tx-cv'), { sym: data.symbol, money, ivName: k => IV_NAME[k], onHover, onDraw: () => { const b = $('[data-lesson="draw"] b'); if (b) b.textContent = LESSONS.draw.now().w; } });
    if (!mineToo) { KeynDesk.remember(opts.symbol); if (desk && live) desk.quote(live); figs = []; size(); return show(); }
    if (!data.relative || !fin((data.relative['3M'] || {}).excess)) $('#tx-race').closest('.tx-sec').hidden = true;
    figs = [ratingFig, planFig, raceFig, retFig, coneFig, ddFig]; size(); show(); figs.forEach(f => f());
  }
  const drop = (id, face, body) => `<div class="tx-dd" data-dd="${id}"><button type="button" class="tx-db" aria-expanded="false" aria-haspopup="true">${face}${CHEV}</button><div class="tx-menu tx-m-${id}" hidden>${body}</div></div>`;
  function menu(id) { if (root) root.querySelectorAll('.tx-dd').forEach(w => { const o = w.dataset.dd === id && w.lastElementChild.hidden; w.lastElementChild.hidden = !o; w.firstElementChild.setAttribute('aria-expanded', String(o)); }); }
  const away = e => { if (root && !e.target.closest('.tx-dd') && document.contains(e.target)) menu(); };
  const onKey = e => { if (e.key !== 'Escape' || !root) return; if ([...root.querySelectorAll('.tx-menu')].some(m => !m.hidden)) menu(); else if (full && !e.defaultPrevented && !document.querySelector('.kl-pop') && !(chart && chart.holding())) { if (desk && desk.isOpen() && narrow()) desk.open(false, true); else close(); } };
  function studiesMenu() {
    const g = [...new Set(C.STUDIES.map(s => s.g))];
    $('#tx-sts').innerHTML = g.map(k => `<h4>${k}</h4>${C.STUDIES.filter(s => s.g === k).map(s => { const q = mine[s.id]; return `<div class="tx-st${q.on ? ' on' : ''}"><button type="button" class="tx-mi" data-study="${s.id}" aria-pressed="${q.on}"><i class="tx-sw" style="background:${s.c}"></i><span><b>${s.name}</b><em>${s.say}</em></span><i class="tx-ck"></i></button>${q.on && s.set ? `<div class="tx-set">${s.set.map(p => p.pick ? `<select data-p="${s.id}.${p.k}" aria-label="Type of average">${p.pick.map(x => `<option${x === q[p.k] ? ' selected' : ''}>${x}</option>`).join('')}</select>` : `<label>${p.label}<input type="number" inputmode="numeric" min="${p.lo}" max="${p.hi}" value="${q[p.k]}" data-p="${s.id}.${p.k}"></label>`).join('')}</div>` : ''}</div>`; }).join('')}`).join('') + '<button type="button" class="tx-reset" data-reset>Back to the usual set</button>';
  }
  function sync() {
    if (!root || !data) return; const iv = src && !src.error ? src.iv : ivFor(range);
    root.querySelectorAll('[data-range]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.range === range)));
    root.querySelectorAll('[data-iv]').forEach(b => { const k = b.dataset.iv, fits = FIT[k].includes(range); b.setAttribute('aria-pressed', String(k === iv)); b.classList.toggle('far', !fits); b.title = fits ? '' : `Switches to ${nearest(k)}`; });
    $('[data-dd="iv"] .tx-db span').textContent = IV_NAME[iv]; $('[data-dd="type"] .tx-db span').textContent = TYPES.find(t => t[0] === type)[1];
    root.querySelectorAll('[data-type]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.type === type))); $('[data-log]').setAttribute('aria-pressed', String(log));
    $('.tx-n').textContent = Object.values(mine).filter(q => q.on).length; $('[data-guide]').setAttribute('aria-pressed', String(guide)); $('.tx-main').classList.toggle('guide', guide); $('.tx-guide').hidden = !guide; panel();
  }
  // The chart shows the lesson that is open, or the visitor's own studies
  function apply() {
    const on = guide && LESSONS[lesson]; chart.look({ type: on && lesson !== 'draw' ? 'candle' : type, log: log || range === 'ALL' && src && !src.error && src.s.h[src.s.h.length - 1] / src.s.l[0] > 8, full });
    chart.studies(on ? { ...C.fresh(LESSONS[lesson].on) } : mine); chart.lesson(on ? lesson : null); size();
  }
  function size() {
    if (desk) { desk.small(narrow()); panel(); } if (!root || !chart) return; const small = innerWidth < 760, p = chart.panes(), box = $('.tx-cv');
    if (full) { box.style.height = ''; } else box.style.height = Math.round(Math.max(small ? clamp(innerHeight * 0.6, 400, 520) : clamp(innerHeight - 230, 520, 760), (small ? 300 : 350) + p * (small ? 84 : 96))) + 'px';
    chart.draw(); more();
  }
  // ── The full view ──
  // Opening it adds a step to the history, so Back closes it. ?chart=1 in the address opens it straight away
  const narrow = () => innerWidth < 1000, wanted = () => new URLSearchParams(location.search).get('chart') === '1';
  function address(on) { const u = new URL(location.href); u.searchParams.set('s', opts.symbol); u.searchParams.delete('symbol'); if (on) u.searchParams.set('chart', '1'); else u.searchParams.delete('chart'); return u.pathname + u.search + '#technicals'; }
  function fill(on) {
    if (full === on || on && !window.KeynDesk) return; full = on; document.documentElement.classList.toggle('tx-full', on);
    if (on) {
      desk = KeynDesk.create({ price: money, onPick: change, onClose: close, onSide: v => { if (!narrow()) { side = v; store.set('side', v); if (v && guide) { guide = false; sync(); apply(); frame(true); } } } });
      desk.symbol(opts.symbol); desk.small(narrow()); if (live) desk.quote(live); rate();
    } else if (desk) { desk.destroy(); desk = null; }
    const box = $('.tx-box, .tx-boot'); if (box) box.classList.toggle('full', on); if (desk) { place(); panel(); } if (!root || !chart) return;
    chart.look({ full: on }); size(); if (src && !src.error && chart.atHome()) frame(true);
  }
  function place() { const box = $('.tx-box, .tx-boot'); if (!box) return; box.prepend(desk.top); box.querySelector('.tx-main').append(desk.side); box.append(desk.veil); }
  // On a wide screen the panel is open as it was left, and gives way to the guide; on a small one it slides up when asked for
  function panel() { if (!desk) return; if (!narrow()) desk.open(side && !guide); const m = $('.tx-main'); if (m) m.classList.toggle('side', !narrow() && desk.isOpen()); }
  function open() { if (full) return; history.pushState({ tx: 1 }, '', address(true)); fill(true); if (desk) desk.focus(); }
  function close() {
    if (!full) return; if (opts.symbol !== page) return location.replace(address(false));   // the page behind is about another stock
    if (history.state && history.state.tx) return history.back(); leave();
  }
  function leave() { if (!full) return; fill(false); if (wanted()) history.replaceState(null, '', address(false).replace('#technicals', location.hash)); }
  function onPop() {
    const on = wanted(), sym = (new URLSearchParams(location.search).get('s') || page).toUpperCase(); if (!root) return;
    if (on) { fill(true); change(sym); return; } if (!full) return; if (opts.symbol !== page) { opts.symbol = page; data = null; src = null; document.title = `Keyn | ${page}`; begin(); }
    fill(false); const b = $('[data-full]'); if (b) b.focus({ preventScroll: true });
  }
  function onHover(i) {
    if (i === hoverI) return; hoverI = i; if (guide && lesson === 'candles') oneCandle();
    if (!opts.onHover || opts.symbol !== page) return; if (i == null || !src || src.error) return opts.onHover(null);
    const s = src.s, b = fin(s.c[src.from - 1]) ? s.c[src.from - 1] : fin(s.base) ? s.base : s.c[src.from]; opts.onHover({ price: s.c[i], chg: s.c[i] - b, pct: (s.c[i] / b - 1) * 100, label: `${src.when(i)}, Vol ${C.big(s.v[i])}` });
  }
  function onClick(e) {
    const t = e.target, d = k => { const b = t.closest(`[data-${k}]`); return b ? b.dataset[k] : null; };
    const db = t.closest('.tx-db'); if (db) { const id = db.parentNode.dataset.dd; if (id === 'set') studiesMenu(); return menu(id); }
    if (d('range')) return setRange(d('range')); if (d('iv')) return setIv(d('iv'));
    if (d('type')) { type = d('type'); store.set('type', type); if (guide && lesson && lesson !== 'draw') own(); menu(); sync(); return apply(); }
    if (d('log') != null) { log = !log; store.set('log', log); sync(); return apply(); }
    if (d('study')) { const q = mine[d('study')], y = $('.tx-m-set').scrollTop; q.on = !q.on; store.set('set', mine); own(); studiesMenu(); $('.tx-m-set').scrollTop = y; const b = $(`[data-study="${d('study')}"]`); if (b) b.focus({ preventScroll: true }); sync(); return apply(); }
    if (d('reset') != null) { const f = C.fresh(USUAL); Object.keys(f).forEach(k => { mine[k] = f[k]; }); store.set('set', mine); own(); studiesMenu(); sync(); return apply(); }
    if (d('guide') != null) { guide = !guide; if (guide && !lesson) { lesson = 'candles'; store.set('lesson', lesson); } sync(); apply(); frame(); return teach(); }
    if (d('full') != null) return open(); if (d('again') != null) { $('.tx-msg').hidden = true; if (chart) chart.source(null); return begin(); }
    if (d('pic') != null && src && !src.error) return chart.picture().then(b => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${data.symbol}-chart.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
    if (d('lesson')) return learn(d('lesson') === lesson ? null : d('lesson')); if (d('next')) return learn(d('next'));
    if (d('draw')) { chart.tool(d('draw')); if (innerWidth < 1000) $('.tx-cv').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (d('lv')) { lvl = d('lv'); root.querySelectorAll('[data-lv]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lv === lvl))); $('#tx-ladder').innerHTML = ladder(); }
  }
  function own() { if (guide && lesson && lesson !== 'draw') { const c = lesson === 'candles'; lesson = null; store.set('lesson', null); teach(); if (c) frame(); } }   // touching the studies leaves the lesson
  function onChange(e) {
    const k = e.target.dataset.p; if (!k) return; const [id, p] = k.split('.'), def = C.BY[id].set.find(x => x.k === p);
    if (def.pick) mine[id][p] = e.target.value; else { const v = clamp(Math.round(+e.target.value) || C.BY[id].def[p], def.lo, def.hi); mine[id][p] = v; e.target.value = v; }
    store.set('set', mine); own(); apply();
  }

  // ── The guide ────────────────────────────────────────────────────────────
  // on: the studies the lesson shows. what: the idea. now(): how it stands on this chart, in a word and a sentence. care: where it misleads.
  const back = (v, i, n) => i >= n ? v[i - n] : null, ago = (n, u) => n === 0 ? `on the latest ${u}` : `${n} ${u}${n === 1 ? '' : 's'} ago`;
  const LESSONS = {
    candles: { t: 'Candles', on: [], what: () => `One candle is one ${src.unit === 'candle' ? IV_NAME[src.iv].replace(' min', ' minutes').replace(/^1 minutes/, '1 minute') : src.unit} of trading. The thick part runs from the open to the close, the thin lines reach the high and the low.`, care: 'One candle says little on its own. Look at where a run of them is heading.',
      now: () => { const s = src.s, i = s.c.length - 1, p = s.c[i - 1], ch = (s.c[i] / p - 1) * 100; return { w: pct(ch), c: dir(ch) }; } },
    trend: { t: 'Trend', on: ['ma2', 'ma3'], what: () => 'An average line smooths out the noise. Price above a rising line: the trend is up. Price below a falling line: it is down.', care: 'Averages react late. They confirm a turn, they don’t predict it.',
      now: () => {
        const c = src.s.c, i = c.length - 1, a = src.s.sma50 && src.iv === '1d' ? src.s.sma50 : M.sma(c, 50), b = src.s.sma200 && src.iv === '1d' ? src.s.sma200 : M.sma(c, 200), u = src.unit, g = (v, n) => { const d = (c[i] / v - 1) * 100; return Math.abs(d) < 0.5 ? `right at its ${n}-${u} average` : `${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0)}% ${d > 0 ? 'above' : 'below'} its ${n}-${u} average`; };
        if (!fin(a[i])) return { w: 'Too early', c: '', s: `There aren’t enough ${u}s yet for a 50-${u} average.` }; if (!fin(b[i])) { const u1 = c[i] > a[i]; return { w: u1 ? 'Up' : 'Down', c: u1 ? 'up' : 'dn', s: `The price is ${g(a[i], 50)}.` }; }
        const A = c[i] > a[i], B = c[i] > b[i], x = src.cross && src.cross.length ? src.cross[src.cross.length - 1] : null; return { w: A && B ? 'Up' : !A && !B ? 'Down' : B ? 'Pulling back' : 'Recovering', c: A && B ? 'up' : !A && !B ? 'dn' : '', s: `The price is ${g(a[i], 50)} and ${g(b[i], 200)}.${x && src.iv === '1d' ? ` The 50-day line crossed ${x.kind === 'golden' ? 'above the 200-day, a golden cross,' : 'below the 200-day, a death cross,'} on ${src.date(x.i)}.` : ''}` }; } },
    levels: { t: 'Floors and ceilings', on: ['levels'], what: () => 'A floor (support) is a price where buyers stepped in before. A ceiling (resistance) is where sellers did. The more often it turned there, the more people watch it.', care: 'Levels break. When a ceiling does, it often becomes the new floor.',
      now: () => { const L = swings(), p = data.price, r = L.find(x => x.side === 'res'), s = L.find(x => x.side === 'sup'), d = x => Math.abs(x.price / p - 1) * 100, say = x => `${d(x).toFixed(1)}% ${x.price > p ? 'above' : 'below'}`; if (!r && !s) return { w: 'None near', c: '', s: 'It hasn’t turned twice at any price near this one in the past year.' };
        const w = r && s ? d(s) < d(r) * 0.5 ? ['Near a floor', 'up'] : d(r) < d(s) * 0.5 ? ['Near a ceiling', 'dn'] : ['In between', ''] : r ? ['Under a ceiling', ''] : ['Above every ceiling', 'up']; return { w: w[0], c: w[1], s: [s && `The nearest floor is ${money(s.price)}, ${say(s)}.`, r ? `The nearest ceiling is ${money(r.price)}, ${say(r)}.` : 'Nothing above it from the past year.'].filter(Boolean).join(' ') }; } },
    volume: { t: 'Volume', on: ['vol'], what: () => 'Each bar at the bottom is how many shares traded. A move on heavy trading has more people behind it than the same move on a quiet day.', care: 'Earnings reports bring heavy trading too, whichever way the price goes.',
      now: () => { const s = src.s, n = s.c.length; let a = 0, b = 0; for (let i = Math.max(1, n - 50); i < n; i++) if (s.c[i] > s.c[i - 1]) a += s.v[i]; else if (s.c[i] < s.c[i - 1]) b += s.v[i]; if (!a || !b) return { w: NA, c: '', s: 'No volume is published for it.' }; const r = a / b, u = src.unit; return { w: r > 1.2 ? 'Buyers busier' : r < 0.8 ? 'Sellers busier' : 'Balanced', c: r > 1.2 ? 'up' : r < 0.8 ? 'dn' : '', s: `Over the last 50 ${u}s, ${C.big(a)} shares traded on ${u}s it rose and ${C.big(b)} on ${u}s it fell.` }; } },
    rsi: { t: 'Too far, too fast? (RSI)', on: ['rsi'], what: () => 'RSI weighs recent gains against recent losses, from 0 to 100. Over 70 (shaded red) it has risen unusually fast. Under 30 (shaded green) it has fallen unusually fast.', care: 'In a strong rise it can stay over 70 for weeks. On its own it isn’t a reason to sell.',
      now: () => { const v = src.iv === '1d' && src.s.rsi || M.rsi(src.s.c), i = v.length - 1, x = v[i]; if (!fin(x)) return { w: 'Too early', c: '', s: '' }; let k = -1; for (let q = i; q >= 0; q--) if (v[q] >= 70 || fin(v[q]) && v[q] <= 30) { k = q; break; } const w = x >= 70 ? ['Overbought', 'dn'] : x >= 55 ? ['Strong', 'up'] : x > 45 ? ['Neutral', ''] : x > 30 ? ['Weak', 'dn'] : ['Oversold', 'up']; return { w: w[0], c: w[1], s: `RSI is ${x.toFixed(0)}.${k >= 0 && k < i ? ` It was last ${v[k] >= 70 ? 'over 70' : 'under 30'} on ${src.date(k)}.` : ''}` }; } },
    macd: { t: 'Speeding up? (MACD)', on: ['macd'], what: () => 'MACD compares a fast average with a slow one. Tall bars mean the move is gaining speed, shrinking bars mean it is fading. The arrows mark where buyers or sellers took over.', care: 'When the price goes sideways it flips back and forth and means little.',
      now: () => { const h = src.iv === '1d' && src.s.macd_hist || M.macd(src.s.c).hist, i = h.length - 1; if (!fin(h[i]) || !fin(h[i - 1])) return { w: 'Too early', c: '', s: '' }; let k = i; while (k > 0 && fin(h[k - 1]) && h[k - 1] >= 0 === h[i] >= 0) k--; const up = h[i] >= 0, slow = Math.abs(h[i]) < Math.abs(h[i - 1]); return { w: up ? slow ? 'Rise fading' : 'Rising faster' : slow ? 'Fall fading' : 'Falling faster', c: up === !slow ? 'up' : 'dn', s: `${up ? 'Buyers' : 'Sellers'} took over ${ago(i - k, src.unit)}, and their push is ${slow ? 'fading' : 'growing'}.` }; } },
    bands: { t: 'Calm or wild? (Bollinger)', on: ['bb'], what: () => 'The bands spread out when the price swings and squeeze together when it is calm. Most closes land between them. Shaded days closed outside.', care: 'Touching a band isn’t a signal. Tight bands often come before a big move, but not which way.',
      now: () => { const b = M.bands(src.s.c), i = b.up.length - 1, w = b.up.map((v, k) => fin(v) ? (v - b.lo[k]) / b.mid[k] : null), l = w.slice(-126).filter(fin); if (!fin(w[i])) return { w: 'Too early', c: '', s: '' }; const r = l.filter(x => x < w[i]).length / l.length, c = src.s.c[i]; return { w: c > b.up[i] ? 'Above the bands' : c < b.lo[i] ? 'Below the bands' : r < 0.1 ? 'Squeezed' : r > 0.75 ? 'Wild' : r < 0.25 ? 'Calm' : 'Usual', c: '', s: `The bands run from ${money(b.lo[i])} to ${money(b.up[i])}, ${r > 0.5 ? 'wider' : 'narrower'} than on ${Math.round((r > 0.5 ? r : 1 - r) * 100)}% of the last ${l.length} ${src.unit}s.` }; } },
    draw: { t: 'Draw your own', on: ['vol'], what: () => 'Pick a tool, then click on the chart. Drawings stay on this stock, on every range, until you delete them.', care: 'Two points always make a line. Wait for a third touch before trusting it.', now: () => { const n = chart ? chart.count() : 0; return { w: n ? `${n} drawn` : 'Try it', c: '' }; } },
  };
  const ORDER = Object.keys(LESSONS); if (lesson && !LESSONS[lesson]) lesson = 'candles';
  function learn(id) { const was = lesson; lesson = id; store.set('lesson', id); apply(); if (was === 'candles' || id === 'candles') frame(); teach(true); }
  function teach(move) {
    const box = $('.tx-guide'); if (!box || !guide) return; if (!src || src.error) { box.innerHTML = '<h2>How to read this chart</h2>'; return; }
    box.innerHTML = `<h2>How to read this chart</h2><ol>${ORDER.map((id, k) => {
      const L = LESSONS[id], open = id === lesson, r = L.now(), nx = ORDER[k + 1]; return `<li class="${open ? 'open' : ''}"><button type="button" class="tx-lh" data-lesson="${id}" aria-expanded="${open}"><i>${k + 1}</i><span>${L.t}</span><b class="${r.c}">${esc(r.w)}</b></button>${open ? `<div class="tx-lb"><p>${L.what()}</p>
        ${id === 'candles' ? '<div class="tx-one" id="tx-one"></div>' : id === 'draw' ? `<div class="tx-try">${[['hline', 'Mark a floor'], ['trend', 'Draw a trend line'], ['meas', 'Measure a move'], ['pos', 'Plan a trade']].map(([t, l]) => `<button type="button" data-draw="${t}">${l}</button>`).join('')}</div>` : r.s ? `<p class="tx-now"><b>${esc(data.symbol)} now</b>${esc(r.s)}</p>` : ''}
        <p class="tx-care">${L.care}</p>${nx ? `<button type="button" class="tx-next" data-next="${nx}">Next: ${LESSONS[nx].t}</button>` : ''}</div>` : ''}</li>`; }).join('')}</ol>`;
    if (lesson === 'candles') oneCandle();
    box.onscroll = more; more(); if (move && box.scrollHeight > box.clientHeight) { const o = box.querySelector('.open'); if (o) box.scrollTop = Math.max(0, o.offsetTop - 60); }
  }
  const more = () => { const b = $('.tx-guide'); if (b) b.classList.toggle('more', b.scrollTop + b.clientHeight < b.scrollHeight - 6); };   // a fade while there is more below
  // The candle pointed at, drawn large with its four prices. Always the same size, whichever candle it is
  function oneCandle() {
    const box = $('#tx-one'); if (!box || !src || src.error) return; const s = src.s, i = hoverI == null ? s.c.length - 1 : hoverI, o = s.o[i], h = s.h[i], l = s.l[i], c = s.c[i], up = c >= o, H = 132, Y = v => 10 + (h === l ? 0.5 : (h - v) / (h - l)) * (H - 20), a = Y(Math.max(o, c)), b = Math.max(a + 2, Y(Math.min(o, c))), col = up ? C.COL.up : C.COL.dn, body = Math.abs(c - o) / (h - l || 1);
    const P = [['High', h, Y(h)], [up ? 'Close' : 'Open', Math.max(o, c), a], [up ? 'Open' : 'Close', Math.min(o, c), b], ['Low', l, Y(l)]]; let y = -99; P.forEach(p => { y = Math.max(p[2], y + 23); p[3] = y; }); const over = P[3][3] - (H - 8); if (over > 0) { let lim = H - 8; for (let k = 3; k >= 0; k--) { P[k][3] = Math.min(P[k][3], lim); lim = P[k][3] - 23; } }
    const gap = `${(Math.abs(c / o - 1) * 100).toFixed(1)}%`, say = body < 0.12 ? 'Nobody won: it closed about where it opened.' : up ? `Buyers won: it closed ${gap} above its open${body > 0.8 ? ', near the high' : ''}.` : `Sellers won: it closed ${gap} below its open${body > 0.8 ? ', near the low' : ''}.`;
    box.innerHTML = `<b>${src.when(i)}</b><svg viewBox="0 0 250 ${H}" width="250" height="${H}" aria-hidden="true"><path d="M34 ${Y(h)}V${Y(l)}" stroke="${col}" stroke-width="2.5"/><rect x="18" y="${a}" width="32" height="${b - a}" rx="3" fill="${col}"/>${P.map(([t, v, y0, y1]) => `<path d="M${t === 'High' || t === 'Low' ? 38 : 54} ${y0}L84 ${y1}" class="tx-lead"/><text x="92" y="${y1 + 4.5}">${t}</text><text x="146" y="${y1 + 4.5}" class="v">${px(v)}</text>`).join('')}</svg><p>${say}</p>`;
  }

  // ── Sections ─────────────────────────────────────────────────────────────
  const head = (t, w, c, note = '') => `<div class="kv-top"><h2 class="sk-card-title">${t}</h2>${w ? `<b class="kv-word ${c || ''}">${esc(w)}</b>` : ''}${note ? `<span class="sk-card-note">${note}</span>` : ''}</div>`;
  function ratingSec() {
    const t = data.rating; if (!t) return ''; const T = { 'Strong Buy': 'best', Buy: 'good', Hold: 'ok', Sell: 'bad', 'Strong Sell': 'worst' }[t.label], b = t.backtest || {}, rr = b.rel_6m || {}, gap = fin(rr['Strong Buy']) && fin(rr['Strong Sell']) ? (rr['Strong Buy'] - rr['Strong Sell']) * 100 : null;
    const row = Object.entries(opts.parts || {}).map(([k, [name, f, tip]]) => { const p = t.parts && t.parts[k]; let s = ''; try { s = t.raw ? f(t.raw) : ''; } catch (e) { s = ''; } if (!fin(p) || !s || /NaN|undefined/.test(s)) return ''; const risk = k === 'risk', c = p >= 0.6 ? 'up' : p < 0.4 ? 'dn' : ''; return `<div class="tx-p" data-tip="${esc(tip)}" tabindex="0"><b>${name}</b><i class="tx-pb"><i class="${c}" style="width:${Math.max(2, p * 100)}%"></i></i><strong>${risk ? p >= 0.999 ? 'No points off' : `${Math.round((1 - p) * 100)}% off` : `Beats ${Math.round(p * 100)}%`}</strong></div>`; }).join('');
    return `<section class="tx-sec">${head('Technical rating', t.label, T, '<a class="sk-ranklink" href="screener.html?sort=technical">View rankings</a>')}<div class="kv-grid"><div class="tx-pw"><h3 class="kf-t"><span class="sk-dotted" tabindex="0" data-tip="${esc(`Each part is ranked against every US stock.${gap != null ? ` In tests over ${b.period || 'past years'}, stocks rated Strong Buy returned ${gap.toFixed(1)} points more in the next 6 months than those rated Strong Sell, on average.` : ''}`)}">Against every US stock</span></h3><div class="tx-ps">${row}</div></div><div id="tx-rate"></div></div></section>`;
  }
  const RW = v => v >= 4.5 ? 'Strong Buy' : v >= 3.5 ? 'Buy' : v >= 2.5 ? 'Hold' : v >= 1.5 ? 'Sell' : 'Strong Sell', sm = () => innerWidth < 760, md = d => day(d, { month: 'short', day: 'numeric' });
  const fig = (id, f) => { const b = $('#' + id); if (b && b.offsetParent && window.KeynKit) f(b, KeynKit); };
  function ratingFig() { fig('tx-rate', (b, K) => { const h = (data.rating && data.rating.history) || []; if (h.length < 20) return; const n = h.length - 1, at = i => h[i == null ? n : i]; K.figure(b, { title: 'The rating over the past year', read: i => { const v = at(i)[1]; return [{ k: 'Out of 5', sw: 'v', v: v.toFixed(2), d: RW(v), dc: v >= 3.5 ? 'up' : v < 2.5 ? 'dn' : '' }]; }, when: i => day(at(i)[0]), draw: (x, pick) => K.lines(x, { items: h.map(q => ({ l: md(q[0]) })), series: [{ name: 'Rating', v: h.map(q => q[1]) }], axis: v => ({ 1: 'Strong Sell', 2: 'Sell', 3: 'Hold', 4: 'Buy', 5: 'Strong Buy' }[v] || ''), fmt: v => v.toFixed(2), H: 230, lo: 1, hi: 5, zero: false, label: 'Technical rating, past year', pick }) }); }); }

  function levelSec() {
    const t = data.trade || {}, p = data.price, ok = fin(t.stop) && fin(t.t2), L = LESSONS.levels, was = src; src = src || daily(); const r = L.now(); src = was;
    const cell = (k, v, c, s) => `<div class="${c}"><span>${k}</span><b>${money(v)}</b><em>${s}</em></div>`;
    return `<section class="tx-sec">${head('Where could it turn?', r.w, r.c === 'up' ? 'good' : r.c === 'dn' ? 'bad' : 'ok')}<div class="kv-grid"><div><div class="tx-seg" role="group" aria-label="Kind of level">${[['levels', 'Floors and ceilings'], ['pivots', 'Pivot points'], ['fib', 'Fibonacci']].map(([k, l]) => `<button type="button" data-lv="${k}" aria-pressed="${k === lvl}">${l}</button>`).join('')}</div><div id="tx-ladder">${ladder()}</div></div>
      ${ok ? `<div><h3 class="kf-t">If you bought at ${money(p)}</h3><p class="tx-lede">An example built on those levels, not advice. It gains ${t.rr1.toFixed(1)} for every 1 at risk at the first target.</p><div id="tx-plan"></div>
        <div class="tx-pl">${cell('Get out below', t.stop, 'dn', pct((t.stop / p - 1) * 100))}${cell('Now', p, '', 'Last close')}${cell('First target', t.t1, 'up', pct((t.t1 / p - 1) * 100))}${cell('Second target', t.t2, 'up', pct((t.t2 / p - 1) * 100))}</div></div>` : ''}</div></section>`;
  }
  function ladder() {
    const L = data.levels, p = data.price; let a = lvl === 'levels' ? [...L.resistances, ...L.supports].map(x => ({ v: x.price, t: x.kind === 'swing' ? `Turned here ${x.touches} time${x.touches === 1 ? '' : 's'}` : { '50-day avg': '50-day average', '200-day avg': '200-day average', 'VWAP from low': 'Average paid since the 1-year low', 'VWAP from high': 'Average paid since the 1-year high' }[x.label] || x.label }))
      : lvl === 'pivots' ? Object.entries(L.pivots).map(([k, v]) => ({ v, t: k === 'P' ? 'Pivot: the middle of the last session' : `${k[0] === 'R' ? 'Ceiling' : 'Floor'} ${k[1]} (${k})` })) : L.fib.map(f => ({ v: f.price, t: f.ratio === 0 ? `Top of the move${L.fib_to < L.fib_from ? ' down' : ''}` : f.ratio === 1 ? 'Where the move began' : `${+(f.ratio * 100).toFixed(1)}% of the way back` }));
    if (lvl === 'fib' && L.fib_to < L.fib_from) a = a.map((x, i) => i === 0 ? { ...x, t: 'Bottom of the move' } : x);
    a = a.filter(x => fin(x.v)).sort((x, y) => y.v - x.v); const max = Math.max(3, ...a.map(x => Math.min(30, Math.abs(x.v / p - 1) * 100))), row = x => { const d = (x.v / p - 1) * 100; return `<div class="${d >= 0 ? 'dn' : 'up'}"><b>${money(x.v)}</b><span>${esc(x.t)}</span><i><i style="width:${Math.max(2, Math.min(100, Math.abs(d) / max * 100))}%"></i></i><em>${pct(d)}</em></div>`; }, up = a.filter(x => x.v >= p), dn = a.filter(x => x.v < p);
    return `<div class="tx-lad">${up.map(row).join('')}<div class="now"><b>${money(p)}</b><span>Last close</span></div>${dn.map(row).join('')}</div>`;
  }
  // The example trade beside the last three months: what it could gain over what it risks
  function planFig() { fig('tx-plan', (b, K) => {
    const t = data.trade, p = data.price, c = data.series.c.slice(-63), W = Math.round(b.clientWidth), H = 236, R = sm() ? 8 : 150, lo = Math.min(...c, t.stop), hi = Math.max(...c, t.t2), pad = (hi - lo) * 0.07, w = W - R, x0 = w * 0.62, X = i => i / (c.length - 1) * x0, Y = q => 6 + (hi + pad - q) / (hi - lo + 2 * pad) * (H - 12), f = q => q.toFixed(1);
    const zone = (a, z, k) => `<rect x="${f(x0)}" y="${f(Y(Math.max(a, z)))}" width="${f(w - x0)}" height="${f(Math.abs(Y(a) - Y(z)))}" class="${k}"/>`, line = (v, k) => `<line x1="${f(x0)}" x2="${f(w)}" y1="${f(Y(v))}" y2="${f(Y(v))}" class="${k}"/>`;
    let y = -1e9; const E = sm() ? '' : [[t.t2, 'up', 'Second target'], [t.t1, 'up', 'First target'], [p, '', 'Buy here'], [t.stop, 'dn', 'Get out']].map(([v, k, l]) => { y = Math.max(Y(v), y + 19); return `<text x="${W - R + 12}" y="${f(y + 4)}" class="tx-pe ${k}">${l}</text>`; }).join('');
    b.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Get out below ${money(t.stop)}, first target ${money(t.t1)}, second target ${money(t.t2)}">${zone(p, t.t1, 'g')}${zone(t.t1, t.t2, 'g2')}${zone(p, t.stop, 'r')}${line(t.t1, 'up')}${line(t.t2, 'up')}${line(t.stop, 'dn')}${line(p, 'now')}<path d="${K.curve(c.map((q, i) => [X(i), Y(q)]))}" class="kx-l main"/><circle cx="${f(x0)}" cy="${f(Y(p))}" r="5" class="kx-dot"/>${E}</svg>`; }); }
  function raceFig() { fig('tx-race', (b, K) => {
    const s = data.series, n = s.c.length, k = Math.max(0, n - 253), c = s.c.slice(k), m = s.spy.slice(k), d = s.d.slice(k), c0 = c.find(fin), m0 = m.find(fin); if (!m0) return; const A = c.map(v => fin(v) ? (v / c0 - 1) * 100 : null), B = m.map(v => fin(v) ? (v / m0 - 1) * 100 : null), at = i => i == null ? c.length - 1 : i;
    K.figure(b, { title: 'Is it beating the market?', tip: 'What the price did over the past year, against the S&P 500 from the same day.', read: i => { const q = at(i); return [{ k: data.symbol, sw: 'v', v: pct(A[q]) }, { k: 'S&P 500', sw: 'g', v: pct(B[q]) }]; }, when: i => day(d[at(i)]), draw: (x, pick) => K.lines(x, { items: d.map(q => ({ l: md(q) })), series: [{ name: data.symbol, v: A, look: 'main' }, { name: 'S&P 500', v: B, look: 'grey' }], gap: true, axis: v => pct(v, 0), fmt: v => pct(v), H: 260, label: 'Price change over the past year against the S&P 500', pick }) }); }); }
  function retFig() { fig('tx-ret', (b, K) => {
    const R = data.relative || {}, ks = ['1M', '3M', '6M', 'YTD', '1Y'].filter(k => R[k] && fin(R[k].stock) && fin(R[k].spy)); if (!ks.length) return; const N = { '1M': '1 month', '3M': '3 months', '6M': '6 months', YTD: 'This year', '1Y': '1 year' }, at = i => R[ks[i == null ? ks.length - 1 : i]];
    K.figure(b, { title: 'Over each stretch', read: i => { const r = at(i); return [{ k: data.symbol, sw: 'v', v: pct(r.stock) }, { k: 'S&P 500', sw: 'g', v: pct(r.spy) }]; }, when: i => N[ks[i == null ? ks.length - 1 : i]], draw: (x, pick) => K.cols(x, { items: ks.map(k => ({ l: sm() ? k : N[k] })), series: [{ v: ks.map(k => R[k].stock), look: 'soft' }, { v: ks.map(k => R[k].spy), look: 'grey' }], mode: 'side', axis: v => pct(v, 0), top: i => pct(R[ks[i]].stock), H: 260, label: 'Price change by period against the S&P 500', pick }) }); }); }
  // Where a usual month would leave it: the last three months, then a fan that widens with the square root of time
  function coneFig() { fig('tx-cone', (b, K) => {
    const v = data.volatility || {}, t = data.trade || {}, p = data.price; if (!fin(v.hv20) || !fin(t.move_1m)) return; const word = { high: 'Wilder than usual for it', low: 'Calmer than usual for it', normal: 'Usual for it' }[v.regime] || '';
    K.figure(b, { title: 'How far could it move?', tip: 'From how much it swung over the last 20 days. If that keeps up, about 2 times in 3 it ends inside the shaded area.', read: () => [{ k: 'A usual day', v: '±' + money(v.atr), d: `${v.atr_pct.toFixed(1)}%` }, { k: 'A usual month', v: '±' + money(t.move_1m), d: `${(t.move_1m / p * 100).toFixed(1)}%` }, { k: 'Swings now', v: `${v.hv20.toFixed(0)}%`, d: word }], when: null, draw: box => {
      const c = data.series.c.slice(-63), W = Math.round(box.clientWidth), H = 260, R = sm() ? 62 : 74, F = 21, hv = v.hv20 / 100, up = k => p * (1 + hv * Math.sqrt(k / 252)), dn = k => p * (1 - hv * Math.sqrt(k / 252)), lo = Math.min(...c, dn(F)), hi = Math.max(...c, up(F)), pad = (hi - lo) * 0.08, X = i => i / (c.length - 1 + F) * (W - R), Y = q => 12 + (hi + pad - q) / (hi - lo + 2 * pad) * (H - 42), f = q => q.toFixed(1), n = c.length - 1, ks = Array.from({ length: F * 2 + 1 }, (_, i) => i / 2), D = data.series.d.slice(-63);
      const top = ks.map(k => `${f(X(n + k))},${f(Y(up(k)))}`).join('L'), bot = ks.slice().reverse().map(k => `${f(X(n + k))},${f(Y(dn(k)))}`).join('L'), end = (q, cls, w) => `<text x="${W - R + 8}" y="${f(Y(q) + 4)}" class="kx-end ${cls}"><tspan class="v">${money(q)}</tspan></text>`;
      box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="If it keeps swinging as it has, a usual month ends between ${money(dn(F))} and ${money(up(F))}"><path d="M${top}L${bot}Z" class="tx-fan"/><path d="M${top}" class="tx-fl"/><path d="M${bot}" class="tx-fl"/><line x1="${f(X(n))}" x2="${f(X(n + F))}" y1="${f(Y(p))}" y2="${f(Y(p))}" class="tx-mid"/><path d="${K.curve(c.map((q, i) => [X(i), Y(q)]))}" class="kx-l main"/><circle cx="${f(X(n))}" cy="${f(Y(p))}" r="5" class="kx-dot"/>${end(up(F), '')}${end(p, 'main')}${end(dn(F), '')}<text x="0" y="${H - 7}" class="kx-x" style="text-anchor:start">${md(D[0])}</text><text x="${f(X(n))}" y="${H - 7}" class="kx-x cur">Now</text><text x="${f(X(n + F))}" y="${H - 7}" class="kx-x" style="text-anchor:end">In a month</text></svg>`; } }); }); }
  function ddFig() { fig('tx-dd', (b, K) => {
    const v = data.recent.dd.map(x => fin(x) ? Math.min(0, x) : null), d = data.recent.d, n = v.length - 1, at = i => i == null ? n : i, w = v.reduce((a, x, i) => fin(x) && x < v[a] ? i : a, v.findIndex(fin)); if (w < 0) return;
    K.figure(b, { title: 'How far below its high?', tip: 'Each day’s close against the highest close of the year before it.', read: i => [{ k: i == null ? 'Now' : 'That day', sw: 'v', v: pct(v[at(i)]) }, { k: 'Worst of the past year', v: pct(v[w]), d: `on ${day(d[w])}` }], when: i => day(d[at(i)]), draw: (x, pick) => K.lines(x, { items: d.map(q => ({ l: md(q) })), series: [{ name: 'Now', v, look: 'main' }], axis: q => pct(q, 0), fmt: q => pct(q), H: 260, hi: 0, label: 'Distance below the highest close of the past year', pick }) }); }); }

  // ── Every signal ─────────────────────────────────────────────────────────
  const NAMES = { vs_sma20: 'Against its 20-day average', vs_sma50: 'Against its 50-day average', vs_sma200: 'Against its 200-day average', ma_cross: '50-day against 200-day', slope200: 'Slope of the 200-day average', stack: 'Order of the averages', adx: 'Trend strength (ADX)', cloud: 'Ichimoku cloud', structure: 'Highs and lows', range52: 'Place in its 52-week range', rsi: 'RSI', macd: 'MACD', stoch: 'Stochastic', cci: 'CCI', willr: 'Williams %R', roc3m: '3-month return', bb: 'Bollinger %B', updown: 'Up-day against down-day volume', obv: 'On-balance volume', cmf: 'Chaikin money flow', mfi: 'Money flow index', lastvol: 'Volume today', rs: 'Against the S&P 500' };
  // What each one is, and what counts for and against the stock: the same limits tech_analysis.py scores by
  const EXPLAIN = {
    vs_sma20: ['Today’s price against its average over the last month.', 'Above it', 'Below it'],
    vs_sma50: ['Today’s price against its average over the last 10 weeks.', 'Above it', 'Below it'],
    vs_sma200: ['Today’s price against its average over about 10 months: the line long-term investors watch most.', 'Above it', 'Below it'],
    ma_cross: ['Has the price of late been higher than its long-term average?', 'Golden: the 50-day average is above the 200-day', 'Death: it is below'],
    slope200: ['Which way the long-term average is heading.', 'Rising more than 0.5% in 20 days', 'Falling more than 0.5%'],
    stack: ['Do the short, medium and long averages all point the same way?', 'All rising', 'All falling'],
    adx: ['How strong the trend is, up or down. Under 20 means there is hardly any trend.', '20 or more with buyers ahead', '20 or more with sellers ahead'],
    cloud: ['A zone drawn from past highs and lows that often acts as a floor or a ceiling. Inside it is undecided.', 'Price above the cloud', 'Price below the cloud'],
    structure: ['Is each peak and each dip higher or lower than the one before?', 'Uptrend: both are higher', 'Downtrend: both are lower'],
    range52: ['Where the price sits between its lowest (0%) and highest (100%) of the past year.', '80% or more', '20% or less'],
    rsi: ['Has it moved too far, too fast? It scores the last 14 days from 0 to 100.', '55 to 70: buyers lead. Under 30: a bounce is more likely', '30 to 45: sellers lead. Over 70: a pullback is more likely'],
    macd: ['Is the move gaining or losing speed? It compares a fast average with a slow one.', 'Above 0: turning up', 'Below 0: turning down'],
    stoch: ['Where it closed in its range of the last 14 days: 0 is the bottom, 100 the top.', 'Rising, unless it is over 80 already', 'Falling, unless it is under 20 already'],
    cci: ['How far the price is from its usual level. Between −100 and 100 is normal.', '100 to 200: strong push up. Under −200: a bounce is more likely', '−200 to −100: strong push down. Over 200: a pullback is more likely'],
    willr: ['Where it closed in its range of the last 14 days: 0 is the top, −100 the bottom. It looks for extremes.', 'Under −90: a bounce is more likely', 'Over −10: a pullback is more likely'],
    roc3m: ['What it returned over the last 3 months.', 'Up more than 5%', 'Down more than 5%'],
    bb: ['Where the price sits in its usual range: 0 is the bottom edge, 1 the top.', 'Under 0: unusually low, a bounce is more likely', 'Over 1: unusually high, a pullback is more likely'],
    updown: ['Shares traded on days it rose against days it fell, over 50 days.', 'Over 1.2x: more buying', 'Under 0.8x: more selling'],
    obv: ['A running total: shares traded are added on up days and taken off on down days.', 'Rising: buyers are behind the move', 'Falling: sellers are behind the move'],
    cmf: ['Does it close near the day’s high or its low when trading is heavy?', 'Over 0.05: near the high, so buyers lead', 'Under −0.05: near the low, so sellers lead'],
    mfi: ['RSI that gives busy days more weight, from 0 to 100.', '60 to 80: money coming in. Under 20: a bounce is more likely', '20 to 40: money going out. Over 80: a pullback is more likely'],
    lastvol: ['Shares traded today against a usual day. A move counts for more when trading is heavy.', '1.5x or more on an up day', '1.5x or more on a down day'],
    rs: ['How it did against the S&P 500 over the last 3 to 6 months.', 'Ahead by more than 2 points', 'Behind by more than 2 points'],
    div_rsi: ['The price and its momentum (RSI) disagree, which can warn of a turn.', 'Bullish: a new low, but with less force', 'Bearish: a new high, but with less force'],
    div_macd: ['The price and its speed (MACD) disagree, which can warn of a turn.', 'Bullish: a new low, but with less force', 'Bearish: a new high, but with less force'],
  };
  function signalSec() {
    const S = data.signals || []; if (!S.length) return ''; const c = v => S.filter(s => s.verdict === v).length, b = c('bullish'), r = c('bearish'), n = c('neutral'), G = [['trend', 'Trend'], ['momentum', 'Momentum'], ['volume', 'Volume'], ['pattern', 'Patterns'], ['volatility', 'Swings'], ['relative', 'Against the market']];
    const explain = s => { const [what, good, bad] = EXPLAIN[s.key] || [s.detail]; return what ? ` data-tip="${esc(what)}"${good ? ` data-good="${esc(good)}" data-bad="${esc(bad)}"` : ''} tabindex="0"` : ''; };   // a candle pattern explains itself
    const row = s => `<div class="tx-sg"${explain(s)}><b>${esc(NAMES[s.key] || s.name)}</b><strong class="${s.verdict === 'bullish' ? 'up' : s.verdict === 'bearish' ? 'dn' : ''}">${esc(String(s.value).replace(/^-/, '−').replace(/^[−+]0\.0%$/, '0.0%'))}</strong></div>`, block = ([k, t]) => { const l = S.filter(s => s.cat === k); return l.length ? `<div class="tx-gr"><h3>${t}</h3>${l.map(row).join('')}</div>` : ''; };
    return `<section class="tx-sec">${head('Every signal', b > r + 2 ? 'Mostly bullish' : r > b + 2 ? 'Mostly bearish' : 'Mixed', b > r + 2 ? 'good' : r > b + 2 ? 'bad' : 'ok', `<span class="sk-dotted" tabindex="0" data-tip="In our tests, single signals like these said little about what came next. Only the technical rating is tested and kept.">Daily, to ${md(data.as_of)}</span>`)}<div class="tx-tl"><i class="up" style="flex:${b}"></i><i style="flex:${n}"></i><i class="dn" style="flex:${r}"></i></div><div class="tx-tk"><span class="up">${b} bullish</span><span>${n} neutral</span><span class="dn">${r} bearish</span></div>
      <div class="tx-gs"><div>${[G[0], G[3], G[4]].map(block).join('')}</div><div>${[G[1], G[2], G[5]].map(block).join('')}</div></div></section>`;
  }

  window.KeynTech = { mount, unmount, redraw, intro: codeRain };

  // ── Ambient digit rain behind the page ───────────────────────────────────
  // Starts a few seconds after Technicals opens, across the whole width and behind
  // everything on the page, faint enough to read over: each column is a lane that
  // sends a new strand down after the previous one, every strand at the same
  // constant speed, digits flickering, leaving through the bottom edge. Every lane
  // runs for the first `full` ms, then each stops at its own random moment over the
  // next `fade` ms, so fewer and fewer columns fall until none do; the canvas goes
  // once the last strand has left.
  const RAIN = { delay: 4000, v: 0.1, cw: 16, lh: 17, flip: 140, ramp: 6000, full: 10000, fade: 20000, share: 0.5, dim: [0.1, 0.2] };   // share: of the columns used. dim: how faint, from and to
  let rain = null;
  function stopRain() {
    if (!rain) return;
    clearTimeout(rain.timer);
    cancelAnimationFrame(rain.raf);
    removeEventListener('resize', rain.onResize);
    if (rain.cv) rain.cv.remove();
    rain = null;
  }
  function codeRain() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    stopRain();
    const R = rain = { cv: null, ctx: null, lanes: [], raf: 0, timer: 0, t0: 0, W: 0, H: 0, onResize: null };
    const digit = () => (Math.random() * 10) | 0;
    const now = () => performance.now() - R.t0;
    function layout() {
      if (rain !== R) return;
      const W = innerWidth, H = innerHeight, t = now();
      R.W = W; R.H = H; R.lanes = [];
      for (let x = 4; x + RAIN.cw <= W; x += RAIN.cw) {
        if (Math.random() > RAIN.share) continue;
        R.lanes.push({ x: x + RAIN.cw / 2, drops: [], next: t + Math.random() * RAIN.ramp, stop: RAIN.full + Math.random() * RAIN.fade });
      }
      if (R.lanes.length && !R.started) { R.started = true; R.lanes[(Math.random() * R.lanes.length) | 0].next = t; }
      if (!R.lanes.length) return;
      if (!R.cv) {
        R.cv = document.createElement('canvas');
        R.cv.className = 'tx-rain';
        R.cv.setAttribute('aria-hidden', 'true');
        document.body.appendChild(R.cv);
        R.ctx = R.cv.getContext('2d');
      }
      const DPR = Math.min(2, window.devicePixelRatio || 1);
      R.cv.width = W * DPR; R.cv.height = H * DPR;
      R.ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (!R.raf) R.raf = requestAnimationFrame(frame);
    }
    function frame() {
      if (rain !== R || !R.cv) return;
      const t = now(), { W, H, ctx } = R, LH = RAIN.lh;
      ctx.clearRect(0, 0, W, H);
      ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      if (R.lanes.every(L => t >= L.stop && !L.drops.length)) { stopRain(); return; }   // wound down
      R.lanes.forEach(L => {
        if (L.next < t - 1000) L.next = t;          // tab was hidden: don't spawn a backlog
        if (t >= L.next && L.next < L.stop) {
          const len = 4 + ((Math.random() * 11) | 0), gap = 60 + Math.random() * 520;
          L.drops.push({ born: L.next, len, ch: Array.from({ length: len }, digit), a: RAIN.dim[0] + Math.random() * (RAIN.dim[1] - RAIN.dim[0]), flip: t });
          L.next += (len * LH + gap) / RAIN.v;      // next strand follows this one's tail
        }
        L.drops = L.drops.filter(d => d.born + (H + d.len * LH) / RAIN.v > t);
        L.drops.forEach(d => {
          const head = RAIN.v * (t - d.born);       // constant speed from elapsed time
          if (t - d.flip >= RAIN.flip) {
            d.flip = t;
            for (let k = 0; k < d.len; k++) if (Math.random() < 0.3) d.ch[k] = digit();
          }
          ctx.fillStyle = `rgba(183,148,255,${d.a})`;
          for (let k = 0; k < d.len; k++) {
            const y = head - (k + 1) * LH;
            if (y > -LH && y < H) ctx.fillText(d.ch[k], L.x, y);
          }
        });
      });
      R.raf = requestAnimationFrame(frame);
    }
    R.onResize = () => { if (R.t0) layout(); };
    addEventListener('resize', R.onResize);
    R.timer = setTimeout(() => { R.t0 = performance.now(); layout(); }, RAIN.delay);
  }
})();
