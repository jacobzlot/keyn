/**
 * Stock page: who owns the company and who bets against it. Pages of window.KeynPages (stock-pages.js):
 *
 *   Ownership > Funds               the funds that own it and which way they moved in the quarter (13F filings)
 *   Ownership > Insiders            what the people who run it buy and sell (Form 4)
 *   Financials > Short interest     how heavily the stock is bet against (FINRA, and the options market)
 *
 * The totals come with the page's own data. Every fund and every trade come from /api/stock/<sym>/ownership, which
 * needs the "ownership_full" feature; without it the totals stay and a note says what is locked.
 */
(function () {
  'use strict';
  const { $, chart, tipFor, put, show, pct, spct, fin, T5, step, priceNow, filed, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, { topline } = window.KeynViews.parts, NA = '–', f1 = v => v.toFixed(1), YEAR = 365 * 864e5;
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), esc = s => state.cx.esc(s);
  const num = v => Math.round(v).toLocaleString('en-US'), count = v => cx.big(v, false), p100 = (v, dp = 1) => fin(v) ? `${v.toFixed(v > 0 && v < 0.1 ? 2 : dp)}%` : NA;
  const when = (d, o) => cx.date(d, o), quarter = iso => `Q${Math.floor(+iso.slice(5, 7) / 3.01) + 1} ${iso.slice(0, 4)}`;
  const KEEP = new Set(['LLC', 'LP', 'LLP', 'FMR', 'UBS', 'AG', 'PLC', 'SA', 'NV', 'USA', 'US', 'II', 'III', 'IV', 'NA', 'BNY', 'HSBC', 'BMO', 'TD', 'RBC', 'AXA', 'DWS', 'MFS', 'AQR', 'ETF', 'SG', 'JPM', 'CEO', 'CFO', 'COO', 'CTO']);
  const tidy = s => String(s || '').replace(/[A-Za-z][A-Za-z']*/g, w => w !== w.toUpperCase() || KEEP.has(w) ? w : w[0] + w.slice(1).toLowerCase());
  // "BlackRock, Inc." fits a circle as "BlackRock"
  // filings carry the legal name; these are the ones people know
  const KNOWN = [[/^fmr\b/i, 'Fidelity'], [/^price t rowe/i, 'T. Rowe Price'], [/^charles schwab/i, 'Schwab'], [/^legal (&|and) general/i, 'L&G'], [/^bank of america/i, 'BofA'], [/^(bank of new york|bny)/i, 'BNY'], [/^bank of montreal/i, 'BMO'], [/^jp ?morgan/i, 'JPMorgan'], [/^goldman sachs/i, 'Goldman Sachs'], [/^ubs/i, 'UBS'], [/^geode/i, 'Geode'], [/^capital (world|research)/i, 'Capital Group'], [/^wells fargo/i, 'Wells Fargo'], [/^northern trust/i, 'Northern Trust'], [/^royal bank of canada/i, 'RBC'], [/^citadel/i, 'Citadel'], [/^clearbridge/i, 'ClearBridge'], [/^clear street/i, 'Clear Street']];
  const nick = s => (KNOWN.find(([r]) => r.test(String(s || '').trim())) || [])[1];
  const fund = s => /^fmr\b/i.test(s) ? 'Fidelity (FMR LLC)' : /^price t rowe/i.test(s) ? 'T. Rowe Price Associates' : tidy(s).replace(/^Jpmorgan/, 'JPMorgan');
  const brief = s => nick(s) || tidy(s).replace(/\s*\/[a-z]{2,3}\/?\s*$/i, '').replace(/[,.]/g, '').replace(/(\s+(inc|com|corp|corporation|management|partners?|advis[oe]rs?|asset|investments?|limited|partnership|llc|lp|llp|ltd|plc|co|company|group|holdings?|na|sa|ag|nv|the|of|&))+\s*$/i, '').trim();
  const bar = (l, w, c, v) => `<div class="kb-r"><span>${l}</span><span class="kb-t"><i style="background:var(--k-${c});width:${w ? Math.max(1.5, Math.min(100, w * 100)).toFixed(1) : 0}%"></i></span><b>${v}</b></div>`;
  const lbl = t => `<span class="kf-n">${t}</span>`;
  function cards(box, grid, list) {
    const l = list.filter(Boolean);
    put($(grid), l.map(c => `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(c.tip)}>${c.t}</span></h3><div class="kb-m">${c.body}</div>${K.meter(c.words.length, c.on, c.tn, c.words[c.on], c.a, c.b)}</div>`).join(''));
    $(grid).className = 'kv-grid own n' + (l.length || 1); show(box, l.length > 0);
  }
  const chips = (kinds, on, label) => `<div class="pg-chips" role="group" aria-label="${label}">${kinds.map(([k, l, n]) => `<button type="button" class="pg-chip${k === on ? ' on' : ''}" data-k="${k}" aria-pressed="${k === on}">${l} ${num(n)}</button>`).join('')}</div>`;
  // A table with filter chips, a search box and a "Show more" button. The search box is never redrawn, so typing in it is safe
  function table(box, { title, tip, note, find, kinds, rows, head, line, cls }) {
    let kind = '', q = '', n = 10;
    box.innerHTML = `<div class="sk-card-hdr"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h2>${note ? `<span class="sk-card-note">${note}</span>` : ''}</div>
      <div class="ow-bar"><div data-c></div><input type="search" class="ow-find" placeholder="${find}" aria-label="${find}" autocomplete="off"></div><table class="sk-table ow-t ${cls}"><thead></thead><tbody></tbody></table><button type="button" class="sk-read-more" data-more></button>`;
    const e = s => box.querySelector(s), more = e('[data-more]');
    const paint = () => {
      const all = rows(kind).filter(r => !q || r.find.includes(q));
      put(e('[data-c]'), chips(kinds, kind, title)); put(e('thead'), `<tr>${head(kind)}</tr>`);
      put(e('tbody'), all.slice(0, n).map(r => `<tr${K.src(r.url)}>${line(r, kind)}</tr>`).join('') || `<tr><td class="ow-0" colspan="6">Nothing matches.</td></tr>`);
      more.hidden = all.length <= 10; more.textContent = all.length > n ? `Show ${num(Math.min(50, all.length - n))} more` : 'Show fewer';
    };
    box.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.k != null) { kind = b.dataset.k; n = 10; } else n = b.textContent === 'Show fewer' ? 10 : n + 50;
      paint(); if (b.dataset.k != null) { const o = e('.pg-chip.on'); if (o) o.focus({ preventScroll: true }); }
    };
    e('.ow-find').oninput = ev => { q = ev.target.value.trim().toLowerCase(); n = 10; paint(); };
    paint();
  }

  // ── Every fund and every trade ──────────────────────────────────────────
  let full = null, req = null, failed = false;
  const locked = () => !!(state.S.stock && state.S.stock.ownership_locked);
  function loadFull() {
    if (req || locked() || !state.S.stock) return;
    failed = false;
    req = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/ownership`).then(j => { full = j; }).catch(() => { failed = true; req = null; }).then(() => { funds(); insiders(); });
  }
  const again = box => { put(box, '<div class="pg-load">The full list isn’t available right now. <button type="button" class="sk-read-more">Try again</button></div>'); box.onclick = e => { if (e.target.closest('button')) { box._h = null; box.onclick = null; box.innerHTML = '<div class="pg-load">Loading…</div>'; loadFull(); } }; };

  // ── Funds ───────────────────────────────────────────────────────────────
  const MOVE = { new: ['New', 'good'], increased: ['Added', 'good'], decreased: ['Trimmed', 'bad'], unchanged: ['No change', 'ok'] };
  const grew = h => h.prev_shares && h.change != null ? h.change / h.prev_shares : null, big = v => v >= 10 ? 'Over 1,000%' : spct(v, Math.abs(v) < 0.0995 ? 1 : 0);
  const moved = h => h.status === 'new' ? 'New' : h.status === 'unchanged' ? 'None' : fin(grew(h)) ? big(grew(h)) : NA;
  let fundsFor = null;
  function funds() {
    const d = state.S.stock && state.S.stock.institutions, st = (state.S.prof && state.S.prof.stats) || {}, on = !!(d && d.holders);
    show('ow-funds', on); if (!on) { ['ow-funds-hero', 'ow-funds-why', 'ow-funds-all'].forEach(i => show(i, false)); return; }
    const v = d.shares_change_pct, known = fin(v), k = known ? step(v, [-3, -0.5, 0.5, 3, Infinity]) : -1, q = quarter(d.period), over = d.ownership_pct > 100;
    const fl = d.flow, sh = d.shares ? d.value / d.shares : null, usd = n => cx.big(n * sh), fn = (n, w) => `${num(n || 0)} fund${n === 1 ? '' : 's'} ${w}`;
    put($('ow-fn-top'), topline(known ? 'Are funds buying or selling?' : 'Which funds own it?', known ? ['Selling', 'Selling a little', 'Little change', 'Buying a little', 'Buying'][k] : '', T5[k], q));
    chart('ownership', 'ow-fn-flow', b => streams(b, {
      l: fl && sh ? [{ n: fl.increased, l: 'Bought more', v: usd(fl.increased), say: fn(d.increased, 'added to what they had') }, { n: fl.new, l: 'New owners', v: usd(fl.new), say: fn(d.new_positions, 'bought in for the first time') }] : [],
      r: fl && sh ? [{ n: fl.decreased, l: 'Sold some', v: usd(fl.decreased), say: fn(d.decreased, 'sold part of what they had') }, { n: fl.closed, l: 'Sold all', v: usd(fl.closed), say: fn(d.closed_positions, 'sold everything they had') }] : [],
      c: ['Funds own', over ? 'Over 100%' : p100(d.ownership_pct), d.value ? `Worth ${cx.big(d.value)}` : ''], tn: 'v', when: `In ${q}`,
      say: `${num(d.holders)} funds own it${over ? '. Funds that lend shares out and the funds that buy those shares both report them, so the total can pass 100%' : known ? `, with ${pct(Math.abs(v) / 100, 1)} ${v < 0 ? 'fewer' : 'more'} shares than a quarter earlier` : ''}.` }));

    const top = d.top || [];
    show('ow-funds-hero', top.length > 2);
    if (top.length > 2) {
      const has = s => top.some(h => s.includes(h.status));
      put($('ow-funds-key'), `<h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr('Each circle is a fund. The larger it is, the more of the company it owns. The colour is what it did in the quarter.')}>The ${top.length} biggest</span></h2><span class="ow-key">${!known ? '' : [[['new', 'increased'], 'good', 'Bought'], [['decreased'], 'bad', 'Sold'], [['unchanged', null, undefined], 'g', 'No change or not known']].map(([s, c, l]) => has(s) ? `<span><i style="background:var(--k-${c})"></i>${l}</span>` : '').join('')}</span>`);
      chart('ownership', 'ow-funds-chart', b => circles(b, top, q));
    }

    const ins = st.insiders_pct * 100, fd = Math.min(100, d.ownership_pct || 0), rest = 100 - fd - (fin(ins) ? ins : 0), t10 = d.top10_pct, more = (d.increased || 0) + (d.new_positions || 0), less = (d.decreased || 0) + (d.closed_positions || 0), m = more / (more + less), h = d.history || [];
    const wk = step(fd, [20, 40, 60, 80, Infinity]), wm = step(m, [0.35, 0.47, 0.53, 0.65, Infinity]), wc = step(t10, [20, 35, 50, Infinity]), hc = h.length > 2 ? h[h.length - 1].shares / h[0].shares - 1 : null, wh = step(hc, [-0.1, -0.02, 0.02, 0.1, Infinity]), hm = Math.max(...h.map(x => x.shares));
    cards('ow-funds-why', 'ow-funds-grid', [
      fin(d.ownership_pct) && { t: 'Who owns the company?', tip: 'Insiders are its executives, its directors and anyone with over 10% of the shares. Everyone else is mostly people with their own account.', body: bar('Funds', fd / 100, 'v', p100(fd)) + (fin(ins) ? bar('Insiders', ins / 100, 'v', p100(ins)) : '') + (rest > 0.5 ? bar(fin(ins) ? 'Everyone else' : 'Others', rest / 100, 'g', p100(rest)) : ''), words: ['Hardly any funds', 'Some funds', 'About half funds', 'Mostly funds', 'Nearly all funds'], on: wk, tn: 'na', a: 'Few funds', b: 'All funds' },
      more + less > 4 && { t: 'More buyers or sellers?', tip: 'How many funds bought and how many sold in the quarter, however large they are. A few big ones can still outweigh the rest.', body: `${bar('Added', d.increased / Math.max(more, less), 'good', num(d.increased))}${bar('Bought in', d.new_positions / Math.max(more, less), 'good', num(d.new_positions))}${bar('Trimmed', d.decreased / Math.max(more, less), 'bad', num(d.decreased))}${bar('Sold out', d.closed_positions / Math.max(more, less), 'bad', num(d.closed_positions))}`, words: ['Far more sellers', 'More sellers', 'Even', 'More buyers', 'Far more buyers'], on: wm, tn: T5[wm], a: 'Sellers', b: 'Buyers' },
      fin(t10) && top.length > 9 && { t: 'Do a few own most of it?', tip: 'If a few funds own a large part, the price can swing when one of them sells.', body: bar('Biggest fund', top[0].pct_out / 100, 'v', p100(top[0].pct_out)) + bar('Biggest 3', top.slice(0, 3).reduce((a, x) => a + x.pct_out, 0) / 100, 'v', p100(top.slice(0, 3).reduce((a, x) => a + x.pct_out, 0))) + bar('Biggest 10', t10 / 100, 'v', p100(t10)), words: ['Spread out', 'Fairly spread out', 'Fairly concentrated', 'Concentrated'], on: wc, tn: ['best', 'good', 'ok', 'bad'][wc], a: 'Spread out', b: 'Concentrated' },
      fin(hc) && { t: 'Do they own more over time?', tip: 'All the shares held by funds at the end of each quarter, adjusted for splits.', body: h.slice(-4).map(x => bar(quarter(x.period), x.shares / hm, 'v', count(x.shares))).join(''), words: ['Falling', 'Edging down', 'Steady', 'Edging up', 'Rising'], on: wh, tn: T5[wh], a: 'Falling', b: 'Rising' }]);

    const box = $('ow-funds-all'); show('ow-funds-all', true);
    cx.lockNote(box, 'sk-inst-lock', 'ownership_full', locked() ? { title: 'See every fund and how it changed', body: 'The full list of funds, with who bought, sold or left in the quarter, is part of Keyn Unlocked.' } : null);
    if (locked()) return show('ow-funds-all', false);
    if (!full) return failed ? again(box) : put(box, '<div class="pg-load">Loading…</div>');
    if (fundsFor === full) return; fundsFor = full; box._h = null;
    const list = (full.holders || []).map(x => ({ ...x, find: `${x.name} ${nick(x.name) || ''}`.toLowerCase() })), gone = (full.closed || []).map(x => ({ ...x, find: `${x.name} ${nick(x.name) || ''}`.toLowerCase() })), of = s => list.filter(x => x.status === s), max = Math.max(0.01, ...list.map(x => x.pct_out || 0));
    if (!list.length) return show('ow-funds-all', false);
    const px = priceNow(), paid = !!px && list.some(x => fin(x.cost)), cost = x => {   // what it paid a share, and how today's price compares
      if (!fin(x.cost)) return NA; const g = px / x.cost - 1, r = Math.round(g * 100);
      const hi = x.bias === 'high', lo = x.bias === 'low', why = !x.early ? `Has owned it since ${quarter(x.since)}.`
        : `${hi ? 'Likely too high. ' : lo ? 'Likely too low. ' : ''}It already owned shares when its reports start, in ${quarter(x.since)}. What it paid for those isn’t known, so they’re counted at the price then. ${hi || lo ? `The stock was usually ${hi ? 'cheaper' : 'more expensive'} in the years before, so it probably paid ${hi ? 'less' : 'more'}.` : 'It may have paid more or less.'}`;
      return `<span class="ow-p"${cx.tipAttr(why)}>${cx.money(x.cost)}<small class="${r > 0 ? 'up' : r < 0 ? 'dn' : ''}">${r > 0 ? '+' : r < 0 ? '−' : ''}${num(Math.abs(r))}%</small></span>`;
    };
    table(box, { title: 'Every fund', cls: 'ow-f', find: 'Find a fund', note: d.holders > list.length ? `The ${list.length} biggest of ${num(d.holders)}` : '',
      tip: 'From the filings large investors send the SEC after each quarter. They have 45 days to file, so the newest trades aren’t in them. Values are at today’s price.' + (d.late ? ` ${num(d.late)} funds that owned it a quarter earlier haven’t listed their holdings for ${q} yet.` : ''),
      kinds: [['', 'All', list.length], ['increased', 'Added', of('increased').length], ['new', 'New', of('new').length], ['decreased', 'Trimmed', of('decreased').length], ['gone', 'Sold out', gone.length]].filter(x => x[2]),
      rows: s => s === 'gone' ? gone : s ? of(s) : list,
      head: s => s === 'gone' ? '<th>Fund</th><th>Owned before</th><th class="pg-om">Shares before</th><th>Now</th>' : '<th>Fund</th><th>Owns</th><th class="pg-om"></th><th class="pg-om">Shares</th><th' + (paid ? ' class="pg-om"' : '') + '>Worth</th>' + (paid ? `<th><span class="sk-dotted"${cx.tipAttr('An estimate: funds never report what they paid. The shares a fund added in a quarter are counted at the stock’s average price that quarter, from its reports since 2013. Below it is how far today’s price is from that.')}>Avg. cost<span class="pg-om">, est.</span></span></th>` : '') + '<th>Change</th>',
      line: (x, s) => s === 'gone' ? `<td>${K.from(x.url, `<b>${esc(fund(x.name))}</b>`)}</td><td>${p100(x.prev_pct, 2)}</td><td class="pg-om">${count(x.prev_shares)}</td><td class="dn">Sold out</td>`
        : `<td>${K.from(x.url, `<b>${esc(fund(x.name))}</b>`)}</td><td><b>${p100(x.pct_out, 2)}</b></td><td class="ow pg-om"><i style="width:${((x.pct_out || 0) / max * 100).toFixed(1)}%"></i></td><td class="pg-om">${count(x.shares)}</td><td${paid ? ' class="pg-om"' : ''}>${x.value ? cx.big(x.value) : NA}</td>${paid ? `<td>${cost(x)}</td>` : ''}<td class="${{ new: 'up', increased: 'up', decreased: 'dn' }[x.status] || ''}">${moved(x)}</td>` });
  }
  // Circles packed as close to the middle as they fit, the largest first. Wide boxes get a wide group
  function pack(rs, flat) {
    const out = [], hits = (x, y, r) => out.some(o => (o.x - x) ** 2 + (o.y - y) ** 2 < (o.r + r + 3.5) ** 2), far = (x, y) => x * x * flat + y * y;
    rs.forEach(r => {
      if (!out.length) return out.push({ x: 0, y: 0, r });
      let best = null;
      const keep = (x, y) => { const d = far(x, y); if ((!best || d < best.d) && !hits(x, y, r)) best = { x, y, d }; };
      for (let i = 0; i < out.length; i++) {
        const a = out[i], ra = a.r + r + 4;
        for (let k = 0; k < 12; k++) keep(a.x + ra * Math.cos(k * Math.PI / 6), a.y + ra * Math.sin(k * Math.PI / 6));
        for (let j = i + 1; j < out.length; j++) {   // touching both a and b
          const b = out[j], rb = b.r + r + 4, dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); if (d > ra + rb || d < 1) continue;
          const t = (ra * ra - rb * rb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, ra * ra - t * t)), mx = a.x + dx * t / d, my = a.y + dy * t / d;
          keep(mx - dy * h / d, my + dx * h / d); keep(mx + dy * h / d, my - dx * h / d);
        }
      }
      out.push({ x: best.x, y: best.y, r });
    });
    return out;
  }
  function circles(box, list, q) {
    const W = Math.round(box.clientWidth), sm = W < 620, H = sm ? 360 : 400; if (W < 80) return;
    const c = pack(list.map(h => Math.sqrt(h.pct_out || h.shares) * 100), (H / W) ** 2 * (sm ? 1 : 1.25)), x0 = Math.min(...c.map(o => o.x - o.r)), x1 = Math.max(...c.map(o => o.x + o.r)), y0 = Math.min(...c.map(o => o.y - o.r)), y1 = Math.max(...c.map(o => o.y + o.r));
    const s = Math.min((W - 4) / (x1 - x0), (H - 4) / (y1 - y0)), h = (y1 - y0) * s + 4, X = o => W / 2 + (o.x - (x0 + x1) / 2) * s, Y = o => 2 + (o.y - y0) * s;
    const tn = x => (MOVE[x.status] || [0, 'g'])[1].replace('ok', 'g');
    const name = (o, x) => {
      const r = o.r * s, words = brief(x.name).split(' '), fs = Math.min(15, Math.max(11.5, r / 4.6), Math.max(10.5, r * 3.1 / Math.max(...words.map(w => w.length)))); if (r < 25) return '';
      const fit = Math.floor(r * 1.72 / (fs * 0.56)), lines = [''];
      words.forEach(w => { const l = lines[lines.length - 1]; if (!l) lines[lines.length - 1] = w; else if ((l + ' ' + w).length <= fit) lines[lines.length - 1] += ' ' + w; else lines.push(w); });
      const n = lines.slice(0, r > 32 ? 2 : 1).map(l => l.length > fit ? l.slice(0, Math.max(2, fit - 1)) + '…' : l), y = Y(o) - (n.length - 1) * fs * 0.6 - fs * 0.35;
      return n.map((l, i) => `<text x="${f1(X(o))}" y="${f1(y + i * fs * 1.2)}" font-size="${f1(fs)}">${esc(l)}</text>`).join('') + `<text x="${f1(X(o))}" y="${f1(y + n.length * fs * 1.2 + fs * 0.12)}" font-size="${f1(fs * (r > 60 ? 1.25 : 1))}" class="p">${p100(x.pct_out)}</text>`;
    };
    box.innerHTML = `<svg width="${W}" height="${Math.ceil(h)}" viewBox="0 0 ${W} ${Math.ceil(h)}" class="ow-c" role="img" aria-label="The biggest funds by how much of the company they own. The largest is ${esc(brief(list[0].name))} with ${p100(list[0].pct_out)}">${c.map((o, i) => `<g data-i="${i}" class="${tn(list[i])}"><circle cx="${f1(X(o))}" cy="${f1(Y(o))}" r="${f1(Math.max(2, o.r * s - 1.25))}"/>${name(o, list[i])}</g>`).join('')}</svg>`;
    const svg = box.firstChild, tip = tipFor(box, W);
    svg.onpointermove = svg.onpointerdown = e => {
      const g = e.target.closest('g'); svg.querySelectorAll('.on').forEach(n => n.classList.remove('on')); svg.classList.toggle('hot', !!g); if (!g) return tip.hide();
      g.classList.add('on'); const i = +g.dataset.i, x = list[i], o = c[i], m = MOVE[x.status];
      tip.show(X(o), Math.max(0, Y(o) - o.r * s - 84), `<b>${esc(fund(x.name))}</b><span>${p100(x.pct_out, 2)} of the company${x.value ? `, ${cx.big(x.value)}` : ''}</span><small>${!m ? 'Change not known' : x.status === 'new' ? `Bought in during ${q}` : x.status === 'unchanged' ? `No change in ${q}` : `${m[0]} ${big(Math.abs(grew(x))).replace('+', '')} in ${q}`}</small>`);
    };
    svg.onpointerleave = () => { svg.classList.remove('hot'); svg.querySelectorAll('.on').forEach(n => n.classList.remove('on')); tip.hide(); };
  }

  // ── Insiders ────────────────────────────────────────────────────────────
  const CODE = { P: 'Bought', S: 'Sold', A: 'Awarded', M: 'Used options', X: 'Used options', F: 'Kept back for tax', G: 'Gift', D: 'Returned to the company', C: 'Converted', J: 'Other', I: 'Other', W: 'Inherited' };
  const roleOf = r => { const s = String(r || '').toLowerCase(); return /10%|ten percent/.test(s) ? 'Big owners' : /director/.test(s) && !/officer|chief|president|ceo|cfo|coo|counsel|vp|vice/.test(s) ? 'Directors' : 'Executives'; };
  let trades = null, trReq = null, insFor = null;
  function loadTrades() {
    if (!trReq && state.S.stock && state.S.stock.insider_summary) trReq = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/insider-trades`).then(j => { trades = j.trades || []; }).catch(() => { trades = []; }).then(insiders);
    window.KeynViews.loadPrices().then(insiders);
    loadFull();
  }
  function insiders() {
    const s = state.S.stock, sm = (s && s.insider_summary) || {}, on = !!(s && !s.is_etf && (s.fundamentals || sm.trades));
    show('ow-ins', on); if (!on) { ['ow-ins-hero', 'ow-ins-q', 'ow-ins-kept', 'ow-ins-why', 'ow-ins-all'].forEach(i => show(i, false)); return; }
    const b = sm.buys_365 || 0, d = sm.sells_365 || 0, net = b - d, cap = (state.S.live && state.S.live.marketCap) ?? (s.quote && s.quote.market_cap), part = cap ? Math.abs(net) / cap : null, sum = b + d;
    // selling is routine, as shares are part of their pay: it only counts against the stock when it is large
    const share = sum ? b / sum : null, heavy = part > 0.002, k = share == null ? null : step(share, [0.2, 0.45, 0.55, 0.8, Infinity]), tn = k == null ? 'ok' : k > 2 ? (k === 4 ? 'best' : 'good') : k === 2 ? 'ok' : heavy ? 'bad' : 'ok';
    const from = sm.quarters_from || sm.first_trade, short = from && Date.now() - Date.parse(from) < 330 * 864e5, span = short ? `since ${when(from, { month: 'long', year: 'numeric' })}` : 'past year';
    put($('ow-in-top'), topline('What are insiders doing?', k == null ? 'No buying or selling' : ['Selling', 'Mostly selling', 'Buying and selling', 'Mostly buying', 'Buying'][k], tn, sm.trades ? span[0].toUpperCase() + span.slice(1) : '')
      + (sum ? '' : `<p class="ow-no">${sm.trades ? 'No insider has bought or sold shares on the market. The changes below come from pay, options, taxes and gifts.' : 'No insider has reported a change in their shares.'}</p>`));
    const people = code => {   // who bought or sold the most; the rest together
      const by = new Map(); (trades || []).forEach(t => { if (t.code !== code || !t.value || !t.trade_date || Date.parse(t.trade_date) < Date.now() - YEAR) return; const o = by.get(t.owner_name) || { n: 0, role: t.relationship, c: 0 }; o.n += t.value; o.c++; by.set(t.owner_name, o); });
      const l = [...by].map(([name, o]) => ({ n: o.n, l: filed(name), s: filed(name).replace(/,? (Jr|Sr|II|III|IV)\.?$/, '').split(' ').pop(), v: cx.big(o.n), say: `${o.role ? esc(o.role) + '. ' : ''}${code === 'P' ? 'Bought' : 'Sold'} ${o.c === 1 ? 'once' : `on ${o.c} days`}` })).sort((a, b) => b.n - a.n), rest = l.slice(4);
      return rest.length > 1 ? [...l.slice(0, 4), { n: rest.reduce((a, x) => a + x.n, 0), l: `${rest.length} others`, v: cx.big(rest.reduce((a, x) => a + x.n, 0)), say: rest.slice(0, 5).map(x => esc(x.l)).join(', ') + (rest.length > 5 ? ' and others' : '') }] : l;
    };
    show('ow-in-flow', !!sum && !(trades && !trades.length));
    if (sum && trades) { const P = people('P'), S = people('S'), one = !P.length || !S.length, up = net > 0;
      if (P.length + S.length) chart('insiders', 'ow-in-flow', x => streams(x, { l: P, r: S, c: [one ? (up ? 'Bought' : 'Sold') : up ? 'Bought, net' : 'Sold, net', cx.big(Math.abs(one ? sum : net)), one ? `${num(up ? sm.buyers_365 : sm.sellers_365)} insider${(up ? sm.buyers_365 : sm.sellers_365) === 1 ? '' : 's'}` : `${num(sm.buyers_365)} bought, ${num(sm.sellers_365)} sold`], tn: up ? 'good' : 'bad', when: span[0].toUpperCase() + span.slice(1),
        say: up ? `What they bought on the market with their own money${one ? '' : ', less what was sold'}.` : `What they sold on the market${one ? '' : ', less what was bought'}. Selling is common because much of their pay comes in shares.` }));
    } else if (sum) $('ow-in-flow').innerHTML = '<div class="pg-load">Loading…</div>';

    const px = window.KeynViews.prices(), rows = (trades || []).filter(t => t.trade_date && t.value && Date.parse(t.trade_date) > Date.now() - YEAR);
    show('ow-ins-hero', !!sum && (trades == null || rows.length > 0));
    if (sum && rows.length && px && px.length > 20) chart('insiders', 'ow-ins-chart', x => trail(x, px, rows, from));
    else if (sum && !rows.length) $('ow-ins-chart').innerHTML = '<div class="pg-load">Loading…</div>';

    // by the day of the trade: up to 8 quarters, so this year stands next to the last one
    const qs = sm.quarters || [], any = qs.some(r => r.buys || r.sells) && qs.length > 1; show('ow-ins-q', any);
    if (any) {
      const sumUp = qs.reduce((a, r) => ({ buys: a.buys + r.buys, sells: a.sells + r.sells }), { buys: 0, sells: 0 }), at = r => new Date(r.start + 'T12:00:00'), qn = r => `Q${Math.floor(at(r).getMonth() / 3) + 1} ${at(r).getFullYear()}`, usd = v => v ? cx.big(v) : '$0', who = k => k ? `${k} ${k === 1 ? 'person' : 'people'}` : '';
      chart('insiders', 'ow-ins-qc', b => K.figure(b, { when: i => i == null ? `Last ${qs.length} quarters` : qn(qs[i]) + (i === qs.length - 1 ? ' so far' : ''),
        read: i => { const r = i == null ? sumUp : qs[i]; return [{ k: 'Bought', sw: 'gd', v: usd(r.buys), d: who(r.buyers) }, { k: 'Sold', sw: 'r', v: usd(r.sells), d: who(r.sellers) }]; },
        draw: (box, pick) => K.cols(box, { items: qs.map(r => ({ l: box.clientWidth < 560 && qs.length > 4 ? qn(r).replace(' 20', ' ’') : qn(r) })), mode: 'split', series: [{ v: qs.map(r => r.buys), look: 'good' }, { v: qs.map(r => -r.sells), look: 'solid' }], axis: v => usd(Math.abs(v)), H: 260, pick,
          label: `What insiders bought and sold on the market. ${qs.map(r => `${qn(r)}: bought ${usd(r.buys)}, sold ${usd(r.sells)}`).join('. ')}` }) }));
    }

    const kept = ((full && full.stakes) || []).filter(x => fin(x.kept) && x.sold + x.bought > 0).slice(0, 8);
    show('ow-ins-kept', kept.length > 0);
    const own = kept.map(x => { const sold = x.sold > x.bought, n = sold ? Math.max(0, x.sold - Math.max(x.pay || 0, x.bought)) : x.bought - x.sold, pay = sold ? x.sold - x.bought - n : 0, all = sold ? x.kept + n : Math.max(x.kept, n); return { x, sold, n, pay: Math.max(0, pay), v: all ? n / all : 0, rest: sold ? x.kept : Math.max(0, x.kept - n) }; });
    const recent = o => o.sold && o.n > 0 ? Math.min(o.n, o.x.recent || 0) : 0, HAD = span === 'past year' ? 'in the past year' : span;
    if (own.length) put($('ow-ins-kept'), `<div class="sk-card-hdr"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr(`What each of them sold or bought on the market ${HAD}, next to the shares they still hold. Anything sold before that isn’t counted. Selling shares the day they arrive as pay or from options is routine. Selling a large part of what they already owned says more, above all if it was recent.`)}>How much of their shares did they ${own.every(o => o.sold) ? 'sell' : own.every(o => !o.sold) ? 'buy' : 'trade'} ${HAD}?</span></h2><span class="sk-card-note ow-key">${[[1, 'var(--k-vs, #c4b0f5)', 'Still theirs'], [own.some(o => o.pay > 0), 'var(--k-g)', 'Sold straight from pay or options'], [own.some(o => recent(o) > 0), 'var(--k-bad)', 'Sold in the past 3 months'], [own.some(o => o.sold && o.n - recent(o) > o.n * 0.005), 'var(--k-sold)', own.some(o => recent(o) > 0) ? 'Sold before that' : 'Sold over 3 months ago'], [own.some(o => !o.sold), 'var(--k-good)', 'Bought']].map(([on, c, l]) => on ? `<span><i style="background:${c}"></i>${l}</span>` : '').join('')}</span></div>
      <div class="ow-k">${own.map((o, i) => { const { x, sold, n, pay, v, rest } = o, rc = recent(o), t = rest + pay + n || 1, part = (q, c) => q > 0 ? `<i class="${c}" style="flex:${Math.max(0.006, q / t).toFixed(4)}"></i>` : ''; return `<div data-i="${i}"><span class="w"><b>${esc(filed(x.name))}</b><small>${esc(x.role || '')}</small></span><span class="b" aria-hidden="true">${part(rest, '')}${part(pay, 'pay')}${part(sold ? n - rc : n, sold ? 'was' : 'good')}${part(rc, 'bad')}</span><span class="v"><b class="${!n ? '' : sold ? 'dn' : 'up'}">${!n ? 'Kept all of it' : sold ? `Sold ${pct(v, v < 0.1 ? 1 : 0)}` : v > 0.995 ? 'Bought all of it' : `Bought ${pct(v, v < 0.1 ? 1 : 0)}`}</b><small>${cx.big(Math.abs(x.sold_value - x.bought_value))} ${sold ? 'sold' : 'bought'}</small></span></div>`; }).join('')}</div>`);
    if (own.length) {   // pointing at a person says what the bar counts, and over what time
      const sec = $('ow-ins-kept'), l = sec.querySelector('.ow-k'), tip = l._tip || (l._tip = tipFor(sec, l.clientWidth));   // beside the list, whose rows are laid out in columns
      l.onpointermove = l.onpointerdown = e => {
        const row = e.target.closest('[data-i]'); if (!row) return tip.hide(); const o = own[+row.dataset.i], rc = recent(o), b = row.querySelector('.b'), had = o.rest + o.pay + o.n;
        tip.show(b.offsetLeft + 12, row.offsetTop + row.offsetHeight - 6, `<b>${HAD[0].toUpperCase() + HAD.slice(1)}</b><span>${o.sold ? `Sold ${num(o.x.sold)} shares, holds ${num(o.x.kept)}` : `Bought ${num(o.x.bought)} shares, holds ${num(o.x.kept)}`}</span>${o.sold && o.pay > 0 ? `<span>${num(o.pay)} of them came straight from pay or options</span>` : ''}${o.sold && o.n > 0 ? `<span>${rc > 0 ? `${pct(rc / had, rc / had < 0.1 ? 1 : 0)} of the shares sold in the past 3 months` : 'Nothing they already held sold in the past 3 months'}</span>` : ''}<small>Last ${o.sold ? 'sale' : 'trade'} ${when(o.x.last)}</small>`);
      };
      l.onpointerleave = () => tip.hide();
    }

    const by = {}; ((full && full.insiders) || s.insiders || []).forEach(t => { if ((t.code === 'P' || t.code === 'S') && t.value && t.trade_date && Date.parse(t.trade_date) > Date.now() - YEAR) { const r = roleOf(t.relationship); by[r] = (by[r] || 0) + (t.code === 'P' ? t.value : -t.value); } });
    const who = ['Executives', 'Directors', 'Big owners'].filter(r => by[r]), wm = Math.max(...who.map(r => Math.abs(by[r]))), nb = sm.buyers_365 || 0, ns = sm.sellers_365 || 0, wp = step(nb / (nb + ns), [0.01, 0.4, 0.6001, 0.99, Infinity]), wl = part == null ? -1 : step(part, [0.0001, 0.0005, 0.002, 0.01, Infinity]);
    const past = (d - (sm.sells_90 || 0)) / 3, bp = (b - (sm.buys_90 || 0)) / 3, pace = !short && past > 0 && d > b ? (sm.sells_90 || 0) / past - 1 : null, wq = step(pace, [-0.5, -0.15, 0.15, 0.5, Infinity]), one = net > 0;
    cards('ow-ins-why', 'ow-ins-grid', sum ? [
      nb + ns > 0 && { t: 'More buyers or sellers?', tip: 'How many different insiders bought and how many sold. Several buying at once is a stronger sign than one.', body: bar('Buyers', nb / Math.max(nb, ns), 'good', num(nb)) + bar('Sellers', ns / Math.max(nb, ns), 'bad', num(ns)), words: ['Only sellers', 'More sellers', 'Even', 'More buyers', 'Only buyers'], on: wp, tn: ['ok', 'ok', 'ok', 'good', 'best'][wp], a: 'Sellers', b: 'Buyers' },
      who.length > 0 && { t: 'Who is trading?', tip: 'What each group bought minus what it sold. Big owners hold over 10% of the company. Executives know the business best.', body: who.map(r => bar(r, Math.abs(by[r]) / wm, by[r] > 0 ? 'good' : 'bad', `${by[r] > 0 ? '+' : '−'}${cx.big(Math.abs(by[r]))}`)).join(''), words: ['Executives selling', 'Executives not trading', 'Executives buying'], on: by.Executives ? (by.Executives > 0 ? 2 : 0) : 1, tn: by.Executives > 0 ? 'good' : 'ok', a: 'Selling', b: 'Buying' },
      wl >= 0 && { t: 'Is it a lot?', tip: 'What insiders bought or sold, net, against the value of the whole company. Under 0.05% is small.', body: `<div class="kb-r plain"><span>${one ? 'Bought' : 'Sold'}, net</span><b>${cx.big(Math.abs(net))}</b></div><div class="kb-r plain"><span>The whole company</span><b>${cx.big(cap)}</b></div><div class="kb-r plain"><span>Part of the company</span><b>${part < 0.00005 ? 'Under 0.01%' : pct(part, 2)}</b></div>`, words: ['Very little', 'A little', 'Medium', 'A lot', 'Very much'], on: wl, tn: one ? ['ok', 'ok', 'good', 'best', 'best'][wl] : ['ok', 'ok', 'ok', 'bad', 'worst'][wl], a: 'Little', b: 'Much' },
      fin(pace) && { t: 'Are they selling faster?', tip: 'What they sold in the past 90 days against a usual 90 days in the 9 months before.', body: bar('Past 90 days', (sm.sells_90 || 0) / Math.max(sm.sells_90 || 0, past), 'v', cx.big(sm.sells_90 || 0)) + bar('Usual 90 days', past / Math.max(sm.sells_90 || 0, past), 'g', cx.big(past)), words: ['Much slower', 'Slower', 'About the same', 'Faster', 'Much faster'], on: wq, tn: ['best', 'good', 'ok', 'bad', 'worst'][wq], a: 'Slower', b: 'Faster' }] : []);

    const box = $('ow-ins-all'); show('ow-ins-all', true);
    cx.lockNote(box, 'sk-ins-lock', 'ownership_full', locked() ? { title: 'See every insider trade', body: 'Every trade, option, award and gift insiders reported, and how much of their shares they kept, is part of Keyn Unlocked.' } : null);
    if (locked() || (!sm.trades && !((full && full.insiders) || []).length)) return show('ow-ins-all', false);
    if (!full) return failed ? again(box) : put(box, '<div class="pg-load">Loading…</div>');
    if (insFor === full) return; insFor = full; box._h = null;
    const list = (full.insiders || []).map(t => ({ ...t, find: `${filed(t.owner_name)} ${t.owner_name} ${t.relationship || ''}`.toLowerCase() })), of = c => list.filter(t => t.code === c), rest = list.filter(t => t.code !== 'P' && t.code !== 'S');
    if (!list.length) return show('ow-ins-all', false);
    table(box, { title: 'Every trade', cls: 'ow-i', find: 'Find a person or role', tip: 'Insiders have two days to report a trade to the SEC. Only buying and selling on the market says what they think of the price. The rest is pay, options, taxes and gifts.',
      kinds: [['', 'All', list.length], ['P', 'Bought', of('P').length], ['S', 'Sold', of('S').length], ['o', 'Other', rest.length]].filter(x => x[2]), rows: c => c === 'o' ? rest : c ? of(c) : list,
      head: () => '<th>Insider</th><th>What</th><th class="pg-om">Shares</th><th class="pg-om">Price</th><th>Value</th><th class="pg-om">Owns now</th><th>Date</th>',
      line: t => `<td>${K.from(t.url, `<b>${esc(filed(t.owner_name))}</b>`)}<small>${esc(t.relationship || '')}</small></td><td class="${t.code === 'P' ? 'up' : t.code === 'S' ? 'dn' : ''}">${CODE[t.code] || 'Other'}</td><td class="pg-om">${fin(t.shares) ? num(t.shares) : NA}</td><td class="pg-om">${t.price ? cx.money(t.price) : NA}</td><td>${t.value ? cx.big(t.value) : NA}</td><td class="pg-om">${fin(t.shares_after) ? num(t.shares_after) : NA}</td><td>${when(t.trade_date || t.filed_date)}</td>` });
  }
  // Money coming in from the left and going out to the right, as streams through what is held. A stream is as thick as its share
  // of the money. With only one side the block stands at the other end. l, r: [{ n, l: name, s: shorter name, v, say }]; c: the block's three lines
  function streams(box, { l, r, c, tn, say, when: at }) {
    const W = Math.round(box.clientWidth), sm = W < 620; if (W < 80) return;
    l = l.filter(x => x.n > 0); r = r.filter(x => x.n > 0);
    const two = l.length && r.length, most = Math.max(1, l.length, r.length), sum = a => a.reduce((t, x) => t + x.n, 0), top = Math.max(sum(l), sum(r)) || 1, FULL = most < 2 && !two ? 58 : sm ? 104 : 132, thick = a => a.map(x => Math.max(4, x.n / top * FULL)), room = a => a.map(t => Math.max(sm ? 40 : 44, t + 12)), tall = a => room(thick(a)).reduce((p, q) => p + q, 0);
    const H = Math.max(most < 2 && !two ? 130 : sm ? 168 : 196, tall(l) + 16, tall(r) + 16);
    const LW = sm ? (two ? 86 : 132) : 176, CW = sm ? (two ? 104 : 124) : 232, cx0 = two ? (W - CW) / 2 : l.length ? W - CW - 2 : r.length ? 2 : (W - CW) / 2, mid = H / 2, ch = Math.min(H - 6, FULL + 44);
    const id = `${box.id}-`;   // Funds and Insiders are on the page together, and a colour taken from a hidden chart draws nothing
    const side = (list, dir) => {   // dir -1: comes in from the left, 1: goes out to the right
      const th = thick(list), all = th.reduce((a, b) => a + b, 0), xo = dir < 0 ? LW : W - LW, xi = dir < 0 ? cx0 + 14 : cx0 + CW - 14; let y = mid - all / 2;
      const need = room(th), tot = tall(list), gap = list.length > 1 ? Math.min(34, (H - 16 - tot) / (list.length - 1)) : 0; let yo = mid - (tot + gap * (list.length - 1)) / 2;
      return list.map((x, i) => {
        const t = th[i], a = y, b = y + t, m = yo + need[i] / 2, p = m - t / 2, q = m + t / 2, k = (xi - xo) * 0.5, rr = Math.min(9, t / 2), d = Math.sign(xi - xo); y = b; yo += need[i] + gap;
        const edge = `M${f1(xi)},${f1(a)}C${f1(xi - k)},${f1(a)} ${f1(xo + k)},${f1(p)} ${f1(xo + d * rr)},${f1(p)}Q${f1(xo)},${f1(p)} ${f1(xo)},${f1(p + rr)}V${f1(q - rr)}Q${f1(xo)},${f1(q)} ${f1(xo + d * rr)},${f1(q)}C${f1(xo + k)},${f1(q)} ${f1(xi - k)},${f1(b)} ${f1(xi)},${f1(b)}`;
        const tx = dir < 0 ? 0 : W - LW + 14, fit = Math.floor((LW - 14) / (sm ? 6.3 : 7.5)), long = x.l.length > fit && x.s ? x.s : x.l, name = long.length > fit ? long.slice(0, fit - 1).trim() + '…' : long;
        return `<g data-s="${dir < 0 ? 'l' : 'r'}" data-i="${i}"><rect x="${f1(dir < 0 ? 0 : cx0 + CW)}" y="${f1(m - need[i] / 2)}" width="${f1(dir < 0 ? cx0 : W - cx0 - CW)}" height="${f1(need[i])}" fill="none" pointer-events="all"/><path d="${edge}Z" class="f" fill="url(#${id}${dir < 0 ? 'l' : 'r'})"/><path d="${edge}" class="e" stroke="url(#${id}${dir < 0 ? 'l' : 'r'})"/><text x="${tx}" y="${f1(m - 5)}">${esc(name)}</text><text x="${tx}" y="${f1(m + 14)}" class="n">${x.v}</text></g>`;
      }).join('');
    };
    const grad = (g, a, b, x0, x1) => `<linearGradient id="${g}" gradientUnits="userSpaceOnUse" x1="${f1(x0)}" x2="${f1(x1)}" y1="0" y2="0"><stop offset=".25" stop-color="var(--k-${a})"/><stop offset="1" stop-color="var(--k-${b})"/></linearGradient>`;
    const big = Math.min(sm ? 21 : 30, (CW - 20) / (String(c[1]).length * 0.6)), X = cx0 + CW / 2;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="st" role="img" aria-label="${esc(`${at}. ${c.join(' ')}. ${[...l, ...r].map(x => `${x.l}: ${x.v}`).join(', ')}`)}"><defs>${grad(id + 'l', 'good', tn, LW, cx0 + 14)}${grad(id + 'r', 'bad', tn, W - LW, cx0 + CW - 14)}</defs>${side(l, -1)}${side(r, 1)}
      <g class="c ${tn}" data-s="c"><rect x="${f1(cx0)}" y="${f1(mid - ch / 2)}" width="${CW}" height="${f1(ch)}" rx="${sm ? 18 : 24}" class="bg"/><rect x="${f1(cx0)}" y="${f1(mid - ch / 2)}" width="${CW}" height="${f1(ch)}" rx="${sm ? 18 : 24}" class="b"/><text x="${f1(X)}" y="${f1(mid - big * 0.75 - 3)}">${c[0]}</text><text x="${f1(X)}" y="${f1(mid + big * 0.34)}" class="n" style="font-size:${f1(big)}px">${c[1]}</text><text x="${f1(X)}" y="${f1(mid + big * 0.34 + (sm ? 20 : 25))}">${c[2]}</text></g></svg>`;
    const svg = box.firstChild, tip = tipFor(box, W), off = () => { svg.classList.remove('hot'); svg.querySelectorAll('.on').forEach(n => n.classList.remove('on')); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = e => {
      const g = e.target.closest('g'); off(); if (!g) return; svg.classList.add('hot'); g.classList.add('on');
      if (g.dataset.s === 'c') { tip.show(X, mid + ch / 2 - 8, `<b>${c[0]} ${c[1]}</b><span>${say}</span><small>${at}</small>`); const t = box.lastChild; t.style.left = Math.max(0, Math.min(W - t.offsetWidth, X - t.offsetWidth / 2)) + 'px'; return; }
      const x = (g.dataset.s === 'l' ? l : r)[+g.dataset.i], b = g.firstChild; tip.show(g.dataset.s === 'l' ? (LW + cx0) / 2 : (cx0 + CW + W - LW) / 2, Math.max(0, +b.getAttribute('y') + b.height.baseVal.value / 2 - 90), `<b>${esc(x.l)}: ${x.v}</b><span>${x.say}</span><small>${at}</small>`);
    };
    svg.onpointerleave = off;
  }

  // The price with a dot wherever insiders traded: green bought, red sold. Trades close together share a dot
  function trail(box, px, rows, from) {
    const W = Math.round(box.clientWidth), sm = W < 620, H = sm ? 250 : 320, T = 18, B = H - 32, end = Date.now(); if (W < 80) return;
    const t0 = Math.max(end - YEAR, Math.min(end - 120 * 864e5, from ? Date.parse(from) - 21 * 864e5 : 0)), pts = px.filter(x => x[0] >= t0); if (pts.length < 5) return;
    const last = pts[pts.length - 1], vs = pts.map(p => p[1]), a = Math.min(...vs), z = Math.max(...vs), low = a - (z - a) * 0.16, X = d => 9 + (d - pts[0][0]) / (last[0] - pts[0][0]) * (W - 18), Y = v => T + (z - v) / ((z - low) || 1) * (B - T);
    const near = d => pts.reduce((m, p, i) => Math.abs(p[0] - d) < Math.abs(pts[m][0] - d) ? i : m, 0), ms = t => Date.parse(t.trade_date + 'T16:00:00Z');
    const dots = [], GAP = sm ? 17 : 20;   // each kind has its own dots, so a purchase never hides among the sales
    ['S', 'P'].forEach(code => rows.filter(t => t.code === code && ms(t) >= pts[0][0] - 4 * 864e5).sort((x, y) => ms(x) - ms(y)).forEach(t => {
      const i = near(ms(t)), x = X(pts[i][0]), o = dots[dots.length - 1]; if (o && o.code === code && x - o.x0 < GAP) { o.l.push(t); o.v += t.value; return; } dots.push({ code, i, x0: x, l: [t], v: t.value });
    }));
    dots.forEach(o => { const big = o.l.reduce((m, t) => t.value > m.value ? t : m); o.i = near(ms(big)); o.x = X(pts[o.i][0]); o.y = Y(pts[o.i][1]); });
    dots.filter(o => o.code === 'P').forEach(o => { if (dots.some(s => s.code === 'S' && Math.hypot(s.x - o.x, s.y - o.y) < 15)) o.y -= 16; });
    const has = c => dots.some(o => o.code === c), stepBy = Math.ceil(pts.length / (W / (sm ? 4 : 6))), keep = new Set(dots.map(o => o.i)), shown = pts.filter((_, i) => i % stepBy === 0 || i === pts.length - 1 || keep.has(i)), line = K.curve(shown.map(p => [X(p[0]), Y(p[1])]));
    // what the bigger side paid or got on average, by that day's price in today's shares, against the price now
    const side = c => rows.filter(t => t.code === c), tot = l => l.reduce((n, t) => n + t.value, 0), code = tot(side('P')) > tot(side('S')) ? 'P' : 'S', l = side(code), avg = tot(l) / l.reduce((n, t) => n + t.value / pts[near(ms(t))][1], 0), now = priceNow() || last[1], ch = now / avg - 1;
    const mons = []; for (let d = new Date(pts[0][0]), m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); +m < last[0]; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) mons.push(m);
    const every = [1, 2, 3, 4].find(n => (W - 18) / 12 * n >= (sm ? 46 : 88)) || 6, D = { month: 'short', day: 'numeric', year: 'numeric' };
    put($('ow-tr-top'), `<h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr('The line is the price over the past year. Each dot is a day, or a few days close together, on which insiders bought or sold on the market.')}>What they did as the price moved</span></h2><span class="ow-key">${has('P') ? '<span><i class="d" style="background:var(--k-good)"></i>Bought</span>' : ''}${has('S') ? '<span><i class="d" style="background:var(--k-bad)"></i>Sold</span>' : ''}</span>`);
    put($('ow-tr-say'), !fin(ch) ? '' : `They ${code === 'P' ? 'bought' : 'sold'} at <b>${cx.money(avg)}</b> on average. The price is now ${Math.abs(ch) < 0.005 ? 'about the same' : `<b>${pct(Math.abs(ch), 0)} ${ch > 0 ? 'higher' : 'lower'}</b>`}.`);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="ow-tr" role="img" aria-label="The price over the past year with ${dots.length} dots where insiders ${has('P') && has('S') ? 'bought or sold' : has('P') ? 'bought' : 'sold'}"><defs><linearGradient id="ow-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--k-v)" stop-opacity=".2"/><stop offset="1" stop-color="var(--k-v)" stop-opacity=".04"/></linearGradient></defs>
      <path d="${line}L${f1(X(last[0]))},${B}L${f1(X(pts[0][0]))},${B}Z" fill="url(#ow-g)"/><path d="${line}" class="l"/>${mons.filter((_, i) => (mons.length - 1 - i) % every === 0).filter(m => X(+m) > 16 && X(+m) < W - 16).map(m => `<text x="${f1(X(+m))}" y="${H - 8}" text-anchor="middle" class="pt-l">${m.getUTCMonth() ? m.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) : m.getUTCFullYear()}</text>`).join('')}
      <line class="kx-cross" y1="${T}" y2="${B}"/>${dots.map((o, i) => `<circle data-i="${i}" cx="${f1(o.x)}" cy="${f1(o.y)}" r="${sm ? 6 : 7}" class="${o.code === 'P' ? 'up' : 'dn'}"/>`).join('')}</svg>`;
    const svg = box.firstChild, cross = svg.querySelector('.kx-cross'), tip = tipFor(box, W), off = () => { cross.classList.remove('on'); svg.querySelectorAll('.on').forEach(n => n.classList.remove('on')); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = e => {
      const R = svg.getBoundingClientRect(), mx = e.clientX - R.left, my = e.clientY - R.top, o = dots.filter(d => Math.abs(d.x - mx) < 11).sort((p, q) => Math.hypot(p.x - mx, p.y - my) - Math.hypot(q.x - mx, q.y - my))[0], i = o ? o.i : pts.reduce((m, p, j) => Math.abs(X(p[0]) - mx) < Math.abs(X(pts[m][0]) - mx) ? j : m, 0), x = o ? o.x : X(pts[i][0]);
      off(); cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.classList.add('on'); if (o) svg.querySelector(`[data-i="${dots.indexOf(o)}"]`).classList.add('on');
      const at = x < W / 2 ? x + 16 : x - 16, day = when(new Date(pts[i][0]).toISOString().slice(0, 10), D); if (!o) return tip.show(at, T, `<b>${cx.money(pts[i][1])}</b><small>${day}</small>`);
      const by = [...o.l.reduce((m, t) => m.set(t.owner_name, (m.get(t.owner_name) || 0) + t.value), new Map())].sort((p, q) => q[1] - p[1]), d0 = o.l[0].trade_date, d1 = o.l[o.l.length - 1].trade_date;
      tip.show(at, T, `<b>${o.code === 'P' ? 'Bought' : 'Sold'} ${cx.big(o.v)}</b>${by.slice(0, 3).map(([n, v]) => `<span>${esc(filed(n))}${by.length > 1 ? ` ${cx.big(v)}` : ''}</span>`).join('')}${by.length > 3 ? `<span>and ${by.length - 3} more</span>` : ''}<small>${d0 === d1 ? when(d0, D) : `${when(d0, { month: 'short', day: 'numeric' })} to ${when(d1, D)}`}, price ${cx.money(pts[o.i][1])}</small>`);
    };
    svg.onpointerleave = off;
  }

  // ── Short interest ──────────────────────────────────────────────────────
  // Of the shares that trade freely: under 2% is next to nothing, over 20% is among the most bet against
  const LEVEL = [2, 5, 10, 20, Infinity], ANTI = ['best', 'good', 'ok', 'bad', 'worst'];
  const pc2 = v => p100(v, v < 2 ? 2 : 1);   // small figures differ in the second decimal
  let shAll = false;
  // the report itself: every stock on that day. The file comes out later than the figures, so the newest report has no link yet
  const FINRA = d => Date.now() - Date.parse(d) > 21 * 864e5 ? `https://cdn.finra.org/equity/otcmarket/biweekly/shrt${d.replace(/-/g, '')}.csv` : null;
  function shorts() {
    const x = state.S.extras || {}, si = x.short_interest, st = (state.S.prof && state.S.prof.stats) || {}, pc = x.put_call, etf = state.S.stock && state.S.stock.is_etf, now = si ? si.current_pct : fin(st.short_pct_float) ? st.short_pct_float * 100 : null, on = fin(now) && !etf;
    show('sh-top', on); shortCard(on); if (!on) { ['sh-why', 'sh-all'].forEach(i => show(i, false)); return; }
    const h = ((si && si.history) || []).filter(r => fin(r.pct)), k = step(now, LEVEL), rel = si && h.length > 5 ? si.rel_pct : null, kr = fin(rel) ? step(rel, [-25, -8, 8, 25, Infinity]) : -1, days = (si && si.days) ?? st.short_ratio, p = priceNow(), oi = pc && (pc.oi_ratio ?? pc.vol_ratio);
    const HEAVY = ['Barely', 'Lightly', 'Moderately', 'Heavily', 'Very heavily'];
    put($('sh-head'), topline('How heavily is it bet against?', HEAVY[k], ANTI[k], si ? when(si.as_of) : ''));
    put($('ov-short-h'), `<div class="kf-h"><h3 class="kf-t"><a href="#short" data-goto="short">Short interest</a></h3><b class="${ANTI[k]}">${HEAVY[k]} bet against</b></div>`);
    const ds = h.map(r => r.days).filter(fin), da = ds.length > 5 ? ds.reduce((a, v) => a + v, 0) / ds.length : null, peers = (si && si.peers) || {}, cap = (state.S.live && state.S.live.marketCap) ?? (state.S.stock && state.S.stock.quote && state.S.stock.quote.market_cap);
    const usd = si && p ? si.shares * p : null, part = usd && cap ? usd / cap * 100 : null, HOW = ['Very low', 'Low', 'Moderate', 'High', 'Very high'];
    const peaks = [
      { l: 'Sold short', v: pc2(now), n: now, at: LEVEL, z: 40, w: HOW, tip: 'Short sellers borrow shares and sell them, hoping to buy them back for less. This is what they have sold as a share of all the shares that trade freely.', say: [`${pc2(now)} of its shares`, peers.all && `${pc2(peers.all)} is usual for a stock`] },
      kr >= 0 && { l: 'vs. average', v: spct(rel / 100), n: rel, at: [-25, -8, 8, 25, Infinity], a: -60, z: 60, w: ['Far below', 'Below', 'About average', 'Above', 'Far above'], tip: 'How far the share sold short is from its own average of the past year.', say: [`${pc2(now)} sold short now`, `${pc2(si.avg_pct)} on average this past year`] },
      usd && { l: 'Bet against it', v: cx.big(usd), n: part ?? now, at: LEVEL, z: 40, w: HOW, tip: 'What the shares sold short are worth at today’s price. The height is how large that is next to the whole company.', say: [`${count(si.shares)} shares sold short`, part && `${pc2(part)} of what the company is worth`] },
      fin(days) && { l: 'Days to buy back', v: days.toFixed(1), n: days, at: [2, 4, 7, 10, Infinity], z: 15, w: HOW, tip: 'How many days of normal trading it would take short sellers to buy back everything they sold.', say: [`${days.toFixed(1)} days of normal trading`, da && `${da.toFixed(1)} on average this past year`] },
      fin(oi) && { l: 'Put to call ratio', v: oi.toFixed(2), n: oi, at: [0.4, 0.6, 0.9, 1.3, Infinity], z: 2, w: ['Expects a rise', 'Leans to a rise', 'Balanced', 'Leans to a fall', 'Expects a fall'], tip: 'Options that pay off if the price falls, for every one that pays off if it rises. Around 0.7 is usual for a stock.', say: [`${Math.round(oi * 100)} bets on a fall for every 100 on a rise`, 'Around 70 is usual'] }].filter(Boolean);
    chart('short', 'sh-chart', b => ridge(b, peaks)); chart('overview', 'ov-short-c', b => ridge(b, peaks, true));

    const old = m => h.find(r => Date.parse(r.date) > Date.now() - m * 30.4 * 864e5), y = h[0], q = old(3.6), was = kr >= 0 ? [['Now', now, 'v'], q && ['3 months ago', q.pct, 'g'], y && Date.now() - Date.parse(y.date) > 300 * 864e5 && ['A year ago', y.pct, 'g'], ['Year’s average', si.avg_pct, 'g']].filter(Boolean) : [], wm = Math.max(...was.map(w => w[1]));
    const pm = Math.max(now, peers.group || 0, peers.all || 0), gap = peers.group ? now / peers.group : peers.all ? now / peers.all : null, kg = step(gap, [0.5, 0.8, 1.25, 2, Infinity]), kd = fin(days) ? step(days, [2, 4, 7, 10, Infinity]) : -1;
    const puts = pc && ((pc.put_oi || 0) + (pc.call_oi || 0)) ? pc.put_oi / (pc.put_oi + pc.call_oi) : null, ko = fin(oi) ? step(oi, [0.4, 0.6, 0.9, 1.3, Infinity]) : -1;
    cards('sh-why', 'sh-grid', [
      was.length > 2 && { t: 'Is it more than usual?', tip: 'Today’s short interest next to its own past. Rising bets mean more investors expect the price to fall.', body: was.map(([l, v, c]) => bar(l, v / wm, c, pc2(v))).join(''), words: ['Far below average', 'Below average', 'About average', 'Above average', 'Far above average'], on: kr, tn: ANTI[kr], a: 'Below', b: 'Above' },
      fin(gap) && { t: 'More than other stocks?', tip: `The figure in the middle for ${peers.group ? `its ${peers.kind} and for ` : ''}all US stocks worth $300M or more.`, body: bar(cx.SYM, now / pm, 'v', pc2(now)) + (peers.group ? bar(peers.kind === 'sector' ? 'Sector' : 'Industry', peers.group / pm, 'g', pc2(peers.group)) : '') + (peers.all ? bar('All stocks', peers.all / pm, 'g', pc2(peers.all)) : ''), words: ['Far less', 'Less', 'About the same', 'More', 'Far more'], on: kg, tn: ANTI[kg], a: 'Less', b: 'More' },
      ko >= 0 && { t: 'What do options say?', tip: 'Calls pay off if the price rises, puts if it falls. Puts are also bought as insurance, so a few more of them is normal.', body: (fin(puts) ? `<div class="ex-g">${lbl('Open contracts')}<div class="ex-ud" aria-hidden="true"><i class="good" style="flex:${1 - puts}"></i><i class="bad" style="flex:${puts}"></i></div><div class="ex-e"><span><b>${pct(1 - puts)}</b> calls</span><span><b>${pct(puts)}</b> puts</span></div></div>` : '') + (fin(pc.vol_ratio) ? `<div class="ex-g">${lbl('Traded today')}<div class="ex-ud" aria-hidden="true"><i class="good" style="flex:${1}"></i><i class="bad" style="flex:${pc.vol_ratio}"></i></div><div class="ex-e"><span><b>${pct(1 / (1 + pc.vol_ratio))}</b> calls</span><span><b>${pct(pc.vol_ratio / (1 + pc.vol_ratio))}</b> puts</span></div></div>` : ''), words: ['Betting on a rise', 'Leaning to a rise', 'Balanced', 'Leaning to a fall', 'Betting on a fall'], on: ko, tn: ANTI[ko], a: 'Rise', b: 'Fall' },
      kd >= 0 && { t: 'Could they get squeezed?', tip: 'If the price jumps, short sellers may have to buy back at once, which pushes it up further. The longer that takes and the more is sold short, the bigger the jump can be.', body: bar('Days to buy back', days / Math.max(days, da || 0, 5), 'v', days.toFixed(1)) + (da ? bar('Year’s average', da / Math.max(days, da, 5), 'g', da.toFixed(1)) : '') + bar('Sold short', now / Math.max(now, 25), 'v', pc2(now)), ...squeeze(now, days), a: 'Unlikely', b: 'Likely' }]);

    show('sh-all', h.length > 1); if (h.length < 2) return;
    const rows = [...h].reverse(), list = shAll ? rows : rows.slice(0, 6);
    put($('sh-all'), `<div class="sk-card-hdr"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr('Brokers report short positions to FINRA twice a month. Each report comes out about two weeks later. Earlier share counts are adjusted for splits.')}>Every report</span></h2></div>
      <table class="sk-table ow-t ow-s"><thead><tr><th>Date</th><th>Sold short</th><th>Change</th><th class="pg-om">Shares</th><th>Days to buy back</th></tr></thead><tbody>${list.map((r, i) => { const b = rows[i + 1], c = b && b.shares ? r.shares / b.shares - 1 : null; return `<tr${K.src(FINRA(r.date))}><td>${K.from(FINRA(r.date), `<b>${when(r.date)}</b>`, 'Open FINRA’s report for every stock (a large text file)')}</td><td><b>${pc2(r.pct)}</b></td><td class="${!fin(c) || Math.abs(c) < 0.0005 ? '' : c > 0 ? 'dn' : 'up'}">${fin(c) ? spct(c, 1) : NA}</td><td class="pg-om">${count(r.shares)}</td><td>${fin(r.days) ? r.days.toFixed(1) : NA}</td></tr>`; }).join('')}</tbody></table>${rows.length > 6 ? `<button type="button" class="sk-read-more">${shAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}`);
    $('sh-all').onclick = e => { if (e.target.closest('button')) { shAll = !shAll; shorts(); } };
  }
  // The same picture on the Overview, beside sales and profit. Its place is kept while the figures load
  function shortCard(on) {
    const S = state.S, wait = !on && !S.extras && !!S.stock && !S.stock.is_etf;
    show('ov-short', on || wait); if (wait) put($('ov-short-h'), '<div class="kf-h"><h3 class="kf-t">Short interest</h3></div>');
    show('ov-two', !!((on || wait) || !$('ov-trend').hidden));
  }
  function squeeze(p, d) {   // both have to be high: a small short position can't move the price, a large one that is bought back in a day hardly does
    const on = Math.min(p >= 20 ? 3 : p >= 10 ? 2 : p >= 5 ? 1 : 0, d >= 7 ? 3 : d >= 4 ? 2 : d >= 2 ? 1 : 0);
    return { on, tn: 'na', words: ['Unlikely', 'Not very likely', 'Possible', 'Primed for one'] };
  }
  // Every figure is a peak in one range: the higher and redder it stands, the more heavily the stock is bet against.
  // Heights follow the five levels the words and colours use, so peaks of different figures can be compared
  // fill: the box has a height of its own, which the picture and the words under it take up
  let ridges = 0;
  function ridge(box, list, fill) {
    box._again = () => ridge(box, list, fill);
    if (fill && !box._ro) (box._ro = new ResizeObserver(() => box.offsetParent && box._again())).observe(box);   // the chart beside it can come later and set another height
    const id = box._rid || (box._rid = 'sh' + ++ridges), W = Math.round(box.clientWidth), n = list.length, key = W + (fill ? `x${box.clientHeight}` : '') + JSON.stringify(list); if (W < 80 || box._key === key) return; box._key = key;
    const sm = W < 620, T = sm ? 54 : 46, cw = W / n, X = i => cw * (i + 0.5), kn = list.map(q => step(q.n, q.at)), tone = i => ANTI[kn[i]];
    const high = list.map((q, i) => { const lo = kn[i] ? q.at[kn[i] - 1] : q.a || 0, hi = fin(q.at[kn[i]]) ? q.at[kn[i]] : q.z; return Math.max(0.09, (kn[i] + Math.max(0, Math.min(1, (q.n - lo) / (hi - lo)))) / 5); });
    const words = `<div class="sh-k" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${list.map((q, i) => `<div><p><span class="sk-dotted"${cx.tipAttr(q.tip)}>${q.l}</span></p><b class="${tone(i)}">${q.w[kn[i]]}</b></div>`).join('')}</div>`, top = Math.max(0.45, ...high);
    let tall = sm ? 175 : 258; box.classList.toggle('tight', cw < 88);
    if (fill) { box.innerHTML = words; tall = Math.max(90, box.clientHeight - box.firstChild.offsetHeight - parseFloat(getComputedStyle(box.firstChild).marginTop) - T - 2) / top; }
    const B = Math.round(T + top * tall), H = B + 2;   // one scale for every stock, without empty space above a low range
    // soft peaks that run into each other and come down to the ground at both ends
    const s = cw * 0.36, end = x => { const u = Math.max(0, 1 - Math.min(x, W - x) / (cw * 0.5)); return (1 - u * u) ** 2 / Math.exp(-0.9 * (u * cw * 0.5 / s) ** 2); }, raw = x => high.reduce((a, v, i) => a + v * Math.exp(-0.9 * ((x - X(i)) / s) ** 2), 0) * end(x);
    const fit = high.map((v, i) => v / raw(X(i))), m = 1.5, up = x => { const at = Math.max(0, Math.min(n - 1, x / cw - 0.5)), i = Math.floor(at), q = at - i, e = q * q * (3 - 2 * q); return raw(x) * (fit[i] + ((fit[i + 1] ?? fit[i]) - fit[i]) * e); };
    const Y = v => B - m - v * tall, N = Math.round(W / 1.5), pts = Array.from({ length: N + 1 }, (_, i) => { const x = m + (W - 2 * m) * i / N; return [x, Y(up(x))]; }), line = 'M' + pts.map(p => p.map(f1).join()).join('L');
    // green to red goes through the grey of an average figure, not through brown
    const v = t => `var(--k-${t})`, mix = (a, b, q) => `color-mix(in srgb, ${v(b)} ${q}%, ${v(a)})`, good = t => t === 'good' || t === 'best', stops = [];
    list.forEach((_, i) => {
      const a = tone(i), b = i < n - 1 ? tone(i + 1) : a, x = q => (X(i) + cw * (0.08 + 0.84 * q)) / W; stops.push([X(i) / W, v(a)]); if (a === b) return;
      const turn = a !== 'ok' && b !== 'ok' && good(a) !== good(b), leg = (p, q, x0, x1) => [[0, 0], [0.2, 10], [0.35, 28], [0.5, 50], [0.65, 72], [0.8, 90], [1, 100]].forEach(([k, c]) => stops.push([x(x0 + (x1 - x0) * k), mix(p, q, c)]));
      if (turn) { leg(a, 'ok', 0, 0.5); leg('ok', b, 0.5, 1); } else leg(a, b, 0, 1);
    });
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="sh-r" role="img" aria-label="${list.map((q, i) => `${q.l} ${q.v}, ${q.w[kn[i]].toLowerCase()}`).join('. ')}">
      <defs><linearGradient id="${id}c" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0">${stops.map(([o, c]) => `<stop offset="${o.toFixed(4)}" style="stop-color:${c}"/>`).join('')}</linearGradient><linearGradient id="${id}f" gradientUnits="userSpaceOnUse" x1="0" y1="${B - tall}" x2="0" y2="${B}"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient><mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}f)"/></mask></defs>
      <g class="r"><path d="${line}Z" fill="url(#${id}c)" mask="url(#${id}m)"/><path d="${line}Z" class="l" style="stroke:url(#${id}c)"/></g>${list.map((q, i) => `<text x="${f1(X(i))}" y="${f1(Math.min(...pts.filter(p => Math.abs(p[0] - X(i)) < 26).map(p => p[1])) - (sm ? 10 : 14))}" text-anchor="middle">${q.v}</text>`).join('')}</svg>${words}`;
    const svg = box.firstChild, text = svg.querySelectorAll('text'), cols = box.querySelectorAll('.sh-k > div'), tip = tipFor(box, W), off = () => { box.classList.remove('hot'); [...text, ...cols].forEach(t => t.classList.remove('on')); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = e => {
      const i = Math.max(0, Math.min(n - 1, Math.floor((e.clientX - svg.getBoundingClientRect().left) / cw))), q = list[i], x = X(i); off(); box.classList.add('hot'); text[i].classList.add('on'); cols[i].classList.add('on');
      const by = text[i].getBBox().width / 2 + 14; tip.show(0, Math.min(B - 58, Math.max(0, Y(high[i]) - 44)), `<b>${q.say[0]}</b>${q.say[1] ? `<span>${q.say[1]}</span>` : ''}`);
      const t = box.querySelector('.pg-tip'), w = t.offsetWidth; if (sm) { t.style.left = `${Math.max(0, Math.min(W - w, x - w / 2))}px`; t.style.top = `${text[i].getBBox().y - t.offsetHeight - 6}px`; } else t.style.left = `${x + by + w <= W ? x + by : x - by - w}px`;   // beside the figure or above it, never over it
    };
    svg.onpointerleave = off;
  }

  add([funds, insiders, shorts], { ownership: loadFull, insiders: loadTrades });
})();
