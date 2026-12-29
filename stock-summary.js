/**
 * Stock page: Financials > Summary, a page of window.KeynPages (stock-pages.js). Three questions, each answered by its title:
 *
 *   How is the business doing?   sales and profit of every year or quarter, and the sales analysts expect after them
 *   Are the finances healthy?    what is left of each sale, the cash that comes in, cash against debt (of a bank: the
 *                                return on its equity and the cushion under its loans)
 *   What comes next?             earnings per share with the range of forecasts, how those moved, growth beside the industry's
 *
 * Figures are the company's filings in dollars. One without them here (most foreign companies) is read from the fiscal
 * years behind its life cycle, in its own currency. What is missing is left out.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, spct, fin, step, state, add } = window.KeynPages.kit, K = window.KeynKit, { esc } = K, { topline, graphs, yearly, isBank, metric, finCur, periods } = window.KeynViews.parts;
  const p0 = v => pct(v).replace(/^-/, '−');
  const than = () => state.S.compare && state.S.compare.kind === 'sector' ? 'Sector' : 'Industry';
  const f1 = v => v.toFixed(1), y2 = d => `’${String(d).slice(2, 4)}`, T = ['bad', '', 'good', 'good'], MARGIN = [0, 0.08, 0.2, Infinity];   // the steps of the Phase page
  let per = 'A', cards = {};

  // ── The periods, oldest first ───────────────────────────────────────────
  const qName = d => state.cx.date(d, { month: 'short', year: '2-digit' }).replace(' ', ' ’');
  function rowsOf(p) {
    const S = state.S, own = periods(p).filter(r => fin(r.revenue)), back = p === 'A' ? 1 : 4, n = 8, grow = (l, i, k) => { const b = l[i - back]; return b && b[k] > 0 && fin(l[i][k]) ? l[i][k] / b[k] - 1 : null; };
    if (own.length > 1) return { cur: 'USD', rows: own.map((r, i) => ({ end: r.period_end, l: p === 'A' ? r.period_end.slice(0, 4) : qName(r.period_end), t: p === 'A' ? `Fiscal ${r.period_end.slice(0, 4)}` : `Quarter to ${qName(r.period_end)}`, s: p === 'A' ? y2(r.period_end) : qName(r.period_end),
      sales: r.revenue, profit: r.net_income, op: r.operating_income, gross: r.gross_profit, fcf: r.free_cash_flow, cash: r.cash, debt: r.total_debt, equity: r.equity, assets: r.total_assets, g: grow(own, i, 'revenue') })).slice(-n) };
    const ph = p === 'A' && S.phase, l = ((ph && ph.series) || []).filter(r => r.revenue > 0);
    if (l.length < 2) return { cur: 'USD', rows: [] };
    return { cur: ph.currency || 'USD', far: true, rows: l.map((r, i) => ({ end: `${r.fy}`, l: String(r.fy), t: `Fiscal ${r.fy}`, s: y2(r.fy), sales: r.revenue, profit: r.profit, op: !ph.financial && fin(r.margin) ? r.margin * r.revenue : null, fcf: fin(r.ocf) ? r.ocf - (r.capex || 0) : null, g: grow(l, i, 'revenue') })).slice(-n) };
  }
  // The year-earlier sales behind the forecasts are sometimes a stray figure (a quarter's, another currency's)
  const sane = (e, near) => e.rev_year_ago > 0 && near > 0 && e.rev_year_ago / near > 0.5 && e.rev_year_ago / near < 2;
  // The sales analysts expect after the last of them, brought to the same currency
  function expected(p, d) {
    const a = (state.S.stock && state.S.stock.analysts) || {}, last = d.rows[d.rows.length - 1], es = (a.estimates || []).filter(e => (p === 'A' ? /y$/ : /q$/).test(e.period) && e.rev_avg > 0 && (d.far ? +e.end_date.slice(0, 4) > +last.end : e.end_date > last.end)); if (!es.length) return [];
    const gap = d.far ? (+es[0].end_date.slice(0, 4) - +last.end) * 365 : (new Date(es[0].end_date) - new Date(last.end)) / 864e5, one = p === 'A' ? 400 : 125, out = []; let rate = 1;
    if (d.cur !== finCur()) { if (p !== 'A' || gap > one || !(es[0].rev_year_ago > 0)) return []; rate = last.sales / es[0].rev_year_ago; }   // at the last year's own rate
    if (gap > one) { if (gap > one * 2) return []; const y = new Date(es[0].end_date), prev = p === 'A' ? `${y.getUTCFullYear() - 1}` : null;   // one was reported since, and its filing isn't here yet
      if (prev && sane(es[0], last.sales)) out.push({ l: prev, t: `Fiscal ${prev}`, sales: es[0].rev_year_ago, g: es[0].rev_year_ago / last.sales - 1 }); else { y.setUTCDate(1); y.setUTCMonth(y.getUTCMonth() - 3); const l = prev || qName(y.toISOString().slice(0, 10)); out.push({ l, t: `${p === 'A' ? `Fiscal ${l}` : `Quarter to ${l}`}, not filed yet`, gap: true }); } }
    es.forEach(e => { const y = e.end_date.slice(0, 4); out.push({ l: p === 'A' ? y : qName(e.end_date), t: `${p === 'A' ? `Fiscal ${y}` : `Quarter to ${qName(e.end_date)}`}, expected`, sales: e.rev_avg * rate, lo: e.rev_low > 0 ? e.rev_low * rate : null, hi: e.rev_high > 0 ? e.rev_high * rate : null, g: p === 'Q' ? e.rev_year_ago > 0 ? e.rev_avg / e.rev_year_ago - 1 : null : (q => q.gap ? null : e.rev_avg * rate / q.sales - 1)(out[out.length - 1] || last), est: true }); });
    return out;
  }

  // ── The picture: a column of sales with the profit inside it ────────────
  function picture(box, key, items, cur) {
    const phone = box.clientWidth < 600, first = items.findIndex(x => x.est), keep = phone ? 5 : 8, cut = Math.max(0, (first < 0 ? items.length : first) - keep), l = items.slice(cut), n = l.length, W = Math.round(box.clientWidth), H = phone ? 250 : 330; if (W < 80) return;
    const cash = v => K.money(v, cur), w = W / n, bw = Math.min(84, w * 0.62), top = 40, B = H - 30, vals = l.filter(x => !x.gap), hi = Math.max(...vals.map(x => Math.max(x.sales, x.profit || 0))), lo = Math.min(0, ...vals.map(x => Math.max(-hi, x.profit || 0))), low = lo < 0 ? B - 8 : B, Y = v => top + (hi - v) / (hi - lo) * (low - top), z = Y(0), X = i => (i + 0.5) * w, e0 = l.findIndex(x => x.est);
    const col = (i, v, c, wd = bw) => { const y = Y(Math.max(-hi, v)), h = Math.max(2, Math.abs(z - y)), r = Math.min(8, wd / 4, h), s = v < 0 ? -1 : 1, e = z - s * h, x = X(i) - wd / 2; return `<path d="M${f1(x)},${f1(z)}V${f1(e + s * r)}Q${f1(x)},${f1(e)} ${f1(x + r)},${f1(e)}H${f1(x + wd - r)}Q${f1(x + wd)},${f1(e)} ${f1(x + wd)},${f1(e + s * r)}V${f1(z)}Z" class="${c}"/>`; };
    const s = l.map((x, i) => { const name = `<text x="${f1(X(i))}" y="${H - 6}">${esc(phone && per === 'A' ? '’' + x.l.slice(2) : phone ? x.l.slice(0, 3) : x.l)}</text>`; if (x.gap) return `<g data-i="${i}"><rect x="${f1(i * w)}" y="0" width="${f1(w)}" height="${H}" fill="transparent"/>${name}</g>`; const g = fin(x.g) && Math.abs(x.g) < 10 && w > 38 ? `<text x="${f1(X(i))}" y="${f1(Y(x.sales) - 11)}" class="g">${spct(x.g)}</text>` : '';
      return `<g data-i="${i}"><rect x="${f1(i * w)}" y="0" width="${f1(w)}" height="${H}" fill="transparent"/>${col(i, x.sales, x.est ? 'e' : 's')}${!x.est && fin(x.profit) && x.profit ? col(i, x.profit, x.profit < 0 ? 'r' : 'p') : ''}${g}${name}</g>`; }).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Sales and profit. ${vals.map(x => `${x.t}: ${cash(x.sales)}${fin(x.profit) ? `, profit ${cash(x.profit)}` : ''}`).join('. ')}`)}"><line x1="0" x2="${W}" y1="${f1(z)}" y2="${f1(z)}" class="z"/>${s}</svg>`;
    const dot = (c, t, v, x) => `<span><i class="${c}"></i>${t} <b>${v}</b>${x ? ` ${x}` : ''}</span>`, tell = i => { const x = l[i]; if (x.gap) return `<b>${x.t}</b>`; const m = x.sales > 0 && fin(x.profit) ? x.profit / x.sales : null;
      return `<b>${esc(x.t)}</b>${dot(x.est ? 'e' : 's', 'Sales', cash(x.sales), fin(x.g) ? spct(x.g) : '')}${x.est ? x.lo && x.hi ? `<span>Between <b>${cash(x.lo)}</b> and <b>${cash(x.hi)}</b></span>` : '' : fin(x.profit) ? dot(x.profit < 0 ? 'r' : 'p', x.profit < 0 ? 'Loss' : 'Profit', cash(x.profit), fin(m) && Math.abs(m) < 10 ? `${pct(Math.abs(m))} of sales` : '') : ''}`; };
    const at = e0 < 0 ? n - 1 : l.slice(0, e0).reduce((a, x, i) => fin(x.profit) ? i : a, 0), rest = tell(at) + (e0 >= 0 ? '<span class="x"><i class="e"></i>Expected by analysts</span>' : ''), svg = box.firstChild; key.innerHTML = rest;
    svg.onpointermove = svg.onpointerdown = ev => { const i = Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - svg.getBoundingClientRect().left) / w))); svg.classList.add('on'); svg.querySelectorAll('[data-i]').forEach(c => c.classList.toggle('cur', +c.dataset.i === i)); key.innerHTML = tell(i); };
    svg.onpointerleave = svg.onpointercancel = () => { svg.classList.remove('on'); key.innerHTML = rest; };
  }
  const two = (a, ta, mid, b, tb) => `<div class="kv-top"><h2 class="sk-card-title">The business is <b class="kv-said ${ta}">${a}</b>${mid}<b class="kv-said ${tb}">${b}</b></h2>`;
  function doing(rows, year) {   // growth and profit of the last 12 months, or of the last fiscal year
    const f = (state.S.stock && state.S.stock.fundamentals) || {}, last = year[year.length - 1] || rows[rows.length - 1], ttm = fin(f.revenue_growth), g = ttm ? f.revenue_growth : last.g, p = ttm && fin(f.net_income_ttm) ? f.net_income_ttm : last.profit;
    if (!fin(g) || !fin(p)) return '<div class="kv-top"><h2 class="sk-card-title">Sales and profit</h2>';
    const k = step(g, [-0.03, 0.03, 0.2, Infinity]), G = ['shrinking', 'not growing', 'growing', 'growing fast'][k], tg = ['bad', 'ok', 'good', 'good'][k];
    return p > 0 ? k > 1 ? two(G, tg, ' and ', 'profitable', 'good') : two('profitable', 'good', ', but ', G, tg) : k > 1 ? two(G, tg, ', but ', 'losing money', 'bad') : two(G, tg, ' and ', 'losing money', 'bad');
  }

  // ── The finances ────────────────────────────────────────────────────────
  function finances(rows, cur) {
    const out = [], cash = v => K.money(v, cur), n = rows.length - 1, last = rows[n], bank = isBank(), S = state.S, f = (S.stock && S.stock.fundamentals) || {}, items = l => l.map(r => ({ l: r.s, t: r.t })), from = k => rows.slice(Math.max(0, rows.findIndex(r => fin(r[k])))), of = (a, b) => fin(a) && b > 0 ? a / b : null, med = k => { const m = metric(k); return fin(m.median) ? m.median : null; };
    const put1 = (key, name, k, words, tones, g, say, card) => out.push({ key, name, k, word: words[k], tone: tones[k], g, card: [name, say, card.filter(x => x[1] != null)] });
    // what is left of each sale: from running the business where the company says so, otherwise after everything
    const lead = !bank && rows.filter(r => fin(r.op)).length > 1 && fin(last.op) ? ['Operating margin', 'op', 'op_margin'] : ['Net margin', 'profit', 'net_margin'], mr = from(lead[1]).filter(r => r.sales > 0), m = of(last[lead[1]], last.sales), flat = v => fin(v) ? Math.max(-1, v) : null, big = v => v < -10 ? 'under −1,000%' : p0(v);
    const mk = r => [['v', lead[0].split(' ')[0], big(of(r[lead[1]], r.sales))], ...(lead[1] === 'op' && fin(r.profit) ? [['g', 'Net', big(of(r.profit, r.sales))]] : []), ...(fin(med(lead[2])) ? [['dash', than(), p0(med(lead[2]))]] : [])];
    if (mr.length > 1 && fin(m)) put1('keep', 'Profit margin', step(m, MARGIN), ['Losing money', 'Thin', 'Healthy', 'High'], T, { items: mr.map(r => ({ l: r.s, t: r.t, told: mk(r) })), cap: 1, fmt: p0, lines: [{ n: lead[0].split(' ')[0], v: mr.map(r => flat(of(r[lead[1]], r.sales))), c: 'v' }, ...(lead[1] === 'op' ? [{ n: 'Net', v: mr.map(r => flat(of(r.profit, r.sales))), c: 'g' }] : [])], ref: med(lead[2]), key: mk(last) },
      lead[1] === 'op' ? 'The share of sales left after running the business, and after interest and tax too (net).' : 'The share of sales left after every cost, interest and tax.', [['After making the product', of(last.gross, last.sales) == null ? null : pct(of(last.gross, last.sales))], ['After running the business', lead[1] === 'op' ? pct(m) : null], ['After everything', of(last.profit, last.sales) == null ? null : pct(of(last.profit, last.sales))]]);
    if (!bank) {
      const fk = (r, n = '') => [[r.fcf < 0 ? 'r' : 'v', n, cash(r.fcf)], ['', 'Share of sales', Math.abs(r.fcf / r.sales) > 10 ? 'over 10×' : p0(r.fcf / r.sales)]], cr = from('fcf').filter(r => fin(r.fcf)), y4 = per === 'Q' ? cr.slice(-4) : cr.slice(-1), sum = k => y4.reduce((a, r) => a + r[k], 0), c = y4.length ? of(sum('fcf'), sum('sales')) : null;   // four quarters: one alone swings with the season
      if (cr.length > 1 && fin(c)) put1('cash', 'Free cash flow', step(c, MARGIN), ['Burning cash', 'Thin', 'Healthy', 'High'], T, { items: cr.map(r => ({ l: r.s, t: r.t, bars: [{ n: '', v: r.fcf, c: r.fcf < 0 ? 'r' : 'v' }], told: fk(r) })), fmt: cash, key: fk(cr[cr.length - 1], cr[cr.length - 1].t) },
        'What the business brings in minus what it spends on equipment. This pays for dividends, buybacks and debt.', [[per === 'Q' ? 'Last 4 quarters' : last.t, cash(sum('fcf'))], ['Share of sales', pct(c)], ['Industry', fin(med('fcf_margin')) ? pct(med('fcf_margin')) : null], ['Cash lasts, at this pace', sum('fcf') < 0 && last.cash > 0 ? (y => y < 1 ? 'under a year' : `about ${Math.round(y)} year${Math.round(y) === 1 ? '' : 's'}`)(last.cash / -sum('fcf')) : null]]);
      const dr = rows.filter(r => fin(r.cash) || fin(r.debt)), debt = fin(last.debt) ? last.debt : f.total_debt, own = fin(last.cash) ? last.cash : f.cash, e = f.ebitda_ttm;
      if (dr.length > 1 && fin(debt)) { let k = !(debt > 0) || own >= debt ? 3 : e > 0 ? step(debt / e, [2, 4, Infinity]) : 2; if (k === 2 && e > 0 && debt / e <= 1.25 * med('debt_ebitda')) k = 1;   // property companies and utilities all borrow a lot
        const on = k === 3 ? 3 : 2 - k;
        put1('debt', 'Cash and debt', on, ['Heavy debt', 'Manageable', 'Low debt', debt > 0 ? 'Covered by cash' : 'No debt'], T, { items: dr.map(r => ({ l: r.s, t: r.t, bars: [{ n: 'Cash', v: r.cash, c: 'v' }, { n: 'Debt', v: r.debt, c: 'g' }] })), fmt: cash, key: [...(fin(own) ? [['v', 'Cash', cash(own)]] : []), ['g', 'Debt', cash(debt)]] },
          'What is in the bank against everything borrowed.', [['Cash', fin(own) ? cash(own) : null], ['Debt', cash(debt)], ['Years of profit before interest, tax and wear to repay it', e > 0 && debt > 0 ? (debt / e).toFixed(1) : null], ['Industry', fin(med('debt_ebitda')) ? med('debt_ebitda').toFixed(1) : null]]); }
    } else {
      const er = rows.filter(r => r.equity > 0 && fin(r.profit)), x = per === 'Q' ? 4 : 1, roe = r => r.profit * x / r.equity;
      if (er.length > 1) put1('roe', 'Return on equity', step(roe(er[er.length - 1]), [0, 0.08, 0.15, Infinity]), ['Losing money', 'Low', 'Healthy', 'High'], T, { items: items(er), cap: 1, fmt: v => pct(v), lines: [{ n: per === 'Q' ? 'Yearly rate' : 'Return', v: er.map(roe), c: 'v' }], ref: med('roe') }, 'Profit for each dollar the owners have in the business.', [['Profit', cash(er[er.length - 1].profit)], ['Owners’ money', cash(er[er.length - 1].equity)]]);
      const ar = rows.filter(r => r.equity > 0 && r.assets > 0), q = r => r.equity / r.assets;
      if (ar.length > 1) put1('cushion', 'Safety cushion', step(q(ar[ar.length - 1]), [0.05, 0.08, 0.12, Infinity]), ['Thin', 'Normal', 'Solid', 'Large'], T, { items: items(ar), fmt: v => pct(v, 1), lines: [{ n: 'Equity, share of assets', v: ar.map(q), c: 'v' }] }, 'The owners’ money as a share of everything the company holds. Losses come out of this first.', [['Owners’ money', cash(ar[ar.length - 1].equity)], ['Everything held', cash(ar[ar.length - 1].assets)]]);
    }
    return out;
  }

  // ── What comes next ─────────────────────────────────────────────────────
  function next(last, cur0) {
    const S = state.S, out = [], es = (((S.stock && S.stock.analysts) || {}).estimates || []), yr = ['0y', '+1y'].map(p => es.find(e => e.period === p)).filter(e => e && fin(e.eps_avg)), cur = K.epsCur(S.stock), eps = v => K.perShare(v, cur), name = e => `FY${e.end_date.slice(2, 4)}`;
    if (!yr.length) return { list: out };
    const a = yearly('eps_diluted', 'eps_avg'), n0 = a.filter(x => !x.est).length, k0 = yr[0].eps_year_ago, end = yr[yr.length - 1].eps_avg, years = yr.length, rate = k0 > 0 && end > 0 ? Math.pow(end / k0, 1 / years) - 1 : null;
    const up = fin(rate) ? step(rate, [-0.02, 0.02, 0.15, Infinity]) : !fin(k0) ? null : k0 > 0 ? 0 : end > k0 ? 4 : 5, W = ['Falling', 'Flat', 'Rising', 'Rising fast', 'Smaller losses', 'Bigger losses'], TT = ['bad', '', 'good', 'good', 'good', 'bad'];
    if (k0 <= 0 && end > 0) W[4] = 'Turning a profit';
    if (n0 > 0 && a.length > 1 && a.length > n0) {
      const f = v => K.perShare(v, a.cur), by = a.map(x => x.est ? yr.find(e => name(e) === x.l) : null), side = k => a.map((x, i) => by[i] && fin(by[i][k]) ? by[i][k] : null);
      out.push({ key: 'eps', name: 'Earnings per share', word: up == null ? '' : W[up], tone: up == null ? '' : TT[up], g: { items: a.map((x, i) => ({ l: '’' + x.l.slice(2), t: x.est ? `${x.l}, expected` : x.l, told: [['v', '', f(x.v)], ...(by[i] && fin(by[i].eps_low) ? [['', 'Between', `${f(by[i].eps_low)} and ${f(by[i].eps_high)}`]] : [])] })), fmt: f, lines: [{ n: '', v: a.map(x => x.v), c: 'v' }], fan: { from: n0 - 1, lo: side('eps_low'), hi: side('eps_high') }, key: [['v', a[n0 - 1].l, f(a[n0 - 1].v)], ['fan', a[a.length - 1].l + ' expected', f(a[a.length - 1].v)]] },
        card: ['Earnings per share', 'Profit divided by the number of shares. The shaded part runs from the lowest to the highest forecast; analysts often leave one-off costs out.', yr.map(e => [`${name(e)}, ${e.eps_analysts || 'several'} analysts`, eps(e.eps_avg)])] });
    }
    const AGO = [['eps_90d_ago', '90 days'], ['eps_30d_ago', '30 days'], ['eps_7d_ago', '7 days'], ['eps_avg', 'Now']], mv = yr.filter(e => e.eps_90d_ago && AGO.every(([k]) => fin(e[k]))), ch = (e, k) => (e[k] - e.eps_90d_ago) / Math.abs(e.eps_90d_ago);
    if (mv.length) { const avg = mv.reduce((x, e) => x + ch(e, 'eps_avg'), 0) / mv.length, i = step(avg, [-0.04, -0.01, 0.01, 0.04, Infinity]), c = ['v', 'g'];
      out.push({ key: 'moves', name: 'Forecasts over 90 days', word: ['Falling', 'Edging down', 'Steady', 'Edging up', 'Rising'][i], tone: ['bad', 'bad', '', 'good', 'good'][i], g: { items: AGO.map(([k, l]) => ({ l, t: k === 'eps_avg' ? l : l + ' ago', told: mv.map((e, j) => [c[j], name(e), `${eps(e[k])}`]) })), fmt: v => spct(v), min: 0.05, lines: mv.map((e, j) => ({ n: name(e), v: AGO.map(([k]) => Math.max(-1, Math.min(1, ch(e, k)))), c: c[j] })), key: mv.map((e, j) => [c[j], name(e), spct(ch(e, 'eps_avg'), Math.abs(ch(e, 'eps_avg')) < 0.0995 ? 1 : 0)]) },
        card: ['Forecasts over 90 days', 'How the average earnings forecast has changed. Rising forecasts mean analysts have become more hopeful.', mv.flatMap(e => [[`${name(e)}, 90 days ago`, eps(e.eps_90d_ago)], [`${name(e)}, now`, eps(e.eps_avg)]])] }); }
    const odd = last && cur0 === finCur() && yr[0].period === '0y' && !sane(yr[0], last.sales);
    const vs = [['rev_3y', '3 years', 'A year, over 3 years'], ['rev_growth', 'Past year', 'Past year'], ['rev_fwd', 'Expected', 'Expected this fiscal year']].map(([k, l, t]) => ({ l, t, m: metric(k) })).filter(x => fin(x.m.value) && fin(x.m.median) && !(odd && x.l === 'Expected')), capv = v => Math.max(-1, Math.min(1, v));
    if (vs.length > 1) { const d = vs.reduce((x, y) => x + capv(y.m.value) - capv(y.m.median), 0) / vs.length, i = step(d, [-0.02, 0.02, Infinity]), z = vs[vs.length - 1], kind = S.compare && S.compare.kind === 'sector' ? 'sector' : 'industry';
      out.push({ key: 'beside', name: 'Sales growth against peers', word: ['Slower', 'About the same', 'Faster'][i], tone: ['bad', '', 'good'][i], g: { spread: true, cap: 1, items: vs.map(x => ({ l: x.l, t: x.t, bars: [{ n: state.cx.SYM, v: x.m.value, c: 'v' }, { n: kind, v: x.m.median, c: 'g' }], told: [['v', state.cx.SYM, spct(x.m.value)], ['g', kind === 'sector' ? 'Sector' : 'Industry', spct(x.m.median)]] })), fmt: v => spct(v), key: [['v', `${state.cx.SYM} ${z.l.toLowerCase()}`, spct(z.m.value)], ['g', kind === 'sector' ? 'Sector' : 'Industry', spct(z.m.median)]] },
        card: ['Sales growth', `Beside the middle company of the ${kind}, ${(S.compare && S.compare.group) || ''}.`, vs.map(x => [x.t, `${spct(x.m.value)} against ${spct(x.m.median)}`])] }); }
    // the title: sales over the years analysts look at, and earnings with them
    const s = yr.filter(e => e.rev_year_ago > 0 && e.rev_avg > 0 && !(odd && e.period === '0y')), sr = s.length ? Math.pow(s.reduce((x, e) => x * e.rev_avg / e.rev_year_ago, 1), 1 / s.length) - 1 : null, sk = fin(sr) ? step(sr, [-0.02, 0.02, 0.15, Infinity]) : null, V = ['fall', 'hold steady', 'grow', 'grow fast'], C = ['bad', 'ok', 'good', 'good'], ek = up == null ? null : up > 3 ? null : up;
    const say = sk == null ? null : ek == null ? up === 4 ? end > 0 ? ['sales to ', V[sk], C[sk], ' and a ', 'profit', 'good'] : ['sales to ', V[sk], C[sk], ' and losses to ', 'shrink', 'good'] : up != null ? ['sales to ', V[sk], C[sk], ' and losses to ', 'grow', 'bad'] : ['sales to ', V[sk], C[sk]] : sk === ek ? ['sales and profit to ', V[sk], C[sk]] : ['sales to ', V[sk], C[sk], (sk > 1) === (ek > 1) ? ' and profit to ' : ', but profit to ', V[ek], C[ek]];
    return { list: out, title: say && `<div class="kv-top"><h2 class="sk-card-title">Analysts expect ${say[0]}<b class="kv-said ${say[2]}">${say[1]}</b>${say[3] ? `${say[3]}<b class="kv-said ${say[5]}">${say[4]}</b>` : ''}</h2></div>` };
  }

  // ── One chart and a list (second design) ────────────────────────────────
  let sel = 'sales';
  function lines(d, year) {   // everything the list can put on the chart, in one shape
    const l = d.rows, n = l.length - 1, cash = v => K.money(v, d.cur), out = [], all = [...l, ...expected(per, d)], last = l[n], back = per === 'A' ? 1 : 4, b = l[n - back], g = (state.S.stock.fundamentals || {}).revenue_growth, gs = fin(g) ? g : last.g, W = ['Falling', 'Flat', 'Growing', 'Growing fast'], C = ['bad', '', 'good', 'good'], AT = [-0.03, 0.03, 0.2, Infinity];
    const from = all.findIndex(x => !x.est && x.t === last.t);
    out.push({ key: 'sales', name: 'Sales', word: fin(gs) ? W[step(gs, AT)] : '', tone: fin(gs) ? C[step(gs, AT)] : '', fmt: cash, pts: all.map(x => ({ l: x.l, t: x.t, more: x.est ? x.lo && x.hi ? `between ${cash(x.lo)} and ${cash(x.hi)}` : '' : fin(x.g) ? `${spct(x.g)} in a year` : '' })), lines: [{ v: all.map(x => x.sales), c: 'v' }], fan: from < all.length - 1 ? { from, lo: all.map(x => x.lo), hi: all.map(x => x.hi) } : null });
    if (l.filter(x => fin(x.profit)).length > 1) { const c = b && b.profit > 0 && fin(last.profit) ? last.profit / b.profit - 1 : null, k = !fin(last.profit) ? null : last.profit < 0 ? 'Losing money' : fin(c) ? W[step(c, AT)] : 'Profitable';
      out.push({ key: 'profit', name: 'Profit', word: k || '', tone: last.profit < 0 ? 'bad' : fin(c) ? C[step(c, AT)] : 'good', fmt: cash, pts: l.map((x, i) => { const q = l[i - back]; return { l: x.l, t: x.t, more: q && q.profit > 0 && fin(x.profit) && x.profit > 0 ? `${spct(x.profit / q.profit - 1)} in a year` : '' }; }), lines: [{ v: l.map(x => x.profit), c: 'v' }] }); }
    const full = t => { const x = l.find(y => y.t === t); return x ? x.l : ''; }, put2 = x => { const g = x.g, bars = g.items[0].bars; out.push({ key: x.key, name: { eps: 'Earnings forecast' }[x.key] || x.name, word: x.word, tone: x.tone, fmt: g.fmt, say: x.key === 'keep' ? q => q <= -1 ? 'Below −100%' : g.fmt(q) : null, ref: g.ref, fan: g.fan, pts: g.items.map(it => ({ l: x.key === 'eps' ? '20' + it.l.slice(1) : full(it.t), t: x.key === 'eps' ? it.t.replace('FY', 'Fiscal 20') : it.t, more: x.key === 'eps' && it.told[1] ? 'between ' + it.told[1][2] : x.key === 'cash' ? it.told[1][2] + ' of sales' : '' })), lines: g.lines || bars.map((q, j) => ({ n: q.n, v: g.items.map(it => it.bars[j].v), c: j ? 'g' : 'v' })) }); };
    finances(l, d.cur).forEach(put2); const nx = next(year.rows[year.rows.length - 1], year.cur).list.find(x => x.key === 'eps'); if (nx) put2(nx);
    return out;
  }
  function big(box, head, x) {
    const W = Math.round(box.clientWidth), phone = W < 600, H = phone ? 250 : 372; if (W < 80) return;
    const n = x.pts.length, A = phone ? 0 : 58, T = 14, B = H - 32, R = W - A, cut = x.fan ? x.fan.from : n - 1, v = [...x.lines.flatMap(l => l.v), x.ref, ...(x.fan ? [...x.fan.lo, ...x.fan.hi] : [])].filter(fin), top = Math.max(0, ...v), low = Math.min(0, ...v), hi = top + (top - low) * 0.04 || 1, X = i => 6 + (n > 1 ? i / (n - 1) : 0.5) * (R - 12), Y = q => T + (hi - q) / (hi - low) * (B - T), z = f1(Y(0));
    const P = x.lines.map(l => l.v.map((q, i) => fin(q) ? [X(i), Y(q), i] : null).filter(Boolean)), past = P[0].filter(q => q[2] <= cut), end = past[past.length - 1], ahead = x.fan ? P[0].filter(q => q[2] >= cut) : [], at = (k, q) => fin(x.fan[k][q[2]]) ? Y(x.fan[k][q[2]]) : q[1], pt = l => l.map(q => `${f1(q[0])},${f1(q[1])}`).join('L');
    const every = Math.max(1, Math.ceil((Math.max(...x.pts.map(q => q.l.length)) * 7 + 16) / (R / n))), grid = K.ticks(low, hi, 4);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${x.name}. ${x.pts.map((q, i) => fin(x.lines[0].v[i]) ? `${q.t}: ${x.fmt(x.lines[0].v[i])}` : '').filter(Boolean).join(', ')}`)}"><defs><linearGradient id="fsg" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${low < 0 && top <= 0 ? B : T}" y2="${low < 0 && top <= 0 ? T : B}"><stop offset="0" stop-opacity=".24"/><stop offset="1" stop-opacity=".01"/></linearGradient></defs>
      ${grid.map(q => `<line x1="0" x2="${R}" y1="${f1(Y(q))}" y2="${f1(Y(q))}" class="${q ? 'gr' : 'z'}"/>${phone ? '' : `<text x="${W}" y="${f1(Y(q) + 4)}" class="ax">${esc(x.fmt(q))}</text>`}`).join('')}
      <path d="${K.curve(past)}L${f1(end[0])},${z}L${f1(past[0][0])},${z}Z" fill="url(#fsg)"/>${fin(x.ref) ? `<line x1="0" x2="${R}" y1="${f1(Y(x.ref))}" y2="${f1(Y(x.ref))}" class="ref"/>` : ''}
      ${ahead.length > 1 ? `<path d="M${pt([ahead[0], ...ahead.slice(1).map(q => [q[0], at('hi', q)]), ...ahead.slice(1).map(q => [q[0], at('lo', q)]).reverse()])}Z" class="fan"/><path d="M${pt(ahead)}" class="l next"/>` : ''}
      ${P.slice(1).map(l => `<path d="${K.curve(l)}" class="l g"/>`).join('')}<path d="${K.curve(past)}" class="l"/>
      ${x.pts.map((q, i) => (cut - i) % every ? '' : `<text x="${f1(X(i))}" y="${H - 6}" style="text-anchor:${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(q.l)}</text>`).join('')}<line class="cr" y1="${T}" y2="${B}"/>${x.lines.map((l, j) => `<circle r="5" class="dt ${j ? 'g' : ''}"/>`).join('')}</svg>`;
    const svg = box.firstChild, cr = svg.querySelector('.cr'), dots = [...svg.querySelectorAll('.dt')];
    const say = i => { const q = x.pts[i], many = x.lines.length > 1; put(head, `<span class="n">${x.name}<i>${esc(q.t)}</i></span><span class="v">${x.lines.map((l, j) => fin(l.v[i]) ? `<b>${esc((x.say || x.fmt)(l.v[i]))}</b>${many ? `<small><i class="${j ? 'g' : ''}"></i>${esc(l.n)}</small>` : ''}` : '').join('')}${q.more ? `<small>${esc(q.more)}</small>` : ''}${fin(x.ref) ? `<small><i class="dash"></i>${than()} ${esc(x.fmt(x.ref))}</small>` : ''}</span>`);
      dots.forEach((c, j) => { const y = x.lines[j].v[i]; c.style.display = fin(y) ? '' : 'none'; if (fin(y)) { c.setAttribute('cx', f1(X(i))); c.setAttribute('cy', f1(Y(y))); } }); cr.setAttribute('x1', f1(X(i))); cr.setAttribute('x2', f1(X(i))); };
    const rest = () => { svg.classList.remove('on'); say(end[2]); }; rest();
    svg.onpointermove = svg.onpointerdown = e => { svg.classList.add('on'); say(Math.max(0, Math.min(n - 1, Math.round((e.clientX - svg.getBoundingClientRect().left - 6) / (R - 12) * (n - 1))))); }; svg.onpointerleave = svg.onpointercancel = rest;
  }
  const spark = x => { const v = x.lines[0].v.slice(0, x.fan && x.fan.from > 1 ? x.fan.from + 1 : undefined), p = v.map((q, i) => [i, q]).filter(q => fin(q[1])), a = Math.min(...p.map(q => q[1])), b = Math.max(...p.map(q => q[1])), m = v.length - 1 || 1; return p.length < 2 ? '<span></span>' : `<svg width="72" height="26" viewBox="0 0 72 26" aria-hidden="true"><path d="${K.curve(p.map(([i, q]) => [2 + i / m * 68, b > a ? 23 - (q - a) / (b - a) * 20 : 13]))}"/></svg>`; };
  function summary2() {
    const S = state.S, no = !S.stock || S.stock.is_etf, year = no ? { rows: [] } : rowsOf('A'), quarter = no ? { rows: [] } : rowsOf('Q'), both = year.rows.length > 1 && quarter.rows.length > 1; if (per === 'A' && year.rows.length < 2 && quarter.rows.length > 1) per = 'Q'; else if (per === 'Q' && quarter.rows.length < 2) per = 'A';
    const d = per === 'A' ? year : quarter, on = d.rows.length > 1; show('sk-ov-fin', on); show('fs-fin', false); if (!on) return show('fs-next', false);
    put($('fs-top'), doing(d.rows, year.rows) + (both ? `<span class="kv-sw" role="group">${[['A', 'Yearly'], ['Q', 'Quarterly']].map(([k, l]) => `<button type="button" data-fsp="${k}" aria-pressed="${k === per}" class="${k === per ? 'on' : ''}">${l}</button>`).join('')}</span>` : '') + '</div>');
    const l = lines(d, year); if (!l.some(x => x.key === sel)) sel = l[0].key; const x = l.find(y => y.key === sel); $('fs-pic-k').hidden = true;
    if (!$('fs2-c')) { $('fs-pic').className = 'fs2'; $('fs-pic').innerHTML = '<div><div class="fs2-h" id="fs2-h"></div><div class="fs2-c" id="fs2-c"></div></div><div class="fs2-l" id="fs2-l" role="group" aria-label="What the chart shows"></div>'; }
    put($('fs2-l'), l.map(y => `<button type="button" data-fsl="${y.key}" aria-pressed="${y.key === sel}" class="${y.key === sel ? 'on' : ''}"><span>${esc(y.name)}</span>${spark(y)}<b class="${y.tone}">${esc(y.word)}</b></button>`).join(''));
    chart('summary', 'fs2-c', b => big(b, $('fs2-h'), x));
    const hs = (isBank() ? ['rev_growth', 'net_margin', 'roe', 'eps_growth'] : ['rev_growth', fin(metric('op_margin').value) ? 'op_margin' : 'net_margin', fin(metric('roic').value) ? 'roic' : 'roe', 'debt_ebitda']).map(metric).filter(m => m.spread && fin(m.value) && fin(m.rank)), kind = S.compare && S.compare.kind === 'sector' ? 'sector' : 'industry';
    show('fs-next', hs.length > 2); if (hs.length < 3) return; const a = hs.reduce((q, m) => q + m.rank, 0) / hs.length, i = step(a, [40, 60, Infinity]);
    put($('fs-next-top'), topline([`The business is *behind* most of its ${kind}`, `The business is *average* for its ${kind}`, `The business is *ahead* of most of its ${kind}`][i], '', ['bad', 'ok', 'good'][i]));
    $('fs-next-g').className = 'kv-grid n' + hs.length; put($('fs-next-g'), hs.map(m => `<div class="kv-hill" data-m="${m.key}" tabindex="0"><span class="kf-n">${esc(m.name)}</span><div id="fs2-${m.key}"></div></div>`).join(''));
    hs.forEach(m => chart('summary', 'fs2-' + m.key, b => K.hill(b, { spread: m.spread, v: m.value, mid: m.median, midName: than(), fmt: v => K.val(v, m.fmt), tone: K.tone(m), H: 170, label: m.name })));
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-fsl]'); if (!b) return; sel = b.dataset.fsl; render(); if (e.detail === 0) document.querySelector(`[data-fsl="${sel}"]`).focus(); });

  // ── The page ────────────────────────────────────────────────────────────
  function summary() {
    const S = state.S, no = !S.stock || S.stock.is_etf, year = no ? { rows: [] } : rowsOf('A'), quarter = no ? { rows: [] } : rowsOf('Q'), both = year.rows.length > 1 && quarter.rows.length > 1; if (per === 'A' && year.rows.length < 2 && quarter.rows.length > 1) per = 'Q'; else if (per === 'Q' && quarter.rows.length < 2) per = 'A';
    const d = per === 'A' ? year : quarter, on = d.rows.length > 1; show('sk-ov-fin', on); cards = {};
    if (!on) { show('fs-fin', false); show('fs-next', false); return; }
    put($('fs-top'), doing(d.rows, year.rows) + (both ? `<span class="kv-sw" role="group">${[['A', 'Yearly'], ['Q', 'Quarterly']].map(([k, l]) => `<button type="button" data-fsp="${k}" aria-pressed="${k === per}" class="${k === per ? 'on' : ''}">${l}</button>`).join('')}</span>` : '') + '</div>');
    const items = [...d.rows, ...expected(per, d)]; chart('summary', 'fs-pic', b => picture(b, $('fs-pic-k'), items, d.cur));
    const l = finances(d.rows, d.cur), avg = l.reduce((a, x) => a + x.k, 0) / (l.length || 1), h = avg >= 2.3 ? 3 : avg >= 1.6 ? 2 : avg >= 0.9 ? 1 : 0, nx = next(year.rows[year.rows.length - 1], year.cur);
    show('fs-fin', l.length > 1); if (l.length > 1) { put($('fs-fin-top'), topline(`The finances are *${['weak', 'mixed', 'solid', 'strong'][h]}*`, '', ['bad', 'ok', 'good', 'good'][h])); graphs('summary', 'fs-fin-g', 'fs', l); }
    show('fs-next', nx.list.length > 0); if (nx.list.length) { put($('fs-next-top'), nx.title || topline('What analysts expect')); graphs('summary', 'fs-next-g', 'fs', nx.list); }
    [...l, ...nx.list].forEach(x => { cards[x.key] = x.card; });
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-fsp]'); if (!b) return; per = b.dataset.fsp; render(); window.KeynViews.draw('summary'); window.KeynPages.draw('summary'); if (e.detail === 0) document.querySelector(`[data-fsp="${per}"]`).focus(); });
  window.KeynSummary = { card: k => { const c = cards[k]; return c && { html: `<b class="kp-t">${esc(c[0])}</b><p>${esc(c[1])}</p><dl class="kp-l">${c[2].map(([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` }; } };
  const render = () => /[?&]fs=2/.test(location.search) ? summary2() : summary();
  add([render], {});
})();
