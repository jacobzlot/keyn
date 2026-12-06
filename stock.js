/**
 * KEYN stock page — stock.html?s=SYMBOL
 *
 * Data:
 *   /api/stock/<SYM>   profile, nightly quote snapshot, fundamentals, ratios,
 *                      financial statements, analyst data, institutions,
 *                      insider trades (database)
 *   /api/stock/<SYM>/live     price, day range, pre/after-hours (every 30s)
 *   /api/stock/<SYM>/profile  about, earnings history, short interest, related
 *   /api/stock/<SYM>/news     headlines
 *   /api/chart                price + volume history for the chart
 * The page is split into tabs (Overview, Financials, Earnings, Analysts,
 * Ownership, Insiders, News); a tab only appears when it has data.
 * Symbols not in the database (indexes, futures, crypto) still get the
 * header and chart; the data sections are hidden.
 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const SYM = (params.get('s') || params.get('symbol') || '').trim().toUpperCase();
  const VALID = /^[A-Z0-9^=.\-]{1,20}$/;

  // ── Formatting ────────────────────────────────────────────────────────────
  const NA = '—';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function big(v, dollar = true) {
    if (v == null || !isFinite(v)) return NA;
    const a = Math.abs(v), sign = v < 0 ? '-' : '', d = dollar ? '$' : '';
    if (a >= 1e12) return `${sign}${d}${(a / 1e12).toFixed(2)}T`;
    if (a >= 1e9)  return `${sign}${d}${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6)  return `${sign}${d}${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e3)  return `${sign}${d}${(a / 1e3).toFixed(1)}K`;
    return `${sign}${d}${a.toFixed(dollar ? 2 : 0)}`;
  }
  const CUR = SYM.startsWith('^') ? '' : '$';   // indexes are points, not dollars
  function money(v) {
    if (v == null || !isFinite(v)) return NA;
    const dp = Math.abs(v) >= 1000 ? 2 : Math.abs(v) < 1 ? 4 : 2;
    return CUR + v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }
  const num = (v, dp = 2) => v == null || !isFinite(v) ? NA : v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const ratio = v => v == null || !isFinite(v) ? NA : v.toFixed(2);
  const pctFrac = v => v == null || !isFinite(v) ? NA : (v * 100).toFixed(2) + '%';   // 0.123 -> 12.30%
  const pctPts  = v => v == null || !isFinite(v) ? NA : v.toFixed(2) + '%';           // 12.3 -> 12.30%
  const signed  = (v, f) => v == null || !isFinite(v) ? NA : (v > 0 ? '+' : '') + f(v);
  const dirCls  = v => v == null || Math.abs(v) < 1e-9 ? 'sk-flat' : v > 0 ? 'sk-up' : 'sk-dn';
  function date(s, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
    if (!s) return NA;
    const d = new Date(s.length === 10 ? s + 'T12:00:00' : s);
    return isNaN(d) ? NA : d.toLocaleDateString('en-US', opts);
  }

  // ── State ─────────────────────────────────────────────────────────────────
  let stock = null;          // /api/stock payload (null if not in DB)
  let live = null;           // /api/stock/<sym>/live (price, day range, extended hours)
  let prof = null;           // /api/stock/<sym>/profile (about, earnings, extra stats)
  let newsItems = null;      // /api/stock/<sym>/news
  let range = '1D';
  let chartData = null;
  let finPeriod = 'A';
  let tab = 'overview';
  const isIndex = SYM.startsWith('^');
  const isOther = isIndex || SYM.includes('=') || SYM.endsWith('-USD');

  function showNotice(html) {
    const n = $('sk-notice');
    n.innerHTML = html;
    n.hidden = false;
  }

  // ── Section tabs ──────────────────────────────────────────────────────────
  const TABS = ['overview', 'financials', 'earnings', 'analysts', 'ownership', 'insiders', 'news', 'comments'];
  const pane = name => document.querySelector(`.sk-tab[data-tab="${name}"]`);
  const paneHasContent = name => !!pane(name).querySelector('.sk-card:not([hidden])');

  function updateTabs() {
    document.querySelectorAll('.sk-nav-tab').forEach(b => {
      if (b.dataset.tab !== 'overview' && b.dataset.tab !== 'comments') b.hidden = !paneHasContent(b.dataset.tab);
    });
    const want = location.hash.slice(1);
    if (want && want !== tab && TABS.includes(want) && paneHasContent(want)) showTab(want, false);
  }

  // height of the sticky site header (set by keyn-partials.js)
  const headerH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kh-h')) || 0;

  function showTab(name, scroll = true) {
    if (!TABS.includes(name)) return;
    tab = name;
    document.querySelectorAll('.sk-nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.sk-tab').forEach(p => { p.hidden = p.dataset.tab !== name; });
    history.replaceState(null, '', location.pathname + location.search + (name === 'overview' ? '' : '#' + name));
    if (scroll) {
      const top = $('sk-hero').getBoundingClientRect().bottom + window.scrollY - headerH();
      if (window.scrollY > top) window.scrollTo({ top, behavior: 'auto' });
    }
    const active = document.querySelector(`.sk-nav-tab[data-tab="${name}"]`);
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    redrawVisible();
  }

  function redrawVisible() {
    if (tab === 'overview') drawChart();
    if (tab === 'financials') drawFinChart();
    if (tab === 'earnings') drawEpsChart();
  }

  // ── Data loading ──────────────────────────────────────────────────────────
  async function getJSON(url) {
    const res = await fetch(url);
    if (!res.ok) { const e = new Error(res.status); e.status = res.status; throw e; }
    return res.json();
  }

  async function loadStock(livePromise) {
    try {
      stock = await getJSON(`/api/stock/${encodeURIComponent(SYM)}`);
    } catch (e) {
      stock = null;
      await livePromise;
      renderHeader();
      renderQuick();
      if (e.status === 404 || e.status === 503) {
        if (!live) {
          $('sk-name').textContent = 'Not found';
          showNotice(`We couldn’t find a stock, fund or index called <b>${esc(SYM)}</b>. Try the search bar above.`);
        } else if (!isOther) {
          showNotice(`No company data for <b>${esc(SYM)}</b> yet. It may be a fund or a listing outside the US exchanges we cover.`);
        }
      } else {
        showNotice('Company data is temporarily unavailable. Price and chart are still live.');
      }
      updateTabs();
      return;
    }
    renderHeader();
    renderQuick();
    renderStats();
    renderAnalysts();
    renderFinancials();
    renderInstitutions();
    renderInsiders();
    renderPeers();
    renderSnaps();
    renderAbout();
    renderEarnings();
    initShortlist();
    updateTabs();
    loadExtras();
  }

  async function loadLive() {
    try {
      const q = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/live`);
      if (q && q.price != null) live = q;
    } catch (e) {
      try {  // fall back to the lighter quote endpoint
        const q = (await getJSON(`/api/quotes?symbols=${encodeURIComponent(SYM)}`))[SYM];
        if (q && q.price != null) live = Object.assign(live || {}, q);
      } catch (e2) { /* keep last */ }
    }
    renderHeader();
    renderQuick();
    if (range === '1D') renderRangePerf();
  }

  async function loadProfile() {
    if (isOther) return;
    try { prof = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/profile`); } catch (e) { return; }
    renderHeader();
    renderQuick();
    renderAbout();
    renderEarnings();
    renderOwnershipExtra();
    renderSnaps();
    renderRelated();
    updateTabs();
  }

  async function loadNews() {
    try { newsItems = (await getJSON(`/api/stock/${encodeURIComponent(SYM)}/news`)).news || []; } catch (e) { return; }
    renderNews();
    updateTabs();
  }

  // ── Header ────────────────────────────────────────────────────────────────
  const ET_TIME = { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' };
  function etTime(sec, withDay) {
    if (!sec) return '';
    const d = new Date(sec * 1000);
    const t = d.toLocaleTimeString('en-US', ET_TIME) + ' ET';
    return withDay ? d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }) + ', ' + t : t;
  }
  // "16:00 EST, 12/4/2026"
  function etStamp(sec) {
    const d = new Date(sec * 1000);
    const t = d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
    return t + ', ' + d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', year: 'numeric' });
  }
  function deltaHtml(chg, pct, suffix = '') {
    if (chg == null || pct == null) return '';
    const sgn = chg > 0 ? '+' : chg < 0 ? '-' : '';
    return `<span class="${dirCls(chg)}">${sgn}${CUR}${Math.abs(chg).toFixed(2)} (${sgn}${Math.abs(pct).toFixed(2)}%)</span>${suffix}`;
  }
  // Figma style: "-0.98 -0.28%"
  function deltaPair(chg, pct) {
    if (chg == null || pct == null || !isFinite(pct)) return '';
    const sgn = v => v > 0 ? '+' : v < 0 ? '-' : '';
    return `<span class="${dirCls(chg)}">${sgn(chg)}${Math.abs(chg).toFixed(2)}</span><span class="${dirCls(chg)}">${sgn(pct)}${Math.abs(pct).toFixed(2)}%</span>`;
  }

  let hoverHdr = null;    // {price, chg, pct, label} while hovering the chart

  function headerQuote() {
    const q = stock && stock.quote;
    return {
      price: live?.price ?? q?.price,
      chg: live ? live.change : q?.change,
      pct: live ? live.changePct : q?.change_pct,
    };
  }

  function renderHeader() {
    const name = (stock && stock.name) || (live && live.name !== SYM ? live.name : '') || '';
    if (name) $('sk-name').textContent = name.replace(/\s+(American depositary shares|Common Stock|Class [A-C] Common Stock|Ordinary Shares).*$/i, '').replace(/[.,]$/, '');
    else if (stock !== null || live) $('sk-name').textContent = SYM;

    const { price, chg, pct } = headerQuote();
    if (hoverHdr) {
      $('sk-price').textContent = money(hoverHdr.price);
      $('sk-delta').innerHTML = deltaPair(hoverHdr.chg, hoverHdr.pct);
      $('sk-sub-line').innerHTML = `<span>${esc(hoverHdr.label)}</span>`;
      return;
    }
    $('sk-price').textContent = money(price);
    $('sk-delta').innerHTML = price == null ? '' : deltaPair(chg, pct);

    const parts = [];
    const st = live && live.state;
    if (st === 'REGULAR') parts.push(`<span class="sk-live-dot"></span>Live${live.time ? ' · ' + esc(etStamp(live.time)) : ''}`);
    else if (live && live.time) parts.push('at ' + esc(etStamp(live.time)));
    else if (stock?.quote?.market_time) parts.push('as of ' + date(stock.quote.market_time, { month: 'numeric', day: 'numeric', year: 'numeric' }));
    if (live && live.prePrice != null && /PRE/.test(st || '')) {
      parts.push(`Pre-market <b>${money(live.prePrice)}</b> ${deltaPair(live.preChange, live.prePct)}`);
    } else if (live && live.postPrice != null && /POST|CLOSED/.test(st || '') && live.postTime > (live.time || 0)) {
      parts.push(`After hours <b>${money(live.postPrice)}</b> ${deltaPair(live.postChange, live.postPct)}`);
    }
    if (stock && !stock.active) parts.push('No longer listed');
    if (rangePerf) parts.push(rangePerf);
    $('sk-sub-line').innerHTML = parts.join('<span class="sk-sep">·</span>');

    $('sk-nav-mini').innerHTML = price == null ? ''
      : `<b>${esc(SYM)}</b> <span>${money(price)}</span> ${pct != null ? `<span class="${dirCls(pct)}">${signed(pct, v => v.toFixed(2) + '%')}</span>` : ''}`;
  }

  // ── Stats column (next to the chart) ──────────────────────────────────────
  let extras = null;      // /api/stock/<sym>/extras (short interest, put/call, size rank)
  async function loadExtras() {
    if (isOther || (stock && stock.is_etf)) return;
    try { extras = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/extras`); } catch (e) { return; }
    renderQuick();
    renderTags();
  }

  // Tags under the price: what stands out, each opening the matching list
  function renderTags() {
    const tags = (extras && extras.tags) || [];
    $('sk-tags').innerHTML = tags.map(t =>
      `<a class="sk-tag" href="${esc(t.url)}" data-tip="${esc(t.tip)}">${esc(t.label)}</a>`).join('');
    $('sk-tags').hidden = !tags.length;
    if ($('sk-chart-wrap').offsetParent) drawChart();   // the row moves the chart down: refit
  }

  function rangeBar(lo, hi, cur) {
    if (lo == null || hi == null || hi <= lo) return null;
    const pos = cur == null ? null : Math.min(100, Math.max(0, (cur - lo) / (hi - lo) * 100));
    return `<span class="sk-slider"><span class="sk-sl-lo">${money(lo)}</span>
      <span class="sk-sl-track">${pos == null ? '' : `<i style="left:${pos}%"></i>`}</span>
      <span class="sk-sl-hi">${money(hi)}</span></span>`;
  }
  const tipAttr = t => t ? ` data-tip="${esc(t)}" tabindex="0"` : '';

  function renderQuick() {
    const q = (stock && stock.quote) || {};
    const L = live || {};
    const st = (prof && prof.stats) || {};
    const price = L.price ?? q.price;
    const rows = [];
    // label html, value html
    const row = (lbl, val) => { if (val != null && val !== '' && val !== NA) rows.push(`<div class="sk-q-row"><div class="sk-q-lbl">${lbl}</div><div class="sk-q-val">${val}</div></div>`); };
    const lab = (text, tip) => `<span class="sk-q-name${tip ? ' sk-dotted' : ''}"${tipAttr(tip)}>${text}</span>`;
    const sub = (text, tip) => `<span class="sk-q-sub${tip ? ' sk-dotted' : ''}"${tipAttr(tip)}>${text}</span>`;

    if (!isIndex) {
      if (stock && stock.is_etf) {
        row(lab('Net Assets'), st.net_assets ? big(st.net_assets) : null);
        row(lab('Expense Ratio', 'Yearly fund fee as a share of assets'), st.expense_ratio != null ? pctFrac(st.expense_ratio) : null);
      } else {
        const mc = L.marketCap ?? q.market_cap;
        const sz = extras && extras.size;
        const capUrl = sz ? `list.html?cap=${encodeURIComponent(sz.key || '')}` : '';
        row(lab('Market Cap') + (sz ? ` <a class="sk-q-tag" href="${capUrl}" data-tip="#${num(sz.rank, 0)} by market cap among US-listed stocks. See the ranking">#${num(sz.rank, 0)}</a>` : ''),
          mc ? big(mc) + (sz ? ` <a class="sk-q-tag sk-q-pill" href="${capUrl}" data-tip="See all ${esc(sz.class.toLowerCase())} stocks">${esc(sz.class.toUpperCase())}</a>` : '') : null);
        row(lab('P/E', 'Price ÷ earnings per share over the trailing twelve months') + ' ' + sub('TTM'),
          q.pe_ttm != null ? ratio(q.pe_ttm) : null);
      }
    }
    const vol = L.volume ?? q.volume, avg = L.avgVolume ?? q.avg_volume_3m;
    row(lab('Volume') + (avg ? ' ' + sub('RVOL', 'Relative volume: today’s volume ÷ 3-month average daily volume (' + big(avg, false) + ')') : ''),
      vol != null ? big(vol, false) + (avg ? ' ' + sub((vol / avg).toFixed(2)) : '') : null);
    row(lab('Day Range'), rangeBar(L.dayLow ?? q.day_low, L.dayHigh ?? q.day_high, price));
    row(lab('52 Week Range'), rangeBar(L.low52 ?? q.low_52w, L.high52 ?? q.high_52w, price));
    if (!isIndex) {
      const dy = q.dividend_yield;
      row(lab('Div Yield', 'Yearly dividend ÷ share price' + (st.dividend_rate ? ` (${money(st.dividend_rate)} per share)` : '')),
        dy ? pctPts(dy) : (stock && !stock.is_etf && q.price ? '0.00%' : null));
      const si = extras && extras.short_interest;
      if (si) {
        const rel = si.rel_pct;
        const relTxt = rel == null ? 'N/A' : (rel > 0 ? '+' : rel < 0 ? '-' : '') + Math.abs(rel).toFixed(1) + '%';
        const n = si.samples < 24 ? ` (only ${si.samples} reports available)` : ` (${si.samples} reports)`;
        const tip = `Shares sold short as a % of float, FINRA settlement ${date(si.as_of)}. `
          + `REL compares it with the 12-month average of ${si.avg_pct.toFixed(2)}%${n}.`;
        row(lab('Short Interest', tip) + ' ' + sub('REL', 'SI vs. 12M Avg = (current SI% − 12M avg SI%) ÷ 12M avg SI%'),
          si.current_pct.toFixed(2) + '% ' + sub(relTxt));
      } else if (st.short_pct_float != null) {
        row(lab('Short Interest', 'Shares sold short as a % of float'), pctFrac(st.short_pct_float));
      }
      const pc = extras && extras.put_call;
      if (pc && pc.oi_ratio != null) {
        row(lab('Put-Call Ratio', `Open interest in puts ÷ calls across the next ${pc.expirations} expirations. Above 1 leans bearish, below 0.7 bullish.`),
          ratio(pc.oi_ratio));
      }
      const ne = prof && prof.earnings && prof.earnings.next_date;
      row(lab('Next Earnings'), ne && ne * 1000 > Date.now() - 86400000 ? date(new Date(ne * 1000).toISOString()) : null);
    }
    $('sk-quick').innerHTML = rows.join('');
    $('sk-quick').hidden = !rows.length;
    if ($('sk-chart-wrap').offsetParent) drawChart();
  }

  // ── Price chart ───────────────────────────────────────────────────────────
  const RANGES = {
    '1D': ['5m', '1d', 'Today'], '5D': ['15m', '5d', 'Past 5 days'], '1M': ['60m', '1mo', 'Past month'],
    '3M': ['1d', '3mo', 'Past 3 months'], '6M': ['1d', '6mo', 'Past 6 months'], 'YTD': ['1d', 'ytd', 'Year to date'],
    '1Y': ['1d', '1y', 'Past year'], '5Y': ['1wk', '5y', 'Past 5 years'], 'ALL': ['1mo', 'max', 'All time'],
  };
  let chartReq = 0;
  async function loadChart(silent) {
    const id = ++chartReq;
    const [interval, r] = RANGES[range];
    if (!silent) { $('sk-chart-msg').textContent = 'Loading chart…'; $('sk-chart-msg').hidden = false; }
    try {
      const result = (await getJSON(`/api/chart?symbol=${encodeURIComponent(SYM)}&interval=${interval}&range=${r}`))?.chart?.result?.[0];
      if (id !== chartReq) return;
      const ts = result?.timestamp || [];
      const qd = result?.indicators?.quote?.[0] || {};
      const close = qd.close || [], vol = qd.volume || [];
      let pts = ts.map((t, i) => ({ t, p: close[i], v: vol[i] || 0 })).filter(x => x.p != null);
      const meta = result?.meta || {};
      const usEquity = meta.exchangeTimezoneName === 'America/New_York'
        && ['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX'].includes(meta.instrumentType);
      if ((range === '1D' || range === '5D') && usEquity) {
        pts = pts.filter(x => { const m = etMinutes(x.t); return m >= 570 && m <= 960; }); // 9:30–16:00 ET
      }
      if (pts.length < 2) throw new Error('no data');
      let session = null;
      if (range === '1D' && usEquity) {
        const start = pts[0].t - (etMinutes(pts[0].t) - 570) * 60;
        session = { start, end: start + 390 * 60 };
      }
      const base = range === '1D' ? (meta.chartPreviousClose ?? meta.previousClose ?? pts[0].p) : pts[0].p;
      chartData = { pts, base, session, intraday: ['1D', '5D', '1M'].includes(range) };
      sel = null;
      $('sk-chart-msg').hidden = true;
    } catch (e) {
      if (id !== chartReq) return;
      chartData = null;
      $('sk-chart-msg').textContent = 'Chart unavailable';
      $('sk-chart-msg').hidden = false;
    }
    renderRangePerf();
    drawChart();
  }

  // Change over the selected range (shown under the price when it isn't 1D)
  let rangePerf = '';
  function renderRangePerf() {
    rangePerf = '';
    if (chartData && range !== '1D') {
      const { pts, base } = chartData;
      const chg = pts[pts.length - 1].p - base, pct = base ? chg / base * 100 : null;
      rangePerf = `${deltaPair(chg, pct)} <span class="sk-rp-lbl">${RANGES[range][2].toLowerCase()}</span>`;
    }
    renderHeader();
  }

  const canvas = $('sk-chart');
  const chartLabel = $('sk-chart-label');
  let geom = null, hoverI = null, sel = null, dragging = false;
  const BG = '#0d0d17';

  // Smooth line through the points (monotone cubic: no overshoot past real highs/lows)
  function smoothPath(ctx, xs, ys) {
    const n = xs.length;
    ctx.moveTo(xs[0], ys[0]);
    if (n < 3) { for (let i = 1; i < n; i++) ctx.lineTo(xs[i], ys[i]); return; }
    const d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / ((xs[i + 1] - xs[i]) || 1e-6));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
      if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    for (let i = 0; i < n - 1; i++) {
      const h = (xs[i + 1] - xs[i]) / 3;
      ctx.bezierCurveTo(xs[i] + h, ys[i] + m[i] * h, xs[i + 1] - h, ys[i + 1] - m[i + 1] * h, xs[i + 1], ys[i + 1]);
    }
  }

  // Size the chart so it and the range buttons fit in the window (no scrolling
  // needed to reach them); the stats column's row spacing follows the chart.
  function fitChart() {
    const wrap = $('sk-chart-wrap'), ranges = $('sk-tabs'), quick = $('sk-quick');
    const vw = window.innerWidth, vh = window.innerHeight;
    const maxH = vw <= 760 ? 280 : Math.min(486, Math.max(320, vw * 0.3214));
    const top = wrap.getBoundingClientRect().top + window.scrollY;
    const below = ranges.offsetHeight + 16 + 16;          // gap + buttons + breathing room
    const h = Math.round(Math.max(140, Math.min(maxH, vh - top - below)));
    if (wrap.style.height !== h + 'px') wrap.style.height = h + 'px';
    // side-by-side layout: spread the stat rows over the chart's height
    const rows = quick.children.length;
    if (vw > 1100 && rows > 1) {
      const rowH = quick.children[0].offsetHeight;
      const gap = (h + below - 16 - 32 - rows * rowH) / (rows - 1);   // may use the space beside the buttons
      quick.style.gap = Math.max(8, Math.min(32, gap)) + 'px';
    } else quick.style.gap = '';
  }

  function drawChart() {
    const wrap = $('sk-chart-wrap');
    if (!wrap.offsetParent) return;          // tab hidden
    if (hoverI == null && !sel) fitChart();   // don't resize mid-hover
    const W = wrap.clientWidth, H = wrap.clientHeight, DPR = window.devicePixelRatio || 1;
    canvas.width = W * DPR; canvas.height = H * DPR;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    geom = null;
    chartLabel.hidden = true;
    if (!chartData) return;

    const { pts, base, session } = chartData;
    const n = pts.length;
    const PADX = 16, PADT = 40, PADB = 16;      // top room for the hover date label
    const plotW = W - PADX * 2;
    const xs = session
      ? pts.map(p => PADX + (p.t - session.start) / (session.end - session.start) * plotW)
      : pts.map((p, i) => PADX + i / (n - 1) * plotW);
    const vals = pts.map(p => p.p).concat(base != null ? [base] : []);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi === lo) { hi += 1; lo -= 1; }
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    const ys = pts.map(p => y(p.p));
    const last = pts[n - 1].p;
    const up = last >= base;
    const color = up ? '#2bff00' : '#ff1a1a';

    // previous close / range start: dotted line
    if (base != null) {
      ctx.strokeStyle = 'rgba(134,134,139,0.7)';
      ctx.lineWidth = 1;
      ctx.setLineDash([1, 3]);
      ctx.beginPath(); ctx.moveTo(0, Math.round(y(base)) + 0.5); ctx.lineTo(W, Math.round(y(base)) + 0.5); ctx.stroke();
      ctx.setLineDash([]);
    }

    // drag-to-measure band
    let a = null, b = null;
    if (sel && sel.b != null && sel.a !== sel.b) {
      [a, b] = sel.a < sel.b ? [sel.a, sel.b] : [sel.b, sel.a];
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(xs[a], PADT - 8, xs[b] - xs[a], H - PADT + 8);
    }

    // the line (dimmed past the hover point, Robinhood-style)
    const hv = hoverI != null && hoverI < n && a == null ? hoverI : null;
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
    if (hv != null && hv < n - 1) {     // grey out the part after the cursor
      ctx.save();
      ctx.beginPath(); ctx.rect(xs[hv], 0, W - xs[hv], H); ctx.clip();
      ctx.strokeStyle = BG; ctx.lineWidth = 4;
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      ctx.strokeStyle = 'rgba(134,134,139,0.55)'; ctx.lineWidth = 3;
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      ctx.restore();
    }

    // live end dot (1D while the market is open)
    if (hv == null && a == null && range === '1D' && live && live.state === 'REGULAR' && session) {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(xs[n - 1], ys[n - 1], 4, 0, Math.PI * 2); ctx.fill();
    }

    // edge fades
    const fade = Math.min(48, W * 0.06);
    let g = ctx.createLinearGradient(0, 0, fade, 0);
    g.addColorStop(0, BG); g.addColorStop(1, 'rgba(13,13,23,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, fade, H);
    g = ctx.createLinearGradient(W - fade, 0, W, 0);
    g.addColorStop(0, 'rgba(13,13,23,0)'); g.addColorStop(1, BG);
    ctx.fillStyle = g; ctx.fillRect(W - fade, 0, fade, H);

    geom = { xs, ys, W, H, pts };

    const cursor = (i, labelText) => {
      ctx.strokeStyle = 'rgba(134,134,139,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(xs[i]) + 0.5, PADT - 6); ctx.lineTo(Math.round(xs[i]) + 0.5, H); ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(xs[i], ys[i], 5, 0, Math.PI * 2); ctx.fill();
      if (labelText) {
        chartLabel.textContent = labelText;
        chartLabel.hidden = false;
        const w = chartLabel.offsetWidth;
        chartLabel.style.left = Math.min(Math.max(xs[i] - w / 2, 0), W - w) + 'px';
      }
    };

    if (a != null) {
      cursor(a, ''); cursor(b, '');
      const chg = pts[b].p - pts[a].p, pct = chg / pts[a].p * 100;
      chartLabel.textContent = `${tipLabel(pts[a].t)} – ${tipLabel(pts[b].t)}`;
      chartLabel.hidden = false;
      const w = chartLabel.offsetWidth, mid = (xs[a] + xs[b]) / 2;
      chartLabel.style.left = Math.min(Math.max(mid - w / 2, 0), W - w) + 'px';
      setHover({ price: pts[b].p, chg, pct, label: `${tipLabel(pts[a].t)} → ${tipLabel(pts[b].t)}` });
    } else if (hv != null) {
      cursor(hv, tipLabel(pts[hv].t));
      const chg = pts[hv].p - base, pct = base ? chg / base * 100 : null;
      setHover({ price: pts[hv].p, chg, pct, label: tipLabel(pts[hv].t) + (pts[hv].v ? ` · Vol ${big(pts[hv].v, false)}` : '') });
    } else {
      setHover(null);
    }
  }

  function setHover(h) {
    const was = hoverHdr;
    hoverHdr = h;
    if (h || was) renderHeader();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function niceTicks(lo, hi, count) {
    const span = hi - lo, step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || 10 * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toFixed(10));
    return out;
  }
  const fmtAxis = v => Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : Math.abs(v) >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : v.toFixed(2);

  const ET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  function etMinutes(t) {
    const parts = ET_FMT.formatToParts(new Date(t * 1000));
    const h = +parts.find(p => p.type === 'hour').value, m = +parts.find(p => p.type === 'minute').value;
    return h * 60 + m;
  }

  function tipLabel(t) {
    const d = new Date(t * 1000);
    if (range === '1D') return d.toLocaleTimeString('en-US', ET_TIME) + ' ET';
    return chartData && chartData.intraday
      ? d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function nearestIndex(clientX) {
    if (!geom) return null;
    const x = clientX - canvas.getBoundingClientRect().left;
    const xs = geom.xs;
    if (x > xs[xs.length - 1] + 30) return xs.length - 1;
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] < x) lo = mid; else hi = mid; }
    return Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
  }

  canvas.addEventListener('mousedown', e => {
    const i = nearestIndex(e.clientX);
    if (i == null) return;
    dragging = true; sel = { a: i, b: null };
    e.preventDefault();
  });
  canvas.addEventListener('mousemove', e => {
    const i = nearestIndex(e.clientX);
    if (i == null) return;
    if (dragging) { sel.b = i; hoverI = null; } else if (!sel || sel.b == null) hoverI = i;
    drawChart();
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    if (!sel || sel.b == null || sel.a === sel.b) sel = null;
  });
  canvas.addEventListener('mouseleave', () => { if (!dragging) { hoverI = null; sel = null; drawChart(); } });
  canvas.addEventListener('touchstart', e => { hoverI = nearestIndex(e.touches[0].clientX); sel = null; drawChart(); }, { passive: true });
  canvas.addEventListener('touchmove', e => {
    if (e.touches.length === 2) {
      sel = { a: nearestIndex(e.touches[0].clientX), b: nearestIndex(e.touches[1].clientX) };
      hoverI = null;
    } else hoverI = nearestIndex(e.touches[0].clientX);
    drawChart();
  }, { passive: true });
  canvas.addEventListener('touchend', () => { hoverI = null; sel = null; drawChart(); });

  // ── Key statistics ────────────────────────────────────────────────────────
  function renderStats() {
    const q = stock.quote || {}, f = stock.fundamentals || {}, r = stock.ratios || {};
    const price = live?.price ?? q.price;
    const range52 = q.low_52w != null && q.high_52w != null ? `${money(q.low_52w)} – ${money(q.high_52w)}` : NA;
    const fromHigh = price && q.high_52w ? (price / q.high_52w - 1) * 100 : null;
    const vsMA = ma => price && ma ? `${money(ma)} (${signed((price / ma - 1) * 100, v => v.toFixed(1) + '%')})` : NA;

    const groups = [
      ['Valuation', [
        ['Market Cap', big(q.market_cap)],
        ['Enterprise Value', big(r.enterprise_value)],
        ['P/E (TTM)', ratio(q.pe_ttm)],
        ['Forward P/E', ratio(q.pe_fwd)],
        ['P/S', ratio(r.ps)],
        ['P/B', ratio(q.price_to_book)],
        ['EV / EBITDA', ratio(r.ev_ebitda)],
        ['P / FCF', ratio(r.p_fcf)],
      ]],
      ['Profitability', [
        ['Revenue (TTM)', big(f.revenue_ttm)],
        ['EBITDA (TTM)', big(f.ebitda_ttm)],
        ['Net Income (TTM)', big(f.net_income_ttm)],
        ['Gross Margin', pctFrac(f.gross_margin)],
        ['Operating Margin', pctFrac(f.operating_margin)],
        ['Net Margin', pctFrac(f.net_margin)],
        ['ROE', pctFrac(f.roe)],
        ['ROA', pctFrac(f.roa)],
      ]],
      ['Growth & Health', [
        ['Revenue Growth (YoY)', signed(f.revenue_growth, pctFrac)],
        ['EPS Growth (YoY)', signed(f.eps_growth, pctFrac)],
        ['Free Cash Flow (TTM)', big(f.fcf_ttm)],
        ['Total Debt', big(f.total_debt)],
        ['Cash', big(f.cash)],
        ['Debt / Equity', ratio(f.debt_to_equity)],
        ['Current Ratio', ratio(f.current_ratio)],
        ['Shares Outstanding', big(q.shares_out || f.shares_out, false)],
      ]],
      ['Trading', [
        ['EPS (TTM)', q.eps_ttm != null ? money(q.eps_ttm) : (f.eps_ttm != null ? money(f.eps_ttm) : NA)],
        ['Forward EPS', money(q.eps_fwd)],
        ['Dividend Yield', q.dividend_yield ? pctPts(q.dividend_yield) : NA],
        ['52-Week Range', range52],
        ['From 52W High', signed(fromHigh, v => v.toFixed(1) + '%')],
        ['50-Day Avg', vsMA(q.ma50)],
        ['200-Day Avg', vsMA(q.ma200)],
        ['Volume / Avg (3M)', q.volume != null ? `${big(q.volume, false)} / ${big(q.avg_volume_3m, false)}` : NA],
      ]],
    ];
    if (stock.is_etf) {  // ETFs have no company financials: keep only rows with data
      groups.splice(1, 2);
      groups.forEach(g => { g[1] = g[1].filter(([, v]) => v !== NA); });
    }

    $('sk-stats').innerHTML = groups.map(([title, rows]) => `
      <div class="sk-stat-group">
        <div class="sk-stat-group-title">${title}</div>
        ${rows.map(([l, v]) => `<div class="sk-stat"><span class="sk-stat-lbl">${l}</span><span class="sk-stat-val${v === NA ? ' sk-na' : ''}">${v}</span></div>`).join('')}
      </div>`).join('');
    const notes = [];
    if (f.period_end) notes.push(`Financials through ${date(f.period_end)}`);
    if (q.updated_at) notes.push(`market data ${date(q.updated_at, { month: 'short', day: 'numeric' })}`);
    $('sk-stats-note').textContent = notes.join(' · ');
    $('sk-stats-card').hidden = false;
  }

  // ── Financials ────────────────────────────────────────────────────────────
  const FIN_ROWS = [
    ['Income statement'],
    ['Revenue', 'revenue', big],
    ['Gross Profit', 'gross_profit', big, true],
    ['Operating Income', 'operating_income', big],
    ['EBITDA', 'ebitda', big, true],
    ['Net Income', 'net_income', big],
    ['EPS (Diluted)', 'eps_diluted', v => v == null ? NA : (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2)],
    ['Cash flow'],
    ['Operating Cash Flow', 'op_cash_flow', big],
    ['Capital Expenditure', 'capex', v => v == null ? NA : big(-Math.abs(v)), true],
    ['Free Cash Flow', 'free_cash_flow', big],
    ['Balance sheet'],
    ['Total Assets', 'total_assets', big],
    ['Total Liabilities', 'total_liabilities', big],
    ['Shareholders’ Equity', 'equity', big],
    ['Cash', 'cash', big, true],
    ['Total Debt', 'total_debt', big, true],
    ['Shares Outstanding', 'shares_out', v => big(v, false)],
  ];

  function renderFinancials() {
    if (!stock || stock.is_etf) return;
    const all = stock.financials || [];
    if (!all.length) return;
    const rows = all.filter(r => r.period_type === finPeriod).slice(0, finPeriod === 'A' ? 6 : 8).reverse();
    const head = rows.map(r => finPeriod === 'A'
      ? `FY ${r.fiscal_year || r.period_end.slice(0, 4)}`
      : `${r.fiscal_period || 'Q'} ${r.fiscal_year || ''}`.trim());
    const sub = rows.map(r => date(r.period_end, { month: 'short', year: 'numeric' }));
    let html = `<thead><tr><th></th>${head.map((h, i) => `<th title="Period ended ${esc(sub[i])}">${esc(h)}</th>`).join('')}</tr></thead><tbody>`;
    if (!rows.length) {
      html += `<tr><td class="sk-empty" colspan="2">No ${finPeriod === 'A' ? 'annual' : 'quarterly'} data reported.</td></tr>`;
    }
    for (const [label, key, fmt, isSub] of FIN_ROWS) {
      if (!rows.length) break;
      if (!key) { html += `<tr class="sk-group"><td colspan="${rows.length + 1}">${label}</td></tr>`; continue; }
      if (rows.every(r => r[key] == null)) continue;
      html += `<tr class="${isSub ? 'sk-sub' : ''}"><td>${label}</td>${rows.map(r => {
        const v = r[key];
        return `<td class="${v != null && v < 0 && key !== 'capex' ? 'sk-neg' : ''}">${fmt(v)}</td>`;
      }).join('')}</tr>`;
    }
    $('sk-fin-table').innerHTML = html + '</tbody>';
    $('sk-fin-card').hidden = false;
    finRows = rows.map((r, i) => Object.assign({}, r, { _lbl: head[i] }));
    if (tab === 'financials') drawFinChart();
  }

  // ── Overview: snapshot cards (each opens its section) ─────────────────────
  function renderSnaps() {
    if (!stock || stock.is_etf) return;
    const cards = [];
    const a = stock.analysts, c = a && a.consensus;
    if (c) {
      const counts = RATINGS.map(r => c[r[0]] || 0), total = counts.reduce((x, y) => x + y, 0);
      let mean = c.rating_mean;
      if (mean == null && total) mean = counts.reduce((s, k, i) => s + k * (i + 1), 0) / total;
      const lbl = ratingLabel(mean);
      const price = (live && live.price) || (stock.quote && stock.quote.price);
      const up = c.target_mean && price ? (c.target_mean / price - 1) * 100 : null;
      const bar = total ? `<div class="sk-snap-bar">${RATINGS.map((r, i) => counts[i] ? `<div class="sk-f-${r[3]}" style="flex:${counts[i]}" title="${r[2]}: ${counts[i]}"></div>` : '').join('')}</div>` : '';
      if (lbl || c.target_mean) cards.push(['analysts', 'Analyst consensus',
        lbl ? `<span class="sk-r-${lbl[1]}">${lbl[0]}</span>` : NA,
        (c.target_mean ? `Avg target ${money(c.target_mean)}${up != null ? ` <span class="${dirCls(up)}">(${signed(up, v => v.toFixed(1) + '%')})</span>` : ''}` : '') + bar]);
    }
    const e = prof && prof.earnings;
    if (e && (e.next_date || (e.history || []).length)) {
      const h = (e.history || []).filter(x => x.actual != null && x.estimate != null);
      const beats = h.filter(x => x.actual >= x.estimate).length;
      const dots = h.map(x => `<i class="sk-beat-dot ${x.actual >= x.estimate ? 'beat' : 'miss'}" title="${esc(qLabelCal(x.quarter))}: ${x.actual >= x.estimate ? 'beat' : 'missed'}"></i>`).join('');
      const nd = e.next_date && e.next_date * 1000 > Date.now() - 86400000 ? date(new Date(e.next_date * 1000).toISOString()) : null;
      cards.push(['earnings', 'Next earnings', nd || NA,
        h.length ? `Beat estimates in ${beats} of last ${h.length} <span class="sk-beat-dots">${dots}</span>` : '']);
    }
    const inst = stock.institutions;
    if (inst && inst.holders) {
      cards.push(['ownership', 'Institutional ownership',
        inst.ownership_pct != null ? inst.ownership_pct.toFixed(1) + '%' : big(inst.value),
        `${num(inst.holders, 0)} holders${inst.shares_change_pct != null ? ` · shares <span class="${dirCls(inst.shares_change_pct)}">${signed(inst.shares_change_pct, v => v.toFixed(1) + '%')}</span> QoQ` : ''}`]);
    }
    const ins = stock.insiders || [];
    if (ins.length) {
      const cutoff = Date.now() - 90 * 86400000;
      const recent = ins.filter(t => t.trade_date && new Date(t.trade_date + 'T12:00:00') >= cutoff);
      const val = code => recent.filter(t => t.code === code).reduce((s, t) => s + (t.value || 0), 0);
      const cnt = code => recent.filter(t => t.code === code).length;
      const net = val('P') - val('S');
      cards.push(['insiders', 'Insider activity (90d)',
        recent.length ? `<span class="${dirCls(net)}">${net ? (net > 0 ? 'Net +' : 'Net ') + big(net) : 'No trades'}</span>` : 'No trades',
        `${cnt('P')} buy${cnt('P') === 1 ? '' : 's'} · ${cnt('S')} sale${cnt('S') === 1 ? '' : 's'} on the open market`]);
    }
    $('sk-snaps').innerHTML = cards.map(([t, l, v, s]) => `
      <button type="button" class="sk-snap" data-goto="${t}">
        <span class="sk-an-lbl">${l}</span>
        <span class="sk-snap-val">${v}</span>
        <span class="sk-snap-sub">${s}</span>
        <span class="sk-snap-go">View ${t} →</span>
      </button>`).join('');
  }

  // ── Overview: about ───────────────────────────────────────────────────────
  function renderAbout() {
    const p = prof && prof.profile;
    if (!p && !stock) return;
    const facts = [];
    const fact = (l, v) => { if (v) facts.push(`<div class="sk-fact"><b>${l}</b><span>${v}</span></div>`); };
    const ceo = p && (p.officers || []).find(o => /chief executive|ceo/i.test(o.title || ''));
    fact('CEO', ceo ? esc(ceo.name.replace(/^(Mr|Ms|Mrs|Dr)\.\s+/, '').replace(/\s+/g, ' ')) : '');
    fact('Employees', p && p.employees ? num(p.employees, 0) : '');
    fact('Headquarters', p ? esc([p.city, p.state || p.country].filter(Boolean).join(', ')) : '');
    if (p && p.website && /^https?:\/\//.test(p.website)) {
      fact('Website', `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>`);
    }
    // link to the lists; the DB's sector/industry names are what those lists use
    const sec = (stock && stock.sector) || (p && p.sector) || '';
    fact('Sector', sec ? (stock && stock.sector ? `<a href="list.html?sector=${encodeURIComponent(stock.sector)}">${esc(sec)}</a>` : esc(sec)) : '');
    if (stock && stock.industry) {
      fact('Industry', `<a href="list.html?industry=${encodeURIComponent(stock.industry)}">${esc(niceIndustry(stock.industry))}</a>`);
    } else fact('Industry', esc((p && p.industry) || ''));
    const text = (p && p.summary) || '';
    if (!text && !facts.length) return;
    $('sk-about-title').textContent = `About ${SYM}`;
    const el = $('sk-about-text');
    el.hidden = !text;
    const LIM = 420;
    const paint = open => {
      if (text.length <= LIM + 60) { el.textContent = text; return; }
      const cut = text.slice(0, LIM).replace(/\s+\S*$/, '');
      el.innerHTML = (open ? esc(text) + ' ' : esc(cut) + '… ')
        + `<button type="button" class="sk-read-more">${open ? 'Show less' : 'Read more'}</button>`;
      el.querySelector('button').onclick = () => paint(!open);
    };
    paint(false);
    $('sk-facts').innerHTML = facts.join('');
    $('sk-about-card').hidden = false;
  }

  // SEC industry names, tidied (matches the server's list titles)
  function niceIndustry(s) {
    return (s || '').replace(/\s*\([^)]*\)/g, '').split(';')[0].replace(', NEC', '').trim();
  }

  // ── Overview: peers + related ─────────────────────────────────────────────
  function renderPeers() {
    const peers = (stock && stock.peers) || [];
    if (!peers.length) return;
    const q = stock.quote || {};
    const self = { symbol: SYM, name: stock.name, price: (live && live.price) ?? q.price,
                   change_pct: (live && live.changePct) ?? q.change_pct, market_cap: q.market_cap, pe_ttm: q.pe_ttm, self: true };
    const rows = [self, ...peers];
    let html = '<thead><tr><th>Company</th><th>Price</th><th>Today</th><th>Market Cap</th></tr></thead><tbody>';
    html += rows.map(r => `<tr class="${r.self ? 'sk-self' : 'sk-click'}" ${r.self ? '' : `data-ticker="${esc(r.symbol)}"`}>
      <td><b>${esc(r.symbol)}</b><div class="sk-peer-name" title="${esc(r.name)}">${esc(shortName(r.name))}</div></td>
      <td>${money(r.price)}</td>
      <td class="${dirCls(r.change_pct)}">${signed(r.change_pct, v => v.toFixed(2) + '%')}</td>
      <td>${big(r.market_cap)}</td></tr>`).join('');
    $('sk-peers').innerHTML = html + '</tbody>';
    $('sk-peers-note').textContent = stock.industry ? `Similar size · ${stock.industry}` : 'Similar size';
    $('sk-peers-card').hidden = false;
  }

  function shortName(s) {
    return (s || '').replace(/\s+(American depositary shares|Common Stock|Class [A-C] Common Stock|Ordinary Shares).*$/i, '')
      .replace(/,? (Inc\.?|Corporation|Corp\.?|Incorporated|Ltd\.?|plc|N\.V\.|S\.A\.)$/i, '');
  }

  async function renderRelated() {
    const syms = ((prof && prof.related) || []).filter(s => s !== SYM && VALID.test(s)).slice(0, 8);
    if (!syms.length) return;
    let quotes = {};
    try { quotes = await getJSON(`/api/quotes?symbols=${syms.map(encodeURIComponent).join(',')}`); } catch (e) { /* chips without prices */ }
    $('sk-related').innerHTML = syms.map(s => {
      const q = quotes[s] || {};
      return `<button type="button" class="sk-chip-btn" data-ticker="${esc(s)}"><b>${esc(s)}</b>${q.changePct != null ? ` <span class="${dirCls(q.changePct)}">${signed(q.changePct, v => v.toFixed(2) + '%')}</span>` : ''}</button>`;
    }).join('');
    $('sk-related-wrap').hidden = false;
    if ($('sk-peers-card').hidden) {     // no DB peers (ETF, index): show the card with chips only
      $('sk-peers').innerHTML = '';
      $('sk-peers-note').textContent = '';
      $('sk-peers-card').querySelector('.sk-card-title').textContent = 'Related';
      $('sk-peers-card').hidden = false;
    }
  }

  // ── News ──────────────────────────────────────────────────────────────────
  function ago(sec) {
    const s = Date.now() / 1000 - sec;
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`;
    return date(new Date(sec * 1000).toISOString());
  }
  function newsItem(n) {
    const safe = /^https?:\/\//.test(n.link) ? n.link : '#';
    return `<a class="sk-news-item" href="${esc(safe)}" target="_blank" rel="noopener">
      ${n.thumb ? `<img class="sk-news-thumb" src="${esc(n.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '<div class="sk-news-thumb sk-news-ph"></div>'}
      <div class="sk-news-body">
        <div class="sk-news-title">${esc(n.title)}</div>
        <div class="sk-news-meta">${esc(n.publisher || '')}${n.time ? ' · ' + ago(n.time) : ''}</div>
      </div></a>`;
  }
  function renderNews() {
    const items = newsItems || [];
    const card = $('sk-news-list').closest('.sk-card');
    if (!items.length) { card.hidden = true; return; }
    $('sk-news-list').innerHTML = items.map(newsItem).join('');
    card.hidden = false;
    $('sk-news-preview-list').innerHTML = items.slice(0, 4).map(newsItem).join('');
    $('sk-news-preview').hidden = false;
  }

  // ── Earnings ──────────────────────────────────────────────────────────────
  const qLabelCal = q => { const m = /^(\d)Q(\d{4})$/.exec(q || ''); return m ? `Q${m[1]} ${m[2]}` : (q || ''); };
  const epsFmt = v => v == null ? NA : (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2);

  function renderEarnings() {
    const e = prof && prof.earnings;
    if (!e) return;
    const hist = (e.history || []).filter(x => x.actual != null || x.estimate != null);
    if (e.next_date && e.next_date * 1000 > Date.now() - 86400000) {
      const d = new Date(e.next_date * 1000);
      const days = Math.ceil((d - Date.now()) / 86400000);
      $('sk-next-date').textContent = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      $('sk-next-sub').textContent = [days > 0 ? `In ${days} day${days === 1 ? '' : 's'}` : days === 0 ? 'Today' : '',
        e.next_is_estimate ? 'Estimated date' : 'Confirmed', e.next_quarter ? `for ${qLabelCal(e.next_quarter)}` : ''].filter(Boolean).join(' · ');
      const est = [];
      if (e.eps_est != null) est.push(`<div><div class="sk-ins-sum-lbl">EPS estimate</div><b>${epsFmt(e.eps_est)}</b>${e.eps_low != null ? `<div class="sk-q-sub">${epsFmt(e.eps_low)} – ${epsFmt(e.eps_high)}</div>` : ''}</div>`);
      if (e.rev_est != null) est.push(`<div><div class="sk-ins-sum-lbl">Revenue estimate</div><b>${big(e.rev_est)}</b></div>`);
      $('sk-next-ests').innerHTML = est.join('');
      $('sk-next-card').hidden = false;
    }
    if (hist.length) {
      $('sk-eps-note').textContent = `Last ${hist.length} quarters${e.eps_est != null ? ' + next estimate' : ''}`;
      $('sk-eps-card').hidden = false;
      let html = '<thead><tr><th>Quarter</th><th>Reported</th><th>EPS Estimate</th><th>EPS Actual</th><th>Surprise</th><th>Surprise %</th></tr></thead><tbody>';
      html += hist.slice().reverse().map(x => {
        const diff = x.actual != null && x.estimate != null ? x.actual - x.estimate : null;
        const pct = diff != null && x.estimate ? diff / Math.abs(x.estimate) * 100 : null;
        return `<tr><td>${esc(qLabelCal(x.quarter))}${x.fiscal_quarter ? `<div class="sk-peer-name">Fiscal ${esc(qLabelCal(x.fiscal_quarter))}</div>` : ''}</td>
          <td>${x.reported ? date(new Date(x.reported * 1000).toISOString()) : NA}</td>
          <td>${epsFmt(x.estimate)}</td><td><b>${epsFmt(x.actual)}</b></td>
          <td class="${dirCls(diff)}">${diff == null ? NA : (diff >= 0 ? '+' : '-') + '$' + Math.abs(diff).toFixed(2)}</td>
          <td class="${dirCls(pct)}">${signed(pct, v => v.toFixed(1) + '%')}</td></tr>`;
      }).join('');
      $('sk-earn-hist').innerHTML = html + '</tbody>';
      $('sk-earn-hist-card').hidden = false;
    }
    if (tab === 'earnings') drawEpsChart();
  }

  function drawEpsChart() {
    const wrap = $('sk-eps-wrap'), cv = $('sk-eps-chart');
    const e = prof && prof.earnings;
    if (!wrap.offsetParent || !e) return;
    const pts = (e.history || []).filter(x => x.actual != null || x.estimate != null)
      .map(x => ({ lbl: qLabelCal(x.quarter), est: x.estimate, act: x.actual }));
    if (e.eps_est != null) pts.push({ lbl: qLabelCal(e.next_quarter) || 'Next', est: e.eps_est, act: null, next: true });
    if (!pts.length) return;
    const W = wrap.clientWidth, H = wrap.clientHeight, DPR = window.devicePixelRatio || 1;
    cv.width = W * DPR; cv.height = H * DPR;
    const ctx = cv.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const PADL = 56, PADR = 16, PADT = 30, PADB = 44;
    const vals = pts.flatMap(p => [p.est, p.act]).filter(v => v != null);
    let lo = Math.min(...vals, 0), hi = Math.max(...vals);
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.12; hi += pad; if (lo < 0) lo -= pad;
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    const step = (W - PADL - PADR) / pts.length;
    const x = i => PADL + step * (i + 0.5);
    ctx.font = '13px Zain, sans-serif';
    ctx.textBaseline = 'middle';
    for (const v of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = v === 0 ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.textAlign = 'right'; ctx.fillText(epsFmt(v), PADL - 10, y(v));
    }
    ctx.textAlign = 'center';
    pts.forEach((p, i) => {
      const xx = x(i);
      ctx.fillStyle = p.next ? 'rgba(152,188,255,0.9)' : 'rgba(255,255,255,0.45)';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(p.lbl, xx, H - 22);
      if (p.next) { ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillText('Upcoming', xx, H - 6); }
      if (p.est != null) {
        ctx.strokeStyle = p.next ? '#98bcff' : 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(xx, y(p.est), 9, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (p.act != null) {
        const beat = p.est == null || p.act >= p.est;
        ctx.fillStyle = beat ? '#2bff00' : '#ff3b3b';
        ctx.beginPath(); ctx.arc(xx, y(p.act), 7, 0, Math.PI * 2); ctx.fill();
        const top = Math.min(y(p.act), p.est != null ? y(p.est) : Infinity) - 16;
        ctx.font = '700 14px Zain, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.fillText(epsFmt(p.act), xx, top);
        ctx.font = '13px Zain, sans-serif';
      } else if (p.est != null) {
        ctx.font = '700 14px Zain, sans-serif';
        ctx.fillStyle = '#98bcff';
        ctx.fillText(epsFmt(p.est), xx, y(p.est) - 16);
        ctx.font = '13px Zain, sans-serif';
      }
    });
    ctx.textAlign = 'left';
  }

  // ── Ownership: float + short interest ─────────────────────────────────────
  function renderOwnershipExtra() {
    const st = prof && prof.stats;
    if (!st || (stock && stock.is_etf)) return;
    const q = (stock && stock.quote) || {};
    const cells = [
      ['Shares outstanding', q.shares_out ? big(q.shares_out, false) : null],
      ['Float', st.float_shares ? big(st.float_shares, false) : null],
      ['Held by insiders', st.insiders_pct != null ? pctFrac(st.insiders_pct) : null],
      ['Held by institutions', st.institutions_pct != null ? pctFrac(st.institutions_pct) : null],
      ['Short % of float', st.short_pct_float != null ? pctFrac(st.short_pct_float) : null],
      ['Days to cover', st.short_ratio != null ? ratio(st.short_ratio) : null],
    ].filter(c => c[1] != null);
    if (!cells.length) return;
    $('sk-float').innerHTML = cells.map(([l, v]) => `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val">${v}</div></div>`).join('');
    $('sk-float-card').hidden = false;
  }

  // ── Financials chart (revenue / net income / FCF bars) ────────────────────
  let finRows = [];
  const finCanvas = $('sk-fin-chart');
  let finGeom = null;
  function drawFinChart(hoverIdx) {
    const wrap = $('sk-fin-chart-wrap');
    if (!wrap.offsetParent || !finRows.length) return;
    const W = wrap.clientWidth, H = wrap.clientHeight, DPR = window.devicePixelRatio || 1;
    finCanvas.width = W * DPR; finCanvas.height = H * DPR;
    const ctx = finCanvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const series = [['revenue', '#98bcff'], ['net_income', '#2bff00'], ['free_cash_flow', '#ffd15c']];
    const vals = finRows.flatMap(r => series.map(([k]) => r[k])).filter(v => v != null);
    if (!vals.length) return;
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    if (hi === lo) hi = lo + 1;
    const PADL = 64, PADR = 8, PADT = 12, PADB = 28;
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    ctx.font = '13px Zain, sans-serif';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    for (const v of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = v === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillText(big(v).replace('.00', ''), PADL - 8, y(v));
    }
    const group = (W - PADL - PADR) / finRows.length;
    const bw = Math.min(26, group * 0.7 / series.length);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    finRows.forEach((r, i) => {
      const gx = PADL + group * i + group / 2;
      if (hoverIdx === i) { ctx.fillStyle = 'rgba(255,255,255,0.04)'; ctx.fillRect(PADL + group * i, PADT, group, H - PADT - PADB); }
      series.forEach(([k, col], j) => {
        const v = r[k];
        if (v == null) return;
        const x0 = gx + (j - series.length / 2) * bw;
        const y0 = y(Math.max(v, 0)), y1 = y(Math.min(v, 0));
        ctx.fillStyle = v < 0 ? '#ff3b3b' : col;
        ctx.globalAlpha = hoverIdx == null || hoverIdx === i ? 0.9 : 0.45;
        roundRect(ctx, x0 + 1, y0, bw - 2, Math.max(1, y1 - y0), 3); ctx.fill();
        ctx.globalAlpha = 1;
      });
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.fillText(r._lbl, gx, H - 8);
    });
    ctx.textAlign = 'left';
    finGeom = { PADL, group, W };
    const tipEl = $('sk-fin-tip');
    if (hoverIdx != null && finRows[hoverIdx]) {
      const r = finRows[hoverIdx];
      tipEl.innerHTML = `<b>${esc(r._lbl)}</b><div class="sk-tip-sub">Revenue ${big(r.revenue)} · Net income <span class="${dirCls(r.net_income)}">${big(r.net_income)}</span>${r.free_cash_flow != null ? ` · FCF ${big(r.free_cash_flow)}` : ''}${r.revenue && r.net_income != null ? ` · Margin ${(r.net_income / r.revenue * 100).toFixed(1)}%` : ''}</div>`;
      tipEl.hidden = false;
      const w = tipEl.offsetWidth;
      tipEl.style.left = Math.min(Math.max(PADL + group * (hoverIdx + 0.5), w / 2), W - w / 2) + 'px';
    } else tipEl.hidden = true;
  }
  finCanvas.addEventListener('mousemove', e => {
    if (!finGeom) return;
    const x = e.clientX - finCanvas.getBoundingClientRect().left;
    const i = Math.floor((x - finGeom.PADL) / finGeom.group);
    drawFinChart(i >= 0 && i < finRows.length ? i : null);
  });
  finCanvas.addEventListener('mouseleave', () => drawFinChart());

  // ── Institutional ownership (13F) ─────────────────────────────────────────
  function renderInstitutions() {
    const d = stock && stock.institutions;
    if (!d || !d.holders) return;
    const qLabel = iso => {
      const dt = new Date(iso + 'T12:00:00');
      return `Q${Math.floor(dt.getMonth() / 3) + 1} ${dt.getFullYear()}`;
    };
    const cells = [
      ['Institutional ownership', d.ownership_pct != null ? d.ownership_pct.toFixed(1) + '%' : NA, ''],
      ['Holders', num(d.holders, 0) + (d.holders_prev != null ? ` <span class="sk-sub-val ${dirCls(d.holders - d.holders_prev)}">${signed(d.holders - d.holders_prev, v => num(v, 0))}</span>` : ''), ''],
      ['Shares held', big(d.shares, false), ''],
      ['Value', big(d.value), ''],
      ['Shares change (QoQ)', signed(d.shares_change_pct, v => v.toFixed(1) + '%'), dirCls(d.shares_change_pct)],
    ];
    if (d.new_positions != null) {
      cells.push(['New / closed positions', `<span class="sk-up">${num(d.new_positions, 0)}</span> / <span class="sk-dn">${num(d.closed_positions, 0)}</span>`, '']);
      cells.push(['Increased / decreased', `<span class="sk-up">${num(d.increased, 0)}</span> / <span class="sk-dn">${num(d.decreased, 0)}</span>`, '']);
    }
    $('sk-inst-summary').innerHTML = cells.map(([l, v, c]) =>
      `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${v}</div></div>`).join('');
    $('sk-inst-note').textContent = `As of ${qLabel(d.period)}` + (d.prev_period ? ` · changes vs ${qLabel(d.prev_period)}` : '');

    let html = `<thead><tr><th>Holder</th><th>Shares</th><th>Value</th><th>% of Shares Out</th><th>Change (shares)</th><th>Change</th></tr></thead><tbody>`;
    html += d.top.map(h => {
      const prevShares = h.change != null ? h.shares - h.change : null;
      const pct = prevShares ? h.change / prevShares * 100 : null;
      const chgCell = h.is_new ? '<span class="sk-code buy">New</span>'
        : h.change == null ? NA
        : `<span class="${dirCls(h.change)}">${signed(h.change, v => num(v, 0))}</span>`;
      return `<tr>
        <td title="${esc(h.name)}">${esc(titleCase(h.name))}</td>
        <td>${num(h.shares, 0)}</td>
        <td>${big(h.value)}</td>
        <td>${h.pct_out != null ? h.pct_out.toFixed(2) + '%' : NA}</td>
        <td>${chgCell}</td>
        <td class="${dirCls(pct)}">${pct != null && !h.is_new ? signed(pct, v => v.toFixed(1) + '%') : ''}</td>
      </tr>`;
    }).join('');
    $('sk-inst-table').innerHTML = html + '</tbody>';
    $('sk-inst-card').hidden = false;
  }

  // ── Analyst ratings ───────────────────────────────────────────────────────
  const RATINGS = [
    ['strong_buy', 'strongBuy', 'Strong Buy', 'sb'], ['buy', 'buy', 'Buy', 'b'],
    ['hold', 'hold', 'Hold', 'h'], ['sell', 'sell', 'Sell', 's'],
    ['strong_sell', 'strongSell', 'Strong Sell', 'ss'],
  ];
  function ratingLabel(mean) {
    if (mean == null) return null;
    return mean < 1.5 ? ['Strong Buy', 'sb'] : mean < 2.5 ? ['Buy', 'b'] : mean < 3.5 ? ['Hold', 'h']
      : mean < 4.5 ? ['Sell', 's'] : ['Strong Sell', 'ss'];
  }
  const ACTIONS = { up: ['Upgrade', 'buy'], down: ['Downgrade', 'sell'], init: ['Initiated', ''],
                    main: ['Maintains', ''], reit: ['Reiterated', ''] };
  let anShowAll = false;

  function periodLabel(e) {
    const base = { '0q': 'Current Qtr', '+1q': 'Next Qtr', '0y': 'Current Year', '+1y': 'Next Year' }[e.period] || e.period;
    if (!e.end_date) return base;
    const d = new Date(e.end_date + 'T12:00:00');
    const sub = e.period.endsWith('q')
      ? `Q ending ${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
      : `FY ending ${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`;
    return `${base}<div class="sk-th-sub">${sub}</div>`;
  }

  function renderAnalysts() {
    const a = stock && stock.analysts;
    if (!a || (!a.consensus && !(a.estimates || []).length && !(a.actions || []).length)) return;
    const c = a.consensus || {};
    const counts = RATINGS.map(r => c[r[0]] || 0);
    const total = counts.reduce((x, y) => x + y, 0);
    let mean = c.rating_mean;
    if (mean == null && total) mean = counts.reduce((s, n, i) => s + n * (i + 1), 0) / total;
    const lbl = ratingLabel(mean);
    const nAnalysts = total || c.analysts || null;        // analysts with a rating
    const nTargets = c.analysts || null;                  // analysts with a price target

    // Consensus block
    let h = '';
    if (lbl) {
      const pos = Math.min(100, Math.max(0, (mean - 1) / 4 * 100));
      h += `<div class="sk-an-lbl">Consensus</div>
        <div class="sk-an-rating sk-r-${lbl[1]}">${lbl[0]}</div>
        <div class="sk-an-meta">${mean.toFixed(2)} on a 1–5 scale${nAnalysts ? ` · ${nAnalysts} analyst${nAnalysts === 1 ? '' : 's'}` : ''}</div>
        <div class="sk-an-scale"><div class="sk-an-marker" style="left:${pos}%"></div></div>
        <div class="sk-an-scale-lbls"><span>Strong Buy</span><span>Hold</span><span>Strong Sell</span></div>`;
    }
    if (total) {
      const max = Math.max(...counts);
      h += '<div class="sk-an-bars">' + RATINGS.map((r, i) => `
        <div class="sk-an-bar-row"><span>${r[2]}</span>
          <div class="sk-an-bar"><div class="sk-an-fill sk-f-${r[3]}" style="width:${max ? counts[i] / max * 100 : 0}%"></div></div>
          <b>${counts[i]}</b></div>`).join('') + '</div>';
      const trend = (c.trend || []).slice().reverse();   // oldest first
      if (trend.length > 1) {
        const tmax = Math.max(...trend.map(t => RATINGS.reduce((s, r) => s + (t[r[1]] || 0), 0)), 1);
        const mon = p => {
          const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + parseInt(p, 10));
          return d.toLocaleDateString('en-US', { month: 'short' });
        };
        h += '<div class="sk-an-trend">' + trend.map(t => {
          const tot = RATINGS.reduce((s, r) => s + (t[r[1]] || 0), 0);
          const segs = RATINGS.slice().reverse().map(r => t[r[1]] ? `<div class="sk-f-${r[3]}" style="height:${t[r[1]] / tmax * 100}%" title="${r[2]}: ${t[r[1]]}"></div>` : '').join('');
          return `<div class="sk-an-col"><div class="sk-an-stack" title="${tot} ratings">${segs}</div><span>${mon(t.period)}</span></div>`;
        }).join('') + '</div>';
      }
    }
    $('sk-an-consensus').innerHTML = h || '<div class="sk-empty">No rating consensus.</div>';

    // Price target block
    const price = (live && live.price) || (stock.quote && stock.quote.price) || c.price;
    let t = '';
    if (c.target_mean != null) {
      const up = price ? (c.target_mean / price - 1) * 100 : null;
      t += `<div class="sk-an-lbl">Average price target</div>
        <div class="sk-an-rating">${money(c.target_mean)}</div>
        <div class="sk-an-meta">${up != null ? `<span class="${dirCls(up)}">${signed(up, v => v.toFixed(1) + '%')}</span> ${up >= 0 ? 'upside' : 'downside'} from ${money(price)}` : ''}${nTargets ? ` · ${nTargets} target${nTargets === 1 ? '' : 's'}` : ''}</div>`;
      const lo = Math.min(c.target_low ?? c.target_mean, price ?? Infinity);
      const hi = Math.max(c.target_high ?? c.target_mean, price ?? -Infinity);
      const at = v => hi > lo ? (v - lo) / (hi - lo) * 100 : 50;
      if (c.target_low != null && c.target_high != null && c.target_high > c.target_low) {
        t += `<div class="sk-an-range">
            <div class="sk-an-range-band" style="left:${at(c.target_low)}%;width:${at(c.target_high) - at(c.target_low)}%"></div>
            <div class="sk-an-pin sk-an-pin-avg" style="left:${at(c.target_mean)}%" title="Average ${money(c.target_mean)}"></div>
            ${price ? `<div class="sk-an-pin sk-an-pin-px" style="left:${at(price)}%" title="Current ${money(price)}"><span>Now</span></div>` : ''}
          </div>`;
      }
      t += `<div class="sk-an-tgts">
          <div><div class="sk-ins-sum-lbl">Low</div><b>${money(c.target_low)}</b></div>
          <div><div class="sk-ins-sum-lbl">Median</div><b>${money(c.target_median)}</b></div>
          <div><div class="sk-ins-sum-lbl">High</div><b>${money(c.target_high)}</b></div>
        </div>`;
    }
    $('sk-an-target').innerHTML = t || '<div class="sk-empty">No price targets.</div>';

    // Estimates
    const ests = a.estimates || [];
    if (ests.length) {
      const pct = v => v == null ? NA : `<span class="${dirCls(v)}">${signed(v * 100, x => x.toFixed(1) + '%')}</span>`;
      const range = (l, hgh, f) => l == null || hgh == null ? NA : `${f(l)} – ${f(hgh)}`;
      const eps = v => v == null ? NA : (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2);
      const rev = v => big(v);
      const revCell = e => e.up_30d == null && e.down_30d == null ? NA
        : `<span class="sk-up">${e.up_30d || 0}↑</span> <span class="sk-dn">${e.down_30d || 0}↓</span>`;
      const rows = [
        ['EPS', null, 'group'],
        ['Consensus EPS', e => eps(e.eps_avg)],
        ['Low – High', e => range(e.eps_low, e.eps_high, eps), 'sub'],
        ['Year-ago EPS', e => eps(e.eps_year_ago), 'sub'],
        ['Growth', e => pct(e.eps_growth), 'sub'],
        ['Analysts', e => e.eps_analysts ?? NA, 'sub'],
        ['Revenue', null, 'group'],
        ['Consensus revenue', e => rev(e.rev_avg)],
        ['Low – High', e => range(e.rev_low, e.rev_high, rev), 'sub'],
        ['Year-ago revenue', e => rev(e.rev_year_ago), 'sub'],
        ['Growth', e => pct(e.rev_growth), 'sub'],
        ['Analysts', e => e.rev_analysts ?? NA, 'sub'],
        ['EPS estimate trend', null, 'group'],
        ['30 days ago', e => eps(e.eps_30d_ago), 'sub'],
        ['90 days ago', e => eps(e.eps_90d_ago), 'sub'],
        ['Change vs 90 days', e => e.eps_avg != null && e.eps_90d_ago ? pct(e.eps_avg / e.eps_90d_ago - 1) : NA, 'sub'],
        ['Revisions up / down (30d)', e => revCell(e), 'sub'],
      ];
      let html = `<thead><tr><th></th>${ests.map(e => `<th>${periodLabel(e)}</th>`).join('')}</tr></thead><tbody>`;
      html += rows.map(([l, f, kind]) => kind === 'group'
        ? `<tr class="sk-group"><td colspan="${ests.length + 1}">${l}</td></tr>`
        : `<tr class="${kind === 'sub' ? 'sk-sub' : ''}"><td>${l}</td>${ests.map(e => `<td>${f(e)}</td>`).join('')}</tr>`).join('');
      $('sk-an-est').innerHTML = html + '</tbody>';
      $('sk-an-est-wrap').hidden = false;
    }

    renderAnalystActions();
    const nm = [];
    const nMax = Math.max(nAnalysts || 0, nTargets || 0);
    if (nMax) nm.push(`${nMax} analyst${nMax === 1 ? '' : 's'}`);
    if (a.as_of) nm.push(`as of ${date(a.as_of)}`);
    $('sk-an-note').textContent = nm.join(' · ');
    $('sk-an-card').hidden = false;
  }

  function renderAnalystActions() {
    const acts = (stock.analysts && stock.analysts.actions) || [];
    if (!acts.length) return;
    const shown = anShowAll ? acts : acts.slice(0, 10);
    const ptCell = x => {
      if (x.pt_current == null) return NA;
      if (x.pt_prior == null || x.pt_prior === x.pt_current) return money(x.pt_current);
      const cls = x.pt_current > x.pt_prior ? 'sk-up' : 'sk-dn';
      return `<span class="sk-muted">${money(x.pt_prior)} →</span> <span class="${cls}">${money(x.pt_current)}</span>`;
    };
    const gradeCell = x => {
      if (!x.to_grade) return NA;
      if (!x.from_grade || x.from_grade === x.to_grade) return esc(x.to_grade);
      return `<span class="sk-muted">${esc(x.from_grade)} →</span> ${esc(x.to_grade)}`;
    };
    let html = '<thead><tr><th>Date</th><th>Firm</th><th>Action</th><th>Rating</th><th>Price Target</th></tr></thead><tbody>';
    html += shown.map(x => {
      const act = ACTIONS[x.action] || [x.action || NA, ''];
      return `<tr><td>${date(x.graded_at)}</td><td>${esc(x.firm)}</td>
        <td><span class="sk-code ${act[1]}">${act[0]}</span></td>
        <td>${gradeCell(x)}</td><td>${ptCell(x)}</td></tr>`;
    }).join('');
    $('sk-an-act').innerHTML = html + '</tbody>';
    const more = $('sk-an-more');
    more.hidden = acts.length <= 10;
    more.textContent = anShowAll ? 'Show less' : `Show ${acts.length - 10} more`;
    more.onclick = () => { anShowAll = !anShowAll; renderAnalystActions(); };
    $('sk-an-act-wrap').hidden = false;
  }

  // ── Insider trading ───────────────────────────────────────────────────────
  const CODES = {
    P: ['Buy', 'buy'], S: ['Sale', 'sell'], A: ['Award', ''], M: ['Option Exercise', ''],
    F: ['Tax Withholding', ''], G: ['Gift', ''], D: ['Return to Issuer', ''], C: ['Conversion', ''],
    X: ['Option Exercise', ''], J: ['Other', ''], I: ['Discretionary', ''], W: ['Inheritance', ''],
  };

  function renderInsiders() {
    if (!stock || stock.is_etf) return;
    const list = stock.insiders || [];
    const card = $('sk-ins-card');
    if (!stock.fundamentals && !list.length) return;  // not an SEC filer we track
    card.hidden = false;
    if (!list.length) {
      $('sk-ins-summary').innerHTML = '';
      $('sk-ins-table').innerHTML = `<tbody><tr><td class="sk-empty">No insider transactions filed in the period we have collected.</td></tr></tbody>`;
      return;
    }
    const cutoff = Date.now() - 90 * 86400000;
    const recent = list.filter(t => t.trade_date && new Date(t.trade_date + 'T12:00:00') >= cutoff);
    const sum = code => recent.filter(t => t.code === code).reduce((a, t) => a + (t.value || 0), 0);
    const buys = sum('P'), sells = sum('S');
    $('sk-ins-summary').innerHTML = [
      ['Open-market buys (90d)', big(buys), buys ? 'sk-up' : ''],
      ['Open-market sales (90d)', big(sells), sells ? 'sk-dn' : ''],
      ['Net', big(buys - sells), dirCls(buys - sells)],
    ].map(([l, v, c]) => `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${v.replace(/\$0\.00$/, '$0')}</div></div>`).join('');
    const first = list[list.length - 1];
    $('sk-ins-note').textContent = `${list.length}${list.length === 100 ? '+' : ''} transaction${list.length === 1 ? '' : 's'} since ${date(first.trade_date || first.filed_date)}`;

    let html = `<thead><tr><th>Date</th><th>Insider</th><th>Role</th><th>Transaction</th><th>Shares</th><th>Price</th><th>Value</th><th>Owned After</th></tr></thead><tbody>`;
    html += list.slice(0, 50).map(t => {
      const [label, cls] = CODES[t.code] || [t.code || '—', ''];
      const sign = t.acquired === false ? '-' : t.acquired ? '+' : '';
      return `<tr>
        <td>${date(t.trade_date || t.filed_date)}</td>
        <td title="${esc(t.owner_name)}">${esc(titleCase(t.owner_name))}</td>
        <td title="${esc(t.relationship || '')}">${esc(t.relationship || NA)}</td>
        <td><span class="sk-code ${cls}" title="Form 4 code ${esc(t.code || '')}">${esc(label)}</span></td>
        <td>${t.shares != null ? sign + num(t.shares, 0) : NA}</td>
        <td>${t.price ? money(t.price) : NA}</td>
        <td>${t.value ? big(t.value) : NA}</td>
        <td>${t.shares_after != null ? num(t.shares_after, 0) : NA}</td>
      </tr>`;
    }).join('');
    $('sk-ins-table').innerHTML = html + '</tbody>';
  }

  const KEEP_CAPS = new Set(['LLC', 'LP', 'LLP', 'FMR', 'UBS', 'AG', 'PLC', 'SA', 'NV', 'USA', 'US',
    'II', 'III', 'IV', 'NA', 'BNY', 'HSBC', 'BMO', 'TD', 'RBC', 'AXA', 'DWS', 'MFS', 'AQR', 'ETF']);
  function titleCase(s) {
    // SEC names are often "LAST FIRST M" or "FMR LLC" in caps; soften all-caps only
    if (!s) return '';
    return s.replace(/[A-Za-z][A-Za-z']*/g, w => {
      if (w !== w.toUpperCase()) return w;
      return KEEP_CAPS.has(w) ? w : w[0] + w.slice(1).toLowerCase();
    });
  }

  // ── Shortlist toggle (same localStorage list the dashboard reads) ─────────
  function initShortlist() {
    const btn = $('sk-shortlist-btn');
    const read = () => {
      try {
        const v = JSON.parse(localStorage.getItem('keyn_shortlist') || 'null');
        if (Array.isArray(v) && v.length) return v.filter(s => s && s.ticker);
      } catch (e) { /* ignore */ }
      return ['AAPL', 'TSLA', 'NVDA', 'MSFT', 'AMZN', 'META', 'SPY', 'QQQ']
        .map(t => ({ ticker: t, type: t === 'SPY' || t === 'QQQ' ? 'etf' : 'stock' }));
    };
    const paint = () => {
      const on = read().some(s => s.ticker === SYM);
      btn.classList.toggle('on', on);
      btn.querySelector('.sk-star').textContent = on ? '★' : '☆';
      btn.querySelector('.sk-shortlist-lbl').textContent = on ? 'On Shortlist' : 'Add to Shortlist';
    };
    btn.addEventListener('click', () => {
      let list = read();
      list = list.some(s => s.ticker === SYM)
        ? list.filter(s => s.ticker !== SYM)
        : list.concat([{ ticker: SYM, type: stock && stock.is_etf ? 'etf' : 'stock' }]);
      try { localStorage.setItem('keyn_shortlist', JSON.stringify(list)); } catch (e) { /* ignore */ }
      paint();
    });
    btn.hidden = false;
    paint();
  }
  // ── Boot (last, so every const above is initialised) ──────────────────────
  function boot() {
    if (!SYM || !VALID.test(SYM)) {
      $('sk-symbol').textContent = SYM || '—';
      $('sk-name').textContent = SYM ? 'Invalid ticker' : 'Stock';
      $('sk-chart-msg').textContent = '';
      showNotice(SYM ? `“${esc(SYM)}” isn’t a valid ticker.` : 'Search for a stock in the bar above to open its page.');
      return;
    }
    document.title = `KEYN – ${SYM}`;
    $('sk-symbol').textContent = (CUR || '') + SYM;
    document.querySelectorAll('.sk-sym-fill').forEach(el => { el.textContent = SYM; });

    const livePromise = loadLive();
    loadStock(livePromise);
    loadChart();
    loadProfile();
    loadNews();
    setInterval(loadLive, 30000);
    setInterval(() => { if (range === '1D') loadChart(true); }, 120000);

    document.querySelectorAll('#sk-tabs .sk-range').forEach(t => t.addEventListener('click', () => {
      document.querySelectorAll('#sk-tabs .sk-range').forEach(x => x.classList.toggle('active', x === t));
      range = t.dataset.range;
      hoverI = null; sel = null;
      loadChart();
    }));
    document.querySelectorAll('#sk-fin-tabs .pp-tab').forEach(t => t.addEventListener('click', () => {
      document.querySelectorAll('#sk-fin-tabs .pp-tab').forEach(x => x.classList.toggle('active', x === t));
      finPeriod = t.dataset.period;
      renderFinancials();
    }));
    document.querySelectorAll('.sk-nav-tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-goto]');
      if (g) showTab(g.dataset.goto);
    });
    window.addEventListener('hashchange', () => showTab(location.hash.slice(1) || 'overview', false));

    // sticky tab bar: show the mini price once the header scrolls away
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([en]) => $('sk-nav').classList.toggle('stuck', !en.isIntersecting),
        { threshold: 0, rootMargin: `-${headerH()}px 0px 0px 0px` }).observe($('sk-hero'));
    }
    let rt = null;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(redrawVisible, 80); });
    // header height changes (fonts, tags, after-hours line) move the chart: refit
    if ('ResizeObserver' in window) {
      let lastH = 0;
      new ResizeObserver(([en]) => {
        const h = Math.round(en.contentRect.height);
        if (h !== lastH) { lastH = h; if (tab === 'overview') drawChart(); }
      }).observe($('sk-hero'));
    }
  }
  boot();
})();
