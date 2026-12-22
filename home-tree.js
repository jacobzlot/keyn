/**
 * The shape of the home page and every way to change it. Pure functions, no DOM: home-layout.js draws the result.
 *
 * A page is { col: [nodes] }, its sections from top to bottom. A node is one of
 *   { id, t, h? }      a block of type t. h: its height in px once the visitor has set one, else the type's own
 *   { row: [nodes] }   side by side; each has w, its width in twelfths of the page
 *   { col: [nodes] }   on top of each other, inside a row
 * Rows and columns nest, so a tall block can stand beside a stack that is itself split. Blocks always fill the
 * page: a shorter column is stretched to the height of the tallest one beside it, so there are no holes.
 *
 * The functions return a new page and leave the one they are given alone. Heights are at full size, in px.
 */
(function () {
  'use strict';
  const H = window.KEYNHome;
  const COLS = 12, MIN_W = 3, GAP_X = 28, GAP_Y = 32, DEEPEST = 8;

  const kids = n => n.row || n.col;
  const copy = n => JSON.parse(JSON.stringify(n));
  const sum = a => a.reduce((s, v) => s + v, 0);
  const gaps = n => (n.col.length - 1) * GAP_Y;
  const type = t => H.types[t] || { w: 4, h: () => 400, min: 200 };
  function leaves(n, out = []) {
    if (kids(n)) kids(n).forEach(k => leaves(k, out)); else out.push(n);
    return out;
  }

  // ── Sizes ─────────────────────────────────────────────────────────────────
  const minW = n => (n.row ? sum(n.row.map(minW)) : n.col ? Math.max(MIN_W, ...n.col.map(minW)) : MIN_W);
  const minH = n => (n.row ? Math.max(...n.row.map(minH)) : n.col ? sum(n.col.map(minH)) + gaps(n) : type(n.t).min);
  // The height a node asks for at width w. grow: what an opened detail needs for now (home-layout.js), never saved
  function natural(n, w) {
    if (n.row) return Math.max(...n.row.map(k => natural(k, k.w)));
    if (n.col) return n.col.length ? sum(n.col.map(k => natural(k, w))) + gaps(n) : 0;
    return Math.max(type(n.t).min, n.h || type(n.t).h(w)) + (n.grow || 0);
  }
  // Share total in proportion to vals, nobody under their minimum
  function spread(vals, mins, total) {
    const out = [];
    let open = vals.map((_, i) => i), left = total;
    while (open.length) {
      const all = sum(open.map(i => vals[i])), low = open.filter(i => vals[i] / all * left < mins[i]);
      if (!low.length) { open.forEach(i => { out[i] = vals[i] / all * left; }); break; }
      low.forEach(i => { out[i] = mins[i]; left -= mins[i]; });
      open = open.filter(i => !low.includes(i));
    }
    return out;
  }
  function wholes(parts) {         // round a split so that it still adds up
    let at = 0;
    return parts.map(p => { const from = Math.round(at); at += p; return Math.round(at) - from; });
  }
  function setHeight(n, h, w) {
    if (n.row) n.row.forEach(k => setHeight(k, h, k.w));
    else if (n.col) spread(n.col.map(k => natural(k, w)), n.col.map(minH), h - gaps(n)).forEach((v, i) => setHeight(n.col[i], v, w));
    else n.h = Math.round(Math.max(type(n.t).min, h));
  }

  // ── Tidying up after a change ─────────────────────────────────────────────
  // A row or column left with one node becomes that node; a row in a row and a column in a column join
  function shape(n, top) {
    if (!kids(n)) return n;
    const dir = n.row ? 'row' : 'col', list = [];
    kids(n).map(k => shape(k)).filter(Boolean).forEach(k => {
      if (!k[dir]) return list.push(k);
      const all = dir === 'row' ? sum(k.row.map(x => x.w)) : 1;
      k[dir].forEach(x => { if (dir === 'row') x.w *= k.w / all; list.push(x); });
    });
    if (top) return { col: list };
    if (!list.length) return null;
    const out = list.length === 1 ? list[0] : { [dir]: list };
    delete out.w;
    if (n.w) out.w = n.w;
    return out;
  }
  function fit(n, w) {
    if (n.col) n.col.forEach(k => { delete k.w; fit(k, w); });
    if (n.row) wholes(spread(n.row.map(k => k.w || MIN_W), n.row.map(minW), w)).forEach((v, i) => { n.row[i].w = v; fit(n.row[i], v); });
    return n;
  }
  const tidy = page => fit(shape(page, true), COLS);
  const depth = n => (kids(n) ? 1 + Math.max(0, ...kids(n).map(depth)) : 0);
  const fits = page => minW(page) <= COLS && depth(page) <= DEEPEST;

  // ── Where everything goes ─────────────────────────────────────────────────
  /** { h: the page's height, rects: { id: { x, w in twelfths, y, h in px } }, lines: the edges that can be dragged,
   *    size: Map(node -> rect) } */
  function place(page) {
    const rects = {}, lines = [], size = new Map(), h = natural(page, COLS);
    (function put(n, x, y, w, h, path) {
      size.set(n, { x, y, w, h });
      if (n.row) {
        let at = x;
        n.row.forEach((k, i) => {
          if (i) lines.push({ key: 'x' + path.concat(i).join('.'), axis: 'x', path, i, x: at, y, h });
          put(k, at, y, k.w, h, path.concat(i));
          at += k.w;
        });
      } else if (n.col) {
        const own = n.col.map(k => natural(k, w)), all = sum(own), free = h - gaps(n) - all;
        let at = y;
        n.col.forEach((k, i) => {
          const kh = own[i] + free * own[i] / all;
          put(k, x, at, w, kh, path.concat(i));
          at += kh;
          if (n === page || i < n.col.length - 1) lines.push({ key: 'y' + path.concat(i).join('.'), axis: 'y', path, i, x, w, y: at });
          at += GAP_Y;
        });
      } else rects[n.id] = { x, y, w, h };
    })(page, 0, 0, COLS, h, []);
    return { h, rects, lines, size };
  }

  // ── Changing the page ─────────────────────────────────────────────────────
  // The steps down to a block: [{ p: parent, i: its place in it }], the page first
  function way(page, id) {
    const steps = [];
    return (function look(n) {
      return kids(n).some((k, i) => {
        steps.push({ p: n, i });
        if (kids(k) ? look(k) : k.id === id) return true;
        steps.pop();
        return false;
      });
    })(page) ? steps : null;
  }
  const has = (page, id) => !!way(page, id);

  function remove(page, id) {
    page = copy(page);
    const steps = way(page, id);
    if (steps) { const { p, i } = steps.pop(); kids(p).splice(i, 1); }
    return tidy(page);
  }

  /** Put block { id, t } next to another.
   *  at: { id: the block it goes next to, side: 'left' | 'right' | 'top' | 'bottom',
   *        out: true = next to the largest group that ends at that same edge, not just that block }
   *      or { side } alone: beside, above or below everything. Returns null if it doesn't fit there. */
  function insert(page, block, at) {
    page = copy(page);
    const leaf = { id: block.id, t: block.t };
    const across = at.side === 'left' || at.side === 'right', first = at.side === 'left' || at.side === 'top';
    const pair = (n, dir) => ({ [dir]: first ? [leaf, n] : [n, leaf] });
    if (!at.id || !page.col.length) {
      if (across && page.col.length) { leaf.w = MIN_W; page = { col: [pair({ col: page.col, w: COLS - MIN_W }, 'row')] }; }
      else if (first) page.col.unshift(leaf); else page.col.push(leaf);
      page = tidy(page);
      return fits(page) ? page : null;
    }
    const steps = way(page, at.id);
    if (!steps) return null;
    let d = steps.length - 1;
    const atEdge = ({ p, i }) => (!!p.row !== across) || i === (first ? 0 : kids(p).length - 1);
    if (at.out) while (d > 0 && atEdge(steps[d])) d--;
    let { p, i } = steps[d], n = kids(p)[i];
    if (across && n.row) { p = n; i = first ? 0 : n.row.length - 1; n = p.row[i]; }    // beside a row: one more in it
    const joins = across ? p.row : p.col;
    // in a stack inside a row there is a height to keep: share the block's own, if that leaves both enough
    if (!across && p !== page) {
      const { size } = place(page), room = size.get(n).h - GAP_Y, need = type(leaf.t).min;
      if (room >= need + minH(n)) {
        if (joins) p.col.forEach(k => setHeight(k, size.get(k).h, size.get(k).w));
        leaf.h = Math.round(Math.min(Math.max(room / 2, need), room - minH(n)));
        setHeight(n, room - leaf.h, size.get(n).w);
      }
    }
    if (joins) {
      if (across) leaf.w = sum(p.row.map(k => k.w)) / p.row.length;     // an equal share
      kids(p).splice(first ? i : i + 1, 0, leaf);
    } else {
      const box = pair(n, across ? 'row' : 'col');
      if (n.w) box.w = n.w;
      if (across) { leaf.w = type(leaf.t).w; n.w = kids(n) ? 8 : type(n.t).w; }   // as wide as each likes to be
      kids(p)[i] = box;
    }
    page = tidy(page);
    return fits(page) ? page : null;
  }

  // Moved within its own row or stack: everything there keeps its size
  function keepSizes(before, page, id) {
    const name = n => leaves(n).map(l => l.id).sort().join();
    const { p } = way(page, id).pop(), dir = p.row ? 'row' : 'col', group = n => n[dir] && n[dir].map(name).sort().join('|');
    const same = (function find(n) { return !kids(n) ? null : group(n) === group(p) ? n : kids(n).map(find).find(Boolean) || null; })(before);
    if (!same) return page;
    const old = {};
    leaves(same).forEach(l => { old[l.id] = l; });
    p[dir].forEach(k => {
      if (dir === 'row') k.w = same.row.find(x => name(x) === name(k)).w;
      leaves(k).forEach(l => { delete l.h; if (old[l.id].h) l.h = old[l.id].h; });
    });
    return fit(page, COLS);
  }
  /** Take a block from where it is (if it is on the page) and put it at `at`, see insert(). */
  function move(before, block, at) {
    const page = insert(remove(before, block.id), block, at);
    return page && keepSizes(before, page, block.id);
  }
  /** Two blocks trade places; the places keep their size. */
  function swap(page, a, b) {
    page = copy(page);
    const all = leaves(page), x = all.find(l => l.id === a), y = all.find(l => l.id === b);
    [x.id, x.t, y.id, y.t] = [y.id, y.t, x.id, x.t];
    return page;
  }
  /** Drag one of place()'s lines: by twelfths sideways, by px up and down. */
  function resize(page, line, by) {
    page = copy(page);
    const { size } = place(page), n = line.path.reduce((at, i) => kids(at)[i], page), list = kids(n), { i } = line;
    const between = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    if (line.axis === 'x') {
      const a = list[i - 1], b = list[i], d = between(by, minW(a) - a.w, b.w - minW(b));
      a.w += d; b.w -= d;
      return fit(page, COLS);
    }
    const a = list[i], ha = size.get(a).h, w = size.get(a).w;
    if (n === page) { setHeight(a, between(ha + by, minH(a), 4000), w); return page; }
    // two blocks in a stack: what one gains the other loses
    const b = list[i + 1], hb = size.get(b).h, d = between(by, minH(a) - ha, hb - minH(b));
    list.forEach(k => setHeight(k, size.get(k).h, w));
    setHeight(a, ha + d, w); setHeight(b, hb - d, w);
    return page;
  }

  // ── Smaller screens ───────────────────────────────────────────────────────
  /** Every block in reading order, or in the visitor's own order (ids). One that order doesn't know goes after
   *  the block before it on the page. */
  function inOrder(page, order) {
    const all = leaves(page);
    if (!order) return all;
    const out = order.map(id => all.find(l => l.id === id)).filter((l, i, a) => l && a.indexOf(l) === i);
    all.forEach((l, i) => { if (!out.includes(l)) out.splice(i ? out.indexOf(all[i - 1]) + 1 : 0, 0, l); });
    return out;
  }
  /** Tablets: large blocks at full width, small ones in pairs. */
  function paired(list) {
    const page = { col: [] };
    let half = null;
    list.forEach(({ id, t }) => {
      const leaf = { id, t, h: type(t).h(type(t).w > 6 ? 8 : 4) };     // a tablet is about as wide as 8 twelfths
      if (type(t).w > 6) page.col.push(leaf);
      else if (half) { half.row.push(leaf); half = null; }
      else page.col.push(half = { row: [leaf] });
    });
    return tidy(page);
  }

  // ── Reading what was saved ────────────────────────────────────────────────
  /** The nodes anyone could have written, as a page this file can rely on. known(type): is there such a block? */
  function read(nodes, known) {
    const seen = new Set();
    const clean = (n, deep) => {
      if (!n || typeof n !== 'object' || deep > DEEPEST) return null;
      const w = n.w > 0 && n.w <= COLS ? { w: +n.w } : {};
      const list = Array.isArray(n.row) ? n.row : Array.isArray(n.col) ? n.col : null;
      if (list) return { [Array.isArray(n.row) ? 'row' : 'col']: list.map(k => clean(k, deep + 1)).filter(Boolean).map(k => (n.row && !k.w ? { ...k, w: MIN_W } : k)), ...w };
      if (typeof n.id !== 'string' || !n.id || seen.has(n.id) || !known(n.t)) return null;
      seen.add(n.id);
      return { id: n.id, t: n.t, ...(n.h >= 40 && n.h <= 4000 ? { h: Math.round(n.h) } : {}), ...w };
    };
    const page = tidy({ col: nodes.map(n => clean(n, 1)).filter(Boolean) });
    return fits(page) ? page : { col: leaves(page).map(({ id, t }) => ({ id, t })) };
  }
  /** The first version of the page: a list of blocks a third, two thirds or a whole page wide, filling rows. */
  function fromRows(blocks) {
    const rows = [];
    let used = 3;
    blocks.forEach(b => {
      const w = [1, 2, 3].includes(b && b.w) ? b.w : 1;
      if (used + w > 3) { rows.push({ row: [] }); used = 0; }
      used += w;
      if (b) rows[rows.length - 1].row.push({ id: b.id, t: b.t, w: w * 4 });
    });
    return rows;
  }
  /** The same page always as the same text, to compare and to save. */
  function plain(n) {
    const w = n.w ? { w: n.w } : {};
    return n.row ? { row: n.row.map(plain), ...w } : n.col ? { col: n.col.map(plain), ...w } : { id: n.id, t: n.t, ...(n.h ? { h: n.h } : {}), ...w };
  }

  H.tree = { COLS, GAP_X, GAP_Y, leaves, place, has, remove, move, swap, resize, inOrder, paired, read, fromRows, plain, copy };
})();
