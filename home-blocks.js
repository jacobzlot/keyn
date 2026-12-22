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
  // Earnings Calendar: one week, day by day, your stocks first. Past days show how it went.
  // ══════════════════════════════════════════════════════════════════════════
  const SESSIONS = [['am', 'Before open'], ['pm', 'After close'], ['', 'Time not announced'], ['guess', 'Date not confirmed']];
  const SUN = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>';
  const MOON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 9.6A5.4 5.4 0 0 1 6.4 3a5.4 5.4 0 1 0 6.6 6.6z"/></svg>';
  const DAY_ROWS = 6;

  function mountEarnings(el, ctx) {
    const box = el.querySelector('.he'), cols = box.querySelector('.he-cols'), strip = box.querySelector('.he-days');
    const weeks = {};                 // week -> its answer
    const open = new Set();           // days showing everything
    let week = null, cur = null, sel = null, ask = 0;
    const scope = () => ctx.opts().scope;
    pressTab(el, scope());

    // a company with several share classes is one entry, unless the class you own is another one
    function rows() {
      const own = mine.all(), swapped = new Set(cur.rows.filter(r => r.of && own.has(r.s)).map(r => r.of));
      return cur.rows.filter(r => (r.of ? own.has(r.s) : !swapped.has(r.s) || own.has(r.s)))
        .filter(r => scope() === 'all' || own.has(r.s))
        .sort((a, b) => own.has(b.s) - own.has(a.s) || b.c - a.c);
    }
    function result(r) {
      if (!r.done) return r.e == null ? ['', 'No estimate', ''] : [usd(r.e), 'EPS est.', ''];
      // the figures follow within a day or two; some small companies' never do
      if (!r.r) return ['Reported', r.a != null ? usd(r.a) : r.d >= fmtISO(cur.today, -3) ? 'Result to come' : '', 'wait'];
      return [r.r === 'beat' ? 'Beat' : r.r === 'miss' ? 'Missed' : 'Met', [r.a == null ? '' : usd(r.a), r.x ? signed(r.x) : ''].filter(Boolean).join(' · '), r.r === 'beat' ? 'up' : r.r === 'miss' ? 'dn' : ''];
    }
    function tip(r) {
      const own = mine.all().get(r.s);
      return [r.n, own && WHY[own], r.done && r.a != null && r.e != null ? `EPS ${usd(r.a)} against ${usd(r.e)} expected` : '', r.real ? `${r.done ? 'Reported' : 'Reports'} ${fmtDay(r.real, { weekday: 'long', month: 'short', day: 'numeric' })}` : ''].filter(Boolean).join('\n');
    }
    function entry(r) {
      const [v, k, cls] = result(r), own = mine.all().has(r.s);
      return `<a class="he-row${own ? ' mine' : ''}" href="${stockUrl(r.s)}" data-ticker="${esc(r.s)}" title="${esc(tip(r))}">
        <span class="he-id"><b>${esc(r.s)}</b><span>${esc(r.n)}</span></span><span class="he-v ${cls}">${v ? `<b>${v}</b>` : ''}<span>${k}</span></span></a>`;
    }
    function dayHTML(d, list) {
      if (!list.length) return `<div class="he-none">${d.closed ? 'Market closed<br>' + esc(d.closed) : scope() === 'mine' ? 'None of yours' : 'No reports'}</div>`;
      const shown = open.has(d.d) ? list : list.slice(0, DAY_ROWS), more = list.length - shown.length;
      const part = r => (r.guess ? 'guess' : r.t || '');
      return SESSIONS.map(([k, label]) => {
        const g = shown.filter(r => part(r) === k);
        // "Time not announced" says nothing about a report that is out
        return g.length ? `<div class="he-when">${k === 'am' ? SUN : k === 'pm' ? MOON : ''}${k === '' && g.every(r => r.done) ? 'Reported' : label}</div>${g.map(entry).join('')}` : '';
      }).join('') + (more || open.has(d.d) && list.length > DAY_ROWS ? `<button type="button" class="he-more" data-more="${d.d}">${more ? `Show ${more} more` : 'Show fewer'}</button>` : '');
    }
    function draw() {
      const list = rows(), by = {};
      list.forEach(r => (by[r.d] = by[r.d] || []).push(r));
      if (!sel || !cur.days.some(d => d.d === sel)) {
        const today = cur.days.find(d => d.d === cur.today);
        sel = (today || cur.days.find(d => by[d.d]) || cur.days[0]).d;
      }
      const count = d => (by[d.d] || []).length;
      strip.innerHTML = cur.days.map(d => `<button type="button" data-day="${d.d}" class="${d.d === cur.today ? 'today' : ''}" aria-pressed="${d.d === sel}">
        <span>${fmtDay(d.d, { weekday: 'short' })}</span><b>${day(d.d).getDate()}</b><i>${count(d) || ''}</i></button>`).join('');
      cols.innerHTML = cur.days.map(d => `<div class="he-day${d.d === cur.today ? ' today' : ''}${d.d === sel ? ' sel' : ''}${d.closed ? ' closed' : ''}">
        <div class="he-dh"><b>${fmtDay(d.d, { weekday: 'short' })}</b><span>${d.d === cur.today ? 'Today' : fmtDay(d.d)}</span>${count(d) ? `<i>${count(d)}</i>` : ''}</div>${dayHTML(d, by[d.d] || [])}</div>`).join('');
      const last = cur.days[4].d, sameMonth = last.slice(0, 7) === cur.week.slice(0, 7);
      el.querySelector('.he-label').textContent = fmtDay(cur.week) + ' – ' + (sameMonth ? day(last).getDate() : fmtDay(last));
      box.removeAttribute('aria-busy');
      if (scope() === 'mine' && !list.length) nextUp();
    }
    // None of your stocks this week: say when the next one is, instead of five empty days
    async function nextUp() {
      const own = [...mine.all().keys()], id = ask;
      if (!own.length) {
        strip.innerHTML = '';
        cols.innerHTML = empty('Your stocks’ reports show here once you add them to your <a href="portfolio.html">portfolio</a> or a list.');
        return;
      }
      try {
        const d = await getJSON('/api/calendar/earnings?symbols=' + encodeURIComponent(own.slice(0, 100).join(',')));
        if (id !== ask || scope() !== 'mine') return;
        const n = d.next.find(r => r.d > cur.days[4].d), there = n && cur.weeks.filter(w => w.w <= n.d).pop();
        const jump = there && n.d <= fmtISO(there.w, 6);
        strip.innerHTML = '';
        cols.innerHTML = empty('None of your stocks report this week.' + (n ? ` Next: <a href="${stockUrl(n.s)}" data-ticker="${esc(n.s)}">${esc(n.s)}</a>, ${n.guess ? 'around ' : ''}${fmtDay(n.d)}.${jump ? ` <button type="button" class="he-jump" data-week="${there.w}">Go to that week</button>` : ''}` : ''));
      } catch (e) { console.warn('[home] next earnings:', e.message); }
    }
    const fmtISO = (d, plus) => new Date(Date.parse(d + 'T12:00:00Z') + plus * 864e5).toISOString().slice(0, 10);

    // The season at a glance: a bar per week, as tall as the number of larger companies reporting
    function drawWeeks() {
      const top = Math.max(1, ...cur.weeks.map(w => w.n)), i = cur.weeks.findIndex(w => w.w === cur.week);
      el.querySelector('.he-bars').innerHTML = cur.weeks.map(w => `<button type="button" data-week="${w.w}" class="${w.w === cur.thisWeek ? 'now' : ''}" aria-current="${w.w === cur.week}"
        title="Week of ${fmtDay(w.w)}: ${w.n} larger ${w.n === 1 ? 'company' : 'companies'}" aria-label="Week of ${fmtDay(w.w)}, ${w.n} larger ${w.n === 1 ? 'company' : 'companies'}"><i style="height:${Math.max(3, Math.round(w.n / top * 24))}px"></i></button>`).join('');
      const go = (cls, w) => { const b = el.querySelector(cls); b.disabled = !w; b.dataset.week = w ? w.w : ''; };
      go('.he-prev', cur.weeks[i - 1]); go('.he-next', cur.weeks[i + 1]);
    }
    async function load(w, quiet) {
      const id = ++ask;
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
          if (!cur) { strip.innerHTML = ''; cols.innerHTML = empty('The earnings calendar is unavailable right now.'); }
          return;
        }
      }
      week = w;
      draw(); drawWeeks();
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tab) { ctx.set({ scope: b.dataset.tab }); pressTab(el, b.dataset.tab); if (cur) draw(); }
      else if (b.dataset.day) { sel = b.dataset.day; draw(); strip.querySelector('[aria-pressed="true"]').focus({ preventScroll: true }); }
      else if (b.dataset.more) { const d = b.dataset.more; if (!open.delete(d)) open.add(d); draw(); }
      else if (b.dataset.week) { sel = null; load(b.dataset.week === cur.thisWeek ? null : b.dataset.week); }
    });
    every(1800000, () => load(week, !!cur), el);
    return { mine: () => cur && draw(), opts: () => { pressTab(el, scope()); if (cur) draw(); } };
  }
  const arrow = d => `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${d}"/></svg>`;
  define('earnings', {
    name: 'Earnings Calendar', desc: 'Who reports this week and how it went, with your stocks first.', group: 'Your stocks', w: 3,
    opts: { scope: 'all' }, mount: mountEarnings,
    peek: () => getJSON('/api/calendar/earnings').then(d => {
      const rows = d.rows.filter(r => !r.of), next = rows.filter(r => !r.done && r.d >= d.today);
      return next.length ? next.slice(0, 3).map(r => [r.s, r.d === d.today ? 'Today' : fmtDay(r.d, { weekday: 'long' }), ''])
        : rows.filter(r => r.r).slice(0, 3).map(r => [r.s, r.r === 'beat' ? 'Beat' : r.r === 'miss' ? 'Missed' : 'Met', r.r === 'beat' ? 'up' : r.r === 'miss' ? 'dn' : '']);
    }),
    html: () => `<div class="hm-block"><div class="hm-block-head"><h2 class="hm-h2">Earnings Calendar</h2>
      ${tabs([['all', 'All stocks'], ['mine', 'My stocks']], 'all', 'Stocks')}
      <div class="he-nav"><div class="he-bars"></div><button type="button" class="he-prev" aria-label="Week before" disabled>${arrow('M7.5 3l-3 3 3 3')}</button><span class="he-label">&nbsp;</span><button type="button" class="he-next" aria-label="Week after" disabled>${arrow('M4.5 3l3 3-3 3')}</button></div></div>
      <div class="he" aria-busy="true"><div class="he-days"></div><div class="he-cols">${['', '', '', '', ''].map((_, i) => `<div class="he-day${i ? '' : ' sel'}"><div class="he-dh"><i class="ksk" style="width:64px"></i></div>${skelRows(4)}</div>`).join('')}</div></div></div>`,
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
    name: 'Your Stocks Today', desc: 'Your portfolio and lists, biggest moves first, with coming earnings marked.', group: 'Your stocks', w: 1,
    opts: { source: '' }, mount: mountMine,
    peek: () => (mine.any() ? window.KEYN.loadCards([...mine.all().keys()]).then(d => Object.values(d).filter(c => c.changePct != null)
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 3).map(c => [c.symbol, fmtPct(c.changePct), dirOf(c.changePct)]))
      : Promise.resolve('Follows your portfolio and lists')),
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
    name, desc, group: 'Stock ideas', w: 1, many: true, opts: { sector: '', size: 'large' }, mount: mountIdea(k),
    peek: () => getWarm(`/api/ideas?set=${k}&sector=&size=large`).then(d => { if (d.locked) return 'Part of Keyn Unlocked'; return d.rows.slice(0, 3).map(r => [r.symbol, show(r)[0], '']); }),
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
      const rows = all.filter(r => !only || own.has(r.s)).slice(0, 24);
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
    name: 'Analyst Moves', desc: 'The latest upgrades and downgrades, with old and new price targets.', group: 'Market', w: 1,
    opts: { scope: 'all' }, mount: mountMoves,
    peek: () => getJSON('/api/analyst-moves').then(d => d.rows.slice(0, 3).map(r => [r.s, r.up ? 'Upgrade' : 'Downgrade', r.up ? 'up' : 'dn'])),
    html: () => `<div class="hm-block hb-list"><div class="hm-block-head"><h2 class="hm-h2">Analyst Moves</h2>${tabs([['all', 'All'], ['mine', 'My stocks']], 'all', 'Stocks')}</div><div class="hb-rows">${skelRows(6)}</div></div>`,
  });
})();
