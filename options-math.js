/* What an option is worth at any share price on any day before it expires (Black-Scholes), for the Options pages.
   Dividends are left out. An option can be used early, so it is never worth less than using it now.
   s: share price, k: strike, t: years left, vol: yearly swing (0.3 = 30%). Checked by tests/test_options_math.py. */
(() => {
  'use strict';
  const RATE = 0.04, LOW = 0.01, HIGH = 8;   // RATE: yearly interest. It moves the result very little
  // the normal curve's area up to x (Abramowitz & Stegun 26.2.17, right to 7 decimals)
  function area(x) {
    const u = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2);
    const q = d * u * (0.31938153 + u * (-0.356563782 + u * (1.781477937 + u * (-1.821255978 + u * 1.330274429))));
    return x > 0 ? 1 - q : q;
  }
  const inside = (type, s, k) => Math.max(0, type === 'put' ? k - s : s - k);
  function value(type, s, k, t, vol) {
    if (!(s > 0) || !(t > 0) || !(vol > 0)) return inside(type, Math.max(0, s), k);
    const w = vol * Math.sqrt(t), a = (Math.log(s / k) + RATE * t) / w + w / 2, b = a - w, pk = k * Math.exp(-RATE * t);
    return Math.max(inside(type, s, k), type === 'put' ? pk * area(-b) - s * area(-a) : s * area(a) - pk * area(b));
  }
  // the swing that explains a price; null when none does (a stale price, or one with nothing on top of using it now)
  function swing(type, s, k, t, price) {
    if (!(price > 0) || !(t > 0) || price <= inside(type, s, k) + 0.005 || price >= value(type, s, k, t, HIGH)) return null;
    let lo = LOW, hi = HIGH; if (value(type, s, k, t, lo) > price) return null;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (value(type, s, k, t, m) > price) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  // how much the option's price follows the share price: 0.4 is 40 cents for every dollar
  function delta(type, s, k, t, vol) {
    if (!(t > 0) || !(vol > 0)) { const on = type === 'put' ? s < k : s > k; return !on ? 0 : type === 'put' ? -1 : 1; }
    const w = vol * Math.sqrt(t), a = area((Math.log(s / k) + RATE * t) / w + w / 2);
    return type === 'put' ? a - 1 : a;
  }
  // the chance that the share price ends below x, going by the swing options are priced for
  const below = (x, s, t, vol) => !(x > 0) ? 0 : x === Infinity ? 1 : !(t > 0) ? (s < x ? 1 : 0) : area((Math.log(x / s) - (RATE - vol * vol / 2) * t) / (vol * Math.sqrt(t)));
  // the share price a call and a put at the same strike agree on. Quotes and the share price are rarely of the same second,
  // and dividends still to come lower it; measured from it, both sides point to the same swing
  const parity = (call, put, k, t) => call - put + k * Math.exp(-RATE * t);
  const M = { value, swing, delta, below, parity };
  if (typeof module !== 'undefined' && module.exports) module.exports = M; else window.KeynOptions = M;
})();
