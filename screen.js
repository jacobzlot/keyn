// One screen: screen.html?id=<preset or saved id>|new  (&sort=<column>&sector=<name> from older links)
// Results table with sortable, removable columns; an editor for filters, columns and name; saved screens.
(function () {
  'use strict';
  const { METRICS, CATEGORIES, LABELS, CAPS, CAP_TIP, MOAT_LEVELS, TRENDS, esc, icon } = SCR;
  const $ = id => document.getElementById(id);
  const clone = o => JSON.parse(JSON.stringify(o));
  const PAGE = 50;

  // ── Load the screen ──
  const qs = new URLSearchParams(location.search);
  let id = qs.get('id') || 'all', isNew = id === 'new';
  let cur = isNew ? Object.assign(SCR.find('all'), { id: null, name: 'New screen', desc: '', icon: 'grid', group: 'Mine', filters: [] }) : SCR.find(id);
  if (!cur) {
    $('ss-name').textContent = 'Screen not found';
    $('ss-desc').innerHTML = 'It may have been deleted or saved in another browser. <a href="screener.html">See all screens</a>';
    document.querySelector('.ss-actions').hidden = true;
    $('ss-body').innerHTML = '';
    return;
  }
  let isMine = cur.group === 'Mine' && !isNew;
  let base = JSON.stringify(strip(cur));
  if (qs.get('sort') && METRICS[qs.get('sort')]) {
    const k = qs.get('sort');
    cur.sort = k; cur.dir = METRICS[k].dir;
    if (!cur.cols.includes(k)) cur.cols.splice(Math.min(3, cur.cols.length), 0, k);
  }
  if (qs.get('sector')) cur.filters.push({ k: 'sector', in: [qs.get('sector')] });

  let rows = null, page = 0, q = '';
  function strip(s) { return { name: s.name, desc: s.desc, cols: s.cols, filters: s.filters.filter(SCR.active), sort: s.sort, dir: s.dir }; }
  const dirty = () => isNew || JSON.stringify(strip(cur)) !== base;

  // ── Header ──
  function renderHead() {
    document.title = `KEYN – ${cur.name}`;
    $('ss-crumb').textContent = cur.name;
    $('ss-icon').innerHTML = icon(cur.icon, 'ss-ic g-' + (cur.group || 'mine').toLowerCase().replace(/\s+/g, '-'));
    $('ss-name').textContent = cur.name;
    $('ss-desc').textContent = cur.desc || (isMine ? 'Your screen' : '');
    $('ss-desc').hidden = !$('ss-desc').textContent;
    const d = dirty();
    $('ss-dirty').hidden = !d || isNew;
    $('ss-save').textContent = isMine ? 'Save' : 'Save as my screen';
    $('ss-save').disabled = isMine && !d;
    const items = [['csv', 'Download CSV']];
    if (d && !isNew) items.push(['reset', 'Undo changes']);
    if (isMine) items.push(['dup', 'Duplicate'], ['del', 'Delete screen']);
    $('ss-menu').innerHTML = items.map(([a, l]) => `<button type="button" data-act="${a}"${a === 'del' ? ' class="danger"' : ''}>${l}</button>`).join('');
  }

  // ── Filter chips ──
  function renderChips() {
    const fs = cur.filters.filter(SCR.active);
    $('ss-chips').innerHTML = fs.map(f => `<span class="ss-chip${SCR.cache.counts[f.k] === 0 ? ' warn' : ''}"${SCR.cache.counts[f.k] === 0 ? ' title="No data yet"' : ''}><button type="button" data-edit="${f.k}">${esc(SCR.describe(f))}</button>
        <button type="button" class="ss-chip-x" data-rm="${f.k}" aria-label="Remove filter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></span>`).join('')
      + `<button type="button" class="ss-add" data-add-filter><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>Add filter</button>`;
  }

  // ── Table ──
  function results() {
    let out = SCR.run(cur, rows);
    const t = q.trim().toLowerCase();
    if (t) out = out.filter(r => r.symbol.toLowerCase().startsWith(t) || (r.name || '').toLowerCase().includes(t));
    return out;
  }
  function renderTable() {
    const sk = cur.sort, arrow = k => k === sk ? `<i>${cur.dir === 'asc' ? '▲' : '▼'}</i>` : '<i></i>';
    $('ss-head').innerHTML = `<tr><th class="sc-c-rank">#</th>
      <th class="sc-c-co"><button type="button" data-sort="symbol">Company${arrow('symbol')}</button></th>
      ${cur.cols.map(k => `<th class="${thCls(k)}${k === sk ? ' sc-sorted' : ''}" title="${esc(METRICS[k].desc)}"><span class="ss-th"><button type="button" data-sort="${k}">${esc(SCR.head(k))}${arrow(k)}</button><button type="button" class="ss-th-x" data-rmcol="${k}" aria-label="Remove column ${esc(METRICS[k].label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></span></th>`).join('')}
      <th class="ss-th-add"><button type="button" data-add-col aria-label="Add column" title="Add column"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg></button></th></tr>`;
    if (!rows) return;
    const out = results(), pages = Math.max(1, Math.ceil(out.length / PAGE));
    page = Math.min(page, pages - 1);
    $('ss-count').innerHTML = `<b>${out.length.toLocaleString()}</b> ${out.length === 1 ? 'stock' : 'stocks'}`
      + (out.length > PAGE ? ` <span>${(page * PAGE + 1).toLocaleString()}–${Math.min(out.length, (page + 1) * PAGE).toLocaleString()} shown</span>` : '');
    $('ss-body').innerHTML = out.slice(page * PAGE, (page + 1) * PAGE).map((r, i) => `<tr data-s="${esc(r.symbol)}">
        <td class="sc-c-rank">${page * PAGE + i + 1}</td>
        <td class="sc-c-co"><div class="ss-co">${KEYN.logo(r.symbol, 'ss-logo', 28)}<div><a class="sc-sym" href="stock.html?s=${encodeURIComponent(r.symbol)}">${esc(r.symbol)}</a><div class="sc-name">${esc(SCR.shortName(r.name))}</div></div></div></td>
        ${cur.cols.map(k => `<td class="${thCls(k)}${k === sk ? ' sc-act' : ''}">${SCR.cell(k, r[k])}</td>`).join('')}<td></td></tr>`).join('')
      || `<tr><td colspan="${cur.cols.length + 3}" class="sc-msg">${esc(emptyWhy())}</td></tr>`;
    renderPager(pages);
  }
  function emptyWhy() {
    const none = cur.filters.filter(f => SCR.active(f) && SCR.cache.counts[f.k] === 0).map(f => METRICS[f.k].label);
    if (none.length) return `No stocks match: ${none.join(' and ')} ${none.length > 1 ? 'have' : 'has'} no data yet. It fills in after the next nightly update.`;
    return 'No stocks match. Try loosening a filter.';
  }
  const thCls = k => { const f = METRICS[k].fmt; return f === 'keyn' || f === 'five' || f === 'text' || f === 'level' || f === 'trend' || f === 'moat' ? 'sc-c-rt' : f === 'grade' ? 'sc-c-gr' : ''; };
  function renderPager(pages) {
    if (pages <= 1) { $('ss-pager').innerHTML = ''; return; }
    const nums = new Set([0, pages - 1, page - 1, page, page + 1].filter(n => n >= 0 && n < pages));
    let last = -1, html = `<button type="button" data-page="${page - 1}"${page === 0 ? ' disabled' : ''} aria-label="Previous page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>`;
    for (const n of [...nums].sort((a, b) => a - b)) {
      if (n - last > 1) html += '<span>…</span>';
      html += `<button type="button" data-page="${n}"${n === page ? ' class="on" aria-current="page"' : ''}>${n + 1}</button>`;
      last = n;
    }
    html += `<button type="button" data-page="${page + 1}"${page >= pages - 1 ? ' disabled' : ''} aria-label="Next page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
    $('ss-pager').innerHTML = html;
  }

  function render() { renderHead(); renderChips(); renderTable(); }
  async function refresh() {
    try { rows = await SCR.load(SCR.needs(cur)); }
    catch (e) { $('ss-body').innerHTML = `<tr><td class="sc-msg">Couldn’t load the screener. Try again shortly.</td></tr>`; return; }
    render();
  }

  // ── Page events ──
  $('ss-head').addEventListener('click', e => {
    const s = e.target.closest('[data-sort]'), x = e.target.closest('[data-rmcol]');
    if (x) { cur.cols = cur.cols.filter(k => k !== x.dataset.rmcol); render(); return; }
    if (e.target.closest('[data-add-col]')) { openEditor('cols'); return; }
    if (!s) return;
    const k = s.dataset.sort;
    if (cur.sort === k) cur.dir = cur.dir === 'asc' ? 'desc' : 'asc';
    else { cur.sort = k; cur.dir = k === 'symbol' ? 'asc' : METRICS[k].dir; }
    page = 0; render();
  });
  $('ss-chips').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]'), ed = e.target.closest('[data-edit]');
    if (rm) { cur.filters = cur.filters.filter(f => f.k !== rm.dataset.rm); page = 0; render(); }
    else if (ed) openEditor('filters', ed.dataset.edit);
    else if (e.target.closest('[data-add-filter]')) openEditor('filters');
  });
  $('ss-pager').addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    page = +b.dataset.page; renderTable();
    $('ss-wrap').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  let qt;
  $('ss-q').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { q = e.target.value; page = 0; renderTable(); }, 120); });
  $('ss-body').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-s]');
    if (tr && !e.target.closest('a')) location.href = `stock.html?s=${encodeURIComponent(tr.dataset.s)}`;
  });
  $('ss-edit').addEventListener('click', () => openEditor('filters'));
  $('ss-save').addEventListener('click', save);
  $('ss-more').addEventListener('click', e => { e.stopPropagation(); $('ss-menu').hidden = !$('ss-menu').hidden; });
  document.addEventListener('click', () => { $('ss-menu').hidden = true; });
  $('ss-menu').addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'csv') csv();
    if (act === 'reset') { cur = Object.assign(cur, JSON.parse(base)); cur.filters = clone(cur.filters); page = 0; refresh(); }
    if (act === 'dup') { const c = SCR.upsert(Object.assign(clone(cur), { id: SCR.newId(), name: cur.name + ' copy' })); if (c) location.href = 'screen.html?id=' + c.id; }
    if (act === 'del' && confirm(`Delete “${cur.name}”?`)) { SCR.remove(cur.id); location.href = 'screener.html#mine'; }
  });

  function save() {
    const s = clone(cur);
    if (!isMine) s.id = SCR.newId();
    const c = SCR.upsert(s);
    if (!c) { alert('Couldn’t save in this browser. Check that site storage is allowed.'); return; }
    cur = c; isMine = true; isNew = false; id = c.id;
    base = JSON.stringify(strip(cur));
    history.replaceState(null, '', 'screen.html?id=' + encodeURIComponent(c.id));
    render();
    toast('Saved to My screens');
  }
  function toast(t) {
    const el = document.createElement('div');
    el.className = 'ss-toast'; el.textContent = t;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('out'), 1800);
    setTimeout(() => el.remove(), 2200);
  }
  function csv() {
    const out = results(), cols = ['symbol', 'name', ...cur.cols];
    const cellText = (k, v) => k === 'symbol' || k === 'name' ? (v || '') : SCR.plain(k, v);
    const quote = v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const text = [cols.map(k => k === 'symbol' ? 'Symbol' : k === 'name' ? 'Name' : METRICS[k].label).map(quote).join(','),
                  ...out.map(r => cols.map(k => quote(String(cellText(k, r[k])))).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = cur.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ── Editor ──
  let draft = null, pane = 'filters', cat = 'Ratings', find = '', focusKey = null;

  function openEditor(p, key) {
    draft = clone(cur); pane = p; find = ''; focusKey = key || null;
    if (key && METRICS[key]) cat = METRICS[key].cat;
    $('ss-modal').hidden = false;
    document.body.classList.add('ss-lock');
    renderEditor();
  }
  function closeEditor() { $('ss-modal').hidden = true; document.body.classList.remove('ss-lock'); draft = null; }

  function count() {
    if (!rows || !draft) return;
    const ready = SCR.needs(draft).every(k => !METRICS[k] || SCR.cache.have.has(k));
    if (!ready) { SCR.load(SCR.needs(draft)).then(r => { rows = r; count(); }).catch(() => {}); return; }
    const n = SCR.run(draft, rows).length;
    // how many stocks each filter lets through on its own, so the one emptying the list is plain to see
    for (const box of $('ss-dlg-b').querySelectorAll('.ss-flt[data-k]')) {
      const f = draft.filters.find(x => x.k === box.dataset.k), el = box.querySelector('.ss-flt-n');
      if (!f || !el) continue;
      const have = SCR.cache.counts[f.k];
      el.textContent = have === 0 ? 'No data yet' : SCR.active(f)
        ? `${rows.reduce((a, r) => a + (SCR.test(f, r[f.k]) ? 1 : 0), 0).toLocaleString()} match alone` : '';
      el.classList.toggle('warn', have === 0);
    }
    $('ss-dlg-n').textContent = `${n.toLocaleString()} ${n === 1 ? 'result' : 'results'}`;
    $('ss-apply').textContent = n ? `Show ${n.toLocaleString()} ${n === 1 ? 'stock' : 'stocks'}` : 'Show results';
  }

  function catList() {
    return `<div class="ss-cats" role="tablist">${CATEGORIES.map(c => `<button type="button" role="tab" data-cat="${esc(c)}" class="${c === cat && !find ? 'on' : ''}">${esc(c)}</button>`).join('')}</div>`;
  }
  function metricList(mode) {
    const t = find.trim().toLowerCase();
    const ks = Object.keys(METRICS).filter(k => t ? (METRICS[k].label + ' ' + METRICS[k].cat).toLowerCase().includes(t) : METRICS[k].cat === cat);
    const on = k => mode === 'cols' ? draft.cols.includes(k) : draft.filters.some(f => f.k === k);
    return `<div class="ss-mets">${ks.map(k => `<button type="button" class="ss-met${on(k) ? ' on' : ''}" data-met="${k}">
        <span class="ss-box">${on(k) ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>' : ''}</span>
        <span class="ss-met-t"><b>${esc(METRICS[k].label)}</b>${t ? `<em>${esc(METRICS[k].cat)}</em>` : ''}${SCR.cache.counts[k] === 0 ? '<em class="warn">No data yet</em>' : ''}<small>${esc(METRICS[k].desc)}</small></span></button>`).join('')
      || '<p class="ss-empty">Nothing matches that search.</p>'}</div>`;
  }
  const search = () => `<label class="sc-search ss-find"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg>
      <input id="ss-find" type="search" placeholder="Search ${Object.keys(METRICS).length} measures" value="${esc(find)}" autocomplete="off" spellcheck="false" /></label>`;

  function renderEditor() {
    document.querySelectorAll('#ss-dlg-tabs .sc-tab').forEach(b => b.classList.toggle('active', b.dataset.pane === pane));
    let html = '';
    if (pane === 'name') {
      html = `<div class="ss-name-f"><label>Name<input id="ss-in-name" maxlength="60" value="${esc(draft.name)}" /></label>
        <label>Description<textarea id="ss-in-desc" maxlength="200" rows="3" placeholder="What this screen looks for">${esc(draft.desc || '')}</textarea></label>
        ${isMine ? '' : '<p class="ss-hint">Saving creates your own copy in My screens.</p>'}</div>`;
    } else {
      const right = pane === 'cols' ? selectedCols() : activeFilters();
      html = `${search()}<div class="ss-pick">${catList()}${metricList(pane)}<div class="ss-sel">${right}</div></div>`;
    }
    $('ss-dlg-b').innerHTML = html;
    if (pane !== 'name') {
      const inp = $('ss-find');
      if (find) { inp.focus(); inp.setSelectionRange(find.length, find.length); }
      if (focusKey) {
        const el = $('ss-dlg-b').querySelector(`.ss-flt[data-k="${focusKey}"]`);
        if (el) { el.scrollIntoView({ block: 'nearest' }); const i = el.querySelector('input'); if (i) i.focus(); el.classList.add('flash'); }
        focusKey = null;
      }
    }
    count();
  }

  function selectedCols() {
    return `<div class="ss-sel-h">Columns shown <span>${draft.cols.length}</span></div>
      <ol class="ss-cols" id="ss-cols">${draft.cols.map(k => `<li data-k="${k}"><span class="ss-grip" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="1.3"/><circle cx="15" cy="7" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="17" r="1.3"/><circle cx="15" cy="17" r="1.3"/></svg></span>
        <span class="ss-col-n">${esc(METRICS[k].label)}</span>
        <button type="button" class="ss-mv" data-up="${k}" aria-label="Move up"><svg viewBox="0 0 24 24"><path d="M7 14l5-5 5 5"/></svg></button>
        <button type="button" class="ss-mv" data-down="${k}" aria-label="Move down"><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></button>
        <button type="button" class="ss-rm" data-uncol="${k}" aria-label="Remove"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></li>`).join('')}</ol>
      ${draft.cols.length ? '<p class="ss-hint">Drag to reorder.</p>' : '<p class="ss-empty">Pick measures to show as columns.</p>'}`;
  }

  // Values a text filter can take, from the data
  function options(k) {
    if (k === 'cap') return Object.keys(CAPS).map(v => [v, CAPS[v], CAP_TIP[v]]);
    if (k === 'moat_level') return MOAT_LEVELS.map(v => [v, v]);
    if (k === 'trend') return ['1', '0', '-1'].map(v => [v, TRENDS[v]]);
    if (!rows || !SCR.cache.have.has(k)) return null;
    const n = {};
    for (const r of rows) if (r[k]) n[r[k]] = (n[r[k]] || 0) + 1;
    return Object.keys(n).sort().map(v => [v, v, n[v].toLocaleString()]);
  }
  function editor(f) {
    const kind = SCR.kindOf(f.k), m = METRICS[f.k];
    const toggles = (vals, cls) => `<div class="ss-tg ${cls || ''}">${vals.map(([v, l, tip]) => `<button type="button" data-tg="${esc(v)}" class="${f.in.includes(v) ? 'on' : ''}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(l)}</button>`).join('')}</div>`;
    if (kind === 'num') {
      const u = SCR.unit(f.k), val = v => v == null ? '' : +(v * u.m).toFixed(6);
      return `<div class="ss-rng"><label><span>Min</span><input type="number" step="any" inputmode="decimal" data-b="min" value="${val(f.min)}" placeholder="Any" />${u.s ? `<i>${u.s}</i>` : ''}</label>
        <span class="ss-to">to</span><label><span>Max</span><input type="number" step="any" inputmode="decimal" data-b="max" value="${val(f.max)}" placeholder="Any" />${u.s ? `<i>${u.s}</i>` : ''}</label></div>`;
    }
    if (kind === 'rating') return toggles(LABELS.map(l => [l, l]), 'rt');
    if (kind === 'grade') return toggles(['A', 'B', 'C', 'D', 'F'].map(g => [g, g]), 'gr');
    if (kind === 'date') return `<div class="ss-tg">${[7, 14, 30, 90].map(d => `<button type="button" data-days="${d}" class="${f.days === d ? 'on' : ''}">Next ${d} days</button>`).join('')}</div>`;
    const opts = options(f.k);
    if (!opts) return '<p class="ss-hint">Loading…</p>';
    if (opts.length <= 14) return toggles(opts);
    return `<input class="ss-opt-q" type="search" placeholder="Search ${esc(m.label.toLowerCase())}" data-optq />
      <div class="ss-opts">${opts.map(([v, l, n]) => `<label><input type="checkbox" data-opt="${esc(v)}"${f.in.includes(v) ? ' checked' : ''} /><span>${esc(l)}</span><em>${n || ''}</em></label>`).join('')}</div>`;
  }
  function activeFilters() {
    return `<div class="ss-sel-h">Filters <span>${draft.filters.length}</span>${draft.filters.length ? '<button type="button" class="ss-clear" data-clear>Clear all</button>' : ''}</div>
      ${draft.filters.map(f => `<div class="ss-flt${SCR.active(f) ? '' : ' idle'}" data-k="${f.k}">
        <div class="ss-flt-h"><b>${esc(METRICS[f.k].label)}</b><span class="ss-flt-n"></span><button type="button" class="ss-rm" data-unf="${f.k}" aria-label="Remove filter"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></div>
        ${editor(f)}</div>`).join('') || '<p class="ss-empty">Pick a measure on the left to filter by it.</p>'}`;
  }

  function addFilter(k) {
    if (draft.filters.some(f => f.k === k)) { focusKey = k; renderEditor(); return; }
    const kind = SCR.kindOf(k);
    draft.filters.push(kind === 'num' ? { k, min: null, max: null } : kind === 'date' ? { k, days: 7 } : { k, in: [] });
    if (!draft.cols.includes(k)) draft.cols.push(k);   // show what you filter on
    focusKey = k;
    if (kind === 'set' && !SCR.cache.have.has(k)) SCR.load([k]).then(r => { rows = r; if (draft) renderEditor(); }).catch(() => {});
    renderEditor();
  }
  const fOf = el => draft.filters.find(f => f.k === el.closest('.ss-flt').dataset.k);
  function refreshFilter(el) {   // after an edit: idle state and count, without re-rendering the inputs
    const box = el.closest('.ss-flt'), f = fOf(el);
    box.classList.toggle('idle', !SCR.active(f));
    count();
  }

  $('ss-dlg-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-pane]');
    if (b) { pane = b.dataset.pane; find = ''; renderEditor(); }
  });
  $('ss-modal').addEventListener('click', e => {
    if (e.target === $('ss-modal') || e.target.closest('[data-close]')) { closeEditor(); return; }
    const t = e.target;
    const c = t.closest('[data-cat]');
    if (c) { cat = c.dataset.cat; find = ''; renderEditor(); return; }
    const m = t.closest('[data-met]');
    if (m) {
      const k = m.dataset.met;
      if (pane === 'cols') {
        draft.cols = draft.cols.includes(k) ? draft.cols.filter(x => x !== k) : [...draft.cols, k];
        renderEditor();
      } else addFilter(k);
      return;
    }
    const un = t.closest('[data-uncol]');
    if (un) { draft.cols = draft.cols.filter(x => x !== un.dataset.uncol); renderEditor(); return; }
    const mv = t.closest('[data-up],[data-down]');
    if (mv) {
      const k = mv.dataset.up || mv.dataset.down, i = draft.cols.indexOf(k), j = i + (mv.dataset.up ? -1 : 1);
      if (j >= 0 && j < draft.cols.length) { [draft.cols[i], draft.cols[j]] = [draft.cols[j], draft.cols[i]]; renderEditor(); }
      return;
    }
    const unf = t.closest('[data-unf]');
    if (unf) { draft.filters = draft.filters.filter(f => f.k !== unf.dataset.unf); renderEditor(); return; }
    if (t.closest('[data-clear]')) { draft.filters = []; renderEditor(); return; }
    const tg = t.closest('[data-tg]');
    if (tg) {
      const f = fOf(tg), v = tg.dataset.tg;
      f.in = f.in.includes(v) ? f.in.filter(x => x !== v) : [...f.in, v];
      tg.classList.toggle('on'); refreshFilter(tg); return;
    }
    const dd = t.closest('[data-days]');
    if (dd) {
      fOf(dd).days = +dd.dataset.days;
      dd.parentNode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === dd));
      refreshFilter(dd);
    }
  });
  $('ss-modal').addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'ss-find') { find = t.value; const p = $('ss-dlg-b').querySelector('.ss-mets'), cats = $('ss-dlg-b').querySelector('.ss-cats');
      p.outerHTML = metricList(pane); cats.outerHTML = catList(); return; }
    if (t.id === 'ss-in-name') { draft.name = t.value.trim() || 'My screen'; return; }
    if (t.id === 'ss-in-desc') { draft.desc = t.value.trim(); return; }
    if (t.dataset.b) {
      const f = fOf(t), u = SCR.unit(f.k), v = t.value.trim() === '' ? null : parseFloat(t.value);
      f[t.dataset.b] = v == null || !isFinite(v) ? null : v / u.m;
      refreshFilter(t); return;
    }
    if (t.dataset.optq != null) {
      const s = t.value.trim().toLowerCase();
      t.nextElementSibling.querySelectorAll('label').forEach(l => { l.hidden = !!s && !l.textContent.toLowerCase().includes(s); });
    }
  });
  $('ss-modal').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.opt == null) return;
    const f = fOf(t), v = t.dataset.opt;
    f.in = t.checked ? [...new Set([...f.in, v])] : f.in.filter(x => x !== v);
    refreshFilter(t);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('ss-modal').hidden) closeEditor(); });
  $('ss-apply').addEventListener('click', () => {
    draft.filters = draft.filters.filter(SCR.active);
    cur = draft; page = 0;
    closeEditor();
    refresh();
  });

  // Drag to reorder columns (pointer events, so it works with touch too)
  let drag = null;
  $('ss-modal').addEventListener('pointerdown', e => {
    const g = e.target.closest('.ss-grip');
    if (!g) return;
    const li = g.closest('li');
    drag = { li, list: li.parentNode };
    li.classList.add('drag');
    g.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  $('ss-modal').addEventListener('pointermove', e => {
    if (!drag) return;
    const items = [...drag.list.children].filter(x => x !== drag.li);
    const after = items.find(x => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    drag.list.insertBefore(drag.li, after || null);
  });
  const endDrag = () => {
    if (!drag) return;
    drag.li.classList.remove('drag');
    draft.cols = [...drag.list.children].map(li => li.dataset.k);
    drag = null;
  };
  $('ss-modal').addEventListener('pointerup', endDrag);
  $('ss-modal').addEventListener('pointercancel', endDrag);

  render();
  refresh();
})();
