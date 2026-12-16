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

  let data = null, live = null, intra = null, range = null, showAll = false;
  try { range = localStorage.getItem('ki-range'); } catch (e) {}
  const etTime = t => new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET';

  // the latest session's minute points from the previous close (0%), with the live quote appended when newer
  function intraday() {
    if (!intra || !intra.day || !intra.points.length) return null;
    const p = [[intra.open, 0, 0], ...intra.points.filter(x => x[0] > intra.open)];
    if (live && live.chg != null && live.day === intra.day && live.t > p[p.length - 1][0] && live.t <= intra.close)
      p.push([live.t, live.chg, live.spy_chg]);
    return p;
  }

  // series with today's live point appended when the market has moved since the last close
  function series() {
    const d = data.dates.slice(), k = data.index.slice(), s = data.spy.slice();
    // today from the live quote, else from the latest intraday sample
    const p = intra && intra.day > d[d.length - 1] && intra.points.length ? intra.points[intra.points.length - 1] : null;
    const now = live && live.chg != null && live.day > d[d.length - 1] ? [live.day, live.chg, live.spy_chg]
      : p ? [intra.day, p[1], p[2]] : null;
    if (now) {
      d.push(now[0]);
      k.push(k[k.length - 1] * (1 + now[1] / 100));
      s.push(s[s.length - 1] * (1 + now[2] / 100));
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
    if (range === '1D') return renderIntraday();
    const { d: D0, k: K0, s: S0 } = series();
    const i0 = startIdx(D0, range);
    const d = D0.slice(i0), kp = K0.slice(i0).map(v => (v / K0[i0] - 1) * 100), sp = S0.slice(i0).map(v => (v / S0[i0] - 1) * 100);
    const n = d.length;
    draw({
      n, kp, sp, frac: i => n < 2 ? 0 : i / (n - 1), tip: i => fmtDay(d[i]),
      nearest: f => Math.round(f * (n - 1)),
      xl: (x, pw) => {
        // about five labels, by month or year
        const span = (D(d[n - 1]) - D(d[0])) / 864e5, ticks = [];
        const yearly = span > 900, key = s => yearly ? s.slice(0, 4) : s.slice(0, 7);
        for (let i = 1; i < n; i++) if (key(d[i]) !== key(d[i - 1])) ticks.push(i);
        const every = Math.max(1, Math.ceil(ticks.length / (innerWidth < 760 ? 3 : 6)));
        return ticks.filter((_, j) => j % every === 0).map(i => [x(i),
          yearly ? d[i].slice(0, 4) : fmtDay(d[i], { month: 'short' }) + (d[i].slice(5, 7) === '01' ? ' ' + d[i].slice(0, 4) : '')]);
      },
      mark: d.indexOf(data.live_from),
    });
  }

  function renderIntraday() {
    const p = intraday();
    if (!p || p.length < 2) {
      $('ki-chart').innerHTML = '<p class="ki-err">The intraday chart fills in from the next trading session.</p>';
      return;
    }
    const { open, close } = intra, n = p.length, frac = i => (p[i][0] - open) / (close - open);
    draw({
      n, kp: p.map(x => x[1]), sp: p.map(x => x[2]), frac, tip: i => i ? etTime(p[i][0]) : 'Previous close',
      nearest: f => {
        const t = open + f * (close - open);
        let b = 0;
        for (let i = 1; i < n; i++) if (Math.abs(p[i][0] - t) < Math.abs(p[b][0] - t)) b = i;
        return b;
      },
      xl: (x, pw) => [10, 12, 14, 16].map(h => [(h - 9.5) / 6.5 * pw, h === 12 ? '12 PM' : (h % 12) + (h < 12 ? ' AM' : ' PM')]),
      mark: -1,
    });
  }

  // one chart for any range: % change lines for the index and the S&P 500, axis labels, hover
  function draw(o) {
    const box = $('ki-chart'), { n, kp, sp } = o;
    const W = box.clientWidth, H = innerWidth < 760 ? 260 : 380, padR = innerWidth < 760 ? 52 : 64, padT = 16, padB = 28;
    const pw = W - padR, ph = H - padT - padB;
    let lo = Math.min(0, ...kp, ...sp), hi = Math.max(0, ...kp, ...sp);
    const step = niceStep(hi - lo || 1, 4);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const x = i => o.frac(i) * pw, y = v => padT + (hi - v) / (hi - lo) * ph;
    const path = a => a.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1)).join('');
    const dp = step < 0.5 ? 2 : 1;

    let grid = '';
    for (let v = lo; v <= hi + 1e-9; v += step) {
      grid += `<line x1="0" x2="${pw}" y1="${y(v)}" y2="${y(v)}" class="${Math.abs(v) < 1e-9 ? 'z' : ''}"/>` +
        `<text x="${W - 4}" y="${y(v) + 4}" text-anchor="end">${(v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(+v.toFixed(6)).toLocaleString('en-US', { maximumFractionDigits: dp })}%</text>`;
    }
    const xl = o.xl(x, pw).filter(([px]) => px > 24 && px < pw - 16)
      .map(([px, t]) => `<text x="${px}" y="${H - 6}" text-anchor="middle">${t}</text>`).join('');

    // backtest / live boundary
    const li = o.mark;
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
      tip.innerHTML = `<div class="ki-tip-d">${o.tip(i)}</div>
        <div><i class="ki-sw k"></i>KEYN Top Rated<b class="${dir(kp[i])}">${pct(kp[i])}</b></div>
        <div><i class="ki-sw s"></i>S&amp;P 500<b class="${dir(sp[i])}">${pct(sp[i])}</b></div>`;
      const tw = tip.offsetWidth, left = x(i) + 16 + tw > pw ? x(i) - 16 - tw : x(i) + 16;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = Math.max(0, Math.min(y(Math.max(kp[i], sp[i])) - 20, H - tip.offsetHeight - padB)) + 'px';
    }
    function at(ev) {
      const r = svg.getBoundingClientRect(), cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      return Math.max(0, Math.min(n - 1, o.nearest(Math.max(0, Math.min(1, cx / pw)))));
    }
    const hit = svg.querySelector('.ki-hit');
    hit.addEventListener('mousemove', e => show(at(e)));
    hit.addEventListener('mouseleave', () => show(null));
    hit.addEventListener('touchstart', e => show(at(e)), { passive: true });
    hit.addEventListener('touchmove', e => show(at(e)), { passive: true });
    hit.addEventListener('touchend', () => show(null));
  }

  function renderStats() {
    if (range === '1D') {
      const p = intraday(), last = p && p[p.length - 1];
      const tiles = last ? [['KEYN Top Rated', pct(last[1]), dir(last[1])], ['S&P 500', pct(last[2]), dir(last[2])],
        ['Difference', pct(last[1] - last[2]), dir(last[1] - last[2])],
        [last[0] >= intra.close ? 'Closed' : 'As of', last[0] >= intra.close ? fmtDay(intra.day, { month: 'short', day: 'numeric' }) : etTime(last[0]), '']] : [];
      $('ki-stats').innerHTML = tiles.map(([l, v, c]) => `<div><span>${esc(l)}</span><b class="${c}">${v}</b></div>`).join('');
      return;
    }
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

  const getJSON = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  function poll() {
    Promise.all([getJSON('/api/index/keyn/live'), getJSON('/api/index/keyn/intraday')]).then(([l, it]) => {
      if (it) intra = it;
      if (l && l.chg != null) live = l;
      renderAll();
      if (live && live.state === 'REGULAR') setTimeout(poll, 60000);
    });
  }

  Promise.all([getJSON('/api/index/keyn'), getJSON('/api/index/keyn/intraday')]).then(([d, it]) => {
    if (!d) throw new Error('no index');
    data = d;
    intra = it;
    if (!range) range = it && it.points && it.points.length > 1 ? '1D' : '1Y';
    renderAll();
    poll();
  }).catch(() => { $('ki-chart').innerHTML = '<p class="ki-err">The index is unavailable right now.</p>'; });
})();
