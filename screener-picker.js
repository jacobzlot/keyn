// Screener: the panel that finds one measure out of 430+, for "Add filter" and "Sorted by".
// Search on top, categories on the left, the category's measures on the right; one click picks.
//   const p = ScreenerPicker(el);
//   p.open({ anchor, host, label, first, mark, pick })
//     host   positioned element the panel sits in (it is moved there, so it scrolls along with it)
//     first  optional extra category put on top: [name, icon, keys]; the key 'symbol' stands for the company name
//     mark   key -> html at the end of its row, or '' (what is picked already)
//     pick   called with the key
window.ScreenerPicker = function (el) {
  'use strict';
  const { METRICS, CATEGORIES, POPULAR, esc } = SCR;
  const LOCK = '<svg class="sx-lk" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/></svg>';
  const ICON = { 'At a Glance': 'grid', Ratings: 'star', 'Analysts & Earnings': 'target', Company: 'flag', 'Price & Volume': 'tag', Performance: 'trend',
                 Technicals: 'pulse', Valuation: 'percent', 'Fair Value & Scores': 'check', Financials: 'cash', Profitability: 'peak', Growth: 'sprout',
                 'Balance Sheet': 'layers', 'Dividends & Buybacks': 'coin', 'Ownership & Shorts': 'users', 'Moat & Business': 'shield', 'Keyn Formulas': 'key' };
  const ALL = Object.keys(METRICS);
  const inCat = c => c === 'At a Glance' ? [...new Set([...POPULAR, ...ALL.filter(k => METRICS[k].cat === c)])] : ALL.filter(k => METRICS[k].cat === c);
  const info = k => k === 'symbol' ? { label: 'Company', desc: 'The ticker symbol, A to Z.', cat: '' } : METRICS[k];
  let o = null, cats = [], cat = '', find = '', at = -1, list = [];

  function matches(t) {   // names that start with the search first, then names with it, then the rest
    const rank = k => { const l = METRICS[k].label.toLowerCase(), h = SCR.head(k).toLowerCase();
      return l === t || h === t ? 0 : l.startsWith(t) || h.startsWith(t) ? 1 : l.includes(t) || h.includes(t) ? 2 : METRICS[k].cat.toLowerCase().includes(t) ? 3 : 9; };
    return ALL.map(k => [rank(k), k]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  }
  function drawCats() {
    el.querySelector('.sx-pk-c').innerHTML = cats.map(([name, ic, keys]) =>
      `<button type="button" data-pcat="${esc(name)}" class="${name === cat && !find ? 'on' : ''}">${SCR.icon(ic)}<span>${esc(name)}</span><em>${keys.length}</em></button>`).join('');
  }
  function drawList() {
    const t = find.trim().toLowerCase(), all = t ? matches(t) : (cats.find(c => c[0] === cat) || cats[0])[2];
    list = all.filter(k => !SCR.isLocked(k)).concat(all.filter(k => SCR.isLocked(k)));   // what this visitor can use, first
    at = t && list.length ? 0 : -1;
    const box = el.querySelector('.sx-pk-l');
    box.innerHTML = list.map((k, i) => { const m = info(k), lk = SCR.isLocked(k), mk = lk ? '' : o.mark(k);
      return `<button type="button" id="sx-pk-${i}" data-pick="${k}" tabindex="-1" class="${mk ? 'on' : ''}${i === at ? ' at' : ''}${lk ? ' lk' : ''}" title="${esc(m.desc)}">
        <span><b>${esc(m.label)}</b><small>${t ? esc(m.cat) + ' · ' : ''}${esc(m.desc)}</small></span>${lk ? LOCK : mk}</button>`; }).join('')
      || '<p>Nothing matches that search.</p>';
    box.scrollTop = 0;
  }
  function move(d) {
    if (!list.length) return;
    at = Math.max(0, Math.min(list.length - 1, at + d));
    const rows = el.querySelectorAll('[data-pick]');
    rows.forEach((r, i) => r.classList.toggle('at', i === at));
    rows[at].scrollIntoView({ block: 'nearest' });
    el.querySelector('input').setAttribute('aria-activedescendant', 'sx-pk-' + at);
  }
  function place() {
    if (!o) return;
    const a = o.anchor().getBoundingClientRect(), h = o.host.getBoundingClientRect(), w = Math.min(620, h.width);
    el.style.width = w + 'px';
    el.style.left = Math.max(0, Math.min(a.left - h.left, h.width - w)) + 'px';
    el.style.top = a.bottom - h.top + 8 + 'px';
    el.style.height = Math.max(300, Math.min(480, innerHeight - a.bottom - 24)) + 'px';
  }
  function close(refocus) {
    if (!o) return;
    const a = o.anchor();
    o = null; el.hidden = true;
    a.setAttribute('aria-expanded', 'false');
    if (refocus) a.focus();
  }
  function open(opts) {
    close();
    o = opts; find = '';
    cats = [...(o.first ? [o.first] : []), ...CATEGORIES.map(c => [c, ICON[c], inCat(c)])];
    cat = cats[0][0];
    el.setAttribute('aria-label', o.label);
    el.innerHTML = `<label class="sx-pk-q"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg>
        <input type="search" placeholder="Search ${ALL.length} measures" aria-label="${esc(o.label)}" autocomplete="off" spellcheck="false" /></label>
      <div class="sx-pk-b"><div class="sx-pk-c"></div><div class="sx-pk-l"></div></div>`;
    o.host.appendChild(el);
    el.hidden = false;
    o.anchor().setAttribute('aria-expanded', 'true');
    drawCats(); drawList(); place();
    if (matchMedia('(hover: hover)').matches) el.querySelector('input').focus({ preventScroll: true });   // on touch the keyboard would cover the list
  }
  el.addEventListener('input', e => { find = e.target.value; drawCats(); drawList(); });
  el.addEventListener('click', e => {
    const c = e.target.closest('[data-pcat]'), b = e.target.closest('[data-pick]');
    if (c) { cat = c.dataset.pcat; find = el.querySelector('input').value = ''; drawCats(); drawList(); }
    else if (b) { const f = o.pick; close(); f(b.dataset.pick); }
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT' && at >= 0) { e.preventDefault(); const f = o.pick, k = list[at]; close(); f(k); }
    else if (e.key === 'Escape') { e.stopPropagation(); close(true); }
  });
  document.addEventListener('mousedown', e => { if (o && !el.contains(e.target) && !o.anchor().contains(e.target)) close(); });
  addEventListener('resize', place);
  return { open, close, isOpen: () => !!o };
};
