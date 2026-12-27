/* The option strategies (window.KeynStrategies): what each one is made of, which strikes it starts with, what it pays,
   and which of them pay best for a price you expect. No drawing here; checked by tests/test_options_strategies.py.

   A leg is { side: 1 bought | -1 sold, n, type: call | put | stock, k: strike, paid: price per share }. One contract
   covers 100 shares, and a stock leg counts in hundreds too, so every amount below is per share and is worth 100 times that.
   A chain is what the pages know of one expiry day: { p: share price, move: expected move (0.1 = 10%), t: years left,
   vol, strikes(type): strikes with a price, price(type, k), buy(type, k), sell(type, k) }. */
(() => {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./options-math.js') : window.KeynOptions;

  // ── The list ──
  // legs: [side, type, where, how many]. where counts steps of half the expected move from today's price; 'next' is the
  // first strike past the leg before it. look: what has to happen for it to pay
  const s = (id, name, text, look, ...legs) => ({ id, name, text, look, legs });
  const GROUPS = [
    { id: 'directional', name: 'Directional', text: 'Bet that the price goes up or down.', list: [
      s('long-call', 'Long Call', 'Buy a call: bet on a rise with limited risk.', ['up'], [1, 'call', 0]),
      s('long-put', 'Long Put', 'Buy a put: bet on a fall with limited risk.', ['down'], [1, 'put', 0]),
      s('bull-call-spread', 'Bull Call Spread', 'Buy a call, sell a higher one: a cheaper bet on a modest rise, profit capped.', ['up'], [1, 'call', 0], [-1, 'call', 2]),
      s('bear-put-spread', 'Bear Put Spread', 'Buy a put, sell a lower one: a cheaper bet on a modest fall, profit capped.', ['down'], [-1, 'put', -2], [1, 'put', 0]),
      s('synthetic-long', 'Synthetic Long Underlying', 'Call plus short put: moves like owning the shares without buying them.', ['up'], [1, 'call', 0], [-1, 'put', 0]),
      s('synthetic-short', 'Synthetic Short Underlying', 'Put plus short call: moves like shorting the shares. Unlimited risk.', ['down'], [1, 'put', 0], [-1, 'call', 0]),
    ] },
    { id: 'income', name: 'Income', text: 'Get paid up front by selling options.', list: [
      s('short-put', 'Short Put', 'Sell a put: keep the premium if the price holds, or buy the shares cheaper.', ['up', 'flat'], [-1, 'put', -1]),
      s('short-call', 'Short Call', 'Sell a call: keep the premium if the price stays below the strike. Unlimited risk.', ['down', 'flat'], [-1, 'call', 1]),
      s('covered-call', 'Covered Call', 'Sell a call against shares you own: get paid while the price holds or rises slowly.', ['up', 'flat'], [1, 'stock'], [-1, 'call', 1]),
      s('covered-put', 'Covered Put', 'Sell a put against shares you shorted: get paid while the price holds or falls slowly. Unlimited risk.', ['down', 'flat'], [-1, 'stock'], [-1, 'put', -1]),
      s('bull-put-spread', 'Bull Put Spread', 'Sell a put, buy a lower one: keep the premium if the price holds or rises.', ['up', 'flat'], [1, 'put', -2], [-1, 'put', -1]),
      s('bear-call-spread', 'Bear Call Spread', 'Sell a call, buy a higher one: keep the premium if the price holds or falls.', ['down', 'flat'], [-1, 'call', 1], [1, 'call', 2]),
      s('short-strangle', 'Short Strangle', 'Sell a call and a put apart: keep the premium if the price stays in a range. Unlimited risk.', ['flat'], [-1, 'put', -2], [-1, 'call', 2]),
      s('short-straddle', 'Short Straddle', 'Sell a call and a put at one strike: the most premium if the price doesn’t move. Unlimited risk.', ['flat'], [-1, 'put', 0], [-1, 'call', 0]),
      s('short-iron-condor', 'Short Iron Condor', 'Sell two spreads: keep the premium if the price stays in a range.', ['flat'], [1, 'put', -3], [-1, 'put', -2], [-1, 'call', 2], [1, 'call', 3]),
      s('long-iron-butterfly', 'Long Iron Butterfly', 'Sell a straddle with protection: pays if the price stays near the strike.', ['flat'], [1, 'put', -2], [-1, 'put', 0], [-1, 'call', 0], [1, 'call', 2]),
      s('jade-lizard', 'Jade Lizard', 'Short put plus a call spread: get paid with little or no risk if the price rises.', ['up', 'flat'], [-1, 'put', -1], [-1, 'call', 1], [1, 'call', 'next']),
      s('reverse-jade-lizard', 'Reverse Jade Lizard', 'Short call plus a put spread: get paid with little or no risk if the price falls. Unlimited risk above.', ['down', 'flat'], [-1, 'call', 1], [-1, 'put', -1], [1, 'put', 'next']),
      s('long-calls-condor', 'Long Calls Condor', 'Four call strikes: pays if the price stays in the range.', ['flat'], [1, 'call', -3], [-1, 'call', -1], [-1, 'call', 1], [1, 'call', 3]),
      s('long-puts-condor', 'Long Puts Condor', 'Four put strikes: pays if the price stays in the range.', ['flat'], [1, 'put', -3], [-1, 'put', -1], [-1, 'put', 1], [1, 'put', 3]),
      s('short-puts-condor', 'Short Puts Condor', 'Sell a put condor: pays if the price leaves the range.', ['move'], [-1, 'put', -3], [1, 'put', -1], [1, 'put', 1], [-1, 'put', 3]),
      s('short-puts-butterfly', 'Short Puts Butterfly', 'Sell a put butterfly: pays if the price moves away from the middle strike.', ['move'], [-1, 'put', -2], [1, 'put', 0, 2], [-1, 'put', 2]),
      s('short-calls-condor', 'Short Calls Condor', 'Sell a call condor: pays if the price leaves the range.', ['move'], [-1, 'call', -3], [1, 'call', -1], [1, 'call', 1], [-1, 'call', 3]),
      s('short-calls-butterfly', 'Short Calls Butterfly', 'Sell a call butterfly: pays if the price moves away from the middle strike.', ['move'], [-1, 'call', -2], [1, 'call', 0, 2], [-1, 'call', 2]),
    ] },
    { id: 'volatility', name: 'Volatility', text: 'Profit from a big move, whichever way it goes.', list: [
      s('long-straddle', 'Long Straddle', 'Buy a call and a put at one strike: bet on a big move either way.', ['move'], [1, 'put', 0], [1, 'call', 0]),
      s('long-strangle', 'Long Strangle', 'Buy a call and a put apart: cheaper than a straddle, needs a bigger move.', ['move'], [1, 'put', -1], [1, 'call', 1]),
      s('strap', 'Strap', 'Two calls plus a put: bet on a big move, more likely up.', ['move', 'up'], [1, 'put', 0], [1, 'call', 0, 2]),
      s('strip', 'Strip', 'Two puts plus a call: bet on a big move, more likely down.', ['move', 'down'], [1, 'put', 0, 2], [1, 'call', 0]),
      s('long-iron-condor', 'Long Iron Condor', 'Buy two spreads: bet on a move out of the range. Limited risk.', ['move'], [-1, 'put', -2], [1, 'put', -1], [1, 'call', 1], [-1, 'call', 2]),
      s('short-iron-butterfly', 'Short Iron Butterfly', 'Buy a straddle and sell the wings: bet on a move away from the strike. Limited risk.', ['move'], [-1, 'put', -2], [1, 'put', 0], [1, 'call', 0], [-1, 'call', 2]),
    ] },
    { id: 'neutral', name: 'Neutral', text: 'Profit when the price hardly moves.', list: [
      s('long-calls-butterfly', 'Long Calls Butterfly', 'Three call strikes: pays if the price ends near the middle strike.', ['flat'], [1, 'call', -2], [-1, 'call', 0, 2], [1, 'call', 2]),
      s('long-puts-butterfly', 'Long Puts Butterfly', 'Three put strikes: pays if the price ends near the middle strike.', ['flat'], [1, 'put', -2], [-1, 'put', 0, 2], [1, 'put', 2]),
    ] },
  ];
  const LIST = GROUPS.flatMap(g => g.list), BY = Object.fromEntries(LIST.map(x => [x.id, x]));

  // ── What a set of legs is called ──
  // Two sets are the same strategy when their strikes stand in the same order, whatever the strikes are
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  function sign(legs) {
    const sum = {}; legs.forEach(l => { const key = l.type + '|' + (l.type === 'stock' ? 0 : l.k); sum[key] = (sum[key] || 0) + l.side * l.n; });
    const all = Object.entries(sum).filter(([, n]) => n).map(([key, n]) => { const [type, k] = key.split('|'); return { type, k: +k, n }; });
    const ks = [...new Set(all.filter(l => l.type !== 'stock').map(l => l.k))].sort((a, b) => a - b), d = all.reduce((a, l) => gcd(a, Math.abs(l.n)), 0) || 1;
    return all.map(l => `${l.type === 'stock' ? 's' : ks.indexOf(l.k) + l.type}${l.n / d}`).sort().join();
  }
  const steps = x => { let last = 0; return x.legs.map(([side, type, at, n = 1]) => { if (at === 'next') at = last + Math.sign(last) * 0.5; last = at; return { side, n, type, k: at }; }); };
  const NAMES = new Map(LIST.map(x => [sign(steps(x)), x]));
  const named = legs => legs.length ? NAMES.get(sign(legs)) || null : null;

  // ── What it pays ──
  const end = (l, x) => l.type === 'stock' ? x : l.type === 'call' ? Math.max(0, x - l.k) : Math.max(0, l.k - x);
  const cost = legs => legs.reduce((a, l) => a + l.side * l.n * l.paid, 0);   // below zero: you are paid
  const payoff = (legs, x) => legs.reduce((a, l) => a + l.side * l.n * (end(l, x) - l.paid), 0);   // on the last day
  const slope = legs => legs.reduce((a, l) => a + (l.type === 'put' ? 0 : l.side * l.n), 0);   // past the highest strike
  const knots = legs => [0, ...[...new Set(legs.filter(l => l.type !== 'stock').map(l => l.k))].sort((a, b) => a - b)];
  function bounds(legs) {
    const v = knots(legs).map(x => payoff(legs, x)), m = slope(legs);
    return { max: m > 0 ? Infinity : Math.max(...v), min: m < 0 ? -Infinity : Math.min(...v) };
  }
  // the prices where it goes from a loss to a profit or back
  function evens(legs) {
    const ks = knots(legs), top = ks[ks.length - 1], m = slope(legs), out = [], v = ks.map(x => { const y = payoff(legs, x); return Math.abs(y) < 1e-7 ? 0 : y; });
    for (let i = 1; i < ks.length; i++) if (v[i - 1] * v[i] < 0) out.push(ks[i - 1] + (ks[i] - ks[i - 1]) * v[i - 1] / (v[i - 1] - v[i])); else if (v[i] === 0 && v[i - 1] !== 0) out.push(ks[i]); else if (v[i - 1] === 0 && v[i] !== 0 && i > 1 && v[i - 2] === 0) out.push(ks[i - 1]);
    const y = v[v.length - 1]; if (m && y * m < 0) out.push(top - y / m);
    return out;
  }
  // the chance of ending with a profit
  function chance(legs, { p, t, vol }) {
    const xs = [0, ...evens(legs).filter(x => x > 0), Infinity]; let c = 0;
    for (let i = 1; i < xs.length; i++) { const mid = xs[i] === Infinity ? xs[i - 1] * 2 + 1 : (xs[i - 1] + xs[i]) / 2; if (payoff(legs, mid) > 0) c += M.below(xs[i], p, t, vol) - M.below(xs[i - 1], p, t, vol); }
    return Math.max(0, Math.min(1, c));
  }

  // ── The strikes it starts with ──
  const close = (list, x) => list.reduce((a, k) => a == null || Math.abs(k - x) < Math.abs(a - x) ? k : a, null);
  // prices that can't be right (an old last price next to a new one) show as a strategy that can't lose, or can't win
  const sane = legs => { const b = bounds(legs); return b.max > 0 && b.min < 0; };
  function place(x, chain) {
    const want = steps(x), opts = want.filter(l => l.type !== 'stock'), { p } = chain, has = { call: chain.strikes('call'), put: chain.strikes('put') }, set = { call: new Set(has.call), put: new Set(has.put) };
    const both = has.call.filter(k => set.put.has(k)), one = new Set(opts.map(l => l.type)).size === 1 ? has[opts[0].type] : both, k0 = close(one, p); if (k0 == null) return null;
    const next = x.legs.map(l => l[2] === 'next'), unit = Math.max((chain.move || 0.1) * p / 2, 1e-6), fill = l => ({ ...l, paid: l.type === 'stock' ? p : chain.price(l.type, l.k) });
    const build = at => {
      const legs = []; for (let i = 0; i < want.length; i++) {
        const l = want[i]; if (l.type === 'stock') { legs.push(fill({ ...l, k: null })); continue; }
        const k = next[i] ? (l.type === 'call' ? has.call.find(q => q > legs[i - 1].k) : [...has.put].reverse().find(q => q < legs[i - 1].k)) : at(l);
        if (k == null || !set[l.type].has(k)) return null; legs.push(fill({ ...l, k }));
      }
      return named(legs) === x ? legs : null;   // two strikes that fell on one would make it another strategy
    };
    if (opts.every(l => l.k === 0)) return build(() => k0);
    // equal steps on both sides of today's price, as close as the strikes allow to the size asked for
    const all = [...new Set([...has.call, ...has.put])].sort((a, b) => a - b), near = v => { const k = close(all, v); return k != null && Math.abs(k - v) < 1e-3 ? k : null; };
    const sizes = [...new Set(all.flatMap(k => [1, 2, 3].map(n => +(Math.abs(k - k0) / n).toFixed(4))))].filter(d => d > 0 && d < unit * 2.2).sort((a, b) => Math.abs(a - unit) - Math.abs(b - unit)).slice(0, 60);
    let first = null;
    for (const d of sizes) { const legs = build(l => near(k0 + l.k * d)); if (!legs) continue; if (sane(legs)) return legs; first = first || legs; }
    return first || build(l => close(has[l.type], k0 + l.k * unit)) || build(l => { const list = has[l.type]; return list[list.indexOf(close(list, k0)) + Math.round(l.k)]; });
  }

  // ── Which pays best if the price ends between lo and hi ──
  // Every sensible set of strikes, at what it really costs: bought at the ask, sold at the bid.
  // Returns { id: [{ x, legs, cost, max, min, avg, back, chance, evens }] }; back: avg for each dollar at risk
  function find(chain, lo, hi) {
    const { p } = chain, reach = Math.max(2.4 * (chain.move || 0.1), 0.05) * p, a = Math.min(p - reach, lo - reach * 0.2), b = Math.max(p + reach, hi + reach * 0.2), MOST = 26, out = {};
    const buy = { call: {}, put: {} }, sell = { call: {}, put: {} }, all = new Set();
    ['call', 'put'].forEach(t => chain.strikes(t).forEach(k => { if (k < a || k > b) return; const x = chain.buy(t, k), y = chain.sell(t, k); if (x > 0) buy[t][k] = x; if (y > 0) sell[t][k] = y; if (x > 0 || y > 0) all.add(k); }));
    let ks = [...all].sort((x, y) => x - y);
    if (ks.length > MOST) { const every = (ks.length - 1) / (MOST - 1); ks = [...new Set([...Array.from({ length: MOST }, (_, i) => ks[Math.round(i * every)]), close(ks, p), close(ks, lo), close(ks, hi)])].sort((x, y) => x - y); }
    const xs = Array.from({ length: 9 }, (_, i) => lo + (hi - lo) * i / 8), n = ks.length;
    const add = (id, ...parts) => {
      const legs = []; for (const [side, type, k, m = 1] of parts) { const paid = type === 'stock' ? p : (side > 0 ? buy : sell)[type][k]; if (!(paid > 0)) return; legs.push({ side, n: m, type, k: type === 'stock' ? null : k, paid }); }
      const avg = xs.reduce((s2, x) => s2 + payoff(legs, x), 0) / xs.length; if (!(avg > 0)) return;
      const { max, min } = bounds(legs); if (!(min < -0.04)) return;   // a price that can't be right
      (out[id] = out[id] || []).push({ x: BY[id], legs, cost: cost(legs), max, min, avg, back: min === -Infinity ? null : avg / -min });
    };
    const C = 'call', P = 'put';
    for (let i = 0; i < n; i++) {
      const k = ks[i];
      add('long-call', [1, C, k]); add('long-put', [1, P, k]); add('short-put', [-1, P, k]); add('short-call', [-1, C, k]);
      add('covered-call', [1, 'stock'], [-1, C, k]); add('covered-put', [-1, 'stock'], [-1, P, k]);
      add('long-straddle', [1, P, k], [1, C, k]); add('short-straddle', [-1, P, k], [-1, C, k]); add('strap', [1, P, k], [1, C, k, 2]); add('strip', [1, P, k, 2], [1, C, k]);
      add('synthetic-long', [1, C, k], [-1, P, k]); add('synthetic-short', [1, P, k], [-1, C, k]);
      for (let j = i + 1; j < n; j++) {
        const q = ks[j], mid = ks.find(z => Math.abs(z - (k + q) / 2) < 1e-3);
        add('bull-call-spread', [1, C, k], [-1, C, q]); add('bear-call-spread', [-1, C, k], [1, C, q]); add('bull-put-spread', [1, P, k], [-1, P, q]); add('bear-put-spread', [-1, P, k], [1, P, q]);
        add('long-strangle', [1, P, k], [1, C, q]); add('short-strangle', [-1, P, k], [-1, C, q]);
        if (mid != null) {
          add('long-calls-butterfly', [1, C, k], [-1, C, mid, 2], [1, C, q]); add('long-puts-butterfly', [1, P, k], [-1, P, mid, 2], [1, P, q]);
          add('long-iron-butterfly', [1, P, k], [-1, P, mid], [-1, C, mid], [1, C, q]); add('short-iron-butterfly', [-1, P, k], [1, P, mid], [1, C, mid], [-1, C, q]);
        }
        for (let w = 1; w <= 4; w++) {   // the same distance outside both strikes
          const o = ks[i - w], u = ks[j + w]; if (o == null || u == null || Math.abs((k - o) - (u - q)) > 1e-3) continue;
          add('short-iron-condor', [1, P, o], [-1, P, k], [-1, C, q], [1, C, u]); add('long-iron-condor', [-1, P, o], [1, P, k], [1, C, q], [-1, C, u]);
          add('long-calls-condor', [1, C, o], [-1, C, k], [-1, C, q], [1, C, u]); add('long-puts-condor', [1, P, o], [-1, P, k], [-1, P, q], [1, P, u]);
        }
        if (ks[j + 1] != null) add('jade-lizard', [-1, P, k], [-1, C, q], [1, C, ks[j + 1]]);
        if (i) add('reverse-jade-lizard', [-1, C, q], [-1, P, k], [1, P, ks[i - 1]]);
      }
    }
    return out;
  }
  // The best of each kind, best first. by: both (return times the chance of a profit) | back (return on what you risk) |
  // chance | min (the smallest loss). For the last two a trade must pay at least a tenth of what it risks: risking $300
  // to make $9 nearly always works, and is no idea
  function best(found, chain, { by = 'both', most = Infinity, open = false } = {}) {
    const odds = r => r.chance ?? (r.chance = chance(r.legs, chain)), worth = r => (r.back ?? r.avg / p2) >= 0.1, p2 = chain.p * (chain.move || 0.1) * 2, rows = [];   // no limit to the loss: set against a move twice as big as expected
    const rank = r => by === 'chance' ? odds(r) : by === 'min' ? r.min : by === 'back' ? r.back ?? -1 : r.back == null ? odds(r) / 1e3 - 1 : r.back * odds(r);
    Object.values(found).forEach(list => {
      let top = null; for (const r of list) {
        if (r.min === -Infinity ? !open || most < Infinity : -r.min * 100 > most) continue;
        if ((by === 'chance' || by === 'min') && !worth(r)) continue;
        if (!top || rank(r) > rank(top)) top = r;
      }
      if (top) { odds(top); top.evens = evens(top.legs); rows.push(top); }
    });
    return rows.sort((x, y) => rank(y) - rank(x));
  }

  const API = { GROUPS, LIST, BY, named, place, cost, payoff, bounds, evens, chance, find, best };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else window.KeynStrategies = API;
})();
