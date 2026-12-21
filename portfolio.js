/* Keyn – portfolio.js: holdings and lists (portfolio.html, portfolio.html#lists)
 *
 * Holdings live in localStorage 'keyn_portfolio' ([{ ticker, shares, avgPrice, purchaseDate, name }]) and
 * cash in 'keyn_cash'; keyn-account.js syncs both to the account. Positions from a linked brokerage
 * ("source": "broker", keyn-brokers.js) are shown read-only. Prices and Keyn Scores come from /api/cards
 * and are never saved. Lists use partials/keyn-lists.js.
 *
 * keyn-brokers.js looks for #pp-list, .pp-pos-hdr, #pp-add-btn and #pp-empty-btn on this page, and
 * keyn-portfolio-analytics.js listens for 'keyn:portfolio' after every change made here.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { esc, money, pct, tone, date, modal, X, toast } = window.KC;
  const SYM_OK = /^[A-Z0-9.^=-]{1,12}$/;
  const ICON = {
    more: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg>',
    x: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8m0-8l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    lock: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    globe: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 8h11M8 2.25c1.7 1.7 1.7 9.8 0 11.5M8 2.25c-1.7 1.7-1.7 9.8 0 11.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    search: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    link: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };

  // ── Storage ───────────────────────────────────────────────────────────────
  const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  let positions = [];
  function load() { const v = readJSON('keyn_portfolio', []); positions = Array.isArray(v) ? v.filter(p => p && p.ticker) : []; }
  const isLinked = p => !!p && p.source === 'broker';
  // Only the position itself is saved: prices are fetched fresh each visit (old pages also saved chart data here)
  const slim = p => isLinked(p) ? p : { ticker: p.ticker, shares: p.shares, avgPrice: p.avgPrice, purchaseDate: p.purchaseDate || null, name: p.name || undefined };
  function save() {
    try { localStorage.setItem('keyn_portfolio', JSON.stringify(positions.map(slim))); } catch (e) { toast('Couldn\'t save on this device'); }
    window.dispatchEvent(new Event('keyn:portfolio'));
  }
  const getCash = () => parseFloat(localStorage.getItem('keyn_cash') || '0') || 0;
  const linkedCash = () => (window.KEYNBrokers && window.KEYNBrokers.linkedCash) || 0;
  function setCash(v) {
    try { localStorage.setItem('keyn_cash', String(Math.max(0, Math.round(v * 100) / 100))); } catch (e) { /* ignore */ }
    window.dispatchEvent(new Event('keyn:portfolio'));
  }

  // ── Prices and scores ─────────────────────────────────────────────────────
  const quotes = {};
  async function fetchCards(syms) {
    syms = [...new Set(syms.map(s => String(s).toUpperCase()))].filter(s => SYM_OK.test(s));
    const chunks = [];
    for (let i = 0; i < syms.length; i += 40) chunks.push(syms.slice(i, i + 40));
    await Promise.all(chunks.map(async c => {
      try {
        const r = await fetch('/api/cards?symbols=' + encodeURIComponent(c.join(',')));
        if (!r.ok) throw new Error(r.status);
        const d = await r.json();
        c.forEach(s => { if (d[s] && d[s].price != null) quotes[s] = { ...d[s], at: Date.now() }; });
      } catch (e) {
        try {   // cards unavailable: plain quotes still give price and change
          const d = await (await fetch('/api/quotes?symbols=' + encodeURIComponent(c.join(',')))).json();
          c.forEach(s => { if (d[s] && d[s].price != null) quotes[s] = { ...(quotes[s] || {}), ...d[s], at: Date.now() }; });
        } catch (x) { /* shown with the last known price */ }
      }
    }));
  }

  // ── Holdings ──────────────────────────────────────────────────────────────
  let sortKey = 'value', sortDir = -1;
  function rowsData() {
    const list = positions.filter(p => p.shares > 0).map(p => {
      const q = quotes[p.ticker] || {};
      const price = q.price != null ? q.price : (p.currentPrice || null);
      const value = price != null ? p.shares * price : null;
      const cost = p.costUnknown || !(p.avgPrice > 0) ? null : p.shares * p.avgPrice;
      const dayPct = q.changePct != null ? q.changePct : null;
      const day = value != null && dayPct != null ? value - value / (1 + dayPct / 100) : null;
      return { p, ticker: p.ticker, name: q.name || p.name || '', price, value, cost, day, dayPct,
        ret: value != null && cost != null ? value - cost : null, retPct: value != null && cost ? (value / cost - 1) * 100 : null,
        shares: p.shares, avg: cost != null ? p.avgPrice : null, score: q.score != null ? q.score : null, linked: isLinked(p) };
    });
    const total = list.reduce((a, r) => a + (r.value || 0), 0);
    list.forEach(r => { r.weight = total && r.value != null ? r.value / total * 100 : null; });
    const val = r => ({ ticker: r.ticker, price: r.price, day: r.dayPct, shares: r.shares, cost: r.avg, value: r.value, ret: r.retPct, weight: r.weight, score: r.score })[sortKey];
    list.sort((a, b) => {
      const x = val(a), y = val(b);
      if (typeof x === 'string' || typeof y === 'string') return String(x).localeCompare(String(y)) * sortDir;
      return ((x == null ? -Infinity : x) - (y == null ? -Infinity : y)) * sortDir;
    });
    return { list, total };
  }

  const scoreChip = s => s == null ? '<span class="cm-muted">–</span>' : `<span class="pt-score ${s >= 8 ? 'hi' : s >= 5 ? 'mid' : 'lo'}" title="Keyn Score ${s} of 10">${s}</span>`;
  const signedMoney = v => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v));
  const shares = v => Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 });

  function renderHoldings() {
    const { list, total } = rowsData();
    const cash = getCash() + linkedCash();
    const has = list.length > 0;
    $('pt-tbl').hidden = !has;
    $('pt-empty').hidden = has;
    document.querySelector('.pt').classList.toggle('pt-none', !has);   // analytics waits for a first holding
    $('pt-meta').textContent = has ? `${list.length} holding${list.length === 1 ? '' : 's'}${list.some(r => r.linked) ? ' · includes linked accounts' : ''}` : 'No holdings yet';

    // summary
    const day = list.reduce((a, r) => a + (r.day || 0), 0);
    const prev = list.reduce((a, r) => a + (r.value != null && r.day != null ? r.value - r.day : 0), 0);
    const withCost = list.filter(r => r.cost != null && r.value != null);
    const cost = withCost.reduce((a, r) => a + r.cost, 0), ret = withCost.reduce((a, r) => a + r.ret, 0);
    $('pt-total').textContent = money(total + cash);
    $('pt-delta').innerHTML = has && prev ? `<span class="${tone(day)}">${signedMoney(day)} (${pct(day / prev * 100, true, 2)})</span> <span class="cm-muted">today</span>` : '';
    $('pt-k-day').innerHTML = has ? `<span class="${tone(day)}">${signedMoney(day)}</span>` : '–';
    $('pt-k-day-p').innerHTML = has && prev ? `<span class="${tone(day)}">${pct(day / prev * 100, true, 2)}</span>` : '';
    $('pt-k-ret').innerHTML = cost ? `<span class="${tone(ret)}">${signedMoney(ret)}</span>` : '–';
    $('pt-k-ret-p').innerHTML = cost ? `<span class="${tone(ret)}">${pct(ret / cost * 100, true, 2)}</span>` : '';
    $('pt-k-inv').textContent = cost ? money(cost) : '–';
    $('pt-k-n').textContent = has ? `${list.length} holding${list.length === 1 ? '' : 's'}` : '';
    $('pt-k-cash').textContent = money(cash);

    // table
    document.querySelectorAll('#pt-tbl th[data-sort]').forEach(th => {
      th.classList.toggle('on', th.dataset.sort === sortKey);
      th.setAttribute('aria-sort', th.dataset.sort === sortKey ? (sortDir > 0 ? 'ascending' : 'descending') : 'none');
    });
    $('pt-rows').innerHTML = list.map(r => `<tr data-t="${esc(r.ticker)}"${r.linked ? ' data-linked="1"' : ''}>
      <td><a class="pt-sym" href="stock.html?s=${encodeURIComponent(r.ticker)}"><span class="pt-logo" aria-hidden="true">${esc(r.ticker.slice(0, 2))}</span>
        <span class="pt-sym-t"><b>${esc(r.ticker)}</b>${r.linked ? `<i class="pt-linked" title="From a linked brokerage. Edit it there.">${ICON.link}Linked</i>` : ''}<small>${esc(r.name)}</small></span></a></td>
      <td class="r">${money(r.price)}</td>
      <td class="r ${tone(r.dayPct)}">${pct(r.dayPct, true, 2)}</td>
      <td class="r pt-hide-md">${shares(r.shares)}</td>
      <td class="r pt-hide-md">${r.avg != null ? money(r.avg) : '<span class="cm-muted">–</span>'}</td>
      <td class="r"><b>${money(r.value)}</b></td>
      <td class="r"><span class="pt-ret ${tone(r.ret)}">${r.ret != null ? signedMoney(r.ret) : '–'}<small>${r.retPct != null ? pct(r.retPct, true, 2) : ''}</small></span></td>
      <td class="pt-hide-sm"><span class="pt-w"><i style="width:${r.weight != null ? Math.max(2, r.weight) : 0}%"></i></span><span class="pt-w-v">${r.weight != null ? r.weight.toFixed(1) + '%' : '–'}</span></td>
      <td class="r pt-hide-sm">${scoreChip(r.score)}</td>
      <td class="r">${r.linked ? '' : `<button class="cm-btn ghost icon sm" type="button" data-edit aria-label="Edit ${esc(r.ticker)}">${ICON.more}</button>`}</td>
    </tr>`).join('') + (has ? `<tr class="pt-cash-row"><td><span class="pt-sym"><span class="pt-logo cash" aria-hidden="true">$</span><span class="pt-sym-t"><b>Cash</b><small>${linkedCash() ? 'Manual and linked accounts' : 'Buying power'}</small></span></span></td>
      <td></td><td></td><td class="pt-hide-md"></td><td class="pt-hide-md"></td><td class="r"><b>${money(cash)}</b></td><td></td><td class="pt-hide-sm"></td><td class="pt-hide-sm"></td>
      <td class="r"><button class="cm-btn ghost icon sm" type="button" data-cash aria-label="Edit cash">${ICON.more}</button></td></tr>` : '');
  }

  // ── Add / edit holding ───────────────────────────────────────────────────
  function suggest(input, box, onPick) {
    let t = null, items = [], active = -1;
    const paint = () => {
      box.hidden = !items.length;
      box.innerHTML = items.map((r, i) => `<button type="button" class="pt-ac-i${i === active ? ' on' : ''}" data-i="${i}"><b>${esc(r.symbol)}</b><span>${esc(r.name || '')}</span>${r.is_etf ? '<i>ETF</i>' : ''}</button>`).join('');
    };
    input.addEventListener('input', () => {
      clearTimeout(t);
      const v = input.value.trim();
      if (!v) { items = []; paint(); return; }
      t = setTimeout(async () => {
        try { items = ((await (await fetch('/api/search?q=' + encodeURIComponent(v))).json()).results || []).slice(0, 6); }
        catch (e) { items = []; }
        if (input.value.trim() !== v) return;
        active = -1; paint();
      }, 160);
    });
    input.addEventListener('keydown', e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; paint(); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); onPick(items[active]); items = []; paint(); }
      else if (e.key === 'Escape') { e.stopPropagation(); items = []; paint(); }
    });
    box.addEventListener('mousedown', e => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      e.preventDefault(); onPick(items[+b.dataset.i]); items = []; paint();
    });
    input.addEventListener('blur', () => setTimeout(() => { items = []; paint(); }, 120));
  }

  function editHolding(ticker) {
    const p = ticker ? positions.find(x => x.ticker === ticker && !isLinked(x)) : null;
    const today = new Date().toISOString().slice(0, 10);
    const m = modal(`<div class="cm-dialog-hd"><div><div class="cm-label">${p ? 'Edit holding' : 'Add a holding'}</div>
        <div class="cm-h2" style="margin-top:4px">${p ? esc(p.ticker) : 'What do you own?'}</div></div>${X}</div>
      <form class="cm-form pt-form" novalidate>
        <div class="cm-field pt-ac-wrap"${p ? ' hidden' : ''}><label for="pt-f-t">Stock or ETF</label>
          <input id="pt-f-t" class="cm-input" autocomplete="off" spellcheck="false" placeholder="Search a ticker or company" value="${p ? esc(p.ticker) : ''}">
          <div class="pt-ac" hidden></div></div>
        <div class="pt-picked" hidden></div>
        <div class="pt-f-grid">
          <div class="cm-field"><label for="pt-f-s">Shares</label><input id="pt-f-s" class="cm-input" inputmode="decimal" placeholder="0" value="${p ? esc(p.shares) : ''}"></div>
          <div class="cm-field"><label for="pt-f-c">Average cost per share</label><input id="pt-f-c" class="cm-input" inputmode="decimal" placeholder="$0.00" value="${p && p.avgPrice ? esc(p.avgPrice) : ''}"></div>
        </div>
        <div class="cm-field"><label for="pt-f-d">First bought <span class="cm-muted" style="font-weight:500">(optional)</span></label>
          <input id="pt-f-d" class="cm-input" type="date" max="${today}" value="${p && p.purchaseDate ? esc(p.purchaseDate) : ''}">
          <span class="cm-hint">Used for your return against the S&amp;P 500.</span></div>
        ${p ? `<details class="pt-sell"><summary>Record a sale</summary>
          <div class="pt-f-grid" style="margin-top:12px">
            <div class="cm-field"><label for="pt-f-ss">Shares sold</label><input id="pt-f-ss" class="cm-input" inputmode="decimal" placeholder="0"></div>
            <div class="cm-field"><label for="pt-f-sp">Sale price per share</label><input id="pt-f-sp" class="cm-input" inputmode="decimal" placeholder="$0.00"></div>
          </div><span class="cm-hint">The proceeds go to your cash balance.</span></details>` : ''}
        <p class="cm-err" data-err aria-live="polite"></p>
        <div class="pt-f-act">${p ? '<button type="button" class="cm-btn danger" data-del>Remove</button>' : ''}<span style="flex:1"></span>
          <button type="button" class="cm-btn" data-close>Cancel</button><button class="cm-btn ink" data-go>${p ? 'Save' : 'Add holding'}</button></div>
      </form>`);
    const el = m.el, err = el.querySelector('[data-err]'), go = el.querySelector('[data-go]');
    const num = id => { const v = parseFloat(String(el.querySelector(id).value).replace(/[$,\s]/g, '')); return isNaN(v) ? null : v; };
    let picked = p ? { symbol: p.ticker, name: p.name } : null;
    const tIn = el.querySelector('#pt-f-t'), pickedEl = el.querySelector('.pt-picked'), wrap = el.querySelector('.pt-ac-wrap');
    function pick(r) {
      picked = { symbol: String(r.symbol).toUpperCase(), name: r.name, price: r.price };
      wrap.hidden = true; pickedEl.hidden = false;
      pickedEl.innerHTML = `<span class="pt-logo" aria-hidden="true">${esc(picked.symbol.slice(0, 2))}</span><div style="min-width:0"><b>${esc(picked.symbol)}</b><span>${esc(picked.name || '')}</span></div>
        ${picked.price != null ? `<span class="pt-picked-p">${money(picked.price)}</span>` : ''}<button type="button" class="cm-btn ghost sm" data-change>Change</button>`;
      pickedEl.querySelector('[data-change]').addEventListener('click', () => { picked = null; pickedEl.hidden = true; wrap.hidden = false; tIn.value = ''; tIn.focus(); });
      if (!el.querySelector('#pt-f-c').value && picked.price) el.querySelector('#pt-f-c').placeholder = money(picked.price);
      el.querySelector('#pt-f-s').focus();
    }
    if (!p) suggest(tIn, el.querySelector('.pt-ac'), pick);
    else el.querySelector('#pt-f-s').focus();

    if (p) el.querySelector('[data-del]').addEventListener('click', () => {
      if (!confirm(`Remove ${p.ticker} from your holdings?`)) return;
      positions = positions.filter(x => x !== p);
      save(); m.close(); renderHoldings(); toast(`${p.ticker} removed`);
    });

    el.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      err.textContent = '';
      let sym = picked ? picked.symbol : tIn.value.trim().toUpperCase();
      const sh = num('#pt-f-s'), cost = num('#pt-f-c'), d = el.querySelector('#pt-f-d').value || null;
      if (!sym || !SYM_OK.test(sym)) { err.textContent = 'Choose a stock or ETF.'; return; }
      if (!(sh > 0)) { err.textContent = 'Enter how many shares you own.'; return; }
      if (!(cost > 0)) { err.textContent = 'Enter your average cost per share.'; return; }
      if (d && d > today) { err.textContent = 'The date can\'t be in the future.'; return; }
      if (p) {
        const ss = el.querySelector('#pt-f-ss') ? num('#pt-f-ss') : null, sp = el.querySelector('#pt-f-sp') ? num('#pt-f-sp') : null;
        p.shares = sh; p.avgPrice = cost; p.purchaseDate = d;
        if (ss || sp) {
          if (!(ss > 0) || !(sp > 0)) { err.textContent = 'Enter both the shares sold and the sale price.'; return; }
          if (ss > p.shares) { err.textContent = `You own ${shares(p.shares)} shares.`; return; }
          p.shares = Math.round((p.shares - ss) * 1e8) / 1e8;
          setCash(getCash() + ss * sp);
          if (p.shares <= 0) positions = positions.filter(x => x !== p);
          toast(`Sale recorded: ${money(ss * sp)} added to cash`);
        }
        save(); m.close(); renderHoldings(); return;
      }
      if (positions.some(x => x.ticker === sym && !isLinked(x))) { err.textContent = `${sym} is already in your holdings. Edit it from the list.`; return; }
      go.disabled = true; go.textContent = 'Checking…';
      await fetchCards([sym]);
      if (!quotes[sym]) { go.disabled = false; go.textContent = 'Add holding'; err.textContent = `We couldn't find a price for ${sym}. Check the ticker.`; return; }
      positions.push({ ticker: sym, shares: sh, avgPrice: cost, purchaseDate: d, name: quotes[sym].name || (picked && picked.name) || undefined });
      save(); m.close(); renderHoldings(); toast(`${sym} added`);
    });
  }

  function editCash() {
    const linked = linkedCash();
    const m = modal(`<div class="cm-dialog-hd"><div><div class="cm-label">Cash</div><div class="cm-h2" style="margin-top:4px">Cash balance</div></div>${X}</div>
      <form class="cm-form" novalidate>
        <div class="cm-field"><label for="pt-f-cash">Cash you hold outside linked accounts</label>
          <input id="pt-f-cash" class="cm-input" inputmode="decimal" value="${getCash() ? getCash().toFixed(2) : ''}" placeholder="$0.00">
          ${linked ? `<span class="cm-hint">Plus ${money(linked)} in linked brokerage accounts, which updates on its own.</span>` : ''}</div>
        <p class="cm-err" data-err></p>
        <div class="pt-f-act"><span style="flex:1"></span><button type="button" class="cm-btn" data-close>Cancel</button><button class="cm-btn ink">Save</button></div>
      </form>`);
    m.el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const raw = m.el.querySelector('#pt-f-cash').value.trim(), v = raw ? parseFloat(raw.replace(/[$,\s]/g, '')) : 0;
      if (isNaN(v) || v < 0) { m.el.querySelector('[data-err]').textContent = 'Enter an amount of zero or more.'; return; }
      setCash(v); m.close(); renderHoldings();
    });
  }

  // ── Lists ─────────────────────────────────────────────────────────────────
  let current = null;
  function listFromHash() { const m = location.hash.match(/^#lists\/(.+)$/); return m ? decodeURIComponent(m[1]) : null; }

  function renderListsNav() {
    const lists = KL.all();
    $('pt-lists-n').textContent = lists.length || '';
    if (!lists.find(l => l.id === current)) current = lists.length ? lists[0].id : null;
    $('pl-nav').innerHTML = lists.length ? lists.map(l => `<a href="#lists/${encodeURIComponent(l.id)}" class="pl-item${l.id === current ? ' on' : ''}" data-id="${esc(l.id)}">
        <span class="pl-item-nm">${esc(l.name)}</span><span class="pl-item-m">${l.public ? ICON.globe : ICON.lock}${l.items.length}</span></a>`).join('')
      : '<p class="pl-none">No lists yet.</p>';
  }

  async function renderList() {
    const refocus = !!(document.activeElement && document.activeElement.matches && document.activeElement.matches('#pl-main [data-add]'));
    renderListsNav();
    const main = $('pl-main'), l = current ? KL.get(current) : null;
    if (!l) {
      main.innerHTML = `<div class="pt-empty pl-empty">
        <div class="pt-empty-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3.5h12a1 1 0 011 1v15.2a.6.6 0 01-.95.5L12 16.1l-6.05 4.1a.6.6 0 01-.95-.5V4.5a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></div>
        <b>Keep your research organized</b>
        <span>Group the stocks you're watching into lists, like "AI infrastructure" or "Dividend income". Save from any stock page, or start one here. Make a list public to show it on your profile.</span>
        <button class="cm-btn ink" type="button" data-new>Create a list</button></div>`;
      main.querySelector('[data-new]').addEventListener('click', newList);
      return;
    }
    main.innerHTML = `<div class="pl-hd">
        <div style="min-width:0"><h2 class="pt-h2 pl-nm">${esc(l.name)}</h2>
          <p class="pt-sub">${l.items.length} stock${l.items.length === 1 ? '' : 's'} · ${l.public ? 'Public, shown on your profile' : 'Private, only you can see it'}</p></div>
        <div class="pl-hd-act">
          <label class="pl-pub" title="Show this list on your profile"><span>Public</span><span class="cm-switch"><input type="checkbox" data-pub${l.public ? ' checked' : ''} aria-label="Show this list on your profile"><i></i></span></label>
          <div class="cm-menu"><button class="cm-btn icon" type="button" data-menu aria-label="List options">${ICON.more}</button></div>
        </div>
      </div>
      <div class="pl-add"><span class="pl-add-ico">${ICON.search}</span><input class="cm-input" data-add placeholder="Add a stock or ETF to ${esc(l.name)}" autocomplete="off" spellcheck="false"><div class="pt-ac" hidden></div></div>
      ${l.items.length ? `<div class="pt-tbl-wrap"><table class="pt-tbl pl-tbl"><thead><tr><th>Stock</th><th class="r">Price</th><th class="r">Today</th><th class="r pt-hide-sm" title="Keyn Score, 1 to 10">Score</th><th class="r pt-hide-sm">Added</th><th aria-label="Remove"></th></tr></thead>
        <tbody>${l.items.map(i => {
          const q = quotes[i.ticker] || {};
          return `<tr data-t="${esc(i.ticker)}"><td><a class="pt-sym" href="stock.html?s=${encodeURIComponent(i.ticker)}"><span class="pt-logo" aria-hidden="true">${esc(i.ticker.slice(0, 2))}</span>
            <span class="pt-sym-t"><b>${esc(i.ticker)}</b><small>${esc(q.name || '')}</small></span></a></td>
            <td class="r">${q.price != null ? money(q.price) : '<span class="cm-muted">–</span>'}</td>
            <td class="r ${tone(q.changePct)}">${q.changePct != null ? pct(q.changePct, true, 2) : '–'}</td>
            <td class="r pt-hide-sm">${scoreChip(q.score)}</td>
            <td class="r pt-hide-sm cm-muted">${i.addedAt ? date(i.addedAt) : ''}</td>
            <td class="r"><button class="cm-btn ghost icon sm" type="button" data-rm aria-label="Remove ${esc(i.ticker)}" title="Remove from list">${ICON.x}</button></td></tr>`;
        }).join('')}</tbody></table></div>`
      : '<div class="pl-blank">This list is empty. Search above to add stocks, or use <b>Save</b> on any stock page.</div>'}`;

    main.querySelector('[data-pub]').addEventListener('change', e => {
      KL.setPublic(l.id, e.target.checked);
      toast(e.target.checked ? `"${l.name}" now shows on your profile` : `"${l.name}" is private`);
    });
    main.querySelector('[data-menu]').addEventListener('click', e => {
      e.stopPropagation();
      const host = e.currentTarget.parentElement, open = host.querySelector('.cm-menu-list');
      if (open) { open.remove(); return; }
      const mm = document.createElement('div');
      mm.className = 'cm-menu-list';
      mm.innerHTML = '<button type="button" data-a="rename">Rename</button><button type="button" data-a="profile">View on profile</button><button type="button" class="danger" data-a="delete">Delete list</button>';
      host.appendChild(mm);
      mm.addEventListener('click', ev => {
        const a = ev.target.closest('[data-a]'); if (!a) return;
        mm.remove();
        if (a.dataset.a === 'rename') renameList(l);
        if (a.dataset.a === 'delete' && confirm(`Delete "${l.name}"? This can't be undone.`)) { KL.remove(l.id); current = null; history.replaceState(null, '', '#lists'); toast('List deleted'); }
        if (a.dataset.a === 'profile') KC.me().then(u => { if (u) location.href = KC.profileUrl(u.handle) + '#lists'; else KC.needAccount('Log in to show lists on your profile'); });
      });
    });
    const addIn = main.querySelector('[data-add]');
    if (refocus) addIn.focus();
    suggest(addIn, main.querySelector('.pl-add .pt-ac'), r => {
      try { KL.add(l.id, r.symbol, r.is_etf ? 'etf' : 'stock'); } catch (x) { toast(x.message); return; }
      quotes[r.symbol] = quotes[r.symbol] || { name: r.name, price: r.price, changePct: r.change_pct };
      toast(`${r.symbol} added to ${l.name}`);
      fetchCards([r.symbol]).then(() => { if (current === l.id) paintPrices(); });
    });
    main.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => {
      const t = b.closest('tr').dataset.t;
      KL.drop(l.id, t);
      toast(`${t} removed from ${l.name}`);
    }));
    const missing = l.items.map(i => i.ticker).filter(s => !quotes[s] || Date.now() - quotes[s].at > 60e3);
    if (missing.length) { await fetchCards(missing); if (current === l.id) paintPrices(); }
  }
  // prices arrived: redraw the table without losing the add-stock box
  function paintPrices() {
    const main = $('pl-main'), inp = main.querySelector('[data-add]');
    const had = inp && document.activeElement === inp ? inp.value : null;
    if (had != null) return;   // typing: the next change redraws it
    renderList();
  }

  function newList() {
    const m = modal(`<div class="cm-dialog-hd"><div><div class="cm-label">Lists</div><div class="cm-h2" style="margin-top:4px">New list</div></div>${X}</div>
      <form class="cm-form" novalidate>
        <div class="cm-field"><label for="pl-f-n">Name</label><input id="pl-f-n" class="cm-input" maxlength="60" placeholder="e.g. AI infrastructure" autocomplete="off"></div>
        <label class="cm-check"><input type="checkbox" data-pub> <span>Show it on my profile<br><span class="cm-hint">Public lists show the stocks in them, never what you own.</span></span></label>
        <p class="cm-err" data-err></p>
        <div class="pt-f-act"><span style="flex:1"></span><button type="button" class="cm-btn" data-close>Cancel</button><button class="cm-btn ink">Create list</button></div>
      </form>`);
    m.el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      try {
        const l = KL.create(m.el.querySelector('#pl-f-n').value, { public: m.el.querySelector('[data-pub]').checked });
        current = l.id; m.close(); history.replaceState(null, '', '#lists/' + encodeURIComponent(l.id)); renderList();
        setTimeout(() => { const i = $('pl-main').querySelector('[data-add]'); if (i) i.focus(); }, 0);
      } catch (x) { m.el.querySelector('[data-err]').textContent = x.message; }
    });
  }
  function renameList(l) {
    const m = modal(`<div class="cm-dialog-hd"><div class="cm-h3">Rename list</div>${X}</div>
      <form class="cm-form" novalidate><div class="cm-field"><label for="pl-f-r">Name</label><input id="pl-f-r" class="cm-input" maxlength="60" value="${esc(l.name)}"></div>
        <p class="cm-err" data-err></p>
        <div class="pt-f-act"><span style="flex:1"></span><button type="button" class="cm-btn" data-close>Cancel</button><button class="cm-btn ink">Save</button></div></form>`);
    m.el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      try { KL.rename(l.id, m.el.querySelector('#pl-f-r').value); m.close(); } catch (x) { m.el.querySelector('[data-err]').textContent = x.message; }
    });
  }

  // ── Views ─────────────────────────────────────────────────────────────────
  let view = null;
  function show(v, push) {
    view = v;
    document.querySelectorAll('.pt-tabs [data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === v)));
    $('pt-holdings').hidden = v !== 'holdings';
    $('pt-lists').hidden = v !== 'lists';
    if (v === 'lists') {
      const id = listFromHash();
      if (id) current = id;
      renderList();
    }
    if (push) history.replaceState(null, '', v === 'lists' ? (current ? '#lists/' + encodeURIComponent(current) : '#lists') : location.pathname + location.search);
  }

  // ── Start ─────────────────────────────────────────────────────────────────
  function wire() {
    document.querySelectorAll('.pt-tabs [data-view]').forEach(b => b.addEventListener('click', () => show(b.dataset.view, true)));
    $('pp-add-btn').addEventListener('click', () => editHolding(null));
    $('pp-empty-btn').addEventListener('click', () => editHolding(null));
    $('pt-cash').addEventListener('click', editCash);
    $('pt-rows').addEventListener('click', e => {
      if (e.target.closest('[data-cash]')) { editCash(); return; }
      const b = e.target.closest('[data-edit]');
      if (b) editHolding(b.closest('tr').dataset.t);
    });
    document.querySelectorAll('#pt-tbl th[data-sort]').forEach(th => th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'ticker' ? 1 : -1; }
      renderHoldings();
    }));
    $('pl-new').addEventListener('click', newList);
    $('pl-nav').addEventListener('click', e => {
      const a = e.target.closest('[data-id]'); if (!a) return;
      e.preventDefault(); current = a.dataset.id;
      history.replaceState(null, '', '#lists/' + encodeURIComponent(current));
      renderList();
    });
    addEventListener('hashchange', () => show(location.hash.startsWith('#lists') ? 'lists' : 'holdings'));
    KL.onChange(() => { if (view === 'lists') renderList(); else renderListsNav(); });
    // another tab, or the account sync bringing in holdings from another device or a linked brokerage
    addEventListener('storage', e => {
      if (e.key === 'keyn_portfolio') { load(); refreshHoldings(); }
      else if (e.key === 'keyn_cash') renderHoldings();
    });
    addEventListener('keyn:brokers', renderHoldings);
    document.addEventListener('click', () => document.querySelectorAll('#pl-main .cm-menu-list').forEach(m => m.remove()));
  }
  async function refreshHoldings() {
    renderHoldings();
    if (!positions.length) return;
    await fetchCards(positions.map(p => p.ticker));
    renderHoldings();
  }

  load();
  wire();
  renderListsNav();
  // Most people come here for their lists: open Lists when there are no holdings to show
  const startLists = location.hash.startsWith('#lists') || (!positions.length && KL.all().length > 0);
  show(startLists ? 'lists' : 'holdings', startLists && !location.hash.startsWith('#lists'));
  refreshHoldings();
  setInterval(() => { if (!document.hidden) { if (view === 'holdings') refreshHoldings(); } }, 60e3);
})();
