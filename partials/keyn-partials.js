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
    // Stocks/ETFs come from /api/search (all ~11.7k listings in the database).
    // Indexes are a fixed list; their live % is fetched when the dropdown opens.
    const INDEXES = [
      { ticker: '^GSPC', label: 'SPX',  name: 'S&P 500 Index'            },
      { ticker: '^DJI',  label: 'DJIA', name: 'Dow Jones Industrial Avg' },
      { ticker: '^IXIC', label: 'COMP', name: 'Nasdaq Composite'         },
      { ticker: '^RUT',  label: 'RUT',  name: 'Russell 2000'             },
      { ticker: '^NYA',  label: 'NYA',  name: 'NYSE Composite'           },
      { ticker: '^VIX',  label: 'VIX',  name: 'CBOE Volatility Index'    },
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
      else                          el.textContent = item.pct.replace('-', '−') + '%';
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
          Object.assign(it, toItem({ symbol: it.ticker, name: it.name, change_pct: q.changePct }), { label: it.label, why: it.why });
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
      if (item.why) {
        const whyEl = document.createElement('span');
        whyEl.className = 'sr-why';
        whyEl.textContent = item.why;
        row.appendChild(whyEl);
      }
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

    // ── Empty dropdown: recent, for you, most active, markets, screens ─────
    // "For you" comes from /api/search/foryou (foryou.py): stocks and ETFs related to this browser's
    // holdings, lists and recently viewed stocks. Lists and the last answers are kept in sessionStorage,
    // so the dropdown opens filled on the next page.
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
      grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    };
    // Drawings that don't sit in the middle of their 24 x 24 box: how far off (x, y)
    const OFF = { rocket: [0, -1.75], calendar: [0, -0.5], peak: [0, 1.5], flag: [-1, 0.5], layers: [0, 0.5], sprout: [0, 2], star: [0, -0.45], user: [0, 0.5], trend: [-0.25, 0.25], key: [0.25, 0], users: [0, 0.15] };
    // Painted as a mask on a plain box: browsers round an inline <svg> to the screen's pixels by a rule of its own,
    // which put it up to a pixel off its text and highlight
    const icon = n => `<i class="ksd-i" aria-hidden="true" style="--i:url(&quot;data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (OFF[n] || [0, 0]).join(' ') + ' 24 24" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + (ICON[n] || ICON.grid) + '</svg>')}&quot;)"></i>`;
    // Keyn's screens the dropdown can offer: id -> [icon, short name]
    const SCREENS = {
      gainers: ['up', 'Top gainers'], losers: ['down', 'Top losers'], 'earnings-week': ['clock', 'Reporting this week'],
      'unusual-volume': ['pulse', 'Unusual volume'], 'insiders-buying': ['key', 'Insiders buying'],
      'rising-estimates': ['arrow-up', 'Estimates rising'], 'street-favorites': ['users', 'Wall Street favorites'],
      'fast-growers': ['rocket', 'Fast growers'], 'wide-moats': ['shield', 'Wide moats'], 'momentum-leaders': ['trend', 'Momentum leaders'],
      'reliable-dividends': ['calendar', 'Reliable dividends'], 'dividend-growers': ['sprout', 'Dividend growers'],
      'fallen-quality': ['arrow-down', 'Fallen quality'], 'near-highs': ['peak', 'Near 52-week highs'],
      'cheap-profitable': ['coin', 'Cheap and profitable'], 'cash-on-sale': ['cash', 'Cash machines on sale'],
      'most-shorted': ['flag', 'Most shorted'], 'rule-of-40': ['bolt', 'Rule of 40 leaders'], compounders: ['layers', 'Steady compounders'],
      'top-keyn': ['star', 'Top rated'],
    };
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
      const row = odd(25), sc = odd(27), cap = 12 * 0.3636 * d;
      set('--ksd-row', row); set('--ksd-base', Math.round(row / 2 + cap));
      set('--ksd-sc', sc); set('--ksd-scbase', Math.round(sc / 2 + cap));
      set('--ksd-icon', odd(15));
    }
    fitRows();
    window.addEventListener('resize', fitRows);

    const home = { active: null, foryou: null, foryouKey: null, pct: {} };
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
    // live % for the market and recent chips
    let pctAt = 0;
    async function loadChipPct() {
      if (Date.now() - pctAt < 30000) return;
      pctAt = Date.now();
      const syms = [...new Set([...MKT.map(m => m[0]), ...recentSyms()])];
      try {
        const data = await (await fetch('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')))).json();
        syms.forEach(s => { const q = data[s]; if (q && q.changePct != null) home.pct[s] = q.changePct; });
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
    function chipRow(chips, cls) {
      const row = document.createElement('div');
      row.className = 'ksd-chips' + (cls ? ' ' + cls : '');
      row.innerHTML = chips.join('');
      return row;
    }
    const tile = (href, ic, label) => `<a class="ksd-cell ksd-sc" href="${href}">${icon(ic)}<span>${escH(label)}</span></a>`;

    // Six screens, then the two ways on: make your own, see them all
    function screenTiles(sector) {
      const out = [], seen = new Set();
      const put = (key, href, icon, label) => { if (!seen.has(key) && out.length < 6) { seen.add(key); out.push([href, icon, label]); } };
      readJ(localStorage, 'keyn_screens_recent', []).slice(0, 2).forEach(r => {
        if (!r || !r.id) return;
        const known = SCREENS[r.id];
        put(r.id, 'screener.html?id=' + encodeURIComponent(r.id), known ? known[0] : 'user', known ? known[1] : String(r.name || 'My screen').slice(0, 30));
      });
      if (sector && SECTOR_SHORT[sector]) put('top-keyn:' + sector, 'screener.html?id=top-keyn&sector=' + encodeURIComponent(sector), 'star', 'Top rated in ' + SECTOR_SHORT[sector]);
      const fit = sector && SECTOR_SCREEN[sector];
      if (fit) put(fit, 'screener.html?id=' + fit, SCREENS[fit][0], SCREENS[fit][1]);
      const spx = home.pct['^GSPC'], today = spx != null && spx < -0.5 ? 'losers' : 'gainers';
      put(today, 'screener.html?id=' + today, SCREENS[today][0], SCREENS[today][1]);
      put('earnings-week', 'screener.html?id=earnings-week', SCREENS['earnings-week'][0], SCREENS['earnings-week'][1]);
      const day = Math.floor(Date.now() / 864e5);
      for (let k = 0; out.length < 6 && k < ROTATE.length; k++) {
        const id = ROTATE[(day * 2 + k) % ROTATE.length];
        put(id, 'screener.html?id=' + id, SCREENS[id][0], SCREENS[id][1]);
      }
      return out.concat([['screener.html?new', 'plus', 'Custom screen'], ['screener.html', 'next', 'All screens']]).map(t => tile(...t));
    }

    function forYouItems() {
      const f = home.foryou || {}, st = (f.stocks || []).slice(0, 4), et = (f.etfs || []).slice(0, 2);
      const order = [st[0], st[1], et[0], st[2], st[3], et[1]].filter(Boolean);
      return order.map(r => Object.assign(toItem({ symbol: r.symbol, name: r.name, change_pct: r.change_pct }), { why: r.why }));
    }

    function renderHome() {
      if (input.value.trim() !== '') return;
      const active = home.active;
      if (active === null && home.foryou === null) {   // first open: placeholder rows until the lists arrive
        const bar = w => `<i class="ksk" style="width:${w}px"></i>`;
        dropdown.innerHTML = '<div aria-hidden="true"><div class="search-section-label">Most active</div><div class="search-section">'
          + [0, 1, 2, 3, 4, 5].map(i => `<div class="search-result-row search-skel"><span class="sr-ticker">${bar(40 + i * 5 % 12)}</span><span class="sr-name">${bar(110 + i * 37 % 80)}</span><span class="sr-pct">${bar(40)}</span></div>`).join('')
          + '</div></div>';
        return;
      }
      const scrollTop = dropdown.scrollTop;
      dropdown.innerHTML = '';
      const shown = [];

      // Recent: tickers opened lately
      const rec = recentSyms();
      if (rec.length) {
        const clear = document.createElement('button');
        clear.type = 'button'; clear.className = 'ksd-clear'; clear.textContent = 'Clear';
        keepFocus(clear);
        clear.addEventListener('click', e => { e.stopPropagation(); writeJ(localStorage, 'keyn_recent', []); home.foryouKey = null; renderHome(); loadForYou().then(renderHome); });
        const box = document.createElement('div');
        box.appendChild(head('Recent', clear));
        box.appendChild(chipRow(rec.map(s => {
          const lbl = (INDEXES.find(i => i.ticker === s) || {}).label || s, v = home.pct[s];
          return `<a class="ksd-cell ksd-tk" href="${stockHref(s)}"><b>${escH(lbl)}</b>${v != null ? `<span class="${pctCls(v)}">${pctTxt(v)}</span>` : ''}</a>`;
        }), 'ksd-scroll'));
        dropdown.appendChild(box);
      }

      // For you: stocks and ETFs like the ones followed here
      const fy = forYouItems();
      if (fy.length) {
        const sec = makeSection('For you', fy, '', fy.length);
        dropdown.appendChild(sec);
        shown.push(...fy);
      }

      // Most active stocks
      const act = document.createElement('div');
      act.appendChild(head('Most active'));
      const list = document.createElement('div');
      list.className = 'search-section';
      // the ones already shown above are left out
      const above = new Set([...rec, ...fy.map(i => i.ticker)]);
      const busy = (active || []).filter(i => !above.has(i.ticker)).slice(0, fy.length ? 5 : 6);
      if (active === null) list.innerHTML = '<div class="search-result-row search-skel"><span class="sr-ticker"><i class="ksk" style="width:40px"></i></span><span class="sr-name"><i class="ksk" style="width:120px"></i></span></div>';
      else if (!busy.length) list.innerHTML = '<div class="ksd-empty">Not available right now</div>';
      else { busy.forEach(it => list.appendChild(makeRow(it, ''))); shown.push(...busy); }
      act.appendChild(list);
      dropdown.appendChild(act);

      // Markets: four indexes, live, and the way to the rest
      const mk = document.createElement('div');
      mk.appendChild(head('Markets'));
      mk.appendChild(chipRow(MKT.map(([s, name]) => {
        const v = home.pct[s];
        return `<a class="ksd-cell ksd-mt" href="${stockHref(s)}"><span>${escH(name)}</span><b class="${pctCls(v)}">${v != null ? pctTxt(v) : '–'}</b></a>`;
      }).concat(`<a class="ksd-cell ksd-mt ksd-all" href="/markets"><span>All markets</span>${icon('next')}</a>`), 'ksd-mkt'));
      dropdown.appendChild(mk);

      // Screens: recently used, fit to the followed stocks' sector, then today's and a daily rotation
      const sc = document.createElement('div');
      sc.appendChild(head('Screens'));
      sc.appendChild(chipRow(screenTiles(home.foryou && home.foryou.sector), 'ksd-scr'));
      dropdown.appendChild(sc);

      dropdown.querySelectorAll('a.ksd-cell').forEach(a => a.addEventListener('click', e => e.stopPropagation()));
      dropdown.scrollTop = scrollTop;
      lastResults = shown;
      refreshLive(shown);
    }

    function renderTrending() {
      renderHome();
      Promise.all([loadActive().then(renderHome), loadForYou().then(renderHome), loadChipPct().then(renderHome)]);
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