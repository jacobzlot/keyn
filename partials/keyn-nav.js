/**
 * Keyn header: the sections and the one sheet they share (partials/keyn-partials.js puts both in the header).
 *
 * The sheet is part of the header and as wide as the window. A mouse opens it by resting on a section, a finger by tapping
 * one, a keyboard with the down arrow; going from section to section changes what it holds and slides the violet marker
 * along. A section's name is a link too, to its main page. What is live comes first (the S&P 500's day, the sentiment
 * reading, the stock last opened, analyst moves), then everything the section has. Live parts are asked for when they are
 * first shown, and the links work without them. Below 1000px the same markup is the whole menu.
 *
 * window.KEYNIcon(name) -> an <svg>, also used by keyn-search.js
 */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 24 x 24, drawn in lines
  const ICONS = {
    overview: '<path d="M4 19.5V5M4 19.5h16"/><path d="M7.5 15l3.5-4.5 3 2.5L19 7.5"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5z"/>',
    calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.2"/><path d="M4 10.3h16M8.5 3.5v4M15.5 3.5v4"/>',
    gauge: '<path d="M4 17a8.5 8.5 0 1116 0"/><path d="M12 15.5l3.5-5"/><circle cx="12" cy="16" r="1.3"/>',
    filter: '<path d="M4 6.5h16M7 12h10M10 17.5h4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    briefcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.2"/><path d="M8.5 7.5V6a2 2 0 012-2h3a2 2 0 012 2v1.5M3.5 12.5h17"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
    trophy: '<path d="M8 4.5h8v5.5a4 4 0 01-8 0zM8 6.5H4.5c0 3 1.3 4.5 3.7 4.7M16 6.5h3.5c0 3-1.3 4.5-3.7 4.7M12 14v3M8.5 20h7M10 17h4v3h-4z"/>',
    bank: '<path d="M4 9.5L12 4.5l8 5zM6.5 9.5V17M12 9.5V17M17.5 9.5V17M4 19.5h16"/>',
    pen: '<path d="M14.8 5.2l4 4M4.5 19.5l1-4.5L15.7 4.8a1.8 1.8 0 012.6 0l.9.9a1.8 1.8 0 010 2.6L9 18.5z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    next: '<path d="M5 12h14M13.5 6.5L19 12l-5.5 5.5"/>',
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

  // Columns are [title, links], a link [name, address, what is there]; or [title, name of a live list], see LISTS.
  // `lead`: the live part, see LEAD. `pages`: the page ids (KEYN.initPage) that light the section up.
  const SECTIONS = home => { const last = lastStock(), stock = stockUrl(last); return [
    { id: 'markets', name: 'Markets', href: home, pages: ['dashboard', 'macro'], lead: 'index', cols: [
      ['Today', [['Overview', home, 'What is moving the market'], ['Market map', home + '#map', 'Every big stock, sized by value'], ['Earnings calendar', home + '#earnings', 'Who reports this week'],
        ['Movers and IPOs', home + '#stocks', 'Gainers, losers, new listings'], ['News', home + '#news', 'Headlines worth knowing']]],
      ['Economy', [['World map', 'macro.html', 'Every country, side by side'], ['Inflation', 'macro.html?i=inflation'], ['GDP growth', 'macro.html?i=gdp-growth'], ['Unemployment', 'macro.html?i=unemployment'], ['Trade balance', 'macro.html?i=trade-balance']]],
      ['Indexes', 'indexes']] },
    { id: 'sentiment', name: 'Sentiment', href: 'sentiment.html', pages: ['sentiment'], lead: 'mood', cols: [['Most bullish signs', 'good'], ['Most bearish signs', 'bad']] },
    { id: 'tools', name: 'Tools', href: 'screener.html', pages: ['screener'], lead: 'stock', cols: [
      ['Research', [['Stock screener', 'screener.html', 'Filter every US stock'], ['New screen', 'screener.html?new', 'Start from a blank one'], ['Charts', stock + '&chart=1#technicals', 'Full-screen technical charts']]],
      ['Options for ' + last, [['Options chain', stock + '#chain', 'Every contract and its price'], ['Strategy builder', stock + '#strategies', 'See the profit before you trade'], ['Strategy finder', stock + '#finder', 'What pays best for your price']]],
      ['Popular screens', [['Top gainers', 'screener.html?id=gainers'], ['Reporting this week', 'screener.html?id=earnings-week'], ['Top Keyn rated', 'screener.html?id=top-keyn'], ['Wall Street favorites', 'screener.html?id=street-favorites'],
        ['Insiders buying', 'screener.html?id=insiders-buying'], ['Fast growers', 'screener.html?id=fast-growers'], ['Reliable dividends', 'screener.html?id=reliable-dividends']]]] },
    { id: 'portfolio', name: 'Portfolio', href: 'portfolio.html', pages: ['portfolio'], lead: 'recent', cols: [
      ['Yours', [['Holdings', 'portfolio.html', 'What you own and how it is doing'], ['Lists', 'portfolio.html#lists', 'Stocks you are keeping an eye on']]],
      ['Connect', [['Linked brokerages', 'settings.html#kb-settings', 'Bring your holdings in']]]] },
    { id: 'community', name: 'Community', href: 'community.html', pages: ['community', 'thesis'], lead: 'moves', cols: [
      ['Who gets it right', [['Leaderboard', 'community.html#all', 'Everyone, ranked by results'], ['Wall Street analysts', 'community.html#firms', 'Firms, scored on their calls'], ['Keyn members', 'community.html#members', 'Investors with a track record']]],
      ['Take part', [['Following', 'community.html#following', 'Calls from people you follow'], ['Write analysis', 'thesis.html', 'Make your case for a stock']]]] },
  ]; };

  // ── Live parts ──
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

  const quotes = syms => getJSON('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')));
  const INDEXES = [['^IXIC', 'Nasdaq'], ['^DJI', 'Dow Jones'], ['^RUT', 'Russell 2000'], ['^VIX', 'VIX'], ['^TNX', '10-year yield']];
  const NAMES = { '^GSPC': 'S&P 500', '^IXIC': 'Nasdaq', '^DJI': 'Dow Jones', '^RUT': 'Russell 2000', '^VIX': 'VIX' };
  const short = n => String(n || '').replace(/,? (?:Incorporated|Inc|Corporation|Corp|Limited|Ltd|PLC)\.?$/i, '');
  const row = (href, name, sub, v, change, cls) => `<a class="khn-r" href="${esc(href)}"><b>${esc(name)}</b><span>${esc(sub)}</span>${v === '' ? '' : `<i>${v}</i>`}<em class="${cls}">${change}</em></a>`;

  // The day as a line over the previous close, along the trading day: a morning's line ends part way
  function spark(ts, close, prev, hours, up) {
    const pts = ts.map((t, i) => [t, close[i]]).filter(p => p[1] != null), W = 400, H = 104;
    if (pts.length < 2) return '';
    const day = hours && pts[0][0] >= hours.start && hours.end > hours.start ? hours : { start: pts[0][0], end: pts[pts.length - 1][0] };
    const v = pts.map(p => p[1]).concat(prev || []), lo = Math.min(...v), hi = Math.max(...v);
    const x = t => (Math.min(1, (t - day.start) / (day.end - day.start)) * W).toFixed(1), y = c => (H - 6 - (c - lo) / (hi - lo || 1) * (H - 14)).toFixed(1);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]) + ' ' + y(p[1])).join('');
    return `<svg class="khn-spark ${up}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="f" d="${line}L${x(pts[pts.length - 1][0])} ${H}L${x(pts[0][0])} ${H}Z"/>${prev ? `<path class="p" d="M0 ${y(prev)}H${W}"/>` : ''}<path class="l" d="${line}"/></svg>`;
  }
  // "today" only on the day itself: on a weekend the last move is Friday's
  const nyDay = (d, o) => d.toLocaleDateString('en-US', { timeZone: 'America/New_York', ...o });
  const when = t => (!t ? '' : nyDay(new Date(t * 1000)) === nyDay(new Date()) ? 'today' : nyDay(new Date(t * 1000), { weekday: 'long' }));
  async function day(sym, name) {
    const [q, c] = await Promise.all([quotes([sym]), getJSON(`/api/chart?symbol=${encodeURIComponent(sym)}&interval=5m&range=1d&hours=regular`).catch(() => null)]), x = q[sym];
    if (!x || x.price == null) return '';
    const d = c && c.chart && c.chart.result && c.chart.result[0], ts = (d && d.timestamp) || [], up = dir(x.changePct);
    return `<a class="khn-day" href="${esc(stockUrl(sym))}"><span class="khn-n">${esc(name || short(x.name))}</span><strong>${num(x.price)}</strong><em class="${up}">${pct(x.changePct)} ${when(ts[ts.length - 1])}</em>${
      ts.length ? spark(ts, d.indicators.quote[0].close || [], d.meta.chartPreviousClose, (d.meta.currentTradingPeriod || {}).regular, up) : ''}</a>`;
  }
  const BANDS = ['Strong bearish', 'Bearish', 'Neutral', 'Bullish', 'Strong bullish'], band = s => Math.min(4, Math.floor(s / 20));
  const LEAD = {
    index: () => day('^GSPC', 'S&P 500'),
    stock: () => { const s = lastStock(); return day(s, s === 'SPY' ? 'S&P 500 ETF (SPY)' : ''); },
    async mood() {
      const d = await getJSON('/api/sentiment'), has = k => d[k] && d[k].score != null, says = [has('short') && BANDS[band(d.short.score)] + ' over weeks', has('long') && BANDS[band(d.long.score)] + ' over months'].filter(Boolean);
      if (!says.length) return '';
      if (says[1]) says[1] = says[1].toLowerCase();
      const scale = (n, s, k) => `<a class="khn-scale" href="sentiment.html#${k}"><span><b>${n}</b>${Math.round(s)} of 100</span><span class="khn-bar" aria-hidden="true">${BANDS.map((_, i) => `<i class="z${i}${i === band(s) ? ' on' : ''}"></i>`).join('')}<u style="left:${Math.max(1, Math.min(99, s))}%"></u></span></a>`;
      return `<p class="khn-say">${says.join(', ')}</p>${has('short') ? scale('Short term', d.short.score, 'short') : ''}${has('long') ? scale('Long term', d.long.score, 'long') : ''}<a class="khn-go" href="sentiment.html">Read the full review${icon('next')}</a>`;
    },
    async recent() {
      const syms = recent().slice(0, 5);
      if (!syms.length) return '<h3>Recently viewed</h3><p class="khn-none">Stocks you open will show up here.</p>';
      const q = await quotes(syms);
      return '<h3>Recently viewed</h3>' + syms.map(s => { const x = q[s] || {}; return row(stockUrl(s), NAMES[s] || s, NAMES[s] ? '' : short(x.name), num(x.price), pct(x.changePct), dir(x.changePct)); }).join('');
    },
    async moves() {
      const rows = (await getJSON('/api/analyst-moves')).rows.slice(0, 5);
      return '<h3>Latest analyst moves</h3>' + (rows.map(r => row(stockUrl(r.s), r.s, r.firm, '', r.up ? 'Upgrade' : 'Downgrade', r.up ? 'up' : 'dn')).join('') || '<p class="khn-none">None in the last 30 days.</p>');
    },
  };
  // The indicators furthest to one side
  async function signs(good) {
    const d = await getJSON('/api/sentiment'), all = ['short', 'long'].flatMap(k => ((d[k] && d[k].groups) || []).flatMap(g => g.items));
    return all.filter(i => i.pct != null && (good ? i.pct >= 60 : i.pct < 40)).sort((a, b) => (good ? b.pct - a.pct : a.pct - b.pct)).slice(0, 5)
      .map(i => row('sentiment.html', /^(vs|From) |^12-month return$/.test(i.name) ? 'S&P 500 ' + i.name.replace('From', 'from') : i.name, '', '', esc(String(i.value).replace(/^-/, '−')), '')).join('');
  }
  const LISTS = {
    good: () => signs(true), bad: () => signs(false),
    async indexes() { const q = await quotes(INDEXES.map(i => i[0])); return INDEXES.filter(([s]) => q[s]).map(([s, n]) => row(stockUrl(s), n, '', num(q[s].price), pct(q[s].changePct), dir(q[s].changePct) || 'flat')).join(''); },
  };

  // ── Markup ──
  const link = ([n, href, d]) => `<a class="khn-l" href="${esc(href)}"><b>${esc(n)}</b>${d ? `<span>${esc(d)}</span>` : ''}</a>`;
  const html = (activeId, home) => `<nav class="khn" id="khn" aria-label="Main">${SECTIONS(home).map(s => {
    const on = s.pages.includes(activeId);
    return `<a class="khn-top${on ? ' active' : ''}" href="${s.href}" data-id="${s.id}" aria-expanded="false" aria-controls="khn-${s.id}"${on ? ' aria-current="page"' : ''}>${s.name}</a>`;
  }).join('')}<i class="khn-mark" aria-hidden="true"></i></nav>`;
  // `end`: what the menu on a phone ends with (Log in and Sign up)
  const sheet = (home, end) => `<div class="khn-sheet" id="khn-sheet">${SECTIONS(home).map(s => `<section class="khn-p" id="khn-${s.id}" data-id="${s.id}" aria-label="${s.name}"><div class="khn-in">
      <a class="khn-h" href="${s.href}">${s.name}</a><div class="khn-lead" data-lead="${s.lead}"><i class="ksk" style="width:110px"></i><i class="ksk" style="width:190px;height:34px"></i><i class="ksk" style="width:100%;height:90px"></i></div>
      ${s.cols.map(([t, list]) => `<div class="khn-c${typeof list === 'string' ? ' live' : ''}"><h3>${esc(t)}</h3>${typeof list === 'string' ? `<div data-list="${list}">${'<i class="ksk"></i>'.repeat(5)}</div>` : list.map(link).join('')}</div>`).join('')}
    </div></section>`).join('')}${end ? `<div class="khn-end">${end}</div>` : ''}</div><div class="khn-dim"></div>`;

  // ── Opening and closing ──
  function init() {
    if (!document.getElementById('khn')) return;
    const nav = document.getElementById('khn'), box = document.getElementById('khn-sheet'), kh = document.getElementById('kh'), btn = document.getElementById('kh-menu-btn'), mark = nav.querySelector('.khn-mark');
    const small = matchMedia('(max-width: 1000px)'), tops = [...nav.querySelectorAll('.khn-top')], panel = t => document.getElementById('khn-' + t.dataset.id), active = tops.find(t => t.classList.contains('active'));
    let open = null, timer = null;

    async function put(el, make) {
      if (el.dataset.at && Date.now() - el.dataset.at < FRESH) return;
      el.dataset.at = Date.now();
      try { el.innerHTML = await make() || '<p class="khn-none">Not available right now.</p>'; }
      catch (e) { console.warn('[header]', e.message); delete el.dataset.at; if (!el.querySelector('a')) el.innerHTML = '<p class="khn-none">Not available right now.</p>'; }
      if (open) fit();
    }
    // As tall as what it holds; in a short window it scrolls
    function fit() {
      const h = panel(open).offsetHeight, room = innerHeight - kh.getBoundingClientRect().bottom;
      box.style.height = Math.min(h, room) + 'px';
      box.classList.toggle('tall', h > room);
    }
    const fill = p => { p.querySelectorAll('[data-lead]').forEach(l => put(l, LEAD[l.dataset.lead])); p.querySelectorAll('[data-list]').forEach(l => put(l, LISTS[l.dataset.list])); };
    function point(t) {
      mark.style.opacity = t ? 1 : 0;
      if (t) { const pad = parseFloat(getComputedStyle(t).paddingLeft); mark.style.width = t.offsetWidth - 2 * pad + 'px'; mark.style.transform = `translateX(${t.offsetLeft + pad}px)`; }
    }
    function show(t) {
      clearTimeout(timer);
      if (open === t) return;
      if (open) { open.setAttribute('aria-expanded', 'false'); open.classList.remove('open'); panel(open).classList.remove('open'); }
      open = t;
      kh.classList.toggle('khn-on', !!t);
      point(t || active);
      if (!t) { box.style.height = ''; return; }
      t.setAttribute('aria-expanded', 'true'); t.classList.add('open');
      const p = panel(t); p.classList.add('open'); fill(p);
      box.scrollTop = 0;
      fit();
    }
    const later = (t, ms) => { clearTimeout(timer); timer = setTimeout(() => show(t), ms); };
    function menu(on) {
      kh.classList.toggle('menu-open', on); document.documentElement.classList.toggle('kh-sheet', on);
      btn.setAttribute('aria-expanded', String(on)); btn.setAttribute('aria-label', on ? 'Close menu' : 'Menu');
      if (on) fill(document.getElementById('khn-sentiment'));      // its reading is shown in the menu
    }
    tops.forEach(t => {
      let touch = false;
      t.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') later(t, open ? 50 : 110); });
      t.addEventListener('pointerdown', e => { touch = e.pointerType !== 'mouse'; });
      t.addEventListener('click', e => { if (touch && open !== t) { e.preventDefault(); show(t); } });
    });
    // The header and its sheet are one surface: only leaving both closes it
    [nav, box].forEach(el => { el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !small.matches) later(null, 240); }); });
    box.addEventListener('pointerenter', () => clearTimeout(timer));
    kh.addEventListener('keydown', e => {
      const i = tops.indexOf(e.target), links = open ? [...panel(open).querySelectorAll('.khn-lead a, .khn-c a')] : [], at = links.indexOf(e.target);
      if (i >= 0 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); const to = tops[(i + (e.key === 'ArrowRight' ? 1 : tops.length - 1)) % tops.length]; if (open) show(to); to.focus(); }
      else if (i >= 0 && e.key === 'ArrowDown') { e.preventDefault(); show(e.target); const a = panel(e.target).querySelector('.khn-c a'); if (a) a.focus(); }
      else if (at >= 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); const to = at + (e.key === 'ArrowDown' ? 1 : -1); (to < 0 ? open : links[Math.min(to, links.length - 1)]).focus(); }
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (open) { const t = open, inside = box.contains(document.activeElement); show(null); if (inside) t.focus(); } else if (kh.classList.contains('menu-open')) { menu(false); btn.focus(); }
    });
    document.addEventListener('pointerdown', e => { if (open && !e.target.closest('.khn, .khn-sheet')) show(null); });
    kh.addEventListener('focusout', e => { if (open && e.relatedTarget && !kh.contains(e.relatedTarget)) show(null); });
    box.addEventListener('click', e => { if (e.target.closest('a') && !e.metaKey && !e.ctrlKey && !e.shiftKey) { show(null); menu(false); } });   // links within the page don't reload it
    btn.addEventListener('click', () => menu(!kh.classList.contains('menu-open')));
    small.addEventListener('change', () => { show(null); menu(false); });
    document.getElementById('kh-search').addEventListener('click', () => { show(null); menu(false); });
    addEventListener('resize', () => { point(open || active); if (open) fit(); });
    point(active); (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { point(open || active); requestAnimationFrame(() => mark.classList.add('go')); });
  }
  window.KEYNNav = { html, sheet, init };
})();
