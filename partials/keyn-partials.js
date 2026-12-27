/**
 * Keyn Partials – keyn-partials.js
 *
 * Injects the shared top header (logo, sections, search, account) into any Keyn page and wires up ticker links
 * and the footer. The sections and their panels are keyn-nav.js, search is keyn-search.js; load both before this.
 *
 * Usage – in the page body, where the header goes:
 *
 *   <div id="keyn-topbar-host"></div>
 *
 *   <script src="partials/keyn-nav.js"></script>
 *   <script src="partials/keyn-search.js"></script>
 *   <script src="partials/keyn-partials.js"></script>
 *   <script>KEYN.initPage('portfolio');</script>
 *
 * Page IDs: dashboard | macro | sentiment | screener | portfolio | community | thesis | settings | profile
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
  // Visitors: one control with both ways in. Members: the avatar menu.
  const JOIN = '<div class="kh-join"><a class="kh-login" href="login.html">Log in</a><a class="kh-cta" href="signup.html">Sign up</a></div>';
  function buildHeader(activeId) {
    const signed = auth.signedIn(), home = signed ? '/' : '/markets';
    return `
      <header class="kh" id="kh"><div class="kh-inner">
        <a class="kh-logo" href="${home}" aria-label="Keyn markets"><img src="content/brand/webp/keyn-logo.webp" alt="" width="346" height="180" class="kh-logo-img" /></a>
        ${window.KEYNNav.html(activeId, home)}
        <div class="kh-right">
          ${window.KEYNSearch.html()}
          ${signed ? accountMenu(activeId) : JOIN}
          <button type="button" class="kh-menu-btn" id="kh-menu-btn" aria-label="Menu" aria-expanded="false" aria-controls="khn"><span></span><span></span></button>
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
  const FOOT = [
    ['Product', [['Markets', '/markets'], ['Sentiment', 'sentiment.html'], ['Macro', 'macro.html'], ['Screener', 'screener.html'], ['Portfolio', 'portfolio.html'], ['Community', 'community.html'], ['Pricing', 'pricing.html']]],
    ['Company', [['Contact', 'mailto:support@keyninvest.com'], ['Terms', 'terms.html'], ['Privacy', 'privacy.html']]],
  ];
  function initFooter() {
    if (document.getElementById('kfoot')) return;
    const f = document.createElement('footer'); f.className = 'kfoot'; f.id = 'kfoot';
    f.innerHTML = `<div class="kfoot-in">
      <div class="kfoot-main">
        <div class="kfoot-brand"><img src="content/brand/webp/keyn-logo.webp" alt="Keyn" width="346" height="180" loading="lazy" /><p>Every stock, explained in plain words. Built on company filings.</p></div>
        ${FOOT.map(([h, l]) => `<nav aria-label="${h}"><h2>${h}</h2>${l.map(([n, u]) => `<a href="${u}">${n}</a>`).join('')}</nav>`).join('')}
      </div>
      <div class="kfoot-end"><span>© ${new Date().getFullYear()} Keyn</span><p>Keyn is a research tool, not investment advice. Company filings come from the SEC and short interest from FINRA. Market data may be delayed.</p></div>
    </div>`;
    document.body.appendChild(f);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  window.KEYN = {
    /** Call once per page after the DOM is ready (activeId = current page). */
    initPage: function (activeId) {
      // Pages from before the redesign may still carry a sidebar host: drop it
      const sidebarHost = document.getElementById('keyn-sidebar-host');
      if (sidebarHost) sidebarHost.remove();

      window.KEYNSearch.rememberView();       // first: the header links to charts and options of the stock on show
      const host = document.getElementById('keyn-topbar-host');
      if (host) host.outerHTML = buildHeader(activeId);

      document.body.dataset.khActive = activeId || '';
      initSticky();
      window.KEYNNav.init();
      initAccount();
      window.KEYNSearch.init();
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