/* Technical studies, worked out in the browser from candles alone, so any length can be chosen.
   Same formulas as tech_analysis.py (tests/test_tech_math.py compares the two). Every function takes arrays,
   oldest first, and returns arrays of the same length holding null until there are enough candles. */
(() => {
  'use strict';
  const fin = v => v != null && isFinite(v);
  const zip = (f, ...xs) => xs[0].map((_, i) => xs.every(x => fin(x[i])) ? f(...xs.map(x => x[i])) : null);

  function ewm(x, alpha, minp) {
    const out = new Array(x.length).fill(null); let s = null, n = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i]; if (!fin(v)) continue; s = s == null ? v : s + alpha * (v - s); if (++n >= minp) out[i] = s; }
    return out;
  }
  const ema = (x, n) => ewm(x, 2 / (n + 1), n), wilder = (x, n) => ewm(x, 1 / n, n);
  function rolling(x, n, fn) {
    const out = new Array(x.length).fill(null);
    for (let i = n - 1; i < x.length; i++) { const w = x.slice(i - n + 1, i + 1); if (w.every(fin)) out[i] = fn(w); }
    return out;
  }
  const mean = w => w.reduce((a, b) => a + b, 0) / w.length;
  const sma = (x, n) => rolling(x, n, mean);
  const high = (x, n) => rolling(x, n, w => Math.max(...w)), low = (x, n) => rolling(x, n, w => Math.min(...w));
  const dev = (x, n) => rolling(x, n, w => { const m = mean(w); return Math.sqrt(mean(w.map(v => (v - m) ** 2))); });
  const typical = s => s.c.map((c, i) => (s.h[i] + s.l[i] + c) / 3);
  const ma = (x, n, type) => type === 'EMA' ? ema(x, n) : sma(x, n);

  function rsi(c, n = 14) {
    const d = c.map((v, i) => i ? v - c[i - 1] : null);
    return zip((a, b) => b === 0 ? 100 : 100 - 100 / (1 + a / b), wilder(d.map(v => v == null ? null : Math.max(v, 0)), n), wilder(d.map(v => v == null ? null : Math.max(-v, 0)), n));
  }
  const trueRange = s => s.c.map((_, i) => i ? Math.max(s.h[i] - s.l[i], Math.abs(s.h[i] - s.c[i - 1]), Math.abs(s.l[i] - s.c[i - 1])) : s.h[0] - s.l[0]);
  const atr = (s, n = 14) => wilder(trueRange(s), n);
  function macd(c, a = 12, b = 26, sig = 9) {
    const line = zip((x, y) => x - y, ema(c, a), ema(c, b)), signal = ema(line, sig);
    return { line, signal, hist: zip((x, y) => x - y, line, signal) };
  }
  function bands(c, n = 20, k = 2) { const m = sma(c, n), d = dev(c, n); return { mid: m, up: zip((x, y) => x + k * y, m, d), lo: zip((x, y) => x - k * y, m, d) }; }
  function keltner(s, n = 20, k = 2) { const m = ema(s.c, n), a = atr(s, n); return { mid: m, up: zip((x, y) => x + k * y, m, a), lo: zip((x, y) => x - k * y, m, a) }; }
  function donchian(s, n = 20) { const up = high(s.h, n), lo = low(s.l, n); return { up, lo, mid: zip((a, b) => (a + b) / 2, up, lo) }; }
  function stochastic(s, n = 14, m = 3) {
    const raw = zip((c, a, b) => a === b ? null : 100 * (c - b) / (a - b), s.c, high(s.h, n), low(s.l, n)), k = sma(raw, m);
    return { k, d: sma(k, m) };
  }
  function adx(s, n = 14) {
    const p = [null], m = [null];
    for (let i = 1; i < s.c.length; i++) { const up = s.h[i] - s.h[i - 1], dn = s.l[i - 1] - s.l[i]; p.push(up > dn && up > 0 ? up : 0); m.push(dn > up && dn > 0 ? dn : 0); }
    const tr = atr(s, n), di = x => zip((a, t) => t ? 100 * a / t : null, wilder(x, n), tr), pdi = di(p), mdi = di(m);
    return { adx: wilder(zip((a, b) => a + b ? 100 * Math.abs(a - b) / (a + b) : null, pdi, mdi), n), pdi, mdi };
  }
  function cci(s, n = 20) {
    const tp = typical(s), m = sma(tp, n), d = rolling(tp, n, w => { const a = mean(w); return mean(w.map(v => Math.abs(v - a))); });
    return zip((x, a, b) => b ? (x - a) / (0.015 * b) : null, tp, m, d);
  }
  const willr = (s, n = 14) => zip((c, a, b) => a === b ? null : -100 * (a - c) / (a - b), s.c, high(s.h, n), low(s.l, n));
  function mfi(s, n = 14) {
    const tp = typical(s), f = tp.map((v, i) => i ? { up: v > tp[i - 1] ? v * s.v[i] : 0, dn: v < tp[i - 1] ? v * s.v[i] : 0 } : null);
    return tp.map((_, i) => { if (i < n) return null; let a = 0, b = 0; for (let k = i - n + 1; k <= i; k++) { a += f[k].up; b += f[k].dn; } return a + b ? 100 * a / (a + b) : null; });
  }
  function cmf(s, n = 20) {
    const f = s.c.map((c, i) => s.h[i] === s.l[i] ? 0 : ((c - s.l[i]) - (s.h[i] - c)) / (s.h[i] - s.l[i]) * s.v[i]);
    return f.map((_, i) => { if (i < n - 1) return null; let a = 0, b = 0; for (let k = i - n + 1; k <= i; k++) { a += f[k]; b += s.v[k]; } return b ? a / b : null; });
  }
  function obv(s) { let run = 0; return s.c.map((c, i) => { if (i) run += c > s.c[i - 1] ? s.v[i] : c < s.c[i - 1] ? -s.v[i] : 0; return run; }); }
  // Conversion, base, and the cloud drawn `base` candles ahead: a and b run that much longer than the candles
  function ichimoku(s, x = 9, y = 26, z = 52) {
    const mid = n => zip((a, b) => (a + b) / 2, high(s.h, n), low(s.l, n)), conv = mid(x), base = mid(y), pad = new Array(y).fill(null);
    return { conv, base, a: pad.concat(zip((p, q) => (p + q) / 2, conv, base)), b: pad.concat(mid(z)), lag: s.c.slice(y).concat(pad) };
  }
  function supertrend(s, n = 10, k = 3) {
    const a = atr(s, n), v = [], up = []; let hi = null, lo = null, bull = true;
    s.c.forEach((c, i) => {
      if (!fin(a[i])) { v.push(null); up.push(null); return; }
      const m = (s.h[i] + s.l[i]) / 2, p = s.c[i - 1]; let u = m + k * a[i], d = m - k * a[i];
      if (hi != null) { if (!(u < hi || p > hi)) u = hi; if (!(d > lo || p < lo)) d = lo; bull = bull ? c >= d : c > u; }
      hi = u; lo = d; v.push(bull ? d : u); up.push(bull);
    });
    return { v, up };
  }
  function psar(s, step = 0.02, max = 0.2) {
    const n = s.c.length, v = new Array(n).fill(null), up = new Array(n).fill(null); if (n < 3) return { v, up };
    let bull = s.c[1] >= s.c[0], af = step, ep = bull ? s.h[0] : s.l[0], sar = bull ? s.l[0] : s.h[0];
    for (let i = 1; i < n; i++) {
      sar += af * (ep - sar);
      if (bull) sar = Math.min(sar, s.l[i - 1], s.l[Math.max(0, i - 2)]); else sar = Math.max(sar, s.h[i - 1], s.h[Math.max(0, i - 2)]);
      if (bull ? s.l[i] < sar : s.h[i] > sar) { bull = !bull; sar = ep; ep = bull ? s.h[i] : s.l[i]; af = step; }
      else if (bull ? s.h[i] > ep : s.l[i] < ep) { ep = bull ? s.h[i] : s.l[i]; af = Math.min(max, af + step); }
      v[i] = sar; up[i] = bull;
    }
    return { v, up };
  }
  // Average price paid since candle i0, weighted by volume
  function vwapFrom(s, i0) {
    let pv = 0, vv = 0;
    return s.c.map((c, i) => { if (i < i0) return null; pv += (s.h[i] + s.l[i] + c) / 3 * s.v[i]; vv += s.v[i]; return vv ? pv / vv : null; });
  }
  // Shares traded at each price between candles a and b: rows from the lowest price up, the busiest row, and the
  // rows around it that hold 70% of the trading (the value area)
  function profile(s, a, b, rows = 28) {
    let lo = Infinity, hi = -Infinity; for (let i = a; i <= b; i++) { lo = Math.min(lo, s.l[i]); hi = Math.max(hi, s.h[i]); }
    if (!(hi > lo)) return null;
    const st = (hi - lo) / rows, up = new Array(rows).fill(0), dn = new Array(rows).fill(0), row = p => Math.max(0, Math.min(rows - 1, Math.floor((p - lo) / st)));
    for (let i = a; i <= b; i++) { const p = row(s.l[i]), q = row(s.h[i]), side = s.c[i] >= s.o[i] ? up : dn; for (let k = p; k <= q; k++) side[k] += s.v[i] / (q - p + 1); }
    const tot = up.map((v, k) => v + dn[k]), sum = tot.reduce((x, y) => x + y, 0), poc = tot.indexOf(Math.max(...tot)); if (!sum) return null;
    let x = poc, y = poc, got = tot[poc];
    while (got < sum * 0.7) { const d = x > 0 ? tot[x - 1] : -1, u = y < rows - 1 ? tot[y + 1] : -1; if (u >= d) got += tot[++y]; else got += tot[--x]; }
    return { lo, st, up, dn, tot, poc, from: x, to: y };
  }
  function heikin(s) {
    const o = [], c = s.c.map((v, i) => (s.o[i] + s.h[i] + s.l[i] + v) / 4);
    c.forEach((_, i) => o.push(i ? (o[i - 1] + c[i - 1]) / 2 : (s.o[0] + s.c[0]) / 2));
    return { ...s, o, c, h: s.h.map((v, i) => Math.max(v, o[i], c[i])), l: s.l.map((v, i) => Math.min(v, o[i], c[i])) };
  }
  // ── The newest candle and a live quote { price, open, dayHigh, dayLow, volume } ──
  // span: what a candle covers: 'day', 'long' (a week or a month) or 'part' (minutes or hours). next: the quote belongs to a
  // candle after the last one. Changes s in place and says whether anything moved. A day's own high, low and volume only
  // say something about candles of a day or longer; for shorter ones the price itself is all there is to go on.
  function live(s, q, span, next) {
    const p = q.price, L = s.c.length - 1; if (!fin(p) || p <= 0 || L < 0) return false;
    const day = span !== 'part', hi = Math.max(p, day && fin(q.dayHigh) ? q.dayHigh : p), lo = Math.min(p, day && q.dayLow > 0 ? q.dayLow : p), vol = fin(q.volume) && q.volume > 0 ? q.volume : 0;
    if (next) { const o = q.open > 0 ? q.open : p; s.o.push(o); s.h.push(Math.max(hi, o)); s.l.push(Math.min(lo, o)); s.c.push(p); s.v.push(vol); return true; }
    const was = [s.h[L], s.l[L], s.c[L], s.v[L]];
    s.c[L] = p; s.h[L] = fin(s.h[L]) ? Math.max(s.h[L], hi) : hi; s.l[L] = fin(s.l[L]) ? Math.min(s.l[L], lo) : lo; if (span === 'day') s.v[L] = Math.max(s.v[L] || 0, vol);
    return was.some((v, k) => v !== [s.h[L], s.l[L], s.c[L], s.v[L]][k]);
  }
  // Where a quote made on day `on` (YYYY-MM-DD, the exchange's own) falls next to a candle dated `last`:
  // 0 inside it, 1 in the one after, null when it is older or so much newer that candles are missing in between
  function placeDay(last, on, iv) {
    const t = d => Date.parse(d + 'T00:00:00Z') / 864e5, a = t(last), b = t(on); if (!fin(a) || !fin(b)) return null;
    const key = iv === '1mo' ? x => { const d = new Date(x * 864e5); return d.getUTCFullYear() * 12 + d.getUTCMonth(); } : iv === '1wk' ? x => Math.floor((x + 3) / 7) : x => x, d = key(b) - key(a);
    return d === 0 ? 0 : d > 0 && (iv === '1d' ? d <= 5 : d === 1) ? 1 : null;
  }
  // ── Two charts side by side ──
  // Where the last value at or under v stands in a rising list, -1 when all are over it
  function upTo(a, v) { let lo = -1, hi = a.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= v) lo = m; else hi = m - 1; } return lo; }
  // The candle that belongs to a spot on another chart. T, D: each candle's time and day in ms. step: days in a candle, 0 under
  // a day. q: { t, day, step } of the other chart. A longer candle there starts at the first one here that falls in it; otherwise
  // it is the candle the moment falls in. null when it lies outside these candles
  function twin(T, D, step, q) {
    const n = T.length; if (!n) return null; const A = step || q.step ? D : T, v = step || q.step ? q.day : q.t, i = upTo(A, v);
    if (q.step > step) { const k = i >= 0 && A[i] === v ? upTo(A, v - 1) + 1 : i + 1; return k < n && (i >= 0 || A[0] - v < q.step * 864e5) ? k : null; }
    return i < 0 || i === n - 1 && v - A[i] > Math.max(step * 1.1 * 864e5, step ? 0 : 6 * 36e5) ? null : i;
  }
  // Another stock's closes on these candles: for each one the last close known by then
  const align = (keys, theirs, c) => { let k = -1; return keys.map(v => { while (k + 1 < theirs.length && theirs[k + 1] <= v) k++; return k < 0 || !fin(c[k]) ? null : c[k]; }); };
  const M = { live, placeDay, upTo, twin, align, fin, zip, ema, wilder, sma, ma, dev, rsi, atr, macd, bands, keltner, donchian, stochastic, adx, cci, willr, mfi, cmf, obv, ichimoku, supertrend, psar, vwapFrom, profile, heikin };
  if (typeof module !== 'undefined' && module.exports) module.exports = M; else window.KeynMath = M;
})();
