/* The Options page (options.html): look up a stock's options, or start from a trade idea. One stock's own options are the
   Options tab of stock.html, and an idea opens in its strategy builder.
   Which stocks: /api/options/ideas (tool_picks.py). Each trade is put together here from that stock's quotes
   (/api/options/day), at what it really costs: bought at the ask, sold at the bid. */
(() => {
  'use strict';
  const { getJSON, fin, esc, money, short, lookup } = window.KeynTools, C = window.KeynChain, S = window.KeynStrategies, $ = id => document.getElementById(id);
  const px = v => money(v).replace(/\.00$/, ''), cash = v => v === Infinity ? 'Unlimited' : '$' + Math.round(Math.abs(v)).toLocaleString('en-US');
  const day = exp => new Date(exp * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }), pc = v => Math.round(v * 100) + '%';
  const SHOWN = 2;   // ideas in a column until "More ideas"

  // Options that cost far more than the stock has been moving are sold, the rest bought
  const dear = (c, r) => fin(c.vol) && fin(r.vol) && c.vol > r.vol * 1.2;
  const trend = r => r.tech >= 3.5 ? 'the price trend is strong' : 'the price trend is weak', rated = r => `Keyn rates it ${r.keyn} of 10 and ${trend(r)}.`;
  const COLS = [
    ['up', 'If it rises', (c, r) => dear(c, r) ? ['bull-put-spread', 'bull-call-spread'] : ['bull-call-spread', 'bull-put-spread'], rated],
    ['down', 'If it falls', (c, r) => dear(c, r) ? ['bear-call-spread', 'bear-put-spread'] : ['bear-put-spread', 'bear-call-spread'], rated],
    ['flat', 'If it stays put', () => ['short-iron-condor', 'long-iron-butterfly'], r => `One of the calmest big stocks: a ${pc(r.vol)} swing over the past year, and no earnings report before the options expire.`],
    ['move', 'If it moves a lot', () => ['long-straddle', 'long-strangle'], r => `Reports earnings in ${r.earn} days. The options expire just after.`],
  ];
  // Null when the quotes don't make a fair trade: a leg without a price, or one that can't lose or can't win
  function trade(ids, c) {
    for (const id of ids) {
      const x = S.BY[id], at = S.place(x, c); if (!at) continue;
      const legs = at.map(l => ({ ...l, paid: (l.side > 0 ? c.buy : c.sell)(l.type, l.k) })); if (legs.some(l => !(l.paid > 0))) continue;
      const b = S.bounds(legs), cost = S.cost(legs); if (!(b.max > 0.04 && b.min < -0.04) || (b.max < Infinity && (b.max / -b.min < 0.08 || b.max / -b.min > 12))) continue;
      return { x, legs, cost, max: b.max, min: b.min, chance: S.chance(legs, c) };
    }
    return null;
  }
  const wait = '<div class="oi wait" aria-hidden="true"><i class="ksk" style="width:40%"></i><i class="ksk" style="width:88%"></i><i class="ksk" style="height:72px"></i><i class="ksk" style="width:62%"></i><i class="ksk" style="width:80%"></i></div>';
  function card(r, why, c, t) {
    return `<a class="oi" href="stock.html?s=${encodeURIComponent(r.s)}&trade=${C.link(c.exp, t.legs)}#strategies"><span class="oi-h"><b>${esc(r.s)}</b><span>${esc(short(r.n))}</span><em>${money(c.p)}</em></span><span class="oi-w">${esc(why)}</span>
      <span class="oi-p">${C.spark(t.legs, c)}</span><b class="oi-n">${t.x.name}</b><span class="oi-l">${C.words(t.legs, px)}, ${day(c.exp)}</span>
      <span class="oi-f"><span>Can make<b class="up">${cash(t.max * 100)}</b></span><span>Can lose<b class="dn">${cash(t.min * 100)}</b></span><span>Chance<b>${pc(t.chance)}</b></span></span></a>`;
  }

  // Each column goes down its list until it has the ideas it needs, asking for one stock's quotes at a time
  const state = {}, asked = () => COLS.some(c => c[0] === location.hash.slice(1)) ? location.hash.slice(1) : null;
  async function fill(col) {
    const [key, , ids, why] = col, st = state[key], el = $('oi-' + key); if (st.busy) return; st.busy = true;
    const draw = () => { const left = st.next < st.list.length; el.innerHTML = st.html.join('') + (st.busy ? wait.repeat(Math.max(0, st.want - st.html.length)) : '') + (!st.busy && !st.html.length ? `<p class="tl-none">${st.list.length ? 'No fair prices right now.' : 'Nothing fits today.'}</p>` : '') + (!st.busy && left && st.html.length ? `<button type="button" class="tl-more" data-more="${key}">More ideas</button>` : ''); };
    draw();
    while (st.html.length < st.want && st.next < st.list.length) {
      const r = st.list[st.next++];
      try {
        const d = await getJSON(`/api/options/day?symbol=${encodeURIComponent(r.s)}&days=${r.days}&after=${r.after || 0}`, { ms: 20000 });
        if (!d.day) throw new Error('no such day');
        const c = C.read(C.unpack(d.fields, d.day, d.quote)), t = trade(ids(c, r), c); if (t) { st.html.push(card(r, why(r), c, t)); draw(); }
      } catch (e) { console.warn('[options] idea', r.s, e.message); }   // the next one on the list takes its place
    }
    st.busy = false; draw();
  }
  async function load() {
    $('oi').innerHTML = COLS.map(([k, t]) => `<div class="oi-col${k === asked() ? ' on' : ''}" id="${k}"><h3>${t}</h3><div id="oi-${k}">${wait.repeat(SHOWN)}</div></div>`).join('');
    let d; try { d = await getJSON('/api/options/ideas', { ms: 45000 }); } catch (e) { console.warn('[options] ideas:', e.message); $('oi').innerHTML = '<p class="tl-none">The ideas didn’t load. <button type="button" data-again>Try again</button></p>'; return; }
    COLS.forEach(col => { state[col[0]] = { list: Array.isArray(d[col[0]]) ? d[col[0]] : [], next: 0, want: SHOWN, html: [], busy: false }; fill(col); });
  }
  $('oi').addEventListener('click', e => {
    if (e.target.closest('[data-again]')) return load();
    const b = e.target.closest('[data-more]'); if (!b) return; const col = COLS.find(c => c[0] === b.dataset.more), st = state[col[0]], at = st.html.length; st.want += SHOWN;
    fill(col).then(() => { const a = $('oi-' + col[0]).querySelectorAll('a')[at]; if (a) a.focus({ preventScroll: true }); });
  });
  // A link to one column (#up) comes into view with its title lit; the columns are drawn here, so the browser can't do it
  const show = () => { const k = asked(); document.querySelectorAll('.oi-col').forEach(c => c.classList.toggle('on', c.id === k)); if (k) $(innerWidth > 1180 ? 'ideas' : k).scrollIntoView({ block: 'start' }); };
  addEventListener('hashchange', show);
  load(); if (asked()) requestAnimationFrame(show); lookup({ hint: 'Search a stock or ETF', page: 'options' });
})();
