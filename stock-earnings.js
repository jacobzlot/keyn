/**
 * Stock page: Financials > Earnings, a page of window.KeynPages (stock-pages.js).
 *
 *   NKE usually beats forecasts                     every report we know against what analysts expected, misses in red
 *   Analysts expect lower earnings than a year ago  the next report: the same quarter in past years, and how the forecast moved
 *   A report usually moves NKE by 5%                the price on the trading day after each report
 *
 * The table of past reports below them is in stock-views.js.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, spct, fin, step, state, add, big, cards } = window.KeynPages.kit, K = window.KeynKit, { esc } = K, { topline, graphs, periods, finCur, reported, qLabel, est2 } = window.KeynViews.parts;
  const DAY = 864e5, cents = v => Math.round(v * 100), middle = l => { const s = l.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const both = x => fin(x.actual) && fin(x.estimate) && !x.as_filed, off = x => x.estimate ? (x.actual - x.estimate) / Math.abs(x.estimate) : null;
  const small = (t, c) => `<small${c ? ` class="${c}"` : ''}>${t}</small>`;

  // ── The next report ─────────────────────────────────────────────────────
  // Analysts' own list has the newest average. Used when it is about the same quarter as the report we wait for
  function nextOf(e, hist) {
    const S = state.S, soon = e.next_date && e.next_date * 1000 > Date.now() - DAY, last = hist[hist.length - 1];
    if (!soon || (last && last.quarter === e.next_quarter)) return null;
    const q = (((S.stock && S.stock.analysts) || {}).estimates || []).find(x => x.period === '0q'), end = q && Date.parse(q.end_date), gap = end ? (e.next_date * 1000 - end) / DAY : -1, same = q && gap > 0 && gap < 110, near = same && fin(q.eps_avg) && (!fin(e.eps_est) || Math.abs(q.eps_avg - e.eps_est) <= Math.max(0.05, 0.25 * Math.abs(e.eps_est)));
    return { at: e.next_date, sure: !e.next_is_estimate, quarter: e.next_quarter, eps: near ? q.eps_avg : e.eps_est, lo: near ? q.eps_low : e.eps_low, hi: near ? q.eps_high : e.eps_high, rev: e.rev_est, ago: near ? q.eps_year_ago : null, q: near ? q : null, end: same ? q.end_date : null };
  }

  // ── Reported against expected ───────────────────────────────────────────
  function against(hist, nx) {
    const l = hist.map(x => ({ l: qLabel(x.quarter).replace(/^(Q\d) 20/, '$1 ’'), t: qLabel(x.quarter), x })), n = l.length, more = nx && fin(nx.eps); if (more) l.push({ l: qLabel(nx.quarter).replace(/^(Q\d) 20/, '$1 ’'), t: `${qLabel(nx.quarter)}, expected` });
    const known = hist.filter(both), miss = x => cents(x.actual) < cents(x.estimate), beat = known.filter(x => !miss(x)).length;
    return { name: 'Earnings per share', tip: 'Profit for each share. The grey line is what analysts expected just before the report, and a red point is a report below that. The shaded part at the end runs from the lowest to the highest forecast.', fmt: est2, pts: l,
      lines: [{ v: l.map((p, i) => i < n ? p.x.as_filed ? null : p.x.actual : nx.eps) }, { v: l.map(p => p.x && fin(p.x.estimate) ? p.x.estimate : null) }], red: l.map((p, i) => p.x && both(p.x) && miss(p.x) ? i : -1).filter(i => i >= 0),
      fan: more ? { from: n - 1, lo: l.map((p, i) => i < n ? null : nx.lo), hi: l.map((p, i) => i < n ? null : nx.hi) } : null, known, beat,
      tell: i => { const x = l[i].x; if (!x) return `<b>${est2(nx.eps)}</b>${fin(nx.lo) && fin(nx.hi) ? small(`between ${est2(nx.lo)} and ${est2(nx.hi)}`) : ''}`;
        const s = both(x) ? off(x) : null, word = !both(x) ? '' : cents(x.actual) === cents(x.estimate) ? 'as expected' : miss(x) ? 'below' : 'above';
        return `${fin(x.actual) ? `<b>${est2(x.actual)}</b>` : ''}${x.as_filed ? small('as filed, with one-off costs that analysts leave out') : both(x) ? small(word === 'as expected' ? word : `${fin(s) && Math.abs(s) < 2 ? `${pct(Math.abs(s), Math.abs(s) < 0.01 ? 1 : 0)} ` : ''}${word} the ${est2(x.estimate)} expected`, word === 'below' ? 'dn' : word === 'above' ? 'up' : '') : ''}`; } };
  }

  // ── The day after ───────────────────────────────────────────────────────
  // A report after the close moves the next trading day, one before the open the same day. Seen from New York, so only for
  // what trades there. Some releases slip out in the last half hour
  const NY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const newYork = t => { const p = {}; NY.formatToParts(new Date(t)).forEach(x => { p[x.type] = x.value; }); return { day: `${p.year}-${p.month}-${p.day}`, at: (+p.hour % 24) * 60 + +p.minute }; };
  let days = null, daysOf = null;
  function moves(hist) {
    const p = window.KeynViews.prices(); if (!p || p.length < 60 || state.cx.homeCur()) return null;
    if (daysOf !== p) { daysOf = p; days = p.map(([t, c]) => [newYork(t).day, c]); }
    const out = hist.filter(x => x.reported).map(x => { const w = newYork(x.reported * 1000), i = days.findIndex(d => w.at >= 930 ? d[0] > w.day : d[0] >= w.day); return i > 0 && Date.parse(days[i][0]) - Date.parse(w.day) < 6 * DAY ? { x, day: days[i][0], v: days[i][1] / days[i - 1][1] - 1 } : null; }).filter(Boolean);
    if (out.length < 4) return null;
    const from = days.findIndex(d => d[0] >= out[0].day); return { list: out, usual: middle(out.map(m => Math.abs(m.v))), normal: middle(days.slice(Math.max(1, from)).map((d, i, a) => i ? Math.abs(d[1] / a[i - 1][1] - 1) : 0)) };
  }

  // ── Three small graphs about the next report ────────────────────────────
  function coming(hist, nx) {
    const out = [], [n, y] = nx.quarter ? [+nx.quarter[0], +nx.quarter.slice(2)] : [], step3 = v => step(v, [-0.03, 0.03, Infinity]), W = ['Lower', 'About the same', 'Higher'], T = ['bad', '', 'good'], bar = (l, t, v, c, told) => ({ l, t, bars: [{ n: '', v, c }], told });
    if (fin(nx.eps) && n) {   // the same quarter each year, as many businesses earn most in one season
      const same = hist.filter(x => +x.quarter[0] === n && +x.quarter.slice(2) < y && fin(x.actual) && !x.as_filed).slice(-5), prev = same.find(x => +x.quarter.slice(2) === y - 1), ago = prev ? prev.actual : nx.ago; nx.was = ago;
      const k = !fin(ago) ? -1 : ago > 0 ? step3(nx.eps / ago - 1) : cents(nx.eps) > cents(ago) ? 2 : cents(nx.eps) < cents(ago) ? 0 : 1;
      if (same.length) out.push({ key: 'eps', name: `Earnings per share in Q${n}`, word: nx.eps < 0 && ago < 0 && k !== 1 ? k ? 'Smaller loss' : 'Bigger loss' : W[k] || '', tone: T[k] || '', tip: ['Profit for each share in the same quarter of each year, and what analysts expect this time.', [...same.map(x => [qLabel(x.quarter), est2(x.actual)]), [`${qLabel(nx.quarter)}, expected`, est2(nx.eps)]]],
        g: { fmt: est2, items: [...same.map(x => bar(x.quarter.slice(2), qLabel(x.quarter), x.actual, 'g')), bar(`${y}`, `${qLabel(nx.quarter)}, expected`, nx.eps, 'v', [['v', '', est2(nx.eps)], ...(fin(nx.lo) && fin(nx.hi) ? [['', 'between', `${est2(nx.lo)} and ${est2(nx.hi)}`]] : [])])], key: [['v', 'Expected', est2(nx.eps)], ...(fin(ago) ? [['g', 'A year ago', est2(ago)]] : [])] } });
    }
    const end = nx.end, cash = v => K.money(v, finCur());
    if (nx.rev > 0 && end && finCur() === 'USD') {
      const same = periods('Q').filter(r => r.revenue > 0 && r.period_end < end).filter(r => { const k = Math.round((Date.parse(end) - Date.parse(r.period_end)) / DAY / 365.25), d = Math.abs((Date.parse(end) - Date.parse(r.period_end)) / DAY - k * 365.25); return k > 0 && d < 20; }).slice(-5), prev = same[same.length - 1], yr = prev && Date.parse(end) - Date.parse(prev.period_end) < 400 * DAY ? prev.revenue : null, k = yr ? step3(nx.rev / yr - 1) : -1;
      if (same.length && nx.rev / prev.revenue < 5 && nx.rev / prev.revenue > 0.2) { const at = r => state.cx.date(r, { month: 'short', year: 'numeric' });
        out.push({ key: 'rev', name: `Sales in Q${n || ''}`, word: W[k] || '', tone: T[k] || '', tip: ['Sales in the same quarter of each year, and what analysts expect this time.', [...same.map(r => [`Quarter to ${at(r.period_end)}`, cash(r.revenue)]), [`${qLabel(nx.quarter)}, expected`, cash(nx.rev)]]],
          g: { fmt: cash, items: [...same.map(r => bar(`${y - Math.round((Date.parse(end) - Date.parse(r.period_end)) / DAY / 365.25)}`, `Quarter to ${at(r.period_end)}`, r.revenue, 'g')), bar(`${y}`, `${qLabel(nx.quarter)}, expected`, nx.rev, 'v', [['v', '', cash(nx.rev)]])], key: [['v', 'Expected', cash(nx.rev)], ...(yr ? [['g', 'A year ago', cash(yr)]] : [])] } }); }
    }
    const AGO = [['eps_90d_ago', '90 days', '90 days ago'], ['eps_30d_ago', '30 days', '30 days ago'], ['eps_7d_ago', '7 days', 'A week ago'], ['eps_avg', 'Now', 'Now']], q = nx.q;
    if (q && AGO.every(([k]) => fin(q[k]))) {
      const d = cents(q.eps_avg) === cents(q.eps_90d_ago) ? 0 : (q.eps_avg - q.eps_90d_ago) / Math.max(0.01, Math.abs(q.eps_90d_ago)), k = step(d, [-0.05, -0.01, 0.01, 0.05, Infinity]);
      out.push({ key: 'moves', name: 'The forecast over 90 days', word: ['Falling', 'Edging down', 'Steady', 'Edging up', 'Rising'][k], tone: ['bad', 'bad', '', 'good', 'good'][k], tip: ['How the average forecast for the next report has changed. When it falls before a report, beating it says less.', AGO.map(([a, , t]) => [t, est2(q[a])])],
        g: { fmt: est2, items: AGO.map(([, l, t]) => ({ l, t })), lines: [{ n: '', v: AGO.map(([a]) => q[a]), c: 'v' }], key: [['v', 'Now', est2(q.eps_avg)], ['', '90 days ago', est2(q.eps_90d_ago)]] } });
    }
    return out;
  }

  // ── The page ────────────────────────────────────────────────────────────
  function earnings() {
    const S = state.S, SYM = state.cx.SYM, e = S.prof && S.prof.earnings, hist = reported(e).filter(x => fin(x.actual)), nx = e && !(S.stock && S.stock.is_etf) ? nextOf(e, hist) : null, on = hist.length > 1;
    show('er-main', on || !!nx); show('er-head', on); show('er-chart', on); if (!on && !nx) { show('er-next', false); return show('er-price', false); }
    const d = nx ? Math.max(0, Math.round((Date.parse(newYork(nx.at * 1000).day) - Date.parse(newYork(Date.now()).day)) / DAY)) : 0, when = nx ? `<span class="er-when">Next report <b>${esc(state.cx.date(new Date(nx.at * 1000).toISOString(), { month: 'short', day: 'numeric' }))}</b><i>${d > 1 ? `in ${d} days` : d ? 'tomorrow' : 'today'}${nx.sure ? '' : ', not confirmed'}</i></span>` : '';
    let title = ['Earnings', ''];
    if (on) {
      const x = against(hist, nx), m = x.known.length, share = x.beat / (m || 1), k = m < 4 ? -1 : step(share, [0.4, 0.6, 0.75, Infinity]);
      if (k >= 0) title = [`${SYM} ${['often *misses* forecasts', 'beats forecasts *about half the time*', '*often beats* forecasts', '*usually beats* forecasts'][k]}`, ['bad', 'ok', 'good', 'good'][k]]; else title = [`What ${SYM} earns`, ''];
      const tell = x.tell; x.tell = i => tell(i) + (m ? small(`<i class="g"></i>Expected<i class="r"></i>Missed ${m - x.beat} of ${m}`, 'side') : '');
      chart('earnings', 'er-chart', b => big(b, $('er-head'), x));
    }
    put($('er-top'), topline(title[0], '', title[1]).replace(/<\/div>$/, `${when}</div>`));

    const l = nx ? coming(hist, nx) : []; show('er-next', l.length > 0);
    if (l.length) {
      const a = nx.was, v = nx.eps, up = fin(a) && fin(v) ? cents(v) - cents(a) : null, flat = up != null && (up === 0 || (a > 0 && v > 0 && Math.abs(v / a - 1) < 0.03));
      const [what, tone] = up == null ? ['', ''] : v < 0 ? a >= 0 ? ['a *loss*', 'bad'] : flat ? ['the *same loss* as a year ago', 'bad'] : up > 0 ? ['a *smaller loss* than a year ago', 'good'] : ['a *bigger loss* than a year ago', 'bad'] : a < 0 ? ['a *profit*, after a loss a year ago', 'good'] : flat ? ['*about the same* earnings as a year ago', 'ok'] : up > 0 ? ['*higher* earnings than a year ago', 'good'] : ['*lower* earnings than a year ago', 'bad'];
      put($('er-next-top'), topline(what ? `For Q${nx.quarter[0]}, analysts expect ${what}` : 'What analysts expect next', '', tone)); l.forEach(x => { cards['er-' + x.key] = [x.name, ...x.tip]; }); graphs('earnings', 'er-next-g', 'er', l);
    }

    const mv = moves(hist); show('er-price', !!mv); if (!mv) return;
    const by = Math.round(mv.usual * 100), rise = mv.list.filter(m => m.v > 0).length, n = mv.list.length;
    put($('er-price-top'), topline(by < 2 ? `A report *barely moves* ${SYM}` : `A report usually moves ${SYM} by *${by}%*`, '', by < 2 ? 'good' : 'ok'));
    const pts = mv.list.map(m => ({ l: qLabel(m.x.quarter).replace(/^(Q\d) 20/, '$1 ’'), t: `${qLabel(m.x.quarter)} report, ${m.day === newYork(Date.now()).day ? 'today' : state.cx.date(m.day)}` }));
    chart('earnings', 'er-price-c', b => big(b, $('er-price-head'), { name: 'Price on the day after', tip: `How far the price moved from the last close before each report to the first close after. On a normal day ${SYM} moves about ${(mv.normal * 100).toFixed(1)}%.`, fmt: v => spct(v).replace('+', ''), bars: true, pts, lines: [{ v: mv.list.map(m => m.v) }],
      tell: i => { const m = mv.list[i], s = both(m.x) ? cents(m.x.actual) - cents(m.x.estimate) : null; return `<b class="${m.v < 0 ? 'dn' : 'up'}">${spct(m.v, 1)}</b>${s == null ? '' : small(s < 0 ? 'after missing the forecast' : s ? 'after beating the forecast' : 'after matching the forecast')}${i === n - 1 ? small(`Up after ${rise} of ${n} reports`, 'side') : ''}`; } }));
  }
  add([earnings], {});
})();
