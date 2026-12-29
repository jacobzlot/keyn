/**
 * Stock page: Community (window.KeynPages, pages "calls" and "analysis"; the tab opens on both).
 *
 *   Ratings    how members rate the stock: the split as a ring, and every call pinned on the price where it was made
 *   Analysis   members' articles, newest first, as cards; comments are on the article itself (thesis.html)
 *
 * Data: /api/ratings and /api/theses by symbol, and a year or two of daily closes for the pictures.
 */
(function () {
  'use strict';
  const { $, chart, tipFor, put, spct, fin, add, state } = window.KeynPages.kit;
  const K = window.KeynKit, { topline } = window.KeynViews.parts;
  const DAY = 864e5, rad = Math.PI / 180, f1 = v => v.toFixed(1);
  const WORD = { buy: 'Buy', hold: 'Hold', sell: 'Sell' }, KINDS = ['buy', 'hold', 'sell'], TONE = { buy: 'good', hold: 'ok', sell: 'bad' };
  const MARK = { buy: 'M3 7.6L6 4.4l3 3.2', hold: 'M3 6h6', sell: 'M3 4.4l3 3.2 3-3.2' };
  const esc = s => state.cx.esc(s), money = v => state.cx.money(v), sym = () => state.cx.SYM;
  const whenKC = fn => (window.KC ? fn() : document.addEventListener('DOMContentLoaded', () => window.KC && fn(), { once: true }));
  const url = q => `${q}${encodeURIComponent(sym())}`;
  const rate = () => window.KC.rate(sym());
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // ── Prices, shared by both pages ────────────────────────────────────────
  let px = null, pxReq = null;
  function prices() {
    return pxReq = pxReq || state.cx.getJSON(url('/api/chart?interval=1d&range=2y&symbol=')).then(j => {
      const r = j.chart.result[0], c = r.indicators.quote[0].close;
      px = r.timestamp.map((t, i) => ({ d: t * 1000, p: c[i] })).filter(q => fin(q.p));
    }).catch(() => { px = []; });
  }
  const last = () => { const l = state.S.live, q = l && l.price, p = q ?? (state.S.stock && state.S.stock.quote && state.S.stock.quote.price); return p ?? (px && px.length ? px[px.length - 1].p : null); };

  // ── Ratings ─────────────────────────────────────────────────────────────
  let rt = null, rtFail = false, rtReq = null, rtAll = false;
  function loadRatings(again) {
    if (rtReq && !again) return;
    const api = window.KC.api(url('/api/ratings?limit=100&symbol='), { auth: window.KC.signedIn() }).then(d => { rt = d; rtFail = false; }, () => { rtFail = !rt; });
    rtReq = Promise.all([api, prices()]).then(() => { if (rtFail) rtReq = null; ratings(); });
  }
  // what members say together: the most common call, or Split where Buys and Sells cancel out
  function verdict(d) {
    const c = d.counts, k = d.consensus; if (!k) return null;
    return c[k] === Math.max(c.buy, c.hold, c.sell) ? { k, w: WORD[k] } : { k: null, w: 'Split' };
  }
  function ratings() {
    const el = $('rc-ratings');
    if (rtFail) return put(el, '<div class="pg-load">Ratings aren’t available right now.</div>');
    const n = rt.members, v = verdict(rt), mine = rt.mine, today = mine && Date.now() - new Date(mine.createdAt) < DAY;
    put(el, topline(!v ? 'What members think' : v.k ? `Members say *${v.w}*` : 'Members are *split*', '', v && (TONE[v.k] || 'ok'), n ? `<button type="button" class="cm-btn" data-rate${today ? ' disabled title="You can rate it again tomorrow"' : ''}>${mine ? 'Update your rating' : `Rate ${esc(sym())}`}</button>` : '')
      + `<div class="rc"><div class="rc-l"><div class="rc-ring">${ring(rt, v)}</div><div class="rc-k">${KINDS.map(k => `<span class="${k}"><b>${rt.counts[k]}</b>${WORD[k]}</span>`).join('')}</div></div><div class="rc-c" id="rc-chart"></div></div>`);
    if (px && px.length > 1) chart('calls', 'rc-chart', pins);
    calls();
  }
  // Half a ring, shared out between Buy, Hold and Sell
  function ring(d, v) {
    const W = 300, R = 128, cy = 146, c = W / 2, n = d.members, on = KINDS.filter(k => d.counts[k]), GAP = 9, room = 180 - GAP * (on.length - 1);
    const at = a => `${f1(c - Math.cos(a * rad) * R)},${f1(cy - Math.sin(a * rad) * R)}`; let a = 0;
    // a share too thin to see still gets a sliver; the others give up the room
    const w = on.map(k => Math.max(5, d.counts[k] / n * room)), k0 = room / w.reduce((x, y) => x + y, 0);
    const arcs = n ? on.map((k, i) => { const z = a + w[i] * k0, s = `<path d="M${at(a)}A${R},${R} 0 0 1 ${at(z)}" class="rc-a ${k}"/>`; a = z + GAP; return s; }).join('') : `<path d="M${at(0)}A${R},${R} 0 0 1 ${at(180)}" class="rc-a"/>`;
    const big = !n ? '0' : v.k ? (n < 10 ? `${d.counts[v.k]} of ${n}` : Math.round(d.counts[v.k] / n * 100) + '%') : n, sub = !n ? 'ratings so far' : v.k ? `${n > 1 ? 'say' : 'says'} ${WORD[v.k]}` : 'members';
    return `<svg viewBox="0 0 ${W} 156" role="img" aria-label="${plural(n, 'member rating')}: ${KINDS.map(k => `${d.counts[k]} ${WORD[k]}`).join(', ')}">${arcs}<text x="${c}" y="${cy - 34}" class="rc-n">${big}</text><text x="${c}" y="${cy - 8}" class="rc-s">${sub}</text></svg>`;
  }

  // Every call on the price: the member's picture where they made it, and where members think it goes from here
  function pins(box) {
    const W = Math.round(box.clientWidth); if (W < 80) return;
    const sm = W < 560, H = sm ? 270 : 310, B = H - 30, now = Date.now(), p = last(), avg = rt.avgTarget, side = Math.max(sm ? 88 : 128, Math.ceil(34 + Math.max(money(p).length, avg ? money(avg).length : 0) * (innerWidth > 760 ? 9.8 : 8.2))), x1 = W - side, KCx = window.KC;
    const list = [...rt.recent].reverse().map(r => ({ r, d: Date.parse(r.createdAt), p: r.priceAt })).filter(q => fin(q.p) && q.d > px[0].d);
    const first = list.length ? list[0].d : now, from = Math.max(px[0].d, Math.min(now - 183 * DAY, first - (now - first) * 0.15));
    const pts = [...px.filter(q => q.d >= from && q.d < now - DAY / 4), { d: now, p }], t0 = pts[0].d, X = d => (d - t0) / (now - t0) * x1;
    const many = list.length > 24, D = many ? 14 : sm ? 26 : 30;
    let vs = pts.map(q => q.p).concat(list.map(q => q.p)); const lo0 = Math.min(...vs), hi0 = Math.max(...vs);
    if (avg) vs = vs.concat(Math.max(lo0 * 0.6, Math.min(hi0 * 1.6, avg)));   // a far-off target must not flatten the year
    const lo = Math.min(...vs), hi = Math.max(...vs), pad = (hi - lo) * 0.06 || hi * 0.05; let T = 18, Y;
    // pictures sit above the line and climb over each other where calls are close together
    const lay = () => { Y = v => T + (hi + pad - Math.max(lo - pad, Math.min(hi + pad, v))) / (hi - lo + 2 * pad) * (B - T); const set = []; list.forEach(q => { q.x = Math.max(D / 2, Math.min(x1 - 4, X(q.d))); q.y0 = Y(q.p); q.y = q.y0 - D / 2 - (many ? 5 : 13); for (let hit; (hit = set.find(s => Math.abs(s.x - q.x) < D + 2 && Math.abs(s.y - q.y) < D + 2));) q.y = hit.y - D - 3; set.push(q); }); return Math.min(...list.map(q => q.y), T + D); };
    const over = D / 2 + 6 - lay(); if (over > 0) { T = Math.min(H * 0.45, T + over * 1.35); lay(); list.forEach(q => { q.y = Math.max(D / 2 + 2, q.y); }); }
    const line = K.curve(pts.map(q => [X(q.d), Y(q.p)])), y = Y(p), up = avg ? avg / p - 1 : 0;
    let ya = avg ? Y(avg) : 0, yl = y; if (avg && Math.abs(ya - y) < 46) { const m = up >= 0 ? -1 : 1; yl = y - m * 12; ya = yl + m * 46; }   // the two labels stay apart
    const shift = Math.max(0, 16 - Math.min(ya || 99, yl)) - Math.max(0, Math.max(ya, yl) - (B - 14)); ya += shift; yl += shift;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="The price of ${esc(sym())} with ${plural(list.length, 'member call')} on it">
      <defs><linearGradient id="rc-g" class="kg-v" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>
      <path d="${line}L${f1(x1)},${B}L0,${B}Z" fill="url(#rc-g)"/><path d="${line}" class="kn-l on"/>
      ${avg ? `<path d="M${f1(x1)},${f1(y)}L${W - side + 26},${f1(ya)}" class="rc-to ${up >= 0 ? 'up' : 'dn'}"/>` : ''}
      ${list.map(q => `<line x1="${f1(q.x)}" x2="${f1(q.x)}" y1="${f1(q.y)}" y2="${f1(q.y0)}" class="rc-st"/>`).join('')}
      <line class="kx-cross" y1="${T}" y2="${B}"/><circle cx="${f1(x1)}" cy="${f1(y)}" r="5" class="rc-now"/><circle r="4.5" class="kx-hd main"/>
      <text x="${W - side + 32}" y="${f1(yl - 4)}" class="pt-l">Today</text><text x="${W - side + 32}" y="${f1(yl + 15)}" class="pt-v">${money(p)}</text>
      ${avg ? `<text x="${W - side + 32}" y="${f1(ya - 4)}" class="pt-l">${sm ? 'Target' : 'Average target'}</text><text x="${W - side + 32}" y="${f1(ya + 15)}" class="pt-v">${money(avg)}</text>` : ''}
      ${[0, 0.5].map(f => { const d = new Date(t0 + (now - t0) * f); return `<text x="${f1(x1 * f)}" y="${H - 7}" class="pt-l"${f ? ' text-anchor="middle"' : ''}>${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</text>`; }).join('')}<text x="${f1(x1)}" y="${H - 7}" text-anchor="end" class="pt-l">Now</text></svg>`
      + list.map((q, i) => `<${q.r.by.handle ? `a href="${KCx.profileUrl(q.r.by.handle)}"` : 'span tabindex="0"'} class="rc-p ${q.r.rating}${many ? ' tiny' : ''}" data-i="${i}" style="left:${f1(q.x)}px;top:${f1(q.y)}px;--d:${D}px" aria-label="${esc(q.r.by.displayName)}: ${WORD[q.r.rating]} at ${esc(money(q.p))}">${many ? '' : `${KCx.avatar(q.r.by, { size: D, link: false })}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${MARK[q.r.rating]}"/></svg>`}</${q.r.by.handle ? 'a' : 'span'}>`).join('')
      + (list.length ? '' : `<button type="button" class="rc-add" data-rate style="left:${f1(x1)}px;top:${f1(y)}px"><span>Make the first call</span></button>`);
    // pointing at the line gives the price that day, at a picture the call
    const svg = box.querySelector('svg'), cross = svg.querySelector('.kx-cross'), dot = svg.querySelector('.kx-hd'), tip = tipFor(box, W), set = (el, o) => Object.entries(o).forEach(([k, v]) => el.setAttribute(k, v));
    const day = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), clear = () => { cross.classList.remove('on'); dot.classList.remove('on'); tip.hide(); };
    svg.onpointermove = svg.onpointerdown = ev => {
      const mx = ev.clientX - svg.getBoundingClientRect().left; if (mx > x1) return clear();
      const q = pts.reduce((m, n) => Math.abs(X(n.d) - mx) < Math.abs(X(m.d) - mx) ? n : m), xq = X(q.d);
      set(cross, { x1: xq, x2: xq }); set(dot, { cx: xq, cy: Y(q.p) }); cross.classList.add('on'); dot.classList.add('on');
      tip.show(xq < W / 2 ? xq + 12 : xq - 12, Math.min(B - 50, Y(q.p) + 14), `<b>${money(q.p)}</b><small>${day(q.d)}</small>`);
    };
    svg.onpointerleave = clear;
    box.querySelectorAll('.rc-p').forEach(e => {
      const { r, x, y: yq } = list[+e.dataset.i], o = r.outcome;
      const on = () => { clear(); tip.show(x < W / 2 ? x + D / 2 + 8 : x - D / 2 - 8, Math.max(0, Math.min(H - 96, yq - 18)), `<b>${esc(r.by.displayName)}</b><span>${WORD[r.rating]} at ${money(r.priceAt)}</span>${r.priceTarget ? `<span>Target ${money(r.priceTarget)}</span>` : ''}<small>${day(r.createdAt)}${o && o.return != null ? `, ${spct(o.return / 100, 1)} since` : ''}</small>`); };
      e.onpointerenter = e.onfocus = on; e.onpointerleave = e.onblur = () => tip.hide();
    });
  }

  // The Ratings page also lists the calls (the tab's first page leaves that out, css/stock-community.css)
  function calls() {
    const el = $('rc-calls'), l = rt.recent, KCx = window.KC, SHOW = 12;
    el.hidden = !l.length; if (!l.length) return;
    put(el, `<div class="sk-card-hdr"><h2 class="sk-card-title">Every call</h2></div><div class="rc-t">${(rtAll ? l : l.slice(0, SHOW)).map(r => {
      const by = r.by, o = r.outcome, nm = by.handle ? `<a href="${KCx.profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<b>${esc(by.displayName)}</b>`;
      return `<div class="rc-r">${KCx.avatar(by, { size: 38 })}<div class="rc-w"><span class="rc-nm">${nm}${KCx.kscore(by)}</span><small>${KCx.date(r.createdAt)}</small></div>${pill(r.rating)}
        <span class="rc-v"><small>Rated at</small>${money(r.priceAt)}</span><span class="rc-v"><small>Target</small>${r.priceTarget ? money(r.priceTarget) : '–'}</span><span class="rc-v"><small>Since then</small>${o && o.return != null ? `<em class="${o.return > 0 ? 'up' : o.return < 0 ? 'dn' : ''}">${spct(o.return / 100, 1)}</em>` : '–'}</span>
        ${r.thesisId ? `<a class="rc-x" href="thesis.html?id=${r.thesisId}">Read the analysis</a>` : r.note ? `<p class="rc-x">${KCx.linkify(r.note)}</p>` : ''}</div>`;
    }).join('')}</div>${l.length > SHOW ? `<button type="button" class="sk-read-more" data-all>${rtAll ? 'Show fewer' : `Show all ${l.length}`}</button>` : ''}`);
    const b = el.querySelector('[data-all]'); if (b) b.onclick = () => { rtAll = !rtAll; calls(); };
  }
  const pill = r => `<span class="an-pill ${r}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="${MARK[r]}"/></svg>${WORD[r]}</span>`;

  // ── Analysis ────────────────────────────────────────────────────────────
  let an = null, anNext = null, anReq = null, anFail = false;
  function loadAnalysis(more) {
    if (anReq && !more) return;
    const q = url(`/api/theses?limit=10${more && anNext ? '&before=' + anNext : ''}&symbol=`);
    anReq = Promise.all([window.KC.api(q, { auth: window.KC.signedIn() }).then(d => { an = more ? an.concat(d.theses) : d.theses; anNext = d.next; anFail = false; }), prices()])
      .catch(e => { if (more) window.KC.toast(window.KC.errMsg(e)); else { anFail = true; anReq = null; } }).then(analysis);
  }
  const SPEAK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 7.6c0-2.8 2.4-4.6 5.5-4.6s5.5 1.8 5.5 4.6-2.4 4.6-5.5 4.6c-.7 0-1.3-.1-1.9-.2L3 13.2l.8-2.5c-.8-.8-1.3-1.9-1.3-3.1z"/></svg>';
  function analysis() {
    const el = $('an-list'), write = `<a class="cm-btn ink" href="${url('thesis.html?s=')}">Write analysis</a>`;
    if (anFail) return put(el, '<div class="pg-load">Analysis isn’t available right now.</div>');
    put(el, `<div class="sk-card-hdr"><h2 class="sk-card-title">Analysis</h2>${an.length ? write : ''}</div><div class="an">${an.length ? an.map(card).join('') : blank(write)}</div>
      ${anNext ? '<button type="button" class="sk-read-more" data-more>Show more</button>' : ''}`);
    const b = el.querySelector('[data-more]'); if (b) b.onclick = () => { b.disabled = true; loadAnalysis(true); };
    el.querySelectorAll('.an-cv img').forEach(i => { i.onerror = () => { const t = an.find(x => String(x.id) === i.dataset.id); i.parentNode.innerHTML = scene(t); }; });
  }
  function card(t) {
    const by = t.by || {}, KCx = window.KC, to = `thesis.html?id=${encodeURIComponent(t.id)}`, up = t.priceTarget && t.priceAt ? t.priceTarget / t.priceAt - 1 : null;
    return `<article class="an-c"><div class="an-cv">${t.cover && /^\/api\/images\/[0-9a-f]{32}$/.test(t.cover) ? `<img src="${t.cover}" alt="" loading="lazy" data-id="${t.id}">` : scene(t)}</div><div class="an-b">
      <div class="an-tags">${pill(t.rating)}${t.priceTarget ? `<span class="an-pt">Target <b>${money(t.priceTarget)}</b>${fin(up) ? `<em class="${up > 0 ? 'up' : up < 0 ? 'dn' : ''}">${spct(up)}</em>` : ''}</span>` : ''}</div>
      <h3><a href="${to}">${esc(t.title || `${WORD[t.rating]} ${sym()}: the case`)}</a></h3>${t.excerpt ? `<p>${esc(t.excerpt)}</p>` : ''}
      <div class="an-by">${KCx.avatar(by, { size: 28 })}<span class="an-nm">${by.handle ? `<a href="${KCx.profileUrl(by.handle)}">${esc(by.displayName)}</a>` : esc(by.displayName)}</span>${KCx.kscore(by)}<span>${KCx.date(t.createdAt)}</span>${t.minutes ? `<span class="an-min">${t.minutes} min read</span>` : ''}
        <a class="an-cm" href="${to}#comments" aria-label="${plural(t.comments || 0, 'comment')}">${SPEAK}${t.comments || 0}</a></div></div></article>`;
  }
  // The picture of a card without one: the price up to the day it was written, and where the author sees it going
  const SW = 300, SH = 190;
  function track(until, x1, extra) {
    const l = (px || []).filter(q => q.d <= until && q.d > until - 183 * DAY); if (l.length < 12) return null;
    const vs = l.map(q => q.p).concat(extra), lo = Math.min(...vs), hi = Math.max(...vs), Y = v => 34 + (hi - v) / (hi - lo || 1) * (SH - 78), X = i => i / (l.length - 1) * x1;
    const line = K.curve(l.map((q, i) => [X(i), Y(q.p)]));
    return { Y, y: Y(l[l.length - 1].p), svg: `<path d="${line}L${x1},${SH * 2}L0,${SH * 2}Z" class="an-f"/><path d="${line}" class="an-l"/>` };
  }
  const frame = inner => `<svg viewBox="0 0 ${SW} ${SH}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${inner}</svg>`;
  function scene(t) {
    const until = Date.parse(t.createdAt), x1 = t.priceTarget ? 176 : 214, near = (px || []).filter(q => q.d <= until).slice(-1)[0], cap = near && t.priceTarget ? Math.max(near.p * 0.5, Math.min(near.p * 1.7, t.priceTarget)) : null, s = track(until, x1, cap ? [cap] : []);
    if (!s) return frame(`<text x="${SW / 2}" y="${SH / 2 + 12}" class="an-sy">${esc(sym())}</text>`);
    const y2 = cap ? s.Y(cap) : 0;
    return frame(`${s.svg}${cap ? `<path d="M${x1},${f1(s.y)}L236,${f1(y2)}" class="an-go ${t.rating}"/><circle cx="236" cy="${f1(y2)}" r="5" class="an-e ${t.rating}"/><text x="236" y="${f1(cap < near.p ? y2 + 23 : y2 - 13)}" class="an-tx">${esc(money(t.priceTarget).replace(/\.00$/, ''))}</text>` : ''}<circle cx="${x1}" cy="${f1(s.y)}" r="6" class="an-o"/>`);
  }
  // Nobody has written yet: the same card, waiting for its author
  function blank(write) {
    const s = track(Date.now(), 168, []), y = s ? Math.max(62, Math.min(SH - 62, s.y)) : SH / 2;
    const pic = frame((s ? `<g transform="translate(0 ${f1(y - s.y)})">${s.svg}</g>` : '') + KINDS.map((k, i) => { const y2 = y + (i - 1) * 46; return `<path d="M168,${f1(y)}L222,${f1(y2)}" class="an-go ${k}"/><text x="231" y="${f1(y2 + 5)}" class="an-w">${WORD[k]}</text>`; }).join('') + `<circle cx="168" cy="${f1(y)}" r="6" class="an-o"/>`);
    return `<article class="an-c none"><div class="an-cv">${pic}</div><div class="an-b"><h3>Write the first analysis of ${esc(sym())}</h3><p>Buy, hold or sell: make your case, add pictures, and let members comment on it.</p><div class="an-act">${write}</div></div></article>`;
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  add([], { calls: () => whenKC(() => loadRatings()), analysis: () => whenKC(() => loadAnalysis()) });
  document.addEventListener('click', e => { if (e.target.closest('#rc-ratings [data-rate]')) rate(); });
  document.addEventListener('keyn:rated', () => { if (rtReq) loadRatings(true); });
})();
