// Screener, two views in one page. The home (screener.html alone) lists every screen; opening one shows
// the tool: its filters and columns over every stock as one open table. The filter builder works on any
// of ~110 measures, with live counts; the URL always holds the full state.
//   screener.html                        the home
//   screener.html?new                    a blank screen of one's own
//   screener.html?id=<screen>            a Keyn or saved screen
//   &s=<state>                           edits on top of it (filters, columns, sort), so links share exactly
//   &sort=<column>&sector=<name>&theme=<name>         older links from the stock page
// Saved screens, the extra (paid) filters and new-match alerts are the advanced screener, part of
// Keyn Unlocked: the server enforces it, and this page shows a locked state (KeynLock) instead.
(function () {
  'use strict';
  const { METRICS, CATEGORIES, TAGS, VIEWS, PRESETS, LABELS, CAPS, CAP_TIP, TRENDS, SCREENS, GROUPS, GROUP_NAMES, esc, icon } = SCR;
  const $ = id => document.getElementById(id);
  const clone = o => JSON.parse(JSON.stringify(o));
  const PAGE = 50;
  const LOCK = '<svg class="sx-lk" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/></svg>';
  const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>';
  // A filter on a paid column the visitor can't use (a shared link, a screen saved before) isn't applied
  const applies = f => SCR.active(f) && !SCR.isLocked(f.k);
  // … and a table can't be sorted by data the visitor doesn't get: then it is the biggest companies first
  const order = s => SCR.isLocked(s.sort) ? { sort: 'market_cap', dir: 'desc' } : { sort: s.sort, dir: s.dir };
  const usable = s => Object.assign({}, s, order(s), { filters: s.filters.filter(f => !SCR.isLocked(f.k)) });

  // ── Sideways scrolling ──
  // A row wider than its box gets an arrow at each edge that has more to show (box.can-l / box.can-r).
  function sideScroll(box, sc, onUpdate) {
    const step = () => Math.max(120, sc.clientWidth * 0.6);
    let follow = null, lastW = 0;   // follow: finds the item to keep in view, until the user scrolls the row themselves
    const reveal = (el, behavior) => {   // bring an item fully into view, clear of the edge arrows
      const pad = 60, l = el.getBoundingClientRect().left - sc.getBoundingClientRect().left + sc.scrollLeft, r = l + el.offsetWidth;
      if (l < sc.scrollLeft + pad) sc.scrollTo({ left: l - pad, behavior: behavior || 'smooth' });
      else if (r > sc.scrollLeft + sc.clientWidth - pad) sc.scrollTo({ left: r - sc.clientWidth + pad, behavior: behavior || 'smooth' });
    };
    const update = () => {
      if (sc.clientWidth !== lastW) {   // the row changed width (layout shifted around it): keep the followed item in view
        lastW = sc.clientWidth;
        const el = follow && follow();
        if (el) reveal(el, 'auto');
      }
      const max = sc.scrollWidth - sc.clientWidth;
      box.classList.toggle('ovf', max > 1);
      box.classList.toggle('can-l', sc.scrollLeft > 1);
      box.classList.toggle('can-r', sc.scrollLeft < max - 1);
      if (onUpdate) onUpdate(max);
    };
    const stop = () => { follow = null; };
    sc.addEventListener('scroll', update, { passive: true });
    for (const ev of ['wheel', 'touchstart', 'pointerdown']) sc.addEventListener(ev, stop, { passive: true });
    if (window.ResizeObserver) { const ro = new ResizeObserver(update); ro.observe(sc); if (sc.firstElementChild) ro.observe(sc.firstElementChild); }
    addEventListener('resize', update);
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-sdir]');
      if (b && !b.disabled) { stop(); sc.scrollBy({ left: +b.dataset.sdir * step(), behavior: 'smooth' }); }
    });
    const keep = find => { follow = find; requestAnimationFrame(() => { const el = follow === find && find(); if (el) reveal(el); }); };
    return { update, keep };
  }
  const viewsOv = sideScroll($('sx-viewsw'), $('sx-views'));
  // The results table: its own scrollbar is hidden and this bar, pinned to the bottom of the screen, stands in for it.
  const tableOv = (() => {
    const wrap = $('sx-wrap'), track = $('sx-htrack'), thumb = $('sx-hthumb'), box = $('sx-tbox');
    const [bl, br] = box.querySelectorAll('.sx-hbar [data-sdir]');
    let tw = 0, th = 0;
    const ov = sideScroll(box, wrap, max => {
      tw = track.clientWidth;
      th = max > 0 ? Math.max(36, tw * wrap.clientWidth / wrap.scrollWidth) : tw;
      thumb.style.width = th + 'px';
      thumb.style.transform = `translateX(${max > 0 ? (tw - th) * wrap.scrollLeft / max : 0}px)`;
      bl.disabled = wrap.scrollLeft <= 1; br.disabled = wrap.scrollLeft >= max - 1;
      $('sx-stick').firstElementChild.scrollLeft = wrap.scrollLeft;
    });
    const per = () => (wrap.scrollWidth - wrap.clientWidth) / Math.max(1, tw - th);   // table pixels per track pixel
    let drag = null;
    track.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (e.target !== thumb) {   // a press on the track jumps the thumb there
        const r = track.getBoundingClientRect();
        wrap.scrollLeft = (e.clientX - r.left - th / 2) * per();
      }
      drag = { id: e.pointerId, x: e.clientX, s: wrap.scrollLeft };
      track.setPointerCapture(e.pointerId);
      track.classList.add('drag');
    });
    track.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) wrap.scrollLeft = drag.s + (e.clientX - drag.x) * per(); });
    const end = e => { if (drag && e.pointerId === drag.id) { drag = null; track.classList.remove('drag'); } };
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
    return ov;
  })();

  // ── State ──
  let mode = null;               // 'home' (the list of screens) or 'tool' (one screen's filters and results)
  let opened = null;             // the screen as it was handed over by the home, when that differs from base
  let cur, base = '', isMine = false, rows = null, page = 0, q = '', view = 'screen';
  let bar = null;                // the filter row's pills in order, once the visitor touched it (so none jumps around)
  let noCol = null;              // the sorted measure, when its column was removed on purpose
  const strip = s => ({ name: s.name, cols: s.cols, filters: s.filters.filter(SCR.active), sort: s.sort, dir: s.dir });
  const dirty = () => JSON.stringify(strip(cur)) !== base;
  const enc = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const dec = t => JSON.parse(decodeURIComponent(escape(atob(t.replace(/-/g, '+').replace(/_/g, '/')))));

  function open(id, state) {
    const s = SCR.find(id) || SCR.find('all');
    cur = s; isMine = s.group === 'Mine'; opened = null; bar = null; noCol = null;
    if (s.id && s.id !== 'all') {   // the search dropdown offers recently used screens first
      try {
        const r = JSON.parse(localStorage.getItem('keyn_screens_recent') || '[]');
        localStorage.setItem('keyn_screens_recent', JSON.stringify([{ id: s.id, name: s.name }]
          .concat((Array.isArray(r) ? r : []).filter(x => x && x.id !== s.id)).slice(0, 6)));
      } catch (e) { /* storage blocked */ }
    }
    base = JSON.stringify(strip(cur));
    applyState(state);
    view = 'screen'; page = 0;
  }
  function applyState(state) {   // the edits a link carries
    if (state) {
      if (Array.isArray(state.f)) cur.filters = state.f.filter(f => f && METRICS[f.k]).map(SCR.upgrade);
      if (Array.isArray(state.c)) cur.cols = state.c.filter(k => METRICS[k]);
      if (state.o && (METRICS[state.o] || state.o === 'symbol')) { cur.sort = state.o; cur.dir = state.d === 'asc' ? 'asc' : 'desc'; }
      if (state.n) cur.name = String(state.n).slice(0, 60);
    }
  }
  function startNew() {          // every stock, no filters yet, saved as a screen of one's own
    open('all');
    Object.assign(cur, { id: null, name: 'New screen', desc: 'Pick filters below, then save it to My screens.', icon: 'grid', group: 'Mine' });
    isMine = false; base = JSON.stringify(strip(cur));
  }
  // The screen the address asks for; false when it asks for none (the home)
  let asked = null, pendingMine = false;   // pendingMine: saved to the account, known once its list arrives
  function readUrl() {
    const qs = new URLSearchParams(location.search);
    if (!['id', 's', 'new', 'sort', 'by', 'sector', 'theme'].some(k => qs.has(k))) return false;
    const id = qs.get('id') || 'all', state = (() => { try { return qs.get('s') ? dec(qs.get('s')) : null; } catch (e) { return null; } })();
    asked = { id, state };
    pendingMine = /^my-/.test(id) && SCR.acct.mode === 'pending';
    if (qs.has('new')) { startNew(); applyState(state); } else open(id, state);
    // older links: ?sort=valuation&sector=Technology, or ?by=… from the first screener
    const legacy = qs.get('sort') || qs.get('by');
    if (legacy && METRICS[legacy]) {
      cur.sort = legacy; cur.dir = METRICS[legacy].dir;
      if (!cur.cols.includes(legacy)) cur.cols.splice(Math.min(3, cur.cols.length), 0, legacy);
    }
    if (qs.get('sector')) cur.filters.push({ k: 'sector', in: [qs.get('sector')] });
    if (qs.get('theme')) cur.filters.push({ k: 'themes', in: [qs.get('theme')] });   // theme pills in the search dropdown
    return true;
  }

  function syncUrl() {
    if (mode !== 'tool') return;
    const p = new URLSearchParams();
    if (cur.id) p.set('id', cur.id); else p.set('new', '');
    if (dirty()) p.set('s', enc({ f: cur.filters.filter(SCR.active), c: cur.cols, o: cur.sort, d: cur.dir, n: cur.id ? undefined : cur.name }));
    history.replaceState(null, '', 'screener.html?' + p.toString().replace(/^new=/, 'new'));
  }
  // The columns on show. What the table is sorted by is always among them, first when the set lacks it.
  const shownCols = () => {
    const cols = view === 'screen' ? cur.cols : (VIEWS.find(v => v[0] === view) || VIEWS[0])[2];
    const k = order(cur).sort;
    return cols.includes(k) || !METRICS[k] || k === noCol ? cols : [k, ...cols];
  };

  // ── Data ──
  let flights = [];   // requests on their way: {keys, done}
  async function need(keys) {
    const want = keys.filter(k => METRICS[k] && !SCR.ready(k));
    if (rows && !want.length) return;
    const fresh = want.filter(k => !flights.some(f => f.keys.has(k)));   // columns already on their way aren't asked for twice
    if (fresh.length || !flights.length) {
      const f = { keys: new Set(fresh) };
      f.done = SCR.load(fresh).finally(() => { flights = flights.filter(x => x !== f); });
      flights.push(f);
    }
    await Promise.all(flights.filter(f => !rows || want.some(k => f.keys.has(k))).map(f => f.done));
    rows = SCR.cache.rows;
  }
  const results = () => {
    let out = SCR.run(usable(cur), rows);
    const t = q.trim().toLowerCase();
    if (t) out = out.filter(r => r.symbol.toLowerCase().startsWith(t) || (r.name || '').toLowerCase().includes(t));
    return out;
  };
  // rows passing every active filter except one key: the base for that filter's counts
  const others = k => { const fs = cur.filters.filter(f => f.k !== k && applies(f)); return rows.filter(r => fs.every(f => SCR.test(f, r[f.k]))); };
  const passing = () => rows.filter(r => cur.filters.every(x => !applies(x) || SCR.test(x, r[x.k]))).length;

  const signedIn = () => { try { return !!(window.KEYNAccount && KEYNAccount.hasSession()); } catch (e) { return false; } };
  // a Keyn screen built on paid filters: locked for visitors without them (its count would be wrong)
  const screenLocked = s => SCR.acct.extra === false && s.filters.some(f => METRICS[f.k] && METRICS[f.k].paid);
  // ── Home (screener-home.js) ──
  const home = ScreenerHome({
    need, usable, screenLocked, LOCK, rows: () => rows, shown: () => mode === 'home', showLock: kind => showLock(kind),
    openScreen: id => goTool(() => open(id)),
    openNew: filters => goTool(() => {   // a blank screen, or one that starts from these filters and shows their columns
      startNew();
      cur.filters = filters;
      cur.cols.splice(3, 0, ...filters.map(f => f.k).filter(k => k !== 'cap' && !cur.cols.includes(k)));
      opened = JSON.stringify(strip(cur));
    }),
  });

  // ── Moving between the two ──
  function show(m) {
    mode = m;
    $('sh').hidden = m !== 'home'; $('sx').hidden = m !== 'tool';
    document.body.classList.toggle('sx-wide', m === 'tool');   // the tool and its header use the full window
  }
  function showHome() {
    clearTimeout(typing); busy++; closePop(); picker.close();
    show('home');
    document.title = 'Keyn – Screener';
    home.show();
  }
  function showTool() {
    q = ''; $('sx-q').value = ''; closePop(); picker.close();
    show('tool'); home.hide();
    return refresh();
  }
  // Filters or columns changed since the screen was opened (a different sort alone isn't worth a warning)
  const edited = () => { const b = JSON.parse(opened || base), n = strip(cur); return JSON.stringify([b.cols, b.filters]) !== JSON.stringify([n.cols, n.filters]); };
  const mayLeave = () => mode !== 'tool' || !edited() || confirm('Leave this screen? Your edits aren’t saved.');
  function goHome() {
    if (!mayLeave()) return;
    history.pushState(null, '', 'screener.html');
    showHome(); scrollTo(0, 0);
  }
  function goTool(start) {   // start: sets the screen to show
    if (!mayLeave()) return;
    pendingMine = false;
    start();
    history.pushState(null, '', 'screener.html?' + (cur.id ? 'id=' + encodeURIComponent(cur.id) : 'new'));
    showTool(); scrollTo(0, 0);
  }
  addEventListener('popstate', () => { if (readUrl()) showTool(); else showHome(); });

  // ── Header ──
  function renderHead() {
    document.title = `Keyn – ${cur.name}`;
    $('sx-icon').innerHTML = icon(cur.icon, 'sx-ic g-' + (cur.group || 'mine').toLowerCase().replace(/\s+/g, '-'));
    $('sx-kicker').textContent = isMine || pendingMine ? 'My screen' : cur.id ? 'Keyn screen' : 'New screen';
    if (pendingMine) $('sx-name').innerHTML = skel(220);   // the account's screens are still on their way
    else $('sx-name').textContent = cur.name;
    $('sx-desc').textContent = $('sx-desc').title = pendingMine ? '' : cur.desc || '';
    $('sx-desc').hidden = pendingMine || !cur.desc;
    const d = dirty(), locked = SCR.acct.mode === 'locked' || !signedIn();
    $('sx-dirty').hidden = !d || !cur.id;
    $('sx-save').innerHTML = (locked ? LOCK : '') + (isMine ? 'Save' : 'Save as my screen');
    $('sx-save').disabled = isMine && !d;
    const al = $('sx-alert'), canAlert = isMine && SCR.acct.mode === 'server';
    al.hidden = !canAlert;
    if (canAlert) {
      al.setAttribute('aria-pressed', cur.alerts ? 'true' : 'false');
      al.lastChild.textContent = cur.alerts ? 'Alerts on' : 'Alerts off';
      al.title = cur.alerts ? 'You’ll see stocks that start matching this screen after each nightly update. Click to turn off.'
        : 'Get told when a new stock starts matching this screen';
    }
    const items = [];
    if (isMine) items.push(['rename', 'Rename']);
    if (d && cur.id) items.push(['reset', 'Undo changes']);
    if (isMine) items.push(['dup', 'Duplicate'], ['del', 'Delete screen']);
    items.push(['clear', 'Start from scratch']);
    $('sx-menu').innerHTML = items.map(([a, l]) => `<button type="button" data-act="${a}"${a === 'del' ? ' class="danger"' : ''}>${l}</button>`).join('');
  }

  // ── Filters: one row of pills ──
  const fOf = k => cur.filters.find(f => f.k === k);
  function summary(k) {
    const f = fOf(k);
    if (!f || !SCR.active(f)) return null;
    const d = SCR.describe(f), i = d.indexOf(':');
    return i >= 0 && d.slice(0, i) === METRICS[k].label ? d.slice(i + 2) : d.replace(METRICS[k].label, '').trim();
  }
  // A few everyday filters fill the row up while the screen has few of its own (free ones: they work for everyone)
  const QUICK = ['cap', 'sector', 'pe_ttm', 'rev_growth', 'div_yield', 'perf_1y'];
  const isOn = k => { const f = fOf(k); return !!f && SCR.active(f); };
  function pillKeys() {
    const own = [...new Set([...(bar || []), ...cur.filters.filter(SCR.active).map(f => f.k)])];
    const extra = bar ? [] : QUICK.filter(k => !own.includes(k)).slice(0, Math.max(0, 5 - own.length));
    return [...own, ...extra].filter(k => isOn(k) || k === popKey || QUICK.includes(k));
  }
  const pillOf = k => $('sx-pills').querySelector(`[data-f="${k}"]`);
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
  function renderFilters() {
    const fs = cur.filters.filter(SCR.active), focus = document.activeElement && document.activeElement.dataset.f;
    $('sx-pills').innerHTML = pillKeys().map(k => { const on = isOn(k), lk = on && SCR.isLocked(k), l = METRICS[k].label;
      return `<span class="sx-p${on ? ' on' : ''}${lk ? ' lk' : ''}${k === popKey ? ' open' : ''}"><button type="button" data-f="${k}" aria-haspopup="dialog" aria-expanded="${k === popKey}" title="${esc(lk ? 'Part of Keyn Unlocked: not applied' : METRICS[k].desc)}">${lk ? LOCK : ''}<span>${esc(l)}</span>${on ? `<b>${esc(summary(k))}</b>` : ''}${CHEVRON}</button>${
        on ? `<button type="button" class="sx-p-x" data-rm="${k}" aria-label="Remove filter ${esc(l)}">${X}</button>` : ''}</span>`; }).join('')
      + `<button type="button" class="sx-add" id="sx-add" aria-haspopup="dialog" aria-expanded="${picker.isOpen()}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>Add filter</button>`
      + (fs.length ? '<button type="button" class="sx-clear" data-clearall>Clear all</button>' : '');
    if (focus && pillOf(focus)) pillOf(focus).focus({ preventScroll: true });
    const n = fs.filter(f => SCR.isLocked(f.k)).length, note = $('sx-locknote');
    if (n && window.KeynLock) KeynLock.mount(note, { feature: SCR.FEATURE, compact: true,
      title: n === 1 ? '1 filter in this screen is part of Keyn Unlocked' : `${n} filters in this screen are part of Keyn Unlocked`,
      body: n === 1 ? 'It isn’t applied, so the results include stocks it would leave out.' : 'They aren’t applied, so the results include stocks they would leave out.' });
    note.hidden = !n;
  }

  // ── Sorting: any measure, from the bar over the table, a column's name or a filter's panel ──
  const ARROW = '<svg class="sx-ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6.5 13.5L12 19l5.5-5.5"/></svg>';   // turned over for low to high
  const wordy = k => k === 'symbol' || (['text', 'multi'].includes(METRICS[k].fmt) && !TAGS[k]);
  function dirWords(k, dir) {
    const f = k === 'symbol' ? 'text' : METRICS[k].fmt, up = dir === 'asc';
    return wordy(k) ? (up ? 'A to Z' : 'Z to A') : f === 'date' || f === 'day' ? (up ? 'Earliest first' : 'Latest first')
      : f === 'cap' ? (up ? 'Smallest first' : 'Largest first') : up ? 'Lowest first' : 'Highest first';
  }
  function sortBy(k) {   // picking the same measure again turns the order around
    if (SCR.isLocked(k)) { showLock('filter'); return; }
    const now = order(cur);
    if (now.sort === k) { cur.sort = k; cur.dir = now.dir === 'asc' ? 'desc' : 'asc'; }
    else { cur.sort = k; cur.dir = k === 'symbol' ? 'asc' : METRICS[k].dir; noCol = null; $('sx-wrap').scrollLeft = 0; }
    page = 0; refresh();
  }
  function renderSort() {
    const { sort, dir } = order(cur), k = METRICS[sort] ? sort : 'symbol';
    $('sx-sort').innerHTML = `<span>${esc(k === 'symbol' ? 'Company' : METRICS[k].label)}</span>${CHEVRON}`;
    $('sx-dir').className = 'sx-dir ' + dir;
    $('sx-dir').innerHTML = `${ARROW}<span>${dirWords(k, dir)}</span>`;
    $('sx-dir').title = 'Change to ' + dirWords(k, dir === 'asc' ? 'desc' : 'asc').toLowerCase().replace(/\bz\b/, 'Z').replace(/\ba\b/, 'A');
  }
  // The column names stay in sight: a copy of the table's head, pinned under the bar once the real one scrolled away.
  const stick = $('sx-stick'), stickT = stick.querySelector('table');
  function syncStick() {
    const t = $('sx-wrap').querySelector('table');
    stickT.style.width = t.offsetWidth + 'px';
    stickT.innerHTML = `<colgroup>${[...$('sx-thead').querySelectorAll('th')].map(th => `<col style="width:${th.getBoundingClientRect().width}px">`).join('')}</colgroup><thead>${$('sx-thead').innerHTML}</thead>`;
    stickT.querySelectorAll('button').forEach(b => { b.tabIndex = -1; });
    onScroll();
  }
  function onScroll() {
    if (mode !== 'tool') return;
    const y = stick.getBoundingClientRect().top, w = $('sx-wrap').getBoundingClientRect(), on = w.top < y && w.bottom > y + 80;
    if (stick.classList.toggle('on', on)) stick.firstElementChild.scrollLeft = $('sx-wrap').scrollLeft;
    $('sx-tbar').classList.toggle('stuck', w.top < y);
  }
  addEventListener('scroll', onScroll, { passive: true });
  if (window.ResizeObserver) {
    new ResizeObserver(() => { if (mode === 'tool') syncStick(); }).observe($('sx-wrap').querySelector('table'));
    new ResizeObserver(() => $('sx').style.setProperty('--sx-tb', $('sx-tbar').offsetHeight + 'px')).observe($('sx-tbar'));
  }

  // ── Table ──
  // Stand-in for a locked column: made-up text of the right shape, blurred, that opens the upgrade card
  function blurCell(k, sym) {
    let h = 0;
    for (const c of sym + k) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const f = METRICS[k].fmt, pick = a => a[h % a.length];
    const v = f === 'keyn' ? pick(['Strong Buy', 'Buy', 'Hold', 'Buy', 'Sell']) : f === 'grade' ? pick(['A', 'B', 'C', 'B', 'D'])
      : ['text', 'tag', 'moat', 'trend', 'cap', 'five'].includes(f) ? pick(['Strong', 'Steady', 'Wide', 'Narrow', 'Rising', 'Healthy'])
      : (h % 2 ? '' : '−') + (h % 997 / 10).toFixed(1) + (/pct|margin|yield|growth|chg|ret|perf/.test(f + k) ? '%' : '');
    return `<span class="sx-blur" data-lock="col" title="Part of Keyn Unlocked" aria-label="Part of Keyn Unlocked">${esc(v)}</span>`;
  }
  const skel = w => `<i class="ksk" style="width:${w}px"></i>`;   // one grey placeholder bar (skeleton)
  const thCls = k => { const f = METRICS[k].fmt; return ['keyn', 'five', 'text', 'tag', 'trend', 'moat', 'cap'].includes(f) ? 'sc-c-rt' : f === 'grade' ? 'sc-c-gr' : ''; };
  function renderViews() {
    const custom = view === 'screen';
    $('sx-views').innerHTML = `<button type="button" data-view="screen" class="${custom ? 'on' : ''}">${cur.id === 'all' && !dirty() ? 'Default' : 'Screen'}</button>`
      + VIEWS.map(([id, l]) => `<button type="button" data-view="${id}" class="${view === id ? 'on' : ''}">${l}</button>`).join('');
    viewsOv.update();
  }
  function renderTable() {
    const cols = shownCols(), { sort: sk, dir } = order(cur);
    const aria = k => k === sk ? ` aria-sort="${dir === 'asc' ? 'ascending' : 'descending'}"` : '';
    const srt = (k, l) => `<button type="button" data-sort="${k}" class="${k === sk ? 'on ' + dir : ''}">${l}${ARROW}</button>`;
    $('sx-thead').innerHTML = `<tr><th class="sc-c-rank">#</th>
      <th class="sc-c-co"${aria('symbol')}>${srt('symbol', 'Company')}</th>
      ${cols.map(k => `<th data-col="${k}" class="sx-dragcol ${thCls(k)}${k === sk ? ' sc-sorted' : ''}" title="${esc(METRICS[k].desc)}"${aria(k)}><span class="ss-th">${srt(k, esc(SCR.head(k)) + (SCR.isLocked(k) ? LOCK : ''))}<button type="button" class="ss-th-x" data-rmcol="${k}" aria-label="Remove column ${esc(METRICS[k].label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></span></th>`).join('')}
      <th class="ss-th-add"><button type="button" data-addcol aria-label="Add column" title="Add column"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg></button></th></tr>`;
    if (!rows || !cols.every(SCR.ready)) {   // still loading: placeholder rows in the same columns
      $('sx-count').innerHTML = skel(86);
      $('sx-pager').innerHTML = '';
      $('sx-tbody').innerHTML = Array.from({ length: 14 }, (_, i) => `<tr class="sx-skel" aria-hidden="true"><td class="sc-c-rank">${skel(14)}</td>
        <td class="sc-c-co"><div class="ss-co"><i class="ksk ksk-round" style="width:28px;height:28px"></i><div>${skel(40 + i * 7 % 18)}<div class="sc-name">${skel(84 + i * 29 % 70)}</div></div></div></td>
        ${cols.map((k, j) => `<td class="${thCls(k)}">${skel(34 + (i * 13 + j * 17) % 30)}</td>`).join('')}<td></td></tr>`).join('');
      tableOv.update(); syncStick();
      return;
    }
    const out = results(), pages = Math.max(1, Math.ceil(out.length / PAGE));
    page = Math.min(page, pages - 1);
    $('sx-count').innerHTML = `<b>${out.length.toLocaleString()}</b> ${out.length === 1 ? 'stock' : 'stocks'}`;
    $('sx-tbody').innerHTML = out.slice(page * PAGE, (page + 1) * PAGE).map((r, i) => `<tr data-s="${esc(r.symbol)}">
        <td class="sc-c-rank">${page * PAGE + i + 1}</td>
        <td class="sc-c-co"><div class="ss-co"><div><a class="sc-sym" href="stock.html?s=${encodeURIComponent(r.symbol)}">${esc(r.symbol)}</a>${news.syms.has(r.symbol) ? '<span class="sx-newtag">New</span>' : ''}<div class="sc-name">${esc(SCR.shortName(r.name))}</div></div></div></td>
        ${cols.map(k => `<td class="${thCls(k)}${k === sk ? ' sc-act' : ''}">${SCR.isLocked(k) ? blurCell(k, r.symbol) : SCR.cell(k, r[k])}</td>`).join('')}<td></td></tr>`).join('')
      || `<tr><td colspan="${cols.length + 3}" class="sc-msg">${esc(emptyWhy())}</td></tr>`;
    renderPager(pages, out.length);
    tableOv.update(); syncStick();
  }
  function emptyWhy() {
    const none = cur.filters.filter(f => SCR.active(f) && SCR.cache.counts[f.k] === 0).map(f => METRICS[f.k].label);
    if (none.length) return `No stocks match: ${none.join(' and ')} ${none.length > 1 ? 'have' : 'has'} no data yet. It fills in after the next nightly update.`;
    return q ? 'No stocks match that search.' : 'No stocks match. Try loosening a filter.';
  }
  function renderPager(pages, n) {
    if (pages <= 1) { $('sx-pager').innerHTML = ''; return; }
    const nums = new Set([0, pages - 1, page - 1, page, page + 1].filter(x => x >= 0 && x < pages));
    let last = -1, html = `<span class="sx-range">${(page * PAGE + 1).toLocaleString()}–${Math.min(n, (page + 1) * PAGE).toLocaleString()} of ${n.toLocaleString()}</span>`
      + `<button type="button" data-page="${page - 1}"${page === 0 ? ' disabled' : ''} aria-label="Previous page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>`;
    for (const x of [...nums].sort((a, b) => a - b)) {
      if (x - last > 1) html += '<span>…</span>';
      html += `<button type="button" data-page="${x}"${x === page ? ' class="on" aria-current="page"' : ''}>${x + 1}</button>`;
      last = x;
    }
    html += `<button type="button" data-page="${page + 1}"${page >= pages - 1 ? ' disabled' : ''} aria-label="Next page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
    $('sx-pager').innerHTML = html;
  }

  function render() {
    if (mode !== 'tool') return;
    renderHead(); syncNew(); renderFilters(); renderSort(); renderViews(); renderTable(); syncUrl();
  }
  function failed() {   // the data did not arrive: say so in place of the placeholder rows
    $('sx-count').innerHTML = '';
    $('sx-tbody').innerHTML = '<tr><td class="sc-msg">Couldn’t load the screener. Try again shortly.</td></tr>';
  }
  // after a filter or column change: load what's missing, then redraw
  let busy = 0;
  async function refresh() {
    const n = ++busy;
    render();
    try { await need([...SCR.needs(cur), ...shownCols()]); }
    catch (e) { failed(); return; }
    if (n === busy) render();
  }

  // ── Filter popover ──
  let popKey = null;
  // An empty filter of the right shape for a measure
  const blank = k => { const kind = SCR.kindOf(k);
    return kind === 'num' ? { k, min: null, max: null } : kind === 'date' || kind === 'day' ? { k, days: 0 } : { k, in: [] }; };
  // Windows for past dates; [label, days, ago]: days > 0 next N days, days < 0 last N days, ago: over N days ago
  const DAY_OPTS = [['Last 7 days', -7], ['Last 30 days', -30], ['Last 90 days', -90], ['Last year', -365],
                    ['Over 1 year ago', 0, 365], ['Over 5 years ago', 0, 1825], ['Over 10 years ago', 0, 3650], ['Over 25 years ago', 0, 9125]];
  const DAY_OPTS_BOTH = [['Next 7 days', 7], ['Next 30 days', 30], ['Next 90 days', 90], ['Last 30 days', -30], ['Last 90 days', -90], ['Last year', -365]];
  function closePop() {
    if (!popKey) return;
    $('sx-pop').hidden = true; popKey = null;
    renderFilters();   // a pill opened but left empty goes away again
  }
  async function openPop(k) {
    if (popKey === k) { closePop(); return; }
    bar = pillKeys();
    if (!bar.includes(k)) bar.push(k);
    popKey = k;
    renderFilters();
    pillOf(k).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const pop = $('sx-pop');
    pop.innerHTML = `<div class="sx-pop-h"><div><b>${esc(METRICS[k].label)}</b><p>${esc(METRICS[k].desc)}</p></div></div>
      <div class="sx-pop-b" aria-hidden="true"><i class="ksk ksk-b" style="height:56px;width:100%"></i>
        <div class="sx-hist-ax">${skel(30)}${skel(30)}</div><i class="ksk ksk-b" style="height:36px;width:100%;margin-top:12px"></i></div>
      <div class="sx-pop-f"><span>${skel(90)}</span></div>`;
    pop.hidden = false; place();
    if (!SCR.isLocked(k)) {
      try { await need([k]); } catch (e) { pop.innerHTML = '<p class="sx-pop-load">Couldn’t load this measure.</p>'; return; }
    }
    if (popKey !== k) return;
    if (SCR.isLocked(k)) { drawLockPop(k); place(); return; }   // the server withheld it
    if (!fOf(k)) {
      const kind = SCR.kindOf(k);
      cur.filters.push(blank(k));
    }
    drawPop(); place();
  }
  function place() {
    if (!popKey) return;
    const pop = $('sx-pop'), r = pillOf(popKey).getBoundingClientRect(), w = Math.min(340, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(12, Math.min(r.left, innerWidth - w - 12)) + scrollX + 'px';
    pop.style.top = r.bottom + 8 + scrollY + 'px';
  }
  const fmtNum = (k, v) => SCR.plain(k, v) || '0';
  function hist(k, f, base) {
    const v = base.map(r => r[k]).filter(x => x != null).sort((a, b) => a - b);
    if (v.length < 20) return '';
    const lo = v[Math.floor(v.length * 0.03)], hi = v[Math.floor(v.length * 0.97)];
    if (!(hi > lo)) return '';
    const B = 28, bins = new Array(B).fill(0), w = (hi - lo) / B;
    for (const x of v) bins[Math.max(0, Math.min(B - 1, Math.floor((x - lo) / w)))]++;
    const mx = Math.max(...bins);
    const inR = i => { const a = lo + i * w, b = a + w; return (f.min == null || b > f.min) && (f.max == null || a < f.max); };
    const act = f.min != null || f.max != null;
    return `<div class="sx-hist">${bins.map((n, i) => `<i class="${act && inR(i) ? 'in' : ''}" style="height:${Math.max(2, n / mx * 100)}%"></i>`).join('')}</div>
      <div class="sx-hist-ax"><span>${esc(fmtNum(k, lo))}</span><span>Typical ${esc(fmtNum(k, v[Math.floor(v.length / 2)]))}</span><span>${esc(fmtNum(k, hi))}</span></div>`;
  }
  function drawLockPop(k) {
    $('sx-pop').innerHTML = `<div class="sx-pop-h"><div><b>${esc(METRICS[k].label)}</b><p>${esc(METRICS[k].desc)}</p></div></div>
      <div class="sx-pop-b sx-pop-lock">${KeynLock.html({ feature: SCR.FEATURE, ...LOCK_COPY.filter })}</div>`;
  }
  function drawPop() {
    const k = popKey, f = fOf(k), m = METRICS[k], kind = SCR.kindOf(k), base = others(k);
    const has = r => r[k] != null && r[k] !== '';
    const total = base.filter(has).length;
    let body = '';
    if (kind === 'num') {
      const u = SCR.unit(k), val = v => v == null ? '' : +(v * u.m).toFixed(6);
      const same = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < 1e-9);
      const pick = list => list.map(([l, mn, mx]) => {
        const n = base.reduce((a, r) => a + (r[k] != null && (mn == null || r[k] >= mn) && (mx == null || r[k] <= mx) ? 1 : 0), 0);
        const on = same(f.min, mn) && same(f.max, mx);
        const hint = l.startsWith('Best') || l.startsWith('Better') || l.startsWith('Worst') ? `<small>${mn != null ? '≥ ' + esc(fmtNum(k, mn)) : '≤ ' + esc(fmtNum(k, mx))}</small>` : '';
        return `<button type="button" class="sx-opt${on ? ' on' : ''}" data-min="${mn == null ? '' : mn}" data-max="${mx == null ? '' : mx}"><span>${esc(l)}${hint}</span><em>${n.toLocaleString()}</em></button>`;
      }).join('');
      body = hist(k, f, base)
        + (PRESETS[k] ? `<div class="sx-opts">${pick(PRESETS[k])}</div>` : '')
        + `<div class="sx-sub">Compared with other stocks</div><div class="sx-opts">${pick(SCR.relative(rows, k))}</div>`
        + `<div class="sx-sub">Custom range</div><div class="ss-rng"><label><span>Min</span><input type="number" step="any" inputmode="decimal" data-b="min" value="${val(f.min)}" placeholder="Any" />${u.s ? `<i>${u.s.trim()}</i>` : ''}</label>
        <span class="ss-to">to</span><label><span>Max</span><input type="number" step="any" inputmode="decimal" data-b="max" value="${val(f.max)}" placeholder="Any" />${u.s ? `<i>${u.s.trim()}</i>` : ''}</label></div>`;
    } else if (kind === 'date') {
      body = `<div class="sx-opts">${[7, 14, 30, 90].map(d => { const n = base.filter(r => SCR.test({ k, days: d }, r[k])).length;
        return `<button type="button" class="sx-opt${f.days === d ? ' on' : ''}" data-days="${d}"><span>Next ${d} days</span><em>${n.toLocaleString()}</em></button>`; }).join('')}</div>`;
    } else if (kind === 'day') {
      const list = ['ex_div', 'pay_date'].includes(k) ? DAY_OPTS_BOTH : DAY_OPTS;
      body = `<div class="sx-opts">${list.map(([l, d, ago = 0]) => {
        const n = base.filter(r => has(r) && SCR.test({ k, days: d, ago }, r[k])).length;
        const on = (f.days || 0) === d && (f.ago || 0) === ago;
        return `<button type="button" class="sx-opt${on ? ' on' : ''}" data-days="${d}" data-ago="${ago}"><span>${l}</span><em>${n.toLocaleString()}</em></button>`; }).join('')}</div>`;
    } else {
      let opts;
      if (kind === 'rating') opts = LABELS.map(l => [l, l]);
      else if (kind === 'grade') opts = ['A', 'B', 'C', 'D', 'F'].map(g => [g, g]);
      else if (k === 'cap') opts = Object.keys(CAPS).map(v => [v, CAPS[v], CAP_TIP[v]]);
      else if (k === 'trend') opts = ['1', '0', '-1'].map(v => [v, TRENDS[v]]);
      else if (TAGS[k]) opts = TAGS[k].map(([v]) => [v, v]);
      else if (m.fmt === 'multi') opts = [...new Set(base.flatMap(r => r[k] ? String(r[k]).split(', ') : []))].sort((a, b) => (a === 'None') - (b === 'None') || a.localeCompare(b)).map(v => [v, v]);
      else opts = [...new Set(base.map(r => r[k]).filter(Boolean))].sort().map(v => [v, v]);
      const cnt = v => base.reduce((a, r) => a + (SCR.test({ k, in: [v] }, r[k]) ? 1 : 0), 0);
      const list = opts.map(([v, l, tip]) => [v, l, tip, cnt(v)]).filter(o => o[3] || f.in.includes(o[0]));
      const tone = TAGS[k] ? Object.fromEntries(TAGS[k]) : null;
      body = (list.length > 12 ? `<input class="sx-opt-q" type="search" placeholder="Search ${esc(m.label.toLowerCase())}" data-optq />` : '')
        + `<div class="sx-opts sx-check${list.length > 12 ? ' long' : ''}">${list.map(([v, l, tip, n]) => `<button type="button" class="sx-opt${f.in.includes(v) ? ' on' : ''}" data-tg="${esc(v)}"${tip ? ` title="${esc(tip)}"` : ''}>
          <span class="sx-box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg></span><span>${tone ? `<span class="sc-tag t-${tone[v] || 'n'}">${esc(l)}</span>` : kind === 'rating' ? `<span class="sc-pill ${{ 'Strong Buy': 'sb', Buy: 'b', Hold: 'h', Sell: 's', 'Strong Sell': 'ss' }[v]}">${esc(l)}</span>` : esc(l)}${tip ? `<small>${esc(tip)}</small>` : ''}</span><em>${n.toLocaleString()}</em></button>`).join('')}</div>`;
    }
    const n = passing();
    $('sx-pop').innerHTML = `<div class="sx-pop-h"><div><b>${esc(m.label)}</b><p>${esc(m.desc)}</p></div>
        <button type="button" class="sx-pop-s${cur.sort === k ? ' on' : ''}" data-popsort title="${cur.sort === k ? 'Turn the order around' : 'Sort the table by this'}"><span class="sx-dir ${cur.sort === k ? cur.dir : m.dir}">${ARROW}</span>${cur.sort === k ? dirWords(k, cur.dir) : 'Sort by this'}</button></div>
      <div class="sx-pop-b">${total ? body : '<p class="sx-pop-load">No stocks have this measure yet.</p>'}</div>
      <div class="sx-pop-f"><span>${total.toLocaleString()} have data</span><button type="button" class="sc-btn" data-popclear${SCR.active(f) ? '' : ' disabled'}>Clear</button><button type="button" class="sc-btn primary" data-popdone>Show ${n.toLocaleString()}</button></div>`;
  }
  function changed() {   // a filter moved: results, counts and the open popover follow live
    page = 0;
    const keep = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.b;
    renderHead(); renderFilters(); renderTable(); syncUrl();
    if (popKey && SCR.isLocked(popKey)) return;
    if (popKey) {
      if (keep) { refreshPopCounts(); return; }   // typing a bound: don't redraw the input under the cursor
      drawPop();
      place();
    }
  }
  function refreshPopCounts() {
    const n = passing();
    const done = $('sx-pop').querySelector('[data-popdone]');
    if (done) done.textContent = `Show ${n.toLocaleString()}`;
    const cl = $('sx-pop').querySelector('[data-popclear]');
    if (cl) cl.disabled = !SCR.active(fOf(popKey));
    const h = $('sx-pop').querySelector('.sx-hist');
    if (h) { const t = document.createElement('div'); t.innerHTML = hist(popKey, fOf(popKey), others(popKey)); h.nextElementSibling.remove(); h.replaceWith(...t.children); }
  }
  $('sx-pop').addEventListener('click', e => {
    const t = e.target, f = fOf(popKey);
    if (!f) return;
    if (t.closest('[data-popsort]')) { sortBy(popKey); drawPop(); return; }
    const o = t.closest('[data-min]');
    if (o) {
      const mn = o.dataset.min === '' ? null : +o.dataset.min, mx = o.dataset.max === '' ? null : +o.dataset.max;
      const on = o.classList.contains('on');
      f.min = on ? null : mn; f.max = on ? null : mx;
      changed(); return;
    }
    const tg = t.closest('[data-tg]');
    if (tg) { const v = tg.dataset.tg; f.in = f.in.includes(v) ? f.in.filter(x => x !== v) : [...f.in, v]; changed(); return; }
    const dd = t.closest('[data-days]');
    if (dd) {
      const d = +dd.dataset.days, ago = +(dd.dataset.ago || 0), on = (f.days || 0) === d && (f.ago || 0) === ago;
      f.days = on ? 0 : d;
      if (SCR.kindOf(popKey) === 'day') { if (on || !ago) delete f.ago; else f.ago = ago; }
      changed(); return;
    }
    if (t.closest('[data-popclear]')) { cur.filters = cur.filters.filter(x => x.k !== popKey); cur.filters.push(blank(popKey)); changed(); return; }
    if (t.closest('[data-popdone]')) closePop();
  });
  let typing;
  $('sx-pop').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.b) {
      const f = fOf(popKey), u = SCR.unit(popKey), v = t.value.trim() === '' ? null : parseFloat(t.value);
      f[t.dataset.b] = v == null || !isFinite(v) ? null : v / u.m;
      clearTimeout(typing); typing = setTimeout(changed, 150);
      return;
    }
    if (t.dataset.optq != null) {
      const s = t.value.trim().toLowerCase();
      $('sx-pop').querySelectorAll('[data-tg]').forEach(b => { b.hidden = !!s && !b.textContent.toLowerCase().includes(s); });
    }
  });
  document.addEventListener('mousedown', e => {
    // a press on another pill is left to that pill's click: redrawing the row now would lose it
    if (popKey && !$('sx-pop').contains(e.target) && !e.target.closest('#sx-pills button')) closePop();
  });
  addEventListener('resize', place);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('sx-lock').hidden) closeLock(); else if (!$('ss-modal').hidden) closeCols(); else closePop(); } });

  // ── Page events ──
  const picker = ScreenerPicker($('sx-pk'));
  $('sx-pills').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]'), f = e.target.closest('[data-f]');
    if (rm) {
      const k = rm.dataset.rm;
      bar = pillKeys(); cur.filters = cur.filters.filter(x => x.k !== k);
      if (popKey) closePop();
      changed();
    } else if (f) openPop(f.dataset.f);
    else if (e.target.closest('[data-clearall]')) { cur.filters = []; bar = null; closePop(); changed(); }
    else if (e.target.closest('#sx-add')) {
      closePop();
      if (picker.isOpen()) { picker.close(); return; }
      picker.open({ anchor: () => $('sx-add'), host: $('sx-bar'), label: 'Add a filter', pick: k => { if (popKey !== k) openPop(k); },
        mark: k => isOn(k) ? `<em>${esc(summary(k))}</em>` : '' });
    }
  });
  $('sx-sort').addEventListener('click', () => {
    if (picker.isOpen()) { picker.close(); return; }
    picker.open({ anchor: () => $('sx-sort'), host: $('sx-tbar'), label: 'Sort by', first: ['In the table', 'layers', ['symbol', ...shownCols()]], pick: sortBy,
      mark: k => { const o = order(cur); return k === o.sort ? `<em class="sx-dir ${o.dir}">${dirWords(k, o.dir)}${ARROW}</em>` : ''; } });
  });
  $('sx-dir').addEventListener('click', () => sortBy(order(cur).sort));
  const plainClick = e => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);   // others open the link in a tab
  $('sx-back').addEventListener('click', e => { if (plainClick(e)) { e.preventDefault(); goHome(); } });
  $('sx-views').addEventListener('click', e => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    view = b.dataset.view; refresh();
    viewsOv.keep(() => $('sx-views').querySelector('.on'));
  });
  // Drag a column header sideways to move the column (mouse and pen; touch keeps scrolling the table)
  let hdrag = null, noClickUntil = 0;
  const endHDrag = commit => {
    const d = hdrag;
    hdrag = null;
    if (!d || !d.on) return;
    d.ghost.remove(); d.mark.remove(); d.th.classList.remove('sx-dragging');
    document.body.classList.remove('sx-grabbing');
    noClickUntil = Date.now() + 300;
    if (!commit || d.to == null) return;
    const cols = shownCols().slice(), from = cols.indexOf(d.k);
    let to = d.to > from ? d.to - 1 : d.to;
    if (from < 0 || to === from) return;
    cols.splice(from, 1);
    cols.splice(to, 0, d.k);
    cur.cols = cols; view = 'screen'; refresh();
  };
  const moveHDrag = x => {
    const d = hdrag, ths = [...$('sx-thead').querySelectorAll('th[data-col]')];
    d.ghost.style.left = (x - d.dx) + 'px';
    const i = ths.findIndex(th => { const r = th.getBoundingClientRect(); return x < r.left + r.width / 2; });
    d.to = i < 0 ? ths.length : i;
    const ref = ths[Math.min(d.to, ths.length - 1)].getBoundingClientRect(), tb = d.table.getBoundingClientRect();
    d.mark.style.left = ((d.to < ths.length ? ref.left : ref.right) - 1) + 'px';
    const top = Math.max(tb.top, stick.classList.contains('on') ? stick.getBoundingClientRect().top : 0);
    d.mark.style.top = top + 'px';
    d.mark.style.height = Math.min(tb.bottom, innerHeight) - top + 'px';
    const w = d.table.closest('.sc-table-wrap'), wr = w && w.getBoundingClientRect();   // scroll near the edges
    if (wr && w.scrollWidth > w.clientWidth) w.scrollLeft += x < wr.left + 40 ? -12 : x > wr.right - 40 ? 12 : 0;
  };
  const heads = [$('sx-thead'), stickT];   // the table's own head and its pinned copy
  for (const h of heads) h.addEventListener('pointerdown', e => {
    const from = e.target.closest('th[data-col]'), th = from && $('sx-thead').querySelector(`[data-col="${from.dataset.col}"]`);
    if (!th || e.button !== 0 || e.pointerType === 'touch' || e.target.closest('[data-rmcol]')) return;
    hdrag = { k: th.dataset.col, th, from, x0: e.clientX, id: e.pointerId, on: false };
  });
  window.addEventListener('pointermove', e => {
    if (!hdrag || e.pointerId !== hdrag.id) return;
    if (!hdrag.on) {
      if (Math.abs(e.clientX - hdrag.x0) < 6) return;
      const r = hdrag.th.getBoundingClientRect();
      Object.assign(hdrag, { on: true, dx: hdrag.x0 - r.left, table: hdrag.th.closest('table'),
                            ghost: document.createElement('div'), mark: document.createElement('div') });
      hdrag.ghost.className = 'sx-drag-ghost';
      hdrag.ghost.textContent = SCR.head(hdrag.k);
      const lb = hdrag.from.querySelector('[data-sort]').getBoundingClientRect();
      hdrag.ghost.style.top = (lb.top + lb.height / 2 - 17) + 'px';
      hdrag.ghost.style.width = Math.max(r.width, 90) + 'px';
      hdrag.mark.className = 'sx-drag-mark';
      document.body.append(hdrag.ghost, hdrag.mark);
      hdrag.th.classList.add('sx-dragging');
      document.body.classList.add('sx-grabbing');
    }
    e.preventDefault();
    moveHDrag(e.clientX);
  });
  window.addEventListener('pointerup', e => { if (hdrag && e.pointerId === hdrag.id) endHDrag(true); });
  window.addEventListener('pointercancel', () => endHDrag(false));
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && hdrag) endHDrag(false); });
  for (const h of heads) h.addEventListener('dragstart', e => e.preventDefault());

  for (const h of heads) h.addEventListener('click', e => {
    if (Date.now() < noClickUntil) return;   // the click that ends a drag doesn't sort
    const x = e.target.closest('[data-rmcol]'), th = e.target.closest('th');
    if (x) {
      const k = x.dataset.rmcol, cols = shownCols().filter(c => c !== k);
      if (k === order(cur).sort) noCol = k;
      cur.cols = cols; view = 'screen'; refresh(); return;
    }
    if (e.target.closest('[data-addcol]')) { openCols(); return; }
    const s = e.target.closest('[data-sort]') || (th && th.querySelector('[data-sort]'));   // anywhere on a column's head sorts
    if (s) sortBy(s.dataset.sort);
  });
  $('sx-pager').addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    page = +b.dataset.page; renderTable();
    document.querySelector('.sx-results').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  let qt;
  $('sx-q').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { q = e.target.value; page = 0; renderTable(); }, 120); });
  $('sx-tbody').addEventListener('click', e => {
    if (e.target.closest('[data-lock]')) { e.preventDefault(); showLock('col'); return; }
    const tr = e.target.closest('tr[data-s]');
    if (tr && !e.target.closest('a')) location.href = `stock.html?s=${encodeURIComponent(tr.dataset.s)}`;
  });
  $('sx-save').addEventListener('click', save);
  $('sx-share').addEventListener('click', async () => {
    syncUrl();
    try { await navigator.clipboard.writeText(location.href); toast('Link copied. It opens this exact screen.'); }
    catch (e) { prompt('Copy this link:', location.href); }
  });
  $('sx-cols').addEventListener('click', openCols);
  $('sx-more').addEventListener('click', e => { e.stopPropagation(); $('sx-menu').hidden = !$('sx-menu').hidden; });
  document.addEventListener('click', () => { $('sx-menu').hidden = true; });
  $('sx-menu').addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'rename') { const n = prompt('Screen name', cur.name); if (n && n.trim()) { cur.name = n.trim().slice(0, 60); save(); } }
    if (act === 'reset') { open(cur.id); refresh(); }
    if (act === 'dup') SCR.upsert(Object.assign(clone(cur), { id: SCR.newId(), name: cur.name + ' copy', alerts: false }))
      .then(c => { open(c.id); refresh(); toast('Duplicated'); }, saveFailed);
    if (act === 'del' && confirm(`Delete “${cur.name}”?`)) SCR.remove(cur.id).then(() => { history.replaceState(null, '', 'screener.html'); showHome(); scrollTo(0, 0); toast('Deleted'); }, saveFailed);
    if (act === 'clear') goTool(startNew);
  });

  async function save() {
    if (!signedIn()) { showLock('account'); return; }
    if (SCR.acct.mode === 'pending') await SCR.initMine().catch(() => {});
    if (SCR.acct.mode === 'locked') { showLock('save'); return; }
    const s = clone(cur);
    s.filters = s.filters.filter(SCR.active);
    if (!isMine) {
      const n = prompt('Name your screen', cur.id ? `My ${cur.name}` : '');
      if (n == null) return;
      s.name = n.trim().slice(0, 60) || 'My screen';
      s.id = SCR.newId();
      s.alerts = false;
    }
    if (view !== 'screen') s.cols = shownCols().slice();
    let c;
    try { c = await SCR.upsert(s); } catch (e) { saveFailed(e); return; }
    open(c.id);
    refresh();
    toast('Saved to My screens');
  }
  function saveFailed(e) {
    if (window.KeynLock && KeynLock.isLocked(e)) { showLock('save'); return; }
    alert((e && e.message) || 'Couldn’t save. Try again shortly.');
  }

  // ── Keyn Unlocked: locked states, alerts, new matches ──
  const LOCK_COPY = {
    save: { title: 'Saving screens is part of Keyn Unlocked',
            body: 'Keep your screens in your account on every device, filter on insider buyers, fund flows and analyst changes, and get told when a new stock matches. Building and sharing screens stays free.' },
    mine: { title: 'Your saved screens are part of Keyn Unlocked',
            body: 'The screens you saved in this browser are kept. Upgrade to open them again, on any device, with alerts when a new stock matches.' },
    filter: { title: 'This filter is part of Keyn Unlocked',
              body: 'Free covers the essentials: price, size, sector, valuation, margins, growth, performance and technicals. Keyn Unlocked opens all 430+ filters, including Keyn ratings, moats, fair values, insider buying and fund flows.' },
    col: { title: 'See every column with Keyn Unlocked',
           body: 'Keyn ratings, valuation and growth verdicts, moats, risk, fair values and 370 more columns, for every stock in the screener.' },
    screen: { title: 'This screen is part of Keyn Unlocked',
              body: 'It filters on data that comes with Keyn Unlocked, like Keyn ratings, moats and multi-year track records. Open every Keyn screen, save your own and get told when a new stock matches.' },
    account: { title: 'Save your screens with a free account', account: true,
               body: 'Build a screen, save it to your account and open it on any device. It takes a minute and costs nothing.' },
  };
  function showLock(kind) {
    closePop();
    KeynLock.mount($('sx-lock-b'), { feature: SCR.FEATURE, ...(LOCK_COPY[kind] || LOCK_COPY.save) });
    $('sx-lock').hidden = false;
    document.body.classList.add('ss-lock');
    const a = $('sx-lock-b').querySelector('a');
    if (a) a.focus();
  }
  function closeLock() { $('sx-lock').hidden = true; document.body.classList.remove('ss-lock'); }
  $('sx-lock').addEventListener('click', e => { if (e.target === $('sx-lock') || e.target.closest('[data-close]')) closeLock(); });

  $('sx-alert').addEventListener('click', async () => {
    if (!isMine || !cur.id) return;
    const on = !cur.alerts, b = $('sx-alert');
    b.disabled = true;
    try {
      const c = await SCR.setAlerts(cur.id, on);
      cur.alerts = c.alerts;
      renderHead();
      toast(on ? 'Alerts on. New matches show here after each nightly update.' : 'Alerts off');
    } catch (e) { saveFailed(e); }
    b.disabled = false;
  });

  // Stocks that started matching this screen since they were last marked read
  let news = { id: null, items: [], syms: new Set() };
  function syncNew() {
    const id = isMine && SCR.acct.mode === 'server' && cur.new ? cur.id : null;
    if (news.id === id) return;
    news = { id, items: [], syms: new Set() };
    renderNew();
    if (!id) return;
    SCR.newMatches(id).then(d => {
      if (news.id !== id) return;
      news.items = d.items.filter(x => !x.read);
      news.syms = new Set(news.items.map(x => x.symbol));
      renderNew(); renderTable();
    }).catch(() => {});
  }
  function renderNew() {
    const el = $('sx-newm'), it = news.items;
    el.hidden = !it.length;
    if (!it.length) { el.innerHTML = ''; return; }
    const day = s => { const d = new Date(s); return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
    el.innerHTML = `<div class="sx-newm-h"><b>${it.length.toLocaleString()} new ${it.length === 1 ? 'match' : 'matches'}</b>
        <span>${it.length === 1 ? 'This stock' : 'These stocks'} started matching the screen since you last looked.</span>
        <button type="button" class="sc-btn" data-markread>Mark as read</button></div>
      <div class="sx-newm-l">${it.slice(0, 40).map(x => `<a class="sx-newm-s" href="stock.html?s=${encodeURIComponent(x.symbol)}" title="${esc(x.name || '')}"><b>${esc(x.symbol)}</b><span>${esc(SCR.shortName(x.name || ''))}</span><em>${day(x.at)}</em></a>`).join('')}
        ${it.length > 40 ? `<span class="sx-newm-more">and ${(it.length - 40).toLocaleString()} more</span>` : ''}</div>`;
  }
  $('sx-newm').addEventListener('click', async e => {
    if (!e.target.closest('[data-markread]') || !cur.id) return;
    try { await SCR.markRead(cur.id); } catch (err) { return; }
    cur.new = 0;
    news = { id: null, items: [], syms: new Set() };
    renderNew(); renderTable();
  });
  function toast(t) {
    const el = document.createElement('div');
    el.className = 'ss-toast'; el.textContent = t;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2600);
  }

  // ── Columns dialog ──
  let draft = null, cat = CATEGORIES[0], find = '', colLock = false;
  function openCols() { draft = shownCols().slice(); find = ''; colLock = false; closePop(); $('ss-modal').hidden = false; document.body.classList.add('ss-lock'); drawCols(); }
  function closeCols() { $('ss-modal').hidden = true; document.body.classList.remove('ss-lock'); draft = null; }
  function drawCols() {
    const t = find.trim().toLowerCase();
    const ks = Object.keys(METRICS).filter(k => t ? (METRICS[k].label + ' ' + METRICS[k].cat).toLowerCase().includes(t) : METRICS[k].cat === cat);
    $('ss-dlg-b').innerHTML = `<label class="sc-search ss-find"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg>
        <input id="ss-find" type="search" placeholder="Search ${Object.keys(METRICS).length} measures" value="${esc(find)}" autocomplete="off" spellcheck="false" /></label>
      <div class="ss-pick"><div class="ss-cats" role="tablist">${CATEGORIES.map(c => `<button type="button" data-cat="${esc(c)}" class="${c === cat && !t ? 'on' : ''}">${esc(c)}</button>`).join('')}</div>
      <div class="ss-mets">${colLock ? KeynLock.html({ feature: SCR.FEATURE, compact: true, ...LOCK_COPY.filter, title: 'These columns are part of Keyn Unlocked' }) : ''}${ks.map(k => { const lk = SCR.isLocked(k);
        return `<button type="button" class="ss-met${draft.includes(k) ? ' on' : ''}${lk ? ' lk' : ''}" data-met="${k}">
        <span class="ss-box">${lk ? LOCK : draft.includes(k) ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>' : ''}</span>
        <span class="ss-met-t"><b>${esc(METRICS[k].label)}</b>${t ? `<em>${esc(METRICS[k].cat)}</em>` : ''}<small>${esc(METRICS[k].desc)}</small></span></button>`; }).join('') || '<p class="ss-empty">Nothing matches that search.</p>'}</div>
      <div class="ss-sel"><div class="ss-sel-h">Shown <span>${draft.length}</span></div>
      <ol class="ss-cols">${draft.map(k => `<li data-k="${k}"><span class="ss-grip" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="1.3"/><circle cx="15" cy="7" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="17" r="1.3"/><circle cx="15" cy="17" r="1.3"/></svg></span>
        <span class="ss-col-n">${esc(METRICS[k].label)}</span>
        <button type="button" class="ss-mv" data-up="${k}" aria-label="Move up"><svg viewBox="0 0 24 24"><path d="M7 14l5-5 5 5"/></svg></button>
        <button type="button" class="ss-mv" data-down="${k}" aria-label="Move down"><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></button>
        <button type="button" class="ss-rm" data-uncol="${k}" aria-label="Remove"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></li>`).join('')}</ol>
      ${draft.length ? '<p class="ss-hint">Drag to reorder.</p>' : '<p class="ss-empty">Pick measures to show as columns.</p>'}</div></div>`;
    if (t) { const i = $('ss-find'); i.focus(); i.setSelectionRange(find.length, find.length); }
  }
  $('ss-modal').addEventListener('click', e => {
    if (e.target === $('ss-modal') || e.target.closest('[data-close]')) { closeCols(); return; }
    const t = e.target, c = t.closest('[data-cat]');
    if (c) { cat = c.dataset.cat; find = ''; drawCols(); return; }
    const m = t.closest('[data-met]');
    if (m) {
      const k = m.dataset.met;
      if (SCR.isLocked(k) && !draft.includes(k)) { colLock = true; drawCols(); return; }
      draft = draft.includes(k) ? draft.filter(x => x !== k) : [...draft, k]; drawCols(); return;
    }
    const un = t.closest('[data-uncol]');
    if (un) { draft = draft.filter(x => x !== un.dataset.uncol); drawCols(); return; }
    const mv = t.closest('[data-up],[data-down]');
    if (mv) {
      const k = mv.dataset.up || mv.dataset.down, i = draft.indexOf(k), j = i + (mv.dataset.up ? -1 : 1);
      if (j >= 0 && j < draft.length) { [draft[i], draft[j]] = [draft[j], draft[i]]; drawCols(); }
    }
  });
  $('ss-modal').addEventListener('input', e => {
    if (e.target.id !== 'ss-find') return;
    find = e.target.value; drawCols();
  });
  $('ss-apply').addEventListener('click', () => { if (!draft.includes(order(cur).sort)) noCol = order(cur).sort; cur.cols = draft; view = 'screen'; closeCols(); refresh(); });
  let drag = null;   // drag to reorder (pointer events, so touch works too)
  $('ss-modal').addEventListener('pointerdown', e => {
    const g = e.target.closest('.ss-grip');
    if (!g) return;
    const li = g.closest('li');
    drag = { li, list: li.parentNode };
    li.classList.add('drag');
    g.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  $('ss-modal').addEventListener('pointermove', e => {
    if (!drag) return;
    const items = [...drag.list.children].filter(x => x !== drag.li);
    const after = items.find(x => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    drag.list.insertBefore(drag.li, after || null);
  });
  const endDrag = () => { if (!drag) return; drag.li.classList.remove('drag'); draft = [...drag.list.children].map(li => li.dataset.k); drag = null; };
  $('ss-modal').addEventListener('pointerup', endDrag);
  $('ss-modal').addEventListener('pointercancel', endDrag);

  // ── Start ──
  if (readUrl()) showTool(); else showHome();
  // which store this visitor's screens use (account, this browser, or locked), then the screen asked for
  SCR.initMine().catch(() => {}).then(() => {
    if (mode === 'home') { home.update(); return; }
    if (pendingMine) {
      pendingMine = false;
      if (SCR.find(asked.id)) open(asked.id, asked.state);
    }
    if (SCR.acct.mode === 'locked' && isMine) {   // saved in this browser: kept, but locked until upgrade
      if (asked.state) open('all', asked.state);
      else { history.replaceState(null, '', 'screener.html'); showHome(); showLock('mine'); return; }
    }
    refresh();
  });
})();
