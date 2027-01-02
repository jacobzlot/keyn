/* The bull over Bulls say and the bear over Bears say.
 * Each is our own drawing, made once by hand in its own pose: a fighting bull pawing the ground with its head down, a grizzly walking with its head up.
 * The drawing is then bent by a skeleton, so it stays that drawing while it moves.
 *   KeynSides.art(el, 'bull' | 'bear')   draws one into el and starts it when it comes into view
 *   KeynSides.act(el)                    the bull paws and throws its horns up, the bear stops and roars
 * It stands still for people who ask for less motion, and while it is off the screen. */
(function () {
  'use strict';
  const W = 460, H = 262, GROUND = 250, still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { sin, cos, PI, min, max, hypot, atan2 } = Math, clamp = x => max(0, min(1, x)), mix = (a, b, k) => a + (b - a) * k;
  const up = (x, a, b) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); }, bump = (x, a, b, c, d) => up(x, a, b) - up(x, c, d);
  const turn = (p, o, deg) => { const a = deg * PI / 180, c = cos(a), s = sin(a), x = p[0] - o[0], y = p[1] - o[1]; return [o[0] + x * c - y * s, o[1] + x * s + y * c]; };
  const blend = (p, q, k) => [mix(p[0], q[0], k), mix(p[1], q[1], k)];

  // A closed outline. A point with a third value is a corner, the rest are rounded through.
  function fill(c, q, f) {
    const P = q.map(p => [...f(p), p[2]]), n = P.length, tan = i => { if (P[i][2]) return [0, 0]; const a = P[(i + n - 1) % n], b = P[(i + 1) % n]; return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6]; };
    c.beginPath(); c.moveTo(P[0][0], P[0][1]); for (let i = 0; i < n; i++) { const j = (i + 1) % n, s = tan(i), e = tan(j); c.bezierCurveTo(P[i][0] + s[0], P[i][1] + s[1], P[j][0] - e[0], P[j][1] - e[1], P[j][0], P[j][1]); } c.fill();
  }
  // Where the joint between two bones goes when both ends are known. side: 1 bends forward, -1 backward
  function joint(a, b, m, n, side) { const dx = b[0] - a[0], dy = b[1] - a[1], L = hypot(dx, dy) || 1, d = min(L, m + n - .3), u = (d * d + m * m - n * n) / (2 * d), v = Math.sqrt(max(0, m * m - u * u)) * side; return [a[0] + dx / L * u + dy / L * v, a[1] + dy / L * u - dx / L * v]; }

  // Bends one drawn leg so its foot lands at c: each part of the drawing follows its own bone, blended at the joints
  function leg(L, c, paw, body) {
    const a = body(L.a), m = hypot(L.b[0] - L.a[0], L.b[1] - L.a[1]), n = hypot(L.c[0] - L.b[0], L.c[1] - L.b[1]), side = (L.b[0] - L.a[0]) * (L.c[1] - L.a[1]) > (L.b[1] - L.a[1]) * (L.c[0] - L.a[0]) ? 1 : -1, b = joint(a, c, m, n, side);
    const bone = (p, A, B, a1, b1) => { const r = atan2(b1[1] - a1[1], b1[0] - a1[0]) - atan2(B[1] - A[1], B[0] - A[0]), q = turn(p, A, r * 180 / PI); return [q[0] - A[0] + a1[0], q[1] - A[1] + a1[1]]; };
    return p => { const u = bone(p, L.a, L.b, a, b), l = bone(p, L.b, L.c, b, c), q = turn([p[0] - L.c[0] + c[0], p[1] - L.c[1] + c[1]], c, paw); return blend(blend(u, l, up(p[1], L.b[1] - L.soft, L.b[1] + L.soft)), q, up(p[1], L.c[1] - 16, L.c[1] + 2)); };
  }

  // ── The bull: a fighting bull side on, head down, pawing the ground ──
  const BULL = {
    body: [[66, 92], [78, 79], [98, 72], [126, 76], [154, 82], [182, 79], [208, 68], [232, 51], [256, 39], [282, 38], [306, 49], [322, 64], [334, 78], [345, 92], [352, 108], [357, 126], [361, 141], [367, 151], [368, 163], [361, 173], [348, 177], [336, 173], [327, 163], [317, 155], [307, 151], [303, 164], [297, 180], [282, 192], [262, 196], [236, 192], [206, 185], [178, 176], [156, 167], [142, 168], [132, 182], [118, 195], [108, 206], [104, 220], [104, 231], [108, 239], [114, 250, 1], [88, 250, 1], [90, 240], [88, 230], [87, 217], [84, 206], [76, 196], [78, 185], [72, 170], [62, 152], [55, 130], [56, 108]],
    fore: [[274, 92], [294, 112], [303, 140], [305, 166], [309, 184], [309, 197], [302, 208], [292, 218], [286, 227], [285, 235], [280, 247, 1], [262, 237, 1], [266, 226], [271, 215], [277, 204], [273, 196], [260, 186], [246, 172], [238, 150], [242, 118], [256, 98]],
    farFore: [[270, 150], [308, 140], [311, 168], [310, 188], [311, 200], [307, 211], [306, 226], [308, 237], [314, 249, 1], [289, 249, 1], [291, 237], [289, 226], [289, 211], [286, 198], [282, 184]],
    farHind: [[120, 140], [176, 150], [170, 172], [158, 188], [151, 202], [149, 218], [150, 230], [154, 238], [159, 248, 1], [137, 248, 1], [139, 238], [136, 229], [135, 216], [132, 204], [126, 195], [128, 182], [118, 164]],
    tail: [[80, 80], [68, 76], [54, 79], [43, 90], [37, 106], [34, 122], [28, 134], [25, 148], [29, 166, 1], [37, 154], [41, 140], [41, 124], [44, 109], [50, 97], [58, 89], [68, 90], [76, 96]],
    horn: [[330, 92], [332, 79], [346, 79], [362, 75], [376, 64], [385, 45, 1], [388, 63], [381, 80], [367, 92], [351, 98], [337, 100]], farHorn: [[340, 82], [354, 70], [364, 56], [368, 36, 1], [374, 54], [371, 72], [358, 86], [346, 92]],
    ear: [[327, 98], [317, 94], [305, 97], [294, 107, 1], [306, 113], [319, 111], [328, 105]], hoof: [[89, 242, 1], [109, 241, 1], [114, 250, 1], [88, 250, 1]], forehoof: [[265, 230, 1], [285, 236, 1], [280, 247, 1], [262, 237, 1]], eye: [[335, 111, 1], [343, 112], [350, 119, 1], [342, 119]], nose: [[357, 156], [363, 154], [364, 161], [359, 163]], jaw: [[307, 151, 1], [311, 136], [321, 120, 1], [318, 138], [322, 159, 1], [314, 154]],
    crease: [[[258, 88, 1], [241, 112], [235, 146], [246, 176], [262, 194, 1], [251, 174], [243, 146], [247, 114]], [[142, 112, 1], [152, 134], [149, 158], [134, 180, 1], [143, 158], [144, 135]]],
    belly: [[158, 167], [180, 171], [208, 178], [238, 184], [270, 184], [262, 196], [236, 192], [206, 185], [190, 180], [180, 188], [170, 184], [164, 173]],
    leg: { a: [270, 138], b: [294, 195], c: [273, 231], soft: 15 },
  };
  // The pawing hoof: up under the chest, forward, down, then dragged back. [x, y, tilt]
  const PAW = [[264, 222, 6], [284, 215, -18], [303, 229, -48], [295, 238, -40], [262, 239, -8], [246, 229, 20], [264, 222, 6]];
  function pawing(u) { const n = PAW.length - 1, x = clamp(u) * n, i = min(n - 1, x | 0), f = x - i, k = f * f * (3 - 2 * f); return [0, 1, 2].map(j => mix(PAW[i][j], PAW[i + 1][j], k)); }
  function bull(c, st, ink, dark) {
    const { t, k } = st, B = BULL, br = sin(t * 1.9), low = bump(k, 0, .2, .42, .54), toss = bump(k, .44, .58, .64, .9), cyc = (t % 3.2) / 3.2, u = k < 1 ? clamp(k / .42) : clamp((cyc - .35) / .5), drag = bump(u, .42, .52, .66, .78);
    const pitch = .35 * br + 2.5 * low - 3.5 * toss + .8 * drag, nod = 1.6 * sin(t * 1.9 - .8) + 8 * low - 19 * toss + 2.5 * drag, go = -7 * low + 9 * toss - 2 * drag, sink = 4 * low - 2 * toss;
    // Hooves stay planted: the higher a point, the more it moves with the body
    const body = p => blend(p, (q => [q[0] + go, q[1] + sink - .9 * br * up(p[0], 120, 240)])(turn(p, [110, 150], pitch)), 1 - up(p[1], 176, 238));
    const full = p => { const q = turn(p, [110, 150], pitch); return [q[0] + go, q[1] + sink - .9 * br]; }, head = p => { const w = up(p[0] + (p[1] - 60) * .12, 268, 330); return w ? blend(body(p), full(turn(p, [290, 96], nod)), w) : body(p); }, skull = p => full(turn(p, [290, 96], nod));
    const tail = p => { const a = up(82 - p[0], 0, 50), b = up(p[1], 96, 160); return body([p[0] + a * (5 * sin(t * 1.6) + b * 9 * sin(t * 1.6 - 1)) - 10 * a * toss, p[1] - a * (2 * sin(t * 1.6 + 1) + 16 * toss * (1 - .3 * b) + 5 * low)]); };
    const h = pawing(u), near = leg(B.leg, [h[0] + go * .5, h[1]], h[2], full);
    c.fillStyle = dark; fill(c, B.farHind, body); fill(c, B.farFore, body); fill(c, B.farHorn, skull);
    c.fillStyle = ink; fill(c, B.tail, tail); fill(c, B.body, head); c.fillStyle = dark; fill(c, B.belly, body); c.fillStyle = ink; fill(c, B.fore, near); fill(c, B.horn, skull); c.fillStyle = dark; fill(c, B.hoof, body); fill(c, B.forehoof, near);
    c.fillStyle = dark; B.crease.forEach(q => fill(c, q, body)); [B.ear, B.eye, B.nose, B.jaw].forEach(q => fill(c, q, skull));
  }

  // ── The bear: a grizzly walking with its head up, drawn facing right and mirrored onto the page ──
  const BEAR = {
    body: [[50, 108], [62, 88], [82, 74], [110, 67], [144, 67], [174, 69], [200, 65], [222, 54], [244, 42], [264, 39], [286, 43], [306, 52], [320, 57], [330, 57], [332, 46], [342, 40], [353, 44], [359, 58], [367, 62], [378, 71], [385, 81], [395, 86], [406, 90], [414, 97], [414, 107], [407, 113], [392, 116], [376, 120], [364, 138], [357, 153, 1], [352, 152], [345, 168, 1], [339, 166], [331, 180], [318, 192], [304, 197], [284, 198], [256, 195], [226, 199], [196, 197], [168, 191], [146, 184], [110, 186], [74, 168], [55, 144], [46, 132], [44, 119]],
    jaw: [[354, 104], [372, 110], [390, 112], [403, 112], [408, 118], [401, 126], [386, 131], [372, 138], [360, 148], [344, 130]], mouth: [[364, 110], [382, 110], [400, 108], [407, 113], [399, 121], [380, 126], [364, 126]], hinge: [358, 118],
    fore: [[276, 80], [306, 94], [322, 126], [324, 160], [318, 186], [311, 206], [310, 222], [317, 231], [327, 237], [331, 245], [325, 250], [286, 250], [278, 244], [278, 228], [274, 210], [266, 190], [254, 168], [246, 138], [254, 102]], claws: [[[323, 238], [334, 240], [343, 248, 1], [330, 247]], [[317, 241], [327, 243], [335, 248, 1], [323, 249]], [[309, 243], [318, 245], [326, 248, 1], [314, 250]]],
    hind: [[66, 90], [106, 82], [144, 96], [165, 128], [167, 162], [158, 186], [149, 206], [146, 222], [154, 231], [165, 237], [169, 245], [163, 250], [114, 250], [106, 244], [107, 228], [102, 212], [88, 194], [68, 174], [54, 148], [51, 116]],
    eye: [[365, 77, 1], [374, 79], [382, 86, 1], [376, 89], [370, 85]], ear: [[339, 58], [339, 50], [345, 46], [351, 51], [349, 60]], nose: [[405, 90], [412, 94], [415, 102], [411, 106], [406, 101], [403, 94]], lip: [[408, 112, 1], [394, 115], [380, 117], [366, 126, 1], [380, 120], [395, 118]],
    belly: [[146, 176], [170, 184], [198, 190], [228, 192], [256, 188], [284, 186], [308, 190], [306, 198], [284, 198], [256, 195], [226, 199], [196, 197], [168, 191], [146, 186]], crease: [[[264, 88, 1], [246, 110], [241, 140], [250, 170], [266, 200, 1], [258, 170], [249, 140], [252, 112]], [[150, 102, 1], [168, 130], [170, 162], [157, 194, 1], [164, 162], [161, 132]], [[346, 118, 1], [343, 140], [328, 162, 1], [336, 140]]],
    F: { a: [286, 118], b: [284, 184], c: [298, 232], soft: 24 }, B: { a: [102, 122], b: [132, 184], c: [128, 232], soft: 24 }, base: { nf: 305, ff: 316, nb: 116, fb: 110 }, stride: 64, lift: 14,
  };
  function foot(base, phase, m) { const p = ((phase % 1) + 1) % 1, D = .64, s = BEAR.stride * (.45 + .55 * m); if (p < D) return [base + s * (.5 - p / D), 232 - 4 * up(p, .4, D), 10 * up(p, .4, D)]; const k = (p - D) / (1 - D), e = k * k * (3 - 2 * k), l = sin(PI * k) * m; return [base + s * (e - .5), 232 - 4 * (1 - up(k, 0, .7)) - BEAR.lift * l, 10 * (1 - up(k, 0, .7)) + 12 * l]; }
  function bearPose(st) { const k = st.k; return { go: 1 - bump(k, 0, .14, .84, 1), low: bump(k, .06, .2, .26, .38), roar: bump(k, .28, .42, .7, .86) }; }
  function bear(c, st, ink, dark) {
    const { t, step, k } = st, B = BEAR, v = bearPose(st), s = step * 2 * PI, br = sin(t * 1.5), shake = v.roar * sin(k * 60);
    const go = -5 * v.low + 7 * v.roar, pitch = .8 * sin(s * 2 + 1) * v.go - 2.6 * v.roar + 1.4 * v.low, hipY = 1.7 * sin(s * 2 + .5) * v.go + 2 * v.roar, chestY = 2.2 * sin(s * 2 + 2.3) * v.go + .7 * br + 3 * v.low;
    const nod = (2.8 * sin(s * 2 + .9) + 1.4 * sin(s)) * v.go + br + 10 * v.low - 9 * v.roar + 1.1 * shake, open = 25 * v.roar + 1.5 * shake;
    const body = p => { const q = turn(p, [110, 130], pitch); return [q[0] + go, q[1] + mix(hipY, chestY, up(p[0], 120, 280))]; }, head = p => { const w = up(p[0], 292, 346); return body(w ? blend(p, turn(p, [306, 84], nod), w) : p); }, jaw = p => head(blend(p, turn(p, B.hinge, open), up(p[0], 350, 372)));
    const at = (L, base, o) => { const f = foot(base, step + o, v.go); return leg(L, f, f[2], body); }, nf = at(B.F, B.base.nf, .4), ff = at(B.F, B.base.ff, .9), nb = at(B.B, B.base.nb, .15), fb = at(B.B, B.base.fb, .65);
    c.fillStyle = dark; fill(c, B.hind, fb); fill(c, B.fore, ff); B.claws.forEach(q => fill(c, q, ff)); if (open > .5) fill(c, B.mouth, p => blend(head(p), jaw(p), up(p[1], 108, 120)));
    c.fillStyle = ink; fill(c, B.jaw, jaw); fill(c, B.body, head); c.fillStyle = dark; fill(c, B.belly, body); B.claws.forEach(q => fill(c, q, nf)); c.fillStyle = ink; fill(c, B.hind, nb); fill(c, B.fore, nf);
    c.fillStyle = dark; B.crease.forEach((q, i) => fill(c, q, i > 1 ? head : body)); [B.eye, B.ear, B.nose].forEach(q => fill(c, q, head)); if (open < 2) fill(c, B.lip, head);
  }

  const all = new WeakMap(), MOVE = { bull: 2.8, bear: 3.2 }, REST = 3.4, PACE = .62;
  function art(el, who) {
    if (all.has(el)) return;
    const cv = document.createElement('canvas'), c = cv.getContext('2d'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', who === 'bull' ? 'A charging bull' : 'A walking bear'); el.replaceChildren(cv);
    const st = { t: 0, step: 0, last: 0, on: false, k: 1, next: who === 'bull' ? 2.2 : 4 }; let w = 0, h = 0, ink = '', dark = '';
    function size() {
      if (!el.clientWidth || el.clientWidth === w) return; w = el.clientWidth; h = Math.round(w * H / W); const d = min(3, window.devicePixelRatio || 1), rgb = getComputedStyle(el).color.match(/[\d.]+/g).slice(0, 3);
      cv.width = w * d; cv.height = h * d; cv.style.height = h + 'px'; c.setTransform(d * w / W, 0, 0, d * w / W, 0, 0); ink = `rgb(${rgb})`; dark = `rgb(${rgb.map(v => Math.round(v * .7))})`; paint();
    }
    function paint() {
      if (!w) return; c.clearRect(0, 0, W, H); const seen = still ? 1 : up(st.t, 0, .7);
      const mid = who === 'bull' ? 190 : W - 240, wide = who === 'bull' ? 175 : 205, g = c.createRadialGradient(0, 0, 0, 0, 0, wide); g.addColorStop(0, `rgba(16,24,40,.24)`); g.addColorStop(.55, `rgba(16,24,40,.13)`); g.addColorStop(1, 'rgba(16,24,40,0)');
      c.save(); c.translate(mid, GROUND + 1); c.scale(1, .05); c.fillStyle = g; c.fillRect(-wide, -wide, wide * 2, wide * 2); c.restore();
      cv.style.opacity = seen; c.save(); c.translate((who === 'bull' ? -26 : 26) * (1 - seen), 0); if (who === 'bear') { c.translate(W, 0); c.scale(-1, 1); } else { c.translate(24, GROUND * .05); c.scale(.95, .95); }
      (who === 'bull' ? bull : bear)(c, st, ink, dark); c.restore();
    }
    function tick(now) {
      if (!st.on) return;
      const dt = min(.04, (now - (st.last || now)) / 1000); st.last = now; st.t += dt;
      if (st.k < 1) { st.k = min(1, st.k + dt / MOVE[who]); if (st.k === 1) st.next = st.t + REST; } else if (st.t > st.next) st.k = 0;
      if (who === 'bear') st.step += dt * PACE * bearPose(st).go; paint(); requestAnimationFrame(tick);
    }
    all.set(el, st); if ('ResizeObserver' in window) new ResizeObserver(size).observe(el); size();
    if (still) return;
    const go = on => { if (on && !st.on) { st.on = true; st.last = 0; requestAnimationFrame(tick); } else if (!on) st.on = false; };
    if ('IntersectionObserver' in window) new IntersectionObserver(es => go(es[es.length - 1].isIntersecting), { threshold: .2 }).observe(el); else go(true);
  }
  function act(el) { const st = all.get(el); if (st && st.k >= 1 && st.t > 1) st.k = 0; }
  window.KeynSides = { art, act };
})();
