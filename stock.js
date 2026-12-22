/**
 * Keyn stock page – stock.html?s=SYMBOL
 *
 * Data:
 *   /api/stock/<SYM>   profile, nightly quote snapshot, fundamentals, ratios,
 *                      financial statements, analyst data, institutions,
 *                      insider trades (database)
 *   /api/stock/<SYM>/live     price, day range, pre/after-hours (every 30s)
 *   /api/stock/<SYM>/profile  about, earnings history, short interest, related
 *   /api/stock/<SYM>/news     headlines
 *   /api/chart                price + volume history for the chart
 * The page is split into nine tabs, most with their own pages (see NAV); a tab or page only
 * appears when it has data. stock-pages.js draws the pages built from several sources at once
 * (growth, fair value, risk, dividends, management, short interest, seasonals, options, filings).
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
  const NA = '–';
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
  let lastShape = null, morph = null;   // range change: slide the old line into the new one
  let finPeriod = 'Q';
  let finAll = false;   // Keyn Unlocked: every period we have, not just the recent ones
  // A paid-feature note inside a card (partials/keyn-lock.js); removed again when not needed
  function lockNote(after, id, feature, opts) {
    let el = document.getElementById(id);
    if (!opts) { if (el) el.remove(); return; }
    if (!window.KeynLock || !after) return;
    if (!el) { el = document.createElement('div'); el.id = id; after.insertAdjacentElement('afterend', el); }
    el.innerHTML = KeynLock.html(Object.assign({ feature, compact: true }, opts));
  }
  let tab = 'overview';
  let biz = null;             // /api/stock/<sym>/business (revenue mix, customers, scorecard)
  let bizAxis = null;
  const isIndex = SYM.startsWith('^');
  const isKeyn = SYM === '^KEYN';   // our own index, served from /api/index/keyn
  const isOther = isIndex || SYM.includes('=') || SYM.endsWith('-USD');
  // ^KEYN in dollars: $10,000 put into it and into the S&P 500 on its first day (both start at 100).
  // Shown from 2016 on (ALL) with both lines at their own value; no intraday view.
  const KEYN_USD = 100;
  const usd0 = v => v == null || !isFinite(v) ? NA : '$' + Math.round(v).toLocaleString('en-US');
  if (isKeyn) range = 'ALL';
  // the header's value (the live quote), so the chart legend never disagrees with it
  const keynNow = () => { const p = headerQuote().price; return p == null ? null : p * KEYN_USD; };

  function showNotice(html) {
    const n = $('sk-notice');
    n.innerHTML = html;
    n.hidden = false;
  }

  // ── Section tabs ──────────────────────────────────────────────────────────
  // Tab -> its pages. Each page is a .sk-tab pane; the tab opens on the first one that has content.
  const NAV = {
    overview: [['overview']],
    trades: [['trades']],
    business: [['business', 'What it does'], ['moat', 'Moat'], ['phase', 'Phase'], ['management', 'Management']],
    financials: [['financials', 'Summary'], ['statements', 'Statements'], ['ratios', 'Ratios'], ['earnings', 'Earnings'], ['dividends', 'Dividends & buybacks'], ['risk', 'Risk']],
    growth: [['growth']],
    valuation: [['valuation', 'Fair value'], ['forecast', 'Forecast']],
    ownership: [['ownership', 'Funds'], ['insiders', 'Insiders'], ['short', 'Short interest']],
    technicals: [['technicals', 'Chart'], ['seasonals', 'Seasonals'], ['options', 'Options']],
    news: [['news', 'News'], ['filings', 'Filings']],
    community: [['community', 'Discussion'], ['ideas', 'Ideas'], ['calls', 'Ratings']],
  };
  const TAB_OF = {};
  Object.entries(NAV).forEach(([t, pages]) => pages.forEach(([p]) => { TAB_OF[p] = t; }));
  // links from before the nine tabs, and places inside a page
  const ALIAS = { ratings: 'score', analysts: 'forecast', comments: 'community' };
  const ANCHOR = { score: ['overview', 'sk-score'] };
  const pane = name => document.querySelector(`.sk-tab[data-tab="${name}"]`);
  const ALWAYS = new Set(['overview', 'community', 'ideas', 'calls']);
  function paneHasContent(name) {
    if (name === 'trades') return isKeyn;
    if (isKeyn) return name === 'overview';   // the server takes no posts about our own index
    if (name === 'technicals') return !!window.KeynTech;
    return ALWAYS.has(name) || !!pane(name).querySelector('.sk-card:not([hidden])');
  }
  const pagesOf = t => NAV[t].filter(([p]) => paneHasContent(p));

  // The tab bar settles once, when the first round of data is in, so tabs never pop in one by one.
  // Until then it shows the tabs this stock had last time (kept in localStorage; see the script in stock.html), or the usual set.
  const TAB_KEY = 'keyn-tabs2:' + SYM;
  let tabsFinal = isKeyn;
  function applyTabs() {
    const shown = [];
    document.querySelectorAll('.sk-nav-tab').forEach(b => {
      b.hidden = !pagesOf(b.dataset.tab).length;
      if (!b.hidden) shown.push(b.dataset.tab);
    });
    drawSubnav();
    return shown;
  }
  // The row of pages under the tab bar, when the open tab has more than one
  function drawSubnav() {
    const pages = pagesOf(TAB_OF[tab]), el = $('sk-subnav');
    const html = pages.length > 1 ? pages.map(([p, l]) =>
      `<button type="button" class="sk-sub${p === tab ? ' active' : ''}" data-page="${p}"${p === tab ? ' aria-current="page"' : ''}>${esc(l)}</button>`).join('') : '';
    if (el.dataset.html !== html) {
      el.dataset.html = html; el.innerHTML = html;
      const on = el.querySelector('.active');
      if (on) el.scrollLeft = on.offsetLeft - 24;
    }
    el.hidden = !html;
  }
  function settleTabs() {
    if (tabsFinal) return;
    tabsFinal = true;
    const shown = applyTabs();
    try { localStorage.setItem(TAB_KEY, shown.join(',')); } catch (e) { /* private mode */ }
    $('sk-nav').classList.remove('sk-loading');
  }
  // #hash or data-goto name -> [page, element to scroll to]; null when this stock has no such page
  function resolve(name) {
    name = ALIAS[name] || name;
    const [p, at] = ANCHOR[name] || [name, null];
    if (!TAB_OF[p]) return null;
    return paneHasContent(p) ? [p, at] : null;
  }
  let hashDone = false;   // the address's own page is opened once, when its data lands; after that the reader decides
  function updateTabs() {
    if (window.KeynPages) KeynPages.render();
    if (tabsFinal) applyTabs(); else drawSubnav();
    const want = location.hash.slice(1);
    if (hashDone || !want || want === tab) return;
    const at = resolve(want);
    if (at && (!at[1] || !$(at[1]).hidden)) goTo(want, false);
  }
  function goTo(name, scroll = true) {
    const at = resolve(name);
    if (!at) return false;
    hashDone = true;
    showTab(at[0], scroll && !at[1]);
    if (at[1] && !$(at[1]).hidden) {
      const nav = $('sk-nav').offsetHeight + headerH() + 12;
      window.scrollTo({ top: $(at[1]).getBoundingClientRect().top + window.scrollY - nav, behavior: scroll ? 'smooth' : 'auto' });
    }
    return true;
  }

  // height of the sticky site header (set by keyn-partials.js)
  const headerH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kh-h')) || 0;

  function showTab(name, scroll = true) {
    if (!TAB_OF[name] || (name === 'trades' && !isKeyn)) return;
    tab = name;
    const top = TAB_OF[name];
    if (name === 'trades') loadTrades();
    document.querySelectorAll('.sk-nav-tab').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === top);
      if (b.dataset.tab === top) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    document.querySelectorAll('.sk-tab').forEach(p => { p.hidden = p.dataset.tab !== name; });
    // the price chart belongs to the Overview; the ranges also drive the Technicals chart
    $('sk-chart-wrap').hidden = name !== 'overview';
    $('sk-tabs').hidden = name !== 'overview' && (name !== 'technicals' || txLocked);
    drawSubnav();
    const u = new URL(location.href);
    u.searchParams.delete('view');
    history.replaceState(null, '', u.pathname + u.search + (name === 'overview' ? '' : '#' + name));
    setTech(top === 'technicals', name === 'technicals');
    if (window.KeynPages) KeynPages.open(name);
    if (scroll) {
      // keep the tab bar where it is unless we're already past it
      const y = $('sk-nav-mark').getBoundingClientRect().top + window.scrollY - headerH();
      if (window.scrollY > y) window.scrollTo({ top: y, behavior: 'auto' });
    }
    const active = document.querySelector('.sk-nav-tab.active'), bar = $('sk-nav-tabs');
    if (active && bar) {   // sideways only: scrollIntoView would also move the page
      const l = active.offsetLeft - bar.offsetLeft, r = l + active.offsetWidth;
      if (l < bar.scrollLeft) bar.scrollLeft = l - 16; else if (r > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = r - bar.clientWidth + 16;
    }
    redrawVisible();
  }

  function redrawVisible() {
    if (tab === 'technicals') { if (txLocked) showTechRating(); else if (txOn) KeynTech.redraw(); return; }
    if (tab === 'overview') {
      drawChart();
      if (ratings && ratings.keyn && ratings.keyn.backtest) renderKeynChart(ratings.keyn.backtest);
    }
    if (tab === 'forecast') drawForecast();
    if (tab === 'financials') drawOvFin();
    if (tab === 'statements') drawFinChart();
    if (tab === 'earnings') drawEpsChart();
    if (tab === 'moat' && moatData) renderMoatChart(moatData);
    if (window.KeynPages) KeynPages.draw(tab);
  }

  // ── Technicals: the page is dark while the tab is open; its Chart page is drawn by technicals.js ──
  let txOn = false, txLocked = false;   // locked: a paid view this visitor can't open
  function setTech(dark, chart) {
    const html = document.documentElement;
    if (dark !== html.classList.contains('tx-dark')) {
      // Snap between light and dark: no element animates its colours during the swap
      html.classList.add('tx-snap');
      html.classList.toggle('tx-dark', dark);
      requestAnimationFrame(() => requestAnimationFrame(() => html.classList.remove('tx-snap')));
    }
    chart = chart && !!window.KeynTech && !isKeyn;
    if (chart === txOn) return;
    txOn = chart;
    hoverI = null; sel = null; setHover(null);
    if (chart) {
      KeynTech.mount($('tx'), { symbol: SYM, range, money, intro: true, selectRange, onHover: setHover, zones: RT_ZONES, ratingCls: RT_CLS, parts: TECH_PARTS, meterLeft,
        onLocked: () => { txLocked = true; $('sk-tabs').hidden = tab !== 'overview'; showTechRating(); } });
    } else KeynTech.unmount();
  }
  // The Technicals view shows the rating itself; where it's locked, the free rating card stands in
  function showTechRating() {
    const t = txLocked && ratings && ratings.technical;
    $('sk-tr-card').hidden = !t;
    if (t && tab === 'technicals') renderTechChart(t);
  }
  function selectRange(r) {
    range = r;
    document.querySelectorAll('#sk-tabs .sk-range').forEach(x => x.classList.toggle('active', x.dataset.range === r));
    hoverI = null; sel = null;
    loadChart();
    if (txOn) KeynTech.setRange(r);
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
      if ($('sk-name').querySelector('.ksk')) $('sk-name').textContent = SYM;   // no name came back: don't leave the placeholder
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
    renderAbout();
    renderEarnings();
    renderAnalystInsights();
    renderOvFinancials();
    initActions();
    if (ratings) renderSnap();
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
    renderRangePerf();
    if (isKeyn && chartData && !morph) drawChart();   // the legend shows this quote
    if (stock && stock.analysts && stock.analysts.consensus && !$('sk-ai-sec').hidden) { renderTarget(); drawForecast(); }
    if (live && !snapLive && !$('sk-snap').hidden) { snapLive = true; renderSnap(); }   // target upside against the live price
  }
  let snapLive = false;

  async function loadProfile() {
    if (isOther) return;
    try { prof = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/profile`); } catch (e) { return; }
    renderHeader();
    renderQuick();
    renderAbout();
    renderEarnings();
    renderOwnershipExtra();
    renderRelated();
    renderBizAbout();
    updateTabs();
  }

  async function loadBusiness() {
    if (isOther) return;
    try { biz = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/business`); } catch (e) { return; }
    renderBusiness();
    updateTabs();
  }

  let phaseData = null;
  async function loadPhase() {
    if (isOther) return;
    try { phaseData = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/phase`); } catch (e) { return; }
    renderPhase();
    renderSnap();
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
  function deltaPair(chg, pct, fa = v => v.toFixed(2)) {
    if (chg == null || pct == null || !isFinite(pct)) return '';
    const sgn = v => v > 0 ? '+' : v < 0 ? '-' : '';
    return `<span class="${dirCls(chg)}">${sgn(chg)}${fa(Math.abs(chg))}</span><span class="${dirCls(chg)}">${sgn(pct)}${Math.abs(pct).toFixed(2)}%</span>`;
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

    let { price, chg, pct } = headerQuote();
    if (isKeyn) { price = price == null ? null : price * KEYN_USD; chg = chg == null ? null : chg * KEYN_USD; }
    const fp = isKeyn ? usd0 : money, fd = isKeyn ? v => '$' + Math.round(v).toLocaleString('en-US') : undefined;
    if (hoverHdr) {
      $('sk-price').textContent = fp(hoverHdr.price);
      $('sk-delta').innerHTML = deltaPair(hoverHdr.chg, hoverHdr.pct, fd);
      $('sk-sub-line').innerHTML = `<span>${esc(hoverHdr.label)}</span>`;
      return;
    }
    $('sk-price').textContent = fp(price);
    document.title = price == null ? `Keyn | ${SYM}` : `Keyn | ${SYM} - ${fp(price)}`;
    // a range other than 1D replaces the daily change; the status line names the range
    $('sk-delta').innerHTML = price == null ? '' : rangePerf ? deltaPair(rangePerf.chg, rangePerf.pct) : deltaPair(chg, pct, fd);

    const parts = [];
    const st = live && live.state;
    if (isKeyn) {   // today's change, then what $10,000 from the start is worth in each
      parts.push(st === 'REGULAR' ? 'Today' : live && live.time
        ? new Date(live.time * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }) + ' close' : 'Last close');
      const cp = chartData && chartData.cmp ? chartData.pts[chartData.pts.length - 1].c : null;
      if (keyn && keyn.dates) parts.push(`$10,000 invested ${date(keyn.dates[0], { month: 'short', day: 'numeric', year: 'numeric' })}`);
      if (cp != null) parts.push(`S&amp;P 500 <b>${usd0(cp)}</b>`);
    }
    else if (rangePerf) parts.push(esc(rangePerf.label));
    else if (st === 'REGULAR') parts.push('Live');
    else if (live && live.time) parts.push('at ' + esc(etStamp(live.time)));
    else if (stock?.quote?.market_time) parts.push('as of ' + date(stock.quote.market_time, { month: 'numeric', day: 'numeric', year: 'numeric' }));
    if (rangePerf) { /* pre/after-hours moves are daily; hide them for longer ranges */ }
    else if (live && live.prePrice != null && /PRE/.test(st || '')) {
      parts.push(`Pre-market <b>${money(live.prePrice)}</b> ${deltaPair(live.preChange, live.prePct)}`);
    } else if (live && live.postPrice != null && /POST|CLOSED/.test(st || '') && live.postTime > (live.time || 0)) {
      parts.push(`After hours <b>${money(live.postPrice)}</b> ${deltaPair(live.postChange, live.postPct)}`);
    }
    if (stock && !stock.active) parts.push('No longer listed');
    $('sk-sub-line').innerHTML = parts.join('<span class="sk-sep"></span>');

    $('sk-nav-mini').innerHTML = price == null ? ''
      : `<b>${esc(SYM)}</b> <span>${fp(price)}</span> ${pct != null ? `<span class="${dirCls(pct)}">${signed(pct, v => v.toFixed(2) + '%')}</span>` : ''}`;
  }

  // ── Stats column (next to the chart) ──────────────────────────────────────
  let extras = null;      // /api/stock/<sym>/extras (short interest, put/call, size rank)
  async function loadExtras() {
    if (isOther || (stock && stock.is_etf)) return;
    try { extras = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/extras`); } catch (e) { return; }
    renderQuick();
    renderTags();
    updateTabs();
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

  // Daily closes for the past year, for the Performance panel's returns
  // Key stats panel under the chart (next to Analyst insights)
  function renderQuick() {
    const q = (stock && stock.quote) || {};
    const L = live || {};
    const st = (prof && prof.stats) || {};
    const price = L.price ?? q.price;
    const lab = (text, tip) => `<span class="sk-q-name${tip ? ' sk-dotted' : ''}"${tipAttr(tip)}>${text}</span>`;
    const sub = (text, tip) => `<span class="sk-q-sub${tip ? ' sk-dotted' : ''}"${tipAttr(tip)}>${text}</span>`;
    const items = [];
    const isEtf = stock && stock.is_etf;

    if (!isIndex) {
      if (isEtf) items.push([lab('Net Assets'), st.net_assets ? big(st.net_assets) : null]);
      else {
        const mc = L.marketCap ?? q.market_cap;
        const sz = extras && extras.size;
        const capUrl = sz ? `list.html?cap=${encodeURIComponent(sz.key || '')}` : '';
        items.push([lab('Market Cap') + (sz ? ` <a class="sk-q-tag" href="${capUrl}" data-tip="#${num(sz.rank, 0)} by market cap among US-listed stocks. See the ranking">#${num(sz.rank, 0)}</a>` : ''),
          mc ? big(mc) + (sz ? ` <a class="sk-q-tag sk-q-pill" href="${capUrl}" data-tip="See all ${esc(sz.class.toLowerCase())} stocks">${esc(sz.class.toUpperCase())}</a>` : '') : null]);
      }
    }
    const vol = L.volume ?? q.volume, avg = L.avgVolume ?? q.avg_volume_3m;
    items.push([lab('RVOL', 'Relative volume: today’s volume ÷ 3-month average daily volume'), vol != null && avg ? (vol / avg).toFixed(2) + '×' : null]);
    if (!isIndex) {
      const si = extras && extras.short_interest;
      if (si) {
        const rel = si.rel_pct;
        const tip = `Shares sold short as a % of float, FINRA settlement ${date(si.as_of)}. The change is vs. the 12-month average of ${si.avg_pct.toFixed(2)}%.`;
        items.push([lab('Short Interest', tip), si.current_pct.toFixed(2) + '%' + (rel != null ? ' ' + sub((rel > 0 ? '+' : '') + rel.toFixed(1) + '% vs avg') : '')]);
      } else if (st.short_pct_float != null) items.push([lab('Short Interest', 'Shares sold short as a % of float'), pctFrac(st.short_pct_float)]);
      const pc = extras && extras.put_call;
      items.push([lab('Put / Call', pc ? `Open interest in puts ÷ calls across the next ${pc.expirations} expirations. Above 1 leans bearish, below 0.7 bullish.` : ''), pc && pc.oi_ratio != null ? ratio(pc.oi_ratio) : null]);
      if (isEtf) items.push([lab('Expense Ratio', 'Yearly fund fee as a share of assets'), st.expense_ratio != null ? pctFrac(st.expense_ratio) : null]);
      const dy = q.dividend_yield;
      items.push([lab('Div Yield', 'Yearly dividend ÷ share price' + (st.dividend_rate ? ` (${money(st.dividend_rate)} per share)` : '')),
        dy ? pctPts(dy) : (stock && !isEtf && q.price ? '0.00%' : null)]);
      const ne = prof && prof.earnings && prof.earnings.next_date;
      items.push([lab('Next Earnings'), ne && ne * 1000 > Date.now() - 86400000 ? date(new Date(ne * 1000).toISOString()) : null]);
    }
    if (isKeyn && keyn) {
      const st = keyn.stats || {}, h = keyn.holdings || [], since = keyn.dates[0].slice(0, 4);
      items.push([lab('Holdings'), num(h.length, 0)]);
      items.push([lab(`Per Year Since ${since}`, 'Yearly return including the backtest'), st.cagr != null ? signed(st.cagr * 100, v => v.toFixed(1) + '%') : null]);
      items.push([lab(`S&amp;P 500 Since ${since}`, 'Yearly return of the S&P 500 with dividends'), st.spy_cagr != null ? signed(st.spy_cagr * 100, v => v.toFixed(1) + '%') : null]);
      items.push([lab('Max Drawdown', 'Largest fall from a high since the start'), st.max_dd != null ? (st.max_dd * 100).toFixed(1) + '%' : null]);
    }
    if (!isKeyn) {   // index points, not the dollars ^KEYN shows
      items.push([lab('Day Range'), rangeBar(L.dayLow ?? q.day_low, L.dayHigh ?? q.day_high, price)]);
      items.push([lab('52 Week Range'), rangeBar(L.low52 ?? q.low_52w, L.high52 ?? q.high_52w, price)]);
    }

    const html = items.filter(([, v]) => v != null && v !== '' && v !== NA)
      .map(([l, v, wide]) => `<div class="sk-q-row${wide ? ' sk-q-wide' : ''}"><div class="sk-q-lbl">${l}</div><div class="sk-q-val">${v}</div></div>`).join('');
    $('sk-quick').innerHTML = html ? `<h2 class="sk-sec-title">Key stats</h2><div class="sk-panel-grid">${html}</div>` : '';
    $('sk-quick').hidden = !html;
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
    if (!silent && !chartData) { $('sk-chart-skel').hidden = false; $('sk-chart-msg').hidden = true; }   // placeholder chart
    try {
      const result = (await getJSON(`/api/chart?symbol=${encodeURIComponent(SYM)}&interval=${interval}&range=${r}`))?.chart?.result?.[0];
      if (id !== chartReq) return;
      const ts = result?.timestamp || [];
      const qd = result?.indicators?.quote?.[0] || {};
      const close = qd.close || [], vol = qd.volume || [];
      const cmpR = result?.comparisons?.[0], cmpC = (cmpR && cmpR.close) || [];   // e.g. the S&P 500 under ^KEYN
      let pts = ts.map((t, i) => ({ t, p: close[i], v: vol[i] || 0, c: cmpC[i] })).filter(x => x.p != null);
      if (isKeyn) pts = pts.map(x => ({ ...x, p: x.p * KEYN_USD, c: x.c == null ? null : x.c * KEYN_USD }));
      const meta = result?.meta || {};
      const usEquity = meta.exchangeTimezoneName === 'America/New_York'
        && ['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX'].includes(meta.instrumentType);
      if (range === '5D' && usEquity) {
        pts = pts.filter(x => { const m = etMinutes(x.t); return m >= 570 && m <= 960; }); // 9:30–16:00 ET
      }
      // 1D on US stocks: the whole day, pre-market (4:00) to after hours (20:00), Robinhood-style
      let session = null, base = null, prior = false;
      if (range === '1D' && usEquity) {
        if (pts.length < 2) {   // no trades yet today (before 4 am, or a thin stock before the open): the last day
          const r5 = (await getJSON(`/api/chart?symbol=${encodeURIComponent(SYM)}&interval=5m&range=5d`))?.chart?.result?.[0];
          if (id !== chartReq) return;
          ({ pts, base } = lastDay(r5));
          prior = pts.length > 0 && etDay(pts[pts.length - 1].t) !== etDay(Date.now() / 1000);
        }
        if (pts.length >= 2) {
          session = tradingDay(pts[pts.length - 1].t, meta);
          // before the open Yahoo's chartPreviousClose is the close of two sessions back: use the last close
          if (base == null && !prior) base = meta.regularMarketTime < session.open && meta.regularMarketPrice != null
            ? meta.regularMarketPrice : (meta.chartPreviousClose ?? meta.previousClose);
        }
      }
      if (pts.length < 2) throw new Error('no data');
      base = base ?? (range === '1D' && !prior ? (meta.chartPreviousClose ?? meta.previousClose ?? pts[0].p) : pts[0].p);
      if (!silent && lastShape) morph = { from: lastShape, t0: performance.now() };
      const cmpBase = range === '1D' ? cmpR?.previousClose : pts[0].c;
      const cmp = cmpR && cmpBase && pts.every(x => x.c != null) ? { name: cmpR.name || cmpR.symbol, base: cmpBase, abs: isKeyn } : null;
      chartData = { pts, base, session, cmp, prior, intraday: ['1D', '5D', '1M'].includes(range) };
      sel = null;
      $('sk-chart-msg').hidden = $('sk-chart-skel').hidden = true;
    } catch (e) {
      if (id !== chartReq) return;
      chartData = null;
      $('sk-chart-skel').hidden = true;
      $('sk-chart-msg').textContent = 'Chart unavailable';
      $('sk-chart-msg').hidden = false;
    }
    renderRangePerf();
    drawChart();
  }

  // Change over the selected range (shown under the price when it isn't 1D)
  let rangePerf = null;   // change over the selected chart range (not 1D)
  function renderRangePerf() {
    rangePerf = null;
    if (chartData && range !== '1D' && !isKeyn) {
      const { pts, base } = chartData;
      const last = headerQuote().price ?? pts[pts.length - 1].p;   // live price, so it ticks with the header
      const chg = last - base, pct = base ? chg / base * 100 : null;
      rangePerf = { chg, pct, label: RANGES[range][2] };
    }
    renderHeader();
  }

  const canvas = $('sk-chart');
  const chartLabel = $('sk-chart-label');
  let geom = null, hoverI = null, sel = null, dragging = false;
  const BG = '#ffffff';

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

  // Chart height: about 30% of the window (like Robinhood), at least 180px
  function fitChart() {
    const wrap = $('sk-chart-wrap');
    const h = Math.round(Math.max(180, window.innerHeight * 0.3));
    if (wrap.style.height !== h + 'px') wrap.style.height = h + 'px';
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

    const { pts, base, session, cmp } = chartData;
    const n = pts.length;
    const PADX = 16, PADT = 40, PADB = 16;      // top room for the hover date label
    const plotW = W - PADX * 2;
    let xs = session
      ? pts.map(p => PADX + dayFrac(session, p.t) * plotW)
      : pts.map((p, i) => PADX + i / (n - 1) * plotW);
    // comparison (S&P 500): on ^KEYN at its own value (both began with the same $10,000); otherwise
    // rescaled to start where this line starts, so both show % change from there
    const cv = cmp ? pts.map(p => cmp.abs ? p.c : base * p.c / cmp.base) : null;
    const vals = pts.map(p => p.p).concat(base != null ? [base] : [], cv || []);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi === lo) { hi += 1; lo -= 1; }
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    let ys = pts.map(p => y(p.p));
    let baseY = base != null ? y(base) : null;
    // morph: resample the previous line to this one's length and ease each point into place
    if (morph) {
      const k = Math.min(1, (performance.now() - morph.t0) / 450), e = 1 - Math.pow(1 - k, 3);
      const f = morph.from, m = f.xs.length;
      const at = (arr, i) => { const u = i / (n - 1 || 1) * (m - 1), j = Math.floor(u), r = u - j; return j + 1 < m ? arr[j] + (arr[j + 1] - arr[j]) * r : arr[m - 1]; };
      xs = xs.map((x, i) => at(f.xs, i) + (x - at(f.xs, i)) * e);
      ys = ys.map((v, i) => at(f.ys, i) + (v - at(f.ys, i)) * e);
      if (baseY != null && f.baseY != null) baseY = f.baseY + (baseY - f.baseY) * e;
      if (k < 1) requestAnimationFrame(drawChart); else morph = null;
    }
    lastShape = { xs: xs.slice(), ys: ys.slice(), baseY };
    const last = pts[n - 1].p;
    const up = last >= base;
    const color = up ? '#0a9f3c' : '#d92d20';

    // previous close / range start: dotted line (^KEYN: only from the start, where both began at $10,000)
    if (base != null && !(isKeyn && range !== 'ALL')) {
      ctx.strokeStyle = 'rgba(134,134,139,0.7)';
      ctx.lineWidth = 1;
      ctx.setLineDash([1, 3]);
      ctx.beginPath(); ctx.moveTo(0, Math.round(baseY) + 0.5); ctx.lineTo(W, Math.round(baseY) + 0.5); ctx.stroke();
      ctx.setLineDash([]);
    }

    // drag-to-measure band
    let a = null, b = null;
    if (sel && sel.b != null && sel.a !== sel.b) {
      [a, b] = sel.a < sel.b ? [sel.a, sel.b] : [sel.b, sel.a];
      ctx.fillStyle = 'rgba(16,24,40,0.05)';
      ctx.fillRect(xs[a], PADT - 8, xs[b] - xs[a], H - PADT + 8);
    }

    // the line (dimmed past the hover point, Robinhood-style)
    const hv = hoverI != null && hoverI < n && a == null ? hoverI : null;
    // light fill under the line, fading to nothing at the bottom
    const top = Math.min(...ys);
    const grad = ctx.createLinearGradient(0, top, 0, H);
    grad.addColorStop(0, up ? 'rgba(10,159,60,0.14)' : 'rgba(217,45,32,0.14)');
    grad.addColorStop(1, 'rgba(16,24,40,0.0)');
    ctx.save();
    if (hv != null && hv < n - 1) { ctx.beginPath(); ctx.rect(0, 0, xs[hv], H); ctx.clip(); }
    ctx.beginPath(); smoothPath(ctx, xs, ys);
    ctx.lineTo(xs[n - 1], H); ctx.lineTo(xs[0], H); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.restore();

    if (cv) {
      const cy = cv.map(y);
      ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(134,134,139,0.5)';   // the benchmark: present, not competing
      ctx.beginPath(); smoothPath(ctx, xs, cy); ctx.stroke();
      if (hv != null) {
        ctx.fillStyle = 'rgba(134,134,139,0.95)';
        ctx.beginPath(); ctx.arc(xs[hv], cy[hv], 4, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (session) {   // 1D: pre-market and after hours in a lighter shade, the regular session in full colour
      ctx.strokeStyle = up ? 'rgba(10,159,60,0.38)' : 'rgba(217,45,32,0.38)';
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      const x0 = PADX + dayFrac(session, session.open) * plotW, x1 = PADX + dayFrac(session, session.close) * plotW;
      ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, x1 - x0, H); ctx.clip();
    }
    ctx.strokeStyle = color;
    ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
    if (session) ctx.restore();
    if (hv != null && hv < n - 1) {     // grey out the part after the cursor
      ctx.save();
      ctx.beginPath(); ctx.rect(xs[hv], 0, W - xs[hv], H); ctx.clip();
      ctx.strokeStyle = BG; ctx.lineWidth = 4;
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      ctx.strokeStyle = 'rgba(134,134,139,0.55)'; ctx.lineWidth = 3;
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      ctx.restore();
    }

    // live end dot (1D while trading, extended hours included)
    if (hv == null && a == null && range === '1D' && live && ['PRE', 'REGULAR', 'POST'].includes(live.state)
        && session && !chartData.prior) {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(xs[n - 1], ys[n - 1], 4, 0, Math.PI * 2); ctx.fill();
    }

    // edge fades
    const fade = Math.min(48, W * 0.06);
    let g = ctx.createLinearGradient(0, 0, fade, 0);
    g.addColorStop(0, BG); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, fade, H);
    g = ctx.createLinearGradient(W - fade, 0, W, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, BG);
    ctx.fillStyle = g; ctx.fillRect(W - fade, 0, fade, H);

    geom = { xs, ys, W, H, pts };

    // legend for the comparison: each line's change over the range, or to the hovered point
    const cmpPct = i => cv ? (cv[i] / base - 1) * 100 : null;
    const cmpTxt = i => !cv ? '' : cmp.abs ? `, ${cmp.name} ${usd0(cv[i])}` : `, ${cmp.name} ${signed(cmpPct(i), v => v.toFixed(2) + '%')}`;
    if (cv && hv == null && a == null) {   // while hovering, the header carries both
      const i = n - 1, f = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + '%';
      const items = cmp.abs   // ^KEYN: what each $10,000 is worth now
        ? [[color, 'Keyn Top Rated', usd0(keynNow() ?? pts[i].p)], ['rgba(134,134,139,0.9)', cmp.name, usd0(cv[i])]]
        : [[color, live && live.name || SYM, f((pts[i].p / base - 1) * 100)], ['rgba(134,134,139,0.9)', cmp.name, f(cmpPct(i))]];
      ctx.font = '600 12px Inter, sans-serif'; ctx.textBaseline = 'middle';
      let x = PADX;
      for (const [c, name, v] of items) {
        ctx.fillStyle = c; ctx.fillRect(x, 13, 12, 3);
        const t = `${name} ${v}`;
        ctx.fillStyle = 'rgba(16,24,40,0.75)'; ctx.fillText(t, x + 18, 15);
        x += 18 + ctx.measureText(t).width + 20;
      }
    }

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
      const s = chartData.session, t = pts[hv].t;
      const tag = s && t < s.open ? ', Pre-market' : s && t >= s.close ? ', After hours' : '';
      setHover({ price: pts[hv].p, chg, pct, label: tipLabel(t) + tag + (pts[hv].v ? `, Vol ${big(pts[hv].v, false)}` : '') + cmpTxt(hv) });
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

  const ET_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
  const etDay = t => ET_DAY.format(new Date(t * 1000));   // YYYY-MM-DD, sorts as text

  // The day's sessions (unix seconds): pre-market from 4:00 ET, regular 9:30–16:00, after hours to 20:00.
  // Yahoo's trading periods when they cover this day (so early closes are right), else those times.
  function tradingDay(t, meta) {
    const mid = t - (t % 60) - etMinutes(t) * 60;   // midnight ET
    const per = k => [...((meta.tradingPeriods || {})[k] || []).flat(), (meta.currentTradingPeriod || {})[k]]
      .find(p => p && p.start >= mid && p.start < mid + 86400);
    const pre = per('pre'), reg = per('regular'), post = per('post');
    return { start: pre?.start ?? mid + 240 * 60, open: reg?.start ?? mid + 570 * 60,
             close: reg?.end ?? mid + 960 * 60, end: post?.end ?? mid + 1200 * 60 };
  }

  // Where t falls across the day (0–1). An extended-hours minute gets half the width of a regular one,
  // so the session keeps most of the chart.
  const EXT_W = 0.5;
  function dayFrac(s, t) {
    const width = u => EXT_W * Math.min(Math.max(u - s.start, 0), s.open - s.start)
      + Math.min(Math.max(u - s.open, 0), s.close - s.open)
      + EXT_W * Math.min(Math.max(u - s.close, 0), s.end - s.close);
    return width(t) / width(s.end);
  }

  // The latest day in a multi-day intraday reply, and the regular-hours close of the day before it
  function lastDay(r) {
    const ts = r?.timestamp || [], q = r?.indicators?.quote?.[0] || {}, close = q.close || [], vol = q.volume || [];
    const all = ts.map((t, i) => ({ t, p: close[i], v: vol[i] || 0 })).filter(x => x.p != null);
    if (!all.length) return { pts: [], base: null };
    const d = etDay(all[all.length - 1].t);
    const prev = all.filter(x => { const m = etMinutes(x.t); return etDay(x.t) < d && m >= 570 && m < 960; });
    return { pts: all.filter(x => etDay(x.t) === d), base: prev.length ? prev[prev.length - 1].p : null };
  }

  function tipLabel(t) {
    const d = new Date(t * 1000);
    if (range === '1D') return (chartData && chartData.prior
      ? d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }) + ', ' : '')
      + d.toLocaleTimeString('en-US', ET_TIME) + ' ET';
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
    $('sk-stats-note').textContent = notes.join('. ');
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
    const ofType = all.filter(r => r.period_type === finPeriod), recent = finPeriod === 'A' ? 6 : 8;
    const rows = ofType.slice(0, finAll ? ofType.length : recent).reverse();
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
    const wrap = $('sk-fin-table').parentNode, h = stock.history || {};
    let more = document.getElementById('sk-fin-more');
    if (h.full && ofType.length > recent) {
      if (!more) { more = document.createElement('div'); more.id = 'sk-fin-more'; more.className = 'sk-fin-more'; wrap.insertAdjacentElement('afterend', more); }
      const n = finPeriod === 'A' ? `${ofType.length} years` : `${ofType.length} quarters`;
      more.innerHTML = `<button type="button" class="sk-link-btn">${finAll ? 'Show recent periods' : 'Show all ' + n}</button>`;
      more.firstChild.onclick = () => { finAll = !finAll; renderFinancials(); };
    } else if (more) more.remove();
    lockNote(wrap, 'sk-fin-lock', 'full_history', !h.full && h.hidden > 0
      ? { title: `Showing the last ${h.years} years`, body: 'Every year we have, for statements, earnings and metrics, is part of Keyn Unlocked.' } : null);
    finRows = rows.map((r, i) => Object.assign({}, r, { _lbl: head[i] }));
    if (tab === 'statements') drawFinChart();
  }

  // ── Overview: about ───────────────────────────────────────────────────────
  // ── Keyn Score: 1–10 prediction vs the S&P 500 (research/score) ──────────
  let scoreData = null;
  // Sector and large-cap rank above the Keyn Score drivers (two sources, either can land first)
  function renderScoreRanks() {
    const d = scoreData, k = ratings && ratings.keyn, items = [];
    if (k && k.rank) items.push(['Sector rank', `#${k.rank.n}`, `of ${k.rank.of} in ${esc(k.rank.sector)}`, `Where this stock's Keyn Score ranks among the ${k.rank.of} scored stocks in its sector (#1 = best).`]);
    const lg = d && d.backtest && d.backtest.large;
    if (d && d.L && lg) {
      const lb = lg.beat_rate, avg = ks => Math.round(ks.reduce((t, x) => t + lb[x], 0) / ks.length * 100);
      items.push(['Large-cap rank', `#${d.L}`, `of ${lg.n}`, `The same score, re-ranked among the ${lg.n} largest US stocks (#1 = best). Most large caps score high on the full 1–10 scale, so this tells them apart. In ${d.backtest.period} tests the top 30% of large caps beat the S&P 500 ${avg(['8', '9', '10'])}% of the time vs. ${avg(['1', '2', '3'])}% for the bottom 30%: a weaker edge than the main score.`]);
    }
    if (d && d.cov != null) items.push(['Data coverage', d.cov < 0.5 ? 'Limited' : `${Math.round(d.cov * 100)}%`, d.cov < 0.5 ? 'leans on price data' : 'of inputs available', 'Share of the score’s inputs available for this stock. New listings, stocks without analyst coverage and companies without US filings have fewer.']);
    $('sk-score-ranks').innerHTML = items.map(([l, v, sub, tip]) => `<div class="sk-kx-r"><span class="sk-dotted"${tipAttr(tip)}>${l}</span><b>${v}</b><em>${sub}</em></div>`).join('');
    $('sk-score-ranks').hidden = !items.length;
  }

  async function loadScore() {
    let d;
    try { d = await getJSON(`/api/score/${encodeURIComponent(SYM)}`); } catch (e) { return; }
    if (!d || !d.s) return;
    scoreData = d;
    $('sk-score-asof').textContent = `Updated ${date(d.as_of)}`;
    // what moved this stock's score: v3, each section's pull (weight × distance from the typical
    // peer); older files, each group's effect on the model
    const v3 = d.version >= 3 && d.weights && d.sec;   // v3 and v4 (v4 adds the carried-over points)
    const g = Object.entries(d.c || d.g || {}).sort((a, b) => b[1] - a[1]);
    const cut = v3 ? 0.02 : d.c ? 0.05 : 0.15;   // smaller effects read as "little effect"
    const top = Math.max(cut * 2, ...g.map(([, v]) => Math.abs(v)));
    $('sk-score-factors').innerHTML = g.map(([name, v]) => {
      const w = Math.abs(v) / top * 50, dir = v >= cut ? 'up' : v <= -cut ? 'dn' : 'flat';
      const bar = dir === 'flat' ? '<i class="flat"></i>' : `<i class="${dir}" style="left:${v > 0 ? 50 : 50 - w}%;width:${w}%"></i>`;
      const wt = v3 ? Math.round(d.weights[name] * 100) : null, sc = v3 ? d.sec[name] : null;
      const lbl = v3 ? `<span class="sk-dotted"${tipAttr(`${name}: ${sc}/100 against ${name === 'Momentum' || name === 'Estimate Revisions' ? 'all US stocks $300M+' : 'sector peers'} (50 = typical). Counts for ${wt}% of the score.`)}>${esc(name)}</span> <em>${sc}</em>` : esc(name);
      return `<div class="sk-kd"><span class="sk-kd-n">${lbl}</span><span class="sk-kd-t">${bar}</span><span class="sk-kd-v ${dir}">${dir === 'up' ? 'Helps' : dir === 'dn' ? 'Hurts' : 'Little effect'}</span></div>`;
    }).join('');
    const k = d.k || {};
    const pc = (v, plus = true) => v == null ? null : `<span class="${dirCls(v)}">${plus && v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%</span>`;
    const ins = k.ins_net_90;
    const rows = [
      ['Analyst Upside', k.an_upside != null ? pc(k.an_upside) : null, `Median 12-month price target vs. the current price${k.an_cov ? ` (${k.an_cov} firms)` : ''}`],
      ['Insiders (90d)', ins == null ? null : ins === 0 ? '<span class="sk-flat">No trades</span>' : `<span class="${dirCls(ins)}">${ins > 0 ? 'Net buy ' : 'Net sell '}${big(Math.abs(ins))}</span>`, 'Open-market insider purchases minus sales, last 90 days'],
      ['Short Interest', k.si_pct == null ? null : `<span class="${k.si_pct >= 0.1 ? 'sk-dn' : k.si_pct < 0.03 ? 'sk-up' : ''}">${(k.si_pct * 100).toFixed(1)}%</span> <span class="sk-flat">of shares</span>`, 'Shares sold short ÷ shares outstanding. Heavily shorted stocks have tended to lag the market'],
      ['EPS Revisions (90d)', k.est == null ? null : `<span class="${k.est >= 0.6 ? 'sk-up' : k.est <= 0.4 ? 'sk-dn' : ''}">${k.est >= 0.6 ? 'Raised' : k.est <= 0.4 ? 'Cut' : 'Mixed'}</span>`, 'How analysts changed EPS estimates for this and next fiscal year over the last 90 days, and how many revised up vs. down in the last 30 days, compared with other stocks'],
      ['News Tone (30d)', !k.news ? '<span class="sk-flat">Little coverage</span>' : `<span class="${k.news.p >= 0.7 ? 'sk-up' : k.news.p <= 0.3 ? 'sk-dn' : ''}">${k.news.p >= 0.7 ? 'Positive' : k.news.p <= 0.3 ? 'Negative' : 'Neutral'}</span>`, 'Tone of news articles naming the company in the last 30 days, compared with its usual coverage over the 6 months before (GDELT). For information only: in 2017–2025 tests news tone did not predict returns, so it is not part of the score'],
      ['SMA 20 / 200', pc(k.sma20_200), '20-day average price vs. the 200-day average'],
      ['12-Month Momentum', pc(k.mom_12_1), 'Return over the past 12 months, excluding the last month'],
      ['Return on Equity', pc(k.roe, false), 'Net income ÷ shareholders’ equity, trailing 12 months'],
      ['Asset Growth', k.asset_g == null ? null : `${k.asset_g > 0 ? '+' : ''}${(k.asset_g * 100).toFixed(1)}%`, 'Total assets vs. a year ago. Fast growth tends to precede weaker returns'],
    ].filter(r => r[1] != null);
    $('sk-score-keys').innerHTML = rows.map(([l, v, tip]) => `<div class="sk-kk"><b${tipAttr(tip)} class="sk-dotted">${l}</b><span>${v}</span></div>`).join('');
    const b = d.backtest, br = b.beat_rate || {};
    renderScoreRanks();
    const oc = b.outcomes, pc0 = v => Math.round(v * 100);
    if (v3 && oc) $('sk-score-note').innerHTML = `Each section scores its data points against sector peers; the score weighs them ${Object.entries(d.weights).sort((a, b) => b[1] - a[1]).map(([k, w]) => `${esc(k)} ${Math.round(w * 100)}%`).join(', ')}. Only the top and bottom 2% of stocks score 10 or 1.${d.points ? ' The rating follows 0–1,000 points that carry over from day to day: each night they move part of the way toward what that day’s data says, further on big news, and a rating changes only once the points are clear of its edge, so a quiet day can’t flip it.' : ''} In ${b.period} tests on stocks worth $300M+, those rated Buy or better beat the typical stock their size over the next 12 months <b>${pc0(oc['Buy or better'].beat_peers)}%</b> of the time vs. <b>${pc0(oc['Sell or worse'].beat_peers)}%</b> for Sell or worse, and lost half their value <b>${pc0(oc['Buy or better'].halved)}%</b> vs. <b>${pc0(oc['Sell or worse'].halved)}%</b> of the time.${d.weights['Estimate Revisions'] ? ' Estimate Revisions joined the score in Dec 2026 and are not in these test results: Yahoo keeps no history of past estimates, so Keyn is building its own.' : ''}`;
    else $('sk-score-note').innerHTML = `Combines ${g.length} factor groups. Only the top and bottom 2% of stocks score 10 or 1. In ${b.period} tests, stocks scoring <b>10</b> beat the S&amp;P 500 over the next 12 months <b>${Math.round(br['10'] * 100)}%</b> of the time and those scoring <b>1</b> only <b>${Math.round(br['1'] * 100)}%</b> (all stocks: ${Math.round(b.base_beat_rate * 100)}%).${d.c && d.c['Estimate Revisions'] != null ? ' Estimate revisions were added in Dec 2026 and are not in these test results yet.' : ''}`;
    $('sk-score').hidden = false;
    if (ratings) renderSnap();
    updateTabs();
  }

  // ── Keyn Top Rated index: holdings, about, stats ──────────────────────────
  let keyn = null, keynQuotes = {}, keynAll = false;
  async function loadKeyn() {
    try { keyn = await getJSON('/api/index/keyn'); } catch (e) { return; }
    renderKeynHoldings();
    renderKeynAbout();
    renderQuick();
    renderHeader();   // the start date under the value
    refreshKeynQuotes();
  }
  async function refreshKeynQuotes() {
    try {
      const l = await getJSON('/api/index/keyn/live');
      if (l && l.quotes) { keynQuotes = l.quotes; renderKeynHoldings(); }
    } catch (e) { /* keep the stored prices */ }
    if (live && live.state === 'REGULAR') setTimeout(refreshKeynQuotes, 60000);
  }
  const KEYN_LBL = s => s >= 9 ? 'Strong Buy' : s === 8 ? 'Buy' : s >= 4 ? 'Hold' : s === 3 ? 'Sell' : 'Strong Sell';
  function renderKeynHoldings() {
    const h = keyn.holdings || [];
    if (!h.length) return;
    const rows = keynAll ? h : h.slice(0, 25), maxW = h[0].w;
    $('sk-hold-meta').innerHTML = `${h.length} stocks, rebuilt ${date(keyn.formed, { month: 'short', day: 'numeric' })} · <a href="#trades" data-goto="trades">See trades</a>`;
    $('sk-hold-table').innerHTML = `<thead><tr><th class="n">#</th><th>Stock</th><th>Score</th><th class="w">Weight</th><th class="r p">Price</th><th class="r">Today</th></tr></thead><tbody>` +
      rows.map((r, i) => {
        const q = keynQuotes[r.symbol] || {}, price = q.price ?? r.price, chg = q.chg ?? r.chg;
        return `<tr data-sym="${esc(r.symbol)}">
          <td class="n">${i + 1}</td>
          <td><a class="sk-hold-stk" href="stock.html?s=${encodeURIComponent(r.symbol)}"><span><b>${esc(r.symbol)}</b><em>${esc((r.name || '').split(' - ')[0])}</em></span></a></td>
          <td>${r.score != null ? `<span class="sk-hold-sc">${r.score}<span>${KEYN_LBL(r.score)}</span></span>` : NA}</td>
          <td class="w"><div class="sk-hold-wc"><div class="sk-hold-wb"><i style="width:${(r.w / maxW * 100).toFixed(1)}%"></i></div><span>${(r.w * 100).toFixed(2)}%</span></div></td>
          <td class="r p">${price != null ? '$' + num(price) : NA}</td>
          <td class="r ${dirCls(chg)}">${chg != null ? signed(chg, v => v.toFixed(2) + '%') : NA}</td></tr>`;
      }).join('') + '</tbody>';
    const more = $('sk-hold-more');
    more.hidden = h.length <= 25;
    more.textContent = keynAll ? 'Show top 25' : `Show all ${h.length}`;
    $('sk-hold').hidden = false;
  }
  // ── Keyn Top Rated index: trades, as a model portfolio (Trades tab) ──────
  let trades = null, tradesReq = null;
  const tradesAll = { sold: false, bought: false };
  function loadTrades() {
    if (!tradesReq) tradesReq = getJSON('/api/index/keyn/trades').then(d => { trades = d; renderTrades(); }, () => {
      tradesReq = null;
      $('sk-trd-intro').textContent = 'Trades could not be loaded. Try again in a minute.';
    });
    return tradesReq;
  }
  const usd = v => v == null || !isFinite(v) ? NA : '$' + num(v, 2);
  const shares = v => v == null || !isFinite(v) ? NA : num(v, v >= 100 ? 0 : v >= 1 ? 2 : 3);
  const gainUsd = v => v == null || !isFinite(v) ? NA : (v > 0 ? '+' : '') + big(v);
  const pctRet = v => signed(v == null ? null : v * 100, x => x.toFixed(2) + '%');
  const TRADE = { new: ['New', 'buy'], add: ['Added', 'buy'], exit: ['Sold all', 'sell'], trim: ['Trimmed', 'sell'] };
  const tradeTag = k => `<span class="sk-code ${TRADE[k][1]}">${TRADE[k][0]}</span>`;
  const tradeStk = r => `<a class="sk-hold-stk" href="stock.html?s=${encodeURIComponent(r.symbol)}"><span><b>${esc(r.symbol)}</b><em>${esc(r.name || '')}</em></span></a>`;
  const dayShort = d => date(d, { month: 'short', day: 'numeric' });

  function renderTrades() {
    const t = trades;
    if (!t) return;
    const start = date(t.live_from), sold = t.sold || [], bought = t.bought || [];
    const exits = sold.filter(r => r.kind === 'exit'), wins = exits.filter(r => r.ret > 0).length;
    const realized = exits.reduce((a, r) => a + (r.gain || 0), 0);
    const gain = t.value != null ? t.value / t.notional - 1 : null;
    $('sk-trd-note').textContent = t.positions ? `${num(t.positions, 0)} holdings now` : '';
    $('sk-trd-summary').innerHTML = [
      ['Model portfolio', t.value != null ? '$' + num(t.value, 0) : NA, ''],
      [`Since ${dayShort(t.live_from)}`, pctRet(gain), dirCls(gain)],
      ['Stocks sold', num(exits.length, 0) + (exits.length ? ` <small>${wins} at a gain</small>` : ''), ''],
      ['Gain/loss on stocks sold', exits.length ? gainUsd(realized) : NA, exits.length ? dirCls(realized) : ''],
      ['Stocks bought', num(bought.filter(r => r.kind === 'new').length, 0), ''],
    ].map(([l, v, c]) => `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${v}</div></div>`).join('');
    $('sk-trd-intro').textContent = `What the index has bought and sold since it went live on ${start}, as a ${usd(t.notional).replace('.00', '')} portfolio that follows it. `
      + `A stock is bought when its Keyn score reaches 9 (Strong Buy) and sold when it falls below 7, at that day's close.`;

    const list = (key, rows, head, row, empty) => {
      const all = tradesAll[key], shown = all ? rows : rows.slice(0, 25);
      $(`sk-${key}-note`).textContent = rows.length ? `${rows.length} trade${rows.length === 1 ? '' : 's'}, latest ${dayShort(rows[0].day)}` : '';
      $(`sk-${key}-table`).innerHTML = rows.length
        ? `<thead><tr>${head}</tr></thead><tbody>${shown.map(row).join('')}</tbody>`
        : `<tbody><tr><td class="sk-empty">${empty}</td></tr></tbody>`;
      const more = $(`sk-${key}-more`);
      more.hidden = rows.length <= 25;
      more.textContent = all ? 'Show latest 25' : `Show all ${rows.length}`;
    };
    list('sold', sold,
      '<th>Date</th><th>Stock</th><th class="p">Trade</th><th class="r p">Shares</th><th class="r p">Avg cost</th><th class="r">Sold at</th><th class="r">Return</th><th class="r">Gain/Loss</th><th class="r p">Held</th>',
      r => `<tr data-sym="${esc(r.symbol)}">
        <td>${dayShort(r.day)}</td><td>${tradeStk(r)}</td><td class="p">${tradeTag(r.kind)}</td>
        <td class="r p">${shares(r.shares)}</td><td class="r p">${usd(r.avg_cost)}</td><td class="r">${usd(r.price)}</td>
        <td class="r ${dirCls(r.ret)}">${pctRet(r.ret)}</td><td class="r ${dirCls(r.gain)}">${gainUsd(r.gain)}</td>
        <td class="r p" title="Held since ${esc(date(r.since))}${r.since === t.live_from ? ' (the live start)' : ''}">${num(r.days, 0)} day${r.days === 1 ? '' : 's'}</td></tr>`,
      `No stocks sold since the index went live on ${start}.`);
    list('bought', bought,
      '<th>Date</th><th>Stock</th><th class="p">Trade</th><th class="r p">Shares</th><th class="r p">Price</th><th class="r">Total shares</th><th class="r">Avg cost</th><th class="r p">Price now</th><th class="r">Return</th>',
      r => {
        const held = r.held != null;
        return `<tr data-sym="${esc(r.symbol)}">
        <td>${dayShort(r.day)}</td><td>${tradeStk(r)}</td><td class="p">${tradeTag(r.kind)}</td>
        <td class="r p">${shares(r.shares)}</td><td class="r p">${usd(r.price)}</td>
        <td class="r">${held ? shares(r.held) : `<span class="sk-trd-gone" title="Sold since. ${shares(r.shares_after)} shares after this buy">Sold</span>`}</td>
        <td class="r">${usd(r.avg_cost)}</td><td class="r p">${held ? usd(r.now) : NA}</td>
        <td class="r ${held ? dirCls(r.ret) : ''}">${held ? pctRet(r.ret) : NA}</td></tr>`;
      },
      `No stocks bought since the index went live on ${start}.`);
    $('sk-trd-foot').textContent = `Shares and dollars are for ${usd(t.notional).replace('.00', '')} invested on ${start}, growing with the index; fractional shares. `
      + `Stocks held at the live start count as bought at its close. Costs are averaged; returns are on that average and exclude dividends. `
      + `Adds and trims are listed when they change a holding by ${Math.round(t.move_min * 100)}% or more; the small daily trades that keep weights on target are not.`;
  }

  function renderKeynAbout() {
    $('sk-about-title').textContent = 'About';
    const cap = Math.round((keyn.max_weight || 0.1) * 100);
    $('sk-about-text').textContent = `Keyn Top Rated holds US-listed stocks rated Strong Buy, weighted by market value with no stock above ${cap}%. `
      + `A stock is bought when its Keyn score reaches 9 and kept until it falls below 7, so stocks hovering near the line are not traded back and forth. It is rebuilt after every close from that day's ratings. It is an index to follow, not a fund you can buy. `
      + `Values show $10,000 put into the index and into the S&P 500 (dividends in) on ${date(keyn.dates[0])}. `
      + `Values before ${date(keyn.live_from)} are a backtest, rebuilt at each month end from the ratings available then; it includes companies that later went bust or were bought out, and excludes costs.`;
    const fact = (l, v) => `<div class="sk-fact"><b>${l}</b><span>${v}</span></div>`;
    $('sk-facts').innerHTML = [
      fact('Holdings', num((keyn.holdings || []).length, 0)),
      fact('Weighting', `Market value, ${cap}% max`),
      fact('Rebuilt', 'Every trading day'),
      fact('Benchmark', '<a href="stock.html?s=%5EGSPC">S&amp;P 500</a>'),
      fact('Live since', date(keyn.live_from)),
      fact('Start', `$10,000 on ${date(keyn.dates[0])}`),
    ].join('');
    $('sk-about-card').hidden = false;
  }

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
    const LIM = innerWidth < 760 ? 240 : 480;   // preview; the rest opens in place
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

  // ── Business tab ──────────────────────────────────────────────────────────
  function renderBizAbout() {
    const text = prof && prof.profile && prof.profile.summary;
    if (!text) return;
    const el = $('sk-biz-text'), LIM = 420;
    const paint = open => {
      if (text.length <= LIM + 80) { el.textContent = text; return; }
      const cut = text.slice(0, LIM).replace(/\s+\S*$/, '');
      el.innerHTML = (open ? esc(text) + ' ' : esc(cut) + '… ')
        + `<button type="button" class="sk-read-more">${open ? 'Show less' : 'Read more'}</button>`;
      el.querySelector('button').onclick = () => paint(!open);
    };
    paint(false);
    $('sk-biz-about').hidden = false;
  }

  const CUR_SIGN = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩' };
  function bizMoney(v) {
    const c = (biz && biz.currency) || 'USD';
    const s = big(v, false);
    return CUR_SIGN[c] ? CUR_SIGN[c] + s : `${s} ${c}`;
  }
  // shades of Keyn violet (#7a2fe6): biggest line darkest, smallest lightest
  function bizShade(i, n) {
    if (n < 2) return '#7a2fe6';
    const t = i / (n - 1), m = (a, b) => Math.round(a + (b - a) * t);
    return `rgb(${m(90, 215)},${m(28, 192)},${m(184, 252)})`;
  }

  function bizGrowth(g) {
    if (g == null) return '<span class="sk-biz-g"></span>';
    const v = Math.round(g * 100);
    return `<span class="sk-biz-g ${dirCls(v)}">${v > 0 ? '+' : ''}${v}%</span>`.replace('-', '−');
  }

  function renderBizMix() {
    const mix = biz.mix || {};
    const axes = [['product', 'Products'], ['segment', 'Segments']].filter(([k]) => mix[k]);
    if (!axes.length) return false;
    if (!mix[bizAxis]) bizAxis = axes[0][0];
    $('sk-biz-tabs').innerHTML = axes.length > 1 ? axes.map(([k, l]) =>
      `<span class="pp-tab${k === bizAxis ? ' active' : ''}" data-axis="${k}">${l}</span>`).join('') : '';
    const m = mix[bizAxis], items = m.items;
    const total = items.reduce((t, x) => t + x.value, 0);
    $('sk-biz-total').innerHTML = `Total revenue <b>${bizMoney(biz.revenue || total)}</b> in FY${m.fiscal_end.slice(0, 4)}`;
    const max = Math.max(...items.map(x => x.share));
    $('sk-biz-bars').innerHTML = items.map((x, i) => `<div class="sk-biz-line">
        <div class="sk-biz-line-top"><span class="sk-biz-lbl" title="${esc(x.label)}">${esc(x.label)}</span>
          <span class="sk-biz-line-v"><b>${x.share < 0.005 ? '<1' : Math.round(x.share * 100)}%</b><span class="sk-biz-amt">${bizMoney(x.value)}</span>${bizGrowth(x.growth)}</span></div>
        <div class="sk-biz-bar"><i style="width:${(x.share / max * 100).toFixed(1)}%;background:${bizShade(i, items.length)}"></i></div>
      </div>`).join('');
    return true;
  }

  // ── Where they sell: revenue by continent ──
  let worldMap = null;
  const lower = s => s.toLowerCase().replace(/[.’']/g, '').replace(/\s+/g, ' ').trim();
  // region tag (data/world.json) -> continent
  const CONT_OF = { NA: 'NA', CA: 'LATAM', SA: 'LATAM', WE: 'EU', EE: 'EU', ME: 'ME', AF: 'AF',
    CN: 'ASIA', EA: 'ASIA', SE: 'ASIA', SAS: 'ASIA', CAS: 'ASIA', OC: 'OC' };
  const CONTS = ['NA', 'LATAM', 'EU', 'ME', 'AF', 'ASIA', 'OC'];
  const CONT_NAME = { NA: 'North America', LATAM: 'Latin America', EU: 'Europe', ME: 'Middle East', AF: 'Africa', ASIA: 'Asia', OC: 'Oceania' };
  const REGION_CONTS = [   // label pattern -> continents
    [/\b(emea|europe,? (the )?middle east,? (and|&) africa)\b/, ['EU', 'ME', 'AF']],
    [/\b(asia[- ]?pacific|apac|apj|pacific rim)\b/, ['ASIA', 'OC']],
    [/\b(latin america|latam|south america|central america|caribbean|mexico|brazil|argentina|chile|colombia|peru)\b/, ['LATAM']],
    [/\bnorth america\b/, ['NA']],
    [/\bamericas\b/, ['NA', 'LATAM']],
    [/\b(europe|eurozone|eu|eucan)\b/, ['EU']],
    [/\bmiddle east\b/, ['ME']],
    [/\bafrica\b/, ['AF']],
    [/\b(australia|new zealand|australasia|oceania)\b/, ['OC']],
    [/\b(asia|china|japan|korea|taiwan|india|singapore|hong kong|indonesia|vietnam|thailand|malaysia|philippines)\b/, ['ASIA']],
    [/\b(united states|us|usa|u s|domestic|canada)\b/, ['NA']],
  ];
  const REST_START = /^(total )?(non[- ]?us|outside( the)? us|international|foreign|rest of (the )?world|row|other countries|other foreign|all other( countries)?|other|worldwide)\b/;

  function bizContinents(items) {
    // each item -> continents; country names in the map data count too ("Germany" -> Europe)
    const byName = new Map(worldMap.c.map(c => [lower(c.n).replace(/[^a-z ]/g, ''), CONT_OF[c.g]]));
    const plans = items.map((x, i) => {
      const l = lower(x.label);
      if (/^(total )?(non[- ]?us|outside|international|foreign|overseas)\b/.test(l)) return { i, rest: true, scope: null };
      let conts = null;
      for (const [re, cs] of REGION_CONTS) if (re.test(l)) { conts = cs; break; }
      if (!conts) for (const [n, c] of byName) if (c && new RegExp(`\\b${n}\\b`).test(l)) { conts = [c]; break; }
      if (REST_START.test(l) || /\b(rest of|other)\b/.test(l)) return { i, rest: true, scope: conts };
      return { i, conts };
    });
    // merge items that share a continent into one zone
    const zones = [];
    const zoneOf = new Map();
    const add = (i, conts) => {
      const hit = zones.filter(z => conts.some(c => z.conts.has(c)));
      const z = hit[0] || { items: [], conts: new Set() };
      if (!hit.length) zones.push(z);
      hit.slice(1).forEach(o => { o.items.forEach(j => z.items.push(j)); o.conts.forEach(c => z.conts.add(c)); zones.splice(zones.indexOf(o), 1); });
      z.items.push(i); conts.forEach(c => z.conts.add(c));
    };
    plans.filter(p => p.conts).forEach(p => add(p.i, p.conts));
    // "rest of X" joins X's zone; "international / other" takes the continents nobody claimed
    plans.filter(p => p.rest && p.scope).forEach(p => add(p.i, p.scope));
    const taken = new Set(zones.flatMap(z => [...z.conts]));
    const free = CONTS.filter(c => !taken.has(c));
    plans.filter(p => p.rest && !p.scope).forEach(p => {
      if (free.length) { const z = { items: [p.i], conts: new Set(free), rest: true }; zones.push(z); free.length = 0; }
      else { const z = zones.find(z => z.rest); if (z) z.items.push(p.i); else zones.push({ items: [p.i], conts: new Set(), rest: true }); }
    });
    plans.filter(p => !p.conts && !p.rest).forEach(p => zones.push({ items: [p.i], conts: new Set(), unmapped: true }));
    zones.forEach(z => {
      z.share = z.items.reduce((t, i) => t + items[i].share, 0);
      z.value = z.items.reduce((t, i) => t + (items[i].value || 0), 0);
      const cs = CONTS.filter(c => z.conts.has(c)), k = cs.join(',');
      z.name = z.unmapped ? items[z.items[0]].label
        : z.rest && cs.length >= 3 ? 'Rest of world'
        : k === 'EU,ME,AF' ? 'Europe, Middle East & Africa' : k === 'ASIA,OC' ? 'Asia-Pacific'
        : k === 'NA,LATAM' ? 'Americas' : cs.map(c => CONT_NAME[c]).join(', ').replace(/, ([^,]*)$/, ' & $1');
      z.from = z.items.map(i => items[i].label);
    });
    return zones.filter(z => z.share > 0).sort((a, b) => b.share - a.share);
  }

  // the split that maps best: geography, or segments when those are regions (e.g. Apple)
  function bizGeoSource() {
    const mix = biz.mix || {};
    const cands = [mix.geo, mix.segment].filter(Boolean).map(m => {
      const zones = bizContinents(m.items);
      const placed = zones.filter(z => !z.unmapped && !z.rest).reduce((t, z) => t + z.share, 0);
      const unmapped = zones.filter(z => z.unmapped).reduce((t, z) => t + z.share, 0);
      return { m, zones, score: unmapped > 0.2 ? -1 : placed + zones.length * 0.05 };
    }).filter(c => c.score >= 0);
    cands.sort((a, b) => b.score - a.score);
    return cands[0] || null;
  }

  async function renderBizGeo() {
    const mix = biz.mix || {};
    if (!mix.geo && !mix.segment) return;
    if (!worldMap) {
      try { worldMap = await getJSON('/data/world.json?v=7'); } catch (e) { return; }
    }
    const src = bizGeoSource();
    if (!src) return;
    const zones = src.zones;
    const zoneOfCont = {};
    zones.forEach((z, i) => z.conts.forEach(c => { zoneOfCont[c] = i; }));
    // sequential single hue: darker = bigger share
    const max = Math.max(...zones.filter(z => !z.unmapped).map(z => z.share), 0.01);
    const shade = z => {
      if (z.unmapped) return '#e4e7ec';
      const t = z.share / max, m = (a, b) => Math.round(a + (b - a) * t);
      return `rgb(${m(215, 90)},${m(192, 28)},${m(252, 184)})`;
    };
    // countries grouped per zone (one hover target each), grey where there is no sales data
    const groups = {};
    for (const c of worldMap.c) {
      const i = zoneOfCont[CONT_OF[c.g]];
      const key = i == null ? 'x' : i;
      groups[key] = (groups[key] || '') + `<path d="${c.d}"/>`;
    }
    const paths = Object.entries(groups).map(([key, d]) => key === 'x'
      ? `<g fill="#e4e7ec">${d}</g>` : `<g data-z="${key}" fill="${shade(zones[key])}">${d}</g>`).join('');
    const W = worldMap.w, H = worldMap.h, U = 1;
    // one share label per zone, on its biggest continent
    const map = $('sk-biz-map');
    const k = (W / 760) * (innerWidth < 760 ? 1.3 : innerWidth < 1100 ? 1.15 : 1);   // pills stay readable on small screens
    const labels = zones.map((z, i) => {
      const c = ['NA', 'EU', 'ASIA', 'LATAM', 'ME', 'AF', 'OC'].find(c => z.conts.has(c) && worldMap.a[c]);
      if (!c) return '';
      const [x, y] = worldMap.a[c];
      return `<g class="sk-biz-pin" data-z="${i}" transform="translate(${x * U},${y * U}) scale(${k.toFixed(2)})"><rect x="-30" y="-17" width="60" height="34" rx="17"></rect><text y="7">${Math.round(z.share * 100)}%</text></g>`;
    }).join('');
    map.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenue by continent">${paths}${labels}</svg>`;
    $('sk-biz-geo-fy').textContent = 'FY' + src.m.fiscal_end.slice(0, 4);
    $('sk-biz-geo-list').innerHTML = zones.map((z, i) => `<div class="sk-biz-zone" data-z="${i}">
        <i class="sk-biz-sw" style="background:${shade(z)}"></i>
        <div class="sk-biz-zone-t"><span class="sk-biz-lbl">${esc(z.name)}</span>
          ${z.from.length > 1 || lower(z.from[0]) !== lower(z.name) ? `<span class="sk-biz-zone-from">${esc(z.from.join(', '))}</span>` : ''}</div>
        <b class="sk-biz-pct">${Math.round(z.share * 100)}%</b></div>`).join('');
    const hl = i => { map.classList.toggle('hl', i != null); map.querySelectorAll('[data-z]').forEach(p => p.classList.toggle('on', i != null && p.dataset.z === String(i))); };
    map.onmouseover = e => { const p = e.target.closest('[data-z]'); hl(p ? p.dataset.z : null); };
    map.onmouseleave = () => hl(null);
    $('sk-biz-geo-list').querySelectorAll('.sk-biz-zone').forEach(r => {
      r.onmouseenter = () => hl(r.dataset.z); r.onmouseleave = () => hl(null);
    });
    $('sk-biz-geo').hidden = false;
    updateTabs();
  }

  // Filings often hide customer names ("Customer A", "Customer One"); label those by rank instead
  const ANON_RE = /^(one |a )?(largest |second largest |third largest )?(customer|distributor|reseller|client)( ?([a-z]|\d+|one|two|three|four|five|six|seven|eight|nine|ten))?( ?member)?$/i;
  const GROUP_RE = /\b(customers|distributors|borrowers|partners)\b|^(top|two|three|four|five|ten)\b/i;
  const ORD = ['Largest', '2nd largest', '3rd largest', '4th largest', '5th largest', '6th largest'];

  function renderBizCustomers() {
    const cust = (biz.customers || []).slice(0, 6);
    let html = '';
    if (cust.length) {
      const anon = cust.filter(c => ANON_RE.test(c.label.trim()));
      const rows = cust.map((c, i) => {
        const kind = (c.label.match(/distributor|reseller|client/i) || ['customer'])[0].toLowerCase();
        return { ...c, name: ANON_RE.test(c.label.trim()) ? `${ORD[i] || 'Large'} ${kind}` : c.label };
      });
      const groups = rows.some(c => GROUP_RE.test(c.label));
      const total = Math.round(cust.reduce((t, c) => t + c.pct, 0) * 100);
      const head = groups ? 'A few customers make up a large share of sales'
        : cust.length === 1 ? `One customer makes up ${total}% of sales` : `${cust.length} customers make up ${total}% of sales`;
      const max = Math.max(...cust.map(c => c.pct));
      const who = shortName($('sk-name').textContent.trim()) || 'The company';
      html = `<div class="sk-biz-big">${head}</div>` + rows.map(c =>
        `<div class="sk-biz-crow"><span class="sk-biz-lbl" title="${esc(c.label)}">${esc(c.name)}</span>
          <span class="sk-biz-track"><i style="width:${(c.pct / Math.max(max, 0.5) * 100).toFixed(1)}%"></i></span>
          <span class="sk-biz-pct">${Math.round(c.pct * 100)}%</span></div>`).join('')
        + (anon.length ? `<div class="sk-biz-cust-note">${esc(who)} doesn't name ${anon.length > 1 ? 'these customers' : 'this customer'} in its filings.</div>` : '');
    } else if (biz.form) {
      html = `<div class="sk-biz-big">No single customer buys 10% or more of sales.</div>`;
    }
    if (html) {
      $('sk-biz-cust-body').innerHTML = html;
      $('sk-biz-cust').hidden = false;
    }
    // revenue already locked in: signed contracts and advance payments
    const items = [];
    if (biz.rpo > 0) items.push([bizMoney(biz.rpo), 'Signed, not yet delivered',
      'Contracts already won. They turn into sales as the company delivers, so this revenue is close to certain.']);
    if (biz.deferred_revenue > 0) items.push([bizMoney(biz.deferred_revenue), 'Paid in advance',
      'Customers have already paid. The cash is in hand and the sales get booked over the coming months.']);
    if (items.length && biz.revenue > 0) {
      $('sk-biz-locked-body').innerHTML = items.map(([v, l, why]) =>
        `<div class="sk-biz-lock"><div class="sk-biz-lock-v">${v}</div><div class="sk-biz-lock-l">${l}</div><div class="sk-biz-lock-w">${why}</div></div>`).join('');
      $('sk-biz-locked').hidden = false;
    }
  }

  const BIZ_Q = {
    recession: 'Does it hold up in a recession?', predictable: 'Are its sales steady and predictable?',
    recurring: 'How much of its revenue repeats?', diversified: 'Is it spread across customers and products?',
    pricing: 'Can it charge more than its rivals?', capital: 'Can it grow without heavy spending?',
    cash: 'Do profits turn into real cash?', seasonal: 'Are sales steady through the year?',
  };

  function renderBizScore() {
    const items = (biz.scorecard || []).filter(c => c.grade != null || (c.rows || []).length);
    if (!items.length) return;
    const tone = c => c.grade == null ? 'na' : c.key === 'seasonal' && c.grade === 0 ? 'ok' : ['bad', 'ok', 'good'][c.grade];
    $('sk-biz-grid').innerHTML = items.map(c => {
      const labels = c.labels || [];
      const meter = [0, 1, 2].map(g => `<i class="${c.grade === g ? tone(c) : ''}"></i>`).join('');
      const pop = `<span class="sk-pop-wrap"><button type="button" class="sk-info" aria-label="Details">i</button>
          <span class="sk-pop">${c.tip ? `<span class="sk-pop-tip">${esc(c.tip)}</span>` : ''}
          ${(c.rows || []).map(([k, v]) => `<span class="sk-biz-ev"><span>${esc(k)}</span><b>${esc(v)}</b></span>`).join('')}</span></span>`;
      return `<div class="sk-biz-q">
        <div class="sk-biz-q-head">
          <div class="sk-biz-q-ask">${esc(BIZ_Q[c.key] || c.name)} ${pop}</div>
          <div class="sk-biz-q-name">${esc(c.name)}</div>
        </div>
        <div class="sk-biz-q-ind">
          <div class="sk-biz-q-grade ${tone(c)}">${esc(c.label)}</div>
          <div class="sk-biz-meter">${meter}</div>
          <div class="sk-biz-meter-l"><span>${esc(labels[0] || '')}</span><span>${esc(labels[2] || '')}</span></div>
        </div>
      </div>`;
    }).join('');
    $('sk-biz-foot').textContent = (biz.pre_revenue ? 'No meaningful sales yet, so only recession resistance applies. ' : '')
      + `Source: SEC filings${biz.form ? ` (${biz.form})` : ''}, Yahoo Finance.`;
    $('sk-biz-score').hidden = false;
  }

  function renderBusiness() {
    if (!biz) return;
    $('sk-biz-mix').hidden = !renderBizMix();
    renderBizGeo();
    renderBizCustomers();
    renderBizScore();
    renderBizAbout();
  }

  // ── Phase: life-cycle curve + proof charts ────────────────────────────────
  const PH_NAMES = ['Startup', 'Hypergrowth', 'Self-funding', 'Scaling profits', 'Mature', 'Declining'];
  // schematic shape of a company's life (unitless): sales and profit at phase boundaries
  const PH_SALES = [[0, 0.03], [1, 0.08], [2, 0.32], [3, 0.6], [4, 0.84], [5, 0.95], [5.6, 0.86], [6, 0.68]];
  const PH_PROFIT = [[0, -0.08], [1, -0.17], [2, -0.12], [3, 0.06], [4, 0.3], [5, 0.4], [5.6, 0.3], [6, 0.12]];

  // Catmull-Rom through the points, sampled densely: [[x, y], ...]
  function phCurve(pts, steps = 24) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      for (let k = 0; k < steps; k++) {
        const t = k / steps, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  const phAt = (curve, x) => {   // y on a sampled curve at x
    for (let i = 1; i < curve.length; i++) {
      if (curve[i][0] >= x) {
        const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
        return y0 + (y1 - y0) * ((x - x0) / ((x1 - x0) || 1));
      }
    }
    return curve[curve.length - 1][1];
  };

  function renderPhaseChart(d) {
    const W = 1000, H = innerWidth < 760 ? 420 : 300, T = 24, B = H - 16;
    const X = v => (v / 6) * W;
    const Y = v => B - ((v + 0.25) / 1.25) * (B - T);
    const sales = phCurve(PH_SALES), profit = phCurve(PH_PROFIT);
    const line = c => c.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join('');
    const part = (c, a, b) => c.filter(([x]) => x >= a && x <= b);
    const p = d.phase;
    let active = '';
    if (p) {
      const seg = part(sales, p - 1, p);
      seg.unshift([p - 1, phAt(sales, p - 1)]);
      seg.push([p, phAt(sales, p)]);
      active = `<path d="${line(seg)}L${X(p)},${B}L${X(p - 1)},${B}Z" fill="url(#sk-ph-area)"/>
        <path d="${line(seg)}" class="sk-ph-sales on"/>`;
    }
    // label each curve inside a phase that isn't highlighted
    const sx = p === 3 ? 4.5 : 2.5, px = p === 5 ? 3.5 : 4.5;
    $('sk-ph-chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Company life cycle, ${esc(d.name)}">
      <defs>
        <linearGradient id="sk-ph-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a2fe6" stop-opacity="0.2"/><stop offset="1" stop-color="#7a2fe6" stop-opacity="0.02"/></linearGradient>
        <linearGradient id="sk-ph-base" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#101828" stop-opacity="0.035"/><stop offset="1" stop-color="#101828" stop-opacity="0"/></linearGradient>
        <linearGradient id="sk-ph-col" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a2fe6" stop-opacity="0"/><stop offset="1" stop-color="#7a2fe6" stop-opacity="0.06"/></linearGradient>
      </defs>
      <path d="${line(sales)}L${W},${B}L0,${B}Z" fill="url(#sk-ph-base)"/>
      <line x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}" class="sk-ph-zero"/>
      <path d="${line(profit)}" class="sk-ph-profit"/>
      <path d="${line(sales)}" class="sk-ph-sales"/>
      ${active}
      <path id="sk-ph-lp-s" d="${line(part(sales, sx - 0.5, sx + 0.5))}" fill="none"/>
      <path id="sk-ph-lp-p" d="${line(part(profit, px - 0.5, px + 0.5))}" fill="none"/>
      <text class="sk-ph-cl" dy="-10"><textPath href="#sk-ph-lp-s" startOffset="50%">Sales</textPath></text>
      <text class="sk-ph-cl" dy="-10"><textPath href="#sk-ph-lp-p" startOffset="50%">Profit</textPath></text>
    </svg>
    <div class="sk-ph-steps">${PH_NAMES.map((n, i) => `<div class="sk-ph-st${p === i + 1 ? ' on' : ''}"><span>${String(i + 1).padStart(2, '0')}</span><em>${n}</em></div>`).join('')}</div>`;
  }

  // a connected row of possible answers, the company's answer lit up
  const PH_GLYPH = ['<path d="M9 9l6 6M15 9l-6 6"/>', '<path d="M8 12h8"/>', '<path d="M7.5 12.5l3 3 6-6.5"/>'];
  function phSteps(labels, on) {
    return `<div class="sk-ph-opts" style="--n:${labels.length}">${labels.map((l, i) => {
      const g = i === 0 ? 0 : i === labels.length - 1 ? 2 : 1;
      return `<div class="sk-ph-opt${i === on ? ' on' : ''}"><i><svg viewBox="0 0 24 24" aria-hidden="true">${PH_GLYPH[g]}</svg></i><span>${l}</span></div>`;
    }).join('')}</div>`;
  }

  // the yearly figures behind an answer
  function phNums(rows, lines) {
    const yrs = rows.slice(innerWidth < 760 ? -4 : -6);
    const body = lines.map(([label, key, fmt]) => `<tr><th>${label}</th>${yrs.map((r, i) =>
      `<td${i === yrs.length - 1 ? ' class="last"' : ''}>${r[key] == null ? '–' : esc(fmt(r[key]))}</td>`).join('')}</tr>`).join('');
    return `<table><thead><tr><th></th>${yrs.map(r => `<th>FY${String(r.fy).slice(-2)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
  }

  // question rows with an answer stepper and a "See the numbers" panel
  function renderProofList(list, items, rows) {
    list.innerHTML = items.map(t => `<div class="sk-ph-row">
        <div class="sk-ph-row-l">
          <div class="sk-ph-q">${t.q}</div>
          <button type="button" class="sk-ph-more" aria-expanded="false">See the numbers<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg></button>
        </div>
        ${t.steps}
        <div class="sk-ph-nums" hidden><div class="sk-ph-verdict">${esc(t.v)}</div>${phNums(rows, t.nums)}</div></div>`).join('');
    list.onclick = e => {
      const b = e.target.closest('.sk-ph-more');
      if (!b) return;
      const open = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', open);
      b.closest('.sk-ph-row').querySelector('.sk-ph-nums').hidden = !open;
    };
  }

  function renderPhaseProof(d) {
    const ev = Object.fromEntries((d.evidence || []).map(([k, v, note]) => [k, [v, note]]));
    const now = d.now || {}, rows = d.series || [];
    const usd = !d.currency || d.currency === 'USD';
    const pct = v => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`.replace('-', '−');
    const pctU = v => `${Math.round(v * 100)}%`.replace('-', '−');
    const abs = v => `${Math.abs(Math.round(v * 100))}%`;
    const short = v => {
      const a = Math.abs(v), [n, u] = a >= 1e12 ? [a / 1e12, 'T'] : a >= 1e9 ? [a / 1e9, 'B'] : a >= 1e6 ? [a / 1e6, 'M'] : a >= 1e3 ? [a / 1e3, 'K'] : [a, ''];
      return (v < 0 ? '−' : '') + parseFloat(n.toPrecision(3)) + u;
    };
    const money = v => (CUR_SIGN[d.currency] || '') + short(v) + (CUR_SIGN[d.currency] ? '' : ` ${d.currency}`);
    const cents = v => { const a = Math.abs(v); return a >= 1 ? `$${a.toFixed(2)}` : `${Math.round(a * 100)} cents`; };
    const idx = (tops, v) => tops.findIndex(t => v < t);
    const back = rows.length >= 4 ? rows[rows.length - 4] : null;
    const out = [];

    const grow = ev['Sales growth'] || ev['Profit growth'];
    if (grow && now.g != null) {
      const what = ev['Profit growth'] ? 'Profit' : 'Sales';
      const span = grow[1] === 'last year' ? 'last year' : `a year ${grow[1]}`;
      out.push({ q: 'Is it still growing fast?', v: `${what} ${now.g >= 0 ? 'up' : 'down'} ${abs(now.g)} ${span}.`,
        steps: phSteps(['Shrinking', 'Slow', 'Steady', 'Fast'], idx([0, 0.07, 0.15, Infinity], now.g)),
        nums: [[`${what} growth`, 'growth', pct]] });
    }
    if (now.om != null) {
      const kind = d.financial ? 'profit' : 'operating profit';
      let v = usd
        ? (now.om >= 0 ? `Keeps ${cents(now.om)} of every dollar of sales as ${kind}.` : `Loses ${cents(now.om)} on every dollar of sales.`)
        : (now.om >= 0 ? `Keeps ${pctU(now.om)} of sales as ${kind}.` : `Loses the equivalent of ${abs(now.om)} of sales.`);
      if (back && back.margin != null && Math.abs(back.margin - now.om) >= 0.01)
        v += ` ${back.margin < now.om ? 'Up' : 'Down'} from ${pctU(back.margin)} in FY${back.fy}.`;
      out.push({ q: 'Is it profitable?', v,
        steps: phSteps(['Losing money', 'Thin', 'Healthy', 'High'], idx([0, 0.08, 0.2, Infinity], now.om)),
        nums: [[d.financial ? 'Profit margin' : 'Operating margin', 'margin', pctU]] });
    }
    if (!d.financial && now.fcf != null) {
      const v = usd
        ? (now.fcf >= 0 ? `${cents(now.fcf).replace(/^./, c => c.toUpperCase())} of every dollar of sales is left as free cash.` : `Spends ${cents(now.fcf)} more than it brings in, per dollar of sales.`)
        : (now.fcf >= 0 ? `${pctU(now.fcf)} of sales is left as free cash.` : `Spends ${abs(now.fcf)} of sales more than it brings in.`);
      out.push({ q: 'Does it make more cash than it spends?', v,
        steps: phSteps(['Burning cash', 'Thin', 'Healthy', 'High'], idx([0, 0.08, 0.2, Infinity], now.fcf)),
        nums: [['Free cash flow, of sales', 'fcf', pctU]] });
    }
    // capital returns: only when the filings data includes them
    const have = rows.some(r => r.buybacks != null || r.dividends != null || r.shares != null);
    if (have) {
      const last3 = rows.slice(-3);
      const bb = last3.reduce((a, r) => a + (r.buybacks || 0), 0);
      const sh = rows.map(r => r.shares);
      const sNow = sh[sh.length - 1], sThen = sh.length >= 4 ? sh[sh.length - 4] : null;
      const chg = sNow && sThen ? sNow / sThen - 1 : null;
      const shareTxt = chg == null ? '' : ` Share count ${chg < 0 ? 'down' : 'up'} ${abs(chg)} in 3 years.`;
      const labels = chg == null ? ['No', 'Yes'] : ['No', "Yes, shares didn't fall", 'Yes, shares fell'];
      const on = bb <= 0 ? 0 : chg == null ? 1 : chg < -0.005 ? 2 : 1;
      out.push({ q: 'Is it buying back stock?',
        v: bb > 0 ? `Spent ${money(bb)} on buybacks in 3 years.${shareTxt}` : `No buybacks in 3 years.${chg != null && chg > 0.01 ? shareTxt : ''}`,
        steps: phSteps(labels, on),
        nums: [['Buybacks', 'buybacks', money], ['Shares', 'shares', short]] });

      const last = rows[rows.length - 1];
      const dNow = last.dividends || 0, dThen = back ? back.dividends || 0 : 0;
      const r = dNow && dThen ? dNow / dThen - 1 : null;
      const don = !dNow ? 0 : r == null ? 3 : r < -0.1 ? 1 : r > 0.1 ? 3 : 2;
      let v;
      if (!dNow) v = dThen ? `Stopped paying. Paid ${money(dThen)} in FY${back.fy}.` : `No dividend in FY${last.fy}.`;
      else v = `Paid ${money(dNow)} in FY${last.fy}` + (r == null ? `, none in FY${back ? back.fy : ''}.`.replace(' FY.', '.') : `, ${r >= 0 ? 'up' : 'down'} ${abs(r)} from FY${back.fy}.`);
      out.push({ q: 'Does it pay a dividend?', v,
        steps: phSteps(['No', 'Cut', 'Steady', 'Growing'], don),
        nums: [['Dividends', 'dividends', money]] });
    }
    renderProofList($('sk-ph-grid'), out, rows);
    $('sk-ph-proof').hidden = !out.length;
    lockNote($('sk-ph-grid'), 'sk-ph-lock', 'full_history', d.history && d.history.hidden > 0
      ? { title: `Based on the last ${d.history.years} years`, body: 'The full record is part of Keyn Unlocked.' } : null);
  }

  function renderPhase() {
    const d = phaseData;
    if (!d) return;
    $('sk-ph-name').textContent = d.name;
    $('sk-ph-desc').textContent = d.desc;
    $('sk-ph-fy').textContent = `FY${d.fy}`;
    renderPhaseChart(d);
    $('sk-ph-card').hidden = false;
    renderPhaseProof(d);
  }

  // ── Ratings: Keyn Score, technical rating, Wall Street, grades vs sector ──
  let ratings = null;
  const RT_CLS = { 'Strong Sell': 'ss', 'Sell': 's', 'Hold': 'h', 'Buy': 'b', 'Strong Buy': 'sb' };
  const FAIL_CLS = { 'Low': 'sb', 'Elevated': 'h', 'High': 's', 'Very high': 'ss' };
  const RT_ZONES = [['Strong Sell', 1, 1.5], ['Sell', 1.5, 2.5], ['Hold', 2.5, 3.5], ['Buy', 3.5, 4.5], ['Strong Buy', 4.5, 5]];
  const GRADE_TIP = {
    Valuation: 'Price compared with earnings, sales, cash flow and book value. Cheaper scores higher.',
    Growth: 'Sales and earnings growth, and how often earnings beat estimates.',
    Profitability: 'Returns on equity and assets, and profit margins.',
    Momentum: 'How the share price has done over the past year.',
    Revisions: 'How analysts changed their earnings estimates over the last 90 days.',
  };
  // technical rating pillars (technical.py): [name, raw -> text, explanation]; raw is technical_ratings.raw
  const sgnPct = v => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 100))}%`;
  // no text without the stock's own measure; without the S&P 500's, just no comparison
  const vsSpy = (v, spy, f, what) => Number.isFinite(v) ? `${f(v)} ${what}${Number.isFinite(spy) ? ` (S&P 500 ${f(spy)})` : ''}` : '';
  const TECH_PARTS = {
    trend: ['Trend', r => vsSpy(r.trend200, r.spy_trend200, sgnPct, 'vs its 200-day average'),
      'Price vs its 200-day average, the 50-day vs the 200-day average, and whether the 200-day average is rising, each compared with the S&P 500’s.'],
    momentum: ['Momentum', r => vsSpy(r.r6, r.spy_r6, sgnPct, 'over 6 months'),
      '3-, 6- and 12-month returns, each compared with the S&P 500’s.'],
    high: ['Near its high', r => vsSpy(r.high, r.spy_high, v => `${Math.round(v * 100)}%`, 'of its 52-week high'),
      'Price compared with its highest close of the past year, against the S&P 500’s.'],
    risk: ['Risk', r => Number.isFinite(r.vol) ? `Moves ${Math.round(r.vol * 100)}% a year` : '',
      'Only the most volatile fifth of stocks (swinging more than about 66% a year) lose points here; calmer stocks are not rewarded for it.'],
  };

  async function loadRatings() {
    if (isOther) return;
    try { ratings = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/ratings`); } catch (e) { return; }
    renderTech(ratings.technical);
    renderKeynBacktest(ratings.keyn);
    renderSnap();
    updateTabs();
  }

  const KEYN_CLS = s => s <= 2 ? 'ss' : s === 3 ? 's' : s <= 7 ? 'h' : s === 8 ? 'b' : 'sb';
  // CSS left for a 1–5 rating's dot on the five-segment meter: its zone's segment, then how far into
  // the zone. The zones differ in width (Strong Sell and Strong Buy span half a point) while the
  // segments don't, so a straight 1→5 scale would put the dot in the wrong segment.
  function meterLeft(r, zones = RT_ZONES, gap = 3) {
    const k = Math.max(0, zones.findIndex(([, a, b]) => r >= a && (r < b || b === 5)));
    const [, a, b] = zones[k], u = Math.min(1, Math.max(0, (r - a) / (b - a)));
    return `calc((100% - ${gap * (zones.length - 1)}px) * ${((k + u) / zones.length).toFixed(4)} + ${gap * k}px)`;
  }
  function wsTarget() {
    const c = stock && stock.analysts && stock.analysts.consensus;
    const price = (live && live.price) ?? (stock && stock.quote && stock.quote.price);
    if (c && c.target_mean != null && price) return { target: c.target_mean, up: c.target_mean / price - 1 };
    const up = scoreData && scoreData.k && scoreData.k.an_upside;   // median target, from the nightly score
    return up != null && price ? { target: price * (1 + up), up } : null;
  }
  // ── Scorecard (overview) and the Keyn badge by the name ──
  // Left: Keyn's rating. Right: six plain readings of the business, each with a 5-step meter and the
  // number behind it, from the same verdicts the screener filters on (/api/stock/<sym>/glance).
  let glance = null;
  async function loadGlance(retry = true) {
    if (isOther) return;
    try { glance = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/glance`); } catch (e) {
      if (e.status === 503 && retry) setTimeout(() => loadGlance(false), 5000);   // the table is still being built
      return;
    }
    renderSnap();
  }
  const KMARK = '<svg viewBox="0 0 132 204" aria-hidden="true"><path fill-rule="evenodd" d="M41.27 9.94A13.88 13.88 0 0 1 60.59 9.88L91.72 39.86A14.61 14.61 0 0 1 91.83 60.81L66.42 85.78A9.15 9.15 0 0 0 63.68 92.31L63.71 128.03A3.84 3.84 0 0 0 70.22 130.78L105.55 96.46A12.42 12.42 0 0 1 120.74 94.8L120.73 94.79A11.36 11.36 0 0 1 122.67 112.59L88.98 145.38A5.4 5.4 0 0 0 88.88 153.03L113.77 178.55A11.13 11.13 0 0 1 113.63 194.23L113.64 194.23A13.05 13.05 0 0 1 95.16 194.1L70.89 169.44A4.04 4.04 0 0 0 63.97 172.24L63.89 185.1A12.88 12.88 0 0 1 49.56 197.82L49.56 197.82A13.02 13.02 0 0 1 38.01 184.94L37.61 91.71A10.05 10.05 0 0 0 34.7 84.69L9.88 59.59A13.58 13.58 0 0 1 10.07 40.31ZM48.73 35.75A3.49 3.49 0 0 1 53.64 35.72L65.79 47.65A2.94 2.94 0 0 1 65.78 51.84L53.77 63.6A3.64 3.64 0 0 1 48.7 63.63L36.96 52.36A3.32 3.32 0 0 1 36.9 47.63Z"/></svg>';
  const ARROW = '<svg class="sk-sc-go" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"/></svg>';
  const keynLine = s => s >= 8 ? 'Top 17% of US stocks on value, profitability and momentum vs. its sector.'
    : s <= 3 ? 'Bottom 17% of US stocks on value, profitability and momentum vs. its sector.' : 'Middle of the pack on value, profitability and momentum vs. its sector.';
  // verdict -> [words shown, steps of 5]
  const STEPS = {
    val_view: { 'Cheap': ['Cheap', 5], 'Slightly cheap': ['Slightly cheap', 4], 'In line': ['Fairly priced', 3], 'Slightly expensive': ['Slightly expensive', 2], 'Expensive': ['Expensive', 1] },
    growth_view: { 'Hypergrowth': ['Hypergrowth', 5], 'Fast': ['Fast growing', 4], 'Steady': ['Steady growth', 3], 'Slow': ['Slow growth', 2], 'Shrinking': ['Shrinking', 1] },
    health: { 'Strong': ['Strong', 5], 'Solid': ['Solid', 4], 'Fair': ['Fair', 3], 'Weak': ['Weak', 2], 'Distressed': ['Distressed', 1] },
    moat_level: { 'Wide': ['Wide moat', 5], 'Narrow': ['Narrow moat', 3], 'Thin': ['Thin moat', 2], 'None': ['No moat', 1] },
    risk: { 'Low': ['Low risk', 5], 'Moderate': ['Moderate risk', 3], 'High': ['High risk', 2], 'Very high': ['Very high risk', 1] },
  };
  const pc = (v, dp = 0) => (v * 100).toFixed(dp) + '%';
  const spc = v => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(0) + '%';
  const mult = v => (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + '×';
  const bigShort = v => { const a = Math.abs(v); return '$' + (a >= 1e12 ? (a / 1e12).toFixed(1) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(1) + 'B' : (a / 1e6).toFixed(0) + 'M'); };
  function profitStep(g) {
    const nm = g.net_margin;
    if (nm == null) return g.profitable === 'Yes' ? ['Profitable', 4] : g.profitable === 'No' ? ['Losing money', 2] : null;
    return nm >= 0.2 ? ['Highly profitable', 5] : nm >= 0.08 ? ['Profitable', 4] : nm > 0 ? ['Thin margins', 3] : nm > -0.1 ? ['Losing money', 2] : ['Deep losses', 1];
  }
  function snapDims() {
    const g = glance || {}, grade = k => { const r = sections && (sections.sections || []).find(x => x.key === k); return r && r.score != null ? r.score : null; };
    // the sector's P/E from the same peers as the Valuation tab, so the two never disagree
    const vs = sections && (sections.sections || []).find(x => x.key === 'valuation'), pr = vs && vs.rows.find(x => x.key === 'pe_ttm'), secPe = (pr && pr.median) || g.sector_pe;
    const m = moatData || {}, dims = [];
    const add = (key, label, step, ev, tabName, gr) => { if (step) dims.push({ key, label, words: step[0], n: step[1], ev, tab: tabName, grade: gr }); };
    add('val', 'Valuation', STEPS.val_view[g.val_view],
      g.pe_ttm > 0 ? `P/E ${mult(g.pe_ttm)}${secPe ? ` · sector ${mult(secPe)}` : ''}` : g.pe_fwd > 0 ? `Forward P/E ${mult(g.pe_fwd)}` : g.ev_sales ? `EV/Sales ${mult(g.ev_sales)}` : '',
      'valuation', grade('valuation'));
    add('growth', 'Growth', STEPS.growth_view[g.growth_view],
      [g.rev_growth != null ? `Sales ${spc(g.rev_growth)} last year` : '', g.rev_3y != null ? `${spc(g.rev_3y)} a year over 3` : ''].filter(Boolean).join(' · '),
      'growth', grade('growth'));
    add('profit', 'Profitability', profitStep(g),
      [g.net_margin != null ? `Net margin ${pc(g.net_margin)}` : '', g.roic != null && Math.abs(g.roic) < 5 ? `ROIC ${pc(g.roic)}` : ''].filter(Boolean).join(' · '),
      'ratios', grade('profitability'));
    add('health', 'Financial health', STEPS.health[g.health],
      g.net_debt != null && g.net_debt <= 0 ? `Net cash ${bigShort(g.net_debt)}` : g.debt_ebitda != null ? `Debt ${mult(g.debt_ebitda)} yearly EBITDA` : g.current_ratio != null ? `Current ratio ${g.current_ratio.toFixed(1)}` : '',
      'risk', grade('health'));
    const ml = g.moat_level || m.level, ms = g.moat != null ? g.moat : m.score, md = g.moat_dir || m.trend;
    add('moat', 'Moat', STEPS.moat_level[ml],
      [ms != null ? `Score ${(+ms).toFixed(1)}/10` : '', md ? md : ''].filter(Boolean).join(' · '),
      moatData ? 'moat' : 'business');
    add('risk', 'Risk', STEPS.risk[g.risk],
      g.vol_1y != null ? `Price swings ${pc(g.vol_1y)} a year` : '', 'risk', grade('stability'));
    return dims;
  }
  // v4 points: the 0–1,000 score behind the rating, and which way the day's data is pulling it
  function keynPoints(k) {
    if (k.points == null) return '';
    const gap = k.reading != null ? k.reading - k.points : 0;
    const dir = gap >= 8 ? ['up', 'Rising'] : gap <= -8 ? ['dn', 'Falling'] : ['', 'Steady'];
    const tip = `Keyn points, 0 to 1,000: where the stock ranks on all its data points. They carry over from day to day and move part of the way toward each day's reading${k.reading != null ? ` (today ${k.reading})` : ''}, further on big news, so a quiet day can't flip the rating. 980+ is a 10, 930+ a 9, 830+ an 8, 665+ a 7; under 170 is a Sell.`;
    return `<span class="sk-sc-kn" title="${esc(tip)}"><b>${k.points.toLocaleString('en-US')}</b><small>/1,000 points</small><em class="${dir[0]}">${dir[1]}</em></span>`;
  }
  function renderBadge(k) {
    const el = $('sk-kr');
    if (!k) { el.hidden = true; return; }
    const cls = KEYN_CLS(k.score);
    el.className = 'sk-kr ' + cls;
    el.innerHTML = `<span class="sk-kr-ic">${KMARK}</span><span class="sk-kr-l">${esc(k.label)}</span><span class="sk-kr-n">${k.score}/10</span>`;
    el.title = `Keyn Rating ${k.score}/10${k.points != null ? ` (${k.points} of 1,000 points)` : ''}: ${keynLine(k.score).replace('&amp;', '&')}${k.rank ? ` #${k.rank.n} of ${k.rank.of} in ${k.rank.sector}.` : ''}`;
    el.setAttribute('aria-label', `Keyn Rating ${k.label}, ${k.score} out of 10`);
    el.hidden = false;
  }
  function renderSnap() {
    const r = ratings || {}, k = r.keyn, dims = snapDims();
    renderBadge(k);
    if (!k && dims.length < 3) { $('sk-snap').hidden = true; return; }
    let left = '';
    if (k) {
      const cls = KEYN_CLS(k.score);
      left = `<button type="button" class="sk-sc-k ${cls}" data-goto="score">
        <span class="sk-sc-kh"><span class="sk-sc-mark">${KMARK}</span><span class="sk-sc-kl">Keyn Rating</span></span>
        <span class="sk-sc-kv"><b>${esc(k.label)}</b><span>${k.score}<small>/10</small></span></span>
        <span class="sk-sc-km">${Array.from({ length: 10 }, (_, i) => `<i${i < k.score ? ' class="on"' : ''}></i>`).join('')}</span>
        ${keynPoints(k)}
        <span class="sk-sc-kd">${keynLine(k.score)}</span>
        <span class="sk-sc-kf"><span>${k.rank ? `#${k.rank.n} of ${k.rank.of} in ${esc(k.rank.sector)}` : ''}</span><span class="sk-sc-more">How it’s scored${ARROW}</span></span>
      </button>`;
    }
    const grid = dims.length >= 3 ? `<div class="sk-sc-g n${dims.length}">${dims.map(d => `<button type="button" class="sk-sc-d" data-goto="${d.tab}">
        <span class="sk-sc-dh"><span>${d.label}</span>${d.grade != null ? `<em class="${secCls(d.grade)}" title="Section score against its sector, 0–100 (50 = typical peer)">${d.grade}<small>/100 vs sector</small></em>` : ''}</span>
        <span class="sk-sc-dv t${d.n}">${esc(d.words)}</span>
        <span class="sk-sc-p t${d.n}" aria-hidden="true">${[1, 2, 3, 4, 5].map(i => `<i${i <= d.n ? ' class="on"' : ''}></i>`).join('')}</span>
        <span class="sk-sc-de">${esc(d.ev)}${ARROW}</span></button>`).join('')}</div>` : '';
    // footer: Wall Street's view, and failure risk only when it's worth a warning
    const foot = [];
    if (r.wall_street) {
      const w = r.wall_street, tg = wsTarget();
      foot.push(`<button type="button" class="sk-sc-fi" data-goto="forecast"><span class="sk-sc-fk">Wall Street</span>
        <b class="sk-sc-pill ${RT_CLS[w.label] || 'h'}">${esc(w.label)}</b>
        <span>${w.analysts ? `${w.analysts} analysts` : ''}${tg ? ` · Target ${money(tg.target)} <span class="${dirCls(tg.up)}">(${tg.up >= 0 ? '+' : '−'}${Math.abs(tg.up * 100).toFixed(1)}%)</span>` : ''}</span></button>`);
    }
    if (r.technical) {
      foot.push(`<button type="button" class="sk-sc-fi" data-goto="technicals"><span class="sk-sc-fk">Technical</span>
        <b class="sk-sc-pill ${RT_CLS[r.technical.label] || 'h'}">${esc(r.technical.label)}</b>
        <span>${r.technical.rating.toFixed(2)} of 5, from price trend and momentum</span></button>`);
    }
    const fr = k && k.failure;
    if (fr && fr.level && fr.level !== 'Low') {
      foot.push(`<button type="button" class="sk-sc-fi sk-sc-warn" data-goto="risk"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.5 13.5h-13z M8 6.5v3.2 M8 11.6v.1"/></svg>
        <span><b>${esc(fr.level)} failure risk.</b> ${fr.rate < 0.01 ? (fr.rate * 100).toFixed(1) : Math.round(fr.rate * 100)}% of similar companies were delisted within a year.</span></button>`);
    }
    $('sk-snap').className = 'sk-sc' + (k ? '' : ' nok') + (grid ? '' : ' nog');
    $('sk-snap').innerHTML = left + grid + (foot.length ? `<div class="sk-sc-f">${foot.join('')}</div>` : '');
    $('sk-snap').hidden = false;
  }

  function renderTech(t) {
    if (!t) return;
    $('sk-tr-asof').textContent = `Updated ${date(t.as_of)}`;
    $('sk-tr-parts').innerHTML = Object.entries(TECH_PARTS).map(([k, [name, fmt, tip]]) => {
      const p = t.parts && t.parts[k];
      if (p == null || !t.raw) return '';
      const txt = fmt(t.raw);
      // risk only ever takes points away (technical.py), so it isn't a rank against other stocks
      const rank = k === 'risk' ? (p >= 0.999 ? 'No deduction' : `Docked <b>${Math.round((1 - p) * 100)}%</b>`)
        : `Beats <b>${Math.round(p * 100)}%</b> of stocks`;
      return `<div class="sk-tx-c"><b class="sk-dotted"${tipAttr(tip)}>${name}</b>${txt ? `<span class="sk-tx-v">${txt}</span>` : ''}
        <div class="sk-gx-bar ${p >= 0.6 ? 'up' : p < 0.4 ? 'dn' : ''}"><i style="width:${Math.max(2, p * 100)}%"></i></div><span class="sk-gx-p">${rank}</span></div>`;
    }).join('');
    const b = t.backtest || {}, br = b.beat_6m || {};
    $('sk-tr-note').innerHTML = `Uses the share price only, so it says nothing about the business. In ${b.period} tests, stocks rated <b>Strong Buy</b> beat the typical stock over the next 6 months <b>${Math.round((br['Strong Buy'] || 0) * 100)}%</b> of the time and those rated <b>Strong Sell</b> only <b>${Math.round((br['Strong Sell'] || 0) * 100)}%</b>. The edge was smaller among the largest companies.`;
    showTechRating();
  }

  function renderTechChart(t) {
    const h = t.history || [];
    const box = $('sk-tr-chart');
    if (h.length < 2) { box.innerHTML = ''; return; }
    const small = innerWidth < 760;
    const W = small ? 1000 : Math.max(700, Math.round(box.clientWidth || 1000));   // 1:1 on wide screens so labels keep their size
    const H = small ? 520 : 260, L = 0, R = small ? 250 : 110, T = 12, B = H - (small ? 60 : 30);
    const fs = small ? 28 : 12;
    const n = h.length;
    const X = i => L + i / (n - 1) * (W - L - R);
    const Y = v => T + (5 - v) / 4 * (B - T);
    const line = h.map(([, r], i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(r).toFixed(1)}`).join('');
    const bands = RT_ZONES.map(([l, a, b], i) => `${i ? `<line x1="0" x2="${W - R + 8}" y1="${Y(a)}" y2="${Y(a)}" class="sk-tc-gl"/>` : ''}
      <text x="${W - R + 18}" y="${(Y(a) + Y(b)) / 2 + fs * 0.35}" class="sk-tc-zl" style="font-size:${fs}px">${l}</text>`).join('');
    // month ticks: first trading day of each month, thinned on phones
    const ticks = [];
    h.forEach(([d], i) => { if (i && d.slice(5, 7) !== h[i - 1][0].slice(5, 7)) ticks.push(i); });
    const every = small ? 3 : 1;
    const mon = d => new Date(d + 'T12:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    const xl = ticks.filter((_, k) => k % every === every - 1 || every === 1).map(i => `<text x="${X(i)}" y="${H - (small ? 12 : 6)}" class="sk-tc-xl" style="font-size:${fs}px">${mon(h[i][0])}</text>`).join('');
    const last = h[n - 1];
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Technical rating over the past year">
      <defs><linearGradient id="sk-tc-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a2fe6" stop-opacity="0.14"/><stop offset="1" stop-color="#7a2fe6" stop-opacity="0"/></linearGradient></defs>
      ${bands}
      <line x1="0" x2="${W - R + 8}" y1="${B}" y2="${B}" class="sk-tc-gl base"/>
      <path d="${line}L${X(n - 1)},${B}L${X(0)},${B}Z" fill="url(#sk-tc-area)"/>
      <path d="${line}" class="sk-tc-line"/>
      <circle cx="${X(n - 1)}" cy="${Y(last[1])}" r="${small ? 9 : 4.5}" class="sk-tc-pt"/>
      <line class="sk-tc-x" y1="${T}" y2="${B}" x1="0" x2="0" visibility="hidden"/>
      ${xl}
    </svg><div class="sk-moat-tip" hidden></div>`;
    const svg = box.querySelector('svg'), tip = box.querySelector('.sk-moat-tip'), cross = box.querySelector('.sk-tc-x');
    box.onmousemove = e => {
      const r = svg.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width * W;
      if (x > W - R) { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); return; }
      const i = Math.max(0, Math.min(n - 1, Math.round(x / (W - L - R) * (n - 1))));
      const [d, v] = h[i];
      cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.textContent = `${date(d)}: ${v.toFixed(2)} ${RT_ZONES.find(([, a, b]) => v >= a && (v < b || b === 5))[0]}`;
      const br = box.getBoundingClientRect();
      tip.style.left = `${X(i) / W * r.width + r.left - br.left}px`;
      tip.style.top = `${Y(v) / H * r.height + r.top - br.top - 14}px`;
    };
    box.onmouseleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  }

  // Keyn Score: how stocks with this rating did in the walk-forward backtest
  const pctTxt = v => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 100)).toLocaleString('en-US')}%`;
  function renderKeynBacktest(k) {
    if (!k) return;
    renderScoreRanks();
    const o = k.outlook;
    if (o) {
      const TIER = { Mega: 'mega-cap ($200B+)', Large: 'large-cap ($10B+)', Mid: 'mid-cap ($2B+)', Small: 'small-cap ($300M+)', Micro: 'micro-cap ($50M+)', Nano: 'nano-cap' };
      $('sk-ko-t').textContent = `How ${TIER[o.tier] || ''} stocks rated ${k.score} did`;
      $('sk-ko-stats').innerHTML = `<div><span>Beat the S&amp;P 500</span><b>${Math.round(o.beat * 100)}%</b></div>
        <div><span>Median 12-month return</span><b class="${o.median >= 0 ? 'sk-up' : 'sk-dn'}">${pctTxt(o.median)}</b></div>
        <div><span>Worst 1 in 10</span><b class="${o.p10 >= 0 ? 'sk-up' : 'sk-dn'}">${pctTxt(o.p10)}</b></div>`;
      $('sk-ko-note').textContent = `Every month since 2016, ${num(o.n, 0)} times in all: the next 12 months of stocks this size with this rating, including those that later went bust. Backtest, not live results.`;
      $('sk-ko').hidden = false;
    }
    const b = k.backtest;
    if (!b) return;
    const g = b.group, me = b.stats[g], sp = b.stats['S&P 500'], pe = b.peers && b.stats[b.peers];
    $('sk-kb-t').textContent = `How ${g} stocks have done`;
    const yr = v => `<b class="${v >= 0 ? 'sk-up' : 'sk-dn'}">${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%</b>`;
    const st = $('sk-kb-stats'), from = b.period.split('–')[0], cost = (b.cost * 100).toFixed(1);
    const ew = b.ew && b.stats[b.ew];
    if (pe && ew) {
      // equal-weight picks of $300M+ stocks, judged like any equal-weight fund: against the
      // equal-weight S&P 500 (RSP) and every stock of that size
      st.classList.add('n4');
      st.innerHTML = `<div><span>${esc(g)}</span><b>${pctTxt(me.total)}</b></div>
        <div><span>S&amp;P 500 Equal Weight</span><b>${pctTxt(ew.total)}</b></div>
        <div><span>All stocks $300M+</span><b>${pctTxt(pe.total)}</b></div>
        <div><span>Per year vs. S&amp;P 500 Equal Weight</span>${yr(me.vs_ew_yr)}</div>`;
      const sg = v => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`, le = b.large_ew;
      const how = b.hold ? `bought when rated ${esc(g)} and held until its score drops below ${b.hold}` : `rated ${esc(g)} each month`;
      $('sk-kb-note').innerHTML = `Every stock worth $300M+ ${how}, from ${from}, equally weighted and rebalanced monthly after ${cost}% trading costs, against the S&amp;P 500 Equal Weight index (RSP, dividends in), the yardstick for an equal-weight pick, and owning every stock that size equally. Per year: ${sg(me.vs_ew_yr)} vs. the S&amp;P 500 Equal Weight, ${sg(me.vs_peers_yr)} vs. all stocks $300M+.${me.total_5y != null ? ` Last 5 years: ${pctTxt(me.total_5y)} vs. ${pctTxt(ew.total_5y)}.` : ''}${le ? ` Among the 500 largest US stocks, the index’s own universe, ${esc(g)} picks returned ${(le.cagr * 100).toFixed(1)}% a year vs. ${((le.cagr - le.vs_ew_yr) * 100).toFixed(1)}%.` : ''} Ratings use only data available at the time (backtest, not live results), and the test includes companies that later went bust or were bought out. Past results do not guarantee future returns.`;
    } else if (pe) {
      // v3 files before the equal-weight benchmark
      st.classList.add('n4');
      st.innerHTML = `<div><span>${esc(g)}</span><b>${pctTxt(me.total)}</b></div>
        <div><span>All stocks $300M+</span><b>${pctTxt(pe.total)}</b></div>
        <div><span>S&amp;P 500</span><b>${pctTxt(sp.total)}</b></div>
        <div><span>Per year vs. all stocks $300M+</span>${yr(me.vs_peers_yr)}</div>`;
      const how = b.hold ? `bought when rated ${esc(g)} and held until its score drops below ${b.hold}` : `rated ${esc(g)} each month`;
      $('sk-kb-note').innerHTML = `Every stock worth $300M+ ${how}, from ${from}, equally weighted and rebalanced monthly after ${cost}% trading costs, against owning every stock that size equally and against the S&amp;P 500 with dividends. Ratings use only data available at the time (backtest, not live results), and the test includes companies that later went bust or were bought out. Past results do not guarantee future returns.`;
    } else {
      st.classList.remove('n4');
      const gap = me.vs_spy_yr;
      st.innerHTML = `<div><span>${esc(g)}</span><b>${pctTxt(me.total)}</b></div>
        <div><span>S&amp;P 500</span><b>${pctTxt(sp.total)}</b></div>
        <div><span>Per year vs. S&amp;P 500</span>${yr(gap)}</div>`;
      $('sk-kb-note').innerHTML = `Every stock rated ${esc(g)} each month from ${from}, equally weighted and rebalanced monthly after ${cost}% trading costs, against the S&amp;P 500 with dividends. Ratings use only data available at the time (backtest, not live results), and the test includes companies that later went bust or were bought out. Past results do not guarantee future returns.`;
    }
    $('sk-kb').hidden = false;
    if (tab === 'overview') renderKeynChart(b);
  }

  function renderKeynChart(b) {
    const box = $('sk-kb-chart'), g = b.group, dates = b.dates;
    const BK = b.ew && b.growth[b.ew] ? b.ew : 'S&P 500', BN = BK === 'S&P 500' ? 'S&amp;P 500' : 'S&amp;P 500 EW';
    const A = b.growth[g].map(v => v - 1), S = b.growth[BK].map(v => v - 1), n = dates.length;
    const E = b.peers && b.growth[b.peers] ? b.growth[b.peers].map(v => v - 1) : null, EN = 'All $300M+';
    const small = innerWidth < 760;
    const W = small ? 1000 : Math.max(700, Math.round(box.clientWidth || 1000)), H = small ? 560 : 300, R = small ? 300 : 170, T = 14, B = H - (small ? 60 : 30), fs = small ? 28 : 12;
    const lo = Math.min(0, ...A, ...S, ...(E || [])), hiV = Math.max(...A, ...S, ...(E || []));
    const step = [0.25, 0.5, 1, 2, 2.5, 5, 10].find(s => (hiV - lo) / s <= 5) || 10;
    const top = Math.ceil(hiV / step) * step, bot = Math.min(0, lo * 1.05);
    const X = i => i / (n - 1) * (W - R), Y = v => T + (top - v) / (top - bot) * (B - T);
    const path = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const grid = [];
    for (let v = Math.ceil(bot / step) * step; v <= top + 1e-9; v += step) grid.push(`<line x1="0" x2="${W - R + 8}" y1="${Y(v)}" y2="${Y(v)}" class="sk-tc-gl${Math.abs(v) < 1e-9 ? ' base' : ''}"/><text x="0" y="${Y(v) - 6}" class="sk-tc-zl" style="font-size:${fs}px">${pctTxt(v)}</text>`);
    const yrs = [];
    dates.forEach((d, i) => { if (i && d.slice(0, 4) !== dates[i - 1].slice(0, 4)) yrs.push(i); });
    const every = small ? 3 : 2;
    const xl = yrs.filter((_, k) => k % every === 0).map(i => `<text x="${X(i)}" y="${H - (small ? 12 : 6)}" class="sk-tc-xl" style="font-size:${fs}px">${dates[i].slice(0, 4)}</text>`).join('');
    // end labels, pushed apart so they never overlap
    const gap = small ? 40 : 18;
    const lab = [{ k: 'a', y: Y(A[n - 1]) }, { k: 's', y: Y(S[n - 1]) }, ...(E ? [{ k: 'e', y: Y(E[n - 1]) }] : [])].sort((p, q) => p.y - q.y);
    for (let i = 1; i < lab.length; i++) lab[i].y = Math.max(lab[i].y, lab[i - 1].y + gap);
    const over = lab[lab.length - 1].y - (B - 4);
    if (over > 0) lab.forEach(l => { l.y -= over; });
    for (let i = lab.length - 2; i >= 0; i--) lab[i].y = Math.min(lab[i].y, lab[i + 1].y - gap);
    const ly = Object.fromEntries(lab.map(l => [l.k, l.y]));
    const ya = ly.a, ys = ly.s;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(g)} stocks vs the ${BN}">
      ${grid.join('')}
      <path d="${path(S)}" class="sk-kb-spy"/>
      ${E ? `<path d="${path(E)}" class="sk-kb-peer"/>` : ''}
      <path d="${path(A)}" class="sk-tc-line"/>
      <circle cx="${X(n - 1)}" cy="${Y(A[n - 1])}" r="${small ? 9 : 4.5}" class="sk-tc-pt"/>
      <text x="${X(n - 1) + (small ? 22 : 12)}" y="${ya + fs * 0.35}" class="sk-moat-el me" style="font-size:${fs}px">${esc(g)} ${pctTxt(A[n - 1])}</text>
      <text x="${X(n - 1) + (small ? 22 : 12)}" y="${ys + fs * 0.35}" class="sk-moat-el" style="font-size:${fs}px">${BN} ${pctTxt(S[n - 1])}</text>
      ${E ? `<text x="${X(n - 1) + (small ? 22 : 12)}" y="${ly.e + fs * 0.35}" class="sk-moat-el" style="font-size:${fs}px">${EN} ${pctTxt(E[n - 1])}</text>` : ''}
      <line class="sk-tc-x" y1="${T}" y2="${B}" x1="0" x2="0" visibility="hidden"/>
      ${xl}
    </svg><div class="sk-moat-tip" hidden></div>`;
    const svg = box.querySelector('svg'), tip = box.querySelector('.sk-moat-tip'), cross = box.querySelector('.sk-tc-x');
    const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
    box.onmousemove = e => {
      const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W;
      if (x > W - R) return hide();
      const i = Math.max(0, Math.min(n - 1, Math.round(x / (W - R) * (n - 1))));
      cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.textContent = `${date(dates[i], { month: 'short', year: 'numeric' })}: ${g} ${pctTxt(A[i])}${E ? `, ${EN} ${pctTxt(E[i])}` : ''}, ${BN.replace('&amp;', '&')} ${pctTxt(S[i])}`;
      const br = box.getBoundingClientRect();
      tip.style.left = `${X(i) / W * r.width + r.left - br.left}px`;
      tip.style.top = `${Y(Math.max(A[i], S[i])) / H * r.height + r.top - br.top - 14}px`;
    };
    box.onmouseleave = hide;
  }

  // ── Sections: every data point against the sector, summed up per section (/api/stock/<sym>/sections) ──
  let sections = null;
  async function loadSections(retry = true) {
    if (isOther) return;
    try { sections = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/sections`); } catch (e) {
      if (e.status === 503 && retry) setTimeout(() => loadSections(false), 5000);   // the table is still being built
      return;
    }
    if (!sections || !(sections.sections || []).some(x => x.score != null)) { sections = null; return; }
    renderSections();
    renderSnap();
    updateTabs();
  }
  const SEC_WORDS = {
    valuation: ['Very expensive', 'Expensive', 'Fairly priced', 'Cheap', 'Very cheap'],
    revisions: ['Falling fast', 'Falling', 'Steady', 'Rising', 'Rising fast'],
    stability: ['Very volatile', 'Volatile', 'Average', 'Steady', 'Very steady'],
    capital: ['Poor', 'Below average', 'Average', 'Good', 'Excellent'],
  };
  const secBand = v => v >= 80 ? 4 : v >= 60 ? 3 : v >= 40 ? 2 : v >= 20 ? 1 : 0;
  const secWord = (k, v) => (SEC_WORDS[k] || ['Very weak', 'Weak', 'Average', 'Strong', 'Very strong'])[secBand(v)];
  const secCls = v => v == null ? '' : v >= 60 ? 'up' : v < 40 ? 'dn' : 'mid';
  function dpVal(v, fmt, nm) {
    if (nm) return '<span class="sk-sx-nm" data-tip="Not meaningful: the earnings or cash flow behind this multiple are negative, which ranks below every profitable peer." tabindex="0">NM</span>';
    if (v == null || !isFinite(v)) return NA;
    if (fmt === 'x') return (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2)) + '×';
    if (fmt === 'pct' || fmt === 'pp') return (Math.abs(v) >= 10 ? (v * 100).toFixed(0) : (v * 100).toFixed(1)).replace(/^-0\.0$/, '0.0') + '%';
    if (fmt === 'int') return v.toFixed(0);
    return v.toFixed(2);
  }
  function dpDiff(r) {
    const d = r.diff;
    if (d == null || !isFinite(d)) return NA;
    const good = r.better === 'high' ? d > 0 : d < 0, cls = Math.abs(d) < (r.fmt === 'pct' || r.fmt === 'pp' ? 5e-4 : 1e-9) ? '' : good ? 'sk-up' : 'sk-dn';
    let txt;
    if (r.fmt === 'pct' || r.fmt === 'pp') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d * 100) >= 100 ? Math.abs(d * 100).toFixed(0) : Math.abs(d * 100).toFixed(1)} pts`;
    else if (r.fmt === 'int') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toFixed(0)}`;
    else txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d * 100) >= 1000 ? num(Math.abs(d * 100), 0) : Math.abs(d * 100).toFixed(0)}%`;
    return `<span class="${cls}">${txt}</span>`;
  }
  // One table per tab: every <section data-sec="…"> holds that section's data points against the sector
  function renderSections() {
    const d = sections;
    document.querySelectorAll('[data-sec]').forEach(el => {
      const x = (d.sections || []).find(y => y.key === el.dataset.sec), rows = x && x.score != null ? x.rows.filter(r => r.score != null || r.value != null) : [];
      el.hidden = !rows.length;
      if (!rows.length) return;
      const tip = `Each data point is scored 0 to 100 against ${num(d.peers, 0)} ${d.sector} stocks worth $300M or more. 50 is the typical peer and higher is always better, so a low P/E or low debt scores high. NM (a loss) ranks below every profitable peer.`;
      el.innerHTML = `<div class="sk-card-hdr"><h2 class="sk-card-title">${esc(x.name)} vs. ${esc(d.sector)} stocks</h2>
          <span class="sk-card-note"><b class="sk-sx-tot ${secCls(x.score)}">${x.score}/100</b> <span class="sk-dotted"${tipAttr(tip)}>better than ${x.score}% of peers</span></span></div>
        <div class="sk-sx-wrap"><table class="sk-sx-tbl"><thead><tr><th>Data point</th><th class="r">${esc(SYM)}</th><th class="r">Sector median</th><th class="r">Difference</th><th class="sc">Score</th></tr></thead><tbody>`
        + rows.map(r => `<tr><td><span class="sk-dotted"${tipAttr(r.tip + (r.better === 'low' ? ' Lower scores higher.' : ''))}>${esc(r.name)}</span></td>
          <td class="r"><b>${dpVal(r.value, r.fmt, r.nm)}</b></td><td class="r sk-flat">${dpVal(r.median, r.fmt)}</td><td class="r">${dpDiff(r)}</td>
          <td class="sc">${r.score == null ? NA : `<span class="sk-sx-sc ${secCls(r.score)}"><span class="sk-sx-bar"><i style="width:${Math.max(2, r.score)}%"></i></span><b>${r.score}</b></span>`}</td></tr>`).join('')
        + '</tbody></table></div>';
    });
  }

  // ── Moat ──────────────────────────────────────────────────────────────────
  let moatData = null;
  async function loadMoat() {
    if (isOther) return;
    try { moatData = await getJSON(`/api/stock/${encodeURIComponent(SYM)}/moat`); } catch (e) { return; }
    renderMoat();
    renderSnap();
    updateTabs();
  }

  function renderMoatChart(d) {
    const pts = d.series.filter(r => r.ret != null);
    const ind = d.series.filter(r => r.ind != null);
    if (pts.length < 2) { $('sk-moat-chart').innerHTML = ''; return; }
    const small = innerWidth < 760;
    const W = 1000, H = small ? 560 : 300, L = small ? 14 : 6, R = small ? 236 : 96, T = 16, B = H - (small ? 64 : 34);
    const clamp = v => Math.max(-1, Math.min(2, v));
    const vals = [...pts.map(r => clamp(r.ret)), ...ind.map(r => clamp(r.ind))];
    const step = v => v <= 0.25 ? 0.05 : v <= 0.6 ? 0.1 : v <= 1.2 ? 0.25 : 0.5;
    const st = step(Math.max(...vals, d.good) - Math.min(0, ...vals));
    const hi = Math.ceil(Math.max(...vals, d.good * 1.3) / st) * st;
    const lo = Math.min(0, Math.floor(Math.min(...vals) / st) * st);
    const n = d.series.length;
    const X = i => L + (n === 1 ? 0.5 : i / (n - 1)) * (W - L - R);
    const Y = v => T + (hi - v) / (hi - lo) * (B - T);
    const idx = r => d.series.indexOf(r);
    const path = (rows, key) => rows.map((r, i) => `${i ? 'L' : 'M'}${X(idx(r)).toFixed(1)},${Y(clamp(r[key])).toFixed(1)}`).join('');
    const ticks = [];
    for (let v = lo; v <= hi + 1e-9; v += st) ticks.push(+v.toFixed(4));
    const pct = v => `${Math.round(v * 100)}%`.replace('-', '−');
    const fs = small ? 30 : 12.5;
    const grid = ticks.map(v => `<line x1="0" x2="${W - R + 10}" y1="${Y(v)}" y2="${Y(v)}" class="sk-moat-gl${v === 0 ? ' zero' : ''}"/>
      <text x="0" y="${Y(v) - 6}" class="sk-moat-yl" style="font-size:${fs}px">${pct(v)}</text>`).join('');
    const every = small ? Math.ceil(n / 5) : 1;
    const xl = d.series.map((r, i) => (n - 1 - i) % every ? '' : `<text x="${X(i)}" y="${H - (small ? 14 : 8)}" class="sk-moat-xl" style="font-size:${fs}px;text-anchor:${i === 0 ? 'start' : 'middle'}">FY${String(r.fy).slice(-2)}</text>`).join('');
    const last = pts[pts.length - 1], lastI = ind[ind.length - 1];
    // end labels, nudged apart when the lines finish close together
    let yMe = Y(clamp(last.ret)), yInd = lastI ? Y(clamp(lastI.ind)) : null;
    const gap = small ? 40 : 18;
    if (yInd != null && Math.abs(yMe - yInd) < gap) { const m = (yMe + yInd) / 2, up = yMe <= yInd ? -1 : 1; yMe = m + up * gap / 2; yInd = m - up * gap / 2; }
    const name = SYM;
    $('sk-moat-chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(d.measure)} by year">
      <defs><linearGradient id="sk-moat-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a2fe6" stop-opacity="0.16"/><stop offset="1" stop-color="#7a2fe6" stop-opacity="0"/></linearGradient></defs>
      ${grid}
      ${ind.length > 1 ? `<path d="${path(ind, 'ind')}" class="sk-moat-ind"/>` : ''}
      <path d="${path(pts, 'ret')}L${X(idx(last))},${Y(Math.max(lo, 0))}L${X(idx(pts[0]))},${Y(Math.max(lo, 0))}Z" fill="url(#sk-moat-area)"/>
      <path d="${path(pts, 'ret')}" class="sk-moat-line"/>
      <circle cx="${X(idx(last))}" cy="${Y(clamp(last.ret))}" r="${small ? 10 : 5}" class="sk-moat-pt"/>
      <text x="${X(idx(last)) + (small ? 22 : 12)}" y="${yMe + fs * 0.35}" class="sk-moat-el me" style="font-size:${fs}px">${esc(name)} ${pct(last.ret)}</text>
      ${lastI ? `<text x="${X(idx(lastI)) + (small ? 22 : 12)}" y="${yInd + fs * 0.35}" class="sk-moat-el" style="font-size:${fs}px">Industry ${pct(lastI.ind)}</text>` : ''}
      ${xl}
      ${d.series.map((r, i) => `<rect x="${X(i) - (W - L - R) / n / 2}" y="0" width="${(W - L - R) / n}" height="${H}" fill="transparent" data-tip="FY${r.fy}: ${r.ret == null ? 'n/a' : pct(r.ret)}${r.ind != null ? ` · industry ${pct(r.ind)}` : ''}"/>`).join('')}
    </svg><div class="sk-moat-tip" hidden></div>`;
    const box = $('sk-moat-chart'), tip = box.querySelector('.sk-moat-tip');
    box.onmousemove = e => {
      const el = e.target.closest('[data-tip]');
      tip.hidden = !el;
      if (!el) return;
      const r = box.getBoundingClientRect();
      tip.textContent = el.dataset.tip;
      tip.style.left = `${e.clientX - r.left}px`;
      tip.style.top = `${e.clientY - r.top - 14}px`;
    };
    box.onmouseleave = () => { tip.hidden = true; };
  }

  const MOAT_ICON = {
    Widening: '<path d="M4 15l5-5 3 3 6-6M14 7h4v4"/>',
    Narrowing: '<path d="M4 9l5 5 3-3 6 6M14 17h4v-4"/>',
    Stable: '<path d="M4 12h14M14 8l4 4-4 4"/>',
  };
  const ICON = p => `<svg viewBox="0 0 22 22" aria-hidden="true">${p}</svg>`;
  const MOAT_LEVELS = ['None', 'Thin', 'Narrow', 'Wide'];
  const bullets = pts => `<ul class="sk-mb">${(pts || []).map(p => `<li><b>${esc(p.lead)}.</b> ${esc(p.text)}</li>`).join('')}</ul>`;

  function renderMoat() {
    const d = moatData;
    if (!d) return;
    $('sk-moat-fy').textContent = `FY${d.fy}`;
    const scored = d.score != null;
    if (!scored) {
      $('sk-moat-hero').innerHTML = `<div class="sk-mv-p"><div class="sk-mv-l">Moat size</div><div class="sk-mv-big">${esc(d.level)}</div><p class="sk-mv-s">${esc(d.desc)}</p></div>`;
      $('sk-moat-card').hidden = false;
      return;
    }
    const lv = MOAT_LEVELS.indexOf(d.level);
    const rank = d.rank && d.rank.pct != null ? `Higher than ${Math.min(99, Math.round(d.rank.pct * 100))}% of ${esc(d.rank.group)}` : '';
    const sz = d.size || {}, dir = d.direction;
    $('sk-moat-hero').innerHTML = `
      <div class="sk-mv-p">
        <div class="sk-mv-l">Moat size</div>
        <div class="sk-mv-top"><div class="sk-mv-big lv${lv}">${esc(d.level)}</div><div class="sk-mv-sc"><b>${d.score.toFixed(1)}</b>/10</div></div>
        <div class="sk-mv-m" role="img" aria-label="${esc(d.level)} moat">${MOAT_LEVELS.map((l, i) => `<div class="${i <= lv ? 'f' : ''}${i === lv ? ' on' : ''}"><i></i><span>${l}</span></div>`).join('')}</div>
        <p class="sk-mv-s">${esc(sz.summary || d.desc)}</p>
        ${bullets(sz.points)}
        ${rank ? `<div class="sk-mv-f">${rank}</div>` : ''}
      </div>
      <div class="sk-mv-p">
        <div class="sk-mv-l">Direction</div>
        ${dir ? `<div class="sk-mv-top"><div class="sk-mv-big d-${dir.level.toLowerCase()}">${ICON(MOAT_ICON[dir.level])}${esc(dir.level)}</div></div>
        <p class="sk-mv-s">${esc(dir.summary)}</p>${bullets(dir.points)}
        <div class="sk-mv-f">Last 3 years against the 3 before</div>`
        : `<div class="sk-mv-top"><div class="sk-mv-big muted">Not yet known</div></div><p class="sk-mv-s">Needs at least 5 years of results to compare.</p>`}
      </div>`;
    $('sk-moat-card').hidden = false;

    const src = d.sources || [];
    const VERD = ['None', 'Some', 'Strong'];
    $('sk-moat-src').innerHTML = src.map(s => `<div class="sk-mx-c v${s.verdict == null ? 'x' : s.verdict}">
        <div class="sk-mx-h"><div><b>${esc(s.title)}</b><span>${esc(s.q)}</span></div>
          <div class="sk-mx-v" aria-label="${s.verdict == null ? 'No data' : VERD[s.verdict]}">${VERD.map((v, i) => `<i class="${i === s.verdict ? 'on' : ''}">${v}</i>`).join('')}</div></div>
        <div class="sk-mx-k">${esc((s.value || '').replace(/^./, c => c.toUpperCase()))}</div>
        ${bullets(s.points)}</div>`).join('');
    $('sk-moat-src-card').hidden = !src.length;

    const w = d.watch || [];
    $('sk-moat-risks').innerHTML = w.map(t => `<div class="sk-mr">${ICON('<circle cx="11" cy="11" r="8"/><path d="M11 7v4.5l3 2"/>')}<span><b>${esc(t.lead)}.</b> ${esc(t.text)}</span></div>`).join('');
    $('sk-moat-risk-card').hidden = !w.length;

    $('sk-moat-ct').textContent = d.measure;
    $('sk-moat-cs').textContent = d.financial ? `Profit earned each year on shareholders’ money, against the typical company in ${d.compare || 'its industry'}`
      : `Profit earned each year on the money put into the business, against the typical company in ${d.compare || 'its industry'}`;
    $('sk-moat-ret-card').hidden = !(d.series || []).some(r => r.ret != null);
    renderMoatChart(d);
    lockNote($('sk-moat-chart'), 'sk-moat-lock', 'full_history', d.history && d.history.hidden > 0
      ? { title: `Showing the last ${d.history.years} years`, body: 'The full record is part of Keyn Unlocked.' } : null);

    const peers = d.peers || [];
    $('sk-moat-peer-note').textContent = d.industry ? `Closest in size, ${d.industry}` : '';
    $('sk-moat-peers').innerHTML = peers.map((p, i) => `<a class="sk-mp${p.self ? ' self' : ''}" href="stock.html?s=${encodeURIComponent(p.symbol)}#moat">
        <span class="sk-mp-r">${i + 1}</span>
        <span class="sk-mp-n"><b>${esc(p.symbol)}</b><em>${esc(shortName((p.name || '').replace(/\s*\(.*$/, '').replace(/\s+American Depositary.*$/i, '').replace(/\s+-\s+Class .*$/i, '')))}</em></span>
        <span class="sk-mp-bar"><i style="width:${p.score * 10}%"></i></span>
        <span class="sk-mp-s">${p.score.toFixed(1)}</span>
        <span class="sk-mp-l">${esc(p.level)}</span></a>`).join('');
    $('sk-moat-peer-card').hidden = peers.length < 2;

    const pr = d.proof;
    if (pr && pr.levels) {
      const mx = Math.max(...pr.levels.map(l => l.fut_ret), 0.01);
      $('sk-moat-proof').innerHTML = `<p class="sk-mq-t">Typical ${esc(pr.measure.toLowerCase())} over the next 5 years, for companies we would have rated at each level in ${pr.period}</p>
        ${pr.levels.map(l => `<div class="sk-mq-r${l.level === d.level ? ' me' : ''}"><span class="sk-mq-l">${esc(l.level)}</span>
          <span class="sk-mq-b"><i style="width:${Math.max(1, l.fut_ret / mx * 100)}%"></i></span>
          <span class="sk-mq-v">${(l.fut_ret * 100).toFixed(0)}%</span>
          <span class="sk-mq-n">10%+ in ${Math.round(l.above * 100)}% of years</span></div>`).join('')}
        <p class="sk-mq-f">${esc(pr.note)}</p>`;
      $('sk-moat-proof-card').hidden = false;
    }
  }

  // SEC industry names, tidied (matches the server's list titles)
  function niceIndustry(s) {
    return (s || '').replace(/\s*\([^)]*\)/g, '').split(';')[0].replace(', NEC', '').trim();
  }

  // ── Overview: peers + related ─────────────────────────────────────────────
  function peerChip(sym, pct, title) {
    return `<button type="button" class="sk-chip-btn" data-ticker="${esc(sym)}"${title ? ` title="${esc(title)}"` : ''}><b>${esc(sym)}</b>${pct != null ? ` <span class="${dirCls(pct)}">${signed(pct, v => v.toFixed(2) + '%')}</span>` : ''}</button>`;
  }

  async function renderPeers() {
    const peers = (stock && stock.peers) || [];
    if (!peers.length) return;
    const paint = () => { $('sk-peers').innerHTML = peers.map(r => peerChip(r.symbol, r.change_pct, shortName(r.name))).join(''); };
    paint();   // stored % first, then live quotes
    $('sk-peers-card').querySelector('.sk-card-title').textContent = 'Similar Companies';
    $('sk-peers-card').hidden = false;
    try {
      const q = await getJSON(`/api/quotes?symbols=${peers.map(r => encodeURIComponent(r.symbol)).join(',')}`);
      peers.forEach(r => { const x = q[r.symbol]; if (x && x.changePct != null) r.change_pct = x.changePct; });
      paint();
    } catch (e) { /* keep stored % */ }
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
      return peerChip(s, (quotes[s] || {}).changePct);
    }).join('');
    $('sk-related-wrap').hidden = false;
    if ($('sk-peers-card').hidden && !(stock && stock.peers && stock.peers.length)) {   // no DB peers (ETF, index): chips only
      $('sk-peers').innerHTML = '';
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
        <div class="sk-news-meta">${esc(n.publisher || '')}${n.time ? '<span class="sk-sep"></span>' + ago(n.time) : ''}</div>
      </div></a>`;
  }
  function renderNews() {
    const items = newsItems || [];
    const card = $('sk-news-list').closest('.sk-card');
    if (!items.length) { card.hidden = true; return; }
    $('sk-news-list').innerHTML = items.map(newsItem).join('');
    card.hidden = false;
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
        e.next_is_estimate ? 'Estimated date' : 'Confirmed', e.next_quarter ? `for ${qLabelCal(e.next_quarter)}` : ''].filter(Boolean).join(', ');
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

  function drawEpsChart(wrapId = 'sk-eps-wrap', cvId = 'sk-eps-chart') {
    const wrap = $(wrapId), cv = $(cvId);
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
    ctx.font = '11px Inter, sans-serif';
    ctx.textBaseline = 'middle';
    for (const v of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = v === 0 ? 'rgba(16,24,40,0.15)' : 'rgba(16,24,40,0.05)';
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = 'rgba(16,24,40,0.35)';
      ctx.textAlign = 'right'; ctx.fillText(epsFmt(v), PADL - 10, y(v));
    }
    ctx.textAlign = 'center';
    pts.forEach((p, i) => {
      const xx = x(i);
      ctx.fillStyle = p.next ? 'rgba(122,47,230,0.9)' : 'rgba(16,24,40,0.45)';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(p.lbl, xx, H - 22);
      if (p.next) { ctx.fillStyle = 'rgba(16,24,40,0.3)'; ctx.fillText('Upcoming', xx, H - 6); }
      if (p.est != null) {
        ctx.strokeStyle = p.next ? '#7a2fe6' : 'rgba(16,24,40,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(xx, y(p.est), 9, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (p.act != null) {
        const beat = p.est == null || p.act >= p.est;
        ctx.fillStyle = beat ? '#0a9f3c' : '#d92d20';
        ctx.beginPath(); ctx.arc(xx, y(p.act), 7, 0, Math.PI * 2); ctx.fill();
        const top = Math.min(y(p.act), p.est != null ? y(p.est) : Infinity) - 16;
        ctx.font = '600 12px Inter, sans-serif';
        ctx.fillStyle = 'rgba(16,24,40,0.9)';
        ctx.fillText(epsFmt(p.act), xx, top);
        ctx.font = '11px Inter, sans-serif';
      } else if (p.est != null) {
        ctx.font = '600 12px Inter, sans-serif';
        ctx.fillStyle = '#7a2fe6';
        ctx.fillText(epsFmt(p.est), xx, y(p.est) - 16);
        ctx.font = '11px Inter, sans-serif';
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
    const series = [['revenue', '#2f6bdc'], ['net_income', '#0a9f3c'], ['free_cash_flow', '#c78a00']];
    const vals = finRows.flatMap(r => series.map(([k]) => r[k])).filter(v => v != null);
    if (!vals.length) return;
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    if (hi === lo) hi = lo + 1;
    const PADL = 64, PADR = 8, PADT = 12, PADB = 28;
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    ctx.font = '11px Inter, sans-serif';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    for (const v of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = v === 0 ? 'rgba(16,24,40,0.18)' : 'rgba(16,24,40,0.05)';
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = 'rgba(16,24,40,0.35)';
      ctx.fillText(big(v).replace('.00', ''), PADL - 8, y(v));
    }
    const group = (W - PADL - PADR) / finRows.length;
    const bw = Math.min(26, group * 0.7 / series.length);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    finRows.forEach((r, i) => {
      const gx = PADL + group * i + group / 2;
      if (hoverIdx === i) { ctx.fillStyle = 'rgba(16,24,40,0.04)'; ctx.fillRect(PADL + group * i, PADT, group, H - PADT - PADB); }
      series.forEach(([k, col], j) => {
        const v = r[k];
        if (v == null) return;
        const x0 = gx + (j - series.length / 2) * bw;
        const y0 = y(Math.max(v, 0)), y1 = y(Math.min(v, 0));
        ctx.fillStyle = v < 0 ? '#d92d20' : col;
        ctx.globalAlpha = hoverIdx == null || hoverIdx === i ? 0.9 : 0.45;
        roundRect(ctx, x0 + 1, y0, bw - 2, Math.max(1, y1 - y0), 3); ctx.fill();
        ctx.globalAlpha = 1;
      });
      ctx.fillStyle = 'rgba(16,24,40,0.4)';
      ctx.fillText(r._lbl, gx, H - 8);
    });
    ctx.textAlign = 'left';
    finGeom = { PADL, group, W };
    const tipEl = $('sk-fin-tip');
    if (hoverIdx != null && finRows[hoverIdx]) {
      const r = finRows[hoverIdx];
      tipEl.innerHTML = `<b>${esc(r._lbl)}</b><div class="sk-tip-sub">Revenue ${big(r.revenue)}<br>Net income <span class="${dirCls(r.net_income)}">${big(r.net_income)}</span>${r.free_cash_flow != null ? `<br>FCF ${big(r.free_cash_flow)}` : ''}${r.revenue && r.net_income != null ? `<br>Margin ${(r.net_income / r.revenue * 100).toFixed(1)}%` : ''}</div>`;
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
    $('sk-inst-note').textContent = `As of ${qLabel(d.period)}` + (d.prev_period ? `, changes vs ${qLabel(d.prev_period)}` : '');

    const iwrap = $('sk-inst-table').parentNode;
    if (!d.top) {   // free plan: the summary only; the holder table stays on the server
      $('sk-inst-table').innerHTML = '';
      iwrap.hidden = true;
      lockNote(iwrap, 'sk-inst-lock', 'ownership_full', { title: 'See every holder and how they changed',
        body: 'The full 13F holder table, holdings quarter by quarter and filters are part of Keyn Unlocked.' });
      $('sk-inst-card').hidden = false;
      return;
    }
    iwrap.hidden = false;
    lockNote(iwrap, 'sk-inst-lock', 'ownership_full', null);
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
        <div class="sk-an-meta">${mean.toFixed(2)} on a 1–5 scale${nAnalysts ? `, ${nAnalysts} analyst${nAnalysts === 1 ? '' : 's'}` : ''}</div>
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
        <div class="sk-an-meta">${up != null ? `<span class="${dirCls(up)}">${signed(up, v => v.toFixed(1) + '%')}</span> ${up >= 0 ? 'upside' : 'downside'} from ${money(price)}` : ''}${nTargets ? `, ${nTargets} target${nTargets === 1 ? '' : 's'}` : ''}</div>`;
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
      // foreign companies report in their own currency, so analysts estimate sales in it too
      const cur = (stock.quote && stock.quote.fin_currency) || 'USD', rev = v => cur === 'USD' || v == null ? big(v) : `${big(v, false)} ${cur}`;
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
    $('sk-an-note').textContent = nm.join('. ');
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
    const card = $('sk-ins-card'), sm = stock.insider_summary;
    if (!stock.fundamentals && !list.length && !(sm && sm.trades)) return;  // not an SEC filer we track
    card.hidden = false;
    const iwrap = $('sk-ins-table').parentNode;
    if (stock.ownership_locked) {   // free plan: totals from the server; the trade list stays there
      const net = (b, s2) => b - s2;
      $('sk-ins-summary').innerHTML = sm && sm.trades ? [
        ['Open-market buys (90d)', big(sm.buys_90), sm.buys_90 ? 'sk-up' : ''],
        ['Open-market sales (90d)', big(sm.sells_90), sm.sells_90 ? 'sk-dn' : ''],
        ['Net (90d)', big(net(sm.buys_90, sm.sells_90)), dirCls(net(sm.buys_90, sm.sells_90))],
        ['Net (12 months)', big(net(sm.buys_365, sm.sells_365)), dirCls(net(sm.buys_365, sm.sells_365))],
        ['Buyers / sellers (12 months)', `<span class="sk-up">${num(sm.buyers_365, 0)}</span> / <span class="sk-dn">${num(sm.sellers_365, 0)}</span>`, ''],
      ].map(([l, v, c]) => `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${String(v).replace(/\$0\.00$/, '$0')}</div></div>`).join('') : '';
      $('sk-ins-note').textContent = sm && sm.trades ? `${num(sm.trades, 0)} transaction${sm.trades === 1 ? '' : 's'} since ${date(sm.first_trade)}` : '';
      $('sk-ins-table').innerHTML = '';
      iwrap.hidden = true;
      lockNote(iwrap, 'sk-ins-lock', 'ownership_full', { title: 'See every insider trade',
        body: 'The full Form 4 table, monthly buying and selling, and filters by role and trade type are part of Keyn Unlocked.' });
      return;
    }
    iwrap.hidden = false;
    lockNote(iwrap, 'sk-ins-lock', 'ownership_full', null);
    if (!list.length) {
      $('sk-ins-summary').innerHTML = '';
      $('sk-ins-table').innerHTML = `<tbody><tr><td class="sk-empty">No insider transactions filed in the period we have collected.</td></tr></tbody>`;
      return;
    }
    const cutoff = Date.now() - 90 * 86400000;
    const recent = list.filter(t => t.trade_date && new Date(t.trade_date + 'T12:00:00') >= cutoff);
    const sum = code => recent.filter(t => t.code === code).reduce((a, t) => a + (t.value || 0), 0);
    const buys = sm ? sm.buys_90 : sum('P'), sells = sm ? sm.sells_90 : sum('S');   // the server's totals when it sent them
    $('sk-ins-summary').innerHTML = [
      ['Open-market buys (90d)', big(buys), buys ? 'sk-up' : ''],
      ['Open-market sales (90d)', big(sells), sells ? 'sk-dn' : ''],
      ['Net', big(buys - sells), dirCls(buys - sells)],
    ].map(([l, v, c]) => `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${v.replace(/\$0\.00$/, '$0')}</div></div>`).join('');
    const first = list[list.length - 1];
    $('sk-ins-note').textContent = `${list.length}${list.length === 100 ? '+' : ''} transaction${list.length === 1 ? '' : 's'} since ${date(first.trade_date || first.filed_date)}`;

    let html = `<thead><tr><th>Date</th><th>Insider</th><th>Role</th><th>Transaction</th><th>Shares</th><th>Price</th><th>Value</th><th>Owned After</th></tr></thead><tbody>`;
    html += list.slice(0, 50).map(t => {
      const [label, cls] = CODES[t.code] || [t.code || '–', ''];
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

  // ══ Overview sections below About ═════════════════════════════════════════
  const C = { blue: '#2f6bdc', green: '#0a9f3c', red: '#d92d20', yellow: '#c78a00', grey: '#86868b', dim: '#a3a3ad' };
  const grid = 'rgba(16,24,40,0.06)';
  const axisTxt = 'rgba(16,24,40,0.4)';
  function shortMoney(v) {
    if (v == null || !isFinite(v)) return NA;
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    const f = (x, u) => s + '$' + (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.0+$/, '') + u;
    return a >= 1e12 ? f(a / 1e12, 'T') : a >= 1e9 ? f(a / 1e9, 'B') : a >= 1e6 ? f(a / 1e6, 'M') : a >= 1e3 ? f(a / 1e3, 'K') : s + '$' + a.toFixed(0);
  }
  function canvasIn(wrap) {
    const cv = wrap.querySelector('canvas');
    const W = wrap.clientWidth, H = wrap.clientHeight, DPR = window.devicePixelRatio || 1;
    cv.width = W * DPR; cv.height = H * DPR;
    const ctx = cv.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.font = '11px Inter, sans-serif';
    return { ctx, W, H };
  }
  function showMiniTip(wrap, html, x) {
    const t = wrap.querySelector('.sk-mini-tip');
    if (!t) return;
    if (html == null) { t.hidden = true; return; }
    t.innerHTML = html; t.hidden = false;
    const w = t.offsetWidth;
    t.style.left = Math.min(Math.max(x - w / 2, 0), wrap.clientWidth - w) + 'px';
  }
  // hover → index for charts drawn as evenly spaced groups
  const hoverIdx = {};
  function bindHover(wrap, redraw) {
    if (wrap.dataset.bound) return;
    wrap.dataset.bound = '1';
    const cv = wrap.querySelector('canvas');
    cv.addEventListener('mousemove', e => {
      const g = wrap._geom;
      if (!g) return;
      const x = e.clientX - cv.getBoundingClientRect().left;
      const i = Math.floor((x - g.x0) / g.step);
      const idx = i >= 0 && i < g.n ? i : null;
      if (idx !== hoverIdx[wrap.id]) { hoverIdx[wrap.id] = idx; redraw(); }
    });
    cv.addEventListener('mouseleave', () => { hoverIdx[wrap.id] = null; redraw(); });
  }

  // ── Analyst insights ──────────────────────────────────────────────────────
  let fcHist = null;     // weekly closes, past year
  function renderAnalystInsights() {
    const a = stock && stock.analysts, c = a && a.consensus;
    if (!c || !(c.analysts || c.target_mean)) return;
    const buy = (c.strong_buy || 0) + (c.buy || 0), hold = c.hold || 0, sell = (c.sell || 0) + (c.strong_sell || 0);
    const total = buy + hold + sell;
    if (!total && !c.target_mean) return;   // nothing beyond the Analyst Ratings card
    let mean = c.rating_mean;
    if (mean == null && total) mean = ((c.strong_buy || 0) + 2 * (c.buy || 0) + 3 * hold + 4 * (c.sell || 0) + 5 * (c.strong_sell || 0)) / total;
    const lbl = ratingLabel(mean);
    // donut
    if (total) {
      const R = 60, CIRC = 2 * Math.PI * R;
      let off = 0;
      const seg = (n, col) => {
        if (!n) return '';
        const len = n / total * CIRC, gap = total > n ? 2 : 0;
        const s = `<circle r="${R}" cx="80" cy="80" fill="none" stroke="${col}" stroke-width="16"
          stroke-dasharray="${Math.max(0, len - gap)} ${CIRC}" stroke-dashoffset="${-off}" transform="rotate(-90 80 80)"/>`;
        off += len;
        return s;
      };
      $('sk-ai-donut').innerHTML = `<svg viewBox="0 0 160 160" role="img" aria-label="${buy} buy, ${hold} hold, ${sell} sell">
        ${seg(buy, C.green)}${seg(hold, C.grey)}${seg(sell, C.red)}</svg>
        <div class="sk-donut-mid">${lbl ? `<b class="sk-r-${lbl[1]}">${lbl[0]}</b>` : `<b>${total}</b><span>Ratings</span>`}</div>`;
      $('sk-ai-legend').innerHTML = [[buy, 'Buy', C.green], [hold, 'Hold', C.grey], [sell, 'Sell', C.red]]
        .map(([n, l, col]) => `<span><i style="background:${col}"></i>${n} ${l}</span>`).join('');
      $('sk-ai-note').textContent = `Based on ${total} Wall Street analysts${a.as_of ? `, as of ${date(a.as_of)}` : ''}.`;
    }
    renderTarget();
    $('sk-ai-sec').hidden = false;
    if (!fcHist) loadForecastHistory();
  }

  function renderTarget() {
    const c = stock.analysts.consensus;
    const price = (live && live.price) ?? (stock.quote && stock.quote.price);
    const t = c.target_mean;
    if (!t) { $('sk-ai-target').innerHTML = ''; $('sk-ai-text').textContent = 'No price targets published.'; $('sk-fc-wrap').hidden = true; return; }
    const up = price ? (t / price - 1) * 100 : null;
    $('sk-ai-target').innerHTML = `<span class="sk-ai-tlbl">12-month price target</span>
      <span class="sk-ai-tval">${money(t)}</span>
      ${up != null ? `<span class="sk-ai-up">${up >= 0 ? '▲' : '▼'} ${Math.abs(up).toFixed(1)}% ${up >= 0 ? 'upside' : 'downside'}</span>` : ''}`;
    $('sk-ai-text').innerHTML = `The average of ${c.analysts ? c.analysts + ' analysts’' : 'Wall Street'} 12-month price targets is <b>${money(t)}</b>`
      + (c.target_high != null ? `, with a high of <b>${money(c.target_high)}</b> and a low of <b>${money(c.target_low)}</b>` : '')
      + (price ? `. That's a ${up >= 0 ? '+' : ''}${up.toFixed(1)}% move from the last price of <b>${money(price)}</b>.` : '.');
    // slider meter: low ── now ── avg ── high
    const lo = c.target_low, hi = c.target_high;
    if (lo != null && hi != null && hi > lo) {
      const L = Math.min(lo, price || lo), H = Math.max(hi, price || hi);
      const pos = v => ((v - L) / (H - L) * 100).toFixed(2) + '%';
      // price outside every analyst target: the stretch between it and the nearest target is dashed
      const outside = price && (price < lo || price > hi);
      const edge = v => { const f = (v - L) / (H - L); return f < 0.15 ? ' sk-pin-l' : f > 0.85 ? ' sk-pin-r' : ''; };
      $('sk-ai-meter').innerHTML = `
        <div class="sk-meter-track${outside ? ' sk-meter-out' : ''}"><div class="sk-meter-band" style="left:${pos(lo)};right:calc(100% - ${pos(hi)})"></div>
          ${outside ? `<div class="sk-meter-gap" style="left:${pos(Math.min(price, hi))};right:calc(100% - ${pos(Math.max(price, lo))})"></div>` : ''}
          ${price ? `<div class="sk-meter-pin sk-pin-now${edge(price)}" style="left:${pos(price)}"><span>Now ${money(price)}</span></div>` : ''}
          <div class="sk-meter-pin sk-pin-avg${edge(t)}" style="left:${pos(t)}"><span>Avg ${money(t)}</span></div>
        </div>
        <div class="sk-meter-ends"><div><span>Low</span><b>${money(lo)}</b></div>
          <div class="sk-meter-mid"><span>Median</span><b>${money(c.target_median)}</b></div>
          <div><span>High</span><b>${money(hi)}</b></div></div>`;
    }
  }

  async function loadForecastHistory() {
    try {
      const r = (await getJSON(`/api/chart?symbol=${encodeURIComponent(SYM)}&interval=1wk&range=1y`))?.chart?.result?.[0];
      const close = r?.indicators?.quote?.[0]?.close || [];
      fcHist = (r?.timestamp || []).map((t, i) => ({ t, p: close[i] })).filter(x => x.p != null);
    } catch (e) { fcHist = []; }
    drawForecast();
  }

  if (window.ResizeObserver) new ResizeObserver(() => drawForecast()).observe($('sk-fc-wrap'));
  function drawForecast() {
    const wrap = $('sk-fc-wrap');
    const c = stock && stock.analysts && stock.analysts.consensus;
    if (!wrap.offsetParent || !c || !c.target_mean || !fcHist) return;
    const { ctx, W, H } = canvasIn(wrap);
    const pts = fcHist.slice();
    const price = (live && live.price) ?? (pts.length ? pts[pts.length - 1].p : null);
    if (price != null && pts.length) pts[pts.length - 1] = Object.assign({}, pts[pts.length - 1], { p: price });
    if (!pts.length) return;
    const LABW = 96, PADT = 28, PADB = 24, PADL = 48;
    const split = PADL + (W - PADL - LABW) * 0.55, right = W - LABW;
    const tg = [[c.target_high, 'rgba(16,24,40,0.85)', 'High'], [c.target_mean, '#111827', 'Average'], [c.target_low, 'rgba(16,24,40,0.55)', 'Low']].filter(x => x[0] != null);
    const vals = pts.map(p => p.p).concat(tg.map(x => x[0]));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    // grid + axis
    ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    for (const v of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = grid; ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(right, y(v)); ctx.stroke();
      ctx.fillStyle = axisTxt; ctx.fillText('$' + fmtAxis(v).replace(/\.00$/, ''), PADL - 8, y(v));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(16,24,40,0.75)'; ctx.font = '600 12px Inter, sans-serif';
    const narrow = split - PADL < 200;
    if (narrow) ctx.font = '600 10px Inter, sans-serif';
    ctx.fillText(narrow ? 'Past year' : 'Past 12 months', (PADL + split) / 2, 16);
    ctx.fillText(narrow ? 'Forecast' : '12-month forecast', (split + right) / 2, 16);
    ctx.font = '11px Inter, sans-serif';
    ctx.strokeStyle = 'rgba(134,134,139,0.5)'; ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.moveTo(split, PADT - 4); ctx.lineTo(split, H - PADB); ctx.stroke(); ctx.setLineDash([]);
    // month labels on the past side
    const xs = pts.map((p, i) => PADL + i / (pts.length - 1 || 1) * (split - PADL));
    ctx.fillStyle = axisTxt;
    const nl = narrow ? 1 : 3;
    for (let j = 0; j <= nl; j++) {
      const i = Math.round(j * (pts.length - 1) / nl);
      ctx.fillText(new Date(pts[i].t * 1000).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), Math.min(Math.max(xs[i], PADL + 20), split - 20), H - 6);
    }
    ctx.fillText(new Date(Date.now() + 365 * 86400000).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), right - 20, H - 6);
    // projections
    const x0 = xs[xs.length - 1], y0 = y(pts[pts.length - 1].p);
    ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
    for (const [v, col] of tg) { ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(right, y(v)); ctx.stroke(); }
    ctx.setLineDash([]);
    // history line
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.beginPath(); smoothPath(ctx, xs, pts.map(p => y(p.p))); ctx.stroke();
    ctx.fillStyle = '#111827'; ctx.beginPath(); ctx.arc(x0, y0, 4, 0, Math.PI * 2); ctx.fill();
    // right-side labels (nudged apart so they never overlap)
    const ys = tg.map(([v]) => y(v));
    for (let i = 1; i < ys.length; i++) if (ys[i] - ys[i - 1] < 36) ys[i] = ys[i - 1] + 36;
    tg.forEach(([v, col, l], i) => {
      const yy = Math.min(Math.max(ys[i], 18), H - 18);
      ctx.fillStyle = 'rgba(16,24,40,0.04)'; roundRect(ctx, right + 8, yy - 17, LABW - 10, 34, 6); ctx.fill();
      ctx.strokeStyle = 'rgba(16,24,40,0.3)'; ctx.lineWidth = 1; roundRect(ctx, right + 8, yy - 17, LABW - 10, 34, 6); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = col; ctx.font = '10px Inter, sans-serif'; ctx.fillText(l, right + 8 + (LABW - 10) / 2, yy - 7);
      ctx.font = '600 12px Inter, sans-serif'; ctx.fillText(money(v), right + 8 + (LABW - 10) / 2, yy + 8);
      ctx.font = '11px Inter, sans-serif';
    });
    // hover on the history
    wrap._geom = { x0: PADL - (split - PADL) / (pts.length - 1) / 2, step: (split - PADL) / (pts.length - 1 || 1), n: pts.length };
    bindHover(wrap, drawForecast);
    const hi_ = hoverIdx[wrap.id];
    if (hi_ != null) {
      ctx.strokeStyle = 'rgba(134,134,139,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(xs[hi_], PADT); ctx.lineTo(xs[hi_], H - PADB); ctx.stroke();
      ctx.fillStyle = '#111827'; ctx.beginPath(); ctx.arc(xs[hi_], y(pts[hi_].p), 4, 0, Math.PI * 2); ctx.fill();
      showMiniTip(wrap, `<b>${money(pts[hi_].p)}</b> <span>${date(new Date(pts[hi_].t * 1000).toISOString())}</span>`, xs[hi_]);
    } else showMiniTip(wrap, null);
  }

  // ── Earnings (overview) ───────────────────────────────────────────────────
  // ── Financials (overview) ─────────────────────────────────────────────────
  let ofPeriod = 'Q';
  function ofRows() {
    const all = (stock && stock.financials) || [];
    return all.filter(r => r.period_type === ofPeriod && r.revenue != null).slice(0, ofPeriod === 'A' ? 5 : 8).reverse()
      .map(r => Object.assign({}, r, {
        // label by period end: fiscal_year can be off for odd fiscal calendars
        _lbl: ofPeriod === 'A' ? 'FY' + r.period_end.slice(2, 4)
          : date(r.period_end, { month: 'short', year: '2-digit' }).replace(' ', " '"),
      }));
  }

  function renderOvFinancials() {
    if (!stock) return;
    const has = !stock.is_etf && ofRows().length >= 2;
    $('sk-of-body').hidden = !has;
    $('sk-of-tabs').hidden = !has;
    $('sk-ov-fin').hidden = !has;
    $('sk-fin-tabs').hidden = has;   // one Quarterly/Annual switch at the top of the tab
    drawOvFin();
  }

  function drawOvFin() {
    if ($('sk-of-body').hidden || !$('sk-of-perf').offsetParent) return;
    const rows = ofRows();
    if (rows.length < 2) return;
    drawRevProfit($('sk-of-perf'), rows);
    drawWaterfall($('sk-of-wf'), rows[rows.length - 1]);
    drawGroupedBars($('sk-of-debt'), rows, [['total_debt', C.red, 'Debt'], ['free_cash_flow', C.green, 'Free cash flow'], ['cash', C.blue, 'Cash']], {});
    renderPeerMargins();
  }

  // Revenue bars with the profit kept drawn inside each one (one $ axis), YoY growth on top
  function drawRevProfit(wrap, rows) {
    const { ctx, W, H } = canvasIn(wrap);
    const PADL = 12, PADR = 58, PADT = 22, PADB = 26;
    const vals = rows.flatMap(r => [r.revenue, r.net_income]).filter(v => v != null);
    if (!vals.length) return;
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    hi += (hi - lo) * 0.06; if (lo < 0) lo -= (hi - lo) * 0.06;
    const ticks = niceTicks(lo, hi, 4);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    const n = rows.length, step = (W - PADL - PADR) / n, bw = Math.min(44, step * 0.62);
    const hv = hoverIdx[wrap.id];
    const lag = ofPeriod === 'A' ? 1 : 4;   // quarterly growth vs the same quarter last year
    const growth = rows.map((r, i) => {
      const p = rows[i - lag];
      return p && p.revenue > 0 && r.revenue != null ? (r.revenue / p.revenue - 1) * 100 : null;
    });
    ctx.textBaseline = 'middle'; ctx.font = '11px Inter, sans-serif';
    for (const v of ticks) {
      ctx.strokeStyle = v === 0 ? 'rgba(16,24,40,0.18)' : grid;
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = axisTxt; ctx.textAlign = 'left'; ctx.fillText(shortMoney(v), W - PADR + 8, y(v));
    }
    rows.forEach((r, i) => {
      const cx = PADL + step * (i + 0.5), x = cx - bw / 2;
      ctx.globalAlpha = hv == null || hv === i ? 1 : 0.45;
      if (r.revenue != null) {
        ctx.fillStyle = 'rgba(47,107,220,0.35)';
        ctx.fillRect(x, y(Math.max(r.revenue, 0)), bw, Math.max(1, y(0) - y(Math.max(r.revenue, 0))));
      }
      if (r.net_income != null) {
        const ni = r.net_income, top = y(Math.max(ni, 0)), bot = y(Math.min(ni, 0));
        ctx.fillStyle = ni >= 0 ? C.green : C.red;
        ctx.fillRect(x + 4, top, bw - 8, Math.max(1, bot - top));
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      if (growth[i] != null && step > 34) {
        ctx.font = '600 10px Inter, sans-serif'; ctx.fillStyle = 'rgba(16,24,40,0.85)';
        ctx.fillText((growth[i] >= 0 ? '+' : '') + growth[i].toFixed(0) + '%', cx, y(Math.max(r.revenue || 0, 0)) - 6);
        ctx.font = '11px Inter, sans-serif';
      }
      ctx.fillStyle = axisTxt; ctx.fillText(r._lbl, cx, H - 6);
    });
    wrap._geom = { x0: PADL, step, n };
    bindHover(wrap, drawOvFin);
    if (hv != null) {
      const r = rows[hv], kept = r.revenue && r.net_income != null ? r.net_income / r.revenue * 100 : null;
      showMiniTip(wrap, `<div class="sk-mt-h">${esc(r._lbl)}</div>
        <div><i style="background:rgba(47,107,220,0.6)"></i>Revenue <b>${shortMoney(r.revenue)}</b>${growth[hv] != null ? ` (${growth[hv] >= 0 ? '+' : ''}${growth[hv].toFixed(1)}% YoY)` : ''}</div>
        <div><i style="background:${r.net_income >= 0 ? C.green : C.red}"></i>Net income <b>${shortMoney(r.net_income)}</b></div>`
        + (kept != null ? `<div>${kept >= 0 ? 'Keeps' : 'Loses'} <b>${Math.abs(kept).toFixed(1)}¢</b> per $1 of sales</div>` : ''),
      PADL + step * (hv + 0.5));
    } else showMiniTip(wrap, null);
  }

  // Company vs industry median margins (TTM), with the change from the prior fiscal year
  function renderPeerMargins() {
    const f = (stock && stock.fundamentals) || {}, pm = stock && stock.peer_margins;
    const ann = ((stock && stock.financials) || []).filter(r => r.period_type === 'A' && r.revenue > 0);
    const m = (r, k) => r && r[k] != null ? r[k] / r.revenue : null;
    const items = [
      ['Gross margin', f.gross_margin, pm && pm.gross_margin, 'gross_profit'],
      ['Operating margin', f.operating_margin, pm && pm.operating_margin, 'operating_income'],
      ['Net margin', f.net_margin, pm && pm.net_margin, 'net_income'],
    ].filter(x => x[1] != null);
    if (!items.length) { $('sk-of-marg').closest('.sk-of-cell').hidden = true; return; }
    const all = items.flatMap(x => [x[1], x[2]]).filter(v => v != null);
    const lo = Math.min(0, ...all), hi = Math.max(0.01, ...all), span = hi - lo;
    const zero = -lo / span * 100;
    const bar = (v, cls) => {
      if (v == null) return `<div class="sk-pm-row"><div class="sk-pm-track"></div><span class="sk-pm-v sk-na">–</span></div>`;
      const w = Math.abs(v) / span * 100, left = v >= 0 ? zero : zero - w;
      return `<div class="sk-pm-row"><div class="sk-pm-track">${lo < 0 ? `<i class="sk-pm-zero" style="left:${zero}%"></i>` : ''}<div class="sk-pm-bar ${cls}${v < 0 ? ' neg' : ''}" style="left:${left}%;width:${Math.max(w, 0.6)}%"></div></div><span class="sk-pm-v">${(v * 100).toFixed(1)}%</span></div>`;
    };
    $('sk-of-marg').innerHTML = items.map(([l, v, ind, k]) => {
      const d = ann.length >= 2 && m(ann[0], k) != null && m(ann[1], k) != null ? (m(ann[0], k) - m(ann[1], k)) * 100 : null;
      const chg = d != null && Math.abs(d) >= 0.5 ? `<span class="sk-pm-chg ${d > 0 ? 'sk-up' : 'sk-dn'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)} pts vs last year</span>` : '';
      return `<div class="sk-pm-item"><div class="sk-pm-lbl">${l}${chg}</div>${bar(v, 'self')}${bar(ind, 'ind')}</div>`;
    }).join('');
    $('sk-pm-legend').innerHTML = `<span><i class="sk-dot" style="background:var(--accent)"></i>${esc(SYM)}</span>`
      + (pm ? `<span><i class="sk-dot" style="background:#a3a3ad"></i>Median of ${pm.count} ${esc(pm.group)} ${pm.kind === 'sector' ? 'sector ' : ''}companies</span>` : '')
      + '<span>Last 12 months</span>';
  }

  function drawGroupedBars(wrap, rows, series, opt) {
    const { ctx, W, H } = canvasIn(wrap);
    const PADL = opt.line ? 44 : 12, PADR = 58, PADT = 12, PADB = 26;
    const vals = rows.flatMap(r => series.map(s => r[s[0]])).filter(v => v != null);
    if (!vals.length) return;
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    if (hi === lo) hi = lo + 1;
    hi += (hi - lo) * 0.08; if (lo < 0) lo -= (hi - lo) * 0.08;
    const ticks = niceTicks(lo, hi, 4);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    const n = rows.length, step = (W - PADL - PADR) / n;
    const hv = hoverIdx[wrap.id];
    ctx.textBaseline = 'middle';
    for (const v of ticks) {
      ctx.strokeStyle = v === 0 ? 'rgba(16,24,40,0.18)' : grid;
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = axisTxt; ctx.textAlign = 'left'; ctx.fillText(shortMoney(v), W - PADR + 8, y(v));
    }
    if (hv != null) { ctx.fillStyle = 'rgba(16,24,40,0.04)'; ctx.fillRect(PADL + hv * step, PADT, step, H - PADT - PADB); }
    const bw = Math.min(28, step * 0.8 / series.length);
    rows.forEach((r, i) => {
      const cx = PADL + step * (i + 0.5), x0 = cx - bw * series.length / 2;
      series.forEach(([k, col], j) => {
        const v = r[k];
        if (v == null) return;
        ctx.fillStyle = col; ctx.globalAlpha = hv == null || hv === i ? 1 : 0.45;
        const top = y(Math.max(v, 0)), bot = y(Math.min(v, 0));
        ctx.fillRect(x0 + j * bw + 1, top, bw - 2, Math.max(1, bot - top));
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = axisTxt; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(r._lbl, cx, H - 6); ctx.textBaseline = 'middle';
    });
    let lineVals = null;
    if (opt.line) {
      const [, col, fn] = opt.line;
      lineVals = rows.map(fn);
      const lv = lineVals.filter(v => v != null);
      if (lv.length) {
        let a = Math.min(...lv), b = Math.max(...lv);
        if (b - a < 4) { const m = (a + b) / 2; a = m - 2; b = m + 2; }
        const pad = (b - a) * 0.15; a -= pad; b += pad;
        const yl = v => PADT + (1 - (v - a) / (b - a)) * (H - PADT - PADB);
        ctx.textAlign = 'right';
        for (const v of niceTicks(a, b, 4)) { ctx.fillStyle = 'rgba(255,209,92,0.6)'; ctx.fillText(v.toFixed(Math.abs(b - a) < 8 ? 1 : 0) + '%', PADL - 8, yl(v)); }
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath();
        let started = false;
        lineVals.forEach((v, i) => { if (v == null) return; const xx = PADL + step * (i + 0.5); started ? ctx.lineTo(xx, yl(v)) : ctx.moveTo(xx, yl(v)); started = true; });
        ctx.stroke(); ctx.lineWidth = 1;
        lineVals.forEach((v, i) => { if (v == null) return; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(PADL + step * (i + 0.5), yl(v), 3.5, 0, Math.PI * 2); ctx.fill(); });
      }
    }
    wrap._geom = { x0: PADL, step, n };
    bindHover(wrap, drawOvFin);
    if (hv != null) {
      const r = rows[hv];
      showMiniTip(wrap, `<div class="sk-mt-h">${esc(r._lbl)}</div>` + series.map(([k, col, l]) => `<div><i style="background:${col}"></i>${l} <b>${shortMoney(r[k])}</b></div>`).join('')
        + (lineVals && lineVals[hv] != null ? `<div><i style="background:${opt.line[1]}"></i>${opt.line[0]} <b>${lineVals[hv].toFixed(1)}%</b></div>` : ''),
      PADL + step * (hv + 0.5));
    } else showMiniTip(wrap, null);
  }

  function drawWaterfall(wrap, r) {
    const { ctx, W, H } = canvasIn(wrap);
    const rev = r.revenue, gp = r.gross_profit, oi = r.operating_income, ni = r.net_income;
    if (rev == null || ni == null) return;
    const steps = [['Revenue', rev, 'total', C.blue]];
    const tot = v => v >= 0 ? C.blue : C.red;     // a subtotal below zero is a loss
    if (gp != null) steps.push(['Cost of sales', -(rev - gp), 'delta'], ['Gross profit', gp, 'total', tot(gp)]);
    if (oi != null) steps.push(['Operating costs', -((gp ?? rev) - oi), 'delta'], ['Operating income', oi, 'total', tot(oi)]);
    steps.push(['Taxes & other', -((oi ?? gp ?? rev) - ni), 'delta'], ['Net income', ni, 'total', ni >= 0 ? C.green : C.red]);
    const PADL = 8, PADR = 58, PADT = 22, PADB = 38;
    // every running level must fit, not just revenue and net income
    const levels = [rev, gp, oi, ni].filter(v => v != null);
    let lo = Math.min(0, ...levels), hi = Math.max(0, ...levels);
    const pad = (hi - lo) * 0.12; hi += pad; if (lo < 0) lo -= pad;
    const ticks = niceTicks(lo, hi, 4);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    const n = steps.length, step = (W - PADL - PADR) / n, bw = Math.min(44, step * 0.6);
    const hv = hoverIdx[wrap.id];
    ctx.textBaseline = 'middle';
    for (const v of ticks) {
      ctx.strokeStyle = v === 0 ? 'rgba(16,24,40,0.18)' : grid;
      ctx.beginPath(); ctx.moveTo(PADL, y(v)); ctx.lineTo(W - PADR, y(v)); ctx.stroke();
      ctx.fillStyle = axisTxt; ctx.textAlign = 'left'; ctx.fillText(shortMoney(v), W - PADR + 8, y(v));
    }
    let level = 0;
    steps.forEach(([l, v, kind, col], i) => {
      const cx = PADL + step * (i + 0.5);
      let a, b, fill;   // l is reassigned to a short label on narrow screens
      if (kind === 'total') { a = 0; b = v; level = v; fill = col; }
      else { a = level; b = level + v; level = b; fill = v <= 0 ? C.red : C.green; }
      ctx.globalAlpha = hv == null || hv === i ? 1 : 0.45;
      ctx.fillStyle = fill;
      ctx.fillRect(cx - bw / 2, y(Math.max(a, b)), bw, Math.max(1, Math.abs(y(a) - y(b))));
      ctx.globalAlpha = 1;
      if (i < n - 1) {     // connector to the next bar
        ctx.strokeStyle = 'rgba(16,24,40,0.25)'; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(cx + bw / 2, y(level)); ctx.lineTo(cx + step - bw / 2, y(level)); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = 'rgba(16,24,40,0.85)'; ctx.font = '600 10px Inter, sans-serif';
      if (step > 46) {
        // subtotals keep their sign (−$3.6B is a loss); steps read as money added (+) or taken away (−)
        const txt = kind === 'total' ? shortMoney(v) : (v > 0 ? '+' : v < 0 ? '−' : '') + shortMoney(Math.abs(v));
        const below = kind === 'total' ? v < 0 : false;
        ctx.textBaseline = below ? 'top' : 'alphabetic';
        ctx.fillText(txt.replace(/^-/, '−'), cx, below ? y(Math.min(a, b)) + 5 : y(Math.max(a, b)) - 5);
        ctx.textBaseline = 'alphabetic';
      }
      ctx.font = '10px Inter, sans-serif'; ctx.fillStyle = axisTxt;
      const SHORT = { 'Cost of sales': 'Costs', 'Gross profit': 'Gross', 'Operating costs': 'OpEx',
        'Operating income': 'Op inc', 'Taxes & other': 'Tax', 'Net income': 'Net', Revenue: 'Rev' };
      if (step < 56) l = SHORT[l] || l;
      const words = l.split(' ');
      if (step < 90 && words.length > 1) { ctx.fillText(words[0], cx, H - 20); ctx.fillText(words.slice(1).join(' '), cx, H - 6); }
      else ctx.fillText(l, cx, H - 13);
      ctx.font = '11px Inter, sans-serif';
    });
    const cents = Math.abs(ni / rev * 100).toFixed(1);
    $('sk-of-wf-note').textContent = `${r._lbl}${ofPeriod === 'A' ? ' fiscal year' : ''}, `
      + (ni >= 0 ? `keeps ${cents}¢ of every revenue dollar as profit` : `loses ${cents}¢ for every dollar of revenue`);
    wrap._geom = { x0: PADL, step, n };
    bindHover(wrap, drawOvFin);
    if (hv != null) {
      const [l, v] = steps[hv];
      showMiniTip(wrap, `<div class="sk-mt-h">${esc(l)}</div><div><b>${shortMoney(v)}</b>, ${(Math.abs(v) / rev * 100).toFixed(1)}% of revenue</div>`, PADL + step * (hv + 0.5));
    } else showMiniTip(wrap, null);
  }

  // ── Title-row actions: Rate, Write analysis, Save to a list, Share ────────
  // KC (partials/keyn-community.js) loads after this file: use it once the page has parsed.
  const whenKC = fn => (window.KC ? fn() : document.addEventListener('DOMContentLoaded', () => window.KC && fn(), { once: true }));
  let actionsReady = false;
  function initActions() {
    if (actionsReady) return;
    actionsReady = true;
    const listBtn = $('sk-list-btn'), call = $('sk-call'), sub = $('sk-call-sub');
    const type = () => (stock && stock.is_etf ? 'etf' : 'stock');
    call.hidden = $('sk-thesis-btn').hidden = isKeyn;
    $('sk-thesis-btn').href = `thesis.html?s=${encodeURIComponent(SYM)}`;

    const paintList = () => {
      const n = window.KL ? KL.containing(SYM).length : 0;
      listBtn.classList.toggle('on', n > 0);
      listBtn.querySelector('.sk-list-lbl').textContent = n ? (n === 1 ? 'Saved' : `In ${n} lists`) : 'Add to list';
      listBtn.title = n ? 'Saved to your lists' : `Save ${SYM} to a list`;
    };
    listBtn.addEventListener('click', () => window.KL && KL.picker(listBtn, { ticker: SYM, type: type(), onChange: paintList }));
    if (window.KL) KL.onChange(paintList);
    paintList();

    $('sk-share-btn').addEventListener('click', async () => {
      const url = `${location.origin}/stock.html?s=${encodeURIComponent(SYM)}`;
      const title = `${(stock && stock.name) || SYM} (${SYM}) on Keyn`;
      if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title, url }); } catch (e) { /* closed */ } return; }
      try { await navigator.clipboard.writeText(url); if (window.KC) KC.toast('Link copied'); }
      catch (e) { prompt('Copy this link', url); }
    });

    // Buy / Hold / Sell: one click opens the rating form with that call picked.
    // Your latest call stays lit, with how it has done since, or the members' split if you have none.
    let mine = null, today = false;
    const btns = [...call.querySelectorAll('.sk-cb')];
    btns.forEach(b => {
      b.title = `Rate ${SYM} a ${b.dataset.v === 'buy' ? 'Buy' : b.dataset.v === 'hold' ? 'Hold' : 'Sell'}`;
      b.addEventListener('click', () => {
        if (today) { if (window.KC) KC.toast('You can post a new call on ' + SYM + ' tomorrow'); return; }
        whenKC(() => KC.rate(SYM, { preset: { rating: b.dataset.v }, onDone: r => { if (r) load(); } }));
      });
    });
    function paint(d) {
      mine = d && d.mine;
      today = !!mine && Date.now() - new Date(mine.createdAt) < 86400e3;
      btns.forEach(b => {
        const on = !!mine && mine.rating === b.dataset.v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      call.classList.toggle('locked', today);
      $('sk-call-k').textContent = mine ? 'Your call' : `Rate ${SYM}`;
      if (mine) {
        const o = mine.outcome;
        sub.innerHTML = o && o.excess != null && !today
          ? `<span class="${KC.tone(o.excess)}">${KC.pct(o.excess)}</span> vs S&amp;P since ${esc(KC.date(mine.createdAt))}`
          : `Rated ${esc(KC.date(mine.createdAt))}${today ? '. You can post a new call tomorrow' : ''}`;
        sub.title = 'See your call and other members\u2019 calls';
        return;
      }
      const c = d && d.counts, n = (d && d.members) || 0;
      if (!n) { sub.innerHTML = `Be the first member to rate ${esc(SYM)}`; return; }
      const w = k => (c[k] / n * 100).toFixed(1) + '%';
      sub.innerHTML = `<span class="sk-cons" aria-hidden="true"><i class="b" style="width:${w('buy')}"></i><i class="h" style="width:${w('hold')}"></i><i class="s" style="width:${w('sell')}"></i></span>`
        + `<span><b>${n}</b> member${n === 1 ? '' : 's'}: ${c.buy} Buy · ${c.hold} Hold · ${c.sell} Sell</span>`;
      sub.title = 'See every member\u2019s call';
    }
    const load = () => {
      if (isKeyn) return;
      KC.api('/api/ratings?symbol=' + encodeURIComponent(SYM) + '&limit=1').then(paint).catch(() => {});
    };
    $('sk-actions').hidden = false;
    whenKC(load);
  }
  // ── Boot (last, so every const above is initialised) ──────────────────────
  // The first round of data is in (or failed): take down the placeholders that were not filled
  function loaded() {
    $('sk-content').classList.remove('sk-loading');
    settleTabs();
  }

  function boot() {
    if (!SYM || !VALID.test(SYM)) {
      $('sk-symbol').textContent = SYM || '–';
      $('sk-name').textContent = SYM ? 'Invalid ticker' : 'Stock';
      $('sk-chart-msg').textContent = '';
      $('sk-chart-skel').hidden = true;
      $('sk-price').textContent = '–'; $('sk-delta').textContent = $('sk-sub-line').textContent = '';
      loaded();
      showNotice(SYM ? `“${esc(SYM)}” isn’t a valid ticker.` : 'Search for a stock in the bar above to open its page.');
      return;
    }
    document.title = `Keyn | ${SYM}`;
    const h1 = document.querySelector('.sk-title');
    $('sk-symbol').textContent = (CUR || '') + SYM;
    document.querySelectorAll('.sk-sym-fill').forEach(el => { el.textContent = SYM; });

    const livePromise = loadLive();
    const first = [loadStock(livePromise)];   // what the placeholders wait for
    loadChart();
    if (isKeyn) {
      $('sk-nav').classList.remove('sk-loading');   // the index page has no other tabs to hold a place for
      document.querySelector('#sk-tabs .sk-range[data-range="1D"]')?.remove();   // today's change is in the header
      document.querySelectorAll('#sk-tabs .sk-range').forEach(x => x.classList.toggle('active', x.dataset.range === range));
      first.push(loadKeyn());
      $('sk-hold-more').addEventListener('click', () => { keynAll = !keynAll; renderKeynHoldings(); });
      ['sk-hold-table', 'sk-sold-table', 'sk-bought-table'].forEach(id => $(id).addEventListener('click', e => {
        const tr = e.target.closest('tr[data-sym]');
        if (tr && !e.target.closest('a')) location.href = 'stock.html?s=' + encodeURIComponent(tr.dataset.sym);
      }));
      ['sold', 'bought'].forEach(k => $(`sk-${k}-more`).addEventListener('click', () => { tradesAll[k] = !tradesAll[k]; renderTrades(); }));
      $('sk-hold-meta').addEventListener('click', e => {
        if (e.target.closest('[data-goto="trades"]')) { e.preventDefault(); showTab('trades'); }
      });
    } else {
      first.push(loadProfile(), loadBusiness(), loadPhase(), loadMoat(), loadRatings(), loadNews(), loadScore(), loadGlance(), loadSections());
    }
    Promise.allSettled(first).then(loaded);
    setTimeout(settleTabs, 4000);   // a slow call must not hold the tab bar
    setTimeout(loaded, 20000);   // a call that hangs must not leave placeholders up for good
    setInterval(loadLive, 30000);
    setInterval(() => { if (range === '1D') loadChart(true); }, 120000);

    document.querySelectorAll('#sk-tabs .sk-range').forEach(t => t.addEventListener('click', () => selectRange(t.dataset.range)));
    if (window.KeynPages) {
      KeynPages.init({ SYM, isOther, isKeyn, money, big, num, esc, date, tipAttr, dirCls, signed, getJSON, changed: updateTabs,
        get: () => ({ stock, live, prof, biz, phase: phaseData, glance, sections, ratings, extras }) });
    }
    if (params.get('view') === 'technicals' && !location.hash) goTo('technicals', false);   // links from before Technicals was a tab
    $('sk-biz-tabs').addEventListener('click', e => {
      const t = e.target.closest('.pp-tab');
      if (!t) return;
      bizAxis = t.dataset.axis;
      renderBizMix();
    });
    document.querySelectorAll('#sk-fin-tabs .pp-tab').forEach(t => t.addEventListener('click', () => {
      document.querySelectorAll('#sk-fin-tabs .pp-tab').forEach(x => x.classList.toggle('active', x === t));
      finPeriod = t.dataset.period;
      renderFinancials();
    }));
    document.querySelectorAll('#sk-of-tabs .pp-tab').forEach(t => t.addEventListener('click', () => {
      document.querySelectorAll('#sk-of-tabs .pp-tab').forEach(x => x.classList.toggle('active', x === t));
      ofPeriod = finPeriod = t.dataset.period;
      drawOvFin();
      renderFinancials();
    }));
    document.querySelectorAll('.sk-nav-tab').forEach(b => b.addEventListener('click', () => {
      const pages = pagesOf(b.dataset.tab);
      if (!b.hidden) { hashDone = true; showTab(pages.length ? pages[0][0] : b.dataset.tab); }
    }));
    $('sk-subnav').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b) { hashDone = true; showTab(b.dataset.page); } });
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-goto]');
      if (g && goTo(g.dataset.goto)) e.preventDefault();
    });
    window.addEventListener('hashchange', () => goTo(location.hash.slice(1) || 'overview', false));

    // sticky tab bar: once the marker just above it scrolls away the bar is stuck, so turn it into the pill
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([en]) => $('sk-nav').classList.toggle('stuck', !en.isIntersecting),
        { threshold: 0, rootMargin: `-${headerH()}px 0px 0px 0px` }).observe($('sk-nav-mark'));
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
