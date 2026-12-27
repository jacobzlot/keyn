// The screener's home (screener.html without a query), used by screener.js. Top to bottom:
//   the sentence    "Show me companies over $10B in any sector that ...": a screen written by picking words
//   the field       every US stock as a dot, largest to smallest; the sentence's matches light up
//   ready-made      Keyn's screens (and the visitor's own), each with its print (the same field in small,
//                   showing which sizes its matches come from) and its first three stocks
//   Keyn Top Rated  the index against the S&P 500
// ScreenerHome(ctx) -> {show, update}. ctx: what it needs of screener.js, see the call there.
(function () {
  'use strict';
  const { SCREENS, GROUPS, METRICS, esc, icon } = SCR;
  const $ = id => document.getElementById(id);
  const num = n => n.toLocaleString('en-US');
  const bar = w => `<i class="ksk" style="width:${w}px"></i>`;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';

  // ── The sentence ── each blank: the words, and the filters they stand for (free ones only)
  const min = (k, v) => [{ k, min: v, max: null }], max = (k, v) => [{ k, min: null, max: v }];
  const BLANKS = {
    size: [['companies of any size', []], ['companies over $200B', [{ k: 'cap', in: ['mega'] }]], ['companies over $10B', [{ k: 'cap', in: ['mega', 'large'] }]],
           ['companies worth $2B–10B', [{ k: 'cap', in: ['mid'] }]], ['companies worth $300M–2B', [{ k: 'cap', in: ['small'] }]], ['companies under $300M', [{ k: 'cap', in: ['micro', 'nano'] }]]],
    sector: [['any sector', []]],   // the rest come with the data
    business: [['are in any shape', []], ['grew sales 20%+', min('rev_growth', 0.2)], ['keep 20%+ of sales as profit', min('net_margin', 0.2)],
               ['earn 20%+ on equity', min('roe', 0.2)], ['pay a 3%+ dividend', min('div_yield', 0.03)]],
    price: [['trade at any price', []], ['cost under 15× earnings', [{ k: 'pe_ttm', min: 0, max: 15 }]], ['sit near their 52-week high', min('off_high', -0.03)],
            ['are 30%+ off their high', max('off_high', -0.3)], ['are up 20%+ in a year', min('perf_1y', 0.2)], ['have 20%+ upside', min('upside', 0.2)]],
  };
  const NAMES = { size: 'Size', sector: 'Sector', business: 'Business', price: 'Price' };
  const pick = { size: 0, sector: 0, business: 1, price: 5 };
  const FIELD_KEYS = ['market_cap', 'change_pct', 'cap', 'sector', 'rev_growth', 'net_margin', 'roe', 'div_yield', 'pe_ttm', 'off_high', 'perf_1y', 'upside'];
  const filtersWith = (blank, i) => Object.keys(BLANKS).flatMap(b => BLANKS[b][b === blank ? i : pick[b]][1]);

  // Good first screens, from every group
  const FIRST = ['top-keyn', 'wide-moats', 'fast-growers', 'fallen-quality', 'reliable-dividends', 'insiders-buying', 'cheap-profitable', 'gainers'];
  const TABS = [['first', 'Start here'], ...GROUPS.filter(g => g !== 'Start here').map(g => [g, g]), ['all', 'All']];

  // ── A field of dots ── stocks run down each column, largest first, so left is large and right is small.
  // Where there is no room for a dot each, a dot stands for the few stocks next to each other in size.
  function layout(W, H, n, least) {
    const per = Math.max(1, Math.ceil(least * least * n / (W * H))), dots = Math.ceil(n / per);
    let cell = Math.sqrt(W * H / dots), rows = Math.max(1, Math.round(H / cell));
    const cols = Math.ceil(dots / rows);
    return { per, dots, rows, cols, dx: W / cols, dy: H / rows };
  }
  function canvasOf(cv) {
    const W = cv.clientWidth, H = cv.clientHeight, d = Math.min(3, devicePixelRatio || 1);
    if (!W || !H) return null;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const g = cv.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    return { g, W, H };
  }
  // level[i]: how lit dot i is, 0 to 1
  function paint(cv, L, level, color, dim) {
    const c = canvasOf(cv);
    if (!c) return;
    const { g, W, H } = c, s = Math.min(L.dx, L.dy), off = new Path2D(), on = new Path2D(), part = [];
    g.clearRect(0, 0, W, H);
    const dot = (p, i, grow) => {
      const x = Math.floor(i / L.rows), cx = (x + 0.5) * L.dx, cy = (i % L.rows + 0.5) * L.dy, r = s * (0.40 - 0.14 * x / L.cols) * (1 + 0.24 * grow);
      p.moveTo(cx + r, cy); p.arc(cx, cy, r, 0, 6.2832);
    };
    for (let i = 0; i < L.dots; i++) {
      const v = level ? level[i] : 0;
      if (v < 0.02) dot(off, i, 0); else if (v > 0.98) dot(on, i, 1); else part.push(i);
    }
    g.fillStyle = dim; g.fill(off);
    g.fillStyle = color; g.fill(on);
    for (const i of part) {
      const p = new Path2D();
      dot(p, i, level[i]);
      g.globalAlpha = 1; g.fillStyle = dim; g.fill(p);
      g.globalAlpha = level[i]; g.fillStyle = color; g.fill(p);
    }
    g.globalAlpha = 1;
  }

  window.ScreenerHome = function (ctx) {
    let order = null, rank = null;      // the stocks by size, and each one's place in it
    let failed = false, tab = 'first', idx = null, idxAsked = false, menu = null;
    try { tab = sessionStorage.getItem('sx_tab') || 'first'; } catch (e) { /* storage blocked */ }
    if (!TABS.some(t => t[0] === tab)) tab = 'first';
    const total = () => order ? order.length : 5800;
    function sorted() {
      const rows = ctx.rows();
      if (order || !rows || !SCR.ready('market_cap')) return;
      order = rows.slice().sort((a, b) => (b.market_cap || 0) - (a.market_cap || 0));
      rank = new Map(order.map((r, i) => [r, i]));
      const sectors = [...new Set(rows.map(r => r.sector).filter(Boolean))].sort();
      BLANKS.sector = [['any sector', []], ...sectors.map(s => [s, [{ k: 'sector', in: [s] }]])];
    }
    const share = (L, hits) => {   // the part of each dot's stocks that match
      const a = new Float32Array(L.dots);
      for (const r of hits) a[Math.floor(rank.get(r) / L.per)] += 1 / L.per;
      return a;
    };

    // ── Page ──
    $('sh').innerHTML = `
      <section class="sh-hero" aria-label="Write a screen">
        <div class="sh-eye">Screener</div>
        <h1 class="sh-say">Show me ${blank('size')} in ${blank('sector')} that ${blank('business')} and ${blank('price')}</h1>
        <div class="sh-res">
          <div class="sh-n" id="sh-n" aria-live="polite"></div>
          <div class="sh-hits" id="sh-hits"></div>
          <div class="sh-cta">
            <button type="button" class="sh-btn ink" id="sh-go">Open this screen</button>
            <a class="sh-btn" href="screener.html?new" id="sh-new">Start from scratch</a>
          </div>
        </div>
        <canvas class="sh-field" id="sh-field" aria-hidden="true"></canvas>
        <div class="sh-ax" id="sh-ax" aria-hidden="true"></div>
      </section>
      <section class="sh-sec" id="sh-mine" hidden></section>
      <section class="sh-sec">
        <div class="sh-hd"><h2>Ready-made screens</h2>
          <div class="sh-tabs" id="sh-tabs" role="group" aria-label="Kind of screen">${TABS.map(([id, l]) => `<button type="button" data-tab="${id}">${l}</button>`).join('')}</div>
          <a class="sh-all" href="screener.html?id=all" data-open="all" id="sh-all">Browse all stocks</a></div>
        <div class="sh-grid" id="sh-grid"></div>
      </section>
      <section class="sh-sec sh-ix" id="sh-ix" hidden></section>
      <div class="sh-menu" id="sh-menu" hidden></div>
      <div class="sh-tip" id="sh-tip" hidden></div>`;
    function blank(b) { return `<button type="button" class="sh-b" data-blank="${b}" aria-haspopup="true" aria-expanded="false"><span>${esc(BLANKS[b][pick[b]][0])}</span>${CHEV}</button>`; }

    // ── The field ──
    const cv = $('sh-field');
    let L = null, from = null, to = null, now = null, raf = 0;
    const colors = () => { const s = getComputedStyle($('sh')); return [s.getPropertyValue('--accent').trim(), s.getPropertyValue('--sh-dot').trim()]; };
    function drawField() { if (L) paint(cv, L, now, ...colors()); }
    function light(hits) {   // light up these stocks, in a wave from the largest to the smallest
      const W = cv.clientWidth, H = cv.clientHeight;
      if (!W) return;
      const l = layout(W, H, total(), 5);
      if (!L || l.dots !== L.dots || l.rows !== L.rows) now = new Float32Array(l.dots);
      L = l;
      cancelAnimationFrame(raf);
      if (!hits) { drawField(); return; }
      from = now.slice(); to = share(L, hits);
      if (L.per > 1) for (let i = 0; i < to.length; i++) if (to[i]) to[i] = 0.35 + 0.65 * to[i];
      if (still.matches) { now = to.slice(); drawField(); return; }
      const t0 = performance.now(), wave = 420, each = 260;
      const step = t => {
        let busy = false;
        for (let i = 0; i < L.dots; i++) {
          const p = Math.max(0, Math.min(1, (t - t0 - wave * Math.floor(i / L.rows) / L.cols) / each));
          if (p < 1) busy = true;
          now[i] = from[i] + (to[i] - from[i]) * p * (2 - p);
        }
        drawField();
        if (busy) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }
    function axis() {   // where the field passes each size
      if (!order || !L) { $('sh-ax').innerHTML = '<span class="s">Largest</span><span class="e">Smallest</span>'; return; }
      const W = cv.clientWidth, at = v => { const i = order.findIndex(r => !(r.market_cap >= v)); return (i < 0 ? order.length : i) / order.length * W; };
      let last = 56, h = '';
      for (const [l, v] of [['$200B', 2e11], ['$10B', 1e10], ['$2B', 2e9], ['$300M', 3e8], ['$50M', 5e7]]) {
        const x = at(v);
        if (x - last < 44 || x > W - (L.per === 1 ? 220 : 90)) continue;
        h += `<span style="left:${x.toFixed(1)}px">${l}</span>`; last = x;
      }
      $('sh-ax').innerHTML = `<span class="s">Largest</span>${h}<span class="e">${L.per === 1 ? '<i>Every dot is a stock</i>' : ''}Smallest</span>`;
    }
    let hits = null;
    function tell(animate) {   // the sentence's answer
      if (!order || !FIELD_KEYS.every(SCR.ready)) {
        $('sh-n').innerHTML = failed ? 'Couldn’t load the stocks. Try again shortly.' : bar(150);
        $('sh-hits').innerHTML = '';
        light(null); axis();
        return;
      }
      if (animate || !hits) hits = SCR.run({ filters: filtersWith(), sort: 'market_cap', dir: 'desc' }, order);
      $('sh-n').innerHTML = `<b>${num(hits.length)}</b> of ${num(order.length)} stocks`;
      $('sh-hits').innerHTML = hits.slice(0, 5).map(r => `<a href="stock.html?s=${encodeURIComponent(r.symbol)}" title="${esc(SCR.shortName(r.name))}">${esc(r.symbol)}${r.change_pct == null ? '' : SCR.cell('change_pct', r.change_pct)}</a>`).join('');
      $('sh-all').innerHTML = `Browse all <span>${num(order.length)} </span>stocks`;
      $('sh-go').disabled = !hits.length;
      light(hits); axis();
    }

    // which stock is under the pointer
    const under = e => {
      if (!order || !L || L.per > 1) return null;
      const b = cv.getBoundingClientRect(), x = Math.floor((e.clientX - b.left) / L.dx), y = Math.floor((e.clientY - b.top) / L.dy);
      return x < 0 || y < 0 || y >= L.rows ? null : order[x * L.rows + y] || null;
    };
    const tip = $('sh-tip');
    cv.addEventListener('pointermove', e => {
      const r = e.pointerType === 'touch' ? null : under(e);
      tip.hidden = !r; cv.style.cursor = r ? 'pointer' : '';
      if (!r) return;
      tip.innerHTML = `<div><b>${esc(r.symbol)}</b>${r.change_pct == null ? '' : SCR.cell('change_pct', r.change_pct)}</div><span>${esc(SCR.shortName(r.name))}</span><span>${SCR.cell('market_cap', r.market_cap)}</span>`;
      tip.style.left = Math.max(8, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)) + 'px';
      tip.style.top = e.clientY - tip.offsetHeight - 12 + 'px';
    });
    cv.addEventListener('pointerleave', () => { tip.hidden = true; });
    cv.addEventListener('click', e => { const r = under(e); if (r) location.href = 'stock.html?s=' + encodeURIComponent(r.symbol); });

    // ── Picking words ──
    const box = $('sh-menu');
    function closeMenu(focus) {
      if (!menu) return;
      menu.setAttribute('aria-expanded', 'false');
      if (focus) menu.focus();
      menu = null; box.hidden = true;
    }
    function openMenu(btn) {
      const same = menu === btn;
      closeMenu();
      if (same) return;
      const b = btn.dataset.blank, known = order && FIELD_KEYS.every(SCR.ready);
      menu = btn; btn.setAttribute('aria-expanded', 'true');
      box.setAttribute('aria-label', NAMES[b]);
      box.innerHTML = BLANKS[b].map(([words], i) => {
        const n = known ? order.reduce((a, r) => a + (filtersWith(b, i).every(f => SCR.test(f, r[f.k])) ? 1 : 0), 0) : null;
        return `<button type="button" data-i="${i}"${i === pick[b] ? ' class="on" aria-current="true"' : ''}><span>${esc(words)}</span>${n == null ? '' : `<em>${num(n)}</em>`}</button>`;
      }).join('');
      box.hidden = false;
      const r = btn.getBoundingClientRect(), p = $('sh').getBoundingClientRect();
      box.style.left = Math.max(12, Math.min(r.left, innerWidth - box.offsetWidth - 12)) - p.left + 'px';
      box.style.top = r.bottom - p.top + 8 + 'px';
      (box.querySelector('.on') || box.firstElementChild).focus({ preventScroll: true });
    }
    box.addEventListener('click', e => {
      const o = e.target.closest('[data-i]');
      if (!o || !menu) return;
      const b = menu.dataset.blank;
      pick[b] = +o.dataset.i;
      menu.firstElementChild.textContent = BLANKS[b][pick[b]][0];
      closeMenu(true);
      tell(true);
    });
    box.addEventListener('keydown', e => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [...box.children];
      if (!d) return;
      e.preventDefault();
      all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(true); });
    document.addEventListener('pointerdown', e => { if (menu && !box.contains(e.target) && !menu.contains(e.target)) closeMenu(); });

    // ── Screens ──
    function card(s, lock) {
      const rows = ctx.rows(), ok = !lock && order && rows && SCR.needs(s).every(SCR.ready);
      const found = ok ? SCR.run(ctx.usable(s), rows) : null;
      const k = SCR.isLocked(s.sort) || !METRICS[s.sort] ? 'change_pct' : s.sort;
      const line = lock ? i => `<span class="sh-r lk" aria-hidden="true"><b>${['ABCD', 'EFG', 'HIJK'][i]}</b><span>Company name</span><em>12.3%</em></span>`
        : found ? i => { const r = found[i]; return r ? `<a class="sh-r" href="stock.html?s=${encodeURIComponent(r.symbol)}"><b>${esc(r.symbol)}</b><span>${esc(SCR.shortName(r.name))}</span><em>${SCR.cell(k, r[k])}</em></a>` : '<span class="sh-r"></span>'; }
        : i => `<span class="sh-r" aria-hidden="true">${failed ? '' : bar(120 - i * 22) + '<span></span>' + bar(38)}</span>`;
      const count = lock ? ctx.LOCK : s.new ? `<i class="sh-new" title="Stocks that started matching since you last looked">${num(s.new)} new</i>` : found ? num(found.length) : failed ? '' : bar(26);
      const el = document.createElement('article');
      el.className = `sh-k g-${(s.group || 'mine').toLowerCase().replace(/\s+/g, '-')}${lock ? ' locked' : ''}`;
      el.innerHTML = `<canvas class="sh-print" aria-hidden="true"></canvas>
        <h3>${icon(s.icon, 'sh-kic')}<a href="screener.html?id=${encodeURIComponent(s.id)}" data-open="${esc(s.id)}"${lock ? ` data-lock="${lock}" title="Part of Keyn Unlocked"` : ''}>${esc(s.name)}</a><span class="sh-kn">${count}</span></h3>
        <p>${esc(s.desc || '')}</p>
        <div class="sh-rs"><div class="sh-rh"><span>Top matches</span><span>${esc(SCR.head(k))}</span></div>${[0, 1, 2].map(line).join('')}</div>`;
      // a ranking (today's gainers) has no filter but size: its print shows the front of the line, not everyone in it
      el._hits = found && s.filters.every(f => f.k === 'market_cap') ? found.slice(0, 150) : found;
      return el;
    }
    function print(el) {   // where the screen's stocks sit in the field, the densest spots brightest
      const c = el.firstElementChild, W = c.clientWidth;
      if (!W) return;
      const l = layout(W, c.clientHeight, total(), 6), s = getComputedStyle(el);
      let v = null;
      if (el._hits && el._hits.length) {
        v = share(l, el._hits);
        const top = v.reduce((a, b) => Math.max(a, b), 0);
        for (let i = 0; i < v.length; i++) if (v[i]) v[i] = 0.22 + 0.78 * v[i] / top;
      }
      paint(c, l, v, s.getPropertyValue('--g').trim(), s.getPropertyValue('--sh-dot').trim());
    }
    const prints = () => $('sh').querySelectorAll('.sh-k').forEach(print);
    function cards() {
      for (const b of $('sh-tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === tab);
      const lockOf = s => ctx.screenLocked(s) ? 'screen' : '';
      let list = tab === 'first' ? FIRST.map(id => SCREENS.find(s => s.id === id)) : SCREENS.filter(s => s.id !== 'all' && (tab === 'all' || s.group === tab));
      if (tab === 'first') list = [...list.filter(s => !lockOf(s)), ...list.filter(lockOf)];   // what this visitor can open, first
      $('sh-grid').replaceChildren(...list.map(s => card(s, lockOf(s))));
      const mode = SCR.acct.mode, mine = SCR.mine().map(m => SCR.find(m.id)).filter(Boolean), sec = $('sh-mine');
      sec.hidden = !mine.length; sec.replaceChildren();
      if (mine.length) {
        sec.innerHTML = '<div class="sh-hd"><h2>My screens</h2></div><div class="sh-grid"></div>';
        sec.lastElementChild.replaceChildren(...mine.map(s => card(s.desc ? s : { ...s, desc: s.filters.filter(SCR.active).map(SCR.describe).join(' · ') || 'Every stock' }, mode === 'locked' ? 'mine' : '')));
      }
      prints();
    }

    // ── Keyn Top Rated: a year against the S&P 500 ──
    function index() {
      const el = $('sh-ix');
      el.hidden = !idx;
      if (!idx) return;
      const d = idx.dates, cut = new Date(d[d.length - 1] + 'T12:00:00');
      cut.setFullYear(cut.getFullYear() - 1);
      const i0 = Math.max(0, d.findIndex(x => new Date(x + 'T12:00:00') >= cut) - 1);
      const rel = a => a.slice(i0).map(v => v / a[i0] - 1), k = rel(idx.index), sp = rel(idx.spy);
      const lo = Math.min(...k, ...sp), hi = Math.max(...k, ...sp), W = 800, H = 150;
      const path = a => a.map((v, i) => (i ? 'L' : 'M') + (i / (a.length - 1) * W).toFixed(1) + ',' + (4 + (hi - v) / (hi - lo || 1) * (H - 8)).toFixed(1)).join('');
      const pct = v => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1) + '%', end = a => a[a.length - 1];
      el.innerHTML = `<a href="stock.html?s=%5EKEYN"><div class="sh-ix-t"><h2>Keyn Top Rated</h2><p>Our highest-rated stocks as one index, over the past year.</p>
          <dl><div><dt>Keyn Top Rated</dt><dd class="${end(k) >= 0 ? 'sc-up' : 'sc-dn'}">${pct(end(k))}</dd></div><div><dt>S&amp;P 500</dt><dd>${pct(end(sp))}</dd></div></dl></div>
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="sh-ixg" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>
          <path class="a" d="${path(k)}L${W},${H}L0,${H}Z"/><path class="s" d="${path(sp)}"/><path class="k" d="${path(k)}"/></svg></a>`;
    }

    // ── Events ──
    const plain = e => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);   // others open the link in a tab
    $('sh').addEventListener('click', e => {
      const b = e.target.closest('[data-blank]'), t = e.target.closest('[data-tab]'), lk = e.target.closest('[data-lock]'), a = e.target.closest('[data-open]');
      if (b) { openMenu(b); return; }
      if (t) { tab = t.dataset.tab; try { sessionStorage.setItem('sx_tab', tab); } catch (err) { /* storage blocked */ } cards(); return; }
      if (lk) { e.preventDefault(); ctx.showLock(lk.dataset.lock); return; }
      if (a && plain(e)) { e.preventDefault(); ctx.openScreen(a.dataset.open); }
    });
    $('sh-new').addEventListener('click', e => { if (plain(e)) { e.preventDefault(); ctx.openNew([]); } });
    $('sh-go').addEventListener('click', () => ctx.openNew(filtersWith().map(f => ({ ...f }))));
    let sized = 0;
    if (window.ResizeObserver) new ResizeObserver(() => {
      if (!cv.clientWidth || cv.clientWidth === sized) return;
      sized = cv.clientWidth; closeMenu(); tell(false); prints();
    }).observe(cv);

    const update = () => { sorted(); tell(false); cards(); };
    async function load() {   // the sentence's columns first, then what the screens need
      const get = async keys => { try { await ctx.need(keys); failed = false; } catch (e) { failed = !ctx.rows(); } if (ctx.shown()) update(); };
      await get(FIELD_KEYS);
      const mine = SCR.acct.mode === 'locked' ? [] : SCR.mine().map(m => SCR.find(m.id)).filter(Boolean);
      await get([...new Set([...SCREENS, ...mine].flatMap(SCR.needs))]);
    }
    return {
      update() { update(); load(); },
      hide() { closeMenu(); tip.hidden = true; },
      show() {
        sized = cv.clientWidth;
        update(); load();
        if (idxAsked) return;
        idxAsked = true;
        fetch('/api/index/keyn').then(r => r.ok ? r.json() : null).then(d => { idx = d; index(); }).catch(() => {});
      },
    };
  };
})();
