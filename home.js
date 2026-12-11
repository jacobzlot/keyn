/**
 * KEYN home page (home.html).
 *
 *   Signed in  → portfolio chart, holdings list (localStorage keyn_portfolio), ad slot
 *   Everyone   → index strip (/api/regions + /api/quotes)
 *                Market Map: S&P 500 / ETFs / futures / crypto treemaps (/api/marketmap)
 *                Market Sentiment: trend, breadth, Fear & Greed, VIX, SKEW, credit spreads,
 *                  Sahm rule, Buffett (/api/sentiment)
 *                Trending news (/api/trending/news)
 *                Trending stocks: gainers, losers, most searched, IPOs
 *
 * Every ticker on the page carries data-ticker, so keyn-partials.js opens its
 * stock page on click.
 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const signedIn = window.KEYN && KEYN.auth.signedIn();

  // ── Formatting ────────────────────────────────────────────────────────────
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dirOf = v => (v == null || Math.abs(v) < 0.005 ? 'flat' : v > 0 ? 'up' : 'dn');
  const fmtPct = v => (v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%');
  const fmtMoney = v => '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function fmtPrice(v) {
    if (v == null) return '—';
    if (Math.abs(v) >= 10000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (Math.abs(v) >= 1) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v.toFixed(4);
  }
  function fmtCap(v) {
    if (!v) return '—';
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
  // Run fn now and every `ms` while the tab is visible
  function every(ms, fn) {
    fn();
    setInterval(() => { if (!document.hidden) fn(); }, ms);
  }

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
  // Portfolio + holdings (signed in)
  // ══════════════════════════════════════════════════════════════════════════
  function initPortfolio() {
    $('hm-top').hidden = false;
    let positions = [];
    const load = () => { try { positions = JSON.parse(localStorage.getItem('keyn_portfolio') || '[]'); } catch (e) { positions = []; } };
    load();

    const RANGES = {
      '1D': { interval: '5m', range: '1d' }, '1W': { interval: '60m', range: '5d' },
      '1M': { interval: '1d', range: '1mo' }, 'YTD': { interval: '1d', range: 'ytd' },
      '1Y': { interval: '1d', range: '1y' }, 'ALL': { interval: '1wk', range: 'max' },
    };
    const cache = {};       // `${ticker}:${range}` → { ts[], prices[], prevClose }
    let range = '1D', series = null;
    const canvas = $('hm-port-canvas'), hover = $('hm-port-hover');

    async function fetchChart(ticker, rg) {
      const key = ticker + ':' + rg;
      if (cache[key]) return cache[key];
      const p = RANGES[rg];
      const d = await getJSON(`/api/chart?symbol=${encodeURIComponent(ticker)}&interval=${p.interval}&range=${p.range}`);
      const res = d?.chart?.result?.[0];
      if (!res) return null;
      const ts = res.timestamp || [], cl = res.indicators?.quote?.[0]?.close || [];
      const out = { ts: [], prices: [], tz: res.meta?.exchangeTimezoneName || 'America/New_York',
        prevClose: res.meta?.regularMarketPreviousClose ?? res.meta?.chartPreviousClose,
        price: res.meta?.regularMarketPrice };
      ts.forEach((t, i) => { if (cl[i] != null) { out.ts.push(t); out.prices.push(cl[i]); } });
      return (cache[key] = out);
    }

    // Total value at each timestamp of the longest series (last known price per position)
    function buildSeries(rg) {
      const data = positions.map(p => ({ p, d: cache[p.ticker + ':' + rg] }));
      let ref = null;
      data.forEach(x => { if (x.d && x.d.prices.length >= 2 && (!ref || x.d.ts.length > ref.d.ts.length)) ref = x; });
      if (!ref) return null;
      const ts = ref.d.ts, vals = new Array(ts.length).fill(0);
      let prevTotal = 0;
      data.forEach(({ p, d }) => {
        const fallback = p.currentPrice || p.avgPrice || 0;
        prevTotal += ((d && d.prevClose) || p.prevClose || fallback) * p.shares;
        if (!d || !d.prices.length) { for (let i = 0; i < ts.length; i++) vals[i] += fallback * p.shares; return; }
        let j = 0;
        for (let i = 0; i < ts.length; i++) {
          while (j + 1 < d.ts.length && d.ts[j + 1] <= ts[i]) j++;
          vals[i] += (d.ts[j] <= ts[i] || j > 0 ? d.prices[j] : d.prices[0]) * p.shares;
        }
      });
      return { ts, vals, tz: ref.d.tz, ref: rg === '1D' ? prevTotal : vals[0] };
    }

    function setHeader(val, refVal) {
      $('hm-port-val').textContent = fmtMoney(val);
      const abs = val - refVal, pct = refVal ? abs / refVal * 100 : 0;
      const el = $('hm-port-delta');
      el.className = 'hm-port-delta ' + (abs >= 0 ? 'up' : 'dn');
      el.textContent = (abs >= 0 ? '▲ ' : '▼ ') + fmtMoney(abs) + ' (' + Math.abs(pct).toFixed(2) + '%)';
    }

    function fmtWhen(t, tz) {
      const d = new Date(t * 1000);
      const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: tz });
      if (range === '1Y' || range === 'ALL' || range === 'YTD' || range === '1M') return date;
      return date + '  ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
    }

    function draw(hi) {
      const { ctx, w, h } = prepCanvas(canvas);
      ctx.clearRect(0, 0, w, h);
      if (!series) return;
      const { vals, ref } = series;
      const lo = Math.min(...vals, ref), top = Math.max(...vals, ref), span = top - lo || 1;
      const PT = 28, PB = 8;
      const x = i => (i / (vals.length - 1)) * w;
      const y = v => PT + (1 - (v - lo) / span) * (h - PT - PB);
      const color = vals[vals.length - 1] >= ref ? GREEN : RED;
      // reference line
      ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(16,24,40,0.18)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y(ref)); ctx.lineTo(w, y(ref)); ctx.stroke(); ctx.setLineDash([]);
      // area
      ctx.beginPath();
      vals.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
      const g = ctx.createLinearGradient(0, PT, 0, h);
      g.addColorStop(0, color + 'cc'); g.addColorStop(0.6, color + '40'); g.addColorStop(1, color + '00');
      ctx.fillStyle = g; ctx.fill();
      if (hi != null) {
        const hx = x(hi), hy = y(vals[hi]);
        ctx.strokeStyle = 'rgba(16,24,40,0.55)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, 22); ctx.lineTo(hx, h); ctx.stroke();
        ctx.beginPath(); ctx.arc(hx, hy, 4, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }

    async function render() {
      const empty = !positions.length;
      $('hm-port-empty').hidden = !empty;
      $('hm-ranges').style.visibility = empty ? 'hidden' : '';
      if (empty) { series = null; draw(); setHeader(0, 0); return; }
      const cur = positions.reduce((s, p) => s + (p.currentPrice || p.avgPrice || 0) * p.shares, 0);
      if (!series) setHeader(cur, cur);
      const rg = range;
      await Promise.allSettled(positions.map(p => fetchChart(p.ticker, rg)));
      if (rg !== range) return;
      series = buildSeries(rg);
      if (series) setHeader(series.vals[series.vals.length - 1], series.ref);
      draw();
    }

    canvas.addEventListener('mousemove', e => {
      if (!series) return;
      const r = canvas.getBoundingClientRect();
      const i = Math.max(0, Math.min(series.vals.length - 1,
        Math.round((e.clientX - r.left) / r.width * (series.vals.length - 1))));
      draw(i);
      setHeader(series.vals[i], series.ref);
      hover.hidden = false;
      hover.textContent = fmtWhen(series.ts[i], series.tz);
      const px = (i / (series.vals.length - 1)) * r.width;
      hover.style.left = Math.max(70, Math.min(r.width - 70, px)) + 'px';
    });
    canvas.addEventListener('mouseleave', () => {
      hover.hidden = true;
      if (series) { draw(); setHeader(series.vals[series.vals.length - 1], series.ref); }
    });
    document.querySelectorAll('#hm-ranges .hm-range').forEach(b => b.addEventListener('click', () => {
      range = b.dataset.range;
      document.querySelectorAll('#hm-ranges .hm-range').forEach(x => x.classList.toggle('active', x === b));
      render();
    }));
    new ResizeObserver(() => draw()).observe(canvas.parentElement);

    // Holdings list: one row per ticker (lots merged), 1D sparkline vs previous close
    async function renderStocks() {
      const list = $('hm-stocks-list');
      const byTicker = {};
      positions.forEach(p => {
        const t = byTicker[p.ticker] || (byTicker[p.ticker] = { ticker: p.ticker, shares: 0 });
        t.shares += +p.shares || 0;
      });
      const rows = Object.values(byTicker);
      if (!rows.length) {
        list.innerHTML = '<div class="hm-stocks-empty">Track your holdings here. Add a stock to get started.</div>';
        return;
      }
      await Promise.allSettled(rows.map(r => fetchChart(r.ticker, '1D')));
      list.innerHTML = rows.map((r, i) => {
        const d = cache[r.ticker + ':1D'];
        const pct = d && d.prevClose && d.prices.length ? (d.prices[d.prices.length - 1] / d.prevClose - 1) * 100 : null;
        return `<div class="hm-stock-row" data-ticker="${esc(r.ticker)}">
          <div><div class="hm-stock-tk">${esc(r.ticker)}</div><span class="hm-stock-sh">${fmtShares(r.shares)} share${r.shares === 1 ? '' : 's'}</span></div>
          <canvas class="hm-stock-spark" data-i="${i}"></canvas>
          <div class="hm-stock-pct ${dirOf(pct)}">${fmtPct(pct)}</div></div>`;
      }).join('');
      list.querySelectorAll('canvas').forEach(c => {
        const d = cache[rows[+c.dataset.i].ticker + ':1D'];
        if (!d) return;
        const up = d.prices[d.prices.length - 1] >= (d.prevClose ?? d.prices[0]);
        drawSpark(c, d.prices, d.prevClose, up ? GREEN : RED);
      });
    }

    function refresh() {
      positions.forEach(p => { delete cache[p.ticker + ':1D']; });
      if (range === '1D') render();
      renderStocks();
    }
    render();
    renderStocks();
    setInterval(() => { if (!document.hidden && positions.length) refresh(); }, 60000);
    window.addEventListener('storage', e => {
      if (e.key !== 'keyn_portfolio') return;
      load(); Object.keys(cache).forEach(k => delete cache[k]); series = null;
      render(); renderStocks();
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Index strip with region picker
  // ══════════════════════════════════════════════════════════════════════════
  function initIndexes() {
    const track = $('hm-index-track'), picker = $('hm-region-picker'), flag = $('hm-flag-img');
    let regions = {}, active = 'us';

    function card(t, q) {
      q = q || {};
      const d = dirOf(q.changePct);
      const tri = d === 'up' ? '▲ ' : d === 'dn' ? '▼ ' : '';
      const chg = q.change == null ? '' : (q.change >= 0 ? '+' : '−') + fmtPrice(Math.abs(q.change));
      return `<div class="hm-idx" data-ticker="${esc(t.symbol)}" title="${esc(t.symbol)}">
        <span class="hm-idx-name">${esc(t.name)}</span>
        <span class="hm-idx-pct ${d}">${tri}${q.changePct == null ? '—' : fmtPct(q.changePct)}</span>
        <span class="hm-idx-chg">${chg}</span>
        <span class="hm-idx-price">${fmtPrice(q.price)}</span></div>`;
    }
    function build(tickers, quotes) {
      const set = tickers.map(t => card(t, quotes[t.symbol])).join('');
      track.innerHTML = set + set;   // doubled for a seamless loop
    }
    async function load(key) {
      const reg = regions[key];
      if (!reg) return;
      if (!track.children.length || track.dataset.region !== key) build(reg.tickers, {});
      track.dataset.region = key;
      try {
        build(reg.tickers, await getJSON('/api/quotes?symbols=' + encodeURIComponent(reg.tickers.map(t => t.symbol).join(','))));
      } catch (e) { console.warn('[home] index quotes:', e.message); }
    }
    function buildPicker() {
      picker.innerHTML = Object.entries(regions).filter(([k]) => k !== 'edit')
        .sort(([a], [b]) => (a === 'us' ? -1 : b === 'us' ? 1 : 0))
        .map(([k, r]) => `<button data-k="${esc(k)}" class="${k === active ? 'active' : ''}" title="${esc(r.label)}"><img src="${esc(r.flag)}" alt="${esc(r.label)}"></button>`).join('');
    }
    $('hm-flag').addEventListener('click', e => { e.stopPropagation(); picker.hidden = !picker.hidden; });
    picker.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      e.stopPropagation();
      active = b.dataset.k;
      flag.src = regions[active].flag; flag.alt = regions[active].label;
      picker.hidden = true;
      buildPicker();
      load(active);
    });
    document.addEventListener('click', () => { picker.hidden = true; });

    getJSON('/api/regions').then(d => {
      regions = d.regions || {};
      active = d.default && regions[d.default] ? d.default : 'us';
      if (regions[active]) { flag.src = regions[active].flag; flag.alt = regions[active].label; }
      buildPicker();
      every(60000, () => load(active));
    }).catch(e => console.warn('[home] regions:', e.message));
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Market map — squarified treemap, sectors → stocks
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

  function initMarketMap() {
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
      box.innerHTML = '<div class="hm-loading">Loading…</div>';
      load();
    });

    function legend() {
      const steps = [-3, -2, -1, 0, 1, 2, 3].map(v => v * scale / 3);
      $('hm-map-legend').innerHTML = steps
        .map(v => `<span style="background:${mapColor(v * 3 / scale)}">${v > 0 ? '+' : ''}${+v.toFixed(1)}%</span>`).join('');
    }

    function render() {
      if (!items.length) return;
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
            (showTk && t.w >= 84 && t.h >= 84 && window.KEYN && KEYN.logo ? KEYN.logo(it.s, 'hm-tile-logo', Math.round(Math.min(40, t.h * 0.22))) : '') +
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
        if (id === reqId && !items.length) box.innerHTML = '<div class="hm-empty">This map is unavailable right now.</div>';
      }
    }
    every(60000, load);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Market sentiment
  // ══════════════════════════════════════════════════════════════════════════
  const C5 = ['#d92d20', '#e46a12', '#8a8a94', '#6cbf4a', '#0a9f3c'];   // bad → good
  const C5R = C5.slice().reverse();                                       // good → bad
  // Gauges are ordered: market health, investor mood, economy & valuation.
  // tones: how each zone reads for the market (good / neutral / bad).
  const UP_GOOD = ['bad', 'bad', 'neutral', 'good', 'good'], UP_BAD = UP_GOOD.slice().reverse();
  const GAUGES = [
    { key: 'trend', name: 'S&P 500 trend', min: -15, max: 15, cuts: [-8, -2, 2, 8], colors: C5, tones: UP_GOOD,
      labels: ['Strong downtrend', 'Downtrend', 'At its average', 'Uptrend', 'Strong uptrend'], ends: ['Below 200-day', 'Above'],
      phrase: ['the S&P 500 is in a strong downtrend', 'the S&P 500 is in a downtrend', 'the S&P 500 is near its long-term average',
               'the S&P 500 is in an uptrend', 'the S&P 500 is in a strong uptrend'],
      fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) + '%',
      info: "How far the S&P 500 is above or below its 200-day moving average, the most widely used line between a bull and a bear trend." },
    { key: 'breadth', name: 'Market breadth', min: 0, max: 100, cuts: [20, 40, 60, 80], colors: C5, tones: UP_GOOD,
      labels: ['Very weak', 'Weak', 'Mixed', 'Healthy', 'Very strong'], ends: ['Narrow', 'Broad'],
      phrase: ['very few stocks are in uptrends', 'most stocks are in downtrends', 'participation is mixed',
               'most stocks are in uptrends', 'nearly every stock is in an uptrend'],
      fmt: v => Math.round(v) + '%', noSpark: true,
      info: 'Share of S&P 500 stocks trading above their own 200-day average. A rally carried by many stocks is healthier than one carried by a few giants.' },
    { key: 'fg', name: 'Fear & Greed', min: 0, max: 100, cuts: [25, 45, 55, 75], colors: C5, tones: ['bad', 'bad', 'neutral', 'good', 'good'],
      labels: ['Extreme fear', 'Fear', 'Neutral', 'Greed', 'Extreme greed'], ends: ['Fear', 'Greed'],
      phrase: ['investors are in extreme fear', 'investors are fearful', 'investor mood is neutral', 'investors are greedy', 'investors are extremely greedy'],
      fmt: v => Math.round(v),
      info: "CNN's Fear & Greed Index (0–100) blends seven signals: momentum, breadth, new highs vs lows, put/call ratio, junk-bond demand, volatility and safe-haven demand." },
    { key: 'vix', name: 'Volatility (VIX)', min: 10, max: 45, cuts: [13, 20, 28, 40], colors: C5R, tones: UP_BAD,
      labels: ['Very calm', 'Calm', 'Nervous', 'Fearful', 'Panic'], ends: ['Calm', 'Panic'],
      phrase: ['volatility is very low', 'volatility is normal', 'volatility is elevated', 'volatility is high', 'volatility is at panic levels'],
      fmt: v => v.toFixed(1),
      info: 'The VIX is the S&P 500 move options traders expect over the next 30 days (annualised %). Its long-run average is about 19; above 30 means real fear.' },
    { key: 'skew', name: 'Crash hedging (SKEW)', min: 100, max: 175, cuts: [125, 140, 155, 165], colors: C5R, tones: UP_BAD,
      labels: ['Low', 'Normal', 'Elevated', 'High', 'Extreme'], ends: ['Relaxed', 'Worried'],
      phrase: ['few are hedging against a crash', 'crash hedging is normal', 'crash hedging is elevated', 'crash hedging is high', 'crash hedging is extreme'],
      fmt: v => Math.round(v),
      info: 'The CBOE SKEW index measures how much investors pay for protection against a sudden large drop. It has run higher since the late 2010s, so 140–155 is common today.' },
    { key: 'hy', name: 'Credit spreads', min: 2, max: 10, cuts: [3, 4, 5.5, 8], colors: C5R, tones: UP_BAD,
      labels: ['Very calm', 'Calm', 'Normal', 'Stressed', 'Crisis'], ends: ['Calm', 'Stressed'],
      phrase: ['credit markets are very calm', 'credit markets are calm', 'credit markets are normal', 'credit markets are stressed', 'credit markets are in crisis'],
      fmt: v => v.toFixed(2) + '%',
      info: 'Extra yield investors demand to hold US junk bonds over Treasuries (ICE BofA High Yield spread, via FRED). Bond investors usually spot trouble first: spreads blow out above ~6% in downturns.' },
    { key: 'sahm', name: 'Recession signal (Sahm)', min: 0, max: 1.5, cuts: [0.2, 0.35, 0.5, 0.8], colors: C5R, tones: UP_BAD,
      labels: ['No signal', 'Low', 'Watch', 'Triggered', 'Recession'], ends: ['No signal', 'Recession'],
      phrase: ['the job market shows no recession signal', 'the job market shows a low recession risk', 'the job market is worth watching',
               'the Sahm recession rule has triggered', 'the job market signals a recession'],
      fmt: v => v.toFixed(2), sparkN: 36,
      info: "The Sahm rule (Fed, via FRED) compares unemployment's 3-month average with its 12-month low. A rise of 0.50 points has marked the start of every US recession since 1970." },
    { key: 'buffett', name: 'Buffett Indicator', min: 50, max: 250, cuts: [75, 100, 130, 170], colors: C5R, tones: UP_BAD,
      labels: ['Undervalued', 'Fair value', 'Pricey', 'Overvalued', 'Extreme'], ends: ['Cheap', 'Expensive'],
      phrase: ['stocks look cheap relative to the economy', 'stocks look fairly valued relative to the economy',
               'stocks look pricey relative to the economy', 'stocks look overvalued relative to the economy',
               'stocks look very expensive relative to the economy'],
      fmt: v => Math.round(v) + '%',
      info: 'Total US stock market value (Wilshire 5000) divided by GDP. A long-term valuation gauge: it says little about the next few months.' },
  ];
  const zoneOf = (g, v) => g.cuts.filter(c => v >= c).length;

  // Two headline dials. Each indicator is scored -1 (bearish) .. +1 (bullish)
  // from where it sits across its five zones; a dial is the average.
  const DIALS = [
    { key: 'short', name: 'Short term', sub: 'Investor mood and volatility', keys: ['fg', 'vix', 'skew', 'breadth'] },
    { key: 'long', name: 'Long term', sub: 'Trend, credit, jobs and valuation', keys: ['trend', 'hy', 'sahm', 'buffett'] },
  ];
  const DIAL_LABELS = ['Strong bearish', 'Bearish', 'Neutral', 'Bullish', 'Strong bullish'];
  const DIAL_COLORS = ['#d92d20', '#f0857a', '#b4b8c0', '#5cc480', '#0a9f3c'];
  const dialZone = s => s < -0.6 ? 0 : s < -0.2 ? 1 : s <= 0.2 ? 2 : s <= 0.6 ? 3 : 4;
  function scoreOf(g, v) {
    const e = [g.min, ...g.cuts, g.max], z = zoneOf(g, v);
    const pos = Math.max(0, Math.min(5, z + (v - e[z]) / ((e[z + 1] - e[z]) || 1)));
    const dir = g.tones[4] === 'good' ? 1 : -1;
    return dir * (pos - 2.5) / 2.5;
  }
  function dialSVG() {
    const cx = 120, cy = 112, r = 88, pt = (t, rr) => [cx - rr * Math.cos(t), cy - rr * Math.sin(t)];
    const gap = 0.025, seg = Math.PI / 5;
    let arcs = '', labels = '';
    DIAL_COLORS.forEach((c, i) => {
      const [x1, y1] = pt(i * seg + gap, r), [x2, y2] = pt((i + 1) * seg - gap, r);
      arcs += `<path class="hm-dial-seg" data-z="${i}" d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="${c}"/>`;
      const [lx, ly] = pt((i + 0.5) * seg, r + 18);
      const anchor = i < 2 ? 'end' : i > 2 ? 'start' : 'middle';
      labels += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" data-z="${i}">${DIAL_LABELS[i]}</text>`;
    });
    return `<svg class="hm-dial-svg" viewBox="-62 -6 364 126" aria-hidden="true">${arcs}${labels}
      <g class="hm-dial-needle" style="transform:rotate(0deg)"><path d="M${cx - 4} ${cy} L${cx} ${cy - r + 20} L${cx + 4} ${cy} Z"/><circle cx="${cx}" cy="${cy}" r="7"/></g></svg>`;
  }

  function initSentiment() {
    const grid = $('hm-sent-grid'), dials = $('hm-dials'), detail = $('hm-sent-detail');
    let open = null;
    dials.innerHTML = DIALS.map(d => `<button type="button" class="hm-dial na" id="d-${d.key}" data-dial="${d.key}" aria-expanded="false">
      <div class="hm-dial-head"><span class="hm-dial-name">${d.name}</span><span class="hm-dial-more">Details<svg viewBox="0 0 12 12" width="12" height="12"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span></div>
      <div class="hm-dial-sub">${d.sub}</div>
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
    grid.innerHTML = GAUGES.map(g => {
      const span = g.max - g.min, edges = [g.min, ...g.cuts, g.max];
      const segs = g.colors.map((c, i) => `<i style="flex:${(edges[i + 1] - edges[i]) / span};background:${c}"></i>`).join('');
      return `<div class="hm-gauge na" id="g-${g.key}">
        <div class="hm-gauge-top"><span class="hm-gauge-name">${g.name}</span><span class="hm-gauge-info" data-info="${esc(g.info)}">i</span></div>
        <div class="hm-gauge-val">—</div>
        <div class="hm-gauge-label">&nbsp;</div>
        <div class="hm-bar">${segs}<span class="hm-bar-marker" style="left:50%" hidden></span></div>
        <div class="hm-bar-ends"><span>${g.ends[0]}</span><span>${g.ends[1]}</span></div>
        ${g.noSpark ? '<div class="hm-gauge-stat"></div>' : '<canvas class="hm-gauge-spark"></canvas>'}
        <div class="hm-gauge-trend">&nbsp;</div></div>`;
    }).join('');
    grid.addEventListener('mousemove', e => {
      const i = e.target.closest('.hm-gauge-info');
      if (i) showTip(esc(i.dataset.info), e); else hideTip();
    });
    grid.addEventListener('mouseleave', hideTip);
    grid.addEventListener('click', e => {   // touch: tap the (i) to read it
      const i = e.target.closest('.hm-gauge-info');
      if (i) showTip(esc(i.dataset.info), e);
    });

    let data = null;
    function renderDials() {
      DIALS.forEach(d => {
        const el = $('d-' + d.key);
        const scores = d.keys.map(k => {
          const g = GAUGES.find(x => x.key === k), m = data[k];
          return m && m.value != null ? scoreOf(g, m.value) : null;
        }).filter(v => v != null);
        el.classList.toggle('open', open === d.key);
        el.setAttribute('aria-expanded', open === d.key);
        if (!scores.length) return;
        const avg = scores.reduce((a, b) => a + b, 0) / scores.length, z = dialZone(avg);
        el.classList.remove('na');
        el.querySelector('.hm-dial-needle').style.transform = `rotate(${(avg * 90).toFixed(1)}deg)`;
        el.querySelectorAll('.hm-dial-seg').forEach(p => p.classList.toggle('on', +p.dataset.z === z));
        el.querySelectorAll('text').forEach(t => t.classList.toggle('on', +t.dataset.z === z));
        const lab = el.querySelector('.hm-dial-label');
        lab.textContent = DIAL_LABELS[z]; lab.style.color = z === 2 ? 'var(--muted)' : DIAL_COLORS[z === 1 ? 0 : z === 3 ? 4 : z];
        const up = scores.filter(v => v > 0.2).length, dn = scores.filter(v => v < -0.2).length, mid = scores.length - up - dn;
        el.querySelector('.hm-dial-count').innerHTML =
          `<span class="up">${up} bullish</span><span>${mid} neutral</span><span class="dn">${dn} bearish</span>`;
      });
      detail.hidden = !open;
      dials.dataset.open = open || '';
      if (open) {
        const d = DIALS.find(x => x.key === open);
        $('hm-sent-why').textContent = `What drives the ${d.name.toLowerCase()} reading`;
      }
    }
    function render() {
      if (!data) return;
      renderDials();
      const want = open ? DIALS.find(x => x.key === open).keys : [];
      GAUGES.forEach(g => {
        const el = $('g-' + g.key), m = data[g.key];
        if (!m || m.value == null || !want.includes(g.key)) { el.hidden = true; return; }
        el.hidden = false;
        el.style.order = want.indexOf(g.key);
        const z = zoneOf(g, m.value), color = g.colors[z];
        el.classList.remove('na');
        const val = el.querySelector('.hm-gauge-val');
        val.textContent = g.fmt(m.value); val.style.color = color;
        const lab = el.querySelector('.hm-gauge-label');
        lab.textContent = g.labels[z]; lab.style.color = color;
        el.querySelectorAll('.hm-bar i').forEach((s, i) => s.classList.toggle('on', i === z));
        const mk = el.querySelector('.hm-bar-marker');
        mk.hidden = false;
        mk.style.left = (Math.max(0, Math.min(1, (m.value - g.min) / (g.max - g.min))) * 100) + '%';
        const trend = [];
        if (g.noSpark) {
          el.querySelector('.hm-gauge-stat').innerHTML = m.ma50 != null
            ? `Above 50-day average: <b>${Math.round(m.ma50)}%</b>` : '';
          if (m.count) trend.push(`Across ${m.count} S&P 500 stocks`);
        } else {
          drawSpark(el.querySelector('.hm-gauge-spark'), (m.series || []).slice(-(g.sparkN || 90)).map(p => p[1]), null, color);
          const ago = g.sparkN ? ['1 mo ago', '1 yr'] : ['1 wk ago', '1 mo', '1 yr'];
          const vals = g.sparkN ? [m.month, m.year] : [m.week, m.month, m.year];
          vals.forEach((v, i) => { if (v != null) trend.push(`${ago[i]} <b>${g.fmt(v)}</b>`); });
        }
        el.querySelector('.hm-gauge-trend').innerHTML = trend.map(t => `<span>${t}</span>`).join('') || '&nbsp;';
      });
    }
    every(300000, async () => {
      try { data = await getJSON('/api/sentiment'); render(); }
      catch (e) { if (!data) dials.innerHTML = '<div class="hm-empty">Sentiment data is unavailable right now.</div>'; }
    });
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
  function initNews() {
    const box = $('hm-news');
    every(600000, async () => {
      try {
        const d = await getJSON('/api/trending/news');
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
            <div class="hm-story-meta"><span>${esc(n.publisher || '')}</span>${n.time ? `<span>${timeAgo(n.time)}</span>` : ''}</div>
            ${chips ? `<div class="hm-chips">${chips}</div>` : ''}</div>${img}</a>`;
        }).join('');
      } catch (e) {
        if (!box.querySelector('.hm-story')) box.innerHTML = '<div class="hm-empty">Headlines are unavailable right now.</div>';
      }
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Trending stocks: way up, way down, most searched, IPOs
  // ══════════════════════════════════════════════════════════════════════════
  function initMovers() {
    const box = $('hm-cards');
    const sets = { gainers: [], losers: [], searched: [], ipos: [] };   // [{symbol, changePct?, note?}]
    let cards = {}, active = 'gainers';
    function render() {
      const list = sets[active].map(x => cards[x.symbol] && Object.assign({}, cards[x.symbol],
        x.name && cards[x.symbol].name === x.symbol ? { name: x.name } : {},
        x.changePct !== undefined ? { changePct: x.changePct } : {}, x.note ? { note: x.note } : {})).filter(Boolean);
      box.innerHTML = list.length ? list.map(KEYN.stockCard).join('') : '<div class="hm-empty">Nothing to show right now.</div>';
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
    async function refresh(withIpos) {
      const jobs = [screener('day_gainers'), screener('day_losers'),
        getJSON('/api/trending/tickers').then(d => (d.tickers || []).slice(0, 8).map(t => ({ symbol: t.symbol, name: t.name })))];
      if (withIpos) jobs.push(getJSON('/api/trending/ipos').then(d => (d.ipos || []).slice(0, 8).map(i => ({
        symbol: i.symbol, name: i.name, changePct: i.sinceIpo,
        note: `Since IPO at $${fmtPrice(i.ipoPrice)}${i.date ? ' on ' + new Date(i.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}`,
      }))));
      const res = await Promise.allSettled(jobs);
      ['gainers', 'losers', 'searched', 'ipos'].forEach((k, i) => { if (res[i] && res[i].status === 'fulfilled') sets[k] = res[i].value; });
      try {
        cards = await KEYN.loadCards(Object.values(sets).flat().map(x => x.symbol));
      } catch (e) {
        if (!Object.keys(cards).length) { box.innerHTML = '<div class="hm-empty">Trending stocks are unavailable right now.</div>'; return; }
      }
      render();
    }
    let n = 0;
    every(120000, () => refresh(n++ % 8 === 0));   // IPO list every ~16 minutes
  }

  // ── Boot ──────────────────────────────────────────────────────────────────
  if (signedIn) initPortfolio();
  initIndexes();
  initMarketMap();
  initSentiment();
  initNews();
  initMovers();
})();
