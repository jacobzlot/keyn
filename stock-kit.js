/**
 * Stock page drawing kit (window.KeynKit): the few pieces every page is built from.
 *
 * One look, taken from the life-cycle chart on Business > Phase: soft filled shapes with a firm line on top,
 * grey for context, violet for this company, hairlines instead of boxes. Green, amber and red only ever
 * mean good, fair and poor. A page shows one picture and the answers; the figures behind an answer open when it is pointed at.
 *
 *   figure(host, {...})   a titled chart whose headline numbers follow the pointer
 *   cols, lines           bars and lines over periods
 *   dots                  expected (ring) against reported (dot) per period
 *   cards, race, place    a row of companies or funds, and the picture each one carries
 *   stream, income        where money comes from, and what is left of it
 *   hill                  how a whole industry is spread out, with this company marked on it
 *   meter, rail           a verdict on a short scale; a rank from worst to best
 *   checks                a row of questions answered on such a scale, their figures behind each
 *   dial                  one answer on a half circle, worst to best
 *   card(...)             the explanation card for anything with data-m="metric"
 * Charts are SVG at the box's own pixel width, so text is never scaled.
 */
(function () {
  'use strict';
  const fin = v => v != null && isFinite(v);
  const NA = '–';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const f1 = v => v.toFixed(1);

  // ── Numbers ─────────────────────────────────────────────────────────────
  const SIGN = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩' };
  // Analysts' figures per share come in dollars for most foreign companies but in the home currency for some, and the
  // data doesn't say which. The forward P/E does: its earnings are always in dollars, so the gap between the two is
  // either nothing or an exchange rate. The rates only have to be close enough to tell those apart.
  const RATE = { EUR: 0.87, GBP: 0.76, CHF: 0.82, CAD: 1.38, AUD: 1.5, CNY: 7, JPY: 150, TWD: 31, KRW: 1400, HKD: 7.8, INR: 88, DKK: 6.5, SEK: 9.6, NOK: 10.2, BRL: 5.5, MXN: 18.5, ZAR: 17.5, ILS: 3.4, SGD: 1.3, IDR: 16500, TRY: 42, PLN: 3.7, CLP: 950, COP: 4000, ARS: 1450, PHP: 58, THB: 33, MYR: 4.2, VND: 26000 };
  function epsCur(stock) {
    const q = (stock && stock.quote) || {}, cur = q.fin_currency || 'USD', y = (((stock && stock.analysts) || {}).estimates || []).find(e => e.period === '+1y');
    if (cur === 'USD' || !y || !(y.eps_avg > 0) || !(q.eps_fwd > 0)) return 'USD';
    const r = y.eps_avg / q.eps_fwd;
    return Math.abs(r - 1) > 0.03 && Math.abs(Math.log(r / (RATE[cur] || r))) < Math.abs(Math.log(r)) ? cur : 'USD';
  }
  const perShare = (v, cur = 'USD') => !fin(v) ? NA : (v < 0 ? '−' : '') + (SIGN[cur] || '') + Math.abs(v).toFixed(2) + (SIGN[cur] ? '' : ' ' + cur);
  const minus = s => s.replace('-', '−');
  function short(v) {   // 81.6B, 3.24T, 420M
    const a = Math.abs(v), [n, u] = a >= 1e12 ? [a / 1e12, 'T'] : a >= 1e9 ? [a / 1e9, 'B'] : a >= 1e6 ? [a / 1e6, 'M'] : a >= 1e4 ? [a / 1e3, 'K'] : [a, ''];
    return (v < 0 ? '−' : '') + (n >= 100 || (!u && n >= 10) ? Math.round(n).toLocaleString('en-US') : +n.toFixed(n >= 10 ? 1 : 2)) + u;
  }
  function money(v, cur = 'USD') {
    if (!fin(v)) return NA;
    const s = short(Math.abs(v)), g = SIGN[cur];
    return (v < 0 ? '−' : '') + (g ? g + s : `${s} ${cur}`);
  }
  const pct = (v, dp = 0) => { if (!fin(v)) return NA; const t = Math.abs(v * 100).toFixed(dp); return (v < 0 && +t ? '−' : '') + (+t >= 1000 ? (+t).toLocaleString('en-US') : t) + '%'; };
  const spct = (v, dp = 0) => { if (!fin(v)) return NA; const t = Math.abs(v * 100).toFixed(dp); return (+t === 0 ? '' : v > 0 ? '+' : '−') + (+t >= 1000 ? (+t).toLocaleString('en-US') : t) + '%'; };
  const mult = v => !fin(v) ? NA : (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : minus(v.toFixed(1))) + '×';
  // a metric's value in its own unit (formats of industry_compare.py)
  function val(v, fmt, cur) {
    if (!fin(v)) return NA;
    if (fmt === 'usd') return money(v, cur);
    if (fmt === 'x') return mult(v);
    if (fmt === 'pct') return pct(v, Math.abs(v) < 0.1 ? 1 : 0);
    if (fmt === 'int') return String(Math.round(v));
    if (fmt === 'days') return `${Math.round(v)} days`.replace('-', '−');
    if (fmt === 'count') return Math.round(v).toLocaleString('en-US');
    return minus(Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(2));
  }
  const dir = v => !fin(v) || Math.abs(v) < 5e-4 ? '' : v > 0 ? 'up' : 'dn';
  // rank 0-100 -> verdict colour; metrics with no better side are never judged
  const tone = m => !m || m.better == null || m.rank == null ? 'na' : m.rank >= 67 ? 'good' : m.rank >= 34 ? 'ok' : 'bad';
  const TONE_WORD = { good: 'Better than most', ok: 'Around the middle', bad: 'Worse than most', na: '' };

  // ── Shapes ──────────────────────────────────────────────────────────────
  function ticks(lo, hi, n) {
    const raw = (hi - lo) / n || 1, mag = Math.pow(10, Math.floor(Math.log10(raw))), st = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw * 0.999);
    const out = []; for (let v = Math.ceil(lo / st - 1e-9) * st; v <= hi + st * 1e-6; v += st) out.push(Math.abs(v) < st * 1e-6 ? 0 : v);
    return out;
  }
  // A smooth line through the points that never swings past them
  function curve(p) {
    const n = p.length; if (!n) return '';
    if (n < 3) return p.map(([x, y], i) => `${i ? 'L' : 'M'}${f1(x)},${f1(y)}`).join('');
    const d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1));
    for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i]));
    let s = `M${f1(p[0][0])},${f1(p[0][1])}`;
    for (let i = 0; i < n - 1; i++) { const h = (p[i + 1][0] - p[i][0]) / 3; s += `C${f1(p[i][0] + h)},${f1(p[i][1] + m[i] * h)} ${f1(p[i + 1][0] - h)},${f1(p[i + 1][1] - m[i + 1] * h)} ${f1(p[i + 1][0])},${f1(p[i + 1][1])}`; }
    return s;
  }
  let uid = 0;
  const grad = (id, cls, down = true) => `<linearGradient id="${id}" class="${cls}" x1="0" y1="${down ? 0 : 1}" x2="0" y2="${down ? 1 : 0}"><stop offset="0"/><stop offset="1"/></linearGradient>`;
  // looks: soft (faded body, firm edge), move (the same, green above the line), solid, est (faded, dashed edge)
  // Rounded at the far end, in proportion to its width; flat: only slightly (the lower parts of a stack)
  function column(x, w, y0, y1, look, ids, neg, flat, fill) {
    const h = Math.abs(y1 - y0), soft = look === 'soft' || look === 'est' || look === 'move', c = `kx-${look}${neg ? ' neg' : ''}`;
    const edge = `kx-edge${neg ? ' neg' : look === 'move' ? ' pos' : ''}${look === 'est' ? ' est' : ''}`;
    if (h < 1) return soft ? `<path class="${edge}" d="M${f1(x)},${f1(y1)}H${f1(x + w)}"/>` : `<rect x="${f1(x)}" y="${f1(y0 - 1)}" width="${f1(w)}" height="1.5" class="${c}"/>`;
    const r = Math.min(flat ? 2 : Math.max(3, Math.min(12, w * 0.3)), w / 2, h), d = y1 <= y0 ? r : -r;
    // the far end, from side to side; k: how far inside the bar it runs
    const end = (k, o = y1 <= y0 ? k : -k) => `${f1(x + k)},${f1(y1 + d)}Q${f1(x + k)},${f1(y1 + o)} ${f1(x + r)},${f1(y1 + o)}H${f1(x + w - r)}Q${f1(x + w - k)},${f1(y1 + o)} ${f1(x + w - k)},${f1(y1 + d)}`;
    const body = `M${f1(x)},${f1(y0)}L${end(0)}V${f1(y0)}Z`;
    return soft ? `<path class="kx-fill" d="${body}" fill="url(#${ids[neg ? 1 : look === 'move' ? 2 : 0]})"/><path class="${edge}" d="M${end(1.25)}"/>` : `<path class="${c}" d="${body}"${fill ? ` style="fill:${fill}"` : ''}/>`;
  }

  // Which column the pointer is on; fingers can drag across. Leaving goes back to the latest.
  function track(svg, n, at, pick) {
    let cur = null;
    const go = i => { if (i !== cur) { cur = i; pick(i); } };
    const mv = e => { const i = at(e.clientX - svg.getBoundingClientRect().left); go(i >= 0 && i < n ? i : null); };
    svg.onpointermove = mv; svg.onpointerdown = mv; svg.onpointerleave = () => go(null); svg.onpointercancel = () => go(null);
  }

  // ── Bars over periods ───────────────────────────────────────────────────
  // items: [{ l: axis label, est }]; series: [{ v: [...], look }]
  // mode: nest (drawn inside one another), stack, side (next to each other), split (one series up from the line, one down)
  // mark: a value for each column, drawn as a line across it
  function cols(box, { items, series, mode = 'nest', axis, top, H = 260, label, pick, floor, mark }) {
    const W = Math.round(box.clientWidth), n = items.length;
    if (W < 80 || !n) return;
    const small = W < 460, T = top ? 26 : 12, id = 'k' + (++uid);
    const sum = i => mode === 'stack' ? series.reduce((a, s) => a + (s.v[i] || 0), 0) : Math.max(0, ...series.map(s => s.v[i] || 0));
    const vals = items.flatMap((_, i) => mode === 'stack' ? [sum(i)] : series.map(s => s.v[i])).concat(mark || []).filter(fin);
    let hi = Math.max(0, ...vals), lo = Math.min(0, floor || 0, ...vals);
    if (hi === lo) hi = 1;
    const tk = axis ? ticks(lo, hi, 3) : [0], low = lo < 0;
    if (axis && tk.length) hi = Math.max(hi, tk[tk.length - 1]);
    const R = axis ? Math.max(small ? 42 : 52, 16 + 7.2 * Math.max(...tk.map(v => axis(v).length))) : 0;   // room for the longest number on the scale
    const B = H - 28 - (low && top ? 18 : 0), Y = v => T + (hi - v) / (hi - lo) * (B - T), step = (W - R) / n, k = mode === 'side' ? series.length : 1;
    const bw = Math.max(4, Math.min(mode === 'side' ? 30 : 64, step * (mode === 'side' ? 0.62 / k : 0.6))), longest = Math.max(...items.map(x => String(x.l).length)), every = Math.ceil(Math.max(small ? 38 : 46, longest * 6.4 + 8) / step);
    let g = '';
    items.forEach((it, i) => {
      const cx = step * (i + 0.5);
      let a = 0, s = '';
      series.forEach((r, j) => {
        const v = r.v[i]; if (!fin(v) || (mode === 'split' && !v)) return;
        const look = it.est && r.look === 'soft' ? 'est' : r.look;
        if (mode === 'stack') { if (!v) return; const y0 = Y(a) - (a ? 2 : 0); a += v; s += column(cx - bw / 2, bw, y0, Math.min(Y(a), y0 - 0.5), look, [id + 'a', id + 'b'], v < 0, series.slice(j + 1).some(q => q.v[i]), r.fill); }
        else if (mode === 'side') s += column(cx - (bw * k + 3 * (k - 1)) / 2 + j * (bw + 3), bw, Y(0), Y(v), look, [id + 'a', id + 'b'], v < 0 && r.look !== 'grey' && !r.plain);
        else { const w = r.look === 'soft' || mode === 'split' ? bw : bw * (series.length > 1 ? 0.56 : 1); s += column(cx - w / 2, w, Y(0), Y(v), look, [id + 'a', id + 'b', id + 'c'], v < 0); }
      });
      if (mark && fin(mark[i])) s += `<path class="kx-mark" d="M${f1(cx - bw / 2 - 5)},${f1(Y(mark[i]))}H${f1(cx + bw / 2 + 5)}"/>`;
      const t = top && step >= (small ? 34 : 40) ? top(i) : '';
      if (t) {   // side by side, the label belongs to the first bar: this company
        const own = mode === 'side', m = own ? series[0].v[i] || 0 : sum(i), least = own ? m : Math.min(...series.map(r => r.v[i] || 0)), dn = m <= 0 && least < 0;
        s += `<text x="${f1(own ? cx - (bw * k + 3 * (k - 1)) / 2 + bw / 2 : cx)}" y="${f1(dn ? Y(least) + 17 : Y(m) - 9)}" class="kx-top">${t}</text>`;
      }
      g += `<g class="kx-col${it.est ? ' est' : ''}" data-i="${i}">${s}</g>`;
      if ((n - 1 - i) % every === 0) g += `<text x="${f1(cx)}" y="${H - 7}" class="kx-x" data-x="${i}">${esc(it.l)}</text>`;
    });
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><defs>${grad(id + 'a', 'kg-v')}${grad(id + 'b', 'kg-r', false)}${series.some(s => s.look === 'move') ? grad(id + 'c', 'kg-up') : ''}</defs>
      ${tk.map(v => `<line x1="0" x2="${W - R}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" class="kx-g${v === 0 ? ' z' : ''}"/>${axis ? `<text x="${W - R + 10}" y="${f1(Y(v) + 4)}" class="kx-y">${axis(v)}</text>` : ''}`).join('')}${g}</svg>`;
    hover(box, n, x => Math.floor(x / step), pick);
  }
  // ── Expected against reported ───────────────────────────────────────────
  // items: [{ l, e: expected, a: reported }]; a ring is what was expected, a dot what came: green at or above it, red below,
  // violet when nothing was expected. A ring in violet is still to come.
  function dots(box, { items, axis, H = 260, label, pick }) {
    const W = Math.round(box.clientWidth), n = items.length; if (W < 80 || !n) return;
    const small = W < 460, vals = items.flatMap(r => [r.e, r.a]).filter(fin); if (!vals.length) return;
    let hi = Math.max(0, ...vals), lo = Math.min(0, ...vals); if (hi === lo) hi = 1;
    const tk = ticks(lo, hi, 3), T = 34, B = H - 28 - (lo < 0 ? 14 : 0), R = Math.max(small ? 42 : 52, 16 + 7.2 * Math.max(...tk.map(v => axis(v).length))), step = (W - R) / n, Y = v => T + (hi - v) / (hi - lo) * (B - T);
    const every = Math.ceil(Math.max(small ? 38 : 46, Math.max(...items.map(x => String(x.l).length)) * 6.4 + 8) / step);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
      ${tk.map(v => `<line x1="0" x2="${W - R}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" class="kx-g${v === 0 ? ' z' : ''}"/><text x="${W - R + 10}" y="${f1(Y(v) + 4)}" class="kx-y">${axis(v)}</text>`).join('')}
      ${items.map((r, i) => { const x = f1(step * (i + 0.5)), next = !fin(r.a), at = Math.min(...[r.e, r.a].filter(fin).map(Y)); if (!isFinite(at)) return '';
        return `<g class="kx-col" data-i="${i}">${fin(r.e) ? `<circle cx="${x}" cy="${f1(Y(r.e))}" r="9" class="kx-ring${next ? ' next' : ''}"/>` : ''}${next ? '' : `<circle cx="${x}" cy="${f1(Y(r.a))}" r="7" class="kx-pt ${r.filed ? 'filed' : !fin(r.e) ? '' : r.a >= r.e ? 'good' : 'bad'}"/>`}<text x="${x}" y="${f1(at - 16)}" class="kx-top${next ? ' next' : ''}">${step < 44 ? '' : axis(next ? r.e : r.a)}</text></g>`
          + ((n - 1 - i) % every ? '' : `<text x="${small ? Math.max(20, x) : x}" y="${H - 7}" class="kx-x" data-x="${i}">${esc(W < 460 ? r.l.replace(' 20', ' ’') : r.l)}</text>`); }).join('')}</svg>`;
    hover(box, n, x => Math.floor(x / step), pick);
  }
  function hover(box, n, at, pick) {
    const svg = box.querySelector('svg');
    track(svg, n, at, i => {
      svg.classList.toggle('on', i != null);
      svg.querySelectorAll('[data-i],[data-x]').forEach(e => e.classList.toggle('cur', i != null && (e.dataset.i === String(i) || e.dataset.x === String(i))));
      if (pick) pick(i);
    });
  }

  // Labels of height h, wanted at these heights (from the top down), moved as little as it takes for none to touch
  function apart(want, h, top, bottom) {
    const g = [];   // runs of touching labels, each centred on where its labels want to be
    want.forEach(y => {
      g.push({ n: 1, y });
      for (let b = g[g.length - 1], a = g[g.length - 2]; a && b.y - a.y < (a.n + b.n) * h / 2; b = a, a = g[g.length - 2]) { g.pop(); a.y = (a.y * a.n + b.y * b.n) / (a.n + b.n); a.n += b.n; }
    });
    const out = g.flatMap(r => Array.from({ length: r.n }, (_, i) => r.y + (i - (r.n - 1) / 2) * h));
    for (let i = 0, y = top + h / 2; i < out.length; i++, y += h) y = out[i] = Math.max(out[i], y);
    for (let i = out.length - 1, y = bottom - h / 2; i >= 0; i--, y -= h) y = out[i] = Math.min(out[i], y);
    return out;
  }
  // White on a colour, or dark where white would be hard to read
  const inkOn = c => { const l = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 1.05 / (0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] + 0.05) >= 3 ? '#fff' : '#101828'; };

  // ── Lines over periods ──────────────────────────────────────────────────
  // series: [{ name, v: [...], look: main | grey | thin | past, c: a colour of its own, d: the points to draw when v also fills gaps }]; marks: [[item, label]] instead of a label every so many items; gap: shade between the first two; ends: name the lines at their end
  // tags: a filled label on the axis for each named series, at its latest value and, while pointing, at that day's; written with this format. when: names the item pointed at, under the line
  function lines(box, { items, series, axis, fmt, H = 280, label, pick, gap, ends = true, zero = true, area = true, lo: loFix, hi: hiFix, marks, steps = 3, tags, when }) {
    const W = Math.round(box.clientWidth), n = items.length;
    if (W < 80 || n < 2) return;
    const small = W < 460, tg = tags ? series.map((s, k) => ({ s, k })).filter(t => t.s.name && t.s.v.some(fin)) : [], tagV = Math.max(0, ...tg.flatMap(({ s }) => { const v = s.v.filter(fin); return [tags(Math.min(...v)).length, tags(Math.max(...v)).length]; })) * (small ? 6.8 : 7.6) + (small ? 10 : 16), tagK = small ? 38 : 47;
    const endW = tg.length ? tagK + tagV + 8 : ends ? (small ? 62 : 104) : axis ? 50 : 8, T = 14, B = H - 28, id = 'k' + (++uid), x0 = axis && (W - endW) / n < 66 ? 18 : 2;
    const vals = series.flatMap(s => s.v).filter(fin); if (!vals.length) return;
    let hi = hiFix ?? Math.max(...vals), lo = loFix ?? Math.min(...vals), pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.1 || 1;
    if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); } else lo -= pad;
    hi += pad * 0.4;
    const tk = axis ? ticks(lo, hi, steps) : [], xw = W - endW - 8 - x0 - (x0 > 2 && !ends ? 10 : 0), X = i => x0 + i / (n - 1) * xw, Y = v => T + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * (B - T);
    const pts = s => (s.d || s.v).map((v, i) => [X(i), fin(v) ? Y(v) : null]).filter(p => p[1] != null), base = Y(Math.max(lo, Math.min(hi, 0)));
    const P = series.map(pts);
    let g = !marks ? '' : marks.map(([i, l]) => `<line x1="${f1(X(i))}" x2="${f1(X(i))}" y1="${T}" y2="${B}" class="kx-g"/><text x="${f1(X(i) + 6)}" y="${H - 7}" class="kx-x" style="text-anchor:start">${esc(small && !/\d/.test(l) ? l[0] : l)}</text>`).join('');
    if (gap && P[0].length > 1 && P[1] && P[1].length > 1) {   // only where both are known
      const both = items.map((_, i) => i).filter(i => fin(series[0].v[i]) && fin(series[1].v[i]));
      const up = both.map(i => [X(i), Y(series[0].v[i])]), dn = both.map(i => [X(i), Y(series[1].v[i])]).reverse();
      if (up.length > 1) g += `<path d="${curve(up)}L${curve(dn).slice(1)}Z" class="kx-gap"/>`;
    } else if (area && P[0].length > 1) g += `<path d="${curve(P[0])}L${f1(P[0][P[0].length - 1][0])},${f1(base)}L${f1(P[0][0][0])},${f1(base)}Z" fill="url(#${id}a)"/>`;
    for (let k = series.length - 1; k >= 0; k--) if (P[k].length > 1) g += `<path d="${curve(P[k])}" class="kx-l ${series[k].look || (k ? 'grey' : 'main')}"${series[k].c ? ` style="stroke:${series[k].c}"` : ''} data-s="${k}"/>`;
    if (P[0].length) { const e = P[0][P[0].length - 1]; g += `<circle cx="${f1(e[0])}" cy="${f1(e[1])}" r="5" class="kx-dot"/>`; }
    if (ends) {   // names at the line ends, moved apart where they would touch
      const E = series.map((s, k) => P[k].length ? { s, k, x: P[k][P[k].length - 1][0], y: P[k][P[k].length - 1][1], v: s.v.filter(fin).pop() } : null).filter(Boolean).sort((a, b) => a.y - b.y);
      const need = small ? 28 : 32; for (let k = 1; k < E.length; k++) E[k].y = Math.max(E[k].y, E[k - 1].y + need);
      const over = E.length ? E[E.length - 1].y - (B - 8) : 0; if (over > 0) for (let k = E.length - 1; k >= 0; k--) E[k].y = Math.min(E[k].y - (k === E.length - 1 ? over : 0), k < E.length - 1 ? E[k + 1].y - need : 1e9);
      g += E.map(e => `<text x="${W - endW + 8}" y="${f1(e.y)}" class="kx-end ${e.s.look || (e.k ? 'grey' : 'main')}"><tspan>${esc(e.s.name)}</tspan><tspan x="${W - endW + 8}" dy="15" class="v">${fmt(e.v)}</tspan></text>`).join('');
    }
    const every = Math.ceil(Math.max(small ? 40 : 56, Math.max(...items.map(x => String(x.l).length)) * 6.4 + 10) / ((W - endW) / n));
    if (!marks) g += items.map((it, i) => (n - 1 - i) % every ? '' : `<text x="${f1(X(i))}" y="${H - 7}" class="kx-x" data-x="${i}" style="text-anchor:${i === 0 && x0 < 10 ? 'start' : 'middle'}">${esc(it.l)}</text>`).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><defs>${grad(id + 'a', 'kg-v')}</defs>
      ${tk.map(v => `<line x1="0" x2="${W - endW}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" class="kx-g${v === 0 ? ' z' : ''}"/>${ends && P.some(q => q.length && q[0][0] < 40 && q[0][1] < Y(v) + 3 && q[0][1] > Y(v) - 22) ? '' : `<text x="${ends ? 0 : W - endW + 8 + (tg.length ? tagK + (small ? 5 : 8) : 0)}" y="${f1(Y(v) + (ends ? -6 : 4))}" class="kx-y" data-y="${f1(Y(v))}">${axis(v)}</text>`}`).join('')}${g}
      <line class="kx-cross" y1="${T}" y2="${B}"/>${series.map((s, k) => `<circle r="4.5" class="kx-hd ${s.look || (k ? 'grey' : 'main')}"${s.c ? ` style="fill:${s.c}"` : ''}/>`).join('')}</svg>${tg.map(({ s, k }) => `<span class="kx-tg ${s.look || ''}${small ? ' sm' : ''}" data-s="${k}" style="width:${f1(tagK + tagV)}px;--k:${tagK}px${s.c ? `;--c:${s.c};--t:${inkOn(s.c)}` : ''}"><i>${esc(s.name)}</i><b></b></span>`).join('')}${when ? '<span class="kx-when" hidden></span>' : ''}`;
    const day = box.querySelector('.kx-when'), tagE = [...box.querySelectorAll('.kx-tg')], yl = [...box.querySelectorAll('.kx-y')], last = tg.map(({ s }) => s.v.filter(fin).pop());
    const place = i => {
      const h = small ? 20 : 24, on = tg.map((t, j) => ({ e: tagE[j], v: i == null ? last[j] : t.s.v[i] })).filter(t => { t.e.hidden = !fin(t.v); return !t.e.hidden; }).sort((a, b) => b.v - a.v);
      const at = apart(on.map(t => Y(t.v)), h, T - 8, B + 8);
      on.forEach((t, j) => { t.e.style.top = `${f1(at[j] - h / 2)}px`; t.e.lastChild.textContent = tags(t.v); });
      yl.forEach(e => { e.style.visibility = at.some(y => Math.abs(y - e.dataset.y) < h / 2 + 7) ? 'hidden' : ''; });   // a tag covers the axis
    };
    if (tg.length) place(null);
    const cross = box.querySelector('.kx-cross'), hd = [...box.querySelectorAll('.kx-hd')];
    hover(box, n, x => Math.round((x - x0) / (xw / (n - 1))), i => {
      cross.classList.toggle('on', i != null);
      if (i != null) { cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); }
      if (tg.length) place(i);
      if (day) { day.hidden = i == null; if (i != null) { day.textContent = when(i); const r = day.offsetWidth / 2; day.style.left = `${f1(Math.max(r, Math.min(W - r, X(i))))}px`; } }
      hd.forEach((c, k) => { const v = i == null ? null : series[k].v[i]; c.classList.toggle('on', fin(v)); if (fin(v)) { c.setAttribute('cx', X(i)); c.setAttribute('cy', Y(v)); } });
      if (pick) pick(i);
    });
  }

  // ── Streams ─────────────────────────────────────────────────────────────
  const band = (x0, a0, a1, x1, b0, b1) => { const m = (x0 + x1) / 2; return `M${f1(x0)},${f1(a0)}C${f1(m)},${f1(a0)} ${f1(m)},${f1(b0)} ${f1(x1)},${f1(b0)}V${f1(b1)}C${f1(m)},${f1(b1)} ${f1(m)},${f1(a1)} ${f1(x0)},${f1(a1)}Z`; };
  // Total sales splitting into its lines. rows: [{ share }], drawn beside a list whose rows are rowH apart.
  function split(box, { rows, H, shade }) {
    const W = Math.round(box.clientWidth); if (W < 60) return;
    const n = rows.length, id = 'k' + (++uid), tot = rows.reduce((a, r) => a + r.share, 0) || 1, rowH = H / n;
    const max = Math.max(...rows.map(r => r.share)) / tot, trunk = Math.min(H * 0.62, (rowH - 8) / max);   // no stream taller than its row
    let y = (H - trunk) / 2;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs>${rows.map((_, i) => `<linearGradient id="${id}${i}" x1="0" x2="1"><stop offset="0" stop-color="${shade(i)}" stop-opacity=".16"/><stop offset="1" stop-color="${shade(i)}" stop-opacity=".62"/></linearGradient>`).join('')}</defs>
      ${rows.map((r, i) => { const h = r.share / tot * trunk, c = rowH * (i + 0.5), h1 = Math.max(2, h), s = `<g data-i="${i}"><path d="${band(4, y, y + h, W - 5, c - h1 / 2, c + h1 / 2)}" fill="url(#${id}${i})"/><rect x="${W - 5}" y="${f1(c - h1 / 2)}" width="5" height="${f1(h1)}" rx="1.5" fill="${shade(i)}"/></g>`; y += h; return s; }).join('')}
      <rect x="0" y="${f1((H - trunk) / 2)}" width="4" height="${f1(trunk)}" rx="2" class="ks-trunk"/></svg>`;
    return trunk;
  }
  // Money from one or two places on the left to up to three on the right, each stream as thick as its amount. ins, outs: [[name, amount, colour]]
  function flow(box, { ins, outs, fmt, label, H = 250 }) {
    const W = Math.round(box.clientWidth), has = l => l.filter(x => x[1] > 0), L = has(ins), R = has(outs), tot = L.reduce((a, x) => a + x[1], 0); if (W < 80 || !tot || !R.length) return;
    const id = 'k' + (++uid), cap = 5, side = W < 420 ? 104 : 138, gap = 26, room = H - gap * (Math.max(L.length, R.length) - 1) - 8, x0 = side, x1 = W - side;
    const lay = l => { const h = l.map(x => Math.max(3, x[1] / tot * room)), all = h.reduce((a, v) => a + v, 0) + gap * (l.length - 1); let y = (H - all) / 2; return l.map((x, i) => { const o = { n: x[0], v: x[1], c: x[2], y, h: h[i], at: y }; y += h[i] + gap; return o; }); };
    // names stay clear of each other where a stream is thin
    const words = (l, x, anchor) => { let low = -99; return l.map(o => { const y = Math.max(low + 40, Math.min(H - 22, o.y + o.h / 2 - 3)); low = y; return `<text x="${f1(x)}" y="${f1(y)}" class="ks-n" style="text-anchor:${anchor}"><tspan>${esc(o.n)}</tspan><tspan x="${f1(x)}" dy="19" class="v">${fmt(o.v)}</tspan></text>`; }).join(''); };
    const l = lay(L), r = lay(R); let g = '', k = 0, left = l[0].v;
    r.forEach(o => { let need = o.v; while (need > tot * 1e-6 && k < l.length) {   // each stream is filled from the top source down
      const s = l[k], q = Math.min(need, left), hs = q / s.v * s.h, ho = q / o.v * o.h;
      g += `<path d="${band(x0 + cap, s.at, s.at + hs, x1 - cap, o.at, o.at + ho)}" class="ks-f ${o.c}"/>`; s.at += hs; o.at += ho; need -= q; left -= q;
      if (left <= tot * 1e-6) { k++; left = l[k] ? l[k].v : 0; } } });
    const ends = (list, x) => list.map(o => `<rect x="${f1(x)}" y="${f1(o.y)}" width="${cap}" height="${f1(o.h)}" rx="2" class="ks-e ${o.c}"/>`).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" id="${id}">${g}${ends(l, x0)}${ends(r, x1 - cap)}${words(l, 0, 'start')}${words(r, x1 + 14, 'start')}</svg>`;
  }

  // Sales on the left, what is left of them after each cost on the right. A company losing money has
  // no profit to follow, so its costs are drawn against its sales plus the loss that covers the rest.
  function income(box, { rev, gp, oi, ni, fmt, label, H: h0 }) {
    const W = Math.round(box.clientWidth); if (W < 80 || !(rev > 0) || !fin(ni)) return false;
    let end = 0, foot = 0; const small = W < 620, id = 'k' + (++uid), H = h0 || (small ? 300 : 360), T = small ? 44 : 48, cap = 4;
    const steps = []; let left = rev;
    const profit = ni >= 0 && (oi == null || oi >= 0) && (gp == null || gp >= 0);
    const lab = (x, y, name, v, anchor, c, below) => `<text x="${f1(x)}" y="${f1(y)}" class="ks-n ${c}" style="text-anchor:${anchor}"><tspan>${name}</tspan><tspan x="${f1(x)}" dy="${small ? 17 : 18}" class="v">${fmt(v)}</tspan>${small && below !== 2 ? '' : `<tspan dx="6" class="p">${pct(Math.abs(v) / rev)}</tspan>`}</text>`;
    let g = '', d = '';
    if (profit) {
      if (gp != null && gp < rev) { steps.push([small ? 'Gross' : 'Gross profit', gp, small ? 'Product' : 'Making the product', left - gp]); left = gp; }
      if (oi != null && oi < left) { steps.push([small ? 'Operating' : 'Operating profit', oi, small ? 'Running' : 'Running the business', left - oi]); left = oi; }
      const extra = Math.max(0, ni - left);
      steps.push(['Net profit', ni, extra ? null : !steps.length ? (small ? 'Costs' : 'All costs and tax') : small ? 'Tax' : 'Tax and interest', Math.max(0, left - ni), extra]);
      const n = steps.length, top = Math.max(rev, ni), maxCost = Math.max(...steps.map(s => s[3] || 0)), roomy = H - T - (small ? 64 : 70), sc = roomy / (top + maxCost * 0) * (small ? 0.62 : 0.66);
      const x = i => i / n * (W - (small ? 92 : 120)), yT = T, main = v => v * sc;
      d += `<linearGradient id="${id}m" x1="0" x2="1"><stop offset="0" class="ks-a"/><stop offset="1" class="ks-b"/></linearGradient><linearGradient id="${id}c" x1="0" x2="1"><stop offset="0" class="ks-c"/><stop offset="1" class="ks-d"/></linearGradient>`;
      g += `<rect x="0" y="${yT}" width="${cap}" height="${f1(main(rev))}" rx="2" class="ks-cap"/>` + lab(0, 14, 'Sales', rev, 'start', 'k');
      let cur = rev;
      steps.forEach(([name, v, cost, cv, extra2], i) => {
        const x0 = x(i) + cap, x1 = x(i + 1), kept = Math.min(cur, v), hk = main(kept), hc = main(cv || 0), drop = small ? 26 : 34, yc = yT + main(cur) - hc + drop + (main(rev) - main(cur)) * 0.35;
        g += `<path d="${band(x0, yT, yT + hk, x1, yT, yT + hk)}" fill="url(#${id}m)" class="ks-keep"/>`;
        if (cost && cv > 0) {
          const xe = x0 + (x1 - x0) * (small ? 0.86 : 0.7), hh = Math.max(2, hc), y1 = Math.min(H - (small ? 34 : 42) - hh, yc);
          g += `<path d="${band(x0, yT + hk, yT + main(cur), xe, y1, y1 + hh)}" fill="url(#${id}c)"/><rect x="${f1(xe)}" y="${f1(y1)}" width="3" height="${f1(hh)}" rx="1.5" class="ks-cost"/>` + lab(xe + 3, y1 + hh + (small ? 14 : 18), cost, -cv, 'end', 'c'); end = Math.max(end, y1 + hh + (small ? 34 : 44));
        }
        if (extra2 > 0) {
          const he = main(extra2), xs = x0 + (x1 - x0) * 0.42, ys = yT + hk + (small ? 24 : 34);
          if (he > 0.4) g += `<path d="${band(xs, ys, ys + Math.max(2, he), x1, yT + hk, yT + hk + he)}" fill="url(#${id}m)" opacity=".6"/>`;
          if (extra2 / rev > 0.004) g += lab(xs, ys + Math.max(2, he) + (small ? 14 : 18), small ? 'Other' : 'Other income', extra2, 'start', 'c');
        }
        g += `<rect x="${f1(x1)}" y="${yT}" width="${cap}" height="${f1(Math.max(2, main(v)))}" rx="2" class="ks-cap${i === n - 1 ? ' last' : ''}"/>` + lab(x1, 14, name, v, 'start', i === n - 1 ? 'k last' : 'k', i === n - 1 ? 2 : 0);
        cur = v;
      });
    } else {
      const parts = [], cogs = gp != null ? rev - gp : 0, op = oi != null ? (gp ?? rev) - oi : 0, rest = (oi ?? gp ?? rev) - ni;
      if (cogs > 0) parts.push(['Making the product', cogs]);
      if (op > 0) parts.push(['Running the business', op]);
      if (rest > 0) parts.push([parts.length ? 'Tax, interest and other' : 'All costs', rest]);
      const total = parts.reduce((a, p) => a + p[1], 0), gain = Math.max(0, -Math.min(0, rest)), loss = Math.max(0, total - rev), gapY = small ? 40 : 44, hh = H - T - gapY * Math.max(1, parts.length - 1) - 10, sc = hh / Math.max(total, rev);
      const xe = W - (small ? 116 : 220), srcGap = loss > 0 ? gapY : 0;
      d += `<linearGradient id="${id}m" x1="0" x2="1"><stop offset="0" class="ks-a"/><stop offset="1" class="ks-c"/></linearGradient><linearGradient id="${id}l" x1="0" x2="1"><stop offset="0" class="ks-l"/><stop offset="1" class="ks-c"/></linearGradient>`;
      const src = [[rev, T, 'm']]; if (loss > 0) src.push([loss, T + rev * sc + srcGap, 'l']);
      g += `<rect x="0" y="${T}" width="${cap}" height="${f1(rev * sc)}" rx="2" class="ks-cap"/>` + lab(0, 14, 'Sales', rev, 'start', 'k');
      if (loss > 0) g += `<rect x="0" y="${f1(src[1][1])}" width="${cap}" height="${f1(loss * sc)}" rx="2" class="ks-cap neg"/>` + `<text x="${cap + 10}" y="${f1(src[1][1] - 25)}" class="ks-n neg" style="text-anchor:start"><tspan>Not covered by sales</tspan><tspan x="${cap + 10}" dy="17" class="v">${fmt(-loss)}</tspan></text>`;
      let si = 0, used = 0, y = T;
      parts.forEach(([name, v]) => {
        let need = v, yy = y;
        while (need > 1e-9 && si < src.length) { const take = Math.min(need, src[si][0] - used), a = src[si][1] + used * sc; g += `<path d="${band(cap, a, a + take * sc, xe, yy, yy + take * sc)}" fill="url(#${id}${src[si][2]})"/>`; yy += take * sc; used += take; need -= take; if (used >= src[si][0] - 1e-9 * v) { si++; used = 0; } }
        g += `<rect x="${xe}" y="${f1(y)}" width="3" height="${f1(Math.max(2, v * sc))}" rx="1.5" class="ks-cost"/><text x="${xe + 14}" y="${f1(y + v * sc / 2 - 4)}" class="ks-n c" style="text-anchor:start"><tspan>${small ? name.replace('Making the product', 'Product').replace('Running the business', 'Running it').replace('Tax, interest and other', 'Tax, other') : name}</tspan><tspan x="${xe + 14}" dy="17" class="v">${fmt(-v)}</tspan></text>`;
        foot = y + v * sc / 2 + 22; y += v * sc + gapY;
      });
      if (gain > 0 && !loss) return false;
    }
    const Hh = end ? Math.ceil(Math.max(end, T + rev * (H - T - (small ? 64 : 70)) / Math.max(rev, ni) * (small ? 0.62 : 0.66) + 12)) : Math.ceil(Math.max(H, foot));
    box.innerHTML = `<svg width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(label)}"><defs>${d}</defs>${g}</svg>`;
    return true;
  }

  // ── Hill: how many companies sit where, this one marked ─────────────────
  // spread: [lowest, highest, counts]; v: this company; mid: the industry's middle
  function hill(box, { spread, v, mid, fmt, H = 120, midName = 'Industry', tone: tn = 'na', label }) {
    const W = Math.round(box.clientWidth); if (W < 80 || !spread) return;
    const [lo, hi, c] = spread, n = c.length, id = 'k' + (++uid), T = 26, B = H - 24;
    const N = c.reduce((a, b) => a + b, 0), soft = N < 30 ? 16 : N < 80 ? 7 : 3;   // few companies: smoother, or every one is a bump
    const s = c.map((_, i) => { let a = 0, w = 0; for (let k = -7; k <= 7; k++) if (i + k >= 0 && i + k < n) { const q = Math.exp(-k * k / soft); a += c[i + k] * q; w += q; } return a / w; }), mx = Math.max(...s) || 1;
    const X = x => (Math.max(lo, Math.min(hi, x)) - lo) / (hi - lo) * W, Y = q => B - q / mx * (B - T);
    const p = [[0, Y(s[0] * 0.92)], ...s.map((q, i) => [(i + 0.5) / n * W, Y(q)]), [W, Y(s[n - 1] * 0.92)]];
    const yAt = x => { for (let i = 1; i < p.length; i++) if (p[i][0] >= x) return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * (x - p[i - 1][0]) / (p[i][0] - p[i - 1][0] || 1); return p[p.length - 1][1]; };
    const line = curve(p), area = `${line}L${W},${B}L0,${B}Z`;
    const xv = fin(v) ? Math.max(5, Math.min(W - 5, X(v))) : null, a = xv == null ? 0 : Math.max(0, xv - W * 0.035), b = xv == null ? 0 : Math.min(W, xv + W * 0.035);
    const side = xv == null ? 'middle' : xv < 60 ? 'start' : xv > W - 60 ? 'end' : 'middle', xm = fin(mid) ? X(mid) : null;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label || '')}"><defs>${grad(id + 'g', 'kg-g')}${grad(id + 'v', 'kg-t ' + tn)}<clipPath id="${id}c"><rect x="${f1(a)}" y="0" width="${f1(Math.max(0, b - a))}" height="${H}"/></clipPath></defs>
      <path d="${area}" fill="url(#${id}g)"/><path d="${line}" class="kn-l"/>
      ${xv == null ? '' : `<g clip-path="url(#${id}c)"><path d="${area}" fill="url(#${id}v)"/><path d="${line}" class="kn-l on ${tn}"/></g>`}
      <line x1="0" x2="${W}" y1="${B}" y2="${B}" class="kx-g z"/>
      ${xm != null ? `<line x1="${f1(xm)}" x2="${f1(xm)}" y1="${f1(yAt(xm))}" y2="${B}" class="kn-m"/><text x="${f1(Math.max(2, Math.min(W - 2, xm)))}" y="${H - 7}" class="kx-x" style="text-anchor:${xm < 60 ? 'start' : xm > W - 60 ? 'end' : 'middle'}">${esc(midName)} ${fmt(mid)}</text>` : ''}
      ${xv == null ? '' : `<circle cx="${f1(xv)}" cy="${f1(yAt(xv))}" r="5.5" class="kn-d ${tn}"/>
        <text x="${f1(side === 'start' ? 0 : side === 'end' ? W : xv)}" y="${f1(Math.max(12, yAt(xv) - 13))}" class="kn-t" style="text-anchor:${side}">${fmt ? fmt(v) : ''}</text>`}</svg>`;
  }

  // ── Small parts ─────────────────────────────────────────────────────────
  // A verdict on a short scale: word above, one lit step, the two ends named
  const meter = (n, on, tn, word, a, b) => `<span class="km"><b class="km-w ${tn}">${esc(word)}</b><span class="km-b" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i class="${i === on ? tn : ''}"></i>`).join('')}</span>${a || b ? `<span class="km-e"><i>${esc(a || '')}</i><i>${esc(b || '')}</i></span>` : ''}</span>`;
  // A row of questions, each with its answer on a short scale and nothing else. Pointing at one, tapping it or reaching it with
  // the keyboard opens the figures behind it. list: [{ t: question, tip, words: the steps, on, tn, word: if not the step's name,
  // a, b: the two ends, body: html, draw(box): a chart under it }]
  // bar: [[size, colour]] in place of the steps, where the answer has no better or worse side
  const behind = {}, shares = c => `<span class="km"><b class="km-w ${c.tn}">${esc(c.word)}</b><span class="km-b" aria-hidden="true">${c.bar.filter(x => x[0] > 0).map(([v, f]) => `<i style="flex:${v};background:${f}"></i>`).join('')}</span></span>`;
  function checks(host, list) {
    const l = list.filter(Boolean), n = l.length;
    l.forEach((c, i) => { behind[`${host.id}:${i}`] = c; });
    const h = l.map((c, i) => { const w = c.words || [], k = c.on == null ? -1 : c.on; return `<button type="button" class="kck" data-m="ck:${host.id}:${i}"><span class="kck-q">${esc(c.t)}</span>${c.bar ? shares(c) : meter(w.length, k, c.tn, c.word || w[k] || 'No data', c.a || w[0], c.b || w[w.length - 1])}</button>`; }).join('');
    host.className = `kcks n${n === 5 || n > 6 ? 3 : n === 6 ? 3 : n}`; if (host._h !== h) { host._h = h; host.innerHTML = h; }
    host.hidden = !n; return n;
  }
  const check = key => { const c = behind[key]; return c && { below: true, wide: !!c.draw, html: `<b class="kp-t">${esc(c.t)}</b>${c.tip ? `<p>${esc(c.tip)}</p>` : ''}${c.body ? `<div class="kp-d">${c.body}</div>` : ''}${c.draw ? '<div class="kp-c kf-c"></div>' : ''}`, draw: c.draw && (pop => c.draw(pop.querySelector('.kp-c'))) }; };
  // Five stretches from worst to best on a half circle, the answer's own one lit, and a hand on it. at: 0 to 5, a stretch each
  const rad = Math.PI / 180, SHADES = ['worst', 'bad', 'ok', 'good', 'best'];
  function dial(box, at, label) {
    const W = 300, H = 166, c = W / 2, cy = 150, R = 134, n = 5, span = 180 / n, CAP = 3.1, v = Math.max(0, Math.min(n - 0.001, at)), k = Math.floor(v);
    const on = (deg, d) => [c - Math.cos(deg * rad) * d, cy - Math.sin(deg * rad) * d], xy = q => `${f1(q[0])},${f1(q[1])}`, hand = (k + 0.12 + (v - k) * 0.76) * span;
    // the hand: one shape, a round foot running straight into a fine tip
    const L = 94, F = 8.5, P = 1.7, lean = Math.asin((F - P) / L) / rad, tip = on(hand, L), near = (o, deg, d) => [o[0] - Math.cos(deg * rad) * d, o[1] - Math.sin(deg * rad) * d], side = 90 - lean, o = [c, cy];
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
      ${Array.from({ length: n }, (_, z) => `<path d="M${xy(on(z * span + (z ? CAP + 1 : 0), R))}A${R},${R} 0 0 1 ${xy(on((z + 1) * span - (z < n - 1 ? CAP + 1 : 0), R))}" class="kdl${z === k ? ` on ${SHADES[k]}` : ''}"/>`).join('')}
      <path d="M${xy(near(o, hand - side, F))}L${xy(near(tip, hand - side, P))}A${P},${P} 0 0 1 ${xy(near(tip, hand + side, P))}L${xy(near(o, hand + side, F))}A${F},${F} 0 1 1 ${xy(near(o, hand - side, F))}Z" class="kdl-h"/></svg>`;
  }
  // Worst on the left, best on the right
  const rail = m => m.rank == null ? '<span class="kr none"></span>' : `<span class="kr ${tone(m)}" role="img" aria-label="${m.better == null ? `Higher than ${m.rank}%` : `Better than ${m.rank}%`} of its industry"><i style="left:${Math.max(3, Math.min(97, m.rank))}%"></i></span>`;

  // ── A titled chart with headline numbers that follow the pointer ────────
  // read(i): [{ k: name, sw: swatch class, v: value, d: small print, c: class }], when(i): period; i null = latest
  // The period stands on the title's line: beside the numbers, a wide one (-111%) would push it down and move the chart.
  function figure(host, { title, right = '', read, when, draw, tip }) {
    if (!host._fig) {
      host.classList.add('kf');
      host.innerHTML = `<div class="kf-h"><h3 class="kf-t"></h3><div class="kf-o"></div></div><div class="kf-r"></div><div class="kf-c"></div>`;
      host._fig = true;
    }
    const q = s => host.querySelector(s), put = (e, h) => { if (e._h !== h) { e._h = h; e.innerHTML = h; } };
    const above = when && title && !right, day = i => `<span class="kf-w">${esc(when(i))}</span>`;
    if (!above) put(q('.kf-o'), right); put(q('.kf-t'), tip ? `<span class="sk-dotted" data-tip="${esc(tip)}" tabindex="0">${esc(title)}</span>` : esc(title || '')); q('.kf-h').hidden = !title && !right;
    const paint = i => {
      put(q('.kf-r'), read ? `${read(i).filter(Boolean).map(r => `<span class="kf-k"><span class="kf-n">${r.sw ? `<i class="ksw ${r.sw}"${r.sc ? ` style="background:${r.sc}"` : ''}></i>` : ''}${esc(r.k)}</span><b class="${r.c || ''}">${r.v}</b>${r.d ? `<em class="${r.dc || ''}">${r.d}</em>` : ''}</span>`).join('')}${when && !above ? day(i) : ''}` : '');
      if (above) put(q('.kf-o'), day(i));
    };
    paint(null);
    draw(q('.kf-c'), paint);
  }

  // ── Links to the source ─────────────────────────────────────────────────
  // A table row that opens the report it came from: put src(url) in its <tr>, and its first words in from(url, html),
  // the link the keyboard reaches. Pages without a url show plain text
  const OUT = '<svg class="k-out" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h6v6M12 4 4.5 11.5"/></svg>', web = u => /^https:\/\//.test(u || '');
  const src = u => web(u) ? ` class="k-src" data-src="${esc(u)}"` : '';
  const from = (u, html, what = 'Open the report') => web(u) ? `<a class="k-from" href="${esc(u)}" target="_blank" rel="noopener" title="${what}">${html}${OUT}</a>` : html;
  document.addEventListener('click', e => {
    const r = e.target.closest('[data-src]'); if (!r || e.target.closest('a,button') || String(window.getSelection())) return;
    window.open(r.dataset.src, '_blank', 'noopener');
  });

  // ── Cards ───────────────────────────────────────────────────────────────
  // A row of companies or funds. list: [{ sym, name, v: the figure, c: its class, s: a word under it, pic }]
  const ARROW = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5"/></svg>';
  function cards(host, list) {
    if (!host._row) {
      host.classList.add('kcd'); host.innerHTML = `<div class="kcd-s"></div><button type="button" class="kcd-a l" aria-label="Back" hidden>${ARROW}</button><button type="button" class="kcd-a r" aria-label="More" hidden>${ARROW}</button>`;
      const s = host._row = host.firstElementChild, [l, r] = host.querySelectorAll('.kcd-a');
      const at = host._at = () => { l.hidden = s.scrollLeft < 8; r.hidden = s.scrollLeft + s.clientWidth > s.scrollWidth - 8; };
      s.addEventListener('scroll', at, { passive: true }); if ('ResizeObserver' in window) new ResizeObserver(at).observe(s);
      [l, r].forEach((b, k) => { b.onclick = () => s.scrollBy({ left: (k ? 1 : -1) * (s.clientWidth + 16), behavior: 'smooth' }); });
    }
    const h = list.map(x => `<a class="kcd-c" href="stock.html?s=${encodeURIComponent(x.sym)}"><span class="kcd-h"><b>${esc(x.sym)}</b><b class="${x.c || ''}">${x.v || ''}</b></span><span class="kcd-n"><span title="${esc(x.name || '')}">${esc(x.name || '')}</span><span>${esc(x.s || '')}</span></span><span class="kcd-p" aria-hidden="true">${x.pic || ''}</span></a>`).join('');
    if (host._h !== h) { host._h = h; host._row.innerHTML = h; host._at(); }
  }
  // Pictures for the cards, stretched to the card's width. Violet is the company this page is about.
  // race: a price path (green or red by where it ended) and this company's over the same time
  function race(them, us) {
    const p = a => a && a.length > 1 ? a.map(v => v / a[0] - 1) : null, a = p(them), b = p(us); if (!a) return '';
    const all = a.concat(b || []), hi = Math.max(...all), lo = Math.min(...all), Y = v => 5 + (hi - v) / (hi - lo || 1) * 50, path = q => q.map((v, i) => `${i ? 'L' : 'M'}${f1(i / (q.length - 1) * 200)},${f1(Y(v))}`).join(''), up = a[a.length - 1] >= 0, id = 'k' + (++uid);
    return `<svg viewBox="0 0 200 64" preserveAspectRatio="none"><defs>${grad(id, up ? 'kg-up' : 'kg-r')}</defs><path d="${path(a)}V64H0Z" fill="url(#${id})"/>${b ? `<path d="${path(b)}" class="kcd-us"/>` : ''}<path d="${path(a)}" class="kcd-l ${up ? 'up' : 'dn'}"/></svg>`;
  }
  // place: a fund's biggest holdings, largest first, with this company among them (or after them, further down the list)
  function place(big, rank, w) {
    const n = big.length; if (n < 3) return '';
    const far = !(rank <= n), slots = n + (far ? 2 : 0), st = 200 / slots, top = Math.max(...big, w || 0), bar = (v, i, us) => { const h = Math.max(us ? 3 : 1.5, v / top * 58); return `<rect x="${f1(i * st + st * 0.14)}" y="${f1(64 - h)}" width="${f1(st * 0.72)}" height="${f1(h + 4)}" rx="${f1(Math.min(4, st * 0.24))}"${us ? ' class="us"' : ''}/>`; };
    return `<svg viewBox="0 0 200 64" preserveAspectRatio="none" class="kcd-b">${big.map((v, i) => bar(v, i, i + 1 === rank)).join('')}${far && w ? bar(w, slots - 1, true) : ''}</svg>`;
  }

  // ── Explanation card ────────────────────────────────────────────────────
  // One card for the whole page. Any element with data-m="key" opens it; look(key, el) says what it holds.
  let pop = null, popFor = null, popT = 0, look = null, touch = false;
  function card(fn) {
    look = fn;
    if (pop) return;
    pop = document.createElement('div'); pop.className = 'kp'; pop.id = 'kp'; pop.setAttribute('role', 'tooltip'); pop.hidden = true;
    document.body.appendChild(pop);
    const near = e => e.target.closest && e.target.closest('[data-m]');
    document.addEventListener('pointerover', e => { if (e.pointerType === 'touch') return; const el = near(e); if (el === popFor) return clearTimeout(popT); clearTimeout(popT); if (el) popT = setTimeout(() => open(el), popFor ? 40 : 120); else if (popFor && !e.target.closest('.kp')) popT = setTimeout(close, 80); });
    document.addEventListener('focusin', e => { const el = near(e); if (el && !touch) { clearTimeout(popT); popT = setTimeout(() => open(el), 90); } });   // after the page has scrolled to it
    document.addEventListener('focusout', e => { if (near(e) && !touch) close(); });
    document.addEventListener('pointerdown', e => { touch = e.pointerType === 'touch'; });
    document.addEventListener('click', e => { if (!touch) return; const el = near(e); if (el && el !== popFor && !(e.target.closest('button,a') && e.target.closest('button,a') !== el)) open(el); else close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    addEventListener('scroll', () => popFor && close(), { passive: true });
    addEventListener('resize', close);
  }
  function close() { clearTimeout(popT); if (popFor) { popFor.classList.remove('kp-on'); popFor.removeAttribute('aria-describedby'); } popFor = null; if (pop) pop.hidden = true; }
  function open(el) {
    const k = el.dataset.m, c = k.startsWith('ck:') ? check(k.slice(3)) : look && look(k, el); if (!c) return close();
    if (popFor && popFor !== el) { popFor.classList.remove('kp-on'); popFor.removeAttribute('aria-describedby'); }
    popFor = el; el.classList.add('kp-on'); el.setAttribute('aria-describedby', 'kp');
    pop.className = 'kp' + (c.wide ? ' wide' : ''); pop.innerHTML = c.html; pop.hidden = false; pop.style.left = pop.style.top = '0px';
    if (c.draw) c.draw(pop);
    const r = (el.querySelector('[data-at]') || el).getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, V = document.documentElement.clientWidth, U = innerHeight, g = 12;
    let x, y;
    // under it or over it; beside it when both would cover it
    const side = !c.below || (r.bottom + g + h > U - 8 && r.top - g - h < 8);
    if (side && r.right + g + w <= V - 8) { x = r.right + g; y = r.top + r.height / 2 - h / 2; }
    else if (side && r.left - g - w >= 8) { x = r.left - g - w; y = r.top + r.height / 2 - h / 2; }
    else { x = Math.max(8, Math.min(V - w - 8, r.left)); y = r.bottom + g + h <= U ? r.bottom + g : r.top - g - h; }
    pop.style.left = Math.round(x) + 'px'; pop.style.top = Math.round(Math.max(8, Math.min(U - h - 8, y))) + 'px';
  }

  // ── Explanations for dotted labels ──────────────────────────────────────
  // One box for every [data-tip], placed by the window's edges: under the label and level with its start, moved left when it
  // would run off the right side, above when there is no room below. It hangs on <body>, so no card or table can cut it off.
  // data-good and data-bad: what to hope for and what to worry about, each on a line of its own
  (() => {
    let box = null, on = null;
    const hide = () => { if (on) on.removeAttribute('aria-describedby'); on = null; if (box) box.hidden = true; };
    const open = el => {
      if (el === on || !el.dataset.tip || (el.matches('.sk-tag') && innerWidth <= 1100)) return;
      hide(); on = el;
      if (!box) { box = document.createElement('div'); box.className = 'k-tip'; box.id = 'k-tip'; box.setAttribute('role', 'tooltip'); document.body.appendChild(box); }
      box.textContent = el.dataset.tip; for (const k of ['good', 'bad']) if (el.dataset[k]) { const p = document.createElement('span'); p.className = k; p.textContent = el.dataset[k]; box.append(p); }
      box.hidden = false; box.style.left = box.style.top = '0px'; el.setAttribute('aria-describedby', 'k-tip');
      const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, V = document.documentElement.clientWidth, U = innerHeight;
      box.style.left = Math.round(Math.max(8, Math.min(V - w - 8, r.left))) + 'px';
      box.style.top = Math.round(r.bottom + 10 + h <= U - 8 || r.top - 10 - h < 8 ? r.bottom + 10 : r.top - 10 - h) + 'px';
    };
    const of = e => e.target.closest && e.target.closest('[data-tip]');
    addEventListener('pointerover', e => { if (e.pointerType !== 'mouse') return; const el = of(e); if (el) open(el); else if (on && on !== document.activeElement) hide(); });
    addEventListener('focusin', e => { const el = of(e); if (el) open(el); });
    addEventListener('focusout', hide);
    addEventListener('pointerdown', e => { const el = of(e); if (el) open(el); else hide(); });
    addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    addEventListener('scroll', hide, { capture: true, passive: true }); addEventListener('resize', hide);
    document.documentElement.addEventListener('pointerleave', hide);
  })();

  window.KeynKit = { flow, src, from, fin, NA, esc, short, money, epsCur, perShare, pct, spct, mult, val, dir, tone, TONE_WORD, SIGN, ticks, curve, track, cols, dots, cards, race, place, lines, split, income, hill, meter, checks, dial, rail, figure, card, closeCard: close, tapCard: el => { if (touch && el) open(el); } };
})();
