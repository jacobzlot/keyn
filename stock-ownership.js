/**
 * Stock page: who owns the company and who bets against it. Pages of window.KeynPages (stock-pages.js):
 *
 *   Ownership > Funds               the funds that own it and which way they moved in the quarter (13F filings)
 *   Ownership > Insiders            what the people who run it buy and sell (Form 4)
 *   Risk > Short interest           how heavily the stock is bet against (FINRA)
 *
 * The totals come with the page's own data. Every fund and every trade come from /api/stock/<sym>/ownership, which
 * needs the "ownership_full" feature; without it the totals stay and a note says what is locked.
 */
(function () {
  'use strict';
  const { $, chart, tipFor, put, show, pct, spct, fin, T5, step, priceNow, filed, state, add } = window.KeynPages.kit;
  const K = window.KeynKit, { topline, graphs } = window.KeynViews.parts, NA = '–', f1 = v => v.toFixed(1), YEAR = 365 * 864e5;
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
  function cards(box, grid, list) {
    const l = list.filter(Boolean);
    put($(grid), l.map(c => `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(c.tip)}>${K.said(c.says[c.on], c.tn)}</span></h3><div class="kb-m">${c.body}</div>${K.meter(c.says.length, c.on, c.tn, '', c.a, c.b)}</div>`).join(''));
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
    put($('ow-fn-top'), topline(known ? `Funds are *${['selling', 'selling a little', 'holding steady', 'buying a little', 'buying'][k]}*` : 'Funds that own it', '', T5[k], q));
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
      fin(d.ownership_pct) && { tip: 'Insiders are its executives, its directors and anyone with over 10% of the shares. Everyone else is mostly people with their own account.', body: bar('Funds', fd / 100, 'v', p100(fd)) + (fin(ins) ? bar('Insiders', ins / 100, 'v', p100(ins)) : '') + (rest > 0.5 ? bar(fin(ins) ? 'Everyone else' : 'Others', rest / 100, 'g', p100(rest)) : ''), says: ['hardly any', 'some', 'about half', 'most', 'nearly all'].map(x => `Funds own *${x}* of the company`), on: wk, tn: 'na', a: 'Few funds', b: 'All funds' },
      more + less > 4 && { tip: 'How many funds bought and how many sold in the quarter, however large they are. A few big ones can still outweigh the rest.', body: `${bar('Added', d.increased / Math.max(more, less), 'good', num(d.increased))}${bar('Bought in', d.new_positions / Math.max(more, less), 'good', num(d.new_positions))}${bar('Trimmed', d.decreased / Math.max(more, less), 'bad', num(d.decreased))}${bar('Sold out', d.closed_positions / Math.max(more, less), 'bad', num(d.closed_positions))}`, says: ['*Far more* funds sold than bought', '*More* funds sold than bought', '*As many* funds bought as sold', '*More* funds bought than sold', '*Far more* funds bought than sold'], on: wm, tn: T5[wm], a: 'Sellers', b: 'Buyers' },
      fin(t10) && top.length > 9 && { tip: 'If a few funds own a large part, the price can swing when one of them sells.', body: bar('Biggest fund', top[0].pct_out / 100, 'v', p100(top[0].pct_out)) + bar('Biggest 3', top.slice(0, 3).reduce((a, x) => a + x.pct_out, 0) / 100, 'v', p100(top.slice(0, 3).reduce((a, x) => a + x.pct_out, 0))) + bar('Biggest 10', t10 / 100, 'v', p100(t10)), says: ['spread out', 'fairly spread out', 'fairly concentrated', 'concentrated'].map(x => `Fund holdings are *${x}*`), on: wc, tn: ['best', 'good', 'ok', 'bad'][wc], a: 'Spread out', b: 'Concentrated' },
      fin(hc) && { tip: 'All the shares held by funds at the end of each quarter, adjusted for splits.', body: h.slice(-4).map(x => bar(quarter(x.period), x.shares / hm, 'v', count(x.shares))).join(''), says: ['falling', 'edging down', 'steady', 'edging up', 'rising'].map(x => `What funds own is *${x}*`), on: wh, tn: T5[wh], a: 'Falling', b: 'Rising' }]);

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
    put($('ow-in-top'), topline(k == null ? 'Insiders are *not trading*' : `Insiders are *${['selling', 'mostly selling', 'buying and selling', 'mostly buying', 'buying'][k]}*`, '', tn, sm.trades ? span[0].toUpperCase() + span.slice(1) : '')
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
    if (own.length) put($('ow-ins-kept'), `<div class="sk-card-hdr"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr(`What each of them sold or bought on the market ${HAD}, next to the shares they still hold. Anything sold before that isn’t counted. Selling shares the day they arrive as pay or from options is routine. Selling a large part of what they already owned says more, above all if it was recent.`)}>What each of them ${own.every(o => o.sold) ? 'sold' : own.every(o => !o.sold) ? 'bought' : 'traded'} ${HAD}</span></h2><span class="sk-card-note ow-key">${[[1, 'var(--k-vs, #c4b0f5)', 'Still theirs'], [own.some(o => o.pay > 0), 'var(--k-g)', 'Sold straight from pay or options'], [own.some(o => recent(o) > 0), 'var(--k-bad)', 'Sold in the past 3 months'], [own.some(o => o.sold && o.n - recent(o) > o.n * 0.005), 'var(--k-sold)', own.some(o => recent(o) > 0) ? 'Sold before that' : 'Sold over 3 months ago'], [own.some(o => !o.sold), 'var(--k-good)', 'Bought']].map(([on, c, l]) => on ? `<span><i style="background:${c}"></i>${l}</span>` : '').join('')}</span></div>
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
      nb + ns > 0 && { tip: 'How many different insiders bought and how many sold. Several buying at once is a stronger sign than one.', body: bar('Buyers', nb / Math.max(nb, ns), 'good', num(nb)) + bar('Sellers', ns / Math.max(nb, ns), 'bad', num(ns)), says: ['*No* insiders bought', '*More* insiders sold than bought', '*As many* insiders bought as sold', '*More* insiders bought than sold', '*No* insiders sold'], on: wp, tn: ['ok', 'ok', 'ok', 'good', 'best'][wp], a: 'Sellers', b: 'Buyers' },
      who.length > 0 && { tip: 'What each group bought minus what it sold. Big owners hold over 10% of the company. Executives know the business best.', body: who.map(r => bar(r, Math.abs(by[r]) / wm, by[r] > 0 ? 'good' : 'bad', `${by[r] > 0 ? '+' : '−'}${cx.big(Math.abs(by[r]))}`)).join(''), says: ['Executives are *selling*', 'Executives are *not trading*', 'Executives are *buying*'], on: by.Executives ? (by.Executives > 0 ? 2 : 0) : 1, tn: by.Executives > 0 ? 'good' : 'ok', a: 'Selling', b: 'Buying' },
      wl >= 0 && { tip: 'What insiders bought or sold, net, against the value of the whole company. Under 0.05% is small.', body: `<div class="kb-r plain"><span>${one ? 'Bought' : 'Sold'}, net</span><b>${cx.big(Math.abs(net))}</b></div><div class="kb-r plain"><span>The whole company</span><b>${cx.big(cap)}</b></div><div class="kb-r plain"><span>Part of the company</span><b>${part < 0.00005 ? 'Under 0.01%' : pct(part, 2)}</b></div>`, says: ['very little', 'a little', 'a fair amount', 'a lot', 'a great deal'].map(x => `Insiders ${one ? 'bought' : 'sold'} *${x}*`), on: wl, tn: one ? ['ok', 'ok', 'good', 'best', 'best'][wl] : ['ok', 'ok', 'ok', 'bad', 'worst'][wl], a: 'Little', b: 'Much' },
      fin(pace) && { tip: 'What they sold in the past 90 days against a usual 90 days in the 9 months before.', body: bar('Past 90 days', (sm.sells_90 || 0) / Math.max(sm.sells_90 || 0, past), 'v', cx.big(sm.sells_90 || 0)) + bar('Usual 90 days', past / Math.max(sm.sells_90 || 0, past), 'g', cx.big(past)), says: ['far below normal', 'below normal', 'normal', 'above normal', 'far above normal'].map(x => `Insider selling is *${x}*`), on: wq, tn: ['best', 'good', 'ok', 'bad', 'worst'][wq], a: 'Slower', b: 'Faster' }] : []);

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
  const LEVEL = [2, 5, 10, 20, Infinity], ANTI = ['best', 'good', 'ok', 'bad', 'worst'], TONE = ['good', 'good', '', 'bad', 'bad'];
  const pc2 = v => p100(v, v < 2 ? 2 : 1);   // small figures differ in the second decimal
  // The title in three graphs: the share sold short over the past year, how long buying back would take, and other stocks
  function shorts() {
    const x = state.S.extras || {}, si = x.short_interest, st = (state.S.prof && state.S.prof.stats) || {}, etf = state.S.stock && state.S.stock.is_etf, now = si ? si.current_pct : fin(st.short_pct_float) ? st.short_pct_float * 100 : null, on = fin(now) && !etf;
    show('sh-top', on || !!(si && !etf)); show('sh-grid', on);
    if (!on) {   // a new listing whose freely traded shares aren't known yet: how many were sold short, without the share
      if (si && !etf) put($('sh-head'), topline(`*${count(si.shares)} shares* of ${cx.SYM} are sold short`, '', '', when(si.as_of)) + '<p class="kv-sub">How much of the stock that is can’t be said yet: the number of shares that trade freely isn’t known.</p>');
      return;
    }
    const h = ((si && si.history) || []).filter(r => fin(r.pct)), k = step(now, LEVEL), days = (si && si.days) ?? st.short_ratio, p = priceNow(), peers = (si && si.peers) || {}, l = [];
    const y = h[0], year = y && Date.now() - Date.parse(y.date) > 300 * 864e5, ch = y && y.pct > 0 ? now / y.pct - 1 : null, far = fin(ch) && Math.abs(ch) >= 0.15 && Math.abs(now - y.pct) >= 0.3, up = ch > 0;
    const than = far && year ? `${up === k > 1 ? ', and' : ', but'} <b class="kv-said ${up ? 'bad' : 'good'}">${up ? 'more' : 'less'}</b> than a year ago` : '';
    put($('sh-head'), topline(`${cx.SYM} is *${['barely', 'lightly', 'moderately', 'heavily', 'very heavily'][k]}* bet against`, '', ANTI[k], si ? when(si.as_of) : '').replace('</h2>', `${than}</h2>`));
    // two reports a month: each month is named once
    const at = h.map((r, i) => ({ l: i && r.date.slice(0, 7) === h[i - 1].date.slice(0, 7) ? '' : when(r.date, { month: 'short' }), t: when(r.date) }));
    const usd = si && p ? si.shares * p : null, cap = (state.S.live && state.S.live.marketCap) ?? (state.S.stock && state.S.stock.quote && state.S.stock.quote.market_cap);
    if (h.length > 2) l.push({ key: 'sold', name: 'Shares sold short', word: !far ? 'Little changed' : `${up ? 'Up' : 'Down'} from ${pc2(y.pct)}`, tone: !far ? '' : up ? 'bad' : 'good',
      say: 'Short sellers borrow shares and sell them, hoping to buy them back for less. This is what they have sold as a share of all the shares that trade freely, reported twice a month.',
      card: [['Now', pc2(now)], ['Year’s average', pc2(si.avg_pct)], ...(usd ? [['Worth today', cx.big(usd)]] : []), ...(usd && cap ? [['Of the whole company', pc2(usd / cap * 100)]] : [])],
      g: { fmt: pc2, dates: true, key: [['v', 'Now', pc2(now)], ['', 'Shares', count(si.shares)]], items: at.map((o, i) => ({ ...o, told: [['v', '', pc2(h[i].pct)], ['', 'Shares', count(h[i].shares)]] })), lines: [{ n: 'Sold short', c: 'v', v: h.map(r => r.pct) }] } });
    const ds = h.map(r => r.days).filter(fin), avg = ds.reduce((a, v) => a + v, 0) / ds.length, d1 = v => v.toFixed(1);
    if (ds.length > 2 && fin(days)) l.push({ key: 'days', name: 'Days to buy back', word: `Squeeze ${['unlikely', 'not very likely', 'possible', 'likely'][squeeze(now, days)]}`, tone: '',
      say: 'How many days of normal trading short sellers would need to buy back everything they sold. If the price jumps they may all have to at once, which pushes the price up further: a squeeze. That takes many days and a lot sold short.',
      card: [['Now', d1(days)], ['Year’s average', d1(avg)]],
      g: { fmt: d1, dates: true, key: [['v', 'Now', d1(days)], ['', 'Year’s average', d1(avg)]], items: at.map((o, i) => ({ ...o, bars: [{ n: 'Days', c: 'v', v: h[i].days }] })) } });
    if (peers.all) {
      const mine = peers.group || peers.all, kind = peers.kind === 'sector' ? 'Sector' : 'Industry', m = step(now / mine, [0.5, 0.8, 1.25, 2, Infinity]), rows = [[cx.SYM, now, 'v'], ...(peers.group ? [[kind, peers.group, 'g']] : []), ['All stocks', peers.all, 'g']];
      l.push({ key: 'peers', name: 'Against other stocks', word: ['Far fewer bets', 'Fewer bets', 'About the same', 'More bets', 'Far more bets'][m], tone: TONE[m],
        say: `The share sold short, next to the stock in the middle of ${peers.group ? `the ${peers.kind} and of ` : ''}all US stocks worth $300M or more.`, card: rows.map(([n, v]) => [n, pc2(v)]),
        g: { fmt: pc2, own: 'Sold short', me: now, key: rows.map(([n, v, c]) => [c, n, pc2(v)]), items: rows.map(([n, v, c]) => ({ l: n, t: n, bars: [{ n: 'Sold short', c, v }] })) } });
    }
    graphs('short', 'sh-grid', 'si', l);
  }
  // both have to be high: a small short position can't move the price, a large one that is bought back in a day hardly does
  const squeeze = (p, d) => Math.min(p >= 20 ? 3 : p >= 10 ? 2 : p >= 5 ? 1 : 0, d >= 7 ? 3 : d >= 4 ? 2 : d >= 2 ? 1 : 0);

  add([funds, insiders, shorts], { ownership: loadFull, insiders: loadTrades });
})();
