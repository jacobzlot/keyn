/**
 * Home page block: Macro. A world map of one indicator and the G20 ranked by it; everything opens the Macro page.
 * Data: features/macro.py. Numbers, colours and credits: macro-math.js, shared with macro.js.
 */
(function () {
  'use strict';
  const H = window.KEYNHome, M = window.MacroMath, { esc, getJSON, showTip, hideTip } = H;
  const flag = c => `<img src="svg/flags/${c.toLowerCase()}.svg" alt="" loading="lazy" />`;
  const link = (i, c) => 'macro.html?i=' + encodeURIComponent(i) + (c ? '&c=' + c : '');

  function mount(el, ctx) {
    const $ = c => el.querySelector('.hx-' + c), tabs = $('tabs'), box = $('map'), list = $('list');
    let cat = null, map = null, ind = null, ink = null, values = new Map(), paths = {}, ask = 0;

    const pick = () => cat.indicators.find(x => x.id === ctx.opts().i && cat.featured.includes(x.id)) || cat.indicators.find(x => x.id === cat.featured[0]);
    function drawTabs() {
      tabs.innerHTML = cat.featured.map(k => cat.indicators.find(x => x.id === k)).map(x =>
        `<button type="button" class="hm-map-tab${x === ind ? ' active' : ''}" data-tab="${x.id}" aria-pressed="${x === ind}">${esc(x.name)}</button>`).join('');
      const on = tabs.querySelector('.active');
      tabs.scrollLeft = on.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - on.offsetWidth) / 2;
    }
    function drawMap() {
      box.innerHTML = `<svg viewBox="0 0 ${map.w} ${map.h}" preserveAspectRatio="xMinYMid" role="img" aria-label="World map; the largest economies are in the list">${
        map.c.filter(c => !c.s).map(c => `<path data-c="${c.id}" d="${c.d}"/>`).join('')}${
        map.c.filter(c => c.s).map(c => `<circle data-c="${c.id}" cx="${c.x}" cy="${c.y}" r="2.6"/>`).join('')}</svg><div class="hx-labs" aria-hidden="true"></div>`;
      box.querySelectorAll('[data-c]').forEach(p => { paths[p.dataset.c] = p; });
    }
    // the figures on the map itself, in the countries with room for them
    function placeLabels() {
      const labs = box.querySelector('.hx-labs');
      if (!labs || !ink) return;
      const px = Math.min(box.clientWidth / map.w, box.clientHeight / map.h), top = (box.clientHeight - map.h * px) / 2;
      labs.innerHTML = map.c.filter(c => c.l && values.has(c.id)).map(c => {
        const t = M.fmt(values.get(c.id).v, ind.unit), how = M.fits(c.l[2], px, c.n, t);
        return how && `<span style="left:${(c.l[0] * px).toFixed(1)}px;top:${(top + c.l[1] * px).toFixed(1)}px;color:${ink(values.get(c.id).v)}">${how === 'nv' ? `<em>${esc(c.n)}</em>` : ''}${t}</span>`;
      }).join('');
    }
    function draw(data) {
      const now = M.extent(data).max;
      values = new Map();
      map.c.forEach(c => { const o = M.at(data[c.id], now, ind.stale || 5); if (o) values.set(c.id, o); });
      const scale = M.scale([...values.values()].map(o => o.v), ind.div), colors = M.colors(scale);
      if (!box.querySelector('svg')) drawMap();
      for (const c in paths) paths[c].style.fill = values.has(c) ? colors[M.classOf(values.get(c).v, scale.cuts)] : M.NONE;
      ink = v => M.ink(colors[M.classOf(v, scale.cuts)]);
      placeLabels();
      $('legend').innerHTML = M.legend(colors, scale.cuts, ind.unit);
      list.innerHTML = map.c.filter(c => M.G20.includes(c.id) && values.has(c.id)).sort((a, b) => values.get(b.id).v - values.get(a.id).v || (a.n < b.n ? -1 : 1)).map(c => {
        const o = values.get(c.id), ch = M.change(o.v, M.yearBefore(data[c.id], o.p), ind.unit);
        return `<li><a href="${link(ind.id, c.id)}" data-c="${c.id}">${flag(c.id)}<span><b>${esc(c.n)}</b><small>${M.label(o.f, o.p)}</small></span><span><b>${M.fmt(o.v, ind.unit)}</b><small>${ch ? ch + ' in a year' : ''}</small></span></a></li>`;
      }).join('');
      $('src').innerHTML = M.credit(ind.src);
      $('all').href = link(ind.id);
    }
    async function load() {
      const id = ++ask;
      try {
        if (!cat || !map) [cat, map] = await Promise.all([getJSON('/api/macro'), getJSON('/data/world-macro.json?v=2')]);
        if (id !== ask) return;
        ind = pick(); drawTabs();
        const got = await getJSON('/api/macro/' + encodeURIComponent(ind.id));
        if (id !== ask) return;
        draw(got.data);
      } catch (e) {
        console.warn('[home] macro:', e.message);
        if (id !== ask) return;
        box.innerHTML = '<div class="hm-empty">Economic data is unavailable right now. <button type="button" data-retry>Try again</button></div>';
        list.innerHTML = $('legend').innerHTML = $('src').innerHTML = ''; paths = {}; values = new Map(); ink = null;
      } finally {
        if (id === ask) { box.removeAttribute('aria-busy'); el.querySelector('.hx').classList.remove('wait'); }
      }
    }
    function reload() { el.querySelector('.hx').classList.add('wait'); load(); }

    tabs.addEventListener('click', e => {
      const b = e.target.closest('[data-tab]');
      if (!b || b.dataset.tab === ind.id) return;
      ctx.set({ i: b.dataset.tab }); ind = pick(); drawTabs(); reload();
    });
    let lit = null;
    const light = c => {
      if (lit === c) return;
      el.querySelectorAll('.hov').forEach(x => x.classList.remove('hov'));
      lit = c;
      if (c) { if (paths[c]) paths[c].classList.add('hov'); const a = list.querySelector(`[data-c="${c}"]`); if (a) a.classList.add('hov'); }
    };
    box.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      const c = e.target.dataset.c;
      light(c);
      if (!c) return hideTip();
      const o = values.get(c), m = map.c.find(x => x.id === c);
      showTip(`<div class="hx-tip">${flag(c)}<b>${esc(m.n)}</b></div>${o ? `<div class="hx-tip-v">${M.fmt(o.v, ind.unit, true)}</div><div class="hm-tip-muted">${esc(ind.name)}, ${M.label(o.f, o.p)}</div>` : '<div class="hm-tip-muted">No data</div>'}`, e);
    });
    box.addEventListener('pointerleave', () => { light(null); hideTip(); });
    box.addEventListener('click', e => {
      if (e.target.closest('[data-retry]')) return reload();
      if (ind && values.has(e.target.dataset.c)) location.href = link(ind.id, e.target.dataset.c);
    });
    list.addEventListener('pointerover', e => { const a = e.target.closest('[data-c]'); if (a && e.pointerType === 'mouse') light(a.dataset.c); });
    list.addEventListener('pointerleave', () => light(null));
    new ResizeObserver(placeLabels).observe(box);
    load();
    return { opts: () => { if (cat && pick() !== ind) reload(); } };
  }

  H.define('macro', {
    name: 'Macro', desc: 'Inflation, growth, jobs and trade: a world map and the largest economies ranked.', group: 'Market', w: 12, h: w => (w > 8 ? 560 : w > 4 ? 520 : 560), min: 380,
    opts: { i: 'inflation' }, mount,
    html: () => `<div class="hm-block"><div class="hm-block-head hx-head"><h2 class="hm-h2">Macro</h2><div class="hm-map-tabs hx-tabs" role="group" aria-label="Indicator"></div><a class="hx-all" href="macro.html">All indicators</a></div>
      <div class="hx"><div class="hx-left"><div class="hx-map" aria-busy="true"></div><div class="hx-legend"></div></div><ol class="hx-list" aria-label="G20 countries, highest first"></ol></div><p class="hx-src"></p></div>`,
  });
})();
