/**
 * KEYN stock page — stock.html?s=SYMBOL
 *
 * Data:
 *   /api/stock/<SYM>   profile, nightly quote snapshot, fundamentals, ratios,
 *                      financial statements, analyst data, institutions,
 *                      insider trades (database)
 *   /api/quotes        live price (refreshed every 60s)
 *   /api/chart         price history for the chart
 * Symbols not in the database (indexes, futures, crypto) still get the
 * header and chart; the data sections are hidden.
 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const SYM = (params.get('s') || params.get('symbol') || '').trim().toUpperCase();
  const VALID = /^[A-Z0-9^=.\-]{1,20}$/;

  // ── Formatting ────────────────────────────────────────────────────────────
  const NA = '—';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function big(v, dollar = true) {
    if (v == null || !isFinite(v)) return NA;
    const a = Math.abs(v), sign = v < 0 ? '-' : '', d = dollar ? '$' : '';
    if (a >= 1e12) return `${sign}${d}${(a / 1e12).toFixed(2)}T`;
    if (a >= 1e9)  return `${sign}${d}${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6)  return `${sign}${d}${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e3)  return `${sign}${d}${(a / 1e3).toFixed(1)}K`;
    return `${sign}${d}${a.toFixed(dollar ? 2 : 0)}`;
  }
  const CUR = SYM.startsWith('^') ? '' : '$';   // indexes are points, not dollars
  function money(v) {
    if (v == null || !isFinite(v)) return NA;
    const dp = Math.abs(v) >= 1000 ? 2 : Math.abs(v) < 1 ? 4 : 2;
    return CUR + v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }
  const num = (v, dp = 2) => v == null || !isFinite(v) ? NA : v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const ratio = v => v == null || !isFinite(v) ? NA : v.toFixed(2);
  const pctFrac = v => v == null || !isFinite(v) ? NA : (v * 100).toFixed(2) + '%';   // 0.123 -> 12.30%
  const pctPts  = v => v == null || !isFinite(v) ? NA : v.toFixed(2) + '%';           // 12.3 -> 12.30%
  const signed  = (v, f) => v == null || !isFinite(v) ? NA : (v > 0 ? '+' : '') + f(v);
  const dirCls  = v => v == null || Math.abs(v) < 1e-9 ? 'sk-flat' : v > 0 ? 'sk-up' : 'sk-dn';
  function date(s, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
    if (!s) return NA;
    const d = new Date(s.length === 10 ? s + 'T12:00:00' : s);
    return isNaN(d) ? NA : d.toLocaleDateString('en-US', opts);
  }

  // ── State ─────────────────────────────────────────────────────────────────
  let stock = null;          // /api/stock payload (null if not in DB)
  let live = null;           // live quote {price, change, changePct, prevClose, name}
  let range = '1D';
  let chartData = null;
  let finPeriod = 'A';

  function showNotice(html) {
    const n = $('sk-notice');
    n.innerHTML = html;
    n.hidden = false;
  }

  // ── Data loading ──────────────────────────────────────────────────────────
  async function loadStock(livePromise) {
    try {
      const res = await fetch(`/api/stock/${encodeURIComponent(SYM)}`);
      if (res.status === 404 || res.status === 503) {
        stock = null;
        await livePromise;
        renderHeader();
        if (!live) {
          $('sk-name').textContent = 'Not found';
          showNotice(`We couldn’t find a stock, fund or index called <b>${esc(SYM)}</b>. Try the search bar above.`);
        } else if (!SYM.startsWith('^') && !SYM.includes('=') && !SYM.includes('-USD')) {
          showNotice(`No company data for <b>${esc(SYM)}</b> yet. It may be a fund or a listing outside the US exchanges we cover.`);
        }
        return;
      }
      if (!res.ok) throw new Error(res.status);
      stock = await res.json();
    } catch (e) {
      showNotice('Company data is temporarily unavailable. Price and chart are still live.');
      return;
    }
    renderHeader();
    renderStats();
    renderAnalysts();
    renderFinancials();
    renderInstitutions();
    renderInsiders();
    initShortlist();
  }

  async function loadLive() {
    try {
      const res = await fetch(`/api/quotes?symbols=${encodeURIComponent(SYM)}`);
      const q = (await res.json())[SYM];
      if (q && q.price != null) live = q;
    } catch (e) { /* keep last */ }
    renderHeader();
  }

  const RANGES = {
    '1D':  ['5m', '1d'],  '5D': ['15m', '5d'], '1M': ['60m', '1mo'], '6M': ['1d', '6mo'],
    'YTD': ['1d', 'ytd'], '1Y': ['1d', '1y'],  '5Y': ['1wk', '5y'],
  };
  let chartReq = 0;
  async function loadChart(silent) {
    const id = ++chartReq;
    const [interval, r] = RANGES[range];
    if (!silent) { $('sk-chart-msg').textContent = 'Loading chart…'; $('sk-chart-msg').hidden = false; }
    try {
      const res = await fetch(`/api/chart?symbol=${encodeURIComponent(SYM)}&interval=${interval}&range=${r}`);
      if (!res.ok) throw new Error(res.status);
      const result = (await res.json())?.chart?.result?.[0];
      if (id !== chartReq) return;
      const ts = result?.timestamp || [];
      const close = result?.indicators?.quote?.[0]?.close || [];
      let pts = ts.map((t, i) => ({ t, p: close[i] })).filter(x => x.p != null);
      const meta0 = result?.meta || {};
      if ((range === '1D' || range === '5D') && meta0.exchangeTimezoneName === 'America/New_York'
          && ['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX'].includes(meta0.instrumentType)) {
        pts = pts.filter(x => { const m = etMinutes(x.t); return m >= 570 && m <= 960; }); // 9:30–16:00 ET
      }
      if (pts.length < 2) throw new Error('no data');
      const meta = result.meta || {};
      chartData = {
        pts,
        base: range === '1D' ? (meta.chartPreviousClose ?? meta.previousClose ?? pts[0].p) : pts[0].p,
        intraday: ['1D', '5D', '1M'].includes(range),
      };
      $('sk-chart-msg').hidden = true;
    } catch (e) {
      if (id !== chartReq) return;
      chartData = null;
      $('sk-chart-msg').textContent = 'Chart unavailable';
      $('sk-chart-msg').hidden = false;
    }
    drawChart();
  }

  // ── Header ────────────────────────────────────────────────────────────────
  function renderHeader() {
    const q = stock && stock.quote;
    const name = (stock && stock.name) || (live && live.name !== SYM ? live.name : '') || '';
    $('sk-name').textContent = name || (stock === null && !live ? '' : '');
    if (stock) {
      const ex = $('sk-exchange'); ex.textContent = stock.exchange || ''; ex.hidden = !stock.exchange;
      const ty = $('sk-type'); ty.textContent = stock.is_etf ? 'ETF' : ''; ty.hidden = !stock.is_etf;
      $('sk-meta').textContent = [stock.sector, stock.industry].filter(Boolean).join(' · ');
      if (!stock.active) $('sk-meta').textContent += (stock.sector ? ' · ' : '') + 'No longer listed';
    }

    const price = live?.price ?? q?.price;
    const chg = live ? live.change : q?.change;
    const pct = live ? live.changePct : q?.change_pct;
    $('sk-price').textContent = money(price);
    const asof = live ? 'Live' : (q?.market_time ? 'As of ' + date(q.market_time, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
    const sgn = chg > 0 ? '+' : chg < 0 ? '-' : '';
    const delta = chg == null || pct == null ? ''
      : `<span class="${dirCls(chg)}">${sgn}${CUR}${Math.abs(chg).toFixed(2)} (${sgn}${Math.abs(pct).toFixed(2)}%)</span>`;
    $('sk-delta').innerHTML = price == null ? '&nbsp;'
      : delta + (asof ? `<span class="sk-asof">${esc(asof)}</span>` : '');
  }

  // ── Chart ─────────────────────────────────────────────────────────────────
  const canvas = $('sk-chart');
  const tip = $('sk-chart-tip');
  let geom = null;

  function drawChart(hoverX) {
    const wrap = $('sk-chart-wrap');
    const W = wrap.clientWidth, H = wrap.clientHeight, DPR = window.devicePixelRatio || 1;
    canvas.width = W * DPR; canvas.height = H * DPR;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    geom = null;
    if (!chartData) return;

    const { pts, base } = chartData;
    const PADL = 8, PADR = 64, PADT = 34, PADB = 24;
    const vals = pts.map(x => x.p).concat(base != null ? [base] : []);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi === lo) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const x = i => PADL + (i / (pts.length - 1)) * (W - PADL - PADR);
    const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
    const last = pts[pts.length - 1].p;
    const up = last >= base;
    const color = up ? '#2bff00' : '#ff1a1a';

    // grid + right-axis labels
    ctx.font = '13px Zain, sans-serif';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const v = lo + (hi - lo) * (k / 4), yy = y(v);
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.beginPath(); ctx.moveTo(PADL, yy); ctx.lineTo(W - PADR, yy); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillText(v >= 1000 ? v.toFixed(0) : v.toFixed(2), W - PADR + 10, yy);
    }
    // x-axis labels (5)
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    for (let k = 0; k < 5; k++) {
      const i = Math.round(k * (pts.length - 1) / 4);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillText(axisLabel(pts[i].t), Math.min(Math.max(x(i), PADL + 24), W - PADR - 24), H - 6);
    }
    ctx.textAlign = 'left';

    // reference line (previous close / range start)
    if (base != null) {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.moveTo(PADL, y(base)); ctx.lineTo(W - PADR, y(base)); ctx.stroke();
      ctx.setLineDash([]);
    }

    // area + line
    const grad = ctx.createLinearGradient(0, PADT, 0, H - PADB);
    grad.addColorStop(0, up ? 'rgba(43,255,0,0.18)' : 'rgba(255,26,26,0.18)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.beginPath();
    pts.forEach((pt, i) => i ? ctx.lineTo(x(i), y(pt.p)) : ctx.moveTo(x(i), y(pt.p)));
    ctx.lineTo(x(pts.length - 1), H - PADB); ctx.lineTo(x(0), H - PADB); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath();
    pts.forEach((pt, i) => i ? ctx.lineTo(x(i), y(pt.p)) : ctx.moveTo(x(i), y(pt.p)));
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();

    geom = { x, y, PADL, PADR, W, pts };

    // hover crosshair
    if (hoverX != null) {
      const i = Math.max(0, Math.min(pts.length - 1, Math.round((hoverX - PADL) / (W - PADL - PADR) * (pts.length - 1))));
      const px = x(i), py = y(pts[i].p);
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.beginPath(); ctx.moveTo(px, PADT - 8); ctx.lineTo(px, H - PADB); ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
      const chg = base ? (pts[i].p / base - 1) * 100 : null;
      tip.innerHTML = `<b>${money(pts[i].p)}</b><span class="${dirCls(chg)}">${signed(chg, v => v.toFixed(2) + '%')}</span><span>${esc(tipLabel(pts[i].t))}</span>`;
      tip.style.left = Math.min(Math.max(px, 90), W - 90) + 'px';
      tip.hidden = false;
    } else {
      tip.hidden = true;
    }
  }

  const ET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  function etMinutes(t) {
    const parts = ET_FMT.formatToParts(new Date(t * 1000));
    const h = +parts.find(p => p.type === 'hour').value, m = +parts.find(p => p.type === 'minute').value;
    return h * 60 + m;
  }

  function axisLabel(t) {
    const d = new Date(t * 1000);
    if (range === '1D') return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    if (range === '5D' || range === '1M') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (range === '5Y') return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function tipLabel(t) {
    const d = new Date(t * 1000);
    return chartData && chartData.intraday
      ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  canvas.addEventListener('mousemove', e => {
    if (!geom) return;
    drawChart(e.clientX - canvas.getBoundingClientRect().left);
  });
  canvas.addEventListener('mouseleave', () => drawChart());

  // ── Key statistics ────────────────────────────────────────────────────────
  function renderStats() {
    const q = stock.quote || {}, f = stock.fundamentals || {}, r = stock.ratios || {};
    const price = live?.price ?? q.price;
    const range52 = q.low_52w != null && q.high_52w != null ? `${money(q.low_52w)} – ${money(q.high_52w)}` : NA;
    const fromHigh = price && q.high_52w ? (price / q.high_52w - 1) * 100 : null;
    const vsMA = ma => price && ma ? `${money(ma)} (${signed((price / ma - 1) * 100, v => v.toFixed(1) + '%')})` : NA;

    const groups = [
      ['Valuation', [
        ['Market Cap', big(q.market_cap)],
        ['Enterprise Value', big(r.enterprise_value)],
        ['P/E (TTM)', ratio(q.pe_ttm)],
        ['Forward P/E', ratio(q.pe_fwd)],
        ['P/S', ratio(r.ps)],
        ['P/B', ratio(q.price_to_book)],
        ['EV / EBITDA', ratio(r.ev_ebitda)],
        ['P / FCF', ratio(r.p_fcf)],
      ]],
      ['Profitability', [
        ['Revenue (TTM)', big(f.revenue_ttm)],
        ['EBITDA (TTM)', big(f.ebitda_ttm)],
        ['Net Income (TTM)', big(f.net_income_ttm)],
        ['Gross Margin', pctFrac(f.gross_margin)],
        ['Operating Margin', pctFrac(f.operating_margin)],
        ['Net Margin', pctFrac(f.net_margin)],
        ['ROE', pctFrac(f.roe)],
        ['ROA', pctFrac(f.roa)],
      ]],
      ['Growth & Health', [
        ['Revenue Growth (YoY)', signed(f.revenue_growth, pctFrac)],
        ['EPS Growth (YoY)', signed(f.eps_growth, pctFrac)],
        ['Free Cash Flow (TTM)', big(f.fcf_ttm)],
        ['Total Debt', big(f.total_debt)],
        ['Cash', big(f.cash)],
        ['Debt / Equity', ratio(f.debt_to_equity)],
        ['Current Ratio', ratio(f.current_ratio)],
        ['Shares Outstanding', big(q.shares_out || f.shares_out, false)],
      ]],
      ['Trading', [
        ['EPS (TTM)', q.eps_ttm != null ? money(q.eps_ttm) : (f.eps_ttm != null ? money(f.eps_ttm) : NA)],
        ['Forward EPS', money(q.eps_fwd)],
        ['Dividend Yield', q.dividend_yield ? pctPts(q.dividend_yield) : NA],
        ['52-Week Range', range52],
        ['From 52W High', signed(fromHigh, v => v.toFixed(1) + '%')],
        ['50-Day Avg', vsMA(q.ma50)],
        ['200-Day Avg', vsMA(q.ma200)],
        ['Volume / Avg (3M)', q.volume != null ? `${big(q.volume, false)} / ${big(q.avg_volume_3m, false)}` : NA],
        ['Next Earnings', q.earnings_at && new Date(q.earnings_at) > Date.now() - 86400000 ? date(q.earnings_at) : NA],
        ['Analyst Rating', q.analyst_rating ? esc(q.analyst_rating) : NA],
      ]],
    ];
    if (stock.is_etf) {  // ETFs have no company financials: keep only rows with data
      groups.splice(1, 2);
      groups.forEach(g => { g[1] = g[1].filter(([, v]) => v !== NA); });
    }

    $('sk-stats').innerHTML = groups.map(([title, rows]) => `
      <div class="sk-stat-group">
        <div class="sk-stat-group-title">${title}</div>
        ${rows.map(([l, v]) => `<div class="sk-stat"><span class="sk-stat-lbl">${l}</span><span class="sk-stat-val${v === NA ? ' sk-na' : ''}">${v}</span></div>`).join('')}
      </div>`).join('');
    const notes = [];
    if (f.period_end) notes.push(`Financials through ${date(f.period_end)}`);
    if (q.updated_at) notes.push(`market data ${date(q.updated_at, { month: 'short', day: 'numeric' })}`);
    $('sk-stats-note').textContent = notes.join(' · ');
    $('sk-stats-card').hidden = false;
  }

  // ── Financials ────────────────────────────────────────────────────────────
  const FIN_ROWS = [
    ['Income statement'],
    ['Revenue', 'revenue', big],
    ['Gross Profit', 'gross_profit', big, true],
    ['Operating Income', 'operating_income', big],
    ['EBITDA', 'ebitda', big, true],
    ['Net Income', 'net_income', big],
    ['EPS (Diluted)', 'eps_diluted', v => v == null ? NA : (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2)],
    ['Cash flow'],
    ['Operating Cash Flow', 'op_cash_flow', big],
    ['Capital Expenditure', 'capex', v => v == null ? NA : big(-Math.abs(v)), true],
    ['Free Cash Flow', 'free_cash_flow', big],
    ['Balance sheet'],
    ['Total Assets', 'total_assets', big],
    ['Total Liabilities', 'total_liabilities', big],
    ['Shareholders’ Equity', 'equity', big],
    ['Cash', 'cash', big, true],
    ['Total Debt', 'total_debt', big, true],
    ['Shares Outstanding', 'shares_out', v => big(v, false)],
  ];

  function renderFinancials() {
    if (!stock || stock.is_etf) return;
    const all = stock.financials || [];
    if (!all.length) return;
    const rows = all.filter(r => r.period_type === finPeriod).slice(0, finPeriod === 'A' ? 6 : 8).reverse();
    const head = rows.map(r => finPeriod === 'A'
      ? `FY ${r.fiscal_year || r.period_end.slice(0, 4)}`
      : `${r.fiscal_period || 'Q'} ${r.fiscal_year || ''}`.trim());
    const sub = rows.map(r => date(r.period_end, { month: 'short', year: 'numeric' }));
    let html = `<thead><tr><th></th>${head.map((h, i) => `<th title="Period ended ${esc(sub[i])}">${esc(h)}</th>`).join('')}</tr></thead><tbody>`;
    if (!rows.length) {
      html += `<tr><td class="sk-empty" colspan="2">No ${finPeriod === 'A' ? 'annual' : 'quarterly'} data reported.</td></tr>`;
    }
    for (const [label, key, fmt, isSub] of FIN_ROWS) {
      if (!rows.length) break;
      if (!key) { html += `<tr class="sk-group"><td colspan="${rows.length + 1}">${label}</td></tr>`; continue; }
      if (rows.every(r => r[key] == null)) continue;
      html += `<tr class="${isSub ? 'sk-sub' : ''}"><td>${label}</td>${rows.map(r => {
        const v = r[key];
        return `<td class="${v != null && v < 0 && key !== 'capex' ? 'sk-neg' : ''}">${fmt(v)}</td>`;
      }).join('')}</tr>`;
    }
    $('sk-fin-table').innerHTML = html + '</tbody>';
    $('sk-fin-card').hidden = false;
  }

  // ── Institutional ownership (13F) ─────────────────────────────────────────
  function renderInstitutions() {
    const d = stock && stock.institutions;
    if (!d || !d.holders) return;
    const qLabel = iso => {
      const dt = new Date(iso + 'T12:00:00');
      return `Q${Math.floor(dt.getMonth() / 3) + 1} ${dt.getFullYear()}`;
    };
    const cells = [
      ['Institutional ownership', d.ownership_pct != null ? d.ownership_pct.toFixed(1) + '%' : NA, ''],
      ['Holders', num(d.holders, 0) + (d.holders_prev != null ? ` <span class="sk-sub-val ${dirCls(d.holders - d.holders_prev)}">${signed(d.holders - d.holders_prev, v => num(v, 0))}</span>` : ''), ''],
      ['Shares held', big(d.shares, false), ''],
      ['Value', big(d.value), ''],
      ['Shares change (QoQ)', signed(d.shares_change_pct, v => v.toFixed(1) + '%'), dirCls(d.shares_change_pct)],
    ];
    if (d.new_positions != null) {
      cells.push(['New / closed positions', `<span class="sk-up">${num(d.new_positions, 0)}</span> / <span class="sk-dn">${num(d.closed_positions, 0)}</span>`, '']);
      cells.push(['Increased / decreased', `<span class="sk-up">${num(d.increased, 0)}</span> / <span class="sk-dn">${num(d.decreased, 0)}</span>`, '']);
    }
    $('sk-inst-summary').innerHTML = cells.map(([l, v, c]) =>
      `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${v}</div></div>`).join('');
    $('sk-inst-note').textContent = `As of ${qLabel(d.period)}` + (d.prev_period ? ` · changes vs ${qLabel(d.prev_period)}` : '');

    let html = `<thead><tr><th>Holder</th><th>Shares</th><th>Value</th><th>% of Shares Out</th><th>Change (shares)</th><th>Change</th></tr></thead><tbody>`;
    html += d.top.map(h => {
      const prevShares = h.change != null ? h.shares - h.change : null;
      const pct = prevShares ? h.change / prevShares * 100 : null;
      const chgCell = h.is_new ? '<span class="sk-code buy">New</span>'
        : h.change == null ? NA
        : `<span class="${dirCls(h.change)}">${signed(h.change, v => num(v, 0))}</span>`;
      return `<tr>
        <td title="${esc(h.name)}">${esc(titleCase(h.name))}</td>
        <td>${num(h.shares, 0)}</td>
        <td>${big(h.value)}</td>
        <td>${h.pct_out != null ? h.pct_out.toFixed(2) + '%' : NA}</td>
        <td>${chgCell}</td>
        <td class="${dirCls(pct)}">${pct != null && !h.is_new ? signed(pct, v => v.toFixed(1) + '%') : ''}</td>
      </tr>`;
    }).join('');
    $('sk-inst-table').innerHTML = html + '</tbody>';
    $('sk-inst-card').hidden = false;
  }

  // ── Analyst ratings ───────────────────────────────────────────────────────
  const RATINGS = [
    ['strong_buy', 'strongBuy', 'Strong Buy', 'sb'], ['buy', 'buy', 'Buy', 'b'],
    ['hold', 'hold', 'Hold', 'h'], ['sell', 'sell', 'Sell', 's'],
    ['strong_sell', 'strongSell', 'Strong Sell', 'ss'],
  ];
  function ratingLabel(mean) {
    if (mean == null) return null;
    return mean < 1.5 ? ['Strong Buy', 'sb'] : mean < 2.5 ? ['Buy', 'b'] : mean < 3.5 ? ['Hold', 'h']
      : mean < 4.5 ? ['Sell', 's'] : ['Strong Sell', 'ss'];
  }
  const ACTIONS = { up: ['Upgrade', 'buy'], down: ['Downgrade', 'sell'], init: ['Initiated', ''],
                    main: ['Maintains', ''], reit: ['Reiterated', ''] };
  let anShowAll = false;

  function periodLabel(e) {
    const base = { '0q': 'Current Qtr', '+1q': 'Next Qtr', '0y': 'Current Year', '+1y': 'Next Year' }[e.period] || e.period;
    if (!e.end_date) return base;
    const d = new Date(e.end_date + 'T12:00:00');
    const sub = e.period.endsWith('q')
      ? `Q ending ${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
      : `FY ending ${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`;
    return `${base}<div class="sk-th-sub">${sub}</div>`;
  }

  function renderAnalysts() {
    const a = stock && stock.analysts;
    if (!a || (!a.consensus && !(a.estimates || []).length && !(a.actions || []).length)) return;
    const c = a.consensus || {};
    const counts = RATINGS.map(r => c[r[0]] || 0);
    const total = counts.reduce((x, y) => x + y, 0);
    let mean = c.rating_mean;
    if (mean == null && total) mean = counts.reduce((s, n, i) => s + n * (i + 1), 0) / total;
    const lbl = ratingLabel(mean);
    const nAnalysts = total || c.analysts || null;        // analysts with a rating
    const nTargets = c.analysts || null;                  // analysts with a price target

    // Consensus block
    let h = '';
    if (lbl) {
      const pos = Math.min(100, Math.max(0, (mean - 1) / 4 * 100));
      h += `<div class="sk-an-lbl">Consensus</div>
        <div class="sk-an-rating sk-r-${lbl[1]}">${lbl[0]}</div>
        <div class="sk-an-meta">${mean.toFixed(2)} on a 1–5 scale${nAnalysts ? ` · ${nAnalysts} analyst${nAnalysts === 1 ? '' : 's'}` : ''}</div>
        <div class="sk-an-scale"><div class="sk-an-marker" style="left:${pos}%"></div></div>
        <div class="sk-an-scale-lbls"><span>Strong Buy</span><span>Hold</span><span>Strong Sell</span></div>`;
    }
    if (total) {
      const max = Math.max(...counts);
      h += '<div class="sk-an-bars">' + RATINGS.map((r, i) => `
        <div class="sk-an-bar-row"><span>${r[2]}</span>
          <div class="sk-an-bar"><div class="sk-an-fill sk-f-${r[3]}" style="width:${max ? counts[i] / max * 100 : 0}%"></div></div>
          <b>${counts[i]}</b></div>`).join('') + '</div>';
      const trend = (c.trend || []).slice().reverse();   // oldest first
      if (trend.length > 1) {
        const tmax = Math.max(...trend.map(t => RATINGS.reduce((s, r) => s + (t[r[1]] || 0), 0)), 1);
        const mon = p => {
          const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + parseInt(p, 10));
          return d.toLocaleDateString('en-US', { month: 'short' });
        };
        h += '<div class="sk-an-trend">' + trend.map(t => {
          const tot = RATINGS.reduce((s, r) => s + (t[r[1]] || 0), 0);
          const segs = RATINGS.slice().reverse().map(r => t[r[1]] ? `<div class="sk-f-${r[3]}" style="height:${t[r[1]] / tmax * 100}%" title="${r[2]}: ${t[r[1]]}"></div>` : '').join('');
          return `<div class="sk-an-col"><div class="sk-an-stack" title="${tot} ratings">${segs}</div><span>${mon(t.period)}</span></div>`;
        }).join('') + '</div>';
      }
    }
    $('sk-an-consensus').innerHTML = h || '<div class="sk-empty">No rating consensus.</div>';

    // Price target block
    const price = (live && live.price) || (stock.quote && stock.quote.price) || c.price;
    let t = '';
    if (c.target_mean != null) {
      const up = price ? (c.target_mean / price - 1) * 100 : null;
      t += `<div class="sk-an-lbl">Average price target</div>
        <div class="sk-an-rating">${money(c.target_mean)}</div>
        <div class="sk-an-meta">${up != null ? `<span class="${dirCls(up)}">${signed(up, v => v.toFixed(1) + '%')}</span> ${up >= 0 ? 'upside' : 'downside'} from ${money(price)}` : ''}${nTargets ? ` · ${nTargets} target${nTargets === 1 ? '' : 's'}` : ''}</div>`;
      const lo = Math.min(c.target_low ?? c.target_mean, price ?? Infinity);
      const hi = Math.max(c.target_high ?? c.target_mean, price ?? -Infinity);
      const at = v => hi > lo ? (v - lo) / (hi - lo) * 100 : 50;
      if (c.target_low != null && c.target_high != null && c.target_high > c.target_low) {
        t += `<div class="sk-an-range">
            <div class="sk-an-range-band" style="left:${at(c.target_low)}%;width:${at(c.target_high) - at(c.target_low)}%"></div>
            <div class="sk-an-pin sk-an-pin-avg" style="left:${at(c.target_mean)}%" title="Average ${money(c.target_mean)}"></div>
            ${price ? `<div class="sk-an-pin sk-an-pin-px" style="left:${at(price)}%" title="Current ${money(price)}"><span>Now</span></div>` : ''}
          </div>`;
      }
      t += `<div class="sk-an-tgts">
          <div><div class="sk-ins-sum-lbl">Low</div><b>${money(c.target_low)}</b></div>
          <div><div class="sk-ins-sum-lbl">Median</div><b>${money(c.target_median)}</b></div>
          <div><div class="sk-ins-sum-lbl">High</div><b>${money(c.target_high)}</b></div>
        </div>`;
    }
    $('sk-an-target').innerHTML = t || '<div class="sk-empty">No price targets.</div>';

    // Estimates
    const ests = a.estimates || [];
    if (ests.length) {
      const pct = v => v == null ? NA : `<span class="${dirCls(v)}">${signed(v * 100, x => x.toFixed(1) + '%')}</span>`;
      const range = (l, hgh, f) => l == null || hgh == null ? NA : `${f(l)} – ${f(hgh)}`;
      const eps = v => v == null ? NA : (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2);
      const rev = v => big(v);
      const revCell = e => e.up_30d == null && e.down_30d == null ? NA
        : `<span class="sk-up">${e.up_30d || 0}↑</span> <span class="sk-dn">${e.down_30d || 0}↓</span>`;
      const rows = [
        ['EPS', null, 'group'],
        ['Consensus EPS', e => eps(e.eps_avg)],
        ['Low – High', e => range(e.eps_low, e.eps_high, eps), 'sub'],
        ['Year-ago EPS', e => eps(e.eps_year_ago), 'sub'],
        ['Growth', e => pct(e.eps_growth), 'sub'],
        ['Analysts', e => e.eps_analysts ?? NA, 'sub'],
        ['Revenue', null, 'group'],
        ['Consensus revenue', e => rev(e.rev_avg)],
        ['Low – High', e => range(e.rev_low, e.rev_high, rev), 'sub'],
        ['Year-ago revenue', e => rev(e.rev_year_ago), 'sub'],
        ['Growth', e => pct(e.rev_growth), 'sub'],
        ['Analysts', e => e.rev_analysts ?? NA, 'sub'],
        ['EPS estimate trend', null, 'group'],
        ['30 days ago', e => eps(e.eps_30d_ago), 'sub'],
        ['90 days ago', e => eps(e.eps_90d_ago), 'sub'],
        ['Change vs 90 days', e => e.eps_avg != null && e.eps_90d_ago ? pct(e.eps_avg / e.eps_90d_ago - 1) : NA, 'sub'],
        ['Revisions up / down (30d)', e => revCell(e), 'sub'],
      ];
      let html = `<thead><tr><th></th>${ests.map(e => `<th>${periodLabel(e)}</th>`).join('')}</tr></thead><tbody>`;
      html += rows.map(([l, f, kind]) => kind === 'group'
        ? `<tr class="sk-group"><td colspan="${ests.length + 1}">${l}</td></tr>`
        : `<tr class="${kind === 'sub' ? 'sk-sub' : ''}"><td>${l}</td>${ests.map(e => `<td>${f(e)}</td>`).join('')}</tr>`).join('');
      $('sk-an-est').innerHTML = html + '</tbody>';
      $('sk-an-est-wrap').hidden = false;
    }

    renderAnalystActions();
    const nm = [];
    const nMax = Math.max(nAnalysts || 0, nTargets || 0);
    if (nMax) nm.push(`${nMax} analyst${nMax === 1 ? '' : 's'}`);
    if (a.as_of) nm.push(`as of ${date(a.as_of)}`);
    $('sk-an-note').textContent = nm.join(' · ');
    $('sk-an-card').hidden = false;
  }

  function renderAnalystActions() {
    const acts = (stock.analysts && stock.analysts.actions) || [];
    if (!acts.length) return;
    const shown = anShowAll ? acts : acts.slice(0, 10);
    const ptCell = x => {
      if (x.pt_current == null) return NA;
      if (x.pt_prior == null || x.pt_prior === x.pt_current) return money(x.pt_current);
      const cls = x.pt_current > x.pt_prior ? 'sk-up' : 'sk-dn';
      return `<span class="sk-muted">${money(x.pt_prior)} →</span> <span class="${cls}">${money(x.pt_current)}</span>`;
    };
    const gradeCell = x => {
      if (!x.to_grade) return NA;
      if (!x.from_grade || x.from_grade === x.to_grade) return esc(x.to_grade);
      return `<span class="sk-muted">${esc(x.from_grade)} →</span> ${esc(x.to_grade)}`;
    };
    let html = '<thead><tr><th>Date</th><th>Firm</th><th>Action</th><th>Rating</th><th>Price Target</th></tr></thead><tbody>';
    html += shown.map(x => {
      const act = ACTIONS[x.action] || [x.action || NA, ''];
      return `<tr><td>${date(x.graded_at)}</td><td>${esc(x.firm)}</td>
        <td><span class="sk-code ${act[1]}">${act[0]}</span></td>
        <td>${gradeCell(x)}</td><td>${ptCell(x)}</td></tr>`;
    }).join('');
    $('sk-an-act').innerHTML = html + '</tbody>';
    const more = $('sk-an-more');
    more.hidden = acts.length <= 10;
    more.textContent = anShowAll ? 'Show less' : `Show ${acts.length - 10} more`;
    more.onclick = () => { anShowAll = !anShowAll; renderAnalystActions(); };
    $('sk-an-act-wrap').hidden = false;
  }

  // ── Insider trading ───────────────────────────────────────────────────────
  const CODES = {
    P: ['Buy', 'buy'], S: ['Sale', 'sell'], A: ['Award', ''], M: ['Option Exercise', ''],
    F: ['Tax Withholding', ''], G: ['Gift', ''], D: ['Return to Issuer', ''], C: ['Conversion', ''],
    X: ['Option Exercise', ''], J: ['Other', ''], I: ['Discretionary', ''], W: ['Inheritance', ''],
  };

  function renderInsiders() {
    if (!stock || stock.is_etf) return;
    const list = stock.insiders || [];
    const card = $('sk-ins-card');
    if (!stock.fundamentals && !list.length) return;  // not an SEC filer we track
    card.hidden = false;
    if (!list.length) {
      $('sk-ins-summary').innerHTML = '';
      $('sk-ins-table').innerHTML = `<tbody><tr><td class="sk-empty">No insider transactions filed in the period we have collected.</td></tr></tbody>`;
      return;
    }
    const cutoff = Date.now() - 90 * 86400000;
    const recent = list.filter(t => t.trade_date && new Date(t.trade_date + 'T12:00:00') >= cutoff);
    const sum = code => recent.filter(t => t.code === code).reduce((a, t) => a + (t.value || 0), 0);
    const buys = sum('P'), sells = sum('S');
    $('sk-ins-summary').innerHTML = [
      ['Open-market buys (90d)', big(buys), buys ? 'sk-up' : ''],
      ['Open-market sales (90d)', big(sells), sells ? 'sk-dn' : ''],
      ['Net', big(buys - sells), dirCls(buys - sells)],
    ].map(([l, v, c]) => `<div><div class="sk-ins-sum-lbl">${l}</div><div class="sk-ins-sum-val ${c}">${v.replace(/\$0\.00$/, '$0')}</div></div>`).join('');
    const first = list[list.length - 1];
    $('sk-ins-note').textContent = `${list.length}${list.length === 100 ? '+' : ''} transaction${list.length === 1 ? '' : 's'} since ${date(first.trade_date || first.filed_date)}`;

    let html = `<thead><tr><th>Date</th><th>Insider</th><th>Role</th><th>Transaction</th><th>Shares</th><th>Price</th><th>Value</th><th>Owned After</th></tr></thead><tbody>`;
    html += list.slice(0, 50).map(t => {
      const [label, cls] = CODES[t.code] || [t.code || '—', ''];
      const sign = t.acquired === false ? '-' : t.acquired ? '+' : '';
      return `<tr>
        <td>${date(t.trade_date || t.filed_date)}</td>
        <td title="${esc(t.owner_name)}">${esc(titleCase(t.owner_name))}</td>
        <td title="${esc(t.relationship || '')}">${esc(t.relationship || NA)}</td>
        <td><span class="sk-code ${cls}" title="Form 4 code ${esc(t.code || '')}">${esc(label)}</span></td>
        <td>${t.shares != null ? sign + num(t.shares, 0) : NA}</td>
        <td>${t.price ? money(t.price) : NA}</td>
        <td>${t.value ? big(t.value) : NA}</td>
        <td>${t.shares_after != null ? num(t.shares_after, 0) : NA}</td>
      </tr>`;
    }).join('');
    $('sk-ins-table').innerHTML = html + '</tbody>';
  }

  const KEEP_CAPS = new Set(['LLC', 'LP', 'LLP', 'FMR', 'UBS', 'AG', 'PLC', 'SA', 'NV', 'USA', 'US',
    'II', 'III', 'IV', 'NA', 'BNY', 'HSBC', 'BMO', 'TD', 'RBC', 'AXA', 'DWS', 'MFS', 'AQR', 'ETF']);
  function titleCase(s) {
    // SEC names are often "LAST FIRST M" or "FMR LLC" in caps; soften all-caps only
    if (!s) return '';
    return s.replace(/[A-Za-z][A-Za-z']*/g, w => {
      if (w !== w.toUpperCase()) return w;
      return KEEP_CAPS.has(w) ? w : w[0] + w.slice(1).toLowerCase();
    });
  }

  // ── Shortlist toggle (same localStorage list the dashboard reads) ─────────
  function initShortlist() {
    const btn = $('sk-shortlist-btn');
    const read = () => {
      try {
        const v = JSON.parse(localStorage.getItem('keyn_shortlist') || 'null');
        if (Array.isArray(v) && v.length) return v.filter(s => s && s.ticker);
      } catch (e) { /* ignore */ }
      return ['AAPL', 'TSLA', 'NVDA', 'MSFT', 'AMZN', 'META', 'SPY', 'QQQ']
        .map(t => ({ ticker: t, type: t === 'SPY' || t === 'QQQ' ? 'etf' : 'stock' }));
    };
    const paint = () => {
      const on = read().some(s => s.ticker === SYM);
      btn.classList.toggle('on', on);
      btn.querySelector('.sk-star').textContent = on ? '★' : '☆';
      btn.querySelector('.sk-shortlist-lbl').textContent = on ? 'On Shortlist' : 'Add to Shortlist';
    };
    btn.addEventListener('click', () => {
      let list = read();
      list = list.some(s => s.ticker === SYM)
        ? list.filter(s => s.ticker !== SYM)
        : list.concat([{ ticker: SYM, type: stock && stock.is_etf ? 'etf' : 'stock' }]);
      try { localStorage.setItem('keyn_shortlist', JSON.stringify(list)); } catch (e) { /* ignore */ }
      paint();
    });
    btn.hidden = false;
    paint();
  }
  // ── Boot (last, so every const above is initialised) ──────────────────────────────────────────────────────────────────
  function boot() {
  if (!SYM || !VALID.test(SYM)) {
    $('sk-symbol').textContent = SYM || '—';
    $('sk-name').textContent = '';
    $('sk-chart-msg').textContent = '';
    showNotice(SYM ? `“${esc(SYM)}” isn’t a valid ticker.` : 'Search for a stock in the bar above to open its page.');
    return;
  }
  document.title = `KEYN – ${SYM}`;
  $('sk-symbol').textContent = SYM;

  loadStock(loadLive());
  loadChart();
  setInterval(loadLive, 60000);
  setInterval(() => { if (range === '1D') loadChart(true); }, 120000);

  document.querySelectorAll('#sk-tabs .pp-tab').forEach(tab => tab.addEventListener('click', () => {
    document.querySelectorAll('#sk-tabs .pp-tab').forEach(t => t.classList.toggle('active', t === tab));
    range = tab.dataset.range;
    loadChart();
  }));
  document.querySelectorAll('#sk-fin-tabs .pp-tab').forEach(tab => tab.addEventListener('click', () => {
    document.querySelectorAll('#sk-fin-tabs .pp-tab').forEach(t => t.classList.toggle('active', t === tab));
    finPeriod = tab.dataset.period;
    renderFinancials();
  }));
  window.addEventListener('resize', () => drawChart());
  }
  boot();
})();
