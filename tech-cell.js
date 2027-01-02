/* One chart of the Technicals page with everything it needs: its stock, range and candle size, the candles themselves, a live
   price that keeps the last one moving, the earnings marks and the stocks it is compared with. The page (technicals.js) makes one,
   or up to four side by side in the full view, and says what they show:
     const c = KeynCell.create({ sym, range, iv, money(c, v), few(c), vs(), ready(c), fail(c, e), shown(c), quote(c), moved(c), report(c), hover(c, i, v), drawn(c) });
     c.el                              the element, for the page to place
     c.open(sym) ('': an empty chart), c.set({ range, iv }), c.show(), c.frame(quick), c.message(html), c.compare(), c.destroy()
     c.sym, c.range, c.iv (null: the range's own), c.data, c.src, c.live, c.chart, c.hover, c.next    what is on show now
   Data: /api/stock/<sym>/technicals (daily candles and readings), /technicals/bars (every other candle size), /live, /profile. */
(() => {
  'use strict';
  const C = window.KeynChart, M = window.KeynMath, { fin } = M, esc = C.esc;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const day = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  const getJSON = (url, o) => KeynDesk.getJSON(url, o), path = s => `/api/stock/${encodeURIComponent(s)}`;

  // ── Ranges and candle sizes ──────────────────────────────────────────────
  // Daily candles come with the readings, every other size from /technicals/bars. FIT: the ranges each size can show (Yahoo keeps
  // 1-min bars ~30 days, 5 to 30-min ~60, hourly ~2 years). AUTO: each range's own size until one is picked; a pick sticks wherever it fits.
  const RANGES = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL'], BARS = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '5Y': 1260 };
  const IVS = [['1m', '1 min'], ['5m', '5 min'], ['15m', '15 min'], ['30m', '30 min'], ['1h', '1 hour'], ['4h', '4 hour'], ['1d', '1 day'], ['1wk', '1 week'], ['1mo', '1 month']], IV_NAME = Object.fromEntries(IVS);
  const FIT = { '1m': ['1D', '5D'], '5m': ['1D', '5D'], '15m': ['1D', '5D', '1M'], '30m': ['1D', '5D', '1M'], '1h': ['5D', '1M', '3M', '6M'], '4h': ['1M', '3M', '6M', 'YTD', '1Y'], '1d': ['1M', '3M', '6M', 'YTD', '1Y', '5Y'], '1wk': ['6M', 'YTD', '1Y', '5Y', 'ALL'], '1mo': ['1Y', '5Y', 'ALL'] };
  const AUTO = { '1D': '5m', '5D': '15m', '1M': '1h', '3M': '1d', '6M': '1d', 'YTD': '1d', '1Y': '1d', '5Y': '1wk', 'ALL': '1mo' };
  const daily = s => /^[A-Z]{4}X$/.test(s || '');   // a mutual fund has one price a day: no candle shorter than that, and no day or week of them to draw
  const UNIT = { '1d': 'day', '1wk': 'week', '1mo': 'month' }, STEP = { '1d': 1, '1wk': 7, '1mo': 30 };   // STEP: days in a candle, nothing under a day
  const picked = (r, iv) => !!iv && FIT[iv].includes(r), sizeOf = (r, iv) => picked(r, iv) ? iv : AUTO[r];
  const nearest = (iv, range) => FIT[iv].slice().sort((a, b) => Math.abs(RANGES.indexOf(a) - RANGES.indexOf(range)) - Math.abs(RANGES.indexOf(b) - RANGES.indexOf(range)))[0];

  // ── Candles ──────────────────────────────────────────────────────────────
  // The daily candles and readings, asked for once however many charts want them
  const kept = {};
  function readings(sym) {
    return kept[sym] || (kept[sym] = fetch(`${path(sym)}/technicals`).then(r => { if (!r.ok) { const e = new Error(r.status); e.status = r.status; throw e; } return r.json(); })
      .catch(e => { delete kept[sym]; throw e; }));
  }
  const barsURL = (sym, r, iv) => `${path(sym)}/technicals/bars?range=${r}${picked(r, iv) ? '&interval=' + iv : ''}&warm=1`;
  // the nearest two prices each way where it turned before
  // Two prices on each side where it turned before: those it turned at most often within 25%, or the nearest when none is that close.
  // The lines on the chart, the guide and the page under it all go by this order
  function swings(data) {
    const p = data.price, off = x => Math.abs(x.price / p - 1), two = (a, side) => { const l = (a || []).filter(x => x.kind === 'swing' && x.price > 0), near = l.filter(x => off(x) < 0.25).sort((x, y) => (y.touches || 0) - (x.touches || 0) || off(x) - off(y)); return (near.length ? near : l.slice(0, 1)).slice(0, 2).map(x => ({ ...x, side })); };
    return [...two(data.levels.resistances, 'res'), ...two(data.levels.supports, 'sup')];
  }
  function fromDays(data, key) {
    const s = data.series, D = s.d, tol = Math.max((data.volatility.atr_pct || 1) * 0.6, 0.8) / 100;
    const turn = (() => { const out = [], n = s.c.length; for (let i = Math.max(5, n - 252); i < n - 4; i++) { const w = (a, f) => f(...a.slice(i - 5, i + 6)); if (s.h[i] === w(s.h, Math.max)) out.push([i, s.h[i]]); if (s.l[i] === w(s.l, Math.min)) out.push([i, s.l[i]]); } return out; })();
    const q = { key, iv: '1d', unit: 'day', step: 1, s, T: D.map(d => Date.parse(d + 'T00:00:00Z')), at: D.map(d => { const x = new Date(d + 'T12:00:00Z'); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), wd: x.getUTCDay() }; }), date: i => day(q.s.d[i]), when: i => q.s.d[i] ? day(q.s.d[i], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '',
      levels: swings(data), pivots: data.levels.pivots, cross: data.crosses || [], turns: p => turn.filter(x => Math.abs(x[1] / p - 1) <= tol).map(x => x[0]), got: Date.now() };
    return q;
  }
  function fromBars(j, key, state) {
    const o = { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }; let f; try { f = new Intl.DateTimeFormat('en-US', { timeZone: j.tz, ...o }); } catch (e) { f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o }); }
    const iv = j.interval, intra = !UNIT[iv], at = j.t.map(t => { const p = {}; f.formatToParts(new Date(t * 1000)).forEach(x => { p[x.type] = x.value; }); return { y: +p.year, m: MON.indexOf(p.month), d: +p.day, wd: WD.indexOf(p.weekday), hm: intra ? `${p.hour}:${p.minute} ${p.dayPeriod}` : null }; });
    const when = i => { const p = at[i]; return !p ? '' : iv === '1mo' ? `${MON[p.m]} ${p.y}` : iv === '1wk' ? `Week of ${MON[p.m]} ${p.d}, ${p.y}` : `${WD[p.wd]}, ${MON[p.m]} ${p.d}, ${p.hm}`; };
    return { key, iv, unit: UNIT[iv] || 'candle', step: STEP[iv] || 0, s: j, T: j.t.map(t => t * 1000), at, when, date: when, from: j.from || 0, bars: true, got: Date.now(), state };
  }

  // ── The live price ───────────────────────────────────────────────────────
  // One quote every 20 seconds while the market is open, seldom when it is closed, none while the page is out of view, and
  // further and further apart while they fail. The quote moves the last candle; candles under a day are also fetched again
  // now and then, since a quote knows nothing of the highs, lows and volume in between.
  const PACE = { REGULAR: 20, PRE: 60, POST: 60 }, MINUTES = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 };
  const dayIn = (t, tz) => { const f = z => new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t * 1000)); try { return f(tz || 'America/New_York'); } catch (e) { return f('America/New_York'); } };
  const iso = p => `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  // The last candle brought up to the latest quote. true when it changed. The studies sent along with the candles end at
  // the old price, so they are let go and the chart works them out itself
  function freshen(q, live) {
    if (!live || !fin(live.time) || !q || q.error) return false; const n = q.s.c.length, long = UNIT[q.iv]; let next = 0, on = '';
    if (long) { on = dayIn(live.time, live.tz); next = M.placeDay(q.s.d ? q.s.d[n - 1] : iso(q.at[n - 1]), on, q.iv); if (next == null) return false; }
    else if (live.time * 1000 < q.T[n - 1] || live.time * 1000 >= q.T[n - 1] + MINUTES[q.iv] * 6e4) return false;
    const s = q.mine ? q.s : { ...Object.fromEntries(['d', 'o', 'h', 'l', 'c', 'v', 'vwap'].filter(k => q.s[k]).map(k => [k, q.s[k].slice()])), base: q.s.base };
    if (!M.live(s, live, q.iv === '1d' ? 'day' : long ? 'long' : 'part', next)) return false;
    if (next) { const x = new Date(on + 'T12:00:00Z'); if (!q.mine) { q.T = q.T.slice(); q.at = q.at.slice(); } q.T.push(Date.parse(on + 'T00:00:00Z')); q.at.push({ y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), wd: x.getUTCDay() }); q.days = null; if (s.d) s.d.push(on); if (s.vwap) s.vwap.push(null); }
    q.s = s; q.mine = true; return true;
  }
  const daysOf = q => q.days || (q.days = q.at.map(p => Date.UTC(p.y, p.m, p.d)));

  // ── Earnings reports ─────────────────────────────────────────────────────
  const reports = {};
  function reported(sym) {
    if (/^\^|[=]|-USD$/.test(sym)) return Promise.resolve(null);
    return reports[sym] || (reports[sym] = getJSON(`${path(sym)}/profile`, { ms: 20000 }).then(p => {
      const e = p && p.earnings || {}; return { past: (e.past || e.history || []).filter(x => fin(x.reported) && fin(x.actual)), next: fin(e.next_date) && e.next_date * 1000 > Date.now() - 864e5 ? e.next_date : null, sure: e.next_is_estimate === false, cur: e.currency };
    }).catch(() => { delete reports[sym]; return null; }));   // the chart does without
  }

  // ── The stocks to compare with ───────────────────────────────────────────
  // Their candles on the same range and size, shared by the charts. They are brought up to date about once a minute while the
  // market is open: small candles by fetching them again, the rest with a quote
  const others = {};
  function other(sym, r, iv) {
    const size = sizeOf(r, iv), id = size === '1d' ? `${sym}:1d` : `${sym}:${r}:${picked(r, iv) ? iv : 'auto'}`; if (others[id]) return others[id];
    const w = others[id] = { q: null, busy: null }, get = () => size === '1d' ? readings(sym).then(d => fromDays(d, id)) : getJSON(barsURL(sym, r, iv)).then(j => fromBars(j, id));
    w.load = () => w.busy || (w.busy = get().then(q => { w.q = q; }).finally(() => { w.busy = null; }));
    w.refresh = () => {
      if (!w.q || w.busy || Date.now() - w.q.got < (size in MINUTES && MINUTES[size] >= 60 ? 300000 : 60000)) return null; w.q.got = Date.now();
      return size in MINUTES ? w.load() : (w.busy = getJSON(`${path(sym)}/live`).then(x => { freshen(w.q, x); }).finally(() => { w.busy = null; }));
    };
    return w;
  }

  function create(o) {
    const el = document.createElement('section'), ext = {}, days = {}; el.className = 'tc';
    el.innerHTML = '<header class="tc-h"><b></b><span></span><strong></strong><em></em></header><div class="tc-c"></div><div class="tx-msg" role="status" hidden></div><button type="button" class="tx-db tc-add">Add a stock</button>';
    const $ = q => el.querySelector(q), note = $('.tx-msg'), NONE = { blank: true, error: true };
    let req = 0, beat = 0, fails = 0, turn = 0, dead = false;
    const me = { el, sym: '', range: o.range, iv: o.iv || null, data: null, src: null, live: null, chart: null, hover: null, next: null };
    const size = () => sizeOf(me.range, me.iv), extKey = () => `${me.sym}:${me.range}:${picked(me.range, me.iv) ? me.iv : 'auto'}`;

    let lent;   // the candle size a mutual fund could not use, for the next stock
    function fit() {
      if (!daily(me.sym)) { if (lent !== undefined) { me.iv = lent; lent = undefined; } return; }
      if (['1D', '5D'].includes(me.range)) me.range = '1M';
      if (!UNIT[me.iv] && (me.iv || me.range === '1M')) { lent = me.iv; me.iv = '1d'; }
    }
    // Another stock: its candles first, then what is drawn on and beside them
    function open(sym) {
      const id = ++req; clearTimeout(beat); fails = 0; Object.assign(me, { sym, data: null, src: null, live: null, hover: null, next: null }); fit(); message(''); head(); el.classList.toggle('blank', !sym);
      if (!sym) return blank(); if (me.chart) me.chart.source(null); load(); pulse();
      reported(sym).then(r => { if (id !== req || dead) return; me.next = r && r.next ? `${r.sure ? '' : 'around '}${day(dayIn(r.next), { month: 'short', day: 'numeric' })}` : null; me.report = r; o.report(me); if (me.src && !me.src.error && me.chart) { dress(); me.chart.tick(); } });
      readings(sym).then(d => {
        if (id !== req || dead) return; me.data = d; if (me.chart) me.chart.destroy(); o.ready(me);
        me.chart = C.create($('.tc-c'), { sym, money: v => o.money(me, v), ivName: k => IV_NAME[k], onHover: (i, v) => { me.hover = i; o.hover(me, i, v); }, onDraw: a => o.drawn(me, a), onAlert: v => o.alert(me, v), onUnalert: a => o.unalert(me, a) }); o.made(me); show();
      }, e => { if (id === req && !dead) o.fail(me, e); });
    }
    // Nothing to show yet: the tools and the paper, waiting for a stock
    function blank() {
      o.ready(me); if (me.chart) me.chart.destroy(); me.src = NONE;
      me.chart = C.create($('.tc-c'), { sym: '', money: v => o.money(me, v), onAlert() {}, onUnalert() {} }); $('.txc-rail').inert = true; me.chart.source(NONE); o.shown(me);
    }
    function message(html) { note.hidden = !html; note.innerHTML = html || ''; }
    // The line over the chart, seen when there are more than one
    function head() {
      const q = me.live, has = q && fin(q.price), p = has ? q.changePct : null; $('.tc-h b').textContent = me.sym.replace(/^\^/, ''); $('.tc-h span').textContent = `${me.range}, ${IV_NAME[me.src && !me.src.error ? me.src.iv : size()]}`;
      $('.tc-h strong').textContent = has ? o.money(me, q.price) : ''; const e = $('.tc-h em'); e.className = !fin(p) || Math.abs(p) < 0.005 ? '' : p > 0 ? 'up' : 'dn'; e.textContent = fin(p) ? C.pct(p, 2) : '';
    }

    function load() {
      if (!me.sym) return;
      const sym = me.sym, key = extKey(); if (size() === '1d' || ext[key]) return; ext[key] = { loading: true };
      getJSON(barsURL(sym, me.range, me.iv), { ms: 25000 }).then(j => { ext[key] = fromBars(j, key, me.live && me.live.state); }, () => { ext[key] = { error: true }; }).then(() => { if (!dead && me.data && me.sym === sym && extKey() === key) show(); });
    }
    // The candles of the range on show: null while they load
    function source() {
      const range = me.range; if (size() === '1d') { const q = days[me.sym] || (days[me.sym] = fromDays(me.data, me.sym + ':1d')), D = q.s.d, n = D.length; q.from = Math.max(0, n - (range === 'YTD' ? Math.max(10, D.filter(x => x.startsWith(D[n - 1].slice(0, 4))).length) : BARS[range] || 252)); return q; }
      const e = ext[extKey()]; if (!e || e.loading) return null;
      if (e.bars && !e.levels) {   // the daily readings, placed on these candles
        e.levels = swings(me.data); e.pivots = me.data.levels.pivots; e.turns = () => [];
        const a = M.sma(e.s.c, 50), b = M.sma(e.s.c, 200); e.cross = []; for (let i = 1; i < a.length; i++) if (fin(b[i - 1]) && a[i] > b[i] !== a[i - 1] > b[i - 1]) e.cross.push({ i, kind: a[i] > b[i] ? 'golden' : 'death' });   // of the lines on show, not the daily ones
      }
      return e;
    }
    function show() {
      load(); if (!me.data) return; me.src = source(); me.hover = null; o.hover(me, null); if (!me.chart) return;
      freshen(me.src, me.live); dress(); compare(); me.chart.source(me.src); me.chart.tick(); o.shown(me); frame(); head();
    }
    // the part of the chart in view: the range, or as many candles as the page asks for (the lesson about candles looks at a few from close up)
    function frame(quick) { const q = me.src; if (!q || q.error || !me.chart) return; const n = q.s.c.length, few = o.few(me); me.chart.window(few ? Math.max(0, n - few) : q.from, n - 1, quick); }

    async function pulse() {
      clearTimeout(beat); if (dead || document.hidden || !me.sym) return; const id = req, mine = ++turn; let next;
      try {
        const q = await getJSON(`${path(me.sym)}/live`); if (dead || id !== req || mine !== turn) return;
        if (!q || !fin(q.price)) throw new Error('no price'); me.live = q; fails = 0; next = PACE[q.state] || 300; head(); o.quote(me); follow(); keepUp();
      } catch (e) {
        if (dead || id !== req || mine !== turn) return; next = Math.min(300, 20 * 2 ** fails++); if (me.live && fails >= 3 && !me.live.late) { me.live = { ...me.live, late: true }; o.quote(me); }
      }
      beat = setTimeout(pulse, next * 1000 * (0.9 + Math.random() * 0.2));
    }
    // A quote came in: move the last candle, or swap in candles that were fetched again. The view stays where it was put
    function follow() {
      const { data, chart } = me; if (!data || !chart || chart.busy()) return; if (me.src && me.src.error) { delete ext[extKey()]; return show(); }
      const q = source(); if (!q || q.error) return; const home = chart.atHome(), n = me.src ? me.src.s.c.length : 0, swap = q !== me.src; me.src = q; const moved = freshen(q, me.live);
      if (!moved && !swap) { again(); return; }
      dress(); compare(); if (swap) { me.hover = null; chart.source(q, true); } chart.tick(); if (home && q.s.c.length !== n) { source(); frame(true); } o.moved(me); again();
    }
    function again() {
      const key = extKey(), q = ext[key], sym = me.sym, live = me.live; if (!live || !q || !q.bars || UNIT[q.iv] || q.asking) return;
      const every = MINUTES[q.iv] >= 60 ? 300000 : 60000, ended = q.state === 'REGULAR' && live.state !== 'REGULAR'; if (!ended && (live.state !== 'REGULAR' || Date.now() - q.got < every)) return;
      q.asking = true; q.got = Date.now();
      getJSON(barsURL(sym, me.range, me.iv)).then(j => { ext[key] = fromBars(j, key, me.live && me.live.state); if (!dead && me.sym === sym && extKey() === key) follow(); }, () => { q.asking = false; });   // on a failure the candles on show stay, and the next round asks again
    }

    // Each report on the candle it came out on: by the day for daily candles, by the clock for the rest
    function dress() {
      const src = me.src, r = me.report; if (!src || src.error) return; const T = src.T, L = T.length - 1; if (!r) { src.events = null; return; }
      const c = window.KEYN && KEYN.currency ? KEYN.currency(r.cur) : null, eps = v => { const t = Math.abs(v).toFixed(2); return (v < 0 ? '−' : '') + (c ? c.sign + t : '$' + t); };
      src.events = r.past.map(x => {
        let i; if (src.s.d) { const d = dayIn(x.reported); i = src.s.d.findIndex(q => q >= d); } else { const t = x.reported * 1000; if (t < T[0] || t > T[L] + 45 * 864e5) return null; let lo = 0, hi = L; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (T[m] <= t) lo = m; else hi = m - 1; } i = lo; }
        if (i < 0 || (i === 0 && src.s.d && dayIn(x.reported) < src.s.d[0])) return null; const has = fin(x.estimate), gap = has ? x.actual - x.estimate : 0;
        return { i, tone: !has || Math.abs(gap) < 0.005 ? '' : gap > 0 ? 'up' : 'dn', say: `${String(x.quarter || '').replace(/^(\d)Q/, 'Q$1 ')} earnings ${eps(x.actual)} a share${has ? `, ${eps(x.estimate)} expected` : ''}` };
      }).filter(Boolean);
    }

    // The compared stocks laid on these candles: each candle gets their price at the same moment. One still loading joins when it arrives
    function compare() {
      const q = me.src; if (!q || q.error) return; const sym = me.sym, r = me.range, iv = me.iv;
      q.vs = o.vs().filter(x => x.s !== sym).map(x => {
        const w = other(x.s, r, iv); if (!w.q) { if (!w.sad) w.load().catch(() => { w.sad = true; setTimeout(() => { w.sad = false; }, 60000); }).then(() => { if (!dead && me.src === q && w.q) { compare(); me.chart.tick(); } o.compared(me); }); return { ...x, wait: !w.sad, sad: !!w.sad }; }
        return { ...x, v: M.align(q.step ? daysOf(q) : q.T, w.q.step ? daysOf(w.q) : w.q.T, w.q.s.c) };
      });
    }
    function keepUp() {
      if (!me.live || me.live.state !== 'REGULAR') return;
      o.vs().filter(x => x.s !== me.sym).forEach(x => { const p = other(x.s, me.range, me.iv).refresh(); if (p) p.then(() => { if (!dead && me.src && me.chart && !me.chart.busy()) { compare(); me.chart.tick(); } }, () => { /* the next round asks again */ }); });
    }

    const awake = () => { if (!document.hidden) pulse(); }; document.addEventListener('visibilitychange', awake);
    return Object.assign(me, {
      open, show, frame, message, size, head, compare() { if (me.src && me.chart) { compare(); me.chart.tick(); } },
      set(x) { if (x.iv) lent = undefined; Object.assign(me, x); fit(); show(); head(); },
      // where the pointer is, in a form a chart with another candle size can find: the moment, and the day it falls on
      spot(i, v) { const q = me.src; return i == null || !q || q.error ? null : { t: q.T[i], day: daysOf(q)[i], step: q.step, v }; },
      destroy() { dead = true; req++; clearTimeout(beat); document.removeEventListener('visibilitychange', awake); if (me.chart) me.chart.destroy(); me.chart = null; el.remove(); },
    });
  }
  window.KeynCell = { create, swings, day, daily, sizeOf, nearest, daysOf, RANGES, IVS, IV_NAME, FIT, esc };
})();
