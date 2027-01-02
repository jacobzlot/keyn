/**
 * Stock page: the lower half of the Overview (window.KeynOverview).
 *
 *   Bulls say, Bears say   the arguments being made for and against a company, with their sources
 *   Technicals, Analysts, Fair value   a dial each; for a fund Technicals, Fee and Risk
 *   Year by year           what the price did each year, for coins, currencies and indexes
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
    face('ov-tech', a != null && !(S.stock || S.coin || {}).steady, a, t && t.label); face('ov-ana', b != null, b, w && w.label); face('ov-val', !!v, v && v.at, v && v.word);
    const own = S.coin ? KeynCoin.dials(S.coin) : window.KeynFund ? KeynFund.dials(S.fund) : {}, one = (id, d) => face(id, !!d, d && d.at, d && d.word); one('ov-fee', own.fee); one('ov-use', own.use); one('ov-swing', own.swing);
    const n = [a, b, v, own.fee, own.use, own.swing].filter(x => x != null).length; show('ov-dials', n > 0); $('ov-dials').classList.toggle('n3', n === 3); $('ov-dials').classList.toggle('n1', n === 1);
  }

  // ── Bulls say, Bears say: the arguments being made for and against the company, each with where it comes from ──
  let cases = null, askedCases = false, casesOn = false;
  function sides() {
    if (!askedCases && S.stock && !S.stock.is_etf && !cx.isOther) { askedCases = true; cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/cases`).then(j => { cases = j; sides(); }, () => {}); }
    const on = cases && cases.bulls && cases.bulls.length && cases.bears.length; show('ov-cases', !!on); if (!on || casesOn) return; casesOn = true;
    [['ov-bulls', 'Bulls', 'bull', cases.bulls], ['ov-bears', 'Bears', 'bear', cases.bears]].forEach(([id, who, animal, l]) => {
      const el = $(id); el.innerHTML = `<h2 class="sk-sec-title"><em>${who}</em> say</h2><div class="ss-art"></div><ul>`
        + l.map((p, i) => `<li><button type="button" aria-expanded="${!i}">${esc(p.lead)}</button><div class="ss-t"><div><p>${esc(p.text)}</p><a href="${esc(p.url)}" target="_blank" rel="noopener nofollow">${esc(p.src)}<span>${esc(p.day)}</span></a></div></div></li>`).join('') + '</ul>';
      const art = el.querySelector('.ss-art'); KeynSides.art(art, animal); ['pointerenter', 'focusin'].forEach(e => el.addEventListener(e, () => KeynSides.act(art)));
      // One point open at a time on each side, so the two halves stay about as tall
      el.addEventListener('click', e => { const b = e.target.closest('button'), open = b && b.getAttribute('aria-expanded') !== 'true'; if (b) el.querySelectorAll('button').forEach(x => x.setAttribute('aria-expanded', x === b && open)); });
    });
  }

  // ── Currencies and indexes: each year's change ───────────────────
  function years() {
    const p = cx.isOther && !cx.isCoin && window.KeynViews.prices(); if (!p || p.length < 251) return show('ov-yr', false);
    const end = {}, many = 15; p.forEach(([ms, c]) => { end[new Date(ms).getFullYear()] = c; });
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
    if (window.KeynFund && KeynFund.flowsOn(S.fund)) return fundFlow(S.fund.flows.slice(-12));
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

  // A fund reports what investors put in and took out of it each month: the ring has all of them until a bar is pointed at
  function fundFlow(l) {
    const mon = m => cx.date(m + '-15', { month: 'long', year: 'numeric' }), all = l.reduce((a, x) => ({ in: a.in + x[1], out: a.out + x[2] }), { in: 0, out: 0 }), name = `${l.length} months to ${cx.date(l[l.length - 1][0] + '-15', { month: 'short', year: 'numeric' })}`;
    show('ov-flow-sec', all.in + all.out > 0); put($('ov-flow-sw'), ''); $('ov-flow-t').dataset.tip = 'What investors put into the fund and took out, from its reports to the SEC. They come out about two months after the fact.';
    chart('ov-flow-now', b => ring(b, all, name));
    chart('ov-flow-fig', b => K.cols(b, { items: l.map(x => ({ l: cx.date(x[0] + '-15', { month: 'short' }) })), series: [{ v: l.map(x => x[1] - x[2]), look: 'move' }], axis: v => money(v), H: 262, label: 'Money in minus money out by month', pick: i => ring($('ov-flow-now'), i == null ? all : { in: l[i][1], out: l[i][2] }, i == null ? name : mon(l[i][0])) }));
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
    [sides, dials, years, moneyFlow, holders].forEach(f => { try { f(); } catch (e) { console.error('[stock-overview]', f.name, e); } });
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
