/**
 * The K score: how an analyst's past calls rank, 0-100 (features/ratings.py, k_score). 87 is ahead of 87% of the
 * ranked analysts, members and Wall Street firms alike. Styles in css/community.css (prefix ks-).
 *
 *   KScore.chip(a, { size: 'lg' })   ring with the Keyn mark and the number; '' without a score
 *                                    bare: true inside an element that has KScore.attr
 *   KScore.attr(a)                   makes any element open the same card on hover or focus
 *   KScore.firmUrl(name)             a Wall Street firm's page
 *
 * a: { name, firm: true | handle, k, right: % of calls that came out ahead, beat: average % over the S&P 500, calls, rank }
 *
 * One card serves the page. It sits in <body> with a fixed position, so no table or card can cover or clip it.
 */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => v != null && isFinite(v);
  const MARK = '<svg class="ks-m" viewBox="0 0 132 204" aria-hidden="true"><path fill-rule="evenodd" d="M41.27 9.94A13.88 13.88 0 0 1 60.59 9.88L91.72 39.86A14.61 14.61 0 0 1 91.83 60.81L66.42 85.78A9.15 9.15 0 0 0 63.68 92.31L63.71 128.03A3.84 3.84 0 0 0 70.22 130.78L105.55 96.46A12.42 12.42 0 0 1 120.74 94.8L120.73 94.79A11.36 11.36 0 0 1 122.67 112.59L88.98 145.38A5.4 5.4 0 0 0 88.88 153.03L113.77 178.55A11.13 11.13 0 0 1 113.63 194.23L113.64 194.23A13.05 13.05 0 0 1 95.16 194.1L70.89 169.44A4.04 4.04 0 0 0 63.97 172.24L63.89 185.1A12.88 12.88 0 0 1 49.56 197.82L49.56 197.82A13.02 13.02 0 0 1 38.01 184.94L37.61 91.71A10.05 10.05 0 0 0 34.7 84.69L9.88 59.59A13.58 13.58 0 0 1 10.07 40.31ZM48.73 35.75A3.49 3.49 0 0 1 53.64 35.72L65.79 47.65A2.94 2.94 0 0 1 65.78 51.84L53.77 63.6A3.64 3.64 0 0 1 48.7 63.63L36.96 52.36A3.32 3.32 0 0 1 36.9 47.63Z"/></svg>';
  const firmUrl = name => 'firm.html?name=' + encodeURIComponent(name);
  const urlOf = a => a.firm ? firmUrl(a.name) : a.handle ? 'profile.html?u=' + encodeURIComponent(a.handle) : '';

  const ring = k => `<span class="ks-r" style="--k:${Math.max(0, Math.min(100, k))}">${MARK}</span>`;
  const attr = a => num(a.k) ? ` data-ks="${esc(JSON.stringify(a))}"` : '';
  function chip(a, { size = '', bare = false } = {}) {
    if (!num(a.k)) return '';
    const url = urlOf(a), tag = url ? 'a' : 'span';
    return `<${tag} class="ks${size ? ' ' + size : ''}"${url ? ` href="${esc(url)}"` : ' tabindex="0"'}${bare ? '' : attr(a)} aria-label="K score ${a.k} out of 100">${ring(a.k)}<b>${a.k}</b></${tag}>`;
  }

  // ── The card ──────────────────────────────────────────────────────────────
  let card = null, host = null, next = null, timer = 0;   // next: hovered, about to open
  function html(a) {
    const url = urlOf(a), pct = (v, dp, sign) => num(v) ? (sign && v > 0 ? '+' : '') + v.toFixed(dp) + '%' : '–';
    const stat = (l, v, c = '') => `<div><span>${l}</span><b class="${c}">${v}</b></div>`;
    return `<div class="ks-hd">${ring(a.k)}<div><b>${a.k}<small>/100</small></b><span>K score</span></div></div>
      <p><b>${esc(a.name)}</b> ranks ahead of ${Math.min(a.k, 99)}% of the analysts Keyn scores.</p>
      <div class="ks-st">${stat('Accuracy', pct(a.right, 0))}${stat('Avg vs S&amp;P', pct(a.beat, 1, true), a.beat > 0 ? 'up' : a.beat < 0 ? 'dn' : '')}${stat('Rank', a.rank ? '#' + a.rank : '–')}</div>
      <p class="ks-n">${num(a.calls) ? `Based on ${a.calls.toLocaleString('en-US')} scored call${a.calls === 1 ? '' : 's'}.` : ''}</p>
      ${url ? `<a href="${esc(url)}">${a.firm ? 'See every call' : 'View profile'}</a>` : ''}`;
  }
  function place() {
    const r = host.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight, gap = 8;
    const below = r.bottom + gap + h <= innerHeight - gap || r.top < h + 2 * gap;
    card.style.left = Math.max(gap, Math.min(r.left, innerWidth - w - gap)) + 'px';
    card.style.top = (below ? r.bottom + gap : r.top - gap - h) + 'px';
  }
  function open(el) {
    clearTimeout(timer); next = null;
    if (host === el) return;
    if (!card) {
      card = document.createElement('div');
      card.className = 'ks-card'; card.id = 'ks-card'; card.setAttribute('role', 'tooltip');
      document.body.appendChild(card);
    }
    if (host) host.removeAttribute('aria-describedby');
    host = el;
    card.innerHTML = html(JSON.parse(el.dataset.ks));
    card.hidden = false;
    el.setAttribute('aria-describedby', 'ks-card');
    place();
  }
  function close() {
    clearTimeout(timer); next = null;
    if (!host) return;
    host.removeAttribute('aria-describedby'); host = null; card.hidden = true;
  }
  const soon = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
  const openSoon = el => { soon(() => el.isConnected && open(el), host ? 60 : 120); next = el; };
  const at = e => e.target.closest && e.target.closest('[data-ks]');

  // A mouse opens it on hover. A tap follows the link instead; a score without one takes focus, which opens it
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const el = at(e);
    if (el) { if (el === host) clearTimeout(timer); else openSoon(el); }
    else if (card && card.contains(e.target)) clearTimeout(timer);
    else soon(close, 160);   // time to cross the gap into the card
  });
  document.addEventListener('pointerleave', () => soon(close, 160));
  document.addEventListener('focusin', e => { const el = at(e); if (el && (e.target.tagName === 'SPAN' || e.target.matches(':focus-visible'))) open(el); else if (!(card && card.contains(e.target))) close(); });
  document.addEventListener('focusout', e => { if (host && !(card.contains(e.relatedTarget))) soon(close, 160); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  addEventListener('scroll', () => { const el = next; close(); if (el) openSoon(el); }, { passive: true, capture: true });
  addEventListener('resize', close);

  window.KScore = { chip, attr, firmUrl, MARK };
})();
