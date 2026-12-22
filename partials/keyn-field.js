/* Keyn stroke field: a canvas of short strokes that drift with a slow flow and
 * swirl around the pointer. Used on the landing page and the login/signup pages.
 *
 *   keynField(canvas, { gap, len, ink, hi, hiAlpha, radius, mask(u, v, width), shape })
 *
 * shape (optional) draws a figure out of the strokes: { d, w, h, cx, cy, size, color }
 *   d: SVG path data (evenodd), w/h: its viewBox, cx/cy: centre as a fraction of the
 *   canvas, size: height as a fraction of the canvas height, color: stroke color, or
 *   (u, v) => color for a position in the figure (both 0 to 1),
 *   minH: skip the figure when the canvas is shorter than this (px).
 * Draws one still frame under prefers-reduced-motion, and stops while off screen. */
(function () {
  'use strict';
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

  window.keynField = function (canvas, opts) {
    if (!canvas || !canvas.getContext) return;
    const o = Object.assign({ gap: 26, len: 9, ink: 'rgba(11,15,20,0.2)', hi: '#a56afa', hiAlpha: 0.9, radius: 220, mask: null, shape: null }, opts);
    const ctx = canvas.getContext('2d');
    let W = 0, H = 0, pts = [], mx = -1e4, my = -1e4, tx = -1e4, ty = -1e4, raf = 0, visible = false;
    const t0 = performance.now();
    const shapePath = o.shape && typeof Path2D === 'function' ? new Path2D(o.shape.d) : null;

    const figColor = (u, v) => (typeof o.shape.color === 'function' ? o.shape.color(u, v) : o.shape.color) || o.hi;

    function size() {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(1, r.width); H = Math.max(1, r.height);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      const gap = W < 720 ? o.gap * 0.85 : o.gap;
      let sc = 0, ox = 0, oy = 0;
      const useShape = shapePath && H >= (o.shape.minH || 0);   // too few strokes to read on a small canvas
      if (useShape) {
        sc = Math.min(H * o.shape.size / o.shape.h, W * 0.8 / o.shape.w);
        ox = W * o.shape.cx - o.shape.w * sc / 2;
        oy = H * o.shape.cy - o.shape.h * sc / 2;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      pts = [];
      for (let y = gap / 2; y < H; y += gap)
        for (let x = gap / 2; x < W; x += gap) {
          const inside = useShape ? ctx.isPointInPath(shapePath, (x - ox) / sc, (y - oy) / sc, 'evenodd') : false;
          const a = inside ? 1 : o.mask ? o.mask(x / W, y / H, W) : 1;
          const color = inside ? figColor((x - ox) / sc / o.shape.w, (y - oy) / sc / o.shape.h) : null;
          if (a > 0.02) pts.push({ x, y, a, s: Math.random(), inside, color });
        }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!raf) raf = requestAnimationFrame(draw);
    }

    function line(p, ang, len) {
      const c = Math.cos(ang) * len / 2, s = Math.sin(ang) * len / 2;
      ctx.beginPath(); ctx.moveTo(p.x - c, p.y - s); ctx.lineTo(p.x + c, p.y + s); ctx.stroke();
    }

    function draw(now) {
      raf = 0;
      const t = REDUCED ? 0 : (now - t0) / 1000;
      const intro = REDUCED ? 1 : Math.min(1, t / 1.6);
      const ease = 1 - Math.pow(1 - intro, 3);
      mx += (tx - mx) * 0.12; my += (ty - my) * 0.12;
      ctx.clearRect(0, 0, W, H);
      ctx.lineCap = 'round';
      const R = o.radius, R2 = R * R;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        // flow angle from layered sines: cheap, smooth, never visibly repeats
        let ang = Math.sin(p.x * 0.0042 + t * 0.35) * 1.3 + Math.cos(p.y * 0.0051 - t * 0.27) * 1.1 + Math.sin((p.x + p.y) * 0.0021 + t * 0.18);
        const dx = p.x - mx, dy = p.y - my, d2 = dx * dx + dy * dy;
        let k = 0, len = o.len;
        if (d2 < R2) {
          k = 1 - Math.sqrt(d2) / R;
          k = k * k * (3 - 2 * k);
          const around = Math.atan2(dy, dx) + Math.PI / 2;   // swirl around the pointer
          ang += (around - ang) * k;
          len = o.len * (1 + k * 0.9);
        }
        if (p.inside) {
          // strokes inside the figure settle to one direction as it forms
          const settled = -Math.PI / 4 + Math.sin(t * 0.6 + p.s * 2) * 0.12;
          const a2 = ang + (settled - ang) * ease * (1 - k * 0.7);
          ctx.globalAlpha = 0.25 + 0.75 * ease;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2;
          line(p, a2, o.len * (1 + 0.35 * ease));
          continue;
        }
        const breathe = 0.65 + 0.35 * Math.sin(t * 0.9 + p.s * 6.28);
        ctx.globalAlpha = p.a * (k > 0.04 ? 1 : breathe);
        ctx.strokeStyle = o.ink;
        ctx.lineWidth = 1.4;
        line(p, ang, len);
        if (k > 0.04) {
          ctx.globalAlpha = p.a * k * o.hiAlpha;
          ctx.strokeStyle = o.hi;
          ctx.lineWidth = 1.8;
          line(p, ang, len);
        }
      }
      ctx.globalAlpha = 1;
      if (!REDUCED && visible) raf = requestAnimationFrame(draw);
    }

    const host = canvas.parentElement;
    host.addEventListener('pointermove', e => {
      const r = canvas.getBoundingClientRect();
      tx = e.clientX - r.left; ty = e.clientY - r.top;
      if (mx < -1e3) { mx = tx; my = ty; }
      if (REDUCED && !raf) raf = requestAnimationFrame(draw);
    }, { passive: true });
    host.addEventListener('pointerleave', () => { tx = ty = -1e4; });

    let rt = 0;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(size, 120); });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(es => es.forEach(e => {
        visible = e.isIntersecting;
        if (visible && !raf) raf = requestAnimationFrame(draw);
        if (!visible && raf) { cancelAnimationFrame(raf); raf = 0; }
      })).observe(canvas);
    } else visible = true;
    size();
  };

  // The Keyn key mark (content/brand/svg/keyn-mark-black.svg), for shape: { d: KEYN_MARK.d, ... }
  window.keynField.MARK = {
    w: 132, h: 204,
    d: 'M41.27 9.94A13.88 13.88 0 0 1 60.59 9.88L91.72 39.86A14.61 14.61 0 0 1 91.83 60.81L66.42 85.78A9.15 9.15 0 0 0 63.68 92.31L63.71 128.03A3.84 3.84 0 0 0 70.22 130.78L105.55 96.46A12.42 12.42 0 0 1 120.74 94.8L120.73 94.79A11.36 11.36 0 0 1 122.67 112.59L88.98 145.38A5.4 5.4 0 0 0 88.88 153.03L113.77 178.55A11.13 11.13 0 0 1 113.63 194.23L113.64 194.23A13.05 13.05 0 0 1 95.16 194.1L70.89 169.44A4.04 4.04 0 0 0 63.97 172.24L63.89 185.1A12.88 12.88 0 0 1 49.56 197.82L49.56 197.82A13.02 13.02 0 0 1 38.01 184.94L37.61 91.71A10.05 10.05 0 0 0 34.7 84.69L9.88 59.59A13.58 13.58 0 0 1 10.07 40.31ZM48.73 35.75A3.49 3.49 0 0 1 53.64 35.72L65.79 47.65A2.94 2.94 0 0 1 65.78 51.84L53.77 63.6A3.64 3.64 0 0 1 48.7 63.63L36.96 52.36A3.32 3.32 0 0 1 36.9 47.63Z',
  };
})();
