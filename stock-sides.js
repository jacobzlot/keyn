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
    // Around a joint the drawing turns by a little less or more, rather than being averaged, so it never pinches
    const tilt = (A, B, a1, b1) => { const g = (atan2(b1[1] - a1[1], b1[0] - a1[0]) - atan2(B[1] - A[1], B[0] - A[0])) * 180 / PI; return g > 180 ? g - 360 : g < -180 ? g + 360 : g; }, A1 = tilt(L.a, L.b, a, b), A2 = tilt(L.b, L.c, b, c), spin = (p, from, to, g) => turn([p[0] - from[0] + to[0], p[1] - from[1] + to[1]], to, g), half = (L.b[1] + L.soft + L.c[1] - 22) / 2;
    const skin = p => {
      const top = up(p[1], L.a[1] - L.melt, L.a[1] + L.melt); if (!top) return body(p);
      return blend(body(p), p[1] < half ? spin(p, L.b, b, mix(A1, A2, up(p[1], L.b[1] - L.soft, L.b[1] + L.soft))) : spin(p, L.c, c, mix(A2, paw, up(p[1], L.c[1] - 22, L.c[1] + 4))), top);
    };
    skin.line = p => blend(body(p), spin(p, L.b, b, A1), up(p[1], L.a[1] - L.melt, L.a[1] + L.melt)); return skin;
  }

  // The face: ears over the head, then the nose, the mouth and a small dark eye with a glint in it
  function face(c, B, f, ink, dark, deep, pale) {
    const put = (style, q) => { if (q) { c.fillStyle = style; fill(c, q, f); } };
    put(dark, B.earsh); put(B.hinge ? ink : pale(.14), B.ear); put(dark, B.earin); if (!B.hinge) put(dark, B.jaw); put(dark, B.pad); put(dark, B.lid); put(deep, B.eye); put(B.nostril ? dark : deep, B.nose); put(deep, B.nostril); if (!B.hinge) put(deep, B.mouth);
    const e = B.eye.reduce((a, p) => [a[0] + p[0] / B.eye.length, a[1] + p[1] / B.eye.length], [0, 0]), g = f([e[0] + .9, e[1] - 1.1]); c.fillStyle = 'rgba(255,255,255,.85)'; c.beginPath(); c.arc(g[0], g[1], .8, 0, 7); c.fill();
  }

  // ── The bull: a fighting bull side on, head down, pawing the ground ──
  const BULL = {
    pad: [[372.6, 149.3], [376.1, 155.4], [377.0, 161.5], [375.7, 167.3], [370.0, 172.0], [362.8, 174.2], [360.2, 170.1], [362.9, 164.8], [366.1, 159.3], [368.4, 154.1]],
    mouth: [[357.5, 174.2, 1], [354.3, 170.2], [350.8, 165.2], [345.1, 158.8, 1], [349.6, 165.7], [352.9, 170.8]],
    lid: [[335.0, 109.3, 1], [339.9, 108.0], [345.6, 108.4], [348.9, 111.9, 1], [344.9, 110.6], [341.2, 110.1], [338.2, 110.5]],
    earsh: [[329.8, 93.1], [323.5, 98.8], [313.0, 105.0], [297.0, 113.3, 1], [306.2, 115.1], [318.1, 112.6], [327.6, 106.8], [332.0, 98.7]],
    earin: [[325.2, 94.9], [317.9, 95.6], [309.2, 100.6], [300.2, 110.5, 1], [309.7, 107.3], [319.7, 102.9], [325.5, 98.5]],
    body: [[66, 92], [78, 79], [98, 72], [126, 76], [154, 82], [182, 79], [208, 68], [232, 51], [256, 39], [282, 38], [306, 49], [322, 64], [332.3, 71.8], [343.5, 76.0], [350.7, 85.0], [355.0, 97.3], [358.1, 111.0], [362.2, 124.4], [367.3, 137.4], [371.4, 146.5], [375.2, 153.6], [377.2, 160.3], [375.9, 166.7], [369.9, 171.7], [362.2, 174.1], [356.9, 174.1], [352.6, 176.8], [344.8, 176.1], [337.8, 170.2], [332.3, 161.7], [326.4, 153.3], [320, 156], [315, 168], [308, 180], [297, 189], [282, 192], [262, 196], [236, 192], [206, 185], [178, 176], [156, 167], [142, 168], [132, 182], [118, 195], [108, 206], [104, 220], [104, 231], [108, 239], [114, 250, 1], [88, 250, 1], [90, 240], [88, 230], [87, 217], [84, 206], [76, 196], [78, 185], [72, 170], [62, 152], [55, 130], [56, 108]],
    fore: [[274, 92], [294, 112], [303, 140], [305, 166], [309, 184], [309, 197], [302, 208], [292, 218], [286, 227], [285, 235], [280, 247, 1], [262, 237, 1], [266, 226], [271, 215], [277, 204], [273, 196], [260, 186], [246, 172], [238, 150], [242, 118], [256, 98]],
    farFore: [[270, 150], [308, 140], [311, 168], [310, 188], [311, 200], [307, 211], [306, 226], [308, 237], [314, 249, 1], [289, 249, 1], [291, 237], [289, 226], [289, 211], [286, 198], [282, 184]],
    farHind: [[120, 140], [176, 150], [170, 172], [158, 188], [151, 202], [149, 218], [150, 230], [154, 238], [159, 248, 1], [137, 248, 1], [139, 238], [136, 229], [135, 216], [132, 204], [126, 195], [128, 182], [118, 164]],
    tail: [[80, 80], [68, 76], [54, 79], [43, 90], [37, 106], [34, 122], [28, 134], [25, 148], [29, 166, 1], [37, 154], [41, 140], [41, 124], [44, 109], [50, 97], [58, 89], [68, 90], [76, 96]],
    horn: [[326, 91], [326, 82], [332, 76], [341, 74], [355, 72], [370, 63], [381, 44, 1], [384, 61], [377, 78], [363, 90], [347, 96], [334, 97]], farHorn: [[337, 76], [350, 67], [360, 54], [364, 34, 1], [370, 51], [367, 68], [354, 81], [342, 86]],
    ear: [[327.8, 90.7], [320.4, 88.2], [311.1, 91.8], [302.7, 100.4], [297.0, 113.3, 1], [307.2, 112.0], [318.4, 107.7], [326.8, 101.8], [330.5, 95.0]], hoof: [[89, 242, 1], [109, 241, 1], [114, 250, 1], [88, 250, 1]], forehoof: [[265, 230, 1], [285, 236, 1], [280, 247, 1], [262, 237, 1]], eye: [[341.2, 110.1], [343.9, 110.1], [345.6, 111.9], [345.7, 114.3], [343.8, 115.5], [341.5, 114.6], [340.4, 112.2]], nose: [[369.8, 156.2], [373.4, 158.0], [374.0, 162.1], [371.6, 165.2], [368.3, 164.8], [370.5, 162.4], [370.1, 159.9]], jaw: [[309.3, 120.3, 1], [308.4, 134.5], [315.9, 145.6], [326.4, 153.3, 1], [319.2, 144.3], [313.0, 133.8]],
    crease: [[[258, 88, 1], [241, 112], [235, 146], [246, 176], [262, 194, 1], [251, 174], [243, 146], [247, 114]], [[142, 112, 1], [152, 134], [149, 158], [134, 180, 1], [143, 158], [144, 135]]],
    belly: [[158, 167], [180, 171], [208, 178], [238, 184], [270, 184], [262, 196], [236, 192], [206, 185], [190, 180], [180, 188], [170, 184], [164, 173]],
    leg: { a: [270, 138], b: [294, 195], c: [273, 231], soft: 15, melt: 40 },
  };
  // The pawing hoof: up under the chest, forward, down, then dragged back. [x, y, tilt]
  const PAW = [[264, 222, 6], [284, 215, -18], [303, 229, -48], [295, 238, -40], [262, 239, -8], [246, 229, 20], [264, 222, 6]];
  function pawing(u) { const n = PAW.length - 1, x = clamp(u) * n, i = min(n - 1, x | 0), f = x - i, k = f * f * (3 - 2 * f); return [0, 1, 2].map(j => mix(PAW[i][j], PAW[i + 1][j], k)); }
  function bull(c, st, ink, dark, deep, pale) {
    const { t, k } = st, B = BULL, br = sin(t * 1.9), low = bump(k, 0, .2, .42, .54), toss = bump(k, .44, .58, .64, .9), cyc = (t % 3.2) / 3.2, u = k < 1 ? clamp(k / .42) : clamp((cyc - .35) / .5), drag = bump(u, .42, .52, .66, .78);
    const pitch = .35 * br + 2.5 * low - 3.5 * toss + .8 * drag, nod = 1.6 * sin(t * 1.9 - .8) + 8 * low - 19 * toss + 2.5 * drag, go = -7 * low + 9 * toss - 2 * drag, sink = 4 * low - 2 * toss;
    // Hooves stay planted: the higher a point, the more it moves with the body
    const body = p => blend(p, (q => [q[0] + go, q[1] + sink - .9 * br * up(p[0], 120, 240)])(turn(p, [110, 150], pitch)), 1 - up(p[1], 176, 238));
    const full = p => { const q = turn(p, [110, 150], pitch); return [q[0] + go, q[1] + sink - .9 * br]; }, head = p => { const w = up(p[0] + (p[1] - 60) * .12, 268, 330); return w ? blend(body(p), full(turn(p, [290, 96], nod)), w) : body(p); }, skull = p => full(turn(p, [290, 96], nod));
    const tail = p => { const a = up(82 - p[0], 0, 50), b = up(p[1], 96, 160); return body([p[0] + a * (5 * sin(t * 1.6) + b * 9 * sin(t * 1.6 - 1)) - 10 * a * toss, p[1] - a * (2 * sin(t * 1.6 + 1) + 16 * toss * (1 - .3 * b) + 5 * low)]); };
    const h = pawing(u), near = leg(B.leg, [h[0] + go * .5, h[1]], h[2], full);
    c.fillStyle = dark; fill(c, B.farHind, body); fill(c, B.farFore, body); fill(c, B.farHorn, skull);
    c.fillStyle = ink; fill(c, B.tail, tail); fill(c, B.body, head); c.fillStyle = dark; fill(c, B.belly, body); c.fillStyle = ink; fill(c, B.fore, near); c.fillStyle = pale(.42); fill(c, B.horn, skull); c.fillStyle = dark; fill(c, B.hoof, body); fill(c, B.forehoof, near);
    c.fillStyle = dark; B.crease.forEach((q, i) => fill(c, q, i ? body : near.line)); face(c, B, skull, ink, dark, deep, pale); // ears over the head, then eye, nose and mouth
  }

  // ── The bear: a grizzly walking with its head up, drawn facing right and mirrored onto the page ──
  const BEAR = {
    nostril: [[412, 94.5, 1], [413, 92], [416, 92.5], [416.5, 95.5], [414.5, 97.5], [414.5, 95]],
    lid: [[368, 79.5, 1], [371, 76.8], [376, 76], [381, 78.5, 1], [376.5, 77.7], [372.5, 78.3]],
    farEar: [[348, 60], [349, 50], [355, 45], [361, 49], [362, 60]],
    earin: [[334, 62], [332, 54], [335, 48], [340, 46.5], [344, 51], [344, 59], [340, 64]],
    body: [[50, 108], [62, 88], [82, 74], [110, 67], [144, 67], [174, 69], [200, 65], [222, 54], [244, 42], [264, 39], [286, 43], [306, 52], [320, 56], [334, 56], [350, 55], [362, 59], [371, 66], [378, 74], [385, 79.5], [393, 82], [402, 83.5], [409, 85], [415, 88], [418, 93], [417, 98], [413, 101.5], [411.5, 105.5], [408, 109.5], [400, 110], [390, 112], [378, 116], [372, 128], [362, 140], [356, 150], [353, 158, 1], [348, 157], [341, 170, 1], [336, 169], [331, 180], [318, 192], [304, 197], [284, 198], [256, 195], [226, 199], [196, 197], [168, 191], [146, 183], [122, 172], [98, 156], [70, 139], [50, 129], [44, 119]],
    jaw: [[352, 98], [372, 106], [388, 109], [402, 109.5], [405.5, 111.5], [404, 116.5], [398, 120.5], [388, 123], [377, 127], [367, 135], [358, 146], [344, 126]], mouth: [[370, 110], [384, 108], [400, 106], [407, 109], [401, 113], [386, 117], [374, 118]], hinge: [360, 112],
    fore: [[276, 80], [306, 94], [322, 126], [324, 160], [318, 186], [311, 206], [310, 222], [317, 231], [327, 237], [331, 245], [325, 250], [286, 250], [278, 244], [278, 228], [274, 210], [266, 190], [254, 168], [246, 138], [254, 102]], claws: [[[323, 238], [334, 240], [343, 248, 1], [330, 247]], [[317, 241], [327, 243], [335, 248, 1], [323, 249]], [[309, 243], [318, 245], [326, 248, 1], [314, 250]]],
    hind: [[66, 90], [106, 82], [144, 96], [165, 128], [167, 162], [158, 186], [149, 206], [146, 222], [154, 231], [165, 237], [169, 245], [163, 250], [114, 250], [106, 244], [107, 228], [102, 212], [88, 194], [68, 174], [54, 148], [51, 116]],
    eye: [[372.2, 79.4], [373.8, 77.6], [376, 77.6], [377.6, 79.4], [376.4, 81.4], [373.9, 81.5]], ear: [[328, 66], [326, 54], [330, 45], [338, 41], [346, 45], [349, 54], [347, 66]], nose: [[407.5, 84.7], [411, 85.5], [415.5, 88], [418.3, 93], [417, 98.3], [412.5, 101.5], [409.5, 99], [409, 94], [407, 89]], lip: [[409, 108.5, 1], [400, 109.8], [390, 110.6], [381, 111.5], [372, 112.5, 1], [381, 113], [390, 112.2], [400, 111.3]],
    belly: [[120, 170, 1], [146, 177], [170, 184], [198, 190], [228, 192], [256, 189], [284, 190], [312, 193, 1], [284, 198], [256, 195], [226, 199], [196, 197], [168, 191], [146, 183]], crease: [[[264, 88, 1], [246, 110], [241, 140], [250, 170], [266, 200, 1], [258, 170], [249, 140], [252, 112]], [[150, 102, 1], [168, 130], [170, 162], [157, 194, 1], [164, 162], [161, 132]]],
    // Shoulder, elbow, wrist and toes; hip, knee, heel and toes
    F: { a: [282, 96], b: [268, 166], c: [298, 232], toe: [322, 249], at: 302, soft: 26, melt: 60, roll: 30, fold: 8 }, B: { a: [100, 112], b: [142, 174], c: [122, 230], toe: [156, 249], at: 132, soft: 26, melt: 60, roll: 34, fold: 6 }, lift: 11,
  };
  // One step. A foot is on the ground for D of it, moving back exactly as fast as the ground does, rolls off its toes, then swings forward.
  // Bears walk hind foot first, the front foot on the same side a quarter of a step later, then the other side.
  const D = .64, STEP = 100;
  function foot(L, phase, m) {
    const p = ((phase % 1) + 1) % 1; let x, y = 0, turned;
    if (p < D) { x = STEP * (.5 - p / D); turned = L.roll * up(p, D * .58, D * 1.12); }
    else { const k = (p - D) / (1 - D), e = -STEP * (1 - D) / D, k2 = k * k, k3 = k2 * k; x = STEP * ((-2 * k3 + 3 * k2) - .5) + e * (2 * k3 - 3 * k2 + k); y = BEAR.lift * sin(PI * k) ** 1.3; turned = mix(L.roll * .87 + L.fold * bump(k, 0, .3, .3, .8), -7, up(k, .25, .85)) * (k > .85 ? (1 - k) / .15 : 1); }
    const T = [L.at + x, L.toe[1] - y * m], c = turn([T[0] + L.c[0] - L.toe[0], T[1] + L.c[1] - L.toe[1]], T, turned * m); return [c[0], c[1], turned * m];
  }
  function bearPose(st) { const k = st.k; return { go: 1 - bump(k, 0, .14, .84, 1), low: bump(k, .06, .2, .26, .38), roar: bump(k, .28, .42, .7, .86) }; }
  function bear(c, st, ink, dark, deep, pale) {
    const { t, step, k } = st, B = BEAR, v = bearPose(st), wave = at => cos(4 * PI * (step - at)) * v.go, br = sin(t * 1.5), shake = v.roar * sin(k * 60);
    // The body rides highest over a straight leg: shoulders and hips rise in turn, and the head swings just behind the shoulders
    const go = -5 * v.low + 7 * v.roar, pitch = -2.6 * v.roar + 1.4 * v.low, hipY = -2.2 * wave(.32) + 2 * v.roar, chestY = -2.4 * wave(.04) + .7 * br + 3 * v.low;
    const nod = 2.4 * wave(.15) + br + 10 * v.low - 9 * v.roar + 1.1 * shake, open = 25 * v.roar + 1.5 * shake, blade = 3 * cos(2 * PI * (step - .54)) * v.go;
    const body = p => { const q = turn(p, [110, 130], pitch); return [q[0] + go, q[1] + mix(hipY, chestY, up(p[0], 120, 280)) - blade * bump(p[0], 205, 255, 275, 320) * (1 - up(p[1], 50, 120))]; }, head = p => { const w = up(p[0], 292, 346); return body(w ? blend(p, turn(p, [306, 84], nod), w) : p); }, jaw = p => head(blend(p, turn(p, B.hinge, open), up(p[0], 350, 372)));
    const at = (L, o, far) => { const f = foot(L, step + o, v.go); f[0] += far; return leg(L, f, f[2], far ? p => { const q = body(p); return [q[0] + far, q[1]]; } : body); }, nb = at(B.B, 0, 0), nf = at(B.F, .78, 0), fb = at(B.B, .5, 5), ff = at(B.F, .28, 7), claw = f => p => { const q = f(p); return [q[0], min(q[1], 250)]; };
    c.fillStyle = dark; fill(c, B.hind, fb); fill(c, B.fore, ff); fill(c, B.farEar, head); B.claws.forEach(q => fill(c, q, claw(ff))); if (open > .5) fill(c, B.mouth, p => blend(head(p), jaw(p), up(p[1], 108, 120)));
    c.fillStyle = '#fff'; fill(c, [[403, 112.5, 1], [398.5, 105, 1], [396, 112.5, 1]], jaw); c.fillStyle = ink; fill(c, B.jaw, jaw); fill(c, B.body, head); c.fillStyle = dark; fill(c, B.belly, body); B.claws.forEach(q => fill(c, q, claw(nf))); c.fillStyle = ink; fill(c, B.hind, nb); fill(c, B.fore, nf);
    c.fillStyle = dark; B.crease.forEach((q, i) => fill(c, q, (i ? nb : nf).line)); face(c, B, head, ink, dark, deep, pale); c.fillStyle = deep; if (open < 2) fill(c, B.lip, head); else { c.fillStyle = '#fff'; fill(c, [[405, 108.6, 1], [401.5, 109.2, 1], [402, 115.5, 1]], head); }
  }

  // ── Just the heads, as plain shapes, leaning in from the top right corner of their card ──
  const LOOK = 'full', HW = 150, HH = 132;
  const BUST = {
    bull: [[190, -20, 1], [230, 14], [258, 28], [284, 39], [306, 50], [322, 64], [332.3, 71.8], [343.5, 76.0], [350.7, 85.0], [355.0, 97.3], [358.1, 111.0], [362.2, 124.4], [367.3, 137.4], [371.4, 146.5], [375.2, 153.6], [377.2, 160.3], [375.9, 166.7], [369.9, 171.7], [362.2, 174.1], [356.9, 174.1], [352.6, 176.8], [344.8, 176.1], [337.8, 170.2], [332.3, 161.7], [326.4, 153.3], [320, 156], [306, 154], [286, 146], [262, 136], [236, 126], [190, 110, 1]],
    bear: [[190, -30, 1], [236, 6], [262, 24], [284, 40], [304, 51], [320, 56], [334, 56], [350, 55], [362, 59], [371, 66], [378, 74], [385, 79.5], [393, 82], [402, 83.5], [409, 85], [415, 88], [418, 93], [417, 98], [414, 102.5], [412, 109], [408, 115.5], [400, 120.5], [389, 124], [377, 128], [367, 136], [357, 146], [344, 155], [326, 160], [308, 160], [286, 153], [262, 142], [190, 118, 1]],
  };
  function bust(c, who, st, ink, dark, pale) {
    const { t, k } = st, B = who === 'bull' ? BULL : BEAR, come = still ? 1 : 1 - (1 - clamp(st.t / .9)) ** 3, o = [262, 84], dip = bump(k, 0, .28, .4, .56), rise = bump(k, .4, .6, .68, 1);
    const tilt = (who === 'bull' ? -1 : 12) + 1.3 * sin(t * 1.3) + (who === 'bull' ? 7 * dip - 13 * rise : 6 * dip - 9 * rise) + 14 * (1 - come), f = p => turn(p, o, tilt);
    c.save(); c.translate(HW, 0); c.scale(-1, 1); const s = who === 'bull' ? .8 : .8; c.scale(s, s); c.translate(-250 - 70 * (1 - come), (who === 'bull' ? -24 : -28) - 60 * (1 - come));
    c.fillStyle = dark; if (who === 'bull') fill(c, B.farHorn, f); else fill(c, B.farEar, f);
    c.fillStyle = ink; fill(c, BUST[who], f); if (who === 'bull') { c.fillStyle = pale(.42); fill(c, B.horn, f); c.fillStyle = dark; fill(c, B.earsh, f); c.fillStyle = pale(.14); fill(c, B.ear, f); } else fill(c, B.ear, f);
    c.fillStyle = dark; fill(c, B.earin, f); c.restore();
  }

  const all = new WeakMap(), MOVE = { bull: 2.8, bear: 3.2 }, REST = 3.4, PACE = .62;
  function art(el, who) {
    if (all.has(el)) return; const corner = LOOK === 'corner', CW = corner ? HW : W, CH = corner ? HH : H; el.classList.toggle('ss-corner', corner);
    const cv = document.createElement('canvas'), c = cv.getContext('2d'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', who === 'bull' ? 'A charging bull' : 'A walking bear'); el.replaceChildren(cv);
    const st = { t: 0, step: .1, last: 0, on: false, k: 1, next: who === 'bull' ? 2.2 : 4 }; let w = 0, h = 0, ink = '', dark = '', deep = '', pale = '';
    function size() {
      if (!el.clientWidth || el.clientWidth === w) return; w = el.clientWidth; h = Math.round(w * CH / CW); const d = min(3, window.devicePixelRatio || 1), rgb = getComputedStyle(el).color.match(/[\d.]+/g).slice(0, 3);
      cv.width = w * d; cv.height = h * d; cv.style.height = h + 'px'; c.setTransform(d * w / CW, 0, 0, d * w / CW, 0, 0); ink = `rgb(${rgb})`; dark = `rgb(${rgb.map(v => Math.round(v * .7))})`; deep = `rgb(${rgb.map(v => Math.round(v * .22))})`; pale = k => `rgb(${rgb.map(v => Math.round(+v + (255 - v) * k))})`; paint();
    }
    function paint() {
      if (!w) return; c.clearRect(0, 0, W, H); if (corner) return bust(c, who, st, ink, dark, pale); const seen = still ? 1 : up(st.t, 0, .7);
      const mid = who === 'bull' ? 190 : W - 240, wide = who === 'bull' ? 175 : 205, g = c.createRadialGradient(0, 0, 0, 0, 0, wide); g.addColorStop(0, `rgba(16,24,40,.24)`); g.addColorStop(.55, `rgba(16,24,40,.13)`); g.addColorStop(1, 'rgba(16,24,40,0)');
      c.save(); c.translate(mid, GROUND + 1); c.scale(1, .05); c.fillStyle = g; c.fillRect(-wide, -wide, wide * 2, wide * 2); c.restore();
      cv.style.opacity = seen; c.save(); c.translate((who === 'bull' ? -26 : 26) * (1 - seen), 0); if (who === 'bear') { c.translate(W, 0); c.scale(-1, 1); } else { c.translate(24, GROUND * .05); c.scale(.95, .95); }
      if (who === 'bear') ground(); (who === 'bull' ? bull : bear)(c, st, ink, dark, deep, pale); c.restore();
    }
    function ground() { // faint marks that pass under the bear as fast as its feet do
      const gap = 46, off = st.step * STEP / D % gap, n = Math.floor(st.step * STEP / D / gap); c.fillStyle = dark;
      for (let i = -1; i < W / gap + 1; i++) { const x = i * gap + gap - off, id = i + n, a = (((id * 7919) % 13) + 13) % 13, px = x + a, edge = clamp(min(px - 10, W - 10 - px) / 90); if (edge <= 0) continue; c.globalAlpha = .28 * edge; c.beginPath(); c.roundRect(px, GROUND + 2 + a % 3 * 2.2, 5 + a % 5 * 2.4, 1.6, .8); c.fill(); } c.globalAlpha = 1;
    }
    function tick(now) {
      if (!st.on) return;
      const dt = min(.04, (now - (st.last || now)) / 1000); st.last = now; st.t += dt;
      if (st.k < 1) { st.k = min(1, st.k + dt / MOVE[who]); if (st.k === 1) st.next = st.t + REST; } else if (st.t > st.next && (corner || who === 'bull' || (st.step % 1 > .9 && st.step % 1 < .98))) st.k = 0;
      if (who === 'bear') st.step += dt * PACE * bearPose(st).go; paint(); requestAnimationFrame(tick);
    }
    all.set(el, st); if ('ResizeObserver' in window) new ResizeObserver(size).observe(el); size();
    if (still) return;
    const go = on => { if (on && !st.on) { st.on = true; st.last = 0; requestAnimationFrame(tick); } else if (!on) st.on = false; };
    if ('IntersectionObserver' in window) new IntersectionObserver(es => go(es[es.length - 1].isIntersecting), { threshold: .2 }).observe(el); else go(true);
  }
  function act(el) { const st = all.get(el); if (st && st.k >= 1 && st.t > 1) st.next = 0; }
  window.KeynSides = { art, act };
})();
