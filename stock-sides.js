/* The bull over Bulls say and the bear over Bears say.
 * Each is drawn once, by hand, in its own pose: the bull in a lunge with its head tucked and forelegs folded, the bear walking with its head low.
 * The drawing is then bent by a skeleton, so it stays that drawing while it moves.
 *   KeynSides.art(el, 'bull' | 'bear')   draws one into el and starts it when it comes into view
 *   KeynSides.act(el)                    the bull gathers and drives its horns up, the bear stops and strikes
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

  // ── The bull ─────────────────────────────────────────────────────
  const BULL = {
    body: [[120.7,148.2,1], [123.9,138.7,1], [131.3,129.2], [147.2,113.3], [161,104.8], [174.8,99.5], [186.4,93.1], [197,84.6], [209.8,67.7], [222.5,47.5], [231,29.5], [236.3,21], [245.8,16.8], [259.6,15.7], [279.7,18.9], [298.8,23.2], [317.9,33.8], [333.8,45.4], [343.3,56], [348.6,61.3,1], [351.8,58.1], [356,55.5,1], [356,65.6], [357.1,75.1], [360.3,80.4,1], [375.1,77.2], [385.7,79.3], [398.4,82.5], [412.2,80.4,1], [403.7,86.8], [393.1,89.4], [378.3,88.9], [368.8,92.1], [364.5,99.5], [367.7,108], [377.2,113.3], [388.9,115.9], [400.6,115.4,1], [392.1,119.6], [381.5,120.7], [369.8,118.6], [360.3,114.3,1], [357.1,120.7], [349.7,126], [341.2,130.2,1], [338,138.7], [332.7,145.1], [326.4,142.9], [320,136.6], [315.8,132.3], [315.8,120.7], [309.4,116.4], [303,127], [286.1,144], [256.4,146.1], [237.3,142.9], [226.7,153.5], [209.8,159.9], [189.6,162], [184.3,170.5], [174.8,182.2], [163.1,193.8], [150.4,200.2], [137.7,203.4], [128.1,209.7], [127.1,222.4], [126,230.9], [129.2,238.3], [132.9,248.9,1], [122.8,250], [110.1,248.9,1], [108,239.4], [110.1,228.8], [110.1,216.1], [106.9,206.5], [104.8,200.2], [109.1,194.9], [117.5,184.3], [121.8,173.7], [120.7,161]],
    fore: [[254.3,88.9], [273.4,86.8], [288.2,99.5], [298.8,116.4], [306.2,135.5], [307.3,154.6], [309.4,173.7,1], [294.6,181.1], [279.7,188.5], [271.2,189.6], [264.9,190.6], [258,192.8,1], [256.4,184.3], [256.4,175.8], [261.7,171], [267,171.6], [271.2,168.4], [281.8,169.4,1], [279.7,164.1], [275.5,158.8], [262.8,155.1], [247.9,150.4], [238.4,142.9], [235.2,131.3,1], [239.4,110.1]],
    farFore: [[303,116.4], [315.8,123.9], [320,135.5], [325.3,141.9], [325.3,154.6], [322.1,165.2], [321.1,173.7], [316.8,181.1], [309.4,177.9], [300.9,171.6], [303,158.8], [310.5,150.4], [305.2,148.2], [303,131.3]],
    belly: [[184.3,158.8], [209.8,154.6], [228.8,148.2], [241.6,137.6], [256.4,144], [277.6,154.6], [275.5,158.8], [267,164.1], [247.9,169.4], [224.6,170.5], [201.3,171.6], [203.4,175.8], [200.2,180], [192.8,179], [186.4,176.9], [179,176.9], [173.7,173.7]],
    farHind: [[184.3,163.1], [179,180], [171.6,194.9], [164.2,203.4], [164.2,220.3], [163.1,226.7], [167.4,235.2], [170.5,243.6,1], [158.9,245.8], [146.2,243.6,1], [145.1,235.2], [148.3,224.6], [147.2,214], [143,202.3], [155.7,179]],
    tail: [[127.1,137.6], [116.5,139.8], [108,144], [97.4,154.6], [84.7,166.3], [72,173.7], [63.5,174.7], [58.2,168.4], [58.2,161], [61.4,155.7,1], [52.9,162], [47.6,170.5], [47.6,179], [53.9,184.3], [62.4,184.3], [74.1,181.1], [86.8,172.6], [99.5,161], [110.1,149.8], [122.8,148.2]],
    crease: [[[264.9,76.2,1], [281.8,87.8], [294.6,105.8], [303,124.9], [308.3,146.1,1], [300.9,133.4], [290.3,110.1], [278.7,92.1]], [[305.2,93.1,1], [307.3,110.1], [308.3,127,1], [304.1,114.3]], [[320,78.3,1], [317.9,97.4], [316.8,116.4], [309.4,121.7,1], [311.5,105.8], [314.7,91]], [[187.5,147.2,1], [188.6,162], [183.3,171.6], [171.6,186.4], [156.8,198.1,1], [169.5,183.2], [181.1,169.4], [185.4,158.8]], [[235.2,131.3,1], [238.4,142.9], [247.9,150.4], [262.8,155.1], [276.5,159.9,1], [256.4,158.8], [231,156.7], [222.5,154.6,1], [232,146.1]]],
  };
  function bull(c, st, ink, dark) {
    const { t, k } = st, br = sin(t * 1.7), gather = bump(k, 0, .26, .36, .48), drive = bump(k, .38, .52, .62, .92), hook = bump(k, .46, .57, .64, .88);
    const pitch = .9 * br + 8 * gather - 4 * drive, nod = -1.6 * sin(t * 1.7 - .7) + 9 * gather - 17 * hook, go = -9 * gather + 15 * drive, sink = 5 * gather - 3 * drive;
    // Hooves stay planted: the higher a point of the hind legs, the more it moves with the body
    const body = p => blend(p, (q => [q[0] + go, q[1] + sink])(turn(p, [136, 176], pitch)), p[0] < 182 ? 1 - up(p[1], 168, 236) : 1);
    const head = p => { const w = up(p[0], 292, 338); return body(w ? blend(p, turn(p, [312, 84], nod), w) : p); };
    const swing = 2.5 * sin(t * 1.7 + 1) + 9 * gather - 17 * drive, fold = 5 * sin(t * 1.7 + .2) - 15 * gather + 22 * drive;
    const limb = p => body(turn(blend(p, turn(p, [303, 164], fold), up(p[1], 157, 173) * (1 - .8 * up(p[0], 292, 312))), [272, 112], swing * up(p[1], 100, 158)));
    const far = p => body(turn(turn(p, [312, 146], (-fold * .8) * up(p[1], 144, 166)), [300, 128], -swing * .8 - 6 * drive));
    const lift = 12 * gather + 9 * drive, tail = p => { const a = up(118 - p[0], 0, 62); return body([p[0] - a * 3.5 * sin(t * 1.3), p[1] - a * (lift + 3 * sin(t * 2.2 - a * 1.5))]); };
    c.fillStyle = dark; fill(c, BULL.farHind, body); fill(c, BULL.belly, body); fill(c, BULL.farFore, far);
    c.fillStyle = ink; fill(c, BULL.tail, tail); fill(c, BULL.body, head); fill(c, BULL.fore, limb);
    c.fillStyle = dark; BULL.crease.forEach((q, i) => fill(c, q, i === 2 ? head : i === 3 ? body : limb));
  }
  // ── The bear, drawn facing right and mirrored onto the page ──────
  const BEAR = {
    body: [[420,167.4], [414.2,154.3], [406.9,142.7], [404.1,135.4], [406.9,129.7], [405.5,119.5], [396.8,105], [388.1,93.4,1], [389.6,81.8], [388.1,71.7], [380.9,65.8], [373.6,68.8], [366.4,71.7], [356.2,68.8], [346.1,62.2], [330.1,49.9], [314.1,35.4], [299.6,27.4], [285.1,23.8], [272.1,28.2], [254.7,32.5], [217,34], [173.5,35.4], [144.5,38.3], [118.4,48.5], [93.8,65.8], [72,87.6], [60.4,103.6], [56.1,121], [58.9,141.2], [73.4,160.1], [101,171.7], [130,171.7], [150.3,160.1], [157.6,148.5], [170.6,156.5], [188,160.1], [209.8,158.7], [222.8,152.9], [233,142.7], [246,163], [272.1,171.7], [295.3,168.8], [309.8,154.3], [318.5,134], [319.9,119.5,1], [324.3,136.9], [335.9,151.4], [347.5,160.1], [367.8,165.2], [386.6,165.9], [391,171.7], [401.1,178.2], [412.8,176.1]],
    under: [[319.9,116.6,1], [317.1,136.9], [312.7,153.6,1], [330.1,164.4], [350.4,171.7], [369.2,174.6], [386.6,173.2], [393.9,177.5], [402.6,178.9,1], [391,163], [362,157.2], [335.9,145.6]],
    belly: [[233,136.9], [230.1,161.6], [222.8,164.4], [208.3,167.4], [188,171.7], [169.2,173.9], [160.4,178.9], [150.3,180.4], [144.5,165.9], [153.2,142.7], [188,151.4]],
    fore: [[317.1,128.2], [312.7,149.9], [302.6,167.4], [295.3,178.9], [291.7,192], [293.9,212.3], [298.2,228.2], [309.8,236.9], [313.4,245.7], [301.1,248.6], [277.9,248.6], [260.5,244.2], [259.1,234.1], [253.2,213.8], [246,193.4], [234.4,173.2], [231.5,142.7], [240.2,110.8], [277.9,96.3], [306.9,107.9]],
    hind: [[154.7,142.7], [159,161.6], [157.6,177.5], [153.2,197.8], [151.8,215.2], [156.1,232.6], [166.2,235.5], [170.6,241.3], [164.8,248.6], [147.4,251.4], [131.4,250], [121.3,242.8], [114.1,231.2], [103.9,209.4], [90.9,186.2], [72,160.1], [58.9,138.4], [60.4,110.8], [93.8,81.8], [130,90.5], [147.4,116.6]],
    farFore: [[304,154.3], [295.3,177.5], [302.6,197.8], [306.9,213.8], [312.7,223.9], [324.3,229], [327.2,235.5], [322.9,241.3], [311.2,242.8], [295.3,242.8], [286.6,229.7], [277.9,206.5], [263.4,168.8], [282.2,139.8]],
    farHind: [[101,125.3], [56.1,125.3], [61.9,154.3], [64.8,176.1], [57.5,184.8], [47.4,194.9], [45.9,203.6], [50.2,221], [56.1,238.4], [60.4,247.1], [72,251.4], [85.1,248.6], [89.4,242.8], [85.1,236.9], [82.2,229.7], [86.5,219.6], [98.1,210.8], [112.6,203.6], [115.5,168.8]],
    brow: [[407.7,126.8,1], [398.2,129.7], [388.1,129.7,1], [398.2,134], [404.8,142,1]],
    ear: [[389.6,96.3,1], [388.1,93.4], [382.3,95.6,1]],
    F: { a: [275,110.8], b: [267.8,171.7], c: [283.7,231.2], rest: 0.4 },
    B: { a: [106.8,102.1], b: [127.1,168.8], c: [141.6,232.6], rest: 0.13 },
    FF: { a: [280.8,119.5], b: [289.5,177.5], c: [308.4,231.2], rest: 0 },
    FB: { a: [82.2,125.3], b: [67.7,183.3], c: [70.6,235.5], rest: 0.62 },
    stride: 52, lift: 13,
  };
  function foot(phase, m) { const p = ((phase % 1) + 1) % 1, D = .64, s = BEAR.stride * m; if (p < D) return [s * (.5 - p / D), 0, 0]; const k = (p - D) / (1 - D), e = k * k * (3 - 2 * k); return [s * (e - .5), BEAR.lift * m * sin(PI * k), sin(PI * k) * m]; }
  // Bends one drawn leg so its foot lands at f: each part of the drawing follows its own bone, blended at the joints
  function leg(L, step, go, body, raise) {
    const f = foot(L.rest + step, go), a = body(L.a), end = [L.c[0] + f[0] - foot(L.rest, 1)[0] * go + 3 * f[2], L.c[1] - f[1] - 3 * f[2]], c = raise ? blend(end, raise.to, raise.k) : end, m = hypot(L.b[0] - L.a[0], L.b[1] - L.a[1]), n = hypot(L.c[0] - L.b[0], L.c[1] - L.b[1]), side = (L.b[0] - L.a[0]) * (L.c[1] - L.a[1]) > (L.b[1] - L.a[1]) * (L.c[0] - L.a[0]) ? 1 : -1, b = joint(a, c, m, n, side);
    const bone = (p, A, B, a1, b1) => { const r = atan2(b1[1] - a1[1], b1[0] - a1[0]) - atan2(B[1] - A[1], B[0] - A[0]), q = turn(p, A, r * 180 / PI); return [q[0] - A[0] + a1[0], q[1] - A[1] + a1[1]]; }, paw = raise ? mix(f[2] * 13, raise.turn, raise.k) : f[2] * 13;
    return p => { const u = bone(p, L.a, L.b, a, b), l = bone(p, L.b, L.c, b, c), q = turn([p[0] - L.c[0] + c[0], p[1] - L.c[1] + c[1]], c, paw); return blend(blend(u, l, up(p[1], L.b[1] - 26, L.b[1] + 22)), q, up(p[1], L.c[1] - 20, L.c[1] + 2)); };
  }
  function bearPose(st) { const k = st.k; return { go: 1 - bump(k, 0, .16, .8, 1), back: bump(k, .1, .32, .42, .54), hit: bump(k, .44, .55, .66, .9), land: bump(k, .52, .58, .6, .78) }; }
  function bear(c, st, ink, dark) {
    const { t, step } = st, v = bearPose(st), s = step * 2 * PI, br = sin(t * 1.4);
    const go = -9 * v.back + 11 * v.hit, pitch = .7 * sin(s * 2 + 1) * v.go - 5.5 * v.back + 2.2 * v.land, hipY = 1.6 * sin(s * 2 + .5) * v.go + 3 * v.back, chestY = 2 * sin(s * 2 + 2.3) * v.go + .8 * br + 4 * v.land;
    const nod = (2.6 * sin(s * 2 + .9) + 1.5 * sin(s)) * v.go + 1.2 * br - 11 * v.back + 7 * v.hit;
    const body = p => { const q = turn(p, [118, 120], pitch); return [q[0] + go, q[1] + mix(hipY, chestY, up(p[0], 120, 280))]; }, head = p => { const w = up(p[0], 300, 356); return body(w ? blend(p, turn(p, [306, 76], nod), w) : p); };
    const B = BEAR, S = body(B.F.a), high = clamp(v.back * 1.15);
    const nearF = leg(B.F, step, v.go, body, { k: max(high, up(st.k, .1, .3) * (1 - up(st.k, .5, .585))), to: [S[0] + mix(50, 58, 1 - v.back), S[1] + mix(84, 100, 1 - v.back)], turn: -16 * v.back });
    const nearB = leg(B.B, step, v.go, body), farF = leg(B.FF, step, v.go, body), farB = leg(B.FB, step, v.go, body);
    c.fillStyle = dark; fill(c, B.farHind, farB); fill(c, B.farFore, farF); fill(c, B.under, head); fill(c, B.belly, body);
    c.fillStyle = ink; fill(c, B.body, head); fill(c, B.hind, nearB); fill(c, B.fore, nearF);
    c.fillStyle = dark; fill(c, B.brow, head); fill(c, B.ear, head);
  }

  const all = new WeakMap(), MOVE = { bull: 2.6, bear: 3 }, REST = 3.4, PACE = .62;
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
      cv.style.opacity = seen; c.save(); c.translate((who === 'bull' ? -26 : 26) * (1 - seen), 0); if (who === 'bear') { c.translate(W, 0); c.scale(-1, 1); } else c.translate(12, 0);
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
