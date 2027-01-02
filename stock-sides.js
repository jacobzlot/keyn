/* The bull over Bulls say and the bear over Bears say, built from the same bars as the site's charts.
 * Each animal is drawn small and out of sight every frame, limbs and all, and every column of it becomes bars on the page, so it really moves.
 *   KeynSides.art(el, 'bull' | 'bear')   draws one into el and starts it when it comes into view
 *   KeynSides.act(el)                    the bull paws the ground and throws its head up, the bear rears and swipes down
 * It stands still for people who ask for less motion, and while it is off the screen. */
(function () {
  'use strict';
  const W = 360, H = 244, GROUND = 238, DROP = 34, still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const P = d => new Path2D(d), ease = x => x * x * (3 - 2 * x), up = (x, a, b) => ease(Math.max(0, Math.min(1, (x - a) / (b - a)))), rad = Math.PI / 180;
  const BULL = {
    body: P('M58 88C62 66 88 62 116 68C146 74 166 62 186 42C206 26 238 28 258 46C276 62 284 88 276 112C268 136 250 152 226 152C198 150 170 138 142 132C116 130 98 140 80 132C60 122 54 106 58 88Z'),
    head: P('M238 44C256 46 272 52 284 62C298 74 310 92 320 108C330 118 332 134 322 141C312 148 298 146 290 138C276 136 262 130 252 118C238 102 232 70 238 44Z'),
    horn: P('M272 64C280 50 296 58 310 50C322 42 326 28 324 8C338 26 340 50 326 64C314 76 292 78 276 76Z'), far: P('M262 54C274 52 286 44 290 30C292 20 290 12 287 4C302 16 306 38 298 52C290 64 276 68 264 64Z'),
    hind: P('M56 92C50 116 60 130 66 142C58 152 54 160 58 174L60 204L79 204L76 176C79 162 92 154 97 142C114 130 120 112 112 92Z'),
    fore: P('M206 112C210 138 217 148 218 164L215 204L235 204L237 166C244 150 262 138 264 112Z'),
  };
  const BEAR = {
    body: P('M44 112C42 78 72 54 112 52C146 50 166 58 192 48C218 36 246 44 260 62C274 84 270 116 252 130C226 146 178 148 140 146C108 152 70 152 54 138C46 130 44 122 44 112Z'),
    head: P('M238 58C256 44 280 44 294 58C300 66 312 70 322 76C332 82 334 100 324 106C312 112 300 118 284 117C260 116 240 104 236 88Z'), ear: P('M262 54C258 40 270 32 280 38C288 44 286 54 280 58Z'),
    hind: P('M46 112C44 138 54 156 54 172L50 204L88 204C90 198 86 192 82 190L84 174C92 160 104 148 106 124Z'),
    fore: P('M210 108C212 136 216 154 216 174L212 204L250 204C252 198 248 192 243 190L244 172C250 154 262 138 262 108Z'),
  };
  function part(c, p, x = 0, turn = 0, at = [0, 0], y = 0) { c.save(); c.translate(x + at[0], y + at[1]); c.rotate(turn * rad); c.translate(-at[0], -at[1]); c.fill(p); c.restore(); }
  // k: how far through the big move, 0 to 1. t: seconds, for breathing and the tail
  function bull(c, t, k) {
    const low = up(k, 0, .22) - up(k, .48, .62), toss = up(k, .5, .64) - up(k, .74, 1), paw = k > .12 && k < .5 ? Math.sin((k - .12) / .38 * Math.PI * 4) : 0, go = up(k, .46, .62) - up(k, .74, 1);
    const br = Math.sin(t * 1.9), neck = 1.6 * br + 13 * low - 19 * toss;
    c.translate(12 * go - 5 * low, 0);
    part(c, BULL.hind, 30, -5 * go, [90, 100]); part(c, BULL.fore, -30, 5 * go, [236, 100]);
    c.save(); c.translate(80, 130); c.rotate((3.5 * low - 4 * toss) * rad); c.translate(-80, -130 + .9 * br); c.fill(BULL.body);
    c.save(); c.translate(250, 84); c.rotate(neck * rad); c.translate(-250, -84); c.fill(BULL.head); c.fill(BULL.horn); c.fill(BULL.far); c.restore();
    const s = 11 * Math.sin(t * 2.1) + 24 * go; c.lineWidth = 6.5; c.lineCap = 'round'; c.beginPath(); c.moveTo(62, 78); c.bezierCurveTo(44, 72 - s * .5, 32, 88 - s, 26 - s * .3, 122 - s * 1.5); c.stroke(); c.beginPath(); c.ellipse(25 - s * .35, 128 - s * 1.6, 6, 12, .3, 0, 7); c.fill();
    c.restore();
    part(c, BULL.hind, 0, 3 * go, [84, 100]); part(c, BULL.fore, 0, paw > 0 ? -30 * paw : 9 * paw, [236, 108], paw > 0 ? -7 * paw : 0);
  }
  function bear(c, t, k) {
    const rear = up(k, .04, .34) - up(k, .52, .68), lift = up(k, .08, .36) - up(k, .48, .6), br = Math.sin(t * 1.5), sway = Math.sin(t * .8);
    part(c, BEAR.hind, 30, 0);
    c.save(); c.translate(76, 168); c.rotate(-21 * rear * rad); c.translate(-76, -168 + 1.1 * br);
    part(c, BEAR.fore, -32, -26 * lift, [234, 112]); c.fill(BEAR.body);
    c.save(); c.translate(246, 80); c.rotate((2.6 * sway - 9 * rear + 9 * (up(k, .5, .62) - up(k, .7, 1))) * rad); c.translate(-246, -80); c.fill(BEAR.head); c.fill(BEAR.ear); c.restore();
    part(c, BEAR.fore, 0, -88 * lift, [236, 112]); c.restore();
    part(c, BEAR.hind, 0, 0);
  }
  const all = new WeakMap(), EVERY = 6.5, LONG = { bull: 2.6, bear: 2.6 };

  function art(el, who) {
    if (all.has(el)) return;
    const cv = document.createElement('canvas'), small = document.createElement('canvas'), c = cv.getContext('2d'), s = small.getContext('2d', { willReadFrequently: true });
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', who === 'bull' ? 'A bull made of chart bars' : 'A bear made of chart bars'); el.replaceChildren(cv);
    const st = { t: 0, last: 0, on: false, k: 1, next: 2.4 }; let w = 0, h = 0, cols = 0, step = 0, ink = '';
    function size() {
      w = el.clientWidth; if (!w) return; h = Math.round(w * H / W); const d = Math.min(3, window.devicePixelRatio || 1);
      step = 5; cols = Math.floor(w / step); cv.width = w * d; cv.height = h * d; cv.style.height = h + 'px'; c.setTransform(d, 0, 0, d, 0, 0);
      small.width = cols; small.height = H * 1.5; ink = getComputedStyle(el).color; draw();
    }
    function draw() {
      if (!w) return;
      const sw = small.width, sh = small.height, px = h / sh, bar = step - 2;
      s.setTransform(1, 0, 0, 1, 0, 0); s.clearRect(0, 0, sw, sh); s.setTransform(sw / W, 0, 0, sh / H, 0, 0); s.fillStyle = s.strokeStyle = '#000';
      if (who === 'bear') { s.translate(W, 0); s.scale(-1, 1); }
      s.translate(0, DROP); s.save(); (who === 'bull' ? bull : bear)(s, st.t, st.k); s.restore();
      const a = s.getImageData(0, 0, sw, sh).data, foot = GROUND / H * h;
      c.clearRect(0, 0, w, h); const g = c.createLinearGradient(0, h * .15, 0, foot); g.addColorStop(0, ink); g.addColorStop(.45, ink); g.addColorStop(1, ink.replace('rgb(', 'rgba(').replace(')', ', .42)')); c.fillStyle = g; c.beginPath();
      for (let x = 0; x < sw; x++) {
        // Bars rise out of the ground one after another the first time it is seen, from the tail to the head
        const far = (who === 'bull' ? x : sw - 1 - x) / sw, grow = still ? 1 : up(st.t, far * .9, far * .9 + .6); let from = -1;
        for (let y = 0; y <= sh; y++) {
          const on = y < sh && a[(y * sw + x) * 4 + 3] > 118;
          if (on && from < 0) from = y; else if (!on && from >= 0) { const y1 = foot - (foot - from * px) * grow, y2 = foot - (foot - y * px) * grow; if (y2 - y1 > bar) c.roundRect(x * step + 1, y1, bar, y2 - y1, Math.min(bar / 2, (y2 - y1) / 2)); from = -1; }
        }
      }
      c.fill();
    }
    function tick(now) {
      if (!st.on) return;
      const dt = Math.min(.04, (now - (st.last || now)) / 1000); st.last = now; st.t += dt;
      if (st.k < 1) st.k = Math.min(1, st.k + dt / LONG[who]); else if (st.t > st.next) { st.k = 0; st.next = st.t + EVERY; }
      draw(); requestAnimationFrame(tick);
    }
    all.set(el, st); if ('ResizeObserver' in window) new ResizeObserver(size).observe(el); else size();
    if (who === 'bear') st.next += EVERY / 2;
    if (still) return;
    const go = on => { if (on && !st.on) { st.on = true; st.last = 0; requestAnimationFrame(tick); } else if (!on) st.on = false; };
    if ('IntersectionObserver' in window) new IntersectionObserver(es => go(es[es.length - 1].isIntersecting), { threshold: .2 }).observe(el); else go(true);
  }
  function act(el) { const st = all.get(el); if (st && st.k >= 1 && st.t > 1.6) { st.k = 0; st.next = st.t + EVERY; } }
  window.KeynSides = { art, act };
})();
