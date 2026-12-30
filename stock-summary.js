/**
 * Stock page: Financials > Summary, a page of window.KeynPages (stock-pages.js).
 *
 *   The business is profitable, but not growing   one chart, and beside it what it can show: sales, profit, margin, cash,
 *                                                 debt and earnings, each with its answer in a word. A click puts it on the chart
 *   NKE is average for its sector                 where the company stands on four of them
 *
 * and Financials > Dividends & buybacks, the same chart and list: the dividend per share, its yield, how much of the cash
 * and profit it takes, the buybacks and the number of shares; below, what it pays beside its sector.
 *
 * Figures are the company's filings in dollars. One without them here (most foreign companies) is read from the fiscal
 * years behind its life cycle, in its own currency. What is missing is left out.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, spct, fin, step, state, add } = window.KeynPages.kit, K = window.KeynKit, { esc } = K, { topline, yearly, isBank, metric, finCur, periods, shareRun } = window.KeynViews.parts;
  const f1 = v => v.toFixed(1), p0 = v => pct(v).replace(/^-/, '−'), of = (a, b) => fin(a) && b > 0 ? a / b : null, than = () => state.S.compare && state.S.compare.kind === 'sector' ? 'Sector' : 'Industry';
  const MARGIN = [0, 0.08, 0.2, Infinity], GROW = [-0.03, 0.03, 0.2, Infinity], T = ['bad', '', 'good', 'good'];   // the steps of the Phase page, and of a year's growth
  let per = 'A', sel = 'sales', pay = 'div';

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
  const two = (a, ta, mid, b, tb, who = 'The business', end = '') => `<div class="kv-top"><h2 class="sk-card-title">${who} is <b class="kv-said ${ta}">${a}</b>${mid}<b class="kv-said ${tb}">${b}</b>${end}</h2>`;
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
  function big(box, head, x) {
    const W = Math.round(box.clientWidth), phone = W < 600, H = phone ? 250 : 372; if (W < 80) return;
    const n = x.pts.length, bar = x.bars, id = `${box.id}-g`, A = phone ? 0 : 58, T = 14, B = H - 32, R = W - A, cut = x.fan ? x.fan.from : n - 1, v = [...x.lines.flatMap(l => l.v), x.ref, ...(x.fan ? [...x.fan.lo, ...x.fan.hi] : [])].filter(fin), top = Math.max(0, ...v), low = x.base ?? Math.min(0, ...v), hi = top + (top - low) * 0.04 || 1, X = i => bar ? (i + 0.5) / n * R : 6 + (n > 1 ? i / (n - 1) : 0.5) * (R - 12), Y = q => T + (hi - q) / (hi - low) * (B - T), z = f1(Y(Math.max(0, low)));
    const P = x.lines.map(l => l.v.map((q, i) => fin(q) ? [X(i), Y(q), i] : null).filter(Boolean)), past = P[0].filter(q => q[2] <= cut), end = past[past.length - 1], ahead = x.fan ? P[0].filter(q => q[2] >= cut) : [], at = (k, q) => fin(x.fan[k][q[2]]) ? Y(x.fan[k][q[2]]) : q[1], pt = l => l.map(q => `${f1(q[0])},${f1(q[1])}`).join('L');
    const every = Math.max(1, Math.ceil((Math.max(...x.pts.map(q => q.l.length)) * 7 + 16) / (R / n))), grid = K.ticks(low, hi, 4);
    const w = Math.min(56, R / n * 0.6), columns = l => l.map(([cx, y, i]) => { const h = Math.max(1.5, B - y), r = Math.min(8, w * 0.22, h); return `<path class="bar${i === x.next ? ' next' : ''}" data-i="${i}" d="M${f1(cx - w / 2)},${B}V${f1(B - h + r)}q0,${f1(-r)} ${f1(r)},${f1(-r)}h${f1(w - 2 * r)}q${f1(r)},0 ${f1(r)},${f1(r)}V${B}Z"/>`; }).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${x.name}. ${x.pts.map((q, i) => fin(x.lines[0].v[i]) ? `${q.t}: ${x.fmt(x.lines[0].v[i])}` : '').filter(Boolean).join(', ')}`)}"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${low < 0 && top <= 0 ? B : T}" y2="${low < 0 && top <= 0 ? T : B}"><stop offset="0" stop-opacity=".24"/><stop offset="1" stop-opacity=".01"/></linearGradient></defs>
      ${grid.map(q => `<line x1="0" x2="${R}" y1="${f1(Y(q))}" y2="${f1(Y(q))}" class="${q ? 'gr' : 'z'}"/>${phone ? '' : `<text x="${W}" y="${f1(Y(q) + 4)}" class="ax">${esc(x.fmt(q))}</text>`}`).join('')}
      ${bar ? columns(P[0]) : `<path d="${K.curve(past)}L${f1(end[0])},${z}L${f1(past[0][0])},${z}Z" fill="url(#${id})"/>`}${fin(x.ref) ? `<line x1="0" x2="${R}" y1="${f1(Y(x.ref))}" y2="${f1(Y(x.ref))}" class="ref"/>` : ''}
      ${ahead.length > 1 ? `<path d="M${pt([ahead[0], ...ahead.slice(1).map(q => [q[0], at('hi', q)]), ...ahead.slice(1).map(q => [q[0], at('lo', q)]).reverse()])}Z" class="fan"/><path d="M${pt(ahead)}" class="l next"/>` : ''}
      ${P.slice(1).map(l => `<path d="${K.curve(l)}" class="l g"/>`).join('')}${bar ? '' : `<path d="${K.curve(past)}" class="l"/>`}
      ${x.pts.map((q, i) => (cut - i) % every ? '' : `<text x="${f1(X(i))}" y="${H - 6}" style="text-anchor:${bar ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(q.l)}</text>`).join('')}${bar ? '' : `<line class="cr" y1="${T}" y2="${B}"/>`}${(bar ? [] : x.lines).map((l, j) => `<circle r="5" class="dt ${j ? 'g' : ''}"/>`).join('')}</svg>`;
    const svg = box.firstChild, cr = svg.querySelector('.cr'), dots = [...svg.querySelectorAll('.dt')], cols = [...svg.querySelectorAll('.bar')];
    const say = i => { const q = x.pts[i], many = x.lines.length > 1; put(head, `<span class="n"><span class="sk-dotted"${state.cx.tipAttr(x.tip)}>${x.long || x.name}</span><i>${esc(q.t)}</i></span><span class="v">${x.lines.map((l, j) => fin(l.v[i]) ? `<b>${esc((x.say || x.fmt)(l.v[i]))}</b>${many ? `<small><i class="${j ? 'g' : ''}"></i>${esc(l.n)}</small>` : ''}` : '').join('')}${q.more ? `<small>${esc(q.more)}</small>` : ''}${fin(x.ref) ? `<small><i class="dash"></i>${x.refName || than()} ${esc(x.fmt(x.ref))}</small>` : ''}</span>`);
      dots.forEach((c, j) => { const y = x.lines[j].v[i]; c.style.display = fin(y) ? '' : 'none'; if (fin(y)) { c.setAttribute('cx', f1(X(i))); c.setAttribute('cy', f1(Y(y))); } }); cols.forEach(c => c.classList.toggle('on', +c.dataset.i === i)); if (cr) { cr.setAttribute('x1', f1(X(i))); cr.setAttribute('x2', f1(X(i))); } };
    const rest = () => { svg.classList.remove('on'); say(x.rest ?? end[2]); }; rest();
    svg.onpointermove = svg.onpointerdown = e => { svg.classList.add('on'); const q = e.clientX - svg.getBoundingClientRect().left; say(Math.max(0, Math.min(n - 1, bar ? Math.floor(q / R * n) : Math.round((q - 6) / (R - 12) * (n - 1))))); }; svg.onpointerleave = svg.onpointercancel = rest;
  }
  const spark = x => { const v = x.lines[0].v.slice(0, x.fan && x.fan.from > 1 ? x.fan.from + 1 : undefined), p = v.map((q, i) => [i, q]).filter(q => fin(q[1])), a = Math.min(...p.map(q => q[1])), b = Math.max(...p.map(q => q[1])), m = v.length - 1 || 1; return p.length < 2 ? '<span></span>' : `<svg width="72" height="26" viewBox="0 0 72 26" aria-hidden="true"><path d="${K.curve(p.map(([i, q]) => [2 + i / m * 68, b > a ? 23 - (q - a) / (b - a) * 20 : 13]))}"/></svg>`; };

  const list = (l, k, on) => l.map(y => `<button type="button" data-${k}="${y.key}" aria-pressed="${y.key === on}" class="${y.key === on ? 'on' : ''}"><span>${esc(y.name)}</span>${spark(y)}<b class="${y.tone}">${esc(y.word)}</b></button>`).join('');
  const hills = (page, box, hs) => { $(box).className = 'kv-grid n' + hs.length; put($(box), hs.map(m => `<div class="kv-hill" data-m="${m.key}" tabindex="0"><span class="kf-n">${esc(m.name)}</span><div id="${box}-${m.key}"></div></div>`).join(''));
    hs.forEach(m => chart(page, `${box}-${m.key}`, b => K.hill(b, { spread: m.spread, v: m.value, mid: m.median, midName: than(), fmt: v => K.val(v, m.fmt), tone: K.tone(m), H: 170, label: m.name }))); };

  // ── The page ────────────────────────────────────────────────────────────
  function summary() {
    const S = state.S, no = !S.stock || S.stock.is_etf, year = no ? { rows: [] } : rowsOf('A'), quarter = no ? { rows: [] } : rowsOf('Q'), both = year.rows.length > 1 && quarter.rows.length > 1; if (per === 'A' && year.rows.length < 2 && quarter.rows.length > 1) per = 'Q'; else if (per === 'Q' && quarter.rows.length < 2) per = 'A';
    const d = per === 'A' ? year : quarter, on = d.rows.length > 1; show('sk-ov-fin', on); if (!on) return show('fs-rank', false);
    put($('fs-top'), doing(d.rows, year.rows) + (both ? `<span class="kv-sw" role="group">${[['A', 'Yearly'], ['Q', 'Quarterly']].map(([k, l]) => `<button type="button" data-fsp="${k}" aria-pressed="${k === per}" class="${k === per ? 'on' : ''}">${l}</button>`).join('')}</span>` : '') + '</div>');
    const l = lines(d); if (!l.some(x => x.key === sel)) sel = 'sales'; const x = l.find(y => y.key === sel);
    put($('fs-list'), list(l, 'fsl', sel));
    chart('summary', 'fs-chart', b => big(b, $('fs-head'), x));
    // where the company stands on four of them
    const hs = (isBank() ? ['rev_growth', 'net_margin', 'roe', 'eps_growth'] : ['rev_growth', fin(metric('op_margin').value) ? 'op_margin' : 'net_margin', fin(metric('roic').value) ? 'roic' : 'roe', 'debt_ebitda']).map(metric).filter(m => m.spread && fin(m.value) && fin(m.rank)), kind = than().toLowerCase();
    show('fs-rank', hs.length > 2); if (hs.length < 3) return; const i = step(hs.reduce((q, m) => q + m.rank, 0) / hs.length, [40, 60, Infinity]);
    put($('fs-rank-top'), topline(`${state.cx.SYM} is ${[`*behind* most of its ${kind}`, `*average* for its ${kind}`, `*ahead* of most of its ${kind}`][i]}`, '', ['bad', 'ok', 'good'][i]));
    hills('summary', 'fs-rank-g', hs);
  }
  // ── Dividends & buybacks ────────────────────────────────────────────────
  const mean = l => l.reduce((a, b) => a + b, 0) / l.length, mid = l => l.slice().sort((a, b) => a - b)[l.length >> 1];
  // Where the dividend is going: today's rate, or the last full year, against three years before. A shorter record is new
  function way(yr, rate) {
    const l = yr.filter(r => r.v), a = l.length > 3 && l[l.length - 4], now = rate || (yr.length && yr[yr.length - 1].v), g = a && now ? Math.pow(now / a.v, 1 / 3) - 1 : null;
    return !fin(g) ? l.length ? 'Starter' : '' : g > 0.015 ? 'Grower' : g < -0.02 ? 'Cut' : 'Established';
  }
  function paid() {
    const S = state.S, q = S.stock.quote || {}, st = (S.prof && S.prof.stats) || {}, ph = S.phase || {}, ser = ph.series || [], cash = v => K.money(v, ph.currency || 'USD'), each = v => v ? K.perShare(v, q.currency || 'USD') : 'None', out = [];
    // for each share, by calendar year [year, paid, payments, average price], and what the next 12 months pay at today's rate
    const yr = ((S.prof && S.prof.dividends) || []).map(([y, v, n, p]) => ({ y, v, n, p })), last = yr[yr.length - 1], paying = q.dividend_yield > 0, rate = paying && st.dividend_rate > 0 && (!last || !last.v || (st.dividend_rate / last.v < 4 && st.dividend_rate / last.v > 0.25)) ? st.dividend_rate : null, status = way(yr, rate);
    if (yr.some(r => r.v) && yr.length + (rate ? 1 : 0) > 1) {
      const [word, tone] = !paying && !last.v ? ['Stopped', 'bad'] : { Grower: ['Rising', 'good'], Established: ['Steady', ''], Starter: ['New', 'good'], Cut: ['Cut', 'bad'] }[status] || ['', ''], pts = yr.map((r, i) => { const b = yr[i - 1]; return { l: String(r.y), t: String(r.y), more: r.v == null ? 'Some payments are missing' : b && b.v && r.v && b.n === r.n ? Math.abs(r.v / b.v - 1) < 0.005 ? 'Same as the year before' : `${spct(r.v / b.v - 1)} in a year` : '' }; });
      if (rate) pts.push({ l: 'Next', t: 'Next 12 months', more: `${pct(q.dividend_yield / 100, 1)} of today’s price` });
      out.push({ key: 'div', status, name: 'Dividend', long: 'Dividend per share', word, tone, tip: 'What one share was paid in each calendar year. The last column is the next 12 months at today’s rate.', fmt: v => K.perShare(v, q.currency || 'USD'), say: each, bars: true, next: rate ? pts.length - 1 : null, rest: pts.length - 1, pts, lines: [{ v: [...yr.map(r => r.v), ...(rate ? [rate] : [])] }] });
      const ys = yr.filter(r => r.v && r.p), now = q.dividend_yield / 100, usual = ys.length ? mean(ys.map(r => r.v / r.p)) : null;
      if (paying && ys.length > 4) out.push({ key: 'yield', name: 'Dividend yield', word: now > usual * 1.2 ? 'Above usual' : now < usual * 0.8 ? 'Below usual' : 'Usual', tone: '', tip: 'A year of dividends as a share of the price. It rises when the dividend grows, and also when the price falls.', fmt: v => pct(v, 1), ref: usual, refName: 'Usual', pts: [...ys.map(r => ({ l: String(r.y), t: String(r.y) })), { l: 'Now', t: 'Now' }], lines: [{ v: [...ys.map(r => r.v / r.p), now] }] });
    }
    // how much of the cash, and of the profit, the dividend takes. Property companies earn more cash than profit; many
    // utilities have no cash left after building, year after year
    const i0 = ser.findIndex(r => r.dividends > 0), dr = i0 < 0 ? [] : ser.slice(i0), free = r => fin(r.ocf) ? r.ocf - (r.capex || 0) : null, part = b => dr.map(r => b(r) > 0 ? (r.dividends || 0) / b(r) : null), have = l => l.filter(fin), z = dr[dr.length - 1];
    if (dr.length > 1 && z.dividends > 0) {
      const c = part(free), p = part(r => r.profit), useC = !ph.financial && have(c).length > dr.length / 2, useP = have(p).length > 1 && !(useC && mid(have(p)) > 1.1 && mid(have(c)) < 1), l = [...(useC ? [{ n: 'Of free cash flow', v: c }] : []), ...(useP ? [{ n: 'Of profit', v: p }] : [])];
      if (l.length) { const v = l[0].v[dr.length - 1], k = !fin(v) || v > 1 ? 3 : v > 0.9 ? 2 : v > 0.6 ? 1 : 0;
        out.push({ key: 'payout', by: useC ? 'cash' : 'profit', ok: k < 3, name: 'Payout ratio', word: ['Comfortable', 'Covered', 'Tight', 'Not covered'][k], tone: ['good', 'good', '', 'bad'][k], tip: 'The share of the year’s cash and profit that went to dividends. Above 100% the rest comes from savings or debt.', fmt: p0, say: v => v >= 2 ? 'Over 200%' : p0(v), rest: dr.length - 1, pts: dr.map(r => ({ l: String(r.fy), t: `Fiscal ${r.fy}`, more: r.dividends ? `${cash(r.dividends)} paid` : 'No dividend' })), lines: l.map(x => ({ n: x.n, v: x.v.map(q => fin(q) ? Math.min(2, q) : null) })) }); }
    }
    if (ser.length > 1 && ser.some(r => r.buybacks > 0)) {
      const v = ser.map(r => r.buybacks || 0), b = v[v.length - 1], was = mean(v.slice(-4, -1)), y = metric('buyback_yield').value, k = !b ? 0 : b < was * 0.7 ? 1 : b <= was * 1.3 ? 2 : 3;
      out.push({ key: 'back', name: 'Buybacks', word: ['Paused', 'Cut back', 'Steady', 'Stepped up'][k], tone: k === 3 ? 'good' : '', tip: 'What the business spent on its own shares. With fewer of them, each one owns more of the business.', fmt: cash, say: q => q ? cash(q) : 'None', bars: true, rest: v.length - 1, pts: ser.map((r, i) => ({ l: String(r.fy), t: `Fiscal ${r.fy}`, more: i === v.length - 1 && b && y > 0 ? `${pct(y, 1)} of the company’s value` : '' })), lines: [{ v }] });
    }
    const sh = shareRun();
    if (sh.length > 2) { const v = sh.map(r => r.shares), c = v[v.length - 1] / v[0] - 1, hi = Math.max(...v), lo = Math.min(...v), k = c < -0.01 ? 0 : c <= 0.01 ? 1 : 2;
      out.push({ key: 'shares', name: 'Number of shares', word: ['Falling', 'Steady', 'Rising'][k], tone: ['good', '', 'bad'][k], tip: 'Buybacks lower the number of shares, new ones raise it. When it falls, each share owns more of the business.', fmt: K.short, base: Math.max(0, lo - Math.max(hi - lo, hi * 0.04) * 0.5), pts: sh.map((r, i) => ({ l: String(r.fy), t: `Fiscal ${r.fy}`, more: i ? `${spct(r.shares / v[0] - 1)} since ${sh[0].fy}` : '' })), lines: [{ v }] }); }
    return out;
  }
  function dividends() {
    const S = state.S, l = S.stock && !S.stock.is_etf ? paid() : [], on = l.some(x => x.key !== 'shares'); show('dv-card', on); if (!on) return show('dv-rank', false);
    const cur = l.find(x => x.key === pay) || l[0];   // the choice itself stays: the payments can land after the filings
    const div = l.find(x => x.key === 'div'), q = S.stock.quote || {}, st = (S.prof && S.prof.stats) || {}, paying = q.dividend_yield > 0, back = ((S.phase && S.phase.series) || []).slice(-1)[0], sym = state.cx.SYM, day = t => state.cx.date(new Date(t).toISOString(), { month: 'short', day: 'numeric' });
    const T = div && div.word === 'Stopped' ? ['The dividend was *stopped*', 'bad'] : { Grower: ['The dividend is *rising*', 'good'], Established: ['The dividend is *steady*', 'good'], Starter: [`${sym} *pays* a dividend`, 'good'], Cut: ['The dividend was *cut*', 'bad'] }[div && div.status] || (paying ? [`${sym} *pays* a dividend`, 'good'] : back && back.buybacks > 0 ? ['Shareholders get *buybacks* but no dividend', 'ok'] : ['Shareholders are paid *nothing*', 'ok']);
    const ex = st.ex_dividend * 1000, next = q.div_pay_date && new Date(q.div_pay_date).getTime();
    const when = !paying ? '' : ex > Date.now() ? `Buy before ${day(ex)} for the next payment` : next > Date.now() ? `Next payment ${day(next)}` : '';
    const how = div && !(div.word === 'Stopped') && { Grower: 'rising', Established: 'steady', Starter: 'new' }[div && div.status], cover = l.find(x => x.key === 'payout');
    put($('dv-top'), how && cover ? two(how, 'good', cover.ok ? ' and ' : ', but ', cover.ok ? 'covered' : 'not covered', cover.ok ? 'good' : 'bad', 'The dividend', ` by ${cover.by}`) + (when ? `<span class="sk-card-note">${when}</span>` : '') + '</div>' : topline(T[0], '', T[1], when));
    $('dv-two').className = 'fs' + (l.length > 1 ? '' : ' one'); show('dv-list', l.length > 1); put($('dv-list'), list(l, 'dvl', cur.key)); chart('dividends', 'dv-chart', b => big(b, $('dv-head'), cur));
    const hs = paying ? ['div_yield', 'div_3y', 'sh_yield'].map(metric).filter(m => m.spread && fin(m.value) && fin(m.rank)).map(m => m.key === 'sh_yield' ? { ...m, name: 'Dividends and buybacks' } : m) : [], y = hs.find(m => m.key === 'sh_yield') || hs[0]; show('dv-rank', hs.length > 1); if (hs.length < 2) return;
    const kind = than().toLowerCase(), i = step(y.rank, [40, 60, Infinity]);
    put($('dv-rank-top'), topline([`${sym} pays *less* than most of its ${kind}`, `${sym} pays *about as much* as its ${kind}`, `${sym} pays *more* than most of its ${kind}`][i], '', ['ok', 'ok', 'good'][i])); hills('dividends', 'dv-rank-g', hs);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fsp],[data-fsl],[data-dvl]'); if (!b) return; const k = ['fsp', 'fsl', 'dvl'].find(x => b.dataset[x]), v = b.dataset[k];
    if (k === 'dvl') { pay = v; dividends(); } else { if (k === 'fsp') per = v; else sel = v; summary(); } if (e.detail === 0) document.querySelector(`[data-${k}="${v}"]`).focus();   // the keyboard stays on what it pressed
  });
  add([summary, dividends], {});
})();
