/* Technicals mode for the stock page (stock.html).
   A candlestick chart with RSI and MACD panes, KEYN's backtested technical rating, and readings for
   trend, momentum, volume, volatility, relative strength, levels, a trade frame and patterns.
   Data: /api/stock/<sym>/technicals. stock.js drives it: KeynTech.mount / setRange / redraw / unmount. */
(() => {
  'use strict';

  const NA = '—';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tipAttr = t => t ? ` data-tip="${esc(t)}" tabindex="0"` : '';
  const fin = v => v != null && isFinite(v);
  const sgn = (v, dp = 1, suf = '%') => !fin(v) ? NA : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dp) + suf;
  const dir = v => !fin(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'dn';
  const VCLS = { bullish: 'up', bearish: 'dn', neutral: '' };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const day = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) =>
    new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  function bigNum(v) {
    if (!fin(v)) return NA;
    const a = Math.abs(v);
    return a >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(Math.round(v));
  }

  // Colours on the dark page. Up/down match the KEYN rating meter; overlays are distinct on black.
  const COL = {
    up: '#3dbb6a', dn: '#f0705f', sma20: '#60a5fa', sma50: '#f5b546', sma200: '#c084fc', band: '#94a3b8',
    text: '#f2f4f7', muted: '#98a2b3', faint: '#667085', grid: 'rgba(255,255,255,0.06)', line: '#e4e7ec',
    accent: '#34b883', spy: '#98a2b3',
  };
  const OVERLAYS = [
    ['sma20', '20-day', COL.sma20, 'Average close of the last 20 sessions.'],
    ['sma50', '50-day', COL.sma50, 'Average close of the last 50 sessions.'],
    ['sma200', '200-day', COL.sma200, 'Average close of the last 200 sessions: the long-term trend line.'],
    ['bands', 'Bands', COL.band, 'Bollinger Bands: two standard deviations around the 20-day average. Most closes land inside them.'],
    ['levels', 'Levels', '#d0d5dd', 'The nearest support (below) and resistance (above) from past swing highs and lows.'],
    ['volume', 'Volume', '#667085', 'Shares traded each session.'],
  ];
  const OV_KEY = 'keyn.tx.overlays';
  const ov = { sma20: true, sma50: true, sma200: true, bands: false, levels: true, volume: true };
  try { Object.assign(ov, JSON.parse(localStorage.getItem(OV_KEY) || '{}')); } catch (e) { /* private mode */ }

  // What each reading measures (shown on hover, after the reading itself)
  const WHAT = {
    vs_sma20: 'The 20-day average tracks the short-term trend.',
    vs_sma50: 'The 50-day average tracks the medium-term trend.',
    vs_sma200: 'The 200-day average is the most watched long-term trend line.',
    ma_cross: 'Golden: the 50-day average is above the 200-day. Death: below it.',
    slope200: 'Whether the long-term average itself is rising or falling.',
    adx: 'ADX measures how strong a trend is, not its direction. Under 20: no trend. Over 25: a strong one.',
    cloud: 'Ichimoku cloud: support and resistance built from past highs and lows, shifted forward.',
    structure: 'Compares the last two swing highs and the last two swing lows.',
    range52: 'Where price sits between its 52-week low (0%) and high (100%).',
    rsi: 'Relative Strength Index: 14-day momentum from 0 to 100. Over 70 is overbought, under 30 oversold.',
    macd: 'MACD: the 12-day average minus the 26-day, against its 9-day signal line. The bar scales the gap to the daily range.',
    stoch: 'Stochastic: where the close sits in its 14-day range, from 0 (the low) to 100 (the high).',
    cci: 'Commodity Channel Index: how far the price is from its 20-day average, in units of its usual deviation.',
    willr: 'Williams %R: where the close sits in its 14-day range, from −100 (the low) to 0 (the high).',
    roc3m: 'Total return over the last three months, dividends included.',
    bb: 'Bollinger Bands sit two standard deviations around the 20-day average. %B: 0 is the lower band, 1 the upper.',
    updown: 'Volume on up days divided by volume on down days, over 50 sessions.',
    obv: 'On-balance volume adds each up day’s volume and subtracts each down day’s.',
    cmf: 'Chaikin Money Flow, from −1 to +1: where each close lands in its daily range, weighted by volume.',
    mfi: 'Money Flow Index, 0 to 100: RSI weighted by volume. Over 80 is overbought, under 20 oversold.',
    lastvol: 'The latest session’s volume against its 50-day average.',
    rs: 'Return against the S&P 500 over the last 3 and 6 months, averaged.',
  };
  const SECTIONS = [
    ['trend', 'Trend', 'Is the price moving up, down or sideways, and how firmly?'],
    ['momentum', 'Momentum', 'How fast the price is moving and whether it is stretched.'],
    ['volume', 'Volume & money flow', 'Whether trading volume backs the price move.'],
    ['volatility', 'Volatility & risk', 'How much the price swings and how far it has fallen.'],
    ['relative', 'vs S&P 500', 'Return against the S&P 500 over each period.'],
  ];
  const BARS = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '5Y': 1260 };

  let root = null, opts = {}, data = null, range = '6M', req = 0;
  let hoverI = null, hoverY = null, geo = null, lvlTab = 'levels';
  let sparks = [];
  const cache = {};
  const money = v => (opts.money ? opts.money(v) : fin(v) ? '$' + v.toFixed(2) : NA);

  // ── Public API ───────────────────────────────────────────────────────────
  function mount(el, o) {
    root = el; opts = o || {}; range = opts.range || '6M';
    hoverI = null; sparks = [];
    root.innerHTML = skeleton();
    const id = ++req;
    const sym = opts.symbol;
    (cache[sym] ? Promise.resolve(cache[sym]) : fetch(`/api/stock/${encodeURIComponent(sym)}/technicals`).then(r => {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    })).then(d => {
      if (id !== req) return;
      cache[sym] = d; data = d;
      render();
    }).catch(() => {
      if (id !== req) return;
      root.innerHTML = `<div class="tx-empty">Technicals aren’t available for ${esc(sym)}.</div>`;
    });
  }
  function unmount() {
    req++;
    if (root) root.innerHTML = '';
    root = null; data = null; sparks = []; geo = null; hoverI = null;
  }
  function setRange(r) {
    range = r; hoverI = null;
    if (opts.onHover) opts.onHover(null);
    drawChart(); readout();
  }
  function redraw() {
    if (!root || !data) return;
    drawChart();
    sparks.forEach(([box, cfg]) => spark(box, cfg));
  }
  window.KeynTech = { mount, unmount, setRange, redraw };

  function skeleton() {
    return `<div class="tx-chart"><div class="tx-bar"><i class="ksk" style="width:300px;height:26px;border-radius:999px"></i></div>
      <div class="tx-cv tx-cv-skel"><div class="sk-chart-skel"><svg viewBox="0 0 400 100" preserveAspectRatio="none"><path d="M0 86 C20 92 30 70 48 64 S70 44 88 40 104 52 122 30 C150 12 170 16 196 14 S230 22 262 20 300 26 330 18 372 20 400 16 V100 H0Z"/></svg></div></div></div>
      <div class="tx-top"><div class="tx-skel-card"></div><div class="tx-sum">${'<div class="tx-skel-card sm"></div>'.repeat(4)}</div></div>`;
  }

  // ── Page ─────────────────────────────────────────────────────────────────
  function render() {
    const d = data;
    sparks = [];
    root.innerHTML = `
      <div class="tx-chart">
        <div class="tx-bar">
          <div class="tx-ov">${OVERLAYS.map(([k, l, c, t]) =>
            `<button type="button" class="tx-chip${ov[k] ? ' on' : ''}" data-ov="${k}" title="${esc(t)}"><i style="background:${c}"></i>${l}</button>`).join('')}</div>
          <div class="tx-read" id="tx-read"></div>
        </div>
        <div class="tx-cv"><canvas aria-label="Price chart with RSI and MACD"></canvas></div>
      </div>
      <div class="tx-top">
        ${ratingCard(d.rating)}
        <div class="tx-side">
          <div class="tx-sum">${summaryTiles(d)}</div>
          <ul class="tx-notes">${(d.notes || []).map(n => `<li><b>${esc(n.title)}</b>${esc(n.text)}</li>`).join('')}</ul>
        </div>
      </div>
      <div class="tx-grid">
        ${trendSec(d)}${momentumSec(d)}${volumeSec(d)}${volatilitySec(d)}${relativeSec(d)}${levelsSec(d)}${tradeSec(d)}${patternsSec(d)}
      </div>
      <p class="tx-foot">Daily prices through ${day(d.as_of)}. Only the technical rating has been backtested; the other readings describe the chart.</p>`;

    root.querySelector('.tx-ov').addEventListener('click', e => {
      const b = e.target.closest('[data-ov]');
      if (!b) return;
      ov[b.dataset.ov] = !ov[b.dataset.ov];
      b.classList.toggle('on', ov[b.dataset.ov]);
      try { localStorage.setItem(OV_KEY, JSON.stringify(ov)); } catch (er) { /* ignore */ }
      drawChart();
    });
    root.querySelector('.tx-lv-tabs')?.addEventListener('click', e => {
      const t = e.target.closest('.pp-tab');
      if (!t) return;
      lvlTab = t.dataset.lv;
      root.querySelectorAll('.tx-lv-tabs .pp-tab').forEach(x => x.classList.toggle('active', x === t));
      root.querySelector('#tx-ladder').innerHTML = ladder(d);
    });
    bindChart();
    root.querySelectorAll('[data-spark]').forEach(box => {
      const cfg = SPARKS[box.dataset.spark] && SPARKS[box.dataset.spark](d);
      if (cfg) { sparks.push([box, cfg]); spark(box, cfg); }
    });
    drawChart();
    readout();
  }

  // ── Rating (KEYN's backtested technical rating) ──────────────────────────
  function ratingCard(t) {
    if (!t) {
      const all = Object.values(data.tally || {}).reduce((a, c) => ({ b: a.b + c.bullish, s: a.s + c.bearish, n: a.n + c.neutral }), { b: 0, s: 0, n: 0 });
      return `<section class="tx-rate"><div class="tx-rate-h"><span class="tx-cap">Signals</span></div>
        <div class="tx-rate-v ${all.b > all.s ? 'b' : all.s > all.b ? 's' : 'h'}">${all.b} bullish · ${all.s} bearish</div>
        ${balance({ bullish: all.b, bearish: all.s, neutral: all.n }, true)}
        <p class="tx-note">No technical rating for this symbol yet.</p></section>`;
    }
    const Z = opts.zones || [], CLS = opts.ratingCls || {}, PARTS = opts.parts || {};
    const on = Z.findIndex(([, a, b]) => t.rating >= a && (t.rating < b || b === 5));
    const meter = `<div class="sk-rx-m"><b class="sk-rx-dot" style="left:${(t.rating - 1) / 4 * 100}%"></b>${Z.map(([l], i) =>
      `<div class="sk-rx-s ${CLS[l]}${i === on ? ' on' : ''}"><i></i><span>${l}</span></div>`).join('')}</div>`;
    const parts = Object.entries(PARTS).map(([k, [name, fmt, tip]]) => {
      const p = t.parts && t.parts[k], v = t.raw && t.raw[k];
      if (p == null || v == null) return '';
      return `<div class="tx-part"><span class="sk-dotted"${tipAttr(tip + ' Now: ' + fmt(v) + '.')}>${name}</span>
        <div class="sk-gx-bar ${p >= 0.6 ? 'up' : p < 0.4 ? 'dn' : ''}"><i style="width:${Math.max(2, p * 100)}%"></i></div>
        <span class="tx-part-p">Beats <b>${Math.round(p * 100)}%</b></span></div>`;
    }).join('');
    const b = t.backtest || {}, br = b.beat_6m || {};
    const tip = `Price trend and risk ranked against all US stocks, from 1 (Strong Sell) to 5 (Strong Buy). In ${b.period || 'past'} tests, Strong Buy stocks beat the typical stock over the next 6 months ${Math.round((br['Strong Buy'] || 0) * 100)}% of the time; Strong Sell ${Math.round((br['Strong Sell'] || 0) * 100)}%.`;
    return `<section class="tx-rate">
      <div class="tx-rate-h"><span class="tx-cap sk-dotted"${tipAttr(tip)}>Technical rating</span><span class="sk-rx-n"><b>${t.rating.toFixed(2)}</b>/5</span></div>
      <div class="tx-rate-v ${CLS[t.label] || 'h'}">${esc(t.label)}</div>
      ${meter}
      <div class="tx-parts">${parts}</div>
      ${(t.history || []).length > 20 ? `<div class="tx-spark tx-spark-rate" data-spark="rating"></div>` : ''}
    </section>`;
  }

  function summaryTiles(d) {
    const sig = k => d.signals.find(s => s.key === k);
    const tiles = [];
    const tile = (k, v, c, desc, tip) => tiles.push(`<div class="tx-tile"><span class="tx-cap${tip ? ' sk-dotted' : ''}"${tipAttr(tip)}>${k}</span><b class="tx-tile-v ${c}">${esc(v)}</b><span class="tx-tile-d">${desc}</span></div>`);
    const st = sig('structure'), s200 = sig('vs_sma200'), adx = sig('adx');
    const trendUp = s200 ? s200.score > 0 : null;
    const tv = st && st.value !== 'Widening' && st.value !== 'Narrowing' ? st.value : trendUp == null ? 'Mixed' : trendUp ? 'Long-term up' : 'Long-term down';
    tile('Trend', tv, st && st.score ? VCLS[st.verdict] : s200 ? VCLS[s200.verdict] : '',
      [s200 && `${s200.value} vs 200-day`, adx && `ADX ${adx.value}`].filter(Boolean).join(' · '),
      'Swing structure over about nine months, with price against its 200-day average and trend strength (ADX).');
    const rsi = sig('rsi'), macd = sig('macd');
    if (rsi) {
      const r = rsi.gauge ? rsi.gauge.v : +rsi.value;
      const z = r >= 70 ? 'Overbought' : r >= 55 ? 'Strong' : r > 45 ? 'Neutral' : r > 30 ? 'Weak' : 'Oversold';
      tile('Momentum', z, VCLS[rsi.verdict],
        `RSI ${rsi.value}${macd ? ` · MACD ${macd.score > 0 ? 'rising' : macd.score < 0 ? 'falling' : 'flat'}` : ''}`, WHAT.rsi);
    }
    const v = d.volatility || {};
    tile('Volatility', v.regime ? v.regime[0].toUpperCase() + v.regime.slice(1) : NA, v.regime === 'high' ? 'dn' : v.regime === 'low' ? 'up' : '',
      `±${fin(v.atr_pct) ? v.atr_pct.toFixed(1) : NA}% a day${fin(v.beta) ? ` · Beta ${v.beta.toFixed(2)}` : ''}`,
      'Recent volatility against this stock’s own past year. The daily figure is the average true range (ATR).');
    const rs = sig('rs');
    if (rs) {
      const r6 = d.relative && d.relative['6M'];
      tile('vs S&P 500', rs.score > 0 ? 'Leading' : rs.score < 0 ? 'Lagging' : 'In line', VCLS[rs.verdict],
        `${rs.value} pts${r6 ? ` · 6M ${sgn(r6.stock)} vs ${sgn(r6.spy)}` : ''}`, WHAT.rs);
    }
    return tiles.join('');
  }

  // ── Sections ─────────────────────────────────────────────────────────────
  function balance(t, big) {
    if (!t) return '';
    const n = t.bullish + t.bearish + t.neutral;
    if (!n) return '';
    return `<span class="tx-bal${big ? ' big' : ''}"${tipAttr(`${t.bullish} bullish · ${t.neutral} neutral · ${t.bearish} bearish`)}>${
      [['up', t.bullish], ['', t.neutral], ['dn', t.bearish]].filter(([, k]) => k).map(([c, k]) => `<i class="${c}" style="flex:${k}"></i>`).join('')}</span>`;
  }
  function sec(cat, body, extraCls = '') {
    const [, title, tip] = SECTIONS.find(s => s[0] === cat) || [cat, cat, ''];
    return `<section class="tx-sec ${extraCls}"><div class="tx-sec-h"><h3 class="tx-h sk-dotted"${tipAttr(tip)}>${esc(title)}</h3>${balance(data.tally[cat])}</div>${body}</section>`;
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
  function row(s, nameOverride) {
    const tip = [s.detail, WHAT[s.key]].filter(Boolean).join(' ');
    const chip = !s.gauge;
    return `<div class="tx-row"><span class="tx-k"><span class="sk-dotted"${tipAttr(tip)}>${esc(nameOverride || s.name)}</span></span>${gauge(s.gauge, s.verdict)}<b class="tx-v ${VCLS[s.verdict]}${chip ? ' chip' : ''}">${esc(s.value)}</b></div>`;
  }
  const rows = (cat, skip = []) => data.signals.filter(s => s.cat === cat && !skip.includes(s.key)).map(s => row(s)).join('');
  const NAMES = { vs_sma20: 'vs 20-day avg', vs_sma50: 'vs 50-day avg', vs_sma200: 'vs 200-day avg' };

  function trendSec(d) {
    const body = `<div class="tx-spark" data-spark="trend"></div>
      <div class="tx-leg"><span><i style="background:${COL.line}"></i>Price</span><span><i style="background:${COL.sma50}"></i>50-day</span><span><i style="background:${COL.sma200}"></i>200-day</span></div>
      <div class="tx-rows">${d.signals.filter(s => s.cat === 'trend').map(s => row(s, NAMES[s.key])).join('')}</div>`;
    return sec('trend', body);
  }
  function momentumSec(d) {
    const P = d.performance || {};
    const rets = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y'].filter(k => fin(P[k])).map(k => {
      const v = P[k], a = Math.min(1, Math.abs(v) / 40) * 0.32 + 0.06;
      return `<div class="tx-ret" style="background:${v >= 0 ? `rgba(61,187,106,${a})` : `rgba(240,112,95,${a})`}"><span>${k}</span><b>${sgn(v, Math.abs(v) >= 100 ? 0 : 1)}</b></div>`;
    }).join('');
    const nRet = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y'].filter(k => fin(P[k])).length;
    const body = `<div class="tx-rets" style="--n:${nRet}">${rets}</div>
      <div class="tx-spark" data-spark="stoch"></div>
      <div class="tx-leg"><span><i style="background:${COL.line}"></i>Stochastic %K</span><span><i style="background:${COL.sma50}"></i>%D</span><span class="tx-leg-z">20 / 80 bands</span></div>
      <div class="tx-rows">${rows('momentum')}</div>`;
    return sec('momentum', body);
  }
  function volumeSec(d) {
    const body = `<div class="tx-spark" data-spark="obv"></div>
      <div class="tx-leg"><span><i style="background:${COL.sma20}"></i>On-balance volume</span><span><i style="background:${COL.faint}"></i>Price</span></div>
      <div class="tx-rows">${rows('volume')}</div>`;
    return sec('volume', body);
  }
  function volatilitySec(d) {
    const v = d.volatility || {};
    const kpi = (k, val, sub, tip, c = '') => `<div class="tx-kpi"><span class="sk-dotted"${tipAttr(tip)}>${k}</span><b class="${c}">${val}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
    const kpis = [
      kpi('Daily range', money(v.atr), fin(v.atr_pct) ? `${v.atr_pct.toFixed(1)}% of price` : '', 'Average true range over 14 sessions: the typical high-to-low move in a day, gaps included.'),
      kpi('Volatility', fin(v.hv20) ? v.hv20.toFixed(0) + '%' : NA, fin(v.hv1y) ? `${v.hv1y.toFixed(0)}% over 1 year` : '', 'Annualised volatility of daily returns over the last 20 sessions, against the past year.', v.regime === 'high' ? 'dn' : ''),
      kpi('From 1Y high', sgn(v.dd), fin(v.max_dd) ? `Worst ${sgn(v.max_dd)}` : '', 'How far the price is below its highest close of the past year, and the deepest fall within that year.', dir(v.dd)),
      kpi('Beta', fin(v.beta) ? v.beta.toFixed(2) : NA, fin(v.corr) ? `Correlation ${v.corr.toFixed(2)}` : '', 'How much the stock moves for each 1% move in the S&P 500, from a year of daily returns. 1 moves with the market.'),
    ].join('');
    const hvRank = fin(v.hv_rank) ? row({ key: 'hvrank', name: 'Volatility rank', value: `${v.hv_rank.toFixed(0)}%`, verdict: 'neutral',
      detail: `Recent volatility is higher than on ${v.hv_rank.toFixed(0)}% of days in the past year.`,
      gauge: { v: v.hv_rank, lo: 0, hi: 100, mid: null, zones: [25, 75] } }) : '';
    const sq = fin(v.bandwidth_rank) ? row({ key: 'bbw', name: 'Band width', value: v.squeeze ? 'Squeeze' : `${v.bandwidth.toFixed(1)}%`, verdict: 'neutral',
      detail: v.squeeze ? 'The Bollinger Bands are narrower than on 90% of the last 126 days. Quiet stretches like this often end in a sharp move.'
        : `Narrower than on ${100 - v.bandwidth_rank}% of the last 126 days.`,
      gauge: { v: v.bandwidth_rank, lo: 0, hi: 100, mid: null, zones: [10, 90] } }) : '';
    const body = `<div class="tx-kpis tx-kpis-2">${kpis}</div>
      <div class="tx-spark" data-spark="dd"></div>
      <div class="tx-leg"><span><i style="background:${COL.dn}"></i>Below 1-year high</span></div>
      <div class="tx-rows">${rows('volatility')}${hvRank}${sq}</div>`;
    return sec('volatility', body);
  }
  function relativeSec(d) {
    const R = d.relative || {};
    const per = ['1M', '3M', '6M', 'YTD', '1Y'].filter(k => R[k] && fin(R[k].excess)).map(k => {
      const r = R[k];
      return row({ key: 'rel', name: k === 'YTD' ? 'Year to date' : { '1M': '1 month', '3M': '3 months', '6M': '6 months', '1Y': '1 year' }[k],
        value: `${sgn(r.excess, 1, '')} pts`, verdict: r.excess > 1 ? 'bullish' : r.excess < -1 ? 'bearish' : 'neutral',
        detail: `${data.symbol} ${sgn(r.stock)} vs the S&P 500 ${sgn(r.spy)}.`, gauge: { v: r.excess, lo: -30, hi: 30, mid: 0 } });
    }).join('');
    if (!per) return '';
    const body = `<div class="tx-spark" data-spark="rel"></div>
      <div class="tx-leg"><span><i style="background:${COL.line}"></i>${esc(data.symbol)}</span><span><i style="background:${COL.spy}"></i>S&amp;P 500</span><span class="tx-leg-z">Growth of 100, past year</span></div>
      <div class="tx-rows">${per}</div>`;
    return sec('relative', body);
  }

  // Key levels: support/resistance, pivots, Fibonacci, as a price ladder around the last close
  function levelsSec(d) {
    const body = `<div class="pp-time-tabs tx-lv-tabs">${[['levels', 'Support & resistance'], ['pivots', 'Pivots'], ['fib', 'Fibonacci']].map(([k, l]) =>
      `<span class="pp-tab${k === lvlTab ? ' active' : ''}" data-lv="${k}">${l}</span>`).join('')}</div>
      <div class="tx-ladder" id="tx-ladder">${ladder(d)}</div>`;
    return `<section class="tx-sec"><div class="tx-sec-h"><h3 class="tx-h sk-dotted"${tipAttr('Prices where the stock has turned before, or that traders watch. Support sits below the price, resistance above.')}>Key levels</h3></div>${body}</section>`;
  }
  function ladder(d) {
    const L = d.levels, price = d.price;
    let list = [], note = '';
    if (lvlTab === 'levels') {
      list = [...L.resistances.map(x => ({ ...x, side: 'res' })), ...L.supports.map(x => ({ ...x, side: 'sup' }))];
      note = `52-week range ${money(L.low_52w)} – ${money(L.high_52w)}`;
    } else if (lvlTab === 'pivots') {
      list = Object.entries(L.pivots).map(([k, p]) => ({ price: p, label: k === 'P' ? 'Pivot' : k, side: p >= price ? 'res' : 'sup', kind: 'pivot' }));
      note = 'Floor pivots from the last full session’s high, low and close.';
    } else {
      list = L.fib.map(f => ({ price: f.price, label: `${(f.ratio * 100).toFixed(1).replace('.0', '')}%`, side: f.price >= price ? 'res' : 'sup', kind: 'fib' }));
      note = `Retracements of the move from ${money(L.fib_from)} to ${money(L.fib_to)}.`;
    }
    list = list.filter(x => fin(x.price)).map(x => ({ ...x, dist: (x.price / price - 1) * 100 }));
    const maxD = Math.max(4, ...list.map(x => Math.min(30, Math.abs(x.dist))));
    const dots = x => x.kind === 'swing' ? `<span class="tx-dots" title="${x.touches} touch${x.touches === 1 ? '' : 'es'}">${[1, 2, 3].map(k => `<i class="${k <= Math.min(3, x.touches) ? 'on' : ''}"></i>`).join('')}</span>` : '';
    const item = x => `<div class="tx-lv ${x.side}"><b>${money(x.price)}</b><span class="tx-lv-l">${esc(x.label)}${dots(x)}</span>
      <span class="tx-lv-bar"><i style="width:${Math.min(100, Math.abs(x.dist) / maxD * 100)}%"></i></span><span class="tx-lv-d">${sgn(x.dist)}</span></div>`;
    const above = list.filter(x => x.price >= price).sort((a, b) => b.price - a.price);
    const below = list.filter(x => x.price < price).sort((a, b) => b.price - a.price);
    return above.map(item).join('') + `<div class="tx-lv now"><b>${money(price)}</b><span class="tx-lv-l">Last close</span><span></span><span class="tx-lv-d"></span></div>`
      + below.map(item).join('') + `<p class="tx-lv-note">${note}</p>`;
  }

  // Trade frame: an ATR stop under support and targets at resistance, drawn as a risk/reward bar
  function tradeSec(d) {
    const t = d.trade, price = d.price;
    if (!t || !fin(t.stop) || !fin(t.t2)) return '';
    const lo = t.stop - (t.t2 - t.stop) * 0.04, hi = t.t2 + (t.t2 - t.stop) * 0.04;
    const p = v => clamp((v - lo) / (hi - lo) * 100, 0, 100);
    const mark = (v, k, c) => `<span class="tx-rr-m ${c}${p(v) < 10 ? ' l' : p(v) > 90 ? ' r' : ''}" style="left:${p(v)}%"><em>${k}</em><i></i><b>${money(v)}</b></span>`;
    const tip = 'Reference levels for a long position, not advice: a stop about two daily ranges (ATR) below the price or just under the nearest support, and targets at resistance levels at least 1.5 times the risk away.';
    const body = `<div class="tx-rr">
        <i class="tx-rr-z risk" style="left:${p(t.stop)}%;width:${p(price) - p(t.stop)}%"></i>
        <i class="tx-rr-z rew" style="left:${p(price)}%;width:${p(t.t2) - p(price)}%"></i>
        ${fin(t.entry && t.entry[0]) ? `<i class="tx-rr-entry" style="left:${p(t.entry[0])}%;width:${Math.max(0.8, p(t.entry[1]) - p(t.entry[0]))}%"></i>` : ''}
        ${mark(t.stop, 'Stop', 'dn')}${mark(price, 'Now', 'now')}${mark(t.t1, 'T1', 'up')}${mark(t.t2, 'T2', 'up')}
      </div>
      <div class="tx-kpis tx-kpis-4">
        <div class="tx-kpi"><span>Risk</span><b class="dn">${sgn(-t.risk_pct)}</b><em>${money(t.risk)}/share</em></div>
        <div class="tx-kpi"><span>Target 1</span><b class="up">${fin(t.rr1) ? t.rr1.toFixed(1) + 'R' : NA}</b><em>${sgn((t.t1 / price - 1) * 100)}</em></div>
        <div class="tx-kpi"><span>Target 2</span><b class="up">${fin(t.rr2) ? t.rr2.toFixed(1) + 'R' : NA}</b><em>${sgn((t.t2 / price - 1) * 100)}</em></div>
        <div class="tx-kpi"><span class="sk-dotted"${tipAttr('One standard deviation of the price over a week and a month, from recent volatility. About two times in three the move stays inside it.')}>1W move</span><b>±${money(t.move_1w)}</b><em>1M ±${money(t.move_1m)}</em></div>
      </div>
      <div class="tx-rows">
        <div class="tx-row"><span class="tx-k">Breaks out above</span><span class="tx-g none"></span><b class="tx-v up">${money(t.bull)}</b></div>
        <div class="tx-row"><span class="tx-k">Breaks down below</span><span class="tx-g none"></span><b class="tx-v dn">${money(t.bear)}</b></div>
      </div>`;
    return `<section class="tx-sec"><div class="tx-sec-h"><h3 class="tx-h sk-dotted"${tipAttr(tip)}>Trade frame</h3><span class="tx-sec-n">Long side</span></div>${body}</section>`;
  }

  function patternsSec(d) {
    const P = d.patterns || {};
    const chips = [];
    const chip = (name, when, bias, tip) => chips.push(`<div class="tx-pat ${VCLS[bias] || ''}"${tipAttr(tip)}><b>${esc(name)}</b><span>${esc(when)}</span></div>`);
    (P.candles || []).forEach(c => chip(c.pattern, c.date, c.bias, c.meaning));
    (P.divergences || []).forEach(v => chip(`${v.type} · ${v.indicator}`, 'Last 90 days', v.bias, v.detail));
    if (P.cross) chip(P.cross.type, `${day(P.cross.date)} · ${P.cross.days_ago} sessions ago`, P.cross.type === 'Golden Cross' ? 'bullish' : 'bearish',
      P.cross.type === 'Golden Cross' ? 'The 50-day average crossed above the 200-day.' : 'The 50-day average crossed below the 200-day.');
    if (P.structure) {
      const s = d.signals.find(x => x.key === 'structure');
      chip(P.structure, 'Swing highs and lows', s ? s.verdict : 'neutral', s ? s.detail : '');
    }
    const body = chips.length ? `<div class="tx-pats">${chips.join('')}</div>` : '<p class="tx-muted">No patterns in recent sessions.</p>';
    return `<section class="tx-sec"><div class="tx-sec-h"><h3 class="tx-h sk-dotted"${tipAttr('Candlestick patterns from the last three sessions, divergences between price and momentum, and the last moving-average cross.')}>Patterns</h3>${balance(data.tally.pattern)}</div>${body}</section>`;
  }

  // ── Small charts (SVG, drawn at the box's pixel width so text keeps its size) ─────────
  const last = (a, k) => a.slice(Math.max(0, a.length - k));
  const SPARKS = {
    trend: d => {
      const s = d.series, c = last(s.c, 252);
      return { d: last(s.d, 252), lines: [{ v: c, color: COL.line, name: 'Price', w: 1.6 }, { v: last(s.sma50, 252), color: COL.sma50, name: '50-day' }, { v: last(s.sma200, 252), color: COL.sma200, name: '200-day' }], fmt: money };
    },
    stoch: d => {
      const r = d.recent;
      return { d: last(r.d, 126), lines: [{ v: last(r.stoch_k, 126), color: COL.line, name: '%K', w: 1.4 }, { v: last(r.stoch_d, 126), color: COL.sma50, name: '%D' }],
        lo: 0, hi: 100, refs: [20, 80], bands: [[80, 100, 'rgba(240,112,95,0.07)'], [0, 20, 'rgba(61,187,106,0.07)']], fmt: v => v.toFixed(0) };
    },
    obv: d => {
      const r = d.recent;
      return { d: r.d, lines: [{ v: r.c, color: COL.faint, name: 'Price', fmt: money, own: true }, { v: r.obv, color: COL.sma20, name: 'OBV', w: 1.6, fmt: bigNum }], fmt: bigNum };
    },
    dd: d => {
      const r = d.recent;
      return { d: r.d, area: { v: r.dd, color: COL.dn }, lines: [{ v: r.dd, color: COL.dn, name: 'Below high', fmt: v => v.toFixed(1) + '%' }], hi: 0, fmt: v => v.toFixed(0) + '%' };
    },
    rel: d => {
      const s = d.series, c = last(s.c, 252), sp = last(s.spy, 252);
      const c0 = c.find(fin), s0 = sp.find(fin);
      if (!c0 || !s0) return null;
      return { d: last(s.d, 252), lines: [{ v: sp.map(x => fin(x) ? x / s0 * 100 : null), color: COL.spy, name: 'S&P 500' }, { v: c.map(x => fin(x) ? x / c0 * 100 : null), color: COL.line, name: d.symbol, w: 1.6 }],
        refs: [100], fmt: v => v.toFixed(0) };
    },
    rating: d => {
      const h = d.rating.history;
      return { d: h.map(x => x[0]), lines: [{ v: h.map(x => x[1]), color: COL.accent, name: 'Rating', w: 1.6 }], lo: 1, hi: 5, refs: [1.5, 2.5, 3.5, 4.5], fmt: v => v.toFixed(2), h: 64, noAxis: true };
    },
  };

  function spark(box, cfg) {
    const W = Math.max(200, Math.round(box.clientWidth || 300)), H = cfg.h || 116;
    const R = cfg.noAxis ? 4 : 44, T = 6, B = H - (cfg.noAxis ? 4 : 18);
    const n = cfg.d.length;
    if (n < 2) { box.innerHTML = ''; return; }
    const shared = cfg.lines.filter(l => !l.own);
    const vals = shared.flatMap(l => l.v).concat(cfg.area ? cfg.area.v : []).filter(fin);
    let lo = cfg.lo != null ? cfg.lo : Math.min(...vals), hi = cfg.hi != null ? cfg.hi : Math.max(...vals);
    if (cfg.lo == null && cfg.hi == null) { const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad; } else if (cfg.lo == null) lo -= (hi - lo) * 0.06 || 1;
    if (hi === lo) hi = lo + 1;
    const X = i => i / (n - 1) * (W - R);
    const Yr = (v, a, b) => T + (1 - (v - a) / (b - a)) * (B - T);
    const scaleOf = l => {
      if (!l.own) return [lo, hi];
      const vs = l.v.filter(fin), a = Math.min(...vs), b = Math.max(...vs), pd = (b - a) * 0.06 || 1;
      return [a - pd, b + pd];
    };
    const path = (arr, a, b) => {
      let s = '', pen = false;
      arr.forEach((v, i) => { if (!fin(v)) { pen = false; return; } s += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Yr(v, a, b).toFixed(1)}`; pen = true; });
      return s;
    };
    let svg = '';
    (cfg.bands || []).forEach(([a, b, c]) => { svg += `<rect x="0" width="${W - R}" y="${Yr(b, lo, hi)}" height="${Math.max(0, Yr(a, lo, hi) - Yr(b, lo, hi))}" fill="${c}"/>`; });
    (cfg.refs || []).forEach(v => { if (v >= lo && v <= hi) svg += `<line x1="0" x2="${W - R}" y1="${Yr(v, lo, hi)}" y2="${Yr(v, lo, hi)}" class="tx-sp-ref"/>`; });
    if (cfg.area) {
      const a = cfg.area.v, base = Yr(clamp(0, lo, hi), lo, hi);
      const first = a.findIndex(fin);
      svg += `<path d="${path(a, lo, hi)}L${X(n - 1)},${base}L${X(first)},${base}Z" fill="${cfg.area.color}" fill-opacity="0.16"/>`;
    }
    cfg.lines.forEach(l => { const [a, b] = scaleOf(l); svg += `<path d="${path(l.v, a, b)}" fill="none" stroke="${l.color}" stroke-width="${l.w || 1.2}" stroke-linejoin="round"/>`; });
    if (!cfg.noAxis) {
      const main = shared[shared.length - 1] || cfg.lines[0];
      const lv = [...main.v].reverse().find(fin);
      if (fin(lv)) {
        const [a, b] = scaleOf(main);
        svg += `<text x="${W - R + 6}" y="${clamp(Yr(lv, a, b), T + 8, B) + 4}" class="tx-sp-last" fill="${main.color}">${esc((main.fmt || cfg.fmt)(lv))}</text>`;
      }
      const mon = i => day(cfg.d[i], { month: 'short', year: 'numeric' });
      svg += `<text x="0" y="${H - 3}" class="tx-sp-x">${mon(0)}</text><text x="${W - R}" y="${H - 3}" class="tx-sp-x" text-anchor="end">${mon(n - 1)}</text>`;
    }
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg}<line class="tx-sp-x-l" y1="${T}" y2="${B}" visibility="hidden"/></svg><div class="tx-tip" hidden></div>`;
    const el = box.querySelector('svg'), tip = box.querySelector('.tx-tip'), xl = box.querySelector('.tx-sp-x-l');
    const move = cx => {
      const r = el.getBoundingClientRect();
      const i = clamp(Math.round((cx - r.left) / (W - R) * (n - 1)), 0, n - 1);
      xl.setAttribute('x1', X(i)); xl.setAttribute('x2', X(i)); xl.setAttribute('visibility', 'visible');
      tip.innerHTML = `<span class="tx-tip-d">${day(cfg.d[i])}</span>` + cfg.lines.map(l => fin(l.v[i])
        ? `<span><i style="background:${l.color}"></i>${esc(l.name)} <b>${esc((l.fmt || cfg.fmt)(l.v[i]))}</b></span>` : '').join('');
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = clamp(X(i) - tw / 2, 0, W - tw) + 'px';
    };
    box.onmousemove = e => move(e.clientX);
    box.ontouchmove = e => move(e.touches[0].clientX);
    box.onmouseleave = box.ontouchend = () => { tip.hidden = true; xl.setAttribute('visibility', 'hidden'); };
  }

  // ── Main chart (canvas): candles + overlays + volume, then RSI and MACD panes ─────────
  function windowFor(r) {
    const s = data.series, n = s.d.length;
    let k = BARS[r];
    if (r === 'YTD') { const y = s.d[n - 1].slice(0, 4); k = s.d.filter(x => x.startsWith(y)).length; }
    k = Math.max(10, k || 126);
    const i0 = Math.max(0, n - k);
    const groups = [];
    if (n - i0 > 300) {     // long ranges: weekly candles
      for (let i = i0; i < n; i++) {
        const wk = Math.floor((Date.parse(s.d[i] + 'T00:00:00Z') / 864e5 + 3) / 7);
        const g = groups[groups.length - 1];
        if (g && g.wk === wk) g.b = i; else groups.push({ wk, a: i, b: i });
      }
    } else for (let i = i0; i < n; i++) groups.push({ a: i, b: i });
    const bars = groups.map(({ a, b }) => {
      let h = -Infinity, l = Infinity, v = 0;
      for (let i = a; i <= b; i++) { h = Math.max(h, s.h[i]); l = Math.min(l, s.l[i]); v += s.v[i] || 0; }
      return { a, b, o: s.o[a], h, l, c: s.c[b], v };
    });
    return { bars, weekly: groups.length < n - i0 };
  }

  function niceTicks(lo, hi, count) {
    const step0 = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(x => x >= step0) || 10 * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toFixed(10));
    return out;
  }
  const axisFmt = v => Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);

  function chartHeight(W) {
    if (W < 560) return Math.round(clamp(W * 1.05, 360, 520));
    return Math.round(clamp(innerHeight * 0.6, 420, 700));
  }

  function drawChart() {
    const wrap = root && root.querySelector('.tx-cv');
    if (!wrap || !data || !wrap.offsetParent) return;
    const canvas = wrap.querySelector('canvas');
    const W = wrap.clientWidth, H = chartHeight(W), DPR = window.devicePixelRatio || 1;
    wrap.style.height = H + 'px';
    canvas.width = W * DPR; canvas.height = H * DPR;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const s = data.series, win = windowFor(range), B = win.bars, n = B.length;
    const small = W < 560;
    const AX = small ? 46 : 60, XB = 24, GAP = 14;
    const pw = W - AX, avail = H - XB;
    const mainH = Math.round(avail * 0.64), paneH = Math.round((avail - mainH - 2 * GAP) / 2);
    const P = {
      main: { y0: 0, y1: mainH },
      rsi: { y0: mainH + GAP, y1: mainH + GAP + paneH },
      macd: { y0: mainH + 2 * GAP + paneH, y1: avail },
    };
    const step = pw / n, X = j => (j + 0.5) * step;
    const at = (key, j) => s[key][B[j].b];
    ctx.font = `500 ${small ? 10 : 11}px Inter, sans-serif`;
    ctx.textBaseline = 'middle';

    // main pane scale
    const volH = ov.volume ? Math.round(mainH * 0.16) : 0;
    const pr = { y0: 18, y1: mainH - volH - 6 };
    let lo = Infinity, hi = -Infinity;
    const take = v => { if (fin(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
    B.forEach((b, j) => {
      take(b.h); take(b.l);
      if (ov.sma20) take(at('sma20', j));
      if (ov.sma50) take(at('sma50', j));
      if (ov.sma200) take(at('sma200', j));
      if (ov.bands) { take(at('bb_up', j)); take(at('bb_lo', j)); }
    });
    const pad = (hi - lo) * 0.04 || 1; lo -= pad; hi += pad;
    const Y = v => pr.y0 + (1 - (v - lo) / (hi - lo)) * (pr.y1 - pr.y0);

    // levels shown on the axis: nearest two swing supports and resistances, and the last close
    const L = data.levels;
    const pick = (arr, side) => arr.filter(x => x.kind === 'swing').slice(0, 2).map(x => ({ ...x, side }));
    const lvls = ov.levels ? [...pick(L.resistances, 'res'), ...pick(L.supports, 'sup')].filter(x => x.price >= lo && x.price <= hi) : [];
    const ly = Math.round(Y(B[n - 1].c)) + 0.5;
    const tags = lvls.map(x => ({ y: Math.round(Y(x.price)) + 0.5, text: axisFmt(x.price), fg: x.side === 'res' ? COL.dn : COL.up, bg: 'rgba(11,13,17,0.92)' }));
    const tUp = tags.filter(t => t.y < ly).sort((a, b) => b.y - a.y), tDn = tags.filter(t => t.y >= ly).sort((a, b) => a.y - b.y);
    tUp.reduce((lim, t) => (t.y = Math.min(t.y, lim - 19)), ly);     // spread tags so none overlap; the last close stays put
    tDn.reduce((lim, t) => (t.y = Math.max(t.y, lim + 19)), ly);
    const tagYs = tags.map(t => t.y).concat(ly);

    // grid + price axis (tick labels give way to the tags)
    ctx.strokeStyle = COL.grid; ctx.lineWidth = 1; ctx.fillStyle = COL.faint; ctx.textAlign = 'left';
    niceTicks(lo, hi, small ? 4 : 6).forEach(v => {
      const y = Math.round(Y(v)) + 0.5;
      if (y < pr.y0 - 4 || y > pr.y1 + 4) return;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
      if (!tagYs.some(t => Math.abs(t - y) < 16)) ctx.fillText(axisFmt(v), pw + 8, y);
    });
    // date axis: month (or year) starts, spaced out
    let lastX = -1e9;
    const span = Date.parse(s.d[B[n - 1].b]) - Date.parse(s.d[B[0].a]);
    const byYear = span > 2.5 * 365 * 864e5, byQuarter = !byYear && span > 400 * 864e5;
    B.forEach((b, j) => {
      if (!j) return;
      const d = s.d[b.a], p = s.d[B[j - 1].a];
      const newYear = d.slice(0, 4) !== p.slice(0, 4), newMonth = d.slice(5, 7) !== p.slice(5, 7);
      const mark = byYear ? newYear : byQuarter ? newMonth && (+d.slice(5, 7) - 1) % 3 === 0 : newMonth;
      if (!mark || X(j) - lastX < (small ? 44 : 60) || X(j) > pw - 20) return;
      lastX = X(j);
      ctx.strokeStyle = COL.grid; ctx.beginPath(); ctx.moveTo(Math.round(X(j)) + 0.5, 0); ctx.lineTo(Math.round(X(j)) + 0.5, avail); ctx.stroke();
      ctx.fillStyle = COL.faint; ctx.textAlign = 'center';
      ctx.fillText(newYear || byYear ? d.slice(0, 4) : day(d, { month: 'short' }), X(j), H - XB / 2 + 2);
    });

    // bands
    if (ov.bands) {
      ctx.fillStyle = 'rgba(148,163,184,0.07)';
      ctx.beginPath();
      let started = false;
      B.forEach((b, j) => { const v = at('bb_up', j); if (fin(v)) { started ? ctx.lineTo(X(j), Y(v)) : ctx.moveTo(X(j), Y(v)); started = true; } });
      for (let j = n - 1; j >= 0; j--) { const v = at('bb_lo', j); if (fin(v)) ctx.lineTo(X(j), Y(v)); }
      ctx.closePath(); ctx.fill();
      line(ctx, B, j => at('bb_up', j), X, Y, 'rgba(148,163,184,0.45)', 1);
      line(ctx, B, j => at('bb_lo', j), X, Y, 'rgba(148,163,184,0.45)', 1);
    }

    // volume
    if (ov.volume) {
      const vs = B.map(b => b.v).filter(v => v > 0).sort((a, b) => a - b);
      const cap = (vs[Math.floor(vs.length * 0.97)] || 1) * 1.15;
      const bw = Math.max(1, step * 0.7);
      B.forEach((b, j) => {
        const h = Math.min(1, b.v / cap) * volH;
        ctx.fillStyle = b.c >= b.o ? 'rgba(61,187,106,0.28)' : 'rgba(240,112,95,0.28)';
        ctx.fillRect(X(j) - bw / 2, mainH - h, bw, h);
      });
    }

    // level lines (their axis tags go on after the last close)
    lvls.forEach(x => {
      const y = Math.round(Y(x.price)) + 0.5;
      ctx.strokeStyle = x.side === 'res' ? COL.dn : COL.up; ctx.globalAlpha = 0.55; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    });

    // moving averages
    if (ov.sma200) line(ctx, B, j => at('sma200', j), X, Y, COL.sma200, 1.5);
    if (ov.sma50) line(ctx, B, j => at('sma50', j), X, Y, COL.sma50, 1.5);
    if (ov.sma20) line(ctx, B, j => at('sma20', j), X, Y, COL.sma20, 1.2);

    // candles (or high-low bars when they get too thin)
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

    // golden / death crosses in view
    (data.crosses || []).forEach(cr => {
      const j = B.findIndex(b => cr.i >= b.a && cr.i <= b.b);
      const v = s.sma50[cr.i];
      if (j < 0 || !fin(v) || v < lo || v > hi) return;
      const golden = cr.kind === 'golden', c = golden ? COL.up : COL.dn, y = Y(v);
      ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.fillStyle = '#0b0d11';
      ctx.beginPath(); ctx.arc(X(j), y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1;
      const label = golden ? 'Golden cross' : 'Death cross';
      ctx.font = `600 ${small ? 10 : 11}px Inter, sans-serif`;
      const tw = ctx.measureText(label).width + 12, ty = golden ? y + 18 : y - 18;
      const tx = clamp(X(j) - tw / 2, 2, pw - tw - 2);
      ctx.fillStyle = golden ? 'rgba(61,187,106,0.16)' : 'rgba(240,112,95,0.16)';
      rr(ctx, tx, ty - 9, tw, 18, 9); ctx.fill();
      ctx.fillStyle = c; ctx.textAlign = 'center'; ctx.fillText(label, tx + tw / 2, ty);
      ctx.font = `500 ${small ? 10 : 11}px Inter, sans-serif`;
    });

    // last close
    const lc = B[n - 1].c, prev = s.c[B[n - 1].b - 1];
    const lcol = lc >= prev ? COL.up : COL.dn;
    ctx.strokeStyle = lcol; ctx.globalAlpha = 0.7; ctx.setLineDash([1, 3]);
    ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(pw, ly); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    tags.forEach(t => axisTag(ctx, pw, t.y, t.text, t.fg, t.bg, AX));
    axisTag(ctx, pw, ly, axisFmt(lc), '#0b0d11', lcol, AX);

    // RSI pane
    const rp = P.rsi, RY = v => rp.y0 + (1 - v / 100) * (rp.y1 - rp.y0);
    ctx.fillStyle = 'rgba(255,255,255,0.025)'; ctx.fillRect(0, RY(70), pw, RY(30) - RY(70));
    [30, 70].forEach(v => {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(0, Math.round(RY(v)) + 0.5); ctx.lineTo(pw, Math.round(RY(v)) + 0.5); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = COL.faint; ctx.textAlign = 'left'; ctx.fillText(String(v), pw + 8, RY(v));
    });
    line(ctx, B, j => at('rsi', j), X, RY, '#c7cbd3', 1.3);
    // MACD pane
    const mp = P.macd;
    let mm = 0;
    B.forEach((b, j) => { ['macd', 'macd_sig', 'macd_hist'].forEach(k => { const v = at(k, j); if (fin(v)) mm = Math.max(mm, Math.abs(v)); }); });
    mm = mm * 1.1 || 1;
    const MY = v => mp.y0 + (1 - (v + mm) / (2 * mm)) * (mp.y1 - mp.y0);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath(); ctx.moveTo(0, Math.round(MY(0)) + 0.5); ctx.lineTo(pw, Math.round(MY(0)) + 0.5); ctx.stroke();
    ctx.fillStyle = COL.faint; ctx.textAlign = 'left'; ctx.fillText('0', pw + 8, MY(0));
    const hw = Math.max(1, step * 0.6);
    B.forEach((b, j) => {
      const v = at('macd_hist', j);
      if (!fin(v)) return;
      ctx.fillStyle = v >= 0 ? 'rgba(61,187,106,0.55)' : 'rgba(240,112,95,0.55)';
      const y0 = MY(0), y1 = MY(v);
      ctx.fillRect(X(j) - hw / 2, Math.min(y0, y1), hw, Math.max(1, Math.abs(y1 - y0)));
    });
    line(ctx, B, j => at('macd', j), X, MY, COL.sma20, 1.3);
    line(ctx, B, j => at('macd_sig', j), X, MY, COL.sma50, 1.3);

    // pane separators
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    [P.rsi.y0 - GAP / 2, P.macd.y0 - GAP / 2, avail].forEach(y => { ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(W, Math.round(y) + 0.5); ctx.stroke(); });

    // pane labels (values follow the cursor)
    const j0 = hoverI != null && hoverI < n ? hoverI : n - 1;
    const lab = (y, parts) => {
      let x = 2, w = 0;
      parts.forEach(([t, , bold]) => { ctx.font = `${bold ? 600 : 500} ${small ? 10 : 11}px Inter, sans-serif`; w += ctx.measureText(t).width + 8; });
      ctx.fillStyle = 'rgba(11,13,17,0.82)'; rr(ctx, 0, y - 9, w + 4, 18, 4); ctx.fill();
      parts.forEach(([t, c, bold]) => {
        ctx.font = `${bold ? 600 : 500} ${small ? 10 : 11}px Inter, sans-serif`;
        ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.fillText(t, x, y);
        x += ctx.measureText(t).width + 8;
      });
    };
    const rv = at('rsi', j0), mv = at('macd', j0), sv = at('macd_sig', j0), hv = at('macd_hist', j0);
    lab(P.rsi.y0 + 8, [['RSI 14', COL.muted], [fin(rv) ? rv.toFixed(1) : NA, fin(rv) && rv >= 70 ? COL.dn : fin(rv) && rv <= 30 ? COL.up : COL.text, true]]);
    lab(P.macd.y0 + 8, [['MACD 12 26 9', COL.muted], [fin(mv) ? mv.toFixed(2) : NA, COL.sma20, true], [fin(sv) ? sv.toFixed(2) : NA, COL.sma50, true], [fin(hv) ? (hv >= 0 ? '+' : '') + hv.toFixed(2) : NA, hv >= 0 ? COL.up : COL.dn, true]]);
    if (win.weekly) lab(8, [['Weekly candles', COL.faint]]);

    geo = { W, H, pw, step, n, P, AX, small, Y, RY, MY, lo, hi, mm, B };

    // crosshair
    if (hoverI != null && hoverI < n) {
      const x = Math.round(X(hoverI)) + 0.5;
      ctx.strokeStyle = 'rgba(208,213,221,0.45)'; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, avail); ctx.stroke();
      if (hoverY != null && hoverY < avail) {
        ctx.beginPath(); ctx.moveTo(0, Math.round(hoverY) + 0.5); ctx.lineTo(pw, Math.round(hoverY) + 0.5); ctx.stroke();
      }
      ctx.setLineDash([]);
      if (hoverY != null) {
        let val = null;
        if (hoverY >= P.main.y0 && hoverY <= pr.y1) val = axisFmt(lo + (1 - (hoverY - pr.y0) / (pr.y1 - pr.y0)) * (hi - lo));
        else if (hoverY >= P.rsi.y0 && hoverY <= P.rsi.y1) val = (100 * (1 - (hoverY - P.rsi.y0) / (P.rsi.y1 - P.rsi.y0))).toFixed(1);
        else if (hoverY >= P.macd.y0 && hoverY <= P.macd.y1) val = (mm - 2 * mm * (hoverY - P.macd.y0) / (P.macd.y1 - P.macd.y0)).toFixed(2);
        if (val != null) axisTag(ctx, pw, hoverY, val, '#0b0d11', '#d0d5dd', AX);
      }
      const b = B[hoverI];
      const txt = win.weekly ? `Week of ${day(s.d[b.a], { month: 'short', day: 'numeric', year: '2-digit' })}` : day(s.d[b.b], { weekday: 'short', month: 'short', day: 'numeric', year: '2-digit' });
      ctx.font = `600 ${small ? 10 : 11}px Inter, sans-serif`;
      const tw = ctx.measureText(txt).width + 14, tx = clamp(x - tw / 2, 0, pw - tw);
      ctx.fillStyle = '#d0d5dd'; rr(ctx, tx, avail + 3, tw, 19, 5); ctx.fill();
      ctx.fillStyle = '#0b0d11'; ctx.textAlign = 'center'; ctx.fillText(txt, tx + tw / 2, avail + 13);
    }
  }

  function line(ctx, B, f, X, Y, color, w) {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineJoin = 'round';
    ctx.beginPath();
    let pen = false;
    for (let j = 0; j < B.length; j++) {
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
    ctx.font = `600 ${AX < 50 ? 10 : 11}px Inter, sans-serif`;
    const w = Math.min(AX - 4, ctx.measureText(text).width + 12);
    ctx.fillStyle = bg; rr(ctx, pw + 2, y - 9, w, 18, 4); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(text, pw + 8, y);
    ctx.font = `500 ${AX < 50 ? 10 : 11}px Inter, sans-serif`;
  }

  function bindChart() {
    const canvas = root.querySelector('.tx-cv canvas');
    const at = (cx, cy) => {
      if (!geo) return;
      const r = canvas.getBoundingClientRect(), x = cx - r.left;
      hoverY = cy - r.top;
      hoverI = x > geo.pw ? geo.n - 1 : clamp(Math.floor(x / geo.step), 0, geo.n - 1);
      drawChart(); readout();
    };
    const off = () => { hoverI = null; hoverY = null; drawChart(); readout(); };
    canvas.addEventListener('mousemove', e => at(e.clientX, e.clientY));
    canvas.addEventListener('mouseleave', off);
    canvas.addEventListener('touchstart', e => at(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
    canvas.addEventListener('touchmove', e => at(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
    canvas.addEventListener('touchend', off);
  }

  // Bar readout above the chart, and the page header's price while hovering
  function readout() {
    const el = root && root.querySelector('#tx-read');
    if (!el || !data) return;
    const s = data.series, win = windowFor(range), B = win.bars, n = B.length;
    const j = hoverI != null && hoverI < n ? hoverI : n - 1;
    const b = B[j], prevC = j ? B[j - 1].c : s.c[Math.max(0, b.a - 1)];
    const chg = (b.c / prevC - 1) * 100;
    const f = v => axisFmt(v);
    el.innerHTML = `<span>O <b>${f(b.o)}</b></span><span>H <b>${f(b.h)}</b></span><span>L <b>${f(b.l)}</b></span><span>C <b class="${dir(chg)}">${f(b.c)}</b></span>`
      + `<span class="${dir(chg)}">${sgn(chg, 2)}</span><span>Vol <b>${bigNum(b.v)}</b></span>`;
    if (!opts.onHover) return;
    if (hoverI == null) { opts.onHover(null); return; }
    const base = B[0].c;
    const lbl = win.weekly ? `Week of ${day(s.d[b.a])}` : day(s.d[b.b]);
    opts.onHover({ price: b.c, chg: b.c - base, pct: (b.c / base - 1) * 100, label: `${lbl}, Vol ${bigNum(b.v)}` });
  }
})();
