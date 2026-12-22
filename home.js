/**
 * Keyn home page (home.html): shared helpers, the index strip and the blocks everyone starts with.
 *
 *   home.js         this file. window.KEYNHome: helpers + KEYNHome.define(type, block)
 *   home-blocks.js  the other blocks: earnings calendar, my stocks, stock ideas, analyst moves
 *   home-layout.js  which blocks show, in what order and width; the Customize mode
 *
 * Here: index strip (/api/regions + /api/quotes), always on top
 *       Market Map: S&P 500 / ETFs / futures / crypto treemaps (/api/marketmap)
 *       Market Sentiment: short- and long-term dials (/api/sentiment, sentiment_model.py)
 *       Trending news (/api/trending/news; signed in, /api/me/trending/news puts
 *       stories about the member's portfolio, rated and listed stocks first)
 *       Trending stocks: gainers, losers, most searched, IPOs
 *
 * Every ticker on the page carries data-ticker, so keyn-partials.js opens its
 * stock page on click.
 */
(function () {
  'use strict';

  // this deploy's stamp ("?v=..."): config fetched with it is never an older deploy's cached copy
  const BUILD = new URL(document.currentScript.src).search;
  const $ = id => document.getElementById(id);
  // one grey placeholder bar (skeleton), w wide: stands in for a value that is still loading
  const bar = (w, h) => `<i class="ksk" style="width:${w}${h ? ';height:' + h : ''}"></i>`;

  // ── Formatting ────────────────────────────────────────────────────────────
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dirOf = v => (v == null || Math.abs(v) < 0.005 ? 'flat' : v > 0 ? 'up' : 'dn');
  const fmtPct = v => (v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%');
  function fmtPrice(v) {
    if (v == null) return '–';
    if (Math.abs(v) >= 10000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (Math.abs(v) >= 1) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v.toFixed(4);
  }
  function fmtCap(v) {
    if (!v) return '–';
    if (v >= 1e12) return '$' + (v / 1e12).toFixed(2) + 'T';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(1) + 'B';
    return '$' + (v / 1e6).toFixed(0) + 'M';
  }
  function fmtShares(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(Math.round(n * 1000) / 1000);
  }
  function timeAgo(sec) {
    if (!sec) return '';
    const d = Date.now() / 1000 - sec;
    if (d < 3600) return Math.max(1, Math.round(d / 60)) + 'm ago';
    if (d < 86400) return Math.round(d / 3600) + 'h ago';
    return Math.round(d / 86400) + 'd ago';
  }
  async function getJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
    return r.json();
  }
  // Run fn now and every `ms` while the tab is visible (and el, if given, is still on the page)
  function every(ms, fn, el) {
    fn();
    setInterval(() => { if (!document.hidden && (!el || el.isConnected)) fn(); }, ms);
  }

  // ── Blocks ────────────────────────────────────────────────────────────────
  // define(type, { name, desc, group, w: starting width 1-3, art: small SVG for the Add dialog,
  //   html(): markup while loading, mount(el, ctx): called once, when the block nears the screen.
  //     It may return { mine(): the visitor's stocks changed, opts(): its settings changed elsewhere }
  //   opts: default settings, many: true if it can be added more than once })
  const types = {};
  const tpl = id => () => $(id).innerHTML;
  // a block can be taken off the page while its data is on the way: it looks inside itself, not in the document
  const within = el => id => el.querySelector('#' + id);
  window.KEYNHome = { types, define: (type, block) => { types[type] = block; },
                      $, bar, esc, dirOf, fmtPct, fmtPrice, fmtCap, timeAgo, getJSON, every };

  // Canvas sized for the device pixel ratio; returns a context in CSS pixels
  function prepCanvas(canvas) {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }
  const GREEN = '#0a9f3c', RED = '#d92d20';

  // Small filled sparkline, coloured against a reference price
  function drawSpark(canvas, prices, ref, color) {
    const { ctx, w, h } = prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!prices || prices.length < 2) return;
    const lo = Math.min(...prices, ref ?? Infinity), hi = Math.max(...prices, ref ?? -Infinity);
    const span = hi - lo || 1, pad = 2;
    const x = i => (i / (prices.length - 1)) * w;
    const y = v => pad + (1 - (v - lo) / span) * (h - pad * 2);
    const base = ref != null ? y(ref) : h;
    ctx.beginPath();
    prices.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p)) : ctx.moveTo(x(i), y(p))));
    ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.lineTo(w, base); ctx.lineTo(0, base); ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, color + '88'); g.addColorStop(1, color + '11');
    ctx.fillStyle = g; ctx.fill();
  }

  // ── Shared tooltip ────────────────────────────────────────────────────────
  const tip = $('hm-tip');
  function showTip(html, e) {
    tip.innerHTML = html;
    tip.hidden = false;
    const pad = 14, r = tip.getBoundingClientRect();
    let x = e.clientX + pad, y = e.clientY + pad;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  const hideTip = () => { tip.hidden = true; };

  // ══════════════════════════════════════════════════════════════════════════
  // Index strip with region picker
  // ══════════════════════════════════════════════════════════════════════════
  function initIndexes() {
    const track = $('hm-index-track'), picker = $('hm-region-picker'), btn = $('hm-flag'), flag = $('hm-flag-img');
    let regions = {}, active = 'us';

    function card(t, q, pending) {
      if (pending) return `<div class="hm-idx" data-ticker="${esc(t.symbol)}" title="${esc(t.symbol)}">
        <span class="hm-idx-name">${esc(t.name)}</span><span class="hm-idx-pct">${bar('54px')}</span>
        <span class="hm-idx-chg">${bar('44px')}</span><span class="hm-idx-price">${bar('50px')}</span></div>`;
      q = q || {};
      const d = dirOf(q.changePct);
      const move = Math.abs(q.change);   // as many decimals as the price beside it
      const chg = q.change == null ? '' : (q.change >= 0 ? '+' : '−') + (move < 1 && q.price >= 1 ? move.toFixed(2) : fmtPrice(move));
      return `<div class="hm-idx" data-ticker="${esc(t.symbol)}" title="${esc(t.symbol)}">
        <span class="hm-idx-name">${esc(t.name)}</span>
        <span class="hm-idx-pct ${d}">${q.changePct == null ? '–' : fmtPct(q.changePct)}</span>
        <span class="hm-idx-chg">${chg}</span>
        <span class="hm-idx-price">${fmtPrice(q.price)}</span></div>`;
    }
    function build(tickers, quotes) {   // quotes null: still loading, so names with placeholder bars
      const set = tickers.map(t => card(t, quotes && quotes[t.symbol], !quotes)).join('');
      track.innerHTML = set + set;   // doubled for a seamless loop
      track.classList.toggle('loading', !quotes);
    }
    async function load(key) {
      const reg = regions[key];
      if (!reg) return;
      if (track.dataset.region !== key) build(reg.tickers, null);
      track.dataset.region = key;
      try {
        build(reg.tickers, await getJSON('/api/quotes?symbols=' + encodeURIComponent(reg.tickers.map(t => t.symbol).join(','))));
      } catch (e) {
        console.warn('[home] index quotes:', e.message);
        if (track.classList.contains('loading')) build(reg.tickers, {});   // show dashes, not bars that never fill
      }
    }
    const CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
    function buildPicker() {
      const row = ([k, r]) => `<button type="button" role="menuitemradio" aria-checked="${k === active}" tabindex="-1" data-k="${esc(k)}" class="kh-mi${k === active ? ' active' : ''}">
        <img src="${esc(r.flag)}" alt="">${esc(r.label)}${k === active ? CHECK : ''}</button>`;
      const list = Object.entries(regions).filter(([k]) => k !== 'edit')
        .sort(([a], [b]) => (a === 'us' ? -1 : b === 'us' ? 1 : 0));
      const world = ([k]) => k.startsWith('globe_');   // continents, below the single markets
      picker.innerHTML = list.filter(x => !world(x)).map(row).join('') + '<div class="kh-mi-sep" role="separator"></div>' + list.filter(world).map(row).join('');
    }
    function setRegion(k) {
      active = k;
      flag.src = regions[k].flag;
      btn.setAttribute('aria-label', 'Market region: ' + regions[k].label);
      buildPicker();
    }
    function toggle(open) {
      picker.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    }
    btn.addEventListener('click', e => {
      toggle(picker.hidden);
      if (!picker.hidden && e.detail === 0) picker.querySelector('.active')?.focus();   // opened from the keyboard
    });
    picker.addEventListener('click', e => {
      const b = e.target.closest('[data-k]');
      if (!b) return;
      toggle(false);
      btn.focus({ preventScroll: true });
      if (b.dataset.k === active) return;
      setRegion(b.dataset.k);
      load(active);
    });
    // capture: the header's account button stops its clicks from bubbling
    document.addEventListener('click', e => { if (!picker.hidden && !e.target.closest('.hm-region')) toggle(false); }, true);
    document.addEventListener('keydown', e => {
      if (picker.hidden) return;
      if (e.key === 'Escape') { toggle(false); btn.focus(); }
      if (e.key === 'Tab') toggle(false);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const its = [...picker.querySelectorAll('.kh-mi')], i = its.indexOf(document.activeElement);
        its[e.key === 'ArrowDown' ? (i + 1) % its.length : i <= 0 ? its.length - 1 : i - 1].focus();
      }
    });

    getJSON('/api/regions' + BUILD).then(d => {
      regions = d.regions || {};
      setRegion(d.default && regions[d.default] ? d.default : 'us');
      every(60000, () => load(active));
    }).catch(e => { console.warn('[home] regions:', e.message); track.innerHTML = ''; });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Market map – squarified treemap, sectors → stocks
  // ══════════════════════════════════════════════════════════════════════════
  const MAP_STOPS = [[-3, [214, 38, 46]], [-2, [166, 32, 42]], [-1, [110, 36, 46]], [0, [58, 64, 78]],
                     [1, [31, 106, 52]], [2, [32, 150, 58]], [3, [43, 199, 64]]];
  function mapColor(ch) {
    const v = Math.max(-3, Math.min(3, ch || 0));
    for (let i = 1; i < MAP_STOPS.length; i++) {
      const [x1, c1] = MAP_STOPS[i];
      if (v <= x1) {
        const [x0, c0] = MAP_STOPS[i - 1], t = (v - x0) / (x1 - x0);
        return `rgb(${c0.map((c, k) => Math.round(c + (c1[k] - c) * t)).join(',')})`;
      }
    }
    return 'rgb(43,199,64)';
  }

  // Squarified treemap (Bruls et al.). items: [{v}] sorted descending.
  function squarify(items, x, y, w, h) {
    const total = items.reduce((s, it) => s + it.v, 0);
    if (total <= 0 || w <= 0 || h <= 0) return [];
    const k = (w * h) / total, out = [];
    let row = [], rs = 0;
    const worst = (r, s, side) => {
      let mx = 0, mn = Infinity;
      r.forEach(n => { mx = Math.max(mx, n.a); mn = Math.min(mn, n.a); });
      return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
    };
    const place = () => {
      if (w >= h) {
        const cw = rs / h; let cy = y;
        row.forEach(n => { const nh = n.a / cw; out.push({ it: n.it, x, y: cy, w: cw, h: nh }); cy += nh; });
        x += cw; w -= cw;
      } else {
        const rh = rs / w; let cx = x;
        row.forEach(n => { const nw = n.a / rh; out.push({ it: n.it, x: cx, y, w: nw, h: rh }); cx += nw; });
        y += rh; h -= rh;
      }
      row = []; rs = 0;
    };
    const nodes = items.map(it => ({ it, a: it.v * k }));
    for (let i = 0; i < nodes.length;) {
      const n = nodes[i], side = Math.min(w, h);
      if (!row.length || worst(row.concat(n), rs + n.a, side) <= worst(row, rs, side)) { row.push(n); rs += n.a; i++; }
      else place();
    }
    if (row.length) place();
    return out;
  }

  const MAP_SETS = {
    sp500:   { label: 'S&P 500', sub: 'Size: market cap', size: 'Market cap', avg: 'cap-weighted' },
    etf:     { label: 'ETFs',    sub: 'Size: net assets', size: 'Net assets', avg: 'asset-weighted' },
    futures: { label: 'Futures', sub: 'Front-month contracts, equal size', size: null, avg: 'average' },
    crypto:  { label: 'Crypto',  sub: 'Size: market cap', size: 'Market cap', avg: 'cap-weighted' },
  };

  function initMarketMap(el) {
    const $ = within(el);
    const box = $('hm-map');
    let items = [], set = 'sp500', scale = 3, reqId = 0;
    try { if (MAP_SETS[localStorage.getItem('keyn_map_set')]) set = localStorage.getItem('keyn_map_set'); } catch (e) {}

    const tabs = $('hm-map-tabs');
    tabs.innerHTML = Object.entries(MAP_SETS)
      .map(([k, s]) => `<button class="hm-map-tab${k === set ? ' active' : ''}" data-set="${k}">${s.label}</button>`).join('');
    tabs.addEventListener('click', e => {
      const b = e.target.closest('.hm-map-tab');
      if (!b || b.dataset.set === set) return;
      set = b.dataset.set;
      try { localStorage.setItem('keyn_map_set', set); } catch (err) {}
      tabs.querySelectorAll('.hm-map-tab').forEach(x => x.classList.toggle('active', x === b));
      items = [];
      skeleton();
      load();
    });

    function legend() {
      const steps = [-3, -2, -1, 0, 1, 2, 3].map(v => v * scale / 3);
      $('hm-map-legend').innerHTML = steps
        .map(v => `<span style="background:${mapColor(v * 3 / scale)}">${v > 0 ? '+' : ''}${+v.toFixed(1)}%</span>`).join('');
    }

    // Placeholder map while a set loads: grey tiles laid out by the same treemap as the real one
    const SKEL = [[30, 6], [13, 4], [12, 5], [10, 6], [9, 5], [8, 4], [6, 4], [5, 3], [3, 3], [2, 2], [2, 2]];   // [sector size, tiles]
    function skeleton() {
      const W = box.clientWidth, H = box.clientHeight;
      let html = '', n = 0;
      squarify(SKEL.map(([v, k]) => ({ v, k })), 0, 0, W, H).forEach(({ it, x, y, w, h }) => {
        const label = w > 70 && h > 44, LH = label ? 18 : 0;
        html += `<div class="hm-sector" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">`;
        if (label) html += `<div class="hm-sector-label">${bar(Math.min(120, w * 0.5) + 'px')}</div>`;
        squarify(Array.from({ length: it.k }, (_, i) => ({ v: 1 / (i + 1.4) })), 0, LH, w, h - LH).forEach(t => {
          html += `<div class="hm-skel-tile" style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background:rgba(16,24,40,${0.05 + (n++ % 4) * 0.018})"></div>`;
        });
        html += '</div>';
      });
      box.innerHTML = html;
      box.setAttribute('aria-busy', 'true');
    }
    skeleton();

    function render() {
      if (!items.length) { if (box.getAttribute('aria-busy')) skeleton(); return; }
      box.removeAttribute('aria-busy');
      const W = box.clientWidth, H = box.clientHeight;
      const sectors = {};
      items.forEach((it, i) => {
        const s = sectors[it.sec || 'Other'] || (sectors[it.sec || 'Other'] = { name: it.sec || 'Other', v: 0, kids: [] });
        s.v += it.mc; s.kids.push({ v: it.mc, i });
      });
      const secs = Object.values(sectors).sort((a, b) => b.v - a.v);
      let html = '';
      squarify(secs, 0, 0, W, H).forEach(({ it: s, x, y, w, h }) => {
        const label = w > 70 && h > 44;
        const LH = label ? 18 : 0;
        html += `<div class="hm-sector" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">`;
        if (label) html += `<div class="hm-sector-label">${esc(s.name)}</div>`;
        squarify(s.kids.sort((a, b) => b.v - a.v), 0, LH, w, h - LH).forEach(t => {
          const it = items[t.it.i], name = it.lb || it.s;
          const fs = Math.min(30, t.h * 0.34, t.w / (name.length * 0.62 + 0.6));
          const showTk = fs >= 8 && t.h >= 13;
          const showPct = showTk && t.h > fs * 2.6 + 6 && t.w > 38;
          html += `<div class="hm-tile" data-ticker="${esc(it.s)}" data-i="${t.it.i}" style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background:${mapColor(it.ch * 3 / scale)}">` +
            (showTk ? `<span class="hm-tile-tk" style="font-size:${fs.toFixed(1)}px">${esc(name)}</span>` : '') +
            (showPct ? `<span class="hm-tile-pct" style="font-size:${Math.max(9, fs * 0.6).toFixed(1)}px">${fmtPct(it.ch)}</span>` : '') +
            '</div>';
        });
        html += '</div>';
      });
      box.innerHTML = html;

      // Breadth: advancers / decliners and the weighted move
      let up = 0, dn = 0, wTot = 0, wSum = 0;
      items.forEach(it => { if (it.ch > 0) up++; else if (it.ch < 0) dn++; wTot += it.mc; wSum += it.mc * it.ch; });
      const avg = wTot ? wSum / wTot : 0;
      $('hm-map-breadth').innerHTML =
        `<span><b class="up">${up}</b> up</span><span><b class="dn">${dn}</b> down</span><span>${MAP_SETS[set].avg} <b class="${dirOf(avg)}">${fmtPct(avg)}</b></span>`;
    }

    box.addEventListener('mousemove', e => {
      const t = e.target.closest('.hm-tile');
      if (!t) return hideTip();
      const it = items[+t.dataset.i], size = MAP_SETS[set].size;
      showTip(`<div class="hm-tip-tk">${esc(it.lb || it.s)} <span class="${dirOf(it.ch)}">${fmtPct(it.ch)}</span></div>
        <div>${esc(it.n)}${it.lb && it.lb !== it.s ? ` <span class="hm-tip-muted">${esc(it.s)}</span>` : ''}</div>
        <div class="hm-tip-muted">${esc(it.ind || it.sec || '')}</div>
        <div class="hm-tip-row" style="margin-top:6px"><span>Price</span><b>${set === 'futures' ? '' : '$'}${fmtPrice(it.p)}</b></div>
        ${size ? `<div class="hm-tip-row"><span>${size}</span><b>${fmtCap(it.mc)}</b></div>` : ''}`, e);
    });
    box.addEventListener('mouseleave', hideTip);

    let rt = null;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(render, 120); }).observe(box);

    async function load() {
      const id = ++reqId, which = set;
      try {
        const d = await getJSON('/api/marketmap?set=' + which);
        if (id !== reqId) return;
        items = (d.items || []).filter(it => it.mc > 0);
        if (!items.length) throw new Error('empty');
        scale = d.scale || 3;
        legend();
        const when = d.state === 'REGULAR' ? 'live' : d.state === 'PRE' || d.state === 'PREPRE' ? 'pre-market'
          : which === 'crypto' ? 'last 24h' : 'last session';
        $('hm-map-key').textContent = `${MAP_SETS[which].sub}, color: % change ${when}`;
        render();
      } catch (e) {
        if (id === reqId && !items.length) {
          box.removeAttribute('aria-busy');
          box.innerHTML = '<div class="hm-empty">This map is unavailable right now.</div>';
          $('hm-map-legend').innerHTML = $('hm-map-breadth').innerHTML = $('hm-map-key').innerHTML = '';
        }
      }
    }
    every(60000, load, box);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Market sentiment: two dials (short / long term) from /api/sentiment.
  // Scores are 0–100 composites built in sentiment_model.py; clicking a dial
  // opens the groups and indicators behind its reading.
  // ══════════════════════════════════════════════════════════════════════════
  const DIALS = [
    { key: 'short', name: 'Short term' },
    { key: 'long', name: 'Long term' },
  ];
  const BAND_NAMES = ['Strong bearish', 'Bearish', 'Neutral', 'Bullish', 'Strong bullish'];
  const BAND_COLORS = ['#d92d20', '#f0857a', '#b4b8c0', '#5cc480', '#0a9f3c'];
  const BAND_TEXT = ['#d92d20', '#d92d20', '#4b5563', '#0a9f3c', '#0a9f3c'];
  const bandOf = s => (s < 20 ? 0 : s < 40 ? 1 : s < 60 ? 2 : s < 80 ? 3 : 4);

  // Five arc segments drawn as filled annular sectors with rounded (filleted) corners
  function dialSVG() {
    const cx = 120, cy = 112, r = 88, w = 13, fr = 3.5, gap = 0.035, seg = Math.PI / 5;
    const pt = (t, rr) => `${(cx - rr * Math.cos(t)).toFixed(2)} ${(cy - rr * Math.sin(t)).toFixed(2)}`;
    const ro = r + w / 2, ri = r - w / 2;
    let arcs = '';
    BAND_COLORS.forEach((c, i) => {
      const t1 = i * seg + gap, t2 = (i + 1) * seg - gap, ao = fr / ro, ai = fr / ri;
      const d = `M${pt(t1 + ao, ro)} A${ro} ${ro} 0 0 1 ${pt(t2 - ao, ro)} Q${pt(t2, ro)} ${pt(t2, ro - fr)}`
        + ` L${pt(t2, ri + fr)} Q${pt(t2, ri)} ${pt(t2 - ai, ri)} A${ri} ${ri} 0 0 0 ${pt(t1 + ai, ri)}`
        + ` Q${pt(t1, ri)} ${pt(t1, ri + fr)} L${pt(t1, ro - fr)} Q${pt(t1, ro)} ${pt(t1 + ao, ro)} Z`;
      arcs += `<path class="hm-dial-seg" data-z="${i}" d="${d}" fill="${c}"/>`;
    });
    return `<svg class="hm-dial-svg" viewBox="20 12 200 110" aria-hidden="true">${arcs}
      <g class="hm-dial-needle" style="transform:rotate(0deg)"><path d="M${cx - 0.8} ${cy - r + 22} L${cx - 5} ${cy} A5 5 0 0 0 ${cx + 5} ${cy} L${cx + 0.8} ${cy - r + 22} Z"/></g></svg>`;
  }

  // Score history: line over faint band stripes, 0–100
  function drawHistory(canvas, pts) {
    const { ctx, w, h } = prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!pts || pts.length < 2) return;
    const y = v => (1 - v / 100) * h, x = i => (i / (pts.length - 1)) * w;
    BAND_COLORS.forEach((c, i) => { ctx.fillStyle = c + '1f'; ctx.fillRect(0, y((i + 1) * 20), w, h / 5); });
    ctx.strokeStyle = 'rgba(16,24,40,0.18)'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y(50)); ctx.lineTo(w, y(50)); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p[1])) : ctx.moveTo(x(i), y(p[1]))));
    ctx.strokeStyle = '#131722'; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.stroke();
    const last = pts[pts.length - 1][1];
    ctx.fillStyle = BAND_COLORS[bandOf(last)];
    ctx.beginPath(); ctx.arc(x(pts.length - 1) - 3, y(last), 3.5, 0, Math.PI * 2); ctx.fill();
  }

  function initSentiment(el) {
    const $ = within(el);
    const dials = $('hm-dials'), detail = $('hm-sent-detail');
    let open = null, data = null;
    dials.innerHTML = DIALS.map(d => `<button type="button" class="hm-dial na" id="d-${d.key}" data-dial="${d.key}" aria-expanded="false" aria-controls="hm-sent-detail">
      <div class="hm-dial-head"><span class="hm-dial-name">${d.name}</span><span class="hm-dial-more">Why<svg viewBox="0 0 12 12" width="12" height="12"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span></div>
      ${dialSVG()}
      <div class="hm-dial-label">&nbsp;</div>
      <div class="hm-dial-count">&nbsp;</div></button>`).join('');
    dials.appendChild(detail);
    dials.addEventListener('click', e => {
      const b = e.target.closest('.hm-dial');
      if (!b) return;
      open = open === b.dataset.dial ? null : b.dataset.dial;
      render();
    });
    detail.addEventListener('mousemove', e => {
      const i = e.target.closest('[data-info]');
      if (i) showTip(esc(i.dataset.info), e); else hideTip();
    });
    detail.addEventListener('mouseleave', hideTip);
    detail.addEventListener('click', e => {   // touch: tap the (i) to read it
      const i = e.target.closest('[data-info]');
      if (i) showTip(esc(i.dataset.info), e);
    });

    const scoreTxt = v => (v == null ? '' : Math.round(v));
    function reading(p, years) {
      if (p == null) return 'No data right now.';
      return p >= 50 ? `More bullish than ${p}% of the past ${years} years.` : `More bearish than ${100 - p}% of the past ${years} years.`;
    }

    function renderDetail(d, m) {
      const z = bandOf(m.score);
      const groups = m.groups.map(g => {
        const gz = g.score == null ? null : bandOf(g.score);
        const items = g.items.map(it => `<div class="hm-si">
            <div class="hm-si-top"><span class="hm-si-name">${esc(it.name)}<span class="hm-si-info" data-info="${esc(reading(it.pct, m.years) + ' ' + it.info)}">i</span></span><b>${esc(it.value ?? '–')}</b></div>
            <div class="hm-si-bar">${it.pct == null ? '' : `<i style="left:${it.pct}%;background:${BAND_COLORS[bandOf(it.pct)]}"></i>`}</div>
            </div>`).join('');
        return `<div class="hm-sg"><div class="hm-sg-head"><span>${esc(g.name)}</span>${gz == null ? '' : `<span class="hm-sg-score" style="color:${BAND_TEXT[gz]}">${BAND_NAMES[gz]}</span>`}</div>${items}</div>`;
      }).join('');
      const ago = [['1 wk ago', m.week], ['1 mo ago', m.month]].filter(a => a[1] != null)
        .map(([l, v]) => `<span>${l} <b style="color:${BAND_TEXT[bandOf(v)]}">${scoreTxt(v)}</b></span>`).join('');
      detail.innerHTML = `
        <div class="hm-sd-top">
          <div class="hm-sd-text">
            <div class="hm-sd-title">Why ${d.name.toLowerCase()} reads <span style="color:${BAND_TEXT[z]}">${BAND_NAMES[z].toLowerCase()}</span></div>
            <div class="hm-sd-ago">${ago}</div>
          </div>
          <div class="hm-sd-chart"><canvas class="hm-sd-canvas"></canvas><div class="hm-sd-axis"><span>1 year ago</span><span>Today</span></div></div>
        </div>
        <div class="hm-sd-groups" style="--n:${m.groups.length}">${groups}</div>
        <p class="hm-sd-src">Each indicator ranked against its past ${m.years} years. Sources: Yahoo Finance, FRED. Not a forecast.</p>`;
      drawHistory(detail.querySelector('.hm-sd-canvas'), m.history);
    }

    function render() {
      if (!data) return;
      DIALS.forEach(d => {
        const el = $('d-' + d.key), m = data[d.key];
        el.classList.toggle('open', open === d.key);
        el.setAttribute('aria-expanded', open === d.key);
        if (!m || m.score == null) return;
        const z = bandOf(m.score);
        el.classList.remove('na');
        el.querySelector('.hm-dial-needle').style.transform = `rotate(${((m.score / 100) * 180 - 90).toFixed(1)}deg)`;
        el.querySelectorAll('.hm-dial-seg').forEach(p => p.classList.toggle('on', +p.dataset.z === z));
        const lab = el.querySelector('.hm-dial-label');
        lab.textContent = BAND_NAMES[z]; lab.style.color = BAND_TEXT[z];
        el.querySelector('.hm-dial-count').innerHTML = `<span>Score <b>${scoreTxt(m.score)}</b></span>`;
      });
      dials.dataset.open = open || '';
      detail.hidden = !open;
      if (open && data[open]) renderDetail(DIALS.find(x => x.key === open), data[open]);
    }
    every(300000, async () => {
      try { data = await getJSON('/api/sentiment'); render(); }
      catch (e) { if (!data) dials.innerHTML = '<div class="hm-empty">Sentiment data is unavailable right now.</div>'; }
      dials.removeAttribute('aria-busy');
    }, dials);
    let rt = null;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Trending news
  // ══════════════════════════════════════════════════════════════════════════
  // Yahoo thumbnails are 140px crops; the lead story uses the original image
  function bigImage(url) {
    const m = url && url.match(/\/resizefill_w\d+_h\d+\/(https?:.+)$/);
    try { return m ? decodeURIComponent(m[1]) : url; } catch (e) { return url; }
  }
  const whyMine = m => ({ holding: 'In your portfolio', rated: 'You rated ' + esc(m.symbol), list: 'On your list' })[m.why];
  async function fetchNews() {
    const A = window.KEYNAccount;
    if (A && A.hasSession()) {
      try { return await getJSON('/api/me/trending/news'); }
      catch (e) { console.warn('[home] your news:', e.message); }   // the market headlines still work
    }
    return getJSON('/api/trending/news');
  }
  function initNews(el) {
    const box = within(el)('hm-news');
    every(600000, async () => {
      try {
        const d = await fetchNews();
        const news = d.news || [];
        if (!news.length) throw new Error('empty');
        box.innerHTML = news.map((n, i) => {
          const lead = i === 0 && n.thumb;
          const img = n.thumb
            ? `<img class="hm-story-img" loading="lazy" src="${esc(lead ? bigImage(n.thumb) : n.thumb)}" alt="" onerror="this.onerror=null;this.src='${esc(n.thumb)}'">`
            : '';
          const chips = (n.tickers || []).filter(t => /^[A-Z]{1,5}(-[A-Z])?$/.test(t)).slice(0, 4)
            .map(t => `<span class="hm-chip" data-ticker="${esc(t)}">${esc(t)}</span>`).join('');
          return `<a class="hm-story${lead ? ' lead' : ''}" href="${esc(n.link)}" target="_blank" rel="noopener">
            <div class="hm-story-body"><div class="hm-story-title">${esc(n.title)}</div>
            <div class="hm-story-meta"><span>${esc(n.publisher || '')}</span>${n.time ? `<span>${timeAgo(n.time)}</span>` : ''}${n.mine ? `<span class="hm-story-why">${whyMine(n.mine)}</span>` : ''}</div>
            ${chips ? `<div class="hm-chips">${chips}</div>` : ''}</div>${img}</a>`;
        }).join('');
      } catch (e) {
        if (!box.querySelector('.hm-story')) box.innerHTML = '<div class="hm-empty">Headlines are unavailable right now.</div>';
      }
      box.removeAttribute('aria-busy');
    }, box);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Trending stocks: way up, way down, most searched, IPOs
  // ══════════════════════════════════════════════════════════════════════════
  function initMovers(el) {
    const $ = within(el);
    const box = $('hm-cards');
    const sets = { gainers: [], losers: [], searched: [], ipos: [] };   // [{symbol, changePct?, note?}]
    let cards = {}, active = 'gainers', iposReady = false;
    const skeleton = box.innerHTML;   // the grey placeholder cards home.html starts with
    function render() {
      const list = sets[active].map(x => cards[x.symbol] && Object.assign({}, cards[x.symbol],
        x.name && cards[x.symbol].name === x.symbol ? { name: x.name } : {},
        x.changePct !== undefined ? { changePct: x.changePct } : {}, x.note ? { note: x.note } : {})).filter(Boolean);
      box.removeAttribute('aria-busy');
      if (list.length) box.innerHTML = list.map(KEYN.stockCard).join('');
      else if (active === 'ipos' && !iposReady) { box.innerHTML = skeleton; box.setAttribute('aria-busy', 'true'); }   // still on its way
      else box.innerHTML = '<div class="hm-empty">Nothing to show right now.</div>';
    }
    $('hm-mover-tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-set]');
      if (!b) return;
      active = b.dataset.set;
      $('hm-mover-tabs').querySelectorAll('[data-set]').forEach(x => x.classList.toggle('active', x === b));
      render();
    });
    const screener = scr => getJSON(`/api/screener?id=${scr}&count=8`)
      .then(d => (d?.finance?.result?.[0]?.quotes || []).map(q => ({ symbol: q.symbol, name: q.shortName || q.longName })));
    // The IPO list is the slowest call on the page (several seconds), so it is fetched on its own,
    // after everything else has drawn, instead of holding the other three lists back
    async function loadIpos() {
      try {
        const d = await getJSON('/api/trending/ipos');
        const ipos = (d.ipos || []).slice(0, 8).map(i => ({
          symbol: i.symbol, name: i.name, changePct: i.sinceIpo,
          note: `Since IPO at $${fmtPrice(i.ipoPrice)}${i.date ? ' on ' + new Date(i.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}`,
        }));
        Object.assign(cards, await KEYN.loadCards(ipos.map(x => x.symbol)));
        sets.ipos = ipos;
      } catch (e) { console.warn('[home] ipos:', e.message); }
      iposReady = true;
      if (active === 'ipos') render();
    }
    async function refresh(withIpos) {
      const res = await Promise.allSettled([screener('day_gainers'), screener('day_losers'),
        getJSON('/api/trending/tickers').then(d => (d.tickers || []).slice(0, 8).map(t => ({ symbol: t.symbol, name: t.name })))]);
      ['gainers', 'losers', 'searched'].forEach((k, i) => { if (res[i].status === 'fulfilled') sets[k] = res[i].value; });
      try {
        cards = await KEYN.loadCards(Object.values(sets).flat().map(x => x.symbol));
        render();
      } catch (e) {
        if (!Object.keys(cards).length) { box.removeAttribute('aria-busy'); box.innerHTML = '<div class="hm-empty">Trending stocks are unavailable right now.</div>'; }
        else render();
      }
      if (withIpos) setTimeout(loadIpos, sets.ipos.length ? 0 : 1500);   // first visit: let the rest of the page finish first
    }
    let n = 0;
    every(120000, () => refresh(n++ % 8 === 0), box);   // IPO list every ~16 minutes
  }

  // ── Boot ──────────────────────────────────────────────────────────────────
  initIndexes();
  const art = inner => `<svg viewBox="0 0 120 64" aria-hidden="true">${inner}</svg>`;
  const define = window.KEYNHome.define;
  define('map', { name: 'Market Map', desc: 'The whole market at a glance: stocks, ETFs, futures and crypto, sized by value.', group: 'Market', w: 2,
    html: tpl('tpl-map'), mount: initMarketMap,
    art: art('<path fill="#1f6a34" d="M4 4h44v34H4z"/><path fill="#6e242e" d="M50 4h28v20H50z"/><path fill="#2bc740" d="M50 26h28v12H50z"/><path fill="#d6262e" d="M4 40h26v20H4z"/><path fill="#20963a" d="M32 40h46v20H32z"/><path fill="#3a404e" d="M80 4h36v24H80z"/><path fill="#1f6a34" d="M80 30h20v30H80z"/><path fill="#a6202a" d="M102 30h14v30h-14z"/>') });
  define('sentiment', { name: 'Market Sentiment', desc: 'How bullish the market is, short and long term, and why.', group: 'Market', w: 2,
    html: tpl('tpl-sentiment'), mount: initSentiment,
    art: art('<g fill="none" stroke-width="7" stroke-linecap="round"><path stroke="#f0857a" d="M34 48a26 26 0 0 1 9-19"/><path stroke="#b4b8c0" d="M51 24a26 26 0 0 1 18 0"/><path stroke="#0a9f3c" d="M77 29a26 26 0 0 1 9 19"/></g><path stroke="#131722" stroke-width="3" stroke-linecap="round" d="M60 49l13-15"/>') });
  define('news', { name: 'Trending News', desc: 'Headlines, with the ones about your stocks first.', group: 'Market', w: 1,
    html: tpl('tpl-news'), mount: initNews,
    art: art('<rect x="8" y="8" width="34" height="22" rx="4" fill="#cdb6f8"/><g fill="#d5d9e0"><rect x="50" y="10" width="60" height="6" rx="3"/><rect x="50" y="21" width="42" height="6" rx="3"/><rect x="8" y="38" width="102" height="6" rx="3"/><rect x="8" y="50" width="72" height="6" rx="3"/></g>') });
  define('stocks', { name: 'Trending Stocks', desc: 'Top gainers and losers, most searched stocks and recent IPOs.', group: 'Market', w: 3,
    html: tpl('tpl-stocks'), mount: initMovers,
    art: art('<g fill="#eceef1"><rect x="6" y="8" width="52" height="22" rx="5"/><rect x="62" y="8" width="52" height="22" rx="5"/><rect x="6" y="34" width="52" height="22" rx="5"/><rect x="62" y="34" width="52" height="22" rx="5"/></g><g fill="#0a9f3c"><rect x="38" y="16" width="14" height="6" rx="3"/><rect x="94" y="16" width="14" height="6" rx="3"/><rect x="38" y="42" width="14" height="6" rx="3"/></g><rect x="94" y="42" width="14" height="6" rx="3" fill="#d92d20"/>') });
})();
