/**
 * The home page's layout: draws it, and the Customize mode that changes it. What a page can look like, and what
 * a move or a resize does to it, is home-tree.js.
 *
 * Saved in localStorage 'keyn_home' and synced to the account by keyn-account.js:
 *   { v: 2, at: ms of the last edit,
 *     page: [nodes],                       see home-tree.js; null = the standard page (standard() below), which can
 *                                          then keep improving
 *     order: [block ids] | null,           the order on phones and tablets, if set there; else as on the page
 *     opts: { block id: { setting: text } } }     the blocks' own settings
 *   v 1 had blocks: [{ id, t, w: thirds }] instead of page and order; it is still read.
 *
 * Desktop shows the page as it is, tablets its blocks full width or in pairs, phones one below the other.
 * Customize on a desktop zooms the page out and lets blocks be dragged anywhere, from a list beside it too; the
 * page shows at every moment how it would be if you let go. On smaller screens it is a list to put in order.
 */
(function () {
  'use strict';
  const H = window.KEYNHome, { $, esc, types, tree: T } = H;
  const KEY = 'keyn_home', MAX_BLOCKS = 24;
  const TRAY = 304;              // px, the list of blocks beside the page (.hb-tray)
  const ROW = 64;                // px, a row of the list on smaller screens
  const grid = $('hm-grid'), editBtn = $('hm-edit'), root = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const desk = matchMedia('(min-width: 1101px)'), phone = matchMedia('(max-width: 760px)');
  const known = t => Object.hasOwn(types, t);

  // ── The saved layout ──────────────────────────────────────────────────────
  function read() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* unreadable: the standard page */ }
    v = v && typeof v === 'object' ? v : {};
    return { v: 2, at: v.at || 0, opts: v.opts && typeof v.opts === 'object' ? v.opts : {},
             page: Array.isArray(v.page) ? v.page : Array.isArray(v.blocks) ? T.fromRows(v.blocks) : null,
             order: Array.isArray(v.order) ? v.order : null };
  }
  let saved = read();
  function write() {
    saved.at = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { /* private mode: it lasts for this visit */ }
  }
  // Next to the sentiment dials: your own stocks if you have any, else a list of ideas
  const standard = () => T.read([
    { row: [{ id: 'map', t: 'map', w: 8 }, { id: 'news', t: 'news', w: 4 }] },
    { row: [{ id: 'sentiment', t: 'sentiment', w: 8 },
      H.mine.any() ? { id: 'mine', t: 'mine', w: 4 } : { id: 'idea', t: H.ideasOpen() ? 'idea-keyn' : 'idea-street', w: 4 }] },
    { id: 'stocks', t: 'stocks' },
    { id: 'earnings', t: 'earnings' },
    { id: 'macro', t: 'macro' },
  ], known);

  let draft = null;              // Customize mode: { now: { page, order }, past: [the ones before] }
  let drag = null;               // a block, a line or a row of the list being dragged
  let guest = null;              // a block the address asks for (/markets#news) that is not on this visitor's page: on top, for this visit
  const own = () => ({ page: saved.page ? T.read(saved.page, known) : standard(), order: saved.order });
  function current() {
    if (draft) return draft.now;
    const c = own();
    if (!guest || T.leaves(c.page).some(b => b.t === guest)) return c;
    return { page: T.read([{ id: 'guest', t: guest }, ...c.page.col], known), order: c.order && ['guest', ...c.order] };
  }
  const same = (a, b) => JSON.stringify(T.plain(a)) === JSON.stringify(T.plain(b));

  // ── Blocks on the page ────────────────────────────────────────────────────
  const live = new Map();        // block id -> { el, t, api, mounted }
  // A block asks for its data when it comes near the screen
  const near = new IntersectionObserver(seen => seen.forEach(s => {
    if (!s.isIntersecting) return;
    near.unobserve(s.target);
    const n = live.get(s.target.dataset.id);
    if (!n || n.mounted) return;
    n.mounted = true;
    try { n.api = types[n.t].mount(s.target.firstElementChild, context(s.target.dataset.id, n.t)) || {}; }
    catch (e) { console.error('[home] block ' + n.t + ':', e); }
  }), { rootMargin: '600px 0px' });

  const grow = new Map();        // block id -> px it is taller for now, because something in it was opened
  function context(id, t) {
    return {
      opts: () => Object.assign({}, types[t].opts, saved.opts[id]),
      set: patch => { saved.opts[id] = Object.assign({}, saved.opts[id], patch); write(); },
      // Something inside was opened or closed: the block makes room for it (up to a point: then it scrolls)
      fit(open) {
        if (draft || !view || (!open && !grow.has(id))) return;
        const box = live.get(id).el.querySelector('[data-scroll]');
        slide(() => {
          grow.delete(id);
          draw();
          const more = open ? box.scrollHeight - box.clientHeight : 0;
          if (more > 4) { grow.set(id, Math.min(more, 600)); draw(); }
        });
      },
    };
  }
  function node(b) {
    let n = live.get(b.id);
    if (n && n.t !== b.t) { n.el.remove(); live.delete(b.id); n = null; }
    if (!n) {
      const el = document.createElement('section');
      el.className = 'hb'; el.dataset.id = b.id; el.dataset.type = b.t;
      el.setAttribute('aria-label', types[b.t].name);
      el.innerHTML = `<div class="hb-in">${types[b.t].html()}</div>`;
      n = { el, t: b.t, api: {}, mounted: false };
      live.set(b.id, n);
      near.observe(el);
    }
    return n;
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  let view = null;               // T.place() of what is on screen; null where blocks simply follow each other
  let scale = 1, full = 0;       // Customize: how far the page is zoomed out, and its width at full size
  const put = (el, r) => { for (const k of ['x', 'y', 'w', 'h']) el.style.setProperty('--' + k, r[k]); };

  function draw(refit) {
    const { page, order } = current(), list = T.inOrder(page, desk.matches ? null : order);
    const rows = !!draft && !desk.matches, moving = drag && drag.on ? drag.el : null;
    view = null;
    if (!rows && !phone.matches) {
      const shown = desk.matches ? T.copy(page) : T.paired(list);
      if (!draft) T.leaves(shown).forEach(l => { l.grow = grow.get(l.id) || 0; });
      view = T.place(shown);
    }
    grid.classList.toggle('placed', !!view);
    grid.classList.toggle('rows', rows);
    grid.style.height = view ? Math.round(view.h * scale) + 'px' : rows ? list.length * ROW + 'px' : '';
    const want = list.map((b, i) => {
      const n = node(b), inner = n.el.firstElementChild, r = view && view.rects[b.id];
      toolbar(n.el, b);
      if (n.el !== moving) { if (r) put(n.el, r); else if (rows) n.el.style.setProperty('--y', i); }
      // Zoomed out, the block's inside keeps its full size and is only scaled down. While a block is dragged the
      // insides wait: only the frames move, which stays smooth however much is in them. refit: it rests, fill them now
      if (!draft || !r) inner.style.width = inner.style.height = '';
      else if ((!drag || !drag.on || drag.line || refit) && n.el !== moving) {
        inner.style.width = (full + T.GAP_X) * r.w / T.COLS - T.GAP_X + 'px';
        inner.style.height = r.h + 'px';
      }
      return n.el;
    });
    [...grid.querySelectorAll(':scope > .hb')].forEach(el => { if (!want.includes(el) && el !== moving) el.remove(); });
    // the document follows the reading order; not during a drag, when moving an element would interrupt it
    if (moving) want.forEach(el => { if (!el.isConnected) grid.appendChild(el); });
    else want.forEach((el, i) => { if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null); });
    drawLines();
    grid.classList.toggle('empty', !!draft && !list.length);
    if (draft) menus();
  }

  // Change something, then slide every block from where it was to where it is; zoom: from its old size too
  function slide(change, zoom) {
    if (calm.matches) return change();
    const blocks = () => [...grid.querySelectorAll(':scope > .hb')];
    const was = new Map(blocks().map(el => [el, el.getBoundingClientRect()]));
    grid.classList.add('still');           // no transitions of its own meanwhile
    change();
    blocks().forEach(el => {
      const a = was.get(el), b = el.getBoundingClientRect();
      if (!a) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }); return; }
      const z = zoom && b.width ? a.width / b.width : 1;
      if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) < 1 && z === 1) return;
      el.animate([{ transformOrigin: '0 0', transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${z})` }, { transformOrigin: '0 0', transform: 'none' }],
        { duration: zoom ? 320 : 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    grid.classList.remove('still');
  }

  // ── Customize mode ────────────────────────────────────────────────────────
  const ICON = {
    grip: '<svg viewBox="0 0 16 16" aria-hidden="true"><g fill="currentColor" stroke="none"><circle cx="5.5" cy="3.5" r="1.3"/><circle cx="10.5" cy="3.5" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12.5" r="1.3"/><circle cx="10.5" cy="12.5" r="1.3"/></g></svg>',
    x: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
  };
  const status = document.createElement('div');
  status.className = 'hb-status'; status.setAttribute('aria-live', 'polite');
  const say = t => { status.textContent = t; };
  const nameOf = id => types[live.get(id).t].name;

  function toolbar(el, b) {
    let bar = el.querySelector(':scope > .hb-bar');
    el.firstElementChild.inert = !!draft;
    if (!draft) { if (bar) bar.remove(); return; }
    if (bar) return;
    const name = esc(types[b.t].name);
    bar = document.createElement('div');
    bar.className = 'hb-bar';
    bar.innerHTML = `<button type="button" class="hb-grip" aria-label="Move ${name}" aria-description="Arrow keys: trade places with the next block. Shift and an arrow key: go to that side of it.">${ICON.grip}</button>
      <span class="hb-name">${name}</span><button type="button" class="hb-x" title="Remove" aria-label="Remove ${name}">${ICON.x}</button>`;
    el.appendChild(bar);
  }

  // The list of blocks: beside the page on a desktop, in a dialog on smaller screens
  const GROUPS = ['Your stocks', 'Stock ideas', 'Market'];
  const menu = () => GROUPS.map(g => `<h3>${g}</h3><div class="hb-items">${Object.entries(types).filter(([, d]) => d.group === g).map(([t, d]) =>
    `<button type="button" class="hb-item" data-add="${t}"><span class="hb-item-n">${esc(d.name)}</span><span class="hb-item-d">${esc(d.desc)}</span><i>${ICON.plus}</i></button>`).join('')}</div>`).join('')
    + `<p class="hb-full" hidden>Your page has ${MAX_BLOCKS} blocks, the most it can hold. Remove one to add another.</p>`;
  const tray = document.createElement('aside');
  tray.className = 'hb-tray'; tray.hidden = true;
  tray.setAttribute('aria-label', 'Customize your home page');
  tray.innerHTML = `<div class="hb-tray-hd"><h2 tabindex="-1">Customize</h2><button type="button" data-do="undo">Undo</button><button type="button" data-do="reset">Reset</button></div>
    <div class="hb-tray-list"><p>Drag blocks anywhere: beside, above or below another. Drag the space between them to resize.</p>${menu()}</div>
    <div class="hb-tray-ft"><button type="button" data-do="cancel">Cancel</button><button type="button" class="ink" data-do="done">Done</button></div>
    <div class="hb-tray-out" aria-hidden="true">${ICON.x}Drop here to remove</div>`;
  const panel = document.createElement('div');
  panel.className = 'hb-panel'; panel.hidden = true;
  panel.setAttribute('role', 'toolbar'); panel.setAttribute('aria-label', 'Customize your home page');
  panel.innerHTML = `<button type="button" data-do="add">${ICON.plus}Add block</button><button type="button" data-do="reset">Reset</button>
    <span class="hb-panel-gap"></span><button type="button" data-do="cancel">Cancel</button><button type="button" class="ink" data-do="done">Done</button>`;
  const dialog = document.createElement('dialog');
  dialog.className = 'hb-add';
  dialog.setAttribute('aria-labelledby', 'hb-add-h');
  dialog.innerHTML = `<div class="hb-add-hd"><h2 id="hb-add-h">Add a block</h2><button type="button" class="hb-add-x" aria-label="Close">${ICON.x}</button></div>${menu()}`;
  document.body.append(tray, panel, dialog, status);

  function menus() {
    const on = new Set(T.leaves(draft.now.page).map(b => b.t)), isFull = T.leaves(draft.now.page).length >= MAX_BLOCKS;
    document.querySelectorAll('[data-add]').forEach(b => {
      const t = b.dataset.add;
      b.disabled = isFull || (on.has(t) && !types[t].many);
      b.classList.toggle('on', on.has(t) && !types[t].many);
    });
    document.querySelectorAll('.hb-full').forEach(p => { p.hidden = !isFull; });
    tray.querySelector('[data-do="undo"]').disabled = !draft.past.length;
  }

  function measure() {           // how far to zoom out: the page and the list side by side, most of the page in view
    const css = getComputedStyle(root), on = draft && desk.matches;
    full = Math.min(root.clientWidth, parseFloat(css.getPropertyValue('--page-w')) || 1440) - 2 * (parseFloat(css.getPropertyValue('--page-pad')) || 24);
    scale = on ? Math.min(.66, (root.clientWidth - TRAY - 112) / full) : 1;
    grid.style.setProperty('--s', scale);
    grid.style.width = on ? full * scale + 'px' : '';
  }
  function show(on) {
    root.classList.toggle('hm-editing', on);
    tray.hidden = panel.hidden = !on;
    editBtn.hidden = on;
    const bar = document.querySelector('.kh');
    tray.style.top = (bar ? bar.offsetHeight : 0) + 'px';
    measure(); draw();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function start() {
    draft = { now: { page: T.copy(own().page), order: saved.order }, past: [] };
    grow.clear();
    slide(() => show(true), desk.matches);
    (desk.matches ? tray.querySelector('h2') : panel.querySelector('[data-do="add"]')).focus({ preventScroll: true });
    say('Customize mode. Move blocks with their handles, then choose Done.');
  }
  function stop(keep) {
    if (keep) {
      const { page, order } = draft.now, ids = T.leaves(page).map(b => b.id), used = T.inOrder(page, order).map(b => b.id);
      const next = { page: same(page, standard()) ? null : T.plain(page).col, order: used.join() === ids.join() ? null : used };
      if (JSON.stringify([next.page, next.order]) !== JSON.stringify([saved.page, saved.order])) {
        Object.assign(saved, next);
        // settings of blocks that are gone go too
        Object.keys(saved.opts).forEach(id => { if (!ids.includes(id)) delete saved.opts[id]; });
        write();
      }
    }
    const wide = desk.matches;
    slide(() => { draft = null; show(false); }, wide);
    const ids = T.leaves(current().page).map(b => b.id);
    [...live.keys()].forEach(id => { if (!ids.includes(id)) { near.unobserve(live.get(id).el); live.delete(id); } });
    editBtn.focus({ preventScroll: true });
    say(keep ? 'Your home page is saved.' : 'Changes discarded.');
  }

  function commit(next) {
    draft.past.push(draft.now);
    draft.now = Object.assign({}, draft.now, next);
  }
  function undo() {
    if (!draft.past.length) return;
    draft.now = draft.past.pop();
    draw();
    say('Undone.');
  }
  function add(t) {
    const id = types[t].many ? t + '-' + Math.random().toString(36).slice(2, 8) : t;
    commit({ page: T.move(draft.now.page, { id, t }, { side: 'bottom' }), order: draft.now.order && draft.now.order.concat(id) });
    if (dialog.open) dialog.close();
    draw();
    const el = live.get(id).el;
    el.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    flash(el);
    say(types[t].name + ' added at the bottom.');
  }
  function flash(el) { el.classList.add('fresh'); setTimeout(() => el.classList.remove('fresh'), 1400); }

  const does = { undo, add: () => dialog.showModal(), done: () => stop(true), cancel: () => stop(false),
    reset: () => { commit({ page: standard(), order: null }); draw(); say('Back to the standard page. Choose Done to keep it.'); } };
  let justDragged = false;       // a drag that ends where it began must not count as a click
  [tray, panel, dialog].forEach(box => box.addEventListener('click', e => {
    if (justDragged) return;
    const what = e.target.closest('[data-do]'), item = e.target.closest('[data-add]');
    if (what) does[what.dataset.do]();
    else if (item) add(item.dataset.add);
    else if (e.target === dialog || e.target.closest('.hb-add-x')) dialog.close();
  }));
  editBtn.addEventListener('click', start);
  grid.addEventListener('click', e => {
    const x = draft && e.target.closest('.hb-x');
    if (!x) return;
    const id = x.closest('.hb').dataset.id, name = nameOf(id), i = [...grid.querySelectorAll('.hb-x')].indexOf(x);
    commit({ page: T.remove(draft.now.page, id) });
    draw();
    const left = grid.querySelectorAll('.hb-x');
    (left[Math.min(i, left.length - 1)] || tray.querySelector('h2')).focus({ preventScroll: true });
    say(name + ' removed.');
  });

  // ── With the keyboard ─────────────────────────────────────────────────────
  const ARROWS = { ArrowUp: 'top', ArrowDown: 'bottom', ArrowLeft: 'left', ArrowRight: 'right' };
  // The closest block on that side of one
  function neighbour(id, side) {
    const at = ({ x, y, w, h }) => ({ left: x * 100, right: (x + w) * 100, top: y, bottom: y + h });
    const me = at(view.rects[id]), back = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[side], [lo, hi] = side === 'left' || side === 'right' ? ['top', 'bottom'] : ['left', 'right'];
    const sign = side === 'left' || side === 'top' ? -1 : 1;
    return Object.keys(view.rects).filter(k => k !== id).map(k => {
      const o = at(view.rects[k]), away = (o[back] - me[side]) * sign, aside = Math.max(0, o[lo] - me[hi], me[lo] - o[hi]);
      return { k, away, cost: away + aside * 3 + Math.abs(o[lo] - me[lo]) / 10 };
    }).filter(o => o.away > -1).sort((a, b) => a.cost - b.cost).map(o => o.k)[0];
  }
  grid.addEventListener('keydown', e => {
    const side = ARROWS[e.key], line = e.target.closest('.hb-line');
    if (!draft || !side || drag) return;
    const back = side === 'left' || side === 'top';
    if (line) {
      const l = view.lines.find(v => v.key === line.dataset.key), along = side === 'left' || side === 'right';
      if (!l || (l.axis === 'x') !== along) return;
      e.preventDefault();
      const page = T.resize(draft.now.page, l, (l.axis === 'x' ? 1 : 24) * (back ? -1 : 1));
      if (!same(page, draft.now.page)) { commit({ page }); draw(); }
      return;
    }
    if (!e.target.classList.contains('hb-grip')) return;
    e.preventDefault();
    const id = e.target.closest('.hb').dataset.id, block = { id, t: live.get(id).t };
    if (!desk.matches) {
      const ids = T.inOrder(draft.now.page, draft.now.order).map(b => b.id), i = ids.indexOf(id), to = i + (back ? -1 : 1);
      if (to < 0 || to >= ids.length) return;
      ids.splice(to, 0, ids.splice(i, 1)[0]);
      commit({ order: ids });
      say(`${nameOf(id)}: position ${to + 1} of ${ids.length}.`);
    } else {
      const to = neighbour(id, side);
      // beside: with nothing on that side yet, next to the block above (or below)
      const by = e.shiftKey ? (side === 'left' || side === 'right' ? to || neighbour(id, 'top') || neighbour(id, 'bottom') : to) : to;
      if (!by) return;
      const page = e.shiftKey ? T.move(draft.now.page, block, { id: by, side }) : T.swap(draft.now.page, id, by);
      if (!page) return say('There is no room there.');
      commit({ page });
      say(e.shiftKey ? `${nameOf(id)}: ${{ left: 'left of', right: 'right of', top: 'above', bottom: 'below' }[side]} ${nameOf(by)}.` : `${nameOf(id)} and ${nameOf(by)} traded places.`);
    }
    draw();
    const el = live.get(id).el;
    el.querySelector('.hb-grip').focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest' });
  });
  document.addEventListener('keydown', e => {
    if (!draft || dialog.open) return;
    if (e.key === 'Escape' && drag) { e.preventDefault(); drop(null, true); }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !drag) { e.preventDefault(); undo(); }
  });

  // ── Dragging ──────────────────────────────────────────────────────────────
  // With a mouse a block is picked up anywhere, by touch at its handle (elsewhere a finger scrolls the page)
  function begin(e, what) {
    drag = Object.assign({ x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, scroll: scrollY, on: false, pointer: e.pointerId }, what);
  }
  grid.addEventListener('pointerdown', e => {
    if (!draft || drag || e.button) return;
    const el = e.target.closest('.hb'), grip = e.target.closest('.hb-grip'), line = e.target.closest('.hb-line');
    if (line) {
      e.preventDefault();
      line.focus({ preventScroll: true });
      return begin(e, { line: view.lines.find(l => l.key === line.dataset.key), before: draft.now.page });
    }
    if (!el || (e.target.closest('button') && !grip) || (e.pointerType !== 'mouse' && !grip)) return;
    e.preventDefault();          // no text selection, and no scrolling from the handle
    if (grip) grip.focus({ preventScroll: true });
    begin(e, { el, block: { id: el.dataset.id, t: el.dataset.type } });
  });
  tray.addEventListener('pointerdown', e => {
    const item = e.target.closest('[data-add]');
    if (drag || e.button || e.pointerType !== 'mouse' || !item || item.disabled) return;   // by touch: a tap adds it
    const t = item.dataset.add;
    begin(e, { item, block: { id: types[t].many ? t + '-' + Math.random().toString(36).slice(2, 8) : t, t } });
  });

  const hole = document.createElement('div');      // where the block would land
  hole.className = 'hb-hole';

  function lift() {
    const d = drag;
    d.on = true;
    if (d.line) { root.classList.add('hm-resizing', d.line.axis); return; }
    root.classList.add('hm-dragging');
    if (!desk.matches) {
      d.order = T.inOrder(draft.now.page, draft.now.order).map(b => b.id);
      d.from = d.order.indexOf(d.block.id);
      d.el.classList.add('held');
    } else {
      d.before = draft.now.page;
      if (d.item) {
        d.held = document.createElement('div');
        d.held.className = 'hb-chip';
        d.held.innerHTML = ICON.grip + `<span>${esc(types[d.block.t].name)}</span>`;
        d.held.style.left = d.x0 - 24 + 'px'; d.held.style.top = d.y0 - 22 + 'px';
        document.body.appendChild(d.held);
      } else {
        const r = d.el.getBoundingClientRect();
        d.held = d.el;
        put(hole, view.rects[d.block.id]);
        grid.appendChild(hole);
        Object.assign(d.el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', transformOrigin: `${d.x0 - r.left}px ${d.y0 - r.top}px` });
        d.el.classList.add('held');
        void d.el.offsetWidth;   // so that the shrinking is animated
        d.el.style.scale = Math.min(1, 270 / r.width, 230 / r.height);
      }
    }
    d.raf = requestAnimationFrame(tick);
  }
  // Every frame: the block follows the pointer, the page scrolls near its edges, and shows where it would go
  function tick() {
    const d = drag;
    if (!d || !d.on) return;
    const now = performance.now(), px = Math.hypot(d.x - d.lx, d.y - d.ly) / Math.max(1, now - d.lt);
    d.speed = d.lt ? d.speed * .7 + px * .3 : 1;               // px per ms, evened out over a few frames
    d.lx = d.x; d.ly = d.y; d.lt = now;
    const head = desk.matches ? 110 : 90, foot = innerHeight - 80;
    const pull = d.y < head ? d.y - head : d.y > foot ? d.y - foot : 0;
    if (pull && !(desk.matches && d.x > innerWidth - TRAY)) window.scrollBy({ top: pull / 5, behavior: 'instant' });
    if (d.order) {
      const by = d.y + scrollY - d.y0 - d.scroll;
      d.el.style.translate = `0 ${by}px`;
      const to = Math.max(0, Math.min(d.order.length - 1, Math.round(d.from + by / ROW)));
      if (d.order[to] !== d.block.id) {
        d.order.splice(d.order.indexOf(d.block.id), 1);
        d.order.splice(to, 0, d.block.id);
        d.order.forEach((id, i) => { if (id !== d.block.id) live.get(id).el.style.setProperty('--y', i); });
      }
    } else {
      d.held.style.translate = `${d.x - d.x0}px ${d.y - d.y0}px`;
      aim();
      if (d.refit && now > d.refit && d.speed < .3) { d.refit = 0; draw(true); }
    }
    d.raf = requestAnimationFrame(tick);
  }
  // What the pointer is over decides where the block goes. It looks at the page as it is shown, so over the space
  // that has opened up nothing changes and there is no going back and forth; with one exception: near the left or
  // right end of a space above or below a block, beside that block is meant.
  function aim() {
    const d = drag, g = grid.getBoundingClientRect(), cell = (g.width + T.GAP_X * scale) / T.COLS;
    if (d.x > innerWidth - TRAY) return settle(d.item ? 'none' : 'out');
    const px = d.x - g.left, py = d.y - g.top;
    const box = r => ({ l: r.x * cell, r: (r.x + r.w) * cell - T.GAP_X * scale, t: r.y * scale, b: (r.y + r.h) * scale });
    const off = b => Math.hypot(Math.max(0, b.l - px, px - b.r), Math.max(0, b.t - py, py - b.b));
    const own = view.rects[d.block.id], at = d.at, REACH = 120;
    const reach = b => Math.min((b.r - b.l) * .28, REACH);
    const offPage = px < -14 || px > g.width + 14;
    if (own && off(box(own)) < 6) {
      const b = box(own), left = px - b.l, right = b.r - px;
      if (at && !at.id && (at.side === 'left' || at.side === 'right')) {      // beside the whole page: only at its edge
        if (offPage || Math.min(px, g.width - px) < 40) { d.wait = null; return; }
      } else if (at && at.id && !at.out && (at.side === 'top' || at.side === 'bottom') && Math.min(left, right) < reach(b)) {
        return settle({ id: at.id, side: left < right ? 'left' : 'right' });
      } else { d.wait = null; return; }
    }
    const others = Object.entries(view.rects).filter(([id]) => id !== d.block.id).map(([id, r]) => ({ id, b: box(r) }));
    if (!others.length) return settle({ side: 'bottom' });
    if (offPage) return settle({ side: px < 0 ? 'left' : 'right' });      // off the page: beside all of it
    if (py > view.h * scale + 14) return settle({ side: 'bottom' });
    const { id, b } = others.sort((m, n) => off(m.b) - off(n.b))[0];
    const left = px - b.l, right = b.r - px, up = py - b.t, down = b.b - py;
    const sideways = Math.min(left, right), updown = Math.min(up, down);
    // the outer quarters are for beside, the middle for above and below; along the very top and bottom edge too
    const beside = sideways < reach(b) && !(updown < 12 && sideways > updown);
    const side = beside ? (left < right ? 'left' : 'right') : up < down ? 'top' : 'bottom';
    const alone = view.rects[id].w === T.COLS;                 // a section of its own: no larger group to go next to
    settle((beside ? sideways : updown) < 10 && !alone ? { id, side, out: true } : { id, side });
  }
  function settle(at) {
    const d = drag, key = JSON.stringify(at);
    if (key === d.key) { d.wait = null; return; }
    const now = performance.now();
    if (!d.wait || d.wait.key !== key) { d.wait = { key, since: now }; if (!d.now) return; }
    // passing over a place is not choosing it: the pointer has to slow down there, or stay a little
    const edge = at.side && !at.id && view.h && at.side !== 'bottom', stay = now - d.wait.since;
    if (!d.now && stay < (d.speed > .45 || edge ? 200 : 50)) return;
    d.wait = null; d.key = key; d.at = at;
    const page = at === 'none' ? d.before : at === 'out' ? T.remove(d.before, d.block.id)
      : T.move(d.before, d.block, at) || (at.id && T.move(d.before, d.block, { id: at.id, side: d.y - grid.getBoundingClientRect().top < (view.rects[at.id].y + view.rects[at.id].h / 2) * scale ? 'top' : 'bottom' }));
    if (!page) return;
    tray.classList.toggle('drop', at === 'out');
    draft.now = Object.assign({}, draft.now, { page });
    draw();
    d.refit = now + 280;
    const r = view.rects[d.block.id];
    // the block itself is in the hand: on the page is the space for it
    if (d.item && live.has(d.block.id)) live.get(d.block.id).el.classList.add('coming');
    if (!r) return hole.remove();
    const fresh = !hole.isConnected;
    if (fresh) { hole.classList.add('still'); grid.appendChild(hole); }
    put(hole, r);
    if (fresh) { void hole.offsetWidth; hole.classList.remove('still'); }
  }

  window.addEventListener('pointermove', e => {
    const d = drag;
    if (!d || e.pointerId !== d.pointer) return;
    d.x = e.clientX; d.y = e.clientY;
    if (!d.on && Math.hypot(d.x - d.x0, d.y - d.y0) > (d.line ? 2 : 4)) lift();
    if (!d.on || !d.line) return;
    const by = d.line.axis === 'x' ? Math.round((d.x - d.x0) / ((grid.clientWidth + T.GAP_X * scale) / T.COLS))
      : Math.round((d.y + scrollY - d.y0 - d.scroll) / scale / 8) * 8;
    if (by === d.by) return;
    d.by = by;
    draft.now = Object.assign({}, draft.now, { page: T.resize(d.before, d.line, by) });
    draw();
  });
  function drop(e, cancel) {
    const d = drag;
    if (!d || (e && e.pointerId !== d.pointer)) return;
    if (d.on && !cancel && !d.line && !d.order) { d.now = true; aim(); }      // let go counts, however quick it was
    drag = null;
    if (!d.on) return;
    justDragged = true; setTimeout(() => { justDragged = false; });
    cancelAnimationFrame(d.raf);
    root.classList.remove('hm-dragging', 'hm-resizing', 'x', 'y');
    tray.classList.remove('drop');
    if (d.order) {
      const from = d.el.getBoundingClientRect().top, ids = T.inOrder(draft.now.page, draft.now.order).map(b => b.id);
      d.el.classList.remove('held'); d.el.style.translate = '';
      if (!cancel && d.order.join() !== ids.join()) { commit({ order: d.order }); say(`${nameOf(d.block.id)}: position ${d.order.indexOf(d.block.id) + 1} of ${ids.length}.`); }
      grid.classList.add('still'); draw();
      const by = from - d.el.getBoundingClientRect().top;
      grid.classList.remove('still');
      if (!calm.matches) d.el.animate([{ translate: `0 ${by}px` }, { translate: '0 0' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
      return;
    }
    const page = draft.now.page, changed = !cancel && !same(page, d.before);
    draft.now = Object.assign({}, draft.now, { page: d.before });
    if (changed) commit({ page });
    if (d.line) { draw(); if (changed) say('Resized.'); return; }
    const from = d.held.getBoundingClientRect();
    hole.remove();
    if (d.item) d.held.remove();
    else { d.el.classList.remove('held'); ['left', 'top', 'width', 'height', 'transformOrigin', 'translate', 'scale'].forEach(k => { d.el.style[k] = ''; }); }
    document.querySelectorAll('.hb.coming').forEach(el => el.classList.remove('coming'));
    const el = live.has(d.block.id) && T.has(draft.now.page, d.block.id) ? live.get(d.block.id).el : null;
    if (el) el.classList.add('still');
    draw();
    if (el) {                    // from the hand into its place
      const to = el.getBoundingClientRect();
      if (!calm.matches) {
        el.classList.add('landing');
        el.animate([{ transformOrigin: '0 0', transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width},${(d.item ? from.width / to.width : from.height / to.height)})`, opacity: d.item ? 0 : 1 }, { transformOrigin: '0 0', transform: 'none', opacity: 1 }],
          { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished.finally(() => el.classList.remove('landing'));
      }
      el.classList.remove('still');
    }
    if (changed) say(el ? `${types[d.block.t].name} ${d.item ? 'added' : 'moved'}.` : `${types[d.block.t].name} removed.`);
  }
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', e => drop(e, true));

  // The edges between blocks, to drag
  function drawLines() {
    const have = new Map([...grid.querySelectorAll(':scope > .hb-line')].map(el => [el.dataset.key, el]));
    const lines = draft && desk.matches && view && !(drag && drag.on && !drag.line) ? view.lines : [];
    lines.forEach(l => {
      let el = have.get(l.key);
      have.delete(l.key);
      if (!el) {
        el = document.createElement('div');
        el.className = 'hb-line ' + l.axis; el.dataset.key = l.key; el.tabIndex = 0;
        el.setAttribute('role', 'separator'); el.setAttribute('aria-orientation', l.axis === 'x' ? 'vertical' : 'horizontal');
        el.setAttribute('aria-label', l.axis === 'x' ? 'Width of the blocks on either side' : 'Height of the blocks above');
        grid.appendChild(el);
      }
      put(el, { x: l.x, y: l.y, w: l.w || 0, h: l.h || 0 });
    });
    have.forEach(el => el.remove());
  }

  // ── Keeping up ────────────────────────────────────────────────────────────
  const again = () => { if (drag) drop(null, true); grid.classList.add('still'); measure(); draw(); void grid.offsetWidth; grid.classList.remove('still'); };
  [desk, phone].forEach(m => m.addEventListener('change', again));
  window.addEventListener('resize', () => { if (draft && desk.matches) again(); });
  window.addEventListener('storage', e => {      // another tab, or the account's copy arriving
    if (e.key !== KEY && e.key !== null) return;
    const before = JSON.stringify(saved.opts);
    saved = read();
    if (JSON.stringify(saved.opts) !== before) live.forEach(n => n.api.opts && n.api.opts());
    if (!draft) slide(draw);
  });
  H.mine.onChange(() => {
    if (!draft && !saved.page) draw();           // the standard page depends on whether you have stocks
    live.forEach(n => n.api.mine && n.api.mine());
  });

  // The header's links: /markets#earnings and the like bring that block into view
  let aiming = null;
  function goToBlock() {
    const t = location.hash.slice(1);
    if (draft || !known(t)) return;
    if (!T.leaves(current().page).some(b => b.t === t)) { guest = t; draw(); }
    const el = grid.querySelector(`:scope > .hb[data-type="${t}"]`);
    if (!el) return;
    const bar = document.querySelector('.kh');
    const aim = behavior => window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + scrollY - (bar ? bar.offsetHeight : 0) - 20), behavior });
    aim(calm.matches ? 'auto' : 'smooth');
    // Blocks above grow while they load: stay with this one for a few seconds, unless the reader moves on
    if (aiming) aiming.abort();
    const stop = aiming = new AbortController(), o = new ResizeObserver(() => aim('auto'));
    const later = setTimeout(() => { o.observe(grid); [...grid.children].forEach(x => o.observe(x)); }, 500), end = setTimeout(() => stop.abort(), 5000);
    ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(e => window.addEventListener(e, () => stop.abort(), { signal: stop.signal, passive: true }));
    stop.signal.addEventListener('abort', () => { clearTimeout(later); clearTimeout(end); o.disconnect(); });
  }
  addEventListener('hashchange', goToBlock);
  document.addEventListener('click', e => {      // the same link again: no hashchange, still go there
    const a = e.target.closest('a[href*="#"]');
    if (a && a.hash && a.hash === location.hash && a.pathname === location.pathname) goToBlock();
  });

  measure();
  draw();
  if (location.hash) requestAnimationFrame(goToBlock);
})();
