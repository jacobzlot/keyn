/**
 * The home page's layout: which blocks show, in what order and how wide, and the Customize mode.
 *
 * Saved in localStorage 'keyn_home' and synced to the account by keyn-account.js:
 *   { v: 1, at: ms of the last edit,
 *     blocks: [{ id, t: block type, w: width in thirds, 1-3 }],   null = the standard page (standard() below),
 *                                                                 which can then keep improving
 *     opts: { block id: { setting: text } } }                     the blocks' own settings
 *
 * The page is a grid of three columns (two on tablets, one on phones). Blocks fill rows in order. A row
 * that isn't full stretches its last block, so there are never holes; in Customize mode the free space
 * shows as a place to add a block instead.
 */
(function () {
  'use strict';
  const H = window.KEYNHome, { $, esc, types } = H;
  const KEY = 'keyn_home', MAX_BLOCKS = 24;
  const SIZES = [[1, 'Small'], [2, 'Medium'], [3, 'Full width']];
  const grid = $('hm-grid'), editBtn = $('hm-edit');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const wide = matchMedia('(min-width: 1101px)'), mid = matchMedia('(min-width: 761px)');
  const columns = () => (wide.matches ? 3 : mid.matches ? 2 : 1);

  // ── The saved layout ──────────────────────────────────────────────────────
  function read() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* unreadable: the standard page */ }
    v = v && typeof v === 'object' ? v : {};
    const ok = Array.isArray(v.blocks);
    return { v: 1, at: v.at || 0, opts: v.opts && typeof v.opts === 'object' ? v.opts : {},
             blocks: ok ? v.blocks.filter(b => b && b.id && b.t).map(b => ({ id: String(b.id), t: String(b.t), w: [1, 2, 3].includes(b.w) ? b.w : 1 })) : null };
  }
  let saved = read();
  function write() {
    saved.at = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { /* private mode: it lasts for this visit */ }
  }
  // Next to the sentiment dials: your own stocks if you have any, else a list of ideas
  const standard = () => [
    { id: 'map', t: 'map', w: 2 }, { id: 'news', t: 'news', w: 1 },
    { id: 'sentiment', t: 'sentiment', w: 2 },
    H.mine.any() ? { id: 'mine', t: 'mine', w: 1 } : { id: 'idea', t: H.ideasOpen() ? 'idea-keyn' : 'idea-street', w: 1 },
    { id: 'stocks', t: 'stocks', w: 3 },
    { id: 'earnings', t: 'earnings', w: 3 },
  ];

  let draft = null;              // the blocks being edited, in Customize mode
  const known = b => !!types[b.t];   // a type from a newer version of the page is kept, not shown
  const all = () => draft || saved.blocks || standard();

  // ── Blocks on the page ────────────────────────────────────────────────────
  const live = new Map();        // block id -> { el, api, mounted }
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

  function context(id, t) {
    return {
      opts: () => Object.assign({}, types[t].opts, saved.opts[id]),
      set: patch => { saved.opts[id] = Object.assign({}, saved.opts[id], patch); write(); },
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

  // Rows of `cols` columns, filled in order: [{ items: [index], used }]
  function rowsOf(widths, cols) {
    const rows = [];
    widths.forEach((w, i) => {
      let r = rows[rows.length - 1];
      if (!r || r.used + w > cols) { r = { items: [], used: 0 }; rows.push(r); }
      r.items.push(i); r.used += w;
    });
    return rows;
  }

  function draw() {
    const blocks = all().filter(known), cols = columns();
    const width = blocks.map(b => Math.min(b.w, cols)), want = [];
    grid.style.setProperty('--cols', cols);
    rowsOf(width, cols).forEach(r => {
      const last = r.items[r.items.length - 1], free = cols - r.used;
      if (!draft) width[last] += free;
      r.items.forEach(i => {
        const n = node(blocks[i]);
        n.el.style.gridColumn = 'span ' + width[i];
        toolbar(n.el, blocks[i]);
        want.push(n.el);
      });
      if (draft && free) want.push(slot(free, blocks[last].id));
    });
    if (draft) want.push(slot(cols, null));
    [...grid.children].forEach(c => { if (!want.includes(c)) c.remove(); });
    want.forEach((el, i) => { if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null); });
  }

  // Redraw, sliding every block from where it was to where it goes
  function redraw() {
    if (calm.matches || !grid.animate) return draw();
    const was = new Map([...grid.children].map(el => [el, el.getBoundingClientRect()]));
    draw();
    [...grid.children].forEach(el => {
      const a = was.get(el), b = el.getBoundingClientRect();
      if (!a) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' }); return; }
      if (a.left !== b.left || a.top !== b.top) {
        el.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    });
  }

  // ── Customize mode ────────────────────────────────────────────────────────
  const ICON = {
    grip: '<svg viewBox="0 0 16 16" aria-hidden="true"><g fill="currentColor"><circle cx="5.5" cy="3.5" r="1.3"/><circle cx="10.5" cy="3.5" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12.5" r="1.3"/><circle cx="10.5" cy="12.5" r="1.3"/></g></svg>',
    x: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
    size: w => `<svg viewBox="0 0 20 12" aria-hidden="true"><rect x="1" y="1" width="18" height="10" rx="2.5"/><rect class="f" x="1" y="1" width="${w * 6}" height="10" rx="2.5"/></svg>`,
  };
  const status = document.createElement('div');
  status.className = 'hb-status'; status.setAttribute('aria-live', 'polite');
  const say = t => { status.textContent = t; };

  function toolbar(el, b) {
    let bar = el.querySelector(':scope > .hb-bar');
    el.firstElementChild.inert = !!draft;
    if (!draft) { if (bar) bar.remove(); return; }
    const name = types[b.t].name;
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'hb-bar';
      bar.innerHTML = `<button type="button" class="hb-grip" aria-label="Move ${esc(name)} with the arrow keys">${ICON.grip}</button>
        <span class="hb-name">${esc(name)}</span>
        <span class="hb-size" role="group" aria-label="Width of ${esc(name)}">${SIZES.map(([w, l]) => `<button type="button" data-w="${w}" title="${l}" aria-label="${l}">${ICON.size(w)}</button>`).join('')}</span>
        <button type="button" class="hb-x" title="Remove" aria-label="Remove ${esc(name)}">${ICON.x}</button>`;
      el.appendChild(bar);
    }
    bar.querySelectorAll('[data-w]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.w === b.w));
  }
  function slot(span, after) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'hb-slot'; el.style.gridColumn = 'span ' + span;
    el.innerHTML = ICON.plus + '<span>Add a block</span>';
    el.addEventListener('click', () => gallery(after));
    return el;
  }

  const panel = document.createElement('div');
  panel.className = 'hb-panel'; panel.hidden = true;
  panel.setAttribute('role', 'toolbar'); panel.setAttribute('aria-label', 'Customize your home page');
  panel.innerHTML = `<button type="button" data-do="add">${ICON.plus}Add block</button><button type="button" data-do="reset">Reset</button>
    <span class="hb-panel-gap"></span><button type="button" data-do="cancel">Cancel</button><button type="button" class="ink" data-do="done">Done</button>`;
  document.body.append(panel, status);

  const plainCopy = blocks => blocks.map(b => ({ id: b.id, t: b.t, w: b.w }));
  const same = (a, b) => JSON.stringify(plainCopy(a)) === JSON.stringify(plainCopy(b));

  function start() {
    draft = plainCopy(all());
    document.documentElement.classList.add('hm-editing');
    panel.hidden = false; editBtn.hidden = true;
    redraw();
    window.scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
    panel.querySelector('[data-do="add"]').focus({ preventScroll: true });
    say('Customize mode. Move blocks with their handles, then choose Done.');
  }
  function stop(keep) {
    if (keep) {
      const blocks = same(draft, standard()) ? null : draft;
      if (!(blocks === null && saved.blocks === null) && !(blocks && saved.blocks && same(blocks, saved.blocks))) {
        saved.blocks = blocks;
        // settings of blocks that are gone go too
        const ids = new Set((blocks || standard()).map(b => b.id));
        Object.keys(saved.opts).forEach(id => { if (!ids.has(id)) delete saved.opts[id]; });
        write();
      }
    }
    draft = null;
    document.documentElement.classList.remove('hm-editing');
    panel.hidden = true; editBtn.hidden = false;
    redraw();
    [...live.keys()].forEach(id => { if (!all().some(b => b.id === id)) { near.unobserve(live.get(id).el); live.delete(id); } });
    editBtn.focus({ preventScroll: true });
    say(keep ? 'Your home page is saved.' : 'Changes discarded.');
  }

  editBtn.addEventListener('click', start);
  panel.addEventListener('click', e => {
    const what = e.target.closest('[data-do]');
    if (!what) return;
    ({ add: () => gallery(null), done: () => stop(true), cancel: () => stop(false),
       reset: () => { draft = standard(); redraw(); say('Back to the standard page. Choose Done to keep it.'); } })[what.dataset.do]();
  });

  // Move a block before position `to` counted without the block itself
  function move(id, to) {
    const i = draft.findIndex(b => b.id === id), [b] = draft.splice(i, 1);
    draft.splice(Math.max(0, Math.min(draft.length, to)), 0, b);
    redraw();
  }
  grid.addEventListener('click', e => {
    if (!draft) return;
    const el = e.target.closest('.hb'), btn = e.target.closest('button');
    if (!el || !btn) return;
    const i = draft.findIndex(b => b.id === el.dataset.id), b = draft[i];
    if (btn.dataset.w) {
      b.w = +btn.dataset.w;
      redraw();
    } else if (btn.classList.contains('hb-x')) {
      draft.splice(i, 1);
      redraw();
      const next = grid.querySelectorAll('.hb-x')[Math.min(i, draft.length - 1)];
      (next || panel.querySelector('[data-do="add"]')).focus({ preventScroll: true });
      say(types[b.t].name + ' removed.');
    }
  });
  grid.addEventListener('keydown', e => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
    if (!draft || !step || !e.target.classList.contains('hb-grip')) return;
    e.preventDefault();
    const id = e.target.closest('.hb').dataset.id, i = draft.findIndex(b => b.id === id);
    if (i + step < 0 || i + step >= draft.length) return;
    move(id, i + step);
    const el = live.get(id).el;
    el.querySelector('.hb-grip').focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest' });
    say(`${types[draft[i + step].t].name}: position ${i + step + 1} of ${draft.length}.`);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && draft && !drag && !document.querySelector('dialog[open]')) stop(false);
  });

  // Dragging. With a mouse a block is picked up anywhere, by touch at its handle (elsewhere a finger scrolls).
  let drag = null;
  grid.addEventListener('pointerdown', e => {
    if (!draft || drag || e.button) return;
    const el = e.target.closest('.hb'), grip = e.target.closest('.hb-grip');
    if (!el || (e.target.closest('button') && !grip) || (e.pointerType !== 'mouse' && !grip)) return;
    e.preventDefault();   // no text selection, and no scrolling from the handle
    if (grip) grip.focus({ preventScroll: true });
    drag = { id: el.dataset.id, el, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, pointer: e.pointerId };
  });
  function lift() {
    drag.on = true;
    drag.el.classList.add('dragging');
    document.documentElement.classList.add('hm-dragging');
    const g = document.createElement('div');
    g.className = 'hb-ghost';
    g.innerHTML = ICON.grip + `<span>${esc(types[live.get(drag.id).t].name)}</span>`;
    document.body.appendChild(g);
    drag.ghost = g;
    drag.raf = requestAnimationFrame(tick);
  }
  // Every frame: the label follows the pointer, the page scrolls near its edges, the block takes its new place
  function tick() {
    if (!drag || !drag.on) return;
    drag.ghost.style.transform = `translate(${drag.x + 10}px,${drag.y + 10}px)`;
    const top = 90, bottom = innerHeight - 90;
    const pull = drag.y < top ? drag.y - top : drag.y > bottom ? drag.y - bottom : 0;
    if (pull) window.scrollBy({ top: pull / 6, behavior: 'instant' });
    place();
    drag.raf = requestAnimationFrame(tick);
  }
  function place() {
    if (drag.at && Math.hypot(drag.x - drag.at.x, drag.y + scrollY - drag.at.y) < 10) return;   // settle before the next swap
    const g = grid.getBoundingClientRect(), x = drag.x - g.left, y = drag.y - g.top;
    const from = draft.findIndex(b => b.id === drag.id), own = drag.el;
    // where blocks belong, not where they are mid-slide: offset* (from the grid, which is positioned) ignores the animation
    const over = [...grid.querySelectorAll('.hb')].find(el => el !== own && x >= el.offsetLeft && x < el.offsetLeft + el.offsetWidth && y >= el.offsetTop && y < el.offsetTop + el.offsetHeight);
    if (!over) return;
    const to = draft.findIndex(b => b.id === over.dataset.id);
    const beside = over.offsetTop === own.offsetTop;   // same row: compare left to right, else top to bottom
    const past = beside ? x > over.offsetLeft + over.offsetWidth / 2 : y > over.offsetTop + over.offsetHeight / 2;
    if (to > from ? !past : past) return;
    drag.at = { x: drag.x, y: drag.y + scrollY };
    move(drag.id, to);
  }
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.on && Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > 4) lift();
  });
  function drop(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (drag.on) {
      cancelAnimationFrame(drag.raf);
      drag.ghost.remove();
      drag.el.classList.remove('dragging');
      document.documentElement.classList.remove('hm-dragging');
      say(`${types[live.get(drag.id).t].name}: position ${draft.findIndex(b => b.id === drag.id) + 1} of ${draft.length}.`);
    }
    drag = null;
  }
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);

  // ── Add a block ───────────────────────────────────────────────────────────
  const dialog = document.createElement('dialog');
  dialog.className = 'hb-add';
  dialog.setAttribute('aria-labelledby', 'hb-add-h');
  document.body.appendChild(dialog);
  dialog.addEventListener('click', e => {
    if (e.target === dialog || e.target.closest('.hb-add-x')) return dialog.close();
    const card = e.target.closest('[data-add]');
    if (card && !card.disabled) add(card.dataset.add);
  });
  let addAfter = null;           // id of the block the new one goes after; null = the end
  function gallery(after) {
    addAfter = after;
    const have = new Set(draft.map(b => b.t)), full = draft.length >= MAX_BLOCKS;
    const groups = {};
    Object.entries(types).forEach(([t, d]) => (groups[d.group] = groups[d.group] || []).push([t, d]));
    dialog.innerHTML = `<div class="hb-add-hd"><h2 id="hb-add-h">Add a block</h2><button type="button" class="hb-add-x" aria-label="Close">${ICON.x}</button></div>
      ${full ? `<p class="hb-add-full">Your page has ${MAX_BLOCKS} blocks, the most it can hold. Remove one to add another.</p>` : ''}
      ${['Your stocks', 'Stock ideas', 'Market'].filter(g => groups[g]).map(g => `<h3>${g}</h3><div class="hb-add-grid">${groups[g].map(([t, d]) => {
        const on = have.has(t), off = full || (on && !d.many);
        return `<button type="button" class="hb-card" data-add="${t}"${off ? ' disabled' : ''}>
          <span class="hb-card-n">${esc(d.name)}${on ? '<em>On your page</em>' : ''}${off ? '' : ICON.plus}</span><span class="hb-card-d">${esc(d.desc)}</span>
          <span class="hb-peek" data-peek="${t}" aria-hidden="true">${'<span><i class="ksk" style="width:44px"></i><i class="ksk" style="width:52px"></i></span>'.repeat(3)}</span></button>`;
      }).join('')}</div>`).join('')}`;
    dialog.showModal();
    if (mid.matches) dialog.querySelectorAll('[data-peek]').forEach(peek);     // on phones the cards are text only
  }
  // What the block would show right now, in place of a picture of it
  const peeks = {};              // type -> its rows, kept for the visit
  async function peek(el) {
    const t = el.dataset.peek;
    try {
      const rows = await (peeks[t] = peeks[t] || types[t].peek());
      if (!rows.length) throw new Error('empty');
      el.innerHTML = typeof rows === 'string' ? `<span class="note">${esc(rows)}</span>`
        : rows.map(([a, b, cls]) => `<span><b>${esc(a)}</b>${b ? `<em class="${cls}">${esc(b)}</em>` : ''}</span>`).join('');
      el.classList.toggle('text', typeof rows !== 'string' && !rows[0][1]);
    } catch (e) {                // nothing to preview: the name and description do
      delete peeks[t];
      el.remove();
    }
  }
  function add(t) {
    const id = types[t].many ? t + '-' + Math.random().toString(36).slice(2, 8) : t;
    const at = addAfter ? draft.findIndex(b => b.id === addAfter) + 1 : draft.length;
    // into a gap: as wide as the gap; else the block's own width
    const gap = addAfter ? columns() - rowsOf(draft.slice(0, at).map(b => Math.min(b.w, columns())), columns()).pop().used : 0;
    draft.splice(at, 0, { id, t, w: gap && columns() === 3 ? Math.min(gap, 3) : types[t].w });
    dialog.close();
    redraw();
    const el = live.get(id).el;
    el.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    el.querySelector('.hb-grip').focus({ preventScroll: true });
    el.classList.add('fresh');
    setTimeout(() => el.classList.remove('fresh'), 1600);
    say(types[t].name + ' added.');
  }

  // ── Keeping up ────────────────────────────────────────────────────────────
  [wide, mid].forEach(m => m.addEventListener('change', draw));
  window.addEventListener('storage', e => {      // another tab, or the account's copy arriving
    if (e.key !== KEY && e.key !== null) return;
    const before = JSON.stringify(saved.opts);
    saved = read();
    if (JSON.stringify(saved.opts) !== before) live.forEach(n => n.api.opts && n.api.opts());
    if (!draft) redraw();
  });
  H.mine.onChange(() => {
    delete peeks.mine;
    if (!draft && !saved.blocks) draw();         // the standard page depends on whether you have stocks
    live.forEach(n => n.api.mine && n.api.mine());
  });

  draw();
})();
