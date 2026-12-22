/**
 * Home page blocks drawn here: Earnings Calendar, Your Stocks Today, stock ideas, Analyst Moves.
 * Data: features/home.py and /api/cards. See home.js for what a block definition holds.
 */
(function () {
  'use strict';
  const H = window.KEYNHome, { define, esc, dirOf, fmtPct, fmtPrice, getJSON, every } = H;
  const stockUrl = s => 'stock.html?s=' + encodeURIComponent(s);
  const empty = html => `<div class="hm-empty">${html}</div>`;
  const signed = v => (v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(Math.abs(v) < 0.0995 ? 1 : 0) + '%');
  const usd = v => (v == null ? '–' : (v < 0 ? '−$' : '$') + (Math.abs(v) >= 1000 ? Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) : Math.abs(v).toFixed(2)));
  const big = v => (v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : '$' + Math.round(v / 1e3) + 'K');
  // dates come as YYYY-MM-DD, New York days: read at noon, so no time zone moves them
  const day = d => new Date(d + 'T12:00:00');
  const fmtDay = (d, o) => day(d).toLocaleDateString('en-US', o || { month: 'short', day: 'numeric' });
  // a server that was just updated answers "warming up" (503) for a few seconds: ask again
  async function getWarm(url, tries = 4) {
    for (;;) {
      const r = await fetch(url);
      if (r.ok) return r.json();
      if (r.status !== 503 || !r.headers.get('Retry-After') || --tries <= 0) throw new Error(url + ' → HTTP ' + r.status);
      await new Promise(f => setTimeout(f, 5000));
    }
  }
  const tabs = (list, on, label) => `<div class="hm-map-tabs" role="group" aria-label="${label}">${list.map(([k, l]) =>
    `<button type="button" class="hm-map-tab${k === on ? ' active' : ''}" data-tab="${k}" aria-pressed="${k === on}">${l}</button>`).join('')}</div>`;
  const pressTab = (box, k) => box.querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === k; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  const chip = (key, label, options, on) => `<label class="hb-sel"><span class="hb-sr">${label}</span><select data-opt="${key}">${options.map(([v, l]) =>
    `<option value="${esc(v)}"${v === on ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg></label>`;
  const skelRows = n => Array.from({ length: n }, () => '<div class="kc kc-skel" aria-hidden="true"><div class="kc-id"><div class="kc-l"><i style="width:46px"></i><i style="width:92px"></i></div></div><div class="kc-r"><i style="width:54px"></i><i style="width:38px"></i></div></div>').join('');
  // one stock in a list: the stock card (.kc) with free text on the right
  const line = (r, top, under, cls) => `<a class="kc" href="${stockUrl(r.s)}" data-ticker="${esc(r.s)}"${r.tip ? ` title="${esc(r.tip)}"` : ''}>
      <span class="kc-id"><span class="kc-l"><span class="kc-tk">${esc(r.s)}${r.tag || ''}</span><span class="kc-name">${esc(r.sub || r.n || '')}</span></span></span>
      <span class="kc-r"><span class="kc-price">${top}</span><span class="kc-chg ${cls || 'flat'}">${under}</span></span></a>`;

  // ══════════════════════════════════════════════════════════════════════════
  // The visitor's own stocks: portfolio and lists (in this browser, signed in or not) and, signed in,
  // the stocks they have rated. KEYNHome.mine: all() -> Map(ticker -> 'holding' | 'list' | 'rated')
  // ══════════════════════════════════════════════════════════════════════════
  const SYM = /^[A-Z0-9.^=-]{1,12}$/;
  const mine = (function () {
    const subs = new Set();
    let rated = [], map = null;
    const sym = x => String((x && x.ticker) || '').toUpperCase().trim();
    function holdings() {
      try { const p = JSON.parse(localStorage.getItem('keyn_portfolio') || '[]'); return Array.isArray(p) ? p.filter(x => +(x && x.shares) > 0).map(sym) : []; }
      catch (e) { return []; }
    }
    const lists = () => (window.KL ? window.KL.all() : []);
    function all() {
      if (map) return map;
      map = new Map();
      const put = (s, why) => { if (SYM.test(s) && !map.has(s)) map.set(s, why); };
      holdings().forEach(s => put(s, 'holding'));
      lists().forEach(l => l.items.forEach(i => put(sym(i), 'list')));
      rated.forEach(s => put(s, 'rated'));
      return map;
    }
    const changed = () => { map = null; subs.forEach(fn => fn()); };
    window.addEventListener('storage', e => { if (e.key === null || ['keyn_portfolio', 'keyn_lists', 'keyn_shortlist'].includes(e.key)) changed(); });
    async function loadRated() {
      const A = window.KEYNAccount;
      if (!A || !A.hasSession()) return;
      try { const d = await getJSON('/api/me/rated'); if (d.symbols.length) { rated = d.symbols; changed(); } }
      catch (e) { console.warn('[home] rated stocks:', e.message); }
    }
    setTimeout(loadRated);
    return { all, any: () => all().size > 0, holdings, lists, onChange: fn => subs.add(fn) };
  })();
  H.mine = mine;
  const WHY = { holding: 'In your portfolio', list: 'On your list', rated: 'You rated it' };

  // ══════════════════════════════════════════════════════════════════════════
  // Earnings Calendar: a week in five days. A report is its ticker and one sign: when it comes, or how it went.
  // Everything else about it is in the tooltip, as on the Market Map. A day with more than fits opens to full width.
  // ══════════════════════════════════════════════════════════════════════════
  const icon = d => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
  const SIGNS = {                      // in the order the key under the calendar lists them
    beat: [icon('M3.5 8.5l3 3 6-7'), 'Beat'], met: [icon('M4 6.2h8M4 9.8h8'), 'Met'], miss: [icon('M4.5 4.5l7 7M11.5 4.5l-7 7'), 'Missed'],
    am: [icon('M8 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6M8 1.2v1.3M8 13.5v1.3M1.2 8h1.3M13.5 8h1.3M3.2 3.2l.9.9M11.9 11.9l.9.9M12.8 3.2l-.9.9M4.1 11.9l-.9.9'), 'Before open'],
    pm: [icon('M13 9.6A5.4 5.4 0 0 1 6.4 3a5.4 5.4 0 1 0 6.6 6.6z'), 'After close'],
    guess: ['', 'Date not confirmed'], none: ['', 'No result yet'], mine: ['', 'Your stocks'],
  };
  const signOf = r => (r.done ? r.r || 'none' : r.guess ? 'guess' : r.t || '');
  const LARGE = 2e9;                   // smaller companies wait behind "+12", unless they are yours or the day is quiet
  const WEEKDAY = { weekday: 'long', month: 'long', day: 'numeric' };

  function mountEarnings(el, ctx) {
    const box = el.querySelector('.he'), key = el.querySelector('.he-key'), now = el.querySelector('.he-now');
    const weeks = {};                 // week -> its answer
    let week = null, cur = null, shown = [], open = null, ask = 0;
    const scope = () => ctx.opts().scope;
    pressTab(el, scope());

    // Tiles in a row of a day, and the most rows. Narrow, the days are below each other (.he-tiles: 82px and 6px gap)
    function room() {
      const w = box.clientWidth;
      return w >= 1100 ? [2, 5] : w >= 640 ? [1, 5] : [Math.max(1, Math.floor((w - 62) / 88)), 3];
    }
    let [across, down] = room();

    // a company with several share classes is one entry, unless the class you own is another one
    function rows() {
      const own = mine.all(), swapped = new Set(cur.rows.filter(r => r.of && own.has(r.s)).map(r => r.of));
      return cur.rows.filter(r => (r.of ? own.has(r.s) : !swapped.has(r.s) || own.has(r.s)))
        .filter(r => scope() === 'all' || own.has(r.s))
        .sort((a, b) => own.has(b.s) - own.has(a.s) || b.c - a.c);
    }
    function tile(r) {
      const sign = signOf(r), own = scope() === 'all' && mine.all().has(r.s);      // among everyone's, yours stand out
      const said = [r.n, sign && SIGNS[sign][1], own && SIGNS.mine[1]].filter(Boolean).join(', ');
      return `<a class="he-tile ${sign}${own ? ' mine' : ''}" href="${stockUrl(r.s)}" data-ticker="${esc(r.s)}" data-i="${shown.push(r) - 1}" aria-label="${esc(r.s + ', ' + said)}">${esc(r.s)}${sign ? SIGNS[sign][0] : ''}</a>`;
    }
    function dayHTML(d, list) {
      const own = mine.all(), all = open === d.d;
      const want = Math.max(down === 3 ? 3 : 4, list.filter(r => r.c >= LARGE || own.has(r.s)).length + 1);
      const tiles = across * Math.min(down, Math.ceil(want / across));       // full rows, the last tile being "+12"
      const more = all || list.length <= tiles ? 0 : list.length - tiles + 1;
      return `<div class="he-day${d.d === cur.today ? ' today' : ''}${all ? ' open' : ''}${d.closed ? ' closed' : ''}">
        <button type="button" class="he-date" data-day="${d.d}" aria-expanded="${all}" aria-label="${fmtDay(d.d, WEEKDAY)}, ${list.length} ${list.length === 1 ? 'report' : 'reports'}"${list.length ? '' : ' disabled'}>
          <span>${fmtDay(d.d, { weekday: 'short' })}</span><b>${day(d.d).getDate()}</b></button>
        <div class="he-tiles">${d.closed ? `<p>${esc(d.closed)}</p>` : ''}${list.slice(0, list.length - more).map(tile).join('')}${more ? `<button type="button" class="he-tile he-more" data-day="${d.d}" aria-label="Show ${more} more">+${more}</button>` : ''}</div></div>`;
    }
    function draw() {
      const list = rows(), by = {}, last = cur.days[4].d;
      list.forEach(r => (by[r.d] = by[r.d] || []).push(r));
      if (!by[open]) open = null;
      H.hideTip();
      shown = [];
      el.querySelector('.he-label').textContent = fmtDay(cur.week) + ' – ' + (last.slice(0, 7) === cur.week.slice(0, 7) ? day(last).getDate() : fmtDay(last));
      now.hidden = cur.week === cur.thisWeek;
      box.removeAttribute('aria-busy');
      box.style.setProperty('--days', open ? cur.days.map(d => (d.d === open ? 'minmax(0, 1fr)' : '64px')).join(' ') : '');
      box.classList.toggle('one', !!open);
      if (scope() === 'mine' && !list.length) { key.innerHTML = ''; return nextUp(); }
      box.innerHTML = cur.days.map(d => dayHTML(d, by[d.d] || [])).join('');
      const own = mine.all(), used = new Set(shown.map(signOf));
      if (scope() === 'all' && shown.some(r => own.has(r.s))) used.add('mine');
      key.innerHTML = Object.entries(SIGNS).filter(([k]) => used.has(k)).map(([k, [svg, label]]) => `<span><i class="he-tile ${k}">${svg}</i>${label}</span>`).join('');
    }
    // None of your stocks this week: say when the next one is, instead of five empty days
    async function nextUp() {
      const own = [...mine.all().keys()], id = ask;
      if (!own.length) { box.innerHTML = empty('Add stocks to your <a href="portfolio.html">portfolio</a> to see them here.'); return; }
      box.innerHTML = empty('No reports from your stocks.');
      try {
        const d = await getJSON('/api/calendar/earnings?symbols=' + encodeURIComponent(own.slice(0, 100).join(',')));
        if (id !== ask || scope() !== 'mine' || !box.querySelector('.hm-empty')) return;
        const n = d.next.find(r => r.d > cur.days[4].d), there = n && cur.weeks.filter(w => w.w <= n.d).pop();
        if (there && Date.parse(n.d) - Date.parse(there.w) < 7 * 864e5)
          box.firstElementChild.insertAdjacentHTML('beforeend', `<button type="button" class="hm-map-tab active" data-week="${there.w}">Next: ${esc(n.s)}, ${fmtDay(n.d)}</button>`);
      } catch (e) { console.warn('[home] next earnings:', e.message); }
    }
    function tip(r) {
      const own = mine.all().get(r.s), sign = signOf(r), on = fmtDay(r.real || r.d, { weekday: 'short', month: 'short', day: 'numeric' });
      const line = (k, v) => (v == null ? '' : `<div class="hm-tip-row"><span>${k}</span><b>${usd(v)}</b></div>`);
      return `<div class="hm-tip-tk">${esc(r.s)}${r.done ? ` <span class="${{ beat: 'up', miss: 'dn' }[sign] || 'hm-tip-muted'}">${SIGNS[sign][1]}</span>` : ''}</div><div>${esc(r.n)}</div>
        <div class="hm-tip-muted" style="margin-bottom:6px">${[r.guess ? `Around ${on}, not confirmed` : on + (r.t ? ', ' + SIGNS[r.t][1].toLowerCase() : ''), own && WHY[own]].filter(Boolean).join('<br>')}</div>
        ${line('EPS', r.a)}${line('Expected EPS', r.e)}`;
    }

    async function load(w, quiet) {
      const id = ++ask, go = (cls, x) => { const b = el.querySelector(cls); b.disabled = !x; b.dataset.week = x ? x.w : ''; };
      if (weeks[w || ''] && !quiet) cur = weeks[w || ''];
      else {
        if (!quiet) box.setAttribute('aria-busy', 'true');
        try {
          const d = await getJSON('/api/calendar/earnings' + (w ? '?week=' + w : ''));
          weeks[d.week] = d;
          if (!w) weeks[''] = d;
          if (id !== ask) return;
          cur = d;
        } catch (e) {
          if (id !== ask) return;
          console.warn('[home] earnings:', e.message);
          box.removeAttribute('aria-busy');
          if (!cur) box.innerHTML = empty('The earnings calendar is unavailable right now.');
          return;
        }
      }
      week = w;
      draw();
      const i = cur.weeks.findIndex(x => x.w === cur.week);
      go('.he-prev', cur.weeks[i - 1]); go('.he-next', cur.weeks[i + 1]);
      now.dataset.week = cur.thisWeek;
    }
    function openDay(d) {
      open = d;
      draw();
      ctx.fit(!!open);
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tab) { ctx.set({ scope: b.dataset.tab }); pressTab(el, b.dataset.tab); if (cur) openDay(null); }
      else if (b.dataset.day) {
        const d = b.dataset.day;
        openDay(open === d ? null : d);
        box.querySelector(`.he-date[data-day="${d}"]`).focus({ preventScroll: true });
      } else if (b.dataset.week) {
        if (open) openDay(null);
        load(b.dataset.week === cur.thisWeek ? null : b.dataset.week);
      }
    });
    box.addEventListener('mousemove', e => {
      const t = e.target.closest('[data-i]');
      if (t) H.showTip(tip(shown[+t.dataset.i]), e); else H.hideTip();
    });
    box.addEventListener('mouseleave', H.hideTip);
    new ResizeObserver(() => {
      const [a, d] = room();
      if (a !== across || d !== down) { across = a; down = d; if (cur) draw(); }
    }).observe(box);
    every(1800000, () => load(week, !!cur), el);
    return { mine: () => cur && draw(), opts: () => { pressTab(el, scope()); if (cur) draw(); } };
  }
  const arrow = d => `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${d}"/></svg>`;
  define('earnings', {
    name: 'Earnings Calendar', desc: 'Who reports this week and how it went, with your stocks first.', group: 'Your stocks', w: 12, h: () => 408, min: 280,
    opts: { scope: 'all' }, mount: mountEarnings,
    html: () => `<div class="hm-block"><div class="hm-block-head"><h2 class="hm-h2">Earnings Calendar</h2>
      ${tabs([['all', 'All'], ['mine', 'My stocks']], 'all', 'Stocks')}
      <div class="he-nav"><button type="button" class="he-now hm-map-tab" hidden>This week</button><button type="button" class="he-prev" aria-label="Week before" disabled>${arrow('M7.5 3l-3 3 3 3')}</button><span class="he-label" aria-live="polite">&nbsp;</span><button type="button" class="he-next" aria-label="Week after" disabled>${arrow('M4.5 3l3 3-3 3')}</button></div></div>
      <div class="he" data-scroll aria-busy="true">${[6, 8, 7, 8, 4].map(n => `<div class="he-day" aria-hidden="true"><div class="he-date"><i class="ksk" style="width:44px"></i></div><div class="he-tiles">${'<i class="he-tile ksk"></i>'.repeat(n)}</div></div>`).join('')}</div>
      <div class="he-key"></div></div>`,
  });

  // ══════════════════════════════════════════════════════════════════════════
  // Your Stocks Today: portfolio and lists, biggest moves first
  // ══════════════════════════════════════════════════════════════════════════
  function mountMine(el, ctx) {
    const list = el.querySelector('.hb-rows'), note = el.querySelector('.hb-note'), sel = el.querySelector('.hb-set');
    let ask = 0;
    function symbols() {
      const src = ctx.opts().source;
      if (src === 'portfolio') return mine.holdings();
      const l = mine.lists().find(x => x.id === src);
      return l ? l.items.map(i => i.ticker) : [...mine.all().keys()];
    }
    function choices() {
      const lists = mine.lists(), src = ctx.opts().source, all = [['', 'All my stocks'], ['portfolio', 'Portfolio'], ...lists.map(l => [l.id, l.name])];
      sel.innerHTML = mine.any() ? chip('source', 'Stocks', all, all.some(o => o[0] === src) ? src : '') : '';
    }
    async function load() {
      const id = ++ask, syms = [...new Set(symbols())].filter(s => SYM.test(s));
      if (!syms.length) {
        note.textContent = '';
        list.innerHTML = empty(mine.any() ? 'No stocks here yet.' : 'Add stocks to your <a href="portfolio.html">portfolio</a> or a list to follow them here.');
        return;
      }
      try {
        const [cards, next] = await Promise.all([window.KEYN.loadCards(syms),
          getJSON('/api/calendar/earnings?symbols=' + encodeURIComponent(syms.slice(0, 40).join(','))).catch(() => ({ next: [] }))]);
        if (id !== ask) return;
        const soon = {}, limit = Date.now() + 14 * 864e5;
        next.next.forEach(r => { if (+day(r.d) < limit) soon[r.s] = r; });
        const got = Object.values(cards).filter(c => c.price != null).sort((a, b) => Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0));
        const up = got.filter(c => dirOf(c.changePct) === 'up').length, dn = got.filter(c => dirOf(c.changePct) === 'dn').length;
        note.innerHTML = got.length ? `<b class="up">${up}</b> up <b class="dn">${dn}</b> down${syms.length > 40 ? ' · first 40 shown' : ''}` : '';
        list.innerHTML = got.map(c => {
          const e = soon[c.symbol];
          return line({ s: c.symbol, n: c.name, tag: e ? `<em title="Next earnings report">${e.guess ? '~' : ''}${fmtDay(e.d)}</em>` : '' }, '$' + fmtPrice(c.price), fmtPct(c.changePct), dirOf(c.changePct));
        }).join('') || empty('Prices are unavailable right now.');
      } catch (e) {
        if (id === ask && !list.querySelector('a.kc')) list.innerHTML = empty('Prices are unavailable right now.');
      }
    }
    sel.addEventListener('change', e => { ctx.set({ source: e.target.value }); load(); });
    choices();
    every(120000, load, el);
    return { mine: () => { choices(); load(); }, opts: () => { choices(); load(); } };
  }
  define('mine', {
    name: 'Your Stocks Today', desc: 'Your portfolio and lists, biggest moves first, with coming earnings marked.', group: 'Your stocks', w: 4, h: () => 408, min: 220,
    opts: { source: '' }, mount: mountMine,
    html: () => `<div class="hm-block hb-list"><div class="hm-block-head"><h2 class="hm-h2">Your Stocks Today</h2><div class="hb-set"></div><div class="hb-note"></div></div><div class="hb-rows">${skelRows(6)}</div></div>`,
  });

  // ══════════════════════════════════════════════════════════════════════════
  // Stock ideas: one block per list, each narrowed by sector and company size
  // ══════════════════════════════════════════════════════════════════════════
  const SECTORS = ['Basic Materials', 'Communication Services', 'Consumer Cyclical', 'Consumer Defensive', 'Energy', 'Financial', 'Healthcare', 'Industrials', 'Real Estate', 'Technology', 'Utilities'];
  const SIZES = [['', 'Any size'], ['large', 'Large, $10B+'], ['mid', 'Mid, $2–10B'], ['small', 'Small, under $2B']];
  const IDEAS = {
    keyn: ['Top Rated by Keyn', 'The highest Keyn Ratings right now.', r => [r.keyn + '/10', '']],
    street: ['Analyst Favorites', 'Strong Buys from 10+ analysts, by the upside to their price target.', r => [signed(r.upside), 'to target']],
    sale: ['Quality on Sale', 'Rated 8 or more by Keyn, yet 20%+ below their one-year high.', r => [signed(r.off_high), 'from high']],
    insiders: ['Insiders Are Buying', 'Three or more insiders bought shares in the last 90 days.', r => [big(r.ins_buy_90), r.ins_buyers_90 + ' buyers']],
    dividend: ['Reliable Dividends', 'Yields of 2.5% or more, paid 10+ years in a row and covered by profit.', r => [(r.div_yield * 100).toFixed(1) + '%', r.div_years + ' yrs paid']],
    trend: ['Strongest Trends', 'Strong Buys on Keyn’s Technical Rating, by three-month gain.', r => [signed(r.perf_3m), '3 months']],
  };
  // Lists built on the advanced screener follow its plan (features/home.py checks it)
  const paid = () => { try { return JSON.parse(localStorage.getItem('keyn_cfg')).billing.paid.includes('advanced_screener'); } catch (e) { return false; } };
  H.ideasOpen = () => !paid();

  function mountIdea(set) {
    const show = IDEAS[set][2];
    return function (el, ctx) {
      const list = el.querySelector('.hb-rows'), sel = el.querySelector('.hb-set');
      let ask = 0;
      function choices() {
        const o = ctx.opts();
        sel.innerHTML = chip('sector', 'Sector', [['', 'All sectors'], ...SECTORS.map(s => [s, s])], o.sector) + chip('size', 'Company size', SIZES, o.size);
      }
      async function load() {
        const id = ++ask, o = ctx.opts();
        try {
          const d = await getWarm(`/api/ideas?set=${set}&sector=${encodeURIComponent(o.sector)}&size=${o.size}`);
          if (id !== ask) return;
          if (d.locked) { sel.innerHTML = ''; list.innerHTML = empty('This list is part of Keyn Unlocked. <a href="pricing.html">See plans</a>'); return; }
          if (!d.rows.length) { list.innerHTML = empty('No stock fits right now. Try another sector or size.'); return; }
          const draw = cards => { list.innerHTML = d.rows.map(r => {
            const c = cards[r.symbol] || {}, chg = c.changePct != null ? c.changePct : r.change_pct == null ? null : r.change_pct * 100, [v, k] = show(r);
            return line({ s: r.symbol, n: r.name, tip: r.name, tag: `<em class="${dirOf(chg)}">${fmtPct(chg)}</em>` }, v, k || '$' + fmtPrice(c.price != null ? c.price : r.price));
          }).join(''); };
          draw({});
          const cards = await window.KEYN.loadCards(d.rows.map(r => r.symbol)).catch(() => null);   // today's prices over last night's
          if (cards && id === ask) draw(cards);
        } catch (e) {
          console.warn('[home] ideas:', e.message);
          if (id === ask && !list.querySelector('a.kc')) list.innerHTML = empty('This list is unavailable right now.');
        }
      }
      sel.addEventListener('change', e => { ctx.set({ [e.target.dataset.opt]: e.target.value }); list.innerHTML = skelRows(6); load(); });
      choices();
      every(600000, load, el);
      return { opts: () => { choices(); load(); } };
    };
  }
  Object.entries(IDEAS).forEach(([k, [name, desc, show]]) => define('idea-' + k, {
    name, desc, group: 'Stock ideas', w: 4, h: () => 408, min: 220, many: true, opts: { sector: '', size: 'large' }, mount: mountIdea(k),
    html: () => `<div class="hm-block hb-list"><div class="hm-block-head"><h2 class="hm-h2" title="${esc(desc)}">${esc(name)}</h2><div class="hb-set"></div></div><div class="hb-rows">${skelRows(6)}</div></div>`,
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // Analyst Moves: the latest upgrades and downgrades
  // ══════════════════════════════════════════════════════════════════════════
  function mountMoves(el, ctx) {
    const list = el.querySelector('.hb-rows');
    let all = null;
    pressTab(el, ctx.opts().scope);
    function draw() {
      const own = mine.all(), only = ctx.opts().scope === 'mine';
      const rows = all.filter(r => !only || own.has(r.s)).slice(0, 40);
      list.innerHTML = rows.map(r => line({ s: r.s, sub: `${r.firm}: ${r.from && r.from !== r.to ? r.from + ' → ' : ''}${r.to || ''}`, tip: `${r.n}\n${r.firm}, ${new Date(r.at * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' })}`,
        tag: `<em class="${r.up ? 'up' : 'dn'}">${r.up ? 'Upgrade' : 'Downgrade'}</em><em class="on">${new Date(r.at * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })}</em>` }, r.pt ? '$' + fmtPrice(r.pt).replace(/\.00$/, '') : '–', r.pt && r.was && r.was !== r.pt ? 'was $' + fmtPrice(r.was).replace(/\.00$/, '') : r.pt ? 'target' : 'no target')).join('')
        || empty(!only ? 'No upgrades or downgrades in the last 30 days.' : own.size ? 'No analyst changed their rating on your stocks in the last 30 days.' : 'Add stocks to your <a href="portfolio.html">portfolio</a> or a list to follow them here.');
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-tab]');
      if (b) { ctx.set({ scope: b.dataset.tab }); pressTab(el, b.dataset.tab); if (all) draw(); }
    });
    every(1800000, async () => {
      try { all = (await getJSON('/api/analyst-moves')).rows; draw(); }
      catch (e) { if (!all) list.innerHTML = empty('Analyst ratings are unavailable right now.'); }
    }, el);
    return { mine: () => all && draw(), opts: () => { pressTab(el, ctx.opts().scope); if (all) draw(); } };
  }
  define('moves', {
    name: 'Analyst Moves', desc: 'The latest upgrades and downgrades, with old and new price targets.', group: 'Market', w: 4, h: () => 408, min: 220,
    opts: { scope: 'all' }, mount: mountMoves,
    html: () => `<div class="hm-block hb-list"><div class="hm-block-head"><h2 class="hm-h2">Analyst Moves</h2>${tabs([['all', 'All'], ['mine', 'My stocks']], 'all', 'Stocks')}</div><div class="hb-rows">${skelRows(6)}</div></div>`,
  });
})();
