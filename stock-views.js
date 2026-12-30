/**
 * Stock page: what each page shows (window.KeynViews), drawn with stock-kit.js.
 *
 *   Overview                          what is left of each sale, period by period
 *   Business                          revenue lines, customers; Moat; Phase > How we know
 *   Financials                        Statements, Ratios, Earnings, Dividends & buybacks, Risk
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
  const topline = (title, word, tn, note = '') => `<div class="kv-top"><h2 class="sk-card-title">${K.said(title, tn)}</h2>${word ? `<b class="kv-word ${tn || ''}">${esc(word)}</b>` : ''}${note ? `<span class="sk-card-note">${note}</span>` : ''}</div>`;
  const stat = (l, v, tip, c = '') => v == null || v === '' || v === NA ? '' : `<div class="kv-s"><span class="kv-sl">${tip ? `<span class="sk-dotted"${cx.tipAttr(tip)}>${l}</span>` : l}</span><b class="${c}">${v}</b></div>`;
  const stats = list => { const h = list.filter(Boolean); return h.length ? `<div class="kv-stats n${h.length}">${h.join('')}</div>` : ''; };
  const switcher = (cur, list, attr) => `<span class="kv-sw" role="group">${list.map(([k, l]) => `<button type="button" data-${attr}="${k}" aria-pressed="${k === cur}" class="${k === cur ? 'on' : ''}">${l}</button>`).join('')}</span>`;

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
    if (key.startsWith('biz:')) return bizCard(key.slice(4));
    if (key.startsWith('mt:')) return moatCard(key.slice(3));
    if (key.startsWith('ph:')) return proofCard(proofs(), key.slice(3));
    if (/^(dv|si|rk|gr):/.test(key)) return proofCard(made[key.slice(0, 2)] || [], key.slice(3));
    if (key.startsWith('mg:')) return window.KeynPages.card(key.slice(3));
    if (key === 'failure') { const f = fails(); return f && proofCard([{ key, name: f.name, say: 'The share of companies with similar finances that were delisted within a year.', card: [['Level', f.level]] }], key); }
    const m = M(key); return m.key ? metricCard(m, '', '', m.rule) : null;
  }

  // ── Overview ────────────────────────────────────────────────────────────
  let dayCloses = null, pricesReq = null;
  const closes = j => { const r = j && j.chart && j.chart.result && j.chart.result[0]; if (!r) return []; const c = r.indicators.quote[0].close || []; const p = (r.timestamp || []).map((t, i) => [t * 1000, c[i]]).filter(x => fin(x[1])), m = r.meta || {}, t = m.regularMarketTime * 1000;
    if (p.length && fin(m.regularMarketPrice) && t > p[p.length - 1][0] + 6 * 36e5) p.push([t, m.regularMarketPrice]);   // the last day's bar can come without a close
    return p; };
  function loadPrices() {
    if (pricesReq || cx.isKeyn) return;
    pricesReq = cx.getJSON(`/api/chart?symbol=${encodeURIComponent(cx.SYM)}&interval=1d&range=20y`).then(closes)
      .then(p => { dayCloses = p; cx.changed(); }).catch(() => { pricesReq = null; });
  }
  function overview() {
    if (!cx.isOther) books();
  }
  // The Overview's one picture of the money: a sale and what is left of it on top, and under it a bar for each period.
  // Violet is what the company keeps, grey what it spends. Pointing at a period puts it on top; a click leaves it there.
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

  // profit or loss from something other than sales (a bitcoin holding) says nothing about a sale
  const apart = r => !(r.revenue > 0) || Math.max(Math.abs(r.net_income || 0), Math.abs(r.operating_income || 0)) > 3 * r.revenue;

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
    put($('sk-fin-table'), `<thead><tr><th></th><th class="sp"></th>${head.map((h, i) => `<th title="${esc(longLabel(rows[i], period))}">${K.from(filingOf(rows[i].period_end), esc(h))}<div class="sk-th-sub">${cx.date(rows[i].period_end, { month: 'short', year: 'numeric' })}</div></th>`).join('')}</tr></thead><tbody>`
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
  const ledgerTop = (title, gs) => { const c = S.compare; return `<div class="kv-top"><h2 class="sk-card-title">${title}</h2><span class="kt-key" aria-hidden="true"><i class="bad"></i>Worst<span></span>Best<i class="good"></i></span></div><p class="kv-sub">Against ${c.peers} ${c.kind === 'sector' ? 'companies in the ' + esc(c.group) + ' sector' : 'companies in ' + esc(c.group)}${gs.some(g => g.rows.some(m => m.of)) ? ', * against its sector' : ''}</p>`; };
  function ratios() {
    const c = S.compare, gs = c && c.groups ? c.groups.filter(g => g.key !== 'risk') : [];
    show('rt-card', gs.length > 0); if (!gs.length) return;
    put($('rt-top'), ledgerTop('Key statistics', gs));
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
  let pastOpen = false;
  // Where each report can be read: /api/stock/<sym>/reports has the filing behind a quarter and the release of the day
  let reports = null, reportsReq = null;
  function loadReports() {
    if (reportsReq || cx.isOther || isEtf()) return;
    reportsReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/reports`).then(j => { reports = j; earnings(); statements(); }).catch(() => {});   // without it the tables have no links
  }
  const release = x => { const at = x.reported && reports && new Date(x.reported * 1000).toISOString().slice(0, 10), r = at && reports.releases.find(f => Math.abs(Date.parse(f.filed) - Date.parse(at)) < 2.5 * 864e5); return r ? r.url : null; };
  const report = x => { const f = reports && reports.filings.find(r => r.quarter === x.quarter); return f ? f.url : release(x); };
  const filingOf = end => { const f = reports && reports.filings.find(r => Math.abs(Date.parse(r.period) - Date.parse(end)) < 8 * 864e5); return f ? f.url : null; };
  // The last reports against what analysts expected, and beside them the next one. The table of all of them opens on
  // request, on the Earnings page alone: from the page with every section the button leads there
  function earnings() {
    const alone = location.hash === '#earnings'; if (!alone) pastOpen = false;
    const e = S.prof && S.prof.earnings, hist = reported(e), soon = e && e.next_date * 1000 > Date.now() - 864e5, wait = soon && fin(e.eps_est) && !hist.some(x => x.quarter === e.next_quarter && fin(x.actual));
    show('er-card', soon || hist.length > 0); show('er-graph', hist.length > 0); $('er-two').className = 'fs' + (hist.length ? '' : ' n1'); if (!soon && !hist.length) return show('er-past', false);
    const cent = v => fin(v) ? Math.round(v * 100) / 100 : null, both = hist.filter(x => fin(x.actual) && fin(x.estimate)), won = both.filter(x => cent(x.actual) >= cent(x.estimate)).length, beat = won / (both.length || 1);   // compared as they are shown, to the cent
    const [title, tn] = both.length < 4 ? ['Reported against expected', ''] : beat < 0.4 ? [`${cx.SYM} *often misses* forecasts`, 'bad'] : beat < 0.6 ? [`${cx.SYM} beats forecasts *half the time*`, 'ok'] : beat < 0.75 ? [`${cx.SYM} *often beats* forecasts`, 'good'] : [`${cx.SYM} *usually beats* forecasts`, 'good'];
    put($('er-top'), topline(title, '', tn));
    const d = soon ? Math.max(0, Math.ceil((e.next_date * 1000 - Date.now()) / 864e5)) : 0, row = (l, v, sub, c = '') => `<div><span>${l}${sub ? `<small>${sub}</small>` : ''}</span><b class="${c}">${v}</b></div>`;
    put($('er-side'), (soon ? row('Next report', day(e.next_date, { month: 'short', day: 'numeric' }), (d > 1 ? `In ${d} days` : d ? 'Tomorrow' : 'Today') + (e.next_is_estimate ? ', not confirmed' : ''), 'v') : '') + (wait ? row('Expected earnings', est2(e.eps_est), 'Per share') : '') + (soon && fin(e.rev_est) ? row('Expected sales', money(e.rev_est, finCur()), e.next_quarter ? qLabel(e.next_quarter) : '') : '')
      + (both.length > 1 ? row('Met or beat', `${won} of ${both.length}`, 'Past reports') : '') + (hist.length ? `<button type="button"${alone ? ` aria-expanded="${pastOpen}" aria-controls="er-past"` : ''}><span>${pastOpen ? 'Close the table' : 'See every report'}</span><i aria-hidden="true"></i></button>` : ''));
    $('er-side').onclick = ev => { if (ev.target.closest('button')) { const open = !pastOpen; if (location.hash !== '#earnings') cx.goTo('earnings'); pastOpen = open; earnings(); $('er-side').querySelector('button').focus({ preventScroll: true }); } };
    show('er-past', pastOpen && hist.length > 0); if (!hist.length) return;
    chart('earnings', 'er-chart', b => {
      const small = b.clientWidth < 600, items = hist.slice(-Math.min(12, Math.floor(b.clientWidth / (small ? 58 : 66)) - 1)).map(x => ({ l: small || b.clientWidth < 1000 ? qLabel(x.quarter).replace(' 20', ' ’') : qLabel(x.quarter), t: qLabel(x.quarter), e: cent(x.estimate), a: cent(x.actual) })); if (wait) items.push({ l: qLabel(e.next_quarter).replace(' 20', ' ’') || 'Next', t: qLabel(e.next_quarter) || 'Next', e: e.eps_est, a: null });
      const key = (c, t) => `<span><i class="${c}"></i>${t}</span>`, had = f => items.some(r => fin(r.a) && f(r)), rest = key('ring', 'Expected') + (had(r => fin(r.e) && r.a >= r.e) ? key('good', 'Met or beat') : '') + (had(r => fin(r.e) && r.a < r.e) ? key('bad', 'Missed') : '') + (had(r => !fin(r.e)) ? key('none', 'No forecast') : '');
      put($('er-key'), rest);
      K.dots(b, { items, fmt: est2, H: small ? 280 : 372, label: 'Reported and expected earnings per share by quarter', pick: i => { const r = items[i]; put($('er-key'), i == null ? rest : `<b>${esc(r.t)}</b>` + (fin(r.a) ? key(!fin(r.e) ? 'none' : r.a < r.e ? 'bad' : 'good', `Reported <b>${est2(r.a)}</b>`) : '') + (fin(r.e) ? key(fin(r.a) ? 'ring' : 'ring next', `Expected <b>${est2(r.e)}</b>`) : '')); } });
    });
    const rows = hist.slice().reverse();
    put($('sk-earn-hist'), '<thead><tr><th>Quarter</th><th>Reported on</th><th>Expected</th><th>Reported</th><th>Difference</th><th></th></tr></thead><tbody>' + rows.map(x => {
      const d = fin(x.actual) && fin(x.estimate) ? Math.round((cent(x.actual) - cent(x.estimate)) * 100) / 100 : null, s = d && x.estimate ? (x.actual - x.estimate) / Math.abs(x.estimate) : null;
      return `<tr${K.src(report(x))}><td>${K.from(report(x), `<b>${esc(qLabel(x.quarter))}</b>`)}${x.fiscal_quarter ? `<span class="ke-fq">Fiscal ${esc(qLabel(x.fiscal_quarter))}</span>` : ''}</td><td>${x.reported ? K.from(release(x), cx.date(new Date(x.reported * 1000).toISOString()), 'Open the results as the company announced them') : x.filed ? `${cx.date(x.filed)}<span class="ke-fq">Filed</span>` : NA}</td><td>${fin(x.estimate) ? est2(x.estimate) : NA}</td><td>${x.as_filed ? `<span class="ke-fq f"><span class="sk-dotted"${cx.tipAttr('From the company’s own filing. It includes one-off gains and costs that analysts leave out, so it can’t be set against the quarters above.')}>As filed</span></span>` : ''}<b>${est2(x.actual)}</b></td>
        <td class="${d > 0 ? 'sk-up' : d < 0 ? 'sk-dn' : ''}">${d == null ? NA : (d > 0 ? '+' : '') + est2(d)}</td><td class="${d > 0 ? 'sk-up' : d < 0 ? 'sk-dn' : ''}">${s == null ? '' : spct(s, 1)}</td></tr>`; }).join('') + '</tbody>');
  }

  // ── Financials: Dividends & buybacks ────────────────────────────────────
  // What a share was paid each year and what the next 12 months pay at today's rate; beside it what an owner asks next:
  // the yield, whether the dividend grows, whether the business can afford it, and the buybacks. A company without a
  // dividend shows its buybacks instead
  function dividends() {
    const st = (S.prof && S.prof.stats) || {}, q = (S.stock && S.stock.quote) || {}, ph = S.phase || {}, ser = ph.series || [], z = ser[ser.length - 1], cash = v => money(v, histCur()), live = S.live || {}, code = q.currency || live.currency || 'USD', pence = code === 'GBp' ? 100 : 1, each = v => v ? K.perShare(v, pence > 1 ? 'GBP' : code) : 'None', short = t => day(t, { month: 'short', day: 'numeric' });
    const yr = ((S.prof && S.prof.dividends) || []).map(([y, v, , , r]) => ({ y, v: v && v / pence, r: (r || v) && (r || v) / pence })), last = yr[yr.length - 1], uneven = (((S.prof && S.prof.dividends) || [])[0] || [])[5] && last.v > 0, near = !last || !last.v || (st.dividend_rate / last.v < 4 && st.dividend_rate / last.v > 0.25), at = st.dividend_rate > 0 && near && !uneven ? st.dividend_rate : null;
    const abroad = !q.price, now = q.price || live.price / pence, yld = uneven ? now > 0 ? last.v / now : null : !abroad ? q.dividend_yield / 100 : live.price > 0 ? (at || (last && last.v) || 0) / (live.price / pence) : null, paying = yld > 0, rate = paying ? at : null;   // a listing abroad comes without the nightly quote
    const mine = yr.some(r => r.v) && yr.length + (rate ? 1 : 0) > 1, bought = ser.some(r => r.buybacks > 0), on = !isEtf() && !!S.prof && (mine || paying || bought); show('dv-card', on); if (!on) return;
    // three years of growth, without special payments; a shorter record is new, and a rate well below the last year a cut
    const full = yr.filter(r => r.v), then = full.length > 3 ? full[full.length - 4].r : null, g = then && last.v ? Math.pow(last.r / then, 1 / 3) - 1 : null, way = rate && last && last.r && rate < last.r * 0.9 ? 'cut' : !fin(g) ? 'new' : g > 0.015 ? 'rising' : g < -0.02 ? 'cut' : 'steady', gone = mine && !paying && !last.v;
    // the share of free cash flow that went to dividends; of profit for banks, and where most years leave no cash after building
    const paid = ser.filter(r => r.dividends > 0), free = r => fin(r.ocf) ? r.ocf - (r.capex || 0) : null, byCash = !ph.financial && paid.filter(r => free(r) > 0).length > paid.length / 2, base = z && (byCash ? free(z) : z.profit), part = z && z.dividends > 0 && fin(base) ? base > 0 ? z.dividends / base : Infinity : null, ok = part <= 1;
    const two = (a, ta, link, b, tb, end) => `<div class="kv-top"><h2 class="sk-card-title">The dividend is <b class="kv-said ${ta}">${a}</b>${link}<b class="kv-said ${tb}">${b}</b>${end}</h2>`, next = q.div_pay_date && Date.parse(q.div_pay_date), when = !paying ? '' : st.ex_dividend * 1000 > Date.now() ? `Buy before ${short(st.ex_dividend)} for the next payment` : next > Date.now() ? `Next payment ${cx.date(q.div_pay_date, { month: 'short', day: 'numeric' })}` : '';
    put($('dv-top'), paying && mine && way !== 'cut' && part != null ? two(way, 'good', ok ? ' and ' : ', but ', ok ? 'covered' : 'not covered', ok ? 'good' : 'bad', ` by ${byCash ? 'cash' : 'profit'}`) + (when ? `<span class="sk-card-note">${when}</span>` : '') + '</div>'
      : topline(...(gone ? ['The dividend was *stopped*', '', 'bad'] : paying ? way === 'cut' && mine ? ['The dividend was *cut*', '', 'bad'] : mine ? [`The dividend is *${way}*`, '', 'good'] : [`${cx.SYM} *pays* a dividend`, '', 'good'] : z && z.buybacks > 0 ? ['Shareholders get *buybacks* but no dividend', '', 'ok'] : ['Shareholders are paid *nothing*', '', 'ok']), when));
    // the title in three graphs: what a share is paid, whether the cash covers it, and the buybacks
    const l = [], sh = shareRun(), sh0 = sh[Math.max(0, sh.length - 4)], c = sh.length > 2 ? sh[sh.length - 1].shares / sh0.shares - 1 : null, from = f => ser.slice(Math.max(0, ser.findIndex(f))), at0 = r => ({ l: '’' + String(r.fy).slice(2), t: `Fiscal ${r.fy}` }), n0 = yr.length - 1;
    if (mine) l.push({ key: 'div', name: 'Dividend per share', word: paying ? `${pct(yld, 1)} yield` : 'None', tone: paying ? 'v' : 'bad', card: ['What one share was paid in each calendar year, and what the next 12 months pay at today’s rate.', [['Dividend yield', paying ? pct(yld, 1) : 'None'], ...(M('div_yield').median > 0.0005 ? [[`${than(M('div_yield'))} yield`, pct(M('div_yield').median, 1)]] : []), ...(fin(g) ? [['Growth a year, over 3 years', spct(g, 1)]] : [])]],
      g: { fmt: each, key: [['v', String(last.y), each(last.v)], ...(rate ? [['l', 'Next 12 months', each(rate)]] : [])], items: [...yr.map(r => ({ l: '’' + String(r.y).slice(2), t: String(r.y), bars: [{ n: '', c: 'v', v: r.v }], told: [['v', '', r.v == null ? 'Some payments are missing' : each(r.v)]] })), ...(rate ? [{ l: 'Next', t: 'Next 12 months', bars: [{ n: '', c: 'l', v: rate }], told: [['l', '', each(rate)]] }] : [])] } });
    const what = paid.length ? 'dividends' : 'buybacks', since = from(r => r[what] > 0), cs = since.length < 5 ? ser : since, src = r => ph.financial || (paid.length && !byCash) ? r.profit : free(r), name = ph.financial || (paid.length && !byCash) ? 'Profit' : 'Free cash flow', none = !z || !z[what], used = z && src(z) > 0 ? (z[what] || 0) / src(z) : null;
    if (cs.length > 1 && cs.some(r => fin(src(r)))) l.push({ key: 'cover', name: `${paid.length ? 'Dividend' : 'Buybacks'} against ${name === 'Profit' ? 'profit' : 'cash'}`, word: none ? 'None last year' : fin(used) ? `${pct(used)} paid out` : 'Not covered', tone: none ? '' : used <= 1 && fin(used) ? 'good' : 'bad', card: [`What is left after running the business has to pay for the ${what === 'dividends' ? 'dividend' : 'buybacks'}. When the violet line is the higher one, the rest comes from savings or debt.`, []],
      g: { fmt: v => v ? cash(v) : 'None', items: cs.map(at0), lines: [{ n: paid.length ? 'Dividends' : 'Buybacks', c: 'v', v: cs.map(r => r[what] || 0) }, { n: name, c: 'g', v: cs.map(src) }] } });
    if (bought) { const bs = from(r => r.buybacks > 0), many = bs.map(r => { const q2 = sh.find(x => x.fy === r.fy); return q2 ? q2.shares : null; }), over = many.filter(fin).length > 2;
      l.push({ key: 'back', name: 'Buybacks', word: !fin(c) ? z.buybacks ? '' : 'None' : c < -0.01 ? 'Shares falling' : c > 0.01 ? 'Shares rising' : 'Shares steady', tone: !fin(c) ? '' : c < -0.01 ? 'good' : c > 0.01 ? 'bad' : '', card: ['Money spent on its own shares. With fewer shares, each one owns more of the business.', fin(c) ? [[`Number of shares since fiscal ${sh0.fy}`, spct(c, 1)]] : []],
        g: { fmt: v => v ? cash(v) : 'None', items: bs.map(r => ({ ...at0(r), bars: [{ n: 'Spent', c: 'v', v: r.buybacks || 0 }] })), ...(over ? { over: { n: 'Shares', say: 'Shares', fmt: K.short, v: many } } : {}) } }); }
    const ys = ((S.prof && S.prof.dividends) || []).filter(r => r[1] && r[3]);
    if (l.length < 3 && paying && ys.length > 2) l.splice(1, 0, { key: 'yield', name: 'Dividend yield', word: `${pct(yld, 1)} now`, tone: '', card: ['A year of dividends as a share of the price. It rises when the dividend grows, and also when the price falls.', []], g: { fmt: v => pct(v, 1), key: [['v', 'Now', pct(yld, 1)]], items: [...ys.map(r => ({ l: '’' + String(r[0]).slice(2), t: String(r[0]) })), { l: 'Now', t: 'Now' }], lines: [{ n: 'Yield', c: 'v', v: [...ys.map(r => r[1] / r[3]), yld] }] } });
    graphs('dividends', 'dv-grid', 'dv', l.map(x => ({ ...x, say: x.card[0], card: x.card[1] })));
  }
  // Share count by year: only the stretch on one share basis. The Management page draws it too
  function shareRun() {
    const sh = []; for (const x of ((S.phase && S.phase.series) || []).filter(z => z.shares > 0).reverse()) { const n = sh[0]; if (n && (n.shares / x.shares > 1.9 || n.shares / x.shares < 1 / 1.9)) break; sh.unshift(x); }
    return sh;
  }

  // ── Financials: Risk ────────────────────────────────────────────────────
  const RISKS = ['Low', 'Moderate', 'High', 'Very high'], RISK_TN = ['good', 'ok', 'bad', 'worst'];
  const FAILS = { Low: 88, Elevated: 50, High: 25, 'Very high': 8 };
  function fails() {
    const f = S.ratings && S.ratings.keyn && S.ratings.keyn.failure;
    return f && f.level in FAILS && fin(f.rate) ? { key: 'failure', name: 'Chance of failing within a year', better: 'low', rank: FAILS[f.level], value: f.rate, fmt: 'pct', level: f.level } : null;
  }
  function risk() {
    const g = S.glance || {}, k = RISKS.indexOf(g.risk);
    show('rk-card', k >= 0);
    if (k >= 0) { put($('rk-top'), topline(`The risk is *${RISKS[k].toLowerCase()}*`, '', RISK_TN[k])); chart('risk', 'rk-hill', b => widening(b, RISKS, k, RISK_TN[k], `${cx.SYM}: ${RISKS[k]} risk`)); }
    // the same table as Key statistics. The chance of failing has no industry figure: its dot stands where its level is on the scale
    const of = l => l.map(M).filter(m => m.key), stock = of(['vol_1y', 'beta_1y', 'mdd_1y', 'mdd_5y', 'short_float']), biz = of([...(isBank() ? [] : ['debt_ebitda', 'int_cover', 'altman_z']), 'profit_years']);
    if (fails()) biz.push(fails());
    const gs = [{ name: 'The stock', rows: stock }, { name: 'The business', rows: biz }].filter(x => x.rows.length);
    show('rk-why', !!S.compare && stock.length + biz.length > 1);
    if (S.compare && gs.length) { put($('rk-why-top'), ledgerTop('What makes it risky or safe', gs)); put($('rk-body'), gs.map(x => `<div>${ledger(x)}</div>`).join('')); }
    crashes();
  }
  // One graph for each crash the stock traded through: how far the stock and the market fell, and how long until it was back
  function crashes() {
    const cs = (S.biz && S.biz.crashes) || [], n = cs.length, hard = cs.filter(c => c.fell < c.market).length; show('rk-crash', n > 0); if (!n) return;
    const [word, k, tone] = hard * 2 === n ? ['harder', hard, 'ok'] : hard * 2 > n ? ['harder', hard, 'bad'] : ['less', n - hard, 'good'];
    put($('rk-crash-top'), topline(`${cx.SYM} fell *${word}* than the market in ${n === 1 ? `the ${cs[0].name}` : k === n ? n === 2 ? 'both crashes' : `all ${n} crashes` : `${k} of ${n === 2 ? '' : 'the last '}${n} crashes`}`, '', tone));
    const back = m => m == null ? 'Not back yet' : !m ? 'Did not fall' : `Back in ${m < 24 ? `${m} month${m === 1 ? '' : 's'}` : `${+(m / 12).toFixed(1)} years`}`;
    graphs('risk', 'rk-crash-g', 'rk', cs.map(c => ({ key: /\d{4}/.exec(c.name)[0], name: c.name, word: back(c.months), tone: c.months == null ? 'bad' : c.months ? '' : 'good',
      say: 'From the day the market peaked until a year after the bottom. The percentages are the fall from peak to bottom. The time is how long the stock took to get back to where it stood at the peak, with dividends counted.', card: [[cx.SYM, spct(c.fell) || '0%'], ['S&P 500', spct(c.market)]],
      g: { fmt: v => spct(v) || '0%', dates: true, key: [['v', cx.SYM, spct(c.fell) || '0%'], ['g', 'S&P 500', spct(c.market)]], lines: [{ n: cx.SYM, c: 'v', v: c.path.map(r => r[1]) }, { n: 'S&P 500', c: 'g', v: c.path.map(r => r[2]) }],
        // a label where each quarter starts, the year in January
        items: c.path.map(([d], i) => ({ t: cx.date(d), l: i && c.path[i - 1][0].slice(0, 7) !== d.slice(0, 7) && /-(01|04|07|10)-/.test(d) ? d.slice(5, 7) === '01' ? d.slice(0, 4) : cx.date(d, { month: 'short' }) : '' })) } })));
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
  const stepOf = (v, t) => t.findIndex(x => v < x), TONE4 = ['bad', 'ok', 'good', 'good'];
  function growth() {
    const mode = window.__grow || 'a', fund = (S.stock && S.stock.fundamentals) || {}, es = isEtf() ? [] : ((S.stock && S.stock.analysts) || {}).estimates || [], yr = ['0y', '+1y'].map(p => es.find(e => e.period === p));
    const rev = isEtf() ? [] : yearly('revenue', 'rev_avg'), ep = isEtf() ? [] : yearly('eps_diluted', 'eps_avg'), fy = l => '’' + l.slice(-2);
    // each year's growth in sales: the long record, then what analysts expect
    const long = ((S.phase && S.phase.series) || []).filter(r => r.revenue > 0), past = long.length > 2 ? long.map((r, i) => ({ l: fy(String(r.fy)), t: `Fiscal ${r.fy}`, g: i && long[i - 1].fy === r.fy - 1 ? r.revenue / long[i - 1].revenue - 1 : null })) : rev.filter(r => !r.est).map(r => ({ l: fy(r.l), t: r.t, g: r.g }));
    // the year-earlier sales behind a forecast are sometimes a stray figure (Toyota's was a third of a year's): no growth is told from it
    const base = long.length && ((S.phase || {}).currency || 'USD') === finCur() ? long[long.length - 1].revenue : null, stray = e => !!e && base > 0 && !(e.rev_year_ago / base > 0.5 && e.rev_year_ago / base < 2), odd = stray(yr[0]);
    const run = past.filter(r => fin(r.g)), sales = [...run];
    rev.filter(r => r.est && fin(r.g) && !run.some(x => x.l === fy(r.l))).forEach((r, i) => { const y = +r.l.slice(2); for (let z = sales.length ? +sales[sales.length - 1].l.slice(1) + 1 : y; z < y; z++) sales.push({ l: '’' + z, t: `Fiscal 20${z}`, g: null }); sales.push({ l: '’' + r.l.slice(2), t: `Fiscal 20${r.l.slice(2)}, expected`, g: !i && odd ? null : r.g, est: true }); });
    show('gr-card', sales.length > 1 || ep.length > 1); show('gr-b', false); estimates(es); if (sales.length < 2 && ep.length < 2) return;
    // the title: the last 12 months, as on the Summary, and the next two years
    const now = fin(fund.revenue_growth) ? fund.revenue_growth : run.length ? run[run.length - 1].g : null, a = fin(now) ? stepOf(now, [-0.03, 0.03, 0.2, Infinity]) : -1;
    const of = f => yr.map(e => { const v = e && f(e); return fin(v) && v > -1 ? v : null; }).filter(fin), sg = of(e => e === yr[0] && odd ? null : e.rev_growth), eg = of(e => e.eps_year_ago > 0 ? e.eps_growth : null), next = sg.length ? sg : eg, g = next.length ? Math.pow(next.reduce((p, x) => p * (1 + x), 1), 1 / next.length) - 1 : null, k = fin(g) ? stepOf(g, [0, 0.07, 0.15, Infinity]) : -1;
    const P = ['shrinking', 'not growing', 'growing', 'growing fast'][a], F = [`${sg.length ? 'sales' : 'earnings'} to *shrink*`, '*slow growth*', '*steady growth*', '*fast growth*'][k], said = (t, c) => t.replace(/\*(.+)\*/, `<b class="kv-said ${c}">$1</b>`);
    put($('gr-top'), `<div class="kv-top"><h2 class="sk-card-title">${a < 0 && k < 0 ? 'Growth' : a < 0 ? said(`Analysts expect ${F}`, TONE4[k]) : said(`The business is *${P}*`, TONE4[a]) + (k < 0 ? '' : said(`${(a > 1 ? k > 1 : !k) ? ' and' : ', but'} analysts expect ${F}`, TONE4[k]))}</h2></div>`);
    const word = v => fin(v) ? [`${spct(v)} past year`, v > 0.03 ? 'good' : v < -0.03 ? 'bad' : ''] : ['', ''], cap = v => Math.max(-1, Math.min(3, v)), l = [];
    const bars = { fmt: v => spct(v), cap: 1.5, key: [['v', 'Reported', ''], ...(sales.some(r => r.est) ? [['l', 'Expected', '']] : [])], items: sales.map(r => ({ l: r.l, t: r.t, bars: [{ n: '', c: r.est ? 'l' : 'v', v: r.g }], ...(fin(r.g) ? {} : { told: [['', '', 'Not known']] }) })) };
    const vs = (keys, names) => keys.map((x, i) => ({ l: names[i], m: M(x) })).filter(x => fin(x.m.value) && fin(x.m.median) && !(odd && x.m.key === 'rev_fwd')), sv = vs(['rev_growth', 'rev_3y', 'rev_5y', 'rev_fwd'], ['Past year', '3 years', '5 years', 'Expected']), ranks = sv.map(x => x.m.rank).filter(fin), rk = ranks.length ? ranks.reduce((p, x) => p + x, 0) / ranks.length : null, pace = !fin(rk) ? -1 : rk >= 67 ? 2 : rk >= 34 ? 1 : 0;
    if ('cdef'.includes(mode)) {
      $('gr-grid').className = '';
      if (mode === 'c') { put($('gr-grid'), '<div id="gr-cone"></div>'); chart('growth', 'gr-cone', b => cone(b, rev, long, odd, k)); }
      else if (mode === 'e' || mode === 'f') {
        // sales in the company's own currency where its long record and the forecasts share it
        const own = long.length > 2 && (S.phase.currency || 'USD') === finCur(), cur = own ? finCur() : rev.cur, end = own ? long[long.length - 1].fy : 0;
        const line = own ? [...long.map(r => ({ y: r.fy, v: r.revenue })), ...yr.filter(e => e && e.rev_avg > 0 && e.end_date && +e.end_date.slice(0, 4) > end).map(e => ({ y: +e.end_date.slice(0, 4), v: e.rev_avg, est: true }))] : rev.map(r => ({ y: 2000 + +r.l.slice(2), v: r.v, est: r.est }));
        const eps = ep.map(r => ({ y: 2000 + +r.l.slice(2), v: r.v, est: r.est })), f = v => money(v, cur), fe = v => K.perShare(v, ep.cur);
        put($('gr-top'), a < 0 ? $('gr-top').innerHTML : `<div class="kv-top"><h2 class="sk-card-title">${said(`The business is *${P}*`, TONE4[a])}</h2></div>`);
        if (mode === 'e') { put($('gr-grid'), '<div id="gr-road"></div>'); chart('growth', 'gr-road', b => road(b, b.clientWidth < 600 ? line.slice(-8) : line, f)); }
        else { const two = [['Sales', line, f], ['Earnings per share', eps, fe]].filter(x => x[1].length > 1); put($('gr-grid'), `<div class="kts" style="margin-top:28px">${two.map((x, i) => `<div><h3 class="gr-h">${x[0]}${x[1].some(r => r.est) ? '<span>Expected</span>' : ''}</h3><div id="gr-p${i}"></div></div>`).join('')}</div>`); two.forEach((x, i) => chart('growth', `gr-p${i}`, b => pillars(b, x[1].slice(-8), x[2]))); }
      } else { put($('gr-grid'), '<div class="er-key" id="gr-wk" style="margin:24px 0 8px"></div><div id="gr-wave"></div>'); chart('growth', 'gr-wave', b => wave(b, sales, now)); }
      const mk = l => l.map(M).filter(m => m.key && fin(m.value) && !(odd && m.key === 'rev_fwd')), gs = [{ name: 'Sales', rows: mk(['rev_growth', 'rev_3y', 'rev_5y', 'rev_fwd']).map(m => ({ ...m, name: m.name.replace(/^Sales, (.)/, (_, c) => c.toUpperCase()) })) }, { name: 'Earnings and cash', rows: mk(['eps_growth', 'eps_3y', 'eps_fwd', 'fcf_growth']) }].filter(x => x.rows.length);
      show('gr-b', !!S.compare && gs.length > 0); if (!S.compare || !gs.length) return;
      put($('gr-b-top'), ledgerTop(pace < 0 ? 'Growth against others' : `${cx.SYM} grows ${['<b class="kv-said bad">slower</b> than', '<b class="kv-said ok">about as fast</b> as', '<b class="kv-said good">faster</b> than'][pace]} its ${than().toLowerCase()}`, gs));
      $('gr-b-g').className = 'kts'; put($('gr-b-g'), gs.map(x => `<div>${ledger(x)}</div>`).join('')); return;
    }
    if (mode === 'a') {
      if (sales.length > 1) { const [w, t] = word(now); l.push({ key: 'sales', name: 'Sales growth', word: w, tone: t, say: 'How much sales grew each fiscal year, and what analysts expect for the next ones.', card: sales.filter(r => r.est && fin(r.g)).map(r => [r.t, spct(r.g)]), g: bars }); }
      if (ep.length > 1) { const n = ep.filter(x => !x.est).length, was = yr[0] && yr[0].eps_year_ago, last = yr.filter(Boolean).pop(), end = last && last.eps_avg, r = was > 0 && end > 0 ? Math.pow(end / was, 1 / yr.filter(Boolean).length) - 1 : null, f = v => K.perShare(v, ep.cur);
        const [w, t] = fin(r) ? [['Falling', 'bad'], ['Flat', ''], ['Rising', 'good'], ['Rising fast', 'good']][stepOf(r, [-0.02, 0.02, 0.15, Infinity])] : !fin(was) || !fin(end) ? ['', ''] : was > 0 ? ['Falling', 'bad'] : end > 0 ? ['Turning a profit', 'good'] : end > was ? ['Smaller losses', 'good'] : ['Bigger losses', 'bad'];
        l.push({ key: 'eps', name: 'Earnings per share', word: w, tone: t, say: 'Profit for each share, and what analysts expect. They often leave one-off costs out.', card: ep.filter(x => x.est).map(x => [`Fiscal 20${x.l.slice(2)}, expected`, f(x.v)]), g: { fmt: f, key: [['v', n ? 'Reported' : '', n ? f(ep[n - 1].v) : ''], ...(n < ep.length ? [['l', 'Expected', f(ep[n].v)]] : [])], items: ep.map(x => ({ l: fy(x.l), t: x.est ? `Fiscal 20${x.l.slice(2)}, expected` : `Fiscal 20${x.l.slice(2)}`, bars: [{ n: '', c: x.est ? 'l' : 'v', v: x.v }] })) } }); }
      if (sv.length > 1) l.push({ key: 'pace', name: `Against ${than(sv[0].m) === 'Sector' ? 'its sector' : 'its industry'}`, word: ['Slower', 'Average', 'Faster'][pace] || '', tone: ['bad', '', 'good'][pace] || '', say: 'Yearly growth in sales, beside the middle company of the group.', card: [], g: { fmt: v => spct(v), cap: 3, spread: true, items: sv.map(x => ({ l: x.l, t: { '3 years': 'A year, over 3 years', '5 years': 'A year, over 5 years', Expected: 'Expected this fiscal year' }[x.l] || x.l, bars: [{ n: cx.SYM, c: 'v', v: x.m.value }, { n: than(x.m), c: 'g', v: x.m.median }] })) } });
      const ys = yr.filter(e => e && fin(e.eps_avg) && fin(e.eps_90d_ago) && e.end_date), eps = v => K.perShare(v, K.epsCur(S.stock)), mv = ys.map(e => e.eps_90d_ago ? (e.eps_avg - e.eps_90d_ago) / Math.abs(e.eps_90d_ago) : null).filter(fin), m = mv.length ? mv.reduce((p, x) => p + x, 0) / mv.length : null;
      if (fin(m)) { const i = stepOf(m, [-0.01, 0.01, Infinity]), up = ys.reduce((p, e) => p + (e.up_30d || 0), 0), dn = ys.reduce((p, e) => p + (e.down_30d || 0), 0), nm = e => `Fiscal ${e.end_date.slice(0, 4)}`;
        l.push({ key: 'rev', name: 'Analysts’ forecasts', word: ['Being cut', 'Steady', 'Being raised'][i], tone: ['bad', '', 'good'][i], say: 'What analysts expect the business to earn per share, and how that has changed over the past 90 days.', card: [...ys.map(e => [nm(e), `${eps(e.eps_90d_ago)} to ${eps(e.eps_avg)}`]), ...(up + dn ? [['Past 30 days', `${up} raised, ${dn} cut`]] : [])],
          g: { fmt: eps, spread: true, key: ys.map((e, j) => [j ? 'l' : 'v', nm(e), eps(e.eps_avg)]), items: [['90 days ago', 'eps_90d_ago'], ['30 days ago', 'eps_30d_ago'], ['7 days ago', 'eps_7d_ago'], ['Now', 'eps_avg']].filter(q => ys.some(e => fin(e[q[1]]))).map(([t, q]) => ({ l: t, t, bars: ys.map((e, j) => ({ n: nm(e), c: j ? 'l' : 'v', v: e[q] })) })) } }); }
      graphs('growth', 'gr-grid', 'gr', l); return;
    }
    if (sales.length > 1) { const [w, t] = word(now); graphs('growth', 'gr-grid', 'gr', [{ key: 'sales', name: 'Sales growth', word: w, tone: t, say: 'How much sales grew each fiscal year, and what analysts expect for the next ones.', card: sales.filter(r => r.est && fin(r.g)).map(r => [r.t, spct(r.g)]), g: { ...bars, H: 280, top: true } }]); }
    const hs = ['rev_3y', 'rev_fwd', 'eps_3y', 'eps_fwd'].map(M).filter(m => m.key && m.spread && fin(m.value) && !(odd && m.key === 'rev_fwd')); show('gr-b', hs.length > 1 && pace >= 0); if (hs.length < 2) return;
    put($('gr-b-top'), topline(`${cx.SYM} grows ${['*slower* than', '*about as fast* as', '*faster* than'][pace]} its ${than().toLowerCase()}`, '', ['bad', 'ok', 'good'][pace]));
    $('gr-b-g').className = 'kv-grid n' + hs.length; put($('gr-b-g'), hs.map(m => `<div class="kv-hill" data-m="${m.key}" tabindex="0"><span class="kf-n">${esc(m.name)}</span><div id="gr-h-${m.key}"></div></div>`).join(''));
    hs.forEach(m => chart('growth', 'gr-h-' + m.key, b => K.hill(b, { spread: m.spread, v: m.value, mid: m.median, midName: than(), fmt: v => val(v, m.fmt), tone: tone(m), H: 170, label: m.name })));
  }
  // Sales so far, and four ways on from here. On a log scale a pace is an angle, so the same growth looks the same for every company
  const PACES = [['Fast', 0.15, 0.3], ['Steady', 0.07, 0.15], ['Slow', 0, 0.07], ['Shrinking', -0.15, 0]];
  function cone(box, rev, long, odd, k) {
    const W = Math.round(box.clientWidth), phone = W < 600, H = phone ? 300 : 380; if (W < 80) return;
    const est = rev.filter(r => r.est), real = rev.filter(r => !r.est), past = (real.length > 2 ? real.map(r => ({ l: '20' + r.l.slice(2), v: r.v })) : long.map(r => ({ l: String(r.fy), v: r.revenue }))).slice(-7), z = past[past.length - 1].v, cur = real.length > 2 ? rev.cur : (S.phase || {}).currency || 'USD';
    const gs = est.map((r, i) => !i && odd ? null : r.g).filter(fin), path = []; gs.reduce((v, g) => { path.push(v * (1 + g)); return path[path.length - 1]; }, z);
    const F = 2, n = past.length - 1, far = path.length ? Math.pow(path[path.length - 1] / z, 1 / path.length) - 1 : 0, bands = PACES.map(([t, a, b], i) => [t, i === 3 ? Math.min(a, far * 1.35) : a, i === 0 ? Math.max(b, far * 1.35) : b]), R = W - (phone ? 74 : 96), T = 14, B = H - 30, lg = Math.log;
    const vals = [...past.map(p => p.v), z * (1 + bands[0][2]) ** F, z * (1 + bands[3][1]) ** F].filter(v => v > 0), hi = lg(Math.max(...vals)), lo = lg(Math.min(...vals)) - (hi - lg(Math.min(...vals))) * 0.12, X = i => i / (n + F) * R, Y = v => T + (hi - lg(v)) / (hi - lo) * (B - T), f = v => v.toFixed(1), x0 = X(n), on = 3 - k;
    const side = g => Array.from({ length: 13 }, (_, i) => [X(n + F * i / 12), Y(z * (1 + g) ** (F * i / 12))]), pt = l => l.map(q => `${f(q[0])},${f(q[1])}`).join('L'), P = past.map((p, i) => [X(i), Y(p.v)]), line = K.curve(P), way = [[x0, Y(z)], ...path.map((v, i) => [X(n + 1 + i), Y(v)])], tn = ['bad', 'ok', 'good', 'good'][k];
    // labels beside the paths, moved apart where the paths are narrow
    const want = bands.map(([, a, b]) => (Y(z * (1 + a) ** F) + Y(z * (1 + b) ** F)) / 2), ly = want.slice(); for (let i = 1; i < 4; i++) ly[i] = Math.max(ly[i], ly[i - 1] + 21); for (let i = 3, m = B - 2; i >= 0; i--) { ly[i] = Math.min(ly[i], m); m = ly[i] - 21; }
    const lbl = [...past.map(p => p.l), ...Array.from({ length: F }, (_, i) => String(+past[n].l + 1 + i))], every = phone ? 2 : 1;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible;margin-top:20px" role="img" aria-label="Sales so far and the growth analysts expect"><defs><linearGradient id="grc" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--k-v)" stop-opacity=".2"/><stop offset="1" stop-color="var(--k-v)" stop-opacity=".01"/></linearGradient></defs>
      <path d="${line}L${f(x0)},${B}L0,${B}Z" fill="url(#grc)"/>${bands.map(([, a, b], i) => `<path d="M${pt(side(b))}L${pt(side(a).reverse())}Z" style="fill:${i === on ? `var(--k-${tn === 'ok' ? 'ok' : tn})` : '#eceef2'};opacity:${i === on ? .32 : 1};stroke:#fff;stroke-width:2"/>`).join('')}
      <path d="${line}" class="kx-l main"/>${path.length ? `<path d="M${pt(way)}" class="kx-l main" style="stroke-dasharray:2 6"/>` : ''}<circle cx="${f(x0)}" cy="${f(Y(z))}" r="5.5" class="kx-dot"/><text x="${f(x0)}" y="${f(Y(z) - 16)}" style="font-size:15px;font-weight:600;fill:var(--k-ink);text-anchor:middle">${money(z, cur)}</text>
      ${bands.map(([t], i) => `<text x="${R + 12}" y="${f(ly[i] + 4)}" style="font-size:14px;font-weight:${i === on ? 600 : 500};fill:${i === on ? `var(--k-${tn === 'ok' ? 'ink' : tn})` : '#98a2b3'}">${t}</text>`).join('')}
      ${lbl.map((t, i) => (n - i) % every ? '' : `<text x="${f(X(i))}" y="${H - 6}" class="kx-x" style="text-anchor:${i ? i === n + F ? 'end' : 'middle' : 'start'}">${t}</text>`).join('')}</svg>`;
  }
  // The pace itself, as a wave: above the line sales grow, under the line they shrink
  function wave(box, sales, now) {
    const W = Math.round(box.clientWidth), phone = W < 600, H = phone ? 260 : 360; if (W < 80) return;
    const s = sales.filter(r => fin(r.g)), n = s.length, cut = s.filter(r => !r.est).length - 1, c = v => Math.max(-0.6, Math.min(1.5, v)), hi = Math.max(0.05, ...s.map(r => c(r.g))) * 1.12, lo = Math.min(-0.03, ...s.map(r => c(r.g))) * 1.12, T = 10, B = H - 30, X = i => 4 + i / (n - 1) * (W - 8), Y = v => T + (hi - c(v)) / (hi - lo) * (B - T), f = v => v.toFixed(1), P = s.map((r, i) => [X(i), Y(r.g)]), d = K.curve(P), z = f(Y(0)), xc = f(X(cut));
    const say = i => { const r = s[i ?? cut]; $('gr-wk').innerHTML = `<span><i class="v"></i>${esc(i == null ? 'Sales, past year' : r.t)} <b>${spct(i == null && fin(now) ? now : r.g)}</b></span>`; }; say(null);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible;touch-action:pan-y"><defs><clipPath id="gwu"><rect x="0" y="0" width="${W}" height="${z}"/></clipPath><clipPath id="gwd"><rect x="0" y="${z}" width="${W}" height="${H}"/></clipPath><clipPath id="gwp"><rect x="-4" y="-9" width="${+xc + 4}" height="${H + 9}"/></clipPath><clipPath id="gwn"><rect x="${xc}" y="-9" width="${W}" height="${H + 9}"/></clipPath></defs>
      <path d="${d}L${f(X(n - 1))},${z}L4,${z}Z" clip-path="url(#gwu)" style="fill:var(--k-v);opacity:.16"/><path d="${d}L${f(X(n - 1))},${z}L4,${z}Z" clip-path="url(#gwd)" style="fill:var(--k-bad);opacity:.2"/><line x1="0" x2="${W}" y1="${z}" y2="${z}" class="kx-g z"/><path d="${d}" class="kx-l main" clip-path="url(#gwp)"/><path d="${d}" class="kx-l main" style="stroke-dasharray:2 6" clip-path="url(#gwn)"/><circle cx="${xc}" cy="${f(Y(s[cut].g))}" r="5.5" class="kx-dot"/>
      ${s.map((r, i) => phone && (cut - i) % 2 ? '' : `<text x="${f(X(i))}" y="${H - 6}" class="kx-x" style="text-anchor:${i ? i === n - 1 ? 'end' : 'middle' : 'start'}">20${r.l.slice(1)}</text>`).join('')}<line class="kx-cross" y1="${T}" y2="${B}"/></svg>`;
    const svg = box.firstChild, cr = svg.lastChild; svg.onpointermove = e => { const i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - svg.getBoundingClientRect().left) / W * (n - 1)))); cr.setAttribute('x1', X(i)); cr.setAttribute('x2', X(i)); cr.classList.add('on'); say(i); }; svg.onpointerleave = () => { cr.classList.remove('on'); say(null); };
  }
  // Sales as one line: where they were, where they are, and where analysts expect them. Pointing at a year tells it
  function road(box, l, f) {
    const W = Math.round(box.clientWidth), phone = W < 600, H = phone ? 270 : 360, n = l.length; if (W < 80 || n < 2) return;
    const T = 46, B = H - 32, y0 = l[0].y, y1 = l[n - 1].y, hi = Math.max(...l.map(r => r.v)), X = y => (y - y0) / (y1 - y0) * W, Y = v => T + (1 - v / hi) * (B - T), q = v => v.toFixed(1), at = l.filter(r => !r.est).length - 1, P = l.map(r => [X(r.y), Y(r.v)]), past = K.curve(P.slice(0, at + 1)), next = P.slice(at);
    const tag = (i, t, cls) => { const x = P[i][0], a = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'; return `<text x="${q(x)}" y="${q(P[i][1] - 16)}" style="font-size:${phone ? 14 : 16}px;font-weight:600;fill:var(--k-${cls});text-anchor:${a}">${t}</text>`; };
    const lab = (i, t) => `<text x="${q(P[i][0])}" y="${H - 6}" class="kx-x" style="text-anchor:${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${t}</text>`, ks = [...new Set([0, at, n - 1])];
    const draw = i => { const show = i == null ? ks : [i]; return `${show.map(k => tag(k, f(l[k].v), l[k].est ? 'mute' : 'ink')).join('')}${show.map(k => lab(k, `${l[k].y}${l[k].est ? ' expected' : ''}`)).join('')}${show.map(k => `<circle cx="${q(P[k][0])}" cy="${q(P[k][1])}" r="${k === at || i != null ? 6 : 4.5}" class="kx-dot" style="opacity:1${l[k].est ? ';fill:#c9b3f5' : ''}"/>`).join('')}`; };
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible;touch-action:pan-y;margin-top:12px" role="img" aria-label="${esc(l.map(r => `${r.y}: ${f(r.v)}`).join(', '))}"><defs><linearGradient id="grr" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--k-v)" stop-opacity=".22"/><stop offset="1" stop-color="var(--k-v)" stop-opacity="0"/></linearGradient></defs>
      <path d="${past}L${q(P[at][0])},${B}L0,${B}Z" fill="url(#grr)"/><path d="${past}" class="kx-l main"/>${next.length > 1 ? `<path d="M${next.map(p => `${q(p[0])},${q(p[1])}`).join('L')}" class="kx-l main" style="stroke-dasharray:2 7"/>` : ''}<g>${draw(null)}</g></svg>`;
    const svg = box.firstChild, g = svg.lastChild; svg.onpointermove = svg.onpointerdown = e => { const x = e.clientX - svg.getBoundingClientRect().left; g.innerHTML = draw(P.reduce((m, p, i) => Math.abs(p[0] - x) < Math.abs(P[m][0] - x) ? i : m, 0)); }; svg.onpointerleave = () => { g.innerHTML = draw(null); };
  }
  // The same as columns: this year solid, the years before it pale, the years ahead only outlined
  function pillars(box, l, f) {
    const W = Math.round(box.clientWidth), H = 230, n = l.length; if (W < 80) return;
    const hi = Math.max(0, ...l.map(r => r.v)), lo = Math.min(0, ...l.map(r => r.v)), T = 28, B = H - 28 - (lo < 0 ? 18 : 0), w = W / n, bw = Math.min(56, w * 0.72), Y = v => T + (hi - v) / (hi - lo || 1) * (B - T), q = v => v.toFixed(1), at = l.filter(r => !r.est).length - 1;
    const col = (r, i) => { const x = i * w + (w - bw) / 2, z = Y(0), e = Y(r.v), up = r.v >= 0, h = Math.max(2, Math.abs(z - e)), c = Math.min(8, h), s = up ? 1 : -1, y = up ? z - h : z + h, d = `M${q(x)},${q(z)}V${q(y + s * c)}Q${q(x)},${q(y)} ${q(x + c)},${q(y)}H${q(x + bw - c)}Q${q(x + bw)},${q(y)} ${q(x + bw)},${q(y + s * c)}V${q(z)}`;
      return `<g data-i="${i}"><path d="${d}Z" style="fill:${i === at ? 'var(--k-v)' : r.est ? 'transparent' : '#e4d8fb'}"/>${r.est ? `<path d="${d}" style="fill:none;stroke:#b692f6;stroke-width:1.75;stroke-dasharray:4 4"/>` : ''}<text x="${q(x + bw / 2)}" y="${q(up ? y - 9 : y + 17)}" class="v" style="font-size:13px;font-weight:600;text-anchor:middle;fill:var(--k-ink);opacity:${i === at || i === n - 1 ? 1 : 0}">${f(r.v)}</text><text x="${q(x + bw / 2)}" y="${H - 6}" class="kx-x" style="${i === at ? 'fill:var(--k-ink);font-weight:600' : ''}">${n > 6 && W < 420 ? '’' + String(r.y).slice(2) : r.y}</text></g>`; };
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible;touch-action:pan-y">${l.map(col).join('')}</svg>`;
    const svg = box.firstChild, t = [...svg.querySelectorAll('.v')], say = i => t.forEach((e, k) => { e.style.opacity = i == null ? (k === at || k === n - 1 ? 1 : 0) : +(k === i); }); svg.onpointermove = svg.onpointerdown = e => say(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - svg.getBoundingClientRect().left) / w)))); svg.onpointerleave = () => say(null);
  }
  // Every figure analysts gave, for those who want it (stock.js draws the table)
  let exAll = false;
  function estimates(es) {
    const b = $('ex-more'); b.hidden = !es.length; b.textContent = exAll ? 'Hide every estimate' : 'Show every estimate'; b.setAttribute('aria-expanded', String(exAll)); show('ex-all', exAll);
    b.onclick = () => { exAll = !exAll; estimates(es); };
  }

  // ── Valuation: Fair value ───────────────────────────────────────────────
  const VAL = { Cheap: 'best', 'Slightly cheap': 'good', 'In line': 'ok', 'Slightly expensive': 'bad', Expensive: 'worst' };
  function valuation() {
    // every method, which of them fit this company and the middle of those come from the server (fair_value.py)
    const g = S.glance || {}, p = price(), f = (!isEtf() && S.compare && S.compare.fair) || {}, w = p ? f.models || [] : [], a = p ? f.answer : null, bank = isBank(), kind = f.kind;
    const hills = [...(kind === 'reit' ? [['p_ffo'], ['ev_ebitda'], ['pb']] : [['pe_ttm'], ['pe_fwd'], ...(M('pe_ttm').value > 0 ? [] : [['ps']]), ['fcf_yield'], ['ev_ebitda'], ['pb']])].filter(([k]) => !(bank && /fcf|ev_/.test(k))).map(([k]) => M(k)).filter(m => m.spread && fin(m.value)).slice(0, 4);
    const ws = street(p); show('vl-card', w.length > 0 || hills.length > 0 || ws);
    const up = a ? a.value / p - 1 : null;
    const say = !a ? (isEtf() ? g.val_view : '') : !a.sure ? 'Hard to say' : up > 0.25 ? 'Cheap' : up > 0.1 ? 'Slightly cheap' : up >= -0.1 ? 'In line' : up >= -0.25 ? 'Slightly expensive' : 'Expensive';
    put($('vl-top'), topline(!say ? 'Valuation' : { 'In line': `${cx.SYM} looks *fairly priced*`, 'Hard to say': `${cx.SYM} is *hard to value*` }[say] || `${cx.SYM} looks *${say.toLowerCase()}*`, '', VAL[say] || 'ok')
      + (a ? stats([stat('Fair value', `${pm(a.value)} <small class="${dir(up)}">${spct(up)}</small>`, `${a.n > 1 ? `From ${a.n} methods that suit this company: what its industry costs, what it usually costs itself, and what its profit and cash are worth.` : 'Only one method suits this company.'} It is what the company looks worth now, not where the price is heading.`),
        stat('Likely range', `${pm(a.low)} to ${pm(a.high)}`, 'Wider when the methods disagree.'),
        kind === 'bank' ? stat('Cost of equity', f.cost ? pct(f.cost.cost, 1) : null, 'The yearly return its owners ask for, from bond yields and how much the stock moves with the market.')
          : stat('WACC', fin(f.wacc) ? pct(f.wacc, 1) : null, 'Weighted average cost of capital: the yearly return its owners and lenders ask for together. Higher means future profit is worth less today.')])
        : isEtf() ? '' : `<p class="vl-none">${S.compare ? 'Its figures don’t give enough to work out a fair value.' : 'Loading…'}</p>`));
    show('vl-field', !!a);
    if (a) chart('valuation', 'vl-field', b => peaks(b, { xs: w.filter(x => x.fits && x.group !== 'street').map(x => ({ v: x.value, lo: x.low, hi: x.high, name: BRIEF[x.key] || x.name, note: x.high > x.low ? `From ${pm(x.low)} to ${pm(x.high)}` : '' })), p, at: a.value, name: 'Fair value', tn: VAL[say] || 'ok', label: `What ${a.n} methods say a share is worth. Fair value ${pm(a.value)}, today ${cx.money(p)}` }));
    const how = [...methods(w.filter(x => x.group !== 'street'), p), ...behind(f, a, p)];
    show('vl-how', how.length > 0); put($('vl-m'), how.join('')); $('vl-m').className = 'kv-grid n' + Math.max(3, how.length);
    show('vl-hills', hills.length > 0);
    put($('vl-hills'), hills.length ? `<div class="kv-top"><h2 class="sk-card-title">Against the ${than().toLowerCase()}</h2></div><div class="kv-grid n${hills.length}">${hills.map(m => `<div class="kv-hill" data-m="${m.key}" tabindex="0"><span class="kf-n">${esc(m.name)}</span><div id="vl-h-${m.key}"></div></div>`).join('')}</div>` : '');
    hills.forEach(m => chart('valuation', 'vl-h-' + m.key, b => K.hill(b, { spread: m.spread, v: m.value, mid: m.median, midName: than(m), fmt: v => val(v, m.fmt), tone: tone(m), H: 170, label: m.name })));
  }
  // Where today's price stands against fair value, for the dial on the Overview: 0 far too expensive, 5 very cheap
  function worth() {
    const p = price(), a = p && !isEtf() && S.compare && S.compare.fair && S.compare.fair.answer; if (!a || !a.sure) return null;
    const u = a.value / p - 1, E = [-0.6, -0.25, -0.1, 0.1, 0.25, 0.9], i = Math.max(0, Math.min(4, E.findIndex(x => u < x) - 1)), k = u >= 0.9 ? 4 : i;
    return { at: k + Math.max(0, Math.min(0.99, (u - E[k]) / (E[k + 1] - E[k]))), word: ['Expensive', 'Slightly expensive', 'Fairly priced', 'Slightly cheap', 'Cheap'][k] };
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
      <line x1="0" x2="${W}" y1="${B}" y2="${B}" class="kx-g z"/>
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
    const u = avg / p - 1, i = [-0.25, -0.1, 0.1, 0.25, Infinity].findIndex(x => u < x), tn = ['worst', 'bad', 'ok', 'good', 'best'][i], many = c.target_high > c.target_low, n = c.analysts;
    put($('vl-ws-top'), topline(`Wall Street expects *${['a big drop', 'a drop', 'little change', 'a rise', 'a big rise'][i]}*`, '', tn)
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
  const KINDS = [['industry', 'usual prices', 'The price if it cost as much as its industry, or as it usually does itself.'], ['formula', 'formulas', 'What its cash, dividends or profit are worth by themselves.']];
  const SAYS = ['cheap', 'slightly cheap', 'fairly priced', 'slightly expensive', 'expensive'], TN = ['best', 'good', 'ok', 'bad', 'worst'];
  const BRIEF = { p_fcf: 'Free cash flow', pe_own: 'Its usual P/E', ps_own: 'Its usual P/S', dcf: 'Discounted cash flow', lynch_fv: 'Lynch' };
  function methods(w, p) {
    const by = KINDS.map(([k, l, tip]) => [k, l, tip, w.filter(x => x.group === k).sort((x, y) => y.fits - x.fits)]).filter(g => g[3].length), top = Math.min(p * 2.5, Math.max(p * 1.15, ...w.filter(x => x.fits).map(x => x.value))), W = v => Math.max(1.5, Math.min(100, v / top * 100)).toFixed(1);
    const bar = (l, v, tip, off) => `<div class="kb-r fm${off ? ' off' : ''}"><span>${tip ? `<span class="sk-dotted"${cx.tipAttr(tip)}>${esc(l)}</span>` : esc(l)}</span><span class="kb-t"><u style="width:${W(p)}%"></u><i style="width:${W(v)}%">${!off && v > p * 1.005 ? `<s style="left:${(p / Math.min(v, top) * 100).toFixed(1)}%"></s>` : ''}</i></span><b>${pm(v)}<em class="${off || Math.abs(v / p - 1) < 0.005 ? '' : dir(v / p - 1)}">${spct(v / p - 1)}</em></b></div>`;
    return by.map(([k, l, tip, xs]) => {
      const on = xs.filter(x => x.fits), vs = on.map(x => x.value).sort((x, y) => x - y), h = vs.length >> 1, u = vs.length ? (vs.length % 2 ? vs[h] : (vs[h - 1] + vs[h]) / 2) / p - 1 : null, i = u == null ? -1 : u > 0.25 ? 0 : u > 0.1 ? 1 : u >= -0.1 ? 2 : u >= -0.25 ? 3 : 4;
      const rows = xs.map(x => bar(BRIEF[x.key] || x.name, x.value, (x.fits ? '' : 'Not counted. ' + x.why + ' ') + x.what, !x.fits)).join('');
      return `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${i < 0 ? `No ${l} fit` : K.said(`By ${l}, *${SAYS[i]}*`, TN[i])}</span></h3><div class="kb-m">${rows}${xs.some(x => !x.fits) ? '<p class="fm-n">Faded: not counted, made for other kinds of company.</p>' : ''}</div>${K.meter(5, i, i < 0 ? 'na' : TN[i], '', 'Cheap', 'Expensive')}</div>`; });
  }
  // What has to come true for today's price to be right, what its money earns, and how far the methods agree
  function behind(f, a, p) {
    const out = [], lbl = t => `<span class="kf-n">${esc(t)}</span>`, n = f.needs, c = f.cost, pc = v => pct(v, Math.abs(v) < 0.0995 ? 1 : 0);
    const bars = l => { l = l.filter(x => fin(x[1])); const top = Math.max(0.05, ...l.map(x => Math.abs(x[1]))); return l.map(([t, v, k, s]) => `<div class="kb-r"><span>${esc(t)}</span><span class="kb-t"><i class="${k}" style="width:${Math.max(1.5, Math.abs(v) / top * 100).toFixed(1)}%"></i></span><b>${s || pc(v)}</b></div>`).join(''); };
    const add = (title, tip, body, on, tones, words) => out.push(`<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(tip)}>${K.said(title[on], tones[on])}</span></h3><div class="kb-m">${body}</div>${K.meter(words.length, on, tones[on], '', words[0], words[words.length - 1])}</div>`);
    const roe = n && n.what === 'roe', dv = n && n.what === 'dividend', cmp = n ? (fin(n.expect) ? n.expect : n.past) : null;
    if (n && fin(cmp)) { const need = fin(n.need) ? n.need : n.over ? 0.6 : -0.2, d = need - cmp, e = roe ? 0.015 : 0.03;
      add(['high', 'about right', 'low'].map(x => `The ${roe ? 'return' : 'growth'} priced in is *${x}*`), roe ? 'The return on equity it would have to keep earning for today’s price to be fair.' : dv ? 'How fast its dividend would have to grow at first for today’s price to be fair.' : 'How fast its free cash would have to grow for the next 5 years, slowing after that, for today’s price to be fair.',
        lbl(roe ? 'Return on equity' : dv ? 'Dividend growth a year' : 'Growth a year') + bars([['Today’s price needs', need, 'v', fin(n.need) ? '' : n.over ? 'Over 60%' : 'Below −20%'], [roe ? 'Earned in the past year' : 'Analysts expect, sales', n.expect, 'g'], [roe ? 'Average, 5 years' : dv ? 'Past years' : 'Past 3 years, sales', n.past, 'g']]), d > e ? 0 : d < -e ? 2 : 1, ['bad', 'ok', 'good'], ['High', '', 'Low']); }
    if (c) { const d = c.ret - c.cost, bank = c.what === 'roe';
      add(['below', 'right at', 'above', 'far above'].map(x => `Returns are *${x}* what’s needed`), bank ? 'Return on equity against the return its owners ask for. Only a bank or insurer that earns more is worth more than its book value.' : 'Return on invested capital against WACC, the return its owners and lenders ask for. Growth only adds value when it earns more.',
        lbl('A year, for every $100 in the business') + bars([['Earned', c.ret, c.ret < 0 ? 'neg' : 'v', `${c.ret < 0 ? '−' : ''}$${Math.abs(c.ret * 100).toFixed(Math.abs(c.ret) < 0.0995 ? 1 : 0)}`], [bank ? 'What owners ask for' : 'Cost of money (WACC)', c.cost, 'g', `$${(c.cost * 100).toFixed(c.cost < 0.0995 ? 1 : 0)}`]]), d < -0.01 ? 0 : d < 0.01 ? 1 : d < 0.08 ? 2 : 3, [d < -0.04 ? 'worst' : 'bad', 'ok', 'good', 'best'], ['Below', '', '', 'Far above']); }
    if (a && a.n > 1 && out.length < 2) { const w = f.models.filter(x => x.fits && x.group !== 'street'), hi = w.filter(x => x.value >= p).length, lo = w.length - hi, ls = w.map(x => Math.log(x.value)), mid = ls.reduce((x, y) => x + y, 0) / ls.length, s = 1.34 * Math.sqrt(ls.reduce((x, y) => x + (y - mid) ** 2, 0) / ls.length), at = v => Math.max(0, Math.min(100, 50 + (v / a.value - 1) * 62.5));
      add(['The methods are *far apart*', 'The methods are *somewhat apart*', 'The methods *agree*'], 'The further apart they are, the less any one answer means.', `<div class="ex-g">${lbl(`${w.length} methods against today’s price`)}<div class="ex-ud" aria-hidden="true">${hi ? `<i class="good" style="flex:${hi}"></i>` : ''}${lo ? `<i class="bad" style="flex:${lo}"></i>` : ''}</div><div class="ex-e"><span><b>${hi}</b> higher</span><span><b>${lo}</b> lower</span></div></div>
        <div class="ex-g"><div class="ex-r"><span>Fair value</span><b>${pm(a.value)}</b><span class="ex-t"><i style="left:${at(a.low).toFixed(1)}%;right:${(100 - at(a.high)).toFixed(1)}%"></i><u></u></span><span class="ex-e"><span>From <b>${pm(a.low)}</b></span><span>To <b>${pm(a.high)}</b></span></span></div></div>`, s > 0.6 ? 0 : s > 0.3 ? 1 : 2, ['bad', 'ok', 'good'], ['Far apart', 'Some spread', 'Close']); }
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
    chart('about', 'bz-stream', box => K.split(box, { rows: it, H: $('bz-mix').querySelector('.kmx-l').offsetHeight, shade: i => shade(i, it.length) }));
  }
  // Who the named share of sales comes from, as the end of "44% of sales come from ..."
  const lower = t => /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
  function buyersAre(parts) {
    const [p] = parts, n = parts.reduce((a, x) => a + (x.n || NaN), 0);
    if (parts.length > 1) return n ? `${n} customers` : 'their major customers';
    if (p.n === 1) return /^Largest /.test(p.name) ? `their ${lower(p.name)}` : /^US government$/.test(p.name) ? `the ${p.name}` : p.name;
    return /largest|^Major /.test(p.name) ? `their ${lower(p.name)}` : lower(p.name);
  }
  // One sentence, one bar. The parts come from the server without overlap, in the order they are drawn
  function customers() {
    const b = S.biz; if (!b) return;
    const c = b.buyers, parts = (c && c.parts) || [];
    show('sk-biz-cust', !!(c && (parts.length || b.form))); if (!c) return;
    if (!parts.length) { put($('sk-biz-cust-body'), `<p class="kbc-h"><span>No customer buys ${pct(c.none || 0.1)} or more of what they sell</span></p>`); return; }
    // kinds of customer ("Channel partners", "Direct customers") can cover all sales: then the biggest kind is the answer
    const kinds = parts.every(p => p.n == null), lead = kinds ? parts.slice(0, 1) : parts;
    const sum = l => l.reduce((a, p) => a + p.pct, 0), rest = 100 - sum(parts), n = Math.max(2, parts.length);
    const all = [...parts.map((p, i) => ({ ...p, bg: shade(i, n) })), ...(rest > 0 ? [{ name: 'Everyone else', pct: rest }] : [])];
    const fill = p => p.bg ? `background:${p.bg}` : '';
    put($('sk-biz-cust-body'), `<p class="kbc-h"><b>${sum(lead)}%</b><span>of sales come from ${esc(buyersAre(lead))}</span></p>
      <div class="kbc-b" aria-hidden="true">${all.map((p, i) => `<i data-i="${i}" style="flex-grow:${p.pct};${fill(p)}"></i>`).join('')}</div>
      ${parts.length > 1 ? `<ul class="kbc-l">${all.map((p, i) => `<li data-i="${i}"><i style="${fill(p)}"></i>${esc(p.name)}<b>${p.pct}%</b></li>`).join('')}</ul>` : ''}`);
  }

  const VT = ['bad', 'ok', 'good'];

  // ── Business: quality ───────────────────────────────────────────────────
  // Six answers, each as one graph of the figures behind it. Violet is the company, grey what it is measured against.
  // Above a graph stands what its colours mean, with the latest figures; pointing at it puts that year's there. The title explains the answer (bizCard)
  const ASKS = [
    ['recession', 'Recession resistance', 'How well it holds up when the economy doesn’t.'],
    ['predictable', 'Predictability', 'How smoothly its sales and margins move.'],
    ['recurring', 'Recurring revenue', 'Sales that repeat without a new sale: subscriptions, rent, fees and signed orders.'],
    ['diversified', 'Diversification', 'How little rests on one customer, product or place.'],
    ['capital', 'Capital needs', 'What it has to put into equipment to keep selling. Less is better.'],
    ['cash', 'Cash conversion', 'How much of its profit turns into real cash.'],
  ];
  const cents = v => Math.abs(v) >= 0.995 ? K.perShare(v) : `${v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.0995 ? 1 : 0)}¢`;
  const answers = () => { const by = Object.fromEntries(((S.biz && S.biz.scorecard) || []).map(c => [c.key, c])); return ASKS.filter(([k]) => by[k] && by[k].grade != null).map(([k, name, say]) => ({ ...by[k], name, say })); };
  function bizCard(key) {
    const c = answers().find(x => x.key === key); if (!c) return null;
    const sea = (S.biz.scorecard || []).find(x => x.key === 'seasonal') || {}, peak = key === 'predictable' && sea.grade === 0 && (sea.rows || []).find(r => /peak/i.test(r[0]));
    const rows = key === 'capital' && c.pair ? [[cx.SYM, cents(c.pair.me)], ...(c.pair.them == null ? [] : [['Industry', cents(c.pair.them)]])]
      : (c.rows || []).map(([l, v]) => [l.replace('Business segments', 'Lines of business').replace('2022 selloff', '2022 crash'), l === 'Largest region' && S.biz.top_zone > 0 ? pct(S.biz.top_zone) : v === 'Net cash' ? 'None' : v.replace(/ vs S&P (.*)/, ' (S&P $1)')]).concat(peak ? [['Busiest around', peak[1]]] : []);
    return { html: `<b class="kp-t">${c.name}</b><p>${c.say}</p>${key === 'capital' && c.pair ? '<span class="kp-s">Equipment spending for every $1 of sales, last 3 years</span>' : ''}<dl class="kp-l${key === 'capital' ? ' in' : ''}">${rows.map(([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` };
  }
  const yr = fy => `’${String(fy).slice(2)}`;
  // What each graph draws: bars side by side, whole columns split into parts, or lines over the years
  const GRAPHS = {
    recession(c) {
      const at = {}, num = t => { const m = /[+−-]?[\d,.]+(?=%)/.exec(t); return m ? parseFloat(m[0].replace('−', '-').replace(',', '')) / 100 : null; };
      const put = (k, bar) => { if (fin(bar.v)) (at[k] = at[k] || []).push(bar); };
      (c.rows || []).forEach(([l, v]) => {
        const y = (/20(08|20|22)/.exec(l) || [])[0];
        if (/^Industry sales/.test(l)) put('Past recessions', { n: 'Sales in its industry', v: num(v), c: 'd' });
        else if (y && /^Sales/.test(l)) put(y, { n: 'Sales', v: num(v), c: 'v' });
        else if (y && / vs S&P /.test(v)) { const [a, b] = v.split(' vs S&P '); put(y, { n: 'Stock', v: num(a), c: 'l' }); put(y, { n: 'S&P 500', v: num(b), c: 'g' }); }
      });
      return { items: Object.entries(at).sort(([a], [b]) => a.localeCompare(b)).map(([l, bars]) => ({ l, bars })), fmt: spct, cap: 1, spread: true };
    },
    predictable(c) {
      const ys = S.biz.years || [], q = (c.rows || []).some(r => /^Quarters/.test(r[0]));
      if (q) return { items: (c.growth || []).map((v, i) => ({ l: c.ends ? new Date(c.ends[i] + 'T12:00').toLocaleDateString('en-US', { month: 'short' }) + ' ’' + c.ends[i].slice(2, 4) : '', bars: [{ n: 'Sales growth', v, c: 'v' }] })), fmt: spct, cap: 1 };
      const om = ys.map(y => y.margin), some = om.filter(fin).length > 2;
      return { items: ys.map(y => ({ l: yr(y.fy), t: y.fy, bars: [{ n: 'Sales growth', v: y.growth, c: 'v' }] })), fmt: spct, cap: 1, over: some ? { n: 'Operating margin', v: om, fmt: pct } : null };
    },
    recurring(c) {
      const L = { share: 'Subscriptions', deferred_revenue: 'Paid in advance', rpo: 'Signed orders' };
      const p = Object.keys(L).map(k => (c.pairs || []).find(x => x.key === k)).filter(Boolean);
      return { items: p.map(x => ({ l: L[x.key], stack: [{ n: cx.SYM, v: x.me }], them: x.them })), whole: x => x > 1 ? `${x.toFixed(1)}×` : pct(x), say: 'Share of a year’s sales', word: !p.length && (c.rows || [])[0] };
    },
    diversified() {
      const m = S.biz.mix || {}, b = S.biz.buyers, part = (l, it) => it && it.length ? { l, stack: it.map(x => ({ n: x.label || x.name, v: x.share })) } : null, line = m.product || m.segment;
      const who = b && (b.parts || []).length ? b.parts.map(x => ({ name: x.name, share: x.pct / 100 })) : null;
      return { items: [who ? part('Customers', who) : b && b.none ? { l: 'Customers', stack: [], none: `No customer above ${pct(b.none)}`, few: ['None', `over ${pct(b.none)}`] } : null, part('Products', line && line.items), part('Places', S.biz.zones || (m.geo && m.geo.items))].filter(Boolean), whole: v => v < 0.005 ? '<1%' : pct(v), say: 'Share of sales' };
    },
    capital(c) {
      const ys = (S.biz.years || []).filter(y => fin(y.capex));
      return { items: ys.map(y => ({ l: yr(y.fy), t: y.fy })), lines: [{ n: 'Equipment per $1 of sales', v: ys.map(y => y.capex), c: 'v' }], ref: c.pair && fin(c.pair.them) ? c.pair.them : null, fmt: cents, cap: 1 };
    },
    cash() {
      const ys = (S.biz.years || []).filter(y => fin(y.cash) || fin(y.profit)), cur = S.biz.currency || 'USD';
      return { items: ys.map(y => ({ l: yr(y.fy), t: y.fy })), lines: [{ n: 'Cash', v: ys.map(y => y.cash), c: 'v' }, { n: 'Profit', v: ys.map(y => y.profit), c: 'g' }].filter(s => s.v.some(fin)), fmt: v => money(v, cur) };
    },
  };
  function quality() {
    const list = answers().map(c => ({ c, g: GRAPHS[c.key](c) })).filter(({ g }) => g.word || g.items.length > (g.lines ? 1 : 0)), n = list.length;
    show('sk-biz-score', n > 1); if (n < 2) return;
    $('sk-biz-grid').className = `kbq n${n === 4 ? 4 : 3}`;
    put($('sk-biz-grid'), list.map(({ c }) => `<div class="kbq-c"><h3><span data-m="biz:${c.key}" tabindex="0">${c.name}</span><b class="${VT[c.grade]}">${esc(c.label)}</b></h3><p id="bq-${c.key}-k"></p><div id="bq-${c.key}"></div></div>`).join(''));
    list.forEach(({ c, g }) => chart('about', 'bq-' + c.key, box => graph(box, $(`bq-${c.key}-k`), g, c.name)));
  }
  // A grid of them: the name (its card opens on pointing), the answer, the key and the graph
  const made = {};
  function graphs(page, id, pre, l) {
    made[pre] = l;
    put($(id), l.map(x => `<div class="kbq-c"><h3><span data-m="${pre}:${x.key}" tabindex="0">${esc(x.name)}</span><b class="${x.tone}">${esc(x.word)}</b></h3><p id="${pre}-${x.key}-k"></p><div id="${pre}-${x.key}-g"></div></div>`).join(''));
    $(id).className = l.length === 1 ? 'kbq n1' : `kbq n${l.length % 2 || l.length === 6 ? 3 : 4}`; l.forEach(x => chart(page, `${pre}-${x.key}-g`, b => graph(b, $(`${pre}-${x.key}-k`), x.g, x.name)));
  }
  function graph(box, key, g, name) {
    const W = Math.round(box.clientWidth), H = g.H || 176, n = g.items.length; if (W < 80) return;   // g.key and an item's told replace what the line above the graph says
    if (g.word) { box.innerHTML = `<div class="kbq-w" style="height:${H}px"><span>${esc(g.word[0])}</span><b>${esc(g.word[1])}</b></div>`; key.textContent = ''; return; }
    const dot = (c, t, v) => `<span><i class="${c}"></i>${esc(t)}${v ? ` <b>${esc(v)}</b>` : ''}</span>`, end = v => v.filter(fin).pop(), f = v => v.toFixed(1), B = H - 26, w = W / n, X = i => (i + 0.5) * w;
    const bars = g.items.flatMap(it => it.bars || []), had = bars.filter(b => fin(b.v)), kinds = had.filter((b, i) => had.findIndex(x => x.n === b.n) === i).sort((a, b) => 'vlgd'.indexOf(a.c) - 'vlgd'.indexOf(b.c));
    const told = (t, l) => `${t ? `<b>${esc(t)}</b>` : ''}${l.map(([c, a, v]) => `<span>${c ? `<i class="${c}"></i>` : ''}${a ? esc(a) + ' ' : ''}<b>${esc(v)}</b></span>`).join('')}`;
    const splitOf = it => it.known && it.all > 0 ? g.split.map(([c, l, k]) => [c, l, `${g.fmt(it[k])} · ${pct(it[k] / it.all)}`]) : [['', '', 'No figures']];
    const legend = g.key ? told('', g.key) : g.split ? told('', splitOf(g.items[n - 1])) : g.halves ? g.halves.map(h => dot(h.c, h.n, g.fmt(h.v))).join('') : g.own ? dot('v', g.own, g.fmt(g.me)) : g.items[0].stack ? `<span>${g.say}</span>${g.items.some(x => fin(x.them)) ? dot('dash', 'Industry') : ''}` : g.lines ? g.lines.map(s => dot(s.c, s.n, fin(s.v[n - 1]) ? g.fmt(s.v[n - 1]) : '')).join('') + (fin(g.ref) ? dot('dash', 'Industry', g.fmt(g.ref)) : '') : kinds.map(b => dot(b.c, b.n, g.spread ? '' : g.fmt(end(bars.map(x => x.v))))).join('') + (g.over ? dot('ln', g.over.n, g.over.fmt(end(g.over.v))) : '') + (g.note ? `<span>${esc(g.note[0])} <b>${esc(g.note[1])}</b></span>` : '');
    let s = '', tell = () => '', every = g.spread || g.own || g.items[0].stack ? 1 : Math.ceil(Math.max(...g.items.map(x => x.l.length)) * 6.6 / w + 0.25);
    if (g.items[0].stack) {   // whole columns: all of a year's sales, its parts from the bottom up
      const bw = Math.min(92, w * 0.62), h = B - 16;
      s = g.items.map((it, i) => {
        const x = X(i) - bw / 2, y = v => B - Math.min(1, v) * h; let a = 0;
        const parts = it.stack.map((p, j) => { const y0 = y(a), y1 = y(a += p.v), gap = j ? 1.5 : 0; return y0 - gap - y1 < 0.6 ? '' : `<rect x="${f(x)}" y="${f(y1)}" width="${f(bw)}" height="${f(y0 - gap - y1)}" style="fill:${it.stack.length > 1 ? shade(j, it.stack.length) : 'var(--k-v)'}" data-j="${j}"/>`; }).join('');
        return `<g data-i="${i}"><clipPath id="bq${box.id}${i}"><rect x="${f(x)}" y="${f(B - h)}" width="${f(bw)}" height="${f(h)}" rx="8"/></clipPath><g clip-path="url(#bq${box.id}${i})"><rect x="${f(x)}" y="${f(B - h)}" width="${f(bw)}" height="${f(h)}" class="all" data-j="-1"/>${parts}</g>${it.few ? it.few.map((t, j) => `<text x="${f(X(i))}" y="${f(B - h / 2 - 3 + j * 16)}" class="in">${t}</text>`).join('') : Math.min(1, it.stack[0].v) * h > 18 ? `<text x="${f(X(i))}" y="${f(y(Math.min(1, it.stack[0].v) / 2) + 5)}" class="in w">${g.whole(it.stack[0].v)}</text>` : it.stack.length > 1 ? '' : `<text x="${f(X(i))}" y="${f(y(it.stack[0].v) - 8)}" class="in">${g.whole(it.stack[0].v)}</text>`}${fin(it.them) ? `<line x1="${f(x - 6)}" x2="${f(x + bw + 6)}" y1="${f(y(it.them))}" y2="${f(y(it.them))}" class="ref"/>` : ''}</g>`;
      }).join('');
      tell = (i, j) => { const it = g.items[i], p = it.stack[j], sum = it.stack.reduce((a, x) => a + x.v, 0);
        return it.none ? told('', [['', '', it.none]]) : 'them' in it ? told(it.l, [['v', cx.SYM, g.whole(it.stack[0].v)], ...(fin(it.them) ? [['dash', 'Industry', g.whole(it.them)]] : [])]) : p ? told('', [['', p.n, g.whole(p.v)]]) : told('', [['', 'Everyone else', g.whole(Math.max(0, 1 - sum))]]); };
    } else if (g.split) {   // a whole column a year, split in two
      const bw = Math.min(34, w * 0.66), h = B - 12;
      s = g.items.map((it, i) => { if (!(it.known && it.all > 0)) return ''; const x = f(X(i) - bw / 2), y = B - it[g.split[0][2]] / it.all * h, gap = y > 13 && y < B - 1 ? 1 : 0, box1 = (a, b, c) => b - a < 0.6 ? '' : `<rect x="${x}" y="${f(a)}" width="${f(bw)}" height="${f(b - a)}" class="${c}"/>`;
        return `<g data-i="${i}"><clipPath id="bq${box.id}${i}"><rect x="${x}" y="12" width="${f(bw)}" height="${f(h)}" rx="5"/></clipPath><g clip-path="url(#bq${box.id}${i})">${box1(12, y - gap, g.split[1][0])}${box1(y + gap, B, g.split[0][0])}</g></g>`; }).join('');
      tell = i => told(g.items[i].t, splitOf(g.items[i]));
    } else {
      const T = g.over ? 58 : g.top ? 26 : 12, all = g.lines ? g.lines.flatMap(x => x.v).concat(g.ref ?? []) : bars.map(b => b.v), v = all.filter(fin), cap = g.cap || Infinity;
      let hi = Math.min(cap, Math.max(0, ...v)), lo = Math.max(-cap, Math.min(0, ...v)); if (hi === lo) hi = 1;
      const Y = x => T + (hi - x) / (hi - lo) * (B - T - (g.top && lo < 0 ? 22 : 0)), z = f(Y(0)), id = 'bqc' + box.id;
      if (g.lines) {
        const P = g.lines.map(l => l.v.map((x, i) => fin(x) ? [n > 1 ? 5 + i / (n - 1) * (W - 10) : W / 2, Y(x)] : null).filter(Boolean)), d = P.map(p => K.curve(p)), last = P[0][P[0].length - 1];
        s = `<defs><clipPath id="${id}"><rect x="0" y="4" width="${W}" height="${B - 2}"/></clipPath><linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${T}" y2="${B}"><stop offset="0" stop-opacity=".22"/><stop offset="1" stop-opacity=".02"/></linearGradient></defs><line x1="0" x2="${W}" y1="${z}" y2="${z}" class="z"/><g clip-path="url(#${id})">${P[0].length > 1 ? `<path d="${d[0]}L${f(last[0])},${z}L${f(P[0][0][0])},${z}Z" fill="url(#${id}g)"/>` : ''}${fin(g.ref) ? `<line x1="0" x2="${W}" y1="${f(Y(g.ref))}" y2="${f(Y(g.ref))}" class="ref"/>` : ''}${d.map((p, i) => `<path d="${p}" class="l ${g.lines[i].c}"/>`).reverse().join('')}</g>`;
        tell = i => told(g.items[i].t, g.items[i].told || [...g.lines.filter(l => fin(l.v[i])).map(l => [l.c, g.lines.length > 1 ? l.n : '', g.fmt(l.v[i])]), ...(fin(g.ref) ? [['dash', 'Industry', g.fmt(g.ref)]] : [])]);
      } else {
        const most = Math.max(...g.items.map(x => x.bars.length)), bw = Math.min(g.H ? 64 : g.spread ? 30 : 34, w * 0.66 / most), gap = most > 1 ? 3 : 0;
        s = `<line x1="0" x2="${W}" y1="${z}" y2="${z}" class="z"/>` + g.items.map((it, i) => `<g data-i="${i}">${it.bars.map((b, j) => {
          if (!fin(b.v)) return ''; const k = it.bars.length, x = X(i) - (bw * k + gap * (k - 1)) / 2 + j * (bw + gap), y0 = Y(0), y1 = Y(Math.max(-cap, Math.min(cap, b.v))), h = Math.max(2, Math.abs(y1 - y0)), r = Math.min(5, bw / 3, h), up = b.v >= 0, e = up ? y0 - h : y0 + h, q = up ? r : -r;
          return `<path d="M${f(x)},${f(y0)}V${f(e + q)}Q${f(x)},${f(e)} ${f(x + r)},${f(e)}H${f(x + bw - r)}Q${f(x + bw)},${f(e)} ${f(x + bw)},${f(e + q)}V${f(y0)}Z" class="${b.c}"/>${g.top ? `<text x="${f(x + bw / 2)}" y="${f(up ? e - 8 : e + 17)}" class="in">${g.fmt(b.v)}</text>` : ''}`; }).join('')}</g>`).join('');
        if (g.halves) s += g.halves.map(h => h.at.length ? `<line x1="${f(X(h.at[0]) - w / 2 + 3)}" x2="${f(X(h.at[h.at.length - 1]) + w / 2 - 3)}" y1="${f(Y(Math.max(-cap, Math.min(cap, h.v))))}" y2="${f(Y(Math.max(-cap, Math.min(cap, h.v))))}" class="ref"/>` : '').join('');
        if (g.over) { const o = g.over.v, ok = o.filter(fin), a = Math.max(-1, Math.min(...ok)), b = Math.max(...ok), y = x => 44 - (b > a ? (Math.max(a, x) - a) / (b - a) : 0.5) * 36, p = o.map((x, i) => fin(x) ? [X(i), y(x)] : null).filter(Boolean); s += `<path d="${K.curve(p)}" class="l ln"/>`; }
        tell = i => told(g.items[i].t || g.items[i].l, g.items[i].told || [...g.items[i].bars.filter(b => fin(b.v)).map(b => [b.c, b.n, g.fmt(b.v)]), ...(g.over && fin(g.over.v[i]) ? [['ln', g.over.say || 'Margin', g.over.fmt(g.over.v[i])]] : [])]);
      }
    }
    const lx = i => g.lines ? 5 + (n > 1 ? i / (n - 1) : 0.5) * (W - 10) : X(i); if (g.lines) every = Math.max(1, Math.ceil(34 / (W / n)));
    if (g.dates) { const at = g.items.map((it, i) => it.l ? i : -1).filter(i => i >= 0), k = Math.ceil(at.length * 38 / W); at.forEach((i, j) => { if (j % k || lx(i) < 12 || lx(i) > W - 12) return; s += `<text x="${f(lx(i))}" y="${H - 5}">${esc(g.items[i].l)}</text>`; }); }   // points closer than a year: only the years are named
    else s += g.items.map((it, i) => (n - 1 - i) % every ? '' : `<text x="${f(lx(i))}" y="${H - 5}" ${g.lines && (i === 0 || i === n - 1) ? `style="text-anchor:${i ? 'end' : 'start'}"` : ''}>${esc(it.l)}</text>`).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)}">${s}<line class="cross" y1="4" y2="${B}"/></svg>`; key.innerHTML = legend;
    const svg = box.firstChild, cross = svg.lastChild; let was = '';
    const go = e => {
      const x = e.clientX - svg.getBoundingClientRect().left, i = Math.max(0, Math.min(n - 1, g.lines ? Math.round((x - 5) / ((W - 10) / Math.max(1, n - 1))) : Math.floor(x / w))), part = g.items[i].stack ? e.target.closest('[data-j]') : null, j = part ? +part.dataset.j : g.items[i].stack ? 0 : null, now = `${i}.${j}`;
      if (now === was) return; was = now; svg.classList.add('on'); key.innerHTML = tell(i, j);
      svg.querySelectorAll('[data-i]').forEach(c => c.classList.toggle('cur', +c.dataset.i === i)); svg.querySelectorAll('[data-j]').forEach(c => c.classList.toggle('off', g.items[i].stack.length > 1 && +c.dataset.j !== j && !!c.closest('.cur')));
      if (g.lines) { cross.setAttribute('x1', lx(i)); cross.setAttribute('x2', lx(i)); }
    };
    const out = () => { was = ''; svg.classList.remove('on'); key.innerHTML = legend; svg.querySelectorAll('.cur,.off').forEach(c => c.classList.remove('cur', 'off')); };
    svg.onpointermove = go; svg.onpointerdown = go; svg.onpointerleave = out; svg.onpointercancel = out;
    if (g.go) { svg.style.cursor = 'pointer'; svg.onclick = e => g.go(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - svg.getBoundingClientRect().left) / w)))); }
  }

  // ── Business: Moat ──────────────────────────────────────────────────────
  const LEVELS = ['None', 'Thin', 'Narrow', 'Wide'], VERD = ['None', 'Some', 'Strong'];
  const small = v => v > 0 && v < 0.001 ? '<0.1%' : pct(v, v && Math.abs(v) < 0.01 ? 1 : 0);
  const pts = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)} pts`;
  const ahead = y => y >= 1 ? `${y.toFixed(1)} years` : y * 12 < 1 ? 'under a month' : `${Math.round(y * 12)} month${Math.round(y * 12) === 1 ? '' : 's'}`;
  // The graph of each edge (drawn by graph(), like the ones of Business quality)
  const EDGES = {
    pricing: () => against('Gross margin', 'gm'),
    cost: () => against(S.moat.financial ? 'Profit margin' : 'Operating margin', 'om'),
    lockin(s) {
      const ys = S.moat.series.filter(r => fin(r.growth));
      return { items: ys.map(r => ({ l: yr(r.fy), t: r.fy, bars: [{ n: 'Sales growth', v: r.growth, c: 'v' }] })), fmt: spct, cap: 1, note: s.ahead ? ['Signed ahead', ahead(s.ahead)] : null };
    },
    scale(s) {
      const top = (s.top || []).map(x => ({ n: x.symbol, v: x.share, me: x.symbol === cx.SYM })); if (!top.some(x => x.me)) top.splice(5, 9, { n: cx.SYM, v: s.share, me: true });
      return { items: top.map(x => ({ l: x.n, bars: [{ n: '', v: x.v, c: x.me ? 'v' : 'g' }] })), fmt: small, own: 'Share of industry sales', me: s.share };
    },
  };
  function against(n, k, them = k + '_ind') {
    const ys = S.moat.series.filter(r => fin(r[k])), ind = ys.map(r => r[them]);
    return { items: ys.map(r => ({ l: yr(r.fy), t: r.fy })), lines: [{ n, v: ys.map(r => r[k]), c: 'v' }, { n: 'Industry', v: ind, c: 'g' }].filter(l => l.v.some(fin)), fmt: small, cap: 1 };
  }
  // Which way it is going: the last 3 years beside the 3 before, a bar a year
  const MOVES = {
    ret: ['Return lead', 'How much more it earns on the money invested than its industry does, in percentage points.', '3 points or more is a change.'],
    gm: ['Gross margin lead', 'How much more of each sale is left after the cost of the product than in its industry, in percentage points.', '2 points or more is a change.'],
    share: ['Share of industry sales', 'Its sales as a part of what the companies in its industry sell together.', 'A tenth more or less, and at least half a point, is a change.'],
  };
  const moves = () => ((S.moat && S.moat.direction && S.moat.direction.nums) || []).filter(x => x.years && x.years.length > 1);
  function lead({ key, years, then, now }) {
    const sh = key === 'share', late = r => r.fy > S.moat.fy - 3, f = sh ? small : pts;
    return { items: years.map(r => ({ l: yr(r.fy), t: r.fy, bars: [{ n: '', v: r.v, c: late(r) ? 'v' : 'l' }] })), fmt: f, cap: sh ? 0 : 1,
      halves: [['l', sh ? '3 years ago' : '3 years before', then], ['v', sh ? 'Now' : 'Last 3 years', now]].map(([c, n, v]) => ({ c, n, v, at: sh ? [] : years.map((r, i) => late(r) === (c === 'v') ? i : -1).filter(i => i >= 0) })) };
  }
  // What the edges add up to: its returns against its industry's, and its moat beside its closest rivals'
  function results() {
    const d = S.moat, ret = against(cx.SYM, 'ret', 'ind'), r = ret.items.length ? d.series.filter(x => fin(x.ret)).pop() : null, gap = r && fin(r.ind) ? r.ret - r.ind : null, out = [];
    const peers = (d.peers || []).filter(p => fin(p.score)), me = peers.find(p => p.self);
    ret.cap = 2;
    if (ret.items.length > 1) out.push({ key: 'earn', name: d.financial ? 'Profit on the owners’ money' : 'Profit on the money invested', word: gap == null ? '' : gap >= 0.03 ? 'Ahead' : gap <= -0.03 ? 'Behind' : 'Level', tone: gap == null ? '' : VT[gap <= -0.03 ? 0 : gap >= 0.03 && r.ret > 0 ? 2 : 1], g: ret });
    if (me && peers.length > 1) out.push({ key: 'rivals', name: 'Against the closest rivals', word: `#${1 + peers.filter(p => p.score > me.score).length} of ${peers.length}`, tone: '',
      g: { items: peers.map(p => ({ l: p.symbol, t: short(p.name) || p.symbol, bars: [{ n: p.level === 'None' ? 'No moat' : p.level, v: p.score, c: p.self ? 'v' : 'g' }] })), fmt: v => v.toFixed(1), own: 'Moat score', me: me.score,
        go: i => { if (!peers[i].self) location.href = `stock.html?s=${encodeURIComponent(peers[i].symbol)}#moat`; } } });
    return out;
  }
  function moatCard(key) {
    if (key === 'earn' || key === 'rivals') {
      const d = S.moat, x = d && results().find(z => z.key === key); if (!x) return null;
      const say = key === 'earn' ? `${d.measure}: yearly profit as a share of ${d.financial ? 'the owners’ money' : 'all the money put into the business'}. The gap to the industry is what the moat earns.` : 'The moat score, out of 10, of the companies it competes with most. Click one to open its page.';
      const l = key === 'earn' ? x.g.lines.map(z => [z.n, z.v.filter(fin).length ? small(z.v.filter(fin).pop()) : 'n/a']) : x.g.items.map(z => [z.t, z.bars[0].v.toFixed(1)]);
      return { html: `<b class="kp-t">${esc(x.name)}</b><p>${esc(say)}</p><dl class="kp-l">${l.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>` };
    }
    const s = ((S.moat || {}).sources || []).find(x => x.key === key), m = moves().find(x => x.key === key), row = ([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`;
    if (m) { const f = key === 'share' ? small : pts, [t, say, rule] = MOVES[key]; return { html: `<b class="kp-t">${t}</b><p>${say} ${rule}</p><dl class="kp-l">${[[key === 'share' ? '3 years ago' : 'Average, 3 years before', f(m.then)], [key === 'share' ? 'Now' : 'Average, last 3 years', f(m.now)]].map(row).join('')}</dl>` }; }
    if (!s) return null;
    const p = s.pair, grew = (s.years || []).filter(Boolean).length, rows = [[cx.SYM, small(p.me)], ...(p.them == null ? [] : [[p.them_name || 'Industry', small(p.them)]])];
    if (s.place) rows.push(['Rank by sales', `#${s.place} of ${s.of}`]); if (s.ahead && s.years.length) rows.push(['Years sales grew', `${grew} of ${s.years.length}`]);
    return { html: `<b class="kp-t">${esc(s.title)}</b><p>${esc(s.q)}</p><span class="kp-s">${esc(p.name)}</span><dl class="kp-l">${rows.map(row).join('')}</dl>` };
  }
  // A verdict on a scale from least to most: a hairline at the first step, opening up to the last. The company's own step is filled
  function widening(box, steps, on, tn, label) {
    const n = steps.length, H = innerWidth < 760 ? 170 : 240;
    box.innerHTML = `<div class="kr-hill"></div><div class="kr-steps" style="grid-template-columns:repeat(${n},1fr)">${steps.map((l, i) => `<div class="${i === on ? 'on ' + tn : ''}"><span>${String(i + 1).padStart(2, '0')}</span><em>${esc(l)}</em></div>`).join('')}</div>`;
    const el = box.firstChild, W = Math.round(el.clientWidth); if (W < 80) return;
    const half = u => 1.5 + (H / 2 - 4) * Math.pow(u, 1.8), mid = H / 2, at = Array.from({ length: 61 }, (_, i) => i / 60);
    const band = (a, b) => { const u = [a, ...at.filter(x => x > a && x < b), b], p = (x, s) => `${(x * W).toFixed(1)},${(mid + s * half(x)).toFixed(1)}`; return `M${u.map(x => p(x, -1)).join('L')}L${[...u].reverse().map(x => p(x, 1)).join('L')}Z`; };
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><path d="${band(0, 1)}" class="kmo"/><path d="${band(on / n, (on + 1) / n)}" class="kmo on ${tn}"/></svg>`;
  }
  function moat() {
    const d = S.moat; show('sk-moat-card', !!d); if (!d) return;
    if (d.score == null) { put($('mt-top'), topline('The moat is *too new to rate*', '', '', `FY${d.fy}`)); return; }
    const lv = LEVELS.indexOf(d.level);
    put($('mt-top'), topline(d.level === 'None' ? 'The business has *no moat*' : `The moat is *${d.level.toLowerCase()}*`, '', 'v', `FY${d.fy}`).replace('</h2>', `</h2><span class="kv-of">${d.score.toFixed(1)}<i>/10</i></span>`));
    if (lv >= 0) chart('moat', 'mt-hill', b => widening(b, LEVELS, lv, 'v', `${cx.SYM}: ${LEVELS[lv]}, ${d.score.toFixed(1)} out of 10`));
    const src = (d.sources || []).filter(s => s.pair && s.pair.me != null && EDGES[s.key]).map(s => ({ key: s.key, name: s.title, word: s.verdict == null ? 'No data' : VERD[s.verdict], tone: VT[s.verdict] || '', g: EDGES[s.key](s) })).filter(x => x.g.items.length > (x.g.lines ? 1 : 0));
    src.push(...results()); show('mt-src-card', src.length > 0); if (src.length) graphs('moat', 'mt-src', 'mt', src);
    cx.lockNote($('mt-src'), 'sk-moat-lock', 'full_history', d.history && d.history.hidden > 0 ? { title: `Showing the last ${d.history.years} years`, body: 'The full record is part of Keyn Unlocked.' } : null);
    const dn = d.direction, nums = moves();
    show('mt-dir', nums.length > 0);
    if (nums.length) {
      put($('mt-dir-top'), topline({ Widening: 'The moat is *growing*', Stable: 'The moat is *holding steady*', Narrowing: 'The moat is *narrowing*' }[dn.level] || 'Where the moat is going', '', { Widening: 'good', Stable: 'ok', Narrowing: 'bad' }[dn.level]));
      graphs('moat', 'mt-dir-body', 'mt', nums.map(x => ({ key: x.key, name: MOVES[x.key][0], word: ['Shrinking', 'Steady', 'Growing'][x.move + 1], tone: VT[x.move + 1], g: lead(x) })));
    }
  }
  const short = s => (s || '').replace(/\s*\(.*$/, '').replace(/\s+(American Depositary|Common Stock|Ordinary Shares).*$/i, '').replace(/\s+-$/, '').replace(/\s+-\s+Class .*$/i, '').replace(/,? (Inc\.?|Corporation|Corp\.?|Incorporated|Ltd\.?|plc|N\.V\.|S\.A\.)$/i, '');

  // ── Business: Phase > How we know ───────────────────────────────────────
  // What the phase was read from, each as one graph of the yearly figures with its answer beside the name (drawn by graph())
  function proofs() {
    const d = S.phase; if (!d) return [];
    const now = d.now || {}, rows = d.series || [], cur = d.currency || 'USD', m = v => money(v, cur), n = rows.length - 1, last = rows[n] || {}, back = rows[Math.max(0, n - 3)] || {}, ago = Math.min(3, n), years = `${ago} year${ago === 1 ? '' : 's'}`, out = [];   // against 3 years earlier, or its first year
    const has = k => rows.filter(r => fin(r[k])).length > 1, from = k => rows.slice(Math.max(0, rows.findIndex(r => fin(r[k])))), idx = (t, v) => t.findIndex(x => v < x), at = r => ({ l: yr(r.fy), t: r.fy });
    const bars = (name, k, over) => { const ys = from(k); return { items: ys.map(r => ({ ...at(r), bars: [{ n: name, v: r[k], c: 'v' }] })), fmt: m, over: over && ys.filter(r => fin(r[over.k])).length > 1 ? { n: over.n, say: over.n, v: ys.map(r => r[over.k]), fmt: over.fmt } : null }; };
    const add = (key, name, say, words, on, g, card) => out.push({ key, name, say, word: words[on], tone: /^N/.test(words[on]) ? '' : ['bad', 'ok', 'good', 'good'][on], g, card: card.filter(x => x[1] != null) });
    const was = (k, f) => ago && fin(back[k]) ? f(back[k]) : null, STEP = [0, 0.08, 0.2, Infinity];
    if (fin(now.g)) add('growth', 'Growth', 'Is it still growing fast?', ['Shrinking', 'Slow', 'Steady', 'Fast'], idx([0, 0.07, 0.15, Infinity], now.g),
      has('revenue') ? bars('Sales', 'revenue', { n: 'Growth', k: 'growth', fmt: spct }) : { items: [{}], word: ['Profit growth a year', spct(now.g)] }, [[`Growth a year, last ${years}`, spct(now.g)], ['Latest year', fin(last.growth) ? spct(last.growth) : null]]);
    if (fin(now.om)) add('profit', 'Profit', d.financial ? 'How much of its sales is left as profit?' : 'How much of its sales is left as operating profit?', ['Losing money', 'Thin', 'Healthy', 'High'], idx(STEP, now.om),
      has('profit') ? bars('Profit', 'profit', { n: 'Margin', k: 'margin', fmt: pct }) : { items: [{}], word: ['Margin', pct(now.om)] }, [['Margin', pct(now.om)], [`${years} earlier`, was('margin', pct)]]);
    if (!d.financial && fin(now.fcf)) {
      const ys = from('ocf');
      add('cash', 'Cash', 'Does it bring in more cash than it spends? The gap between the lines is its free cash flow.', ['Burning cash', 'Thin', 'Healthy', 'High'], idx(STEP, now.fcf),
        has('ocf') ? { items: ys.map(at), lines: [{ n: 'Cash earned', v: ys.map(r => r.ocf), c: 'v' }, { n: 'Spent on equipment', v: ys.map(r => r.capex), c: 'g' }].filter(l => l.v.some(fin)), fmt: m } : { items: [{}], word: ['Free cash flow', `${pct(now.fcf)} of sales`] },
        [['Free cash flow', fin(last.ocf) ? m(last.ocf - (last.capex || 0)) : null], ['Share of sales', pct(now.fcf)], [`${years} earlier`, was('fcf', pct)]]);
    }
    if (rows.some(r => r.buybacks != null || r.dividends != null || r.shares != null)) {
      const bb = rows.slice(-3).reduce((t, r) => t + (r.buybacks || 0), 0), ch = ago && last.shares && back.shares ? last.shares / back.shares - 1 : null, sh = v => money(v, 'USD').replace('$', '');
      add('buybacks', 'Buybacks', 'Money spent on its own shares. They only help when the number of shares falls.', ['None', 'Less than it issues', 'Holding steady', 'Shares falling'], bb <= 0 ? 0 : ch == null ? 2 : ch > 0.005 ? 1 : ch >= -0.005 ? 2 : 3,
        rows.some(r => r.buybacks) && has('buybacks') ? bars('Spent', 'buybacks', { n: 'Shares', k: 'shares', fmt: sh }) : has('shares') ? { items: from('shares').map(at), lines: [{ n: 'Shares', v: from('shares').map(r => r.shares), c: 'v' }], fmt: sh } : { items: [{}], word: ['Spent on buybacks', bb > 0 ? m(bb) : 'None'] },
        [['Spent, last 3 years', bb > 0 ? m(bb) : 'None'], [`Number of shares, ${years}`, ch == null ? null : spct(ch, 1)]]);
      const dn = last.dividends || 0, was3 = ago && back.dividends || 0, r = dn && was3 ? dn / was3 - 1 : null;
      add('dividends', 'Dividends', 'Cash paid out to shareholders each year.', ['None', 'Cut', 'Steady', 'Growing'], !dn ? 0 : r == null ? 3 : r < -0.1 ? 1 : r > 0.1 ? 3 : 2,
        rows.some(x => x.dividends) && has('dividends') ? bars('Paid', 'dividends') : { items: [{}], word: ['Dividends', dn ? m(dn) : 'None'] },
        [['Latest year', dn ? m(dn) : 'None'], [`${years} earlier`, was3 ? m(was3) : null], [`Paid out, with buybacks, share of ${d.financial ? 'profit' : 'free cash flow'}`, fin(now.payout) ? pct(now.payout) : null]]);
    }
    // a young company puts everything back in, a mature one pays most of it out. Of a bank: its profit, paid out or kept
    const use = rows.map(r => { const out = (r.buybacks || 0) + (r.dividends || 0), into = d.financial ? Math.max(0, (r.profit || 0) - out) : (r.rnd || 0) + (r.capex || 0); return { ...at(r), out, into, all: out + into, known: d.financial ? fin(r.profit) : fin(r.rnd) || fin(r.capex) }; });
    const ys = use.slice(Math.max(0, use.findIndex(u => u.known && u.all > 0))), u3 = ys.slice(-3).filter(u => u.known), sum = k => u3.reduce((t, u) => t + u[k], 0);
    if (ys.filter(u => u.known && u.all > 0).length > 1 && sum('all') > 0) {
      const share = sum('out') / sum('all'), inn = d.financial ? 'Kept' : 'Reinvested';
      out.push({ key: 'use', name: d.financial ? 'Keep or pay out' : 'Reinvest or pay out', say: d.financial ? 'How much of its profit it keeps to grow, and how much it pays out in dividends and buybacks. Mature companies pay out most of it.' : 'What it puts back into the business, in research and equipment, against what it pays out in dividends and buybacks. Young companies put it all back in; mature ones pay most of it out.',
        word: share < 1 / 3 ? (d.financial ? 'Mostly kept' : 'Mostly reinvests') : share > 2 / 3 ? 'Mostly pays out' : 'Does both', tone: '', g: { items: ys, split: [['v', inn, 'into'], ['l', 'Paid out', 'out']], fmt: m },
        card: [[`${inn}, last ${u3.length} years`, m(sum('into'))], [`Paid out, last ${u3.length} years`, m(sum('out'))], ...(d.financial ? [] : [['Research, latest year', fin(last.rnd) ? m(last.rnd) : null], ['Equipment, latest year', fin(last.capex) ? m(last.capex) : null]])].filter(x => x[1] != null) });
    }
    return out;
  }
  const proofCard = (l, key) => { const p = l.find(x => x.key === key); return p && { html: `<b class="kp-t">${p.name}</b><p>${p.say}</p><dl class="kp-l">${p.card.map(([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` }; };
  function phase() {
    const d = S.phase; if (!d) return;
    const l = proofs(); show('sk-ph-proof', l.length > 0); if (l.length) graphs('phase', 'sk-ph-grid', 'ph', l);
    cx.lockNote($('sk-ph-grid'), 'sk-ph-lock', 'full_history', d.history && d.history.hidden > 0 ? { title: `Based on the last ${d.history.years} years`, body: 'The full record is part of Keyn Unlocked.' } : null);
  }

  // ── Driver ──────────────────────────────────────────────────────────────
  const PAGES = [overview, mix, customers, quality, moat, phase, statements, ratios, earnings, dividends, risk, growth, valuation];
  function sync() { S = cx.get(); if (S.compare !== cmpSeen) { cmpSeen = S.compare; byKey = {}; ((S.compare && S.compare.groups) || []).forEach(g => g.rows.forEach(m => { byKey[m.key] = m; })); } }
  function render() { if (!cx) return; sync(); (cx.isOther ? [overview] : PAGES).forEach(f => { try { f(); } catch (e) { console.error('[stock-views]', f.name, e); } }); }   // one page's bad data must not take down the rest
  function draw(page) { if (!cx) return; Object.entries(drawn).forEach(([id, [p, fn]]) => { const b = $(id); if (p === page && b && b.offsetParent) try { fn(b); } catch (e) { console.error('[stock-views]', id, e); } }); }
  window.KeynViews = {
    init(c) {
      cx = c; K.card(lookup);
      document.addEventListener('click', e => {
        const p = e.target.closest('[data-period]'), a = e.target.closest('[data-axis]'), l = e.target.closest('[data-line]'), f = e.target.closest('[data-finall]'), o = e.target.closest('[data-ovp]');
        if (o) { ovp = o.dataset.ovp; pin = null; books(); }
        if (p) { period = p.dataset.period; finAll = false; statements(); draw('statements'); } else if (a) { axis = a.dataset.axis; mix(); draw('about'); }
        else if (l) { line = l.dataset.line; statements(); draw('statements'); if (!e.target.closest('td:not(:first-child)')) K.tapCard(document.querySelector(`[data-m="fin:${line}"]`)); } else if (f) { finAll = !finAll; statements(); draw('statements'); }
        if (p || a || l || o) { const k = p ? 'period' : a ? 'axis' : o ? 'ovp' : 'line', q = (p || a || l || o).dataset[k], b = [...document.querySelectorAll(`[data-${k}="${q}"]`)].find(x => x.offsetParent); if (b && e.detail === 0) (b.querySelector('button') || b).focus(); }   // the keyboard stays on what it pressed
      });
      // pointing at a line lights up its stream or its bars
      document.addEventListener('pointerover', e => {
        const r = e.target.closest('.kmx-r,.kmx-s g[data-i],.kbc [data-i]'), box = r && r.closest('.kmx,.kbc');
        if (hot && hot !== box) { hot.removeAttribute('data-hot'); hot.querySelectorAll('.hot').forEach(x => x.classList.remove('hot')); hot = null; }
        if (!box) return;
        hot = box; box.setAttribute('data-hot', ''); box.querySelectorAll('[data-i]').forEach(x => x.classList.toggle('hot', x.dataset.i === r.dataset.i));
      });
    },
    render, draw, worth, parts: { topline, stat, stats, shareRun, graphs, shade, closes, yearly, isBank, finCur, metric: M, periods: all }, prices: () => dayCloses, loadPrices: () => { loadPrices(); return pricesReq || Promise.resolve(); },
    open(page) { if (!cx) return; sync(); if (page === 'overview') loadPrices(); if (page === 'earnings') earnings(); if (page === 'earnings' || page === 'statements') loadReports(); draw(page); },
  };
})();
