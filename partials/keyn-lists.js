/* Keyn lists: named shortlists of stocks ("AI infrastructure", "Dividend income", ...).
 *
 * Stored in localStorage 'keyn_lists' and synced to the account by keyn-account.js, the same way
 * as the portfolio. A list can be made public: public lists show on the member's profile.
 *
 *   KL.all()                          [{ id, name, public, items: [{ ticker, type, addedAt }], createdAt, updatedAt }]
 *   KL.get(id) / KL.containing(sym)   one list / ids of the lists holding a ticker
 *   KL.create(name, { public })       the new list
 *   KL.rename(id, name), KL.remove(id), KL.setPublic(id, on)
 *   KL.add(id, sym, type), KL.drop(id, sym), KL.toggle(id, sym, type)
 *   KL.onChange(fn)                   called after any change, here or from another tab or a sync
 *   KL.picker(anchor, { ticker, type, onChange })   the "Save to list" popover
 *
 * The first read moves an old single shortlist (keyn_shortlist) into a list called "Watchlist".
 * It gets the fixed id 'watchlist', so two devices that both migrate end up with one list.
 */
(function () {
  'use strict';
  const KEY = 'keyn_lists', OLD = 'keyn_shortlist';
  const MAX_LISTS = 50, MAX_ITEMS = 250, NAME_MAX = 60;
  const SYM_OK = /^[A-Z0-9.^=-]{1,12}$/;
  const subs = new Set();

  const now = () => new Date().toISOString();
  const uid = () => 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  const cleanSym = s => String(s || '').toUpperCase().trim();

  function readRaw(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }

  function migrate() {
    const old = readRaw(OLD);
    const items = (Array.isArray(old) ? old : [])
      .filter(x => x && SYM_OK.test(cleanSym(x.ticker)))
      .map(x => ({ ticker: cleanSym(x.ticker), type: x.type === 'etf' ? 'etf' : 'stock', addedAt: now() }));
    if (!items.length) return [];
    const t = now();
    const lists = [{ id: 'watchlist', name: 'Watchlist', public: false, items, createdAt: t, updatedAt: t }];
    save(lists, true);
    return lists;
  }

  function all() {
    const v = readRaw(KEY);
    if (!Array.isArray(v)) return migrate();
    return v.filter(l => l && l.id && Array.isArray(l.items));
  }

  function save(lists, quiet) {
    try { localStorage.setItem(KEY, JSON.stringify(lists.slice(0, MAX_LISTS))); } catch (e) { /* storage full or blocked */ }
    if (!quiet) subs.forEach(fn => { try { fn(lists); } catch (e) { /* a subscriber's bug */ } });
  }

  function edit(id, fn) {
    const lists = all(), l = lists.find(x => x.id === id);
    if (!l) return null;
    fn(l);
    l.updatedAt = now();
    save(lists);
    return l;
  }

  const get = id => all().find(l => l.id === id) || null;
  const containing = sym => { sym = cleanSym(sym); return all().filter(l => l.items.some(i => i.ticker === sym)).map(l => l.id); };

  function create(name, opts = {}) {
    name = cleanName(name);
    if (!name) throw new Error('Give the list a name.');
    const lists = all();
    if (lists.length >= MAX_LISTS) throw new Error(`You can have up to ${MAX_LISTS} lists.`);
    if (lists.some(l => l.name.toLowerCase() === name.toLowerCase())) throw new Error('You already have a list with that name.');
    const t = now();
    const l = { id: uid(), name, public: !!opts.public, items: [], createdAt: t, updatedAt: t };
    lists.push(l);
    save(lists);
    return l;
  }
  function rename(id, name) {
    name = cleanName(name);
    if (!name) throw new Error('Give the list a name.');
    if (all().some(l => l.id !== id && l.name.toLowerCase() === name.toLowerCase())) throw new Error('You already have a list with that name.');
    return edit(id, l => { l.name = name; });
  }
  function remove(id) { save(all().filter(l => l.id !== id)); }
  const setPublic = (id, on) => edit(id, l => { l.public = !!on; });

  function add(id, sym, type) {
    sym = cleanSym(sym);
    if (!SYM_OK.test(sym)) return null;
    return edit(id, l => {
      if (l.items.some(i => i.ticker === sym)) return;
      if (l.items.length >= MAX_ITEMS) throw new Error(`A list holds up to ${MAX_ITEMS} stocks.`);
      l.items.unshift({ ticker: sym, type: type === 'etf' ? 'etf' : 'stock', addedAt: now() });
    });
  }
  const drop = (id, sym) => { sym = cleanSym(sym); return edit(id, l => { l.items = l.items.filter(i => i.ticker !== sym); }); };
  const toggle = (id, sym, type) => (get(id) || { items: [] }).items.some(i => i.ticker === cleanSym(sym)) ? drop(id, sym) : add(id, sym, type);

  function onChange(fn) { subs.add(fn); return () => subs.delete(fn); }
  // another tab, or the account sync writing the server's copy
  window.addEventListener('storage', e => { if (e.key === KEY) { const l = all(); subs.forEach(fn => { try { fn(l); } catch (x) { /* ignore */ } }); } });

  // ── Popover ────────────────────────────────────────────────────────────────
  const ICON = {
    check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    lock: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    globe: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 8h11M8 2.25c1.7 1.7 1.7 9.8 0 11.5M8 2.25c-1.7 1.7-1.7 9.8 0 11.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  };
  const STYLE = `
.kl-pop button,.kl-pop input{font-family:inherit}
.kl-pop{position:absolute;z-index:1200;width:300px;background:#fff;border-radius:14px;padding:6px;font-family:Inter,system-ui,sans-serif;
  box-shadow:0 0 0 1px rgba(16,24,40,.08),0 12px 32px -6px rgba(16,24,40,.18),0 4px 8px -2px rgba(16,24,40,.06);animation:kl-in .14s ease-out;color:#0b0f14}
@keyframes kl-in{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
.kl-hd{padding:10px 10px 8px;font-size:12px;font-weight:600;color:#667085;letter-spacing:.01em}
.kl-hd b{color:#0b0f14}
.kl-rows{max-height:260px;overflow:auto}
.kl-row{display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;border:0;background:none;border-radius:9px;cursor:pointer;font-weight:500;font-size:14px;line-height:1.2;color:inherit;text-align:left}
.kl-row:hover,.kl-row:focus-visible{background:#f4f5f7;outline:none}
.kl-box{width:18px;height:18px;border-radius:5px;flex:none;display:grid;place-items:center;box-shadow:inset 0 0 0 1.5px #c5cad3;color:#fff;transition:background .12s,box-shadow .12s}
.kl-box svg{width:12px;height:12px;opacity:0}
.kl-row[aria-checked=true] .kl-box{background:var(--accent,#7a2fe6);box-shadow:none}
.kl-row[aria-checked=true] .kl-box svg{opacity:1}
.kl-nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kl-meta{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:#98a2b3;font-variant-numeric:tabular-nums}
.kl-meta svg{width:12px;height:12px}
.kl-sep{height:1px;background:#eef0f3;margin:6px 4px}
.kl-new{display:flex;gap:6px;padding:4px}
.kl-new input{flex:1;min-width:0;height:34px;border:0;border-radius:8px;padding:0 10px;font-weight:500;font-size:13.5px;color:#0b0f14;box-shadow:inset 0 0 0 1px #d0d5dd;outline:none}
.kl-new input:focus{box-shadow:inset 0 0 0 1.5px var(--accent,#7a2fe6),0 0 0 3px rgba(122,47,230,.12)}
.kl-new button{height:34px;padding:0 12px;border:0;border-radius:8px;font-weight:600;font-size:13px;color:#fff;cursor:pointer;background:linear-gradient(180deg,#1d2430,#0b0f14)}
.kl-new button:disabled{opacity:.4;cursor:default}
.kl-add{display:flex;align-items:center;gap:8px;width:100%;padding:9px 10px;border:0;background:none;border-radius:9px;cursor:pointer;font-weight:600;font-size:13.5px;color:var(--accent,#7a2fe6)}
.kl-add:hover{background:rgba(122,47,230,.06)}
.kl-add svg{width:14px;height:14px}
.kl-err{color:#b42318;font-size:12px;padding:2px 10px 4px;min-height:0}
.kl-err:empty{display:none}
.kl-ft{display:flex;justify-content:space-between;align-items:center;padding:6px 10px 6px;font-size:12px;color:#98a2b3}
.kl-ft a{color:#475467;font-weight:600;text-decoration:none}.kl-ft a:hover{color:#0b0f14}
.kl-empty{padding:2px 10px 10px;font-size:13px;line-height:1.5;color:#667085}`;
  function style() {
    if (document.getElementById('kl-css')) return;
    const s = document.createElement('style'); s.id = 'kl-css'; s.textContent = STYLE; document.head.appendChild(s);
  }

  let open = null;
  function close() { if (open) { open.cleanup(); open = null; } }

  function picker(anchor, { ticker, type, onChange: changed } = {}) {
    if (open && open.anchor === anchor) { close(); return; }
    close(); style();
    const sym = cleanSym(ticker);
    const pop = document.createElement('div');
    pop.className = 'kl-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', `Save ${sym} to a list`);
    document.body.appendChild(pop);
    anchor.setAttribute('aria-expanded', 'true');

    let adding = false;
    function render() {
      const lists = all();
      const rowsHTML = lists.map(l => {
        const on = l.items.some(i => i.ticker === sym);
        return `<button type="button" class="kl-row" role="menuitemcheckbox" aria-checked="${on}" data-id="${esc(l.id)}">
          <span class="kl-box">${ICON.check}</span><span class="kl-nm">${esc(l.name)}</span>
          <span class="kl-meta" title="${l.public ? 'Public: shown on your profile' : 'Private'}">${l.public ? ICON.globe : ICON.lock}${l.items.length}</span></button>`;
      }).join('');
      const showForm = adding || !lists.length;
      pop.innerHTML = `<div class="kl-hd">Save <b>${esc(sym)}</b> to</div>
        ${lists.length ? `<div class="kl-rows" role="menu">${rowsHTML}</div><div class="kl-sep"></div>` : '<div class="kl-empty">Lists keep the stocks you\'re researching in one place. Start with one.</div>'}
        ${showForm ? `<form class="kl-new"><input maxlength="${NAME_MAX}" placeholder="${lists.length ? 'List name' : 'e.g. Watchlist'}" value="${lists.length ? '' : 'Watchlist'}" aria-label="New list name"><button>${lists.length ? 'Create' : 'Create & save'}</button></form>`
          : `<button type="button" class="kl-add">${ICON.plus}New list</button>`}
        <div class="kl-err" aria-live="polite"></div>
        <div class="kl-ft"><span>${lists.length ? lists.length + (lists.length === 1 ? ' list' : ' lists') : ''}</span><a href="portfolio.html#lists">Manage lists</a></div>`;
      pop.querySelectorAll('.kl-row').forEach(b => b.addEventListener('click', () => {
        try { toggle(b.dataset.id, sym, type); } catch (e) { pop.querySelector('.kl-err').textContent = e.message; return; }
        render(); pop.querySelector(`.kl-row[data-id="${CSS_ESC(b.dataset.id)}"]`)?.focus();
        if (changed) changed(containing(sym));
      }));
      const addBtn = pop.querySelector('.kl-add');
      if (addBtn) addBtn.addEventListener('click', () => { adding = true; render(); });
      const form = pop.querySelector('.kl-new');
      if (form) {
        const inp = form.querySelector('input'), go = form.querySelector('button');
        const sync = () => { go.disabled = !cleanName(inp.value); };
        inp.addEventListener('input', sync); sync();
        setTimeout(() => { inp.focus(); inp.select(); }, 0);
        form.addEventListener('submit', e => {
          e.preventDefault();
          try { const l = create(inp.value); add(l.id, sym, type); } catch (x) { pop.querySelector('.kl-err').textContent = x.message; return; }
          adding = false; render();
          if (changed) changed(containing(sym));
        });
      }
      place();
    }
    function place() {
      const r = anchor.getBoundingClientRect(), w = pop.offsetWidth;
      let left = r.right + scrollX - w;
      left = Math.max(scrollX + 8, Math.min(left, scrollX + document.documentElement.clientWidth - w - 8));
      pop.style.left = left + 'px';
      pop.style.top = (r.bottom + scrollY + 8) + 'px';
    }
    const outside = e => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
    const key = e => { if (e.key === 'Escape') { close(); anchor.focus(); } };
    setTimeout(() => document.addEventListener('mousedown', outside), 0);
    document.addEventListener('keydown', key);
    addEventListener('resize', place);
    open = { anchor, cleanup() {
      document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key);
      removeEventListener('resize', place); anchor.setAttribute('aria-expanded', 'false'); pop.remove();
    } };
    render();
    const first = pop.querySelector('.kl-row');
    if (first) first.focus();
  }
  const CSS_ESC = s => (window.CSS && window.CSS.escape ? window.CSS.escape(s) : String(s).replace(/"/g, '\\"'));

  window.KL = { all, get, containing, create, rename, remove, setPublic, add, drop, toggle, onChange, picker, close };
})();
