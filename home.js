/**
 * Keyn home page (home.html): shared helpers, the index strip and the blocks everyone starts with.
 *
 *   home.js         this file. window.KEYNHome: helpers + KEYNHome.define(type, block)
 *   home-blocks.js  the other blocks: earnings calendar, my stocks, stock ideas, analyst moves
 *   home-macro.js   the Macro block
 *   home-tree.js    the shapes a page can have, and what a move or a resize does to it
 *   home-layout.js  which blocks show, where and how large; the Customize mode
 *
 * Here: index strip (/api/regions + /api/quotes), always on top
 *       Market Map: S&P 500, 9 countries, ETFs, futures and crypto as treemaps (/api/marketmap)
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
  // define(type, { name, desc, group,
  //   w: the width it likes to have, in twelfths of the page, h(w): its height at width w, min: the least, in px
  //   html(): markup while loading, mount(el, ctx): called once, when the block nears the screen.
  //     ctx: opts() and set() for its settings, fit(open): something in [data-scroll] was opened or closed.
  //     It may return { mine(): the visitor's stocks changed, opts(): its settings changed elsewhere }
  //   opts: default settings, many: true if it can be added more than once })
  const types = {};
  const tpl = id => () => $(id).innerHTML;
  // a block can be taken off the page while its data is on the way: it looks inside itself, not in the document
  const within = el => id => el.querySelector('#' + id);
  window.KEYNHome = { types, define: (type, block) => { types[type] = block; },
                      $, bar, esc, dirOf, fmtPct, fmtPrice, fmtCap, timeAgo, getJSON, every, showTip, hideTip };

  // Canvas sized for the device pixel ratio; returns a context in CSS pixels
  function prepCanvas(canvas) {
    const r = { width: canvas.offsetWidth, height: canvas.offsetHeight };    // its own size, even while zoomed out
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
  function hideTip() { tip.hidden = true; }

  // ── Menus: a button that opens a list to pick one from (.kh-menu, .kh-mi) ──
  const CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const menuItem = (k, label, on, icon = '') => `<button type="button" role="menuitemradio" aria-checked="${on}" tabindex="-1" data-k="${esc(k)}" class="kh-mi${on ? ' active' : ''}">
        ${icon}${esc(label)}${on ? CHECK : ''}</button>`;
  // pick(k): an item was chosen
  function menu(btn, list, pick) {
    // The next item, or with rows the nearest one in the row below or above
    function step(by, rows) {
      const its = [...list.querySelectorAll('[data-k]')], i = its.indexOf(document.activeElement), last = its.length - 1;
      const mid = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top]; };
      let to = i < 0 ? (by > 0 ? 0 : last) : (i + by + its.length) % its.length;
      if (rows && i >= 0) {
        const [x, y] = mid(its[i]), far = its.map((el, k) => { const [a, b] = mid(el); return [k, (b - y) * by, Math.abs(a - x)]; }).filter(d => d[1] > 1);
        to = far.length ? far.sort((a, b) => a[1] - b[1] || a[2] - b[2])[0][0] : by > 0 ? 0 : last;
      }
      its[to].focus();
    }
    function toggle(open) {
      list.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (!open) return;
      list.style.marginLeft = '';   // a wide menu moves left rather than off the page
      const r = list.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 12);
      if (over > 0) list.style.marginLeft = -Math.min(over, r.left - 12) + 'px';
    }
    btn.addEventListener('click', e => {
      toggle(list.hidden);
      if (!list.hidden && e.detail === 0) list.querySelector('.active')?.focus();   // opened from the keyboard
    });
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-k]');
      if (!b) return;
      toggle(false);
      btn.focus({ preventScroll: true });
      pick(b.dataset.k);
    });
    // capture: the header's account button stops its clicks from bubbling
    document.addEventListener('click', e => { if (!list.hidden && !list.contains(e.target) && !btn.contains(e.target)) toggle(false); }, true);
    document.addEventListener('keydown', e => {
      if (list.hidden) return;
      if (e.key === 'Escape') { toggle(false); btn.focus(); }
      if (e.key === 'Tab') toggle(false);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        step(e.key === 'ArrowDown' ? 1 : -1, true);
      }
    });
  }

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
    function buildPicker() {
      const row = ([k, r]) => menuItem(k, r.label, k === active, `<img src="${esc(r.flag)}" alt="">`);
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
    menu(btn, picker, k => {
      if (k === active) return;
      setRegion(k);
      load(active);
    });

    getJSON('/api/regions' + BUILD).then(d => {
      regions = d.regions || {};
      setRegion(d.default && regions[d.default] ? d.default : 'us');
      every(60000, () => load(active));
    }).catch(e => { console.warn('[home] regions:', e.message); track.innerHTML = ''; });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Market map: a market's companies as tiles sized by value and coloured by today's move, either
  // grouped by industry ("Stock Heat Map") or one tile an industry ("Sector"). An industry opens on its own.
  // ══════════════════════════════════════════════════════════════════════════
  // Colour steps, both ways from grey: any fall or rise, over a third of the scale, over two thirds
  const MAP_DOWN = ['#fdebe9', '#f9ccc8', '#f5b3ad'], MAP_FLAT = '#e4e7ec', MAP_UP = ['#e6f5eb', '#c5e8d0', '#a5dbb8'];
  const mapLevel = (ch, scale) => (Math.abs(ch || 0) < 0.005 ? 0 : Math.min(3, Math.ceil(Math.abs(ch) * 3 / scale)));
  const mapColor = (ch, scale) => { const l = mapLevel(ch, scale); return !l ? MAP_FLAT : (ch > 0 ? MAP_UP : MAP_DOWN)[l - 1]; };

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

  // The largest text that shows a label in w × h: { fs, lines }, or null if it can't be read there.
  // Lines break between words. cut: a label that doesn't fit may end in "…"; tickers may not, as "BA…" is another stock.
  const measure = (() => {
    const ctx = document.createElement('canvas').getContext('2d'), seen = new Map();
    document.fonts?.ready.then(() => seen.clear());   // measured before Inter was there
    return t => {
      if (!seen.has(t)) {
        ctx.font = "500 100px Inter, -apple-system, 'Segoe UI', Roboto, sans-serif";
        seen.set(t, ctx.measureText(t).width / 100);
      }
      return seen.get(t);
    };
  })();
  function fitLabel(text, w, h, { max, min, rows = 1, cut = false }) {
    const words = text.replace(/ - /g, '\u00a0- ').split(' '), LINE = 1.18;   // a dash stays with the word before it
    const wrap = width => {
      const lines = [words[0]];
      for (const word of words.slice(1)) {
        const longer = lines[lines.length - 1] + ' ' + word;
        if (measure(longer) <= width) lines[lines.length - 1] = longer; else lines.push(word);
      }
      return lines;
    };
    for (let fs = max; fs >= min; fs--) {
      const lines = rows > 1 ? wrap(w / fs) : [text];
      if (lines.length <= rows && lines.length * fs * LINE <= h && lines.every(l => measure(l) * fs <= w)) return { fs, lines };
    }
    if (!cut || h < min * LINE) return null;
    const lines = wrap(w / min), n = Math.min(rows, Math.floor(h / (min * LINE)), lines.length), out = [];
    for (let i = 0; i < n; i++) {   // whole lines, then the one that has to be cut, and nothing after it
      const long = measure(lines[i]) * min > w, more = i === n - 1 && lines.length > n;
      if (!long && !(more && measure(lines[i] + '…') * min > w)) { out.push(lines[i] + (more ? '…' : '')); continue; }
      let s = lines[i];
      while (s && measure(s + '…') * min > w) s = s.slice(0, -1);
      s = s.replace(/[\s\u00a0&-]+$/, '');
      if (s.length < 4) return null;
      out.push(s + '…');
      break;
    }
    return { fs: min, lines: out };
  }

  const FLAG = c => `svg/flags/${c}.svg`;
  // by: what groups the tiles. An industry in the stock markets; the others have their own groups
  const MARKET = (c, label) => ({ label, flag: FLAG(c), by: 'ind', size: 'Market cap', what: n => `The market’s ${n} largest companies` });
  const MAP_SETS = {
    sp500: { label: 'S&P 500', flag: FLAG('us'), by: 'sec', size: 'Market cap', what: n => `The index’s ${n} stocks` },
    us: MARKET('us', 'All US stocks'),
    gb: MARKET('gb', 'United Kingdom'), de: MARKET('de', 'Germany'), il: MARKET('il', 'Israel'), ca: MARKET('ca', 'Canada'),
    jp: MARKET('jp', 'Japan'), cn: MARKET('cn', 'China'), hk: MARKET('hk', 'Hong Kong'), in: MARKET('in', 'India'),
    etf:     { label: 'ETFs',    about: 'Stocks, bonds, gold', by: 'sec', size: 'Net assets', what: n => `${n} widely held funds` },
    futures: { label: 'Futures', about: 'Oil, metals, crops', by: 'sec', size: null, what: n => `${n} front-month contracts` },
    crypto:  { label: 'Crypto',  about: 'Bitcoin and others', by: 'sec', size: 'Market cap', what: n => `${n} large coins` },
  };
  const MAP_PICK = [['United States', 2, ['sp500', 'us']], ['Around the world', 4, ['gb', 'de', 'il', 'ca', 'jp', 'cn', 'hk', 'in']], ['More than stocks', 3, ['etf', 'futures', 'crypto']]];
  const MAP_VIEWS = { stocks: 1, sector: 1 };
  const viewsOf = set => (MAP_SETS[set].about ? { stocks: 'All', sector: 'Groups' } : { stocks: 'Stocks', sector: set === 'sp500' ? 'Sectors' : 'Industries' });

  function initMarketMap(el) {
    const $ = within(el);
    const box = $('hm-map');
    const CARET = '<svg class="kh-caret" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';
    let items = [], groups = [], set = 'sp500', view = 'stocks', focus = null, hidden = 0, data = {}, reqId = 0, today = {};
    const saved = (key, all, or) => { try { const v = localStorage.getItem(key); return all[v] ? v : or; } catch (e) { return or; } };
    const save = (key, v) => { try { localStorage.setItem(key, v); } catch (e) {} };
    set = saved('keyn_map_set', MAP_SETS, set);
    view = saved('keyn_map_view', MAP_VIEWS, view);

    // ── Picking a market: a small map of its own, each market in the color of its day so far
    const flagOf = x => (x.flag ? `<img src="${x.flag}" alt="">` : '');
    function markets() {
      const tile = k => {
        const x = MAP_SETS[k], t = today[k];
        return `<button type="button" role="menuitemradio" aria-checked="${k === set}" tabindex="-1" data-k="${k}" class="hm-mk-t${k === set ? ' active' : ''}"${t ? ` style="--c:${mapColor(t.ch, 3)}"` : ''}>
          <span class="hm-mk-n">${flagOf(x)}<span>${esc(x.label)}</span></span>
          <span class="hm-mk-s">${x.about ? esc(x.about) : t ? `<b class="${dirOf(t.ch)}">${fmtPct(t.ch)}</b>${t.open ? '<em>Open</em>' : ''}` : '&nbsp;'}</span></button>`;
      };
      const html = MAP_PICK.map(([name, n, keys]) => `<div class="hm-mk-h" role="presentation">${name}</div><div class="hm-mk-g" style="--n:${n}" role="group" aria-label="${name}">${keys.map(tile).join('')}</div>`).join('');
      const list = $('hm-map-markets'), at = list.contains(document.activeElement) && document.activeElement.dataset.k;
      list.innerHTML = html;
      if (at) list.querySelector(`[data-k="${at}"]`).focus();   // redrawn under the keyboard
    }
    let asked = 0;
    async function askToday() {
      if (Date.now() - asked < 60000) return;
      asked = Date.now();
      try { today = await getJSON('/api/marketmap/today'); markets(); } catch (e) { asked = 0; console.warn('[home] markets today:', e.message); }   // the tiles work without
    }
    ['pointerenter', 'focus', 'click'].forEach(ev => $('hm-map-market').addEventListener(ev, askToday));

    // ── Title, view and legend
    function heads() {
      const s = MAP_SETS[set];
      $('hm-map-market').innerHTML = `${flagOf(s)}<span>${esc(s.label)}</span>${CARET}`;
      $('hm-map-market').setAttribute('aria-label', `Market: ${s.label}`);
      markets();
      $('hm-map-view').innerHTML = Object.entries(viewsOf(set)).map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${k === view}">${l}</button>`).join('');
      const back = $('hm-map-back');
      back.hidden = !focus;
      if (focus) {
        back.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3l-3 3 3 3"/></svg><span>${esc(focus)}</span>`;
        back.setAttribute('aria-label', `${focus}: back to the whole market`);
      }
    }
    function legend() {
      const scale = data.scale || 3, steps = [-3, -2, -1, 0, 1, 2, 3].map(v => v * scale / 3);
      $('hm-map-legend').innerHTML = `<span>−${scale}%</span><i>${steps.map(v => `<b style="background:${mapColor(v, scale)}"></b>`).join('')}</i><span>+${scale}%</span>`;
      $('hm-map-legend').setAttribute('aria-label', `Colors: from red, down ${scale}% or more, through grey, unchanged, to green, up ${scale}% or more`);
    }
    menu($('hm-map-market'), $('hm-map-markets'), k => {
      if (k === set) return;
      set = k; focus = null; items = []; groups = []; data = {};
      save('keyn_map_set', k);
      heads(); legend(); skeleton();
      load();
    });
    $('hm-map-view').addEventListener('click', e => {
      const k = e.target.closest('[data-v]')?.dataset.v;
      if (!k || (k === view && !focus)) return;
      view = k; focus = null;
      save('keyn_map_view', k);
      heads(); render();
      viewButton().focus({ preventScroll: true });   // the buttons were redrawn
    });
    const viewButton = () => $('hm-map-view').querySelector('[aria-pressed="true"]');
    function open(name) {   // one industry on its own; null: the whole market
      focus = name;
      hideTip(); heads(); render();
      (focus ? $('hm-map-back') : viewButton()).focus({ preventScroll: true });
    }
    $('hm-map-back').addEventListener('click', () => open(null));

    // ── What the map shows, in words
    const about = e => {
      const s = MAP_SETS[set], n = items.length;
      showTip(`<div>${s.size ? `Size: ${s.size.toLowerCase()}` : 'All tiles are the same size'}. Color: % change ${set === 'crypto' ? 'over 24 hours' : 'on the day, or on the last trading day when closed'}.</div>
        ${n ? `<div class="hm-tip-muted" style="margin-top:6px">${s.what(n)}.${hidden && view === 'stocks' && !focus ? ` ${hidden} smaller groups don’t fit here; “${viewsOf(set).sector}” has them all.` : ''}</div>` : ''}`, e);
    };
    const info = $('hm-map-i'), under = () => { const r = info.getBoundingClientRect(); return { clientX: r.left, clientY: r.bottom - 8 }; };
    info.addEventListener('mouseenter', () => about(under()));
    info.addEventListener('focus', () => about(under()));
    info.addEventListener('click', () => about(under()));   // touch
    info.addEventListener('mouseleave', hideTip);
    info.addEventListener('blur', hideTip);

    // ── Drawing
    const GAP = 14, HEAD = 22;     // between groups; a group's name above its tiles
    const pos = (x, y, w, h) => `left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;width:${Math.max(0, w).toFixed(1)}px;height:${Math.max(0, h).toFixed(1)}px`;
    const inner = t => pos(t.x + 1, t.y + 1, t.w - 2, t.h - 2);     // 2px of white between tiles
    const room = () => [box.clientWidth, box.clientHeight];
    // Groups side by side with a gap between them, and none at the edges of the map
    const layGroups = (gs, W, H) => squarify(gs, 0, 0, W + GAP, H + GAP).map(g => ({ ...g, w: g.w - GAP, h: g.h - GAP }));

    // Placeholder while a market loads: grey tiles laid out like the real ones
    const SKEL = [[30, 9], [22, 8], [20, 8], [13, 6], [12, 6], [10, 5], [9, 5], [8, 4], [7, 4], [6, 4], [5, 3], [5, 3], [4, 3], [4, 2]];   // [group size, tiles]
    function skeleton() {
      const [W, H] = room();
      let n = 0;
      const grey = t => `<div class="hm-skel-tile" style="${inner(t)};background:rgba(16,24,40,${0.04 + (n++ % 4) * 0.012})"></div>`;
      box.innerHTML = view === 'sector' ? squarify(SKEL.concat(SKEL.map(([v]) => [v / 6])).map(([v]) => ({ v })), 0, 0, W, H).map(grey).join('')
        : layGroups(SKEL.map(([v, k]) => ({ v, k })), W, H).map(({ it, x, y, w, h }) =>
          `<div class="hm-group-head" style="${pos(x + 1, y, w - 2, HEAD - 2)}">${bar(Math.min(110, w * 0.6) + 'px')}</div>`
          + squarify(Array.from({ length: it.k }, (_, i) => ({ v: 1 / (i + 1.4) })), x, y + HEAD, w, h - HEAD).map(grey).join('')).join('');
      box.setAttribute('aria-busy', 'true');
      $('hm-map-breadth').innerHTML = '';
      $('hm-map-at').innerHTML = bar('104px');
    }

    const pct = (ch, tag) => `<${tag} class="${dirOf(ch)}">${fmtPct(ch)}</${tag}>`;
    // A label and, if there is room below it, the move
    function words(text, ch, w, h, opt) {
      const fit = fitLabel(text, w - 5, h - 3, opt);
      if (!fit) return '';
      const both = opt.min + 2 <= fit.fs ? fitLabel(text, w - 5, h - 3 - 15, opt) : null;   // smaller, if the move then fits too
      const move = measure(fmtPct(ch)) * 12 <= w - 4;
      const use = move && both ? both : fit, tall = use.lines.length * use.fs * 1.18;
      return `<span style="font-size:${use.fs}px">${use.lines.map(esc).join('<br>')}</span>` + (move && tall + 15 <= h - 3 ? pct(ch, 'i') : '');
    }
    const look = ch => `--c:${mapColor(ch, data.scale || 3)}`, strong = ch => (mapLevel(ch, data.scale || 3) === 3 ? ' hm-l3' : '');
    function stockTile(t) {
      const { i } = t.it, it = items[i], name = it.lb || it.s, isTicker = !/\s/.test(name) && name.length < 6;
      return `<div class="hm-tile${strong(it.ch)}" data-ticker="${esc(it.s)}" data-i="${i}" style="${inner(t)};${look(it.ch)}">`
        + words(name, it.ch, t.w - 2, t.h - 2, { max: Math.min(22, Math.max(14, Math.round(Math.sqrt(t.w * t.h) / 7))), min: 10, rows: 3, cut: !isTicker }) + '</div>';
    }
    function groupTile(t) {
      const g = t.it.g;
      return `<button type="button" class="hm-ind${strong(g.ch)}" data-g="${esc(g.name)}" aria-label="${esc(g.name)} ${fmtPct(g.ch)}" style="${inner(t)};${look(g.ch)}">`
        + words(g.name, g.ch, t.w - 2, t.h - 2, { max: Math.min(18, Math.max(13, Math.round(Math.sqrt(t.w * t.h) / 9))), min: 10, rows: 3, cut: true }) + '</button>';
    }
    // The tiles of a group in w × h, without the ones that would be specks
    function stockTiles(kids, x, y, w, h) {
      let some = kids;
      for (let n = -1; n !== some.length;) {
        n = some.length;
        const k = (w * h) / some.reduce((s, t) => s + t.v, 0);
        some = some.filter((t, i) => !i || t.v * k >= 90);
      }
      return squarify(some, x, y, w, h).map(stockTile).join('');
    }

    function group() {
      const by = {}, field = MAP_SETS[set].by;
      items.forEach((it, i) => {
        const name = it[field] || it.sec || 'Other', v = it.w || it.mc;
        const g = by[name] || (by[name] = { name, v: 0, was: 0, up: 0, dn: 0, kids: [] });
        g.v += v; g.was += v / (1 + it.ch / 100);
        if (it.ch > 0) g.up++; else if (it.ch < 0) g.dn++;
        g.kids.push({ v, i });
      });
      groups = Object.values(by).sort((a, b) => b.v - a.v);
      groups.forEach(g => { g.ch = move([g]); g.kids.sort((a, b) => b.v - a.v); });
    }
    // The move of all of it together: its value now against its value at the previous close
    const round = v => Math.round(v * 100) / 100 || 0;   // never -0
    function move(gs) {
      if (!MAP_SETS[set].size) {   // no values to weigh by: the plain average
        const all = gs.flatMap(g => g.kids);
        return round(all.reduce((s, k) => s + items[k.i].ch, 0) / (all.length || 1));
      }
      const was = gs.reduce((s, g) => s + g.was, 0);
      return was ? round((gs.reduce((s, g) => s + g.v, 0) / was - 1) * 100) : 0;
    }

    function render() {
      if (!items.length) { if (box.getAttribute('aria-busy')) skeleton(); return; }
      const [W, H] = room(), one = focus && groups.find(g => g.name === focus);
      if (W < 40 || H < 40) return;
      box.removeAttribute('aria-busy');
      if (focus && !one) { focus = null; heads(); }
      hidden = 0;
      if (one) box.innerHTML = stockTiles(one.kids, 0, 0, W, H);
      else if (view === 'sector') box.innerHTML = squarify(groups.map(g => ({ v: g.v, g })), 0, 0, W, H).map(groupTile).join('');
      else {
        // Drop the smallest groups until each of the others has room for its name and a few tiles
        let shown = groups, laid;
        for (;;) {
          laid = layGroups(shown.map(g => ({ v: g.v, g })), W, H);
          const tight = laid.filter(t => t.w < 58 || t.h < HEAD + 26).length;
          if (!tight || shown.length < 2) break;
          shown = shown.slice(0, shown.length - Math.max(1, tight >> 1));
        }
        hidden = groups.length - shown.length;
        // the move beside a group's name, unless that would leave too little of the name
        box.innerHTML = laid.map(({ it: { g }, x, y, w, h }) =>
          `<button type="button" class="hm-group-head" data-g="${esc(g.name)}" style="${pos(x + 1, y, w - 2, HEAD - 3)}"><span>${esc(g.name)}</span>${w - 60 > Math.min(150, measure(g.name) * 12.5 * 0.65) ? pct(g.ch, 'b') : ''}</button>`
          + stockTiles(g.kids, x, y + HEAD, w, h - HEAD)).join('');
      }

      const now = one ? [one] : groups, n = k => now.reduce((s, g) => s + g[k], 0), all = move(now);
      $('hm-map-breadth').innerHTML = `${pct(all, 'b')}<span>${n('up')} up</span><span>${n('dn')} down</span>`;
      const at = data.at && new Date(data.at * 1000), tz = data.tz || 'America/New_York';
      $('hm-map-at').textContent = !at ? '' : at.toLocaleString('en-US', { timeZone: tz, month: 'short', day: 'numeric' }) + ' '
        + at.toLocaleString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }) + ' ' + (data.tzl || 'ET');
    }

    // ── Pointing at a tile
    const cap = v => KEYN.currency(data.currency).sign + String(fmtCap(v)).replace(/^\$/, '');
    function stockTip(it) {
      const size = MAP_SETS[set].size;
      return `<div class="hm-tip-tk">${esc(it.lb || it.s)} <span class="${dirOf(it.ch)}">${fmtPct(it.ch)}</span></div>
        <div>${esc(it.n)}${it.lb && it.lb !== it.s ? ` <span class="hm-tip-muted">${esc(it.s)}</span>` : ''}</div>
        <div class="hm-tip-muted">${esc(it.ind || it.sec || '')}</div>
        <div class="hm-tip-row" style="margin-top:6px"><span>Price</span><b>${set === 'futures' ? fmtPrice(it.p) : KEYN.currency(it.cur || data.currency).price(fmtPrice(it.p))}</b></div>
        ${size ? `<div class="hm-tip-row"><span>${size}</span><b>${cap(it.mc)}</b></div>` : ''}`;
    }
    function groupTip(g) {
      return `<div style="font-weight:600;color:var(--text)">${esc(g.name)} <span class="${dirOf(g.ch)}">${fmtPct(g.ch)}</span></div>
        <div class="hm-tip-muted">${g.up} up, ${g.dn} down${MAP_SETS[set].size ? ` · ${cap(g.v)}` : ''}</div>
        <div style="margin-top:6px">${g.kids.slice(0, 5).map(k => items[k.i]).map(it =>
          `<div class="hm-tip-row"><span>${esc(it.lb || it.s)}</span><b class="${dirOf(it.ch)}">${fmtPct(it.ch)}</b></div>`).join('')}</div>`;
    }
    box.addEventListener('mousemove', e => {
      const t = e.target.closest('.hm-tile'), g = !t && e.target.closest('[data-g]');
      const it = t ? items[+t.dataset.i] : g && groups.find(x => x.name === g.dataset.g);
      if (it) showTip(t ? stockTip(it) : groupTip(it), e); else hideTip();
    });
    box.addEventListener('mouseleave', hideTip);
    box.addEventListener('click', e => { const g = e.target.closest('[data-g]'); if (g) open(g.dataset.g); });

    let rt = null;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(render, 120); }).observe(box);
    document.fonts?.ready.then(render);

    async function load() {
      const id = ++reqId, which = set;
      try {
        const d = await getJSON('/api/marketmap?set=' + which);
        if (id !== reqId) return;
        const got = (d.items || []).filter(it => it.mc > 0);
        if (!got.length) throw new Error('empty');
        data = d; items = got;
        group(); legend(); render();
      } catch (e) {
        if (id === reqId && !items.length) {
          console.warn('[home] market map:', e.message);
          box.removeAttribute('aria-busy');
          box.innerHTML = '<div class="hm-empty">This map is unavailable right now.</div>';
          $('hm-map-at').innerHTML = '';
        }
      }
    }
    heads(); legend(); skeleton();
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

  function initSentiment(el, ctx) {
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
      ctx.fit(!!open);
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
    let rt = null, width = 0;            // the history chart is drawn at its width
    new ResizeObserver(() => {
      if (!open || dials.clientWidth === width) return;
      width = dials.clientWidth; clearTimeout(rt); rt = setTimeout(render, 150);
    }).observe(dials);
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
  const define = window.KEYNHome.define;
  define('map', { name: 'Market Map', desc: 'US and world stock markets, ETFs, futures and crypto at a glance, sized by value.', group: 'Market', w: 8, h: () => 588, min: 300,
    html: tpl('tpl-map'), mount: initMarketMap });
  define('sentiment', { name: 'Market Sentiment', desc: 'How bullish the market is, short and long term, and why.', group: 'Market', w: 8, h: () => 408, min: 240,
    html: tpl('tpl-sentiment'), mount: initSentiment });
  define('news', { name: 'Trending News', desc: 'Headlines, with the ones about your stocks first.', group: 'Market', w: 4, h: () => 588, min: 240,
    html: tpl('tpl-news'), mount: initNews });
  define('stocks', { name: 'Trending Stocks', desc: 'Top gainers and losers, most searched stocks and recent IPOs.', group: 'Market', w: 12, h: w => (w > 8 ? 168 : w > 4 ? 300 : 408), min: 160,
    html: tpl('tpl-stocks'), mount: initMovers });
})();
