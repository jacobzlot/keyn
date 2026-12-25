/**
 * The K score: how an analyst's past calls rank, 0-100 (features/ratings.py, k_score). 87 is ahead of 87% of the
 * ranked analysts, members and Wall Street firms alike. Styles in css/community.css (prefix ks-).
 *
 *   KScore.chip(a, { size: 'lg' })   ring with the Keyn mark and the number; '' without a score
 *                                    bare: true inside an element that has KScore.attr
 *   KScore.attr(a)                   makes any element open the same card on hover or focus
 *   KScore.firmUrl(name)             a Wall Street firm's page
 *   KScore.initials(name)            the letters that stand for a firm: JP, GS, BA
 *
 * a: { name, firm: true | handle, k, right: % of calls that came out ahead, beat: average % over the S&P 500, calls, rank }
 *    on: { symbol, calls: [{ at, rating, word, target, did: [tone, text] }] } adds a firm's latest calls on that stock to its card.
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

  // What each firm is and where it sits, for its card. A firm that isn't here is just "Wall Street firm"
  const ABOUT = { 'JP Morgan': 'Bank, New York', 'Goldman Sachs': 'Investment bank, New York', 'Morgan Stanley': 'Investment bank, New York', Citigroup: 'Bank, New York', 'B of A Securities': 'Bank of America’s investment bank',
    'Wells Fargo': 'Bank, San Francisco', Barclays: 'Bank, London', UBS: 'Bank, Zurich', HSBC: 'Bank, London', 'Deutsche Bank': 'Bank, Frankfurt', 'BNP Paribas': 'Bank, Paris', 'Exane BNP Paribas': 'BNP Paribas’s research arm, Paris',
    'RBC Capital': 'Royal Bank of Canada’s investment bank', 'BMO Capital': 'Bank of Montreal’s investment bank', 'TD Cowen': 'TD Bank’s investment bank, New York', 'TD Securities': 'TD Bank’s investment bank, Toronto', Scotiabank: 'Bank, Toronto', CIBC: 'Bank, Toronto',
    Mizuho: 'Bank, Tokyo', 'Daiwa Capital': 'Investment bank, Tokyo', Macquarie: 'Bank, Sydney', CICC: 'Investment bank, Beijing', CLSA: 'Broker, Hong Kong', 'China Renaissance': 'Investment bank, Beijing', 'KGI Securities': 'Broker, Taipei', 'Itau BBA': 'Investment bank, São Paulo', 'Banco Bradesco BBI S.A': 'Investment bank, São Paulo',
    Jefferies: 'Investment bank, New York', 'Evercore ISI Group': 'Investment bank, New York', Bernstein: 'Research firm, New York', 'Piper Sandler': 'Investment bank, Minneapolis', Stifel: 'Investment bank, St. Louis', 'Raymond James': 'Investment bank, St. Petersburg, Florida', Baird: 'Investment bank, Milwaukee', 'William Blair': 'Investment bank, Chicago',
    Oppenheimer: 'Investment bank, New York', Needham: 'Investment bank, New York', Wedbush: 'Investment bank, Los Angeles', 'Cantor Fitzgerald': 'Investment bank, New York', 'Truist Securities': 'Truist’s investment bank, Atlanta', Keybanc: 'KeyBank’s investment bank, Cleveland', Guggenheim: 'Investment bank, New York', 'Rothschild & Co': 'Investment bank, Paris', Berenberg: 'Bank, Hamburg',
    'Wolfe Research': 'Research firm, New York', 'Argus Research': 'Research firm, New York', CFRA: 'Research firm, New York', MoffettNathanson: 'Research firm, New York', 'Melius Research': 'Research firm, New York', 'Telsey Advisory Group': 'Research firm, New York', 'Redburn Atlantic': 'Research firm, London', 'Arete Research': 'Research firm, London', 'New Street Research': 'Research firm, London',
    Susquehanna: 'Trading firm, Pennsylvania', BTIG: 'Broker, New York', Rosenblatt: 'Broker, New York', StoneX: 'Broker, New York', 'Keefe, Bruyette & Woods': 'Stifel’s bank specialists, New York', 'Maxim Group': 'Investment bank, New York', 'HC Wainwright & Co.': 'Investment bank, New York', 'Leerink Partners': 'Healthcare investment bank, Boston',
    'DA Davidson': 'Investment bank, Montana', 'Stephens & Co.': 'Investment bank, Little Rock', 'Roth Capital': 'Investment bank, California', 'Roth MKM': 'Investment bank, California', 'Loop Capital': 'Investment bank, Chicago', 'Craig-Hallum': 'Investment bank, Minneapolis', 'Northland Capital Markets': 'Investment bank, Minneapolis', 'Lake Street': 'Investment bank, Minneapolis',
    'Janney Montgomery Scott': 'Broker, Philadelphia', 'Johnson Rice': 'Investment bank, New Orleans', 'Canaccord Genuity': 'Investment bank, Canada', 'Freedom Broker': 'Broker, Kazakhstan', 'Phillip Securities': 'Broker, Singapore' };
  function initials(name) {
    const all = String(name || '?').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/), key = all.filter((w, i) => !i || !/^(of|and|co|securities|capital|group|markets|partners|research|financial|advisory|isi)$/i.test(w));
    return /^[A-Z]{2,3}$/.test(all[0]) ? all[0] : ((all[0] || '?')[0] + (key.length > 1 ? key[1][0] : (all[0] || '')[1] || '')).toUpperCase();
  }

  const ring = k => `<span class="ks-r" style="--k:${Math.max(0, Math.min(100, k))}">${MARK}</span>`;
  const attr = a => num(a.k) || a.firm ? ` data-ks="${esc(JSON.stringify(a))}"` : '';
  function chip(a, { size = '', bare = false } = {}) {
    if (!num(a.k)) return '';
    const url = urlOf(a), tag = url ? 'a' : 'span';
    return `<${tag} class="ks${size ? ' ' + size : ''}"${url ? ` href="${esc(url)}"` : ' tabindex="0"'}${bare ? '' : attr(a)} aria-label="K score ${a.k} out of 100">${ring(a.k)}<b>${a.k}</b></${tag}>`;
  }

  // ── The card ──────────────────────────────────────────────────────────────
  let card = null, host = null, next = null, timer = 0;   // next: hovered, about to open
  const pct = (v, dp, sign) => num(v) ? ((sign && v > 0 ? '+' : '') + v.toFixed(dp) + '%').replace('-', '−') : '–';
  const stat = (l, v, c = '') => `<div><span>${l}</span><b class="${c}">${v}</b></div>`;
  const flat = v => !num(v) ? false : Math.abs(v) < 0.05;
  // A firm's profile: who it is, its record, its latest calls on this stock and how it rates stocks as a whole. The last
  // part comes from the firm's own page data, asked for when the card opens; its room is kept, so nothing jumps
  const more = {};
  function ask(name) {
    if (!more[name]) more[name] = { wait: fetch('/api/firm?name=' + encodeURIComponent(name)).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(d => { more[name].d = d; }).catch(() => { more[name].no = true; }) };
    return more[name];
  }
  function firmHtml(a) {
    const m = ask(a.name), d = m.d, n = d && d.counts, all = n && n.buy + n.hold + n.sell, on = a.on, s = d && d.analyst, hit = s && s.targets ? s.targetHits / s.targets * 100 : null;
    const mix = !all ? [] : [['buy', 'Buy'], ['hold', 'Hold'], ['sell', 'Sell']].map(([k, l]) => [k, l, n[k] / all * 100]);
    return `<div class="ks-fh"><span class="ks-fa" aria-hidden="true">${esc(initials(a.name))}</span><div><b>${esc(a.name)}</b><span>${esc(ABOUT[a.name] || 'Wall Street firm')}</span></div></div>
      ${num(a.k) ? `<div class="ks-fk">${ring(a.k)}<span><b>K score ${a.k}</b>Ahead of ${Math.min(a.k, 99)}% of the analysts Keyn scores</span></div>` : '<p>Not scored yet: too few of its calls can be checked.</p>'}
      <div class="ks-st">${stat('Accuracy', pct(a.right, 0))}${stat('Avg vs S&amp;P', flat(a.beat) ? '0.0%' : pct(a.beat, 1, true), flat(a.beat) || !num(a.beat) ? '' : a.beat > 0 ? 'up' : 'dn')}${stat('Targets hit', pct(hit, 0))}</div>
      ${on && on.calls.length ? `<div class="ks-on"><h4>Its latest call${on.calls.length === 1 ? '' : 's'} on ${esc(on.symbol)}</h4>${on.calls.map(c => `<div><span>${esc(c.at)}</span><b class="${c.rating}">${esc(c.word || '')}</b><em class="${c.did[0]}">${esc(c.did[1])}</em><b>${esc(c.target || '–')}</b></div>`).join('')}</div>` : ''}
      ${m.no ? '' : `<div class="ks-mx${all ? '' : ' wait'}"><h4>${all ? `${all.toLocaleString('en-US')} call${all === 1 ? '' : 's'} on ${d.stocks.toLocaleString('en-US')} stock${d.stocks === 1 ? '' : 's'} in 3 years` : 'All its calls'}</h4><div class="ks-mb">${mix.filter(x => x[2]).map(([k, , v]) => `<i class="${k}" style="flex:${v.toFixed(2)}"></i>`).join('')}</div><p>${mix.map(([k, l, v]) => `<span class="${k}">${l} <b>${v > 0 && v < 1 ? '&lt;1' : Math.round(v)}%</b></span>`).join('') || '&nbsp;'}</p></div>`}
      <a href="${esc(urlOf(a))}">See every call</a>`;
  }
  function html(a) {
    const url = urlOf(a);
    return `<div class="ks-hd">${ring(a.k)}<div><b>${a.k}<small>/100</small></b><span>K score</span></div></div>
      <p><b>${esc(a.name)}</b> ranks ahead of ${Math.min(a.k, 99)}% of the analysts Keyn scores.</p>
      <div class="ks-st">${stat('Accuracy', pct(a.right, 0))}${stat('Avg vs S&amp;P', pct(a.beat, 1, true), a.beat > 0 ? 'up' : a.beat < 0 ? 'dn' : '')}${stat('Rank', a.rank ? '#' + a.rank : '–')}</div>
      <p class="ks-n">${num(a.calls) ? `Based on ${a.calls.toLocaleString('en-US')} scored call${a.calls === 1 ? '' : 's'}.` : ''}</p>
      ${url ? `<a href="${esc(url)}">View profile</a>` : ''}`;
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
    const a = JSON.parse(el.dataset.ks), draw = () => { card.innerHTML = a.firm ? firmHtml(a) : html(a); card.classList.toggle('firm', !!a.firm); };
    draw();
    if (a.firm && !more[a.name].d && !more[a.name].no) more[a.name].wait.then(() => { if (host === el) { draw(); place(); } });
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

  window.KScore = { chip, attr, firmUrl, initials, MARK };
})();
