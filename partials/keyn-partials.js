/**
 * Keyn Partials – keyn-partials.js
 *
 * Injects the shared top header (logo, search, nav links) into any Keyn page,
 * then wires up search and ticker links. There is no sidebar.
 *
 * Usage – in the page body, where the header goes:
 *
 *   <div id="keyn-topbar-host"></div>
 *
 *   <script src="partials/keyn-partials.js"></script>
 *   <script>KEYN.initPage('portfolio');</script>
 *
 * Page IDs: dashboard | screener | portfolio | community | settings | profile | thesis
 *           | login | signup | stock
 *
 * Signed-in state: with accounts live (keyn-account.js, Supabase Auth) "signed in" means a
 * Keyn account session on this device. Before accounts open, or for visitors who chose
 * "Continue on this device", it is the per-device flag (localStorage keyn_signed_in).
 */

(function () {

  // ── Auth state ────────────────────────────────────────────────────────────
  // The flag is mirrored into a cookie of the same name (listed in privacy.html).
  const AUTH_KEY = 'keyn_signed_in';
  const ACC = () => window.KEYNAccount || null;
  const setCookie = on => {
    document.cookie = AUTH_KEY + '=' + (on ? '1; max-age=31536000' : '; max-age=0') + '; path=/; SameSite=Lax';
  };
  const auth = {
    signedIn() {
      if (ACC() && ACC().hasSession()) return true;
      try { return localStorage.getItem(AUTH_KEY) === '1'; } catch (e) { return false; }
    },
    hasAccount() { return !!(ACC() && ACC().hasSession()); },
    signIn()   { try { localStorage.setItem(AUTH_KEY, '1'); } catch (e) {} setCookie(true); },
    signOut()  {
      if (ACC()) return ACC().signOut();
      try { localStorage.removeItem(AUTH_KEY); } catch (e) {} setCookie(false);
      return Promise.resolve();
    },
  };
  // Keep the cookie in step for visitors who signed in before it existed
  const hasCookie = /(?:^|;\s*)keyn_signed_in=1(?:;|$)/.test(document.cookie);
  if (auth.signedIn() !== hasCookie) setCookie(auth.signedIn());

  // ── Nav links ─────────────────────────────────────────────────────────────
  // Profile, Settings and Sign out live in the avatar menu (signed in).
  const NAV_SIGNED_IN = [
    { id: 'dashboard', label: 'Markets',   href: '/'               },
    { id: 'screener',  label: 'Screener',  href: 'screener.html'   },
    { id: 'portfolio', label: 'Portfolio', href: 'portfolio.html'  },
    { id: 'community', label: 'Community', href: 'community.html'  },
  ];
  const NAV_SIGNED_OUT = [
    { id: 'dashboard', label: 'Markets',   href: '/markets'       },
    { id: 'screener',  label: 'Screener',  href: 'screener.html'  },
    { id: 'community', label: 'Community', href: 'community.html' },
    { id: 'login',  label: 'Log in',  href: 'login.html',  cls: 'kh-login' },
    { id: 'signup', label: 'Sign up', href: 'signup.html', cls: 'kh-cta' },
  ];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Who is signed in, cached so the avatar paints before /api/me answers
  const ME_KEY = 'keyn_me_lite';
  const AV_COLORS = ['#7a2fe6', '#2563eb', '#4338ca', '#c2410c', '#0e7490', '#b91c1c', '#4d7c0f', '#be185d', '#475467', '#a16207'];   // same as keyn-community.js
  function meLite() { try { return JSON.parse(localStorage.getItem(ME_KEY) || 'null'); } catch (e) { return null; } }
  function initialsOf(m) {
    const n = String((m && (m.displayName || m.handle)) || '').trim();
    if (!n) return '';
    const p = n.split(/\s+/);
    return ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  function avatarHTML(m) {
    if (m && m.avatarUrl) return `<img src="${esc(m.avatarUrl)}" alt="" referrerpolicy="no-referrer" />`;
    const ini = initialsOf(m);
    if (!ini) return '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7.2" r="3.4" fill="currentColor"/><path d="M3.6 17c.9-3.2 3.4-5 6.4-5s5.5 1.8 6.4 5" fill="currentColor"/></svg>';
    return esc(ini);
  }
  function avatarBg(m) {
    if (!m || m.avatarUrl || !initialsOf(m)) return '';
    let h = 0; for (const c of String(m.handle || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return ` style="background:${AV_COLORS[h % AV_COLORS.length]};color:#fff"`;
  }
  const ICON = {
    profile: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.25"/><path d="M3.75 16.5c.8-2.9 3.2-4.5 6.25-4.5s5.45 1.6 6.25 4.5"/></svg>',
    lists: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.5h10M6 10h10M6 15.5h10"/><circle cx="3" cy="4.5" r=".6"/><circle cx="3" cy="10" r=".6"/><circle cx="3" cy="15.5" r=".6"/></svg>',
    write: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.6 3.9l3.5 3.5M4 16l.9-3.9 8.6-8.6a1.5 1.5 0 012.1 0l1 1a1.5 1.5 0 010 2.1l-8.6 8.6L4 16z"/></svg>',
    settings: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2M10 15.5v2M17.5 10h-2M4.5 10h-2M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4M15.3 15.3l-1.4-1.4M6.1 6.1L4.7 4.7"/></svg>',
    sub: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.75" y="4.75" width="14.5" height="10.5" rx="2"/><path d="M2.75 8.25h14.5"/></svg>',
    out: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 3.75H5.25a1.5 1.5 0 00-1.5 1.5v9.5a1.5 1.5 0 001.5 1.5H8M12.5 13.5L16 10l-3.5-3.5M16 10H7.5"/></svg>',
  };

  function accountMenu(activeId) {
    const m = meLite();
    const who = m && m.handle
      ? `<div class="kh-acct-who"><span class="kh-av kh-av-lg"${avatarBg(m)}>${avatarHTML(m)}</span><span class="kh-acct-id"><b>${esc(m.displayName || m.handle)}</b><span>@${esc(m.handle)}</span></span></div>`
      : '';
    const item = (href, icon, label, id) =>
      `<a class="kh-mi${id === activeId ? ' active' : ''}" role="menuitem" href="${href}">${ICON[icon]}<span>${label}</span></a>`;
    return `
      <div class="kh-acct" id="kh-acct">
        <button class="kh-av-btn" id="kh-av-btn" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Account">
          <span class="kh-av"${avatarBg(m)}>${avatarHTML(m)}</span>
          <svg class="kh-caret" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>
        </button>
        <div class="kh-menu" id="kh-menu" role="menu" hidden>
          ${who}
          ${item(m && m.handle ? 'profile.html?u=' + encodeURIComponent(m.handle) : 'profile.html', 'profile', 'Your profile', 'profile')}
          ${item('portfolio.html#lists', 'lists', 'Your lists', '')}
          ${item('thesis.html', 'write', 'Write analysis', 'thesis')}
          <div class="kh-mi-sep"></div>
          ${item('settings.html', 'settings', 'Settings', 'settings')}
          ${item('settings.html#subscription', 'sub', 'Subscription', '')}
          <div class="kh-mi-sep"></div>
          <button class="kh-mi" role="menuitem" type="button" id="kh-signout">${ICON.out}<span>Log out</span></button>
        </div>
      </div>`;
  }

  // ── HTML builder ──────────────────────────────────────────────────────────
  function buildHeader(activeId) {
    const signed = auth.signedIn();
    const items = signed ? NAV_SIGNED_IN : NAV_SIGNED_OUT;
    const links = items.map(it =>
      `<a class="kh-link${it.cls ? ' ' + it.cls : ''}${it.id === activeId ? ' active' : ''}" href="${it.href}"` +
      `${it.id === activeId ? ' aria-current="page"' : ''}>${esc(it.label)}</a>`).join('');
    return `
      <header class="kh" id="kh"><div class="kh-inner">
        <a class="kh-logo" href="${signed ? '/' : '/markets'}" aria-label="Keyn markets"><img src="content/brand/webp/keyn-logo.webp" alt="" width="346" height="180" class="kh-logo-img" /></a>
        <div class="search-wrap kh-search" id="search-wrap">
          <div class="search-container" id="search-container">
            <div class="search-input-row">
              <img class="search-icon" src="svg/Search.svg" alt="" />
              <input class="search-input" id="search-input" type="text" placeholder="Search stocks, ETFs and indexes"
                     autocomplete="off" aria-label="Search stocks and indexes" />
            </div>
            <div class="search-dropdown" id="search-dropdown"></div>
          </div>
        </div>
        <div class="kh-right">
          <button class="kh-menu-btn" id="kh-menu-btn" aria-label="Menu" aria-expanded="false">
            <span></span><span></span><span></span>
          </button>
          <nav class="kh-nav" id="kh-nav">${links}</nav>
          ${signed ? accountMenu(activeId) : ''}
        </div>
      </div></header>`;
  }

  // Avatar menu: open/close, keyboard, sign out; refresh the cached identity from /api/me
  function initAccount() {
    const btn = document.getElementById('kh-av-btn'), menu = document.getElementById('kh-menu');
    if (!btn || !menu) return;
    const set = open => {
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) { const f = menu.querySelector('.kh-mi'); if (f) f.focus({ preventScroll: true }); }
    };
    btn.addEventListener('click', e => { e.stopPropagation(); set(menu.hidden); });
    document.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('#kh-acct')) set(false); });
    document.addEventListener('keydown', e => {
      if (menu.hidden) return;
      if (e.key === 'Escape') { set(false); btn.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const its = [...menu.querySelectorAll('.kh-mi')], i = its.indexOf(document.activeElement);
        its[(i + (e.key === 'ArrowDown' ? 1 : its.length - 1)) % its.length].focus();
      }
    });
    document.getElementById('kh-signout').addEventListener('click', async () => {
      try { localStorage.removeItem(ME_KEY); } catch (e) { /* ignore */ }
      await auth.signOut();
      location.href = '/';
    });
    const A = ACC();
    if (A && A.hasSession()) {
      A.me().then(m => {
        if (!m) return;
        const lite = { handle: m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl || null };
        const before = JSON.stringify(meLite());
        try { localStorage.setItem(ME_KEY, JSON.stringify(lite)); } catch (e) { /* ignore */ }
        if (before !== JSON.stringify(lite)) {
          const acct = document.getElementById('kh-acct');
          if (acct) { acct.outerHTML = accountMenu(document.body.dataset.khActive || ''); initAccount(); }
        }
      }).catch(() => { /* keep the cached avatar */ });
    }
  }

  // Sticky header: publish its height (--kh-h) so other sticky bars sit below it,
  // and add a shadow once the page has scrolled.
  function initSticky() {
    const kh = document.getElementById('kh');
    if (!kh) return;
    const setH = () => document.documentElement.style.setProperty('--kh-h', kh.offsetHeight + 'px');
    setH();
    if (window.ResizeObserver) new ResizeObserver(setH).observe(kh);
    const onScroll = () => kh.classList.toggle('scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function initMenu() {
    const btn = document.getElementById('kh-menu-btn');
    const kh  = document.getElementById('kh');
    if (!btn || !kh) return;
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const open = kh.classList.toggle('menu-open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', e => {
      if (!e.target.closest('#kh-nav')) { kh.classList.remove('menu-open'); btn.setAttribute('aria-expanded', 'false'); }
    });
  }

  // ── Search bar ────────────────────────────────────────────────────────────
  // Exact replica of the search functionality in home.html.

  function initSearch() {
    const input     = document.getElementById('search-input');
    const dropdown  = document.getElementById('search-dropdown');
    const wrap      = document.getElementById('search-wrap');
    const container = document.getElementById('search-container');
    if (!input || !dropdown || !wrap || !container) return;

    (function rememberView() {
      if (!/\/stock(\.html)?$/.test(location.pathname)) return;
      const sym = (new URLSearchParams(location.search).get('s') || '').trim().toUpperCase();
      if (!/^[A-Z0-9^][A-Z0-9.^=\-]{0,11}$/.test(sym)) return;
      let list = [];
      try { list = JSON.parse(localStorage.getItem('keyn_recent') || '[]'); } catch (e) { list = []; }
      list = [{ s: sym, t: Date.now() }].concat((Array.isArray(list) ? list : []).filter(r => r && r.s !== sym)).slice(0, 12);
      try { localStorage.setItem('keyn_recent', JSON.stringify(list)); } catch (e) { /* full or blocked */ }
    })();

    // ── Data ────────────────────────────────────────────────────────────────
    // Stocks and ETFs come from /api/search (all ~11.7k listings in the database). Indexes, coins and futures are
    // fixed lists: ticker, short label, name, other words to find it by. Each has a page and live quotes.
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
    let reqId = 0;
    let debounce = null;
    let lastResults = [];

    // "Micron Technology, Inc." -> "Micron Technology", "Goldman Sachs Group, Inc. (The)" -> "Goldman Sachs Group"
    const shortName = n => {
      const t = n.replace(/\s+(?:American Depositary|Depositary|Common Stock|Common Shares|Ordinary Shares).*$/i, '').replace(/\s*\(The\)$/i, '')
        .replace(/[\s,–-]+$/, '').replace(/,? (?:Incorporated|Inc|Corporation|Corp|Limited|Ltd|PLC|PBC)\.?$/i, '');
      return t.length > 1 ? t : n;
    };
    const toItem = r => ({ ticker: r.symbol, name: shortName(r.name || r.symbol) });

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

    function goTo(ticker) {
      window.location.href = 'stock.html?s=' + encodeURIComponent(ticker);
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    function highlight(text, query) {
      if (!query) return document.createTextNode(text);
      const idx = text.toLowerCase().indexOf(query.toLowerCase());
      if (idx === -1) return document.createTextNode(text);
      const span = document.createElement('span');
      span.appendChild(document.createTextNode(text.slice(0, idx)));
      const hl = document.createElement('span');
      hl.className = 'hl';
      hl.textContent = text.slice(idx, idx + query.length);
      span.appendChild(hl);
      span.appendChild(document.createTextNode(text.slice(idx + query.length)));
      return span;
    }

    function makeRow(item, query) {
      const row = document.createElement('div');
      row.className = 'search-result-row';
      row.dataset.ticker = item.ticker;
      row.addEventListener('click', e => { e.stopPropagation(); goTo(item.ticker); });

      const tickerEl = document.createElement('span');
      tickerEl.className = 'sr-ticker';
      tickerEl.appendChild(highlight(item.label || item.ticker, query));

      const nameEl = document.createElement('span');
      nameEl.className = 'sr-name';
      nameEl.appendChild(highlight(item.name, query));

      row.appendChild(tickerEl);
      row.appendChild(nameEl);
      return row;
    }

    function makeSection(label, items, query, maxShown) {
      if (!items.length) return null;
      const wrapper = document.createElement('div');

      const lbl = document.createElement('div');
      lbl.className = 'search-section-label';
      lbl.textContent = label;
      wrapper.appendChild(lbl);

      const list = document.createElement('div');
      list.className = 'search-section';
      items.slice(0, maxShown).forEach(item => list.appendChild(makeRow(item, query)));

      if (items.length > maxShown) {
        const more = document.createElement('div');
        more.className = 'search-show-more';
        more.textContent = 'Show more';
        more.addEventListener('click', e => {
          e.stopPropagation();
          items.slice(maxShown).forEach(item => list.appendChild(makeRow(item, query)));
          more.remove();
        });
        list.appendChild(more);
      }

      wrapper.appendChild(list);
      return wrapper;
    }

    // ── Empty dropdown: stocks for you, markets, screeners ──────────────────
    // "For you" is the last stocks opened here, then /api/search/foryou (foryou.py): stocks and ETFs related to this
    // browser's holdings, lists and recently viewed stocks; the most active stocks for a new visitor. The last answers
    // are kept in sessionStorage, so the dropdown opens filled on the next page.
    const SYM_OK = /^[A-Z0-9][A-Z0-9.\-]{0,9}$/;
    const MKT = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow'], ['^RUT', 'Russell']];
    const ICON = {
      plus: '<path d="M12 5v14M5 12h14"/>',
      next: '<path d="M5 12h14M13 6l6 6-6 6"/>',
      up: '<path d="M4 16.5l6-6 3.5 3.5L20 7.5"/><path d="M15 7.5h5v5"/>',
      down: '<path d="M4 7.5l6 6 3.5-3.5L20 16.5"/><path d="M15 16.5h5v-5"/>',
      clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
      pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
      key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h8.5M17 12v3.5M20 12v2.5"/>',
      'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
      'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
      users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3.2 2.7-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M16 14.2c2.4.1 4 1.7 4.5 4.8"/>',
      rocket: '<path d="M12 3c3.5 2.2 5 5.8 4.4 10.4L12 17.5l-4.4-4.1C7 8.8 8.5 5.2 12 3z"/><circle cx="12" cy="9.5" r="1.6"/>',
      shield: '<path d="M12 3.5l7 2.8v5.4c0 4.3-2.9 7.6-7 8.8-4.1-1.2-7-4.5-7-8.8V6.3z"/>',
      trend: '<path d="M3.5 17l5.5-5.5 3.5 3.5 7.5-7.5"/><path d="M15 7.5h5v5"/>',
      calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/>',
      peak: '<path d="M3 19l6.5-11 4 6.5 2.5-3.5L21 19z"/>',
      coin: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7"/><path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
      cash: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.6"/>',
      flag: '<path d="M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11"/>',
      bolt: '<path d="M13 3L5 13.5h6L10.5 21 19 10.5h-6z"/>',
      layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/><path d="M3.5 16.5L12 21l8.5-4.5"/>',
      sprout: '<path d="M5 20h14"/><path d="M8 20v-4M12 20v-8M16 20v-12"/>',
      star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/>',
      user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6"/>',
      globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5z"/>',
      tag: '<path d="M4 11.2V5.5A1.5 1.5 0 015.5 4h5.7a2 2 0 011.4.6l6.8 6.8a2 2 0 010 2.8l-5.2 5.2a2 2 0 01-2.8 0l-6.8-6.8A2 2 0 014 11.2z"/><path d="M8.5 8.5h.01"/>',
      chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3"/>',
      heart: '<path d="M12 20S4 15.3 4 9.6A4.4 4.4 0 0112 7.1a4.4 4.4 0 018 2.5C20 15.3 12 20 12 20z"/>',
      bank: '<path d="M4 9.5L12 4.5l8 5zM6.5 9.5V17M12 9.5V17M17.5 9.5V17M4 19.5h16"/>',
      flame: '<path d="M12 3.5c.6 3.4 5.5 5.2 5.5 10.7a5.5 5.5 0 01-11 0c0-2.2 1-3.7 2.3-4.9.3 1.5 1 2.3 1.8 2.6-.4-3.1 0-6.1 1.4-8.4z"/>',
      building: '<path d="M6 20V5.5A1.5 1.5 0 017.5 4h9A1.5 1.5 0 0118 5.5V20M4 20h16M10 8.5h4M10 12h4M10 15.5h4"/>',
      cart: '<path d="M3.5 5h2.3l2 10h9.4l2-7.5H6.5"/><path d="M9 19h.01M16 19h.01"/>',
      bag: '<path d="M5.5 8h13l1 12h-15z"/><path d="M8.5 10.5V7.5a3.5 3.5 0 017 0v3"/>',
      factory: '<path d="M4 19.5V9.5l5 3.5V9.5l5 3.5V4.5h6v15z"/>',
      cube: '<path d="M12 3.5l7.5 4.250v8.5L12 20.5l-7.5-4.250v-8.5z"/><path d="M4.5 7.750L12 12l7.5-4.250M12 12v8.5"/>',
      signal: '<path d="M8.5 15.5a5 5 0 010-7M15.5 8.5a5 5 0 010 7M6 18a8.5 8.5 0 010-12M18 6a8.5 8.5 0 010 12M12 12h.01"/>',
      grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    };
    // Drawings that don't sit in the middle of their 24 x 24 box: how far off (x, y)
    const OFF = { rocket: [0, -1.75], calendar: [0, -0.5], peak: [0, 1.5], flag: [-1, 0.5], layers: [0, 0.5], sprout: [0, 2], star: [0, -0.45], user: [0, 0.5], trend: [-0.25, 0.25], key: [0.25, 0], users: [0, 0.15] };
    // Painted as a mask on a plain box: browsers round an inline <svg> to the screen's pixels by a rule of its own,
    // which put it up to a pixel off its text and highlight
    const icon = n => `<i class="ksd-i" aria-hidden="true" style="--i:url(&quot;data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (OFF[n] || [0, 0]).join(' ') + ' 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (ICON[n] || ICON.grid) + '</svg>')}&quot;)"></i>`;
    // Keyn's screens the dropdown can offer: id -> [icon, tone, short name]; tones are the screener's group colours
    const SCREENS = {
      gainers: ['up', 'signals', 'Top gainers'], losers: ['down', 'signals', 'Top losers'], 'earnings-week': ['calendar', 'signals', 'Reporting this week'],
      'unusual-volume': ['pulse', 'signals', 'Unusual volume'], 'insiders-buying': ['key', 'signals', 'Insiders buying'],
      'most-shorted': ['flag', 'signals', 'Most shorted'], 'rising-estimates': ['arrow-up', 'ratings', 'Estimates rising'],
      'street-favorites': ['users', 'ratings', 'Wall Street favorites'], 'top-keyn': ['star', 'ratings', 'Top Keyn rated'],
      'fast-growers': ['rocket', 'growth', 'Fast growers'], 'momentum-leaders': ['trend', 'growth', 'Momentum leaders'],
      'near-highs': ['peak', 'growth', 'Near 52-week highs'], 'rule-of-40': ['bolt', 'growth', 'Rule of 40 leaders'],
      compounders: ['layers', 'growth', 'Steady compounders'], 'wide-moats': ['shield', 'quality', 'Wide moats'],
      'fallen-quality': ['arrow-down', 'value', 'Fallen quality'], 'cheap-profitable': ['coin', 'value', 'Cheap and profitable'],
      'cash-on-sale': ['cash', 'value', 'Cash machines on sale'], 'reliable-dividends': ['clock', 'income', 'Reliable dividends'],
      'dividend-growers': ['sprout', 'income', 'Dividend growers'],
    };
    const SECTORS = [['Technology', 'chip', 'ratings', 'Technology', 'tech'], ['Communication Services', 'signal', 'quality', 'Communications', 'media telecom'],
      ['Healthcare', 'heart', 'signals', 'Healthcare', 'pharma biotech'], ['Financial', 'bank', 'growth', 'Financials', 'banks insurance'],
      ['Energy', 'flame', 'income', 'Energy', 'oil gas'], ['Utilities', 'bolt', 'income', 'Utilities', 'power electric'],
      ['Real Estate', 'building', 'value', 'Real estate', 'reits'], ['Consumer Defensive', 'cart', 'value', 'Consumer staples', 'defensive food'],
      ['Consumer Cyclical', 'bag', 'signals', 'Consumer cyclical', 'retail discretionary'], ['Industrials', 'factory', 'ratings', 'Industrials', 'airlines machinery'],
      ['Basic Materials', 'cube', 'quality', 'Basic materials', 'mining chemicals metals']];
    // investment themes (themes.py), the screener's Tags
    const THEMES = ('AI|Semiconductors|Cloud Software|Cybersecurity|Quantum Computing|Robotics|Space|Defense|Drones|Electric Vehicles|Autonomous Vehicles|'
      + 'Batteries & Storage|Renewable Energy|Nuclear & Uranium|Hydrogen & Fuel Cells|Electrification & Grid|Data Centers|Crypto & Blockchain|Fintech & Payments|'
      + 'E-commerce|Streaming|Social Media|Video Games|Gambling & Betting|Digital Advertising|Cannabis|Obesity & GLP-1|Gene & Cell Therapy|Genomics|Digital Health|'
      + 'Water|Critical Minerals|Pet Care|3D Printing').split('|');
    const enc = encodeURIComponent;
    // everything the "Lists" pills can show: link, icon, tone, name, other words
    const LISTS = [
      ...SECTORS.map(([k, ic, tone, name, words]) => ['list.html?sector=' + enc(k), ic, tone, name, words + ' sector']),
      ...THEMES.map(t => ['screener.html?theme=' + enc(t), 'tag', 'quality', t, 'theme']),
      ...Object.entries(SCREENS).map(([id, [ic, tone, name]]) => ['screener.html?id=' + id, ic, tone, name, 'screener']),
      ['list.html?tag=high-dividend', 'coin', 'income', 'High dividend stocks', 'yield'], ['list.html?tag=near-low', 'arrow-down', 'value', 'Near 52-week lows', ''],
      ['list.html?tag=high-margin', 'cash', 'quality', 'Highly profitable', 'margin'],
      ...[['mega', 'Mega'], ['large', 'Large'], ['mid', 'Mid'], ['small', 'Small'], ['micro', 'Micro']].map(([k, n]) => ['list.html?cap=' + k, 'layers', 'mine', n + ' caps', 'cap size']),
    ];
    // pages: name, what is there, link, other words
    const PAGES = () => [
      ['Markets', 'Indexes, the heat map, news and movers', auth.signedIn() ? '/' : '/markets', 'home dashboard heatmap'],
      ['Screener', 'Filter every US stock by ratings, growth, value and more', 'screener.html', 'filter screens'],
      ['Portfolio', 'Your holdings and how they are doing', 'portfolio.html', 'holdings positions'],
      ['Community', 'Ideas and ratings from other investors', 'community.html', 'posts people'],
      ['Settings', 'Your account and preferences', 'settings.html', 'account'],
      ['Pricing', 'Plans and what they include', 'pricing.html', 'plans upgrade subscription'],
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

    const readJ = (store, k, d) => { try { const v = JSON.parse(store.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
    const writeJ = (store, k, v) => { try { store.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } };
    const recentSyms = () => readJ(localStorage, 'keyn_recent', []).map(r => r && r.s).filter(s => typeof s === 'string').slice(0, 6);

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

    // Row and icon sizes in whole screen pixels, all odd so they share a middle: browser zoom (90%, 110%) would
    // otherwise round the icon, the text and the highlight each its own way
    function fitRows() {
      const d = window.devicePixelRatio || 1;
      const odd = v => 2 * Math.round((v * d - 1) / 2) + 1;
      const set = (k, v) => dropdown.style.setProperty(k, v / d + 'px');
      const row = odd(29), pill = odd(33), line = Math.max(1, Math.floor(d)), cap = 13 * 0.3636 * d;
      set('--ksd-row', row); set('--ksd-base', Math.round(row / 2 + cap));
      set('--ksd-pill', pill); set('--ksd-line', line); set('--ksd-pbase', Math.round(pill / 2 + cap) - line);
      set('--ksd-dot', odd(23)); set('--ksd-icon', odd(13)); set('--ksd-gap', Math.round(8 * d));
    }
    fitRows();
    window.addEventListener('resize', fitRows);

    const home = { active: null, foryou: null, foryouKey: null, pct: {}, name: readJ(sessionStorage, 'keyn_sd_names', {}) };
    const cachedList = (k, ttl) => { const c = readJ(sessionStorage, k, null); return c && Date.now() - c.at < ttl ? c.data : null; };
    home.active = cachedList('keyn_sd_active_stock', 120000);

    async function loadActive() {
      if (home.active) return;
      try {
        home.active = ((await (await fetch('/api/search')).json()).results || []).map(toItem);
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
        const res = await fetch('/api/search/foryou?s=' + encodeURIComponent(key));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        home.foryou = await res.json();
        writeJ(sessionStorage, 'keyn_sd_foryou', { key, at: Date.now(), data: home.foryou });
      } catch (e) { home.foryou = { stocks: [], etfs: [] }; }
      home.foryouKey = key;
    }
    // live % for the markets, live % and names for the stocks opened lately
    let pctAt = 0;
    async function loadChipPct() {
      if (Date.now() - pctAt < 30000) return;
      pctAt = Date.now();
      const syms = [...new Set([...MKT.map(m => m[0]), ...recentSyms()])];
      try {
        const data = await (await fetch('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')))).json();
        syms.forEach(s => {
          const q = data[s]; if (!q) return;
          if (q.changePct != null) home.pct[s] = q.changePct;
          if (q.name) home.name[s] = shortName(q.name);
        });
        writeJ(sessionStorage, 'keyn_sd_names', home.name);
      } catch (e) { pctAt = 0; }
    }

    const pctTxt = v => v == null || !isFinite(v) ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
    const pctCls = v => v > 0 ? 'up' : v < 0 ? 'dn' : '';
    const escH = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const stockHref = s => 'stock.html?s=' + encodeURIComponent(s);
    const keepFocus = el => el.addEventListener('mousedown', e => e.preventDefault());   // the input keeps focus

    function head(label, extra) {
      const h = document.createElement('div');
      h.className = 'ksd-head';
      h.innerHTML = `<span class="search-section-label">${escH(label)}</span>`;
      if (extra) h.appendChild(extra);
      return h;
    }
    // Text with the part that matches what was typed marked, as HTML
    function marked(text, query) {
      const i = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
      return i < 0 ? escH(text) : escH(text.slice(0, i)) + '<span class="hl">' + escH(text.slice(i, i + query.length)) + '</span>' + escH(text.slice(i + query.length));
    }
    const pill = (href, ic, tone, label, end, query) => `<a class="ksd-pill" href="${escH(href)}"><span class="ksd-dot t-${tone}">${icon(ic)}</span><span>${marked(label, query)}</span>${end || ''}</a>`;
    function pillSection(label, pills) {
      const box = document.createElement('div');
      box.appendChild(head(label));
      const row = document.createElement('div');
      row.className = 'ksd-pills';
      row.innerHTML = pills.join('');
      box.appendChild(row);
      return box;
    }

    // Make your own, four screeners that suit this browser, all of them
    function screenPills(sector) {
      const out = [], seen = new Set();
      const put = (key, href, ic, tone, label) => { if (!seen.has(key) && out.length < 4) { seen.add(key); out.push([href, ic, tone, label]); } };
      const keyn = id => put(id, 'screener.html?id=' + id, ...SCREENS[id]);
      readJ(localStorage, 'keyn_screens_recent', []).slice(0, 2).forEach(r => {
        if (!r || !r.id) return;
        if (SCREENS[r.id]) keyn(r.id);
        else put(r.id, 'screener.html?id=' + enc(r.id), 'user', 'mine', String(r.name || 'My screener').slice(0, 30));
      });
      if (sector && SECTOR_SHORT[sector]) put('top-keyn:' + sector, 'screener.html?id=top-keyn&sector=' + enc(sector), 'star', 'ratings', 'Top rated in ' + SECTOR_SHORT[sector]);
      if (sector && SECTOR_SCREEN[sector]) keyn(SECTOR_SCREEN[sector]);
      keyn(home.pct['^GSPC'] != null && home.pct['^GSPC'] < -0.5 ? 'losers' : 'gainers');
      keyn('earnings-week');
      const day = Math.floor(Date.now() / 864e5);
      for (let k = 0; out.length < 4 && k < ROTATE.length; k++) keyn(ROTATE[(day * 2 + k) % ROTATE.length]);
      return [['screener.html?new', 'plus', 'accent', 'Create new'], ...out, ['screener.html', 'grid', 'mine', 'All screeners']].map(t => pill(...t));
    }

    // Up to 7 rows: the last 3 opened, then suggestions; the most active stocks fill up what is left
    function stockItems() {
      const f = home.foryou || {}, st = (f.stocks || []).slice(0, 4), et = (f.etfs || []).slice(0, 2);
      const recent = recentSyms().slice(0, 3).map(s => {
        const ix = INDEXES.find(i => i.ticker === s);
        return { ticker: s, label: ix && ix.label, name: (ix && ix.name) || home.name[s] || ' ' };
      });
      const like = [st[0], st[1], et[0], st[2], st[3], et[1]].filter(Boolean).map(toItem);
      const out = [], seen = new Set();
      const room = recent.length || like.length ? 7 : 6;
      [...recent, ...like, ...(home.active || [])].forEach(i => { if (out.length < room && !seen.has(i.ticker)) { seen.add(i.ticker); out.push(i); } });
      out.mine = recent.length + like.length > 0;
      return out;
    }

    function skeleton(n) {
      const bar = w => `<i class="ksk" style="width:${w}px"></i>`;
      return Array.from({ length: n }, (_, i) => `<div class="search-result-row search-skel" aria-hidden="true"><span class="sr-ticker">${bar(40 + i * 5 % 12)}</span><span class="sr-name">${bar(110 + i * 37 % 80)}</span></div>`).join('');
    }

    function renderHome() {
      if (input.value.trim() !== '') return;
      const scrollTop = dropdown.scrollTop;
      dropdown.innerHTML = '';

      // Stocks
      const items = home.active === null || home.foryou === null ? null : stockItems();
      const box = document.createElement('div');
      if (recentSyms().length) {
        const clear = document.createElement('button');
        clear.type = 'button'; clear.className = 'ksd-clear'; clear.textContent = 'Clear recent';
        keepFocus(clear);
        clear.addEventListener('click', e => { e.stopPropagation(); writeJ(localStorage, 'keyn_recent', []); home.foryouKey = null; loadForYou().then(renderHome); });
        box.appendChild(head('For you', clear));
      } else box.appendChild(head(items && items.mine ? 'For you' : 'Most active'));
      const list = document.createElement('div');
      list.className = 'search-section';
      if (!items) list.innerHTML = skeleton(7);
      else if (!items.length) list.innerHTML = '<div class="ksd-empty">Not available right now</div>';
      else items.forEach(it => list.appendChild(makeRow(it, '')));
      box.appendChild(list);
      dropdown.appendChild(box);

      dropdown.appendChild(pillSection('Markets', MKT.map(([s, name]) => {
        const v = home.pct[s];
        return pill(stockHref(s), v < 0 ? 'down' : 'up', v == null ? 'mine' : v < 0 ? 'dn' : 'up', name, `<b class="${pctCls(v)}">${v != null ? pctTxt(v) : '–'}</b>`);
      }).concat(pill(auth.signedIn() ? '/' : '/markets', 'globe', 'mine', 'All markets'))));
      dropdown.appendChild(pillSection('Screeners', screenPills(home.foryou && home.foryou.sector)));

      dropdown.scrollTop = scrollTop;
      lastResults = items || [];
    }

    function renderTrending() {
      renderHome();
      Promise.all([loadActive(), loadForYou()]).then(renderHome);
      loadChipPct().then(renderHome);
    }

    // What was typed: pages, then what trades, grouped, then lists. A group holding exactly what was typed goes first.
    function draw(query, found) {
      dropdown.innerHTML = '';
      dropdown.scrollTop = 0;
      input.dataset.q = query;
      const rows = list => {
        const out = list.map(toItem);
        out.top = Math.min(9, ...out.map(i => fit(query, i.ticker, i.name)));
        return out;
      };
      const groups = [['Stocks', rows(found.stocks), 5], ['Crypto', fixedItems(COINS, query, 6), 3], ['ETFs', rows(found.etfs), 4],
        ['Market indexes', fixedItems(INDEXES, query, 8), 3], ['Futures', fixedItems(FUTURES, query, 8), 3]].filter(g => g[1].length);
      groups.sort((a, b) => (a[1].top ? 1 : 0) - (b[1].top ? 1 : 0));

      const pages = best(PAGES(), query, 2, p => [p[0], p[0], p[3]]).filter(h => h[0] < 4).map(h => h[2]);
      if (pages.length) {
        const box = document.createElement('div');
        box.appendChild(head('Quick links'));
        const list = document.createElement('div');
        list.innerHTML = pages.map(p => `<a class="ksd-link" href="${p[2]}"><b>${marked(p[0], query)}</b><span>${escH(p[1])}</span></a>`).join('');
        box.appendChild(list);
        dropdown.appendChild(box);
      }
      groups.forEach(([label, items, n]) => dropdown.appendChild(makeSection(label, items, query, n)));
      const lists = best(LISTS, query, 8, l => [l[3], l[3], l[4]]).map(h => h[2]);
      if (lists.length) dropdown.appendChild(pillSection('Lists', lists.map(l => pill(l[0], l[1], l[2], l[3], '', query))));

      if (!dropdown.children.length) {
        const empty = document.createElement('div');
        empty.className = 'search-section-label';
        empty.textContent = /^[A-Za-z0-9.^=-]{1,12}$/.test(query)
          ? 'No matches – press Enter to open ' + query.toUpperCase()
          : 'No results';
        dropdown.appendChild(empty);
      }
      lastResults = groups.flatMap(g => g[1]);
    }

    function renderFiltered(query) {
      const id = ++reqId;
      clearTimeout(debounce);
      debounce = setTimeout(async () => {
        let found = { stocks: [], etfs: [] };
        try {
          const d = await (await fetch('/api/search?by=type&q=' + enc(query))).json();
          found = { stocks: d.stocks || [], etfs: d.etfs || [] };
        } catch (e) { /* offline: the fixed lists still answer */ }
        if (id === reqId) draw(query, found);
      }, 150);
    }

    function openSearch() {
      container.classList.add('open');
      wrap.classList.add('active');
      input.focus();
      if (input.value.trim() === '') renderTrending();
      else renderFiltered(input.value.trim());
    }

    function closeSearch() {
      container.classList.remove('open');
      wrap.classList.remove('active');
      input.value = '';
    }

    // ── Events ──────────────────────────────────────────────────────────────
    input.addEventListener('focus', openSearch);

    input.addEventListener('input', () => {
      const q = input.value.trim();
      if (q.length === 0) renderTrending();
      else renderFiltered(q);
    });

    dropdown.addEventListener('click', e => { if (e.target.closest('a')) e.stopPropagation(); });

    // Up and down move through everything in the dropdown, Enter opens it
    const marks = () => [...dropdown.querySelectorAll('.search-result-row[data-ticker], .ksd-link, .ksd-pill')];
    function move(step) {
      const all = marks(), at = all.findIndex(x => x.classList.contains('on'));
      if (!all.length) return;
      if (at >= 0) all[at].classList.remove('on');
      const to = all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length];
      to.classList.add('on');
      to.scrollIntoView({ block: 'nearest' });
    }

    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeSearch(); input.blur(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
      if (e.key === 'Enter') {
        const on = dropdown.querySelector('.on');
        if (on) { on.click(); return; }
        const q = input.value.trim();
        if (!q) return;
        const Q = q.toUpperCase().replace('.', '-');
        const exact = lastResults.find(r => r.ticker.toUpperCase() === Q || (r.label || '').toUpperCase() === Q);
        if (exact) goTo(exact.ticker);
        else if (lastResults.length && input.dataset.q === q) goTo(lastResults[0].ticker);
        else if (input.dataset.q === q && dropdown.querySelector('a')) dropdown.querySelector('a').click();
        else if (/^[A-Za-z0-9.^=-]{1,12}$/.test(q)) goTo(q.toUpperCase().replace('.', '-'));
        else if (lastResults.length) goTo(lastResults[0].ticker);
      }
    });

    document.addEventListener('click', e => {
      if (!wrap.contains(e.target)) closeSearch();
    });
  }

  // ── Ticker links ──────────────────────────────────────────────────────────
  // Any element with data-ticker="SYM" anywhere on any page opens that stock's
  // page. Capture phase, so it wins over a row's own click handler.
  function initTickerLinks() {
    if (window.__keynTickerLinks) return;
    window.__keynTickerLinks = true;
    document.addEventListener('click', e => {
      const el = e.target.closest && e.target.closest('[data-ticker]');
      if (!el || !el.dataset.ticker) return;
      // let buttons/inputs/links *inside* a ticker block keep their own behaviour
      const ia = e.target.closest('button, input, select, textarea, a[href]');
      if (ia && ia !== el && el.contains(ia)) return;
      e.preventDefault();
      e.stopPropagation();
      const url = 'stock.html?s=' + encodeURIComponent(el.dataset.ticker);
      if (e.metaKey || e.ctrlKey) window.open(url, '_blank');
      else window.location.href = url;
    }, true);
    const style = document.createElement('style');
    style.textContent = '[data-ticker]{cursor:pointer}[data-ticker]:hover .ticker-hover,[data-ticker].ticker-hover:hover{text-decoration:underline}';
    document.head.appendChild(style);
    // stock cards are focusable: Enter opens them like a click
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('kc')) e.target.click();
    });
  }

  // ── Stock card (reusable) ─────────────────────────────────────────────────
  // KEYN.stockCard(d) → HTML for one card; d = an entry from /api/cards plus
  // optional overrides: { changePct, note (tooltip) }. KEYN.loadCards(symbols) fetches.
  const cardPct = v => (v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%');
  const cardDir = v => (v == null || Math.abs(v) < 0.005 ? 'flat' : v > 0 ? 'up' : 'dn');
  function cardPrice(v) {
    if (v == null) return '';
    if (Math.abs(v) >= 1) return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return '$' + v.toFixed(4);
  }
  function stockCard(d) {
    const sym = d.symbol, pct = d.changePct, dir = cardDir(pct);
    return `<div class="kc" data-ticker="${esc(sym)}" role="link" tabindex="0"${d.note ? ` title="${esc(d.note)}"` : ''}>
      <div class="kc-id"><div class="kc-l">
        <div class="kc-tk">${esc(sym)}</div>
        <div class="kc-name">${esc(d.name || sym)}</div>
      </div></div>
      <div class="kc-r">
        <div class="kc-price">${cardPrice(d.price)}</div>
        <div class="kc-chg ${dir}">${cardPct(pct)}</div>
      </div>
    </div>`;
  }
  // kept so pages that call it keep working; cards no longer draw charts
  function drawCards() {}
  async function loadCards(symbols) {
    const syms = [...new Set(symbols.filter(Boolean))].slice(0, 40);
    if (!syms.length) return {};
    const r = await fetch('/api/cards?symbols=' + encodeURIComponent(syms.join(',')));
    if (!r.ok) throw new Error('cards → HTTP ' + r.status);
    return r.json();
  }

  // ── Currencies ────────────────────────────────────────────────────────────
  // KEYN.currency(code) → how to write amounts in the currency Yahoo quotes a stock in:
  //   price(text)  a share price: "$" + text, "HK$" + text, or text + "p" for London, which trades in pence
  //   code, sign   before large amounts (market cap), which Yahoo gives in whole pounds even then
  //   whole        true where prices have no cents: "¥3,012", not "¥3,012.00"
  const CUR_SIGN = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩', HKD: 'HK$', CAD: 'C$', AUD: 'A$',
    SGD: 'S$', NZD: 'NZ$', TWD: 'NT$', MXN: 'MX$', BRL: 'R$', MYR: 'RM ', THB: '฿', PHP: '₱', ILS: '₪', TRY: '₺', ZAR: 'R ' };
  const CUR_CENTS = { GBp: ['GBP', 'p'], GBX: ['GBP', 'p'], USX: ['USD', '¢'], ZAc: ['ZAR', 'c'], ILA: ['ILS', ' ag.'] };
  function currency(code) {
    const [main, unit] = CUR_CENTS[code] || [code || 'USD', ''], sign = CUR_SIGN[main] || main + ' ';
    return { code: main, sign, price: s => (unit ? s + unit : sign + s), whole: ['JPY', 'KRW', 'VND', 'CLP', 'IDR'].includes(main) };
  }

  // ── Footer ────────────────────────────────────────────────────────────────
  const FOOT_MKT = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow'], ['^KEYN', 'Keyn Top Rated']];
  const FOOT = [
    ['Product', [['Markets', '/markets'], ['Screener', 'screener.html'], ['Portfolio', 'portfolio.html'], ['Community', 'community.html'], ['Pricing', 'pricing.html']]],
    ['Popular stocks', [['Nvidia', 'NVDA'], ['Apple', 'AAPL'], ['Microsoft', 'MSFT'], ['Amazon', 'AMZN'], ['Tesla', 'TSLA']].map(([n, s]) => [n, 'stock.html?s=' + s])],
    ['Company', [['Contact', 'mailto:support@keyninvest.com'], ['Terms', 'terms.html'], ['Privacy', 'privacy.html']]],
  ];
  function initFooter() {
    if (document.getElementById('kfoot')) return;
    const f = document.createElement('footer'); f.className = 'kfoot'; f.id = 'kfoot';
    f.innerHTML = `<div class="kfoot-in">
      <div class="kfoot-mkt">${FOOT_MKT.map(([s, n]) => `<a href="stock.html?s=${encodeURIComponent(s)}" data-s="${esc(s)}"><span>${esc(n)}</span><b></b><em></em></a>`).join('')}</div>
      <div class="kfoot-main">
        <div class="kfoot-brand"><img src="content/brand/webp/keyn-logo.webp" alt="Keyn" width="346" height="180" loading="lazy" /><p>Every stock, explained in plain words. Built on company filings.</p></div>
        ${FOOT.map(([h, l]) => `<nav aria-label="${h}"${h === 'Popular stocks' ? ' class="kfoot-pop"' : ''}><h2>${h}</h2>${l.map(([n, u]) => `<a href="${u}">${n}</a>`).join('')}</nav>`).join('')}
      </div>
      <div class="kfoot-end"><span>© ${new Date().getFullYear()} Keyn</span><p>Keyn is a research tool, not investment advice. Company filings come from the SEC and short interest from FINRA. Market data may be delayed.</p></div>
    </div>`;
    document.body.appendChild(f);
    // the index figures are only fetched once the footer is close to the screen
    const load = () => fetch('/api/quotes?symbols=' + FOOT_MKT.map(x => encodeURIComponent(x[0])).join(',')).then(r => (r.ok ? r.json() : {})).then(q => {
      f.querySelectorAll('[data-s]').forEach(a => {
        const d = q[a.dataset.s]; if (!d || !isFinite(d.price) || d.price == null) return;
        a.querySelector('b').textContent = Number(d.price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (d.changePct == null || !isFinite(d.changePct)) return;
        const v = +d.changePct.toFixed(2), e = a.querySelector('em'); e.textContent = (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%'; e.className = v > 0 ? 'up' : v < 0 ? 'dn' : '';
      });
    }).catch(() => {});
    if (!('IntersectionObserver' in window)) return load();
    const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: '300px' }); io.observe(f);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  window.KEYN = {
    /** Call once per page after the DOM is ready (activeId = current page). */
    initPage: function (activeId) {
      // Pages from before the redesign may still carry a sidebar host: drop it
      const sidebarHost = document.getElementById('keyn-sidebar-host');
      if (sidebarHost) sidebarHost.remove();

      const host = document.getElementById('keyn-topbar-host');
      if (host) host.outerHTML = buildHeader(activeId);

      document.body.dataset.khActive = activeId || '';
      initSticky();
      initMenu();
      initAccount();
      initSearch();
      initTickerLinks();
      if (host) initFooter();
    },

    auth: auth,
    currency: currency,
    stockCard: stockCard,
    drawCards: drawCards,
    loadCards: loadCards,
  };

})();