/**
 * Search: the button in the header and what it opens (partials/keyn-partials.js calls KEYNSearch.init): the header turns
 * into the search box, with the results in a sheet below it.
 *
 * Opens on a click, Ctrl K (Cmd K on a Mac) or "/". Empty, it shows stocks for you, the markets and screens; typing finds
 * stocks and ETFs (/api/search), indexes, coins, futures, pages of the site and lists of stocks. The tabs under the
 * box narrow both to one kind. Up and down move through everything on show, Enter opens it. Beside the results is a look at
 * the one that is lit (peek): its price, the past year and links to its pages. Below 1000px there is no room for it.
 */
(function () {
  'use strict';
  const icon = window.KEYNIcon, enc = encodeURIComponent;
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const stockHref = s => 'stock.html?s=' + enc(s);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  // The button in the header; html() is also what the page shows before anything is loaded
  const html = () => `<button type="button" class="kh-search" id="kh-search" aria-haspopup="dialog" aria-keyshortcuts="${mac ? 'Meta+K' : 'Control+K'}">
    ${icon('search')}<span>Search</span><kbd>${mac ? '⌘ K' : 'Ctrl K'}</kbd></button>`;

  // The stock page notes what is opened, for "For you" here and "Recently viewed" in the header
  function rememberView() {
    if (!/\/stock(\.html)?$/.test(location.pathname)) return;
    const sym = (new URLSearchParams(location.search).get('s') || '').trim().toUpperCase();
    if (!/^[A-Z0-9^][A-Z0-9.^=\-]{0,11}$/.test(sym)) return;
    let list = [];
    try { list = JSON.parse(localStorage.getItem('keyn_recent') || '[]'); } catch (e) { list = []; }
    list = [{ s: sym, t: Date.now() }].concat((Array.isArray(list) ? list : []).filter(r => r && r.s !== sym)).slice(0, 12);
    try { localStorage.setItem('keyn_recent', JSON.stringify(list)); } catch (e) { /* full or blocked */ }
  }

  // ── What can be found ───────────────────────────────────────────────────────
  // Stocks and ETFs come from /api/search (every US listing). Indexes, coins and futures are fixed lists: ticker,
  // short label, name, other words to find it by. Each has a page and live quotes.
  const listed = (rows, f) => rows.map(([k, name, words]) => Object.assign(f(k), { name, words: words || '' }));
  const INDEXES = [
    ['^GSPC', 'SPX', 'S&P 500', 'sp500'], ['^IXIC', 'COMP', 'Nasdaq Composite'], ['^DJI', 'DJIA', 'Dow Jones Industrial Average'],
    ['^RUT', 'RUT', 'Russell 2000', 'small cap'], ['^NDX', 'NDX', 'Nasdaq-100'], ['^VIX', 'VIX', 'CBOE Volatility Index', 'fear'],
    ['^NYA', 'NYA', 'NYSE Composite'], ['^MID', 'MID', 'S&P MidCap 400'], ['^SOX', 'SOX', 'PHLX Semiconductor'],
    ['^TNX', 'TNX', '10-Year Treasury Yield', 'bond rates'], ['^GSPTSE', 'TSX', 'S&P/TSX Composite', 'canada toronto'],
    ['^FTSE', 'UKX', 'FTSE 100', 'uk london britain'], ['^STOXX50E', 'SX5E', 'Euro Stoxx 50', 'europe'], ['^STOXX', 'SXXP', 'Stoxx Europe 600'],
    ['^GDAXI', 'DAX', 'DAX', 'germany'], ['^FCHI', 'CAC', 'CAC 40', 'france paris'], ['^IBEX', 'IBEX', 'IBEX 35', 'spain'],
    ['FTSEMIB.MI', 'MIB', 'FTSE MIB', 'italy milan'], ['^AEX', 'AEX', 'AEX', 'netherlands amsterdam'], ['^SSMI', 'SMI', 'Swiss Market Index', 'switzerland'],
    ['^N225', 'N225', 'Nikkei 225', 'japan tokyo'], ['^HSI', 'HSI', 'Hang Seng', 'hong kong china'], ['000001.SS', 'SSE', 'SSE Composite', 'china shanghai'],
    ['^KS11', 'KOSPI', 'KOSPI Composite', 'korea'], ['^TWII', 'TWSE', 'Taiwan Weighted'], ['^NSEI', 'NIFTY', 'Nifty 50', 'india'],
    ['^BSESN', 'SENSEX', 'BSE Sensex', 'india'], ['^AXJO', 'ASX', 'S&P/ASX 200', 'australia'], ['^STI', 'STI', 'Straits Times Index', 'singapore'],
    ['^BVSP', 'IBOV', 'Bovespa', 'brazil'], ['^MXX', 'IPC', 'S&P/BMV IPC', 'mexico'],
  ].map(([ticker, label, name, words]) => ({ ticker, label, name, words: words || '' }));
  const COINS = listed([['BTC', 'Bitcoin'], ['ETH', 'Ethereum', 'ether'], ['SOL', 'Solana'], ['XRP', 'XRP', 'ripple'], ['BNB', 'BNB', 'binance'],
    ['DOGE', 'Dogecoin'], ['ADA', 'Cardano'], ['AVAX', 'Avalanche'], ['LINK', 'Chainlink'], ['DOT', 'Polkadot'], ['LTC', 'Litecoin'],
    ['SHIB', 'Shiba Inu'], ['TRX', 'TRON'], ['XLM', 'Stellar'], ['BCH', 'Bitcoin Cash'], ['HBAR', 'Hedera'], ['NEAR', 'NEAR Protocol'],
    ['UNI', 'Uniswap'], ['AAVE', 'Aave'], ['ENA', 'Ethena'], ['ATOM', 'Cosmos'], ['ETC', 'Ethereum Classic'], ['FIL', 'Filecoin'], ['ALGO', 'Algorand'],
  ].map(c => [c[0], c[1], (c[2] || '') + ' crypto coin']), k => ({ ticker: (k === 'UNI' ? 'UNI7083' : k) + '-USD', label: k }));
  const FUTURES = listed([['ES', 'E-mini S&P 500'], ['NQ', 'E-mini Nasdaq-100'], ['YM', 'Mini Dow Jones'], ['RTY', 'E-mini Russell 2000'],
    ['CL', 'Crude Oil', 'wti energy'], ['BZ', 'Brent Crude Oil', 'energy'], ['NG', 'Natural Gas', 'energy'], ['GC', 'Gold', 'metal'], ['SI', 'Silver', 'metal'],
    ['HG', 'Copper', 'metal'], ['PL', 'Platinum', 'metal'], ['PA', 'Palladium', 'metal'], ['ZC', 'Corn', 'grain'], ['ZS', 'Soybeans', 'grain'],
    ['ZW', 'Wheat', 'grain'], ['KC', 'Coffee'], ['SB', 'Sugar'], ['CC', 'Cocoa'], ['CT', 'Cotton'], ['LE', 'Live Cattle'],
    ['ZN', '10-Year Treasury Note', 'bond'], ['ZB', 'Treasury Bond'], ['6E', 'Euro', 'currency fx'], ['BTC', 'Bitcoin'], ['ETH', 'Ether'],
  ].map(c => [c[0], c[1], (c[2] || '') + ' futures']), k => ({ ticker: k + '=F', label: '/' + k }));
  // For the ETFs tab before anything is known about the visitor
  const FUNDS = [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq-100'], ['VOO', 'Vanguard S&P 500'], ['IWM', 'Russell 2000'], ['VTI', 'Total US market'], ['SCHD', 'US dividend stocks'], ['GLD', 'Gold'], ['TLT', 'Long-term Treasuries']]
    .map(([ticker, name]) => ({ ticker, name, etf: true }));
  // Keyn's screens (screener-lib.js) worth offering: id -> short name
  const SCREENS = {
    gainers: 'Top gainers', losers: 'Top losers', 'earnings-week': 'Reporting this week',
    'unusual-volume': 'Unusual volume', 'insiders-buying': 'Insiders buying',
    'most-shorted': 'Most shorted', 'rising-estimates': 'Estimates rising',
    'street-favorites': 'Wall Street favorites', 'top-keyn': 'Top Keyn rated',
    'fast-growers': 'Fast growers', 'momentum-leaders': 'Momentum leaders',
    'near-highs': 'Near 52-week highs', 'rule-of-40': 'Rule of 40 leaders',
    compounders: 'Steady compounders', 'wide-moats': 'Wide moats',
    'fallen-quality': 'Fallen quality', 'cheap-profitable': 'Cheap and profitable',
    'cash-on-sale': 'Cash machines on sale', 'reliable-dividends': 'Reliable dividends',
    'dividend-growers': 'Dividend growers',
  };
  const SECTORS = [['Technology', 'Technology', 'tech'], ['Communication Services', 'Communications', 'media telecom'],
    ['Healthcare', 'Healthcare', 'pharma biotech'], ['Financial', 'Financials', 'banks insurance'],
    ['Energy', 'Energy', 'oil gas'], ['Utilities', 'Utilities', 'power electric'],
    ['Real Estate', 'Real estate', 'reits'], ['Consumer Defensive', 'Consumer staples', 'defensive food'],
    ['Consumer Cyclical', 'Consumer cyclical', 'retail discretionary'], ['Industrials', 'Industrials', 'airlines machinery'],
    ['Basic Materials', 'Basic materials', 'mining chemicals metals']];
  // investment themes (themes.py), the screener's Tags
  const THEMES = ('AI|Semiconductors|Cloud Software|Cybersecurity|Quantum Computing|Robotics|Space|Defense|Drones|Electric Vehicles|Autonomous Vehicles|'
    + 'Batteries & Storage|Renewable Energy|Nuclear & Uranium|Hydrogen & Fuel Cells|Electrification & Grid|Data Centers|Crypto & Blockchain|Fintech & Payments|'
    + 'E-commerce|Streaming|Social Media|Video Games|Gambling & Betting|Digital Advertising|Cannabis|Obesity & GLP-1|Gene & Cell Therapy|Genomics|Digital Health|'
    + 'Water|Critical Minerals|Pet Care|3D Printing').split('|');
  // everything under "Screens and lists": address, name, other words
  const LISTS = [
    ...SECTORS.map(([k, name, words]) => ['list.html?sector=' + enc(k), name, words + ' sector']),
    ...THEMES.map(t => ['screener.html?theme=' + enc(t), t, 'theme']),
    ...Object.entries(SCREENS).map(([id, name]) => ['screener.html?id=' + id, name, 'screener']),
    ['list.html?tag=high-dividend', 'High dividend stocks', 'yield'], ['list.html?tag=near-low', 'Near 52-week lows', ''], ['list.html?tag=high-margin', 'Highly profitable', 'margin'],
    ...['Mega', 'Large', 'Mid', 'Small', 'Micro'].map(n => ['list.html?cap=' + n.toLowerCase(), n + ' caps', 'cap size']),
  ];
  // pages: icon, name, what is there, address, other words
  const PAGES = [
    ['overview', 'Markets', 'Indexes, the market map, news and movers', '/markets', 'home dashboard heatmap overview'],
    ['gauge', 'Market sentiment', 'How bullish the market is, and why', 'sentiment.html', 'mood fear greed bullish bearish'],
    ['globe', 'Macro', 'Inflation, growth, jobs and trade by country', 'macro.html', 'economy economic world map gdp cpi unemployment'],
    ['calendar', 'Earnings calendar', 'Who reports this week', '/markets#earnings', 'reports results'],
    ['filter', 'Stock screener', 'Filter every US stock', 'screener.html', 'filter screens tools'],
    ['candles', 'Technicals', 'Chart any stock on the whole screen', 'technicals.html', 'charts chart draw split candles technical analysis rsi signals tools'],
    ['candles', 'Four charts', 'Four stocks on one screen', 'technicals.html?split=four', 'charts split technicals'],
    ['payoff', 'Options', 'Look up any stock’s options', 'options.html', 'calls puts profit calculator strategies strategy tools'],
    ['payoff', 'Option trade ideas', 'If a stock rises, falls or stays put', 'options.html#ideas', 'suggestions'],
    ['briefcase', 'Portfolio', 'Your holdings and how they are doing', 'portfolio.html', 'holdings positions'],
    ['list', 'Lists', 'Stocks you are keeping an eye on', 'portfolio.html#lists', 'watchlist'],
    ['trophy', 'Community', 'Investors and analysts, ranked by results', 'community.html', 'leaderboard people members'],
    ['bank', 'Wall Street analysts', 'Which firms get it right', 'community.html#firms', 'ratings firms upgrades'],
    ['pen', 'Write analysis', 'Make your case for a stock', 'thesis.html', 'thesis post'],
    ['settings', 'Settings', 'Your account and preferences', 'settings.html', 'account'],
    ['tag', 'Pricing', 'Plans and what they include', 'pricing.html', 'plans upgrade subscription'],
  ];
  // the screen that suits a portfolio leaning to this sector
  const SECTOR_SCREEN = {
    Technology: 'rule-of-40', 'Communication Services': 'fast-growers', Healthcare: 'rising-estimates',
    Financial: 'reliable-dividends', Utilities: 'reliable-dividends', 'Real Estate': 'reliable-dividends',
    'Consumer Defensive': 'dividend-growers', Energy: 'cash-on-sale', 'Basic Materials': 'cash-on-sale',
    Industrials: 'compounders', 'Consumer Cyclical': 'fallen-quality',
  };
  const SECTOR_SHORT = { Technology: 'tech', 'Communication Services': 'communications', Healthcare: 'healthcare',
    Financial: 'financials', Utilities: 'utilities', 'Real Estate': 'real estate', 'Consumer Defensive': 'staples',
    Energy: 'energy', 'Basic Materials': 'materials', Industrials: 'industrials', 'Consumer Cyclical': 'consumer' };
  const ROTATE = ['insiders-buying', 'rising-estimates', 'street-favorites', 'unusual-volume', 'wide-moats', 'momentum-leaders',
    'near-highs', 'fast-growers', 'fallen-quality', 'reliable-dividends', 'cheap-profitable', 'most-shorted'];

  // "Micron Technology, Inc." -> "Micron Technology", "Goldman Sachs Group, Inc. (The)" -> "Goldman Sachs Group"
  const shortName = n => {
    const t = n.replace(/\s+(?:American Depositary|Depositary|Common Stock|Common Shares|Ordinary Shares).*$/i, '').replace(/\s*\(The\)$/i, '')
      .replace(/[\s,–-]+$/, '').replace(/,? (?:Incorporated|Inc|Corporation|Corp|Limited|Ltd|PLC|PBC)\.?$/i, '');
    return t.length > 1 ? t : n;
  };
  const toItem = r => ({ ticker: r.symbol, name: shortName(r.name || r.symbol), price: r.price, pct: r.change_pct, etf: !!r.is_etf });

  // How well something fits what was typed: 0 is it, 1 ticker starts with it, 2 name starts with it, 3 a word does,
  // 4 somewhere inside (three letters and up), 9 not at all
  const flat = t => ' ' + String(t).toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim();
  function fit(q, label, name, words) {
    const k = flat(q), l = flat(label), n = flat(name);
    if (k === ' ') return 9;
    if (l === k || n === k) return 0;
    if (l.startsWith(k)) return 1;
    if (n.startsWith(k)) return 2;
    if (n.includes(k) || (k.length > 3 && flat(words || '').includes(k))) return 3;
    return k.length > 3 && (l + n).includes(k.slice(1)) ? 4 : 9;
  }
  const best = (list, q, n, of) => list.map((x, i) => [fit(q, ...of(x)), i, x]).filter(x => x[0] < 9)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, n);

  // Items of a fixed list that fit, as rows; .top = the best fit
  function fixedItems(list, query, n) {
    const hits = best(list, query, n, i => [i.label, i.name, i.words]);
    const out = hits.map(h => ({ ticker: h[2].ticker, label: h[2].label, name: h[2].name }));
    out.top = hits.length ? hits[0][0] : 9;
    return out;
  }

  // ── What this visitor follows ───────────────────────────────────────────────
  const readJ = (store, k, d) => { try { const v = JSON.parse(store.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const writeJ = (store, k, v) => { try { store.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } };
  const recentSyms = () => readJ(localStorage, 'keyn_recent', []).map(r => r && r.s).filter(s => typeof s === 'string').slice(0, 6);

  const SYM_OK = /^[A-Z0-9][A-Z0-9.\-]{0,9}$/;

  async function getJSON(url) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10000);
    try {
      const r = await fetch(url, { signal: stop.signal });
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }

  // What this browser follows, weighed: holdings 3-6 (by cost), list items 2, recent views 1.5 fading
  function seeds() {
    const w = {};
    const add = (s, v) => { s = String(s || '').toUpperCase().trim(); if (SYM_OK.test(s)) w[s] = (w[s] || 0) + v; };
    const pf = readJ(localStorage, 'keyn_portfolio', []);
    const held = (Array.isArray(pf) ? pf : []).filter(p => p && +p.shares > 0)
      .map(p => [p.ticker, (+p.shares) * (+p.avgPrice || 1)]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const cost = held.reduce((t, h) => t + h[1], 0) || 1;
    held.forEach(([s, c]) => add(s, 3 + 3 * c / cost));
    const lists = window.KL ? window.KL.all() : readJ(localStorage, 'keyn_lists', []);
    (Array.isArray(lists) ? lists : []).flatMap(l => (l && l.items) || [])
      .sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || ''))).slice(0, 12)
      .forEach(i => add(i.ticker, 2));
    recentSyms().forEach((s, i) => add(s, 1.5 * Math.pow(0.8, i)));
    return Object.entries(w).sort((a, b) => b[1] - a[1]).slice(0, 20)
      .map(([s, v]) => s + ':' + Math.min(10, v).toFixed(2).replace(/\.?0+$/, '')).join(',');
  }
  const home = { active: null, foryou: null, foryouKey: null, quote: {}, name: readJ(sessionStorage, 'keyn_sd_names', {}) };
  const cachedList = (k, ttl) => { const c = readJ(sessionStorage, k, null); return c && Date.now() - c.at < ttl ? c.data : null; };
  home.active = cachedList('keyn_sd_active_stock', 120000);

  // The most active stocks, and stocks and ETFs related to this browser's holdings, lists and recent views (foryou.py).
  // Kept in sessionStorage, so the window opens filled on the next page
  async function loadActive() {
    if (home.active) return;
    try {
      home.active = ((await getJSON('/api/search')).results || []).map(toItem);
      writeJ(sessionStorage, 'keyn_sd_active_stock', { at: Date.now(), data: home.active });
    } catch (e) { home.active = []; }
  }
  async function loadForYou() {
    const key = seeds();
    if (!key) { home.foryou = { stocks: [], etfs: [] }; home.foryouKey = ''; return; }
    if (home.foryouKey === key && home.foryou) return;
    const c = readJ(sessionStorage, 'keyn_sd_foryou', null);
    if (c && c.key === key && Date.now() - c.at < 600000) { home.foryou = c.data; home.foryouKey = key; return; }
    try {
      home.foryou = await getJSON('/api/search/foryou?s=' + enc(key));
      writeJ(sessionStorage, 'keyn_sd_foryou', { key, at: Date.now(), data: home.foryou });
    } catch (e) { home.foryou = { stocks: [], etfs: [] }; }
    home.foryouKey = key;
  }

  // ── The window ────────────────────────────────────────────────────────────
  const TABS = [['all', 'All'], ['stocks', 'Stocks'], ['etfs', 'ETFs'], ['indexes', 'Indexes'], ['crypto', 'Crypto'], ['futures', 'Futures'], ['lists', 'Screens']];
  const MARKETS = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow Jones'], ['^RUT', 'Russell 2000']];
  const pctTxt = v => (v == null || !isFinite(v) ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%');
  const pctCls = v => (v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'dn');
  const priceTxt = v => (v == null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 }));

  let dlg = null, input = null, body = null, peek = null, tab = 'all';
  let drawn = null;          // what the window shows: tab and query
  let eager = false;         // Enter was pressed before the answer was there: open the first result when it is
  let ask = 0, debounce = null;

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'khs'; dlg.id = 'khs'; dlg.setAttribute('aria-label', 'Search');
    dlg.innerHTML = `<div class="khs-top"><img class="khs-logo" src="content/brand/webp/keyn-logo.webp" alt="" />${icon('search')}<input id="search-input" type="text" placeholder="Search a company, ticker, page or topic" autocomplete="off" autocapitalize="off" spellcheck="false"
        role="combobox" aria-expanded="true" aria-controls="khs-body" aria-autocomplete="list" aria-label="Search stocks, funds, markets and pages" /><button type="button" class="khs-x" aria-label="Close search"><span>Esc</span>${icon('close')}</button></div>
      <div class="khs-bar"><div class="khs-tabs" role="group" aria-label="Show">${TABS.map(([k, n]) => `<button type="button" data-tab="${k}" aria-pressed="${k === 'all'}">${n}</button>`).join('')}</div></div>
      <div class="khs-main"><div class="khs-body" id="khs-body" role="listbox" aria-label="Results"></div><aside class="khs-peek" aria-label="A closer look"></aside></div>
      <div class="khs-foot" aria-hidden="true"><div><span><kbd>↑</kbd><kbd>↓</kbd>Move</span><span><kbd>Enter</kbd>Open</span><span><kbd>Esc</kbd>Close</span></div></div>`;
    document.body.appendChild(dlg);
    input = dlg.querySelector('input'); body = dlg.querySelector('.khs-body'); peek = dlg.querySelector('.khs-peek');

    input.addEventListener('input', () => { eager = false; refresh(); });
    input.addEventListener('keydown', onKey);
    dlg.querySelector('.khs-x').addEventListener('click', () => dlg.close());
    dlg.addEventListener('mousedown', e => { if (e.target === dlg) dlg.close(); else if (e.target !== input) e.preventDefault(); });   // the box keeps the focus
    dlg.querySelector('.khs-tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-tab]');
      if (b) pickTab(b.dataset.tab);
    });
    // On its way to the closer look the pointer crosses other rows: heading right, a row lights up only when it is rested on
    let aim = null;
    body.addEventListener('pointermove', e => {
      clearTimeout(aim); const x = e.target.closest('.khs-o'); if (!x || x.classList.contains('on')) return;
      if (e.pointerType === 'mouse' && e.movementX > Math.abs(e.movementY)) aim = setTimeout(() => mark(x), 130); else mark(x);
    });
    body.addEventListener('pointerleave', () => clearTimeout(aim));
    dlg.querySelector('.khs-main').addEventListener('click', e => {
      if (e.target.closest('.khs-clear')) { writeJ(localStorage, 'keyn_recent', []); home.foryouKey = null; loadForYou().then(refresh); return; }
      const more = e.target.closest('.khs-more');
      if (more) { pickTab(more.dataset.tab); return; }
      if (e.target.closest('a') && !e.metaKey && !e.ctrlKey && !e.shiftKey) dlg.close();     // a link within the page
    });
    dlg.addEventListener('close', () => { clearTimeout(debounce); ask++; eager = false; input.value = ''; drawn = null; });
  }
  function pickTab(k) {
    tab = k;
    dlg.querySelectorAll('[data-tab][aria-pressed]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === k)));
    refresh();
    input.focus();
  }
  function open() {
    if (!dlg) build();
    if (dlg.open) { input.focus(); input.select(); return; }
    dlg.showModal();
    pickTab('all');
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  const marked = (text, q) => {
    const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 ? esc(text) : esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  };
  const known = i => { const q = home.quote[i.ticker]; return q && q.price != null ? q : i.price != null ? { price: i.price, pct: i.pct } : {}; };
  // Today as a line, over yesterday's close
  function dayLine(q) {
    const v = q && q.spark; if (!v || v.length < 3) return '';
    const W = 84, H = 30, all = q.prev ? v.concat(q.prev) : v, lo = Math.min(...all), hi = Math.max(...all), y = c => (H - 2 - (c - lo) / (hi - lo || 1) * (H - 4)).toFixed(1);
    return `<svg class="${pctCls(q.pct)}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${q.prev ? `<path class="p" d="M0 ${y(q.prev)}H${W}"/>` : ''}<path d="${v.map((c, i) => `${i ? 'L' : 'M'}${(i / (v.length - 1) * W).toFixed(1)} ${y(c)}`).join('')}"/></svg>`;
  }
  const FIXED = new Map([...INDEXES.map(i => [i.ticker, 'Index']), ...COINS.map(i => [i.ticker, 'Crypto']), ...FUTURES.map(i => [i.ticker, 'Futures'])]);
  function row(i, q) {
    const v = known(i), kind = FIXED.get(i.ticker) || (i.etf ? 'ETF' : 'Stock');
    return `<a class="khs-o khs-row" role="option" aria-selected="false" href="${esc(stockHref(i.ticker))}" data-s="${esc(i.ticker)}" data-k="${kind}"><span class="khs-id"><b>${marked(i.label || i.ticker, q)}</b><span class="khs-nm">${marked(i.name, q)}</span></span>
      <span class="khs-ln">${dayLine(home.quote[i.ticker])}</span><span class="khs-v"><span class="khs-px">${priceTxt(v.price)}</span><span class="khs-ch ${pctCls(v.pct)}">${pctTxt(v.pct)}</span></span></a>`;
  }
  const page = ([ic, name, about, href], q) => `<a class="khs-o khs-page" role="option" aria-selected="false" href="${esc(href)}"><span class="khs-ic">${icon(ic)}</span><span class="khs-id"><b>${marked(name, q)}</b><span class="khs-nm">${esc(about)}</span></span></a>`;
  const word = (href, name) => `<a class="khs-o khs-w" role="option" aria-selected="false" href="${esc(href)}">${esc(name)}</a>`;
  const group = (title, inner, extra, cls) => `<section role="group" aria-label="${esc(title)}"${cls ? ` class="${cls}"` : ''}><h3><span>${esc(title)}</span>${extra || ''}</h3>${inner}</section>`;
  const words = list => `<div class="khs-ws">${list.join('')}</div>`;
  const skel = n => Array.from({ length: n }, (_, i) => `<div class="khs-row" aria-hidden="true"><span class="khs-id"><b><i class="ksk" style="width:${44 + i * 7 % 16}px"></i></b><span class="khs-nm"><i class="ksk" style="width:${110 + i * 37 % 90}px"></i></span></span></div>`).join('');

  // Screens that suit this browser: used lately, its main sector's, then today's
  function screenPicks(n) {
    const out = [], seen = new Set(), sector = home.foryou && home.foryou.sector, sp = home.quote['^GSPC'];
    const put = (key, href, name) => { if (!seen.has(key) && out.length < n) { seen.add(key); out.push(word(href, name)); } };
    const keyn = id => put(id, 'screener.html?id=' + id, SCREENS[id]);
    readJ(localStorage, 'keyn_screens_recent', []).slice(0, 2).forEach(r => {
      if (r && r.id) put(r.id, 'screener.html?id=' + enc(r.id), SCREENS[r.id] || String(r.name || 'My screener').slice(0, 30));
    });
    if (SECTOR_SHORT[sector]) { put('top-keyn:' + sector, 'screener.html?id=top-keyn&sector=' + enc(sector), 'Top rated in ' + SECTOR_SHORT[sector]); keyn(SECTOR_SCREEN[sector]); }
    keyn(sp && sp.pct < -0.5 ? 'losers' : 'gainers');
    keyn('earnings-week');
    const day = Math.floor(Date.now() / 864e5);
    for (let k = 0; out.length < n && k < ROTATE.length; k++) keyn(ROTATE[(day * 2 + k) % ROTATE.length]);
    return out;
  }
  // The last ones opened, then suggestions; the most active stocks fill up what is left
  const fund = r => r && { ...r, is_etf: true };
  function forYou(room, lately) {
    const f = home.foryou || {}, st = f.stocks || [], et = f.etfs || [];
    const recent = recentSyms().slice(0, lately).map(s => {
      const ix = [...INDEXES, ...COINS, ...FUTURES].find(i => i.ticker === s);
      return ix || { ticker: s, name: home.name[s] || '' };
    });
    const like = [st[0], st[1], fund(et[0]), st[2], st[3], fund(et[1]), ...st.slice(4)].filter(Boolean).map(toItem), out = [], seen = new Set();
    [...recent, ...like, ...(home.active || [])].forEach(i => { if (out.length < room && !seen.has(i.ticker)) { seen.add(i.ticker); out.push(i); } });
    out.mine = recent.length + like.length > 0;
    return out;
  }

  function drawHome() {
    const ready = home.active !== null && home.foryou !== null;
    const rows = list => (list.length ? list.map(i => row(i, '')).join('') : '<p class="khs-none">Not available right now.</p>');
    let html;
    if (tab === 'all') {
      const items = ready ? forYou(8, 5) : null;
      html = group(items && !items.mine ? 'Most active' : 'For you', items ? rows(items) : skel(8), recentSyms().length ? '<button type="button" class="khs-clear">Clear recent</button>' : '')
        + group('Markets', `<div class="khs-tiles">${MARKETS.map(([s, n]) => { const v = home.quote[s] || {};
          return `<a class="khs-o khs-tile" role="option" aria-selected="false" href="${stockHref(s)}" data-s="${s}" data-k="Index"><span class="khs-tn">${n}</span><span class="khs-v"><b class="khs-px">${priceTxt(v.price) || '–'}</b><span class="khs-ch ${pctCls(v.pct)}">${pctTxt(v.pct)}</span></span><span class="khs-ln">${dayLine(v)}</span></a>`; }).join('')}</div>`)
        + group('Screens', words([...screenPicks(7), word('screener.html?new', 'New screen')]), '<button type="button" class="khs-more" data-tab="lists">See all</button>');
    } else if (tab === 'stocks') html = group('Most active', ready ? rows((home.active || []).slice(0, 12)) : skel(8));
    else if (tab === 'etfs') {
      const mine = ((home.foryou || {}).etfs || []).map(fund).map(toItem), have = new Set(mine.map(i => i.ticker));
      html = group(mine.length ? 'For you' : 'Popular funds', rows([...mine, ...FUNDS.filter(i => !have.has(i.ticker))].slice(0, 10)));
    } else if (tab === 'lists') html = group('Screens', words([...Object.entries(SCREENS).map(([id, n]) => word('screener.html?id=' + id, n)), word('screener.html?new', 'New screen')]), '', 'w2') + group('Sectors', words(SECTORS.map(([k, n]) => word('list.html?sector=' + enc(k), n))))
      + group('Themes', words(THEMES.map(t => word('screener.html?theme=' + enc(t), t))), '', 'w3');
    else html = group({ indexes: 'World indexes', crypto: 'Largest coins', futures: 'Futures' }[tab], rows({ indexes: INDEXES, crypto: COINS, futures: FUTURES }[tab].slice(0, 14)));
    paint(html, '');
  }

  // What was typed. A group holding exactly that goes first; pages follow what trades unless one is exactly it.
  function drawFound(q, found) {
    const some = (k, items, n) => (tab === 'all' || tab === k ? { items, n: tab === k ? 20 : n } : { items: [], n: 0 });
    const db = list => { const out = list.map(toItem); out.top = Math.min(9, ...out.map(i => fit(q, i.ticker, i.name))); return out; };
    const groups = [['Stocks', 'stocks', some('stocks', db(found.stocks), 5)], ['Crypto', 'crypto', some('crypto', fixedItems(COINS, q, 20), 3)], ['ETFs', 'etfs', some('etfs', db((found.etfs || []).map(fund)), 4)],
      ['Indexes', 'indexes', some('indexes', fixedItems(INDEXES, q, 20), 3)], ['Futures', 'futures', some('futures', fixedItems(FUTURES, q, 20), 3)]].filter(g => g[2].items.length);
    groups.sort((a, b) => (a[2].items.top ? 1 : 0) - (b[2].items.top ? 1 : 0));
    const blocks = groups.map(([name, k, { items, n }]) => group(name, items.slice(0, n).map(i => row(i, q)).join(''), items.length > n ? `<button type="button" class="khs-more" data-tab="${k}">See all</button>` : ''));
    if (tab === 'all') {
      const hits = best(PAGES, q, 3, p => [p[1], p[1], p[4]]).filter(h => h[0] < 4);
      if (hits.length) blocks.splice(hits[0][0] <= 2 && !(groups[0] && groups[0][2].items.top === 0) ? 0 : blocks.length, 0, group('Go to', hits.map(h => page(h[2], q)).join('')));
    }
    if (tab === 'all' || tab === 'lists') {
      const lists = best(LISTS, q, tab === 'all' ? 4 : 30, l => [l[1], l[1], l[2]]).map(h => h[2]);
      if (lists.length) blocks.push(group('Screens and lists', lists.map(l => page(['list', l[1], /^list\.html\?sector/.test(l[0]) ? 'Sector' : /theme=/.test(l[0]) ? 'Theme' : /^list/.test(l[0]) ? 'List of stocks' : 'Screen', l[0]], q)).join('')));
    }
    const ticker = /^[A-Za-z0-9.^=-]{1,12}$/.test(q) ? q.toUpperCase().replace('.', '-') : '';
    if (!blocks.length) blocks.push(`<p class="khs-none">${found.failed ? 'Search isn’t responding right now.' : `Nothing found for “${esc(q)}”.`}</p>` + (ticker ? row({ ticker, name: 'Open this ticker' }, '') : ''));
    paint(blocks.join(''), q);
  }

  function paint(html, q) {
    const state = tab + '|' + q, keep = drawn === state, at = keep ? options().findIndex(x => x.classList.contains('on')) : -1, y = body.scrollTop;
    body.innerHTML = html;
    const kind = !q && tab === 'all' ? 'home' : !q && tab === 'lists' ? 'lists' : 'found';     // home: stocks on the left, markets and screens on the right
    dlg.dataset.view = kind;
    options().forEach((x, i) => { x.id = 'khs-o-' + i; x.tabIndex = -1; });
    body.scrollTop = keep ? y : 0;
    drawn = state;
    mark(options()[keep && at >= 0 ? at : kind === 'found' ? 0 : -1]);     // what was looked for lights the first result; Enter opens it
    quotes();
    if (eager && q) { eager = false; go(); }
  }

  // Live prices for what is on show and has none yet, written into the rows as they are
  let asking = null;
  function quotes() {
    clearTimeout(asking);
    asking = setTimeout(async () => {
      const now = Date.now(), want = [...new Set([...body.querySelectorAll('[data-s]')].map(x => x.dataset.s))]
        .filter(s => !(home.quote[s] && now - home.quote[s].at < 30000)).slice(0, 30);
      if (!want.length) return;
      want.forEach(s => { home.quote[s] = Object.assign({}, home.quote[s], { at: now }); });
      try {
        const data = await getJSON('/api/cards?spark=1&symbols=' + enc(want.join(',')));
        want.forEach(s => {
          const q = data[s]; if (!q || q.price == null) return;
          home.quote[s] = { at: now, price: q.price, pct: q.changePct, prev: q.prevClose, spark: q.spark, cap: q.marketCap, score: q.score };
          if (q.name) home.name[s] = shortName(q.name);
        });
        writeJ(sessionStorage, 'keyn_sd_names', home.name);
      } catch (e) { console.warn('[search] prices:', e.message); }
      body.querySelectorAll('[data-s]').forEach(x => {
        const v = home.quote[x.dataset.s], n = x.querySelector('.khs-nm'), c = x.querySelector('.khs-ch');
        if (n && !n.textContent) n.textContent = home.name[x.dataset.s] || '';
        if (!v || v.price == null) return;
        x.querySelector('.khs-px').textContent = priceTxt(v.price);
        c.textContent = pctTxt(v.pct); c.className = 'khs-ch ' + pctCls(v.pct);
        const l = x.querySelector('.khs-ln'); if (!l.firstChild) l.innerHTML = dayLine(v);
      });
      look();
    }, input.value.trim() ? 350 : 0);
  }

  // ── A closer look at the result that is lit ──
  const MONEY = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']], big = v => { const m = MONEY.find(x => v >= x[0]); return m ? '$' + (v / m[0]).toFixed(v / m[0] < 100 ? 2 : 0).replace(/\.?0+$/, '') + m[1] : '$' + Math.round(v).toLocaleString('en-US'); };
  const YEAR = {}, wide = matchMedia('(min-width: 1001px)');     // the past year of what was looked at: closes, or null when there are none
  const LINKS = { Stock: [['Overview', ''], ['Technicals', 'technicals'], ['Options', 'options'], ['Financials', 'financials'], ['Valuation', 'valuation'], ['News', 'news']],
    ETF: [['Overview', ''], ['Holdings', 'holdings'], ['Technicals', 'technicals'], ['Options', 'options']], '': [['Overview', ''], ['Technicals', 'technicals']] };
  function yearLine(v) {
    const W = 380, H = 150, lo = Math.min(...v), hi = Math.max(...v), d = v.map((c, i) => `${i ? 'L' : 'M'}${(i / (v.length - 1) * W).toFixed(1)} ${(H - 4 - (c - lo) / (hi - lo || 1) * (H - 10)).toFixed(1)}`).join('');
    return `<svg class="${pctCls((v[v.length - 1] / v[0] - 1) * 100)}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="f" d="${d}L${W} ${H}L0 ${H}Z"/><path d="${d}"/></svg>`;
  }
  let looking = null;
  function look() {
    if (!wide.matches || dlg.dataset.view !== 'found') return;
    const x = body.querySelector('.khs-o.on') || body.querySelector('.khs-o'); let html = '';
    if (x && x.dataset.s) {
      const s = x.dataset.s, k = x.dataset.k, v = home.quote[s] || {}, y = YEAR[s], over = y && (y[y.length - 1] / y[0] - 1) * 100;
      const facts = [v.cap && ['Market cap', big(v.cap)], v.score != null && k === 'Stock' && ['Keyn rating', v.score + ' of 10']].filter(Boolean);
      html = `<h4>${esc(x.querySelector('.khs-nm').textContent || s)}</h4><p>${esc(x.querySelector('b').textContent)} · ${k}</p><div class="khs-now"><strong>${priceTxt(v.price) || '–'}</strong><span class="khs-ch ${pctCls(v.pct)}">${pctTxt(v.pct)}</span></div>
        <div class="khs-yr">${y ? `${yearLine(y)}<p><span>Past year</span><span class="khs-ch ${pctCls(over)}">${pctTxt(over)}</span></p>` : y === null ? '' : '<i class="ksk"></i>'}</div>
        ${facts.length ? `<dl>${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>` : ''}
        <nav aria-label="Pages of ${esc(s)}">${(LINKS[k] || LINKS['']).filter(([n]) => n !== 'Options' || !/^[A-Z]{4}X$/.test(s)).map(([n, h]) => `<a href="${esc(stockHref(s) + (h && '#' + h))}">${n}</a>`).join('')}</nav>`;
      clearTimeout(looking);
      if (y === undefined) looking = setTimeout(async () => {
        const want = [s, ...[...body.querySelectorAll('[data-s]')].map(r => r.dataset.s)].filter((r, i, l) => YEAR[r] === undefined && l.indexOf(r) === i).slice(0, 8);
        try { const d = await getJSON('/api/lines?symbols=' + enc(want.join(','))); want.forEach(r => { YEAR[r] = d[r] && d[r].length > 9 ? d[r] : null; }); }
        catch (e) { console.warn('[search] past year:', e.message); YEAR[s] = null; }
        if (dlg.open) look();
      }, 160);
    } else if (x) html = `<h4>${esc((x.querySelector('b') || x).textContent)}</h4><p>${esc((x.querySelector('.khs-nm') || {}).textContent || '')}</p>` + (links => links.length ? `<nav aria-label="On this page">${links.map(([n, h]) => `<a href="${esc(h)}">${esc(n)}</a>`).join('')}</nav>` : '')(window.KEYNNav.linksOf(x.getAttribute('href')));
    if (peek._h !== html) { peek.innerHTML = html; peek._h = html; }
  }

  function refresh() {
    const q = input.value.trim(), id = ++ask;
    clearTimeout(debounce);
    if (!q) {
      drawHome();
      Promise.all([loadActive(), loadForYou()]).then(() => { if (id === ask) drawHome(); });
      return;
    }
    debounce = setTimeout(async () => {
      let found = { stocks: [], etfs: [] };
      if (['all', 'stocks', 'etfs'].includes(tab)) {
        try { const d = await getJSON('/api/search?by=type&q=' + enc(q)); found = { stocks: d.stocks || [], etfs: d.etfs || [] }; }
        catch (e) { console.warn('[search]', e.message); found.failed = true; }     // the fixed lists still answer
      }
      if (id === ask && dlg.open) drawFound(q, found);
    }, 130);
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────
  const options = () => [...body.querySelectorAll('.khs-o')];
  function mark(x) {
    const was = body.querySelector('.khs-o.on');
    if (was) { was.classList.remove('on'); was.setAttribute('aria-selected', 'false'); }
    if (!x) { input.removeAttribute('aria-activedescendant'); return look(); }
    x.classList.add('on'); x.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', x.id);
    look();
  }
  function go() { const on = body.querySelector('.khs-o.on'); if (on) on.click(); }
  function onKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = options(), at = all.findIndex(x => x.classList.contains('on')), step = e.key === 'ArrowDown' ? 1 : -1;
      if (!all.length) return;
      const to = all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length];
      mark(to);
      to.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (drawn === tab + '|' + input.value.trim()) go(); else eager = true;
    }
  }

  function init() {
    const btn = document.getElementById('kh-search');
    if (!btn) return;
    btn.addEventListener('click', open);
    // Warm up as the pointer arrives, so the window opens filled
    btn.addEventListener('pointerenter', () => { loadActive(); loadForYou(); }, { once: true });
    document.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.altKey || e.shiftKey && e.key !== '/') return;
      const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
      const k = e.key.toLowerCase() === 'k' && (mac ? e.metaKey : e.ctrlKey);
      if (!k && !(e.key === '/' && !e.metaKey && !e.ctrlKey && !typing && btn.offsetParent && !document.querySelector('dialog[open]'))) return;
      e.preventDefault();
      open();
    });
  }

  window.KEYNSearch = { html, init, open, rememberView };
})();
