/**
 * Stock page: Financials > Summary, a page of window.KeynPages (stock-pages.js).
 *
 *   The business is profitable, but not growing   one chart, and beside it what it can show: sales, profit, margin, cash,
 *                                                 debt and earnings, each with its answer in a word. A click puts it on the chart
 *   NKE is average for its sector                 where the company stands on four of them
 *
 * Figures are the company's filings in dollars. One without them here (most foreign companies) is read from the fiscal
 * years behind its life cycle, in its own currency. What is missing is left out.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, spct, fin, step, state, add } = window.KeynPages.kit, K = window.KeynKit, { esc } = K, { topline, yearly, isBank, metric, finCur, periods } = window.KeynViews.parts;
  const f1 = v => v.toFixed(1), p0 = v => pct(v).replace(/^-/, '−'), of = (a, b) => fin(a) && b > 0 ? a / b : null, than = () => state.S.compare && state.S.compare.kind === 'sector' ? 'Sector' : 'Industry';
  const MARGIN = [0, 0.08, 0.2, Infinity], GROW = [-0.03, 0.03, 0.2, Infinity], T = ['bad', '', 'good', 'good'];   // the steps of the Phase page, and of a year's growth
  let per = 'A', sel = 'sales';

  // ── The periods, oldest first ───────────────────────────────────────────
  const qName = d => state.cx.date(d, { month: 'short', year: '2-digit' }).replace(' ', ' ’');
  function rowsOf(p) {
    const S = state.S, own = periods(p).filter(r => fin(r.revenue)), back = p === 'A' ? 1 : 4, n = 8, grow = (l, i, k) => { const b = l[i - back]; return b && b[k] > 0 && fin(l[i][k]) ? l[i][k] / b[k] - 1 : null; };
    if (own.length > 1) return { cur: 'USD', rows: own.map((r, i) => ({ end: r.period_end, l: p === 'A' ? r.period_end.slice(0, 4) : qName(r.period_end), t: p === 'A' ? `Fiscal ${r.period_end.slice(0, 4)}` : `Quarter to ${qName(r.period_end)}`,
      sales: r.revenue, profit: r.net_income, op: r.operating_income, gross: r.gross_profit, fcf: r.free_cash_flow, cash: r.cash, debt: r.total_debt, equity: r.equity, assets: r.total_assets, g: grow(own, i, 'revenue') })).slice(-n) };
    const ph = p === 'A' && S.phase, l = ((ph && ph.series) || []).filter(r => r.revenue > 0);
    if (l.length < 2) return { cur: 'USD', rows: [] };
    return { cur: ph.currency || 'USD', far: true, rows: l.map((r, i) => ({ end: `${r.fy}`, l: String(r.fy), t: `Fiscal ${r.fy}`, sales: r.revenue, profit: r.profit, op: !ph.financial && fin(r.margin) ? r.margin * r.revenue : null, fcf: fin(r.ocf) ? r.ocf - (r.capex || 0) : null, g: grow(l, i, 'revenue') })).slice(-n) };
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

  // ── The title ───────────────────────────────────────────────────────────
  const two = (a, ta, mid, b, tb) => `<div class="kv-top"><h2 class="sk-card-title">The business is <b class="kv-said ${ta}">${a}</b>${mid}<b class="kv-said ${tb}">${b}</b></h2>`;
  function doing(rows, year) {   // growth and profit of the last 12 months, or of the last fiscal year
    const f = (state.S.stock && state.S.stock.fundamentals) || {}, last = year[year.length - 1] || rows[rows.length - 1], ttm = fin(f.revenue_growth), g = ttm ? f.revenue_growth : last.g, p = ttm && fin(f.net_income_ttm) ? f.net_income_ttm : last.profit;
    if (!fin(g) || !fin(p)) return '<div class="kv-top"><h2 class="sk-card-title">Sales and profit</h2>';
    const k = step(g, GROW), G = ['shrinking', 'not growing', 'growing', 'growing fast'][k], tg = ['bad', 'ok', 'good', 'good'][k];
    return p > 0 ? k > 1 ? two(G, tg, ' and ', 'profitable', 'good') : two('profitable', 'good', ', but ', G, tg) : k > 1 ? two(G, tg, ', but ', 'losing money', 'bad') : two(G, tg, ' and ', 'losing money', 'bad');
  }

  // ── What the chart can show ─────────────────────────────────────────────
  // Each: its name and answer, the points (label, period, what to add to the figure), one or two lines, and for sales and
  // earnings a fan: the forecasts after point `from`, between the lowest and the highest
  function lines(d) {
    const l = d.rows, n = l.length - 1, last = l[n], cash = v => K.money(v, d.cur), bank = isBank(), f = state.S.stock.fundamentals || {}, W = ['Falling', 'Flat', 'Growing', 'Growing fast'], back = per === 'A' ? 1 : 4, b = l[n - back], out = [];
    const med = k => { const m = metric(k); return fin(m.median) ? m.median : null; }, pts = (rows, more) => rows.map((r, i) => ({ l: r.l, t: r.t, more: more ? more(r, i) : '' })), from = k => l.slice(Math.max(0, l.findIndex(r => fin(r[k]))));
    const put1 = (key, name, k, words, x) => out.push({ key, name, word: words[k] || '', tone: T[k] || '', ...x });
    const all = [...l, ...expected(per, d)], g = fin(f.revenue_growth) ? f.revenue_growth : last.g;
    put1('sales', 'Sales', fin(g) ? step(g, GROW) : -1, W, { tip: 'Everything customers paid. The shaded part runs from the lowest to the highest forecast of analysts.', fmt: cash, pts: pts(all, x => x.est ? x.lo && x.hi ? `between ${cash(x.lo)} and ${cash(x.hi)}` : '' : !fin(x.g) ? '' : per === 'A' && x === last && Math.abs(g - x.g) >= 0.015 ? `${spct(x.g)} in the year, ${spct(g)} in the last 12 months` : `${spct(x.g)} in a year`), lines: [{ v: all.map(x => x.sales) }], fan: n < all.length - 1 ? { from: n, lo: all.map(x => x.lo), hi: all.map(x => x.hi) } : null });
    if (l.filter(r => fin(r.profit)).length > 1 && fin(last.profit)) { const c = b && b.profit > 0 ? last.profit / b.profit - 1 : null;
      put1('profit', 'Profit', last.profit < 0 ? 0 : fin(c) ? step(c, GROW) : 2, last.profit < 0 ? ['Losing money'] : fin(c) ? W : ['', '', 'Profitable'], { tip: 'What is left after every cost, interest and tax.', fmt: cash, pts: pts(l, (r, i) => { const q = l[i - back]; return q && q.profit > 0 && r.profit > 0 ? `${spct(r.profit / q.profit - 1)} in a year` : ''; }), lines: [{ v: l.map(r => r.profit) }] }); }
    // from running the business where the company says so, otherwise after everything. Far below zero the line stays on the floor
    const op = !bank && l.filter(r => fin(r.op)).length > 1 && fin(last.op), k = op ? 'op' : 'profit', mr = from(k).filter(r => r.sales > 0), m = of(last[k], last.sales), flat = v => fin(v) ? Math.max(-1, v) : null;
    if (mr.length > 1 && fin(m)) put1('margin', 'Profit margin', step(m, MARGIN), ['Losing money', 'Thin', 'Healthy', 'High'], { tip: op ? 'The share of sales left after running the business, and after interest and tax too (net).' : 'The share of sales left after every cost, interest and tax.', fmt: p0, say: v => v <= -1 ? 'Below −100%' : p0(v), ref: med(op ? 'op_margin' : 'net_margin'), pts: pts(mr), lines: [{ n: 'Operating', v: mr.map(r => flat(of(r[k], r.sales))) }, ...(op ? [{ n: 'Net', v: mr.map(r => flat(of(r.profit, r.sales))) }] : [])] });
    if (!bank) {
      const cr = from('fcf').filter(r => fin(r.fcf) && r.sales > 0), y = per === 'Q' ? cr.slice(-4) : cr.slice(-1), sum = q => y.reduce((a, r) => a + r[q], 0), c = y.length ? of(sum('fcf'), sum('sales')) : null;   // four quarters: one alone swings with the season
      if (cr.length > 1 && fin(c)) put1('cash', 'Free cash flow', step(c, MARGIN), ['Burning cash', 'Thin', 'Healthy', 'High'], { tip: 'What the business brings in minus what it spends on equipment. This pays for dividends, buybacks and debt.', fmt: cash, pts: pts(cr, r => Math.abs(r.fcf / r.sales) > 10 ? '' : `${p0(r.fcf / r.sales)} of sales`), lines: [{ v: cr.map(r => r.fcf) }] });
      const dr = l.filter(r => fin(r.cash) || fin(r.debt)), debt = fin(last.debt) ? last.debt : f.total_debt, own = fin(last.cash) ? last.cash : f.cash, e = f.ebitda_ttm, usual = med('debt_ebitda');
      if (dr.length > 1 && fin(debt)) put1('debt', 'Cash and debt', !(debt > 0) || own >= debt ? 3 : !(e > 0) ? 0 : debt / e < 2 ? 2 : debt / e < 4 || debt / e <= 1.25 * usual ? 1 : 0, ['Heavy debt', 'Manageable', 'Low debt', debt > 0 ? 'Covered' : 'No debt'],   // property companies and utilities all borrow a lot
        { tip: 'What is in the bank against everything borrowed. Debt is low when 2 years of profit before interest, tax and wear could repay it.', fmt: cash, pts: pts(dr), lines: [{ n: 'Cash', v: dr.map(r => r.cash) }, { n: 'Debt', v: dr.map(r => r.debt) }] });
    } else {
      const er = l.filter(r => r.equity > 0 && fin(r.profit)), roe = r => r.profit * (per === 'Q' ? 4 : 1) / r.equity, ar = l.filter(r => r.equity > 0 && r.assets > 0), q = r => r.equity / r.assets;
      if (er.length > 1) put1('roe', 'Return on equity', step(roe(er[er.length - 1]), [0, 0.08, 0.15, Infinity]), ['Losing money', 'Low', 'Healthy', 'High'], { tip: `Profit for each dollar the owners have in the business${per === 'Q' ? ', at a yearly rate' : ''}.`, fmt: p0, ref: med('roe'), pts: pts(er), lines: [{ v: er.map(roe) }] });
      if (ar.length > 1) put1('cushion', 'Safety cushion', step(q(ar[ar.length - 1]), [0.05, 0.08, 0.12, Infinity]), ['Thin', 'Normal', 'Solid', 'Large'], { tip: 'The owners’ money as a share of everything the company holds. Losses come out of this first.', fmt: v => pct(v, 1), pts: pts(ar), lines: [{ v: ar.map(q) }] });
    }
    // fiscal years, also beside quarters: analysts look furthest ahead there
    const es = (((state.S.stock.analysts) || {}).estimates || []), yr = ['0y', '+1y'].map(x => es.find(y => y.period === x)).filter(x => x && fin(x.eps_avg)), a = yr.length ? yearly('eps_diluted', 'eps_avg') : [], n0 = a.filter(x => !x.est).length;
    if (n0 > 0 && a.length > n0) {
      const was = yr[0].eps_year_ago, end = yr[yr.length - 1].eps_avg, r = was > 0 && end > 0 ? Math.pow(end / was, 1 / yr.length) - 1 : null, eps = v => K.perShare(v, a.cur), by = a.map(x => x.est ? yr.find(y => `FY${y.end_date.slice(2, 4)}` === x.l) : null), side = q => by.map(y => y && fin(y[q]) ? y[q] : null);
      const [word, tone] = fin(r) ? [['Falling', 'bad'], ['Flat', ''], ['Rising', 'good'], ['Rising fast', 'good']][step(r, [-0.02, 0.02, 0.15, Infinity])] : !fin(was) ? ['', ''] : was > 0 ? ['Falling', 'bad'] : end > 0 ? ['Turning a profit', 'good'] : end > was ? ['Smaller losses', 'good'] : ['Bigger losses', 'bad'];
      out.push({ key: 'eps', name: 'Earnings forecast', word, tone, tip: 'Profit for each share, and what analysts expect. The shaded part runs from the lowest to the highest forecast. They often leave one-off costs out.', fmt: eps, pts: a.map((x, i) => ({ l: '20' + x.l.slice(2), t: `Fiscal 20${x.l.slice(2)}${x.est ? ', expected' : ''}`, more: by[i] && fin(by[i].eps_low) && fin(by[i].eps_high) ? `between ${eps(by[i].eps_low)} and ${eps(by[i].eps_high)}` : '' })), lines: [{ v: a.map(x => x.v) }], fan: { from: n0 - 1, lo: side('eps_low'), hi: side('eps_high') } });
    }
    return out;
  }

  // ── The chart ───────────────────────────────────────────────────────────
  // Also for the Earnings page: `bars` draws columns up and down from zero, `red` marks points, `tell` writes the line above
  function big(box, head, x) {
    const W = Math.round(box.clientWidth), phone = W < 600, H = phone ? 250 : 372; if (W < 80) return;
    const n = x.pts.length, A = phone ? 0 : 58, T = 14, B = H - 32, R = W - A, id = `${box.id}-g`, cut = x.fan ? x.fan.from : n - 1, v = [...x.lines.flatMap(l => l.v), x.ref, ...(x.fan ? [...x.fan.lo, ...x.fan.hi] : [])].filter(fin), top = Math.max(0, ...v), low = Math.min(0, ...v), hi = top + (top - low) * 0.04 || 1, edge = x.bars ? R / n / 2 : 6, X = i => edge + (n > 1 ? i / (n - 1) : 0.5) * (R - 2 * edge), Y = q => T + (hi - q) / (hi - low) * (B - T), z = f1(Y(0));
    const P = x.lines.map(l => l.v.map((q, i) => fin(q) ? [X(i), Y(q), i] : null).filter(Boolean)), past = P[0].filter(q => q[2] <= cut), end = past[past.length - 1], ahead = x.fan ? P[0].filter(q => q[2] >= cut) : [], at = (k, q) => fin(x.fan[k][q[2]]) ? Y(x.fan[k][q[2]]) : q[1], pt = l => l.map(q => `${f1(q[0])},${f1(q[1])}`).join('L');
    const lw = Math.max(...x.pts.map(q => q.l.length)) * 7, every = Math.max(1, Math.ceil((lw + 16) / (R / n))), grid = K.ticks(low, hi, 4);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${x.name}. ${x.pts.map((q, i) => fin(x.lines[0].v[i]) ? `${q.t}: ${x.fmt(x.lines[0].v[i])}` : '').filter(Boolean).join(', ')}`)}"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${low < 0 && top <= 0 ? B : T}" y2="${low < 0 && top <= 0 ? T : B}"><stop offset="0" stop-opacity=".24"/><stop offset="1" stop-opacity=".01"/></linearGradient></defs>
      ${grid.map(q => `<line x1="0" x2="${R}" y1="${f1(Y(q))}" y2="${f1(Y(q))}" class="${q ? 'gr' : 'z'}"/>${phone ? '' : `<text x="${W}" y="${f1(Y(q) + 4)}" class="ax">${esc(x.fmt(q))}</text>`}`).join('')}
      ${x.bars ? '' : `<path d="${K.curve(past)}L${f1(end[0])},${z}L${f1(past[0][0])},${z}Z" fill="url(#${id})"/>`}${fin(x.ref) ? `<line x1="0" x2="${R}" y1="${f1(Y(x.ref))}" y2="${f1(Y(x.ref))}" class="ref"/>` : ''}
      ${ahead.length > 1 ? `<path d="M${pt([ahead[0], ...ahead.slice(1).map(q => [q[0], at('hi', q)]), ...ahead.slice(1).map(q => [q[0], at('lo', q)]).reverse()])}Z" class="fan"/><path d="M${pt(ahead)}" class="l next"/>` : ''}
      ${x.bars ? columns(P[0], Y(0), Math.min(22, R / n * 0.56)) : `${P.slice(1).map(l => `<path d="${K.curve(l)}" class="l g"/>`).join('')}<path d="${K.curve(past)}" class="l"/>${(x.red || []).map(i => `<circle cx="${f1(X(i))}" cy="${f1(Y(x.lines[0].v[i]))}" r="${phone ? 3 : 4.5}" class="red"/>`).join('')}`}
      ${x.pts.map((q, i) => {   // the first and the last name keep inside the chart, and one too close to them is left out
        const first = !x.bars && i === 0, end = !x.bars && i === n - 1; if ((cut - i) % every || (!x.bars && !first && !end && ((cut % every === 0 && X(i) - X(0) < lw * 1.6) || ((cut - n + 1) % every === 0 && X(n - 1) - X(i) < lw * 1.6)))) return '';
        return `<text x="${f1(first || end ? X(i) : Math.max(lw / 2, Math.min(W - lw / 2, X(i))))}" y="${H - 6}" style="text-anchor:${first ? 'start' : end ? 'end' : 'middle'}">${esc(q.l)}</text>`; }).join('')}<line class="cr" y1="${T}" y2="${B}"/>${(x.bars ? [] : x.lines).map((l, j) => `<circle r="5" class="dt ${j ? 'g' : ''}"/>`).reverse().join('')}</svg>`;
    const svg = box.firstChild, cr = svg.querySelector('.cr'), dots = [...svg.querySelectorAll('.dt')].reverse();
    const say = i => { const q = x.pts[i], many = x.lines.length > 1; put(head, `<span class="n"><span class="sk-dotted"${state.cx.tipAttr(x.tip)}>${x.name}</span><i>${esc(q.t)}</i></span><span class="v">${x.tell ? x.tell(i) : x.lines.map((l, j) => fin(l.v[i]) ? `<b>${esc((x.say || x.fmt)(l.v[i]))}</b>${many ? `<small><i class="${j ? 'g' : ''}"></i>${esc(l.n)}</small>` : ''}` : '').join('')}${q.more ? `<small>${esc(q.more)}</small>` : ''}${fin(x.ref) ? `<small><i class="dash"></i>${than()} ${esc(x.fmt(x.ref))}</small>` : ''}</span>`);
      svg.querySelectorAll('[data-i]').forEach(c => c.classList.toggle('cur', +c.dataset.i === i));
      dots.forEach((c, j) => { const y = x.lines[j].v[i]; c.style.display = fin(y) ? '' : 'none'; if (fin(y)) { c.setAttribute('cx', f1(X(i))); c.setAttribute('cy', f1(Y(y))); } }); cr.setAttribute('x1', f1(X(i))); cr.setAttribute('x2', f1(X(i))); };
    const rest = () => { svg.classList.remove('on'); say(end[2]); }; rest();
    svg.onpointermove = svg.onpointerdown = e => { svg.classList.add('on'); say(Math.max(0, Math.min(n - 1, Math.round((e.clientX - svg.getBoundingClientRect().left - edge) / (R - 2 * edge) * (n - 1))))); }; svg.onpointerleave = svg.onpointercancel = rest;
  }
  const columns = (l, z, w) => l.map(([x, y, i]) => { const r = Math.min(4, w / 3, Math.abs(y - z)) * (y < z ? 1 : -1), a = x - w / 2, b = x + w / 2; return `<path d="M${f1(a)},${f1(z)}V${f1(y + r)}Q${f1(a)},${f1(y)} ${f1(a + Math.abs(r))},${f1(y)}H${f1(b - Math.abs(r))}Q${f1(b)},${f1(y)} ${f1(b)},${f1(y + r)}V${f1(z)}Z" class="${y < z ? 'up' : 'dn'}" data-i="${i}"/>`; }).join('');
  const spark = x => { const v = x.lines[0].v.slice(0, x.fan && x.fan.from > 1 ? x.fan.from + 1 : undefined), p = v.map((q, i) => [i, q]).filter(q => fin(q[1])), a = Math.min(...p.map(q => q[1])), b = Math.max(...p.map(q => q[1])), m = v.length - 1 || 1; return p.length < 2 ? '<span></span>' : `<svg width="72" height="26" viewBox="0 0 72 26" aria-hidden="true"><path d="${K.curve(p.map(([i, q]) => [2 + i / m * 68, b > a ? 23 - (q - a) / (b - a) * 20 : 13]))}"/></svg>`; };

  // ── The page ────────────────────────────────────────────────────────────
  function summary() {
    const S = state.S, no = !S.stock || S.stock.is_etf, year = no ? { rows: [] } : rowsOf('A'), quarter = no ? { rows: [] } : rowsOf('Q'), both = year.rows.length > 1 && quarter.rows.length > 1; if (per === 'A' && year.rows.length < 2 && quarter.rows.length > 1) per = 'Q'; else if (per === 'Q' && quarter.rows.length < 2) per = 'A';
    const d = per === 'A' ? year : quarter, on = d.rows.length > 1; show('sk-ov-fin', on); if (!on) return show('fs-rank', false);
    put($('fs-top'), doing(d.rows, year.rows) + (both ? `<span class="kv-sw" role="group">${[['A', 'Yearly'], ['Q', 'Quarterly']].map(([k, l]) => `<button type="button" data-fsp="${k}" aria-pressed="${k === per}" class="${k === per ? 'on' : ''}">${l}</button>`).join('')}</span>` : '') + '</div>');
    const l = lines(d); if (!l.some(x => x.key === sel)) sel = 'sales'; const x = l.find(y => y.key === sel);
    put($('fs-list'), l.map(y => `<button type="button" data-fsl="${y.key}" aria-pressed="${y.key === sel}" class="${y.key === sel ? 'on' : ''}"><span>${esc(y.name)}</span>${spark(y)}<b class="${y.tone}">${esc(y.word)}</b></button>`).join(''));
    chart('summary', 'fs-chart', b => big(b, $('fs-head'), x));
    // where the company stands on four of them
    const hs = (isBank() ? ['rev_growth', 'net_margin', 'roe', 'eps_growth'] : ['rev_growth', fin(metric('op_margin').value) ? 'op_margin' : 'net_margin', fin(metric('roic').value) ? 'roic' : 'roe', 'debt_ebitda']).map(metric).filter(m => m.spread && fin(m.value) && fin(m.rank)), kind = than().toLowerCase();
    show('fs-rank', hs.length > 2); if (hs.length < 3) return; const i = step(hs.reduce((q, m) => q + m.rank, 0) / hs.length, [40, 60, Infinity]);
    put($('fs-rank-top'), topline(`${state.cx.SYM} is ${[`*behind* most of its ${kind}`, `*average* for its ${kind}`, `*ahead* of most of its ${kind}`][i]}`, '', ['bad', 'ok', 'good'][i]));
    $('fs-rank-g').className = 'kv-grid n' + hs.length; put($('fs-rank-g'), hs.map(m => `<div class="kv-hill" data-m="${m.key}" tabindex="0"><span class="kf-n">${esc(m.name)}</span><div id="fs-h-${m.key}"></div></div>`).join(''));
    hs.forEach(m => chart('summary', 'fs-h-' + m.key, b => K.hill(b, { spread: m.spread, v: m.value, mid: m.median, midName: than(), fmt: v => K.val(v, m.fmt), tone: K.tone(m), H: 170, label: m.name })));
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fsp],[data-fsl]'); if (!b) return; const k = b.dataset.fsp ? 'fsp' : 'fsl', v = b.dataset[k];
    if (k === 'fsp') per = v; else sel = v; summary(); if (e.detail === 0) document.querySelector(`[data-${k}="${v}"]`).focus();   // the keyboard stays on what it pressed
  });
  window.KeynPages.kit.big = big;
  add([summary], {});
})();
