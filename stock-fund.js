/**
 * Stock page: what only a fund has. Data: /api/stock/<sym>/fund (funds.py), S.prof.fund. Pages of window.KeynPages (stock-pages.js):
 *
 *   Overview      its biggest holdings as cards (a ribbon where they aren't stocks we cover), a dial for its fee and one
 *                 for its swings, and the funds that hold the same. stock-overview.js draws the money in and out
 *   Holdings      what the money is in, as ribbons: sectors, countries, who owes its bonds, how a 3x fund gets to 3x;
 *                 the biggest holdings as circles, and the whole list
 *   Performance   what $10,000 became beside the S&P 500, a 3x fund against its index, and the dividends
 *
 * Holdings come from the company's own daily file where it has one, else from the fund's report to the SEC, as does the money
 * in and out; those are months behind: each section says of when. A section with nothing to say stays hidden.
 */
(function () {
  'use strict';
  const { $, chart, put, show, pct, spct, fin, state, add, list, river, circles } = window.KeynPages.kit;
  const K = window.KeynKit, { topline, graphs, shade } = window.KeynViews.parts, NA = '–';
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), esc = s => state.cx.esc(s), dir = v => K.dir(v);
  let F = null;
  const share = v => v > 0 && v < 0.0005 ? '<0.1%' : pct(v, v < 0.0995 || (v > 0.99 && v < 0.9995) ? 1 : 0), day = (d, o) => cx.date(d, o), MY = { month: 'short', year: 'numeric' };
  const plain = s => String(s || '').replace(/\s*\(The\)$/i, '').replace(/ - (Class|New York) .*$| Series [A-Z]$/i, '').replace(/,? (Inc|Corp|Corporation|Incorporated|Company|Co|Ltd|Limited|plc|PLC|N\.?V|S\.?A|AG|SE|Holdings|Common Stock|PBC)\.?$/i, '').replace(/( &| and|[.,])$/i, '').replace(/ (Of|And|The) (?=\S)/g, x => x.toLowerCase());
  const link = s => `stock.html?s=${encodeURIComponent(s)}`, sw = (cur, l, attr, what) => `<span class="kv-sw" role="group" aria-label="${what}">${l.map(([k, n]) => `<button type="button" data-${attr}="${k}" aria-pressed="${k === cur}" class="${k === cur ? 'on' : ''}">${n}</button>`).join('')}</span>`;
  const held = () => (F && F.top) || [], kindShare = k => ((F.mix || []).find(m => m[0] === k) || [])[1] || 0, isBonds = () => kindShare('bond') >= 0.7;

  // ── What the money is in ────────────────────────────────────────────────
  const KINDS = { stock: 'Stocks', bond: 'Bonds', cash: 'Cash', swap: 'Swaps', note: 'Income notes', commodity: 'Commodities', property: 'Property', other: 'Other' };
  const OWES = { treasury: 'US Treasuries', agency: 'US agencies', mortgage: 'Mortgages', corporate: 'Companies', muni: 'States and cities', foreign: 'Other countries', asset: 'Loans and cards', other: 'Others' };
  const DUE = ['Within a year', '1 to 3 years', '3 to 5 years', '5 to 10 years', '10 to 20 years', 'Over 20 years'];
  // our sector names as Yahoo's fund data has them (funds.py)
  const SECTOR = { 'Consumer Cyclical': 'Consumer cyclical', 'Consumer Defensive': 'Consumer staples', 'Communication Services': 'Communication', 'Basic Materials': 'Materials', Financial: 'Financials', 'Financial Services': 'Financials', 'Real Estate': 'Real estate' };
  // Yahoo's "Semiconductor Equipment & Materials", "Oil & Gas E&P", "REIT - Specialty", "Banks - Regional" as one would say them
  const TRADE = { 'Semiconductor Equipment & Materials': 'Chip equipment', 'Oil & Gas Integrated': 'Oil majors', 'Oil & Gas E&P': 'Oil producers', 'Oil & Gas Midstream': 'Pipelines', 'Oil & Gas Refining & Marketing': 'Refining', 'Oil & Gas Equipment & Services': 'Oilfield services', 'Drug Manufacturers - General': 'Big pharma', 'Software - Infrastructure': 'Infrastructure software', 'Software - Application': 'Application software', 'Internet Content & Information': 'Internet content', 'Banks - Diversified': 'Big banks', 'Banks - Regional': 'Regional banks' };
  const trade = n => TRADE[n] || (([a, b]) => { b = b && b !== 'Diversified' ? `${b} ${/^REIT/.test(a) ? 'REITs' : a}` : a; return b.split(' ').map((w, i) => i && !/^[A-Z]{2}|^[^A-Za-z]/.test(w) ? w.toLowerCase() : w).join(' '); })(n.split(' - '));
  const SAY = { TR: 'Turkey', HK: 'Hong Kong', MO: 'Macao', XX: 'Several countries', KY: 'Cayman Islands' }; let dn = null;
  const land = c => { if (SAY[c]) return SAY[c]; try { dn = dn || new Intl.DisplayNames(['en'], { type: 'region' }); return dn.of(c) || c; } catch (e) { return c; } };
  const the = c => `${/^(US|GB|NL|PH|AE|CZ|BS|KY|DO|MH|XX)$/.test(c) && c !== 'XX' ? 'the ' : ''}${c === 'XX' ? 'several countries' : land(c)}`, low = s => /^[A-Z]{2}|^US /.test(s) ? s : s[0].toLowerCase() + s.slice(1);
  // the biggest holdings of a part, by name
  const in_ = f => [...new Set(held().filter(f).slice(0, 14).map(h => plain(h.n)))];

  // What can be said about it: [key, name, rows, title]. rows: [{ l, v: share, who, say: the name in a sentence }]
  const MAX = 6;
  function few(rows, rest = 'others') {   // the small ones on one row
    rows = rows.filter(r => r.v >= 0.0005); if (rows.length <= MAX) return rows;
    const cash = rows.filter(r => r.l === 'Cash' && r.v > 0.02), n = MAX - 1 - cash.length, minor = x => x.l === OWES.other || x.l === 'Cash';   // cash is never one of the others
    rows = [...rows.filter(r => !minor(r)), ...rows.filter(r => minor(r) && !cash.includes(r))];
    const more = rows.slice(n), v = more.reduce((a, r) => a + r.v, 0); return [...rows.slice(0, n), ...cash, { l: `${more.length} ${rest}`, v, who: more.map(r => r.l), last: true }];
  }
  function parts() {
    const sec = ((state.S.prof && state.S.prof.fund && state.S.prof.fund.sectors) || []), ind = F.industries || [], one = (!sec.length || sec[0][1] >= 0.85) && ind.length > 1, out = [];
    // names only where we know the sector of most of the money, or a foreign fund's would all be its few American ones
    const sum = f => held().filter(f).reduce((a, h) => a + h.w, 0), most = sum(() => true) * 0.7, bySec = sum(h => h.sec) > most, byInd = sum(h => h.ind) > most;
    const spread = (v, l) => { const tot = l.reduce((a, x) => a + x.v, 0); return l.map(x => ({ ...x, v: x.v / tot * v })); };
    (F.mix || []).forEach(([k, v]) => {
      if (k === 'stock' && one) out.push(...spread(v, ind.map(([n, w]) => ({ l: trade(n), v: w, who: byInd ? in_(h => h.ind === n) : [] }))));   // a sector fund: one sector says nothing
      else if (k === 'stock' && sec.length) out.push(...spread(v, sec.map(([n, w]) => ({ l: n, v: w, who: bySec ? in_(h => (SECTOR[h.sec] || h.sec) === n) : [] }))));
      else if (k === 'bond' && (F.issuers || []).length) out.push(...spread(v, F.issuers.map(([o, w]) => ({ l: OWES[o] || OWES.other, v: w, who: [] }))));
      else out.push({ l: KINDS[k] || KINDS.other, v, who: k === 'cash' ? [] : in_(h => h.k === k), plain: true });
    });
    return { one, rows: out.sort((a, b) => (a.l === 'Cash') - (b.l === 'Cash') || b.v - a.v) };
  }
  const real = () => !!(F.mix && F.mix.some(([k, v]) => !['cash', 'swap', 'other'].includes(k) && v > 0.02));   // all cash behind swaps, or other funds: no sectors
  function looks() {
    const out = [], sym = cx.SYM, lead = (rows, t) => { const top = rows.filter(r => !r.last && r.l !== 'Cash').reduce((a, r) => !a || r.v > a.v ? r : a, null) || rows[0]; return t(top); };
    if (real()) {
      const { one, rows } = parts(), r = few(rows), bonds = isBonds();
      if (r.length > 1 || bonds) out.push(['in', bonds ? 'Borrowers' : one ? 'Industries' : 'Sectors', r, lead(r, x => `${share(x.v)} of ${sym} is in *${low(x.say || x.l)}*`)]);
      const t = (F.countries || []).reduce((a, c) => a + c[1], 0), c = few((F.countries || []).map(([k, v]) => ({ l: land(k), say: the(k), v: v / t, who: in_(h => h.c === k) })));
      if (c.length > 1 && c[0].v < 0.98) out.push(['land', 'Countries', c, `${share(c[0].v)} of ${sym} is in *${c[0].say}*`]);
      const d = (F.due || []).reduce((a, b) => a + b, 0);
      if (bonds && d > 0) { const l = DUE.map((n, i) => ({ l: n, v: F.due[i] / d, who: [] })).filter(x => x.v >= 0.0005); out.push(['due', 'Paid back', l, lead(l, x => `${share(x.v)} of ${sym} is paid back ${/^Over/.test(x.l) ? 'after *20 years*' : /^Within/.test(x.l) ? '*within a year*' : `in *${x.l}*`}`)]); }
    } else if (held().length > 1 && kindShare('other') > 0.5) { const r = few([...held().map(h => ({ l: plain(h.n), v: h.w, who: [], say: plain(h.n) }))]); out.push(['in', 'Funds', r, `${share(r[0].v)} of ${sym} is in *${r[0].l}*`]); }
    // a leveraged fund: what it owns and what its swaps add, up to 3 times its money
    const x = F.times, s = F.swaps, own = x < 0 ? 0 : F.own || 0, all = Math.abs(s || 0) + own, m = x < 0 ? '−' : '';
    if (x && s && Math.sign(s) === Math.sign(x) && Math.abs(all - Math.abs(x)) < 0.35 * Math.abs(x)) out.push(['times', `How it gets to ${m}${Math.abs(x)}×`, [...(own > 0.005 ? [{ l: isBonds() ? 'Bonds' : 'Stocks', v: own, who: in_(h => h.k !== 'cash') }] : []), { l: 'Swaps', v: Math.abs(s), neg: x < 0, who: [`Deals with banks that pay ${x < 0 ? 'the opposite of ' : ''}the index’s move each day`] }], `Swaps take ${sym} to *${m}${Math.abs(x)}×* its index each day`]);
    return out;
  }
  let look = 'in';
  function ribbon(page, box, l, cur, whole) {
    const [, , rows, title] = l.find(x => x[0] === cur) || l[0], n = rows.length, key = (l.find(x => x[0] === cur) || l[0])[0];
    const right = l.length > 1 && whole ? sw(key, l, 'look', 'What to show') : '';
    river(page, box, topline(title, '', 'v', right), { k: key === 'times' ? 'Each day' : F.n === 1 ? 'Holding' : 'Holdings', v: key === 'times' ? `${F.times < 0 ? '−' : ''}${Math.abs(F.times)}×` : F.n ? F.n.toLocaleString('en-US') : NA, s: F.period ? `As of <em>${day(F.period)}</em>` : '' },
      rows.map((r, i) => ({ l: esc(r.l), who: r.who, v: `${r.neg ? '−' : ''}${share(r.v)}`, n: r.v, c: r.last || r.l === 'Cash' ? 'var(--k-g)' : shade(i, Math.max(n, 5)) })));
    box.querySelector('.ow-r').classList.toggle('bare', !rows.some(r => r.who.length));
  }
  function within() {
    const l = looks(); show('fd-in', l.length > 0); if (l.length) ribbon('holdings', $('fd-in-b'), l, look, true);
  }

  // ── The biggest holdings ────────────────────────────────────────────────
  let lines = null, linesReq = false;
  const covered = () => held().slice(0, 10).filter(h => h.s);
  function top() {   // on the Overview: cards to the stocks' own pages, or what the money is in
    const l = covered(), cards = l.length > 5, r = cards ? [] : looks(); show('fd-top', cards || r.length > 0); show('fd-top-h', cards); show('fd-top-c', cards); show('fd-top-r', !cards); if (!cards) { if (r.length) ribbon('overview', $('fd-top-r'), r, r[0][0], false); return; }
    K.cards($('fd-top-c'), l.map(h => { const p = lines && lines[h.s], g = p ? p[p.length - 1] / p[0] - 1 : null; return { sym: h.s, name: plain(h.n), v: pct(h.w, 1), s: g == null ? '' : spct(g), pic: p ? K.race(p) : '' }; }));
    if (!linesReq) { linesReq = true; cx.getJSON(`/api/lines?symbols=${l.map(h => encodeURIComponent(h.s)).join(',')}`).then(j => { lines = j; top(); }).catch(() => {}); }
  }
  function biggest() {
    const l = held().slice(0, 25), on = l.length > 9 && !isBonds(); show('fd-big', on); if (!on) return;
    put($('fd-big-t'), `<h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr(`The ${l.length} biggest holdings. The larger the circle, the more of the fund’s money is in it.`)}>${K.said(`The 10 biggest holdings are *${pct(l.slice(0, 10).reduce((a, h) => a + h.w, 0))}* of ${cx.SYM}`, 'v')}</span></h2>`);
    chart('holdings', 'fd-big-c', b => circles(b, l.slice(0, b.clientWidth < 620 ? 15 : 25).map(h => ({ n: plain(h.n), v: h.w, p: pct(h.w, 1), c: 'v', s: h.s, tip: `<b>${esc(plain(h.n))}</b><span>${pct(h.w, 2)} of the fund</span><small>${esc([h.s, h.sec ? SECTOR[h.sec] || h.sec : h.c ? land(h.c) : ''].filter(Boolean).join(', '))}</small>` })), `The biggest holdings by their share of the fund. The largest is ${plain(l[0].n)} with ${pct(l[0].w, 1)}`));
  }
  let listed = null;
  function every() {
    const l = held(), on = l.length > 1; show('fd-all', on); if (!on || listed === F) return; listed = F;
    const b = isBonds(), abroad = !b && (F.countries || []).filter(c => c[0] !== 'US').reduce((a, c) => a + c[1], 0) > 0.25, sec = l.some(h => h.sec), un = F.n - l.length, due = h => h.due ? day(h.due, MY) : NA;
    const nm = h => h.s ? `<b><a class="ot-a" href="${link(h.s)}">${esc(plain(h.n))}</a></b><small>${esc(h.s)}</small>` : `<b>${esc(plain(h.n))}</b>${b && h.due ? `<small class="os">due ${due(h)}</small>` : ''}`;
    const cols = [['Holding', h => plain(h.n).toLowerCase(), nm, 'n'], ...(b ? [['Interest', h => h.rate || null, h => h.rate ? `${+h.rate.toFixed(3)}%` : NA], ['Paid back', h => h.due || null, due, 'om']] : abroad ? [['Country', h => h.c ? land(h.c) : null, h => h.c ? esc(land(h.c)) : NA]] : sec ? [['Sector', h => h.sec ? SECTOR[h.sec] || h.sec : null, h => h.sec ? esc(SECTOR[h.sec] || h.sec) : NA]] : []), ['Share', h => h.w, h => `<b>${pct(h.w, 2)}</b>`]]; cols.cls = b ? 'hd b' : cols.length < 3 ? 'hd s' : 'hd';
    list($('fd-all'), { title: 'Every holding', find: 'Find a holding', kinds: [['', 'All']], cols, by: [cols.length - 1, -1], rows: () => l.map(h => ({ ...h, find: `${h.n} ${h.s || ''} ${h.sec ? SECTOR[h.sec] || h.sec : ''} ${h.c ? land(h.c) : ''}`.toLowerCase() })),
      tip: `As of ${day(F.period)}${F.today ? ', brought to today’s prices' : ''}.${un > 0 ? ` These are the ${l.length} biggest of ${F.n.toLocaleString('en-US')}. The others are each under ${pct(l[l.length - 1].w, 2)}.` : ''}` });
  }

  // ── Fee and swings ──────────────────────────────────────────────────────
  // Both on the five stretches of the other dials, worst to best. Limits: the yearly fee, and how far a normal year swings
  const FEE = [[0.0075, 'Very high'], [0.005, 'High'], [0.0025, 'Average'], [0.001, 'Low'], [0, 'Very low']], SWING = [[0.3, 'Very high'], [0.2, 'High'], [0.12, 'Moderate'], [0.06, 'Low'], [0, 'Very low']];
  const at = (v, T, max) => { const k = T.findIndex(x => v >= x[0]), hi = k ? T[k - 1][0] : max; return { word: T[k][1], at: k + Math.max(0.02, Math.min(0.98, (hi - v) / (hi - T[k][0]))) }; };
  function swing() {   // the past year's ups and downs, as a yearly figure; the path has a point for every second day
    const p = (F && F.growth && F.growth.path) || []; if (p.length < 60) return null;
    const from = new Date(new Date(p[p.length - 1][0]) - 366 * 864e5).toISOString().slice(0, 10), y = p.filter(x => x[0] >= from).slice(0, -1), r = y.slice(1).map((x, i) => Math.log(x[1] / y[i][1])); if (r.length < 60) return null;
    const m = r.reduce((a, v) => a + v, 0) / r.length; return Math.sqrt(r.reduce((a, v) => a + (v - m) ** 2, 0) / (r.length - 1) * r.length);
  }
  const feeOf = () => (F && F.alike && F.alike.me && F.alike.me.fee) ?? ((state.S.prof && state.S.prof.fund) || {}).fee;
  const dials = () => { const f = feeOf(), s = F ? swing() : null; return { fee: fin(f) ? at(f, FEE, 0.015) : null, swing: fin(s) ? at(s, SWING, 0.6) : null }; };

  // ── Similar funds ───────────────────────────────────────────────────────
  const SAME = { stocks: ['Same stocks', 'How much of the two funds’ money is in the same stocks, at the same weight.'], bonds: ['Alike', 'How closely the borrowers and the years to run match.'], countries: ['Same countries', 'How much of the two funds’ money is in the same countries.'] };
  const alikeOn = f => !!(f && f.alike && f.alike.rows.length > 2);
  function similar() {
    const on = alikeOn(F); show('fd-like', on); if (!on) return; $('sk-peers-card').hidden = true;
    const a = F.alike, w = SAME[a.by], rows = [{ symbol: cx.SYM, name: (state.S.stock.name || '').replace(/\s+-\s+.*$/, ''), me: true, ...(a.me || {}) }, ...a.rows], em = v => fin(v) ? `<em class="${dir(v)}">${spct(v)}</em>` : NA;
    const head = [['Fund', 'n'], ...(w ? [[`<span class="sk-dotted"${cx.tipAttr(w[1])}>${w[0]}</span>`]] : []), ['Yearly fee'], ['Size', 'om'], ['Past year']];
    put($('fd-like'), `<div class="sk-sec-hdr"><h2 class="sk-sec-title">${w ? 'Similar funds' : 'Related funds'}</h2></div><div class="ot lk${w ? '' : ' s'}"><div class="ot-h">${head.map(([l, c = '']) => `<span class="${c}">${l}</span>`).join('')}</div>${rows.map(r => `<div class="ot-r${r.me ? ' me' : ''}"><span class="n"><b>${r.me ? esc(r.symbol) : `<a class="ot-a" href="${link(r.symbol)}">${esc(r.symbol)}</a>`}</b><small>${esc(r.name)}</small></span>${w ? `<span>${r.me ? '' : pct(r.same)}</span>` : ''}<span><b>${fin(r.fee) ? pct(r.fee, 2) : NA}</b></span><span class="om">${r.size ? K.money(r.size) : NA}</span><span>${em(r.year)}</span></div>`).join('')}</div>`);
  }

  // ── Performance: what $10,000 became ────────────────────────────────────
  const SINCE = { '1M': '1 month', '3M': '3 months', YTD: 'This year', '1Y': '1 year', '3Y': '3 years', '5Y': '5 years', '10Y': '10 years' };
  let span = null;
  const gain = v => v < -0.9945 ? '−' + Math.min(99.9, -v * 100).toFixed(1) + '%' : K.spct(v, Math.abs(v) < 0.0995 ? 1 : 0);   // never quite all of it
  const em = v => v == null ? NA : `<em class="${dir(v)}">${gain(v)}</em>`;
  function returns() {
    const g = F.growth, coin = state.cx.isCoin, on = !!(g && g.since.length > 2 && Object.keys(g.starts).length); show('fd-ret', on); if (!on) return;
    const spans = ['1Y', '3Y', '5Y', '10Y', 'ALL'].filter(k => g.starts[k]), vs = g.against, usd = v => '$' + Math.round((1 + v) * 1e4).toLocaleString('en-US'), sym = cx.TK;
    if (!spans.includes(span)) span = spans.includes('5Y') ? '5Y' : spans[spans.length - 1];
    const from = g.starts[span], long = span !== '1Y', all = g.path.filter(x => x[0] >= from), edge = new Date(new Date(all[all.length - 1][0]) - 366 * 864e5).toISOString().slice(0, 10);
    // the last year has more points than the ones before: thinned to the same pace
    let j = 0; const p = all.filter((x, i) => !long || x[0] < edge || i === all.length - 1 || j++ % 4 === 0), b0 = (p.find(x => x[2]) || [])[2], own = p.map(x => x[1] / p[0][1] - 1), idx = p.map(x => vs && x[2] ? x[2] / b0 - 1 : null);
    const row = g.since.find(x => x[0] === span), a = row ? row[1] : own[own.length - 1], b = row ? row[2] : idx.filter(fin).pop(), years = row ? Math.max(1, parseInt(span, 10)) : Math.max(1, (new Date(p[p.length - 1][0]) - new Date(from)) / 864e5 / 365.25), per = v => Math.pow(1 + v, 1 / years), d = vs && fin(b) ? per(a) - per(b) : null;   // the gap in a normal year
    const time = row ? `over ${SINCE[span]}` : `since ${day(from, MY)}`, word = d == null ? null : d > 0.01 ? ['better', 'good'] : d < -0.01 ? ['worse', 'bad'] : ['about as well', 'ok'], other = vs === 'S&P 500' ? 'the S&P 500' : vs;
    put($('fd-ret-t'), word ? topline(`${sym} did *${word[0]}* ${word[0] === 'about as well' ? 'as' : 'than'} ${other} ${time}`, '', word[1], spans.length > 1 ? sw(span, spans.map(k => [k, k === 'ALL' ? 'All' : k]), 'ret', 'How far back') : '')
      : topline(`${sym} *${a >= 0 ? 'made' : 'lost'} money* ${time}`, '', a >= 0 ? 'good' : 'bad', spans.length > 1 ? sw(span, spans.map(k => [k, k === 'ALL' ? 'All' : k]), 'ret', 'How far back') : ''));
    let was = ''; const items = p.map((x, i) => { const m = x[0].slice(0, long ? 4 : 7), l = m !== was && i ? long ? `’${m.slice(2)}` : day(m + '-15', { month: 'short' }) : ''; was = m; return { l, t: day(x[0]) }; });
    graphs('performance', 'fd-ret-g', 'fr', [{ key: 'ten', name: '$10,000 invested', word: `Biggest fall ${gain(g.falls[span])}`, tone: '', say: `${coin ? 'The S&P 500 with its dividends put back in.' : 'With every dividend put back into the fund.'} Past returns say nothing certain about the next ones.`, card: [], g: { H: 300, dates: true, fmt: usd, items, lines: [{ n: sym, c: 'v', v: own }, ...(vs ? [{ n: vs, c: 'g', v: idx }] : [])] } }]);
    put($('fd-ret-l'), table(['Past', sym, ...(vs ? [vs] : [])], g.since.map(x => [SINCE[x[0]], em(x[1]), ...(vs ? [em(x[2])] : [])])));
  }
  const table = (head, rows) => `<div class="ot pf c${head.length}"><div class="ot-h">${head.map((h, i) => `<span class="${i ? '' : 'n'}">${h}</span>`).join('')}</div>${rows.map(r => `<div class="ot-r">${r.map((c, i) => `<span class="${i ? '' : 'n'}">${c}</span>`).join('')}</div>`).join('')}</div>`;

  // ── A leveraged fund over a year ────────────────────────────────────────
  function lever() {
    const x = F.lever; show('fd-lev', !!x); if (!x) return;
    const n = x.days.length - 1, t = `${x.times}×`; let was = '';
    put($('fd-lev-t'), topline(`${t} a day is not *${t} a year*`, '', 'bad', 'Past year'));
    const items = x.days.map((d, i) => { const m = d.slice(0, 7), l = m !== was && i ? day(m + '-15', { month: 'short' }) : ''; was = m; return { l, t: day(d) }; });
    graphs('performance', 'fd-lev-g', 'fl', [{ key: 'lev', name: `${cx.SYM} against ${x.index_symbol}`, word: '', tone: '', say: `It moves about ${t} what ${x.index_symbol} does each day, then starts over the next. Day after day the ups and downs work against it, so a year can end far from ${t}. Dividends are counted in both.`, card: [],
      g: { H: 260, dates: true, fmt: v => spct(v), items, key: [['v', cx.SYM, spct(x.fund[n])], ['g', x.index_symbol, spct(x.index[n])], ['', `${t} ${x.index_symbol} would be`, spct(x.index[n] * x.times)]], lines: [{ n: cx.SYM, c: 'v', v: x.fund }, { n: x.index_symbol, c: 'g', v: x.index }] } }]);
  }

  // ── Dividends ───────────────────────────────────────────────────────────
  const EVERY = { 52: 'Paid every week', 12: 'Paid every month', 4: 'Paid every quarter', 2: 'Paid twice a year', 1: 'Paid once a year' };
  const usd = v => '$' + v.toFixed(v < 10 ? 3 : 2).replace(/(\.\d\d)0$/, '$1');
  function dividends() {
    const d = F.dividends || {}, rows = d.rows || [], now = Date.now(), age = x => (now - new Date(x[0] + 'T12:00:00')) / 864e5, on = rows.length > 2 && age(rows[0]) < 410; show('fd-div', on); if (!on) return;
    const sum = (a, b) => rows.filter(x => age(x) >= a && age(x) < b).reduce((t, x) => t + x[1], 0), oldest = age(rows[rows.length - 1]), q = state.S.stock.quote || {}, price = (state.S.live && state.S.live.price) || q.price;
    // a mutual fund: the newest payment can be weeks late in the figures, so a year is its last payments, not the last 12 months. Most
    // also pay out, once a year, what they gained by selling: with that in, the payments say nothing about the dividend
    const mutual = state.S.stock.mutual, times = mutual && d.every && d.every < 50 && rows.length >= d.every ? d.every : 0, lot = k => rows.slice(k * times, (k + 1) * times).reduce((t, x) => t + x[1], 0);
    const year = times ? lot(0) : sum(-400, 364), known = mutual ? (state.S.prof && state.S.prof.fund || {}).yield : null, gains = mutual && price && year / price > (known || 0) + 0.005, y = gains || !price ? null : mutual && known != null ? known : year / price;
    // over three years, a shorter record over one; payouts of funds are uneven, so small moves count as steady
    const back = oldest > 1455 ? 3 : oldest > 728 ? 1 : 0, then = !back ? 0 : times ? lot(back) : sum(364 * back, 364 * (back + 1)), g = then > 0 && !gains ? Math.pow(year / then, 1 / back) - 1 : null, way = !fin(g) ? null : g > 0.02 ? ['rising', 'good'] : g < -0.03 ? ['falling', 'bad'] : ['steady', 'good'];
    put($('fd-div-t'), topline(gains ? `${cx.SYM} pays out its *gains*` : way ? `The dividend is *${way[0]}*` : `${cx.SYM} *pays* a dividend`, '', way ? way[1] : gains ? 'v' : 'good', EVERY[d.every] || ''));
    const by = {}; rows.forEach(([x, a]) => { by[x.slice(0, 4)] = (by[x.slice(0, 4)] || 0) + a; });
    const first = rows[rows.length - 1][0].slice(0, 4), ty = String(new Date().getFullYear()), from = +first + (rows.length >= 120 ? 1 : 0), ys = Array.from({ length: Math.max(0, +ty - from) }, (_, i) => String(from + i)).slice(-9);   // a year without one keeps its place
    const due = ys.length && times > 1 && rows.filter(x => x[0].slice(0, 4) === ys[ys.length - 1]).length < times; if (due) ys.pop();   // its last payment is not in yet
    const fy = ys[ys.length - 1], part = by[ty] > 0 || due;
    const items = [...ys.map(k => ({ l: `’${k.slice(2)}`, t: k, bars: [{ n: '', c: 'v', v: by[k] || null }], ...(by[k] ? {} : { told: [['', '', 'None']] }) })), ...(part || !ys.length ? [{ l: 'Now', t: 'Past 12 months', bars: [{ n: '', c: 'l', v: year }], told: [['l', '', usd(year)]] }] : [])];
    graphs('performance', 'fd-div-g', 'fy', [{ key: 'div', name: gains ? 'Paid out per share' : 'Dividend per share', word: y ? `${pct(y, 1)} yield` : '', tone: 'v', say: `What one share was paid in each calendar year${gains ? ': dividends, and what the fund gained by selling holdings. The price falls by as much on the day, so a payout is not extra money' : ''}.`, card: y ? [['A year on $10,000', '$' + Math.round(y * 1e4).toLocaleString('en-US')], ...(fin(g) ? [[`Growth a year, over ${back === 1 ? '1 year' : '3 years'}`, spct(g, 1)]] : [])] : [],
      g: { H: 250, bw: 46, fmt: usd, key: [...(by[fy] ? [['v', fy, usd(by[fy])]] : []), ...(part || !ys.length ? [['l', 'Past 12 months', usd(year)]] : [])], items } }]);
    const per = d.every && d.every < 50 ? d.every : 0, prev = i => { const o = per && rows.slice(i + 1).find(r => Math.abs((new Date(rows[i][0]) - new Date(r[0])) / 864e5 - 365) < Math.min(26, 180 / per)); return o ? rows[i][1] / o[1] - 1 : null; };
    const l = rows.slice(0, 6), even = v => v < 10 ? `$${v.toFixed(3)}` : usd(v), cmp = !gains && l.some((_, i) => prev(i) != null);
    put($('fd-div-l'), table([`<span class="sk-dotted"${cx.tipAttr('The ex-dividend date: own the fund before this day to get the payment.')}>Own it before</span>`, 'Paid a share', ...(cmp ? ['In a year'] : [])], l.map((x, i) => [day(x[0]), `<b>${even(x[1])}</b>`, ...(cmp ? [em(prev(i))] : [])])));
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  add([within, top, biggest, every, similar, returns, lever, dividends].map(f => ({ [f.name]() { F = state.S.fund; if (F && state.S.stock) f(); } })[f.name]));
  $('fd-in').addEventListener('click', e => { const b = e.target.closest('[data-look]'); if (b) { look = b.dataset.look; within(); if (e.detail === 0) $('fd-in').querySelector('.kv-sw .on').focus(); } });
  $('fd-ret').addEventListener('click', e => { const b = e.target.closest('[data-ret]'); if (b) { span = b.dataset.ret; returns(); if (e.detail === 0) $('fd-ret').querySelector('.kv-sw .on').focus(); } });
  window.KeynFund = { alikeOn, gain, em, table, swing: v => at(v, SWING, 1.2), returns: f => { F = f; returns(); }, flowsOn: f => !!(f && f.flows && f.flows.length > 5), dials: f => { F = f; return f ? dials() : {}; } };
})();
