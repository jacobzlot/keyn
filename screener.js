// Screener: every rated stock, ranked by a KEYN rating or grade.
// screener.html?by=keyn|technical|wall_street|valuation|growth|profitability|momentum|revisions
//   &rating=Buy|A … &sector=… &cap=mega… &q=… &sort=col&dir=asc
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = v => v == null ? '—' : v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : '$' + (v / 1e6).toFixed(0) + 'M';
  const money = v => v == null ? '—' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = v => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  const dir = v => v == null || Math.abs(v) < 1e-9 ? 'sc-flat' : v > 0 ? 'sc-up' : 'sc-dn';

  const LABELS = ['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell'];
  const CLS = { 'Strong Buy': 'sb', 'Buy': 'b', 'Hold': 'h', 'Sell': 's', 'Strong Sell': 'ss' };
  const keynLabel = s => s <= 2 ? 'Strong Sell' : s === 3 ? 'Sell' : s <= 7 ? 'Hold' : s === 8 ? 'Buy' : 'Strong Buy';
  const fiveLabel = r => r < 1.5 ? 'Strong Sell' : r < 2.5 ? 'Sell' : r < 3.5 ? 'Hold' : r < 4.5 ? 'Buy' : 'Strong Buy';
  const GRADES = ['F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+'];
  const grade = p => GRADES[Math.min(12, Math.floor(p * 13))];
  const CAPS = { mega: 'Mega cap', large: 'Large cap', mid: 'Mid cap', small: 'Small cap', micro: 'Micro cap', nano: 'Nano cap' };

  // Rankable views: label, column key, kind, one-line description
  const VIEWS = {
    keyn:          ['KEYN', 'keyn', 'keyn', 'Our 1–10 rating of how likely a stock is to beat the S&P 500 over the next 12 months.'],
    technical:     ['Technical', 'technical', 'five', 'Price trend, nearness to the 52-week high and steadiness, on a 1–5 scale.'],
    wall_street:   ['Wall Street', 'wall_street', 'five', 'The average brokerage analyst rating, on a 1–5 scale. Ranked among stocks with 3 or more analysts.'],
    valuation:     ['Valuation', 'valuation', 'grade', 'How cheap the stock is against others in its sector.'],
    growth:        ['Growth', 'growth', 'grade', 'Sales, earnings and asset growth against others in its sector.'],
    profitability: ['Profitability', 'profitability', 'grade', 'Returns and margins against others in its sector.'],
    momentum:      ['Momentum', 'momentum', 'grade', 'Price performance over the past year against others in its sector.'],
    revisions:     ['Revisions', 'revisions', 'grade', 'Recent changes to analyst earnings estimates against others in its sector.'],
  };
  const GRADE_COLS = ['valuation', 'growth', 'profitability', 'momentum', 'revisions'];
  // Table columns: key, header, css class, default sort direction
  const COLS = [
    ['rank', '#', 'sc-c-rank', null],
    ['symbol', 'Company', 'sc-c-co', 'asc'],
    ['price', 'Price', 'sc-hide-md', 'desc'],
    ['change_pct', 'Today', 'sc-hide-lg', 'desc'],
    ['market_cap', 'Market Cap', 'sc-hide-sm', 'desc'],
    ['keyn', 'KEYN', 'sc-c-rt', 'desc'],
    ['technical', 'Technical', 'sc-c-rt', 'desc'],
    ['wall_street', 'Wall Street', 'sc-c-rt', 'desc'],
    ...GRADE_COLS.map(k => [k, VIEWS[k][0], 'sc-c-gr', 'desc']),
  ];
  const PAGE = 100;

  const qs = new URLSearchParams(location.search);
  const state = {
    by: VIEWS[qs.get('by')] ? qs.get('by') : 'keyn',
    rating: qs.get('rating') || '', sector: qs.get('sector') || '', cap: CAPS[qs.get('cap')] ? qs.get('cap') : '',
    q: qs.get('q') || '', sort: qs.get('sort') || '', dir: qs.get('dir') === 'asc' ? 'asc' : 'desc',
  };
  let all = [], shown = PAGE;

  const kind = () => VIEWS[state.by][2];
  const sortKey = () => state.sort && COLS.some(c => c[0] === state.sort && c[3]) ? state.sort : VIEWS[state.by][1];
  const labelOf = (r, k) => r[k] == null ? null : k === 'keyn' ? keynLabel(r[k]) : fiveLabel(r[k]);

  function sync() {
    const p = new URLSearchParams();
    if (state.by !== 'keyn') p.set('by', state.by);
    for (const k of ['rating', 'sector', 'cap', 'q']) if (state[k]) p.set(k, state[k]);
    if (state.sort) { p.set('sort', state.sort); if (state.dir === 'asc') p.set('dir', 'asc'); }
    history.replaceState(null, '', 'screener.html' + (p.toString() ? '?' + p : ''));
  }

  function renderTabs() {
    $('sc-tabs').innerHTML = Object.entries(VIEWS).map(([k, v]) =>
      `<button type="button" class="sc-tab${k === state.by ? ' active' : ''}" data-by="${k}"${k === state.by ? ' aria-current="true"' : ''}>${v[0]}</button>`).join('');
    $('sc-about').textContent = VIEWS[state.by][3];
    const opts = kind() === 'grade'
      ? [['', 'All grades'], ...['A', 'B', 'C', 'D', 'F'].map(g => [g, g + ' grades'])]
      : [['', 'All ratings'], ...LABELS.map(l => [l, l])];
    if (!opts.some(o => o[0] === state.rating)) state.rating = '';
    $('sc-rating').innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${v === state.rating ? ' selected' : ''}>${esc(l)}</option>`).join('');
  }

  function renderHead() {
    const sk = sortKey(), act = VIEWS[state.by][1];
    $('sc-head').innerHTML = '<tr>' + COLS.map(([k, h, cls, d]) => {
      const on = k === sk, arrow = on ? (state.dir === 'asc' ? '▲' : '▼') : '';
      const inner = d ? `<button type="button" data-sort="${k}">${esc(h)}<i>${arrow}</i></button>` : esc(h);
      return `<th class="${cls}${k === act ? ' sc-act' : ''}${on ? ' sc-sorted' : ''}"${on ? ` aria-sort="${state.dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${inner}</th>`;
    }).join('') + '</tr>';
  }

  function filtered() {
    const act = VIEWS[state.by][1], q = state.q.trim().toLowerCase();
    let rows = all.filter(r => r[act] != null);
    if (act === 'wall_street') rows = rows.filter(r => r.analysts >= 3);
    if (state.sector) rows = rows.filter(r => r.sector === state.sector);
    if (state.cap) rows = rows.filter(r => r.cap === state.cap);
    if (state.rating) rows = kind() === 'grade'
      ? rows.filter(r => grade(r[act])[0] === state.rating)
      : rows.filter(r => labelOf(r, act) === state.rating);
    if (q) rows = rows.filter(r => r.symbol.toLowerCase().startsWith(q) || (r.name || '').toLowerCase().includes(q));
    const sk = sortKey(), sgn = state.dir === 'asc' ? 1 : -1;
    const tie = { keyn: 'keyn_p', wall_street: 'analysts' }[sk];
    rows.sort((a, b) => {
      const x = a[sk], y = b[sk];
      if (x == null || y == null) return (x == null) - (y == null);
      if (sk === 'symbol') return sgn * x.localeCompare(y);
      return sgn * (x - y) || (tie ? (b[tie] || 0) - (a[tie] || 0) : 0) || b.market_cap - a.market_cap;
    });
    return rows;
  }

  const pill = l => l ? `<span class="sc-pill ${CLS[l]}">${l}</span>` : '<span class="sc-na">—</span>';
  const rt = (r, k) => r[k] == null ? '<span class="sc-na">—</span>'
    : `<span class="sc-rt"><b>${k === 'keyn' ? r[k] : r[k].toFixed(2)}</b>${pill(labelOf(r, k))}</span>`;
  const gr = v => v == null ? '<span class="sc-na">—</span>' : `<span class="sc-chip g${grade(v)[0]}">${grade(v)}</span>`;

  function render() {
    sync();
    renderHead();
    const rows = filtered(), act = VIEWS[state.by][1];
    $('sc-count').textContent = `${rows.length.toLocaleString()} ${rows.length === 1 ? 'stock' : 'stocks'}`;
    $('sc-reset').hidden = !(state.rating || state.sector || state.cap || state.q);
    $('sc-body').innerHTML = rows.slice(0, shown).map((r, i) => `
      <tr data-s="${esc(r.symbol)}">
        <td class="sc-c-rank">${i + 1}</td>
        <td class="sc-c-co"><a class="sc-sym" href="stock.html?s=${encodeURIComponent(r.symbol)}#ratings">${esc(r.symbol)}</a><div class="sc-name">${esc(r.name)}</div></td>
        <td class="sc-hide-md">${money(r.price)}</td>
        <td class="sc-hide-lg ${dir(r.change_pct)}">${pct(r.change_pct)}</td>
        <td class="sc-hide-sm">${big(r.market_cap)}</td>
        ${['keyn', 'technical', 'wall_street'].map(k => `<td class="sc-c-rt${k === act ? ' sc-act' : ''}">${rt(r, k)}</td>`).join('')}
        ${GRADE_COLS.map(k => `<td class="sc-c-gr${k === act ? ' sc-act' : ''}">${gr(r[k])}</td>`).join('')}
      </tr>`).join('') || `<tr><td colspan="${COLS.length}" class="sc-msg">No stocks match these filters.</td></tr>`;
    $('sc-more').hidden = rows.length <= shown;
    $('sc-more').textContent = `Show more (${(rows.length - shown).toLocaleString()} left)`;
  }

  // ── Events ──
  $('sc-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-by]');
    if (!b || b.dataset.by === state.by) return;
    state.by = b.dataset.by; state.sort = ''; state.dir = 'desc'; shown = PAGE;
    renderTabs(); render();
  });
  $('sc-head').addEventListener('click', e => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    const k = b.dataset.sort, def = COLS.find(c => c[0] === k)[3];
    if (sortKey() === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else state.dir = def;
    state.sort = k === VIEWS[state.by][1] && state.dir === 'desc' ? '' : k;
    shown = PAGE; render();
  });
  for (const k of ['rating', 'sector', 'cap']) $('sc-' + k).addEventListener('change', e => { state[k] = e.target.value; shown = PAGE; render(); });
  let qt;
  $('sc-q').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value; shown = PAGE; render(); }, 120); });
  $('sc-reset').addEventListener('click', () => {
    Object.assign(state, { rating: '', sector: '', cap: '', q: '' });
    $('sc-q').value = ''; $('sc-sector').value = ''; $('sc-cap').value = ''; renderTabs(); shown = PAGE; render();
  });
  $('sc-more').addEventListener('click', () => { shown += PAGE; render(); });
  $('sc-body').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-s]');
    if (tr && !e.target.closest('a')) location.href = `stock.html?s=${encodeURIComponent(tr.dataset.s)}#ratings`;
  });

  // ── Load ──
  $('sc-q').value = state.q;
  $('sc-cap').insertAdjacentHTML('beforeend', Object.entries(CAPS).map(([k, l]) => `<option value="${k}"${k === state.cap ? ' selected' : ''}>${l}</option>`).join(''));
  renderTabs();
  renderHead();
  fetch('/api/screener/ratings').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    all = d.rows.map(a => Object.fromEntries(d.cols.map((c, i) => [c, a[i]])));
    const secs = [...new Set(all.map(r => r.sector).filter(Boolean))].sort();
    $('sc-sector').insertAdjacentHTML('beforeend', secs.map(s => `<option${s === state.sector ? ' selected' : ''}>${esc(s)}</option>`).join(''));
    const asOf = d.as_of ? new Date(d.as_of + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    $('sc-sub').textContent = `${all.length.toLocaleString()} US stocks rated${asOf ? `, updated ${asOf}` : ''}`;
    $('sc-foot').textContent = 'Grades compare each stock with others in its sector. Ratings are not investment advice.';
    render();
  }).catch(() => {
    $('sc-body').innerHTML = `<tr><td colspan="${COLS.length}" class="sc-msg">Couldn’t load the screener. Try again shortly.</td></tr>`;
  });
})();
