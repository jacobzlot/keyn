// KEYN Top Rated index page: level, chart against the S&P 500, range stats, holdings.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pct = (v, d = 2) => v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%';
  const dir = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
  const money = v => v == null ? '–' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const D = s => new Date(s + 'T12:00:00');
  const fmtDay = (s, o) => D(s).toLocaleDateString('en-US', o || { month: 'short', day: 'numeric', year: 'numeric' });
  const LABEL = s => s >= 9 ? 'Strong Buy' : s === 8 ? 'Buy' : s >= 4 ? 'Hold' : s === 3 ? 'Sell' : 'Strong Sell';
  const CLS = s => s <= 2 ? 'ss' : s === 3 ? 's' : s <= 7 ? 'h' : s === 8 ? 'b' : 'sb';

  let data = null, live = null, range = '1Y', showAll = false;
  try { range = localStorage.getItem('ki-range') || range; } catch (e) {}

  // series with today's live point appended when the market has moved since the last close
  function series() {
    const d = data.dates.slice(), k = data.index.slice(), s = data.spy.slice();
    if (live && live.chg != null && live.day > d[d.length - 1]) {
      d.push(live.day);
      k.push(k[k.length - 1] * (1 + live.chg / 100));
      s.push(s[s.length - 1] * (1 + live.spy_chg / 100));
    }
    return { d, k, s };
  }

  function startIdx(d, r) {
    const last = D(d[d.length - 1]);
    let cut;
    if (r === 'ALL') return 0;
    if (r === 'YTD') cut = new Date(last.getFullYear(), 0, 1);
    else {
      cut = new Date(last);
      const n = parseInt(r, 10);
      if (r.endsWith('M')) cut.setMonth(cut.getMonth() - n); else cut.setFullYear(cut.getFullYear() - n);
    }
    // base on the last close before the cut, so the first move counts
    let i = d.findIndex(x => D(x) >= cut);
    return i <= 0 ? 0 : i - 1;
  }

  function renderQuote() {
    const { d, k } = series(), n = k.length;
    $('ki-level').textContent = k[n - 1].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const chg = (k[n - 1] / k[n - 2] - 1) * 100;
    const isLive = live && live.chg != null && live.day === d[n - 1] && live.state === 'REGULAR';
    $('ki-day').innerHTML = `<b class="${dir(chg)}">${pct(chg)}</b><span>${isLive ? 'Today' : fmtDay(d[n - 1], { month: 'short', day: 'numeric' })}</span>`;
  }

  function niceStep(span, n) {
    const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }

  function renderChart() {
    const box = $('ki-chart'), { d: D0, k: K0, s: S0 } = series();
    const i0 = startIdx(D0, range);
    const d = D0.slice(i0), kp = K0.slice(i0).map(v => (v / K0[i0] - 1) * 100), sp = S0.slice(i0).map(v => (v / S0[i0] - 1) * 100);
    const W = box.clientWidth, H = innerWidth < 760 ? 260 : 380, padR = innerWidth < 760 ? 52 : 64, padT = 16, padB = 28;
    const pw = W - padR, ph = H - padT - padB, n = d.length;
    let lo = Math.min(0, ...kp, ...sp), hi = Math.max(0, ...kp, ...sp);
    const step = niceStep(hi - lo || 1, 4);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const x = i => n < 2 ? 0 : i / (n - 1) * pw, y = v => padT + (hi - v) / (hi - lo) * ph;
    const path = a => a.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1)).join('');

    let grid = '';
    for (let v = lo; v <= hi + 1e-9; v += step) {
      grid += `<line x1="0" x2="${pw}" y1="${y(v)}" y2="${y(v)}" class="${Math.abs(v) < 1e-9 ? 'z' : ''}"/>` +
        `<text x="${W - 4}" y="${y(v) + 4}" text-anchor="end">${(v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(+v.toFixed(6)).toLocaleString('en-US', { maximumFractionDigits: 1 })}%</text>`;
    }
    // x labels: about five, by month or year
    const span = (D(d[n - 1]) - D(d[0])) / 864e5, ticks = [];
    const yearly = span > 900, key = s => yearly ? s.slice(0, 4) : s.slice(0, 7);
    for (let i = 1; i < n; i++) if (key(d[i]) !== key(d[i - 1])) ticks.push(i);
    const every = Math.max(1, Math.ceil(ticks.length / (innerWidth < 760 ? 3 : 6)));
    const xl = ticks.filter((_, j) => j % every === 0).filter(i => x(i) > 24 && x(i) < pw - 24).map(i =>
      `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${yearly ? d[i].slice(0, 4) : fmtDay(d[i], { month: 'short' }) + (d[i].slice(5, 7) === '01' ? ' ' + d[i].slice(0, 4) : '')}</text>`).join('');

    // backtest / live boundary
    const li = d.indexOf(data.live_from);
    const liveMark = li > 0 ? `<line class="ki-lv" x1="${x(li)}" x2="${x(li)}" y1="${padT}" y2="${padT + ph}"/>
      ${x(li) > 70 ? `<text class="ki-lv-t" x="${x(li) - 8}" y="${padT + 14}" text-anchor="end">Backtest</text>` : ''}
      ${pw - x(li) > 40 ? `<text class="ki-lv-t" x="${x(li) + 8}" y="${padT + 14}">Live</text>` : ''}` : '';

    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="KEYN Top Rated against the S&P 500">
      <g class="ki-grid">${grid}${xl}</g>${liveMark}
      <path class="ki-ln s" d="${path(sp)}"/><path class="ki-ln k" d="${path(kp)}"/>
      <g class="ki-hv" style="display:none"><line y1="${padT}" y2="${padT + ph}"/><circle class="s" r="4"/><circle class="k" r="4"/></g>
      <rect class="ki-hit" x="0" y="0" width="${pw}" height="${H}"/>
    </svg><div class="ki-tip" hidden></div>`;

    const svg = box.querySelector('svg'), hv = svg.querySelector('.ki-hv'), tip = box.querySelector('.ki-tip');
    const ln = hv.querySelector('line'), ck = hv.querySelector('circle.k'), cs = hv.querySelector('circle.s');
    function show(i) {
      if (i == null) { hv.style.display = 'none'; tip.hidden = true; renderStats(); return; }
      hv.style.display = '';
      ln.setAttribute('x1', x(i)); ln.setAttribute('x2', x(i));
      ck.setAttribute('cx', x(i)); ck.setAttribute('cy', y(kp[i]));
      cs.setAttribute('cx', x(i)); cs.setAttribute('cy', y(sp[i]));
      tip.hidden = false;
      tip.innerHTML = `<div class="ki-tip-d">${fmtDay(d[i])}</div>
        <div><i class="ki-sw k"></i>KEYN Top Rated<b class="${dir(kp[i])}">${pct(kp[i])}</b></div>
        <div><i class="ki-sw s"></i>S&amp;P 500<b class="${dir(sp[i])}">${pct(sp[i])}</b></div>`;
      const tw = tip.offsetWidth, left = x(i) + 16 + tw > pw ? x(i) - 16 - tw : x(i) + 16;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = Math.max(0, Math.min(y(Math.max(kp[i], sp[i])) - 20, H - tip.offsetHeight - padB)) + 'px';
    }
    function at(ev) {
      const r = svg.getBoundingClientRect(), cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      return Math.max(0, Math.min(n - 1, Math.round(cx / pw * (n - 1))));
    }
    const hit = svg.querySelector('.ki-hit');
    hit.addEventListener('mousemove', e => show(at(e)));
    hit.addEventListener('mouseleave', () => show(null));
    hit.addEventListener('touchstart', e => show(at(e)), { passive: true });
    hit.addEventListener('touchmove', e => show(at(e)), { passive: true });
    hit.addEventListener('touchend', () => show(null));
  }

  function renderStats() {
    const { d, k, s } = series(), i0 = startIdx(d, range), n = k.length;
    const kr = (k[n - 1] / k[i0] - 1) * 100, sr = (s[n - 1] / s[i0] - 1) * 100;
    const yrs = (D(d[n - 1]) - D(d[i0])) / 864e5 / 365.25;
    let peak = k[i0], dd = 0;
    for (let i = i0; i < n; i++) { peak = Math.max(peak, k[i]); dd = Math.min(dd, k[i] / peak - 1); }
    const tiles = [
      ['KEYN Top Rated', pct(kr), dir(kr)],
      ['S&P 500', pct(sr), dir(sr)],
      ['Difference', pct(kr - sr), dir(kr - sr)],
      yrs >= 1.5 ? ['Per year', pct((Math.pow(k[n - 1] / k[i0], 1 / yrs) - 1) * 100, 1), ''] : null,
      ['Max drawdown', pct(dd * 100, 1), ''],
    ].filter(Boolean);
    $('ki-stats').innerHTML = tiles.map(([l, v, c]) => `<div><span>${esc(l)}</span><b class="${c}">${v}</b></div>`).join('');
  }

  function renderHoldings() {
    const h = data.holdings, q = live && live.quotes || {};
    const rows = showAll ? h : h.slice(0, 25), maxW = h.length ? h[0].w : 1;
    $('ki-h-meta').textContent = `${h.length} stocks, rebalanced ${fmtDay(data.formed, { month: 'short', day: 'numeric' })}`;
    $('ki-tbl').innerHTML = `<thead><tr><th class="n">#</th><th>Stock</th><th>Score</th><th class="w">Weight</th><th class="r p">Price</th><th class="r">Today</th></tr></thead><tbody>` +
      rows.map((r, i) => {
        const lq = q[r.symbol] || {}, price = lq.price != null ? lq.price : r.price, chg = lq.chg != null ? lq.chg : r.chg;
        return `<tr data-sym="${esc(r.symbol)}">
          <td class="n">${i + 1}</td>
          <td><a class="ki-stk" href="stock.html?s=${encodeURIComponent(r.symbol)}">${KEYN.logo(r.symbol, 'ki-logo', 28)}<span><b>${esc(r.symbol)}</b><em>${esc((r.name || '').split(' - ')[0])}</em></span></a></td>
          <td>${r.score != null ? `<span class="ki-sc ${CLS(r.score)}">${r.score}<span>${LABEL(r.score)}</span></span>` : '–'}</td>
          <td class="w"><div class="ki-wc"><div class="ki-wb"><i style="width:${(r.w / maxW * 100).toFixed(1)}%"></i></div><span>${(r.w * 100).toFixed(2)}%</span></div></td>
          <td class="r p">${money(price)}</td>
          <td class="r ${dir(chg)}">${pct(chg)}</td></tr>`;
      }).join('') + '</tbody>';
    const more = $('ki-more');
    more.hidden = h.length <= 25;
    more.textContent = showAll ? 'Show top 25' : `Show all ${h.length}`;
  }

  function renderAll() {
    renderQuote();
    document.querySelectorAll('#ki-ranges button').forEach(b => b.classList.toggle('active', b.dataset.r === range));
    renderChart();
    renderStats();
    renderHoldings();
    $('ki-hist').textContent = `Live since ${fmtDay(data.live_from)}. Before that, returns are a backtest using the ratings available at each month end. It covers stocks still listed today and excludes costs.`;
  }

  $('ki-ranges').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !data) return;
    range = b.dataset.r;
    try { localStorage.setItem('ki-range', range); } catch (err) {}
    renderAll();
  });
  $('ki-more').addEventListener('click', () => { showAll = !showAll; renderHoldings(); });
  $('ki-tbl').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-sym]');
    if (tr && !e.target.closest('a')) location.href = 'stock.html?s=' + encodeURIComponent(tr.dataset.sym);
  });
  let rt;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => data && renderChart(), 120); });

  function poll() {
    fetch('/api/index/keyn/live').then(r => r.ok ? r.json() : null).then(l => {
      if (!l || l.chg == null) return;
      live = l;
      renderAll();
      if (l.state === 'REGULAR') setTimeout(poll, 60000);
    }).catch(() => {});
  }

  fetch('/api/index/keyn').then(r => r.json()).then(d => {
    data = d;
    renderAll();
    poll();
  }).catch(() => { $('ki-chart').innerHTML = '<p class="ki-err">The index is unavailable right now.</p>'; });
})();
