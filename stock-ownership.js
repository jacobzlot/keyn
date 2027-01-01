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
  const KEEP = new Set(['LLC', 'LP', 'LLP', 'FMR', 'UBS', 'AG', 'PLC', 'SA', 'NV', 'USA', 'US', 'II', 'III', 'IV', 'NA', 'BNY', 'HSBC', 'BMO', 'TD', 'RBC', 'AXA', 'DWS', 'MFS', 'AQR', 'ETF', 'SG', 'JPM', 'CEO', 'CFO', 'COO', 'CCB', 'CIB', 'FIL', 'LBP', 'AM', 'EVP', 'SVP', 'VP', 'HR', 'IT', 'MKP', 'LPL', 'LSV', 'PNC', 'CAO', 'CTO']);
  const tidy = s => String(s || '').replace(/[A-Za-z][A-Za-z']*/g, w => w !== w.toUpperCase() || KEEP.has(w) ? w : w[0] + w.slice(1).toLowerCase()).replace(/\bEtfs\b/g, 'ETFs').replace(/(?<=\S) (Of|And|The)\b/g, x => x.toLowerCase()).replace(/\s*\/[a-z]{2,3}\/?\s*$|\\+$/i, '');
  // "BlackRock, Inc." fits a circle as "BlackRock"
  // filings carry the legal name; these are the ones people know
  const KNOWN = [[/^fmr\b/i, 'Fidelity'], [/^fil (ltd|limited)/i, 'Fidelity Intl'], [/^price t rowe/i, 'T. Rowe Price'], [/^charles schwab/i, 'Schwab'], [/^legal (&|and) general/i, 'L&G'], [/^bank of america/i, 'BofA'], [/^(bank of new york|bny)/i, 'BNY'], [/^bank of montreal/i, 'BMO'], [/^jp ?morgan/i, 'JPMorgan'], [/^goldman sachs/i, 'Goldman Sachs'], [/^ubs/i, 'UBS'], [/^geode/i, 'Geode'], [/^capital (world|research)/i, 'Capital Group'], [/^wells fargo/i, 'Wells Fargo'], [/^northern trust/i, 'Northern Trust'], [/^royal bank of canada/i, 'RBC'], [/^citadel/i, 'Citadel'], [/^clearbridge/i, 'ClearBridge'], [/^clear street/i, 'Clear Street']];
  const nick = s => (KNOWN.find(([r]) => r.test(String(s || '').trim())) || [])[1];
  const fund = s => /^fmr\b/i.test(s) ? 'Fidelity (FMR LLC)' : /^price t rowe/i.test(s) ? 'T. Rowe Price Associates' : tidy(s).replace(/^Jpmorgan/, 'JPMorgan').replace(/\bL\.? ?P\.?$/, 'LP');
  const plain = s => tidy(s).replace(/\s*\/[a-z]{2,3}\/?\s*$/i, '').replace(/[,.]/g, '').replace(/(\s+(inc|com|corp|corporation|management|partners?|advis[oe]rs?|asset|investments?|limited|partnership|llc|l p|lp|llp|ltd|plc|co|company|group|holdings?|na|sa|ag|nv|the|of|&))+\s*$/i, '').trim(), brief = s => nick(s) || plain(s);
  const bar = (l, w, c, v) => `<div class="kb-r"><span>${l}</span><span class="kb-t"><i style="background:var(--k-${c});width:${w ? Math.max(1.5, Math.min(100, w * 100)).toFixed(1) : 0}%"></i></span><b>${v}</b></div>`;
  function cards(box, grid, list) {
    const l = list.filter(Boolean);
    put($(grid), l.map(c => `<div class="kb"><h3><span class="sk-dotted"${cx.tipAttr(c.tip)}>${K.said(c.says[c.on], c.tn)}</span></h3><div class="kb-m">${c.body}</div>${K.meter(c.says.length, c.on, c.tn, '', c.a, c.b)}</div>`).join(''));
    $(grid).className = 'kv-grid own n' + (l.length || 1); show(box, l.length > 0);
  }
  const LIST = window.__ol || '1';
  // Every fund and every trade: a title, a switch, a search box, and the rows. The search box is never redrawn, so typing in it is safe.
  // kinds: [[key, name]]; rows(kind): [{ find, url, ... }]; cols: sortable columns [name, value, html, class, tip]
  function list(box, { title, tip, find, kinds, rows, line, cols, by }) {
    let kind = kinds[0][0], q = '', n = 12, sort = by;
    box.innerHTML = `<div class="ol-top"><h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr(tip)}>${title}</span></h2><span class="kv-sw" role="group" aria-label="${title}">${kinds.map(([k, l]) => `<button type="button" data-k="${k}">${l}</button>`).join('')}</span><input type="search" class="ow-find" placeholder="${find}" aria-label="${find}" autocomplete="off"></div><div data-l></div><button type="button" class="sk-read-more" data-more></button>`;
    const e = x => box.querySelector(x), more = e('[data-more]'), attr = u => K.src(u).replace(' class="k-src"', ''), cls = u => K.src(u) ? ' k-src' : '';
    const paint = () => {
      let all = rows(kind).filter(r => !q || r.find.includes(q)); if (LIST === '2') { const f = cols[sort[0]][1]; all = [...all].sort((a, b) => { const x = f(a), y = f(b); return (x == null) - (y == null) || (x < y ? -1 : x > y ? 1 : 0) * sort[1]; }); }
      const l = all.slice(0, n), h = Math.ceil(l.length / 2);
      box.querySelectorAll('[data-k]').forEach(b => { b.classList.toggle('on', b.dataset.k === kind); b.setAttribute('aria-pressed', b.dataset.k === kind); });
      const one = r => { const x = line(r, kind); return `<div class="ol-r${cls(r.url)}"${attr(r.url)}${x.tip ? cx.tipAttr(x.tip) : ''}><span class="ol-i ${x.tn}" aria-hidden="true">${esc(x.ini)}</span><span class="ol-n"><b>${K.from(r.url, esc(x.name))}${x.of ? `<i>${esc(x.of)}</i>` : ''}</b><small>${x.did}</small></span><span class="ol-v"><b class="${x.tn === 'v' && x.sign ? 'v' : ''}">${x.v}</b><small>${x.at}</small></span></div>`; };
      put(e('[data-l]'), !l.length ? '<p class="ow-no">Nothing matches.</p>' : LIST === '1' ? `<div class="ol">${l.length > 3 ? `<div>${l.slice(0, h).map(one).join('')}</div><div>${l.slice(h).map(one).join('')}</div>` : `<div>${l.map(one).join('')}</div>`}</div>`
        : `<div class="ot ${cols.cls}"><div class="ot-h">${cols.map(([name, f, , c = '', t], i) => name ? `<button type="button" data-s="${i}" class="${c}${sort[0] === i ? ' on' : ''}"${t ? cx.tipAttr(t) : ''}>${name}<svg viewBox="0 0 10 10" aria-hidden="true"><path d="${sort[0] === i && sort[1] > 0 ? 'M2 6.5 5 3.5 8 6.5' : 'M2 3.5 5 6.5 8 3.5'}"/></svg></button>` : `<span class="fc-e ${c}"><i>Sold</i><i>Bought</i></span>`).join('')}</div>${l.map(r => `<div class="ot-r${cls(r.url)}"${attr(r.url)}>${cols.map(([, , html, c = '']) => `<span class="${c}">${html(r)}</span>`).join('')}</div>`).join('')}</div>`);
      more.hidden = all.length <= 12; more.textContent = all.length > n ? `Show ${num(Math.min(48, all.length - n))} more` : 'Show fewer';
    };
    box.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.k != null) { kind = b.dataset.k; n = 12; } else if (b.dataset.s != null) { const k = +b.dataset.s; sort = [k, sort[0] === k ? -sort[1] : k ? -1 : 1]; } else if ('more' in b.dataset) n = b.textContent === 'Show fewer' ? 12 : n + 48; else return;
      const s = b.dataset.s; paint(); if (s != null) e(`[data-s="${s}"]`).focus({ preventScroll: true });
    };
    e('.ow-find').oninput = ev => { q = ev.target.value.trim().toLowerCase(); n = 12; paint(); };
    paint();
  }
  const initials = s => { const w = s.replace(/,? (Jr|Sr|II|III|IV)\.?$/, '').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(x => /^[A-Za-z0-9]/.test(x)); return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); };
  // where the price went since, and a dot on a scale from sold to bought
  const since = g => !fin(g) ? NA : `<em class="${Math.round(g * 100) > 0 ? 'up' : Math.round(g * 100) < 0 ? 'dn' : ''}">${spct(g)}</em>`;
  const dot = v => !v ? '<span class="kr mid na"><i style="left:50%"></i></span>' : `<span class="kr ${v > 0 ? 'good' : 'bad'} mid"><i style="left:${(50 + Math.sign(v) * (5 + 40 * Math.min(1, Math.abs(v)))).toFixed(1)}%"></i></span>`;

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
    if (!on) { show('ow-funds', false); ['ow-funds-hero', 'ow-funds-all'].forEach(i => show(i, false)); return; }
    const v = d.shares_change_pct, known = fin(v), k = known ? step(v, [-3, -0.5, 0.5, 3, Infinity]) : -1, q = quarter(d.period), over = d.ownership_pct > 100;
    const fl = d.flow, sh = d.shares ? d.value / d.shares : null, usd = n => cx.big(n * sh), all = (full && full.holders) || d.top || [], left = (full && full.closed) || [];
    const names = (l, n) => l.sort((a, b) => n(b) - n(a)).map(x => brief(x.name)).filter((x, i, a) => a.indexOf(x) === i), did = s => names(all.filter(x => x.status === s), x => Math.abs(x.change || 0)), fs = n => `${num(n || 0)} fund${n === 1 ? '' : 's'}`;
    const rows = !(fl && sh) ? [] : [{ l: 'Added more', n: fl.increased, k: d.increased, who: did('increased'), buy: 1 }, { l: 'New owners', n: fl.new, k: d.new_positions, who: names(all.filter(x => x.status === 'new'), x => x.shares), buy: 1 },
      { l: 'Sold some', n: fl.decreased, k: d.decreased, who: did('decreased') }, { l: 'Sold all', n: fl.closed, k: d.closed_positions, who: names([...left], x => x.prev_shares) }].filter(x => x.n > 0).map(x => ({ ...x, sub: fs(x.k), v: `${x.buy ? '+' : '−'}${usd(x.n)}` }));
    show('ow-funds', known && rows.length > 0);
    if (known && rows.length) {
      const title = topline(`Funds are *${['selling', 'selling a little', 'holding steady', 'buying a little', 'buying'][k]}*`, '', T5[k], q), box = $('ow-funds-in');
      river('ownership', box, title, { k: 'Funds own', v: over ? 'Over 100%' : p100(d.ownership_pct), s: `Worth <em>${cx.big(d.value)}</em>` }, rows);
    }

    const top = d.top || [];
    show('ow-funds-hero', top.length > 2);
    if (top.length > 2) {
      const has = s => top.some(h => s.includes(h.status));
      const t10 = d.top10_pct;
      put($('ow-funds-key'), `<h2 class="sk-card-title"><span class="sk-dotted"${cx.tipAttr(`The ${top.length} biggest funds. The larger the circle, the more of the company the fund owns. The colour is what it did in the quarter.`)}>${K.said(fin(t10) && top.length > 9 ? `The 10 biggest funds own *${p100(t10, 0)}*` : `The ${top.length} biggest funds`, 'v')}</span></h2><span class="ow-key">${!known ? '' : [[['new', 'increased'], 'v', 'Bought'], [['decreased'], 's', 'Sold'], [['unchanged', null, undefined], 'n', 'No change']].map(([s, c, l]) => has(s) ? `<span><i class="${c}"></i>${l}</span>` : '').join('')}</span>`);
      chart('ownership', 'ow-funds-chart', b => circles(b, top, q));
    }

    const box = $('ow-funds-all'); show('ow-funds-all', true);
    cx.lockNote(box, 'sk-inst-lock', 'ownership_full', locked() ? { title: 'See every fund and how it changed', body: 'The full list of funds, with who bought, sold or left in the quarter, is part of Keyn Unlocked.' } : null);
    if (locked()) return show('ow-funds-all', false);
    if (!full) return failed ? again(box) : put(box, '<div class="pg-load">Loading…</div>');
    if (fundsFor === full) return; fundsFor = full; box._h = null;
    const px = priceNow(), look = x => ({ ...x, find: `${x.name} ${nick(x.name) || ''}`.toLowerCase(), d: x.status === 'new' ? x.shares : x.change });
    const held = (full.holders || []).map(look), gone = (full.closed || []).map(x => ({ ...look(x), status: 'gone', d: -x.prev_shares, pct_out: 0, shares: 0, value: 0 })), by = f => (a, b) => f(a) - f(b);
    if (!held.length) return show('ow-funds-all', false);
    const g = x => x.status === 'new' ? 1 : x.status === 'gone' ? -1 : x.status === 'unchanged' ? 0 : grew(x), told = x => ({ new: 'New owner', gone: 'Sold all of it', unchanged: 'No change' })[x.status] || (!fin(grew(x)) ? 'Change not known' : x.change > 0 ? `Bought ${grew(x) >= 10 ? 'over 1,000%' : pct(grew(x), grew(x) < 0.0995 ? 1 : 0)} more` : `Sold ${pct(-grew(x), grew(x) > -0.0995 ? 1 : 0)}`);
    const why = x => !fin(x.cost) ? '' : `Paid about ${cx.money(x.cost)} a share${px ? `, and the price is ${pct(Math.abs(px / x.cost - 1))} ${px < x.cost ? 'lower' : 'higher'} now` : ''}. An estimate: funds never report what they paid.${x.early ? ` It already owned shares in ${quarter(x.since)}, when its reports start, and those are counted at the price then.` : ''}`;
    const side = k => k === 'up' ? held.filter(x => x.d > 0).sort(by(x => -x.d)) : k === 'dn' ? [...held.filter(x => x.d < 0), ...gone].sort(by(x => x.d)) : held;
    const cols = [['Fund', x => brief(x.name), x => `<b>${K.from(x.url, esc(fund(x.name)))}</b>`, 'n'], ['Owns', x => x.pct_out, x => x.status === 'gone' ? 'None' : p100(x.pct_out, 2)], ['Worth', x => x.value, x => x.value ? `<b>${cx.big(x.value)}</b>` : NA], ['Paid, est.', x => x.cost, x => fin(x.cost) ? `<span class="ow-p"${cx.tipAttr(why(x))}>${cx.money(x.cost)}</span>` : NA, 'om', 'An estimate: funds never report what they paid. Shares added in a quarter are counted at the stock’s average price that quarter.'],
      ['Price since', x => px && x.cost ? px / x.cost - 1 : null, x => since(px && x.cost ? px / x.cost - 1 : null), 'om'], ['Change', g, x => x.status === 'gone' ? 'Sold all' : moved(x)], ['', null, x => dot(g(x) && Math.sign(g(x)) * Math.sqrt(Math.min(1, Math.abs(g(x))))), 'om r']]; cols.cls = 'fu';
    list(box, { title: 'Every fund', find: 'Find a fund', kinds: [['', 'All'], ['up', 'Bought'], ['dn', 'Sold']], rows: side, cols, by: [1, -1],
      tip: `From the filings large investors send the SEC after each quarter. They have 45 days to file, so the newest trades aren’t in them. Values are at today’s price.${d.holders > held.length ? ` These are the ${held.length} biggest of ${num(d.holders)} funds.` : ''}${d.late ? ` ${num(d.late)} funds that owned it a quarter earlier haven’t listed their holdings for ${q} yet.` : ''}`,
      line: (x, k) => ({ ini: initials(plain(fund(x.name).replace(/ \(.*/, ''))), tn: x.d > 0 ? 'v' : x.d < 0 ? 's' : '', name: fund(x.name), did: told(x), tip: why(x), sign: !!k, v: k ? `${x.d > 0 ? '+' : '−'}${cx.big(Math.abs(x.d) * (px || 0))}` : x.value ? cx.big(x.value) : p100(x.pct_out, 2), at: x.status === 'gone' ? 'None left' : `${p100(x.pct_out, 2)} of ${cx.SYM}` }) });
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
    const tn = x => ({ new: 'v', increased: 'v', decreased: 's' }[x.status] || '');
    const name = (o, x) => {
      const r = o.r * s; if (r < 25) return '';
      const words = brief(x.name).split(' '), wide = r * (r > 50 ? 1.7 : 1.62), at = Math.min(15, Math.max(11.5, r / 4.6)), fit = Math.floor(wide / (at * 0.57)), lines = [''];
      words.forEach(w => { const l = lines[lines.length - 1]; if (!l) lines[lines.length - 1] = w; else if ((l + ' ' + w).length <= fit) lines[lines.length - 1] += ' ' + w; else lines.push(w); });
      const ok = lines.length <= (r > 32 ? 2 : 1) && lines.every(l => l.length <= fit), n = ok ? lines : [words[0]], fs = ok ? at : Math.min(at, wide / (n[0].length * 0.57)), y = Y(o) - (n.length - 1) * fs * 0.6 - fs * 0.35;
      if (fs < 9.5) return '';
      return n.map((l, i) => `<text x="${f1(X(o))}" y="${f1(y + i * fs * 1.2)}" font-size="${f1(fs)}">${esc(l)}</text>`).join('') + `<text x="${f1(X(o))}" y="${f1(y + n.length * fs * 1.2 + fs * 0.12)}" font-size="${f1(at * (r > 60 ? 1.25 : 0.95))}" class="p">${p100(x.pct_out)}</text>`;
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
    show('ow-ins', on); if (!on) { ['ow-ins-kept', 'ow-ins-all'].forEach(i => show(i, false)); return; }
    const b = sm.buys_365 || 0, d = sm.sells_365 || 0, net = b - d, cap = (state.S.live && state.S.live.marketCap) ?? (s.quote && s.quote.market_cap), part = cap ? Math.abs(net) / cap : null, sum = b + d;
    // selling is routine, as shares are part of their pay: it only counts against the stock when it is large
    const share = sum ? b / sum : null, heavy = part > 0.002, k = share == null ? null : step(share, [0.2, 0.45, 0.55, 0.8, Infinity]), tn = k == null ? 'ok' : k > 2 ? (k === 4 ? 'best' : 'good') : k === 2 ? 'ok' : heavy ? 'bad' : 'ok';
    const from = sm.quarters_from || sm.first_trade, short = from && Date.now() - Date.parse(from) < 330 * 864e5, span = short ? `since ${when(from, { month: 'long', year: 'numeric' })}` : 'past year';
    const title = topline(k == null ? 'Insiders are *not trading*' : `Insiders are *${['selling', 'mostly selling', 'buying and selling', 'mostly buying', 'buying'][k]}*`, '', tn, sm.trades ? span[0].toUpperCase() + span.slice(1) : '');
    const px = window.KeynViews.prices(), rows = (trades || []).filter(t => (t.code === 'P' || t.code === 'S') && t.trade_date && t.value && Date.parse(t.trade_date) > Date.now() - YEAR), wait = '<div class="pg-load">Loading…</div>';
    const line = sum && rows.length && px && px.length > 20, who = people(rows);
    if (!sum || (trades && !rows.length)) put($('ow-ins-in'), title + `<p class="ow-no">${sm.trades ? 'No insider has bought or sold shares on the market. The changes below come from pay, options, taxes and gifts.' : 'No insider has reported a change in their shares.'}</p>`);
    else if (!trades) put($('ow-ins-in'), title + wait);
    else {
      put($('ow-ins-in'), title + '<div class="pg-chart" id="ow-ins-chart"></div>'); if (line) chart('insiders', 'ow-ins-chart', x => trail(x, px, rows, from));
    }
    show('ow-ins-kept', who.length > 0);
    if (who.length) {
      const B = who.filter(o => o.v > 0).length, n = who.length, l = who.slice(0, 12), h = Math.ceil(l.length / 2), top = Math.max(...l.map(o => Math.abs(o.v)));
      const row = o => `<div class="kt-r"><span class="kt-n">${esc(o.name)} <small>${esc(o.role)}</small></span><b class="kt-v">${o.v > 0 ? '+' : '−'}${cx.big(Math.abs(o.v))}</b><span class="kt-i">${o.part}</span><span class="kr ${o.v > 0 ? 'good' : 'bad'} mid"><i style="left:${(50 + Math.sign(o.v) * (6 + 38 * Math.sqrt(Math.abs(o.v) / top))).toFixed(1)}%"></i></span></div>`;
      const col = l => `<div><section class="kt"><div class="kt-h"><h3>Insider</h3><span class="kt-c">Money</span><span class="kt-c i"${cx.tipAttr('What they bought or sold as a part of their shares. Shares sold straight from pay or options aren’t counted.')}>Of theirs</span><span class="fc-e"><i>Sold</i><i>Bought</i></span></div>${l.map(row).join('')}</section></div>`;
      put($('ow-ins-kept'), topline(n === 1 ? `One insider *${B ? 'bought' : 'sold'}*` : !B ? `${n} insiders sold, *none* bought` : B === n ? `${n} insiders *bought*, none sold` : `${B} insider${B === 1 ? '' : 's'} *bought*, ${n - B} sold`, '', B > n / 2 ? 'good' : B ? 'ok' : heavy ? 'bad' : 'ok', '') + `<div class="kts${l.length > 3 ? '' : ' solo'}">${l.length > 3 ? col(l.slice(0, h)) + col(l.slice(h)) : col(l)}</div>`);
    }

    const box = $('ow-ins-all'); show('ow-ins-all', true);
    cx.lockNote(box, 'sk-ins-lock', 'ownership_full', locked() ? { title: 'See every insider trade', body: 'Every trade, option, award and gift insiders reported, and how much of their shares they kept, is part of Keyn Unlocked.' } : null);
    if (locked() || (!sm.trades && !((full && full.insiders) || []).length)) return show('ow-ins-all', false);
    if (!full) return failed ? again(box) : put(box, '<div class="pg-load">Loading…</div>');
    if (insFor === full) return; insFor = full; box._h = null;
    // one person's trades of the same kind on one day are one row
    const days = new Map(), now = priceNow(); (full.insiders || []).forEach(t => {
      const day = t.trade_date || t.filed_date, id = [t.owner_name, day, t.code, t.acquired].join('|'), o = days.get(id); if (!o) return days.set(id, { ...t, day, who: filed(t.owner_name), role: roleName(t.relationship), find: `${filed(t.owner_name)} ${t.owner_name} ${t.relationship || ''}`.toLowerCase() });
      o.shares = (o.shares || 0) + (t.shares || 0); o.value = o.value || t.value ? (o.value || 0) + (t.value || 0) : null;
    });
    const all = [...days.values()], real = t => t.code === 'P' || t.code === 'S', market = all.filter(real), rest = all.filter(t => !real(t)); if (!all.length) return show('ow-ins-all', false);
    const at = t => t.value && t.shares ? t.value / t.shares : null, sg = t => real(t) ? (t.code === 'P' ? 1 : -1) : 0, close = t => { const ms = Date.parse(t.day + 'T16:00:00Z'); if (!px || !px.length || ms < px[0][0] - 4 * 864e5) return null; return now / px.reduce((m, p) => Math.abs(p[0] - ms) < Math.abs(m[0] - ms) ? p : m)[1] - 1; }, most = Math.max(1, ...market.map(t => t.value || 0));
    const cols = [['Insider', t => t.who, t => `<b>${K.from(t.url, esc(t.who))}</b> <small>${esc(t.role)}</small>`, 'n'], ['Date', t => t.day, t => when(t.day)], ['Value', t => t.value, t => t.value ? `<b>${cx.big(t.value)}</b>` : NA], ['Price', at, t => at(t) ? cx.money(at(t)) : NA, 'om'], ['Price since', t => real(t) ? close(t) : null, t => real(t) ? since(close(t)) : NA, 'om', 'How much the price has moved since the day of the trade.'], ['Shares', t => t.shares, t => fin(t.shares) ? count(t.shares) : NA, 'om'], ['', null, t => real(t) ? dot(sg(t) * Math.sqrt((t.value || 0) / most)) : CODE[t.code] || 'Other', 'r']]; cols.cls = 'tr2';
    list(box, { title: 'Every trade', find: 'Find a person or role', cols, by: [1, -1], rows: k => k === 'up' ? market.filter(t => t.code === 'P') : k === 'dn' ? market.filter(t => t.code === 'S') : k === 'pay' ? rest : market,
      kinds: [market.length && ['', 'All'], market.some(t => t.code === 'P') && market.some(t => t.code === 'S') && ['up', 'Bought'], market.some(t => t.code === 'P') && market.some(t => t.code === 'S') && ['dn', 'Sold'], rest.length && ['pay', 'Pay and gifts']].filter(Boolean),
      tip: 'Insiders have two days to report a trade to the SEC. Only buying and selling on the market says what they think of the price. Pay, options, taxes and gifts are on their own.',
      line: t => ({ ini: initials(t.who), tn: sg(t) > 0 ? 'v' : sg(t) ? 's' : '', name: t.who, of: t.role, sign: true, did: real(t) ? `${CODE[t.code]} ${num(t.shares)} shares${at(t) ? ` at ${cx.money(at(t))}` : ''}` : CODE[t.code] || 'Other', v: real(t) ? `${sg(t) > 0 ? '+' : '−'}${cx.big(t.value || 0)}` : `${count(t.shares || 0)} shares`, at: when(t.day), tip: fin(t.shares_after) ? `Owned ${num(t.shares_after)} shares afterwards.` : '' }) });
  }
  // Who traded on the market in the past year: what each bought minus what they sold, and how much of their shares that was
  const roleName = r => { const big = /10% ?owner/i.test(r), s = String(r || '').replace(/,?\s*10% ?owner\s*/i, '').replace(/,?\s*Director\s*$/i, '').replace(/^[SE]*VP\s*:\s*/i, '').trim(); return !s ? /director/i.test(r) ? 'Director' : big ? 'Owns over 10%' : '' : tidy(s).replace(/\bOfcr\b/g, 'Officer').replace(/\bInn\b/g, 'Innovation').replace(/\bProd\b/g, 'Product').replace(/\bDsg\b/g, 'Design').replace(/,(?=\S)/g, ', ').replace(/\s*&\s*/g, ' & '); };
  function people(rows) {
    const by = new Map(), had = new Map(((full && full.stakes) || []).map(x => [x.name, x]));
    rows.forEach(t => { const o = by.get(t.owner_name) || { v: 0, role: t.relationship }; o.v += (t.code === 'P' ? 1 : -1) * t.value; by.set(t.owner_name, o); });
    return [...by].filter(([, o]) => o.v).map(([name, o]) => {
      // shares sold straight from pay or options aren't ones they had
      const x = had.get(name), sold = x && x.sold > x.bought, n = !x || !fin(x.kept) ? 0 : sold ? Math.max(0, x.sold - Math.max(x.pay || 0, x.bought)) : x.bought - x.sold, all = sold ? x.kept + n : Math.max((x && x.kept) || 0, n), v = n ? n / all : 0;
      return { name: filed(name), role: roleName(o.role), v: o.v, part: v && sold === o.v < 0 ? pct(v, v < 0.095 ? 1 : 0) : '' };
    }).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  }
  // What moved, as ribbons as thick as the money: bought in violet, sold in grey. The same rows as the Forecast page
  function river(page, box, title, t, rows) {
    const id = box.id + '-g', col = r => `var(--k-${r.buy ? 'v' : 'ok'})`;
    put(box, title + `<div class="kmx fcg ow-r" id="${id}"><div class="kmx-tot"><span>${t.k}</span><b>${t.v}</b>${t.s ? `<small>${t.s}</small>` : ''}</div><div class="kmx-s" id="${id}s"></div><div class="kmx-l">${rows.map((r, k) => `<div class="kmx-r" data-i="${k}"><span class="kmx-n">${r.l}${r.sub ? `<small>${r.sub}</small>` : ''}</span><span class="fcg-w"${r.who.length ? cx.tipAttr(r.who.slice(0, 12).join(', ')) : ''}>${esc(r.who.slice(0, 3).join(', '))}</span><b class="${r.buy ? 'v' : ''}">${r.v}</b></div>`).join('')}</div></div>`);
    chart(page, id + 's', b => K.split(b, { rows: rows.map(r => ({ share: r.n })), H: $(id).querySelector('.kmx-l').offsetHeight, shade: k => col(rows[k]) }));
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
    const mons = []; for (let d = new Date(pts[0][0]), m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); +m < last[0]; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) mons.push(m);
    const every = [1, 2, 3, 4].find(n => (W - 18) / 12 * n >= (sm ? 46 : 88)) || 6, D = { month: 'short', day: 'numeric', year: 'numeric' };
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
