/**
 * Stock page: the lower half of the Overview (window.KeynOverview).
 *
 *   Technicals, Analysts   a dial each: the rating, and what it is made of
 *   Seasonals              this year's price path over the last two years'
 *   Money in and out       dollars bought and sold per day, estimated (money_flow.py)
 *   ETFs that hold it      the biggest holders, and the funds it weighs most in
 *
 * stock.js drives it: init(ctx) once, render() whenever a dataset lands, draw() after a resize. The last two
 * have their own data, asked for when the reader comes near them. A section with nothing to say stays hidden.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const K = window.KeynKit, { fin, NA, esc, money, spct, pct, dir } = K;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let cx = null, S = {};
  const f1 = v => v.toFixed(1);
  function put(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }
  const drawn = {};   // box id -> draw
  function chart(id, fn) { drawn[id] = fn; const b = $(id); if (b && b.offsetParent) fn(b); }

  // ── Dials ───────────────────────────────────────────────────────────────
  const TONE = { 'Strong Sell': 'bad', Sell: 'bad', Hold: 'ok', Buy: 'good', 'Strong Buy': 'good' };
  // A half ring of fine marks, one stretch per verdict. The verdict's own stretch is lit and the hand rests on the rating.
  function dial(box, r, label) {
    const W = 232, H = 132, cx0 = W / 2, cy = 118, N = 11, Z = cx.zones, k = Math.max(0, Z.findIndex(z => z[0] === label)), t = TONE[label];
    const at = (deg, rad) => [cx0 - Math.cos(deg * Math.PI / 180) * rad, cy - Math.sin(deg * Math.PI / 180) * rad];
    const span = 180 / Z.length, gap = 3.2, inner = (span - gap) / (N - 1);
    const deg = z => u => z * span + gap / 2 + u * (span - gap);
    const mark = (d, a, b, c) => { const p = at(d, a), q = at(d, b); return `<line x1="${f1(p[0])}" y1="${f1(p[1])}" x2="${f1(q[0])}" y2="${f1(q[1])}" class="${c}"/>`; };
    const [, lo, hi] = Z[k], u = Math.max(0, Math.min(1, (r - lo) / (hi - lo))), hand = deg(k)(u), tip = at(hand, 72), l = at(hand - 90, 3.4), m = at(hand + 90, 3.4);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}, ${r.toFixed(1)} on a scale from 1 to 5">
      ${Z.map((_, z) => Array.from({ length: N }, (_, i) => mark(z * span + gap / 2 + i * inner, z === k ? 86 : 91, z === k ? 112 : 107, 'kdl' + (z === k ? ' ' + t : ''))).join('')).join('')}
      <path d="M${f1(l[0])},${f1(l[1])}L${f1(tip[0])},${f1(tip[1])}L${f1(m[0])},${f1(m[1])}Z" class="kdl-h"/><circle cx="${cx0}" cy="${cy}" r="7" class="kdl-c"/></svg>`;
  }
  const line = (name, tip, w, t, v) => `<li><span class="kd-n">${tip ? `<span class="sk-dotted"${cx.tipAttr(tip)}>${esc(name)}</span>` : esc(name)}</span><span class="kd-b"><i class="${t}" style="width:${Math.max(w > 0 ? 2 : 0, w * 100).toFixed(1)}%"></i></span><b>${v}</b></li>`;
  function face(id, r, label, rows, foot) {
    const el = $(id);
    put(el.querySelector('.kd-w'), `<b class="kv-word ${TONE[label]}">${esc(label)}</b>`);
    put(el.querySelector('.kd-l'), rows.join('') + (foot || ''));
    const d = el.querySelector('.kd-d'); if (d._r !== label + r) { d._r = label + r; dial(d, r, label); }
  }
  function dials() {
    const t = S.ratings && S.ratings.technical, w = S.ratings && S.ratings.wall_street, c = (S.stock && S.stock.analysts && S.stock.analysts.consensus) || {};
    const okT = !!(t && fin(t.rating) && TONE[t.label]), okW = !!(w && fin(w.rating) && TONE[w.label] && w.analysts > 0);
    show('ov-tech', okT); show('ov-ana', okW); show('ov-dials', okT || okW);
    if (okT) face('ov-tech', t.rating, t.label, Object.entries(cx.techParts).filter(([k]) => fin(t.parts && t.parts[k])).map(([k, [name, text, tip]]) => {
      const p = t.parts[k], v = text(t.raw || {});
      return line(name, `${tip}${v ? ` Now: ${v}.` : ''}`, p, p >= 0.6 ? 'good' : p < 0.4 ? 'bad' : 'ok', ''); }));
    if (okW) {
      const n = [(c.strong_buy || 0) + (c.buy || 0), c.hold || 0, (c.sell || 0) + (c.strong_sell || 0)], all = n[0] + n[1] + n[2], now = (S.live && S.live.price) || c.price, up = c.target_mean > 0 && now > 0 ? c.target_mean / now - 1 : null;
      face('ov-ana', w.rating, w.label, all ? [line('Buy', '', n[0] / all, 'good', n[0]), line('Hold', '', n[1] / all, 'ok', n[1]), line('Sell', '', n[2] / all, 'bad', n[2])] : [],
        up == null ? '' : `<li class="kd-t"><span class="kd-n">Price target</span><b>${cx.money(c.target_mean)} <em class="${dir(up)}">${spct(up)}</em></b></li>`);
    }
  }

  // ── Seasonals ───────────────────────────────────────────────────────────
  const START = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];   // the first of each month in a leap year
  let seasFrom = null;
  function seasonals() {
    const p = window.KeynViews.prices(); if (!p || p === seasFrom) return; seasFrom = p;
    const by = {}, base = {}; let prev = null;
    p.forEach(([ms, c]) => {
      const d = new Date(ms), y = d.getFullYear();
      if (!by[y]) { by[y] = []; base[y] = prev || c; }   // measured from the last close of the year before, or from the first day of trading
      by[y][START[d.getMonth()] + d.getDate() - 1] = c; prev = c;
    });
    const years = Object.keys(by).map(Number).filter(y => base[y] > 0).sort((a, b) => b - a).slice(0, 3);
    show('ov-seas', years.length > 1); if (years.length < 2) return;
    const looks = [['main', 'v'], ['thin', 'vl'], ['past', 'g2']], end = y => { let k = by[y].length - 1; while (k > 0 && !fin(by[y][k])) k--; return k; };
    // every day of the year; a day without trading keeps the close before it, days still to come stay empty
    const path = y => { const last = y === years[0] ? end(y) : 365, fresh = y === +Object.keys(by)[0]; let v = fresh ? null : 0; return Array.from({ length: 366 }, (_, i) => { if (i > last) return null; if (fin(by[y][i])) v = by[y][i] / base[y] - 1; return v; }); };
    const rows = years.map((y, k) => ({ y, v: path(y), d: Array.from({ length: 366 }, (_, i) => fin(by[y][i]) ? by[y][i] / base[y] - 1 : null), look: looks[k][0], sw: looks[k][1] })), today = end(years[0]);
    const day = i => { let m = 11; while (START[m] > i) m--; return `${MONTHS[m]} ${i - START[m] + 1}`; };
    chart('ov-seas-fig', b => K.figure(b, { title: '',
      read: i => rows.map(r => { const v = r.v[i == null ? (r.y === years[0] ? today : 365) : i]; return { k: String(r.y), sw: r.sw, v: fin(v) ? spct(v, 1) : NA, c: dir(v) }; }), when: i => i == null ? '' : day(i),
      draw: (box, pick) => K.lines(box, { items: rows[0].v.map(() => ({ l: '' })), series: rows, axis: v => pct(v), fmt: v => pct(v), ends: false, H: box.clientWidth < 460 ? 250 : 310, marks: START.map((s, m) => [s, MONTHS[m]]), label: `Price since the start of the year, ${years.slice().reverse().join(', ')}`, pick }) }));
  }

  // ── Money in and out ────────────────────────────────────────────────────
  let flow = null;
  function moneyFlow() {
    const d = flow || []; show('ov-flow-sec', d.length > 4); if (d.length < 5) return;
    const last = d.length - 1, sum = n => d.slice(-n).reduce((a, x) => ({ in: a.in + x.in, out: a.out + x.out }), { in: 0, out: 0 });
    const ny = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), name = (x, o = { weekday: 'short', month: 'short', day: 'numeric' }) => x.d === ny ? 'Today' : cx.date(x.d, o);
    const net = x => `<b class="${dir((x.in - x.out) / (x.in + x.out))}">${x.in >= x.out ? '+' : ''}${money(x.in - x.out)}</b>`;
    const row = (l, x) => { const w = x.in / (x.in + x.out) * 100; return `<div class="kmf-h"><span>${esc(l)}</span>${net(x)}</div><div class="kmf-b" role="img" aria-label="${Math.round(w)}% in"><i style="width:${w.toFixed(1)}%"></i></div><div class="kmf-f"><span>In ${money(x.in)}</span><span>Out ${money(x.out)}</span></div>`; };
    put($('ov-flow-now'), [[name(d[last]), sum(1)], ['Past week', sum(5)], ['Past month', sum(d.length)]].map(([l, x]) => `<div class="kmf">${row(l, x)}</div>`).join(''));
    // pointing at a day puts it in the first row
    chart('ov-flow-fig', b => K.cols(b, { items: d.map(x => ({ l: cx.date(x.d, { month: 'short', day: 'numeric' }) })), series: [{ v: d.map(x => x.in - x.out), look: 'soft' }], axis: v => money(v), H: 262, label: 'Money in minus money out by day, over the past month',
      pick: i => { const x = d[i == null ? last : i]; put($('ov-flow-now').firstElementChild, row(name(x), x)); } }));
  }

  // ── ETFs that hold it ───────────────────────────────────────────────────
  let etfs = null;
  function holders() {
    const e = etfs || {}, most = (e.most || []).slice(0, 5), by = (e.heaviest || []).slice(0, 5);
    show('ov-etfs', most.length > 2); if (most.length < 3) return;
    const w = v => pct(v, v < 0.01 ? 2 : v < 0.1 ? 1 : 0);
    const list = (title, tip, rows, v, max, text) => `<div><h3 class="kf-t"><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h3><ol class="kef">${rows.map(r =>
      `<li><a href="stock.html?s=${encodeURIComponent(r.symbol)}"><span class="kef-n"><b>${esc(r.symbol)}</b><em>${esc(r.name)}</em></span><span class="kef-b"><i style="width:${Math.max(1.5, v(r) / max * 100).toFixed(1)}%"></i></span><span class="kef-v">${text(r)}</span></a></li>`).join('')}</ol></div>`;
    put($('ov-etfs-n'), `Held by ${e.n.toLocaleString('en-US')} ETFs`);
    put($('ov-etfs-body'), list('Own the most of it', 'What each fund’s shares are worth. From the funds’ latest reports to the SEC, brought to today’s price.', most, r => r.value, most[0].value, r => money(r.value))
      + list('Bet the most on it', 'How much of the fund’s money is in this stock. From the funds’ latest reports to the SEC, brought to today’s prices. Funds that trade options or multiply daily moves are left out.', by, r => r.weight, by[0].weight, r => w(r.weight)));
  }

  // ── Driver ──────────────────────────────────────────────────────────────
  let asked = false;
  const get = (what, then) => cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/${what}`).then(then).catch(() => {});
  function ask() {   // coins and indexes have neither
    if (asked || !S.stock || cx.isOther) return; asked = true;
    get('flow', j => { flow = j.days; moneyFlow(); });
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
      cx = c; const mark = $('ov-mark');
      if (!('IntersectionObserver' in window)) { near = true; return; }
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { near = true; io.disconnect(); ask(); } }, { rootMargin: '900px 0px' });
      io.observe(mark);
    },
    render,
    draw() { Object.entries(drawn).forEach(([id, fn]) => { const b = $(id); if (b && b.offsetParent) try { fn(b); } catch (e) { console.error('[stock-overview]', id, e); } }); },
  };
})();
