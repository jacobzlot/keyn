// Screener gallery: KEYN's ready-made screens and the visitor's own, each with live counts and leaders.
// Old links (screener.html?by=valuation&sector=…) open All stocks sorted that way.
(function () {
  'use strict';
  const { SCREENS, GROUPS, GROUP_NAMES, METRICS, esc, icon } = SCR;
  const $ = id => document.getElementById(id);

  const qs = new URLSearchParams(location.search);
  if (qs.get('by')) {
    const p = new URLSearchParams({ id: 'all', sort: qs.get('by') });
    if (qs.get('sector')) p.set('sector', qs.get('sector'));
    location.replace('screen.html?' + p);
    return;
  }

  let tab = location.hash === '#mine' ? 'mine' : 'keyn', rows = null;

  function stat(s, list) {
    if (!rows) return { n: null, top: [] };
    const out = SCR.run(s, rows);
    return { n: out.length, top: out.slice(0, 3) };
  }

  function card(s) {
    const { n, top } = stat(s);
    const k = s.sort && METRICS[s.sort] && !['market_cap', 'price', 'change_pct'].includes(s.sort) ? s.sort
      : s.sort === 'change_pct' ? 'change_pct' : 'market_cap';
    const lead = top.map(r => `<li>${KEYN.logo(r.symbol, 'sg-logo', 22)}<b>${esc(r.symbol)}</b><span>${esc(SCR.shortName(r.name))}</span><em>${SCR.cell(k, r[k])}</em></li>`).join('');
    return `<a class="sg-card g-${s.group.toLowerCase().replace(/\s+/g, '-')}" href="screen.html?id=${encodeURIComponent(s.id)}">
      <div class="sg-top">${icon(s.icon, 'sg-ic')}<div class="sg-t"><h3>${esc(s.name)}</h3><p>${esc(s.desc || describeFilters(s))}</p></div></div>
      <ul class="sg-lead${rows ? '' : ' loading'}">${rows ? lead || '<li class="sg-none">No stocks match right now</li>' : '<li></li><li></li><li></li>'}</ul>
      <div class="sg-foot"><span>${n == null ? '&nbsp;' : `<b>${n.toLocaleString()}</b> ${n === 1 ? 'stock' : 'stocks'}`}</span>
        <span class="sg-by">${rows && top.length ? 'by ' + esc(SCR.head(k)) : ''}</span>
        <svg class="sg-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></div>
    </a>`;
  }
  const describeFilters = s => s.filters.length ? s.filters.map(SCR.describe).join(', ') : 'No filters';

  function render() {
    document.querySelectorAll('#sg-tabs .sc-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    const mine = SCR.mine();
    document.querySelector('[data-tab="mine"]').textContent = mine.length ? `My screens (${mine.length})` : 'My screens';
    if (tab === 'mine') {
      $('sg-body').innerHTML = `<div class="sg-grid">${mine.map(m => card(Object.assign(SCR.find(m.id), { group: 'Mine' }))).join('')}
        <a class="sg-card sg-new" href="screen.html?id=new">${icon('grid', 'sg-ic')}<h3>Build a screen</h3>
          <p>Pick filters and columns from ${Object.keys(METRICS).length} measures, then save it here.</p></a></div>
        ${mine.length ? '' : '<p class="sg-note">Screens you save are kept in this browser.</p>'}`;
      return;
    }
    $('sg-body').innerHTML = GROUPS.map(g => `<section class="sg-sec"><h2>${esc(GROUP_NAMES[g])}</h2>
      <div class="sg-grid">${SCREENS.filter(s => s.group === g).map(card).join('')}
      ${g === 'Start here' ? `<a class="sg-card sg-new" href="screen.html?id=new">${icon('grid', 'sg-ic')}<h3>Build your own</h3>
        <p>Pick filters and columns from ${Object.keys(METRICS).length} measures across ${SCR.CATEGORIES.length} groups, then save it.</p></a>` : ''}</div></section>`).join('');
  }

  $('sg-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    history.replaceState(null, '', tab === 'mine' ? '#mine' : location.pathname);
    render();
  });

  render();
  const keys = new Set();
  for (const s of [...SCREENS, ...SCR.mine().map(m => SCR.find(m.id))]) for (const k of SCR.needs(s)) keys.add(k);
  SCR.load([...keys]).then(r => {
    rows = r;
    const asOf = SCR.cache.asOf ? new Date(SCR.cache.asOf + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
    $('sg-sub').textContent = `Find stocks that fit how you invest. ${rows.length.toLocaleString()} US stocks${asOf ? `, ratings updated ${asOf}` : ''}.`;
    render();
  }).catch(() => {});
})();
