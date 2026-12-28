/**
 * Stock page: the lower half of the Overview (window.KeynOverview).
 *
 *   Technicals, Analysts, Fair value   a dial each
 *   How it's doing, Year by year       for coins, currencies and indexes: answers from the price alone
 *   Money in and out       dollars bought and sold, estimated (money_flow.py): a ring for the latest day, week or month, a bar for each
 *   ETFs that hold it      the biggest holders, each with its place among the fund's holdings
 *
 * stock.js drives it: init(ctx) once, render() whenever a dataset lands, draw() after a resize. The last two
 * have their own data, asked for when the reader comes near them. A section with nothing to say stays hidden.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const K = window.KeynKit, { fin, esc, money, pct } = K, rad = Math.PI / 180;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let cx = null, S = {};
  const f1 = v => v.toFixed(1);
  function put(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }
  const drawn = {};   // box id -> draw
  function chart(id, fn) { drawn[id] = fn; const b = $(id); if (b && b.offsetParent) fn(b); }

  // ── Dials ───────────────────────────────────────────────────────────────
  // Three answers to "is it worth buying", each on the same five stretches from worst to best
  function face(id, on, at, label) {
    show(id, on); if (!on) return; const el = $(id), d = el.querySelector('.kd-d'), key = label + at.toFixed(3); put(el.querySelector('.kd-w'), esc(label));
    if (d._r !== key) { d._r = key; K.dial(d, at, label); }
  }
  function dials() {
    const Z = cx.zones, spot = x => { const k = x && fin(x.rating) ? Z.findIndex(z => z[0] === x.label) : -1; return k < 0 ? null : k + Math.max(0, Math.min(0.99, (x.rating - Z[k][1]) / (Z[k][2] - Z[k][1]))); };
    const t = S.ratings && S.ratings.technical, w = S.ratings && S.ratings.wall_street, a = spot(t), b = w && w.analysts > 0 ? spot(w) : null, v = window.KeynViews.worth();
    face('ov-tech', a != null, a, t && t.label); face('ov-ana', b != null, b, w && w.label); face('ov-val', !!v, v && v.at, v && v.word);
    const n = [a, b, v].filter(x => x != null).length; show('ov-dials', n > 0); $('ov-dials').classList.toggle('n3', n === 3); $('ov-dials').classList.toggle('n1', n === 1);
  }

  // ── Coins, currencies and indexes: how the price is doing ───────────────
  // They have no sales and no analysts, so everything comes from the daily closes
  let spx = null, spxAsked = false;
  function price() {
    const p = cx.isOther && window.KeynViews.prices(); show('ov-px', !!(p && p.length > 250)); if (!p || p.length < 251) return show('ov-yr', false);
    if (!spxAsked && cx.SYM !== '^GSPC') { spxAsked = true; cx.getJSON('/api/chart?symbol=%5EGSPC&interval=1d&range=1y').then(j => { const r = j.chart.result[0], c = r.indicators.quote[0].close; spx = r.timestamp.map((t, i) => [t * 1000, c[i]]).filter(x => x[1] > 0); price(); }).catch(() => {}); }
    const n = p.length, now = p[n - 1][1], yearAgo = p[n - 1][0] - 365 * 864e5, from = Math.max(0, p.findIndex(x => x[0] >= yearAgo) - 1), y = p.slice(from), md = ms => cx.date(new Date(ms).toISOString()), out = [];
    // daily figures over the past year, with the start of every third month marked
    const marks = l => l.map(([t], i) => { const d = new Date(t), m = d.getMonth(); return i > 3 && i < l.length * 0.9 && m % 3 === 0 && new Date(l[i - 1][0]).getMonth() !== m ? [i, `${MONTHS[m]} ’${String(d.getFullYear()).slice(2)}`] : null; }).filter(Boolean);
    const line = (l, names, series, fmt, zero = true) => b => K.figure(b, { when: i => md(l[i == null ? l.length - 1 : i][0]), read: i => series.map((q, k) => ({ k: names[k], sw: series.length > 1 ? (k ? 'g' : 'v') : '', v: fmt(q[i == null ? l.length - 1 : i]) })),
      draw: (box, pick) => K.lines(box, { items: l.map(() => ({ l: '' })), marks: marks(l), series: series.map((v, k) => ({ v, look: k ? 'grey' : 'main' })), axis: v => zero || Math.abs(v) < 1000 ? fmt(v) : `${+(v / 1000).toFixed(1)}K`, fmt, zero, ends: false, H: 170, label: names.join(' and '), pick }) });
    const avg = y.map((_, i) => { const e = from + i + 1, s = p.slice(Math.max(0, e - 200), e); return s.reduce((a, x) => a + x[1], 0) / s.length; }), up = now / avg[avg.length - 1] - 1, k1 = up < -0.1 ? 0 : up < -0.01 ? 1 : up < 0.01 ? 2 : up < 0.1 ? 3 : 4;
    out.push({ t: 'Is it rising?', tip: `The price is ${pct(Math.abs(up), 1)} ${up < 0 ? 'below' : 'above'} its average of the last 200 days.`, words: ['Falling fast', 'Falling', 'Going nowhere', 'Rising', 'Rising fast'], on: k1, tn: ['worst', 'bad', 'ok', 'good', 'best'][k1], draw: line(y, ['Price', '200-day average'], [y.map(x => x[1]), avg], v => cx.money(v), false) });
    const back = y[0][1], own = now / back - 1;
    if (spx && spx.length > 200) {
      const s0 = spx[0][1], theirs = spx[spx.length - 1][1] / s0 - 1, d = own - theirs, k = d < -0.1 ? 0 : d < 0 ? 1 : d < 0.1 ? 2 : 3; let j = 0;
      out.push({ t: 'Is it beating the S&P 500?', tip: `Over the past year it went ${own < 0 ? 'down' : 'up'} ${pct(Math.abs(own), 1)}, the S&P 500 ${theirs < 0 ? 'down' : 'up'} ${pct(Math.abs(theirs), 1)}.`, words: ['No, far behind', 'No', 'Yes', 'Yes, far ahead'], on: k, tn: ['worst', 'bad', 'good', 'best'][k], a: 'Behind', b: 'Ahead',
        draw: line(y, [cx.SYM.replace(/^\^|-USD$/g, ''), 'S&P 500'], [y.map(x => x[1] / back - 1), y.map(x => { while (j < spx.length - 1 && spx[j + 1][0] <= x[0] + 432e5) j++; return spx[j][1] / s0 - 1; })], v => pct(v)) });
    }
    let top = 0; p.slice(0, from).forEach(x => { top = Math.max(top, x[1]); }); const fall = y.map(x => { top = Math.max(top, x[1]); return x[1] / top - 1; }), f = fall[fall.length - 1], k2 = f > -0.03 ? 0 : f > -0.1 ? 1 : f > -0.3 ? 2 : 3;
    out.push({ t: 'How far is it below its high?', tip: f > -0.001 ? 'It is at its highest close ever.' : `${pct(-f, 1)} below its highest close ever, ${cx.money(top)}.`, words: ['At its high', 'Close to it', 'Well below', 'Far below'], on: k2, tn: ['best', 'good', 'ok', 'bad'][k2], draw: line(y, ['Below its high'], [fall], v => pct(v)) });
    const r = y.slice(1).map((x, i) => Math.log(x[1] / y[i][1])), m = r.reduce((a, b) => a + b, 0) / r.length, wild = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length), k3 = wild < 0.009 ? 0 : wild < 0.018 ? 1 : wild < 0.035 ? 2 : 3;
    out.push({ t: 'How wild is it?', tip: `On a normal day in the past year it moved about ${pct(wild, 1)}. For the S&P 500 that is about 1%.`, words: ['Calm', 'Normal', 'Jumpy', 'Wild'], on: k3, tn: ['best', 'good', 'ok', 'bad'][k3] });
    K.checks($('ov-px-grid'), out);
    years(p);
  }
  function years(p) {
    const end = {}, many = cx.SYM.endsWith('-USD') ? 9 : 15; p.forEach(([ms, c]) => { end[new Date(ms).getFullYear()] = c; });   // a coin's first years would flatten all the others
    const l = Object.keys(end).map(Number).sort((a, b) => a - b).slice(-many - 1), rows = l.slice(1).map((y, i) => ({ y, v: end[y] / end[l[i]] - 1 })), n = rows.length - 1;
    show('ov-yr', n > 1); if (n < 2) return; const now = new Date().getFullYear(), s = v => K.spct(v, Math.abs(v) < 0.1 ? 1 : 0);
    chart('ov-yr-fig', b => K.figure(b, { title: 'Year by year', when: i => { const r = rows[i == null ? n : i]; return r.y === now ? `${r.y} so far` : String(r.y); }, read: i => [{ k: 'Change', v: s(rows[i == null ? n : i].v), c: rows[i == null ? n : i].v < 0 ? 'dn' : 'up' }],
      draw: (box, pick) => K.cols(box, { items: rows.map(r => ({ l: String(r.y) })), series: [{ v: rows.map(r => r.v), look: 'move' }], axis: v => pct(v), H: 260, label: 'Price change by year', pick }) }));
  }

  // ── Money in and out ────────────────────────────────────────────────────
  let flow = null, span = 'D';
  // What came in on the left, what went out on the right, the difference in the middle
  function ring(box, x, name) {
    const W = Math.round(box.clientWidth), small = W < 440, H = small ? 220 : 268, c = W / 2, cy = H / 2 - 13, R = small ? 76 : 106, r = small ? 53 : 73, all = x.in + x.out; if (W < 80 || !(all > 0)) return;
    const w = Math.max(0.005, Math.min(0.995, x.out / all)), at = (u, d) => [c + Math.sin(u * 360 * rad) * d, cy - Math.cos(u * 360 * rad) * d], xy = q => `${f1(q[0])},${f1(q[1])}`, net = x.in - x.out;
    const part = (a, b, k) => { const g = b - a > 0.5 ? 1 : 0; return `<path d="M${xy(at(a, R))}A${R},${R} 0 ${g} 1 ${xy(at(b, R))}L${xy(at(b, r))}A${r},${r} 0 ${g} 0 ${xy(at(a, r))}Z" class="kd-${k}"/>`; };
    const note = (u, s, name, v, k) => { const p = at(u, R + 5), e = c + s * (R + (small ? 16 : 40)), x0 = f1(e + s * 8); return `<path d="M${xy(p)}H${f1(e)}" class="kd-ld ${k}"/><text x="${x0}" y="${f1(p[1] - 2)}" class="kd-tx" style="text-anchor:${s < 0 ? 'end' : 'start'}"><tspan class="v">${money(v)}</tspan><tspan x="${x0}" dy="19">${name} ${Math.round(v / all * 100)}%</tspan></text>`; }, even = w > 0.3 && w < 0.7;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)}: ${money(x.in)} in, ${money(x.out)} out">${part(0, w, 'out')}${part(w, 1, 'in')}${note(even ? 0.25 : w / 2, 1, 'Out', x.out, 'out')}${note(even ? 0.75 : (1 + w) / 2, -1, 'In', x.in, 'in')}
      <text x="${c}" y="${cy - 9}" class="kd-nt">Net ${net < 0 ? 'out' : 'in'}</text><text x="${c}" y="${cy + 17}" class="kd-nv">${money(Math.abs(net))}</text><text x="${c}" y="${H - 7}" class="kd-pd">${esc(name)}</text></svg>`;
  }
  // Day, week or month: a bar for each on the right, the latest of them in the ring
  function moneyFlow() {
    if (window.KeynFund && KeynFund.flowsOn(S.fund)) return show('ov-flow-sec', false);   // a fund says itself what came in and went out
    const all = flow || {}, SP = [['D', 'Day', all.days], ['W', 'Week', all.weeks], ['M', 'Month', all.months]].filter(s => s[2] && s[2].length > 1);
    show('ov-flow-sec', (all.days || []).length > 4); if ((all.days || []).length < 5) return; if (!SP.some(s => s[0] === span)) span = 'D';
    const d = SP.find(s => s[0] === span)[2], last = d.length - 1, ny = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), at = new Date(ny + 'T12:00:00Z'), md = { month: 'short', day: 'numeric' };
    at.setUTCDate(at.getUTCDate() - (at.getUTCDay() + 6) % 7); const monday = at.toISOString().slice(0, 10);
    const name = { D: x => x.d === ny ? 'Today' : cx.date(x.d, { weekday: 'short', ...md }), W: x => x.d === monday ? 'This week' : `Week of ${cx.date(x.d, md)}`, M: x => x.d.slice(0, 7) === ny.slice(0, 7) ? 'This month' : cx.date(x.d, { month: 'long', year: 'numeric' }) }[span];
    put($('ov-flow-sw'), `<span class="kv-sw" role="group">${SP.map(([k, l]) => `<button type="button" data-span="${k}" aria-pressed="${k === span}" class="${k === span ? 'on' : ''}">${l}</button>`).join('')}</span>`);
    chart('ov-flow-now', b => ring(b, d[last], name(d[last])));
    // pointing at a bar puts it in the ring
    chart('ov-flow-fig', b => K.cols(b, { items: d.map(x => ({ l: cx.date(x.d, span === 'M' ? { month: 'short' } : md) })), series: [{ v: d.map(x => x.in - x.out), look: 'move' }], axis: v => money(v), top: span === 'M' ? i => money(d[i].in - d[i].out) : null, H: 262, label: `Money in minus money out by ${{ D: 'day', W: 'week', M: 'month' }[span]}`,
      pick: i => { const x = d[i == null ? last : i]; ring($('ov-flow-now'), x, name(x)); } }));
  }

  // ── ETFs that hold it ───────────────────────────────────────────────────
  let etfs = null;
  function holders() {
    const e = etfs || {}, l = e.etfs || []; show('ov-etfs', l.length > 2); if (l.length < 3) return;
    put($('ov-etfs-n'), `<i class="ksw v"></i>${esc(cx.SYM)}`);
    K.cards($('ov-etfs-body'), l.map(r => ({ sym: r.symbol, name: r.name, v: pct(r.weight, r.weight < 0.01 ? 2 : 1), s: money(r.value), pic: K.place(r.big || [], r.rank, r.weight) })));
  }

  // ── Driver ──────────────────────────────────────────────────────────────
  let asked = false;
  const get = (what, then) => cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/${what}`).then(then).catch(() => {});
  function ask() {   // coins and indexes have neither
    if (asked || !S.stock || cx.isOther) return; asked = true;
    get('flow', j => { flow = j; moneyFlow(); });
    if (!S.stock.is_etf) get('etfs', j => { etfs = j; holders(); });
  }
  let near = false;
  function render() {
    if (!cx || cx.isKeyn) return; S = cx.get();
    [dials, price, moneyFlow, holders].forEach(f => { try { f(); } catch (e) { console.error('[stock-overview]', f.name, e); } });
    if (near) ask();
  }
  window.KeynOverview = {
    init(c) {
      cx = c; const mark = $('ov-mark');
      $('ov-flow-sw').addEventListener('click', e => { const b = e.target.closest('[data-span]'); if (!b) return; span = b.dataset.span; moneyFlow(); if (e.detail === 0) $('ov-flow-sw').querySelector('.on').focus(); });
      if (!('IntersectionObserver' in window)) { near = true; return; }
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { near = true; io.disconnect(); ask(); } }, { rootMargin: '900px 0px' });
      io.observe(mark);
    },
    render,
    draw() { Object.entries(drawn).forEach(([id, fn]) => { const b = $(id); if (b && b.offsetParent) try { fn(b); } catch (e) { console.error('[stock-overview]', id, e); } }); },
  };
})();
