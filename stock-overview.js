/**
 * Stock page: the lower half of the Overview (window.KeynOverview).
 *
 *   Technicals, Analysts   a dial each
 *   Seasonals              this year's price path over earlier years': a slider for which ones, their average on top
 *   Money in and out       dollars bought and sold, estimated (money_flow.py): a ring for the latest day, week or month, a bar for each
 *   ETFs that hold it      the biggest holders, each with its place among the fund's holdings
 *
 * stock.js drives it: init(ctx) once, render() whenever a dataset lands, draw() after a resize. The last two
 * have their own data, asked for when the reader comes near them. A section with nothing to say stays hidden.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const K = window.KeynKit, { fin, NA, esc, money, spct, pct, dir } = K, rad = Math.PI / 180;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let cx = null, S = {};
  const f1 = v => v.toFixed(1);
  function put(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }
  const drawn = {};   // box id -> draw
  function chart(id, fn) { drawn[id] = fn; const b = $(id); if (b && b.offsetParent) fn(b); }

  // ── Dials ───────────────────────────────────────────────────────────────
  // Five stretches from Strong Sell to Strong Buy, the rating's own one lit, and a hand on it
  function dial(box, r, label) {
    const W = 300, H = 166, c = W / 2, cy = 150, R = 134, Z = cx.zones, span = 180 / Z.length, k = Math.max(0, Z.findIndex(z => z[0] === label)), CAP = 3.1;
    const at = (deg, d) => [c - Math.cos(deg * rad) * d, cy - Math.sin(deg * rad) * d], xy = q => `${f1(q[0])},${f1(q[1])}`;
    const [, lo, hi] = Z[k], u = Math.max(0, Math.min(1, (r - lo) / (hi - lo))), hand = (k + 0.12 + u * 0.76) * span;
    // the hand: one shape, a round foot running straight into a fine tip
    const L = 94, F = 8.5, P = 1.7, lean = Math.asin((F - P) / L) / rad, tip = at(hand, L), near = (o, deg, d) => [o[0] - Math.cos(deg * rad) * d, o[1] - Math.sin(deg * rad) * d], side = 90 - lean, o = [c, cy];
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}, ${r.toFixed(1)} on a scale from 1 to 5">
      ${Z.map((_, z) => `<path d="M${xy(at(z * span + (z ? CAP + 1 : 0), R))}A${R},${R} 0 0 1 ${xy(at((z + 1) * span - (z < Z.length - 1 ? CAP + 1 : 0), R))}" class="kdl${z === k ? ` on ${['worst', 'bad', 'ok', 'good', 'best'][k]}` : ''}"/>`).join('')}
      <path d="M${xy(near(o, hand - side, F))}L${xy(near(tip, hand - side, P))}A${P},${P} 0 0 1 ${xy(near(tip, hand + side, P))}L${xy(near(o, hand + side, F))}A${F},${F} 0 1 1 ${xy(near(o, hand - side, F))}Z" class="kdl-h"/></svg>`;
  }
  function face(id, r, label) {
    const el = $(id), d = el.querySelector('.kd-d'); put(el.querySelector('.kd-w'), esc(label));
    if (d._r !== label + r) { d._r = label + r; dial(d, r, label); }
  }
  function dials() {
    const t = S.ratings && S.ratings.technical, w = S.ratings && S.ratings.wall_street, has = (x, on) => { const i = x && fin(x.rating) && on && cx.zones.some(z => z[0] === x.label); return !!i; };
    const okT = has(t, true), okW = has(w, w && w.analysts > 0);
    show('ov-tech', okT); show('ov-ana', okW); show('ov-dials', okT || okW);
    if (okT) face('ov-tech', t.rating, t.label);
    if (okW) face('ov-ana', w.rating, w.label);
  }

  // ── Seasonals ───────────────────────────────────────────────────────────
  const START = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];   // the first of each month in a leap year
  // a colour of its own for each year back, so that switching years never repaints the others
  const HUES = ['#7a2fe6', '#36a3f5', '#98a2b3', '#ee46bc', '#0e9384', '#f79009', '#344054', '#84caff', '#a15c00', '#85c88a'];
  // Each year has its own colour; those further back than the colours go are grey
  const hue = y => HUES[lastYear - y] || '#c3c9d3', MANY = 10;
  let years = [], lastYear = 0, span2 = null, off = new Set(), avgOn = false;   // years to choose from, newest first; the two ends of the slider; years switched off; the average line
  let seasFrom = null;
  const inSpan = () => years.filter(y => y >= span2[0] && y <= span2[1]);
  function seasonals() {
    const p = window.KeynViews.prices(); if (!p || p === seasFrom) return; seasFrom = p;
    const by = {}, base = {}; let prev = null;
    p.forEach(([ms, c]) => {
      const d = new Date(ms), y = d.getFullYear();
      if (!by[y]) { by[y] = []; base[y] = prev || c; }   // measured from the last close of the year before, or from the first day of trading
      by[y][START[d.getMonth()] + d.getDate() - 1] = c; prev = c;
    });
    const firstYear = +Object.keys(by)[0], part = by[firstYear] && by[firstYear].findIndex(fin) > 20;   // prices that begin inside a year
    years = Object.keys(by).map(Number).filter(y => base[y] > 0).sort((a, b) => b - a); if (part && years.length > 3) years.pop(); lastYear = years[0];
    const on = years.length > 1 && window.KeynPages.seasonal(); show('ov-seas', on); if (!on) return;
    if (!span2) span2 = [years[Math.min(2, years.length - 1)], years[0]];
    const end = y => { let k = by[y].length - 1; while (k > 0 && !fin(by[y][k])) k--; return k; }, today = end(years[0]);
    // every day of the year; a day without trading keeps the close before it, days still to come stay empty
    const path = y => { const last = y === years[0] ? today : 365, fresh = y === firstYear; let v = fresh ? null : 0; return Array.from({ length: 366 }, (_, i) => { if (i > last) return null; if (fin(by[y][i])) v = by[y][i] / base[y] - 1; return v; }); };
    const all = {}, row = y => all[y] || (all[y] = { y, v: path(y), d: Array.from({ length: 366 }, (_, i) => fin(by[y][i]) ? by[y][i] / base[y] - 1 : null), look: y === years[0] ? 'main' : 'past', c: y === years[0] ? null : hue(y) });
    // the average of the finished years on show
    const mean = l => { const o = l.filter(r => r.y !== years[0] && fin(r.v[0])); return o.length > 1 ? { avg: o.length, v: Array.from({ length: 366 }, (_, i) => o.reduce((a, r) => a + r.v[i], 0) / o.length), look: 'avg' } : null; };
    const day = i => { let m = 11; while (START[m] > i) m--; return `${MONTHS[m]} ${i - START[m] + 1}`; };
    slider();
    chart('ov-seas-fig', b => {
      const l = inSpan(), lit = l.filter(y => !off.has(y)), rows = (lit.length ? lit : l).map(row), m = mean(rows), key = $('ov-seas-key'), chips = l.slice(0, MANY), can = l.filter(y => y !== years[0]).length > 1;
      const btn = $('ov-seas-avg'); btn.hidden = years.length < 3; btn.disabled = !can; btn.setAttribute('aria-pressed', avgOn && can);
      put(key, chips.map(y => `<button type="button" class="kse" data-y="${y}" style="--c:${hue(y)}"><span><i></i>${y}</span><b></b></button>`).join('') + (l.length > MANY ? `<span class="kse-m">and ${l.length - MANY} earlier</span>` : '') + (avgOn && can ? '<span class="kse avg"><span><i></i>Average</span><b></b></span>' : '') + '<span class="kf-w"></span>');
      key.querySelectorAll('button.kse').forEach(e => e.setAttribute('aria-pressed', !off.has(+e.dataset.y)));
      const when = key.querySelector('.kf-w'), tell = (e, v) => { e.textContent = fin(v) ? spct(v, 1) : NA; e.className = dir(v); }, avgB = key.querySelector('.avg b');
      const read = i => { chips.forEach(y => tell(key.querySelector(`[data-y="${y}"] b`), row(y).v[i == null ? (y === years[0] ? today : 365) : i])); if (avgB) tell(avgB, m ? m.v[i == null ? 365 : i] : null); };
      read(null);
      const series = avgOn && m ? [...rows, m] : rows;
      K.lines(b, { items: rows[0].v.map(() => ({ l: '' })), series, axis: v => pct(v), fmt: v => pct(v), steps: 5, ends: false, area: rows[0].y === years[0], H: b.clientWidth < 460 ? 260 : 340, marks: START.map((s, i) => [s, MONTHS[i]]), label: `Price since the start of the year, ${rows.map(r => r.y).reverse().join(', ')}${avgOn && m ? ', and their average' : ''}`,
        pick: i => { read(i); when.textContent = i == null ? '' : day(i); } });
      const svg = b.querySelector('svg'); if (rows.length > 5) svg.classList.add('thin'); if (avgOn && m) { const e = svg.querySelector('.kx-l.avg'); e.parentNode.insertBefore(e, svg.querySelector('.kx-dot')); }
      if (rows[0].y !== years[0]) { const d = b.querySelector('.kx-dot'); if (d) d.remove(); }
    });
  }
  // Two ends and the stretch between them, which moves as a whole. The ends are real sliders, so the keyboard works
  function slider() {
    const box = $('ov-seas-rg'), lo = years[years.length - 1], hi = years[0], n = hi - lo; box.hidden = years.length < 4; if (box.hidden) return;
    box.innerHTML = `<div class="krg-t"><i></i><input type="range" min="${lo}" max="${hi}" step="1" aria-label="First year"><input type="range" min="${lo}" max="${hi}" step="1" aria-label="Last year"></div><div class="krg-l">${Array.from({ length: n + 1 }, (_, k) => `<span style="--p:${k / n}" data-l="${lo + k}">${lo + k}</span>`).join('')}</div>`;
    const [a, z] = box.querySelectorAll('input'), fill = box.querySelector('i'), every = Math.max(1, Math.ceil(n / 5));
    const paint = () => {
      [a.value, z.value] = span2; fill.style.setProperty('--a', (span2[0] - lo) / n); fill.style.setProperty('--z', (span2[1] - lo) / n); a.style.zIndex = span2[0] === hi ? 3 : '';
      const near = Math.max(1, Math.ceil(n * 46 / (box.clientWidth || 900)));   // years whose names would touch
      box.querySelectorAll('[data-l]').forEach(e => { const y = +e.dataset.l, end = span2.includes(y); e.className = end ? 'on' : ''; e.hidden = end ? y === span2[0] && y !== span2[1] && span2[1] - y < near : (y - lo) % every !== 0 || span2.some(s => Math.abs(s - y) < near); });
    };
    let raf = 0;
    const set = (f, t) => { if (f === span2[0] && t === span2[1]) return; span2 = [f, t]; off.clear(); paint(); cancelAnimationFrame(raf); raf = requestAnimationFrame(() => drawn['ov-seas-fig']($('ov-seas-fig'))); };
    a.oninput = () => { set(Math.min(+a.value, span2[1]), span2[1]); paint(); }; z.oninput = () => { set(span2[0], Math.max(+z.value, span2[0])); paint(); };
    let from = null;
    fill.onpointerdown = e => { from = { x: e.clientX, s: span2.slice() }; fill.setPointerCapture(e.pointerId); e.preventDefault(); };
    fill.onpointermove = e => { if (!from) return; const w = from.s[1] - from.s[0], d = Math.round((e.clientX - from.x) / (box.querySelector('.krg-t').clientWidth / n)), f = Math.max(lo, Math.min(hi - w, from.s[0] + d)); set(f, f + w); };
    fill.onpointerup = fill.onpointercancel = () => { from = null; };
    paint(); box._paint = paint;
  }
  function yearKeys() {
    const again = () => { const b = $('ov-seas-fig'); if (drawn['ov-seas-fig']) drawn['ov-seas-fig'](b); };
    $('ov-seas').addEventListener('click', e => {
      if (e.target.closest('#ov-seas-avg')) { avgOn = !avgOn; return again(); }
      const y = e.target.closest('button[data-y]'); if (!y) return;
      const k = +y.dataset.y, on = inSpan().filter(x => !off.has(x)); if (off.has(k)) off.delete(k); else if (on.length > 1) off.add(k);
      again();
    });
    // pointing at a year that is on brings its line to the front
    const on = e => { const k = e.target.closest('.kse[aria-pressed="true"], .kse.avg'), svg = $('ov-seas-fig').querySelector('svg'); if (!svg) return; const l = inSpan().filter(y => !off.has(y)), i = !k ? -1 : k.dataset.y ? l.indexOf(+k.dataset.y) : l.length; svg.classList.toggle('one', i >= 0); svg.querySelectorAll('.kx-l').forEach(l => l.classList.toggle('it', +l.dataset.s === i)); };
    $('ov-seas-key').addEventListener('pointerover', on); $('ov-seas-key').addEventListener('pointerleave', on);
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
    [dials, seasonals, moneyFlow, holders].forEach(f => { try { f(); } catch (e) { console.error('[stock-overview]', f.name, e); } });
    if (near) ask();
  }
  window.KeynOverview = {
    init(c) {
      cx = c; const mark = $('ov-mark'); yearKeys();
      $('ov-flow-sw').addEventListener('click', e => { const b = e.target.closest('[data-span]'); if (!b) return; span = b.dataset.span; moneyFlow(); if (e.detail === 0) $('ov-flow-sw').querySelector('.on').focus(); });
      if (!('IntersectionObserver' in window)) { near = true; return; }
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { near = true; io.disconnect(); ask(); } }, { rootMargin: '900px 0px' });
      io.observe(mark);
    },
    render,
    draw() { Object.entries(drawn).forEach(([id, fn]) => { const b = $(id); if (b && b.offsetParent) try { fn(b); } catch (e) { console.error('[stock-overview]', id, e); } }); },
  };
})();
