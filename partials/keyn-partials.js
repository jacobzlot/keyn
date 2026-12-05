/**
 * KEYN Partials — keyn-partials.js
 *
 * Injects the shared sidebar and topbar into any KEYN page,
 * then wires up nav routing and the full search bar.
 *
 * Usage — add ONE call at the bottom of each page's <body>:
 *
 *   <div id="keyn-sidebar-host"></div>
 *   …inside .right-pane…
 *   <div id="keyn-topbar-host"></div>
 *
 *   <script src="partials/keyn-partials.js"></script>
 *   <script>KEYN.initPage('portfolio');</script>
 *
 * Valid page IDs:
 *   dashboard | portfolio | laboratory | timemachine | shortlists | community | settings
 */

(function () {

  // ── Nav item definitions ──────────────────────────────────────────────────
  const NAV_ITEMS = [
    { id: 'dashboard',   label: 'Dashboard',   href: 'home.html',      icon: 'Dashboard'   },
    { id: 'portfolio',   label: 'Portfolio',   href: 'portfolio.html', icon: 'Portfolio'   },
    { id: 'laboratory',  label: 'Laboratory',  href: null,             icon: 'Laboratory'  },
    { id: 'timemachine', label: 'Time Machine',href: null,             icon: 'Time Machine'},
    { id: 'shortlists',  label: 'Shortlists',  href: null,             icon: 'Shortlists'  },
    { id: 'community',   label: 'Community',   href: null,             icon: 'Community'   },
    { id: 'settings',    label: 'Settings',    href: null,             icon: 'Settings'    },
  ];

  // ── HTML builders ─────────────────────────────────────────────────────────

  function buildSidebar(activeId) {
    const navHTML = NAV_ITEMS.map(item => {
      const active  = item.id === activeId;
      const iconSrc = `svg/${item.icon} ${active ? 'Active' : 'Inactive'}.svg`;
      const href    = item.href ? `data-href="${item.href}"` : '';
      return `
        <div class="nav-item${active ? ' active' : ''}" ${href}>
          <div class="active-indicator"></div>
          <img class="nav-icon"
               src="${iconSrc}"
               data-active="svg/${item.icon} Active.svg"
               data-inactive="svg/${item.icon} Inactive.svg"
               alt="${item.label}" />
          <span class="nav-label">${item.label}</span>
        </div>`;
    }).join('');

    return `
      <aside class="sidebar">
        <div class="logo-wrap">
          <img src="content/Keyn-Logo.png" alt="Keyn" class="logo-img" />
        </div>
        <nav class="nav" id="main-nav">${navHTML}</nav>
      </aside>`;
  }

  function buildTopbar() {
    return `
      <div class="topbar">
        <div class="search-wrap" id="search-wrap">
          <div class="search-spacer"></div>
          <div class="search-container" id="search-container">
            <div class="search-input-row">
              <img class="search-icon" src="svg/Search.svg" alt="search" />
              <input class="search-input"
                     id="search-input"
                     type="text"
                     placeholder="Search"
                     autocomplete="off" />
            </div>
            <div class="search-dropdown" id="search-dropdown"></div>
          </div>
        </div>
        <div class="profile-area">
          <span class="username">@jacobzlot</span>
          <div class="avatar">JZ</div>
        </div>
      </div>`;
  }

  // ── Nav click handler ─────────────────────────────────────────────────────

  function initNav() {
    document.querySelectorAll('#main-nav .nav-item').forEach(item => {
      item.addEventListener('click', () => {
        const href = item.dataset.href;
        if (href) window.location.href = href;
      });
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

    function makeRow(item, query) {
      const row = document.createElement('div');
      row.className = 'search-result-row';
      row.addEventListener('click', e => { e.stopPropagation(); goTo(item.ticker); });

      const tickerEl = document.createElement('span');
      tickerEl.className = 'sr-ticker';
      tickerEl.appendChild(highlight(item.label || item.ticker, query));

      const nameEl = document.createElement('span');
      nameEl.className = 'sr-name';
      nameEl.appendChild(highlight(item.name, query));

      const pctEl = document.createElement('span');
      pctEl.className = 'sr-pct ' + item.dir;
      if (item.pct === '')          pctEl.textContent = '';
      else if (item.dir === 'flat') pctEl.textContent = item.pct + '%';
      else if (item.dir === 'up')   pctEl.textContent = (item.pct.startsWith('+') ? '' : '+') + item.pct + '%';
      else                          pctEl.textContent = item.pct + '%';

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
  }

  // ── Public API ────────────────────────────────────────────────────────────

  window.KEYN = {
    /**
     * Call once per page after the DOM is ready.
     * @param {string} activeId  The nav item ID for the current page.
     */
    initPage: function (activeId) {
      // Inject sidebar
      const sidebarHost = document.getElementById('keyn-sidebar-host');
      if (sidebarHost) sidebarHost.outerHTML = buildSidebar(activeId);

      // Inject topbar
      const topbarHost = document.getElementById('keyn-topbar-host');
      if (topbarHost) topbarHost.outerHTML = buildTopbar();

      // Wire up nav + search after injection
      initNav();
      initSearch();
      initTickerLinks();
    },
  };

})();