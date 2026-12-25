/**
 * Stock page: what each page shows (window.KeynViews), drawn with stock-kit.js.
 *
 *   Overview                          performance against the S&P 500, sales and profit
 *   Business                          revenue lines, customers; Moat; Phase > How we know
 *   Financials                        Summary, Statements, Ratios, Earnings, Dividends & buybacks, Risk
 *   Growth, Valuation > Fair value
 *
 * stock.js drives it: init(ctx) once, render() whenever a dataset lands, open(page) when a page opens,
 * draw(page) after a resize. ctx.get() hands over the data as it stands. A page with nothing to show stays hidden.
 * Comparisons with the industry come from /api/stock/<sym>/compare (industry_compare.py).
 */
(function () {
  'use strict';
  const K = window.KeynKit, { fin, NA, esc, money, pct, spct, mult, val, dir, tone } = K;
  const $ = id => document.getElementById(id);
  let cx = null, S = {};

  // ── Helpers ─────────────────────────────────────────────────────────────
  function put(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }
  const drawn = {};   // box id -> [page, draw]: drawn now if visible, again when its page opens or resizes
  function chart(page, id, fn) { drawn[id] = [page, fn]; const b = $(id); if (b && b.offsetParent) fn(b); }
  const price = () => (S.live && S.live.price) ?? (S.stock && S.stock.quote && S.stock.quote.price);
  const isEtf = () => !!(S.stock && S.stock.is_etf);
  // three sources, three currencies: statements are in dollars, the fiscal years behind the life cycle in the currency
  // of the filing, and analysts' sales estimates in the one the company reports in
  const cash = v => money(v), histCur = () => (S.phase && S.phase.currency) || 'USD', finCur = () => cx.homeCur() || (S.stock && S.stock.quote && S.stock.quote.fin_currency) || histCur();
  // banks and insurers: customers' money runs through their cash flow and debt, so those figures say nothing
  // a lender or insurer; one that reports an operating profit (Coinbase, Strategy) is read like any other company
  const isBank = () => (!!(S.phase && S.phase.financial) || /^financ/i.test((S.stock && S.stock.sector) || '')) && !fin((all('A').slice(-1)[0] || {}).operating_income);
  let byKey = {}, cmpSeen = null;
  const M = k => byKey[k] || {};
  // "Growth · Growing fast": the page's title with its one-word answer
  // One-word verdicts: good (green), fair (light green: good, not the best), ok (amber: middling), bad (red), '' (no better side)
  const topline = (title, word, tn, note = '') => `<div class="kv-top"><h2 class="sk-card-title">${esc(title)}</h2>${word ? `<b class="kv-word ${tn || ''}">${esc(word)}</b>` : ''}${note ? `<span class="sk-card-note">${note}</span>` : ''}</div>`;
  const stat = (l, v, tip, c = '') => v == null || v === '' || v === NA ? '' : `<div class="kv-s"><span class="kv-sl">${tip ? `<span class="sk-dotted"${cx.tipAttr(tip)}>${l}</span>` : l}</span><b class="${c}">${v}</b></div>`;
  const stats = list => { const h = list.filter(Boolean); return h.length ? `<div class="kv-stats n${h.length}">${h.join('')}</div>` : ''; };
  const switcher = (cur, list, attr) => `<span class="kv-sw" role="group">${list.map(([k, l]) => `<button type="button" data-${attr}="${k}" aria-pressed="${k === cur}" class="${k === cur ? 'on' : ''}">${l}</button>`).join('')}</span>`;
  const info = (tip, rows) => `<span class="sk-pop-wrap"><button type="button" class="sk-info" aria-label="Details">i</button><span class="sk-pop">${tip ? `<span class="sk-pop-tip">${esc(tip)}</span>` : ''}${(rows || []).map(([k, v]) => `<span class="sk-biz-ev"><span>${esc(k)}</span><b>${esc(v)}</b></span>`).join('')}</span></span>`;

  // ── The card behind every metric ────────────────────────────────────────
  // What it is, where this company sits on its industry's hill, and what is normal
  const than = m => (m && m.of) || (S.compare && S.compare.kind === 'sector') ? 'Sector' : 'Industry';   // who it is compared with
  function metricBody(m) {
    if (!m || !m.key) return '';
    const t = tone(m), cur = cx.SYM;
    return `<div class="kp-hill"></div>
      <div class="kp-two"><span><i>${esc(cur)}</i><b class="${t}">${m.loss ? 'Loss' : val(m.value, m.fmt)}</b></span>${fin(m.median) ? `<span><i>${than(m)}</i><b>${val(m.median, m.fmt)}</b></span>` : ''}
        ${m.rank != null ? `<span class="r"><i>${m.better ? 'Better than' : 'Higher than'}</i><b class="${t}">${m.rank >= 100 ? 'all' : m.rank + '%'}</b></span>` : ''}</div>`;
  }
  const drawMetric = m => box => { const h = box.querySelector('.kp-hill'); if (!m || !m.spread) return h && h.remove(); K.hill(h, { spread: m.spread, v: m.loss ? null : m.value, mid: m.median, midName: than(m), fmt: v => val(v, m.fmt), tone: tone(m), H: 116, label: m.name }); };
  function metricCard(m, title, what, rule) {
    return { html: `<b class="kp-t">${esc(title || m.name)}</b><p>${esc(what || m.what || '')}</p>${m && m.key ? (title && title !== m.name ? `<span class="kp-s">${esc(m.name)}</span>` : '') + metricBody(m) : ''}${rule ? `<p class="kp-r">${esc(rule)}</p>` : ''}`, draw: m && m.key ? drawMetric(m) : null };
  }
  // The lines of the statements: [name, field, kind, what it is, what is good, the ratio that judges it]
  const FIN = [
    ['Income statement'],
    ['Revenue', 'revenue', '', 'Everything customers paid for its products and services.', 'Good when it grows every year.', 'rev_growth'],
    ['Gross profit', 'gross_profit', 'sub', 'What is left of revenue after the cost of making the product.', 'Good when it grows faster than revenue.', 'gross_margin'],
    ['Operating income', 'operating_income', '', 'Profit from running the business, before interest and tax.', 'Good when it is a large and steady share of revenue.', 'op_margin'],
    ['EBITDA', 'ebitda', 'sub', 'Operating income with the wear of buildings and machines added back.', 'Good for comparing companies. It ignores real costs of equipment.', 'ebitda_margin'],
    ['Net income', 'net_income', '', 'Profit after every cost, interest and tax.', 'Good when it grows with revenue. One-off gains can lift a single period.', 'net_margin'],
    ['Earnings per share', 'eps_diluted', '', 'Net income divided by the number of shares.', 'Good when it rises year after year.', 'eps_growth'],
    ['Cash flow'],
    ['Operating cash flow', 'op_cash_flow', '', 'Cash the business itself brought in.', 'Good when it is at least as large as net income.', 'fcf_conv'],
    ['Capital expenditure', 'capex', 'sub', 'Money spent on buildings, machines and equipment.', 'High spending is only good when sales grow with it.', 'capex_rev'],
    ['Free cash flow', 'free_cash_flow', '', 'Operating cash flow minus capital expenditure: cash free to pay out, save or repay debt.', 'Good when positive in most years.', 'fcf_margin'],
    ['Balance sheet'],
    ['Total assets', 'total_assets', '', 'Everything the company owns.', 'Good when each dollar of it earns more profit.', 'roa'],
    ['Total liabilities', 'total_liabilities', '', 'Everything the company owes.', 'Good when it grows no faster than assets.', 'current_ratio'],
    ['Shareholders’ equity', 'equity', '', 'Assets minus liabilities: the owners’ share.', 'Good when it grows. Buybacks can shrink it without harm.', 'roe'],
    ['Cash', 'cash', 'sub', 'Money in the bank and equivalents.', 'Good when it covers the debt.', 'net_cash_pct'],
    ['Total debt', 'total_debt', 'sub', 'Everything it has borrowed.', 'Good when a few years of profit could repay it.', 'debt_ebitda'],
    ['Shares outstanding', 'shares_out', '', 'The number of shares the company is split into.', 'Good when it falls: each share owns more.', 'shares_1y'],
  ];
  const FIN_BY = Object.fromEntries(FIN.filter(r => r[1]).map(r => [r[1], r]));
  function lookup(key) {
    if (key.startsWith('fin:')) {
      const r = FIN_BY[key.slice(4)]; if (!r) return null;
      return metricCard(M(r[5]).key ? M(r[5]) : null, r[0], r[3], r[4]);
    }
    const m = M(key); return m.key ? metricCard(m, '', '', m.rule) : null;
  }

  // ── Overview ────────────────────────────────────────────────────────────
  let perf = null, perfReq = null;
  const closes = j => { const r = j && j.chart && j.chart.result && j.chart.result[0]; if (!r) return []; const c = r.indicators.quote[0].close || []; const p = (r.timestamp || []).map((t, i) => [t * 1000, c[i]]).filter(x => fin(x[1])), m = r.meta || {}, t = m.regularMarketTime * 1000;
    if (p.length && fin(m.regularMarketPrice) && t > p[p.length - 1][0] + 6 * 36e5) p.push([t, m.regularMarketPrice]);   // the last day's bar can come without a close
    return p; };
  const SPANS = [['1W', 'Past week', d => d.setDate(d.getDate() - 7)], ['1M', 'Past month', d => d.setMonth(d.getMonth() - 1)], ['3M', 'Past 3 months', d => d.setMonth(d.getMonth() - 3)],
    ['6M', 'Past 6 months', d => d.setMonth(d.getMonth() - 6)], ['YTD', 'This year', d => { d.setMonth(0, 1); d.setHours(0, 0, 0, 0); d.setTime(d.getTime() - 1); }], ['1Y', 'Past year', d => d.setFullYear(d.getFullYear() - 1)]];
  function loadPerf() {
    if (perfReq || cx.isKeyn) return;
    const get = (s, range = '2y') => cx.getJSON(`/api/chart?symbol=${encodeURIComponent(s)}&interval=1d&range=${range}`).then(closes);
    perfReq = Promise.all([get(cx.SYM, '10y'), cx.SYM === '^GSPC' ? [] : get('^GSPC').catch(() => [])]).then(([a, b]) => { perf = { a, b }; overview(); cx.changed(); }).catch(() => { perfReq = null; });
  }
  function overview() {
    if (perf && perf.a.length > 5) {
      const now = (p, live) => live || p[p.length - 1][1];
      const ret = (p, move, live) => { if (p.length < 6) return null; const d = new Date(p[p.length - 1][0]); move(d); const t = d.getTime(); if (p[0][0] > t + 4 * 864e5) return null; let b = p[0][1]; for (const q of p) { if (q[0] > t) break; b = q[1]; } return now(p, live) / b - 1; };
      const rows = SPANS.map(([l, t, m]) => ({ l, t, a: ret(perf.a, m, S.live && S.live.price), b: ret(perf.b, m) })).filter(r => fin(r.a));
      const spx = rows.some(r => fin(r.b));
      show('ov-perf-card', rows.length > 1);
      if (rows.length > 1) chart('overview', 'ov-perf', b => K.figure(b, { title: 'Performance',
        read: i => { const r = rows[i == null ? rows.length - 1 : i]; return [{ k: cx.SYM[0] === '^' ? (S.live && S.live.name) || cx.SYM.slice(1) : cx.SYM, sw: 'v', v: spct(r.a, 1), c: dir(r.a) }, spx && fin(r.b) ? { k: 'S&P 500', sw: 'g', v: spct(r.b, 1) } : null]; },
        when: i => rows[i == null ? rows.length - 1 : i].t,
        draw: (box, pick) => K.cols(box, { items: rows, series: [{ v: rows.map(r => r.a), look: 'solid', plain: true }, ...(spx ? [{ v: rows.map(r => r.b), look: 'grey' }] : [])], mode: 'side', axis: v => pct(v), H: 236, label: `Return of ${cx.SYM} and the S&P 500 over six periods`, pick }) }));
    }
    const yr = isEtf() || !S.stock ? [] : annual().slice(-6);
    show('ov-trend-card', yr.length > 1);
    if (yr.length > 1) chart('overview', 'ov-trend', b => salesFig(b, yr, 'A', 236));
    const two = $('ov-two'); if (two) two.hidden = $('ov-perf-card').hidden && $('ov-trend-card').hidden;
    if (!cx.isOther) books();
  }
  // The Overview's one picture of the money: a sale and what is left of it on top, and under it the same periods in every row.
  // Violet is what the company keeps or has, grey what it spends or owes. Pointing at a period puts it on top; a click leaves it there.
  let ovp = 'Q', pin = null;
  function books() {
    const rows = !S.stock || isEtf() ? [] : withGrowth(ovp, ovp === 'A' ? 6 : 8), on = rows.length > 1 && rows.filter(r => fin(r.net_income)).length > 1;
    show('ov-fin', on); if (!on) return;
    put($('ov-fin-sw'), switcher(ovp, [['Q', 'Quarterly'], ['A', 'Yearly']], 'ovp'));
    chart('overview', 'ov-fin-g', b => sheet(b, rows));
  }
  const num2 = (k, sw, x) => `<span class="kf-k"><span class="kf-n">${sw ? `<i class="ksw ${sw}"></i>` : ''}${k}</span><b>${x}</b></span>`;
  const LANES = [
    { H: 176, on: () => true,   // every bar is that period's sales, split as in the picture above
      info: r => { const m = r.revenue > 0 && fin(r.net_income) ? r.net_income / r.revenue : null, cost = fin(r.net_income) ? r.revenue - r.net_income : null; return [num2(r.net_income < 0 ? 'Loss' : 'Profit', r.net_income < 0 ? 'r' : 'v', cash(r.net_income)) + num2('Costs', 'c', cost > 0 ? cash(cost) : NA), !fin(m) ? '' : m < 0 ? `${pct(-m)} of sales lost` : `${pct(m)} of sales kept`]; },
      draw: (rows, X, w, H) => { const hi = Math.max(...rows.map(r => Math.max(r.revenue, r.net_income || 0))) || 1, lo = Math.min(0, ...rows.map(r => r.net_income || 0)), T = 34, B = H - 16 - (lo < 0 ? 18 : 0), Y = y => T + (hi - y) / (hi - lo) * (B - T), bw = Math.min(58, w * 0.5);
        return rows.map((r, i) => { const ni = r.net_income || 0, kept = Math.max(0, ni), x = X(i) - bw / 2, top = Math.max(r.revenue, kept), m = r.revenue > 0 && fin(r.net_income) ? ni / r.revenue : null;
          return bar(x, bw, Y(0), Y(top), 'c') + (kept > 0 ? bar(x, bw, Y(0), Y(kept), 'v', top > kept) : '') + (ni < 0 ? bar(x, bw, Y(0), Y(ni), 'r') : '') + (fin(m) && Math.abs(m) < 10 ? txt(X(i), Y(top) - 9, pct(m)) : ''); }).join('') + base(Y(0)); } },
    { H: 138, on: rows => rows.filter(r => fin(r.eps_diluted)).length > 1,   // that profit, per share
      info: r => { const n = r.eps_diluted && fin(r.net_income) ? r.net_income / r.eps_diluted : 0; return [num2(r.eps_diluted < 0 ? 'Loss per share' : 'Profit per share', r.eps_diluted < 0 ? 'dt bad' : 'dt', K.perShare(r.eps_diluted)), n > 0 && Math.abs(n / r.shares_out - 1) < 0.25 ? `${cash(r.net_income)} over ${K.short(n)} shares` : '']; },
      draw: (rows, X, w, H) => { const e = rows.map(r => r.eps_diluted), ok = e.filter(fin), hi = Math.max(0, ...ok), lo = Math.min(0, ...ok), T = 38, B = H - 16 - (lo < 0 ? 22 : 0), Y = y => T + (hi - y) / (hi - lo || 1) * (B - T), p = e.map((y, i) => [X(i), y]).filter(q => fin(q[1]));
        return base(Y(0)) + `<path d="${K.curve(p.map(([x, y]) => [x, Y(y)]))}" class="kst-ln"/>` + p.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${Y(y).toFixed(1)}" r="6.5" class="kst-d${y < 0 ? ' r' : ''}"/>` + txt(x, Y(y) + (y < 0 ? 24 : -15), K.perShare(y))).join(''); } },
    { H: 146, on: rows => !isBank() && rows.filter(r => fin(r.cash) || fin(r.total_debt)).length > 1,   // what it holds at the end of the period
      info: r => { const d = fin(r.cash) && fin(r.total_debt) ? r.cash - r.total_debt : null; return [num2('Cash', 'v', cash(r.cash)) + num2('Debt', 'g', cash(r.total_debt)), !d ? '' : `${cash(Math.abs(d))} more ${d > 0 ? 'cash than debt' : 'debt than cash'}`]; },
      draw: (rows, X, w, H) => { const hi = Math.max(1, ...rows.flatMap(r => [r.cash, r.total_debt]).filter(fin)), T = 20, B = H - 16, Y = y => T + (hi - y) / hi * (B - T), bw = Math.min(30, w * 0.27);
        return rows.map((r, i) => (r.cash > 0 ? bar(X(i) - (r.total_debt > 0 ? bw + 1.5 : bw / 2), bw, Y(0), Y(r.cash), 'v') : '') + (r.total_debt > 0 ? bar(X(i) + (r.cash > 0 ? 1.5 : -bw / 2), bw, Y(0), Y(r.total_debt), 'g') : '')).join('') + base(Y(0)); } },
  ];
  const n1 = v => v.toFixed(1), txt = (x, y, s) => `<text x="${n1(x)}" y="${n1(y)}" class="kx-top">${s}</text>`, base = y => `<line x1="0" x2="100%" y1="${n1(y)}" y2="${n1(y)}" class="kx-g z"/>`;
  // a bar from the line to y1, its far end rounded unless something sits on it
  const bar = (x, w, y0, y1, c, flat) => { const h = Math.abs(y0 - y1), up = y1 <= y0, r = flat ? 0 : Math.min(4, h), s = up ? 1 : -1; return !h ? '' : h < 2 ? bar(x, w, y0, y0 - s * 2, c, true) : `<path d="M${n1(x)},${n1(y0)}V${n1(y1 + s * r)}Q${n1(x)},${n1(y1)} ${n1(x + r)},${n1(y1)}H${n1(x + w - r)}Q${n1(x + w)},${n1(y1)} ${n1(x + w)},${n1(y1 + s * r)}V${n1(y0)}Z" class="kst-${c}"/>`; };
  function sheet(b, every) {
    const phone = b.clientWidth < 700, rows = phone ? every.slice(-6) : every, n = rows.length, lanes = LANES.filter(l => l.on(rows));
    b.className = 'kst'; b.style.setProperty('--n', n);
    b.innerHTML = `<div class="kst-f"><div class="kf-h"><h3 class="kf-t">What is left of each sale</h3><span class="kf-w"></span></div><div class="kst-w kf-c"></div></div>
      <div class="kst-g"><i class="kst-band"></i><div class="kst-l t"><span></span><div class="kst-t" role="group" aria-label="Period">${rows.map((r, i) => `<button type="button" data-i="${i}">${esc(r.l)}</button>`).join('')}</div></div>${lanes.map(() => '<div class="kst-l"><div class="kst-i"></div><div class="kst-c"></div></div>').join('')}</div>`;
    const q = s => b.querySelector(s), box = q('.kst-w'), grid = q('.kst-g'), tabs = [...b.querySelectorAll('.kst-t button')], plots = [...b.querySelectorAll('.kst-c')], infos = [...b.querySelectorAll('.kst-i')], W = plots[0].clientWidth, w = W / n, X = i => w * (i + 0.5);
    lanes.forEach((l, i) => { plots[i].innerHTML = `<svg width="${W}" height="${l.H}" viewBox="0 0 ${W} ${l.H}" aria-hidden="true">${l.draw(rows, X, w, l.H)}</svg>`; });
    const flow = r => !apart(r) && fin(r.net_income) && K.income(box, { rev: r.revenue, gp: r.gross_profit, oi: r.operating_income, ni: r.net_income, fmt: v => cash(v), H: phone ? 0 : 330, label: `From ${cash(r.revenue)} of sales to ${cash(r.net_income)} of profit` });
    const tall = Math.max(...rows.map(r => flow(r) ? +box.firstElementChild.getAttribute('height') : 0));   // room for the tallest, so nothing below moves
    q('.kst-f').hidden = !tall; box.style.height = tall + 'px';
    const rest = () => { const i = rows.findIndex(r => r.period_end === pin); return i < 0 ? n - 1 : i; };
    let cur = -1;
    const set = i => { if (i === cur) return; cur = i; const r = rows[i];
      if (tall && !flow(r)) box.innerHTML = ''; put(q('.kst-f .kf-w'), esc(r.t)); b.style.setProperty('--i', i);
      tabs.forEach((t, j) => { t.classList.toggle('on', j === i); t.setAttribute('aria-pressed', j === i); });
      infos.forEach((e, j) => { const [a, s] = lanes[j].info(r); put(e, `<div class="kf-r">${a}</div>${s ? `<p>${s}</p>` : ''}`); }); };
    const at = e => { const p = plots[0].getBoundingClientRect(), i = Math.floor((e.clientX - p.left) / w); return i >= 0 && i < n ? i : null; };
    grid.onpointermove = e => { const i = at(e); set(i == null ? rest() : i); };
    grid.onpointerleave = () => set(rest());
    grid.onclick = e => { const t = e.target.closest('[data-i]'), i = t ? +t.dataset.i : e.target.closest('.kst-c') ? at(e) : null; if (i == null) return; pin = pin === rows[i].period_end ? null : rows[i].period_end; set(pin ? i : rest()); };
    set(rest());
  }

  // ── Financials: rows by period ──────────────────────────────────────────
  let period = 'Q';
  const all = p => ((S.stock && S.stock.financials) || []).filter(r => r.period_type === p).slice().sort((a, b) => a.period_end < b.period_end ? -1 : 1);
  const endLabel = (r, p) => p === 'A' ? 'FY' + r.period_end.slice(2, 4) : cx.date(r.period_end, { month: 'short', year: '2-digit' }).replace(' ', ' ’');
  const longLabel = (r, p) => p === 'A' ? `Fiscal year to ${cx.date(r.period_end, { month: 'short', year: 'numeric' })}` : `Quarter to ${cx.date(r.period_end, { month: 'short', year: 'numeric' })}`;
  // change against the same period a year before; null from a loss, which has no meaningful percentage
  const yoy = (rows, i, k, p) => { const a = rows[i][k], b = rows[i - (p === 'A' ? 1 : 4)]; return b && fin(a) && b[k] > 0 ? a / b[k] - 1 : null; };
  function withGrowth(p, n) { const rows = all(p).filter(r => r.revenue != null); return rows.map((r, i) => Object.assign({}, r, { g: yoy(rows, i, 'revenue', p), l: endLabel(r, p), t: longLabel(r, p) })).slice(-n); }
  const annual = () => withGrowth('A', 6);
  const gdir = g => Math.abs(g) < 0.005 ? '' : dir(g);   // "0%" is neither up nor down
  const gtxt = g => !fin(g) ? '' : Math.abs(g) >= 10 ? '' : spct(g);

  function salesFig(host, rows, p, H, picked) {
    K.figure(host, { title: 'Sales and profit',
      read: i => { const r = rows[i == null ? rows.length - 1 : i], kept = r.revenue > 0 && fin(r.net_income) ? r.net_income / r.revenue : null; return [{ k: 'Sales', sw: 'vs', v: cash(r.revenue), d: gtxt(r.g), dc: gdir(r.g) }, fin(r.net_income) ? { k: r.net_income < 0 ? 'Loss' : 'Profit', sw: r.net_income < 0 ? 'r' : 'v', v: cash(r.net_income), d: fin(kept) ? `${pct(kept)} of sales` : '' } : null]; },
      when: i => rows[i == null ? rows.length - 1 : i].t,
      draw: (box, pick) => K.cols(box, { items: rows, series: [{ v: rows.map(r => r.revenue), look: 'soft' }, { v: rows.map(r => r.net_income), look: 'solid' }], axis: v => cash(v), top: i => gtxt(rows[i].g), H, label: 'Sales and profit by period', pick: i => { pick(i); if (picked) picked(i); } }) });
  }

  // ── Financials: Summary ─────────────────────────────────────────────────
  function summary() {
    const rows = withGrowth(period, period === 'A' ? 6 : 8), has = !isEtf() && rows.length > 1;
    show('sk-ov-fin', has); if (!has) return;
    put($('fs-top'), `<div class="kv-top"><h2 class="sk-card-title">Financials</h2>${switcher(period, [['Q', 'Quarterly'], ['A', 'Yearly']], 'period')}</div>`);
    const last = rows.length - 1, bank = isBank();
    let shown = -1;
    show('fs-flow', !apart(rows[last]));
    const flow = i => { const k = i == null ? last : i, r = rows[k], b = $('fs-flow'); if (!b || !b.offsetParent || shown === k || apart(r)) return; shown = k; flowFig(b, r); };
    chart('summary', 'fs-sales', b => salesFig(b, rows, period, 280, flow));
    chart('summary', 'fs-flow', () => { shown = -1; flow(null); });
    const mg = marginFig(rows, 210), debt = debtFig(rows, 210);
    show('fs-margin', !!mg); if (mg) chart('summary', 'fs-margin', mg);
    const fcf = !bank && rows.filter(r => fin(r.free_cash_flow)).length > 1;
    show('fs-fcf', fcf);
    if (fcf) chart('summary', 'fs-fcf', b => K.figure(b, { title: 'Free cash flow', tip: FIN_BY.free_cash_flow[3],
      read: i => { const r = rows[i == null ? last : i]; return [{ k: r.t, v: cash(r.free_cash_flow), d: r.revenue > 0 && fin(r.free_cash_flow) ? `${pct(r.free_cash_flow / r.revenue)} of sales` : '' }]; },
      draw: (box, pick) => K.cols(box, { items: rows, series: [{ v: rows.map(r => r.free_cash_flow), look: 'soft' }], axis: v => cash(v), H: 210, label: 'Free cash flow by period', pick }) }));
    show('fs-debt', !!debt); if (debt) chart('summary', 'fs-debt', debt);
    const n = [mg, fcf, debt].filter(Boolean).length; $('fs-three').className = 'kv-grid n' + n; $('fs-three').hidden = !n;
  }

  // profit or loss from something other than sales (a bitcoin holding) says nothing about a sale
  const apart = r => !(r.revenue > 0) || Math.max(Math.abs(r.net_income || 0), Math.abs(r.operating_income || 0)) > 3 * r.revenue;
  function flowFig(b, r) {
    K.figure(b, { title: 'What is left of each sale', right: `<span class="kf-w">${esc(r.t)}</span>`, draw: box => { if (!K.income(box, { rev: r.revenue, gp: r.gross_profit, oi: r.operating_income, ni: r.net_income, fmt: v => cash(v), label: `From ${cash(r.revenue)} of sales to ${cash(r.net_income)} of profit` })) put(box, ''); else box._h = null; } });
  }
  function marginFig(rows, H) {   // null when there is nothing to draw
    const last = rows.length - 1, mm = v => pct(v);
    const mg = [['Gross', 'gross_profit', 'thin'], ['Operating', 'operating_income', 'main'], ['Net', 'net_income', 'grey']].map(([name, k, look]) => ({ name, look, v: rows.map(r => r.revenue > 0 && fin(r[k]) ? r[k] / r.revenue : null) })).filter(s => s.v.filter(fin).length > 1 && !(Math.abs(s.v[last]) > 3));
    if (!mg.length) return null;
    const lead = mg.find(s => s.look === 'main') || mg[mg.length - 1], ord = [lead, ...mg.filter(s => s !== lead)], every = mg.flatMap(s => s.v).filter(fin), cap = Math.max(...every), low = Math.max(-1, Math.min(0, ...every));
    return b => K.figure(b, { title: 'Margins', tip: 'The share of each sale left after the cost of the product (gross), after running the business (operating), and after everything (net).',
      read: i => mg.map(s => ({ k: s.name, sw: s === lead ? 'v' : s.look === 'thin' ? 'vl' : 'g', v: mm(s.v[i == null ? last : i]) })), when: i => rows[i == null ? last : i].t,
      draw: (box, pick) => K.lines(box, { items: rows, series: ord.map(s => ({ ...s, look: s === lead ? 'main' : s.look })), axis: mm, fmt: mm, ends: false, H, lo: low, hi: cap, label: 'Margins by period', pick }) });
  }
  function debtFig(rows, H) {
    const last = rows.length - 1; if (isBank() || rows.filter(r => fin(r.cash) || fin(r.total_debt)).length < 2) return null;
    return b => K.figure(b, { title: 'Cash and debt',
      read: i => { const r = rows[i == null ? last : i]; return [{ k: 'Cash', sw: 'v', v: cash(r.cash) }, { k: 'Debt', sw: 'g', v: cash(r.total_debt) }]; }, when: i => rows[i == null ? last : i].t,
      draw: (box, pick) => K.cols(box, { items: rows, series: [{ v: rows.map(r => r.cash), look: 'solid' }, { v: rows.map(r => fin(r.total_debt) ? -Math.abs(r.total_debt) : null), look: 'grey' }], axis: v => cash(Math.abs(v)), H, label: 'Cash above the line and debt below it, by period', pick }) });
  }

  // ── Financials: Statements ──────────────────────────────────────────────
  let line = 'revenue', finAll = false;
  const eps = v => K.perShare(v);
  const finFmt = k => k === 'eps_diluted' ? eps : k === 'shares_out' ? v => fin(v) ? K.short(v) : NA : k === 'capex' ? v => fin(v) ? cash(-Math.abs(v)) : NA : cash;
  const spark = v => { const p = v.map((y, i) => [i, y]).filter(q => fin(q[1])); if (p.length < 3) return ''; const lo = Math.min(...p.map(q => q[1])), hi = Math.max(...p.map(q => q[1])), X = i => 2 + i / (v.length - 1) * 60, Y = y => hi === lo ? 11 : 19 - (y - lo) / (hi - lo) * 16, e = p[p.length - 1]; return `<svg width="66" height="22" viewBox="0 0 66 22" aria-hidden="true"><path d="${K.curve(p.map(([i, y]) => [X(i), Y(y)]))}"/><circle cx="${X(e[0])}" cy="${Y(e[1])}" r="2.5"/></svg>`; };
  function statements() {
    if (!S.stock || isEtf()) return;
    const full = all(period); show('sk-fin-card', all('A').length + all('Q').length > 0);
    if (!full.length) { if (!all('A').length) return; if (period === 'Q') { period = 'A'; return statements(); } }
    const recent = period === 'A' ? 6 : 8, rows = full.slice(finAll ? 0 : -recent);
    put($('fn-top'), `<div class="kv-top"><h2 class="sk-card-title">Statements</h2>${switcher(period, [['Q', 'Quarterly'], ['A', 'Yearly']], 'period')}</div>`);
    const head = rows.map(r => period === 'A' ? `FY ${r.fiscal_year || r.period_end.slice(0, 4)}` : `${r.fiscal_period || 'Q'} ${r.fiscal_year || ''}`.trim());
    const have = FIN.filter(r => !r[1] || rows.some(x => x[r[1]] != null)), body = have.filter((r, i) => r[1] || (have[i + 1] && have[i + 1][1]));
    if (!body.some(r => r[1] === line)) line = (body.find(r => r[1]) || [])[1];
    put($('sk-fin-table'), `<thead><tr><th></th><th class="sp"></th>${head.map((h, i) => `<th title="${esc(longLabel(rows[i], period))}">${esc(h)}<div class="sk-th-sub">${cx.date(rows[i].period_end, { month: 'short', year: 'numeric' })}</div></th>`).join('')}</tr></thead><tbody>`
      + body.map(([name, k, kind]) => !k ? `<tr class="grp"><td colspan="${rows.length + 2}"><span>${name}</span></td></tr>`
        : `<tr class="${kind === 'sub' ? 'minor' : ''}${k === line ? ' on' : ''}" data-line="${k}"><td data-m="fin:${k}"><button type="button" aria-pressed="${k === line}">${name}</button></td><td class="sp">${spark(rows.map(r => r[k]))}</td>${rows.map(r => `<td class="${fin(r[k]) && r[k] < 0 && k !== 'capex' ? 'sk-neg' : ''}">${finFmt(k)(r[k])}</td>`).join('')}</tr>`).join('') + '</tbody>');
    const ends = `${period} ${rows.length}`;   // phones: the table starts at the newest period
    chart('statements', 'sk-fin-table', t => { const b = t.parentNode; if (t.dataset.at !== ends && b.scrollWidth > b.clientWidth) { t.dataset.at = ends; b.scrollLeft = b.scrollWidth; } });
    // the chosen line, drawn
    const def = FIN_BY[line], f = finFmt(line), from = full.length - rows.length;
    const items = rows.map((r, i) => ({ l: endLabel(r, period), t: longLabel(r, period), g: line === 'capex' ? null : yoy(full, from + i, line, period) })), v = rows.map(r => fin(r[line]) ? (line === 'capex' ? Math.abs(r[line]) : r[line]) : null), last = v.length - 1;
    chart('statements', 'fn-chart', b => K.figure(b, { title: def[0],
      read: i => { const k = i == null ? last : i; return [{ k: items[k].t, sw: '', v: line === 'capex' ? cash(v[k]) : f(v[k]), d: fin(items[k].g) ? `${gtxt(items[k].g)} in a year` : '', dc: line === 'shares_out' || line === 'total_debt' || line === 'total_liabilities' ? '' : dir(items[k].g) }]; },
      draw: (box, pick) => K.cols(box, { items, series: [{ v, look: 'soft' }], axis: v2 => line === 'eps_diluted' ? eps(v2) : line === 'shares_out' ? K.short(v2) : cash(v2), top: i => line === 'capex' ? '' : gtxt(items[i].g), H: 250, label: `${def[0]} by period`, pick }) }));
    const h = S.stock.history || {}, more = $('fn-more');
    put(more, h.full && full.length > recent ? `<button type="button" class="sk-link-btn" data-finall>${finAll ? 'Show recent periods' : `Show all ${full.length} ${period === 'A' ? 'years' : 'quarters'}`}</button>` : '');
    cx.lockNote(more, 'sk-fin-lock', 'full_history', !h.full && h.hidden > 0 ? { title: `Showing the last ${h.years} years`, body: 'Every year we have, for statements, earnings and metrics, is part of Keyn Unlocked.' } : null);
  }

  // ── Financials: Ratios ──────────────────────────────────────────────────
  const rowHtml = m => { const t = tone(m); return `<div class="kt-r ${t}" data-m="${m.key}" tabindex="0"><span class="kt-n" data-at>${esc(m.name)}</span><b class="kt-v">${m.loss ? 'Loss' : val(m.value, m.fmt)}</b><span class="kt-i"${m.of ? ` title="${esc(m.of)} sector"` : ''}>${fin(m.median) ? val(m.median, m.fmt) : NA}${m.of ? '<i>*</i>' : ''}</span>${K.rail(m)}</div>`; };
  const ledger = g => { const j = g.rows.filter(m => m.better && m.rank != null), c = t => j.filter(m => tone(m) === t).length;
    return `<section class="kt"><div class="kt-h"><h3>${esc(g.name)}</h3><span class="kt-c">${esc(cx.SYM)}</span><span class="kt-c i">${than()}</span><span class="kt-tl" title="${c('good')} better than most, ${c('ok')} around the middle, ${c('bad')} worse than most">${j.length ? ['bad', 'ok', 'good'].map(t => c(t) ? `<i class="${t}" style="flex:${c(t)}"></i>` : '').join('') : ''}</span></div>${g.rows.map(rowHtml).join('')}</section>`; };
  function ratios() {
    const c = S.compare, gs = c && c.groups ? c.groups.filter(g => g.key !== 'risk') : [];
    show('rt-card', gs.length > 0); if (!gs.length) return;
    put($('rt-top'), `<div class="kv-top"><h2 class="sk-card-title">Key statistics</h2><span class="kt-key" aria-hidden="true"><i class="bad"></i>Worst<span></span>Best<i class="good"></i></span></div><p class="kv-sub">Against ${c.peers} ${c.kind === 'sector' ? 'companies in the ' + esc(c.group) + ' sector' : 'companies in ' + esc(c.group)}${gs.some(g => g.rows.some(m => m.of)) ? ', * against its sector' : ''}</p>`);
    // two columns of about the same height, groups kept whole and in order
    const w = gs.map(g => g.rows.length + 2.2), tot = w.reduce((a, b) => a + b, 0); let a = 0, cut = 0, best = 1e9;
    w.forEach((x, i) => { a += x; if (Math.abs(a - tot / 2) < best) { best = Math.abs(a - tot / 2); cut = i + 1; } });
    put($('rt-body'), `<div>${gs.slice(0, cut).map(ledger).join('')}</div><div>${gs.slice(cut).map(ledger).join('')}</div>`);
  }

  // ── Financials: Earnings ────────────────────────────────────────────────
  const qLabel = q => { const m = /^(\d)Q(\d{4})$/.exec(q || ''); return m ? `Q${m[1]} ${m[2]}` : (q || ''); };
  const est2 = v => K.perShare(v, cx.homeCur() || K.epsCur(S.stock));   // analysts' figures per share
  const day = (t, o = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) => new Date(t * 1000).toLocaleDateString('en-US', o);
  const reported = e => ((e && (e.past || e.history)) || []).filter(x => fin(x.actual) || fin(x.estimate));
  let pastAll = false;
  function epsFig(hist, e, title, H) {
    const items = hist.map(x => ({ l: qLabel(x.quarter), t: qLabel(x.quarter), e: x.estimate, a: x.actual, filed: x.as_filed, s: fin(x.actual) && x.estimate ? (x.actual - x.estimate) / Math.abs(x.estimate) : null })), last = hist.length - 1;
    if (fin(e.eps_est)) items.push({ l: qLabel(e.next_quarter) || 'Next', t: 'Next report', e: e.eps_est, a: null, est: true });
    return b => K.figure(b, { title,
      read: i => { const r = items[i == null ? last : i]; return [fin(r.a) ? { k: r.filed ? 'Reported, as filed' : 'Reported', sw: r.filed ? 'dt filed' : r.s == null ? 'dt' : r.s < 0 ? 'dt bad' : 'dt good', v: est2(r.a), d: fin(r.s) ? spct(r.s, 1) : '', dc: dir(r.s) } : null, fin(r.e) ? { k: 'Expected', sw: r.est ? 'rg next' : 'rg', v: est2(r.e) } : null]; }, when: i => items[i == null ? last : i].t,
      draw: (box, pick) => K.dots(box, { items, axis: est2, H, label: 'Reported and expected earnings per share by quarter', pick }) });
  }
  function earnings() {
    const e = S.prof && S.prof.earnings; if (!e) return;
    const hist = reported(e), soon = e.next_date && e.next_date * 1000 > Date.now() - 864e5;
    show('sk-next-card', !!soon);
    if (soon) {
      const d = Math.ceil((e.next_date * 1000 - Date.now()) / 864e5);
      put($('sk-next-body'), `${topline('Next earnings')}<div class="ke-next"><div class="ke-d"><b>${day(e.next_date, { month: 'short', day: 'numeric' })}</b><span>${d > 1 ? `in ${d} days` : d === 1 ? 'tomorrow' : 'today'}${e.next_is_estimate ? ', date not confirmed' : ''}</span></div>${stats([
        stat('Quarter', e.next_quarter ? qLabel(e.next_quarter) : null), stat('Expected EPS', fin(e.eps_est) ? est2(e.eps_est) : null, fin(e.eps_low) ? `Earnings per share. Analysts’ guesses run from ${est2(e.eps_low)} to ${est2(e.eps_high)}.` : ''), stat('Expected sales', fin(e.rev_est) ? money(e.rev_est, finCur()) : null)])}</div>`);
    }
    show('sk-eps-card', hist.length > 0); if (!hist.length) return;
    chart('earnings', 'er-chart', epsFig(hist.slice(-8), e, 'Reported against expected', 270));
    put($('er-note'), hist.slice(-8).some(x => x.as_filed) ? 'Grey: as the company filed it, with one-off gains and costs that analysts leave out.' : '');
    // how often it beat, over the quarters where the expected figure is known
    const both = hist.filter(x => fin(x.actual) && fin(x.estimate) && x.estimate), beat = both.filter(x => Math.round(x.actual * 100) >= Math.round(x.estimate * 100)).length, sup = both.map(x => (x.actual - x.estimate) / Math.abs(x.estimate)).sort((a, b) => a - b), mid = sup.length % 2 ? sup[(sup.length - 1) / 2] : (sup[sup.length / 2 - 1] + sup[sup.length / 2]) / 2;
    put($('er-stats'), both.length > 1 ? stats([stat('Met or beat', `${beat} of ${both.length}`, 'Quarters with earnings at or above what analysts expected, of those where both are known.'), stat('Typical surprise', spct(mid, 1), 'The middle one of all the differences between reported and expected.', dir(mid)), stat('Biggest beat', sup[sup.length - 1] > 0 ? spct(sup[sup.length - 1], 1) : null), stat('Biggest miss', sup[0] < 0 ? spct(sup[0], 1) : null)]) : '');
    const rows = hist.slice().reverse(), SHOW = 12, shown = pastAll ? rows : rows.slice(0, SHOW);
    put($('er-more'), rows.length > SHOW ? `<button type="button" class="sk-read-more">${pastAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''); $('er-more').onclick = ev => { if (ev.target.closest('button')) { pastAll = !pastAll; earnings(); } };
    put($('sk-earn-hist'), '<thead><tr><th>Quarter</th><th>Reported on</th><th>Expected</th><th>Reported</th><th>Difference</th><th></th></tr></thead><tbody>' + shown.map(x => {
      const d = fin(x.actual) && fin(x.estimate) ? x.actual - x.estimate : null, s = d != null && x.estimate ? d / Math.abs(x.estimate) : null;
      return `<tr><td><b>${esc(qLabel(x.quarter))}</b>${x.fiscal_quarter ? `<span class="ke-fq">Fiscal ${esc(qLabel(x.fiscal_quarter))}</span>` : ''}</td><td>${x.reported ? cx.date(new Date(x.reported * 1000).toISOString()) : x.filed ? `${cx.date(x.filed)}<span class="ke-fq">Filed</span>` : NA}</td><td>${fin(x.estimate) ? est2(x.estimate) : NA}</td><td>${x.as_filed ? `<span class="ke-fq f"><span class="sk-dotted"${cx.tipAttr('From the company’s own filing. It includes one-off gains and costs that analysts leave out, so it can’t be set against the quarters above.')}>As filed</span></span>` : ''}<b>${est2(x.actual)}</b></td>
        <td class="${d > 0 ? 'sk-up' : d < 0 ? 'sk-dn' : ''}">${d == null ? NA : (d >= 0 ? '+' : '') + est2(d)}</td><td class="${d > 0 ? 'sk-up' : d < 0 ? 'sk-dn' : ''}">${s == null ? '' : spct(s, 1)}</td></tr>`; }).join('') + '</tbody>');
    show('sk-earn-hist-card', true);
  }

  // ── Financials: Dividends & buybacks ────────────────────────────────────
  function dividends() {
    const g = S.glance || {}, st = (S.prof && S.prof.stats) || {}, q = (S.stock && S.stock.quote) || {}, ser = (S.phase && S.phase.series) || [];
    const y = fin(q.dividend_yield) ? q.dividend_yield / 100 : g.div_status === 'None' ? 0 : null, bb = M('buyback_yield').value, last = ser[ser.length - 1] || {};
    const has = ser.filter(x => x.dividends || x.buybacks), word = { Grower: ['Raises its dividend', 'good'], Established: ['Steady dividend', 'fair'], Starter: ['Pays a dividend', 'fair'], Cut: ['Cut its dividend', 'bad'], None: last.buybacks > 0 ? ['Buybacks only', ''] : ['Pays nothing out', ''] }[g.div_status];
    const on = !isEtf() && (has.length > 0 || y > 0);
    show('dv-card', on); show('dv-year', has.length > 1); if (!on) return show('dv-shares', false);
    put($('dv-top'), topline('Dividends and buybacks', word && word[0], word && word[1]) + stats([
      stat('Dividend yield', fin(y) ? pct(y, 2) : null, 'A year of dividends as a share of today’s price.'), stat('Buyback yield', fin(bb) ? pct(bb, 2) : null, 'Shares bought back in the past year, minus new ones sold, as a share of the company’s value. Below zero means it sold more than it bought.'),
      stat('Dividend a share', st.dividend_rate ? '$' + st.dividend_rate.toFixed(2) : null, 'Over the next 12 months, at the current rate.'), stat('Share of profit paid out', st.payout_ratio > 0 ? pct(st.payout_ratio) : null, 'Over 100% can’t last.', st.payout_ratio > 1 ? 'dn' : ''),
      stat('Buy before', st.ex_dividend && st.ex_dividend * 1000 > Date.now() ? day(st.ex_dividend, { month: 'short', day: 'numeric', year: 'numeric' }) : null, 'The ex-dividend date: own the stock before this day to get the next payment.')]));
    if (has.length > 1) {
      const fcf = {}, cash = v => money(v, histCur()); if (histCur() === 'USD') all('A').forEach(r => { fcf[r.fiscal_year] = r.free_cash_flow; });
      const items = ser.map(x => ({ l: 'FY' + String(x.fy).slice(2), t: 'Fiscal ' + x.fy, d: x.dividends || 0, b: x.buybacks || 0, f: fcf[x.fy] })), n = items.length - 1;
      chart('dividends', 'dv-year', b => K.figure(b, { title: 'Paid to shareholders each year',
        read: i => { const r = items[i == null ? n : i], s = r.d + r.b; return [{ k: 'Dividends', sw: 'v', v: cash(r.d) }, { k: 'Buybacks', sw: 'vs', v: cash(r.b) }, r.f > 0 && s > 0 && !isBank() ? { k: 'Of free cash flow', v: pct(s / r.f), c: s > r.f ? 'dn' : '' } : null]; }, when: i => items[i == null ? n : i].t,
        draw: (box, pick) => K.cols(box, { items, mode: 'stack', series: [{ v: items.map(r => r.d), look: 'solid' }, { v: items.map(r => r.b), look: 'soft' }], axis: v => cash(v), H: 260, label: 'Dividends and buybacks by fiscal year', pick }) }));
    }
    const sh = shareRun(); show('dv-shares', sh.length > 2);
    if (sh.length > 2) chart('dividends', 'dv-shares', b => sharesFig(b, sh, 'Number of shares'));
  }
  // Share count by year: only the stretch on one share basis. The Management page draws it too
  function shareRun() {
    const sh = []; for (const x of ((S.phase && S.phase.series) || []).filter(z => z.shares > 0).reverse()) { const n = sh[0]; if (n && (n.shares / x.shares > 1.9 || n.shares / x.shares < 1 / 1.9)) break; sh.unshift(x); }
    return sh;
  }
  function sharesFig(b, sh, title) {
    const items = sh.map(x => ({ l: 'FY' + String(x.fy).slice(2), t: 'Fiscal ' + x.fy, v: x.shares })), n = items.length - 1, mid = Math.max(...sh.map(x => x.shares)), lo = Math.min(...sh.map(x => x.shares)), room = Math.max(mid - lo, mid * 0.04);
    K.figure(b, { title, tip: 'When it falls, each share owns a larger piece of the company.',
      read: i => { const r = items[i == null ? n : i], c = r.v / items[0].v - 1; return [{ k: r.t, v: K.short(r.v), d: i === 0 ? '' : `${spct(c, 1)} since fiscal ${sh[0].fy}`, dc: dir(-c) }]; },
      draw: (box, pick) => K.lines(box, { items, series: [{ v: items.map(r => r.v), look: 'main' }], axis: v => K.short(v), fmt: v => K.short(v), ends: false, zero: false, area: false, lo: lo - room * 0.35, hi: mid + room * 0.2, H: 210, label: 'Number of shares by fiscal year', pick }) });
  }

  // ── Financials: Risk ────────────────────────────────────────────────────
  // A hill of every company with named stretches under it, like the life-cycle chart. steps: [name, from, to]
  function ranked(box, { hill, steps, on, H = 270, tn = 'v', name }) {
    const [v, lo0, hi, c] = hill, lo = Math.max(lo0, steps[0][1]), cut = Math.round((lo - lo0) / (hi - lo0) * c.length), span = hi - lo;
    box.innerHTML = `<div class="kr-hill"></div><div class="kr-steps" style="grid-template-columns:${steps.map(([, a, b]) => `${((b - a) / span * 100).toFixed(3)}fr`).join(' ')}">${steps.map(([l], i) => `<div class="${i === on ? 'on ' + tn : ''}"><span>${String(i + 1).padStart(2, '0')}</span><em>${esc(l)}</em></div>`).join('')}</div>`;
    K.hill(box.firstChild, { spread: [lo, hi, c.slice(cut)], v, H: innerWidth < 760 ? 190 : H, mark: false, tone: tn, slice: on >= 0 ? [steps[on][1], steps[on][2]] : null, foot: false, wide: true, label: `${name} among all companies` });
  }
  const RISKS = [['Low', 0, 20], ['Moderate', 20, 40], ['High', 40, 60], ['Very high', 60, 100]], RISK_TN = ['good', 'ok', 'weak', 'bad'];
  function risk() {
    const g = S.glance || {}, h = S.compare && S.compare.hills && S.compare.hills.risk, k = RISKS.findIndex(r => r[0] === g.risk), f = S.ratings && S.ratings.keyn && S.ratings.keyn.failure;
    show('rk-card', !!(h && k >= 0));
    if (h && k >= 0) { put($('rk-top'), topline('How risky is it?', `${RISKS[k][0]} risk`, RISK_TN[k])); chart('risk', 'rk-hill', b => ranked(b, { hill: h, steps: RISKS, on: k, tn: RISK_TN[k], name: cx.SYM })); }
    const rows = [['vol_1y'], ['beta_1y'], ['mdd_1y'], ['mdd_5y'], ['short_float'], ...(isBank() ? [] : [['debt_ebitda'], ['int_cover'], ['altman_z']]), ['profit_years']].map(([x]) => M(x)).filter(m => m.key);
    const fail = f && f.level ? `<div class="kt-r static ${f.level === 'Low' ? 'good' : f.level === 'Elevated' ? 'ok' : f.level === 'High' ? 'weak' : 'bad'}"><span class="kt-n"><span class="sk-dotted"${cx.tipAttr('The share of companies with similar finances that were delisted within a year.')}>Chance of failing within a year</span></span><b class="kt-v">${fin(f.rate) ? (f.rate < 0.01 ? (f.rate * 100).toFixed(1) : Math.round(f.rate * 100)) + '%' : NA}</b><span class="kt-i"></span><span class="kt-w">${esc(f.level)}</span></div>` : '';
    show('rk-why', rows.length > 1);
    if (rows.length > 1) { const half = Math.ceil((rows.length + (fail ? 1 : 0)) / 2), H = `<div class="kt-h"><span class="kt-n"></span><span class="kt-c">${esc(cx.SYM)}</span><span class="kt-c i">${than()}</span><span class="kt-tl txt"><i>Riskier</i><i>Safer</i></span></div>`;
      put($('rk-body'), `<div>${H}${rows.slice(0, half).map(rowHtml).join('')}</div><div>${H.replace('kt-h"', 'kt-h second"')}${rows.slice(half).map(rowHtml).join('')}${fail}</div>`); }
    const rec = ((S.biz && S.biz.scorecard) || []).find(x => x.key === 'recession'), falls = [], facts = [];
    ((rec && rec.rows) || []).forEach(([l, t]) => { const m = /^([−-]?\+?\d+)%? vs S&P ([−-]?\+?\d+)%/.exec(t), n = x => +x.replace('−', '-') / 100; if (m) falls.push({ l, t: l, a: n(m[1]), b: n(m[2]) }); else if (!/debt/i.test(l)) facts.push([l, t]); });
    show('rk-crash', falls.length > 0);
    if (falls.length) { const n = falls.length - 1; chart('risk', 'rk-crash-fig', b => K.figure(b, { title: 'In past market crashes', read: i => { const r = falls[i == null ? n : i]; return [{ k: cx.SYM, sw: 'v', v: spct(r.a) }, { k: 'S&P 500', sw: 'g', v: spct(r.b) }]; }, when: i => falls[i == null ? n : i].l,
        draw: (box, pick) => K.cols(box, { items: falls.map(r => ({ l: box.clientWidth / falls.length < 130 ? (/\d{4}/.exec(r.l) || [r.l])[0] : r.l })), mode: 'side', series: [{ v: falls.map(r => r.a), look: 'solid', plain: true }, { v: falls.map(r => r.b), look: 'grey' }], axis: v => pct(v), H: 250, label: 'Fall of the stock and of the S&P 500 in each crash', pick }) }));
      put($('rk-facts'), facts.length ? stats(facts.map(([l, t]) => stat(esc(l), esc(t)))) : ''); }
  }

  // ── Growth ──────────────────────────────────────────────────────────────
  // The last fiscal years plus the analysts' estimates. Per-share figures from before a split (a filing's old
  // share basis) are dropped: the share count they imply jumps against the year after.
  function yearly(key, est) {
    const rows = [];
    for (const r of all('A').filter(x => x[key] != null).reverse().slice(0, 6)) {
      const nx = rows[rows.length - 1];
      if (key === 'eps_diluted' && nx && r.net_income && nx.net_income && r.eps_diluted && nx.eps_diluted) { const j = (nx.net_income / nx.eps_diluted) / (r.net_income / r.eps_diluted); if (j > 1.9 || (j > 0 && j < 1 / 1.9)) break; }
      rows.push(r);
    }
    const c = rows.reverse().map(r => ({ l: 'FY' + r.period_end.slice(2, 4), t: longLabel(r, 'A'), v: r[key], end: r.period_end })), last = c.length ? c[c.length - 1].end : '';
    const es = (((S.stock && S.stock.analysts) || {}).estimates || []).filter(e => /y$/.test(e.period) && e[est] != null && e.end_date > last), ago = es[0] && es[0][est.replace('avg', 'year_ago')];
    // Companies reporting in another currency: estimates are per ADR and in that currency, our statements per share and
    // in dollars. Sales are brought to dollars at the last fiscal year's rate; otherwise the analysts' own year-earlier
    // figure stands in for the statements.
    let rate = 1, cur = 'USD';
    if (es.length && (!c.length || finCur() !== 'USD')) {
      const near = c.length && (new Date(es[0].end_date) - new Date(last)) / 864e5 < 400;
      if (key === 'revenue' && near && ago > 0) rate = c[c.length - 1].v / ago;
      else { c.length = 0; cur = key === 'revenue' ? finCur() : K.epsCur(S.stock); const y = +es[0].end_date.slice(0, 4) - 1;
        if (fin(ago)) c.push({ l: 'FY' + String(y).slice(2), t: 'Fiscal ' + y, v: ago }); }
    }
    es.forEach(e => c.push({ l: 'FY' + e.end_date.slice(2, 4), t: 'What analysts expect', v: e[est] * rate, est: true })); c.cur = cur;
    c.forEach((x, i) => { const p = i && c[i - 1].v; x.g = p > 0 ? x.v / p - 1 : null; });
    return c;
  }
  function yearFig(title, c, f, H) {
    const n = Math.max(0, c.filter(x => !x.est).length - 1), at = i => c[i == null ? n : i];   // foreign companies can have estimates only
    return b => K.figure(b, { title, read: i => { const r = at(i); return [{ k: r.est ? 'Expected' : 'Reported', sw: r.est ? 've' : 'vs', v: f(r.v), d: gtxt(r.g), dc: gdir(r.g) }]; }, when: i => at(i).t,
      draw: (box, pick) => K.cols(box, { items: c, series: [{ v: c.map(x => x.v), look: 'soft' }], axis: f, top: i => gtxt(c[i].g), H, label: title + ' by fiscal year, with estimates', pick }) });
  }
  const GROW = { Hypergrowth: ['Hypergrowth', 'good'], Fast: ['Growing fast', 'good'], Steady: ['Growing steadily', 'fair'], Slow: ['Growing slowly', 'ok'], Shrinking: ['Shrinking', 'bad'] };
  function growth() {
    expect();
    const g = S.glance || {}, rev = isEtf() ? [] : yearly('revenue', 'rev_avg'), ep = isEtf() ? [] : yearly('eps_diluted', 'eps_avg'), w = GROW[g.growth_view] || [];
    const vs = (keys, names) => keys.map((k, i) => ({ l: names[i], t: names[i], m: M(k) })).filter(x => fin(x.m.value) && fin(x.m.median));
    const N = ['Past year', '3 years', '5 years', 'Expected'], sv = vs(['rev_growth', 'rev_3y', 'rev_5y', 'rev_fwd'], N), ev = vs(['eps_growth', 'eps_3y', 'eps_fwd'], ['Past year', '3 years', 'Expected']);
    show('gr-card', rev.length > 1 || ep.length > 1); if (rev.length < 2 && ep.length < 2) return;
    put($('gr-top'), topline('Growth', w[0], w[1]));
    const fig = (id, title, c, f) => { show(id, c.length > 1); if (c.length > 1) chart('growth', id, yearFig(title, c, f, 260)); };
    fig('gr-rev', 'Sales', rev, v => money(v, rev.cur)); fig('gr-eps', 'Earnings per share', ep, v => K.perShare(v, ep.cur));
    // a tiny base makes some growth rates huge; such a bar is cut at 300% and its number still shown in full
    const cap = v => Math.max(-1, Math.min(3, v)), cmp = (id, title, c) => { show(id, c.length > 1); if (c.length < 2) return;
      chart('growth', id, b => K.figure(b, { title, read: i => { const r = c[i || 0]; return [{ k: cx.SYM, sw: 'v', v: spct(r.m.value), c: '' }, { k: than(r.m), sw: 'g', v: spct(r.m.median) }]; }, when: i => ({ '3 years': 'A year, over 3 years', '5 years': 'A year, over 5 years', Expected: 'Expected this fiscal year' }[c[i || 0].l] || c[i || 0].l),
        draw: (box, pick) => K.cols(box, { items: c, mode: 'side', series: [{ v: c.map(x => cap(x.m.value)), look: 'solid' }, { v: c.map(x => cap(x.m.median)), look: 'grey' }], axis: v => pct(v), top: i => spct(c[i].m.value), H: 230, label: title, pick }) })); };
    cmp('gr-revvs', `Sales growth against its ${than().toLowerCase()}`, sv); cmp('gr-epsvs', `Earnings growth against its ${than().toLowerCase()}`, ev);
    [['gr-a', ['gr-rev', 'gr-eps']], ['gr-b', ['gr-revvs', 'gr-epsvs']]].forEach(([id, k]) => { const n = k.filter(x => !$(x).hidden).length; $(id).className = 'kv-grid n' + n; $(id).hidden = !n; });
  }

  // What analysts expect, as three questions. Every figure behind them is in the table below.
  let exAll = false;
  function expect() {
    const es = isEtf() ? [] : ((S.stock && S.stock.analysts) || {}).estimates || [], yr = ['0y', '+1y'].map(p => es.find(e => e.period === p)), Y = ['This year', 'Next year'].map((l, i) => yr[i] && yr[i].end_date ? `${l}, FY${yr[i].end_date.slice(2, 4)}` : l);
    const eps = v => K.perShare(v, K.epsCur(S.stock)), lbl = t => `<span class="kf-n">${esc(t)}</span>`, out = [], of = f => yr.map(e => { const v = e && f(e); return fin(v) ? v : null; }), avg = l => { const h = l.filter(fin); return h.length ? h.reduce((a, b) => a + b, 0) / h.length : null; };
    const bar = (l, v, top, c) => fin(v) ? `<div class="kb-r"><span>${esc(l)}</span><span class="kb-t"><i class="${c}" style="width:${Math.max(1.5, Math.min(100, Math.abs(v) / top * 100)).toFixed(1)}%"></i></span><b>${spct(v, Math.abs(v) < 0.0995 && top <= 0.1 ? 1 : 0)}</b></div>` : '';
    const add = (title, tip, body, n, on, tn, words) => out.push(`<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h3><div class="kb-m">${body}</div>${K.meter(n, on, tn, words[on], words[0], words[n - 1])}</div>`);
    // growth: a year, over both years; from sales, as earnings can start from next to nothing
    const sg = of(e => e.rev_growth), eg = of(e => e.eps_year_ago > 0 ? e.eps_growth : null), per = l => { const h = l.filter(x => fin(x) && x > -1); return h.length ? Math.pow(h.reduce((a, x) => a * (1 + x), 1), 1 / h.length) - 1 : null; };
    const g = fin(per(sg)) ? per(sg) : per(eg), step = (v, t) => t.findIndex(x => v < x), k = fin(g) ? step(g, [0, 0.07, 0.15, Infinity]) : -1, T4 = ['bad', 'ok', 'fair', 'good'];
    if (k >= 0) { const top = Math.max(0.1001, Math.min(1, Math.max(...sg.concat(eg).filter(fin).map(Math.abs))));
      add('Will it keep growing?', 'Growth against the year before, on average across analysts. The verdict is from sales over both years.', [['Sales', sg], ['Earnings per share', eg]].map(([n, l]) => l.some(fin) ? `<div class="ex-g">${lbl(n)}${l.map((v, i) => bar(Y[i], v, top, v < 0 ? 'neg' : 'v')).join('')}</div>` : '').join(''), 4, k, T4[k], ['Shrinking', 'Slow', 'Steady', 'Fast']); }
    // which way the estimates themselves are moving
    const mv = of(e => e.eps_90d_ago ? (e.eps_avg - e.eps_90d_ago) / Math.abs(e.eps_90d_ago) : null), m = avg(mv), up = yr.reduce((a, e) => a + ((e && e.up_30d) || 0), 0), dn = yr.reduce((a, e) => a + ((e && e.down_30d) || 0), 0);
    if (fin(m)) { const i = step(m, [-0.04, -0.01, 0.01, 0.04, Infinity]);
      add('Are they raising their numbers?', 'How the average earnings estimate has changed. Rising estimates mean analysts have become more hopeful.', `<div class="ex-g">${lbl('Earnings estimate against 90 days ago')}${mv.map((v, j) => bar(Y[j], v, 0.1, Math.abs(v) < 5e-4 ? '' : v < 0 ? 'neg' : 'gd')).join('')}</div>`
        + (up + dn ? `<div class="ex-g">${lbl('Changes in the past 30 days')}<div class="ex-ud" aria-hidden="true">${up ? `<i class="good" style="flex:${up}"></i>` : ''}${dn ? `<i class="bad" style="flex:${dn}"></i>` : ''}</div><div class="ex-e"><span><b>${up}</b> raised</span><span><b>${dn}</b> cut</span></div></div>` : ''), 5, i, ['bad', 'weak', 'ok', 'fair', 'good'][i], ['Falling', 'Edging down', 'Holding steady', 'Edging up', 'Rising']); }
    // how far apart the lowest and the highest are; the average sits in the middle, the track is 50% either side
    const rg = yr.map((e, i) => e && fin(e.eps_low) && fin(e.eps_high) && e.eps_avg ? { l: Y[i], e, a: (e.eps_low - e.eps_avg) / Math.abs(e.eps_avg), b: (e.eps_high - e.eps_avg) / Math.abs(e.eps_avg) } : null).filter(r => r && r.e.eps_analysts > 1);
    if (rg.length) { const w = avg(rg.map(r => r.b - r.a)), i = w > 0.6 ? 0 : w > 0.25 ? 1 : 2, at = v => Math.max(0, Math.min(100, 50 + v * 100)), n = Math.max(...rg.map(r => r.e.eps_analysts));
      add('How much do they agree?', 'The lowest and the highest earnings estimate, with the average marked. The further apart, the less certain the average.', lbl(`Earnings per share, ${n} analysts`) + rg.map(r => `<div class="ex-r"><span>${r.l}</span><b>${eps(r.e.eps_avg)}</b><span class="ex-t"><i style="left:${at(r.a).toFixed(1)}%;right:${(100 - at(r.b)).toFixed(1)}%"></i><u></u></span><span class="ex-e"><span>Lowest <b>${eps(r.e.eps_low)}</b></span><span>Highest <b>${eps(r.e.eps_high)}</b></span></span></div>`).join(''), 3, i, ['weak', 'ok', 'good'][i], ['Far apart', 'Some spread', 'Close']); }
    if (es.length) put($('ex-top'), topline('What analysts expect', k < 0 ? '' : ['Sales to shrink', 'Slow growth', 'Steady growth', 'Fast growth'][k], T4[k]));
    put($('ex-grid'), out.join('')); $('ex-grid').className = 'kv-grid n' + (out.length || 1); show('ex-grid', out.length > 0);
    const b = $('ex-more'); b.hidden = !out.length; b.textContent = exAll ? 'Hide every estimate' : 'Show every estimate'; b.setAttribute('aria-expanded', String(exAll)); show('ex-all', !out.length || exAll);
    b.onclick = () => { exAll = !exAll; expect(); };
  }

  // ── Valuation: Fair value ───────────────────────────────────────────────
  const VAL = { Cheap: 'good', 'Slightly cheap': 'fair', 'In line': 'ok', 'Slightly expensive': 'weak', Expensive: 'bad' };
  function valuation() {
    // every method, which of them fit this company and the middle of those come from the server (fair_value.py)
    const g = S.glance || {}, p = price(), f = (!isEtf() && S.compare && S.compare.fair) || {}, w = p ? f.models || [] : [], a = p ? f.answer : null, bank = isBank(), kind = f.kind;
    const hills = [...(kind === 'reit' ? [['p_ffo'], ['ev_ebitda'], ['pb']] : [['pe_ttm'], ['pe_fwd'], ...(M('pe_ttm').value > 0 ? [] : [['ps']]), ['fcf_yield'], ['ev_ebitda'], ['pb']])].filter(([k]) => !(bank && /fcf|ev_/.test(k))).map(([k]) => M(k)).filter(m => m.spread && fin(m.value)).slice(0, 4);
    const ws = street(p); show('vl-card', w.length > 0 || hills.length > 0 || ws);
    const up = a ? a.value / p - 1 : null;
    const say = !a ? (isEtf() ? g.val_view : '') : !a.sure ? 'Hard to say' : up > 0.25 ? 'Cheap' : up > 0.1 ? 'Slightly cheap' : up >= -0.1 ? 'In line' : up >= -0.25 ? 'Slightly expensive' : 'Expensive';
    put($('vl-top'), topline('What is it worth?', { Cheap: 'Looks cheap', Expensive: 'Looks expensive', 'In line': 'Fairly priced' }[say] || say, VAL[say] || 'ok')
      + (a ? stats([stat('Fair value', `${pm(a.value)} <small class="${dir(up)}">${spct(up)}</small>`, `${a.n > 1 ? `From ${a.n} methods that suit this company: what its industry costs, what it usually costs itself, and what its profit and cash are worth.` : 'Only one method suits this company.'} An answer far from today’s price is pulled part of the way back, because those have mostly been wrong. It is a guide, not a price target.`),
        stat('Likely range', `${pm(a.low)} to ${pm(a.high)}`, 'Wider when the methods disagree or land far from today’s price.'),
        kind === 'bank' ? stat('Cost of equity', f.cost ? pct(f.cost.cost, 1) : null, 'The yearly return its owners ask for, from bond yields and how much the stock moves with the market.')
          : stat('WACC', fin(f.wacc) ? pct(f.wacc, 1) : null, 'Weighted average cost of capital: the yearly return its owners and lenders ask for together. Higher means future profit is worth less today.')])
        : isEtf() ? '' : `<p class="vl-none">${S.compare ? 'Its figures don’t give enough to work out a fair value.' : 'Loading…'}</p>`));
    show('vl-field', !!a);
    if (a) chart('valuation', 'vl-field', b => peaks(b, { xs: w.filter(x => x.fits && x.group !== 'street').map(x => ({ v: x.value, lo: x.low, hi: x.high, name: BRIEF[x.key] || x.name, note: x.high > x.low ? `From ${pm(x.low)} to ${pm(x.high)}` : '' })), p, at: a.value, name: 'Fair value', tn: VAL[say] || 'ok', label: `What ${a.n} methods say a share is worth. Fair value ${pm(a.value)}, today ${cx.money(p)}` }));
    const how = [...methods(w.filter(x => x.group !== 'street'), p), ...behind(f, a, p)];
    show('vl-how', how.length > 0); put($('vl-m'), how.join('')); $('vl-m').className = 'kv-grid n' + Math.max(3, how.length);
    show('vl-hills', hills.length > 0);
    put($('vl-hills'), hills.length ? `<div class="kv-top"><h2 class="sk-card-title">Against its ${than().toLowerCase()}</h2></div><div class="kv-grid n${hills.length}">${hills.map(m => `<div class="kv-hill" data-m="${m.key}" tabindex="0"><span class="kf-n">${esc(m.name)}</span><div id="vl-h-${m.key}"></div></div>`).join('')}</div>` : '');
    hills.forEach(m => chart('valuation', 'vl-h-' + m.key, b => K.hill(b, { spread: m.spread, v: m.value, mid: m.median, midName: than(m), fmt: v => val(v, m.fmt), tone: tone(m), H: 170, label: m.name })));
  }
  const pm = v => v >= 100 ? cx.money(Math.round(v)).replace(/\.\d+$/, '') : cx.money(v).replace(/\.00$/, '');
  // What a share is worth in several opinions, on a scale in dollars. Each is a soft hill that peaks at its price and is as
  // wide as its own range; the outline adds them up, so it is tall where they agree. Green above today's price, red below.
  // The thick line is the gap between today and the middle one
  function peaks(box, { xs, p, at, name, tn, label }) {
    const W = Math.round(box.clientWidth), H = 172, T = 30, B = H - 30, f1 = v => v.toFixed(1); if (W < 80 || !xs.length) return;
    const all = [p, at, ...xs.map(x => x.v)], span = Math.max(Math.max(...all) - Math.min(...all), p * 0.12), wide = d => Math.max(0.055, Math.min(0.14, d / span * 0.8)) * span;
    xs = xs.map(x => ({ ...x, l: wide(x.v - x.lo), r: wide(x.hi - x.v) }));
    const lo = Math.max(0, Math.min(p - span * 0.08, ...xs.map(x => x.v - 2.3 * x.l))), hi = Math.max(p + span * 0.08, ...xs.map(x => x.v + 2.3 * x.r)), X = v => (v - lo) / (hi - lo) * W;
    const N = 120, bell = (x, v) => { const d = v - x.v, s = d < 0 ? x.l : x.r; return (x.n || 1) * Math.pow(0.055 * span / ((x.l + x.r) / 2), 0.4) * Math.max(0, Math.exp(-d * d / (2 * s * s)) - 0.034); };
    const grid = Array.from({ length: N + 1 }, (_, i) => lo + (hi - lo) * i / N), sum = grid.map(v => xs.reduce((q, x) => q + bell(x, v), 0)), tall = Math.max(...sum);
    const path = f => 'M' + grid.map((v, i) => `${f1(X(v))},${f1(B - (B - T - 6) * f(v, i) / tall)}`).join('L'), outline = path((_, i) => sum[i]), under = d => `${d}L${W},${B}L0,${B}Z`;
    const id = `${box.id}-g`, stop = (v, c) => `<stop offset="${Math.max(0, Math.min(1, X(v) / W)).toFixed(4)}" stop-color="var(--k-${c})"/>`;   // unique: a colour taken from a hidden chart draws nothing
    const xp = X(p), xa = X(at);   // today's price is named above its line and the middle one below, so they never meet
    const tag = (x, y, l, v, c) => { const e = (l.length + v.length) * 3.6 + 5; return `<text x="${f1(Math.max(e, Math.min(W - e, x)))}" y="${y}" class="t ${c}">${l} <tspan>${v}</tspan></text>`; };
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="${W}" y1="0" y2="0">${stop(p * 0.8, 'bad')}${stop(p * 0.97, 'ok')}${stop(p * 1.03, 'ok')}${stop(p * 1.2, 'good')}</linearGradient></defs>
      <path d="${under(outline)}" class="a" fill="url(#${id})"/>${xs.map((x, i) => `<path d="${under(path(v => bell(x, v)))}" class="f" data-i="${i}" fill="url(#${id})"/>`).join('')}<path d="${outline}" class="e" stroke="url(#${id})"/>
      <line x1="0" x2="${W}" y1="${B}" y2="${B}" class="kx-g z"/>${Math.abs(xp - xa) > 6 ? `<line x1="${f1(xp)}" x2="${f1(xa)}" y1="${B}" y2="${B}" class="gap ${tn}"/>` : ''}
      <line x1="${f1(xp)}" x2="${f1(xp)}" y1="20" y2="${B}" class="now"/>
      ${tag(xp, 13, 'Today', cx.money(p), '')}${tag(xa, H - 8, name, pm(at), tn)}</svg>`;
    const svg = box.firstChild, tip = document.createElement('div'); tip.className = 'pg-tip'; tip.hidden = true; box.appendChild(tip);
    const off = () => { svg.classList.remove('hot'); svg.querySelectorAll('.on').forEach(n => n.classList.remove('on')); tip.hidden = true; };
    svg.onpointermove = svg.onpointerdown = e => {
      const mx = e.clientX - svg.getBoundingClientRect().left; let i = 0; xs.forEach((x, j) => { if (Math.abs(X(x.v) - mx) < Math.abs(X(xs[i].v) - mx)) i = j; }); off();
      const x = xs[i], u = x.v / p - 1; svg.classList.add('hot'); svg.querySelector(`.f[data-i="${i}"]`).classList.add('on');
      tip.innerHTML = `<b>${esc(x.name)}</b><span>${pm(x.v)}, ${spct(u)} against today</span>${x.note ? `<small>${esc(x.note)}</small>` : ''}`; tip.hidden = false;
      const c = X(x.v); tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, c < W / 2 ? c + 14 : c - tip.offsetWidth - 14)) + 'px'; tip.style.top = '34px';
    };
    svg.onpointerleave = off;
  }
  // Wall Street next to it: a hill per target, taller where several firms give the same one
  let wsAsk = false, wsFirms = null;
  function street(p) {
    const c = (!isEtf() && S.stock && S.stock.analysts && S.stock.analysts.consensus) || {}, avg = c.target_mean, on = !!(p && avg); show('vl-ws', on); $('vl-own').parentNode.classList.toggle('solo', !on); if (!on) return on;
    const u = avg / p - 1, i = [-0.25, -0.1, 0.1, 0.25, Infinity].findIndex(x => u < x), tn = ['bad', 'weak', 'ok', 'fair', 'good'][i], many = c.target_high > c.target_low, n = c.analysts;
    put($('vl-ws-top'), topline('What does Wall Street expect?', ['A big drop', 'A drop', 'Little change', 'A rise', 'A big rise'][i], tn)
      + stats([stat('Average target', `${pm(avg)} <small class="${dir(u)}">${spct(u)}</small>`, 'Where analysts expect the price in 12 months.'), many ? stat('Range', `${pm(c.target_low)} to ${pm(c.target_high)}`, 'The lowest and the highest target.') : '', n ? stat('Analysts', String(n), 'How many of them give a target.') : '']));
    const ask = () => { if (wsAsk || !many) return; wsAsk = true; cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/forecast`).then(j => { wsFirms = j.firms || []; street(price()); }).catch(() => {}); };   // each firm's own target, once the page is seen
    const by = new Map(); (wsFirms || []).filter(f => f.target && f.target >= c.target_low * 0.99 && f.target <= c.target_high * 1.01).forEach(f => by.set(Math.round(f.target), [...(by.get(Math.round(f.target)) || []), f]));   // outside the published range: out of date
    const xs = by.size > 2 ? [...by.values()].map(l => ({ v: l[0].target, lo: l[0].target, hi: l[0].target, n: l.length, name: l.length > 2 ? `${l[0].firm} and ${l.length - 1} more` : l.map(f => f.firm).join(' and ') }))
      : [{ v: avg, lo: many ? c.target_low : avg, hi: many ? c.target_high : avg, name: 'Average target', note: many ? `From ${pm(c.target_low)} to ${pm(c.target_high)}` : '' }];
    chart('valuation', 'vl-ws-field', b => { ask(); peaks(b, { xs, p, at: avg, name: 'Average', tn, label: `Analysts’ targets, from ${pm(c.target_low || avg)} to ${pm(c.target_high || avg)}. Average ${pm(avg)}, today ${cx.money(p)}` }); });
    return on;
  }
  // The methods themselves, a card per kind. Each bar is the price a method gives, on a track that ends at today's price.
  // A formula made for another kind of company is faded, says why, and doesn't count
  const KINDS = [['industry', 'What investors usually pay', 'The price if it cost as much as its industry, or as it usually does itself.'], ['formula', 'Fair value formulas', 'What its cash, dividends or profit are worth by themselves.']];
  const BRIEF = { p_fcf: 'Free cash flow', pe_own: 'Its usual P/E', ps_own: 'Its usual P/S', dcf: 'Discounted cash flow', lynch_fv: 'Lynch' };
  function methods(w, p) {
    const by = KINDS.map(([k, l, tip]) => [k, l, tip, w.filter(x => x.group === k).sort((x, y) => y.fits - x.fits)]).filter(g => g[3].length), top = Math.min(p * 2.5, Math.max(p * 1.15, ...w.filter(x => x.fits).map(x => x.value))), W = v => Math.max(1.5, Math.min(100, v / top * 100)).toFixed(1);
    const bar = (l, v, tip, off) => `<div class="kb-r fm${off ? ' off' : ''}"><span>${tip ? `<span class="sk-dotted"${cx.tipAttr(tip)}>${esc(l)}</span>` : esc(l)}</span><span class="kb-t"><u style="width:${W(p)}%"></u><i style="width:${W(v)}%">${!off && v > p * 1.005 ? `<s style="left:${(p / Math.min(v, top) * 100).toFixed(1)}%"></s>` : ''}</i></span><b>${pm(v)}<em class="${off || Math.abs(v / p - 1) < 0.005 ? '' : dir(v / p - 1)}">${spct(v / p - 1)}</em></b></div>`;
    return by.map(([k, l, tip, xs]) => {
      const on = xs.filter(x => x.fits), vs = on.map(x => x.value).sort((x, y) => x - y), h = vs.length >> 1, u = vs.length ? (vs.length % 2 ? vs[h] : (vs[h - 1] + vs[h]) / 2) / p - 1 : null, i = u == null ? -1 : u > 0.25 ? 0 : u > 0.1 ? 1 : u >= -0.1 ? 2 : u >= -0.25 ? 3 : 4;
      const rows = xs.map(x => bar(BRIEF[x.key] || x.name, x.value, (x.fits ? '' : 'Not counted. ' + x.why + ' ') + x.what, !x.fits)).join('');
      return `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${l}</span></h3><div class="kb-m">${rows}${xs.some(x => !x.fits) ? '<p class="fm-n">Faded: not counted, made for other kinds of company.</p>' : ''}</div>${K.meter(5, i, i < 0 ? 'na' : ['good', 'fair', 'ok', 'weak', 'bad'][i], i < 0 ? 'None fits' : ['Cheap', 'Slightly cheap', 'Fairly priced', 'Slightly expensive', 'Expensive'][i], 'Cheap', 'Expensive')}</div>`; });
  }
  // What has to come true for today's price to be right, what its money earns, and how far the methods agree
  function behind(f, a, p) {
    const out = [], lbl = t => `<span class="kf-n">${esc(t)}</span>`, n = f.needs, c = f.cost, pc = v => pct(v, Math.abs(v) < 0.0995 ? 1 : 0);
    const bars = l => { l = l.filter(x => fin(x[1])); const top = Math.max(0.05, ...l.map(x => Math.abs(x[1]))); return l.map(([t, v, k, s]) => `<div class="kb-r"><span>${esc(t)}</span><span class="kb-t"><i class="${k}" style="width:${Math.max(1.5, Math.abs(v) / top * 100).toFixed(1)}%"></i></span><b>${s || pc(v)}</b></div>`).join(''); };
    const add = (title, tip, body, on, tones, words) => out.push(`<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h3><div class="kb-m">${body}</div>${K.meter(words.length, on, tones[on], words[on], words[0], words[words.length - 1])}</div>`);
    const roe = n && n.what === 'roe', dv = n && n.what === 'dividend', cmp = n ? (fin(n.expect) ? n.expect : n.past) : null;
    if (n && fin(cmp)) { const need = fin(n.need) ? n.need : n.over ? 0.6 : -0.2, d = need - cmp, e = roe ? 0.015 : 0.03;
      add(roe ? 'What return is priced in?' : 'How much growth is priced in?', roe ? 'The return on equity it would have to keep earning for today’s price to be fair.' : dv ? 'How fast its dividend would have to grow at first for today’s price to be fair.' : 'How fast its free cash would have to grow for the next 5 years, slowing after that, for today’s price to be fair.',
        lbl(roe ? 'Return on equity' : dv ? 'Dividend growth a year' : 'Growth a year') + bars([['Today’s price needs', need, 'v', fin(n.need) ? '' : n.over ? 'Over 60%' : 'Below −20%'], [roe ? 'Earned in the past year' : 'Analysts expect, sales', n.expect, 'g'], [roe ? 'Average, 5 years' : dv ? 'Past years' : 'Past 3 years, sales', n.past, 'g']]), d > e ? 0 : d < -e ? 2 : 1, ['bad', 'ok', 'good'], dv || roe ? ['More than it managed', 'About the same', 'Less than it managed'] : ['More than expected', 'As expected', 'Less than expected']); }
    if (c) { const d = c.ret - c.cost, bank = c.what === 'roe';
      add('Does it earn enough?', bank ? 'Return on equity against the return its owners ask for. Only a bank or insurer that earns more is worth more than its book value.' : 'Return on invested capital against WACC, the return its owners and lenders ask for. Growth only adds value when it earns more.',
        lbl('A year, for every $100 in the business') + bars([['It earns', c.ret, c.ret < 0 ? 'neg' : 'v', `${c.ret < 0 ? '−' : ''}$${Math.abs(c.ret * 100).toFixed(Math.abs(c.ret) < 0.0995 ? 1 : 0)}`], [bank ? 'Its owners ask for' : 'Its money costs (WACC)', c.cost, 'g', `$${(c.cost * 100).toFixed(c.cost < 0.0995 ? 1 : 0)}`]]), d < -0.01 ? 0 : d < 0.01 ? 1 : d < 0.08 ? 2 : 3, [d < -0.04 ? 'bad' : 'weak', 'ok', 'fair', 'good'], ['Less', 'About even', 'More', 'Far more']); }
    if (a && a.n > 1 && out.length < 2) { const w = f.models.filter(x => x.fits && x.group !== 'street'), hi = w.filter(x => x.value >= p).length, lo = w.length - hi, ls = w.map(x => Math.log(x.value)), mid = ls.reduce((x, y) => x + y, 0) / ls.length, s = 1.34 * Math.sqrt(ls.reduce((x, y) => x + (y - mid) ** 2, 0) / ls.length), at = v => Math.max(0, Math.min(100, 50 + (v / a.value - 1) * 62.5));
      add('How much do the methods agree?', 'The further apart they are, the less any one answer means.', `<div class="ex-g">${lbl(`${w.length} methods against today’s price`)}<div class="ex-ud" aria-hidden="true">${hi ? `<i class="good" style="flex:${hi}"></i>` : ''}${lo ? `<i class="bad" style="flex:${lo}"></i>` : ''}</div><div class="ex-e"><span><b>${hi}</b> higher</span><span><b>${lo}</b> lower</span></div></div>
        <div class="ex-g"><div class="ex-r"><span>Fair value</span><b>${pm(a.value)}</b><span class="ex-t"><i style="left:${at(a.low).toFixed(1)}%;right:${(100 - at(a.high)).toFixed(1)}%"></i><u></u></span><span class="ex-e"><span>From <b>${pm(a.low)}</b></span><span>To <b>${pm(a.high)}</b></span></span></div></div>`, s > 0.6 ? 0 : s > 0.3 ? 1 : 2, ['weak', 'ok', 'good'], ['Far apart', 'Some spread', 'Close']); }
    return out;
  }

  // ── Business: revenue lines, customers ──────────────────────────────────
  let axis = null, hot = null;
  // Keyn violet from dark to light; past the first few lines the steps stay readable on white
  const shade = (i, n) => { const t = n < 2 ? 0.25 : i / (n - 1), m = (a, b) => Math.round(a + (b - a) * t); return `rgb(${m(90, 190)},${m(28, 158)},${m(184, 246)})`; };
  function mix() {
    const b = S.biz, mx = (b && b.mix) || {}, ax = [['product', 'Products'], ['segment', 'Segments']].filter(([k]) => mx[k] && mx[k].items.length);
    show('sk-biz-mix', ax.length > 0); if (!ax.length) return;
    if (!ax.some(a => a[0] === axis)) axis = ax[0][0];
    const m = mx[axis], it = m.items, tot = b.revenue || it.reduce((a, x) => a + x.value, 0), cur = b.currency || 'USD';
    put($('bz-mix-top'), `<div class="kv-top"><h2 class="sk-card-title">Where the money comes from</h2>${ax.length > 1 ? switcher(axis, ax, 'axis') : ''}</div>`);
    put($('bz-mix'), `<div class="kmx-tot"><span>Sales, FY${esc(m.fiscal_end.slice(0, 4))}</span><b>${money(tot, cur)}</b></div><div class="kmx-s" id="bz-stream"></div><div class="kmx-l${it.some(y => fin(y.growth)) ? '' : ' ng'}">${it.map((x, i) => `<div class="kmx-r" data-i="${i}"><span class="kmx-n" title="${esc(x.label)}">${esc(x.label)}</span><b>${x.share < 0.005 ? '<1' : Math.round(x.share * 100)}%</b><span class="kmx-v">${money(x.value, cur)}</span>${it.some(y => fin(y.growth)) ? `<em class="${Math.abs(x.growth) < 0.005 ? '' : dir(x.growth)}">${fin(x.growth) ? spct(x.growth) : ''}</em>` : ''}</div>`).join('')}</div>`);
    $('bz-mix').style.setProperty('--n', it.length);
    chart('business', 'bz-stream', box => K.split(box, { rows: it, H: $('bz-mix').querySelector('.kmx-l').offsetHeight, shade: i => shade(i, it.length) }));
  }
  // Each of the hundred bars is 1% of sales. The parts come from the server without overlap, in the order they are drawn
  function customers() {
    const b = S.biz; if (!b) return;
    const c = b.buyers, parts = (c && c.parts) || [];
    show('sk-biz-cust', !!(c && (parts.length || b.form))); if (!c) return;
    const rest = 100 - parts.reduce((a, p) => a + p.pct, 0), n = Math.max(2, parts.length);
    const all = [...parts.map((p, i) => ({ ...p, bg: shade(i, n) })), ...(rest ? [{ name: parts.length ? 'Everyone else' : `No customer buys ${pct(c.none || 0.1)} or more`, pct: rest, bg: parts.length ? '' : 'var(--k-vs, #c4b0f5)' }] : [])];
    put($('sk-biz-cust-body'), `<div class="kc100" role="img" aria-label="${all.map(p => `${esc(p.name)} ${p.pct}%`).join(', ')}">${all.map((p, i) => `<i data-i="${i}"${p.bg ? ` style="background:${p.bg}"` : ''}></i>`.repeat(p.pct)).join('')}</div>
      <div class="kc100-l">${all.map((p, i) => `<span data-i="${i}"><i${p.bg ? ` style="background:${p.bg}"` : ' class="rest"'}></i><b>${parts.length ? p.pct + '%' : 'All'}</b><em>${esc(p.name)}</em></span>`).join('')}</div>`);
  }

  const VT = ['bad', 'ok', 'good'];

  // ── Business: quality ───────────────────────────────────────────────────
  // Six answers, each as one small picture of the figure behind it (the edges on the Moat page look the same)
  function quality() {
    const by = Object.fromEntries(((S.biz && S.biz.scorecard) || []).map(c => [c.key, c])), out = [];
    const num = t => { const m = /[−-]?[\d.]+/.exec(t || ''); return m ? parseFloat(m[0].replace('−', '-')) : null; };
    const row = (c, re) => (c.rows || []).find(r => re.test(r[0])), lbl = t => `<span class="kf-n">${esc(t)}</span>`;
    const bar = (l, w, v, c = 'v') => `<div class="kb-r"><span>${esc(l)}</span><span class="kb-t"><i class="${c}" style="width:${Math.max(1.5, Math.min(100, w)).toFixed(1)}%"></i></span><b>${esc(v)}</b></div>`;
    const share = (w, v, d) => `<div class="kb-share"><i style="width:${Math.max(1, Math.min(100, w)).toFixed(1)}%"></i></div><div class="kb-two"><b>${esc(v)}</b><span>${esc(d)}</span></div>`;
    const add = (c, title, body) => { if (c && body) out.push(`<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(c.tip)}>${title}</span></h3><div class="kb-m">${body}</div>${K.meter(3, c.grade == null ? -1 : c.grade, c.grade == null ? 'na' : VT[c.grade], c.grade == null ? 'No data' : c.label, (c.labels || [])[0], (c.labels || [])[2])}</div>`); };
    const rec = by.recession, pre = by.predictable, rep = by.recurring, div = by.diversified, cap = by.capital, cash = by.cash, sea = by.seasonal;
    if (rec) {
      const s = (rec.rows || []).filter(r => /sales in/i.test(r[0])), debt = row(rec, /net debt/i), run = row(rec, /runway/i), crash = (rec.rows || []).map(r => [r[0], /^([−+-]?\d+)% vs/.exec(r[1])]).filter(r => r[1]);
      add(rec, 'Recession resistance', s.length ? lbl(/industry/i.test(s[0][0]) ? 'Its industry’s sales in past recessions' : 'Sales in past recessions') + s.map(r => bar(/industry/i.test(r[0]) ? 'Industry' : r[0].replace(/sales in /i, ''), Math.abs(num(r[1])) * 2, r[1], num(r[1]) < 0 ? 'neg' : 'v')).join('') + (s.length < 2 && debt ? `<div class="kb-two"><span>${/cash/i.test(debt[1]) ? 'More cash than debt' : `Debt ${esc(debt[1])}`}</span></div>` : '')
        : crash.length ? lbl('Stock in past crashes') + crash.slice(-2).map(r => bar(r[0], Math.abs(num(r[1][1])), r[1][1] + '%', num(r[1][1]) < 0 ? 'neg' : 'v')).join('') : run ? lbl('Cash runway') + share(num(run[1]) * 10, run[1], 'at the current pace') : debt ? lbl('Net debt') + `<div class="kb-two"><b>${esc(debt[1])}</b></div>` : '');
    }
    if (pre) {
      const g = pre.growth || [], fell = row(pre, /sales fell/i), mx = Math.max(...g.map(Math.abs), 0.01), top = Math.min(mx, 0.6), peak = sea && sea.grade === 0 && row(sea, /peak/i), unit = fell && /quarter/i.test(fell[0]) ? 'quarter' : 'year', m = fell && /(\d+) of (\d+)/.exec(fell[1]);
      const lo = g.some(x => x < 0), hi = g.some(x => x > 0), z = lo && hi ? 62 : lo ? 0 : 100;   // where zero sits
      add(pre, 'Predictability', m && (g.length ? lbl(`Sales growth each ${unit}`) + `<div class="kb-gr" style="--z:${z}%">${g.map(x => { const h = Math.max(4, Math.min(1, Math.abs(x) / top) * (x < 0 ? 100 - z : z)); return `<span><i class="${x < 0 ? 'dn' : ''}" style="top:${(x < 0 ? z : z - h).toFixed(1)}%;height:${h.toFixed(1)}%"></i></span>`; }).join('')}</div>` : lbl(`Sales by ${unit}`)) + `<div class="kb-two"><b>${+m[1] ? `Fell in ${m[1]} of ${m[2]}` : `Grew all ${m[2]}`}</b><span>${unit}s${peak ? `, busiest around ${esc(peak[1])}` : ''}</span></div>`);
    }
    if (rep) { const r = (rep.rows || [])[0]; add(rep, 'Recurring revenue', rep.pair ? lbl(rep.pair.name) + pair(rep.pair) : r ? lbl(r[0]) + `<div class="kb-two"><b>${esc(r[1])}</b></div>` : ''); }
    if (div) add(div, 'Diversification', (r => r.length && lbl('Share of sales') + r.slice(0, 3).map(([l, v]) => [l, l === 'Largest region' && S.biz.top_zone > 0 ? pct(S.biz.top_zone) : v]).map(([l, v]) => bar(l.replace('Business segments', 'Lines of business').replace('Customers over 10%', 'Customers above 10%'), /%/.test(v) ? num(v) : v === 'One' ? 100 : 0, v)).join(''))(div.rows || []));
    if (cap && cap.pair) add(cap, 'Capital needs', lbl(cap.pair.name) + pair(cap.pair, v => `${(v * 100).toFixed(v < 0.0995 ? 1 : 0)}¢`));
    if (cash) { const c = row(cash, /per \$1/i), v = c && num(c[1].replace('$', '')), f = row(cash, /free cash/i); add(cash, 'Cash conversion', c && fin(v) ? lbl('Cash for every $1 of profit') + bar('Profit', 100 / Math.max(1, v), '$1.00', 'g') + bar('Cash', v / Math.max(1, v) * 100, c[1], v < 0 ? 'neg' : 'v') : f ? lbl('Last 3 years') + (cash.rows || []).map(([l, t]) => `<div class="kb-r plain"><span>${esc(l.replace(/, last 3 years/, ''))}</span><b class="${/loss|negative/i.test(t) ? 'dn' : ''}">${esc(t)}</b></div>`).join('') : ''); }
    show('sk-biz-score', out.length > 0);
    put($('sk-biz-grid'), out.join('')); $('sk-biz-grid').className = 'kv-grid n' + (out.length % 3 === 0 ? 3 : out.length % 4 === 0 ? 4 : out.length > 3 ? 3 : out.length);
  }

  // ── Business: Moat ──────────────────────────────────────────────────────
  const LEVELS = ['None', 'Thin', 'Narrow', 'Wide'], VERD = ['None', 'Some', 'Strong'];
  // The company's figure over its industry's, on one scale
  const small = v => v > 0 && v < 0.001 ? '<0.1%' : pct(v, v && Math.abs(v) < 0.01 ? 1 : 0);
  const pair = (p, f = small) => {
    const mx = p.them == null ? Math.max(Math.abs(p.me), 1) : Math.max(Math.abs(p.me), Math.abs(p.them), 0.0001);
    const bar = (n, v, c) => `<div class="kb-r"><span>${esc(n)}</span><span class="kb-t"><i class="${c}${v < 0 ? ' neg' : ''}" style="width:${Math.max(1.5, Math.abs(v) / mx * 100).toFixed(1)}%"></i></span><b>${esc(f(v))}</b></div>`;
    return bar(cx.SYM, p.me, 'v') + (p.them == null ? '' : bar(p.them_name || 'Industry', p.them, 'g'));
  };
  // The moat drawn as wide as it is: a hairline at None, opening up to Wide. The company's own stretch is filled
  function moatShape(box, score, on) {
    const n = LEVELS.length, H = innerWidth < 760 ? 170 : 240;
    box.innerHTML = `<div class="kr-hill"></div><div class="kr-steps" style="grid-template-columns:repeat(${n},1fr)">${LEVELS.map((l, i) => `<div class="${i === on ? 'on v' : ''}"><span>${String(i + 1).padStart(2, '0')}</span><em>${l}</em></div>`).join('')}</div>`;
    const el = box.firstChild, W = Math.round(el.clientWidth); if (W < 80) return;
    const half = u => 1.5 + (H / 2 - 4) * Math.pow(u, 1.8), mid = H / 2, at = Array.from({ length: 61 }, (_, i) => i / 60);
    const band = (a, b) => { const u = [a, ...at.filter(x => x > a && x < b), b], p = (x, s) => `${(x * W).toFixed(1)},${(mid + s * half(x)).toFixed(1)}`; return `M${u.map(x => p(x, -1)).join('L')}L${[...u].reverse().map(x => p(x, 1)).join('L')}Z`; };
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cx.SYM)}: ${esc(LEVELS[on])}, ${score.toFixed(1)} out of 10"><path d="${band(0, 1)}" class="kmo"/><path d="${band(on / n, (on + 1) / n)}" class="kmo on"/></svg>`;
  }
  function moat() {
    const d = S.moat; show('sk-moat-card', !!d); if (!d) return;
    if (d.score == null) { put($('mt-top'), topline('Moat', 'Too early to tell', '', `FY${d.fy}`)); return; }
    const lv = LEVELS.indexOf(d.level);
    put($('mt-top'), topline('How wide is its moat?', null, '', `FY${d.fy}`) + `<div class="sk-ph-name">${d.level === 'None' ? 'No moat' : esc(d.level)}<small>${d.score.toFixed(1)}<i>/10</i></small></div>`);
    if (lv >= 0) chart('moat', 'mt-hill', b => moatShape(b, d.score, lv));
    // the four edges, each as one picture
    const src = (d.sources || []).filter(s => s.pair && s.pair.me != null);
    show('mt-src-card', src.length > 0);
    put($('mt-src'), src.map(s => {
      // what the verdict also weighs, beyond the two bars
      const more = s.place ? ` #${s.place} of ${s.of} companies by sales.` : s.ahead && s.years.length ? ` Sales grew in ${s.years.filter(Boolean).length} of the last ${s.years.length} years.` : '';
      return `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(s.q + more)}>${esc(s.title)}</span></h3><div class="kb-m"><span class="kf-n">${esc(s.pair.name)}</span>${pair(s.pair)}</div>${K.meter(3, s.verdict, VT[s.verdict] || 'na', s.verdict == null ? 'No data' : VERD[s.verdict], 'None', 'Strong')}</div>`; }).join(''));
    $('mt-src').className = 'kv-grid n' + src.length;
    // returns against the industry: the shaded gap is the moat
    const ser = (d.series || []), known = ser.filter(r => fin(r.ret)), items = ser.map(r => ({ l: 'FY' + String(r.fy).slice(-2), t: 'Fiscal ' + r.fy })), n = ser.length - 1, clip = v => fin(v) ? Math.max(-1, Math.min(2, v)) : null;
    show('mt-ret', known.length > 1);
    if (known.length > 1) { const pp = v => pct(v); chart('moat', 'mt-ret', b => K.figure(b, { title: d.financial ? 'Profit on the owners’ money' : 'Profit on the money invested', tip: `${d.measure}: ${d.financial ? 'yearly profit as a share of the owners’ money.' : 'yearly profit as a share of all the money put into the business.'} The shaded gap is what the moat earns.`,
        read: i => { const r = ser[i == null ? n : i]; return [{ k: cx.SYM, sw: 'v', v: pp(r.ret) }, { k: 'Industry', sw: 'g', v: pp(r.ind) }]; }, when: i => items[i == null ? n : i].t,
        draw: (box, pick) => K.lines(box, { items, series: [{ name: cx.SYM, v: ser.map(r => clip(r.ret)), look: 'main' }, { name: 'Industry', v: ser.map(r => clip(r.ind)), look: 'grey' }], gap: true, axis: pp, fmt: pp, H: 300, label: `${d.measure} by year, against the industry`, pick }) })); }
    cx.lockNote($('mt-ret'), 'sk-moat-lock', 'full_history', d.history && d.history.hidden > 0 ? { title: `Showing the last ${d.history.years} years`, body: 'The full record is part of Keyn Unlocked.' } : null);
    // which way it is going: each lead over the last 6 years. The colour is the verdict: 3-year averages for the leads, 3 years apart for the share
    const dn = d.direction, NM = { ret: ['Return lead over its industry', 'Green or red when the average of the last 3 years moved 3 points or more from the 3 years before.'], gm: ['Gross margin lead', 'Green or red when the average of the last 3 years moved 2 points or more from the 3 years before.'], share: ['Share of industry sales', 'Green or red when the share moved by a tenth or more, and at least half a point, from 3 years ago.'] };
    const pts = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)} pts`, nums = ((dn && dn.nums) || []).filter(x => x.years && x.years.length > 1);
    show('mt-dir', nums.length > 0);
    if (nums.length) {
      put($('mt-dir-top'), topline('Is the moat growing?', dn.level, { Widening: 'good', Stable: 'ok', Narrowing: 'bad' }[dn.level]));
      const views = nums.map(({ key, move, years }) => {
        const f = key === 'share' ? v => pct(v, v < 0.1 ? 1 : 0) : pts, vs = years.map(r => r.v), hi = Math.max(...vs, 0), lo = Math.min(...vs, 0), a = years[0], z = years[years.length - 1];
        const y = v => +(8 + (hi - v) / (hi - lo || 1) * 84).toFixed(1), xy = years.map(r => [+((r.fy - a.fy) / (z.fy - a.fy) * 100).toFixed(1), y(r.v)]), line = K.curve(xy), end = r => `<b>${f(r.v)}</b><em>FY${r.fy}</em>`;
        return { xy, end: years.map(end), html: `<div class="kd"><span class="kf-n"><span class="sk-dotted"${cx.tipAttr(NM[key][1])}>${NM[key][0]}</span></span><div class="kd-p ${['bad', 'ok', 'good'][move + 1]}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${esc(NM[key][0])}. ${years.map(r => `FY${r.fy}: ${f(r.v)}`).join(', ')}"><path class="a" d="${line}V${y(0)}H0Z"/><path class="z" d="M0,${y(0)}H100"/><path class="l" d="${line}"/></svg><u></u><i></i><div class="kd-v"></div></div></div>` };
      });
      put($('mt-dir-body'), views.map(v => v.html).join(''));
      // the year under the pointer: a dot on the curve, and its figure at the foot of the line through it
      $('mt-dir-body').querySelectorAll('.kd').forEach((el, k) => {
        const { xy, end } = views[k], n = xy.length, box = el.querySelector('.kd-p'), now = box.querySelector('.kd-v');
        K.track(box, n, x => { const at = x / box.clientWidth * 100; return xy.reduce((b, p, i) => Math.abs(p[0] - at) < Math.abs(xy[b][0] - at) ? i : b, 0); }, i => {
          box.classList.toggle('on', i != null); if (i == null) return;
          box.style.setProperty('--x', xy[i][0] + '%'); box.style.setProperty('--y', xy[i][1] + '%');
          now.innerHTML = end[i];   // centred on the line, but never past the chart's sides
          const W = box.clientWidth, w = now.offsetWidth; now.style.left = Math.max(-5, Math.min(W + 5 - w, xy[i][0] / 100 * W - w / 2)) + 'px';
        });
      });
      $('mt-dir-body').className = 'kv-grid n' + nums.length;
    }
    const peers = (d.peers || []).filter(p => fin(p.score)); show('mt-peers', peers.length > 1);
    if (peers.length > 1) { const me = Math.max(0, peers.findIndex(p => p.self)); chart('moat', 'mt-peers', b => K.figure(b, { title: 'Against its closest rivals',
        read: i => { const p = peers[i == null ? me : i]; return [{ k: p.symbol, sw: p.self ? 'v' : 'g', v: p.score.toFixed(1), d: p.level === 'None' ? 'No moat' : p.level }]; }, when: i => short((peers[i == null ? me : i] || {}).name),
        draw: (box, pick) => { K.cols(box, { items: peers.map(p => ({ l: p.symbol })), series: [{ v: peers.map(p => p.self ? p.score : null), look: 'solid' }, { v: peers.map(p => p.self ? null : p.score), look: 'grey' }].map(s => s), axis: v => String(v), top: i => peers[i].score.toFixed(1), H: 230, label: 'Moat score of the closest rivals', pick });
          const svg = box.querySelector('svg'); if (svg) { svg.style.cursor = 'pointer'; svg.onclick = e => { const x = Math.floor((e.clientX - svg.getBoundingClientRect().left) / ((svg.clientWidth - (svg.clientWidth < 460 ? 42 : 52)) / peers.length)), p = peers[x]; if (p && !p.self) location.href = `stock.html?s=${encodeURIComponent(p.symbol)}#moat`; }; } } })); }
  }
  const short = s => (s || '').replace(/\s*\(.*$/, '').replace(/\s+(American Depositary|Common Stock|Ordinary Shares).*$/i, '').replace(/\s+-\s+Class .*$/i, '').replace(/,? (Inc\.?|Corporation|Corp\.?|Incorporated|Ltd\.?|plc|N\.V\.|S\.A\.)$/i, '');

  // ── Business: Phase > How we know ───────────────────────────────────────
  // One row per question: the yearly figures as a small curve, then the answer on a four-step scale
  function phase() {
    const d = S.phase; if (!d) return;
    const now = d.now || {}, rows = d.series || [], out = [], idx = (t, v) => t.findIndex(x => v < x), cur = d.currency || 'USD', T4 = ['bad', 'ok', 'fair', 'good'];
    const back = rows.length >= 4 ? rows[rows.length - 4] : null, ev = Object.fromEntries((d.evidence || []).map(([k, v, n]) => [k, [v, n]]));
    const add = (q, key, f, words, on, tn, tip, name) => out.push({ q, key, f, words, on, tn: tn || T4[on], tip, name });
    const m = v => money(v, cur), p = v => pct(v);
    if ((ev['Sales growth'] || ev['Profit growth']) && fin(now.g)) { const what = ev['Profit growth'] ? 'Profit' : 'Sales'; add('Is it still growing fast?', 'growth', v => spct(v), ['Shrinking', 'Slow', 'Steady', 'Fast'], idx([0, 0.07, 0.15, Infinity], now.g), '', `${what} growth each year.`, `${what} growth`); }
    if (fin(now.om)) add('Is it profitable?', 'margin', p, ['Losing money', 'Thin', 'Healthy', 'High'], idx([0, 0.08, 0.2, Infinity], now.om), '', `${d.financial ? 'Profit' : 'Operating profit'} as a share of sales.`, d.financial ? 'Profit margin' : 'Operating margin');
    if (!d.financial && fin(now.fcf)) add('Does it make more cash than it spends?', 'fcf', p, ['Burning cash', 'Thin', 'Healthy', 'High'], idx([0, 0.08, 0.2, Infinity], now.fcf), '', 'Free cash flow as a share of sales.', 'Free cash flow margin');
    if (rows.some(r => r.buybacks != null || r.dividends != null || r.shares != null)) {
      const bb = rows.slice(-3).reduce((a, r) => a + (r.buybacks || 0), 0), sh = rows.map(r => r.shares), a = sh[sh.length - 1], b = sh.length >= 4 ? sh[sh.length - 4] : null, ch = a && b ? a / b - 1 : null;
      const on = bb <= 0 ? 0 : ch == null ? 2 : ch > 0.005 ? 1 : ch >= -0.005 ? 2 : 3;
      add('Is it buying back stock?', 'buybacks', m, ['No', 'Less than it issues', 'Holding steady', 'Shares falling'], on, on === 0 ? 'na' : T4[on], `Money spent on its own shares each year.${ch == null ? '' : ` The number of shares went ${ch < 0 ? 'down' : 'up'} ${pct(Math.abs(ch), 1)} in 3 years.`}`, 'Buybacks');
      const last = rows[rows.length - 1], dn = last.dividends || 0, dt = back ? back.dividends || 0 : 0, r = dn && dt ? dn / dt - 1 : null, o2 = !dn ? 0 : r == null ? 3 : r < -0.1 ? 1 : r > 0.1 ? 3 : 2;
      add('Does it pay a dividend?', 'dividends', m, ['No', 'Cut', 'Steady', 'Growing'], o2, ['na', 'bad', 'fair', 'good'][o2], 'Dividends paid each year.', 'Dividends');
    }
    show('sk-ph-proof', out.length > 0);
    put($('sk-ph-grid'), out.map((t, i) => `<div class="kq"><div class="kq-q">${esc(t.q)} ${info(t.tip, rows.slice(-6).reverse().filter(r => r[t.key] != null).map(r => ['Fiscal ' + r.fy, t.f(r[t.key])]))}</div><div class="kq-c" id="ph-c${i}"></div>${K.meter(4, t.on, t.tn, t.words[t.on], t.words[0], t.words[3])}</div>`).join(''));
    out.forEach((t, i) => chart('phase', 'ph-c' + i, b => tiny(b, rows.slice(-8), t)));
    cx.lockNote($('sk-ph-grid'), 'sk-ph-lock', 'full_history', d.history && d.history.hidden > 0 ? { title: `Based on the last ${d.history.years} years`, body: 'The full record is part of Keyn Unlocked.' } : null);
  }
  function tiny(box, rows, t) {
    const v = rows.map(r => r[t.key]), some = v.some(x => fin(x) && x !== 0);
    if (!some || v.filter(fin).length < 2) return put(box, '');
    box._h = null; box.innerHTML = '<div class="kq-g"></div><div class="kq-r"></div>';
    const n = v.length - 1, rd = box.lastChild, say = i => { const k = i == null ? n : i; rd.innerHTML = `<b>${fin(v[k]) ? t.f(v[k]) : NA}</b><span>FY${String(rows[k].fy).slice(-2)}</span>`; };
    say(null);
    const vs = v.filter(fin), cap = t.key === 'growth' ? Math.min(Math.max(...vs), 3) : undefined;   // one huge year must not flatten the rest
    K.lines(box.firstChild, { items: rows.map(() => ({ l: '' })), series: [{ v, look: 'main' }], ends: false, H: 74, hi: cap, label: t.name + ' by year', pick: say });
  }

  // ── Driver ──────────────────────────────────────────────────────────────
  const PAGES = [overview, mix, customers, quality, moat, phase, summary, statements, ratios, earnings, dividends, risk, growth, valuation];
  function sync() { S = cx.get(); if (S.compare !== cmpSeen) { cmpSeen = S.compare; byKey = {}; ((S.compare && S.compare.groups) || []).forEach(g => g.rows.forEach(m => { byKey[m.key] = m; })); } }
  function render() { if (!cx) return; sync(); (cx.isOther ? [overview] : PAGES).forEach(f => { try { f(); } catch (e) { console.error('[stock-views]', f.name, e); } }); }   // one page's bad data must not take down the rest
  function draw(page) { if (!cx) return; Object.entries(drawn).forEach(([id, [p, fn]]) => { const b = $(id); if (p === page && b && b.offsetParent) try { fn(b); } catch (e) { console.error('[stock-views]', id, e); } }); }
  window.KeynViews = {
    init(c) {
      cx = c; K.card(lookup);
      document.addEventListener('click', e => {
        const p = e.target.closest('[data-period]'), a = e.target.closest('[data-axis]'), l = e.target.closest('[data-line]'), f = e.target.closest('[data-finall]'), o = e.target.closest('[data-ovp]');
        if (o) { ovp = o.dataset.ovp; pin = null; books(); }
        if (p) { period = p.dataset.period; finAll = false; summary(); statements(); draw('summary'); draw('statements'); } else if (a) { axis = a.dataset.axis; mix(); draw('business'); }
        else if (l) { line = l.dataset.line; statements(); draw('statements'); if (!e.target.closest('td:not(:first-child)')) K.tapCard(document.querySelector(`[data-m="fin:${line}"]`)); } else if (f) { finAll = !finAll; statements(); draw('statements'); }
        if (p || a || l || o) { const k = p ? 'period' : a ? 'axis' : o ? 'ovp' : 'line', q = (p || a || l || o).dataset[k], b = [...document.querySelectorAll(`[data-${k}="${q}"]`)].find(x => x.offsetParent); if (b && e.detail === 0) (b.querySelector('button') || b).focus(); }   // the keyboard stays on what it pressed
      });
      // pointing at a line lights up its stream or its bars
      document.addEventListener('pointerover', e => {
        const r = e.target.closest('.kmx-r,.kmx-s g[data-i],.kc100-l [data-i],.kc100 [data-i]'), box = r && r.closest('.kmx,.kbc');
        if (hot && hot !== box) { hot.removeAttribute('data-hot'); hot.querySelectorAll('.hot').forEach(x => x.classList.remove('hot')); hot = null; }
        if (!box) return;
        hot = box; box.setAttribute('data-hot', ''); box.querySelectorAll('[data-i]').forEach(x => x.classList.toggle('hot', x.dataset.i === r.dataset.i));
      });
    },
    render, draw, parts: { topline, stat, stats, shareRun, sharesFig }, prices: () => perf && perf.a, loadPrices: () => { loadPerf(); return perfReq || Promise.resolve(); },
    open(page) { if (!cx) return; sync(); if (page === 'overview') loadPerf(); draw(page); },
  };
})();
