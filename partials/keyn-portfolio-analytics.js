/**
 * Portfolio analytics – keyn-portfolio-analytics.js (portfolio.html, after keyn-portfolio.js)
 * Styles: css/portfolio-analytics.css. Needs keyn-account.js and keyn-lock.js.
 *
 * The "Analytics" section under the holdings: sector exposure, return against the S&P 500,
 * dividends and risk. Everything is computed on the server (POST /api/portfolio/analytics,
 * plan feature "portfolio_analytics") from the holdings in localStorage (keyn_portfolio,
 * keyn_cash and cash in linked brokerages). Visitors without the feature get the locked card
 * over a blurred sample made up here; the server never sends them real numbers.
 *
 * Re-runs when the holdings or cash change (this page, another tab or an account sync) and on
 * sign-in or sign-out.
 */
(function () {
  'use strict';

  const root = document.getElementById('pa'), out = document.getElementById('pa-body');
  if (!root || !out) return;
  const A = window.KEYNAccount, L = window.KeynLock;
  const FEATURE = 'portfolio_analytics';
  const WINDOWS = { '1M': '1M', '3M': '3M', YTD: 'YTD', '1Y': '1Y', ALL: 'Since first buy' };
  const GREEN = '#0a9f3c', RED = '#d92d20', GREY = 'rgba(134,134,139,0.75)';
  const SHOW_SECTORS = 8;

  // ── Formatting ───────────────────────────────────────────────────────────
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DASH = '\u2013';
  const ok = v => v != null && isFinite(v);
  const pct = (v, dp = 2, signed = true) => ok(v) ? (signed && v > 0 ? '+' : '') + (v * 100).toFixed(dp) + '%' : DASH;
  const num = (v, dp = 2) => ok(v) ? v.toFixed(dp) : DASH;
  const money = (v, dp = 2) => ok(v) ? (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : DASH;
  const tone = v => ok(v) ? (v >= 0 ? 'up' : 'dn') : '';
  const day = iso => new Date(iso + 'T12:00:00');
  const date = (iso, year = true) => iso ? day(iso).toLocaleDateString('en-US', year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }) : DASH;

  // ── Definitions (one short tooltip each) ─────────────────────────────────
  const TIP = {
    ret: 'Time-weighted return of your holdings from their buy dates, dividends reinvested, against SPY over the same days. A holding counts from the close on its buy date; one without a date counts for the whole period.',
    sec: 'Share of your invested money in each sector. Funds are split by their own sector weights. The grey mark is the S&P 500. Tap a sector for its industries.',
    risk: 'Your current holdings over the past year, as if you had held them all year, from daily returns against the S&P 500 (SPY).',
    beta: 'How much your holdings move with the S&P 500. 1.0 moves in step, 1.2 moves about 20% more, 0.8 about 20% less.',
    vol: 'How much daily returns swing, scaled to a year (standard deviation of daily returns times the square root of 252).',
    mdd: 'The biggest fall from a high to a later low over the past year.',
    sharpe: 'Return per unit of volatility after the risk-free rate. Higher is better; above 1 is strong.',
    corr: 'How closely your daily returns track the S&P 500, from -1 to 1. Near 1 means they rise and fall together.',
    ret1y: 'What your current holdings returned over the past year if held all year, dividends included.',
    top: 'Your largest holding as a share of your invested money. Cash is left out.',
    top5: 'Your five largest holdings together, as a share of your invested money.',
    eff: 'How many equal-sized holdings your mix acts like: 1 divided by the sum of squared weights. The lower it is, the more concentrated you are.',
    ttm: 'Dividends your shares earned over the past 12 months, counting only ex-dividend dates after you bought.',
    fwd: 'Expected dividends over the next 12 months at the current rate. Funds use their last 12 months of payouts.',
    yoc: 'Next 12 months of dividends divided by what you paid. Holdings without a cost are left out.',
    cy: 'Next 12 months of dividends divided by what your holdings are worth today.',
    exd: 'Own shares before the ex-dividend date to get the next payment. Est. means the date is projected from past payments.',
  };
  const tipBtn = (key, label, extra = '') => `<button type="button" class="pa-i" data-tip="${esc(TIP[key] + extra)}" aria-label="About ${esc(label)}">i</button>`;
  const rfText = r => {
    const rf = r && r.riskFree;
    if (!rf) return '';
    return rf.source === 'bills'
      ? ` Risk-free rate: ${pct(rf.rate, 1, false)}, the average 3-month Treasury bill yield over the past year.`
      : ` Risk-free rate: an assumed ${pct(rf.rate, 1, false)} a year.`;
  };

  // ── Holdings from this device ────────────────────────────────────────────
  function holdings() {
    let list = [], cash = 0;
    try { list = JSON.parse(localStorage.getItem('keyn_portfolio') || '[]'); } catch (e) { list = []; }
    try { cash = parseFloat(localStorage.getItem('keyn_cash') || '0') || 0; } catch (e) { cash = 0; }
    cash += (window.KEYNBrokers && window.KEYNBrokers.linkedCash) || 0;
    list = (Array.isArray(list) ? list : []).filter(p => p && p.ticker && p.shares > 0).map(p => ({
      symbol: String(p.ticker).toUpperCase(), shares: +p.shares,
      avgCost: p.costUnknown || !(p.avgPrice > 0) ? null : +p.avgPrice,
      buyDate: p.purchaseDate || null, source: p.source === 'broker' ? 'broker' : 'manual',
    }));
    return { holdings: list, cash: Math.max(0, cash) };
  }
  const signature = h => JSON.stringify([h.holdings.map(x => [x.symbol, x.shares, x.avgCost, x.buyDate]), Math.round(h.cash * 100)]);

  // ── States ───────────────────────────────────────────────────────────────
  let chart = null, data = null, win = null, lastSig = null, lastLocked = null, seq = 0;
  const sub = document.getElementById('pa-sub'), asof = document.getElementById('pa-asof');

  function setHead(text, when) {
    if (sub) sub.textContent = text;
    if (asof) asof.textContent = when ? 'Prices as of ' + date(when) : '';
  }

  function clearChart() { if (chart) { chart.destroy(); chart = null; } }

  function renderEmpty() {
    clearChart();
    setHead('Sector exposure, return against the S&P 500, dividends and risk.');
    out.innerHTML = `<div class="pa-card pa-state">
        <div class="pa-state-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 19V5M4 19h16M8 15l3.5-4 3 2.5L20 7"/></svg></div>
        <h3>Your analytics start with your first holding</h3>
        <p>Add a stock or fund and see your sector mix, how you're doing against the S&amp;P 500, your dividend income and how much risk you carry.</p>
        <button type="button" class="pa-btn pa-btn-pri" data-pa="add">Add a holding</button>
      </div>`;
  }

  function renderLoading() {
    clearChart();
    const bar = w => `<span class="ksk ksk-b" style="width:${w};height:12px"></span>`;
    const card = (cls, h) => `<div class="pa-card ${cls} pa-skel" aria-hidden="true">${bar('34%')}<div style="height:14px"></div>${bar('52%')}<div class="pa-skel-box" style="height:${h}px"></div></div>`;
    out.innerHTML = `<div class="pa-grid" aria-busy="true">${card('pa-wide', 220)}${card('', 260)}${card('', 260)}${card('pa-wide', 140)}</div>
      <p class="pa-sr">Loading analytics</p>`;
  }

  function renderError(msg) {
    clearChart();
    out.innerHTML = `<div class="pa-card pa-state">
        <h3>Analytics couldn't load</h3><p>${esc(msg || 'Something went wrong on our side. Try again in a moment.')}</p>
        <button type="button" class="pa-btn" data-pa="retry">Try again</button></div>`;
  }

  function renderLocked() {
    clearChart();
    setHead('Sector exposure, return against the S&P 500, dividends and risk.');
    out.innerHTML = `<div class="pa-locked">
        <div class="pa-sample" aria-hidden="true" inert>${cards(SAMPLE, true)}</div>
        <div class="pa-lock">${L ? L.html({ feature: FEATURE, preview: true }) : ''}</div>
      </div>`;
    const host = out.querySelector('.pa-sample .pa-chart');
    if (host) staticChart(host, SAMPLE);
  }

  function renderData(d) {
    data = d;
    setHead('How your holdings compare with the S&P 500.', d.asOf);
    const avail = d.returns.windows.filter(w => w.portfolio != null);
    if (!win || !avail.some(w => w.key === win)) win = (avail.find(w => w.key === '1Y') || avail.find(w => w.key === 'ALL') || avail[avail.length - 1] || {}).key || null;
    clearChart();
    out.innerHTML = cards(d, false);
    const host = out.querySelector('.pa-chart');
    if (host && win) {
      chart = lineChart(host, i => headline(i));
      showWindow(win);
    }
  }

  // ── Cards ────────────────────────────────────────────────────────────────
  function cards(d, sample) {
    return `<div class="pa-grid">${returnsCard(d, sample)}${sectorsCard(d)}${riskCard(d)}${dividendsCard(d)}</div>${notes(d, sample)}`;
  }

  function returnsCard(d, sample) {
    const ws = d.returns.windows;
    const tabs = Object.keys(WINDOWS).map(k => {
      const w = ws.find(x => x.key === k);
      if (!w) return '';
      const off = w.portfolio == null;
      return `<button type="button" role="tab" class="pa-tab${k === win && !sample ? ' on' : ''}" data-w="${k}" aria-selected="${k === win}"${off ? ' disabled title="Your holdings don\'t go back that far"' : ''}>${WINDOWS[k]}</button>`;
    }).join('');
    const rowsHtml = ws.map(w => {
      const diff = w.portfolio != null && w.spy != null ? w.portfolio - w.spy : null;
      return `<tr><th scope="row">${WINDOWS[w.key]}</th><td class="${tone(w.portfolio)}">${pct(w.portfolio)}</td><td>${pct(w.spy)}</td>
        <td class="${tone(diff)}">${diff == null ? DASH : (diff >= 0 ? '+' : '') + (diff * 100).toFixed(2) + ' pts'}</td></tr>`;
    }).join('');
    return `<section class="pa-card pa-wide pa-ret" aria-label="Return vs the S&amp;P 500">
      <div class="pa-card-hd">
        <h3 class="pa-lbl">Return vs S&amp;P 500 ${tipBtn('ret', 'return vs the S&P 500')}</h3>
        <div class="pa-tabs" role="tablist" aria-label="Period">${tabs}</div>
      </div>
      <div class="pa-ret-head">
        <div class="pa-big"><span class="pa-big-lbl"><i class="pa-key you"></i>You</span><span class="pa-big-v" data-h="you">${DASH}</span></div>
        <div class="pa-big"><span class="pa-big-lbl"><i class="pa-key spx"></i>S&amp;P 500</span><span class="pa-big-v pa-muted" data-h="spy">${DASH}</span></div>
        <div class="pa-diff" data-h="diff"></div>
      </div>
      <div class="pa-chart" role="img" aria-label="Your return and the S&amp;P 500's over the chosen period"></div>
      <table class="pa-table pa-wtable"><thead><tr><th scope="col">Period</th><th scope="col">You</th><th scope="col">S&amp;P 500</th><th scope="col">Difference</th></tr></thead>
        <tbody>${rowsHtml}</tbody></table>
    </section>`;
  }

  function sectorsCard(d) {
    const items = d.sectors.items || [];
    const hasBench = items.some(x => x.bench != null);
    const top = Math.max(0.01, ...items.map(x => Math.max(x.weight || 0, x.bench || 0)));
    const scale = v => Math.min(100, (v || 0) / top * 100).toFixed(2) + '%';
    const rowsHtml = items.map((x, i) => {
      const inds = x.industries || [];
      const title = inds.map(n => `${n.name} ${pct(n.weight, 1, false)}`).join(', ');
      const more = inds.length ? `<div class="pa-sec-more" id="pa-sec-${i}" hidden>${inds.map(n => `
          <div class="pa-ind"><span class="pa-ind-n">${esc(n.name)}</span><span class="pa-ind-w">${pct(n.weight, 1, false)}</span>
            <span class="pa-chips">${n.holdings.map(h => `<a class="pa-chip" href="stock.html?s=${encodeURIComponent(h.symbol)}">${esc(h.symbol)} <b>${pct(h.weight, 1, false)}</b></a>`).join('')}</span></div>`).join('')}</div>` : '';
      return `<li class="pa-sec-row"${i >= SHOW_SECTORS ? ' hidden' : ''}>
        <button type="button" class="pa-sec-btn"${inds.length ? ` aria-expanded="false" aria-controls="pa-sec-${i}" title="${esc(title)}"` : ' disabled'}>
          <span class="pa-sec-n">${esc(x.name)}</span>
          <span class="pa-bar" aria-hidden="true"><span class="pa-bar-fill" style="width:${scale(x.weight)}"></span>${x.bench != null ? `<span class="pa-bar-mark" style="left:${scale(x.bench)}"></span>` : ''}</span>
          <span class="pa-sec-v"><b>${pct(x.weight, 1, false)}</b>${x.bench != null ? `<small>S&amp;P ${pct(x.bench, 1, false)}</small>` : ''}</span>
        </button>${more}</li>`;
    }).join('');
    const cash = d.summary && d.summary.cash > 0
      ? `Cash of ${money(d.summary.cash, 0)} (${pct(d.summary.cashShare, 1, false)} of your total) is left out. ` : '';
    const src = d.sectors.bench === 'members' ? 'S&P 500 weights from its members\' market values.'
      : d.sectors.bench === 'spy' ? 'S&P 500 weights from the SPY fund\'s holdings.' : 'No S&P 500 comparison right now.';
    return `<section class="pa-card pa-sec" aria-label="Sector exposure">
      <div class="pa-card-hd">
        <h3 class="pa-lbl">Sector exposure ${tipBtn('sec', 'sector exposure')}</h3>
        ${hasBench ? '<div class="pa-legend" aria-hidden="true"><span><i class="pa-sw you"></i>You</span><span><i class="pa-sw spx"></i>S&amp;P 500</span></div>' : ''}
      </div>
      ${items.length ? `<ul class="pa-secs">${rowsHtml}</ul>` : '<p class="pa-none">No sector data for these holdings yet.</p>'}
      ${items.length > SHOW_SECTORS ? `<button type="button" class="pa-more" data-pa="sectors">Show all ${items.length} sectors</button>` : ''}
      <p class="pa-foot">${cash}${src}</p>
    </section>`;
  }

  function tile(key, label, value, cls, sub, extra) {
    return `<div class="pa-m"><div class="pa-m-l">${esc(label)} ${tipBtn(key, label, extra)}</div>
      <div class="pa-m-v ${cls || ''}">${value}</div>${sub ? `<div class="pa-m-s">${sub}</div>` : ''}</div>`;
  }

  function riskCard(d) {
    const r = d.risk, c = d.concentration, s = r && r.spy;
    const risk = r ? `<div class="pa-metrics">
        ${tile('beta', 'Beta', num(r.beta), '', 'S&amp;P 500: 1.00')}
        ${tile('vol', 'Volatility', pct(r.volatility, 1, false), '', s ? 'S&amp;P 500: ' + pct(s.volatility, 1, false) : '')}
        ${tile('mdd', 'Max drawdown', pct(r.maxDrawdown && r.maxDrawdown.value, 1), 'dn', s ? 'S&amp;P 500: ' + pct(s.maxDrawdown && s.maxDrawdown.value, 1) : '')}
        ${tile('sharpe', 'Sharpe ratio', num(r.sharpe), '', s ? 'S&amp;P 500: ' + num(s.sharpe) : '', rfText(r))}
        ${tile('corr', 'Correlation', num(r.correlation), '', 'with the S&amp;P 500')}
        ${tile('ret1y', 'Past-year return', pct(r.return, 1), tone(r.return), s ? 'S&amp;P 500: ' + pct(s.return, 1) : '')}
      </div>`
      : '<p class="pa-none">Risk needs about three months of prices for your holdings.</p>';
    const conc = c ? `<div class="pa-sublbl">Concentration</div><div class="pa-metrics pa-metrics-3">
        ${tile('top', 'Top holding', pct(c.top.weight, 1, false), '', esc(c.top.symbol))}
        ${tile('top5', 'Top 5', pct(c.top5, 1, false), '', `${Math.min(5, c.count)} of ${c.count}`)}
        ${tile('eff', 'Effective holdings', num(c.effective, 1), '', `of ${c.count}`)}
      </div>` : '';
    return `<section class="pa-card pa-risk" aria-label="Risk">
      <div class="pa-card-hd"><h3 class="pa-lbl">Risk <span class="pa-lbl-sub">Past year</span> ${tipBtn('risk', 'risk')}</h3></div>
      ${risk}${conc}
    </section>`;
  }

  function dividendsCard(d) {
    const v = d.dividends || {};
    const kpi = (key, label, value) => `<div class="pa-kpi"><div class="pa-m-l">${esc(label)} ${tipBtn(key, label)}</div><div class="pa-kpi-v">${value}</div></div>`;
    const up = (v.upcoming || []).slice(0, 8).map(u => `<li>
        <span class="pa-up-d"><b>${date(u.date, false)}</b><small>${day(u.date).getFullYear()}</small></span>
        <a class="pa-up-s" href="stock.html?s=${encodeURIComponent(u.symbol)}">${esc(u.symbol)}</a>
        <span class="pa-up-a">${u.amount != null ? money(u.amount) : DASH}${u.perShare != null ? `<small>${money(u.perShare, u.perShare < 0.1 ? 4 : 2)} a share</small>` : ''}</span>
        ${u.estimated ? '<span class="pa-tag" title="Projected from past payments">Est.</span>' : '<span class="pa-tag pa-tag-k" title="Announced by the company">Declared</span>'}
      </li>`).join('');
    const inc = (v.holdings || []).filter(h => h.income > 0 || h.ttm > 0).slice(0, 12).map(h => `<tr>
        <th scope="row"><a href="stock.html?s=${encodeURIComponent(h.symbol)}">${esc(h.symbol)}</a></th>
        <td>${money(h.income)}</td><td>${pct(h.yield, 2, false)}</td><td>${pct(h.yieldOnCost, 2, false)}</td></tr>`).join('');
    const none = !v.payers && !(v.ttm > 0);
    return `<section class="pa-card pa-wide pa-div" aria-label="Dividends">
      <div class="pa-card-hd"><h3 class="pa-lbl">Dividends</h3></div>
      <div class="pa-kpis">
        ${kpi('ttm', 'Past 12 months', money(v.ttm))}
        ${kpi('fwd', 'Next 12 months (est.)', money(v.forward))}
        ${kpi('yoc', 'Yield on cost', pct(v.yieldOnCost, 2, false))}
        ${kpi('cy', 'Current yield', pct(v.currentYield, 2, false))}
      </div>
      ${none ? '<p class="pa-none">None of your holdings paid a dividend in the past year.</p>' : `<div class="pa-div-cols">
        <div><div class="pa-sublbl">Upcoming ex-dividend dates ${tipBtn('exd', 'ex-dividend dates')}</div>
          ${up ? `<ul class="pa-up">${up}</ul>` : '<p class="pa-none">No upcoming dates known.</p>'}</div>
        <div><div class="pa-sublbl">Income by holding</div>
          <table class="pa-table pa-itable"><thead><tr><th scope="col">Holding</th><th scope="col">Per year</th><th scope="col">Yield</th><th scope="col">On cost</th></tr></thead>
          <tbody>${inc}</tbody></table></div>
      </div>`}
    </section>`;
  }

  function notes(d, sample) {
    if (sample) return '';
    const bits = (d.notes || []).map(esc);
    const skipped = (d.skipped || []).filter(s => s.symbol);
    if (skipped.length) bits.push('Left out: ' + skipped.map(s => `${esc(s.symbol)} (${esc(s.reason.toLowerCase())})`).join(', ') + '.');
    bits.push('Prices and dividends from Yahoo Finance. Past performance doesn\'t predict future returns.');
    return `<p class="pa-notes">${bits.join(' ')}</p>`;
  }

  // ── Return chart ─────────────────────────────────────────────────────────
  function series(d, key) {
    const w = d.returns.windows.find(x => x.key === key);
    const ch = d.returns.chart;
    if (!w || !w.start) return [];
    let j = ch.d.findIndex(x => x >= w.start);
    if (j < 0) return [];
    while (j < ch.d.length && ch.p[j] == null) j++;
    const p0 = ch.p[j], s0 = ch.s[j];
    const pts = [];
    for (let k = j; k < ch.d.length; k++) {
      if (ch.p[k] == null) continue;
      pts.push({ d: ch.d[k], v: (ch.p[k] / p0 - 1) * 100, b: s0 && ch.s[k] != null ? (ch.s[k] / s0 - 1) * 100 : null });
    }
    return pts;
  }

  let pts = [];
  function showWindow(key) {
    win = key;
    out.querySelectorAll('.pa-ret .pa-tab').forEach(b => { const on = b.dataset.w === key; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    pts = series(data, key);
    if (chart) chart.set(pts);
    headline(null);
  }

  function headline(i) {
    const card = out.querySelector('.pa-ret');
    if (!card || !data) return;
    const w = data.returns.windows.find(x => x.key === win) || {};
    const p = i != null && pts[i] ? pts[i] : null;
    const you = p ? p.v / 100 : w.portfolio, spy = p ? (p.b == null ? null : p.b / 100) : w.spy;
    const youEl = card.querySelector('[data-h="you"]'), spyEl = card.querySelector('[data-h="spy"]'), diffEl = card.querySelector('[data-h="diff"]');
    youEl.textContent = pct(you); youEl.className = 'pa-big-v ' + tone(you);
    spyEl.textContent = pct(spy);
    const diff = ok(you) && ok(spy) ? you - spy : null;
    diffEl.className = 'pa-diff ' + tone(diff);
    diffEl.textContent = diff == null ? '' : `${Math.abs(diff * 100).toFixed(2)} pts ${diff >= 0 ? 'ahead of' : 'behind'} the S&P 500` +
      (p ? ` on ${date(p.d)}` : w.start ? ` since ${date(w.start)}` : '');
  }

  // Smooth line through the points (monotone cubic: never overshoots real highs and lows), as on the stock page
  function smoothPath(ctx, xs, ys) {
    const n = xs.length;
    ctx.moveTo(xs[0], ys[0]);
    if (n < 3) { for (let i = 1; i < n; i++) ctx.lineTo(xs[i], ys[i]); return; }
    const d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / ((xs[i + 1] - xs[i]) || 1e-6));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], q = a * a + b * b;
      if (q > 9) { const t = 3 / Math.sqrt(q); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    for (let i = 0; i < n - 1; i++) {
      const h = (xs[i + 1] - xs[i]) / 3;
      ctx.bezierCurveTo(xs[i] + h, ys[i] + m[i] * h, xs[i + 1] - h, ys[i + 1] - m[i + 1] * h, xs[i + 1], ys[i + 1]);
    }
  }

  // Percent-change chart: your line (green or red, gradient fill) and the S&P 500 in grey, with hover
  function lineChart(host, onHover) {
    host.innerHTML = '<canvas></canvas><div class="pa-chart-tip" hidden></div>';
    const cv = host.querySelector('canvas'), tip = host.querySelector('.pa-chart-tip'), ctx = cv.getContext('2d');
    let list = [], hover = null, geom = null;
    const BG = '#ffffff', PADT = 28, PADB = 8, PADX = 2;
    function draw() {
      const dpr = window.devicePixelRatio || 1, W = host.clientWidth, H = host.clientHeight;
      if (!W || !H) return;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const n = list.length;
      if (n < 2) { geom = null; tip.hidden = true; return; }
      const vals = list.map(p => p.v).concat(list.filter(p => p.b != null).map(p => p.b), [0]);
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }
      const xs = list.map((p, i) => PADX + i / (n - 1) * (W - PADX * 2));
      const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
      const ys = list.map(p => y(p.v));
      const up = list[n - 1].v >= 0, color = up ? GREEN : RED;
      ctx.strokeStyle = 'rgba(134,134,139,0.7)'; ctx.lineWidth = 1; ctx.setLineDash([1, 3]);
      ctx.beginPath(); ctx.moveTo(0, Math.round(y(0)) + 0.5); ctx.lineTo(W, Math.round(y(0)) + 0.5); ctx.stroke(); ctx.setLineDash([]);
      const hv = hover != null && hover < n ? hover : null;
      const grad = ctx.createLinearGradient(0, Math.min(...ys), 0, H);
      grad.addColorStop(0, up ? 'rgba(10,159,60,0.14)' : 'rgba(217,45,32,0.14)'); grad.addColorStop(1, 'rgba(16,24,40,0)');
      ctx.save();
      if (hv != null && hv < n - 1) { ctx.beginPath(); ctx.rect(0, 0, xs[hv], H); ctx.clip(); }
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.lineTo(xs[n - 1], H); ctx.lineTo(xs[0], H); ctx.closePath();
      ctx.fillStyle = grad; ctx.fill(); ctx.restore();
      const bi = list.map((p, i) => p.b != null ? i : -1).filter(i => i >= 0);
      if (bi.length > 1) {
        ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = GREY;
        ctx.beginPath(); smoothPath(ctx, bi.map(i => xs[i]), bi.map(i => y(list[i].b))); ctx.stroke();
        if (hv != null && list[hv].b != null) { ctx.fillStyle = 'rgba(134,134,139,0.95)'; ctx.beginPath(); ctx.arc(xs[hv], y(list[hv].b), 4, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = color;
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      if (hv != null && hv < n - 1) {     // grey out the part after the cursor
        ctx.save(); ctx.beginPath(); ctx.rect(xs[hv], 0, W - xs[hv], H); ctx.clip();
        ctx.strokeStyle = BG; ctx.lineWidth = 4; ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
        ctx.strokeStyle = 'rgba(134,134,139,0.55)'; ctx.lineWidth = 3; ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
        ctx.restore();
      }
      const fade = Math.min(48, W * 0.06);
      let g = ctx.createLinearGradient(0, 0, fade, 0); g.addColorStop(0, BG); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, fade, H);
      g = ctx.createLinearGradient(W - fade, 0, W, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, BG);
      ctx.fillStyle = g; ctx.fillRect(W - fade, 0, fade, H);
      if (hv != null) {
        ctx.strokeStyle = 'rgba(134,134,139,0.8)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(xs[hv]) + 0.5, PADT - 6); ctx.lineTo(Math.round(xs[hv]) + 0.5, H); ctx.stroke();
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(xs[hv], ys[hv], 5, 0, Math.PI * 2); ctx.fill();
        tip.textContent = date(list[hv].d);
        tip.hidden = false;
        const w = tip.offsetWidth;
        tip.style.left = Math.min(Math.max(xs[hv], w / 2), W - w / 2) + 'px';
      } else tip.hidden = true;
      geom = { xs };
    }
    const pick = x => {
      if (!geom) return null;
      let best = 0, bd = Infinity;
      geom.xs.forEach((gx, i) => { const dd = Math.abs(gx - x); if (dd < bd) { bd = dd; best = i; } });
      return best;
    };
    const move = e => {
      const r = cv.getBoundingClientRect(), t = e.touches ? e.touches[0] : e, i = pick(t.clientX - r.left);
      if (i !== hover) { hover = i; draw(); onHover && onHover(i); }
    };
    const leave = () => { hover = null; draw(); onHover && onHover(null); };
    cv.addEventListener('mousemove', move); cv.addEventListener('mouseleave', leave);
    cv.addEventListener('touchstart', move, { passive: true }); cv.addEventListener('touchmove', move, { passive: true }); cv.addEventListener('touchend', leave);
    const ro = new ResizeObserver(() => draw()); ro.observe(host);
    return { set(p) { list = p || []; hover = null; draw(); }, destroy() { ro.disconnect(); } };
  }

  function staticChart(host, d) {
    const c = lineChart(host, null);
    c.set(series(d, '1Y'));
    const card = host.closest('.pa-ret'), w = d.returns.windows.find(x => x.key === '1Y');
    card.querySelector('[data-h="you"]').textContent = pct(w.portfolio);
    card.querySelector('[data-h="you"]').classList.add('up');
    card.querySelector('[data-h="spy"]').textContent = pct(w.spy);
    card.querySelector('.pa-tab[data-w="1Y"]').classList.add('on');
  }

  // ── Tooltips (hover, focus or tap) ───────────────────────────────────────
  const pop = document.createElement('div');
  pop.className = 'pa-pop'; pop.id = 'pa-pop'; pop.setAttribute('role', 'tooltip'); pop.hidden = true;
  document.body.appendChild(pop);
  let popFor = null, pinned = false;     // pinned: opened by a click or tap, so leaving the button doesn't close it
  function showTip(btn) {
    if (popFor && popFor !== btn) popFor.removeAttribute('aria-describedby');
    popFor = btn;
    pop.textContent = btn.dataset.tip;
    pop.hidden = false;
    btn.setAttribute('aria-describedby', 'pa-pop');
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), document.documentElement.clientWidth - w - 8);
    const below = r.bottom + 8 + h < window.innerHeight;
    pop.style.left = left + 'px';
    pop.style.top = (below ? r.bottom + 8 : r.top - h - 8) + 'px';
  }
  function hideTip() {
    if (popFor) popFor.removeAttribute('aria-describedby');
    popFor = null; pinned = false; pop.hidden = true;
  }
  out.addEventListener('mouseover', e => { const b = e.target.closest('.pa-i'); if (b) showTip(b); });
  out.addEventListener('mouseout', e => { const b = e.target.closest('.pa-i'); if (b && b === popFor && !pinned && !b.contains(e.relatedTarget)) hideTip(); });
  out.addEventListener('focusin', e => { const b = e.target.closest('.pa-i'); if (b) showTip(b); });
  out.addEventListener('focusout', e => { if (e.target.closest('.pa-i')) hideTip(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideTip(); });
  document.addEventListener('click', e => { if (popFor && !e.target.closest('.pa-i')) hideTip(); });
  window.addEventListener('scroll', hideTip, { passive: true, capture: true });   // the page scrolls in <body>

  // ── Clicks ───────────────────────────────────────────────────────────────
  out.addEventListener('click', e => {
    const info = e.target.closest('.pa-i');
    if (info) { showTip(info); pinned = true; return; }      // focus or hover may have shown it already: never toggle it off here
    const tab = e.target.closest('.pa-ret .pa-tab');
    if (tab && !tab.disabled && data) { showWindow(tab.dataset.w); return; }
    const sec = e.target.closest('.pa-sec-btn');
    if (sec && !sec.disabled) {
      const more = document.getElementById(sec.getAttribute('aria-controls'));
      const open = sec.getAttribute('aria-expanded') !== 'true';
      sec.setAttribute('aria-expanded', open);
      sec.parentElement.classList.toggle('open', open);
      if (more) more.hidden = !open;
      return;
    }
    const act = e.target.closest('[data-pa]');
    if (!act) return;
    if (act.dataset.pa === 'add') { const b = document.getElementById('pp-add-btn'); if (b) b.click(); }
    if (act.dataset.pa === 'retry') refresh(true);
    if (act.dataset.pa === 'sectors') {
      act.closest('.pa-sec').querySelectorAll('.pa-sec-row[hidden]').forEach(li => { li.hidden = false; });
      act.remove();
    }
  });

  // ── Loading ──────────────────────────────────────────────────────────────
  async function refresh(force) {
    const h = holdings(), s = signature(h);
    const allowed = L ? await L.has(FEATURE).catch(() => false) : true;
    if (!force && s === lastSig && allowed === !lastLocked) return;
    lastSig = s; lastLocked = !allowed;
    const mine = ++seq;
    root.hidden = false;
    if (!allowed) { data = null; renderLocked(); return; }
    if (!h.holdings.length) { data = null; renderEmpty(); return; }
    if (!data) renderLoading(); else root.classList.add('pa-busy');
    try {
      const d = await A.api('/api/portfolio/analytics', { method: 'POST', body: h });
      if (mine !== seq) return;
      if (d.empty) renderEmpty();
      else if (d.noData) renderError('We couldn\'t get prices for your holdings right now. Try again in a little while.');
      else renderData(d);
    } catch (e) {
      if (mine !== seq) return;
      if (L && L.isLocked(e)) { lastLocked = true; data = null; renderLocked(); }
      else if (e.status === 429) renderError('You\'ve refreshed analytics a lot in the last few minutes. Try again shortly.');
      else renderError(e.status === 400 ? e.message : null);
    } finally {
      if (mine === seq) root.classList.remove('pa-busy');
    }
  }

  let timer = null;
  const soon = (force, ms = 600) => { clearTimeout(timer); timer = setTimeout(() => refresh(force), ms); };
  window.addEventListener('keyn:portfolio', () => soon(false));
  window.addEventListener('keyn:brokers', () => soon(false));
  window.addEventListener('storage', e => { if (!e.key || e.key === 'keyn_portfolio' || e.key === 'keyn_cash') soon(false); });
  if (A && A.onChange) A.onChange(ev => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT' || ev === 'USER_UPDATED') soon(true, 100); });

  // ── Sample for the locked state (made up, never a user's numbers) ────────
  const SAMPLE = (function () {
    const d = [], p = [], s = [];
    const start = new Date(Date.UTC(2025, 0, 2));
    for (let i = 0, k = 0; k < 260; i++) {
      const t = new Date(start.getTime() + i * 86400000);
      if (t.getUTCDay() === 0 || t.getUTCDay() === 6) continue;
      d.push(t.toISOString().slice(0, 10));
      p.push(1 + k * 0.00072 + Math.sin(k / 9) * 0.035 + Math.sin(k / 23) * 0.05);
      s.push(1 + k * 0.00038 + Math.sin(k / 11) * 0.025 + Math.sin(k / 29) * 0.03);
      k++;
    }
    const w = (key, a, b) => ({ key, start: d[0], portfolio: a, spy: b });
    return {
      asOf: d[d.length - 1], summary: { value: 48250, cash: 3200, cashShare: 0.062, holdings: 9 },
      returns: { windows: [w('1M', 0.021, 0.012), w('3M', 0.064, 0.041), w('YTD', 0.142, 0.096), w('1Y', p[p.length - 1] / p[0] - 1, s[s.length - 1] / s[0] - 1), w('ALL', 0.318, 0.224)],
                 chart: { d, p, s } },
      sectors: { bench: 'members', items: [
        { name: 'Technology', weight: 0.38, bench: 0.31, industries: [] }, { name: 'Healthcare', weight: 0.16, bench: 0.11, industries: [] },
        { name: 'Financial', weight: 0.14, bench: 0.13, industries: [] }, { name: 'Consumer Defensive', weight: 0.12, bench: 0.06, industries: [] },
        { name: 'Energy', weight: 0.08, bench: 0.04, industries: [] }, { name: 'Industrials', weight: 0.07, bench: 0.08, industries: [] },
        { name: 'Utilities', weight: 0.05, bench: 0.02, industries: [] }] },
      risk: { beta: 0.92, correlation: 0.88, volatility: 0.163, sharpe: 1.12, return: 0.171, maxDrawdown: { value: -0.094 },
              spy: { volatility: 0.152, sharpe: 0.87, return: 0.118, maxDrawdown: { value: -0.081 } } },
      concentration: { top: { symbol: 'AAPL', weight: 0.21 }, top5: 0.64, effective: 6.8, count: 9 },
      dividends: { ttm: 812.4, forward: 864, yieldOnCost: 0.024, currentYield: 0.018, payers: 6,
        upcoming: [{ date: d[d.length - 1], symbol: 'KO', amount: 31.8, perShare: 0.53, estimated: false },
                   { date: d[d.length - 1], symbol: 'JNJ', amount: 24.8, perShare: 1.24, estimated: true }],
        holdings: [{ symbol: 'KO', income: 127.2, yield: 0.028, yieldOnCost: 0.036 }, { symbol: 'JNJ', income: 99.2, yield: 0.031, yieldOnCost: 0.033 }] },
      notes: [], skipped: [],
    };
  })();

  // ── Start ────────────────────────────────────────────────────────────────
  const start = () => refresh(true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
