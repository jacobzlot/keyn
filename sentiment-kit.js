/**
 * Sentiment readings, shared by the home page's block (home.js) and the Sentiment page (sentiment.js):
 * the five bands of a 0 to 100 score (sentiment_model.py) and the dial that shows one. Styles: .hm-dial-* in css/home.css
 * and css/sentiment.css.
 */
(function () {
  'use strict';
  const BAND_NAMES = ['Strong bearish', 'Bearish', 'Neutral', 'Bullish', 'Strong bullish'];
  const BAND_COLORS = ['#d92d20', '#f0857a', '#b4b8c0', '#5cc480', '#0a9f3c'];
  const BAND_TEXT = ['#d92d20', '#d92d20', '#4b5563', '#0a9f3c', '#0a9f3c'];
  const bandOf = s => (s < 20 ? 0 : s < 40 ? 1 : s < 60 ? 2 : s < 80 ? 3 : 4);

  // Five arc segments drawn as filled annular sectors with rounded (filleted) corners
  function dialSVG() {
    const cx = 120, cy = 112, r = 88, w = 13, fr = 3.5, gap = 0.035, seg = Math.PI / 5;
    const pt = (t, rr) => `${(cx - rr * Math.cos(t)).toFixed(2)} ${(cy - rr * Math.sin(t)).toFixed(2)}`;
    const ro = r + w / 2, ri = r - w / 2;
    let arcs = '';
    BAND_COLORS.forEach((c, i) => {
      const t1 = i * seg + gap, t2 = (i + 1) * seg - gap, ao = fr / ro, ai = fr / ri;
      const d = `M${pt(t1 + ao, ro)} A${ro} ${ro} 0 0 1 ${pt(t2 - ao, ro)} Q${pt(t2, ro)} ${pt(t2, ro - fr)}`
        + ` L${pt(t2, ri + fr)} Q${pt(t2, ri)} ${pt(t2 - ai, ri)} A${ri} ${ri} 0 0 0 ${pt(t1 + ai, ri)}`
        + ` Q${pt(t1, ri)} ${pt(t1, ri + fr)} L${pt(t1, ro - fr)} Q${pt(t1, ro)} ${pt(t1 + ao, ro)} Z`;
      arcs += `<path class="hm-dial-seg" data-z="${i}" d="${d}" fill="${c}"/>`;
    });
    return `<svg class="hm-dial-svg" viewBox="20 12 200 110" aria-hidden="true">${arcs}
      <g class="hm-dial-needle" style="transform:rotate(0deg)"><path d="M${cx - 0.8} ${cy - r + 22} L${cx - 5} ${cy} A5 5 0 0 0 ${cx + 5} ${cy} L${cx + 0.8} ${cy - r + 22} Z"/></g></svg>`;
  }

  window.KEYNMood = { BAND_NAMES, BAND_COLORS, BAND_TEXT, bandOf, dialSVG };
})();
