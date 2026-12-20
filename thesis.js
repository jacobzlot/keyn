/**
 * Keyn thesis page (thesis.html), after keyn-community.js:
 *   thesis.html             pick a stock, or continue a draft
 *   thesis.html?s=NVDA      write: sections, valuation builder, call and target; drafts autosave
 *   thesis.html?id=12       read a posted thesis: tracking vs target and the S&P 500, updates
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { esc, money, pct, tone, date, pill, label, horizon } = KC;
  const params = new URLSearchParams(location.search);
  const cleanSym = s => String(s || '').toUpperCase().replace(/^\$/, '').replace(/[^A-Z0-9.\-]/g, '').slice(0, 10);
  const SECTIONS = ['case', 'business', 'valuation', 'catalysts', 'risks'];
  const SECTION_NAMES = { case: 'The case', business: 'Business and edge', valuation: 'Valuation', catalysts: 'Catalysts',
                          risks: 'Risks, and what would prove me wrong' };
  const SEC_MAX = 4000;
  const SC = ['bear', 'base', 'bull'];
  const KEYS = ['years', 'growth', 'margin', 'pe', 'shares'];
  const KEY_NAMES = { years: 'years', growth: 'revenue growth', margin: 'net margin', pe: 'exit P/E', shares: 'share count change' };
  const YEARS = { 90: 0.25, 180: 0.5, 365: 1 };
  const SCORE_LBL = s => s >= 9 ? 'Strong Buy' : s === 8 ? 'Buy' : s >= 4 ? 'Hold' : s === 3 ? 'Sell' : 'Strong Sell';

  // ── Small helpers ──────────────────────────────────────────────────────────
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* private mode */ } },
  };
  const LOCAL = s => 'keyn_thesis_draft:' + s;
  const getJSON = url => fetch(url, { headers: { Accept: 'application/json' } }).then(r => r.ok ? r.json() : null).catch(() => null);
  /** A plain number from user text ("1,234.5", "25x", "12%"), or null. */
  const num = v => {
    const s = String(v == null ? '' : v).replace(/[$,%x×\s]/gi, '');
    if (s === '' || s === '-' || s === '.') return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  };
  /** Millions from user text: plain numbers are millions; K, M, B and T suffixes read as written. */
  const millions = v => {
    const m = String(v == null ? '' : v).replace(/[$,\s]/g, '').match(/^(\d*\.?\d+)([kmbt])?$/i);
    if (!m) return null;
    const n = parseFloat(m[1]) * { k: 0.001, m: 1, b: 1000, t: 1e6 }[(m[2] || 'm').toLowerCase()];
    return isFinite(n) && n > 0 ? n : null;
  };
  const fmtM = n => n == null ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : n >= 10 ? 1 : 3 });
  const round = (n, dp = 1) => n == null || !isFinite(n) ? null : +n.toFixed(dp);
  const big = d => d == null || !isFinite(d) ? '–' : Math.abs(d) >= 1e12 ? '$' + (d / 1e12).toFixed(2) + 'T'
    : Math.abs(d) >= 1e9 ? '$' + (d / 1e9).toFixed(1) + 'B' : Math.abs(d) >= 1e6 ? '$' + (d / 1e6).toFixed(0) + 'M' : money(d);
  const agoText = iso => { const a = KC.ago(iso); return a === 'now' ? 'just now' : /^\d/.test(a) ? a + ' ago' : 'on ' + a; };
  const median = xs => { const v = xs.filter(x => x != null && isFinite(x)).sort((a, b) => a - b); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null; };

  /** Implied price for one scenario: {revenue, eps, price} or null when an input is missing. */
  function implied(start, s) {
    if ([start.revenue, start.shares, s.years, s.growth, s.margin, s.pe].some(v => v == null)) return null;
    const revenue = start.revenue * Math.pow(1 + s.growth / 100, s.years);
    const shares = start.shares * Math.pow(1 + (s.shares || 0) / 100, s.years);
    if (!(shares > 0)) return null;
    const eps = revenue * s.margin / 100 / shares;
    return { revenue, eps, price: Math.max(eps * s.pe, 0) };
  }

  const tid = parseInt(params.get('id'), 10);
  const sym = cleanSym(params.get('s'));
  if (tid > 0) readMode(tid);
  else if (sym) composeMode(sym);
  else pickMode();

  // ═══ Pick a stock ════════════════════════════════════════════════════════════
  async function pickMode() {
    $('th-pick').hidden = false;
    $('th-pick-form').addEventListener('submit', e => {
      e.preventDefault();
      const v = cleanSym($('th-pick-in').value.trim());
      if (v) location.href = 'thesis.html?s=' + encodeURIComponent(v);
    });
    $('th-pick-in').focus();
    const drafts = new Map();
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('keyn_thesis_draft:')) {
        const d = store.get(k);
        if (d) drafts.set(k.slice(18), { symbol: k.slice(18), updatedAt: d.savedAt, call: d.call, excerpt: (d.sections && d.sections.case) || '' });
      }
    }
    if (KC.signedIn()) {
      try { (await KC.api('/api/theses/drafts')).drafts.forEach(d => drafts.set(d.symbol, d)); } catch (e) { /* local ones still show */ }
    }
    const list = [...drafts.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (!list.length) return;
    $('th-drafts').innerHTML = list.map(d => `<a href="thesis.html?s=${encodeURIComponent(d.symbol)}">
      <span class="th-dsym">$${esc(d.symbol)}</span><span class="th-dx">${d.call ? pill(d.call) + ' ' : ''}${esc(d.excerpt || 'No text yet')}</span>
      <span class="cm-muted">${d.updatedAt ? esc(KC.ago(d.updatedAt)) : ''}</span></a>`).join('');
    $('th-drafts-card').hidden = false;
  }

  // ═══ Write a thesis ══════════════════════════════════════════════════════════
  function composeMode(sym) {
    document.title = 'Keyn – Thesis for ' + sym;
    $('th-sym').textContent = ' for $' + sym;
    $('th-back').href = KC.stockUrl(sym); $('th-back').textContent = 'Back to ' + sym;
    $('th-q-link').href = KC.stockUrl(sym);
    $('th-compose').hidden = false;

    const form = $('th-form'), tg = $('th-tg'), hz = $('th-hz'), go = $('th-go'), err = $('th-err');
    const sec = k => $('th-s-' + k);
    let call = null, price = null, ratedToday = false, targetManual = false, results = {};
    let ready = false, dirty = false, posted = false, saveT = null, defaults = null, anonSet = false;

    // build the scenario inputs and output cells
    document.querySelectorAll('#th-sc tbody tr').forEach(tr => {
      SC.forEach(s => {
        const td = document.createElement('td');
        td.className = s;
        if (tr.dataset.k) {
          const k = tr.dataset.k;
          td.innerHTML = `<input class="cm-input" inputmode="decimal" autocomplete="off" data-sc="${s}" data-k="${k}" aria-label="${s[0].toUpperCase() + s.slice(1)} ${KEY_NAMES[k]}">`;
        } else td.dataset.out = s;
        tr.appendChild(td);
      });
    });
    const inp = (s, k) => form.querySelector(`input[data-sc="${s}"][data-k="${k}"]`);

    // ── Reading the form ──
    const target = () => { const v = num(tg.value); return v == null ? null : v; };
    const start = () => { const r = millions($('th-rev').value), s = millions($('th-sh').value); return { revenue: r ? r * 1e6 : null, shares: s ? s * 1e6 : null }; };
    const scenario = s => Object.fromEntries(KEYS.map(k => [k, num(inp(s, k).value)]));
    const sections = () => Object.fromEntries(SECTIONS.map(k => [k, sec(k).value]));

    function snapshot() {
      return { v: 1, call, horizon: +hz.value, target: tg.value, targetManual, anonymous: $('th-anon').checked,
               sections: sections(), start: { revenue: $('th-rev').value, shares: $('th-sh').value },
               scenarios: Object.fromEntries(SC.map(s => [s, Object.fromEntries(KEYS.map(k => [k, inp(s, k).value]))])),
               savedAt: new Date().toISOString() };
    }
    function apply(d) {
      if (!d || typeof d !== 'object') return;
      if (['buy', 'hold', 'sell'].includes(d.call)) setCall(d.call, true);
      if ([90, 180, 365].includes(+d.horizon)) hz.value = String(d.horizon);
      SECTIONS.forEach(k => { if (d.sections && typeof d.sections[k] === 'string') sec(k).value = d.sections[k]; });
      if (d.start) { $('th-rev').value = d.start.revenue || ''; $('th-sh').value = d.start.shares || ''; }
      SC.forEach(s => KEYS.forEach(k => { const v = d.scenarios && d.scenarios[s] && d.scenarios[s][k]; if (v != null) inp(s, k).value = v; }));
      if (typeof d.target === 'string') tg.value = d.target;
      targetManual = !!d.targetManual;
      if (typeof d.anonymous === 'boolean') { $('th-anon').checked = d.anonymous; anonSet = true; }
    }
    const hasNumbers = d => d && ((d.start && (d.start.revenue || d.start.shares)) ||
      SC.some(s => KEYS.some(k => k !== 'years' && d.scenarios && d.scenarios[s] && String(d.scenarios[s][k] || '') !== '')));

    // ── Defaults from the stock's data ──
    function defaultsFrom(st) {
      if (!st) return null;
      const f = st.fundamentals || {}, q = st.quote || {};
      const annual = (st.financials || []).filter(r => r.period_type === 'A').sort((a, b) => String(b.period_end).localeCompare(String(a.period_end)));
      const a0 = annual[0] || {}, a1 = annual[1] || {};
      const revenue = f.revenue_ttm || a0.revenue || null;
      let margin = f.net_margin != null ? f.net_margin * 100
        : f.net_income_ttm != null && f.revenue_ttm ? f.net_income_ttm / f.revenue_ttm * 100
        : a0.net_income != null && a0.revenue ? a0.net_income / a0.revenue * 100 : null;
      const shares = q.shares_out || f.shares_out || a0.shares_out || null;
      let growth = f.revenue_growth != null ? f.revenue_growth * 100 : a0.revenue && a1.revenue ? (a0.revenue / a1.revenue - 1) * 100 : null;
      let shareChg = a0.shares_out && a1.shares_out ? (a0.shares_out / a1.shares_out - 1) * 100 : null;
      const eps = f.eps_ttm || q.eps_ttm;
      const pe = q.pe_ttm || (q.price && eps > 0 ? q.price / eps : null);
      if (margin != null && (margin < -100 || margin > 100)) margin = null;
      if (growth != null) growth = Math.max(-50, Math.min(150, growth));
      if (shareChg != null) shareChg = Math.max(-10, Math.min(10, shareChg));
      const base = { growth: round(growth), margin: round(margin), pe: pe > 0 && pe < 1000 ? round(pe) : null, shares: round(shareChg == null ? 0 : shareChg) };
      const spread = g => Math.max(5, Math.abs(g) * 0.5);
      const bear = { growth: growth == null ? null : round(growth - spread(growth)), margin: margin == null ? null : round(margin > 0 ? margin * 0.8 : margin - 5),
                     pe: base.pe == null ? null : round(base.pe * 0.75), shares: base.shares };
      const bull = { growth: growth == null ? null : round(growth + spread(growth)), margin: margin == null ? null : round(margin > 0 ? Math.min(margin * 1.15, 95) : margin + 5),
                     pe: base.pe == null ? null : round(base.pe * 1.25), shares: base.shares };
      return { revenue: revenue ? revenue / 1e6 : null, shares: shares ? shares / 1e6 : null, margin, growth, pe, eps,
               scenarios: { bear, base, bull }, any: !!(revenue || shares || margin != null || pe) };
    }
    function fillDefaults() {
      const d = defaults || { scenarios: {} };
      $('th-rev').value = d.revenue ? fmtM(d.revenue) : '';
      $('th-sh').value = d.shares ? fmtM(d.shares) : '';
      SC.forEach(s => ['growth', 'margin', 'pe', 'shares'].forEach(k => {
        const v = d.scenarios[s] && d.scenarios[s][k];
        inp(s, k).value = v == null ? '' : String(v);
      }));
      setYears(true);
    }
    function setYears(force, prev) {
      const y = YEARS[+hz.value] || 1;
      SC.forEach(s => { const el = inp(s, 'years'); if (force || el.value === '' || (prev != null && num(el.value) === prev)) el.value = String(y); });
    }
    function renderFacts() {
      const d = defaults;
      const bits = [];
      if (price) bits.push(`Today <b>${money(price)}</b>`);
      if (d && d.pe) bits.push(`P/E <b>${d.pe.toFixed(1)}</b>`);
      if (d && d.margin != null) bits.push(`Net margin <b>${d.margin.toFixed(1)}%</b>`);
      if (d && d.growth != null) bits.push(`Revenue growth <b>${pct(d.growth)}</b>`);
      $('th-facts').innerHTML = bits.map(b => `<span>${b}</span>`).join('') +
        (d && d.any ? '<span>Bear and bull start as simple spreads around today\'s numbers. Make them yours.</span>'
          : '<span>We don\'t have this company\'s financials here. Type your own numbers to use the builder.</span>');
    }

    // ── Recompute the builder, target and checks ──
    function recompute() {
      const st = start();
      results = {};
      SC.forEach(s => { results[s] = implied(st, scenario(s)); });
      const cell = (o, s) => form.querySelector(`tr[data-o="${o}"] td[data-out="${s}"]`);
      SC.forEach(s => {
        const r = results[s], up = r && price ? (r.price / price - 1) * 100 : null;
        cell('revenue', s).textContent = r ? big(r.revenue) : '–';
        cell('eps', s).textContent = r ? (r.eps < 0 ? '-' : '') + money(Math.abs(r.eps)) : '–';
        cell('price', s).textContent = r ? money(r.price) : '–';
        cell('upside', s).innerHTML = up == null ? '–' : `<span class="${tone(up)}">${pct(up)}</span>`;
      });
      renderRange();
      syncTarget();
      check();
    }
    function renderRange() {
      const el = $('th-range'), pts = SC.map(s => results[s] && results[s].price).filter(v => v != null);
      if (!price || pts.length < 2) { el.hidden = true; return; }
      const lo = Math.min(price, ...pts), hi = Math.max(price, ...pts), span = hi - lo || 1;
      const x = v => ((v - lo) / span * 100).toFixed(2) + '%';
      const col = { bear: '#b42318', base: '#101828', bull: '#087a32' };
      const marks = SC.filter(s => results[s]).map(s => ({ k: s, name: s[0].toUpperCase() + s.slice(1), v: results[s].price }))
        .concat([{ k: 'now', name: 'Today', v: price }]).sort((a, b) => a.v - b.v);
      el.innerHTML = '<div class="th-range-bar"><div class="th-range-line"></div>' + marks.map(m =>
        `<i class="${m.k === 'now' ? 'now' : ''}" style="left:${x(m.v)};--c:${col[m.k] || '#101828'}" title="${m.name} ${money(m.v)}"></i>`).join('') +
        '</div><div class="th-range-k">' + marks.map(m => `<span class="${m.k}" style="--c:${col[m.k] || '#101828'}">${m.name} <b>${money(m.v)}</b></span>`).join('') + '</div>';
      el.hidden = false;
    }
    function syncTarget() {
      const b = results.base;
      if (!targetManual) tg.value = b && b.price > 0 ? b.price.toFixed(2) : '';
      const ub = $('th-use-base');
      ub.hidden = !(targetManual && b && b.price > 0 && Math.abs((target() || 0) - b.price) > 0.005);
      if (!ub.hidden) ub.textContent = `Use base ${money(b.price)}`;
    }
    function dirError() {
      const t = target();
      if (t == null || !price) return '';
      if (call === 'buy' && t <= price) return 'A Buy needs a target above today\'s price, or leave it blank.';
      if (call === 'sell' && t >= price) return 'A Sell needs a target below today\'s price, or leave it blank.';
      return '';
    }
    function check() {
      const t = target(), s = sections();
      const up = $('th-up'), de = dirError();
      up.className = de ? 'th-warn-inline' : (t && price ? tone(t - price) : '');
      up.textContent = de || (t && price ? pct((t / price - 1) * 100) + ' from today' + (!targetManual && results.base ? ', from your base case' : '') : '');
      let over = false;
      SECTIONS.forEach(k => {
        const n = s[k].length, c = form.querySelector(`[data-count="${k}"]`);
        c.textContent = n.toLocaleString('en-US') + ' / 4,000'; c.classList.toggle('over', n > SEC_MAX);
        over = over || n > SEC_MAX;
      });
      const why = ratedToday ? `You rated ${sym} today. You can post a new call tomorrow, and your draft is kept.`
        : !call ? 'Choose Buy, Hold or Sell.' : !s.case.trim() ? 'Write the case.' : over ? 'A section is over 4,000 characters.'
        : de ? de : !price ? 'Waiting for a live price.' : !$('th-ok').checked ? 'Confirm that it is permanent.' : '';
      $('th-go-why').textContent = why;
      go.disabled = !!why;
    }

    // ── Drafts ──
    function setSaved(text, cls) { const el = $('th-saved'); el.textContent = text; el.className = 'th-saved' + (cls ? ' ' + cls : ''); }
    function changed() {
      if (!ready || posted) return;
      dirty = true;
      clearTimeout(saveT); saveT = setTimeout(save, 1200);
    }
    async function save() {
      if (!dirty || posted) return;
      dirty = false;
      const snap = snapshot();
      if (KC.signedIn()) {
        setSaved('Saving…');
        try {
          await KC.api('/api/theses/drafts/' + encodeURIComponent(sym), { method: 'PUT', body: { data: snap } });
          store.del(LOCAL(sym));
          setSaved('Draft saved', 'ok');
          $('th-saved').title = 'Saved to your account at ' + new Date().toLocaleTimeString();
          $('th-discard').hidden = false;
          return;
        } catch (x) {
          if (x.status !== 401) {
            store.set(LOCAL(sym), snap);
            const retry = !x.status || x.status >= 500 || x.status === 429;
            setSaved(retry ? 'Couldn\'t reach your account. Saved on this device for now.' : KC.errMsg(x), 'err');
            if (retry) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 15000); }
            return;
          }
        }
      }
      setSaved(store.set(LOCAL(sym), snap) ? 'Draft saved on this device' : 'Couldn\'t save the draft', store.get(LOCAL(sym)) ? 'ok' : 'err');
      $('th-discard').hidden = false;
    }
    async function loadDraft() {
      const local = store.get(LOCAL(sym));
      let server = null;
      if (KC.signedIn()) {
        try {
          const d = await KC.api('/api/theses/drafts/' + encodeURIComponent(sym));
          if (d.draft) server = Object.assign({}, d.draft, { savedAt: d.updatedAt || d.draft.savedAt });
        } catch (e) { /* fall back to this device */ }
      }
      if (local && (!server || String(local.savedAt) > String(server.savedAt))) return { draft: local, push: KC.signedIn() };
      return { draft: server, push: false };
    }
    // a draft typed moments before leaving is kept on this device; the next visit sends it on
    window.addEventListener('pagehide', () => { if (dirty && !posted) store.set(LOCAL(sym), snapshot()); });
    $('th-discard').addEventListener('click', async () => {
      if (!confirm('Discard this draft? This can\'t be undone.')) return;
      posted = true; clearTimeout(saveT);
      store.del(LOCAL(sym));
      if (KC.signedIn()) { try { await KC.api('/api/theses/drafts/' + encodeURIComponent(sym), { method: 'DELETE' }); } catch (e) { /* gone or offline */ } }
      location.reload();
    });

    // ── Wiring ──
    function setCall(v, quiet) {
      call = v;
      form.querySelectorAll('.cm-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      check(); if (!quiet) changed();
    }
    form.querySelectorAll('.cm-seg button').forEach(b => b.addEventListener('click', () => setCall(b.dataset.v)));
    let prevYears = YEARS[+hz.value];
    hz.addEventListener('change', () => { setYears(false, prevYears); prevYears = YEARS[+hz.value]; recompute(); changed(); });
    SECTIONS.forEach(k => sec(k).addEventListener('input', () => {
      const ta = sec(k); ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 640) + 'px';
      check(); changed();
    }));
    form.querySelectorAll('#th-vb input').forEach(el => el.addEventListener('input', () => { recompute(); changed(); }));
    tg.addEventListener('input', () => { targetManual = true; syncTarget(); check(); changed(); });
    $('th-use-base').addEventListener('click', () => { targetManual = false; recompute(); changed(); });
    $('th-vb-reset').addEventListener('click', () => { fillDefaults(); recompute(); changed(); });
    $('th-ok').addEventListener('change', check);
    $('th-anon').addEventListener('change', () => { anonSet = true; changed(); });
    // Enter in a field must never post a permanent thesis
    form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });

    // ── Load: draft first (so nothing typed is overwritten), then the stock's numbers ──
    const stockP = getJSON('/api/stock/' + encodeURIComponent(sym));
    setYears(true);
    check();
    (async () => {
      const timeout = new Promise(res => setTimeout(() => res({ draft: null, push: false }), 5000));
      const { draft, push } = await Promise.race([loadDraft(), timeout]);
      if (draft) {
        apply(draft);
        setSaved(draft.savedAt ? 'Draft saved ' + agoText(draft.savedAt) : 'Draft restored', 'ok');
        $('th-discard').hidden = false;
        SECTIONS.forEach(k => sec(k).dispatchEvent(new Event('input')));
      }
      ready = true;
      if (push) { dirty = true; save(); }
      recompute();
      defaults = defaultsFrom(await stockP);
      if (!hasNumbers(draft)) fillDefaults();
      renderFacts(); recompute();
    })();

    KC.me().then(m => { if (m && !anonSet) $('th-anon').checked = !!(m.settings && m.settings.ratingsAnonymous); });

    // ── Sidebar ──
    let ctx = null;
    KC.quote(sym).then(q => {
      if (!q) {
        stockP.then(st => { err.textContent = st ? 'No live price right now. Try again in a minute.' : `We couldn't find ${sym}. Check the ticker.`; });
        return;
      }
      price = q.price;
      $('th-q-name').textContent = q.name || sym;
      $('th-q-px').textContent = money(price);
      $('th-q-ch').innerHTML = `<b class="${tone(q.changePct)}">${pct(q.changePct, true, 2)}</b> <span class="cm-muted">today</span>`;
      $('th-today').innerHTML = `<b>${money(price)}</b> <span class="cm-muted">per share</span>`;
      renderFacts(); recompute(); renderContext();
    }).catch(() => {});

    KC.api('/api/ratings?symbol=' + encodeURIComponent(sym), { auth: KC.signedIn() }).then(d => {
      const c = d.counts || {};
      $('th-cons').innerHTML = d.members
        ? `<span class="cm-cr-verdict ${d.consensus}" style="font-size:22px">${label(d.consensus)}</span>
           <div style="margin-top:6px">${c.buy} Buy · ${c.hold} Hold · ${c.sell} Sell${d.avgTarget ? ` · avg target <b style="color:var(--text)">${money(d.avgTarget)}</b>` : ''}</div>`
        : 'No member ratings yet. Yours would be the first.';
      if (d.mine) {
        $('th-mine-card').hidden = false;
        const o = d.mine.outcome;
        $('th-mine').innerHTML = `${pill(d.mine.rating)} <span class="cm-muted">${date(d.mine.createdAt)}</span>${d.mine.priceTarget ? ` · target <b>${money(d.mine.priceTarget)}</b>` : ''}` +
          (o ? `<div style="margin-top:6px" class="cm-sub">Since then <b class="${tone(o.return)}">${pct(o.return)}</b> vs S&amp;P 500 <b class="${tone(o.benchReturn)}">${pct(o.benchReturn)}</b></div>` : '') +
          (d.mine.thesisId ? `<div style="margin-top:8px"><a class="th-link" href="thesis.html?id=${d.mine.thesisId}">Read your thesis</a></div>` : '');
        if (Date.now() - new Date(d.mine.createdAt) < 864e5) { ratedToday = true; check(); }
      }
    }).catch(() => { $('th-cons').textContent = 'Member ratings are unavailable right now.'; });

    Promise.all([stockP, getJSON('/api/score/' + encodeURIComponent(sym)), getJSON(`/api/stock/${encodeURIComponent(sym)}/moat`),
                 getJSON(`/api/stock/${encodeURIComponent(sym)}/phase`)])
      .then(([st, score, moat, phase]) => { ctx = { st, score, moat, phase }; renderContext(); });

    function renderContext() {
      if (!ctx) return;
      const { st, score, moat, phase } = ctx, rows = [];
      const add = fn => { try { const r = fn(); if (r) rows.push(r); } catch (e) { /* that piece is optional */ } };
      add(() => score && score.s ? ['Keyn Score', `${score.s} / 10`, SCORE_LBL(score.s)] : null);
      add(() => moat && moat.level ? ['Moat', esc(moat.level), moat.score != null ? `${Number(moat.score).toFixed(1)} of 10${moat.compare ? ' vs ' + esc(moat.compare) : ''}` : esc(moat.desc || '')] : null);
      add(() => phase && phase.name ? ['Phase', esc(phase.name), esc(phase.desc || '')] : null);
      const q = (st && st.quote) || {}, f = (st && st.fundamentals) || {};
      add(() => {
        const pe = q.pe_ttm;
        if (!(pe > 0)) return null;
        const peers = median((st.peers || []).map(p => p.pe_ttm).filter(v => v > 0 && v < 1000));
        return ['P/E', pe.toFixed(1), peers ? `Peers ${peers.toFixed(1)} (median of ${(st.peers || []).filter(p => p.pe_ttm > 0).length})` : 'No peer figure'];
      });
      add(() => {
        if (f.net_margin == null) return null;
        const pm = st.peer_margins;
        return ['Net margin', (f.net_margin * 100).toFixed(1) + '%', pm && pm.net_margin != null ? `${esc(pm.group || 'Peers')} median ${(pm.net_margin * 100).toFixed(1)}%` : 'No peer figure'];
      });
      add(() => {
        const c = st && st.analysts && st.analysts.consensus;
        if (!c || !c.target_mean) return null;
        const up = price ? (c.target_mean / price - 1) * 100 : null;
        return ['Wall Street avg target', money(c.target_mean), `${up != null ? `<span class="${tone(up)}">${pct(up)}</span> from today, ` : ''}${c.analysts ? c.analysts + ' analysts' : 'analyst consensus'}`];
      });
      $('th-ctx').innerHTML = rows.length ? rows.map(([l, v, s]) => `<div class="th-ctx-r"><span>${l}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div>`).join('')
        : '<p class="cm-sub" style="font-size:14px">No company data here yet. You can still write and post your thesis.</p>';
    }

    // ── Post ──
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (go.disabled) return;
      if (!KC.signedIn()) { dirty = true; save(); KC.needAccount('Log in to post your thesis'); return; }
      const t = target();
      err.textContent = '';
      if (tg.value.trim() && t == null) { err.textContent = 'Price target must be a number.'; return; }
      const de = dirError();
      if (de) { err.textContent = de; return; }
      const st = start(), sc = {};
      SC.forEach(s => { sc[s] = scenario(s); });
      const anyNum = st.revenue || st.shares || SC.some(s => ['growth', 'margin', 'pe', 'shares'].some(k => sc[s][k] != null));
      const s = sections();
      const payload = {
        symbol: sym, rating: call, priceTarget: t, horizonDays: +hz.value, anonymous: $('th-anon').checked, confirm: true,
        sections: Object.fromEntries(SECTIONS.map(k => [k, s[k].trim()])),
        scenarios: anyNum ? Object.assign({ start: { revenue: st.revenue, shares: st.shares, pe: defaults && defaults.pe ? round(defaults.pe, 2) : null,
                                                     margin: defaults && defaults.margin != null ? round(defaults.margin, 2) : null } }, sc) : null,
      };
      go.disabled = true; go.textContent = 'Posting…';
      try {
        const th = await KC.api('/api/theses', { method: 'POST', body: payload });
        posted = true; clearTimeout(saveT); store.del(LOCAL(sym));
        location.href = 'thesis.html?id=' + encodeURIComponent(th.id);
      } catch (x) {
        err.textContent = KC.errMsg(x);
        go.textContent = 'Post thesis';
        check();
      }
    });
  }

  // ═══ Read a posted thesis ════════════════════════════════════════════════════
  async function readMode(id) {
    $('th-read').hidden = false;
    let t;
    try { t = await KC.api('/api/theses/' + id, { auth: KC.signedIn() }); }
    catch (x) {
      $('th-r-msg').hidden = false;
      $('th-r-msg').innerHTML = x.status === 404 ? '<b>Thesis not found</b>Check the link, or <a href="thesis.html">build your own</a>.'
        : `<b>Couldn't load this thesis</b>${esc(KC.errMsg(x))}`;
      return;
    }
    const S = t.symbol;
    document.title = `Keyn – ${label(t.rating)} ${S}: a member thesis`;
    $('th-back').href = KC.stockUrl(S); $('th-back').textContent = 'Back to ' + S;
    $('th-r-chip').href = KC.stockUrl(S); $('th-r-chip').textContent = '$' + S;
    $('th-r-name').textContent = t.name || '';
    $('th-r-title').innerHTML = `<span class="${esc(t.rating)}">${label(t.rating)}</span> ${esc(S)}` +
      (t.priceTarget ? `, target ${money(t.priceTarget)}` : '');
    const by = t.by || {};
    const nm = by.handle ? `<a class="nm" href="${KC.profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<span class="nm">${esc(by.displayName)}</span>`;
    $('th-r-by').innerHTML = `${KC.avatar(by, { size: 28 })}${nm}${by.stars != null ? KC.stars(by.stars) : ''}
      <span>posted ${date(t.createdAt)}</span>${t.mine && by.anonymous ? '<span class="cm-pill firm" title="Only you can see this is yours">Anonymous</span>' : ''}`;
    const tUp = t.priceTarget ? (t.priceTarget / t.priceAt - 1) * 100 : null;
    const tr = t.tracking || {};
    $('th-r-keys').innerHTML = [
      ['Call', pill(t.rating), horizon(t.horizonDays)],
      ['Price when posted', money(t.priceAt), date(t.createdAt)],
      ['Price target', t.priceTarget ? money(t.priceTarget) : '–', tUp != null ? `<span class="${tone(tUp)}">${pct(tUp)}</span> from posting` : 'No target set'],
      ['Time frame ends', tr.end ? date(tr.end + 'T12:00:00') : '–', tr.replacedOn ? 'Replaced by a newer call' : tr.daysLeft ? `${tr.daysLeft} day${tr.daysLeft === 1 ? '' : 's'} left` : 'Ended'],
    ].map(([l, v, s]) => `<div class="th-key"><span class="cm-label">${l}</span><b>${v}</b><small>${s}</small></div>`).join('');
    $('th-r').hidden = false;

    renderTracking(t, null);
    KC.quote(S).then(q => { if (q) renderTracking(t, q); }).catch(() => {});
    renderBody(t);
    renderUpdates(t);
    renderAuthor(t);
    $('th-r-stock').href = KC.stockUrl(S); $('th-r-stock').textContent = 'Open ' + S;
    $('th-r-own').href = 'thesis.html?s=' + encodeURIComponent(S); $('th-r-own').textContent = 'Write your own thesis on ' + S;
    $('th-r-share').addEventListener('click', async () => {
      const url = location.origin + '/thesis.html?id=' + t.id;
      try { await navigator.clipboard.writeText(url); KC.toast('Link copied'); } catch (e) { prompt('Copy this link', url); }
    });
  }

  let chart = null;
  function renderTracking(t, q) {
    const tr = t.tracking, o = tr && tr.outcome, el = $('th-r-track'), S = t.symbol;
    // once there is a close since posting, everything reads from closes (what the call is scored on);
    // before that, the live price stands in
    const now = o ? o.endPrice : q && q.price ? q.price : null;
    const nowLbl = o ? (o.closed ? 'Final close' : 'Last close') : 'Now';
    const ret = o ? o.return : now ? (now / t.priceAt - 1) * 100 : null;
    const head = `<div class="cm-card-hd" style="margin-bottom:6px"><span class="cm-label">How it's playing out</span>
      <span class="cm-hint">${o ? (o.closed ? 'Final, ' : 'As of ') + date(o.endDay + 'T12:00:00') + ' close' : ''}</span></div>`;
    let vs = '';
    if (o) {
      vs = `S&amp;P 500 <b class="${tone(o.benchReturn)}">${pct(o.benchReturn)}</b> over the same days.`;
      if (o.excess != null) vs += ` As a ${label(t.rating)}, that's <b class="${tone(o.excess)}">${o.excess >= 0 ? 'ahead by' : 'behind by'} ${Math.abs(o.excess).toFixed(1)} pts</b>.`;
    }
    // price vs target: share of the way from the posting price to the target
    let tgt = '<p class="cm-sub" style="font-size:14px">No price target was set, so only the return is tracked.</p>';
    if (t.priceTarget) {
      const p = now != null ? (now - t.priceAt) / (t.priceTarget - t.priceAt) : null;
      const w = p == null ? 0 : Math.max(0, Math.min(1, p)) * 100;
      const hit = o && o.targetHit;
      tgt = `<div><div class="th-prog" role="img" aria-label="${hit ? 'Target hit' : Math.round(w) + '% of the way to the target'}"><i style="width:${hit ? 100 : w}%;--c:${hit || p >= 0 ? 'var(--accent)' : '#f04438'}"></i></div>
        <div class="th-prog-k"><span>Posted <b>${money(t.priceAt)}</b></span><span>${nowLbl} <b>${money(now)}</b></span><span>Target <b>${money(t.priceTarget)}</b></span></div>
        <div class="cm-hint" style="margin-top:4px">${hit ? 'The price reached the target inside the time frame.' : p == null ? '' : p < 0 ? 'Moving away from the target so far.' : `${Math.round(p * 100)}% of the way to the target.`}</div></div>`;
    }
    const pts = (tr && tr.points) || [];
    const chartHTML = pts.length >= 2
      ? `<div><div class="cm-legend"><span style="--c:${pts[pts.length - 1].v >= 0 ? '#0a9f3c' : '#d92d20'}">${esc(S)}</span><span style="--c:rgba(134,134,139,.9)">S&amp;P 500</span></div>
         <div class="cm-chart" id="th-r-chart" style="height:220px"></div></div>`
      : '<p class="th-note">The chart starts after the first market close since this thesis was posted.</p>';
    const days = tr ? `<div><div class="th-prog"><i style="width:${(tr.daysElapsed / tr.daysTotal * 100).toFixed(1)}%;--c:#475467"></i></div>
      <div class="th-prog-k"><span><b>${tr.daysElapsed}</b> of ${tr.daysTotal} days</span><span>${tr.replacedOn ? `Replaced by a newer call on ${date(tr.replacedOn + 'T12:00:00')}` : tr.daysLeft ? `<b>${tr.daysLeft}</b> day${tr.daysLeft === 1 ? '' : 's'} left` : 'Time frame ended'}</span><span>Ends ${date(tr.end + 'T12:00:00')}</span></div></div>` : '';
    el.innerHTML = head + `<div class="th-track-big ${tone(ret)}">${pct(ret)}</div>
      <div class="cm-chart-sub">${S} since posting${o ? '' : now ? ', at the live price' : ''}. ${vs}</div>
      <div class="th-track-rows">${tgt}${chartHTML}${days}</div>`;
    if (chart) { chart.destroy(); chart = null; }
    if (pts.length >= 2) {
      chart = KC.lineChart($('th-r-chart'), { points: pts, label: p => p.posted ? `Posted at ${money(p.p)}`
        : `${date(p.d + 'T12:00:00')} · ${money(p.p)} · ${S} ${pct(p.v)} · S&P 500 ${pct(p.b)}` });
    }
  }

  function scenariosHTML(sc) {
    if (!sc || !sc.base) return '';
    const row = (lbl, f) => `<tr><td>${lbl}</td>${SC.map(s => `<td>${sc[s] ? f(sc[s]) : '–'}</td>`).join('')}</tr>`;
    const v = (x, suf = '', dp = 1) => x == null ? '–' : (+x).toFixed(dp).replace(/\.0+$/, '') + suf;
    const st = sc.start || {};
    return `<div class="th-vb" style="margin-top:14px">
      <span class="cm-label">Valuation scenarios</span>
      <table class="th-sc read"><thead><tr><th>Assumption</th><th class="bear">Bear</th><th class="base">Base</th><th class="bull">Bull</th></tr></thead><tbody>
        ${row('Years', s => v(s.years, '', 2))}${row('Revenue growth a year', s => v(s.growth, '%'))}${row('Net margin at the end', s => v(s.margin, '%'))}
        ${row('Exit P/E', s => v(s.pe))}${row('Share count change a year', s => v(s.shares, '%'))}
        <tr class="out px"><td>Implied price</td>${SC.map(s => `<td>${sc[s] && sc[s].price != null ? money(sc[s].price) : '–'}</td>`).join('')}</tr>
        <tr class="out"><td>vs price when posted</td>${SC.map(s => `<td>${sc[s] && sc[s].upside != null ? `<span class="${tone(sc[s].upside)}">${pct(sc[s].upside)}</span>` : '–'}</td>`).join('')}</tr>
      </tbody></table>
      <div class="th-facts">${st.revenue ? `<span>Revenue <b>${big(st.revenue)}</b></span>` : ''}${st.shares ? `<span>Shares <b>${fmtM(st.shares / 1e6)}M</b></span>` : ''}
        ${st.price ? `<span>Price <b>${money(st.price)}</b></span>` : ''}${st.pe ? `<span>P/E <b>${(+st.pe).toFixed(1)}</b></span>` : ''}${st.margin != null ? `<span>Net margin <b>${(+st.margin).toFixed(1)}%</b></span>` : ''}<span>when posted</span></div>
    </div>`;
  }

  function renderBody(t) {
    const s = t.sections || {};
    $('th-r-body').innerHTML = SECTIONS.filter(k => s[k] || (k === 'valuation' && t.scenarios)).map(k =>
      `<section><h2>${SECTION_NAMES[k]}</h2>${s[k] ? `<div class="th-text">${KC.linkify(s[k])}</div>` : ''}${k === 'valuation' ? scenariosHTML(t.scenarios) : ''}</section>`).join('');
  }

  function renderUpdates(t) {
    const list = $('th-r-upd'), ups = (t.updates || []).slice().reverse();
    const draw = () => {
      $('th-r-upd-n').textContent = ups.length ? `${ups.length} update${ups.length === 1 ? '' : 's'}` : '';
      list.innerHTML = ups.length ? ups.map(u => {
        const ch = u.priceAt ? (u.priceAt / t.priceAt - 1) * 100 : null;
        return `<div class="th-upd"><div style="min-width:0"><div class="th-upd-hd"><b>${date(u.createdAt)}</b>
          ${u.priceAt ? `<span>${esc(t.symbol)} ${money(u.priceAt)} <span class="${tone(ch)}">(${pct(ch)} since posting)</span></span>` : ''}</div>
          <div class="th-text">${KC.linkify(u.body)}</div></div></div>`;
      }).join('') : `<p class="cm-sub" style="font-size:14px">${t.mine ? 'No updates yet. Add one when results, news or your view change.' : 'No updates from the author yet.'}</p>`;
    };
    draw();
    if (!t.mine) return;
    const f = $('th-r-upd-form'), ta = $('th-r-upd-in'), n = $('th-r-upd-count'), e = $('th-r-upd-err');
    const max = (t.limits && t.limits.update) || 1000;
    f.hidden = false;
    ta.addEventListener('input', () => { n.textContent = ta.value.length + ' / ' + max; n.classList.toggle('over', ta.value.length > max); });
    f.addEventListener('submit', ev => {
      ev.preventDefault();
      const body = ta.value.trim();
      e.textContent = '';
      if (!body) { e.textContent = 'Write the update first.'; return; }
      if (body.length > max) { e.textContent = `Updates are up to ${max} characters.`; return; }
      const m = KC.modal(`<div class="cm-dialog-hd"><div><div class="cm-h3">Post this update?</div>
          <p class="cm-sub" style="margin-top:6px;font-size:14.5px;line-height:1.5">Updates are dated and permanent. They can't be edited or deleted.</p></div>${KC.X}</div>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="cm-btn" data-close>Cancel</button>
        <button type="button" class="cm-btn ink" data-yes>Post update</button></div>`);
      m.el.querySelector('[data-yes]').addEventListener('click', async () => {
        m.close();
        $('th-r-upd-go').disabled = true;
        try {
          const u = await KC.api(`/api/theses/${t.id}/updates`, { method: 'POST', body: { body, confirm: true } });
          ups.unshift(u); ta.value = ''; ta.dispatchEvent(new Event('input')); draw();
          KC.toast('Update posted');
        } catch (x) { e.textContent = KC.errMsg(x); }
        $('th-r-upd-go').disabled = false;
      });
    });
  }

  function renderAuthor(t) {
    const by = t.by || {}, el = $('th-r-author');
    if (!by.handle) {
      el.innerHTML = `<div style="display:flex;gap:12px;align-items:center">${KC.avatar(by, { size: 44 })}<div><b>${esc(by.displayName)}</b>
        <div class="cm-sub" style="font-size:13.5px;margin-top:2px">${by.displayName === 'Former member' ? 'This member closed their account. Their theses stay on the record.' : 'Posted anonymously. It still counts toward the author\'s score.'}</div></div></div>`;
      return;
    }
    const meta = [by.stars != null ? KC.stars(by.stars) : '', by.successRate != null ? `${pct(by.successRate, false, 0)} success` : '', by.rank ? `#${by.rank} ranked` : '']
      .filter(Boolean).join(' <span class="cm-muted">·</span> ');
    el.innerHTML = `<div class="cm-label" style="margin-bottom:10px">Author</div>
      <div style="display:flex;gap:12px;align-items:center">${KC.avatar(by, { size: 44 })}<div style="min-width:0">
        <a class="cm-call-nm" href="${KC.profileUrl(by.handle)}">${esc(by.displayName)}</a>
        <div class="cm-call-meta">@${esc(by.handle)}${meta ? ' · ' + meta : ''}</div></div></div>
      <a class="cm-btn sm" style="margin-top:14px" href="${KC.profileUrl(by.handle)}">View profile and track record</a>`;
  }
})();
