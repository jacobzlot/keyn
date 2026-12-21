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
  // The flag is mirrored into a cookie so the server can send "/" to the dashboard
  // (signed in) or the landing page (signed out) without a redirect.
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
  const AV_COLORS = ['#0a7f54', '#2563eb', '#7c3aed', '#c2410c', '#0e7490', '#b91c1c', '#4d7c0f', '#be185d', '#475467', '#a16207'];   // same as keyn-community.js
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
        <a class="kh-logo" href="${signed ? '/' : '/markets'}" aria-label="Keyn markets"><img src="content/brand/svg/keyn-logo-color-dark-text.svg" alt="" class="kh-logo-img" /></a>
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

    // ── Data ────────────────────────────────────────────────────────────────
    // Stocks/ETFs come from /api/search (all ~11.7k listings in the database).
    // Indexes are a fixed list; their live % is fetched when the dropdown opens.
    const INDEXES = [
      { ticker: '^GSPC', label: 'SPX',  name: 'S&P 500 Index'            },
      { ticker: '^DJI',  label: 'DJIA', name: 'Dow Jones Industrial Avg' },
      { ticker: '^IXIC', label: 'COMP', name: 'Nasdaq Composite'         },
      { ticker: '^RUT',  label: 'RUT',  name: 'Russell 2000'             },
      { ticker: '^NYA',  label: 'NYA',  name: 'NYSE Composite'           },
      { ticker: '^VIX',  label: 'VIX',  name: 'CBOE Volatility Index'    },
      { ticker: '^KEYN', label: 'KEYN', name: 'KEYN Top Rated'           },
    ];
    let indexPct = {};
    let indexLoaded = false;
    let trending = null;
    let reqId = 0;
    let debounce = null;
    let lastResults = [];

    function toItem(r) {
      const pct = r.change_pct;
      return {
        ticker: r.symbol, name: r.name || r.symbol,
        pct: pct == null ? '' : pct.toFixed(2),
        dir: pct == null || Math.abs(pct) < 0.005 ? 'flat' : (pct > 0 ? 'up' : 'dn'),
      };
    }

    async function loadIndexes() {
      if (indexLoaded) return;
      indexLoaded = true;
      try {
        const res = await fetch('/api/quotes?symbols=' + encodeURIComponent(INDEXES.map(i => i.ticker).join(',')));
        const data = await res.json();
        INDEXES.forEach(i => { const q = data[i.ticker]; if (q && q.changePct != null) indexPct[i.ticker] = q.changePct; });
        if (container.classList.contains('open') && input.value.trim()) renderFiltered(input.value.trim());
      } catch (e) { indexLoaded = false; }
    }

    function indexItems(query) {
      const q = query.toLowerCase();
      return INDEXES.filter(i => i.label.toLowerCase().includes(q) || i.name.toLowerCase().includes(q))
        .map(i => toItem({ symbol: i.ticker, name: i.name, change_pct: indexPct[i.ticker] }))
        .map((it, k) => Object.assign(it, { label: INDEXES.find(x => x.ticker === it.ticker).label }));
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

    function setPct(el, item) {
      el.className = 'sr-pct ' + item.dir;
      if (item.pct === '')          el.textContent = '';
      else if (item.dir === 'up')   el.textContent = '+' + item.pct + '%';
      else                          el.textContent = item.pct + '%';
    }

    // The database % is from the last batch refresh; swap in live quotes for the rows shown
    let liveTimer = null;
    async function refreshLive(items) {
      clearTimeout(liveTimer);
      const syms = [...new Set(items.filter(i => !i.ticker.startsWith('^')).map(i => i.ticker))].slice(0, 20);
      if (!syms.length) return;
      try {
        const res = await fetch('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')));
        const data = await res.json();
        if (lastResults !== items) return;   // dropdown changed meanwhile
        items.forEach(it => {
          const q = data[it.ticker];
          if (!q || q.changePct == null) return;
          Object.assign(it, toItem({ symbol: it.ticker, name: it.name, change_pct: q.changePct }), { label: it.label });
          dropdown.querySelectorAll('.search-result-row').forEach(r => {
            if (r.dataset.ticker === it.ticker) setPct(r.querySelector('.sr-pct'), it);
          });
        });
      } catch (e) { /* keep the stored % */ }
      if (container.classList.contains('open') && lastResults === items) liveTimer = setTimeout(() => refreshLive(items), 15000);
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

      const pctEl = document.createElement('span');
      setPct(pctEl, item);

      row.appendChild(tickerEl);
      row.appendChild(nameEl);
      row.appendChild(pctEl);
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
        more.textContent = 'Show More';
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

    async function renderTrending() {
      dropdown.innerHTML = '';
      if (trending === null) {
        // first open: placeholder rows (skeleton) until the list arrives
        const bar = w => `<i class="ksk" style="width:${w}px"></i>`;
        dropdown.innerHTML = '<div aria-hidden="true"><div class="search-section-label">Most active</div><div class="search-section">'
          + [0, 1, 2, 3, 4, 5].map(i => `<div class="search-result-row search-skel"><span class="sr-ticker">${bar(40 + i * 5 % 12)}</span><span class="sr-name">${bar(110 + i * 37 % 80)}</span><span class="sr-pct">${bar(40)}</span></div>`).join('')
          + '</div></div>';
        try {
          const res = await fetch('/api/search');
          trending = ((await res.json()).results || []).map(toItem);
        } catch (e) { trending = []; }
      }
      if (input.value.trim() !== '') return;  // user typed meanwhile
      dropdown.innerHTML = '';
      lastResults = trending;
      const sec = makeSection('Most active', trending, '', 6);
      if (sec) dropdown.appendChild(sec);
      refreshLive(trending);
    }

    function draw(query, stocks) {
      dropdown.innerHTML = '';
      lastResults = stocks;
      input.dataset.q = query;
      const stockSec = makeSection('Stocks & ETFs', stocks, query, 6);
      if (stockSec) dropdown.appendChild(stockSec);
      const idxSec = makeSection('Market indexes', indexItems(query), query, 3);
      if (idxSec) dropdown.appendChild(idxSec);
      if (!stockSec && !idxSec) {
        const empty = document.createElement('div');
        empty.className = 'search-section-label';
        empty.textContent = /^[A-Za-z0-9.^=-]{1,12}$/.test(query)
          ? 'No matches – press Enter to open ' + query.toUpperCase()
          : 'No results';
        dropdown.appendChild(empty);
      }
      refreshLive(stocks);
    }

    function renderFiltered(query) {
      const id = ++reqId;
      clearTimeout(debounce);
      debounce = setTimeout(async () => {
        let stocks = [];
        try {
          const res = await fetch('/api/search?q=' + encodeURIComponent(query));
          stocks = ((await res.json()).results || []).map(toItem);
        } catch (e) { /* offline: show indexes only */ }
        if (id === reqId) draw(query, stocks);
      }, 150);
    }

    function openSearch() {
      loadIndexes();
      container.classList.add('open');
      wrap.classList.add('active');
      input.focus();
      if (input.value.trim() === '') renderTrending();
      else renderFiltered(input.value.trim());
    }

    function closeSearch() {
      clearTimeout(liveTimer);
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

    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeSearch(); input.blur(); }
      if (e.key === 'Enter') {
        const q = input.value.trim();
        if (!q) return;
        const exact = lastResults.find(r => r.ticker.toUpperCase() === q.toUpperCase().replace('.', '-'));
        if (exact) goTo(exact.ticker);
        else if (lastResults.length && input.dataset.q === q) goTo(lastResults[0].ticker);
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
    },

    auth: auth,
    stockCard: stockCard,
    drawCards: drawCards,
    loadCards: loadCards,
  };

})();