/* Keyn landing page (welcome.html): live data, motion, and the canvas fields.
 * Every section works without its data: a failed request leaves a calm
 * empty state, never a broken layout. Motion is off under prefers-reduced-motion. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stockURL = sym => 'stock.html?s=' + encodeURIComponent(sym);

  const money = v => v == null || !isFinite(v) ? '–'
    : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const level = v => v == null || !isFinite(v) ? '–'
    : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (v, dp = 2) => v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dp) + '%';
  const dir = v => v > 0 ? 'up' : v < 0 ? 'dn' : '';

  // Same wording as the stock page
  const scoreLabel = s => s >= 9 ? 'Strong Buy' : s >= 8 ? 'Buy' : s >= 4 ? 'Hold' : s >= 3 ? 'Sell' : 'Strong Sell';
  const scoreVerdict = s => s >= 8 ? 'Top 17% of US stocks' : s <= 3 ? 'Bottom 17% of US stocks' : 'Middle of the pack';
  const scoreTier = s => s >= 8 ? 'hi' : s <= 3 ? 'lo' : 'mid';
  const scoreColor = s => s >= 9 ? '#0d9263' : s >= 8 ? '#12d18e' : s >= 4 ? '#98a2b3' : s >= 3 ? '#f04438' : '#d92d20';

  async function getJSON(url, ms = 12000) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
      const d = await r.json();
      if (d && d.error) throw new Error(url + ' → ' + d.error);
      return d;
    } finally { clearTimeout(t); }
  }
  const settle = p => p.then(v => v, e => { console.warn('[welcome]', e.message || e); return null; });

  // Runs fn once when el scrolls into view (immediately without IntersectionObserver).
  function onView(el, fn, margin = '0px 0px -12% 0px') {
    if (!el) return;
    if (!('IntersectionObserver' in window)) { fn(); return; }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.disconnect(); fn(); } }), { rootMargin: margin });
    io.observe(el);
  }
  // Calls fn(visible) whenever el enters or leaves the viewport.
  function watchView(el, fn) {
    if (!('IntersectionObserver' in window)) { fn(true); return; }
    new IntersectionObserver(es => es.forEach(e => fn(e.isIntersecting))).observe(el);
  }

  /* ── Shared data ───────────────────────────────────────── */
  const HERO = ['NVDA', 'MSFT', 'AAPL', 'AMZN', 'GOOGL', 'JPM'];
  const MAP = ['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'AVGO', 'TSLA', 'JPM', 'LLY', 'V', 'WMT', 'ORCL', 'XOM', 'MA', 'NFLX'];
  const SCREEN = ['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'AVGO', 'TSLA', 'JPM', 'LLY', 'V', 'WMT', 'ORCL', 'XOM', 'MA', 'NFLX',
    'COST', 'HD', 'PG', 'JNJ', 'BAC', 'KO', 'CRM', 'AMD'];
  const PORTFOLIO = [['AAPL', 26], ['NVDA', 22], ['MSFT', 18], ['AMZN', 14], ['COST', 11], ['JPM', 9]];   // illustrative weights
  const TAPE_IDX = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow'], ['^RUT', 'Russell 2000'], ['^KEYN', 'Keyn Index']];
  const ALL = [...new Set([...SCREEN, ...MAP, ...HERO, ...PORTFOLIO.map(p => p[0])])].slice(0, 40);

  const cardsP = settle(getJSON('/api/cards?symbols=' + encodeURIComponent(ALL.join(','))));
  const scoreP = Object.fromEntries(HERO.map(s => [s, settle(getJSON('/api/score/' + encodeURIComponent(s)))]));
  const backtestP = scoreP[HERO[0]].then(d => d && d.backtest ? d : null);

  /* ── Header, menu, page ready ──────────────────────────── */
  function initChrome() {
    const nav = $('wl-nav'), announce = document.querySelector('.wl-announce');
    const onScroll = () => nav.classList.toggle('is-stuck', window.scrollY > (announce ? announce.offsetHeight : 0) + 4);
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    const burger = $('wl-burger'), menu = $('wl-menu');
    const setMenu = open => {
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      menu.hidden = !open;
      document.body.style.overflow = open ? 'hidden' : '';
    };
    burger.addEventListener('click', () => setMenu(menu.hidden));
    menu.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); burger.focus(); } });
    matchMedia('(min-width: 721px)').addEventListener('change', e => { if (e.matches) setMenu(false); });

    $('wl-year').textContent = new Date().getFullYear();

    const ready = () => requestAnimationFrame(() => document.body.classList.add('is-ready'));
    if (document.fonts && document.fonts.ready) Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 600))]).then(ready);
    else ready();

    // Scroll reveals, staggered inside a grid
    document.querySelectorAll('.wl-trust-grid, .wl-score-side, .wl-cat').forEach(g =>
      [...g.querySelectorAll('.wl-reveal')].forEach((el, i) => el.style.setProperty('--d', (i * 0.08) + 's')));
    if (!('IntersectionObserver' in window)) { document.querySelectorAll('.wl-reveal').forEach(el => el.classList.add('is-in')); return; }
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -10% 0px' });
    document.querySelectorAll('.wl-reveal').forEach(el => io.observe(el));

    // Spotlight that follows the cursor on the trust cards
    document.querySelectorAll('.wl-tcard').forEach(c => c.addEventListener('pointermove', e => {
      const r = c.getBoundingClientRect();
      c.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      c.style.setProperty('--my', (e.clientY - r.top) + 'px');
    }));
  }

  /* ── Hero: score card stack ────────────────────────────── */
  const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 11l6-6M6 5h5v5" /></svg>';

  function sparkSVG(closes, color) {
    const v = closes.filter(x => x != null && isFinite(x));
    if (v.length < 2) return '';
    const W = 320, H = 84, lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
    const pts = v.map((y, i) => [i / (v.length - 1) * W, 4 + (1 - (y - lo) / span) * (H - 8)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const gid = 'g' + Math.random().toString(36).slice(2, 8);
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".18"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path class="ar" d="${d}L${W} ${H}L0 ${H}Z" fill="url(#${gid})"/>
      <path class="ln" d="${d}" stroke="${color}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>
    </svg>`;
  }

  // Short money: $316M, $1.2B
  const bigMoney = v => {
    const a = Math.abs(v);
    return '$' + (a >= 1e9 ? (a / 1e9).toFixed(1) + 'B' : a >= 1e6 ? Math.round(a / 1e6) + 'M' : a >= 1e3 ? Math.round(a / 1e3) + 'K' : Math.round(a));
  };
  // A sample of the data Keyn has on every stock (same fields and wording as the stock page)
  function dataPoints(q, sc) {
    const k = (sc && sc.k) || {};
    const p1 = (v, plus = true) => v == null ? null : [(plus && v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(1) + '%', dir(v)];
    const ins = k.ins_net_90, s = q.score != null ? q.score : sc && sc.s;
    return [
      ['Analyst upside', k.an_upside != null ? p1(k.an_upside) : null, k.an_cov ? `${k.an_cov} firms` : ''],
      ['Insiders, 90 days', ins == null ? null : ins === 0 ? ['No trades', ''] : [(ins > 0 ? 'Net buy ' : 'Net sell ') + bigMoney(ins), ins > 0 ? 'up' : 'dn'], ''],
      ['Short interest', k.si_pct == null ? null : [(k.si_pct * 100).toFixed(1) + '%', k.si_pct >= 0.1 ? 'dn' : ''], 'of shares'],
      ['EPS revisions', k.est == null ? null : k.est >= 0.6 ? ['Raised', 'up'] : k.est <= 0.4 ? ['Cut', 'dn'] : ['Mixed', ''], '90 days'],
      ['12-month momentum', p1(k.mom_12_1), ''],
      ['Return on equity', p1(k.roe, false), ''],
      ['Failure risk', sc && sc.f ? [sc.f, /high/i.test(sc.f) ? 'dn' : /low/i.test(sc.f) ? 'up' : ''] : null, ''],
      ['Keyn Score', s != null ? [s + '/10', s >= 8 ? 'up' : s <= 3 ? 'dn' : ''] : null, s != null ? scoreLabel(s) : ''],
    ].filter(r => r[1]);
  }

  function heroCard(sym, q, sc) {
    const pts = dataPoints(q, sc);
    return `<article class="wl-card" data-sym="${esc(sym)}" data-pos="hide" aria-label="${esc(sym)} data">
      <div class="wl-card-head">
        <div class="wl-card-id"><div class="wl-card-tk">${esc(sym)}</div><div class="wl-card-nm">${esc(q.name || sym)}</div></div>
        <a class="wl-card-go" href="${stockURL(sym)}" aria-label="Open ${esc(sym)}">${ARROW}</a>
      </div>
      <div class="wl-card-px"><b>${money(q.price)}</b><span class="${dir(q.changePct)}">${pct(q.changePct)} today</span></div>
      <div class="wl-spark" data-spark></div>
      ${pts.length ? `<dl class="wl-dg">${pts.map(([l, [v, c], sub], i) => `<div style="--i:${i}"><dt>${esc(l)}</dt><dd class="${c}">${esc(v)}${sub ? `<small>${esc(sub)}</small>` : ''}</dd></div>`).join('')}</dl>` : ''}
      <div class="wl-card-foot"><span>${pts.length} of 135+ data points</span><a href="${stockURL(sym)}">See all</a></div>
    </article>`;
  }

  function animateCard(card) {
    if (!card) return;
    card.classList.remove('is-live'); void card.offsetWidth; card.classList.add('is-live');   // replays the data scan
    if (card.dataset.animated) return;
    card.dataset.animated = '1';
    const run = () => {
      const ln = card.querySelector('.wl-spark .ln');
      if (ln) {
        ln.style.transition = REDUCED ? 'none' : 'stroke-dashoffset 1.6s cubic-bezier(.16,1,.3,1)';
        ln.style.strokeDashoffset = '0';
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(run));
  }

  async function initHero() {
    const stack = $('wl-stack'), dots = $('wl-stack-dots'), art = $('wl-hero-art');
    const cards = await cardsP;
    const syms = HERO.filter(s => cards && cards[s] && cards[s].price != null);
    if (!syms.length) {
      stack.innerHTML = `<article class="wl-card" data-pos="0"><div class="wl-card-verdict" style="margin-top:8px"><strong>Live data is taking a breather.</strong>
        <span>Look up any stock above, or <a href="screener.html" style="text-decoration:underline">open the screener</a>.</span></div></article>`;
      return;
    }
    const scores = await Promise.all(syms.map(s => scoreP[s]));
    stack.innerHTML = syms.map((s, i) => heroCard(s, cards[s], scores[i])).join('');
    const els = [...stack.querySelectorAll('.wl-card')];
    dots.innerHTML = syms.map((s, i) => `<button role="tab" aria-label="${esc(s)}" aria-selected="${i === 0}"></button>`).join('');
    const dotEls = [...dots.children];

    // Sparklines load after the cards are up
    syms.forEach((s, i) => settle(getJSON(`/api/chart?symbol=${encodeURIComponent(s)}&interval=1d&range=3mo`)).then(d => {
      const r = d && d.chart && d.chart.result && d.chart.result[0];
      const closes = r && r.indicators && r.indicators.quote && r.indicators.quote[0].close;
      if (!closes) return;
      const v = closes.filter(x => x != null);
      const color = v[v.length - 1] >= v[0] ? '#0d9263' : '#d92d20';
      const box = els[i].querySelector('[data-spark]');
      box.innerHTML = sparkSVG(closes, color);
      if (els[i].dataset.animated) { delete els[i].dataset.animated; animateCard(els[i]); }
    }));

    const floatCov = document.querySelector('.wl-float-a .wl-float-v');
    const DWELL = 5200;
    let cur = 0, timer = 0, paused = false;
    stack.style.setProperty('--dwell', DWELL + 'ms');
    dots.style.setProperty('--dwell', DWELL + 'ms');

    function show(n) {
      const prev = cur;
      cur = (n + els.length) % els.length;
      els.forEach((el, i) => {
        const rel = (i - cur + els.length) % els.length;
        el.dataset.pos = i === prev && prev !== cur ? 'out' : rel <= 2 ? String(rel) : 'hide';
        el.setAttribute('aria-hidden', String(rel !== 0));
      });
      if (prev !== cur) {
        const p = els[prev];
        setTimeout(() => {
          if (p.dataset.pos !== 'out') return;
          const rel = (prev - cur + els.length) % els.length;
          p.dataset.pos = rel && rel <= 2 ? String(rel) : rel ? 'hide' : '0';
        }, 700);
      }
      dotEls.forEach((d, i) => {
        d.setAttribute('aria-selected', String(i === cur));
        if (i === cur) { d.style.animation = 'none'; void d.offsetWidth; d.style.animation = ''; }
      });
      animateCard(els[cur]);
      const sc = scores[syms.indexOf(els[cur].dataset.sym)];
      const cov = sc && sc.k && sc.k.an_cov;
      if (floatCov && cov) floatCov.innerHTML = `<i class="wl-dot"></i> ${cov} analysts`;
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      if (!paused && !REDUCED) timer = setTimeout(() => show(cur + 1), DWELL);
    }
    dotEls.forEach((d, i) => d.addEventListener('click', () => show(i)));
    stack.addEventListener('click', e => { if (!e.target.closest('a')) show(cur + 1); });
    art.addEventListener('pointerenter', () => { paused = true; stack.classList.add('is-paused'); clearTimeout(timer); });
    art.addEventListener('pointerleave', () => { paused = false; stack.classList.remove('is-paused'); schedule(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else schedule(); });
    show(0);

    // Gentle 3D tilt toward the pointer
    if (!REDUCED && matchMedia('(hover: hover)').matches) {
      art.addEventListener('pointermove', e => {
        const r = art.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        stack.style.setProperty('--ry', (x * 10).toFixed(2) + 'deg');
        stack.style.setProperty('--rx', (-y * 8).toFixed(2) + 'deg');
      });
      art.addEventListener('pointerleave', () => { stack.style.setProperty('--ry', '0deg'); stack.style.setProperty('--rx', '0deg'); });
    }
  }

  /* ── Hero: "data updated" pill ────────────────────────── */
  async function initAsOf() {
    const d = await backtestP;
    if (!d || !d.as_of) return;
    const dt = new Date(d.as_of + 'T12:00:00');
    if (!isNaN(dt)) $('wl-asof').querySelector('span').textContent = '6,000+ US stocks · updated ' + dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  /* ── Hero search ───────────────────────────────────────── */
  function initSearch() {
    const form = $('wl-search'), input = $('wl-search-q'), list = $('wl-search-list');
    let items = [], sel = -1, seq = 0, t = 0;
    const SYM_RE = /^[A-Za-z][A-Za-z0-9.\-]{0,9}$/;

    function render() {
      const q = input.value.trim();
      if (!q) { list.hidden = true; input.removeAttribute('aria-activedescendant'); return; }
      const rows = items.map((r, i) => `<li id="wl-sr-${i}" role="option" aria-selected="${i === sel}" data-sym="${esc(r.symbol)}">
        <b>${esc(r.symbol)}</b><span class="n">${esc(r.name || '')}</span>${r.change_pct != null ? `<span class="${dir(r.change_pct)}">${pct(r.change_pct)}</span>` : ''}</li>`);
      if (!items.length) rows.push(SYM_RE.test(q)
        ? `<li id="wl-sr-0" role="option" aria-selected="${sel === 0}" data-sym="${esc(q.toUpperCase())}"><b>${esc(q.toUpperCase())}</b><span class="n">Look up this ticker</span></li>`
        : '<li class="empty">No matches</li>');
      list.innerHTML = rows.join('');
      list.hidden = false;
      if (sel >= 0) input.setAttribute('aria-activedescendant', 'wl-sr-' + sel); else input.removeAttribute('aria-activedescendant');
    }
    input.addEventListener('input', () => {
      clearTimeout(t); sel = -1;
      const q = input.value.trim();
      if (!q) { items = []; render(); return; }
      t = setTimeout(async () => {
        const my = ++seq;
        const d = await settle(getJSON('/api/search?q=' + encodeURIComponent(q), 6000));
        if (my !== seq) return;
        items = (d && d.results || []).slice(0, 6);
        render();
      }, 140);
      render();
    });
    input.addEventListener('keydown', e => {
      const n = list.querySelectorAll('li[data-sym]').length;
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); sel = (sel + 1) % n; render(); }
      else if (e.key === 'ArrowUp' && n) { e.preventDefault(); sel = (sel - 1 + n) % n; render(); }
      else if (e.key === 'Escape') { list.hidden = true; }
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const pick = list.querySelectorAll('li[data-sym]')[Math.max(sel, 0)];
      const q = input.value.trim();
      const sym = pick ? pick.dataset.sym : SYM_RE.test(q) ? q.toUpperCase() : '';
      if (sym) location.href = stockURL(sym);
    });
    list.addEventListener('mousedown', e => {
      const li = e.target.closest('li[data-sym]');
      if (li) { e.preventDefault(); location.href = stockURL(li.dataset.sym); }
    });
    input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 120));
    input.addEventListener('focus', () => { if (input.value.trim()) render(); });
    addEventListener('keydown', e => {
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); }
    });
  }

  /* ── Ticker tape ───────────────────────────────────────── */
  async function initTape() {
    const track = $('wl-tape');
    const [quotes, cards] = await Promise.all([
      settle(getJSON('/api/quotes?symbols=' + encodeURIComponent(TAPE_IDX.map(x => x[0]).join(',')))),
      cardsP,
    ]);
    const items = [];
    TAPE_IDX.forEach(([sym, name]) => {
      const q = quotes && quotes[sym];
      if (q && q.price != null) items.push(`<a class="wl-tape-item" href="${sym === '^KEYN' ? 'keyn-index.html' : stockURL(sym)}"><b>${esc(name)}</b><span class="px">${level(q.price)}</span><span class="${dir(q.changePct)}">${pct(q.changePct)}</span></a>`);
    });
    SCREEN.forEach(sym => {
      const q = cards && cards[sym];
      if (q && q.price != null) items.push(`<a class="wl-tape-item" href="${stockURL(sym)}"><b>${esc(sym)}</b><span class="px">${money(q.price)}</span><span class="${dir(q.changePct)}">${pct(q.changePct)}</span>${q.score != null ? `<span class="sc ${scoreTier(q.score) === 'hi' ? '' : scoreTier(q.score) === 'lo' ? 'low' : 'mid'}" title="Keyn Score">${q.score}/10</span>` : ''}</a>`);
    });
    if (!items.length) { track.parentElement.hidden = true; return; }
    const html = items.join('');
    track.innerHTML = html + html.replace(/<a /g, '<a aria-hidden="true" tabindex="-1" ');
    track.style.setProperty('--tape-dur', Math.max(40, items.length * 4.2) + 's');
  }

  /* ── Keyn Score: beat-rate bars, dial, counters ────────── */
  const dial = { set: null };

  async function initBeat() {
    const bars = $('wl-bars'), axis = $('wl-bars-x');
    const d = await backtestP;
    const b = d && d.backtest;
    if (!b || !b.beat_rate) {
      bars.innerHTML = '<p class="wl-fine" style="align-self:center;grid-column:1/-1;text-align:center">Test results are unavailable right now.</p>';
      bars.style.borderBottom = '0';
      return;
    }
    // v3 files: how often each score beat the typical stock its size ($300M+); older: the S&P 500
    const bs = b.outcomes && b.outcomes.by_score, peers = !!bs;
    const br = peers ? Object.fromEntries(Object.entries(bs).map(([k, v]) => [k, v.beat_peers])) : b.beat_rate;
    const base = peers ? 0.5 : b.base_beat_rate, vs = peers ? 'the typical stock their size' : 'the S&P 500';
    if (peers) {
      $('wl-beat-lbl').textContent = 'Share of stocks that beat the typical stock their size';
      $('wl-beat-title').textContent = 'Over the next 12 months, by Keyn Score (stocks $300M+)';
    }
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
    const top = Math.max(0.5, ...keys.map(k => br[k] || 0)) * 1.08;
    const ramp = s => s <= 3 ? ['#fda29b', '#f04438'] : s <= 7 ? ['#d0d5dd', '#98a2b3'] : s === 8 ? ['#76e4bd', '#12d18e'] : ['#12d18e', '#0d9263'];
    bars.insertAdjacentHTML('beforeend', keys.map((k, i) => {
      const v = br[k], [c1, c2] = ramp(+k);
      return `<div class="wl-bar" data-s="${k}" style="--h:${((v || 0) / top * 100).toFixed(1)}%;--d:${(i * 0.06).toFixed(2)}s;--c1:${c1};--c2:${c2}"
        title="Score ${k}: ${v != null ? Math.round(v * 100) + '%' : 'n/a'} beat ${vs}"><b>${v != null ? Math.round(v * 100) + '%' : ''}</b><i></i></div>`;
    }).join(''));
    axis.innerHTML = keys.map(k => `<span>${k}</span>`).join('');
    $('wl-base').style.setProperty('--b', (base / top * 100).toFixed(1) + '%');
    $('wl-base-lbl').textContent = peers ? 'Typical stock: 50%' : `All stocks: ${Math.round(base * 100)}%`;
    bars.setAttribute('aria-label', `Share of stocks that beat ${vs} over the next 12 months, by Keyn Score: ` +
      keys.map(k => `score ${k} ${Math.round((br[k] || 0) * 100)}%`).join(', ') + `; ${peers ? 'typical stock 50%' : `all stocks ${Math.round(base * 100)}%`}.`);
    $('wl-beat-note').textContent = `${b.period ? b.period + ' ' : ''}backtest, not live results. Tests include companies that later went bust. Past results do not guarantee future returns.`;
    onView(bars, () => bars.classList.add('is-in'));
    bars.addEventListener('pointerover', e => { const bar = e.target.closest('.wl-bar'); if (bar && dial.set) dial.set(+bar.dataset.s, true); });
    bars.addEventListener('pointerleave', () => dial.set && dial.set(null));
  }

  function initDial() {
    const fill = $('wl-dial-fill'), num = $('wl-dial-n'), lab = $('wl-dial-label'), txt = $('wl-dial-text');
    const factors = [...document.querySelectorAll('#wl-factor-list li')];
    const C = 2 * Math.PI * 50;
    fill.style.strokeDasharray = C.toFixed(2);
    fill.style.strokeDashoffset = C.toFixed(2);
    let s = 1, timer = 0, held = false, running = false;

    function paint(n) {
      s = n;
      fill.style.strokeDashoffset = (C * (1 - n / 10)).toFixed(2);
      fill.style.stroke = scoreColor(n);
      num.textContent = n;
      lab.textContent = scoreLabel(n);
      lab.style.color = n >= 8 ? '#0a7f54' : n <= 3 ? '#b42318' : '';
      txt.textContent = scoreVerdict(n);
      // light up a rotating handful of factors, as if the score were being weighed
      factors.forEach((f, i) => f.classList.toggle('is-hot', ((i * 3 + n) % factors.length) < Math.max(2, Math.round(n / 2))));
    }
    function tick() {
      if (held) return;
      paint(s >= 10 ? 1 : s + 1);
      timer = setTimeout(tick, s === 10 ? 2600 : 650);
    }
    dial.set = (n, hold) => {
      clearTimeout(timer);
      if (n != null) { held = true; paint(n); return; }
      held = false;
      if (running && !REDUCED) timer = setTimeout(tick, 900);
    };
    paint(1);
    watchView($('wl-dial'), v => {
      running = v;
      clearTimeout(timer);
      if (REDUCED) { if (v) paint(10); return; }
      if (v && !held) timer = setTimeout(tick, 400);
    });
  }

  function countUp(el) {
    if (el.dataset.text) { el.textContent = el.dataset.text; return; }
    const target = +el.dataset.count, suffix = el.dataset.suffix || '';
    const fmt = n => Math.round(n).toLocaleString('en-US') + suffix;
    if (REDUCED || !isFinite(target)) { el.textContent = fmt(target || 0); return; }
    const start = performance.now(), dur = 1600;
    const step = now => {
      const k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - k, 4);
      el.textContent = fmt(target * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function initCounters() {
    const box = $('wl-stats');
    onView(box, () => box.querySelectorAll('[data-count]').forEach(countUp));
  }

  /* ── One place instead of five ───────────────────────── */
  function initTools() {
    const box = $('wl-tools');
    if (!box) return;
    const rows = [...box.querySelectorAll('.wl-tools-list li')], checks = [...box.querySelectorAll('.wl-tools-check li')];
    const card = box.querySelector('.wl-tools-keyn');
    onView(box, () => {
      const step = REDUCED ? 0 : 420;
      rows.forEach((r, i) => setTimeout(() => { r.classList.add('is-done'); if (checks[i]) checks[i].classList.add('on'); }, 500 + i * step));
      setTimeout(() => card.classList.add('is-full'), 500 + rows.length * step);
    }, '0px 0px -25% 0px');
  }

  /* ── Screener demo ─────────────────────────────────────── */
  async function initScreener() {
    const rowsBox = $('wl-screen-rows'), count = $('wl-screen-count'), chips = [...document.querySelectorAll('#wl-chips .wl-chip')];
    const cards = await cardsP;
    const uni = SCREEN.filter(s => cards && cards[s] && cards[s].price != null && cards[s].score != null).map(s => Object.assign({ symbol: s }, cards[s]));
    if (uni.length < 4) {
      rowsBox.innerHTML = '<p class="wl-fine" style="padding:24px 18px;margin:0">Live screener data is unavailable right now.</p>';
      rowsBox.style.height = 'auto';
      count.textContent = '';
      return;
    }
    uni.sort((a, b) => b.score - a.score || (b.changePct || 0) - (a.changePct || 0));
    const ROW = 56, SHOW = 6;
    rowsBox.style.height = ROW * SHOW + 'px';
    rowsBox.innerHTML = uni.map(q => `<a class="wl-srow is-out" href="${stockURL(q.symbol)}" data-sym="${esc(q.symbol)}">
      <span class="wl-srow-co"><div><b>${esc(q.symbol)}</b><span>${esc(q.name || '')}</span></div></span>
      <span>${money(q.price)}</span><span class="${dir(q.changePct)}">${pct(q.changePct)}</span>
      <span class="wl-pill ${scoreTier(q.score)}">${q.score}</span></a>`).join('');
    const rowEl = Object.fromEntries([...rowsBox.children].map(el => [el.dataset.sym, el]));
    const tests = { score: q => q.score >= 8, cheap: q => q.price < 300, up: q => q.changePct > 0 };
    const steps = [[], ['score'], ['score', 'cheap'], ['score', 'cheap', 'up']];
    let step = 0, timer = 0, visible = false;

    function apply(active) {
      chips.forEach(c => c.classList.toggle('on', active.includes(c.dataset.f)));
      const hits = uni.filter(q => active.every(f => tests[f](q)));
      const shown = new Set(hits.slice(0, SHOW).map(q => q.symbol));
      let i = 0;
      uni.forEach(q => {
        const el = rowEl[q.symbol];
        if (shown.has(q.symbol)) { el.classList.remove('is-out'); el.style.transform = `translateY(${i++ * ROW}px)`; el.removeAttribute('tabindex'); }
        else { el.classList.add('is-out'); el.style.transform = `translate(24px, ${Math.min(i, SHOW) * ROW}px)`; el.setAttribute('tabindex', '-1'); }
      });
      count.textContent = `${hits.length} of ${uni.length} large caps`;
      if (!hits.length) count.textContent = 'No matches today';
    }
    function next() {
      apply(steps[step]);
      step = (step + 1) % steps.length;
      clearTimeout(timer);
      if (visible && !REDUCED) timer = setTimeout(next, step === 0 ? 3600 : 2200);
    }
    chips.forEach(c => { c.style.cursor = 'pointer'; c.setAttribute('role', 'button'); c.tabIndex = 0; });
    const toggle = c => {
      clearTimeout(timer); visible = false;   // the visitor took over: stop the demo loop
      c.classList.toggle('on');
      apply(chips.filter(x => x.classList.contains('on')).map(x => x.dataset.f));
    };
    chips.forEach(c => {
      c.addEventListener('click', () => toggle(c));
      c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(c); } });
    });
    apply([]);
    let userOwned = false;
    chips.forEach(c => c.addEventListener('click', () => { userOwned = true; }));
    watchView($('wl-screen'), v => {
      if (userOwned) return;
      visible = v; clearTimeout(timer);
      if (v && !REDUCED) timer = setTimeout(next, 900);
      if (REDUCED && v) apply(['score']);
    });
  }

  /* ── Keyn Index chart ──────────────────────────────────── */
  async function initIndex() {
    const box = $('wl-idx-chart'), svg = $('wl-idx-svg'), tip = $('wl-idx-tip');
    const [d, q] = await Promise.all([settle(getJSON('/api/index/keyn')), settle(getJSON('/api/quotes?symbols=%5EKEYN'))]);
    const kq = q && q['^KEYN'];
    if (kq && kq.price != null) $('wl-idx-live').innerHTML = `<i class="wl-dot"></i> ${level(kq.price)} <span class="${dir(kq.changePct)}">${pct(kq.changePct)} today</span>`;
    if (!d || !d.dates || !d.index || d.dates.length < 2) {
      box.innerHTML = '<p class="wl-fine" style="padding-top:120px;text-align:center">The index chart is unavailable right now.</p>';
      return;
    }
    const st = d.stats || {};
    const p1 = v => v == null ? '–' : (v * 100).toFixed(1) + '%';
    $('wl-idx-cagr').textContent = p1(st.cagr);
    $('wl-idx-spy').textContent = p1(st.spy_cagr);
    $('wl-idx-dd').textContent = st.max_dd == null ? '–' : '−' + Math.abs(st.max_dd * 100).toFixed(1) + '%';
    const liveDate = d.live_from ? new Date(d.live_from + 'T12:00:00') : null;
    const liveTxt = liveDate && !isNaN(liveDate) ? liveDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
    const first = d.dates[0].slice(0, 4);
    $('wl-idx-stats').insertAdjacentHTML('afterend', `<p class="wl-fine">Since ${esc(first)}. ${liveTxt ? `The index went live ${esc(liveTxt)}; earlier results are a backtest.` : 'Includes backtest results.'} Past results do not guarantee future returns.</p>`);
    $('wl-idx-note').textContent = `Growth of $100 since ${first}. ${liveTxt ? `Levels before ${liveTxt} are a backtest, not live results.` : 'Includes backtest results.'} Past results do not guarantee future returns.`;

    const T = d.dates.map(s => Date.parse(s + 'T00:00:00Z'));
    const K = d.index, S = d.spy || [];
    const t0 = T[0], t1 = T[T.length - 1];
    const tLive = d.live_from ? Date.parse(d.live_from + 'T00:00:00Z') : null;
    let drawn = false, geo = null;

    function draw(animate) {
      const W = box.clientWidth, H = box.clientHeight;
      if (!W || !H) return;
      const padL = 0, padR = 44, padT = 18, padB = 24;
      const vals = K.concat(S).filter(v => v != null && isFinite(v));
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const stepY = hi > 800 ? 200 : 100;
      const yMin = Math.floor(lo / stepY) * stepY, yMax = Math.ceil(hi / stepY) * stepY;
      const x = t => padL + (t - t0) / (t1 - t0) * (W - padL - padR);
      const y = v => padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB);
      // keep about one point per pixel
      const path = arr => {
        let out = '', lastX = -1;
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (v == null || !isFinite(v)) continue;
          const px = x(T[i]);
          if (px - lastX < 1 && i !== arr.length - 1) continue;
          out += (out ? 'L' : 'M') + px.toFixed(1) + ' ' + y(v).toFixed(1);
          lastX = px;
        }
        return out;
      };
      const grid = [];
      for (let v = yMin; v <= yMax + 1e-9; v += stepY) grid.push(`<line class="grid" x1="0" x2="${W - padR + 6}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${W - padR + 10}" y="${(y(v) + 4).toFixed(1)}">$${v}</text>`);
      const years = [];
      for (let yr = +first + 2; yr <= new Date(t1).getUTCFullYear(); yr += 2) {
        const tx = Date.UTC(yr, 0, 1);
        if (tx > t0 && tx < t1) years.push(`<text x="${x(tx).toFixed(1)}" y="${H - 4}" text-anchor="middle">${yr}</text>`);
      }
      const kPath = path(K), sPath = path(S);
      const liveX = tLive && tLive > t0 && tLive <= t1 ? x(tLive) : null;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.innerHTML = `<defs><linearGradient id="wl-idx-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12d18e" stop-opacity=".22"/><stop offset="1" stop-color="#12d18e" stop-opacity="0"/></linearGradient></defs>
        ${grid.join('')}${years.join('')}
        <path d="${kPath}L${x(t1).toFixed(1)} ${H - padB}L${x(t0).toFixed(1)} ${H - padB}Z" fill="url(#wl-idx-g)" class="ar" style="opacity:${animate ? 0 : 1};transition:opacity 1.2s .9s"/>
        <path class="ln ln-s" d="${sPath}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${animate ? 1 : 0}"/>
        <path class="ln ln-k" d="${kPath}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${animate ? 1 : 0}"/>
        ${liveX != null ? `<line class="split" x1="${liveX.toFixed(1)}" x2="${liveX.toFixed(1)}" y1="${padT - 10}" y2="${H - padB}"/>` : ''}
        <line class="cross" id="wl-idx-cross" x1="0" x2="0" y1="${padT}" y2="${H - padB}" style="display:none"/>`;
      box.querySelectorAll('.wl-idx-tag, .wl-idx-dot').forEach(n => n.remove());
      if (liveX != null) {
        box.insertAdjacentHTML('beforeend', `<span class="wl-idx-tag" style="left:${Math.max(0, liveX - 78).toFixed(0)}px;top:-6px">Backtest</span><span class="wl-idx-tag" style="left:${(liveX + 4).toFixed(0)}px;top:-6px;color:var(--accent)">Live</span>`);
      } else {
        box.insertAdjacentHTML('beforeend', '<span class="wl-idx-tag" style="left:0;top:-6px">Backtest</span>');
      }
      box.insertAdjacentHTML('beforeend', '<i class="wl-idx-dot" style="background:var(--brand-dark);display:none"></i><i class="wl-idx-dot" style="background:#98a2b3;display:none"></i>');
      if (animate && !REDUCED) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          svg.querySelectorAll('.ln').forEach((p, i) => { p.style.transition = `stroke-dashoffset 2.4s cubic-bezier(.45,.05,.2,1) ${i * 0.15}s`; p.style.strokeDashoffset = '0'; });
          svg.querySelector('.ar').style.opacity = '1';
        }));
      } else {
        svg.querySelectorAll('.ln').forEach(p => { p.style.strokeDashoffset = '0'; });
        svg.querySelector('.ar').style.opacity = '1';
      }
      geo = { x, y, W, H, padR };
    }

    onView(box, () => { drawn = true; draw(true); }, '0px 0px -20% 0px');
    let rt = 0;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (drawn) draw(false); }, 150); });

    function hover(e) {
      if (!geo) return;
      const r = box.getBoundingClientRect(), px = e.clientX - r.left;
      const tt = t0 + Math.min(1, Math.max(0, px / (geo.W - geo.padR))) * (t1 - t0);
      let lo = 0, hi = T.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] < tt) lo = m; else hi = m; }
      const i = tt - T[lo] < T[hi] - tt ? lo : hi;
      const cx = geo.x(T[i]);
      const cross = $('wl-idx-cross');
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.display = '';
      const [dk, ds] = box.querySelectorAll('.wl-idx-dot');
      dk.style.display = ''; dk.style.left = cx + 'px'; dk.style.top = geo.y(K[i]) + 'px';
      if (S[i] != null) { ds.style.display = ''; ds.style.left = cx + 'px'; ds.style.top = geo.y(S[i]) + 'px'; } else ds.style.display = 'none';
      const dt = new Date(T[i]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
      const isLive = tLive && T[i] >= tLive;
      tip.innerHTML = `<div>${dt} · ${isLive ? 'Live' : 'Backtest'}</div><div><b>Keyn</b> $${level(K[i])}</div>${S[i] != null ? `<div><b>S&amp;P 500</b> $${level(S[i])}</div>` : ''}`;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = Math.min(Math.max(cx, tw / 2), geo.W - tw / 2) + 'px';
      tip.style.top = Math.max(0, Math.min(geo.y(K[i]), S[i] != null ? geo.y(S[i]) : 1e9) - tip.offsetHeight - 16) + 'px';
    }
    box.addEventListener('pointermove', hover);
    box.addEventListener('pointerleave', () => {
      tip.hidden = true;
      const cross = $('wl-idx-cross'); if (cross) cross.style.display = 'none';
      box.querySelectorAll('.wl-idx-dot').forEach(n => { n.style.display = 'none'; });
    });
  }

  /* ── Market map ────────────────────────────────────────── */
  // 6 × 6 grid placed by hand so it packs without holes: [symbol, column, row, colSpan, rowSpan]
  const MAP_LAYOUT = [
    ['NVDA', 1, 1, 2, 3], ['AAPL', 3, 1, 2, 2], ['MSFT', 5, 1, 2, 2], ['GOOGL', 3, 3, 2, 2], ['AMZN', 5, 3, 2, 2],
    ['META', 1, 4, 2, 1], ['AVGO', 1, 5, 2, 1], ['TSLA', 3, 5, 1, 2], ['JPM', 4, 5, 1, 1], ['LLY', 5, 5, 1, 1], ['V', 6, 5, 1, 1],
    ['WMT', 1, 6, 1, 1], ['ORCL', 2, 6, 1, 1], ['XOM', 4, 6, 1, 1], ['MA', 5, 6, 1, 1], ['NFLX', 6, 6, 1, 1],
  ];
  function tileColor(p) {
    if (p == null || !isFinite(p)) return ['#e4e7ec', true];
    const k = Math.max(-1, Math.min(1, p / 3));
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const grey = [208, 213, 221], green = [13, 146, 99], red = [217, 45, 32];
    const c = k >= 0 ? mix(grey, green, Math.pow(k, 0.7)) : mix(grey, red, Math.pow(-k, 0.7));
    return [`rgb(${c.join(',')})`, Math.abs(k) < 0.2];
  }
  async function initMap() {
    const box = $('wl-map');
    let first = true, last = {};
    async function load(cards) {
      if (!cards) return;
      const html = MAP_LAYOUT.map(([s, c, r, cs, rs], i) => {
        const q = cards[s] || {}, [bg, darkText] = tileColor(q.changePct);
        const sm = cs * rs === 1;
        return `<a class="wl-tile${sm ? ' sm' : ''}${darkText ? ' dark-text' : ''}" data-sym="${s}" href="${stockURL(s)}"
          style="grid-area:${r} / ${c} / span ${rs} / span ${cs};--tile:${bg};--d:${(i * 0.035).toFixed(3)}s"
          aria-label="${s} ${q.changePct != null ? pct(q.changePct) : ''}"><b>${s}</b><span>${q.changePct != null ? pct(q.changePct) : '–'}</span></a>`;
      }).join('');
      if (first) {
        box.innerHTML = html;
        first = false;
        onView(box, () => box.classList.add('is-in'));
      } else {
        MAP_LAYOUT.forEach(([s]) => {
          const q = cards[s], el = box.querySelector(`[data-sym="${s}"]`);
          if (!q || !el || q.changePct === last[s]) return;
          const [bg, darkText] = tileColor(q.changePct);
          el.style.setProperty('--tile', bg);
          el.classList.toggle('dark-text', darkText);
          el.querySelector('span').textContent = pct(q.changePct);
          el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
        });
      }
      MAP_LAYOUT.forEach(([s]) => { last[s] = cards[s] && cards[s].changePct; });
    }
    const cards = await cardsP;
    if (!cards || !MAP.some(s => cards[s] && cards[s].changePct != null)) {
      box.innerHTML = '<p class="wl-fine" style="grid-column:1/-1;grid-row:1/-1;align-self:center;text-align:center">Live prices are unavailable right now.</p>';
      return;
    }
    load(cards);
    // keep the tiles live while the page is open and visible
    setInterval(() => {
      if (document.hidden) return;
      settle(getJSON('/api/cards?symbols=' + encodeURIComponent(MAP.join(',')))).then(load);
    }, 60000);
  }

  /* ── Portfolio mock (illustrative weights, live scores) ── */
  async function initPortfolio() {
    const rows = $('wl-pf-rows'), out = $('wl-pf-score');
    const cards = await cardsP;
    const held = PORTFOLIO.filter(([s]) => cards && cards[s] && cards[s].score != null);
    if (!held.length) { $('wl-pf').hidden = true; return; }
    const total = held.reduce((t, [, w]) => t + w, 0);
    rows.innerHTML = held.map(([s, w], i) => {
      const q = cards[s];
      return `<div class="wl-pf-row">
        <span class="wl-srow-co"><div><b>${esc(s)}</b><span>${esc(q.name || '')}</span></div></span>
        <span class="wl-pf-wc"><span class="wl-pf-w"><i style="--w:${(w / held[0][1] * 100).toFixed(1)}%;--d:${(i * 0.08).toFixed(2)}s"></i></span><em>${Math.round(w / total * 100)}%</em></span>
        <span class="wl-pill ${scoreTier(q.score)}">${q.score}</span></div>`;
    }).join('');
    const avg = held.reduce((t, [s, w]) => t + cards[s].score * w, 0) / total;
    onView($('wl-pf'), () => {
      $('wl-pf').classList.add('is-in');
      if (REDUCED) { out.textContent = avg.toFixed(1); return; }
      const start = performance.now();
      const step = now => {
        const k = Math.min(1, (now - start) / 1400), e = 1 - Math.pow(1 - k, 3);
        out.textContent = (avg * e).toFixed(1);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  /* ── Boot ──────────────────────────────────────────────── */
  initChrome();
  // fade the field toward the copy side so the headline stays crisp
  const field = window.keynField || function () {};
  field($('wl-hero-field'), {
    mask: (u, v, w) => w >= 1080
      ? Math.min(1, Math.max(0, (u - 0.28) * 1.6)) * Math.min(1, (1 - v) * 3)
      : Math.min(1, Math.max(0, (v - 0.42) * 3)) * Math.min(1, (1 - v) * 4),
  });
  field($('wl-final-field'), { gap: 28, mask: (u, v) => { const dx = u - 0.5, dy = v - 0.5; return Math.min(1, Math.max(0, Math.sqrt(dx * dx + dy * dy) * 2.4 - 0.25)); } });
  field($('wl-green-field'), { gap: 30, ink: 'rgba(11,15,20,0.16)', hi: '#ffffff', hiAlpha: 1, mask: u => Math.min(1, Math.max(0.15, (u - 0.1) * 1.4)) });
  initSearch();
  initDial();
  initCounters();
  initTools();
  [initHero, initAsOf, initTape, initBeat, initScreener, initIndex, initMap, initPortfolio]
    .forEach(fn => fn().catch(e => console.warn('[welcome]', fn.name, e)));
})();
