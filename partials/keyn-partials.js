/**
 * KEYN Partials — keyn-partials.js
 *
 * Injects the shared top header (logo, search, nav links) into any KEYN page,
 * then wires up search and ticker links. There is no sidebar.
 *
 * Usage — in the page body, where the header goes:
 *
 *   <div id="keyn-topbar-host"></div>
 *
 *   <script src="partials/keyn-partials.js"></script>
 *   <script>KEYN.initPage('portfolio');</script>
 *
 * Page IDs: dashboard | screener | portfolio | laboratory | community | settings | profile
 *           | login | signup | stock
 *
 * Signed-in state: real accounts arrive with F-8. Until then "signed in" means
 * the visitor chose to continue on this device (localStorage keyn_signed_in),
 * and all their data stays in this browser.
 */

(function () {

  // ── Auth state (interim, pre-F-8) ─────────────────────────────────────────
  // The same flag is mirrored into a cookie so the server can send "/" to the
  // dashboard (signed in) or the landing page (signed out) without a redirect.
  const AUTH_KEY = 'keyn_signed_in';
  const setCookie = on => {
    document.cookie = AUTH_KEY + '=' + (on ? '1; max-age=31536000' : '; max-age=0') + '; path=/; SameSite=Lax';
  };
  const auth = {
    signedIn() { try { return localStorage.getItem(AUTH_KEY) === '1'; } catch (e) { return false; } },
    signIn()   { try { localStorage.setItem(AUTH_KEY, '1'); } catch (e) {} setCookie(true); },
    signOut()  { try { localStorage.removeItem(AUTH_KEY); } catch (e) {} setCookie(false); },
  };
  // Keep the cookie in step for visitors who signed in before it existed
  const hasCookie = /(?:^|;\s*)keyn_signed_in=1(?:;|$)/.test(document.cookie);
  if (auth.signedIn() !== hasCookie) setCookie(auth.signedIn());

  // ── Nav links ─────────────────────────────────────────────────────────────
  const NAV_SIGNED_IN = [
    { id: 'screener',   label: 'Screener',   href: 'screener.html'   },
    { id: 'portfolio',  label: 'Portfolio',  href: 'portfolio.html'  },
    { id: 'laboratory', label: 'Laboratory', href: 'laboratory.html' },
    { id: 'community',  label: 'Community',  href: 'community.html'  },
    { id: 'settings',   label: 'Settings',   href: 'settings.html'   },
    { id: 'profile',    label: 'Profile',    href: 'profile.html'    },
  ];
  const NAV_SIGNED_OUT = [
    { id: 'dashboard', label: 'Markets', href: '/markets' },
    { id: 'screener', label: 'Screener', href: 'screener.html' },
    { id: 'login',  label: 'Login',   href: 'login.html'  },
    { id: 'signup', label: 'Sign Up', href: 'signup.html', cls: 'kh-cta' },
  ];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ── HTML builder ──────────────────────────────────────────────────────────
  function buildHeader(activeId) {
    const items = auth.signedIn() ? NAV_SIGNED_IN : NAV_SIGNED_OUT;
    const links = items.map(it =>
      `<a class="kh-link${it.cls ? ' ' + it.cls : ''}${it.id === activeId ? ' active' : ''}" href="${it.href}"` +
      `${it.id === activeId ? ' aria-current="page"' : ''}>${esc(it.label)}</a>`).join('');
    return `
      <header class="kh" id="kh"><div class="kh-inner">
        <a class="kh-logo" href="/" aria-label="KEYN home"><img src="content/brand/svg/keyn-logo-color-dark-text.svg" alt="" class="kh-logo-img" /></a>
        <div class="search-wrap kh-search" id="search-wrap">
          <div class="search-container" id="search-container">
            <div class="search-input-row">
              <img class="search-icon" src="svg/Search.svg" alt="" />
              <input class="search-input" id="search-input" type="text" placeholder="Search"
                     autocomplete="off" aria-label="Search stocks and indexes" />
            </div>
            <div class="search-dropdown" id="search-dropdown"></div>
          </div>
        </div>
        <button class="kh-menu-btn" id="kh-menu-btn" aria-label="Menu" aria-expanded="false">
          <span></span><span></span><span></span>
        </button>
        <nav class="kh-nav" id="kh-nav">${links}</nav>
      </div></header>`;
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

      const lg = logo(item.ticker, 'sr-logo');
      if (lg) row.insertAdjacentHTML('beforeend', lg);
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
          + [0, 1, 2, 3, 4, 5].map(i => `<div class="search-result-row search-skel"><i class="ksk ksk-round sr-logo" style="width:18px;height:18px"></i><span class="sr-ticker">${bar(40 + i * 5 % 12)}</span><span class="sr-name">${bar(110 + i * 37 % 80)}</span><span class="sr-pct">${bar(40)}</span></div>`).join('')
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
          ? 'No matches — press Enter to open ' + query.toUpperCase()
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
  // KEYN.logo(sym, cls) → <img> for a stock/ETF/crypto logo. Hidden until it
  // loads and removed if the source has none, so a missing logo shows nothing.
  function logoURL(sym) {
    if (!sym || /[\^=]/.test(sym)) return null;            // indices, futures, FX
    // app.py picks the provider; bump ?v= when it changes so browsers drop cached redirects
    return '/logo/' + encodeURIComponent(sym) + '?v=2';
  }
  function logo(sym, cls, px) {
    const u = logoURL(sym), sz = px ? ` style="width:${px}px;height:${px}px"` : '';
    return u ? `<span class="klogo ${cls || ''}"${sz}><img src="${u}" alt="" loading="lazy" decoding="async" onload="this.parentNode.classList.add('ok')" onerror="this.parentNode.remove()"></span>` : '';
  }
  function stockCard(d) {
    const sym = d.symbol, pct = d.changePct, dir = cardDir(pct);
    return `<div class="kc" data-ticker="${esc(sym)}" role="link" tabindex="0"${d.note ? ` title="${esc(d.note)}"` : ''}>
      <div class="kc-id">${logo(sym, 'kc-logo')}<div class="kc-l">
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

      initSticky();
      initMenu();
      initSearch();
      initTickerLinks();
    },

    auth: auth,
    stockCard: stockCard,
    logo: logo,
    drawCards: drawCards,
    loadCards: loadCards,
  };

})();