/* What an option is worth at any share price on any day before it expires (Black-Scholes), for the profit calculator
   in stock-options.js. Dividends are left out. An option can be used early, so it is never worth less than using it now.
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
  // the share price at which the option is worth what was paid for it; null when no price does
  function even(type, k, t, vol, paid) {
    let lo = 0, hi = k * 20 + paid * 2; const up = type === 'call', f = s => value(type, s, k, t, vol) - paid;
    if (!(paid > 0) || (up ? f(hi) < 0 : f(lo) < 0)) return null;
    for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if ((f(m) > 0) === up) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  const M = { value, swing, even };
  if (typeof module !== 'undefined' && module.exports) module.exports = M; else window.KeynOptions = M;
})();
