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
 * Page IDs: dashboard | portfolio | laboratory | community | settings | profile
 *           | login | signup | stock
 *
 * Signed-in state: real accounts arrive with F-8. Until then "signed in" means
 * the visitor chose to continue on this device (localStorage keyn_signed_in),
 * and all their data stays in this browser.
 */

(function () {

  // ── Auth state (interim, pre-F-8) ─────────────────────────────────────────
  const AUTH_KEY = 'keyn_signed_in';
  const auth = {
    signedIn() { try { return localStorage.getItem(AUTH_KEY) === '1'; } catch (e) { return false; } },
    signIn()   { try { localStorage.setItem(AUTH_KEY, '1'); } catch (e) {} },
    signOut()  { try { localStorage.removeItem(AUTH_KEY); } catch (e) {} },
  };

  // ── Nav links ─────────────────────────────────────────────────────────────
  const NAV_SIGNED_IN = [
    { id: 'portfolio',  label: 'Portfolio',  href: 'portfolio.html'  },
    { id: 'laboratory', label: 'Laboratory', href: 'laboratory.html' },
    { id: 'community',  label: 'Community',  href: 'community.html'  },
    { id: 'settings',   label: 'Settings',   href: 'settings.html'   },
    { id: 'profile',    label: 'Profile',    href: 'profile.html'    },
  ];
  const NAV_SIGNED_OUT = [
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
        <a class="kh-logo" href="/" aria-label="KEYN home">ke<img src="content/keyn-y.png" alt="" class="kh-logo-y" />n</a>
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
  // optional overrides: { changePct, note }. KEYN.drawCards(root) draws the
  // sparklines after the HTML is in the page. KEYN.loadCards(symbols) fetches.
  const cardPct = v => (v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%');
  const cardDir = v => (v == null || Math.abs(v) < 0.005 ? 'flat' : v > 0 ? 'up' : 'dn');
  function cardPrice(v) {
    if (v == null) return '';
    if (Math.abs(v) >= 1) return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return '$' + v.toFixed(4);
  }
  function hueOf(sym) {
    let h = 0;
    for (const c of sym) h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  }
  function stockCard(d) {
    const sym = d.symbol, pct = d.changePct, dir = cardDir(pct);
    const sc = d.score, tone = sc == null ? '' : sc <= 3 ? 'lo' : sc >= 8 ? 'hi' : 'mid';
    const spark = (d.spark || []).length > 1
      ? `<canvas class="kc-spark" data-spark="${esc(JSON.stringify(d.spark))}" data-ref="${d.prevClose ?? ''}" data-dir="${dir}"></canvas>`
      : '<div class="kc-spark kc-spark-none"></div>';
    return `<div class="kc" data-ticker="${esc(sym)}" role="link" tabindex="0">
      <div class="kc-head">
        <span class="kc-mono" style="--h:${hueOf(sym)}">${esc(sym.charAt(0))}</span>
        <div class="kc-id"><div class="kc-tk">${esc(sym)}</div><div class="kc-name">${esc(d.name || sym)}</div></div>
        ${sc != null ? `<span class="kc-score kc-score-${tone}" title="KEYN Score ${sc} of 10">${sc}</span>` : ''}
      </div>
      ${spark}
      <div class="kc-foot"><span class="kc-price">${cardPrice(d.price)}</span><span class="kc-chg ${dir}">${cardPct(pct)}</span></div>
      ${d.note ? `<div class="kc-note">${esc(d.note)}</div>` : ''}
    </div>`;
  }
  function drawCards(root) {
    (root || document).querySelectorAll('canvas.kc-spark').forEach(cv => {
      const pts = JSON.parse(cv.dataset.spark || '[]');
      const ref = cv.dataset.ref === '' ? null : +cv.dataset.ref;
      const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      if (!r.width || pts.length < 2) return;
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      const ctx = cv.getContext('2d'), w = r.width, h = r.height;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const lo = Math.min(...pts, ref ?? Infinity), hi = Math.max(...pts, ref ?? -Infinity);
      const span = hi - lo || 1, pad = 3;
      const x = i => (i / (pts.length - 1)) * w, y = v => pad + (1 - (v - lo) / span) * (h - pad * 2);
      const color = cv.dataset.dir === 'dn' ? '#ff4d4d' : cv.dataset.dir === 'up' ? '#2bff00' : '#c9c9cf';
      if (ref != null) {                      // previous close: faint dashed baseline
        ctx.setLineDash([2, 3]); ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, y(ref)); ctx.lineTo(w, y(ref)); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p)) : ctx.moveTo(x(i), y(p))));
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, color + '40'); g.addColorStop(1, color + '00');
      ctx.fillStyle = g; ctx.fill();
    });
  }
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
    drawCards: drawCards,
    loadCards: loadCards,
  };

})();