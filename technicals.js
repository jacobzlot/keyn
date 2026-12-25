/* Technicals mode for the stock page (stock.html).
   Laid out the way a desk technical analyst reads a stock: a clean chart, a one-line summary
   (rating, trend, momentum, relative strength, levels, volatility), then one card per question.
   Each card shows its essentials; "Show details" (or Full detail for all) adds the supporting studies.
   Data: /api/stock/<sym>/technicals. stock.js drives it: KeynTech.mount / setRange / redraw / unmount. */
(() => {
  'use strict';

  const NA = '–';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tipAttr = t => t ? ` data-tip="${esc(t)}" tabindex="0"` : '';
  const fin = v => v != null && isFinite(v);
  const sgn = (v, dp = 1, suf = '%') => !fin(v) ? NA : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dp) + suf;
  const f1 = v => fin(v) ? v.toFixed(1) : NA;
  const f2 = v => fin(v) ? v.toFixed(2) : NA;
  const dir = v => !fin(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'dn';
  const VCLS = { bullish: 'up', bearish: 'dn', neutral: '' };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const day = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) =>
    new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  function bigNum(v) {
    if (!fin(v)) return NA;
    const a = Math.abs(v), s = v < 0 ? '−' : '';
    return s + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : String(Math.round(a)));
  }
  const CHEV = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';

  // Colours on the dark page. Up/down match the Keyn rating meter; studies are distinct on black.
  const COL = {
    up: '#3dbb6a', dn: '#f0705f', sma20: '#60a5fa', sma50: '#f5b546', sma200: '#c084fc', band: '#94a3b8',
    text: '#f2f4f7', muted: '#98a2b3', faint: '#667085', grid: 'rgba(255,255,255,0.06)', line: '#c7cbd3',
    accent: '#b794ff', spy: '#98a2b3', bg: '#0b0d11', vwap: '#22d3ee',
  };

  // Chart studies. Defaults are what a desk analyst keeps on: 50/200-day, levels, volume, RSI, MACD.
  const STUDIES = [
    ['sma20', 'chart', 'MA 20', COL.sma20, 'Average of the last 20 candles: 20 days on a daily chart. Short-term trend.'],
    ['sma50', 'chart', 'MA 50', COL.sma50, 'Average of the last 50 candles. Medium-term trend.'],
    ['sma200', 'chart', 'MA 200', COL.sma200, 'Average of the last 200 candles. Long-term trend, the most watched.'],
    ['vwap', 'chart', 'VWAP', COL.vwap, 'Average price paid today, weighted by volume. Intraday candles on 1D, 5D and 1M.'],
    ['bands', 'chart', 'Bollinger Bands', COL.band, 'Two standard deviations around the 20-day average. Most closes land inside.'],
    ['levels', 'chart', 'Support & resistance', '#d0d5dd', 'Nearest prices where the stock turned before.'],
    ['volume', 'chart', 'Volume', COL.faint, 'Shares traded each session.'],
    ['rsi', 'pane', 'RSI', COL.line, 'Momentum from 0 to 100. Over 70 overbought, under 30 oversold.'],
    ['macd', 'pane', 'MACD', COL.sma20, '12-day minus 26-day average, with its 9-day signal line.'],
    ['stoch', 'pane', 'Stochastic', COL.sma50, 'Where the close sits in its 14-day range, 0 to 100.'],
    ['adx', 'pane', 'ADX / DMI', COL.up, 'Trend strength (ADX) and which side leads (+DI buyers, −DI sellers).'],
    ['obv', 'pane', 'On-balance volume', COL.sma20, 'Running total of volume: added on up days, subtracted on down days.'],
  ];
  const STUDY_KEY = 'keyn.tx.studies', DETAIL_KEY = 'keyn.tx.detail';
  const on = { sma20: false, sma50: true, sma200: true, vwap: true, bands: false, levels: true, volume: true, rsi: true, macd: true, stoch: false, adx: false, obv: false };
  let fullDetail = false;
  try {
    Object.assign(on, JSON.parse(localStorage.getItem(STUDY_KEY) || '{}'));
    fullDetail = localStorage.getItem(DETAIL_KEY) === 'full';
  } catch (e) { /* private mode */ }
  const save = () => { try { localStorage.setItem(STUDY_KEY, JSON.stringify(on)); localStorage.setItem(DETAIL_KEY, fullDetail ? 'full' : 'ess'); } catch (e) { /* ignore */ } };

  // What each reading measures (hover tips, after the reading itself)
  const WHAT = {
    vs_sma20: 'Price against its 20-day average.', vs_sma50: 'Price against its 50-day average.', vs_sma200: 'Price against its 200-day average.',
    ma_cross: 'Golden: the 50-day average is above the 200-day. Death: below it.',
    slope200: 'Whether the long-term average itself is rising or falling.',
    adx: 'ADX measures trend strength, not direction. Under 20: no trend. Over 25: strong.',
    cloud: 'Ichimoku cloud: support and resistance from past highs and lows.',
    structure: 'The last two swing highs and lows.',
    range52: 'Where price sits between its 52-week low (0%) and high (100%).',
    rsi: 'RSI: 14-day momentum, 0 to 100. Over 70 overbought, under 30 oversold.',
    macd: 'MACD: 12-day minus 26-day average, against its 9-day signal line.',
    stoch: 'Stochastic: where the close sits in its 14-day range.',
    cci: 'Commodity Channel Index: distance from the 20-day average in units of its usual deviation.',
    willr: 'Williams %R: where the close sits in its 14-day range, −100 to 0.',
    bb: 'Bollinger %B: 0 is the lower band, 1 the upper.',
    updown: 'Volume on up days divided by volume on down days, 50 sessions.',
    obv: 'On-balance volume: volume added on up days, subtracted on down days.',
    cmf: 'Chaikin Money Flow, −1 to +1: where closes land in the day’s range, weighted by volume.',
    mfi: 'Money Flow Index: RSI weighted by volume. Over 80 overbought, under 20 oversold.',
    lastvol: 'Latest session’s volume against its 50-day average.',
    rs: 'Return against the S&P 500 over 3 and 6 months, averaged.',
  };
  const BARS = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '5Y': 1260 };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // Candle sizes. Daily candles come from the series above, every other size from /technicals/bars.
  // FIT: the ranges each size can show (Yahoo keeps 1-min bars ~30 days, 5 to 30-min ~60, hourly ~2 years).
  // AUTO: each range's own size until one is picked; a pick sticks wherever it fits.
  const IVS = [['1m', '1 min'], ['5m', '5 min'], ['15m', '15 min'], ['30m', '30 min'], ['1h', '1 hour'], ['4h', '4 hour'], ['1d', '1 day'], ['1wk', '1 week'], ['1mo', '1 month']];
  const IV_NAME = Object.fromEntries(IVS);
  const FIT = {
    '1m': ['1D', '5D'], '5m': ['1D', '5D'], '15m': ['1D', '5D', '1M'], '30m': ['1D', '5D', '1M'], '1h': ['5D', '1M', '3M', '6M'],
    '4h': ['1M', '3M', '6M', 'YTD', '1Y'], '1d': ['1M', '3M', '6M', 'YTD', '1Y', '5Y'], '1wk': ['6M', 'YTD', '1Y', '5Y', 'ALL'], '1mo': ['1Y', '5Y', 'ALL'],
  };
  const AUTO = { '1D': '5m', '5D': '15m', '1M': '1h', '3M': '1d', '6M': '1d', 'YTD': '1d', '1Y': '1d', '5Y': '1wk', 'ALL': '1mo' };
  const RANGES = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL'];
  const intra = iv => iv !== '1d' && iv !== '1wk' && iv !== '1mo';
  const IV_KEY = 'keyn.tx.iv';
  let ivPref = null;
  try { const v = localStorage.getItem(IV_KEY); if (FIT[v]) ivPref = v; } catch (e) { /* private mode */ }
  const picked = r => !!ivPref && FIT[ivPref].includes(r);
  const ivFor = r => (picked(r) ? ivPref : AUTO[r] || '1d');
  // the range a size moves to when it doesn't fit the current one: the nearest that it does
  const nearest = iv => FIT[iv].slice().sort((a, b) => Math.abs(RANGES.indexOf(a) - RANGES.indexOf(range)) - Math.abs(RANGES.indexOf(b) - RANGES.indexOf(range))
    || RANGES.indexOf(a) - RANGES.indexOf(b))[0];

  let root = null, opts = {}, data = null, range = '6M', req = 0;
  let hoverI = null, hoverY = null, geo = null, lvlTab = 'levels';
  let sparks = [];
  const cache = {}, extCache = {};
  const money = v => (opts.money ? opts.money(v) : fin(v) ? '$' + v.toFixed(2) : NA);

  // ── Public API ───────────────────────────────────────────────────────────
  function mount(el, o) {
    root = el; opts = o || {}; range = opts.range || '6M';
    hoverI = null; sparks = [];
    codeRain();
    root.innerHTML = skeleton();
    loadExt(range);
    root.addEventListener('click', onClick);
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);
    const id = ++req, sym = opts.symbol;
    (cache[sym] ? Promise.resolve(cache[sym]) : fetch(`/api/stock/${encodeURIComponent(sym)}/technicals`).then(r => {
      if (!r.ok) { const e = new Error(r.status); e.status = r.status; throw e; }
      return r.json();
    })).then(d => {
      if (id !== req) return;
      cache[sym] = d; data = d;
      render();
    }).catch(e => {
      if (id !== req) return;
      if ((e.status === 401 || e.status === 402) && window.KeynLock) {   // a Keyn Unlocked feature
        stopRain();
        root.innerHTML = `<div class="tx-locked">${KeynLock.html({ feature: 'technicals', dark: true })}</div>`;
        if (opts.onLocked) opts.onLocked();
        return;
      }
      root.innerHTML = `<div class="tx-empty">Technicals aren’t available for ${esc(sym)}.</div>`;
    });
  }
  function unmount() {
    req++;
    stopRain();
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKey);
    if (root) { root.removeEventListener('click', onClick); root.innerHTML = ''; }
    root = null; data = null; sparks = []; geo = null; hoverI = null;
  }
  function setRange(r) {
    range = r; hoverI = null;
    if (opts.onHover) opts.onHover(null);
    loadExt(r);
    drawChart(); readout(); syncIv();
  }
  // Pick a candle size; if the range can't show it, move to the nearest range that can
  function setIv(iv) {
    ivPref = iv;
    try { localStorage.setItem(IV_KEY, iv); } catch (e) { /* ignore */ }
    menu(false);
    if (!FIT[iv].includes(range)) {
      const r = nearest(iv);
      if (opts.selectRange) opts.selectRange(r); else setRange(r);
      return;
    }
    hoverI = null;
    if (opts.onHover) opts.onHover(null);
    loadExt(range);
    drawChart(); readout(); syncIv();
  }
  // Candles of any size but daily, from /technicals/bars
  const extKey = r => `${opts.symbol}:${r}:${picked(r) ? ivPref : 'auto'}`;
  function loadExt(r) {
    const sym = opts.symbol, key = extKey(r), iv = ivFor(r);
    if (iv === '1d' || extCache[key]) return;
    extCache[key] = { loading: true };
    fetch(`/api/stock/${encodeURIComponent(sym)}/technicals/bars?range=${r}${picked(r) ? '&interval=' + iv : ''}`).then(x => {
      if (!x.ok) throw new Error(x.status);
      return x.json();
    }).then(j => { extCache[key] = prepExt(j); }).catch(() => { extCache[key] = { error: true }; })
      .then(() => { if (root && data && opts.symbol === sym && range === r && extKey(r) === key) { drawChart(); readout(); syncIv(); } });
  }
  function prepExt(j) {
    let f;
    try { f = new Intl.DateTimeFormat('en-US', { timeZone: j.tz, year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }); }
    catch (e) { f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }); }
    j.P = j.t.map(t => { const o = {}; f.formatToParts(new Date(t * 1000)).forEach(p => { o[p.type] = p.value; }); return o; });
    j.D = j.P.map(o => `${o.year}-${String(MON.indexOf(o.month) + 1).padStart(2, '0')}-${o.day.padStart(2, '0')}`);
    return j;
  }
  // The series the chart draws for the current range: null while its candles load
  function source() {
    if (ivFor(range) === '1d') return { s: data.series, daily: true, iv: '1d' };
    const e = extCache[extKey(range)];
    return !e || e.loading ? null : e.error ? { error: true } : { s: e, daily: false, iv: e.interval, P: e.P };
  }
  // Labels for a candle on the intraday / weekly / monthly charts
  function extWhen(src, i, full) {
    const p = src.P[i];
    if (src.iv === '1mo') return `${p.month} ${p.year}`;
    if (src.iv === '1wk') return `Week of ${p.month} ${p.day}, ${p.year}`;
    return `${p.weekday}, ${p.month} ${p.day}${full ? `, ${p.year}` : ''} · ${p.hour}:${p.minute} ${p.dayPeriod}`;
  }
  function redraw() {
    if (!root || !data) return;
    drawChart();
    drawSparks();
  }
  window.KeynTech = { mount, unmount, setRange, redraw, intro: codeRain };

  // ── Ambient digit rain in the empty side margins ─────────────────────────
  // Starts a few seconds after Technicals opens: each margin column is a lane that
  // sends a new strand down after the previous one, every strand at the same
  // constant speed, digits flickering, leaving through the bottom edge. Every lane
  // runs for the first `full` ms, then each stops at its own random moment over the
  // next `fade` ms, so fewer and fewer columns fall until none do; the canvas goes
  // once the last strand has left.
  const RAIN = { delay: 4000, v: 0.1, cw: 16, lh: 17, flip: 140, ramp: 6000, full: 10000, fade: 20000 };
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
      const box = root ? root.getBoundingClientRect() : { left: 0, right: W }, gl = box.left - 16, gr = box.right + 16;
      R.W = W; R.H = H; R.lanes = [];
      for (let x = 4; x + RAIN.cw <= W; x += RAIN.cw) {
        if ((x + RAIN.cw > gl && x < gr) || Math.random() > 0.6) continue;
        R.lanes.push({ x: x + RAIN.cw / 2, drops: [], next: t + Math.random() * RAIN.ramp, stop: RAIN.full + Math.random() * RAIN.fade });
      }
      if (R.lanes.length && !R.started) { R.started = true; R.lanes[(Math.random() * R.lanes.length) | 0].next = t; }
      if (!R.lanes.length) {                       // no empty margin at this width
        cancelAnimationFrame(R.raf); R.raf = 0;
        if (R.cv) { R.cv.remove(); R.cv = null; }
        return;
      }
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
          L.drops.push({ born: L.next, len, ch: Array.from({ length: len }, digit), a: 0.4 + Math.random() * 0.45, flip: t });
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

  function onDocClick(e) {
    if (root && !e.target.closest('.tx-ind')) menu(false);
  }
  function onKey(e) { if (e.key === 'Escape') menu(false); }
  // open one dropdown (wrap = its .tx-ind), closing the others; menu(false) closes all
  function menu(open, wrap) {
    if (!root) return;
    root.querySelectorAll('.tx-ind').forEach(w => {
      const o = !!open && w === wrap;
      w.querySelector('.tx-menu').hidden = !o;
      w.querySelector('.tx-ind-btn').setAttribute('aria-expanded', String(o));
    });
  }

  function skeleton() {
    return `<div class="tx-chart"><div class="tx-bar"><i class="ksk" style="width:240px;height:30px;border-radius:999px"></i></div>
      <div class="tx-cv tx-cv-skel"><div class="sk-chart-skel"><svg viewBox="0 0 400 100" preserveAspectRatio="none"><path d="M0 86 C20 92 30 70 48 64 S70 44 88 40 104 52 122 30 C150 12 170 16 196 14 S230 22 262 20 300 26 330 18 372 20 400 16 V100 H0Z"/></svg></div></div></div>
      <div class="tx-sum">${'<div class="tx-skel-card"></div>'.repeat(7)}</div>`;
  }

  // ── Page ─────────────────────────────────────────────────────────────────
  function render() {
    const d = data;
    root.innerHTML = `${crossAlert(d)}
      <div class="tx-chart">
        <div class="tx-bar">
          <div class="tx-tools"><div class="tx-menus">${ivMenu()}${studyMenu()}</div><div class="tx-leg-top" id="tx-leg"></div></div>
          <div class="tx-read" id="tx-read"></div>
        </div>
        <div class="tx-cv"><canvas aria-label="Price chart with studies"></canvas><div class="tx-tip tx-cv-tip" hidden></div></div>
      </div>
      <div class="tx-sum">${summary(d)}</div>
      <div class="tx-head">
        <h2 class="tx-h2">Analysis</h2>
        <div class="pp-time-tabs tx-detail">${[['ess', 'Essentials'], ['full', 'Full detail']].map(([k, l]) =>
          `<span class="pp-tab${(k === 'full') === fullDetail ? ' active' : ''}" data-detail="${k}">${l}</span>`).join('')}</div>
      </div>
      <div class="tx-grid">${trendCard(d)}${levelsCard(d)}${momentumCard(d)}${relativeCard(d)}${volumeCard(d)}${riskCard(d)}</div>
      <p class="tx-foot">Daily data to ${day(d.as_of, { month: 'short', day: 'numeric' })}. Only the technical rating is backtested.</p>`;
    const sum = root.querySelector('.tx-sum');
    sum.style.setProperty('--n', sum.querySelectorAll('.tx-sc').length + 1);   // the rating cell spans two
    bindChart();
    drawChart();
    readout();
    syncIv();
    drawSparks();
  }

  // A golden or death cross in the last 60 sessions gets a card above the chart (hideable for the visit)
  const alertKey = d => `keyn.tx.alert:${d.symbol}:${d.patterns.cross.date}`;
  function crossAlert(d) {
    const c = d.patterns && d.patterns.cross;
    if (!c || c.days_ago > 60) return '';
    try { if (sessionStorage.getItem(alertKey(d))) return ''; } catch (e) { /* private mode */ }
    const golden = c.type === 'Golden Cross';
    // the two averages crossing, in the chart's own colours, with the ring the chart draws
    const glyph = `<svg class="tx-xa-g" viewBox="0 0 44 28" aria-hidden="true">
        <path d="${golden ? 'M4 11 C14 12 30 15 40 17' : 'M4 17 C14 16 30 13 40 11'}" stroke="${COL.sma200}"/>
        <path d="${golden ? 'M4 23 C16 21 26 9 40 5' : 'M4 5 C16 7 26 19 40 23'}" stroke="${COL.sma50}"/>
        <circle cx="21.6" cy="14" r="3.4" stroke="${golden ? COL.up : COL.dn}"/></svg>`;
    const when = c.days_ago === 0 ? 'Today' : `${c.days_ago} session${c.days_ago === 1 ? '' : 's'} ago`;
    return `<div class="tx-xa ${golden ? 'up' : 'dn'}" role="status">${glyph}
      <p><b class="sk-dotted"${tipAttr(golden
        ? 'The 50-day average crossed above the 200-day. Often read as the start of a longer uptrend; on its own the signal has a mixed record.'
        : 'The 50-day average crossed below the 200-day. Often read as the start of a longer downtrend; on its own the signal has a mixed record.')}>${golden ? 'Golden cross' : 'Death cross'}</b>
        <span>${when} · 50D ${golden ? 'rose above' : 'fell below'} 200D on ${day(c.date, { month: 'short', day: 'numeric' })}</span></p>
      <button type="button" class="tx-xa-go" data-xa-go>Show on chart</button>
      <button type="button" class="tx-xa-x" data-alert-x aria-label="Hide"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3 3 9"/></svg></button>
    </div>`;
  }
  // Bring the cross into view on a daily chart and pulse its ring
  let flash = 0;
  // Does range r show the given trading day?
  function holds(r, date) {
    const d = data.series.d, n = d.length;
    if (r === 'ALL') return true;
    if (r === '1D') return date === d[n - 1];
    if (r === '5D') return date >= d[Math.max(0, n - 5)];
    if (r === '1M') return Date.parse(date) >= Date.parse(d[n - 1]) - 30 * 864e5;
    const i = d.lastIndexOf(date);
    return i >= 0 && windowFor(r, { s: data.series, daily: true }).bars.some(b => i >= b.a && i <= b.b);
  }
  // Keep the range if it shows the cross; otherwise move to the shortest range that does. Then pulse its ring.
  function showCross() {
    const date = data.patterns.cross.date;
    if (!holds(range, date)) {
      const r = ['1D', '5D', '1M', '3M', '6M', '1Y', '5Y', 'ALL'].find(x => holds(x, date));
      if (opts.selectRange) opts.selectRange(r); else setRange(r);
    }
    root.querySelector('.tx-chart').scrollIntoView({ behavior: 'smooth', block: 'center' });
    const asked = performance.now();
    flash = 0;
    const tick = now => {
      if (!flash) {
        if (!source()) { if (now - asked < 8000) requestAnimationFrame(tick); return; }   // candles still loading
        flash = now;
      }
      drawChart();
      if (now - flash < 1800) requestAnimationFrame(tick); else { flash = 0; drawChart(); }
    };
    requestAnimationFrame(tick);
  }

  function onClick(e) {
    const t = e.target;
    if (t.closest('[data-alert-x]')) {
      try { sessionStorage.setItem(alertKey(data), '1'); } catch (er) { /* ignore */ }
      t.closest('.tx-xa').remove();
      return;
    }
    if (t.closest('[data-xa-go]')) { showCross(); return; }
    const ib = t.closest('.tx-ind-btn');
    if (ib) { const w = ib.closest('.tx-ind'); menu(w.querySelector('.tx-menu').hidden, w); return; }
    const iv = t.closest('[data-iv]');
    if (iv) { setIv(iv.dataset.iv); return; }
    const st = t.closest('[data-study]');
    if (st) {
      const k = st.dataset.study;
      on[k] = !on[k]; save();
      st.classList.toggle('on', on[k]);
      root.querySelector('.tx-ind-btn b').textContent = STUDIES.filter(([s]) => on[s]).length;
      drawChart(); readout();
      return;
    }
    const mo = t.closest('[data-more]');
    if (mo) { openCard(mo.closest('.tx-card'), !mo.closest('.tx-card').classList.contains('open')); return; }
    const dt = t.closest('[data-detail]');
    if (dt) {
      fullDetail = dt.dataset.detail === 'full'; save();
      root.querySelectorAll('[data-detail]').forEach(x => x.classList.toggle('active', x === dt));
      root.querySelectorAll('.tx-card').forEach(c => openCard(c, fullDetail, true));
      drawSparks();
      return;
    }
    const bd = t.closest('[data-bd]');
    if (bd) {
      const box = root.querySelector('.tx-bd'), open = box.hidden;
      box.hidden = !open; bd.classList.toggle('open', open);
      if (open) drawSparks();
      return;
    }
    const go = t.closest('[data-go]');
    if (go) {
      const card = root.querySelector(`.tx-card[data-card="${go.dataset.go}"]`);
      if (card) { openCard(card, true); card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      return;
    }
    const lv = t.closest('.tx-lv-tabs .pp-tab');
    if (lv) {
      lvlTab = lv.dataset.lv;
      root.querySelectorAll('.tx-lv-tabs .pp-tab').forEach(x => x.classList.toggle('active', x === lv));
      root.querySelector('#tx-ladder').innerHTML = ladder(data, true);
    }
  }
  function openCard(card, open, quiet) {
    card.classList.toggle('open', open);
    const b = card.querySelector('[data-more]');
    if (b) b.innerHTML = `${open ? 'Hide details' : 'Show details'}${CHEV}`;
    if (card.dataset.card === 'levels') {
      if (!open) lvlTab = 'levels';
      card.querySelectorAll('.tx-lv-tabs .pp-tab').forEach(x => x.classList.toggle('active', x.dataset.lv === lvlTab));
      card.querySelector('#tx-ladder').innerHTML = ladder(data, open);
    }
    if (!quiet) drawSparks();
  }

  // ── Candle size menu ─────────────────────────────────────────────────────
  function ivMenu() {
    const chip = ([k, l]) => `<button type="button" class="tx-iv" data-iv="${k}">${l}</button>`;
    return `<div class="tx-ind">
      <button type="button" class="tx-ind-btn tx-iv-btn" aria-expanded="false" aria-haspopup="true" aria-label="Candle size" title="Candle size"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 1.5v3M5 11.5v3M11 3v3M11 12v1.5"/><rect x="3.25" y="4.5" width="3.5" height="7" rx=".8"/><rect x="9.25" y="6" width="3.5" height="6" rx=".8"/></svg><span>${IV_NAME[ivFor(range)]}</span>${CHEV}</button>
      <div class="tx-menu tx-iv-menu" hidden>
        <div class="tx-menu-g"><span class="tx-cap">Intraday</span><div class="tx-iv-grid">${IVS.slice(0, 6).map(chip).join('')}</div></div>
        <div class="tx-menu-g"><span class="tx-cap">Daily and up</span><div class="tx-iv-grid">${IVS.slice(6).map(chip).join('')}</div></div>
      </div>
    </div>`;
  }
  // Button shows the size on the chart; sizes the range can't show are dimmed and say where they go
  function syncIv() {
    if (!root || !data) return;
    const src = source(), cur = src && !src.error ? src.iv : ivFor(range);
    const lb = root.querySelector('.tx-iv-btn span');
    if (lb) lb.textContent = IV_NAME[cur] || '';
    root.querySelectorAll('[data-iv]').forEach(x => {
      const k = x.dataset.iv, fits = FIT[k].includes(range);
      x.classList.toggle('on', k === cur);
      x.classList.toggle('far', !fits);
      x.title = fits ? '' : `Switches to ${nearest(k)}`;
    });
  }

  // ── Chart study menu ─────────────────────────────────────────────────────
  function studyMenu() {
    const group = (where, title) => `<div class="tx-menu-g"><span class="tx-cap">${title}</span>${STUDIES.filter(s => s[1] === where).map(([k, , l, c, tip]) =>
      `<button type="button" class="tx-mi${on[k] ? ' on' : ''}" data-study="${k}" title="${esc(tip)}"><i style="background:${c}"></i>${l}<span class="tx-check"></span></button>`).join('')}</div>`;
    return `<div class="tx-ind">
      <button type="button" class="tx-ind-btn" aria-expanded="false" aria-haspopup="true"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 12.5 6 8l3 3 5-6"/></svg>Studies<b>${STUDIES.filter(([s]) => on[s]).length}</b>${CHEV}</button>
      <div class="tx-menu" hidden>${group('chart', 'On the chart')}${group('pane', 'Below the chart')}</div>
    </div>`;
  }

  // ── Summary: the read at a glance. Each cell opens its card. ─────────────
  function trendWord(d) {
    const s50 = d.signals.find(s => s.key === 'vs_sma50'), s200 = d.signals.find(s => s.key === 'vs_sma200');
    if (!s200) return s50 ? (s50.score > 0 ? ['Above 50D', 'up'] : ['Below 50D', 'dn']) : ['n/a', ''];
    const a50 = s50 && s50.score > 0, a200 = s200.score > 0;
    return a50 && a200 ? ['Uptrend', 'up'] : !a50 && !a200 ? ['Downtrend', 'dn'] : a200 ? ['Pullback', ''] : ['Rebound', ''];
  }
  function rsiWord(s) {
    const r = s.gauge ? s.gauge.v : +s.value;
    return r >= 70 ? 'Overbought' : r >= 55 ? 'Strong' : r > 45 ? 'Neutral' : r > 30 ? 'Weak' : 'Oversold';
  }
  function summary(d) {
    const sig = k => d.signals.find(s => s.key === k);
    const cells = [];
    const cell = (go, cap, val, cls, sub, tip) => cells.push(`<button type="button" class="tx-sc" data-go="${go}"><span class="tx-cap${tip ? ' sk-dotted' : ''}"${tipAttr(tip)}>${cap}</span><b class="tx-sc-v ${cls}">${val}</b><span class="tx-sc-s">${sub}</span></button>`);
    const arrow = s => s ? `<span class="${VCLS[s.verdict]}">${s.score > 0 ? '▲' : '▼'}</span>` : '';
    const [tw, tc] = trendWord(d);
    const tf = [['vs_sma20', '20D'], ['vs_sma50', '50D'], ['vs_sma200', '200D']].filter(([k]) => sig(k)).map(([k, l]) => `<span>${l}${arrow(sig(k))}</span>`).join('');
    cell('trend', 'Trend', tw, tc, tf, 'Price against its 20, 50 and 200-day averages: short, medium and long term.');
    const rsi = sig('rsi'), macd = sig('macd');
    if (rsi) cell('momentum', 'Momentum', rsiWord(rsi), VCLS[rsi.verdict], `<span>RSI ${esc(rsi.value)}</span>${macd ? `<span>MACD${arrow(macd)}</span>` : ''}`, WHAT.rsi);
    const rs = sig('rs');
    if (rs) cell('relative', 'vs S&amp;P 500', rs.score > 0 ? 'Leading' : rs.score < 0 ? 'Lagging' : 'In line', VCLS[rs.verdict], `${esc(rs.value).replace('-', '−')} over 3–6M`, WHAT.rs);
    const L = d.levels, sup = L.supports[0], res = L.resistances[0];
    if (sup) cell('levels', 'Support', money(sup.price), 'up-soft', sgn(sup.dist), 'Nearest level below the price where buyers stepped in before.');
    if (res) cell('levels', 'Resistance', money(res.price), 'dn-soft', sgn(res.dist), 'Nearest level above the price where sellers stepped in before.');
    const v = d.volatility || {};
    cell('risk', 'Volatility', v.regime ? v.regime[0].toUpperCase() + v.regime.slice(1) : NA, v.regime === 'high' ? 'dn' : '',
      `±${fin(v.atr_pct) ? v.atr_pct.toFixed(1) : NA}% a day`, 'Recent swings against this stock’s own past year; the daily figure is the average true range (ATR).');
    return ratingCell(d.rating) + cells.join('') + breakdown(d.rating);
  }

  function ratingCell(t) {
    if (!t) {
      const all = Object.values(data.tally || {}).reduce((a, c) => ({ b: a.b + c.bullish, s: a.s + c.bearish }), { b: 0, s: 0 });
      return `<div class="tx-sc tx-sc-rate"><span class="tx-cap">Signals</span><b class="tx-sc-v ${all.b > all.s ? 'up' : all.s > all.b ? 'dn' : ''}">${all.b} bullish · ${all.s} bearish</b><span class="tx-sc-s">No technical rating yet</span></div>`;
    }
    const Z = opts.zones || [], CLS = opts.ratingCls || {};
    const at = Z.findIndex(([, a, b]) => t.rating >= a && (t.rating < b || b === 5));
    const b = t.backtest || {}, rr = b.rel_6m || {};
    const gap = rr['Strong Buy'] != null && rr['Strong Sell'] != null ? (rr['Strong Buy'] - rr['Strong Sell']) * 100 : null;
    const tip = 'Trend, momentum and nearness to the 52-week high, each compared with the S&P 500, ranked against US stocks from 1 (Strong Sell) to 5 (Strong Buy).'
      + (gap != null ? ` In ${b.period || 'past'} tests, stocks rated Strong Buy returned ${gap.toFixed(1)} points more over the next 6 months, on average, than those rated Strong Sell.` : '');
    return `<div class="tx-sc tx-sc-rate">
      <div class="tx-sc-h"><span class="tx-cap sk-dotted"${tipAttr(tip)}>Technical rating</span><button type="button" class="tx-link" data-bd>Details${CHEV}</button></div>
      <div class="tx-sc-rv"><b class="tx-sc-v ${CLS[t.label] || 'h'}">${esc(t.label)}</b><span class="sk-rx-n"><b>${t.rating.toFixed(2)}</b>/5</span></div>
      <div class="sk-rx-m"><b class="sk-rx-dot" style="left:${opts.meterLeft ? opts.meterLeft(t.rating) : (t.rating - 1) / 4 * 100 + '%'}"></b>${Z.map(([l], i) => `<div class="sk-rx-s ${CLS[l]}${i === at ? ' on' : ''}"><i></i></div>`).join('')}</div>
    </div>`;
  }
  function breakdown(t) {
    if (!t) return '';
    const parts = Object.entries(opts.parts || {}).map(([k, [name, fmt, tip]]) => {
      const p = t.parts && t.parts[k];
      let txt;
      try { txt = t.raw ? fmt(t.raw) : null; } catch (e) { txt = null; }
      if (p == null || !txt || /NaN|undefined/.test(txt)) return '';
      const right = k === 'risk' ? (p >= 0.999 ? 'No deduction' : `Docked <b>${Math.round((1 - p) * 100)}%</b>`)
        : `Beats <b>${Math.round(p * 100)}%</b> of stocks`;
      return `<div class="tx-part"><span class="sk-dotted"${tipAttr(`${txt}. ${tip}`)}>${name}</span>
        <div class="sk-gx-bar ${p >= 0.6 ? 'up' : p < 0.4 ? 'dn' : ''}"><i style="width:${Math.max(2, p * 100)}%"></i></div><span class="tx-part-p">${right}</span></div>`;
    }).join('');
    const hist = (t.history || []).length > 20 ? '<div class="tx-bd-h"><span class="tx-cap">Rating, past year</span><div class="tx-spark" data-spark="rating"></div></div>' : '';
    return `<div class="tx-bd" hidden><div class="tx-parts">${parts}</div>${hist}</div>`;
  }

  // ── Cards ────────────────────────────────────────────────────────────────
  function card(key, title, tip, pill, ess, extra) {
    const open = fullDetail;
    return `<section class="tx-card${open ? ' open' : ''}" data-card="${key}">
      <div class="tx-card-h"><h3 class="tx-h sk-dotted"${tipAttr(tip)}>${title}</h3>${pill ? `<span class="tx-pill ${pill[1]}">${esc(pill[0])}</span>` : ''}</div>
      ${ess}${extra ? `<div class="tx-xr">${extra}</div><button type="button" class="tx-more" data-more>${open ? 'Hide details' : 'Show details'}${CHEV}</button>` : ''}
    </section>`;
  }
  function gauge(g, verdict) {
    if (!g) return '<span class="tx-g none"></span>';
    const p = v => clamp((v - g.lo) / (g.hi - g.lo) * 100, 0, 100);
    const vc = VCLS[verdict] || '';
    if (g.mid != null) {
      const m = p(g.mid), x = p(g.v);
      return `<span class="tx-g div"><i class="tx-g-mid" style="left:${m}%"></i><i class="tx-g-fill ${vc}" style="left:${Math.min(m, x)}%;width:${Math.max(Math.abs(x - m), 1.5)}%"></i></span>`;
    }
    const z = (g.zones || []).map(p);
    return `<span class="tx-g zone">${z.length === 2 ? `<i class="tx-g-band" style="left:${z[0]}%;width:${z[1] - z[0]}%"></i>` : ''}<i class="tx-g-dot ${vc}" style="left:${p(g.v)}%"></i></span>`;
  }
  function row(s, label) {
    const tip = [s.detail, WHAT[s.key]].filter(Boolean).join(' ');
    return `<div class="tx-row"><span class="tx-k"><span class="sk-dotted"${tipAttr(tip)}>${label || esc(s.name)}</span></span>${gauge(s.gauge, s.verdict)}<b class="tx-v ${VCLS[s.verdict]}${s.gauge == null ? ' chip' : ''}">${esc(s.value)}</b></div>`;
  }
  const sigs = (d, keys) => keys.map(k => d.signals.find(s => s.key === k)).filter(Boolean);
  const rowsOf = (list, labels = {}) => list.map(s => row(s, labels[s.key])).join('');

  function trendCard(d) {
    const TF = { vs_sma20: 'Short term <em>20D</em>', vs_sma50: 'Medium term <em>50D</em>', vs_sma200: 'Long term <em>200D</em>' };
    const ess = `<div class="tx-rows">${rowsOf(sigs(d, ['vs_sma20', 'vs_sma50', 'vs_sma200', 'ma_cross', 'adx']), TF)}</div>`;
    const extra = `<div class="tx-rows">${rowsOf(sigs(d, ['slope200', 'stack', 'structure', 'cloud', 'range52']))}</div>`;
    return card('trend', 'Trend', 'Is the price moving up, down or sideways, and how firmly?', trendWord(d), ess, extra);
  }

  function levelsCard(d) {
    const t = d.trade, price = d.price;
    let plan = '', planX = '';
    if (t && fin(t.stop) && fin(t.t2)) {
      const lo = t.stop - (t.t2 - t.stop) * 0.04, hi = t.t2 + (t.t2 - t.stop) * 0.04;
      const p = v => clamp((v - lo) / (hi - lo) * 100, 0, 100);
      const tick = (v, c) => `<i class="tx-rr-t ${c}" style="left:${p(v)}%"></i>`;
      const pt = (cls, label, v, pc) => `<div class="tx-plan-p ${cls}"><span>${label}</span><b>${money(v)}</b>${pc ? `<em>${sgn((v / price - 1) * 100)}</em>` : ''}</div>`;
      plan = `<div class="tx-plan"${tipAttr('Reference long setup, not advice: stop about two daily ranges (ATR) below, or just under the nearest support; targets at resistance at least 1.5× the risk away.')}>
          <div class="tx-rr">
            <i class="tx-rr-z risk" style="left:${p(t.stop)}%;width:${p(price) - p(t.stop)}%"></i>
            <i class="tx-rr-z rew" style="left:${p(price)}%;width:${p(t.t2) - p(price)}%"></i>
            ${tick(t.stop, 'dn')}${tick(price, 'now')}${tick(t.t1, 'up')}${tick(t.t2, 'up')}
          </div>
          <div class="tx-plan-g">${pt('dn', 'Stop', t.stop, true)}${pt('now', 'Now', price)}${pt('up', `T1 · ${f1(t.rr1)}R`, t.t1, true)}${pt('up', `T2 · ${f1(t.rr2)}R`, t.t2, true)}</div>
        </div>`;
      const vr = (name, value, detail, verdict = 'neutral') => row({ key: 'x', name, value, verdict, detail, gauge: false });
      planX = `<div class="tx-rows">
          ${vr('Risk per share', `${money(t.risk)} · ${sgn(-t.risk_pct)}`, 'From the last close down to the stop.', 'bearish')}
          ${vr('Typical 1-week move', `±${money(t.move_1w)}`, 'One standard deviation of the price over a week, from recent volatility.')}
          ${vr('Typical 1-month move', `±${money(t.move_1m)}`, 'One standard deviation of the price over a month, from recent volatility.')}
        </div>`;
    }
    const L = d.levels, s = L.supports[0], r = L.resistances[0];
    let pill = ['Mid-range', ''];
    if (s && r) { const ds = Math.abs(s.dist), dr = Math.abs(r.dist); pill = dr < ds * 0.5 ? ['Near resistance', 'dn'] : ds < dr * 0.5 ? ['Near support', 'up'] : pill; }
    const tabs = `<div class="pp-time-tabs tx-lv-tabs tx-xr">${[['levels', 'Support & resistance'], ['pivots', 'Pivots'], ['fib', 'Fibonacci']].map(([k, l]) =>
      `<span class="pp-tab${k === lvlTab ? ' active' : ''}" data-lv="${k}">${l}</span>`).join('')}</div>`;
    const ess = `${plan}${tabs}<div class="tx-ladder" id="tx-ladder">${ladder(d, fullDetail)}</div>`;
    return card('levels', 'Levels &amp; plan', 'Prices where the stock turned before, and a reference setup built on them.', pill, ess, planX);
  }
  function ladder(d, full) {
    const L = d.levels, price = d.price;
    const tab = full ? lvlTab : 'levels';
    let list = [];
    if (tab === 'levels') list = [...L.resistances.map(x => ({ ...x, side: 'res' })), ...L.supports.map(x => ({ ...x, side: 'sup' }))];
    else if (tab === 'pivots') list = Object.entries(L.pivots).map(([k, p]) => ({ price: p, label: k === 'P' ? 'Pivot' : k, side: p >= price ? 'res' : 'sup', kind: 'pivot' }));
    else list = L.fib.map(f => ({ price: f.price, label: `${(f.ratio * 100).toFixed(1).replace('.0', '')}%`, side: f.price >= price ? 'res' : 'sup', kind: 'fib' }));
    list = list.filter(x => fin(x.price)).map(x => ({ ...x, dist: (x.price / price - 1) * 100 }));
    let above = list.filter(x => x.price >= price).sort((a, b) => b.price - a.price);
    let below = list.filter(x => x.price < price).sort((a, b) => b.price - a.price);
    if (!full) { above = above.slice(-2); below = below.slice(0, 2); }
    const shown = above.concat(below);
    const maxD = Math.max(3, ...shown.map(x => Math.min(30, Math.abs(x.dist))));
    const dots = x => x.kind === 'swing' ? `<span class="tx-dots" title="${x.touches} touch${x.touches === 1 ? '' : 'es'}">${[1, 2, 3].map(k => `<i class="${k <= Math.min(3, x.touches) ? 'on' : ''}"></i>`).join('')}</span>` : '';
    const name = x => x.kind === 'swing' ? 'Swing' : x.label;
    const item = x => `<div class="tx-lv ${x.side}"><b>${money(x.price)}</b><span class="tx-lv-l">${esc(name(x))}${dots(x)}</span>
      <span class="tx-lv-bar"><i style="width:${Math.min(100, Math.abs(x.dist) / maxD * 100)}%"></i></span><span class="tx-lv-d">${sgn(x.dist)}</span></div>`;
    return above.map(item).join('') + `<div class="tx-lv now"><b>${money(price)}</b><span class="tx-lv-l">Last close</span><span></span><span class="tx-lv-d"></span></div>` + below.map(item).join('');
  }

  function momentumCard(d) {
    const P = d.performance || {};
    const core = ['1M', '3M', '6M', '1Y'];
    const rets = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y'].filter(k => fin(P[k])).map(k => {
      const v = P[k], a = Math.min(1, Math.abs(v) / 40) * 0.32 + 0.06;
      return `<div class="tx-ret${core.includes(k) ? '' : ' tx-xr'}" style="background:${v >= 0 ? `rgba(61,187,106,${a})` : `rgba(240,112,95,${a})`}"><span>${k}</span><b>${sgn(v, Math.abs(v) >= 100 ? 0 : 1)}</b></div>`;
    }).join('');
    const rsi = sigs(d, ['rsi'])[0];
    const ess = `<div class="tx-rets">${rets}</div><div class="tx-rows">${rowsOf(sigs(d, ['rsi', 'macd']))}</div>`;
    const Pt = d.patterns || {};
    const word = b => b === 'bullish' ? 'Bullish' : b === 'bearish' ? 'Bearish' : 'Neutral';
    const pats = [...(Pt.divergences || []).map(v => row({ key: 'x', value: word(v.bias), verdict: v.bias, detail: v.detail }, `${esc(v.indicator)} divergence <em>90D</em>`)),
      ...(Pt.candles || []).map(c => row({ key: 'x', value: word(c.bias), verdict: c.bias, detail: c.meaning }, `${esc(c.pattern)} <em>${esc(c.date)}</em>`))].join('');
    const extra = `<div class="tx-rows">${rowsOf(sigs(d, ['stoch', 'cci', 'willr']))}${pats}</div>`;
    return card('momentum', 'Momentum', 'How fast the price is moving and whether it is stretched.', rsi ? [rsiWord(rsi), VCLS[rsi.verdict]] : null, ess, extra);
  }

  function relativeCard(d) {
    const R = d.relative || {}, v = d.volatility || {};
    const relRow = k => {
      const r = R[k];
      if (!r || !fin(r.excess)) return '';
      return row({ key: 'rel', name: { '1M': '1 month', '3M': '3 months', '6M': '6 months', 'YTD': 'Year to date', '1Y': '1 year' }[k],
        value: `${sgn(r.excess, 1, '')} pts`, verdict: r.excess > 1 ? 'bullish' : r.excess < -1 ? 'bearish' : 'neutral',
        detail: `${data.symbol} ${sgn(r.stock)} vs the S&P 500 ${sgn(r.spy)}.`, gauge: { v: r.excess, lo: -30, hi: 30, mid: 0 } });
    };
    const ess = ['3M', '6M', '1Y'].map(relRow).join('');
    if (!ess) return '';
    const rs = sigs(d, ['rs'])[0];
    const beta = fin(v.beta) ? row({ key: 'beta', name: 'Beta', value: v.beta.toFixed(2), verdict: 'neutral', detail: `Moves about ${v.beta.toFixed(2)}% for each 1% move in the S&P 500 (1 year of daily returns). Correlation ${f2(v.corr)}.` }) : '';
    const body = `<div class="tx-spark" data-spark="rel"></div>
      <div class="tx-leg"><span><i style="background:${COL.line}"></i>${esc(data.symbol)}</span><span><i style="background:${COL.spy}"></i>S&amp;P 500</span></div>
      <div class="tx-rows">${ess}</div>`;
    return card('relative', 'vs S&amp;P 500', 'Return against the S&P 500; the chart shows growth of 100 over the past year.',
      rs ? [rs.score > 0 ? 'Leading' : rs.score < 0 ? 'Lagging' : 'In line', VCLS[rs.verdict]] : null, body,
      `<div class="tx-rows">${['1M', 'YTD'].map(relRow).join('')}${beta}</div>`);
  }

  function volumeCard(d) {
    const t = d.tally.volume || { bullish: 0, bearish: 0 };
    const pill = t.bullish > t.bearish ? ['Accumulation', 'up'] : t.bearish > t.bullish ? ['Distribution', 'dn'] : ['Balanced', ''];
    return card('volume', 'Volume', 'Whether trading volume backs the price move.', pill,
      `<div class="tx-rows">${rowsOf(sigs(d, ['lastvol', 'updown', 'obv']))}</div>`,
      `<div class="tx-rows">${rowsOf(sigs(d, ['cmf', 'mfi']))}</div>`);
  }

  function riskCard(d) {
    const v = d.volatility || {};
    const r = (name, value, cls, detail, g) => row({ key: 'x', name, value, verdict: cls, detail, gauge: g });
    const ess = `<div class="tx-rows">
      ${r('Daily range (ATR)', `${money(v.atr)} · ${f1(v.atr_pct)}%`, 'neutral', 'Average true range over 14 sessions: the typical high-to-low move in a day, gaps included. Stops are often set 1.5–3× this away.')}
      ${fin(v.hv20) ? r('Volatility', `${v.hv20.toFixed(0)}%`, v.regime === 'high' ? 'bearish' : 'neutral', `Annualised, last 20 sessions; ${f1(v.hv1y)}% over the past year. Higher than on ${f1(v.hv_rank).replace('.0', '')}% of days in the past year.`, fin(v.hv_rank) ? { v: v.hv_rank, lo: 0, hi: 100, mid: null, zones: [25, 75] } : null) : ''}
      ${r('From 1Y high', sgn(v.dd), v.dd < -20 ? 'bearish' : 'neutral', `Below the highest close of the past year. The deepest fall within that year was ${sgn(v.max_dd)}.`, { v: v.dd, lo: -50, hi: 0, mid: 0 })}
    </div>`;
    const sq = fin(v.bandwidth_rank) ? r('Band width', v.squeeze ? 'Squeeze' : `${v.bandwidth.toFixed(1)}%`, 'neutral',
      v.squeeze ? 'Bollinger Bands narrower than on 90% of the last 126 days. Quiet stretches like this often end in a sharp move.' : `Narrower than on ${100 - v.bandwidth_rank}% of the last 126 days.`,
      { v: v.bandwidth_rank, lo: 0, hi: 100, mid: null, zones: [10, 90] }) : '';
    const extra = `<div class="tx-spark" data-spark="dd"></div><div class="tx-rows">${rowsOf(sigs(d, ['bb']))}${sq}${r('Max drawdown, 1Y', sgn(v.max_dd), 'neutral', 'Deepest fall from a high within the past year.')}</div>`;
    const pill = v.squeeze ? ['Squeeze', ''] : v.regime ? [v.regime[0].toUpperCase() + v.regime.slice(1), v.regime === 'high' ? 'dn' : ''] : null;
    return card('risk', 'Volatility &amp; risk', 'How much the price swings and how far it has fallen.', pill, ess, extra);
  }

  // ── Small charts (SVG at the box's pixel width, so text keeps its size) ──
  const last = (a, k) => a.slice(Math.max(0, a.length - k));
  const SPARKS = {
    dd: d => ({ d: d.recent.d, area: { v: d.recent.dd, color: COL.dn }, lines: [{ v: d.recent.dd, color: COL.dn, name: 'Below 1Y high', fmt: v => v.toFixed(1) + '%' }], hi: 0, fmt: v => v.toFixed(0) + '%' }),
    rel: d => {
      const s = d.series, c = last(s.c, 252), sp = last(s.spy, 252);
      const c0 = c.find(fin), s0 = sp.find(fin);
      if (!c0 || !s0) return null;
      return { d: last(s.d, 252), lines: [{ v: sp.map(x => fin(x) ? x / s0 * 100 : null), color: COL.spy, name: 'S&P 500' }, { v: c.map(x => fin(x) ? x / c0 * 100 : null), color: COL.line, name: d.symbol, w: 1.6 }],
        refs: [100], fmt: v => v.toFixed(0) };
    },
    rating: d => {
      const h = d.rating.history;
      return { d: h.map(x => x[0]), lines: [{ v: h.map(x => x[1]), color: COL.accent, name: 'Rating', w: 1.6 }], lo: 1, hi: 5, refs: [1.5, 2.5, 3.5, 4.5], fmt: v => v.toFixed(2), h: 80 };
    },
  };
  function drawSparks() {
    if (!root || !data) return;
    root.querySelectorAll('[data-spark]').forEach(box => {
      if (!box.offsetParent) return;
      const cfg = SPARKS[box.dataset.spark] && SPARKS[box.dataset.spark](data);
      if (cfg) spark(box, cfg);
    });
  }
  function spark(box, cfg) {
    const W = Math.max(200, Math.round(box.clientWidth || 300)), H = cfg.h || 110;
    const R = 44, T = 6, B = H - 18;
    const n = cfg.d.length;
    if (n < 2) { box.innerHTML = ''; return; }
    const vals = cfg.lines.flatMap(l => l.v).concat(cfg.area ? cfg.area.v : []).filter(fin);
    let lo = cfg.lo != null ? cfg.lo : Math.min(...vals), hi = cfg.hi != null ? cfg.hi : Math.max(...vals);
    if (cfg.lo == null && cfg.hi == null) { const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad; } else if (cfg.lo == null) lo -= (hi - lo) * 0.06 || 1;
    if (hi === lo) hi = lo + 1;
    const X = i => i / (n - 1) * (W - R);
    const Y = v => T + (1 - (v - lo) / (hi - lo)) * (B - T);
    const path = arr => {
      let s = '', pen = false;
      arr.forEach((v, i) => { if (!fin(v)) { pen = false; return; } s += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; });
      return s;
    };
    let svg = '';
    (cfg.refs || []).forEach(v => { if (v >= lo && v <= hi) svg += `<line x1="0" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="tx-sp-ref"/>`; });
    if (cfg.area) {
      const a = cfg.area.v, base = Y(clamp(0, lo, hi)), first = a.findIndex(fin);
      svg += `<path d="${path(a)}L${X(n - 1)},${base}L${X(first)},${base}Z" fill="${cfg.area.color}" fill-opacity="0.16"/>`;
    }
    cfg.lines.forEach(l => { svg += `<path d="${path(l.v)}" fill="none" stroke="${l.color}" stroke-width="${l.w || 1.2}" stroke-linejoin="round"/>`; });
    const main = cfg.lines[cfg.lines.length - 1], lv = [...main.v].reverse().find(fin);
    if (fin(lv)) svg += `<text x="${W - R + 6}" y="${clamp(Y(lv), T + 8, B) + 4}" class="tx-sp-last" fill="${main.color}">${esc((main.fmt || cfg.fmt)(lv))}</text>`;
    const mon = i => day(cfg.d[i], { month: 'short', year: 'numeric' });
    svg += `<text x="0" y="${H - 3}" class="tx-sp-x">${mon(0)}</text><text x="${W - R}" y="${H - 3}" class="tx-sp-x" text-anchor="end">${mon(n - 1)}</text>`;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg}<line class="tx-sp-x-l" y1="${T}" y2="${B}" visibility="hidden"/></svg><div class="tx-tip" hidden></div>`;
    const el = box.querySelector('svg'), tip = box.querySelector('.tx-tip'), xl = box.querySelector('.tx-sp-x-l');
    const move = cx => {
      const r = el.getBoundingClientRect();
      const i = clamp(Math.round((cx - r.left) / (W - R) * (n - 1)), 0, n - 1);
      xl.setAttribute('x1', X(i)); xl.setAttribute('x2', X(i)); xl.setAttribute('visibility', 'visible');
      tip.innerHTML = `<span class="tx-tip-d">${day(cfg.d[i])}</span>` + cfg.lines.map(l => fin(l.v[i])
        ? `<span><i style="background:${l.color}"></i>${esc(l.name)} <b>${esc((l.fmt || cfg.fmt)(l.v[i]))}</b></span>` : '').join('');
      tip.hidden = false;
      tip.style.left = clamp(X(i) - tip.offsetWidth / 2, 0, W - tip.offsetWidth) + 'px';
    };
    box.onmousemove = e => move(e.clientX);
    box.ontouchmove = e => move(e.touches[0].clientX);
    box.onmouseleave = box.ontouchend = () => { tip.hidden = true; xl.setAttribute('visibility', 'hidden'); };
  }

  // ── Main chart (canvas): price pane, then one pane per study chosen ──────
  function windowFor(r, src) {
    const s = src.s, n = s.c.length;
    if (!src.daily) return { bars: s.c.map((c, i) => ({ a: i, b: i, o: s.o[i], h: s.h[i], l: s.l[i], c, v: s.v[i] || 0 })) };
    let k = BARS[r];
    if (r === 'YTD') { const y = s.d[n - 1].slice(0, 4); k = s.d.filter(x => x.startsWith(y)).length; }
    k = Math.max(10, k || 126);
    const bars = [];
    for (let i = Math.max(0, n - k); i < n; i++) bars.push({ a: i, b: i, o: s.o[i], h: s.h[i], l: s.l[i], c: s.c[i], v: s.v[i] || 0 });
    return { bars };
  }
  function niceTicks(lo, hi, count) {
    const step0 = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(x => x >= step0) || 10 * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toFixed(10));
    return out;
  }
  const px = v => !fin(v) ? NA : Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : Math.abs(v) >= 1 ? v.toFixed(2) : String(+v.toPrecision(3));
  function logTicks(lo, hi, max) {
    for (const ms of [[1, 2, 5], [1, 3], [1]]) {
      const out = [];
      for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) {
        ms.forEach(m => { const v = m * Math.pow(10, k); if (v >= lo && v <= hi) out.push(+v.toPrecision(6)); });
      }
      if (out.length <= max) return out;
    }
    return [];
  }
  const axisFmt = v => Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 1 || !v ? v.toFixed(2) : String(+v.toPrecision(2));

  // Scale, guides and series for each study pane
  function paneSpec(key, at, n) {
    const span = keys => {
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j < n; j++) keys.forEach(k => { const v = at(k, j); if (fin(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
      return [lo, hi];
    };
    if (key === 'rsi') return { title: 'RSI 14', lo: 0, hi: 100, refs: [30, 70], band: [30, 70], lines: [['rsi', COL.line, 1.3]], fmt: f1,
      vals: j => { const v = at('rsi', j); return [[f1(v), v >= 70 ? COL.dn : v <= 30 ? COL.up : COL.text]]; } };
    if (key === 'macd') {
      const [a, b] = span(['macd', 'macd_sig', 'macd_hist']), m = Math.max(Math.abs(a), Math.abs(b)) * 1.1 || 1;
      return { title: 'MACD 12 26 9', lo: -m, hi: m, refs: [0], hist: 'macd_hist', lines: [['macd', COL.sma20, 1.3], ['macd_sig', COL.sma50, 1.3]], fmt: f2,
        vals: j => { const h = at('macd_hist', j); return [[f2(at('macd', j)), COL.sma20], [f2(at('macd_sig', j)), COL.sma50], [(h >= 0 ? '+' : '') + f2(h), h >= 0 ? COL.up : COL.dn]]; } };
    }
    if (key === 'stoch') return { title: 'Stoch 14 3', lo: 0, hi: 100, refs: [20, 80], band: [20, 80], lines: [['stoch_k', COL.line, 1.3], ['stoch_d', COL.sma50, 1.2]], fmt: f1,
      vals: j => [[f1(at('stoch_k', j)), COL.line], [f1(at('stoch_d', j)), COL.sma50]] };
    if (key === 'adx') {
      const [, b] = span(['adx', 'pdi', 'mdi']);
      return { title: 'ADX 14', lo: 0, hi: Math.max(50, b * 1.08), refs: [25], lines: [['pdi', COL.up, 1.1], ['mdi', COL.dn, 1.1], ['adx', COL.line, 1.5]], fmt: f1,
        vals: j => [[f1(at('adx', j)), COL.line], ['+DI ' + f1(at('pdi', j)), COL.up], ['−DI ' + f1(at('mdi', j)), COL.dn]] };
    }
    const [a, b] = span(['obv']), pd = (b - a) * 0.08 || 1;
    return { title: 'OBV', lo: a - pd, hi: b + pd, refs: [], lines: [['obv', COL.sma20, 1.4]], fmt: bigNum, vals: j => [[bigNum(at('obv', j)), COL.sma20]] };
  }

  function drawChart() {
    const wrap = root && root.querySelector('.tx-cv');
    if (!wrap || !data || !wrap.offsetParent) return;
    const canvas = wrap.querySelector('canvas');
    const src = source();
    const paneKeys = ['rsi', 'macd', 'stoch', 'adx', 'obv'].filter(k => on[k]);
    const W = wrap.clientWidth, small = W < 560;
    const AX = small ? 50 : 62, XB = 24, GAP = 12;
    const mainH = Math.round(small ? clamp(W * 0.78, 250, 380) : clamp(innerHeight * 0.46, 320, 520));
    const paneH = small ? 68 : 88;
    const H = mainH + paneKeys.length * (paneH + GAP) + XB, avail = H - XB;
    const DPR = window.devicePixelRatio || 1;
    wrap.style.height = H + 'px';
    canvas.width = W * DPR; canvas.height = H * DPR;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    wrap.classList.toggle('loading', !src);
    geo = null;
    if (!src || src.error) {
      if (src) {
        ctx.font = `500 13px Inter, sans-serif`; ctx.fillStyle = COL.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`No ${range} candles for ${opts.symbol} right now.`, W / 2, H / 2);
      }
      return;
    }
    const s = src.s, win = windowFor(range, src), B = win.bars, n = B.length;
    const at = (key, j) => (s[key] || [])[B[j].b];
    const pw = W - AX, step = pw / n, X = j => (j + 0.5) * step;
    const font = (w = 500) => { ctx.font = `${w} ${small ? 10 : 11}px Inter, sans-serif`; };
    font(); ctx.textBaseline = 'middle';

    // price pane scale
    const volH = on.volume ? Math.round(mainH * 0.16) : 0;
    const pr = { y0: 18, y1: mainH - volH - 6 };
    let lo = Infinity, hi = -Infinity;
    const take = v => { if (fin(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
    B.forEach((b, j) => {
      take(b.h); take(b.l);
      ['sma20', 'sma50', 'sma200', 'vwap'].forEach(k => { if (on[k]) take(at(k, j)); });
      if (on.bands) { take(at('bb_up', j)); take(at('bb_lo', j)); }
    });
    // All time spans decades of growth: a log scale keeps the early years readable
    const logY = range === 'ALL' && lo > 0 && hi / lo > 8;
    if (logY) { lo /= 1.06; hi *= 1.06; } else { const pad = (hi - lo) * 0.04 || 1; lo -= pad; hi += pad; }
    const f = logY ? Math.log : v => v, fLo = f(lo), fHi = f(hi);
    const Y = v => pr.y0 + (1 - (f(v) - fLo) / (fHi - fLo)) * (pr.y1 - pr.y0);
    const Yinv = y => { const u = fLo + (1 - (y - pr.y0) / (pr.y1 - pr.y0)) * (fHi - fLo); return logY ? Math.exp(u) : u; };

    // axis tags: nearest two swing supports and resistances, spread so they don't overlap; the last close stays put
    const L = data.levels;
    const pick = (arr, side) => arr.filter(x => x.kind === 'swing').slice(0, 2).map(x => ({ ...x, side }));
    const lvls = on.levels && !logY ? [...pick(L.resistances, 'res'), ...pick(L.supports, 'sup')].filter(x => x.price >= lo && x.price <= hi) : [];
    const tagFmt = v => !logY && hi - lo < 40 && px(v).length <= (small ? 6 : 7) ? px(v) : axisFmt(v);
    const ly = Math.round(Y(B[n - 1].c)) + 0.5;
    const tags = lvls.map(x => ({ y: Math.round(Y(x.price)) + 0.5, text: tagFmt(x.price), fg: x.side === 'res' ? COL.dn : COL.up, bg: 'rgba(11,13,17,0.92)' }));
    tags.filter(t => t.y < ly).sort((a, b) => b.y - a.y).reduce((lim, t) => (t.y = Math.min(t.y, lim - 19)), ly);
    tags.filter(t => t.y >= ly).sort((a, b) => a.y - b.y).reduce((lim, t) => (t.y = Math.max(t.y, lim + 19)), ly);
    const tagYs = tags.map(t => t.y).concat(ly);

    // grid + price axis (tick labels give way to tags)
    ctx.strokeStyle = COL.grid; ctx.lineWidth = 1; ctx.fillStyle = COL.faint; ctx.textAlign = 'left';
    (logY ? logTicks(lo, hi, small ? 5 : 8) : niceTicks(lo, hi, small ? 4 : 6)).forEach(v => {
      const y = Math.round(Y(v)) + 0.5;
      if (y < pr.y0 - 4 || y > pr.y1 + 4) return;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
      if (!tagYs.some(t => Math.abs(t - y) < 16)) ctx.fillText(logY ? String(+v.toPrecision(3)) : axisFmt(v), pw + 8, y);
    });
    // time axis: months / quarters / years for daily candles and up; hours, days or months for intraday ones
    let lastX = -1e9;
    let markAt;
    if (!intra(src.iv)) {
      const dateAt = src.daily ? j => s.d[B[j].a] : j => s.D[j];
      const spanMs = Date.parse(dateAt(n - 1)) - Date.parse(dateAt(0));
      const byYear = spanMs > 2.5 * 365 * 864e5, byQuarter = !byYear && spanMs > 400 * 864e5;
      markAt = j => {
        const d = dateAt(j), p = dateAt(j - 1);
        const newYear = d.slice(0, 4) !== p.slice(0, 4), newMonth = d.slice(5, 7) !== p.slice(5, 7);
        const mark = byYear ? newYear : byQuarter ? newMonth && (+d.slice(5, 7) - 1) % 3 === 0 : newMonth;
        return mark && (newYear || byYear ? d.slice(0, 4) : day(d, { month: 'short' }));
      };
    } else {
      const P = src.P, days = new Set(s.D).size;
      markAt = j => {
        const p = P[j], q = P[j - 1];
        if (days <= 1) return p.hour !== q.hour && `${p.hour} ${p.dayPeriod}`;
        if (p.day === q.day) return false;
        if (days <= 7) return `${p.weekday} ${p.day}`;
        if (days <= 70) return `${p.month} ${p.day}`;
        return p.month !== q.month && (p.year !== q.year ? p.year : p.month);
      };
    }
    for (let j = 1; j < n; j++) {
      const text = markAt(j);
      if (!text || X(j) - lastX < (small ? 44 : 60) || X(j) > pw - 20) continue;
      lastX = X(j);
      ctx.strokeStyle = COL.grid; ctx.beginPath(); ctx.moveTo(Math.round(X(j)) + 0.5, 0); ctx.lineTo(Math.round(X(j)) + 0.5, avail); ctx.stroke();
      ctx.fillStyle = COL.faint; ctx.textAlign = 'center';
      ctx.fillText(text, X(j), H - XB / 2 + 2);
    }

    if (on.bands) {
      ctx.fillStyle = 'rgba(148,163,184,0.07)';
      ctx.beginPath();
      let started = false;
      B.forEach((b, j) => { const v = at('bb_up', j); if (fin(v)) { started ? ctx.lineTo(X(j), Y(v)) : ctx.moveTo(X(j), Y(v)); started = true; } });
      for (let j = n - 1; j >= 0; j--) { const v = at('bb_lo', j); if (fin(v)) ctx.lineTo(X(j), Y(v)); }
      ctx.closePath(); ctx.fill();
      line(ctx, n, j => at('bb_up', j), X, Y, 'rgba(148,163,184,0.45)', 1);
      line(ctx, n, j => at('bb_lo', j), X, Y, 'rgba(148,163,184,0.45)', 1);
    }
    if (on.volume) {
      const vs = B.map(b => b.v).filter(v => v > 0).sort((a, b) => a - b);
      const cap = (vs[Math.floor(vs.length * 0.97)] || 1) * 1.15, bw = Math.max(1, step * 0.7);
      B.forEach((b, j) => {
        const h = Math.min(1, b.v / cap) * volH;
        ctx.fillStyle = b.c >= b.o ? 'rgba(61,187,106,0.28)' : 'rgba(240,112,95,0.28)';
        ctx.fillRect(X(j) - bw / 2, mainH - h, bw, h);
      });
    }
    lvls.forEach(x => {
      const y = Math.round(Y(x.price)) + 0.5;
      ctx.strokeStyle = x.side === 'res' ? COL.dn : COL.up; ctx.globalAlpha = 0.55; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    });
    if (on.sma200) line(ctx, n, j => at('sma200', j), X, Y, COL.sma200, 1.5);
    if (on.sma50) line(ctx, n, j => at('sma50', j), X, Y, COL.sma50, 1.5);
    if (on.sma20) line(ctx, n, j => at('sma20', j), X, Y, COL.sma20, 1.2);
    if (on.vwap && s.vwap) line(ctx, n, j => at('vwap', j), X, Y, COL.vwap, 1.3);

    // candles (high-low bars when too thin)
    const bodyW = Math.max(1, Math.min(14, step * 0.66));
    B.forEach((b, j) => {
      const c = b.c >= b.o ? COL.up : COL.dn, x = Math.round(X(j)) + 0.5;
      ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, Y(b.h)); ctx.lineTo(x, Y(b.l)); ctx.stroke();
      if (bodyW >= 2) {
        const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
        ctx.fillRect(Math.round(X(j) - bodyW / 2), Math.round(y1), Math.round(bodyW), Math.max(1, Math.round(y2 - y1)));
      }
    });

    // golden / death crosses of the daily 50- and 200-day averages: a ring, named on hover. Daily charts put it
    // on the 50-day line; intraday, weekly and monthly charts on the close of that day's last candle.
    const marks = [], DS = data.series;
    (data.crosses || []).forEach(cr => {
      const date = DS.d[cr.i], v = DS.sma50[cr.i], golden = cr.kind === 'golden';
      let j = -1;
      if (src.daily) j = B.findIndex(b => cr.i >= b.a && cr.i <= b.b);
      else if (intra(src.iv)) j = s.D.lastIndexOf(date);
      else if (date >= s.D[0]) for (let k = n - 1; k >= 0; k--) if (s.D[k] <= date) { j = k; break; }
      if (j < 0) return;
      if (src.daily && !(fin(v) && v >= lo && v <= hi)) return;
      const y = src.daily ? Y(v) : Y(B[j].c);
      ctx.strokeStyle = golden ? COL.up : COL.dn; ctx.lineWidth = 2; ctx.fillStyle = COL.bg;
      ctx.beginPath(); ctx.arc(X(j), y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1;
      marks.push({ x: X(j), y, golden, date, daily: src.daily });
      if (flash && date === data.patterns.cross.date) {
        const ph = ((performance.now() - flash) % 900) / 900;
        ctx.strokeStyle = golden ? COL.up : COL.dn; ctx.globalAlpha = 1 - ph; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(X(j), y, 6 + ph * 16, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = 1;
      }
    });

    // last close
    const lc = B[n - 1].c, pv = s.c[B[n - 1].b - 1], prev = fin(pv) ? pv : fin(s.base) ? s.base : B[n - 1].o, lcol = lc >= prev ? COL.up : COL.dn;
    ctx.strokeStyle = lcol; ctx.globalAlpha = 0.7; ctx.setLineDash([1, 3]);
    ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(pw, ly); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    tags.forEach(t => axisTag(ctx, pw, t.y, t.text, t.fg, t.bg, AX));
    axisTag(ctx, pw, ly, tagFmt(lc), COL.bg, lcol, AX);

    // study panes
    const j0 = hoverI != null && hoverI < n ? hoverI : n - 1;
    const label = (y, parts) => {
      let w = 0;
      parts.forEach(([t, , b]) => { font(b ? 600 : 500); w += ctx.measureText(t).width + 8; });
      ctx.fillStyle = 'rgba(11,13,17,0.82)'; rr(ctx, 0, y - 9, w + 4, 18, 4); ctx.fill();
      let x = 2;
      parts.forEach(([t, c, b]) => { font(b ? 600 : 500); ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.fillText(t, x, y); x += ctx.measureText(t).width + 8; });
      font();
    };
    const panes = paneKeys.map((k, i) => {
      const y0 = mainH + GAP + i * (paneH + GAP), y1 = y0 + paneH, sp = paneSpec(k, at, n);
      const Yp = v => y0 + 4 + (1 - (v - sp.lo) / (sp.hi - sp.lo)) * (paneH - 8);
      if (sp.band) { ctx.fillStyle = 'rgba(255,255,255,0.025)'; ctx.fillRect(0, Yp(sp.band[1]), pw, Yp(sp.band[0]) - Yp(sp.band[1])); }
      sp.refs.forEach(v => {
        const y = Math.round(Yp(v)) + 0.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.setLineDash(v === 0 ? [] : [3, 4]);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = COL.faint; ctx.textAlign = 'left'; ctx.fillText(String(v), pw + 8, y);
      });
      if (sp.hist) {
        const hw = Math.max(1, step * 0.6), z = Yp(0);
        B.forEach((b, j) => {
          const v = at(sp.hist, j);
          if (!fin(v)) return;
          ctx.fillStyle = v >= 0 ? 'rgba(61,187,106,0.55)' : 'rgba(240,112,95,0.55)';
          ctx.fillRect(X(j) - hw / 2, Math.min(z, Yp(v)), hw, Math.max(1, Math.abs(Yp(v) - z)));
        });
      }
      sp.lines.forEach(([k2, c, w]) => line(ctx, n, j => at(k2, j), X, Yp, c, w));
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath(); ctx.moveTo(0, Math.round(y0 - GAP / 2) + 0.5); ctx.lineTo(W, Math.round(y0 - GAP / 2) + 0.5); ctx.stroke();
      label(y0 + 8, [[sp.title, COL.muted], ...sp.vals(j0).map(([t, c]) => [t, c, true])]);
      return { y0, y1, toV: y => sp.lo + (1 - (y - y0 - 4) / (paneH - 8)) * (sp.hi - sp.lo), fmt: sp.fmt };
    });
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath(); ctx.moveTo(0, avail + 0.5); ctx.lineTo(W, avail + 0.5); ctx.stroke();

    geo = { pw, step, n, marks };

    // crosshair
    if (hoverI != null && hoverI < n) {
      const x = Math.round(X(hoverI)) + 0.5;
      ctx.strokeStyle = 'rgba(208,213,221,0.45)'; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, avail); ctx.stroke();
      if (hoverY != null && hoverY < avail) { ctx.beginPath(); ctx.moveTo(0, Math.round(hoverY) + 0.5); ctx.lineTo(pw, Math.round(hoverY) + 0.5); ctx.stroke(); }
      ctx.setLineDash([]);
      if (hoverY != null) {
        let val = null;
        if (hoverY >= pr.y0 && hoverY <= pr.y1) val = tagFmt(Yinv(hoverY));
        const p = panes.find(q => hoverY >= q.y0 && hoverY <= q.y1);
        if (p) val = p.fmt(p.toV(hoverY));
        if (val != null) axisTag(ctx, pw, hoverY, val, COL.bg, '#d0d5dd', AX);
      }
      const b = B[hoverI];
      const txt = !src.daily ? extWhen(src, hoverI) : day(s.d[b.b], { weekday: 'short', month: 'short', day: 'numeric', year: '2-digit' });
      font(600);
      const tw = ctx.measureText(txt).width + 14, tx = clamp(x - tw / 2, 0, pw - tw);
      ctx.fillStyle = '#d0d5dd'; rr(ctx, tx, avail + 3, tw, 19, 5); ctx.fill();
      ctx.fillStyle = COL.bg; ctx.textAlign = 'center'; ctx.fillText(txt, tx + tw / 2, avail + 13);
    }
  }

  function line(ctx, n, f, X, Y, color, w) {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineJoin = 'round';
    ctx.beginPath();
    let pen = false;
    for (let j = 0; j < n; j++) {
      const v = f(j);
      if (!fin(v)) { pen = false; continue; }
      pen ? ctx.lineTo(X(j), Y(v)) : ctx.moveTo(X(j), Y(v));
      pen = true;
    }
    ctx.stroke(); ctx.lineWidth = 1;
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function axisTag(ctx, pw, y, text, fg, bg, AX) {
    ctx.font = `600 ${AX < 60 ? 10 : 11}px Inter, sans-serif`;
    const w = Math.min(AX - 2, ctx.measureText(text).width + 12);
    ctx.fillStyle = bg; rr(ctx, pw + 2, y - 9, w, 18, 4); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(text, pw + 8, y);
    ctx.font = `500 ${AX < 60 ? 10 : 11}px Inter, sans-serif`;
  }

  function bindChart() {
    const canvas = root.querySelector('.tx-cv canvas');
    const at = (cx, cy) => {
      if (!geo) return;
      const r = canvas.getBoundingClientRect(), x = cx - r.left;
      hoverY = cy - r.top;
      hoverI = x > geo.pw ? geo.n - 1 : clamp(Math.floor(x / geo.step), 0, geo.n - 1);
      drawChart(); readout();
      // name a golden / death cross ring when the pointer is on it
      const m = geo && geo.marks.find(q => Math.hypot(q.x - x, q.y - hoverY) < 10);
      tip.hidden = !m;
      canvas.style.cursor = m ? 'help' : '';
      if (m) {
        tip.innerHTML = `<span><b class="${m.golden ? 'up' : 'dn'}">${m.golden ? 'Golden cross' : 'Death cross'}</b> · ${day(m.date)}</span>`
          + `<span class="tx-tip-d">${m.daily ? '50-day' : 'Daily 50-day'} average crossed ${m.golden ? 'above' : 'below'} the 200-day</span>`;
        tip.style.left = clamp(m.x - tip.offsetWidth / 2, 0, canvas.clientWidth - tip.offsetWidth) + 'px';
        tip.style.top = (m.y - 12) + 'px';
      }
    };
    const tip = root.querySelector('.tx-cv-tip');
    const off = () => { hoverI = null; hoverY = null; tip.hidden = true; drawChart(); readout(); };
    canvas.addEventListener('mousemove', e => at(e.clientX, e.clientY));
    canvas.addEventListener('mouseleave', off);
    canvas.addEventListener('touchstart', e => at(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
    canvas.addEventListener('touchmove', e => at(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
    canvas.addEventListener('touchend', off);
  }

  // Average values and the bar's OHLC above the chart; the page header's price while hovering
  function readout() {
    const el = root && root.querySelector('#tx-read'), lg = root && root.querySelector('#tx-leg');
    if (!el || !data) return;
    const src = source();
    if (!src || src.error) { el.innerHTML = ''; lg.innerHTML = ''; if (opts.onHover) opts.onHover(null); return; }
    const s = src.s, win = windowFor(range, src), B = win.bars, n = B.length;
    const j = hoverI != null && hoverI < n ? hoverI : n - 1;
    const b = B[j], pc = j ? B[j - 1].c : s.c[b.a - 1], prevC = fin(pc) ? pc : fin(s.base) ? s.base : b.o;
    const chg = (b.c / prevC - 1) * 100;
    el.innerHTML = `<span>O <b>${px(b.o)}</b></span><span>H <b>${px(b.h)}</b></span><span>L <b>${px(b.l)}</b></span><span>C <b class="${dir(chg)}">${px(b.c)}</b></span>`
      + `<span class="${dir(chg)}">${sgn(chg, 2)}</span><span>Vol <b>${bigNum(b.v)}</b></span>`;
    lg.innerHTML = [['sma20', 'MA20'], ['sma50', 'MA50'], ['sma200', 'MA200'], ['vwap', 'VWAP']].filter(([k]) => on[k] && s[k] && B.some(q => fin(s[k][q.b])))   // an average that starts later shows a dash before it, so the row never gets shorter
      .map(([k, l]) => `<span><i style="background:${COL[k]}"></i>${l} <b>${fin(s[k][b.b]) ? px(s[k][b.b]) : '–'}</b></span>`).join('')
      + (on.bands && B.some(q => fin(s.bb_up[q.b])) ? `<span><i style="background:${COL.band}"></i>BB <b>${fin(s.bb_up[b.b]) ? `${px(s.bb_lo[b.b])}–${px(s.bb_up[b.b])}` : '–'}</b></span>` : '');
    if (!opts.onHover) return;
    if (hoverI == null) { opts.onHover(null); return; }
    const base = !src.daily && fin(s.base) ? s.base : B[0].c;
    const lbl = !src.daily ? extWhen(src, j, true) : day(s.d[b.b]);
    opts.onHover({ price: b.c, chg: b.c - base, pct: (b.c / base - 1) * 100, label: `${lbl}, Vol ${bigNum(b.v)}` });
  }
})();
