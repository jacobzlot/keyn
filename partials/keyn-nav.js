/**
 * Keyn header: the sections and the panel each one opens (partials/keyn-partials.js puts them in the header).
 *
 * A mouse opens a panel by resting on a section, a finger by tapping it, a keyboard with the down arrow. The section's
 * name is a link too, to its main page. Below 1000px the same markup is a sheet with the sections folded up.
 *
 * A panel is links on the left and, on the right, something live: index moves, the sentiment readings, stocks opened
 * lately, analyst moves. Live parts are asked for when their panel first opens, and a panel works without them.
 *
 * window.KEYNIcon(name) -> an <svg>, also used by keyn-search.js
 */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 24 x 24, drawn in lines
  const ICONS = {
    overview: '<path d="M4 19.5V5M4 19.5h16"/><path d="M7.5 15l3.5-4.5 3 2.5L19 7.5"/>',
    map: '<rect x="3.5" y="4.5" width="9" height="15" rx="1.8"/><rect x="15" y="4.5" width="5.5" height="6.5" rx="1.5"/><rect x="15" y="13.5" width="5.5" height="6" rx="1.5"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5z"/>',
    calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.2"/><path d="M4 10.3h16M8.5 3.5v4M15.5 3.5v4"/>',
    news: '<path d="M4 5.5h12.5v12a2 2 0 002 2H6a2 2 0 01-2-2z"/><path d="M16.5 9.5h4v8a2 2 0 01-2 2M7.5 9.5H13M7.5 13H13M7.5 16h3"/>',
    movers: '<path d="M7.5 19V6M3.8 9.7L7.5 6l3.7 3.7M16.5 5v13M12.8 14.3l3.7 3.7 3.7-3.7"/>',
    gauge: '<path d="M4 17a8.5 8.5 0 1116 0"/><path d="M12 15.5l3.5-5"/><circle cx="12" cy="16" r="1.3"/>',
    filter: '<path d="M4 6.5h16M7 12h10M10 17.5h4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    candles: '<path d="M7 4v3M7 15v5M17 4v5M17 17v3"/><rect x="4.5" y="7" width="5" height="8" rx="1.2"/><rect x="14.5" y="9" width="5" height="8" rx="1.2"/>',
    chain: '<rect x="3.5" y="5" width="17" height="14" rx="2.2"/><path d="M3.5 9.7h17M3.5 14.3h17M12 5v14"/>',
    strategy: '<path d="M3.5 16.5h5.5l6-9h5.5"/><path d="M3.5 12h17" stroke-dasharray="1.5 2.8"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.3"/><path d="M12 12h.01"/>',
    wave: '<path d="M3 12c1.8 0 1.8-6 3.6-6s1.8 12 3.6 12 1.8-9 3.6-9 1.8 6 3.6 6 1.8-3 3.6-3"/>',
    briefcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.2"/><path d="M8.5 7.5V6a2 2 0 012-2h3a2 2 0 012 2v1.5M3.5 12.5h17"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3A4 4 0 0013 5.3l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.7l1-1"/>',
    trophy: '<path d="M8 4.5h8v5.5a4 4 0 01-8 0zM8 6.5H4.5c0 3 1.3 4.5 3.7 4.7M16 6.5h3.5c0 3-1.3 4.5-3.7 4.7M12 14v3M8.5 20h7M10 17h4v3h-4z"/>',
    bank: '<path d="M4 9.5L12 4.5l8 5zM6.5 9.5V17M12 9.5V17M17.5 9.5V17M4 19.5h16"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3.2 2.7-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M16 14.2c2.4.1 4 1.7 4.5 4.8"/>',
    heart: '<path d="M12 19.5S4.5 15.2 4.5 9.8A4.1 4.1 0 0112 7.5a4.1 4.1 0 017.5 2.3c0 5.4-7.5 9.7-7.5 9.7z"/>',
    pen: '<path d="M14.8 5.2l4 4M4.5 19.5l1-4.5L15.7 4.8a1.8 1.8 0 012.6 0l.9.9a1.8 1.8 0 010 2.6L9 18.5z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    next: '<path d="M5 12h14M13.5 6.5L19 12l-5.5 5.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    tag: '<path d="M4 11.2V5.5A1.5 1.5 0 015.5 4h5.7a2 2 0 011.4.6l6.8 6.8a2 2 0 010 2.8l-5.2 5.2a2 2 0 01-2.8 0l-6.8-6.8A2 2 0 014 11.2z"/><path d="M8.5 8.5h.01"/>',
    settings: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>',
  };
  const icon = n => `<svg class="ki" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ICONS.list}</svg>`;
  window.KEYNIcon = icon;

  const readJ = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const stockUrl = s => 'stock.html?s=' + encodeURIComponent(s);
  const pct = v => (v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%');
  const dir = v => (v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'dn');
  const num = v => (v == null ? '–' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const recent = () => { const r = readJ('keyn_recent', []); return (Array.isArray(r) ? r : []).map(x => x && x.s).filter(s => typeof s === 'string'); };
  // Charts and options are pages of one stock: the last one opened here, or the S&P 500 fund
  const lastStock = () => recent().find(s => /^[A-Z]{1,5}(-[A-Z])?$/.test(s)) || 'SPY';

  // ── What is in the panels ─────────────────────────────────────────────────
  // Links are [icon, name, what is there, address]. `pages`: the page ids (KEYN.initPage) that light the section up.
  // `live`: the part on the right, see LIVE. `foot`: a row of plain links along the bottom.
  const SECTIONS = home => [
    { id: 'markets', name: 'Markets', href: home, pages: ['dashboard', 'macro'], live: 'indexes',
      groups: [['', [
        ['overview', 'Overview', 'What is moving the market', home],
        ['map', 'Market map', 'Every big stock, sized by value', home + '#map'],
        ['globe', 'Macro', 'Economies on a world map', 'macro.html'],
        ['calendar', 'Earnings calendar', 'Who reports this week', home + '#earnings'],
        ['movers', 'Movers and IPOs', 'Gainers, losers, new listings', home + '#stocks'],
        ['news', 'News', 'Headlines worth knowing', home + '#news'],
      ]]],
      foot: ['Macro', [['Inflation', 'macro.html?i=inflation'], ['GDP growth', 'macro.html?i=gdp-growth'], ['Unemployment', 'macro.html?i=unemployment'], ['Trade balance', 'macro.html?i=trade-balance']]] },
    { id: 'sentiment', name: 'Sentiment', href: 'sentiment.html', pages: ['sentiment'], live: 'sentiment', groups: [] },
    { id: 'tools', name: 'Tools', href: 'screener.html', pages: ['screener'], live: 'screens',
      groups: [['Research', [
        ['filter', 'Stock screener', 'Filter every US stock', 'screener.html'],
        ['plus', 'New screen', 'Start from a blank one', 'screener.html?new'],
        ['candles', 'Charts', 'Full-screen technical charts', () => stockUrl(lastStock()) + '&chart=1#technicals'],
      ]], [() => `Options <em>${esc(lastStock())}</em>`, [
        ['chain', 'Options chain', 'Every contract and its price', () => stockUrl(lastStock()) + '#chain'],
        ['strategy', 'Strategy builder', 'See the profit before you trade', () => stockUrl(lastStock()) + '#strategies'],
        ['target', 'Strategy finder', 'What pays best for your price', () => stockUrl(lastStock()) + '#finder'],
      ]]] },
    { id: 'portfolio', name: 'Portfolio', href: 'portfolio.html', pages: ['portfolio'], live: 'recent',
      groups: [['', [
        ['briefcase', 'Holdings', 'What you own and how it is doing', 'portfolio.html'],
        ['list', 'Lists', 'Stocks you are keeping an eye on', 'portfolio.html#lists'],
        ['link', 'Linked brokerages', 'Bring your holdings in', 'settings.html#kb-settings'],
      ]]] },
    { id: 'community', name: 'Community', href: 'community.html', pages: ['community', 'thesis'], live: 'moves',
      groups: [['', [
        ['trophy', 'Leaderboard', 'Everyone, ranked by results', 'community.html#all'],
        ['bank', 'Wall Street analysts', 'Which firms get it right', 'community.html#firms'],
        ['users', 'Keyn members', 'Investors with a track record', 'community.html#members'],
        ['heart', 'Following', 'Calls from people you follow', 'community.html#following'],
        ['pen', 'Write analysis', 'Make your case for a stock', 'thesis.html'],
      ]]] },
  ];

  // ── Live parts ────────────────────────────────────────────────────────────
  // Answers are shared by the pages of a visit for a minute, so moving around the site asks once
  const FRESH = 60000, flights = {};
  async function getJSON(url) {
    const key = 'keyn_nav:' + url;
    try { const c = JSON.parse(sessionStorage.getItem(key) || 'null'); if (c && Date.now() - c.at < FRESH) return c.data; } catch (e) { /* ask again */ }
    return flights[url] = flights[url] || (async () => {
      const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 12000);
      try {
        const r = await fetch(url, { signal: stop.signal });
        if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
        const data = await r.json();
        try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch (e) { /* full or blocked */ }
        return data;
      } finally { clearTimeout(timer); delete flights[url]; }
    })();
  }

  const INDEXES = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow Jones'], ['^RUT', 'Russell 2000'], ['^VIX', 'VIX'], ['^TNX', '10-year yield']];
  const row = (href, name, sub, v, change) => `<a class="khn-lr" href="${esc(href)}"><span class="khn-lr-n"><b>${esc(name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span>${v}${change}</a>`;
  const skel = n => Array.from({ length: n }, (_, i) => `<div class="khn-lr" aria-hidden="true"><i class="ksk" style="width:${70 + i * 23 % 40}px"></i><i class="ksk" style="width:52px"></i></div>`).join('');
  const BANDS = ['Strong bearish', 'Bearish', 'Neutral', 'Bullish', 'Strong bullish'];
  const band = s => Math.min(4, Math.floor(s / 20));

  const LIVE = {
    indexes: { title: 'US indexes', wait: () => skel(6), async draw() {
      const q = await getJSON('/api/quotes?symbols=' + encodeURIComponent(INDEXES.map(i => i[0]).join(',')));
      return INDEXES.filter(([s]) => q[s] && q[s].price != null).map(([s, n]) =>
        row(stockUrl(s), n, '', `<span class="khn-lr-v">${num(q[s].price)}</span>`, `<span class="khn-lr-c ${dir(q[s].changePct)}">${pct(q[s].changePct)}</span>`)).join('');
    } },
    sentiment: { title: 'Right now', wait: () => skel(2), more: ['Full review', 'sentiment.html'], async draw() {
      const d = await getJSON('/api/sentiment');
      return [['short', 'Short term', 'Measured in weeks'], ['long', 'Long term', 'Measured in months']].filter(([k]) => d[k] && d[k].score != null).map(([k, n, sub]) => {
        const s = d[k].score, z = band(s), was = d[k].month;
        return `<a class="khn-mood" href="sentiment.html#${k}"><span class="khn-mood-t"><span><b>${n}</b>${sub}</span><span class="z${z}"><b>${BANDS[z]}</b>${Math.round(s)} of 100</span></span>
          <span class="khn-scale" aria-hidden="true">${BANDS.map((_, i) => `<i class="z${i}${i === z ? ' on' : ''}"></i>`).join('')}<u style="left:${Math.max(1, Math.min(99, s))}%"></u></span>
          ${was == null ? '' : `<span class="khn-mood-was">${BANDS[band(was)]}, ${Math.round(was)}, a month ago</span>`}</a>`;
      }).join('');
    } },
    screens: { title: 'Popular screens', now: () => [['Top gainers', 'gainers'], ['Reporting this week', 'earnings-week'], ['Top Keyn rated', 'top-keyn'], ['Wall Street favorites', 'street-favorites'],
      ['Insiders buying', 'insiders-buying'], ['Fast growers', 'fast-growers'], ['Unusual volume', 'unusual-volume'],
      ['Wide moats', 'wide-moats'], ['Reliable dividends', 'reliable-dividends']]
      .map(([n, id]) => `<a class="khn-pl" href="screener.html?id=${id}">${n}</a>`).join('') },
    recent: { title: 'Recently viewed', wait: () => skel(Math.min(5, recent().length) || 1), async draw() {
      const syms = recent().slice(0, 5);
      if (!syms.length) return '<p class="khn-none">Stocks you open will show up here.</p>';
      const q = await getJSON('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')));
      return syms.map(s => { const x = q[s] || {}, ix = INDEXES.find(i => i[0] === s);
        return row(stockUrl(s), ix ? ix[1] : s, ix ? '' : x.name || '', '', `<span class="khn-lr-c ${dir(x.changePct)}">${pct(x.changePct)}</span>`); }).join('');
    } },
    moves: { title: 'Latest analyst moves', wait: () => skel(5), more: ['All moves', home => home + '#moves'], async draw() {
      const rows = (await getJSON('/api/analyst-moves')).rows.slice(0, 5);
      return rows.map(r => row(stockUrl(r.s), r.s, r.firm, '', `<span class="khn-lr-c ${r.up ? 'up' : 'dn'}">${r.up ? 'Upgrade' : 'Downgrade'}</span>`)).join('')
        || '<p class="khn-none">No upgrades or downgrades in the last 30 days.</p>';
    } },
  };

  // ── Markup ────────────────────────────────────────────────────────────────
  const val = v => (typeof v === 'function' ? v() : v);
  const CARET = '<svg class="khn-caret" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';
  function panel(s, home) {
    const L = LIVE[s.live], wide = s.groups.length === 1 && s.groups[0][1].length > 5;
    const links = s.groups.map(([h, list]) => `<div class="khn-g">${h ? `<h3>${val(h)}</h3>` : ''}<div class="khn-ls${wide ? ' two' : ''}">${list.map(([ic, n, d, href]) =>
      `<a class="khn-l" href="${esc(val(href))}"><span class="khn-ic">${icon(ic)}</span><span><b>${n}</b><span>${d}</span></span></a>`).join('')}</div></div>`).join('');
    const more = L.more ? `<a class="khn-more" href="${esc(typeof L.more[1] === 'function' ? L.more[1](home) : L.more[1])}">${L.more[0]}${icon('next')}</a>` : '';
    return `<div class="khn-panel${links ? '' : ' solo'}" id="khn-p-${s.id}"><div class="khn-card"><div class="khn-cols">${links ? `<div class="khn-main">${links}</div>` : ''}
      <div class="khn-live" data-live="${s.live}"><h3>${L.title}${more}</h3><div class="khn-live-b">${L.now ? L.now() : L.wait()}</div></div></div>
      ${s.foot ? `<div class="khn-foot"><span>${s.foot[0]}</span>${s.foot[1].map(([n, u]) => `<a href="${u}">${n}</a>`).join('')}</div>` : ''}</div></div>`;
  }
  function html(activeId, home) {
    return `<nav class="khn" id="khn" aria-label="Main">${SECTIONS(home).map(s => {
      const on = s.pages.includes(activeId);
      return `<div class="khn-item${on ? ' active' : ''}" data-id="${s.id}"><a class="khn-top" href="${s.href}" aria-expanded="false" aria-controls="khn-p-${s.id}"${on ? ' aria-current="page"' : ''}>${s.name}${CARET}</a>${panel(s, home)}</div>`;
    }).join('')}</nav>`;
  }

  // ── Opening and closing ───────────────────────────────────────────────────
  function init() {
    const nav = document.getElementById('khn'), kh = document.getElementById('kh'), btn = document.getElementById('kh-menu-btn');
    if (!nav || !kh) return;
    const small = matchMedia('(max-width: 1000px)'), items = [...nav.children], top = it => it.firstElementChild;
    let open = null, timer = null;

    async function fill(it) {
      const box = it.querySelector('.khn-live'), L = LIVE[box.dataset.live], body = box.querySelector('.khn-live-b');
      if (!L.draw || box.dataset.at && Date.now() - box.dataset.at < FRESH) return;
      box.dataset.at = Date.now();
      try { body.innerHTML = await L.draw() || '<p class="khn-none">Not available right now.</p>'; }
      catch (e) {
        console.warn('[header] ' + box.dataset.live + ':', e.message);
        delete box.dataset.at;                     // the next opening tries again
        if (!body.querySelector('a')) body.innerHTML = '<p class="khn-none">Not available right now.</p>';
      }
    }
    // Under its section, moved in when it would pass the edge of the window
    function place(it) {
      const p = it.querySelector('.khn-panel');
      p.style.left = '';
      if (small.matches) return;
      const r = p.getBoundingClientRect(), over = r.right + 16 - document.documentElement.clientWidth;
      if (over > 0) p.style.left = p.offsetLeft - Math.min(over, r.left - 16) + 'px';
    }
    function show(it) {
      clearTimeout(timer);
      if (open === it) return;
      const swap = !!open;                         // from one panel to the next: no animation in between
      if (open) { open.classList.remove('open'); top(open).setAttribute('aria-expanded', 'false'); }
      open = it;
      nav.classList.toggle('swap', swap && !!it);
      if (!it) return;
      it.classList.add('open');
      top(it).setAttribute('aria-expanded', 'true');
      place(it);
      fill(it);
    }
    const later = (it, ms) => { clearTimeout(timer); timer = setTimeout(() => show(it), ms); };
    function sheet(on) {
      kh.classList.toggle('menu-open', on);
      document.documentElement.classList.toggle('kh-sheet', on);
      btn.setAttribute('aria-expanded', String(on));
      btn.setAttribute('aria-label', on ? 'Close menu' : 'Menu');
      show(null);
    }

    items.forEach(it => {
      it.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !small.matches) later(it, open ? 60 : 90); });
      it.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !small.matches) later(null, 220); });
      // a finger can't rest on a section: the first tap opens it, and in the sheet it folds and unfolds
      let touch = false;
      top(it).addEventListener('pointerdown', e => { touch = e.pointerType !== 'mouse'; });
      top(it).addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (small.matches) { if (it.querySelector('.khn-main')) { e.preventDefault(); show(open === it ? null : it); } }
        else if (touch && open !== it) { e.preventDefault(); show(it); }
      });
    });
    nav.addEventListener('keydown', e => {
      const it = e.target.closest('.khn-item'), at = items.indexOf(it), links = [...it.querySelectorAll('.khn-panel a')].filter(a => a.offsetParent), i = links.indexOf(e.target);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (i < 0) { if (e.key === 'ArrowDown') { show(it); const a = [...it.querySelectorAll('.khn-panel a')].find(x => x.offsetParent); if (a) a.focus(); } }
        else if (e.key === 'ArrowUp' && !i) top(it).focus();
        else links[Math.min(links.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))].focus();
      } else if (i < 0 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        const to = items[(at + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length];
        if (open && !small.matches) show(to);
        top(to).focus();
      }
    });
    nav.addEventListener('focusout', e => { if (open && !small.matches && e.relatedTarget && !open.contains(e.relatedTarget)) show(null); });
    nav.addEventListener('click', e => { if (e.target.closest('.khn-panel a') && !e.metaKey && !e.ctrlKey) sheet(false); });   // links within the page don't reload it
    document.addEventListener('pointerdown', e => { if (!e.target.closest('#kh')) { if (kh.classList.contains('menu-open')) sheet(false); else if (open) show(null); } });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (open) { const it = open, inside = it.contains(document.activeElement); show(null); if (inside) top(it).focus(); }
      else if (kh.classList.contains('menu-open')) { sheet(false); btn.focus(); }
    });
    btn.addEventListener('click', () => sheet(!kh.classList.contains('menu-open')));
    small.addEventListener('change', () => sheet(false));
  }

  window.KEYNNav = { html, init };
})();
