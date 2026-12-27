/* The Macro page's numbers: reading packed series, colour steps, writing values (macro.js draws them).
   A series is [freq, first period, [value or null, ...]] (macro_data.py). Time is a month count: year * 12 + month. */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(); else root.MacroMath = make();
})(this, function () {
  const PER = { A: 1, Q: 4, M: 12 };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const span = f => 12 / PER[f];                          // months in one period
  const monthOf = (f, p) => p * span(f);                  // the month a period starts
  const periodAt = (f, month) => Math.floor(month / span(f));
  const last = s => s[1] + s[2].length - 1;
  const period = (s, p) => { const v = s[2][p - s[1]]; return v == null ? null : v; };

  function label(f, p) {
    if (f === 'A') return String(p);
    if (f === 'Q') return `Q${p % 4 + 1} ${Math.floor(p / 4)}`;
    return `${MONTHS[p % 12]} ${Math.floor(p / 12)}`;
  }

  // The newest value known for that month, unless it is more than `stale` years old
  function at(s, month, stale) {
    if (!s) return null;
    let p = Math.min(periodAt(s[0], month), last(s));
    for (; p >= s[1] && monthOf(s[0], p) >= month - stale * 12; p--) {
      const v = period(s, p);
      if (v !== null) return { v, p, f: s[0] };
    }
    return null;
  }

  function yearBefore(s, p) { return p - PER[s[0]] < s[1] ? null : period(s, p - PER[s[0]]); }

  // First and last month of an indicator; it starts once a tenth of its countries have data
  function extent(data) {
    const all = Object.values(data), from = all.map(s => monthOf(s[0], s[1])).sort((a, b) => a - b);
    return { min: from[Math.floor((from.length - 1) * 0.1)], max: Math.max(...all.map(s => monthOf(s[0], last(s)))),
      step: Math.min(...all.map(s => span(s[0]))) };
  }

  const quantile = (sorted, q) => {
    const i = (sorted.length - 1) * q, lo = Math.floor(i);
    return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (i - lo);
  };
  const median = vals => (vals.length ? quantile(vals.slice().sort((a, b) => a - b), 0.5) : null);

  // Largest of 1, 2, 5 × 10^n that is not above x
  function niceStep(x) {
    const m = Math.pow(10, Math.floor(Math.log10(x) + 1e-9));
    return (x / m >= 5 - 1e-9 ? 5 : x / m >= 2 - 1e-9 ? 2 : 1) * m;
  }
  const clean = x => Number(x.toPrecision(12));

  // n steps that hold about as many countries each, rounded to numbers people read easily
  function roundedCuts(sorted, n) {
    const raw = [];
    for (let i = 1; i < n; i++) raw.push(quantile(sorted, i / n));
    const cuts = raw.map((v, i) => {
      const gaps = [raw[i - 1], raw[i + 1]].filter(x => x !== undefined).map(x => Math.abs(x - v)).filter(g => g > 0);
      if (!gaps.length) return v ? clean(Math.round(v / niceStep(Math.abs(v) / 2)) * niceStep(Math.abs(v) / 2)) : 0;
      // never so coarse that the cut itself moves by more than a quarter (GDP: from 5 billion to 400 billion)
      const step = v ? niceStep(Math.min(Math.min(...gaps) / 1.5, Math.abs(v) / 2)) : niceStep(Math.min(...gaps) / 1.5);
      return clean(Math.round(v / step) * step);
    });
    return cuts.filter((c, i) => c > sorted[0] && c <= sorted[sorted.length - 1] && (!i || c > cuts[i - 1]));
  }

  // Where the colours change: {cuts, neg: how many of the classes are below zero}. div: zero is always a cut.
  function scale(values, div) {
    const s = values.slice().sort((a, b) => a - b);
    if (!s.length) return { cuts: [], neg: 0 };
    const neg = s.filter(v => v < 0), pos = s.filter(v => v >= 0);
    if (!div || !neg.length || !pos.length) return { cuts: roundedCuts(s, 6), neg: 0 };
    const share = neg.length / s.length, n = share > 0.66 ? 4 : share > 0.33 ? 3 : share > 0.1 ? 2 : 1;
    const low = roundedCuts(neg, n).filter(c => c < 0), high = roundedCuts(pos, 6 - n).filter(c => c > 0);
    return { cuts: [...low, 0, ...high], neg: low.length + 1 };
  }
  const classOf = (v, cuts) => { let i = 0; while (i < cuts.length && v >= cuts[i]) i++; return i; };

  const group = (x, d) => x.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
  function compact(x) {
    for (const [n, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']]) if (x >= n * 0.9995) return group(x / n, x / n < 9.95 ? 2 : x / n < 99.5 ? 1 : 0) + u;
    return group(x, x < 10 ? 2 : x < 100 ? 1 : 0);
  }
  const SHORT = new Set(['years', 'kWh', 'kg', 't', 'Mt', 'µg/m³', 'm³']);   // short enough to repeat on every row
  // full: units like "per 1,000" too
  function fmt(v, unit, full) {
    if (v == null) return '–';
    const a = Math.abs(v);
    let s;
    if (unit === 'pct') s = (a >= 9999.5 ? compact(a) : a >= 100 ? group(a, 0) : a > 0 && a < 0.095 ? a.toFixed(2) : a.toFixed(1)) + '%';
    else if (unit === 'usd') s = '$' + compact(a);
    else s = compact(a) + (unit && unit !== 'n' && (full || SHORT.has(unit)) ? ' ' + unit : '');
    return (v < 0 && /[1-9]/.test(s) ? '−' : '') + s;
  }
  // A cut under the colour scale: as short as it can be
  function fmtCut(v, unit) {
    const a = Math.abs(v), t = unit === 'pct' ? group(a, 2) + '%' : (unit === 'usd' ? '$' : '') + compact(a);
    return (v < 0 ? '−' : '') + t;
  }
  // Against a year earlier: percentages in points, everything else in percent
  function change(v, before, unit) {
    if (v == null || before == null) return '';
    const d = unit === 'pct' ? v - before : before ? (v / before - 1) * 100 : null;
    if (d == null || (unit !== 'pct' && (before < 0 || v < 0))) return '';
    const a = Math.abs(d), t = a >= 100 ? group(a, 0) : a.toFixed(1);
    return (/[1-9]/.test(t) ? (d < 0 ? '−' : '+') : '') + t + (unit === 'pct' ? '' : '%');
  }

  function ticks(lo, hi, n) {
    if (!(hi > lo)) { const pad = Math.abs(lo) * 0.1 || 1; lo -= pad; hi += pad; }
    const raw = (hi - lo) / n, m = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(k => k * m).find(s => s >= raw - 1e-12), out = [];
    for (let t = Math.floor(lo / step + 1e-9); t * step < hi + step - 1e-9 * step; t++) out.push(clean(t * step));
    return out;
  }

  const UP = ['#cbdefa', '#a3c5f5', '#74a3ea', '#3f78d3', '#2354ab', '#12346e'];   // light to dark; class 6 is the most
  const DOWN = ['#87370b', '#c8651d', '#eba061', '#f7d9bd'];                        // furthest below zero first
  const NONE = '#ebecee';
  const G20 = 'AR AU BR CA CN FR DE IN ID IT JP KR MX RU SA ZA TR GB US'.split(' ');
  function colors({ cuts, neg }) {
    const up = cuts.length + 1 - neg, spread = (r, n) => (n === 1 ? [r[Math.floor(r.length / 2)]] : Array.from({ length: n }, (_, i) => r[Math.round(i * (r.length - 1) / (n - 1))]));
    return [...(neg === 1 ? [DOWN[2]] : neg ? spread(DOWN, neg) : []), ...spread(UP, up)];
  }
  // The colour key, lowest first: every step has its range (a stacked key) and the number it ends at (a key in one bar)
  function legend(cols, cuts, unit) {
    const f = v => fmtCut(v, unit), range = i => (!cuts.length ? 'All' : !i ? 'Under ' + f(cuts[0]) : i < cuts.length ? `${f(cuts[i - 1])} to ${f(cuts[i])}` : f(cuts[i - 1]) + ' or more');
    return `<ol>${cols.map((c, i) => `<li data-k="${i}"><i style="background:${c}"></i><span>${range(i)}</span>${i < cuts.length ? `<b>${f(cuts[i])}</b>` : ''}</li>`).join('')}</ol><p><i style="background:${NONE}"></i>No data</p>`;
  }
  // Text on a colour of the map: whichever of white and ink reads better
  const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ink = hex => { const l = lum(hex); return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0578 ? '#fff' : '#101828'; };
  /* What fits inside a country: '' nothing, 'v' its value, 'nv' its name above the value.
     room: map units to each side of its label point (c.l, for a box 2.2 times as wide as high); px: screen pixels per map unit */
  function fits(room, px, name, value) {
    const needs = (chars, high) => Math.hypot(chars * 3.4, high * 1.1);   // characters 6.8 pixels wide; corners count too
    if (room * px * 1.2 >= needs(Math.max(name.length * 0.9, value.length), 24)) return 'nv';
    return room * px * 1.1 >= needs(value.length, 9) ? 'v' : '';
  }
  // Naming the sources is what lets us show the data (macro_data.credit)
  const credit = src => `Source: ${src.map(([name, link]) => `<a href="${link}" target="_blank" rel="noopener">${name}</a>`).join('; ')}, rounded${src.length > 1 ? ' and combined' : ''} by KEYN.`;

  return { NONE, G20, colors, legend, ink, fits, credit, PER, span, monthOf, periodAt, last, period, label, at, yearBefore, extent, median, scale, classOf, fmt, fmtCut, change, ticks };
});
