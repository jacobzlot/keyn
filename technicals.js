/* The Technicals page: a chart to read, study and draw on (tech-cell.js, drawn by tech-chart.js), a guide beside it that teaches one
   idea at a time on this stock's own candles, then one section per question and every signal in a table.
   "Open chart" gives the chart the whole screen (?chart=1), with tech-desk.js around it: there the stock can be switched in place
   and the screen split into up to four charts. The toolbar, the guide and the panel are about the chart that was touched last.
   stock.js drives it: KeynTech.mount / redraw / unmount. The page is dark while it is open.
   technicals.html is the full view and nothing else (solo): it opens empty, and typing a ticker fills it. */
(() => {
  'use strict';
  const C = window.KeynChart, M = window.KeynMath, Cell = window.KeynCell, { RANGES, IVS, IV_NAME, FIT, nearest, day, daily, esc } = Cell, { fin } = M, { px, pct } = C, NA = '–';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), dir = v => !fin(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'dn';
  const store = { get(k, d) { try { const v = localStorage.getItem('keyn.tx.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('keyn.tx.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const CHEV = '<svg class="tx-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>', ico = d => `<svg class="tx-i" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
  // ── What the visitor chose ───────────────────────────────────────────────
  // The chart starts simple: the candles, two averages and the volume. Everything else is one tap away under Studies
  const USUAL = ['ma2', 'ma3', 'vol', 'earn'], BEFORE = 'levels,ma2,ma3,macd,rsi,vol';   // BEFORE: the six it used to start with. A saved set that is still those six was never a choice
  const mine = (() => { const d = C.fresh(USUAL); let s = store.get('set', {}); if (s && Object.keys(s).filter(k => s[k] && s[k].on).sort().join() === BEFORE) s = {}; Object.keys(d).forEach(k => { const q = s && s[k]; if (!q) return; d[k].on = !!q.on; (C.BY[k].set || []).forEach(p => { if (p.pick ? p.pick.includes(q[p.k]) : q[p.k] >= p.lo && q[p.k] <= p.hi) d[k][p.k] = q[p.k]; }); }); return d; })();
  const TYPES = [['candle', 'Candles', 'Open, high, low and close'], ['bar', 'Bars', 'The same, drawn thinner'], ['heikin', 'Heikin Ashi', 'Averaged candles: calmer, not real prices'], ['line', 'Line', 'Closing prices only'], ['area', 'Area', 'Closing prices, filled']];
  let range = store.get('range', '1Y'), ivPref = store.get('iv2', null); if (!RANGES.includes(range)) range = '1Y'; if (!FIT[ivPref]) ivPref = null;   // where a chart starts
  let type = store.get('type', 'candle'), log = !!store.get('log', false), guide = false, lesson = store.get('lesson', 'candles'), full = false;
  // The guide always starts closed, with its button glowing; it opens again on the lesson the visitor left
  if (!TYPES.some(t => t[0] === type)) type = 'candle';
  // A mutual fund has one price a day: no day to draw, and its candles would be dots
  const drawnAs = s => daily(s) && type !== 'area' ? 'line' : type;

  // The full view split into more charts: each with its own stock, range and candle size; the studies and the look are shared.
  // same: one stock on all of them. cross: the pointer on one shows on the others. cells: what each showed last
  const SPLITS = { one: 1, cols: 2, rows: 2, four: 4 }, START = ['1Y', '1D', '5Y', '1M'];
  const split = (() => { const s = store.get('split', null) || {}, ok = c => c && typeof c.s === 'string' && RANGES.includes(c.r); return { kind: SPLITS[s.kind] ? s.kind : 'one', same: !!s.same, cross: s.cross !== false, cells: (Array.isArray(s.cells) ? s.cells : []).slice(0, 4).map(c => ok(c) ? { s: c.s, r: c.r, i: FIT[c.i] ? c.i : null } : {}) }; })();
  // The header opens the full view already split: ?split=four. Read once, so a reload keeps what was chosen since
  const asked = (() => { const u = new URL(location.href), k = u.searchParams.get('split'); if (k == null) return false; u.searchParams.delete('split'); history.replaceState(history.state, '', u); if (!SPLITS[k]) return false; split.kind = k; store.set('split', split); return true; })();
  // The stocks compared with, on every chart. INK: a colour each, none of them an average's
  const INK = ['#22d3ee', '#f472b6', '#a3e635'], QUICK = [['^GSPC', 'S&P 500'], ['^NDX', 'Nasdaq-100'], ['^RUT', 'Small companies']];
  let vs = (() => { const s = store.get('vs', null), old = store.get('set', {}); if (Array.isArray(s)) return s.filter(x => x && typeof x.s === 'string').slice(0, 3).map(x => ({ s: x.s, n: String(x.n || x.s), c: INK.includes(x.c) ? x.c : INK[0] })); return old && old.spy && old.spy.on ? [{ s: '^GSPC', n: 'S&P 500', c: INK[0] }] : []; })();   // it used to be a study, for the S&P 500 alone

  // cells: the charts. cur: the one touched last; data, src, chart, live and hoverI are its own, kept in step by take()
  let root = null, opts = {}, solo = false, cells = [], cur = null, data = null, src = null, chart = null, live = null, hoverI = null, figs = [];
  const $ = q => root && root.querySelector(q);
  let page = '', pg = null, desk = null, side = store.get('side', true) !== false;   // page: the stock this page is about, pg: its readings, for the sections. The full view can be on another one
  const take = () => { ({ data, src, chart, live, hover: hoverI } = cur); };
  // An amount in what the stock trades in. The page's own stock has the page's own way of writing it
  function cash(c, v) {
    if (c.sym === page && opts.money) return opts.money(v); if (!fin(v)) return NA;
    return amount(v, c.sym, window.KEYN && KEYN.currency ? KEYN.currency(c.live && c.live.currency) : null);
  }
  function amount(v, sym, k) { const x = v.toLocaleString('en-US', { minimumFractionDigits: k && k.whole ? 0 : 2, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 }); return /^\^/.test(sym) ? x : k ? k.price(x) : '$' + x; }
  const money = v => cash(cur, v), own$ = v => opts.money ? opts.money(v) : '$' + px(v);

  // ── Opening and closing ──────────────────────────────────────────────────
  function mount(el, o) {
    root = el; opts = { ...o }; every = false; solo = !!opts.solo; page = solo ? null : opts.symbol; pg = null; if (!solo) codeRain();
    if (solo && !opts.symbol) { if (!asked) split.kind = 'one'; split.cells = []; }   // an empty desk
    root.innerHTML = skeleton(); addEventListener('popstate', onPop); 
    // Several charts come back as they were left, with the one in the address in use. at: which of them it is
    const at = solo && !narrow() ? split.cells.slice(0, SPLITS[split.kind]).findIndex(c => c.s && c.s === opts.symbol) : -1, w0 = at > 0 ? split.cells[0] : {}; cells = [cur = cell(w0.r || range, w0.i || ivPref)]; cur.sym = at > 0 ? w0.s : opts.symbol || ''; if (opts.lists) side = true;
    if (solo || wanted()) fill(true);   // a link straight to the full view
    root.addEventListener('click', onClick); root.addEventListener('change', onChange); root.addEventListener('submit', onSubmit); root.addEventListener('pointerdown', touched, true); root.addEventListener('focusin', touched); document.addEventListener('click', away); document.addEventListener('keydown', onKey); addEventListener('resize', size); if (solo) document.addEventListener('keydown', typing);
    cur.open(cur.sym); if (at > 0) turnTo(cells[at]); if (solo && cur.sym) about(); if (solo && !cur.sym) { if (opts.lists && desk && narrow()) desk.open(true); else find1st(); } if (KEEP) KEEP.start({ alerts: alertsMoved, drawn: s => cells.forEach(c => { if (c.sym === s && c.chart) c.chart.reload(true); }) });
  }
  // Without a stock the cursor waits in the search box; a phone would put its keyboard over the chart, so there it waits for a tap.
  // With one, typing letters anywhere starts the next ticker
  const find1st = () => { if (desk && !narrow()) desk.find(); };
  const typing = e => { if (!e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey && /^[a-z^]$/i.test(e.key) && !document.querySelector('dialog[open]') && !(e.target.closest && e.target.closest('input,textarea,select,[contenteditable]'))) { menu(); find1st(); } };
  function unmount() {
    if (KEEP) KEEP.stop(); clearTimeout(noteT); noteFor = ''; stopRain(); leave(); cells.forEach(c => c.destroy()); cells = []; removeEventListener('popstate', onPop);
    document.removeEventListener('click', away); document.removeEventListener('keydown', onKey); document.removeEventListener('keydown', typing); removeEventListener('resize', size);
    if (root) { root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('submit', onSubmit); root.removeEventListener('pointerdown', touched, true); root.removeEventListener('focusin', touched); root.innerHTML = ''; }
    root = cur = pg = data = src = chart = live = hoverI = null; figs = [];
  }
  function redraw() { if (!root || !pg) return; size(); figs.forEach(f => f()); }

  // One chart, and what the page does when something happens on it
  const cell = (r, iv) => Cell.create({
    range: r, iv, money: cash, vs: () => vs, few: c => c === cur && guide && lesson === 'candles' ? innerWidth < 760 ? 18 : 32 : 0,
    ready(c) { if (c === cur) take(); if (c.sym === page && !pg) pg = c.data; build(); },
    made(c) { ring(c); if (KEEP) KEEP.open(c.sym); if (c === cur) { take(); rate(); if (desk && live) desk.quote(live); } if (c.sym !== page) KeynDesk.remember(c.sym); if (pg && !figs.length) sections(); size(); },
    shown(c) { look(c); if (c !== cur) return; take(); size(); sync(); teach(); },
    fail, quote(c) { if (c !== cur) return; take(); if (desk) desk.quote(live); }, moved(c) { if (c !== cur) return; take(); if (guide && !desk) teach(); }, report(c) { if (c === cur) rate(); },
    hover, compared() { if (menuOpen('vs')) compareMenu(); },
    alert: setAlert, unalert: (c, a) => dropAlert(a.id),
    drawn(c) { if (KEEP) KEEP.changed(c.sym); if (c === cur) { const b = $('[data-lesson="draw"] b'); if (b) b.textContent = LESSONS.draw.now().w; } cells.forEach(x => { if (x !== c && x.sym === c.sym && x.chart) x.chart.reload(); }); },
  });
  function fail(c, e) {
    if ((e.status === 401 || e.status === 402) && window.KeynLock) {   // a Keyn Unlocked feature
      if (solo) { build(); return c.message(KeynLock.html({ feature: 'technicals', dark: true })); }
      stopRain(); leave(); cells.forEach(x => x.destroy()); cells = []; root.innerHTML = `<div class="tx-locked">${KeynLock.html({ feature: 'technicals', dark: true })}</div>`; if (opts.onLocked) opts.onLocked(); return;
    }
    if (!full) { cells.forEach(x => x.destroy()); cells = []; root.innerHTML = `<div class="tx-empty">Technicals aren’t available for ${esc(c.sym)}.</div>`; return; }
    // In the full view the bar and the panel stay, so there is always a way on: another stock, or another try
    build(); c.message(e.status === 404 ? `<p>There’s no chart for ${esc(c.sym)}. It may be too new, or not a stock we follow.</p>` : `<p>${esc(c.sym)} didn’t load. The connection may have dropped.</p><button type="button" class="tx-db" data-again>Try again</button>`);
  }
  // Another stock in the full view, without leaving it. The address follows, so a reload or a shared link opens the same chart
  function change(sym) {
    if (!root || !full || !sym) return; const who = (split.same ? cells : [cur]).filter(c => c.sym !== sym); if (!who.length) return;
    who.forEach(c => c.open(sym)); about(); save();
  }
  function rate() { if (desk && data) desk.rating(data.rating, cur.next); }
  // The address, the title and what surrounds the charts follow the one touched last
  function about() { take(); if (desk) { desk.symbol(cur.sym); if (live) desk.quote(live); } rate(); if (full) history.replaceState(history.state, '', address(true)); document.title = cur.sym ? `Keyn | ${cur.sym}` : 'Keyn – Technicals'; }
  function turnTo(c) { if (!c || c === cur) return; if (chart) chart.rest(); const was = cur; cur = c; mark(); about(); look(was); look(c); size(); sync(); teach(); }
  const touched = e => { if (cells.length > 1) turnTo(cells.find(c => c.el.contains(e.target))); };
  function mark() { cells.forEach(c => c.el.classList.toggle('on', c === cur)); }

  // ── More than one chart ──────────────────────────────────────────────────
  // As many charts as the split asks for. A small screen, and the page outside the full view, have the current one only
  function arrange() {
    const grid = $('.tx-cv'); if (!grid) return; const kind = full && !narrow() ? split.kind : 'one', n = SPLITS[kind], more = [];
    if (cells.length > n) { const stay = [cur, ...cells.filter(c => c !== cur)].slice(0, n); cells = cells.filter(c => stay.includes(c) || c.destroy()); }
    while (cells.length < n) { const n0 = cells.length, w = split.cells[n0] || {}, c = cell(w.r || (solo ? '1Y' : START[n0]), w.i || null); cells.push(c); more.push([c, split.same ? cur.sym : w.s || (solo ? '' : cur.sym)]); }
    grid.dataset.split = kind; cells.forEach(c => { if (c.el.parentNode !== grid) grid.append(c.el); }); more.forEach(([c, s]) => c.open(s)); mark();
  }
  function save() { if (!full || narrow() || !cells.some(c => c.sym)) return; split.cells = [...cells.map(c => ({ s: c.sym, r: c.range, i: c.iv })), ...split.cells.slice(cells.length)]; store.set('split', split); }
  function setSplit(kind) { const was = cells.length; split.kind = kind; arrange(); save(); if (cells.length > was) turnTo(cells[was]); apply(); sync(); }
  function hover(c, i, v) {
    if (cells.length > 1) { const q = split.cross ? c.spot(i, v) : null; cells.forEach(x => { if (x !== c && x.chart) x.chart.cross(q && x.sym !== c.sym ? { ...q, v: null } : q); }); }
    if (c !== cur || i === hoverI) return; hoverI = i; if (guide && lesson === 'candles') oneCandle();
    if (!opts.onHover || c.sym !== page) return; if (i == null || !c.src || c.src.error) return opts.onHover(null);
    const q = c.src, s = q.s, b = fin(s.c[q.from - 1]) ? s.c[q.from - 1] : fin(s.base) ? s.base : s.c[q.from]; opts.onHover({ price: s.c[i], chg: s.c[i] - b, pct: (s.c[i] / b - 1) * 100, label: `${q.when(i)}, Vol ${C.big(s.v[i])}` });
  }
  function setRange(r) { cur.set({ range: r }); if (cells.length === 1) store.set('range', range = r); save(); }
  function setIv(iv) { menu(); const r = FIT[iv].includes(cur.range) ? cur.range : nearest(iv, cur.range); cur.set({ iv, range: r }); if (cells.length === 1) { store.set('iv2', ivPref = iv); store.set('range', range = r); } save(); }

  // ── Comparing ────────────────────────────────────────────────────────────
  let vsFind = null;
  function against(s, n) { if (vs.some(x => x.s === s)) vs = vs.filter(x => x.s !== s); else if (vs.length < 3) vs = [...vs, { s, n: n || s.replace(/^\^/, ''), c: INK.find(c => !vs.some(x => x.c === c)) }]; store.set('vs', vs); own(); cells.forEach(c => c.compare()); compareMenu(); sync(); }
  function compareMenu() {
    const box = $('#tx-vs'); if (!box) return; if (!vsFind) vsFind = KeynDesk.finder({ id: 'tx-vs-res', hint: 'Add a stock or ETF', say: 'Add a stock to compare with', skip: () => cur.sym, onPick: s => against(s) });
    const on = (cur.src && cur.src.vs) || [], state = x => { const q = on.find(y => y.s === x.s); return x.s === cur.sym ? 'On show' : q && q.sad ? 'No prices for this range' : q && q.wait ? 'Loading' : ''; };
    box.querySelector('.tx-vl').innerHTML = vs.map(x => `<div><i class="tx-sw" style="background:${x.c}"></i><b>${esc(x.n)}</b><em>${state(x)}</em><button type="button" data-unvs="${esc(x.s)}" aria-label="Stop comparing with ${esc(x.n)}">${ico('M6 6l8 8M14 6l-8 8')}</button></div>`).join('');
    box.querySelector('.tx-vq').innerHTML = vs.length < 3 ? QUICK.filter(([s]) => !vs.some(x => x.s === s) && s !== cur.sym).map(([s, n]) => `<button type="button" data-vs="${s}" data-n="${esc(n)}">${n}</button>`).join('') : '';
    box.querySelector('.tx-vn').textContent = vs.length < 3 ? 'Each line starts from this stock’s price at the left edge.' : 'Three is the most. Take one off to add another.'; vsFind.el.hidden = vs.length >= 3; if (!vsFind.el.parentNode || vsFind.el.parentNode !== box.querySelector('.tx-vf')) box.querySelector('.tx-vf').append(vsFind.el);
  }

  // ── Price alerts ─────────────────────────────────────────────────────────
  // Kept with the account and checked by the server (tech-keep.js), so they work with the page closed
  const KEEP = window.KeynKeep || null, bells = () => KEEP ? KEEP.state.list : []; let told = '';
  const cost = a => { const k = window.KEYN && KEYN.currency ? KEYN.currency(a.currency) : null; return amount(a.price, a.symbol, k); };
  const ring = c => { if (c.chart) c.chart.alerts(bells().filter(a => !a.fired && a.symbol === c.sym)); };
  function alertsMoved() { if (!root) return; cells.forEach(ring); alertsMenu(); notice(); }
  function say(t) { told = t; const p = $('.tx-aw'); if (p) { p.textContent = t; p.hidden = !t; } }
  async function setAlert(c, price) {
    if (!KEEP || !KEEP.state.on) { if (!menuOpen('al')) menu('al'); return alertsMenu(); }
    try { const a = await KEEP.add(c.sym, price); say(''); if (root) note(`<b>Alert set.</b> We’ll tell you when ${esc(a.symbol)} ${a.above ? 'rises' : 'falls'} to ${esc(cost(a))}.`, 5000); return true; }
    catch (e) { if (!root) return; if (!menuOpen('al')) menu('al'); alertsMenu(); say(e.status ? e.message : 'The alert wasn’t set. Check your connection and try again.'); }
  }
  async function dropAlert(id) { try { await KEEP.remove(id); } catch (e) { if (!root) return; if (!menuOpen('al')) menu('al'); say('That alert wasn’t deleted. Try again.'); } }
  function alertsMenu() {
    const box = $('#tx-al'); if (!box || !KEEP) return; const S = KEEP.state, wait = S.list.filter(a => !a.fired), hit = S.list.filter(a => a.fired), n = $('[data-dd="al"] .tx-n'); n.textContent = wait.length; n.hidden = !wait.length;
    const mine_ = wait.filter(a => a.symbol === cur.sym), rest = wait.filter(a => a.symbol !== cur.sym), when = t => new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    box.classList.toggle('out', !S.on); box.querySelector('.tx-asym').textContent = cur.sym.replace(/^\^/, '');
    const row = a => `<div><a href="stock.html?s=${encodeURIComponent(a.symbol)}&chart=1#technicals" data-go="${esc(a.symbol)}"><b>${esc(a.symbol.replace(/^\^/, ''))}</b><span>${a.fired ? (a.above ? 'Rose to' : 'Fell to') : a.above ? 'Rises to' : 'Falls to'} ${esc(cost(a))}</span></a>${a.fired ? `<em>${when(a.fired)}</em>` : ''}<button type="button" data-noal="${a.id}" aria-label="Delete the ${esc(a.symbol)} alert">${ico('M6 6l8 8M14 6l-8 8')}</button></div>`;
    box.querySelector('.tx-al-l').innerHTML = !S.on ? '' : [...mine_, ...rest].map(row).join('') + (hit.length ? `<h4>Reached</h4>${hit.slice(0, 8).map(row).join('')}` : '');
    box.querySelector('.tx-an').textContent = !S.on ? 'We watch the price and tell you when it gets there, even with this page closed.' : S.sad ? 'Your alerts didn’t load. We’ll try again in a minute.' : !S.ready ? '' : !S.checking ? 'Price checks are paused right now. Your alerts are kept and will be checked once they are back.' : `Checked every minute while the market is open. ${S.email ? 'We email you too.' : 'You see it here on Keyn; no email is sent.'}`;
    box.querySelector('.tx-ain').href = 'login.html?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
  }
  // A line over the page: an alert that was reached stays until it is closed, the rest go by themselves
  let noteT = 0, noteFor = '';
  function note(html, ms, on = '') { const p = $('.tx-say'); if (!p) return; clearTimeout(noteT); noteFor = on; p.innerHTML = html ? `<span>${html}</span><button type="button" data-nosay aria-label="Close">${ico('M6 6l8 8M14 6l-8 8')}</button>` : ''; p.hidden = !html; if (ms) noteT = setTimeout(() => { note(''); notice(); }, ms); }
  function notice() {
    const hit = bells().filter(a => a.fired && !a.seen), id = hit.map(a => a.id).join(); if (!hit.length) { if (noteFor) note(''); return; } if (id === noteFor) return;
    note(hit.slice(0, 3).map(a => `<b>${esc(a.symbol)}</b> ${a.above ? 'rose' : 'fell'} to ${esc(cost(a))}`).join('<br>') + (hit.length > 3 ? `<br>and ${hit.length - 3} more` : ''), 0, id);
  }

  // ── The page ─────────────────────────────────────────────────────────────
  function skeleton() { return `<div class="tx-boot"><div class="tx-bar"><i class="ksk" style="width:min(420px,80%);height:34px;border-radius:999px"></i></div><div class="tx-main"><div class="tx-cv tx-wait"><div class="sk-chart-skel"><svg viewBox="0 0 400 100" preserveAspectRatio="none"><path d="M0 86 C20 92 30 70 48 64 S70 44 88 40 104 52 122 30 C150 12 170 16 196 14 S230 22 262 20 300 26 330 18 372 20 400 16 V100 H0Z"/></svg></div></div></div></div>`; }
  const LAY = Object.fromEntries([['one', 'M3 4h14v12H3Z'], ['cols', 'M3 4h14v12H3ZM10 4v12'], ['rows', 'M3 4h14v12H3ZM3 10h14'], ['four', 'M3 4h14v12H3ZM10 4v12M3 10h14']].map(([k, d]) => [k, ico(d)]));
  // The bar and the chart's place are made once and stay while stocks are switched; the sections belong to the page's own stock
  function build() {
    if ($('.tx-box')) return;
    root.innerHTML = `<div class="tx-box${full ? ' full' : ''}">
        <div class="tx-bar"><div class="tx-rs" role="group" aria-label="Range">${RANGES.map(r => `<button type="button" data-range="${r}">${r}</button>`).join('')}</div>
          <div class="tx-ms">${drop('iv', `${ico('M6 3v2.500M6 13v4M14 3v4M14 14.500V17M4 5.500h4V13H4ZM12 7h4v7.500h-4Z')}<span></span>`, `<div class="tx-ivs">${IVS.map(([k, l]) => `<button type="button" data-iv="${k}">${l}</button>`).join('')}</div>`)}
            ${drop('type', '<span></span>', TYPES.map(([k, l, s]) => `<button type="button" class="tx-mi" data-type="${k}"><span><b>${l}</b><em>${s}</em></span></button>`).join('') + '<button type="button" class="tx-mi tx-rule" data-log><span><b>Log scale</b><em>Equal percent moves look equal</em></span><i class="tx-ck"></i></button>')}
            ${drop('set', `${ico('M3 14.5 7.5 9l3.5 3 6-7.5')}<span>Studies</span><b class="tx-n"></b>`, '<div class="tx-sts" id="tx-sts"></div>')}
            ${drop('vs', `${ico('M3 13.5c4 0 4-8 8-8h6M3 7.500c4 0 5 6 9 6h5')}<span>Compare</span><b class="tx-n" hidden></b>`, '<div id="tx-vs"><div class="tx-vl"></div><div class="tx-vf"></div><div class="tx-vq"></div><p class="tx-vn"></p></div>')}
            ${drop('lay', `${LAY.one}<span>Layout</span>`, `<div class="tx-ly" role="group" aria-label="Charts on the screen">${[['one', 'One chart'], ['cols', 'Two side by side'], ['rows', 'Two stacked'], ['four', 'Four charts']].map(([k, l]) => `<button type="button" data-split="${k}" aria-label="${l}" title="${l}">${LAY[k]}</button>`).join('')}</div>
              ${[['same', 'Same stock everywhere', 'Switching one switches them all'], ['cross', 'Shared crosshair', 'Point at one, see that moment on all']].map(([k, l, s]) => `<button type="button" class="tx-mi${k === 'same' ? ' tx-rule' : ''}" data-link="${k}"><span><b>${l}</b><em>${s}</em></span><i class="tx-ck"></i></button>`).join('')}`)}
            ${KEEP ? drop('al', `${ico('M5 14V9.5a5 5 0 0 1 10 0V14l1.5 1.500h-13ZM8.500 17.500h3M10 4.500V3')}<b class="tx-n" hidden></b>`, `<div id="tx-al"><h3>Price alerts</h3><form class="tx-af" novalidate><label><span class="tx-asym"></span> gets to<input type="text" inputmode="decimal" name="p" autocomplete="off" maxlength="14" aria-describedby="tx-aw"></label><button type="submit">Set alert</button></form><p class="tx-aw" id="tx-aw" role="alert" hidden></p><a class="tx-ain">Sign in to set alerts</a><div class="tx-al-l"></div><p class="tx-an"></p></div>`) : ''}</div>
          <div class="tx-ends"><button type="button" class="tx-gb" data-guide>${ico('M10 5.500C8.5 4.3 6 4 3 4v11c3 0 5.5.3 7 1.5 1.5-1.2 4-1.5 7-1.500V4c-3 0-5.5.3-7 1.500ZM10 5.500v11')}Guide</button><button type="button" class="tx-ib" data-pic aria-label="Save a picture" title="Save a picture">${ico('M10 3.500v9M6.5 9.5 10 13l3.5-3.500M4 16.500h12')}</button><button type="button" class="tx-open" data-full>${ico('M7.5 3.500h-4v4M12.5 3.500h4v4M7.5 16.500h-4v-4M12.5 16.500h4v-4')}Open chart</button></div></div>
        <div class="tx-main"><div class="tx-cv"></div><aside class="tx-guide" aria-label="How to read this chart"></aside></div><div class="tx-say" role="status" hidden></div></div><div class="tx-rest"></div>`;
    if (desk) place(); arrange(); { const b = $('[data-dd="al"] .tx-db'); if (b) { b.setAttribute('aria-label', 'Price alerts'); b.title = 'Price alerts'; } }
  }
  // Under the chart: the rating, the nearest turning prices and the signals people know best
  function sections() {
    $('.tx-rest').innerHTML = `${rating(pg.rating)}${levelSec()}${signalSec()}`;
    figs = [() => ratingFig(pg.rating), levelFig]; requestAnimationFrame(() => figs.forEach(f => f()));
  }
  const drop = (id, face, body) => `<div class="tx-dd" data-dd="${id}"><button type="button" class="tx-db" aria-expanded="false" aria-haspopup="true">${face}${CHEV}</button><div class="tx-menu tx-m-${id}" hidden>${body}</div></div>`;
  function menu(id) { if (root) root.querySelectorAll('.tx-dd').forEach(w => { const o = w.dataset.dd === id && w.lastElementChild.hidden; w.lastElementChild.hidden = !o; w.firstElementChild.setAttribute('aria-expanded', String(o)); }); }
  const menuOpen = id => { const m = $(`.tx-m-${id}`); return !!m && !m.hidden; };
  const away = e => { if (root && !e.target.closest('.tx-dd') && document.contains(e.target)) menu(); };
  const onKey = e => { if (e.key !== 'Escape' || !root) return; if ([...root.querySelectorAll('.tx-menu')].some(m => !m.hidden)) menu(); else if (full && !(solo && !narrow()) && !e.defaultPrevented && !cells.some(c => c.chart && c.chart.holding())) { if (desk && desk.isOpen() && narrow()) desk.open(false, true); else if (!solo) close(); } };
  function studiesMenu() {
    const g = [...new Set(C.STUDIES.map(s => s.g))];
    $('#tx-sts').innerHTML = g.map(k => `<h4>${k}</h4>${C.STUDIES.filter(s => s.g === k).map(s => { const q = mine[s.id]; return `<div class="tx-st${q.on ? ' on' : ''}"><button type="button" class="tx-mi" data-study="${s.id}" aria-pressed="${q.on}"><i class="tx-sw" style="background:${s.c}"></i><span><b>${s.name}</b><em>${s.say}</em></span><i class="tx-ck"></i></button>${q.on && s.set ? `<div class="tx-set">${s.set.map(p => p.pick ? `<select data-p="${s.id}.${p.k}" aria-label="Type of average">${p.pick.map(x => `<option${x === q[p.k] ? ' selected' : ''}>${x}</option>`).join('')}</select>` : `<label>${p.label}<input type="number" inputmode="numeric" min="${p.lo}" max="${p.hi}" value="${q[p.k]}" data-p="${s.id}.${p.k}"></label>`).join('')}</div>` : ''}</div>`; }).join('')}`).join('') + '<button type="button" class="tx-reset" data-reset>Back to the usual set</button>';
  }
  function sync() {
    if (!$('.tx-main')) return; const range = cur.range, iv = src && !src.error ? src.iv : cur.size();
    root.querySelectorAll('[data-range]').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.range === range)); b.hidden = daily(cur.sym) && ['1D', '5D'].includes(b.dataset.range); });
    root.querySelectorAll('[data-iv]').forEach(b => { const k = b.dataset.iv, fits = FIT[k].includes(range); b.setAttribute('aria-pressed', String(k === iv)); b.hidden = daily(cur.sym) && !['1d', '1wk', '1mo'].includes(k); b.classList.toggle('far', !fits); b.title = fits ? '' : `Switches to ${nearest(k, range)}`; });
    $('[data-dd="iv"] .tx-db span').textContent = IV_NAME[iv]; $('[data-dd="type"] .tx-db span').textContent = TYPES.find(t => t[0] === drawnAs(cur && cur.sym))[1];
    root.querySelectorAll('[data-type]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.type === type))); $('[data-log]').setAttribute('aria-pressed', String(log));
    $('[data-dd="set"] .tx-n').textContent = Object.values(mine).filter(q => q.on).length; { const b = $('[data-dd="vs"] .tx-n'); b.textContent = vs.length; b.hidden = !vs.length; }
    const kind = cells.length > 1 ? split.kind : 'one'; $('[data-dd="lay"] .tx-db svg').innerHTML = LAY[kind].replace(/^<svg[^>]*>|<\/svg>$/g, ''); root.querySelectorAll('[data-split]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.split === kind))); root.querySelectorAll('[data-link]').forEach(b => { b.setAttribute('aria-pressed', String(split[b.dataset.link])); b.disabled = kind === 'one'; });
    $('[data-guide]').setAttribute('aria-pressed', String(guide)); $('.tx-main').classList.toggle('guide', guide); $('.tx-guide').hidden = !guide; panel(); alertsMenu();
    ['[data-guide]', '[data-pic]', '[data-dd="vs"] .tx-db', '[data-dd="al"] .tx-db'].forEach(q => { const b = $(q); if (b) b.disabled = !cur.sym; });   // they need a stock
  }
  // A chart shows the visitor's own studies, or the lesson that is open
  function look(c) {
    if (!c.chart) return; const on = guide && c === cur && LESSONS[lesson], q = c.src;
    c.chart.look({ type: on && lesson !== 'draw' && !daily(c.sym) ? 'candle' : drawnAs(c.sym), log: log || c.range === 'ALL' && !!q && !q.error && q.s.h[q.s.h.length - 1] / q.s.l[0] > 8, full, lead: c === cur }); c.chart.studies(on ? { ...C.fresh(LESSONS[lesson].on) } : mine); c.chart.lesson(on ? lesson : null);
  }
  function apply() { cells.forEach(look); size(); }
  function size() {
    if (desk) { desk.small(narrow()); panel(); } if (!root || !cur) return; if (full && $('.tx-cv') && cells.length !== (narrow() ? 1 : SPLITS[split.kind])) { arrange(); take(); sync(); } if (!chart) return; const small = innerWidth < 760, p = chart.panes(), box = $('.tx-cv');
    if (full) { box.style.height = ''; } else box.style.height = Math.round(Math.max(small ? clamp(innerHeight * 0.6, 400, 520) : clamp(innerHeight - 230, 520, 760), (small ? 300 : 350) + p * (small ? 84 : 96))) + 'px';
    cells.forEach(c => { if (c.chart) c.chart.draw(); }); more();
  }
  // ── The full view ──
  // Opening it adds a step to the history, so Back closes it. ?chart=1 in the address opens it straight away
  const narrow = () => innerWidth < 1000, wanted = () => new URLSearchParams(location.search).get('chart') === '1';
  function address(on) { const u = new URL(location.href); if (cur.sym) u.searchParams.set('s', cur.sym); else u.searchParams.delete('s'); u.searchParams.delete('symbol'); if (solo) return u.pathname + u.search; if (on) u.searchParams.set('chart', '1'); else u.searchParams.delete('chart'); return u.pathname + u.search + '#technicals'; }
  function fill(on) {
    if (full === on || on && !window.KeynDesk) return; full = on; document.documentElement.classList.toggle('tx-full', on);
    if (on) {
      desk = KeynDesk.create({ price: money, lead: solo, start: opts.start, onPick: change, onClose: close, onSide: v => { if (!narrow()) { side = v; store.set('side', v); if (v && guide) { guide = false; sync(); apply(); cur.frame(true); } } } });
      desk.symbol(cur.sym); desk.small(narrow()); if (live) desk.quote(live); rate();
    } else { if (desk) desk.destroy(); desk = null; const c = cells.find(x => x.sym === page); if (c) { cur = c; take(); } }
    const box = $('.tx-box, .tx-boot'); if (box) box.classList.toggle('full', on); if (desk) { place(); panel(); } arrange(); if (!root || !chart) return;
    if (!on) { store.set('range', range = cur.range); ivPref = cur.iv; store.set('iv2', ivPref); } apply(); sync(); if (src && !src.error && chart.atHome()) cur.frame(true);
  }
  function place() { const box = $('.tx-box, .tx-boot'); if (!box) return; box.prepend(desk.top); box.querySelector('.tx-main').append(desk.side); box.append(desk.veil); }
  // On a wide screen the panel is open as it was left, and gives way to the guide; on a small one it slides up when asked for
  function panel() { if (!desk) return; if (!narrow()) desk.open(side && !guide); const m = $('.tx-main'); if (m) m.classList.toggle('side', !narrow() && desk.isOpen()); }
  function open() { if (full) return; history.pushState({ tx: 1 }, '', address(true)); fill(true); if (desk) desk.focus(); }
  function close() {
    if (solo) return opts.onClose(); if (!full) return; if (cur.sym !== page) return location.replace(address(false));   // the page behind is about another stock
    if (history.state && history.state.tx) return history.back(); leave();
  }
  function leave() { if (!full) return; fill(false); if (wanted()) history.replaceState(null, '', address(false).replace('#technicals', location.hash)); }
  function onPop() {
    if (solo) return;
    const on = wanted(), sym = (new URLSearchParams(location.search).get('s') || page).toUpperCase(); if (!root) return;
    if (on) { fill(true); change(sym); return; } if (!full) return;
    fill(false); document.title = `Keyn | ${page}`; if (cur.sym !== page) { cur.open(page); take(); } const b = $('[data-full]'); if (b) b.focus({ preventScroll: true });
  }
  async function onSubmit(e) {
    if (!e.target.matches('.tx-af')) return; e.preventDefault(); const i = e.target.p, v = Number(i.value.replace(/[^\d.]/g, '')); if (!i.value.trim() || !(v > 0)) { say('Enter a price, such as 150.'); return i.focus(); }
    const b = e.target.querySelector('button'); b.disabled = true; const ok = await setAlert(cur, v); b.disabled = false; if (ok) i.value = '';
  }
  function onClick(e) {
    const t = e.target, d = k => { const b = t.closest(`[data-${k}]`); return b ? b.dataset[k] : null; };
    if (solo && t.closest('.tc.blank')) return find1st();   // an empty chart: the next ticker typed is for it
    const db = t.closest('.tx-db'); if (db) { const id = db.parentNode.dataset.dd; if (id === 'set') studiesMenu(); if (id === 'vs') compareMenu(); if (id === 'al') { say(''); alertsMenu(); if (!menuOpen('al') && KEEP) KEEP.seen(); } menu(id); if (id === 'al' && menuOpen('al') && !narrow() && KEEP.state.on) $('.tx-af input').focus(); if (id === 'vs' && menuOpen('vs') && !vs.length && !narrow()) vsFind.input.focus(); return; }
    if (d('every') != null) return showEvery(); if (d('split')) return setSplit(d('split')); if (d('link')) { const k = d('link'); split[k] = !split[k]; if (split.same && k === 'same') change(cur.sym); if (!split.cross) cells.forEach(c => c.chart && c.chart.cross(null)); save(); return sync(); }
    if (d('noal')) return dropAlert(+d('noal')); if (d('nosay') != null) { const was = noteFor; note(''); if (was) KEEP.seen(); return notice(); } if (d('go') && full && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); menu(); return change(d('go')); }
    if (d('vs')) return against(d('vs'), t.closest('[data-vs]').dataset.n); if (d('unvs')) return against(d('unvs'));
    if (d('range')) return setRange(d('range')); if (d('iv')) return setIv(d('iv'));
    if (d('type')) { type = d('type'); store.set('type', type); if (guide && lesson && lesson !== 'draw') own(); menu(); sync(); return apply(); }
    if (d('log') != null) { log = !log; store.set('log', log); sync(); return apply(); }
    if (d('study')) { const q = mine[d('study')], y = $('.tx-m-set').scrollTop; q.on = !q.on; store.set('set', mine); own(); studiesMenu(); $('.tx-m-set').scrollTop = y; const b = $(`[data-study="${d('study')}"]`); if (b) b.focus({ preventScroll: true }); sync(); return apply(); }
    if (d('reset') != null) { const f = C.fresh(USUAL); Object.keys(f).forEach(k => { mine[k] = f[k]; }); store.set('set', mine); own(); studiesMenu(); sync(); return apply(); }
    if (d('guide') != null) { guide = !guide; if (guide && !lesson) { lesson = 'candles'; store.set('lesson', lesson); } sync(); apply(); cur.frame(); return teach(); }
    if (d('full') != null) return open(); if (d('again') != null) { const c = cells.find(x => x.el.contains(t)); if (c) c.open(c.sym); return; }
    if (d('pic') != null && src && !src.error) return chart.picture().then(b => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${cur.sym}-chart.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
    if (d('lesson')) return learn(d('lesson') === lesson ? null : d('lesson')); if (d('next')) return learn(d('next'));
    if (d('draw')) { chart.tool(d('draw')); if (innerWidth < 1000) $('.tx-cv').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }
  function own() { if (guide && lesson && lesson !== 'draw') { const c = lesson === 'candles'; lesson = null; store.set('lesson', null); teach(); if (c) cur.frame(); } }   // touching the studies leaves the lesson
  function onChange(e) {
    const k = e.target.dataset.p; if (!k) return; const [id, p] = k.split('.'), def = C.BY[id].set.find(x => x.k === p);
    if (def.pick) mine[id][p] = e.target.value; else { const v = clamp(Math.round(+e.target.value) || C.BY[id].def[p], def.lo, def.hi); mine[id][p] = v; e.target.value = v; }
    store.set('set', mine); own(); apply();
  }

  // ── The guide ────────────────────────────────────────────────────────────
  // on: the studies the lesson shows. what: the idea. now(): how it stands on this chart, in a word and a sentence. care: where it misleads.
  const back = (v, i, n) => i >= n ? v[i - n] : null, ago = (n, u) => n === 0 ? `on the latest ${u}` : `${n} ${u}${n === 1 ? '' : 's'} ago`;
  const LESSONS = {
    candles: { t: 'Candles', on: [], what: () => `One candle is one ${src.unit === 'candle' ? IV_NAME[src.iv].replace(' min', ' minutes').replace(/^1 minutes/, '1 minute') : src.unit} of trading. The thick part runs from the open to the close, the thin lines reach the high and the low.`, care: 'One candle says little on its own. Look at where a run of them is heading.',
      now: () => { const s = src.s, i = s.c.length - 1, p = s.c[i - 1], ch = (s.c[i] / p - 1) * 100; return { w: pct(ch), c: dir(ch) }; } },
    trend: { t: 'Trend', on: ['ma2', 'ma3'], what: () => 'An average line smooths out the noise. Price above a rising line: the trend is up. Price below a falling line: it is down.', care: 'Averages react late. They confirm a turn, they don’t predict it.',
      now: () => {
        const c = src.s.c, i = c.length - 1, a = src.s.sma50 && src.iv === '1d' ? src.s.sma50 : M.sma(c, 50), b = src.s.sma200 && src.iv === '1d' ? src.s.sma200 : M.sma(c, 200), u = src.unit, g = (v, n) => { const d = (c[i] / v - 1) * 100; return Math.abs(d) < 0.5 ? `right at its ${n}-${u} average` : `${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0)}% ${d > 0 ? 'above' : 'below'} its ${n}-${u} average`; };
        if (!fin(a[i])) return { w: 'Too early', c: '', s: `There aren’t enough ${u}s yet for a 50-${u} average.` }; if (!fin(b[i])) { const u1 = c[i] > a[i]; return { w: u1 ? 'Up' : 'Down', c: u1 ? 'up' : 'dn', s: `The price is ${g(a[i], 50)}.` }; }
        const A = c[i] > a[i], B = c[i] > b[i], x = src.cross && src.cross.length ? src.cross[src.cross.length - 1] : null; return { w: A && B ? 'Up' : !A && !B ? 'Down' : B ? 'Pulling back' : 'Recovering', c: A && B ? 'up' : !A && !B ? 'dn' : '', s: `The price is ${g(a[i], 50)} and ${g(b[i], 200)}.${x && src.iv === '1d' ? ` The 50-day line crossed ${x.kind === 'golden' ? 'above the 200-day, a golden cross,' : 'below the 200-day, a death cross,'} on ${src.date(x.i)}.` : ''}` }; } },
    levels: { t: 'Support and resistance', on: ['levels'], what: () => 'Support is a price where a fall stopped before. Resistance is a price where a rise did. The more often it turned there, the more people watch it.', care: 'They only describe the past. Either can break at any time, so being near support doesn’t mean it will go up.',
      now: () => { const { up, dn, w, p } = standing(data), at = (n, x) => `${n} is ${money(x.price)}, ${Math.abs((x.price / p - 1) * 100).toFixed(1)}% ${x.price > p ? 'above' : 'below'}.`; return { w: { up: 'Near resistance', dn: 'Near support', mid: 'In between', over: 'Above resistance', under: 'Below support' }[w] || 'None near', c: '', s: [dn && at('Support', dn), up && at('Resistance', up)].filter(Boolean).join(' ') }; } },
    volume: { t: 'Volume', on: ['vol'], what: () => 'Each bar at the bottom is how many shares traded. A move on heavy trading has more people behind it than the same move on a quiet day.', care: 'Earnings reports bring heavy trading too, whichever way the price goes.',
      now: () => { const s = src.s, n = s.c.length; let a = 0, b = 0; for (let i = Math.max(1, n - 50); i < n; i++) if (s.c[i] > s.c[i - 1]) a += s.v[i]; else if (s.c[i] < s.c[i - 1]) b += s.v[i]; if (!a || !b) return { w: NA, c: '', s: 'No volume is published for it.' }; const r = a / b, u = src.unit; return { w: r > 1.2 ? 'Buyers busier' : r < 0.8 ? 'Sellers busier' : 'Balanced', c: r > 1.2 ? 'up' : r < 0.8 ? 'dn' : '', s: `Over the last 50 ${u}s, ${C.big(a)} shares traded on ${u}s it rose and ${C.big(b)} on ${u}s it fell.` }; } },
    rsi: { t: 'Too far, too fast? (RSI)', on: ['rsi'], what: () => 'RSI weighs recent gains against recent losses, from 0 to 100. Over 70 (shaded red) it has risen unusually fast. Under 30 (shaded green) it has fallen unusually fast.', care: 'In a strong rise it can stay over 70 for weeks. On its own it isn’t a reason to sell.',
      now: () => { const v = src.iv === '1d' && src.s.rsi || M.rsi(src.s.c), i = v.length - 1, x = v[i]; if (!fin(x)) return { w: 'Too early', c: '', s: '' }; let k = -1; for (let q = i; q >= 0; q--) if (v[q] >= 70 || fin(v[q]) && v[q] <= 30) { k = q; break; } const w = x >= 70 ? ['Overbought', 'dn'] : x >= 55 ? ['Strong', 'up'] : x > 45 ? ['Neutral', ''] : x > 30 ? ['Weak', 'dn'] : ['Oversold', 'up']; return { w: w[0], c: w[1], s: `RSI is ${x.toFixed(0)}.${k >= 0 && k < i ? ` It was last ${v[k] >= 70 ? 'over 70' : 'under 30'} on ${src.date(k)}.` : ''}` }; } },
    macd: { t: 'Speeding up? (MACD)', on: ['macd'], what: () => 'MACD compares a fast average with a slow one. Tall bars mean the move is gaining speed, shrinking bars mean it is fading. The arrows mark where buyers or sellers took over.', care: 'When the price goes sideways it flips back and forth and means little.',
      now: () => { const h = src.iv === '1d' && src.s.macd_hist || M.macd(src.s.c).hist, i = h.length - 1; if (!fin(h[i]) || !fin(h[i - 1])) return { w: 'Too early', c: '', s: '' }; let k = i; while (k > 0 && fin(h[k - 1]) && h[k - 1] >= 0 === h[i] >= 0) k--; const up = h[i] >= 0, slow = Math.abs(h[i]) < Math.abs(h[i - 1]); return { w: up ? slow ? 'Rise fading' : 'Rising faster' : slow ? 'Fall fading' : 'Falling faster', c: up === !slow ? 'up' : 'dn', s: `${up ? 'Buyers' : 'Sellers'} took over ${ago(i - k, src.unit)}, and their push is ${slow ? 'fading' : 'growing'}.` }; } },
    bands: { t: 'Calm or wild? (Bollinger)', on: ['bb'], what: () => 'The bands spread out when the price swings and squeeze together when it is calm. Most closes land between them. Shaded days closed outside.', care: 'Touching a band isn’t a signal. Tight bands often come before a big move, but not which way.',
      now: () => { const b = M.bands(src.s.c), i = b.up.length - 1, w = b.up.map((v, k) => fin(v) ? (v - b.lo[k]) / b.mid[k] : null), l = w.slice(-126).filter(fin); if (!fin(w[i])) return { w: 'Too early', c: '', s: '' }; const r = l.filter(x => x < w[i]).length / l.length, c = src.s.c[i]; return { w: c > b.up[i] ? 'Above the bands' : c < b.lo[i] ? 'Below the bands' : r < 0.1 ? 'Squeezed' : r > 0.75 ? 'Wild' : r < 0.25 ? 'Calm' : 'Usual', c: '', s: `The bands run from ${money(b.lo[i])} to ${money(b.up[i])}, ${r > 0.5 ? 'wider' : 'narrower'} than on ${Math.round((r > 0.5 ? r : 1 - r) * 100)}% of the last ${l.length} ${src.unit}s.` }; } },
    draw: { t: 'Draw your own', on: ['vol'], what: () => 'Pick a tool, then click on the chart. Drawings stay on this stock, on every range, until you delete them.', care: 'Two points always make a line. Wait for a third touch before trusting it.', now: () => { const n = chart ? chart.count() : 0; return { w: n ? `${n} drawn` : 'Try it', c: '' }; } },
  };
  const ORDER = Object.keys(LESSONS); if (lesson && !LESSONS[lesson]) lesson = 'candles';
  function learn(id) { const was = lesson; lesson = id; store.set('lesson', id); apply(); if (was === 'candles' || id === 'candles') cur.frame(); teach(true); }
  function teach(move) {
    const box = $('.tx-guide'); if (!box || !guide) return; if (!src || src.error) { box.innerHTML = '<h2>How to read this chart</h2>'; return; }
    box.innerHTML = `<h2>How to read this chart</h2><ol>${ORDER.map((id, k) => {
      const L = LESSONS[id], open = id === lesson, r = L.now(), nx = ORDER[k + 1]; return `<li class="${open ? 'open' : ''}"><button type="button" class="tx-lh" data-lesson="${id}" aria-expanded="${open}"><i>${k + 1}</i><span>${L.t}</span><b class="${r.c}">${esc(r.w)}</b></button>${open ? `<div class="tx-lb"><p>${L.what()}</p>
        ${id === 'candles' ? '<div class="tx-one" id="tx-one"></div>' : id === 'draw' ? `<div class="tx-try">${[['hline', 'Mark a price'], ['trend', 'Draw a trend line'], ['meas', 'Measure a move'], ['pos', 'Plan a trade']].map(([t, l]) => `<button type="button" data-draw="${t}">${l}</button>`).join('')}</div>` : r.s ? `<p class="tx-now"><b>${esc(data.symbol)} now</b>${esc(r.s)}</p>` : ''}
        <p class="tx-care">${L.care}</p>${nx ? `<button type="button" class="tx-next" data-next="${nx}">Next: ${LESSONS[nx].t}</button>` : ''}</div>` : ''}</li>`; }).join('')}</ol>`;
    if (lesson === 'candles') oneCandle();
    box.onscroll = more; more(); if (move && box.scrollHeight > box.clientHeight) { const o = box.querySelector('.open'); if (o) box.scrollTop = Math.max(0, o.offsetTop - 60); }
  }
  const more = () => { const b = $('.tx-guide'); if (b) b.classList.toggle('more', b.scrollTop + b.clientHeight < b.scrollHeight - 6); };   // a fade while there is more below
  // The candle pointed at, drawn large with its four prices. Always the same size, whichever candle it is
  function oneCandle() {
    const box = $('#tx-one'); if (!box || !src || src.error) return; const s = src.s, i = hoverI == null ? s.c.length - 1 : hoverI, o = s.o[i], h = s.h[i], l = s.l[i], c = s.c[i], up = c >= o, H = 132, Y = v => 10 + (h === l ? 0.5 : (h - v) / (h - l)) * (H - 20), a = Y(Math.max(o, c)), b = Math.max(a + 2, Y(Math.min(o, c))), col = up ? C.COL.up : C.COL.dn, body = Math.abs(c - o) / (h - l || 1);
    const P = [['High', h, Y(h)], [up ? 'Close' : 'Open', Math.max(o, c), a], [up ? 'Open' : 'Close', Math.min(o, c), b], ['Low', l, Y(l)]]; let y = -99; P.forEach(p => { y = Math.max(p[2], y + 23); p[3] = y; }); const over = P[3][3] - (H - 8); if (over > 0) { let lim = H - 8; for (let k = 3; k >= 0; k--) { P[k][3] = Math.min(P[k][3], lim); lim = P[k][3] - 23; } }
    const gap = `${(Math.abs(c / o - 1) * 100).toFixed(1)}%`, say = body < 0.12 ? 'Nobody won: it closed about where it opened.' : up ? `Buyers won: it closed ${gap} above its open${body > 0.8 ? ', near the high' : ''}.` : `Sellers won: it closed ${gap} below its open${body > 0.8 ? ', near the low' : ''}.`;
    box.innerHTML = `<b>${src.when(i)}</b><svg viewBox="0 0 250 ${H}" width="250" height="${H}" aria-hidden="true"><path d="M34 ${Y(h)}V${Y(l)}" stroke="${col}" stroke-width="2.5"/><rect x="18" y="${a}" width="32" height="${b - a}" rx="3" fill="${col}"/>${P.map(([t, v, y0, y1]) => `<path d="M${t === 'High' || t === 'Low' ? 38 : 54} ${y0}L84 ${y1}" class="tx-lead"/><text x="92" y="${y1 + 4.5}">${t}</text><text x="146" y="${y1 + 4.5}" class="v">${px(v)}</text>`).join('')}</svg><p>${say}</p>`;
  }

  // ── Sections ─────────────────────────────────────────────────────────────
  const tk = () => pg.symbol.replace(/^\^/, '').replace(/\d{0,6}-USD$/, '');   // BTC, not BTC-USD; UNI, not UNI7083-USD
  const head = (t, c, note = '') => `<div class="kv-top"><h2 class="sk-card-title">${KeynKit.said(t, c)}</h2>${note ? `<span class="sk-card-note">${note}</span>` : ''}</div>`;
  const RATED = [['Strong Sell', 'worst'], ['Sell', 'bad'], ['Hold', 'ok'], ['Buy', 'good'], ['Strong Buy', 'best']], RW = v => RATED[v >= 4.5 ? 4 : v >= 3.5 ? 3 : v >= 2.5 ? 2 : v >= 1.5 ? 1 : 0][0];
  const sm = () => innerWidth < 760, md = d => day(d, { month: 'short', day: 'numeric' });
  // The rating over the past year beside what it is made of, each part ranked against every US stock. Free: the page shows it where the
  // chart is locked too (stock.js)
  function rating(t) {
    if (!t) return ''; const b = t.backtest || {}, rr = b.rel_6m || {}, gap = fin(rr['Strong Buy']) && fin(rr['Strong Sell']) ? (rr['Strong Buy'] - rr['Strong Sell']) * 100 : null;
    const P = { trend: ['Trend', 'Is the price above its long-term average, and is that average rising? Judged next to the S&P 500.'], momentum: ['Momentum', 'What it gained over 3, 6 and 12 months. Judged next to the S&P 500.'], high: ['Near its high', 'How close the price is to its highest close of the past year. Judged next to the S&P 500.'] };
    const row = Object.entries(P).map(([k, [name, tip]]) => { const p = t.parts && t.parts[k]; if (!fin(p)) return ''; const r = Math.round(p * 100); return `<div class="tx-r" data-tip="${esc(`${tip} Better than ${r}% of US stocks.`)}" tabindex="0"><span>${name}</span>${KeynKit.rail({ rank: r, better: 'high', level: `Better than ${r}% of US stocks` })}</div>`; }).join('');
    const wild = t.parts && fin(t.parts.risk) && t.parts.risk < 0.995 ? `<div class="tx-r" data-tip="Only the wildest fifth of stocks lose points for how much they swing." tabindex="0"><span>Wild price swings</span><b class="dn">${Math.round((1 - t.parts.risk) * 100)}% off</b></div>` : '';
    return `<section class="tx-sec">${head(`The technical rating is *${t.label}*`, (RATED.find(x => x[0] === t.label) || [])[1], '<a class="sk-ranklink" href="screener.html?sort=technical">View rankings</a>')}<div class="tx-two"><div class="kf-c" id="tx-rate"></div>
      <div class="tx-rs2"><h3><span class="sk-dotted" tabindex="0" data-tip="${esc(`Uses the share price only, so it says nothing about the business.${gap != null ? ` In tests over ${b.period || 'past years'}, stocks rated Strong Buy returned ${gap.toFixed(1)} points more in the next 6 months than those rated Strong Sell, on average.` : ''}`)}">Against every US stock</span></h3>${row}${wild}</div></div></section>`;
  }
  const fig = (id, f) => { const b = document.getElementById(id); if (b && b.offsetParent && window.KeynKit) f(b, KeynKit); };
  function ratingFig(t) { fig('tx-rate', (b, K) => {
    const h = (t && t.history) || [], v = h.map(q => q[1]); if (h.length < 20 || Math.max(...v) - Math.min(...v) < 0.1) return b.parentNode.classList.add('one');
    K.lines(b, { items: h.map(q => ({ l: md(q[0]) })), series: [{ name: sm() ? '' : 'Rating', v }], axis: RW, steps: 5, fmt: RW, H: sm() ? 250 : 300, lo: 0.85, hi: 5, zero: false, label: 'Technical rating, past year', when: i => day(h[i][0]) }); }); }

  // ── Support and resistance ────────────────────────────────────────────
  // Says where the price is, never what it will do: no green or red, and "near" only within 5%
  function standing(q) {
    const L = Cell.swings(q), p = q.price, up = L.find(x => x.side === 'res'), dn = L.find(x => x.side === 'sup'), a = up && up.price / p - 1, b = dn && 1 - dn.price / p;
    return { up, dn, p, w: !up && !dn ? '' : !up ? 'over' : !dn ? 'under' : Math.min(a, b) > 0.05 || Math.max(a, b) < Math.min(a, b) * 2 ? 'mid' : b < a ? 'dn' : 'up' };
  }
  function levelSec() {
    const { w } = standing(pg); if (!w || pg.series.c.length < 60) return '';
    const t = { over: '*above* its past resistance levels', under: '*below* its past support levels', mid: '*between* support and resistance', dn: 'near its *support level*', up: 'near its *resistance level*' }[w];
    const tip = 'Support is a price where a fall stopped before. Resistance is a price where a rise did. They only describe the past: either can break at any time, so being near one says nothing certain about what comes next.';
    return `<section class="tx-sec">${head(`${tk()} is ${t}`, 'ok', `<span class="sk-dotted" tabindex="0" data-tip="${esc(tip)}">Past prices, not a prediction</span>`)}<div class="kf-c" id="tx-lv"></div></section>`;
  }
  function levelFig() { fig('tx-lv', (b, K) => {
    const { up, dn } = standing(pg), n = Math.min(126, pg.series.c.length), c = pg.series.c.slice(-n), D = pg.series.d.slice(-n), flat = (x, name) => x && { name, v: c.map(() => x.price), look: 'edge', c: '#98a2b3' };
    K.lines(b, { items: D.map(d => ({ l: md(d) })), series: [{ name: tk(), v: c, look: 'main' }, flat(up, 'Resistance'), flat(dn, 'Support')].filter(Boolean), tags: own$, axis: null, fmt: own$, H: sm() ? 280 : 340, zero: false, ends: false, when: i => day(D[i]),
      label: [`${tk()} over the past 6 months`, up && `resistance at ${own$(up.price)}`, dn && `support at ${own$(dn.price)}`].filter(Boolean).join(', ') }); }); }

  // ── The signals ─────────────────────────────────────────────────────────
  const NAMES = { vs_sma20: 'Against its 20-day average', vs_sma50: 'Against its 50-day average', vs_sma200: 'Against its 200-day average', ma_cross: '50-day against 200-day', slope200: 'Slope of the 200-day average', stack: 'Order of the averages', adx: 'Trend strength (ADX)', cloud: 'Ichimoku cloud', structure: 'Highs and lows', range52: 'Place in its 52-week range', rsi: 'RSI', macd: 'MACD', stoch: 'Stochastic', cci: 'CCI', willr: 'Williams %R', roc3m: '3-month return', bb: 'Bollinger %B', updown: 'Buying against selling', obv: 'On-balance volume', cmf: 'Chaikin money flow', mfi: 'Money flow index', lastvol: 'Volume today', rs: 'Against the S&amp;P 500' };
  // What each one is, and what counts for and against the stock: the same limits tech_analysis.py scores by
  const EXPLAIN = {
    vs_sma20: ['Today’s price against its average over the last month.', 'Above it', 'Below it'],
    vs_sma50: ['Today’s price against its average over the last 10 weeks.', 'Above it', 'Below it'],
    vs_sma200: ['Today’s price against its average over about 10 months: the line long-term investors watch most.', 'Above it', 'Below it'],
    ma_cross: ['Has the price of late been higher than its long-term average?', 'The 50-day average is above the 200-day, known as a golden cross', 'It is below, known as a death cross'],
    slope200: ['Which way the long-term average is heading.', 'Rising more than 0.5% in 20 days', 'Falling more than 0.5%'],
    stack: ['Do the short, medium and long averages all point the same way?', 'All rising', 'All falling'],
    adx: ['How strong the trend is, up or down. Under 20 means there is hardly any trend.', '20 or more with buyers ahead', '20 or more with sellers ahead'],
    cloud: ['A zone drawn from past highs and lows that people watch as support or resistance. Inside it is undecided.', 'Price above the cloud', 'Price below the cloud'],
    structure: ['Is each peak and each dip higher or lower than the one before?', 'Uptrend: both are higher', 'Downtrend: both are lower'],
    range52: ['Where the price sits between its lowest (0%) and highest (100%) of the past year.', '80% or more', '20% or less'],
    rsi: ['Has it moved too far, too fast? It scores the last 14 days from 0 to 100.', '55 to 70: buyers lead. Under 30: called oversold', '30 to 45: sellers lead. Over 70: called overbought'],
    macd: ['Is the move gaining or losing speed? It compares a fast average with a slow one.', 'Above 0: turning up', 'Below 0: turning down'],
    stoch: ['Where it closed in its range of the last 14 days: 0 is the bottom, 100 the top.', 'Rising, unless it is over 80 already', 'Falling, unless it is under 20 already'],
    cci: ['How far the price is from its usual level. Between −100 and 100 is normal.', '100 to 200: strong push up. Under −200: called oversold', '−200 to −100: strong push down. Over 200: called overbought'],
    willr: ['Where it closed in its range of the last 14 days: 0 is the top, −100 the bottom. It looks for extremes.', 'Under −90: called oversold', 'Over −10: called overbought'],
    roc3m: ['What it returned over the last 3 months.', 'Up more than 5%', 'Down more than 5%'],
    bb: ['Where the price sits in its usual range: 0 is the bottom edge, 1 the top.', 'Under 0: unusually low', 'Over 1: unusually high'],
    updown: ['Shares traded on days it rose against days it fell, over 50 days.', 'Over 1.2x: more buying', 'Under 0.8x: more selling'],
    obv: ['A running total: shares traded are added on up days and taken off on down days.', 'Rising: buyers are behind the move', 'Falling: sellers are behind the move'],
    cmf: ['Does it close near the day’s high or its low when trading is heavy?', 'Over 0.05: near the high, so buyers lead', 'Under −0.05: near the low, so sellers lead'],
    mfi: ['RSI that gives busy days more weight, from 0 to 100.', '60 to 80: money coming in. Under 20: called oversold', '20 to 40: money going out. Over 80: called overbought'],
    lastvol: ['Shares traded today against a usual day. A move counts for more when trading is heavy.', '1.5x or more on an up day', '1.5x or more on a down day'],
    rs: ['How it did against the S&P 500 over the last 3 to 6 months.', 'Ahead by more than 2 points', 'Behind by more than 2 points'],
    div_rsi: ['The price and its momentum (RSI) disagree, which can warn of a turn.', 'Bullish: a new low, but with less force', 'Bearish: a new high, but with less force'],
    div_macd: ['The price and its speed (MACD) disagree, which can warn of a turn.', 'Bullish: a new low, but with less force', 'Bearish: a new high, but with less force'],
  };
  // First the eight people know best; the button adds the rest, and the price changes and swings in numbers
  const TOLD = [['Trend', ['vs_sma50', 'vs_sma200', 'ma_cross', 'range52']], ['Momentum', ['rsi', 'macd', 'rs', 'updown']]];
  const EVERY = [['Trend', s => s.cat === 'trend' || s.cat === 'pattern'], ['Volume', s => s.cat === 'volume'], ['Momentum', s => !['trend', 'pattern', 'volume'].includes(s.cat)]];
  let every = false;
  function signalSec() {
    const S = pg.signals || [], told = TOLD.map(([t, ks]) => [t, ks.map(k => S.find(s => s.key === k)).filter(Boolean)]).filter(g => g[1].length), all = told.flatMap(g => g[1]); if (all.length < 4) return '';
    const c = v => all.filter(s => s.verdict === v).length, b = c('bullish'), r = c('bearish'), V = { bullish: ['good', 'Bullish'], bearish: ['bad', 'Bearish'], neutral: ['ok', 'Neutral'] }, first = s => { const i = all.indexOf(s); return i < 0 ? 99 : i; };
    const row = s => { const [what, good, bad] = EXPLAIN[s.key] || [s.detail], [k, w] = V[s.verdict] || V.neutral; return `<div class="tx-sg"${what ? ` data-tip="${esc(what)}"` : ''}${good ? ` data-good="${esc(good)}" data-bad="${esc(bad)}"` : ''} tabindex="0"><span>${NAMES[s.key] || esc(s.name)}</span><b>${s.key === 'ma_cross' ? s.verdict === 'bullish' ? 'Above' : 'Below' : esc(String(s.value).replace(/^-/, '−').replace(/^[−+]0\.0%$/, '0.0%'))}</b><em class="${k}">${w}</em></div>`; };
    const block = ([t, l]) => l.length ? `<div class="tx-gr"><h3>${t}</h3>${l.map(row).join('')}</div>` : '', G = every ? EVERY.map(([t, f]) => [t, S.filter(f).sort((x, y) => first(x) - first(y))]) : told;
    return `<section class="tx-sec" id="tx-sig">${head(`The signals are *${b > r + 1 ? 'mostly bullish' : r > b + 1 ? 'mostly bearish' : 'mixed'}*`, b > r + 1 ? 'good' : r > b + 1 ? 'bad' : 'ok', `<span class="sk-dotted" tabindex="0" data-tip="In our tests, single signals like these said little about what came next. Only the technical rating is tested and kept.">Daily, to ${md(pg.as_of)}</span>`)}
      <div class="kv-grid">${every ? `<div>${block(G[0])}${block(G[1])}</div><div>${block(G[2])}${changes()}${swings()}</div>` : G.map(block).join('')}</div>
      <button type="button" class="sk-link-btn tx-more" data-every aria-expanded="${every}">${every ? 'Show less' : 'Show all signals and price moves'}</button></section>`;
  }
  // What it did over each stretch beside the S&P 500 and its sector's usual stock
  function changes() {
    const R = pg.relative || {}, sec = opts.sector ? opts.sector() : null, K = [['1M', '1 month', 'perf_1m'], ['3M', '3 months', 'perf_3m'], ['6M', '6 months', 'perf_6m'], ['YTD', 'This year'], ['1Y', '1 year', 'perf_1y']].filter(([k]) => R[k] && fin(R[k].stock)); if (!K.length) return '';
    const med = k => { const x = sec && k && sec.find(q => q.key === k); return x && fin(x.median) ? x.median * 100 : null; }, spy = K.some(([k]) => fin(R[k].spy)), any = K.some(x => med(x[2]) != null), n = v => fin(v) ? pct(v) : NA;
    return `<div class="tx-gr"><div class="tx-ch hd"><h3>Price change</h3><b>${esc(tk())}</b>${spy ? '<i>S&amp;P 500</i>' : ''}${any ? '<i>Sector</i>' : ''}</div>${K.map(([k, l, m]) => `<div class="tx-ch"><span>${l}</span><b class="${dir(R[k].stock)}">${n(R[k].stock)}</b>${spy ? `<i>${n(R[k].spy)}</i>` : ''}${any ? `<i>${n(med(m))}</i>` : ''}</div>`).join('')}</div>`;
  }
  function swings() {
    const v = pg.volatility || {}, t = pg.trade || {}, p = pg.price, row = (l, a, b, tip) => `<div class="tx-ch" data-tip="${esc(tip)}" tabindex="0"><span>${l}</span><b>${a}</b>${b ? `<i>${b}</i>` : ''}</div>`, back = x => fin(x) ? pct(Math.min(0, x)) : null;
    const l = [fin(v.atr) && fin(v.atr_pct) && row('A usual day', `±${own$(v.atr)}`, `${v.atr_pct.toFixed(1)}%`, 'The usual distance between a day’s high and low, over the last 14 days.'), fin(t.move_1m) && row('A usual month', `±${own$(t.move_1m)}`, `${(t.move_1m / p * 100).toFixed(1)}%`, 'If it keeps swinging as it did over the last 20 days, about 2 months in 3 end within this much of today’s price, up or down.'),
      back(v.dd) && row('From the year’s high', back(v.dd), '', 'The last close against the highest close of the past year.'), back(v.max_dd) && row('Furthest from the high', back(v.max_dd), '', 'The furthest it was below the highest close of the year before, at any time in the past year.')].filter(Boolean);
    return l.length ? `<div class="tx-gr"><h3>Price swings</h3>${l.join('')}</div>` : '';
  }
  // From the page of all sections it opens the page itself
  function showEvery() {
    if (opts.alone) opts.alone(); every = !every; const e = $('#tx-sig'); e.outerHTML = signalSec(); const n = $('#tx-sig'); if (!every || n.getBoundingClientRect().top < 0 || n.getBoundingClientRect().top > innerHeight * 0.7) n.scrollIntoView({ block: 'start' });
    n.querySelector('[data-every]').focus({ preventScroll: true });
  }

  window.KeynTech = { mount, unmount, redraw, intro: codeRain, rating, ratingFig };

  // ── Ambient digit rain behind the page ───────────────────────────────────
  // Starts a few seconds after Technicals opens, across the whole width and behind
  // everything on the page, faint enough to read over: each column is a lane that
  // sends a new strand down after the previous one, every strand at the same
  // constant speed, digits flickering, leaving through the bottom edge. Every lane
  // runs for the first `full` ms, then each stops at its own random moment over the
  // next `fade` ms, so fewer and fewer columns fall until none do; the canvas goes
  // once the last strand has left.
  const RAIN = { delay: 4000, v: 0.1, cw: 16, lh: 17, flip: 140, ramp: 6000, full: 10000, fade: 20000, share: 0.5, dim: [0.1, 0.2] };   // share: of the columns used. dim: how faint, from and to
  let rain = null;
  function stopRain() {
    if (!rain) return;
    clearTimeout(rain.timer);
    cancelAnimationFrame(rain.raf);
    removeEventListener('resize', rain.onResize);
    if (rain.cv) rain.cv.remove();
    rain = null;
  }
  function codeRain() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    stopRain();
    const R = rain = { cv: null, ctx: null, lanes: [], raf: 0, timer: 0, t0: 0, W: 0, H: 0, onResize: null };
    const digit = () => (Math.random() * 10) | 0;
    const now = () => performance.now() - R.t0;
    function layout() {
      if (rain !== R) return;
      const W = innerWidth, H = innerHeight, t = now();
      R.W = W; R.H = H; R.lanes = [];
      for (let x = 4; x + RAIN.cw <= W; x += RAIN.cw) {
        if (Math.random() > RAIN.share) continue;
        R.lanes.push({ x: x + RAIN.cw / 2, drops: [], next: t + Math.random() * RAIN.ramp, stop: RAIN.full + Math.random() * RAIN.fade });
      }
      if (R.lanes.length && !R.started) { R.started = true; R.lanes[(Math.random() * R.lanes.length) | 0].next = t; }
      if (!R.lanes.length) return;
      if (!R.cv) {
        R.cv = document.createElement('canvas');
        R.cv.className = 'tx-rain';
        R.cv.setAttribute('aria-hidden', 'true');
        document.body.appendChild(R.cv);
        R.ctx = R.cv.getContext('2d');
      }
      const DPR = Math.min(2, window.devicePixelRatio || 1);
      R.cv.width = W * DPR; R.cv.height = H * DPR;
      R.ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (!R.raf) R.raf = requestAnimationFrame(frame);
    }
    function frame() {
      if (rain !== R || !R.cv) return;
      const t = now(), { W, H, ctx } = R, LH = RAIN.lh;
      ctx.clearRect(0, 0, W, H);
      ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      if (R.lanes.every(L => t >= L.stop && !L.drops.length)) { stopRain(); return; }   // wound down
      R.lanes.forEach(L => {
        if (L.next < t - 1000) L.next = t;          // tab was hidden: don't spawn a backlog
        if (t >= L.next && L.next < L.stop) {
          const len = 4 + ((Math.random() * 11) | 0), gap = 60 + Math.random() * 520;
          L.drops.push({ born: L.next, len, ch: Array.from({ length: len }, digit), a: RAIN.dim[0] + Math.random() * (RAIN.dim[1] - RAIN.dim[0]), flip: t });
          L.next += (len * LH + gap) / RAIN.v;      // next strand follows this one's tail
        }
        L.drops = L.drops.filter(d => d.born + (H + d.len * LH) / RAIN.v > t);
        L.drops.forEach(d => {
          const head = RAIN.v * (t - d.born);       // constant speed from elapsed time
          if (t - d.flip >= RAIN.flip) {
            d.flip = t;
            for (let k = 0; k < d.len; k++) if (Math.random() < 0.3) d.ch[k] = digit();
          }
          ctx.fillStyle = `rgba(183,148,255,${d.a})`;
          for (let k = 0; k < d.len; k++) {
            const y = head - (k + 1) * LH;
            if (y > -LH && y < H) ctx.fillText(d.ch[k], L.x, y);
          }
        });
      });
      R.raf = requestAnimationFrame(frame);
    }
    R.onResize = () => { if (R.t0) layout(); };
    addEventListener('resize', R.onResize);
    R.timer = setTimeout(() => { R.t0 = performance.now(); layout(); }, RAIN.delay);
  }
})();
