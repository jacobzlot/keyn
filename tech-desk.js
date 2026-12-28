/* What surrounds the Technicals chart in its full view: a bar with the stock, its price and a box to switch stocks, and a
   panel with stocks and ETFs like it and the technical rating. technicals.js owns the chart and the data; this draws and reports:
     const d = KeynDesk.create({ price(v), onPick(sym, type), onClose(), onSide(open), lead, start() });
                                       lead: the search box comes first in the bar. start(): the lists shown until a stock is picked
     d.top, d.side, d.veil             the elements, for the page to place (veil: the shade behind the panel on small screens)
     d.symbol(sym), d.quote(q), d.rating(t | null, next report), d.small(on), d.open(on), d.destroy()
   The panel's rows come from /api/stock/<sym>/similar, their prices from /api/cards, search results from /api/search. */
(() => {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fin = v => typeof v === 'number' && isFinite(v), dir = v => !fin(v) || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'dn';
  const pct = v => fin(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%` : '';
  const ico = d => `<svg class="tx-i" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
  const SYM_OK = /^[A-Z0-9^][A-Z0-9.^=-]{0,11}$/, EVERY = 60000;   // how often the rows' prices are asked for
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode or full */ } };
  const recents = () => { const a = read('keyn_recent', []); return (Array.isArray(a) ? a : []).map(r => r && r.s).filter(s => typeof s === 'string' && SYM_OK.test(s)); };

  // A stock that opened goes on top of the recent ones; one already there keeps its place, so the rows don't jump about while clicking through them
  function remember(s) { const a = read('keyn_recent', []), l = Array.isArray(a) ? a : []; if (!l.some(r => r && r.s === s)) keep('keyn_recent', [{ s, t: Date.now() }, ...l].slice(0, 12)); }

  // JSON from one of our own addresses, given up on after `ms`. The error carries the status, so callers can tell "no such stock" from "try later"
  async function getJSON(url, { ms = 12000, signal } = {}) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms), stop = () => ac.abort(); if (signal) { if (signal.aborted) ac.abort(); signal.addEventListener('abort', stop); }
    try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) { const e = new Error(`${url}: ${r.status}`); e.status = r.status; throw e; } return await r.json(); } finally { clearTimeout(t); if (signal) signal.removeEventListener('abort', stop); }
  }

  // ── A box to find a stock in ──
  // finder({ id, hint, say, skip(): the stock not to offer, name(sym), onPick(sym, type, name) }) → { el, input, shut, ready(): the cursor in it, the list still shut }
  function finder(o) {
    const find = document.createElement('div'); find.className = 'td-find';
    find.innerHTML = `${ico('M9 15A6 6 0 1 0 9 3a6 6 0 0 0 0 12ZM13.500 13.500 17 17')}<input type="text" role="combobox" aria-expanded="false" aria-controls="${o.id}" aria-autocomplete="list" aria-label="${esc(o.say)}" placeholder="${esc(o.hint)}" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="60"><div class="td-res" id="${o.id}" role="listbox" aria-label="Stocks" hidden></div>`;
    const input = find.querySelector('input'), res = find.querySelector('.td-res');
    let hits = [], at = -1, seq = 0, wait = 0, ac = null, due = false, go = false;   // due: what is typed has no answer yet. go: Enter was pressed before it came
    function options(a, note) {
      hits = a; at = a.length ? 0 : -1; input.setAttribute('aria-expanded', 'true'); res.hidden = false;
      res.innerHTML = (note ? `<p>${esc(note)}</p>` : '') + a.map((r, i) => `<div role="option" id="${o.id}-${i}" data-i="${i}"><b>${esc(r.symbol)}</b><span>${esc(r.name || '')}</span>${fin(r.change_pct) ? `<em class="${dir(r.change_pct)}">${pct(r.change_pct)}</em>` : ''}</div>`).join(''); mark();
    }
    function mark() { res.querySelectorAll('[role="option"]').forEach((e, i) => { e.setAttribute('aria-selected', String(i === at)); if (i === at) e.scrollIntoView({ block: 'nearest' }); }); if (at >= 0) input.setAttribute('aria-activedescendant', `${o.id}-` + at); else input.removeAttribute('aria-activedescendant'); }
    function shut(clear) { seq++; due = go = false; clearTimeout(wait); if (ac) ac.abort(); hits = []; at = -1; res.hidden = true; res.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); if (clear) input.value = ''; }
    const recent = () => { const a = recents().filter(s => s !== o.skip()).slice(0, 8); if (a.length) options(a.map(s => ({ symbol: s, name: o.name ? o.name(s) : '' })), 'Recently viewed'); else shut(); };
    const typed = () => input.value.trim().toUpperCase();
    async function search() {
      const t = input.value.trim(), id = ++seq; clearTimeout(wait); if (ac) ac.abort(); if (!t) { due = go = false; return recent(); } ac = new AbortController();
      let a = null; try { a = (await getJSON('/api/search?q=' + encodeURIComponent(t), { ms: 8000, signal: ac.signal })).results || []; } catch (e) { a = null; }
      if (id !== seq) return; due = false; if (go) { go = false; hits = a || []; at = 0; return enter(); }
      const raw = SYM_OK.test(typed()) ? ` Press Enter to open ${typed()}.` : '';
      if (a && a.length) options(a.slice(0, 8)); else options([], (a ? `Nothing found for “${t}”.` : 'Search isn’t answering right now.') + raw);
    }
    // The ticker typed out in full comes first, then the row that is lit, then whatever was typed
    function enter() { const t = typed(), h = hits.find(x => x.symbol === t) || hits[at]; if (h) pick(h.symbol, h.is_etf ? 'etf' : 'stock'); else if (t) pick(t); }
    function pick(s, type) { if (!SYM_OK.test(s)) return; shut(true); input.blur(); o.onPick(s, type); }
    input.addEventListener('focus', () => { if (input.value.trim()) search(); else recent(); });
    input.addEventListener('input', () => { clearTimeout(wait); seq++; due = true; go = false; wait = setTimeout(search, 160); });
    input.addEventListener('blur', () => shut());
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!hits.length) return; at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (due) { go = true; search(); } else enter(); }
      else if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); shut(true); input.blur(); }
    });
    input.addEventListener('click', () => { if (res.hidden && !input.value) recent(); });
    res.addEventListener('pointerdown', e => e.preventDefault());   // keeps the focus in the box, so the list is still there for the click
    res.addEventListener('click', e => { const r = e.target.closest('[data-i]'); if (r) { const h = hits[+r.dataset.i]; pick(h.symbol, h.is_etf ? 'etf' : 'stock'); } });
    return { el: find, input, shut, ready() { input.focus({ preventScroll: true }); shut(); } };
  }

  function create(o) {
    const top = document.createElement('div'), side = document.createElement('aside'), veil = document.createElement('div');
    top.className = 'td-top'; side.className = 'td-side'; veil.className = 'td-veil'; side.setAttribute('aria-label', 'Similar stocks and ETFs'); side.id = 'td-side';
    top.innerHTML = `<button type="button" class="td-id" data-td="find"><b></b><span></span></button><div class="td-px"><strong></strong><em></em><small></small></div><div class="td-slot"></div>
      <div class="td-ends"><button type="button" class="tx-db" data-td="side" aria-controls="td-side">${ico('M3.5 5h13M3.5 10h13M3.5 15h8')}<span>Similar</span></button><button type="button" class="tx-ib" data-td="close" aria-label="Close the full view" title="Close (Esc)">${ico('M5 5l10 10M15 5 5 15')}</button></div>`;
    side.innerHTML = '<div class="td-grip"></div><div class="td-find-s"></div><div class="td-tbl"><div class="td-hd" aria-hidden="true"><span>Symbol</span><span>Last</span><span>Chg</span><span>Chg%</span></div><div class="td-rows"></div></div><div class="td-rate" hidden></div>';
    if (o.lead) { top.classList.add('lead'); top.prepend(top.querySelector('.td-slot')); }
    const $ = (q, el = top) => el.querySelector(q), rows = $('.td-rows', side);
    let sym = '', q = null, isOpen = false, small = null, dead = false, cards = {}, alike = {}, folded = read('keyn.tx.fold', {}) || {}, timer = 0, asked = 0;

    // ── The stock and its price ──
    function drawPrice() {
      $('.td-id b').textContent = sym.replace(/^\^/, ''); $('.td-id span').textContent = q && q.name && q.name !== sym ? q.name : '';
      $('.td-id').setAttribute('aria-label', `${sym}. Switch stock`);
      const px = $('.td-px'), has = q && fin(q.price); px.classList.toggle('wait', !has);
      $('strong', px).textContent = has ? o.price(q.price) : ''; const em = $('em', px); em.className = has ? dir(q.changePct) : ''; em.textContent = has && fin(q.changePct) ? `${fin(q.change) ? `${q.change > 0 ? '+' : q.change < 0 ? '−' : ''}${Math.abs(q.change).toFixed(2)} ` : ''}(${pct(q.changePct)})` : '';
      const pre = has && /^PRE/.test(q.state || '') && fin(q.prePrice), post = has && !pre && q.state !== 'REGULAR' && fin(q.postPrice);
      const s = $('small', px); s.className = q && q.late ? 'late' : has && q.state === 'REGULAR' ? 'on' : '';
      s.textContent = !has ? '' : q.late ? 'Price may be behind' : q.state === 'REGULAR' ? 'Market open' : pre ? `Pre-market ${o.price(q.prePrice)} ${pct(q.prePct)}` : post ? `After hours ${o.price(q.postPrice)} ${pct(q.postPct)}` : 'At close';
    }

    // ── Switching stocks ──
    let stay = false;   // the next stock was picked in the panel
    const box = finder({ id: 'td-res', hint: 'Switch stock', say: o.lead ? 'Stock to chart' : 'Switch to another stock', skip: () => sym, name: s => (cards[s] || {}).name, onPick: (s, type) => pick(s, type) }), find = box.el, input = box.input;
    function pick(s, type, inPanel) { stay = !!inPanel; o.onPick(s, type); stay = false; if (small) open(false, true); }

    // On a small screen the box is in the panel, except while there is no stock yet: then it is what the bar is for
    function seat() { const at = small && sym ? $('.td-find-s', side) : $('.td-slot'); if (find.parentNode !== at) at.appendChild(find); }

    // ── The panel: what is like it ──
    // The rows stay as they are while one of them is looked at, so a click never pulls the list from under the pointer:
    // they change when the stock comes from anywhere else (`from` is the stock they were made for)
    let from = '';
    const num = (v, sign) => !fin(v) ? '' : `${sign && v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 1 && !sign ? 4 : 2 })}`;
    const groups = () => (alike[from] && alike[from].groups) || [], shutG = g => g.key in folded ? folded[g.key] : !!g.shut;
    function row(s, name) {
      const k = cards[s] || {}, me = s === sym && q && fin(q.price), p = me ? q.price : k.price, c = me ? q.change : k.change, d = me ? q.changePct : k.changePct, col = dir(d), full = name || (me && q.name) || (k.name !== s && k.name) || '';
      return `<button type="button" class="td-row" data-pick="${esc(s)}"${s === sym ? ' aria-current="true"' : ''} title="${esc(full)}"><b>${esc(s.replace(/^\^/, ''))}</b><span>${num(p)}</span><span class="${col}">${num(c)}</span><span class="${col}">${fin(d) ? pct(d).replace('+', '') : ''}</span></button>`;
    }
    function drawRows() {
      const got = alike[from], html = (from ? row(from) : '') + (!got ? '<i class="td-wait"></i><i class="td-wait"></i><i class="td-wait"></i>' : got.failed ? `<p class="td-none">${from ? 'Similar stocks' : 'The lists'} didn’t load. They’ll be tried again shortly.</p>` : !got.groups.length ? '<p class="td-none">We don’t have anything like it to show.</p>'
        : got.groups.map(g => `<button type="button" class="td-g" data-fold="${esc(g.key)}" aria-expanded="${!shutG(g)}"><svg class="tx-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>${esc(g.title)}</button>${shutG(g) ? '' : g.rows.map(r => row(r.symbol, r.name)).join('')}`).join(''));
      if (rows._h === html) return; const a = document.activeElement, f = a && rows.contains(a) ? a.dataset.pick || a.dataset.fold : null, y = side.scrollTop;
      rows.innerHTML = html; rows._h = html; side.scrollTop = y; if (f) { const b = [...rows.querySelectorAll('button')].find(x => (x.dataset.pick || x.dataset.fold) === f); if (b) b.focus({ preventScroll: true }); }
    }
    // Which stocks, once per stock, then their prices every minute while the panel is open and the page in view. A round that fails keeps the last ones
    async function refresh() {
      clearTimeout(timer); if (dead || !isOpen || document.hidden || !from && !o.start) return; const id = ++asked, s = from; drawRows();
      if (!alike[s] || alike[s].failed) { let d; try { d = s ? await getJSON(`/api/stock/${encodeURIComponent(s)}/similar`) : await o.start(); if (d && d.cards) cards = { ...d.cards, ...cards }; } catch (e) { d = { failed: true, groups: [] }; } if (dead) return; alike[s] = d && Array.isArray(d.groups) ? d : { groups: [] }; if (id !== asked) return; drawRows(); }
      const syms = [...new Set([...(s ? [s] : []), ...groups().filter(g => s || !shutG(g)).flatMap(g => g.rows.map(r => r.symbol))])].slice(0, 40);
      if (syms.length) try { Object.assign(cards, await getJSON('/api/cards?symbols=' + encodeURIComponent(syms.join(',')))); } catch (e) { /* the next round asks again */ }
      if (dead || id !== asked) return; drawRows(); timer = setTimeout(refresh, EVERY * (0.95 + Math.random() * 0.15));
    }
    const awake = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', awake);

    // ── Opening and closing the panel ──
    function open(on, tell) {
      on = !!on; const was = isOpen; isOpen = on; side.classList.toggle('open', on); veil.classList.toggle('open', on && !!small); side.inert = !on; const b = $('[data-td="side"]'); b.setAttribute('aria-expanded', String(on)); b.classList.toggle('on', on);
      if (on && !was) refresh(); if (!on) clearTimeout(timer); if (tell && was !== on) o.onSide(on);
    }
    const click = e => {
      const p = e.target.closest('[data-pick]'); if (p) return pick(p.dataset.pick, null, true); const g = e.target.closest('[data-fold]'); if (g) { const k = g.dataset.fold; folded[k] = !shutG(groups().find(x => x.key === k) || { key: k }); keep('keyn.tx.fold', folded); drawRows(); if (!from && !folded[k]) refresh(); return; } const b = e.target.closest('[data-td]'); if (!b) return;
      const k = b.dataset.td; if (k === 'close') o.onClose(); else if (k === 'side') open(!isOpen, true);
      else if (k === 'find') { if (small) open(true, true); else input.focus(); }
    };
    top.addEventListener('click', click); side.addEventListener('click', click); veil.addEventListener('click', () => open(false, true));

    return {
      top, side, veil, getJSON,
      symbol(s) {
        sym = s; q = null; top.classList.toggle('none', !s); input.placeholder = o.lead && !s ? 'Type a ticker or company' : 'Switch stock'; seat(); drawPrice(); $('.td-rate', side).hidden = true; if (stay && (from || o.start)) return drawRows();
        from = s; side.scrollTop = 0; $('[data-td="side"] span').textContent = s ? 'Similar' : 'Lists'; side.setAttribute('aria-label', s ? 'Similar stocks and ETFs' : 'Stock lists'); refresh();
      },
      quote(x) { q = x; drawPrice(); if (isOpen) drawRows(); },
      rating(t, next) {
        const b = $('.td-rate', side), has = t && fin(t.rating); b.hidden = !has && !next; if (b.hidden) return; const c = has ? t.rating >= 3.5 ? 'up' : t.rating < 2.5 ? 'dn' : '' : '';
        b.innerHTML = (has ? `<h2>Technical rating</h2><div class="td-rv"><b class="${c}">${esc(t.label)}</b><span>${t.rating.toFixed(1)} out of 5</span></div><i class="td-bar"><i class="${c}" style="width:${Math.max(4, Math.min(100, (t.rating - 1) / 4 * 100))}%"></i></i>` : '') + (next ? `<p>Next earnings <b>${esc(next)}</b></p>` : '');
      },
      small(on) { if (small === on) return; small = on; seat(); $('[data-td="find"]').setAttribute('aria-haspopup', on ? 'dialog' : 'listbox'); veil.classList.toggle('open', on && isOpen); },
      open, isOpen: () => isOpen, find: () => box.ready(), focus() { $('[data-td="close"]').focus({ preventScroll: true }); },
      destroy() { dead = true; clearTimeout(timer); box.shut(); document.removeEventListener('visibilitychange', awake); top.remove(); side.remove(); veil.remove(); },
    };
  }
  window.KeynDesk = { create, finder, getJSON, remember };
})();
