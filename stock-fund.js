/**
 * Stock page: what only a fund has (window.KeynFund). Data: /api/stock/<sym>/fund (funds.py), S.prof.fund.
 *
 *   What's in the fund     a ring of its sectors, or of who owes its bonds, a map of its countries;
 *                          for bond funds who owes the money and when it is paid back
 *   Top 10 holdings        their part of the fund on one bar, then a row for each
 *   Returns                what $10,000 became beside the S&P 500, and the return over each period
 *   How it gets to 3x      what a leveraged fund owns and what its swaps add
 *   3x a day               a leveraged fund against the fund it multiplies, over the past year
 *   Similar funds          the ones that hold the same, with fee, size and past year
 *   Dividends, Fund size, Money in and out
 *   Holdings               the page with the whole list
 *
 * stock.js drives it like the other modules. Holdings come from the company's own daily file where it has one,
 * else from the fund's report to the SEC, as does the money in and out; those are months behind: each section says of when. A section with nothing to say stays hidden.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const K = window.KeynKit, { fin, NA, esc, money, pct, spct, dir } = K, f1 = v => v.toFixed(1);
  let cx = null, S = {}, F = null;
  function put(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }
  function show(id, on) { const el = $(id); if (el && el.hidden === !!on) el.hidden = !on; }
  const drawn = {};
  function chart(id, fn) { drawn[id] = fn; const b = $(id); if (b && b.offsetParent) fn(b); }
  const share = v => v > 0 && v < 0.0005 ? '<0.1%' : pct(v, v < 0.0995 || (v > 0.99 && v < 0.9995) ? 1 : 0), day = d => cx.date(d), mon = ym => cx.date(ym + '-15', { month: 'short', year: 'numeric' });
  const name = s => esc(String(s || '').replace(/\s*\(The\)$/i, '').replace(/ - Class .*$| Series [A-Z]$/i, '').replace(/,? (Inc|Corp|Corporation|Incorporated|Company|Co|Ltd|Limited|plc|PLC|N\.?V|S\.?A|AG|SE|Holdings|Common Stock|PBC)\.?$/i, '').replace(/( &| and|[.,])$/i, ''));
  const link = s => `stock.html?s=${encodeURIComponent(s)}`;

  // ── What's in the fund ──────────────────────────────────────────────────
  const KINDS = { stock: 'Stocks', bond: 'Bonds', cash: 'Cash', swap: 'Swaps', note: 'Income notes', commodity: 'Commodities', property: 'Property', other: 'Other' };
  const OWES = { treasury: 'US Treasuries', agency: 'US agencies', mortgage: 'Mortgages', corporate: 'Companies', muni: 'States and cities', foreign: 'Other countries', asset: 'Loans and cards', other: 'Others' };
  const TINT = { cash: '#cfd4dd', swap: '#475467', note: '#f0a6d8', commodity: '#e8b04a', property: '#7cc4b8', other: '#a9b1be' };
  const mixed = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t)), rgb = c => `rgb(${c.join(',')})`;
  const RAMP = [[59, 20, 120], [122, 47, 230], [173, 131, 246], [224, 211, 251]];
  const ramp = (t, R = RAMP) => { const p = Math.max(0, Math.min(1, t)) * (R.length - 1), i = Math.min(R.length - 2, Math.floor(p)); return rgb(mixed(R[i], R[i + 1], p - i)); };
  const BLUE = [[23, 90, 153], [47, 143, 220], [95, 180, 245], [181, 220, 251]];   // bonds, in a fund that holds stocks as well
  const kindShare = k => (((F && F.mix) || []).find(m => m[0] === k) || [])[1] || 0;
  const isBonds = () => kindShare('bond') >= 0.7;

  const oneSector = () => { const s = (S.prof && S.prof.fund && S.prof.fund.sectors) || []; return (!s.length || s[0][1] >= 0.85) && ((F.industries || []).length > 1); };
  // The ring: sectors of the stocks, borrowers of the bonds, then everything else as it is
  function parts() {
    // Yahoo's "Semiconductor Equipment & Materials", "Oil & Gas E&P", "REIT - Specialty", "Banks - Regional" as one would say them
    const trade = n => ({ 'Semiconductor Equipment & Materials': 'Chip equipment', 'Oil & Gas Integrated': 'Oil majors', 'Oil & Gas E&P': 'Oil producers', 'Oil & Gas Midstream': 'Pipelines', 'Oil & Gas Refining & Marketing': 'Refining', 'Oil & Gas Equipment & Services': 'Oilfield services', 'Drug Manufacturers - General': 'Big pharma', 'Software - Infrastructure': 'Infrastructure software', 'Software - Application': 'Application software', 'Internet Content & Information': 'Internet content', 'Banks - Diversified': 'Big banks', 'Banks - Regional': 'Regional banks' })[n]
      || (([a, b]) => { b = b && b !== 'Diversified' ? `${b} ${/^REIT/.test(a) ? 'REITs' : a}` : a; return b.split(' ').map((w, i) => i && !/^[A-Z]{2}|^[^A-Za-z]/.test(w) ? w.toLowerCase() : w).join(' '); })(n.split(' - '));
    const sec = ((S.prof && S.prof.fund && S.prof.fund.sectors) || []), out = [], one = oneSector();
    const spread = (kind, v, list) => {
      const tot = list.reduce((a, x) => a + x[1], 0), rows = list.map(([n, w]) => ({ n, v: w / tot * v, kind })).sort((a, b) => (a.n === OWES.other) - (b.n === OWES.other) || b.v - a.v), MAX = 9;
      const small = rows.length > MAX ? rows.splice(MAX - 1) : [], hue = kind === 'bond' && kindShare('stock') > 0.05 ? BLUE : RAMP;
      rows.forEach((r, i) => { r.c = ramp(rows.length < 2 ? 0.34 : i / Math.max(5, rows.length + (small.length ? 0 : -1)), hue); });
      if (small.length) rows.push({ n: `${small.length} others`, v: small.reduce((a, r) => a + r.v, 0), kind, c: ramp(1, hue) });
      out.push(...rows);
    };
    F.mix.forEach(([k, v]) => {
      if (k === 'stock' && one) spread(k, v, F.industries.map(([n, w]) => [trade(n), w]));   // a sector fund: one sector says nothing
      else if (k === 'stock' && sec.length) spread(k, v, sec);
      else if (k === 'bond' && F.issuers.length) spread(k, v, F.issuers.map(([o, w]) => [OWES[o] || OWES.other, w]));
      else out.push({ n: KINDS[k] || KINDS.other, v, kind: k, c: TINT[k] || ramp(0.34) });
    });
    return out.filter(p => p.v >= 0.0005);
  }
  // Lights a part of a picture and its line in the key. A tap stays until the next one, a scroll clears it
  const lit = {};
  function follow(svg, key, over, out) {
    lit[key.id] = out;
    [svg, key].forEach(e => { e.onpointerover = over; e.onpointerdown = over; e.onpointercancel = out; e.onpointerleave = v => { if (v.pointerType !== 'touch') out(); }; });
  }
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') Object.keys(lit).forEach(id => { const k = $(id), b = k && k.closest('.fd-in, #fd-rt-w'); if (!b || !b.contains(e.target)) lit[id](); }); });
  function donut(box, ps, key) {
    const Z = Math.round(Math.min(box.clientWidth, 316)); if (Z < 120) return;
    const c = Z / 2, R = c - 2, at = (u, d) => [c + Math.sin(u * 2 * Math.PI) * d, c - Math.cos(u * 2 * Math.PI) * d], xy = q => `${f1(q[0])},${f1(q[1])}`;
    const band = (a, b, r1, r0) => { if (b - a > 0.9995) b = a + 0.9995; const g = b - a > 0.5 ? 1 : 0; return `M${xy(at(a, r1))}A${f1(r1)},${f1(r1)} 0 ${g} 1 ${xy(at(b, r1))}L${xy(at(b, r0))}A${f1(r0)},${f1(r0)} 0 ${g} 0 ${xy(at(a, r0))}Z`; };
    const sum = ps.reduce((a, p) => a + p.v, 0), r0 = R * 0.68;
    let u = 0, g = '';
    ps.forEach((p, i) => { const e = u + p.v / sum; g += `<path d="${band(u, e, R, r0)}" fill="${p.c}" data-p="${i}"/>`; u = e; });
    box.innerHTML = `<svg width="${Z}" height="${Z}" viewBox="0 0 ${Z} ${Z}" role="img" aria-label="${esc(ps.map(p => `${p.n} ${share(p.v)}`).join(', '))}">${g}<text x="${c}" y="${c - 2}" class="fd-mv"></text><text x="${c}" y="${c + 22}" class="fd-mn"></text></svg>`;
    const svg = box.firstChild, mv = svg.querySelector('.fd-mv'), mn = svg.querySelector('.fd-mn'), real = ps.filter(p => p.kind === 'stock' || p.kind === 'bond'), top = (real.length ? real : ps).reduce((a, p) => p.v > a.v ? p : a);
    const say = (v, n) => { mv.textContent = share(v); mn.textContent = n; };
    // i: a part, or a kind of asset with all its parts
    const hot = i => {
      const g = typeof i === 'string', on = e => i == null || (g ? e.dataset.g === i || (e.dataset.p && ps[e.dataset.p].kind === i) : e.dataset.p === String(i) || e.dataset.g === ps[i].kind);
      svg.classList.toggle('on', i != null);
      svg.querySelectorAll('path').forEach(e => e.classList.toggle('cur', i != null && on(e)));
      key.querySelectorAll('.fd-k').forEach(e => e.classList.toggle('off', !on(e)));
      if (g) say(ps.filter(p => p.kind === i).reduce((a, p) => a + p.v, 0), KINDS[i] || KINDS.other); else { const p = i == null ? top : ps[i]; say(p.v, p.n); }
    };
    const over = e => { const t = e.target.closest('[data-p]'), k = e.target.closest('[data-g]'); hot(t ? +t.dataset.p : k ? k.dataset.g : null); };
    follow(svg, key, over, () => hot(null));
    hot(null);
  }

  // Countries the map file names differently, or is too coarse to draw; the last ones are where companies are only registered
  const ON_MAP = { US: 'United States of America', CZ: 'Czechia', TR: 'Turkey', MK: 'Macedonia', BA: 'Bosnia and Herz.', DO: 'Dominican Rep.', MM: 'Myanmar', CI: 'Côte d\'Ivoire', PS: 'Palestine', CD: 'Dem. Rep. Congo' };
  const SAY = { TR: 'Turkey', HK: 'Hong Kong', MO: 'Macao', XX: 'Several countries', KY: 'Cayman Islands' };
  const NEAR = { HK: 'ASIA', SG: 'ASIA', MO: 'ASIA', BH: 'ME', MT: 'EU', LI: 'EU', JE: 'EU', GG: 'EU', IM: 'EU', FO: 'EU', MU: 'AF' };
  let dn = null, world = null, worldReq = null;
  const land = c => { if (SAY[c]) return SAY[c]; try { dn = dn || new Intl.DisplayNames(['en'], { type: 'region' }); return dn.of(c) || c; } catch (e) { return c; } };
  const REGION = { NA: 'NA', CA: 'LATAM', SA: 'LATAM', WE: 'EU', EE: 'EU', ME: 'ME', AF: 'AF', CN: 'ASIA', EA: 'ASIA', SE: 'ASIA', SAS: 'ASIA', CAS: 'ASIA', OC: 'OC' };
  const R_NAME = { NA: 'North America', LATAM: 'Latin America', EU: 'Europe', ME: 'Middle East', AF: 'Africa', ASIA: 'Asia', OC: 'Oceania' };
  function map(box, key) {
    const tot = F.countries.reduce((a, c) => a + c[1], 0), rows = F.countries.map(([c, v]) => ({ c, v: v / tot, n: land(c), on: ON_MAP[c] || land(c) })), hi = rows[0].v;
    const shade = v => ramp(1 - Math.pow(v / hi, 0.42) * 0.9), at = {}; rows.forEach(r => { at[r.on] = r; });
    const reg = {}; let g = '';
    world.c.forEach(c => { const r = at[c.n]; if (r) { r.reg = REGION[c.g]; } g += `<path d="${c.d}"${r ? ` fill="${shade(r.v)}" data-c="${r.c}"` : ''}/>`; });
    rows.forEach(r => { const k = r.reg || NEAR[r.c]; if (k) (reg[k] = reg[k] || { v: 0, l: [] }, reg[k].v += r.v, reg[k].l.push(r.c)); });
    const k = Math.min(2.05, world.w / Math.max(300, box.clientWidth) * 0.7);
    box.innerHTML = `<svg viewBox="0 0 ${world.w} ${world.h}" role="img" aria-label="${esc(rows.slice(0, 8).map(r => `${r.n} ${share(r.v)}`).join(', '))}">${g}${Object.entries(reg).filter(([, r]) => r.v >= 0.005).map(([id, r]) => `<g class="fd-pin" data-r="${id}" transform="translate(${world.a[id]}) scale(${k.toFixed(2)})"><rect x="-31" y="-16" width="62" height="32" rx="16"/><text y="6">${share(r.v)}</text></g>`).join('')}</svg>`;
    const MAX = 6, list = rows.length > MAX ? rows.slice(0, MAX - 1) : rows, rest = rows.slice(list.length);
    put(key, list.map(r => `<span class="fd-k" data-c="${r.c}"><i style="background:${r.on in at && r.reg ? shade(r.v) : '#cfd4dd'}"></i><em>${esc(r.n)}</em><b>${share(r.v)}</b></span>`).join('') + (rest.length ? `<span class="fd-k rest"><i></i><em>${rest.length} others</em><b>${share(rest.reduce((a, r) => a + r.v, 0))}</b></span>` : ''));
    const svg = box.firstChild, cap = $('fd-where');
    const hot = l => { svg.classList.toggle('on', !!l); svg.querySelectorAll('[data-c]').forEach(e => e.classList.toggle('cur', !!l && l.includes(e.dataset.c))); key.querySelectorAll('.fd-k').forEach(e => e.classList.toggle('off', !!l && !l.includes(e.dataset.c))); };
    const over = e => { const c = e.target.closest('[data-c]'), r = e.target.closest('[data-r]'); if (r) { hot(reg[r.dataset.r].l); cap.textContent = `${R_NAME[r.dataset.r]} ${share(reg[r.dataset.r].v)}`; } else if (c) { const q = rows.find(x => x.c === c.dataset.c); hot([q.c]); cap.textContent = `${q.n} ${share(q.v)}`; } else out(); };
    const out = () => { hot(null); cap.textContent = ''; };
    follow(svg, key, over, out);
  }
  const DUE = ['Under 1 year', '1–3', '3–5', '5–10', '10–20', 'Over 20'];
  function dueFig(id, H) {
    const tot = F.due.reduce((a, b) => a + b, 0);
    chart(id, b => K.cols(b, { items: DUE.map((l, i) => ({ l: b.clientWidth < 460 ? l.replace('Under 1 year', '<1').replace('Over 20', '20+') : l })), series: [{ v: F.due.map(v => v / tot || null), look: 'soft' }], top: i => F.due[i] / tot >= 0.0005 ? share(F.due[i] / tot) : '', H, label: 'Years until the bonds are paid back' }));
  }
  // A leveraged fund: what it owns and what its swaps add, up to 3 times its money
  function reach() {
    const x = F && F.times, s = F && F.swaps, own = x < 0 ? 0 : (F && F.own) || 0, all = Math.abs(s || 0) + own, on = !!x && !!s && Math.sign(s) === Math.sign(x) && Math.abs(all - Math.abs(x)) < 0.35 * Math.abs(x); show('fd-reach', on); if (!on) return false;
    const m = x < 0 ? '−' : '', t = `${m}${Math.abs(x)}×`, steps = Math.floor(Math.abs(x) + 0.01), top = Math.max(all, Math.abs(x));
    put($('fd-reach'), `<div class="fd-h"><h3>How it gets to ${t}</h3></div><div class="fd-rb" role="img" aria-label="${own ? `Owns ${pct(own)}, ` : ''}swaps ${m}${pct(Math.abs(s))}">${own ? `<i style="flex:${(own / top).toFixed(4)}"><b>${pct(own)}</b><span>${isBonds() ? 'Bonds' : 'Stocks'}</span></i>` : ''}<u style="flex:${(Math.abs(s) / top).toFixed(4)}"><b>${m}${pct(Math.abs(s))}</b><span>Swaps</span></u></div><div class="fd-rt" aria-hidden="true">${Array.from({ length: steps }, (_, i) => `<span style="left:${((i + 1) / top * 100).toFixed(2)}%">${m}${i + 1}×</span>`).join('')}</div><p>Swaps are deals with banks that pay ${x < 0 ? 'the opposite of ' : ''}the index’s move each day. Its cash backs them.</p>`);
    return true;
  }
  const inside = () => !!(F && F.mix && F.mix.some(([k, v]) => !['cash', 'swap', 'other'].includes(k) && v > 0.02));   // all cash behind swaps: no picture to draw
  function within() {
    const on = inside(), how = reach(); show('fd-in', on || how); show('fd-two', on); put($('fd-asof'), F && F.period ? [F.n ? `${F.n.toLocaleString('en-US')} ${F.n === 1 ? 'holding' : 'holdings'}` : '', day(F.period)].filter(Boolean).join(', ') : ''); if (!on) return;
    const ps = parts(), usa = ((F.countries.find(c => c[0] === 'US') || [])[1] || 0) / (F.countries.reduce((a, c) => a + c[1], 0) || 1), bonds = isBonds() && F.due.some(v => v > 0), right = bonds && usa > 0.6 ? 'due' : F.countries.length ? 'map' : '';
    $('fd-two').classList.toggle('n1', !right);
    put($('fd-lt'), bonds ? 'Who owes the money' : F.mix.length > 1 && F.mix[0][1] < 0.97 ? `Assets and ${oneSector() ? 'industries' : 'sectors'}` : oneSector() ? 'Industries' : 'Sectors');
    // more than one kind of asset: each with its total, its parts under it
    const kinds = [...new Set(ps.map(p => p.kind))], many = kinds.length > 1 && ps.length > kinds.length && ps.filter(p => p.kind !== kinds[0]).reduce((a, p) => a + p.v, 0) >= 0.03;
    const line = (p, i, sub) => `<span class="fd-k${sub || ''}" data-p="${i}"><i style="background:${p.c}"></i><em>${esc(p.n)}</em><b>${share(p.v)}</b></span>`;
    put($('fd-key'), !many ? ps.map((p, i) => line(p, i)).join('') : kinds.map(k => { const l = ps.map((p, i) => [p, i]).filter(x => x[0].kind === k); return l.length < 2 ? line(...l[0], ' hd') : `<span class="fd-k hd" data-g="${k}"><em>${KINDS[k]}</em><b>${share(l.reduce((a, x) => a + x[0].v, 0))}</b></span>${l.map(x => line(...x, ' sub')).join('')}`; }).join(''));
    chart('fd-ring', b => donut(b, ps, $('fd-key')));
    const x = F.times, t = x && `${Math.abs(x)}×`; put($('fd-note'), x && !how ? `The ${x < 0 ? '−' : ''}${t} comes from swaps: deals with banks that pay ${t} ${x < 0 ? 'the opposite of ' : ''}the day’s move. The cash backs them.` : ''); show('fd-note', !!x && !how);
    show('fd-rt-w', !!right);
    put($('fd-rt'), right === 'due' ? 'Years until it is paid back' : 'Countries');
    show('fd-map', right === 'map'); show('fd-ck', right === 'map'); show('fd-due', right === 'due');
    if (right === 'due') dueFig('fd-due', 300);
    if (right !== 'map') return;
    if (world) return chart('fd-map', b => map(b, $('fd-ck')));
    worldReq = worldReq || cx.getJSON('/data/world.json?v=7').then(j => { world = j; within(); }).catch(() => { show('fd-rt-w', false); $('fd-two').classList.add('n1'); });
  }

  // ── Top 10 ──────────────────────────────────────────────────────────────
  let quotes = null, quoteReq = false;
  const list = () => (F && F.top) || [], label = h => h.s ? `<b>${esc(h.s)}</b><em>${name(h.n)}</em>` : h.k === 'bond' ? `<b>${name(h.n)}</b><em>${bond(h)}</em>` : `<b class="nm">${name(h.n)}</b>`;
  const bond = h => [h.rate ? `${+h.rate.toFixed(2)}%` : '', h.due ? `due ${cx.date(h.due, { month: 'short', year: 'numeric' })}` : ''].filter(Boolean).join(', ');
  function top() {
    const l = list().slice(0, 10), on = l.length > 4; show('fd-top', on); if (!on) return;
    const sum = l.reduce((a, h) => a + h.w, 0), hi = l[0].w, more = F.n - l.length, own = Math.max(sum, F.own || 1), cash = 1 - own > 0.03 && kindShare('cash') > 0.03 ? 1 - own : 0, rest = cash ? own - sum : Math.max(0, 1 - sum), room = sum + (more > 0 ? rest : 0) + cash, wide = $('fd-bar').clientWidth || 900;
    put($('fd-top-n'), `They make up <b>${share(sum)}</b> of the fund`);
    // the fund on one bar: ten pieces, then all the others
    put($('fd-bar'), l.map((h, i) => `<i data-h="${i}" style="flex:${(h.w / room).toFixed(5)};background:${ramp(i / 12)}"></i>`).join('') + (more > 0 && rest > 0.005 ? `<u style="flex:${(rest / room).toFixed(5)}">${rest / room * wide > 100 ? `<span>${more.toLocaleString('en-US')} others</span>` : ''}</u>` : '') + (cash ? `<s style="flex:${(cash / room).toFixed(5)}">${cash / room * wide > 100 ? `<span>${pct(cash)} cash</span>` : ''}</s>` : ''));
    put($('fd-ten'), l.map((h, i) => { const q = quotes && h.s && quotes[h.s], c = q && fin(q.changePct) ? q.changePct / 100 : null, tag = h.s ? 'a' : 'div';
      return `<${tag}${h.s ? ` href="${link(h.s)}"` : ''} class="fd-r" data-h="${i}"><span class="fd-l">${label(h)}</span><span class="fd-t"><i style="width:${(h.w / hi * 100).toFixed(1)}%;background:${ramp(i / 12)}"></i></span><span class="fd-w">${pct(h.w, 1)}</span><span class="fd-c ${dir(c)}">${c == null ? '' : spct(c, 1)}</span></${tag}>`; }).join(''));
    $('fd-ten').classList.toggle('noc', !l.some(h => h.s));
    const syms = l.map(h => h.s).filter(Boolean);
    if (!quoteReq && syms.length) { quoteReq = true; cx.getJSON(`/api/quotes?symbols=${syms.map(encodeURIComponent).join(',')}`).then(j => { quotes = j; top(); }).catch(() => {}); }
  }
  function pair() {   // pointing at a piece of the bar finds its row, and the other way round
    const sec = $('fd-top'), on = e => { const t = e.target.closest('[data-h]'), i = t && t.dataset.h; sec.classList.toggle('on', !!t); sec.querySelectorAll('[data-h]').forEach(x => x.classList.toggle('cur', x.dataset.h === i)); };
    sec.addEventListener('pointerover', on); sec.addEventListener('pointerleave', () => sec.classList.remove('on'));
  }

  // ── The whole list ──────────────────────────────────────────────────────
  const STEP = 50; let shownN = STEP;
  function all() {
    const l = list(), on = l.length > 4; show('fd-all', on); if (!on) return;
    const hi = l[0].w, sec = l.some(h => h.sec), abroad = !isBonds() && F.countries.filter(c => c[0] !== 'US').reduce((a, c) => a + c[1], 0) > 0.25, b = isBonds(), rows = l.slice(0, shownN);
    put($('fd-all-n'), `${F.n.toLocaleString('en-US')} in all, ${day(F.period)}${F.today ? ', at today’s prices' : ''}`);
    put($('fd-tab'), `<thead><tr><th class="n"></th><th>Holding</th>${b ? '<th class="x">Interest</th><th class="x">Paid back</th>' : abroad ? '<th class="x">Country</th>' : sec ? '<th class="x">Sector</th>' : ''}<th class="w">Share of the fund</th></tr></thead><tbody>${rows.map((h, i) => `<tr><td class="n">${i + 1}</td><td>${h.s ? `<a class="fd-l" href="${link(h.s)}">${label(h)}</a>` : `<span class="fd-l">${b ? `<b>${name(h.n)}</b><em class="sm">${bond(h)}</em>` : label(h)}</span>`}</td>${b ? `<td class="x">${h.rate ? +h.rate.toFixed(3) + '%' : NA}</td><td class="x">${h.due ? cx.date(h.due, { month: 'short', year: 'numeric' }) : NA}</td>` : abroad ? `<td class="x">${h.c ? esc(land(h.c)) : ''}</td>` : sec ? `<td class="x">${esc(h.sec || '')}</td>` : ''}<td class="w"><span class="fd-t"><i style="width:${(h.w / hi * 100).toFixed(1)}%"></i></span><b>${pct(h.w, 2)}</b></td></tr>`).join('')}</tbody>`);
    const left = l.length - rows.length, un = F.n - l.length;
    put($('fd-all-more'), left > 0 ? `<button type="button" class="sk-read-more">Show ${Math.min(left, STEP * 2)} more</button>` : un > 0 ? `<span>${un.toLocaleString('en-US')} smaller ones, each under ${pct(l[l.length - 1].w, 2)}</span>` : '');
    const due = isBonds() && !!$('fd-due').hidden && F.due.some(v => v > 0); show('fd-due2-c', due); if (due) dueFig('fd-due2', 260);
  }

  // ── What $10,000 became ─────────────────────────────────────────────────
  const SINCE = { '1M': '1 month', '3M': '3 months', YTD: 'This year', '1Y': '1 year', '3Y': '3 years', '5Y': '5 years', '10Y': '10 years' };
  let retBy = null;
  function returns() {
    const g = F && F.growth, on = !!(g && g.since.length > 2 && Object.keys(g.starts).length); show('fd-ret', on); if (!on) return;
    const spans = ['1Y', '3Y', '5Y', '10Y', 'ALL'].filter(k => g.starts[k]), vs = g.against, put10 = v => '$' + Math.round(v * 1e4).toLocaleString('en-US');
    if (!spans.includes(retBy)) retBy = spans.includes('5Y') ? '5Y' : spans[spans.length - 1];
    const from = g.starts[retBy], long = retBy !== '1Y', all = g.path.filter(x => x[0] >= from), edge = new Date(new Date(all[all.length - 1][0]) - 366 * 864e5).toISOString().slice(0, 10);
    // the last year has more points than the ones before: thinned to the same pace
    let j = 0; const p = all.filter((x, i) => !long || x[0] < edge || i === all.length - 1 || j++ % 4 === 0), a = p[0], b0 = (p.find(x => x[2]) || [])[2], n = p.length - 1;
    const own = p.map(x => x[1] / a[1]), idx = p.map(x => vs && x[2] ? x[2] / b0 : null), M = {}; p.forEach((x, i) => { const m = x[0].slice(0, long ? 4 : 7); if (!(m in M)) M[m] = i; });
    const marks = Object.entries(M).slice(1).map(([m, i]) => [i, long ? m : cx.date(m + '-15', { month: 'short' })]), gain = v => v < -0.9945 ? '−' + Math.min(99.9, -v * 100).toFixed(1) + '%' : spct(v, Math.abs(v) < 0.0995 ? 1 : 0), chg = v => gain(v - 1);   // never quite all of it
    chart('fd-ret-f', b => { const small = b.clientWidth < 560, two = small && marks.length > 7 ? marks.filter((_, i) => i % 2) : marks;
      K.figure(b, { title: '$10,000 invested', tip: 'With every dividend put back into the fund. Past returns say nothing certain about the next ones.', right: spans.length < 2 ? '' : `<span class="kv-sw" role="group">${spans.map(k => `<button type="button" data-ret="${k}" aria-pressed="${k === retBy}" class="${k === retBy ? 'on' : ''}">${k === 'ALL' ? 'All' : k}</button>`).join('')}</span>`,
        read: i => { const k = i == null ? n : i; return [{ k: cx.SYM, sw: 'v', v: put10(own[k]), d: chg(own[k]), dc: dir(own[k] - 1) }, vs ? { k: vs, sw: 'g2', v: fin(idx[k]) ? put10(idx[k]) : NA, d: fin(idx[k]) ? chg(idx[k]) : '', dc: dir(idx[k] - 1) } : null, i == null ? { k: 'Biggest fall', v: gain(g.falls[retBy]) } : { k: 'On', v: small ? cx.date(p[k][0], { month: 'short', year: 'numeric' }) : day(p[k][0]) }]; },
        draw: (box, pick) => K.lines(box, { items: p.map(() => ({ l: '' })), series: [{ name: cx.SYM, v: own.map(v => v * 1e4), look: 'main' }].concat(vs ? [{ name: vs, v: idx.map(v => fin(v) ? v * 1e4 : null), look: 'past' }] : []), axis: v => money(v), fmt: v => money(v), marks: small && long ? two.map(([i, l]) => [i, `’${l.slice(2)}`]) : two, ends: false, zero: false, H: 262, label: `$10,000 in ${cx.SYM}${vs ? ` and in ${vs}` : ''}`, pick }) }); });
    const f = v => `<td class="${dir(v)}">${v == null ? NA : gain(v)}</td>`;
    put($('fd-ret-t'), `<thead><tr><th>Past</th><th>${esc(cx.SYM)}</th>${vs ? `<th>${esc(vs)}</th>` : ''}</tr></thead><tbody>${g.since.map(x => `<tr><td>${SINCE[x[0]]}</td>${f(x[1])}${vs ? f(x[2]) : ''}</tr>`).join('')}</tbody>`);
  }

  // ── A leveraged fund over a year ────────────────────────────────────────
  function lever() {
    const x = F && F.lever; show('fd-lev', !!x); if (!x) return;
    const n = x.days.length - 1, t = `${x.times}×`, M = {}; x.days.forEach((d, i) => { const m = d.slice(0, 7); if (!(m in M)) M[m] = i; });
    const marks = Object.entries(M).slice(1).map(([m, i]) => [i, cx.date(m + '-15', { month: 'short' })]);
    chart('fd-lev', b => K.figure(b, { title: `${t} a day isn’t ${t} a year`, tip: `It moves about ${t} what ${x.index_symbol} does each day, then starts over the next. Day after day the ups and downs work against it, so a year can end far from ${t}. Dividends are counted in both.`,
      read: i => { const k = i == null ? n : i; return [{ k: cx.SYM, sw: 'v', v: spct(x.fund[k]), c: dir(x.fund[k]) }, { k: x.index_symbol, sw: 'g2', v: spct(x.index[k]), c: dir(x.index[k]) }, { k: `${t} ${x.index_symbol}`, v: spct(x.index[k] * x.times) }]; },
      when: i => i == null ? 'Past year' : day(x.days[i]),
      draw: (box, pick) => K.lines(box, { items: x.days.map(() => ({ l: '' })), series: [{ name: cx.SYM, v: x.fund, look: 'main' }, { name: x.index_symbol, v: x.index, look: 'past' }], axis: v => pct(v), fmt: v => spct(v), marks: box.clientWidth < 560 ? marks.filter((_, i) => i % 2) : marks, ends: false, H: box.clientWidth < 460 ? 240 : 300, label: `${cx.SYM} and ${x.index_symbol} over the past year`, pick }) }));
  }

  // ── Similar funds ───────────────────────────────────────────────────────
  const SAME = { stocks: ['Same stocks', 'How much of the two funds’ money is in the same stocks, at the same weight.'], bonds: ['Alike', 'How closely the borrowers and the years to run match.'], countries: ['Same countries', 'How much of the two funds’ money is in the same countries.'] };
  const alikeOn = f => !!(f && f.alike && f.alike.rows.length > 2);
  function similar() {
    const on = alikeOn(F); show('fd-like', on); if (!on) return; $('sk-peers-card').hidden = true;
    const a = F.alike, me = { symbol: cx.SYM, name: (S.stock.name || '').replace(/\s+-\s+.*$/, ''), me: true, ...(a.me || {}) }, rows = [me, ...a.rows], fees = rows.map(r => r.fee).filter(fin), low = Math.min(...fees), w = SAME[a.by];
    put($('fd-like-t'), a.by ? 'Similar funds' : 'Related funds');
    put($('fd-like-b'), `<thead><tr><th>Fund</th>${w ? `<th class="sm"><span class="sk-dotted" tabindex="0" data-tip="${esc(w[1])}">${w[0]}</span></th>` : ''}<th>Yearly fee</th><th class="sz">Size</th><th>Past year</th></tr></thead><tbody>${rows.map(r => `<tr${r.me ? ' class="me"' : ''}><td><${r.me ? 'span' : `a href="${link(r.symbol)}"`} class="fd-l"><b>${esc(r.symbol)}</b><em>${esc(r.name)}</em></${r.me ? 'span' : 'a'}></td>${w ? `<td class="sm">${r.me ? '' : `<span class="fd-t"><i style="width:${(r.same * 100).toFixed(0)}%"></i></span><b>${pct(r.same)}</b>`}</td>` : ''}<td${w && r.fee === low && fees.filter(f => f === low).length < 3 ? ' class="low"' : ''}>${fin(r.fee) ? pct(r.fee, 2) : NA}</td><td class="sz">${r.size ? money(r.size) : NA}</td><td class="${dir(r.year)}">${fin(r.year) ? spct(r.year, Math.abs(r.year) < 0.0995 ? 1 : 0) : NA}</td></tr>`).join('')}</tbody>`);
  }

  // ── Dividends ───────────────────────────────────────────────────────────
  const EVERY = { 52: 'Paid every week', 12: 'Paid every month', 4: 'Paid every quarter', 2: 'Paid twice a year', 1: 'Paid once a year' };
  let divBy = 'each', divAll = false;
  const usd = v => '$' + v.toFixed(v < 0.1 ? 3 : v < 10 ? 3 : 2).replace(/(\.\d\d)0$/, '$1');
  function dividends() {
    const d = (F && F.dividends) || {}, rows = d.rows || [], now = Date.now(), age = x => (now - new Date(x[0] + 'T12:00:00')) / 864e5, on = rows.length > 2 && age(rows[0]) < 410; show('fd-div', on); if (!on) return;
    put($('fd-div-n'), EVERY[d.every] || '');
    const year = rows.filter(x => age(x) < 364).reduce((a, x) => a + x[1], 0), price = (S.live && S.live.price) || (S.stock.quote && S.stock.quote.price), y = price ? year / price : null;
    const by = {}; rows.forEach(([x, a]) => { by[x.slice(0, 4)] = (by[x.slice(0, 4)] || 0) + a; });
    const ys = Object.keys(by).sort(), first = rows[rows.length - 1][0].slice(0, 4), cut = rows.length >= 120, years = ys.filter(k => !(cut && k === first)).slice(-12), thisYear = String(new Date().getFullYear());
    if (years.length < 3) divBy = 'each';
    chart('fd-div-f', b => {
      const n = b.clientWidth < 460 ? 12 : 24, it = divBy === 'each' ? rows.slice(0, n).filter((x, i) => i < 4 || age(x) < 2200).reverse().map(([x, a]) => ({ l: cx.date(x, { month: 'short', year: '2-digit' }).replace(' ', ' ’'), t: day(x), v: a })) : years.map(k => ({ l: k, t: k === thisYear ? `${k} so far` : k, v: by[k] }));
      K.figure(b, { title: 'Paid a share', right: years.length < 3 ? '' : `<span class="kv-sw" role="group">${[['each', 'Each'], ['year', 'By year']].map(([k, l]) => `<button type="button" data-div="${k}" aria-pressed="${k === divBy}" class="${k === divBy ? 'on' : ''}">${l}</button>`).join('')}</span>`,
        read: i => i == null ? [{ k: 'Past 12 months', v: usd(year) }, y ? { k: 'Yield', v: pct(y, 2) } : null, y ? { k: 'On $10,000', v: '$' + Math.round(y * 1e4).toLocaleString('en-US'), d: 'a year' } : null] : [{ k: it[i].t, v: usd(it[i].v) }],
        draw: (box, pick) => K.cols(box, { items: it, series: [{ v: it.map(x => x.v), look: 'soft' }], axis: usd, H: 250, label: 'Dividends paid a share', pick }) });
    });
    const back = d.every && d.every < 50 ? d.every : 0, was = i => { const o = back && rows.slice(i + 1).find(r => Math.abs((new Date(rows[i][0]) - new Date(r[0])) / 864e5 - 365) < Math.min(26, 180 / back)); return o ? rows[i][1] / o[1] - 1 : null; };
    const SHOW = 6, l = divAll ? rows.slice(0, 60) : rows.slice(0, SHOW), cmp = l.some((_, i) => was(i) != null);
    put($('fd-div-t'), `<thead><tr><th><span class="sk-dotted" tabindex="0" data-tip="The ex-dividend date: own the fund before this day to get the payment.">Own it before</span></th><th>Paid a share</th>${cmp ? '<th>In a year</th>' : ''}</tr></thead><tbody>${l.map((x, i) => `<tr><td>${day(x[0])}</td><td>${usd(x[1])}</td>${cmp ? `<td class="${dir(was(i))}">${was(i) == null ? '' : spct(was(i))}</td>` : ''}</tr>`).join('')}</tbody>`);
    put($('fd-div-more'), rows.length > SHOW ? `<button type="button" class="sk-read-more">${divAll ? 'Show fewer' : 'Show earlier ones'}</button>` : '');
  }

  // ── Fund size, money in and out ─────────────────────────────────────────
  const flowsOn = f => !!(f && f.flows && f.flows.length > 5);
  function size() {
    const on = flowsOn(F); show('fd-money', on); if (!on) return;
    const l = F.flows.slice(-24), last = l[l.length - 1][0], next = m => { const [y, k] = m.split('-').map(Number); return k === 12 ? `${y + 1}-01` : `${y}-${String(k + 1).padStart(2, '0')}`; };
    // reported months, then the ones not reported yet, then today
    const it = l.map(x => ({ m: x[0], v: x[3] })), now = (F.alike && F.alike.me && F.alike.me.size) || (S.prof && S.prof.stats && S.prof.stats.net_assets), nm = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()).slice(0, 7);
    if (now && last < nm) { let m = next(last); while (m < nm && it.length < 40) { it.push({ m, v: null }); m = next(m); } it.push({ m: nm, v: now, now: true }); }
    const n = it.length - 1, ago = it.length > 12 ? it[n - 12].v : null, short = m => cx.date(m + '-15', { month: 'short', year: '2-digit' }).replace(' ', ' ’'), known = it.filter(x => fin(x.v)).length;
    show('fd-size', known > 5); $('fd-money').classList.toggle('n1', known <= 5);
    if (known > 5) chart('fd-size', b => K.figure(b, { title: 'Fund size', tip: 'The value of everything the fund holds. Months are from its reports to the SEC, the last point is today.',
      read: i => { const r = it[i == null ? n : i]; return [{ k: 'Net assets', v: fin(r.v) ? money(r.v) : NA, d: i == null && ago ? `${spct(r.v / ago - 1)} in a year` : fin(r.v) ? '' : 'not reported yet', dc: i == null && ago ? dir(r.v / ago - 1) : '' }]; }, when: i => i == null && it[n].now ? 'Today' : mon(it[i == null ? n : i].m),
      draw: (box, pick) => K.lines(box, { items: it.map(x => ({ l: short(x.m) })), series: [{ v: it.map(x => x.v), look: 'main' }], axis: v => money(v), fmt: v => money(v), ends: false, H: 260, label: 'Net assets by month', pick }) }));
    const yr = l.slice(-12), tot = yr.reduce((a, x) => [a[0] + x[1], a[1] + x[2]], [0, 0]);
    chart('fd-flow', b => K.figure(b, { title: 'Money in and out', tip: 'What investors put into the fund and took out, from its reports to the SEC. They come out about two months after the fact.',
      read: i => { const [a, o] = i == null ? tot : [l[i][1], l[i][2]]; return [{ k: a >= o ? 'Net in' : 'Net out', v: money(Math.abs(a - o)), c: a >= o ? 'up' : 'dn' }, { k: 'In', v: money(a) }, { k: 'Out', v: money(o) }]; }, when: i => i == null ? `${yr.length} months to ${mon(last)}` : mon(l[i][0]),
      draw: (box, pick) => K.cols(box, { items: l.map(x => ({ l: short(x[0]) })), series: [{ v: l.map(x => x[1] - x[2]), look: 'move' }], axis: v => money(v), H: 260, label: 'Money in minus money out by month', pick }) }));
  }

  // ── Driver ──────────────────────────────────────────────────────────────
  function render() {
    if (!cx) return; S = cx.get(); F = S.fund; if (!F || !S.stock) return;
    [within, top, all, returns, lever, similar, dividends, size].forEach(f => { try { f(); } catch (e) { console.error('[stock-fund]', f.name, e); } });
  }
  window.KeynFund = {
    init(c) {
      cx = c; pair();
      $('fd-div').addEventListener('click', e => {
        const b = e.target.closest('[data-div]'), m = e.target.closest('#fd-div-more button');
        if (b) { divBy = b.dataset.div; dividends(); if (e.detail === 0) $('fd-div').querySelector('.kv-sw .on').focus(); } else if (m) { divAll = !divAll; dividends(); }
      });
      $('fd-ret').addEventListener('click', e => { const b = e.target.closest('[data-ret]'); if (b) { retBy = b.dataset.ret; returns(); if (e.detail === 0) $('fd-ret').querySelector('.kv-sw .on').focus(); } });
      $('fd-all-more').addEventListener('click', e => { if (e.target.closest('button')) { shownN += STEP * 2; all(); } });
    },
    render, alikeOn, flowsOn,
    holdings: () => list().length > 4,
    draw() { Object.entries(drawn).forEach(([id, fn]) => { const b = $(id); if (b && b.offsetParent) try { fn(b); } catch (e) { console.error('[stock-fund]', id, e); } }); },
  };
})();
