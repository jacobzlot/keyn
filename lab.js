// Laboratory: raw data tables. A dataset on the left; companies (tickers or a group), time span and
// filters above the table. One company with a statement dataset can be laid out like a 10-K
// (periods across). The URL holds the whole state, so links share exactly; the last state is kept too.
//   laboratory.html?d=<dataset>&s=AAPL,MSFT | &sector=&industry=&size=mega,large
//                  &p=A|Q &r=<range> | &from=&to= &c=<cols> &f=<filters JSON> &o=<-col> &lay=table|statement &x=1
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ACC = window.KEYNAccount || null;
  const PAGE = 100;
  const STORE = 'keyn_lab';
  const DEFAULT_SYMS = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL'];
  const MINUS = '\u2212';
  const NA = '<span class="lb-na">–</span>';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9.\-^=]{0,19}$/;

  // Rail groups (tints match the screener's) and dataset icons
  const TINT = { Company: 'g-co', Market: 'g-mk', Analysts: 'g-an', Ownership: 'g-ow' };
  const ICON = {
    snapshot: '<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>',
    financials: '<path d="M7 3.5h7l4.5 4.5v12.5h-11.5z"/><path d="M14 3.5V8h4.5M10 12.5h5.5M10 16.5h5.5"/>',
    history: '<path d="M4 20h16"/><path d="M7 16.5v-4M11 16.5V9M15 16.5v-5.5M19 16.5V5"/>',
    prices: '<path d="M3.5 16.5l5-5 4 4 8-8"/><path d="M15 7.5h5.5V13"/>',
    consensus: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6"/>',
    estimates: '<path d="M3.5 17l4.5-4.5 3 3 3.5-3.5"/><path d="M17 9.5l1.2-1.2M20 6.5l.8-.8"/><path d="M4 5h5M4 8.5h3"/>',
    actions: '<path d="M8 19.5V5M4.5 8.5L8 5l3.5 3.5"/><path d="M16 4.5V19M12.5 15.5L16 19l3.5-3.5"/>',
    insiders: '<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M18.5 4.5v5M16 7h5"/>',
    institutions: '<path d="M3.5 9L12 4.5 20.5 9"/><path d="M5.5 10.5v7M9.8 10.5v7M14.2 10.5v7M18.5 10.5v7M3.5 20h17"/>',
  };
  const icon = (id, cls) => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[id] || ICON.snapshot}</svg>`;
  // Time presets per dataset: [label, days back]; 0 = everything (or the latest set)
  const PRESETS = {
    financials: [['2Y', 731], ['3Y', 1096], ['All', 0]],
    history: [['5Y', 1826], ['10Y', 3653], ['All', 0]],
    prices: [['1M', 31], ['3M', 91], ['6M', 182], ['1Y', 365], ['All', 0]],
    consensus: [['1M', 31], ['3M', 91], ['6M', 182], ['1Y', 365], ['All', 0]],
    estimates: [['Latest', 0], ['1M', 31], ['3M', 91], ['1Y', 365]],
    actions: [['3M', 91], ['1Y', 365], ['All', 0]],
    insiders: [['3M', 91], ['1Y', 365], ['2Y', 731], ['All', 0]],
    institutions: [['1Y', 365], ['2Y', 731], ['All', 0]],
  };
  // Columns shown with a sign and green/red: changes and growth rates
  const SIGNED = /(^change|_chg$|_yoy$|growth|upside|^off_high$|pt_change|_rev_)/;
  const OPS = {
    number: [['gt', 'Above'], ['gte', 'At least'], ['lt', 'Below'], ['lte', 'At most'], ['eq', 'Equal to'], ['ne', 'Not equal to'], ['notempty', 'Has a value'], ['empty', 'Is empty']],
    date: [['gte', 'On or after'], ['lte', 'On or before'], ['gt', 'After'], ['lt', 'Before'], ['eq', 'On'], ['notempty', 'Has a value'], ['empty', 'Is empty']],
    text: [['contains', 'Contains'], ['eq', 'Is'], ['ne', 'Is not'], ['starts', 'Starts with'], ['notempty', 'Has a value'], ['empty', 'Is empty']],
    bool: [['yes', 'Is yes'], ['no', 'Is no'], ['empty', 'Is empty']],
  };
  const OP_WORD = { gt: 'above', gte: 'at least', lt: 'below', lte: 'at most', eq: '=', ne: 'not', contains: 'contains', starts: 'starts with', empty: 'is empty', notempty: 'has a value' };
  const DATE_WORD = { gt: 'after', gte: 'from', lt: 'before', lte: 'until', eq: 'on' };

  // ── API ──
  async function api(path) {
    if (ACC) return ACC.api(path);
    const r = await fetch(path, { headers: { Accept: 'application/json' } });
    let d = null;
    try { d = await r.json(); } catch (e) { /* empty body */ }
    if (!r.ok) { const e = new Error((d && d.error) || 'Request failed'); e.status = r.status; e.code = d && d.code; throw e; }
    return d;
  }

  // ── State ──
  let CAT = null, DS = null, T = null, page = 0, req = 0, loading = false;
  const S = { d: 'snapshot', mode: 'tickers', syms: [], sector: '', industry: '', size: [], period: 'A', range: null,
              from: '', to: '', cols: null, filters: [], sort: null, lay: 'auto', exact: false };
  const colOf = k => DS && DS.columns.find(c => c.key === k);
  const presets = () => PRESETS[S.d] || [['All', 0]];
  const isKey = k => DS.keys.includes(k);
  const canLoad = () => S.mode === 'group' ? !!(S.sector || S.industry || S.size.length) : S.syms.length > 0;
  const statementOk = () => DS && DS.statement && S.mode === 'tickers' && S.syms.length === 1;
  const layout = () => statementOk() && S.lay !== 'table' ? 'statement' : 'table';

  function readUrl() {
    const q = new URLSearchParams(location.search);
    let src = q;
    if (![...q.keys()].length) {   // no link state: the last table this browser looked at
      try { src = new URLSearchParams(JSON.parse(localStorage.getItem(STORE)) || ''); } catch (e) { src = new URLSearchParams(); }
    }
    const list = k => (src.get(k) || '').split(',').map(s => s.trim()).filter(Boolean);
    S.d = src.get('d') || 'snapshot';
    S.syms = list('s').map(s => s.toUpperCase()).filter(s => TICKER_RE.test(s)).slice(0, 50);
    S.sector = src.get('sector') || ''; S.industry = src.get('industry') || ''; S.size = list('size');
    S.mode = (S.sector || S.industry || S.size.length) && !S.syms.length ? 'group' : 'tickers';
    S.period = src.get('p') === 'Q' ? 'Q' : 'A';
    S.range = src.get('r'); S.from = src.get('from') || ''; S.to = src.get('to') || '';
    if (S.from || S.to) S.range = 'custom';
    S.cols = src.get('c') ? list('c') : null;
    try { S.filters = (JSON.parse(src.get('f') || '[]') || []).map(([k, op, v]) => ({ k, op, v })); } catch (e) { S.filters = []; }
    const o = src.get('o');
    S.sort = o ? [o.replace(/^-/, ''), o.startsWith('-')] : null;
    S.lay = ['table', 'statement'].includes(src.get('lay')) ? src.get('lay') : 'auto';
    S.exact = src.get('x') === '1';
    if (!S.syms.length && S.mode === 'tickers') S.syms = mine('keyn_portfolio').slice(0, 12);
    if (!S.syms.length && S.mode === 'tickers') S.syms = DEFAULT_SYMS.slice();
  }
  function urlState() {
    const p = new URLSearchParams();
    p.set('d', S.d);
    if (S.mode === 'group') {
      if (S.sector) p.set('sector', S.sector);
      if (S.industry) p.set('industry', S.industry);
      if (S.size.length) p.set('size', S.size.join(','));
    } else if (S.syms.length) p.set('s', S.syms.join(','));
    if (DS && DS.periods && S.period === 'Q') p.set('p', 'Q');
    if (DS && DS.date) {
      if (S.range === 'custom') { if (S.from) p.set('from', S.from); if (S.to) p.set('to', S.to); }
      else if (S.range) p.set('r', S.range);
    }
    if (S.cols) p.set('c', S.cols.join(','));
    if (S.filters.length) p.set('f', JSON.stringify(S.filters.map(f => [f.k, f.op, f.v])));
    if (S.sort) p.set('o', (S.sort[1] ? '-' : '') + S.sort[0]);
    if (S.lay !== 'auto') p.set('lay', S.lay);
    if (S.exact) p.set('x', '1');
    return p;
  }
  function saveState() {
    const p = urlState();
    history.replaceState(null, '', 'laboratory.html?' + p);
    try { localStorage.setItem(STORE, JSON.stringify(p.toString())); } catch (e) { /* private mode */ }
  }
  // Tickers from this browser's portfolio or shortlist
  function mine(key) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || '[]');
      return [...new Set((Array.isArray(v) ? v : []).map(x => String((x && (x.ticker || x.symbol)) || x || '').toUpperCase()).filter(s => TICKER_RE.test(s)))];
    } catch (e) { return []; }
  }

  // The date span a range preset stands for
  function dates() {
    if (!DS || !DS.date) return ['', ''];
    if (S.range === 'custom') return [S.from, S.to];
    const p = presets().find(x => x[0] === S.range);
    if (!p || !p[1]) return ['', ''];
    const d = new Date(Date.now() - p[1] * 864e5);
    return [d.toISOString().slice(0, 10), ''];
  }
  function defaultRange() {
    const ps = presets(), want = DS.rangeDays || 0;
    return (ps.find(p => p[1] === want) || ps.find(p => !p[1]) || ps[ps.length - 1])[0];
  }

  // Request parameters for the table (and the CSV, which takes the same ones)
  function params() {
    const p = new URLSearchParams();
    p.set('dataset', S.d);
    if (S.mode === 'group') {
      if (S.sector) p.set('sector', S.sector);
      if (S.industry) p.set('industry', S.industry);
      if (S.size.length) p.set('size', S.size.join(','));
    } else p.set('symbols', S.syms.join(','));
    if (DS.periods) p.set('period', S.period);
    const [f, t] = dates();
    if (f) p.set('from', f);
    if (t) p.set('to', t);
    if (S.cols) p.set('columns', S.cols.join(','));
    if (S.filters.length) p.set('filters', JSON.stringify(S.filters.map(x => [x.k, x.op, x.v])));
    if (S.sort) p.set('sort', (S.sort[1] ? '-' : '') + S.sort[0]);
    return p;
  }

  // ── Formatting ──
  const commas = (v, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const trim = (v, d) => v.toLocaleString('en-US', { maximumFractionDigits: d });
  function compact(a) {
    return a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M'
      : a >= 1e4 ? (a / 1e3).toFixed(1) + 'K' : commas(a, a < 10 && a % 1 ? 2 : 0);
  }
  function date(v) {
    if (!v) return '';
    const [y, m, d] = v.slice(0, 10).split('-').map(Number);
    return `${MONTHS[m - 1]} ${d}, ${y}`;
  }
  // Text of one value (no markup)
  function text(c, v, exact) {
    if (v == null || v === '') return '';
    if (c.type === 'date') return date(v);
    if (c.type === 'bool') return v ? 'Yes' : 'No';
    if (c.type === 'text') return String(v);
    const a = Math.abs(v), signed = SIGNED.test(c.key);
    const sign = v < 0 ? MINUS : signed && v > 0 ? '+' : '';
    switch (c.unit) {
      case 'usd': return sign + '$' + (exact ? commas(a, a < 1000 && a % 1 ? 2 : 0) : compact(a));
      case 'usd_ps': return sign + '$' + (exact ? trim(a, 4) : a > 0 && a < 0.1 ? a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : commas(a, 2));
      case 'pct': return sign + (exact ? trim(a * 100, 4) : (a * 100).toFixed(1)) + '%';
      case 'x': return sign + (exact ? trim(a, 4) : a.toFixed(1)) + 'x';
      case 'ratio': case 'rating': return sign + (exact ? trim(a, 4) : a.toFixed(2));
      case 'shares': return sign + (exact ? commas(a) : compact(a));
      case 'count': return sign + commas(Math.round(a));
      default: return sign + trim(a, 4);
    }
  }
  function cell(c, v) {
    const t = text(c, v, S.exact);
    if (t === '') return NA;
    if (c.type === 'text' && c.key !== 'symbol') return `<span class="lb-txt" title="${esc(t)}">${esc(t)}</span>`;
    return esc(t);
  }
  function tone(c, v) {
    if (c.type !== 'number' || v == null) return '';
    if (v < 0) return SIGNED.test(c.key) ? ' lb-dn' : ' lb-neg';
    return v > 0 && SIGNED.test(c.key) ? ' lb-up' : '';
  }
  const alignL = c => c.type !== 'number';

  // ── Rail ──
  function renderRail() {
    const groups = {};
    CAT.datasets.forEach(d => (groups[d.group] = groups[d.group] || []).push(d));
    $('lb-rail').innerHTML = Object.entries(groups).map(([g, ds]) => `<div class="lb-rg"><div class="lb-rg-h">${esc(g)}</div>${ds.map(d =>
      `<a class="lb-ri${d.id === S.d ? ' on' : ''}" href="laboratory.html?d=${d.id}" data-ds="${d.id}" title="${esc(d.desc)}">${icon(d.id, 'lb-ri-ic ' + TINT[d.group])}<span>${esc(d.label)}</span></a>`).join('')}</div>`).join('')
      + '<p class="lb-rail-note">Company figures come from SEC filings; prices and analyst data are refreshed every night.</p>';
  }
  $('lb-rail').addEventListener('click', e => {
    const a = e.target.closest('[data-ds]');
    if (!a || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (a.dataset.ds !== S.d) setDataset(a.dataset.ds);
  });

  function setDataset(id) {
    S.d = id;
    DS = CAT.datasets.find(d => d.id === id) || CAT.datasets[0];
    S.d = DS.id;
    S.cols = null; S.sort = null; S.range = defaultRange(); S.from = S.to = '';
    S.filters = S.filters.filter(f => colOf(f.k));
    T = null;
    renderAll();
    load();
    const r = $('lb-rail').querySelector('.lb-ri.on');
    if (r && r.scrollIntoView && matchMedia('(max-width: 900px)').matches) r.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }

  // ── Header and builder ──
  function renderHead() {
    $('lb-icon').innerHTML = icon(DS.id, 'lb-ic ' + TINT[DS.group]);
    $('lb-name').textContent = DS.label;
    $('lb-desc').textContent = DS.desc;
    $('lb-foot').textContent = DS.source + ' Nothing here is investment advice.';
    document.title = `KEYN – Laboratory – ${DS.label}`;
  }
  function seg(el, attr, val) { el.querySelectorAll(`[data-${attr}]`).forEach(b => b.classList.toggle('on', b.dataset[attr] === val)); }

  function renderBuilder() {
    seg($('lb-mode'), 'mode', S.mode);
    $('lb-tickers').hidden = S.mode !== 'tickers';
    $('lb-group').hidden = S.mode !== 'group';
    renderChips();
    renderGroup();
    // Time row: period toggle and/or date range
    $('lb-when').hidden = !DS.periods && !DS.date;
    $('lb-period').hidden = !DS.periods;
    seg($('lb-period'), 'period', S.period);
    $('lb-dates').hidden = !DS.date;
    if (DS.date) {
      if (!S.range) S.range = defaultRange();
      $('lb-presets').innerHTML = presets().map(([l]) => `<button type="button" data-range="${l}" class="${S.range === l ? 'on' : ''}">${l}</button>`).join('');
      const [f, t] = dates();
      $('lb-from').value = f; $('lb-to').value = t;
    }
    renderFilters();
  }
  function renderChips() {
    $('lb-chips').innerHTML = S.syms.map(s => `<span class="lb-chip"><a href="stock.html?s=${encodeURIComponent(s)}" title="Open ${esc(s)}">${esc(s)}</a>` +
      `<button type="button" class="lb-chip-x" data-rm="${esc(s)}" aria-label="Remove ${esc(s)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></span>`).join('');
    const quick = [];
    const port = mine('keyn_portfolio'), short = mine('keyn_shortlist');
    if (port.length) quick.push(`<button type="button" data-quick="keyn_portfolio">My portfolio</button>`);
    if (short.length) quick.push(`<button type="button" data-quick="keyn_shortlist">My shortlist</button>`);
    if (S.syms.length) quick.push(`<button type="button" data-quick="clear">Clear</button>`);
    $('lb-quick').innerHTML = quick.join('');
    $('lb-q').placeholder = S.syms.length ? 'Add a ticker' : 'Add a ticker, e.g. AAPL';
  }
  function renderGroup() {
    if (!CAT) return;
    const secs = CAT.groups.sectors;
    $('lb-sector').innerHTML = `<option value="">Any sector</option>` + secs.map(s => `<option value="${esc(s.name)}"${s.name === S.sector ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    const inds = (S.sector ? secs.filter(s => s.name === S.sector) : secs).flatMap(s => s.industries)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (S.industry && !inds.some(i => i.name === S.industry)) S.industry = '';
    $('lb-industry').innerHTML = `<option value="">Any industry</option>` + inds.map(i => `<option value="${esc(i.name)}"${i.name === S.industry ? ' selected' : ''}>${esc(i.name)} (${i.count})</option>`).join('');
    $('lb-size').innerHTML = CAT.groups.sizes.map(z => `<button type="button" data-size="${z.key}" class="${S.size.includes(z.key) ? 'on' : ''}" title="${esc(sizeTip(z))}">${esc(z.label)}</button>`).join('');
  }
  const money = v => '$' + compact(v).replace(/\.0+(?=[A-Z]|$)/, '');
  const sizeTip = z => !z.min ? `Under ${money(z.max)}` : !z.max ? `${money(z.min)} and up` : `${money(z.min)} to ${money(z.max)}`;

  function renderFilters() {
    $('lb-filters').innerHTML = S.filters.map((f, i) => {
      const c = colOf(f.k);
      if (!c) return '';
      return `<span class="lb-chip lb-fchip"><button type="button" data-editf="${i}">${esc(filterText(c, f))}</button>` +
        `<button type="button" class="lb-chip-x" data-rmf="${i}" aria-label="Remove filter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></span>`;
    }).join('');
    $('lb-addf').classList.toggle('only', !S.filters.length);
  }
  function filterText(c, f) {
    if (c.type === 'bool') return `${c.label} ${f.op === 'empty' ? 'is empty' : f.v ? 'yes' : 'no'}`;
    if (f.op === 'empty' || f.op === 'notempty') return `${c.label} ${OP_WORD[f.op]}`;
    if (c.type === 'date') return `${c.label} ${DATE_WORD[f.op] || OP_WORD[f.op]} ${date(f.v)}`;
    if (c.type === 'text') return `${c.label} ${OP_WORD[f.op]} “${f.v}”`;
    return `${c.label} ${OP_WORD[f.op]} ${text(Object.assign({}, c, { key: '' }), f.v, false)}`;
  }

  // ── Ticker search ──
  let sugT = null, sugReq = 0, sugItems = [], sugAt = -1;
  function addSyms(list) {
    let added = 0, full = false;
    for (let s of list) {
      s = s.trim().toUpperCase().replace(/\./g, '-');
      if (!s || !TICKER_RE.test(s) || S.syms.includes(s)) continue;
      if (S.syms.length >= CAT.limits.symbols) { full = true; break; }
      S.syms.push(s); added++;
    }
    if (full) toast(`Up to ${CAT.limits.symbols} companies at a time`);
    if (added) { page = 0; renderChips(); syncLayout(); load(); }
    return added;
  }
  function closeSug() { $('lb-sug').hidden = true; sugItems = []; sugAt = -1; }
  function drawSug() {
    const box = $('lb-sug');
    if (!sugItems.length) { closeSug(); return; }
    box.innerHTML = sugItems.map((r, i) => `<button type="button" role="option" class="lb-sug-r${i === sugAt ? ' on' : ''}${S.syms.includes(r.symbol) ? ' have' : ''}" data-sym="${esc(r.symbol)}">
      <b>${esc(r.symbol)}</b><span>${esc(r.name || '')}</span>${S.syms.includes(r.symbol) ? '<em>Added</em>' : r.is_etf ? '<em>ETF</em>' : ''}</button>`).join('');
    box.hidden = false;
  }
  $('lb-q').addEventListener('input', e => {
    const v = e.target.value;
    if (/[,\s]/.test(v) && v.trim()) {   // typed or pasted a list: add each ticker
      const parts = v.split(/[,\s]+/), last = /[,\s]$/.test(v) ? '' : parts.pop();
      addSyms(parts);
      e.target.value = last;
      if (!last) { closeSug(); return; }
    }
    const q = e.target.value.trim();
    clearTimeout(sugT);
    if (!q) { closeSug(); return; }
    const id = ++sugReq;
    sugT = setTimeout(async () => {
      try {
        const d = await (await fetch('/api/search?q=' + encodeURIComponent(q))).json();
        if (id !== sugReq) return;
        sugItems = (d.results || []).slice(0, 8); sugAt = sugItems.length ? 0 : -1;
        drawSug();
      } catch (err) { closeSug(); }
    }, 140);
  });
  $('lb-q').addEventListener('keydown', e => {
    const inp = e.target;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!sugItems.length) return;
      e.preventDefault();
      sugAt = (sugAt + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      drawSug();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const q = inp.value.trim();
      if (!q) return;
      const exact = sugItems.find(r => r.symbol === q.toUpperCase().replace(/\./g, '-'));
      const pick = exact || (sugAt >= 0 && sugItems[sugAt]) || null;
      addSyms([pick ? pick.symbol : q]);
      inp.value = ''; closeSug();
    } else if (e.key === 'Escape') { inp.value = ''; closeSug(); }
    else if (e.key === 'Backspace' && !inp.value && S.syms.length) { S.syms.pop(); page = 0; renderChips(); syncLayout(); load(); }
  });
  $('lb-q').addEventListener('blur', () => setTimeout(closeSug, 150));
  $('lb-sug').addEventListener('mousedown', e => e.preventDefault());   // keep focus in the input
  $('lb-sug').addEventListener('click', e => {
    const b = e.target.closest('[data-sym]');
    if (!b) return;
    addSyms([b.dataset.sym]);
    $('lb-q').value = ''; closeSug(); $('lb-q').focus();
  });
  $('lb-tickers').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { S.syms = S.syms.filter(s => s !== rm.dataset.rm); page = 0; renderChips(); syncLayout(); load(); return; }
    const q = e.target.closest('[data-quick]');
    if (q) {
      if (q.dataset.quick === 'clear') { S.syms = []; page = 0; renderChips(); syncLayout(); load(); return; }
      const list = mine(q.dataset.quick);
      if (!addSyms(list)) toast('Those are already in the table');
      return;
    }
    if (e.target === $('lb-tickers') || e.target.closest('.lb-chips') === e.target) $('lb-q').focus();
  });

  // ── Builder events ──
  $('lb-mode').addEventListener('click', e => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === S.mode) return;
    S.mode = b.dataset.mode; page = 0;
    renderBuilder(); syncLayout(); load();
  });
  $('lb-sector').addEventListener('change', e => { S.sector = e.target.value; S.industry = ''; renderGroup(); page = 0; load(); });
  $('lb-industry').addEventListener('change', e => { S.industry = e.target.value; page = 0; load(); });
  $('lb-size').addEventListener('click', e => {
    const b = e.target.closest('[data-size]');
    if (!b) return;
    const k = b.dataset.size;
    S.size = S.size.includes(k) ? S.size.filter(x => x !== k) : [...S.size, k];
    b.classList.toggle('on'); page = 0; load();
  });
  $('lb-period').addEventListener('click', e => {
    const b = e.target.closest('[data-period]');
    if (!b || b.dataset.period === S.period) return;
    S.period = b.dataset.period; seg($('lb-period'), 'period', S.period); page = 0; load();
  });
  $('lb-presets').addEventListener('click', e => {
    const b = e.target.closest('[data-range]');
    if (!b) return;
    S.range = b.dataset.range; S.from = S.to = ''; page = 0;
    renderBuilder(); load();
  });
  for (const id of ['lb-from', 'lb-to']) {
    $(id).addEventListener('change', () => {
      S.range = 'custom'; S.from = $('lb-from').value; S.to = $('lb-to').value; page = 0;
      seg($('lb-presets'), 'range', ''); load();
    });
  }
  $('lb-filters').addEventListener('click', e => {
    const rm = e.target.closest('[data-rmf]');
    if (rm) { S.filters.splice(+rm.dataset.rmf, 1); page = 0; renderFilters(); load(); return; }
    const ed = e.target.closest('[data-editf]');
    if (ed) openFilter(ed, +ed.dataset.editf);
  });
  $('lb-addf').addEventListener('click', e => openFilter(e.currentTarget, -1));

  // ── Filter popover ──
  let popFor = null;
  function placePop(anchor) {
    const pop = $('lb-pop'), r = anchor.getBoundingClientRect(), w = Math.min(340, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(12, Math.min(r.left + scrollX, scrollX + innerWidth - w - 12)) + 'px';
    pop.style.top = (r.bottom + scrollY + 8) + 'px';
  }
  function closePop() { $('lb-pop').hidden = true; popFor = null; }
  function openFilter(anchor, idx) {
    if (popFor === anchor) { closePop(); return; }
    popFor = anchor;
    const f = idx >= 0 ? S.filters[idx] : null;
    const groups = [];
    DS.columns.forEach(c => { const g = groups.find(x => x[0] === c.group); if (g) g[1].push(c); else groups.push([c.group, [c]]); });
    const first = f ? f.k : (DS.columns.find(c => c.default && c.type === 'number') || DS.columns[0]).key;
    $('lb-pop').innerHTML = `<div class="lb-pop-h"><b>${f ? 'Edit filter' : 'Add filter'}</b><p>Rows that do not match are left out, before the row limit.</p></div>
      <div class="lb-pop-b">
        <label class="lb-f"><span>Column</span><select id="lb-f-col">${groups.map(([g, cs]) => `<optgroup label="${esc(g)}">${cs.map(c => `<option value="${c.key}"${c.key === first ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label class="lb-f"><span>Condition</span><select id="lb-f-op"></select></label>
        <label class="lb-f" id="lb-f-vw"><span>Value</span><span class="lb-f-in"><input id="lb-f-val" autocomplete="off" spellcheck="false" /><i id="lb-f-unit"></i></span></label>
        <p class="lb-f-hint" id="lb-f-hint"></p>
      </div>
      <div class="lb-pop-f">${f ? `<button type="button" class="lb-link danger" id="lb-f-rm">Remove</button>` : ''}<span></span>
        <button type="button" class="lb-btn sm" id="lb-f-cancel">Cancel</button><button type="button" class="lb-btn sm primary" id="lb-f-ok">${f ? 'Update' : 'Add'}</button></div>`;
    const pop = $('lb-pop');
    pop.hidden = false;
    placePop(anchor);
    const colSel = $('lb-f-col'), opSel = $('lb-f-op'), val = $('lb-f-val');
    const sync = keep => {
      const c = colOf(colSel.value), ops = OPS[c.type];
      const cur = keep && f ? (c.type === 'bool' ? (f.op === 'empty' ? 'empty' : f.v ? 'yes' : 'no') : f.op) : ops[0][0];
      opSel.innerHTML = ops.map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${l}</option>`).join('');
      val.type = c.type === 'date' ? 'date' : 'text';
      val.inputMode = c.type === 'number' ? 'decimal' : 'text';
      $('lb-f-unit').textContent = c.unit === 'pct' ? '%' : c.unit === 'x' ? 'x' : '';
      $('lb-f-hint').textContent = c.unit === 'usd' || c.unit === 'shares' ? 'Shorthand works: 250M, 1.5B, 2T.' : c.unit === 'pct' ? 'In percent: 15 means 15%.' : c.desc || '';
      if (keep && f && f.v != null && c.type !== 'bool') val.value = c.type === 'number' ? editNum(c, f.v) : f.v;
      else val.value = '';
      syncOp();
    };
    const syncOp = () => { $('lb-f-vw').hidden = ['empty', 'notempty', 'yes', 'no'].includes(opSel.value); };
    colSel.addEventListener('change', () => sync(false));
    opSel.addEventListener('change', syncOp);
    sync(true);
    (f ? val : colSel).focus();
    const apply = () => {
      const c = colOf(colSel.value);
      let op = opSel.value, v = null;
      if (op === 'yes' || op === 'no') { v = op === 'yes'; op = 'eq'; }
      else if (op !== 'empty' && op !== 'notempty') {
        const raw = val.value.trim();
        if (c.type === 'number') v = parseNum(raw, c.unit);
        else if (c.type === 'date') v = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
        else v = raw.slice(0, 100) || null;
        if (v == null) { val.classList.add('bad'); val.focus(); return; }
      }
      const nf = { k: c.key, op, v };
      if (idx >= 0) S.filters[idx] = nf; else S.filters.push(nf);
      if (S.filters.length > CAT.limits.filters) { S.filters.pop(); toast(`Up to ${CAT.limits.filters} filters`); }
      closePop(); page = 0; renderFilters(); load();
    };
    $('lb-f-ok').addEventListener('click', apply);
    val.addEventListener('keydown', e => { if (e.key === 'Enter') apply(); });
    val.addEventListener('input', () => val.classList.remove('bad'));
    $('lb-f-cancel').addEventListener('click', closePop);
    if (f) $('lb-f-rm').addEventListener('click', () => { S.filters.splice(idx, 1); closePop(); page = 0; renderFilters(); load(); });
  }
  function parseNum(s, unit) {
    const m = /^([+-]?\d*\.?\d+)\s*([kmbt%x])?$/i.exec(String(s).replace(/[$,\s]/g, '').replace(MINUS, '-'));
    if (!m) return null;
    let n = parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] || '').toLowerCase()] || 1);
    if (unit === 'pct') n /= 100;
    return isFinite(n) ? n : null;
  }
  function editNum(c, v) {
    if (c.unit === 'pct') return String(+(v * 100).toFixed(6));
    if ((c.unit === 'usd' || c.unit === 'shares') && Math.abs(v) >= 1e6) {
      const a = Math.abs(v), [d, s] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : [1e6, 'M'];
      return (v < 0 ? '-' : '') + +(a / d).toFixed(4) + s;
    }
    return String(v);
  }
  document.addEventListener('click', e => {
    if (!$('lb-pop').hidden && !e.target.closest('#lb-pop') && !e.target.closest('[data-editf], #lb-addf')) closePop();
  });
  addEventListener('resize', () => { if (popFor) placePop(popFor); });

  // ── Results toolbar ──
  function syncLayout() {
    const ok = statementOk();
    $('lb-layout').hidden = !ok;
    seg($('lb-layout'), 'layout', layout());
  }
  $('lb-layout').addEventListener('click', e => {
    const b = e.target.closest('[data-layout]');
    if (!b) return;
    S.lay = b.dataset.layout; page = 0; syncLayout(); renderTable(); saveState();
  });
  $('lb-exact').addEventListener('click', () => {
    S.exact = !S.exact;
    $('lb-exact').setAttribute('aria-pressed', S.exact);
    renderTable(); saveState();
  });

  // ── Loading ──
  async function load() {
    syncLayout();
    saveState();
    const id = ++req;
    if (!canLoad()) { T = null; loading = false; renderTable(); return; }
    loading = true;
    renderTable();
    try {
      const d = await api('/api/lab/table?' + params());
      if (id !== req) return;
      T = d; loading = false;
    } catch (e) {
      if (id !== req) return;
      T = { error: e }; loading = false;
    }
    renderTable();
  }

  // ── Table ──
  const view = () => T && T.rows ? T.rows : [];
  function sortLocal() {
    const [k, desc] = S.sort;
    const i = T.columns.findIndex(c => c.key === k);
    if (i < 0) return;
    T.rows.sort((a, b) => {
      const x = a[i], y = b[i];
      if (x == null || x === '') return y == null || y === '' ? 0 : 1;   // empty values last either way
      if (y == null || y === '') return -1;
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return desc ? -r : r;
    });
  }
  function sortBy(k) {
    const c = T.columns.find(x => x.key === k);
    const curSort = S.sort || (T.sort && T.sort[0]) || null;
    const desc = curSort && curSort[0] === k ? !curSort[1] : (c.type === 'number' || c.type === 'date');
    S.sort = [k, desc]; page = 0;
    if (T.truncated) { load(); return; }   // the server picks which rows make the cut
    sortLocal(); renderTable(); saveState();
  }

  function renderTable() {
    const box = $('lb-tbox'), tbl = $('lb-table');
    box.classList.toggle('busy', loading && !!(T && T.rows));
    renderCount();
    renderNotes();
    $('lb-pager').innerHTML = '';
    $('lb-results').classList.remove('gated');
    if (!canLoad()) {
      tbl.className = 'lb-table';
      tbl.innerHTML = `<tbody><tr><td class="lb-msg"><b>${S.mode === 'group' ? 'Pick a sector, industry or size' : 'Add a company to start'}</b>
        <span>${S.mode === 'group' ? 'The largest companies in the group fill the table.' : 'Type a ticker or company name above, or paste a list like AAPL, MSFT, NVDA.'}</span></td></tr></tbody>`;
      return;
    }
    if (loading && !(T && T.rows)) { skeleton(); return; }
    if (T && T.error) { renderError(T.error); return; }
    if (!T) return;
    if (!T.rows.length) {
      tbl.className = 'lb-table';
      tbl.innerHTML = `<tbody><tr><td class="lb-msg"><b>No rows</b><span>${S.filters.length ? 'Nothing matches these filters. Loosen or remove one.' : 'There is no data for these companies here yet. Try another dataset or time span.'}</span></td></tr></tbody>`;
      return;
    }
    if (layout() === 'statement') renderStatement(); else renderRows();
  }

  function renderCount() {
    const el = $('lb-count');
    if (!T || !T.rows || !canLoad()) { el.innerHTML = loading ? '<i class="ksk" style="width:120px"></i>' : ''; return; }
    const n = T.rows.length, cos = Object.keys(T.companies || {}).length;
    if (layout() === 'statement') {
      const co = T.companies[S.syms[0]];
      el.innerHTML = `<b>${n}</b> ${n === 1 ? 'period' : 'periods'}<span>${esc(co ? co.name : S.syms[0])}</span>`;
    } else {
      el.innerHTML = `<b>${n.toLocaleString('en-US')}</b> ${n === 1 ? 'row' : 'rows'}<span>${cos} ${cos === 1 ? 'company' : 'companies'}</span>`;
    }
  }
  function renderNotes() {
    const out = [];
    if (T && T.rows && !loading) {
      if (T.missing && T.missing.length) out.push(['warn', `Not found: ${T.missing.map(esc).join(', ')}`]);
      if (T.empty && T.empty.length) out.push(['', `No data here for ${T.empty.map(esc).join(', ')}`]);
      if (T.group) {
        const what = [T.group.size && T.group.size.length ? T.group.size.map(k => (CAT.groups.sizes.find(z => z.key === k) || {}).label).join(', ') + ' cap' : '',
                      T.group.industry || T.group.sector || ''].filter(Boolean).join(' · ');
        out.push(['', T.group.more ? `The ${T.group.companies} largest companies in ${esc(what || 'this group')}` : `${T.group.companies} ${T.group.companies === 1 ? 'company' : 'companies'} in ${esc(what || 'this group')}`]);
      }
      if (T.truncated) out.push(['warn', `Showing the first ${T.limit.toLocaleString('en-US')} rows. Shorten the dates or add a filter to see the rest.`]);
    }
    $('lb-notes').innerHTML = out.map(([cls, t]) => `<p class="lb-note ${cls}">${t}</p>`).join('');
  }

  function skeleton() {
    const tbl = $('lb-table'), cols = (S.cols ? DS.keys.concat(S.cols) : DS.columns.filter(c => isKey(c.key) || c.default).map(c => c.key)).slice(0, 10);
    const bar = (w, i) => `<i class="ksk" style="width:${w + (i * 17) % 30}px"></i>`;
    tbl.className = 'lb-table';
    tbl.innerHTML = `<thead><tr>${cols.map(k => { const c = colOf(k) || { label: k }; return `<th class="${alignL(c) || k === 'symbol' ? 'l' : ''}${k === 'symbol' ? ' lb-c-sym' : ''}">${esc(c.label)}</th>`; }).join('')}</tr></thead>
      <tbody>${Array.from({ length: 8 }, (_, r) => `<tr class="lb-skel">${cols.map((k, i) => `<td class="${k === 'symbol' ? 'lb-c-sym l' : ''}">${bar(k === 'symbol' ? 36 : 44, r + i)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  }

  let shownFor = null;   // the data and layout last drawn, to reset the sideways scroll when they change
  function freshScroll() {
    const k = [T, layout()];
    const fresh = !shownFor || shownFor[0] !== k[0] || shownFor[1] !== k[1];
    shownFor = k;
    return fresh;
  }
  function renderRows() {
    const cols = T.columns, rows = view(), start = page * PAGE;
    if (freshScroll()) $('lb-tbox').scrollLeft = 0;
    const sorted = S.sort || (T.sort && T.sort[0]) || [];
    const tbl = $('lb-table');
    tbl.className = 'lb-table';
    const th = c => {
      const on = sorted[0] === c.key, arrow = on ? (sorted[1] ? '▼' : '▲') : '';
      return `<th class="${alignL(c) || c.key === 'symbol' ? 'l' : ''}${c.key === 'symbol' ? ' lb-c-sym' : ''}${on ? ' on' : ''}"${c.desc ? ` title="${esc(c.desc)}"` : ''}>` +
        `<button type="button" data-sort="${c.key}">${esc(c.label)}<i aria-hidden="true">${arrow}</i></button></th>`;
    };
    const td = (c, v) => {
      if (c.key === 'symbol') return `<td class="lb-c-sym l"><a class="lb-sym" href="stock.html?s=${encodeURIComponent(v)}">${esc(v)}</a></td>`;
      return `<td class="${alignL(c) ? 'l' : ''}${tone(c, v)}${sorted[0] === c.key ? ' on' : ''}">${cell(c, v)}</td>`;
    };
    tbl.innerHTML = `<thead><tr>${cols.map(th).join('')}</tr></thead><tbody>${rows.slice(start, start + PAGE).map(r =>
      `<tr>${cols.map((c, i) => td(c, r[i])).join('')}</tr>`).join('')}</tbody>`;
    renderPager(rows.length);
  }

  function renderStatement() {
    const cols = T.columns, keys = cols.map(c => c.key);
    const iP = keys.indexOf('period'), iE = keys.indexOf('period_end');
    const rows = view().slice().sort((a, b) => String(a[iE] || '').localeCompare(String(b[iE] || '')));   // oldest on the left
    const measures = cols.map((c, i) => [c, i]).filter(([c]) => !isKey(c.key) && c.type !== 'text' && c.type !== 'date');
    const tbl = $('lb-table');
    tbl.className = 'lb-table lb-st';
    let body = '', grp = null;
    for (const [c, i] of measures) {
      if (c.group !== grp) { grp = c.group; body += `<tr class="lb-grp"><td class="lb-c-sym l">${esc(grp)}</td><td colspan="${rows.length}"></td></tr>`; }
      body += `<tr><td class="lb-c-sym l"${c.desc ? ` title="${esc(c.desc)}"` : ''}>${esc(c.label)}</td>${rows.map(r => `<td class="${tone(c, r[i])}">${cell(c, r[i])}</td>`).join('')}</tr>`;
    }
    if (!measures.length) body = `<tr><td class="lb-msg" colspan="${rows.length + 1}"><b>No measures picked</b><span>Choose columns to lay out by period.</span></td></tr>`;
    tbl.innerHTML = `<thead><tr><th class="lb-c-sym l"></th>${rows.map(r => `<th><span>${esc(r[iP])}</span><small>${esc(date(r[iE]))}</small></th>`).join('')}</tr></thead><tbody>${body}</tbody>`;
    const box = $('lb-tbox');
    if (freshScroll()) requestAnimationFrame(() => { box.scrollLeft = box.scrollWidth; });   // newest period in view
  }

  function renderPager(n) {
    const pages = Math.ceil(n / PAGE), el = $('lb-pager');
    if (pages <= 1) { el.innerHTML = ''; return; }
    const btn = (p, label, aria) => `<button type="button" data-page="${p}"${p === page ? ' class="on" aria-current="page"' : ''}${p < 0 || p >= pages ? ' disabled' : ''}${aria ? ` aria-label="${aria}"` : ''}>${label}</button>`;
    const nums = [];
    for (let p = 0; p < pages; p++) {
      if (pages <= 7 || p === 0 || p === pages - 1 || Math.abs(p - page) <= 1 || (page < 3 && p < 5) || (page > pages - 4 && p > pages - 6)) nums.push(btn(p, p + 1));
      else if (nums[nums.length - 1] !== '<span>…</span>') nums.push('<span>…</span>');
    }
    el.innerHTML = btn(page - 1, '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>', 'Previous page') + nums.join('')
      + btn(page + 1, '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>', 'Next page');
  }
  $('lb-pager').addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    page = +b.dataset.page; renderTable();
    $('lb-tbox').scrollTop = 0;
    $('lb-results').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  $('lb-tbox').addEventListener('scroll', e => e.target.classList.toggle('can-l', e.target.scrollLeft > 1), { passive: true });
  $('lb-table').addEventListener('click', e => {
    const b = e.target.closest('[data-sort]');
    if (b && T && T.rows && layout() === 'table') sortBy(b.dataset.sort);
  });

  // Signed out / free plan / errors: the table area says what to do
  function renderError(e) {
    const tbl = $('lb-table');
    tbl.className = 'lb-table';
    if (e.status === 401 || e.status === 402) {
      $('lb-results').classList.add('gated');
      tbl.innerHTML = `<tbody><tr><td class="lb-msg lb-msg-gate">${gateHtml(e.status === 401 ? 'signin' : 'upgrade')}</td></tr></tbody>`;
      $('lb-count').innerHTML = '';
      return;
    }
    const msg = e.status === 400 ? esc(e.message) : e.status === 503 ? 'The data is offline for a moment.' : 'Something went wrong loading the data.';
    tbl.innerHTML = `<tbody><tr><td class="lb-msg"><b>Couldn’t load this table</b><span>${msg}</span>${e.status === 400 ? '' : '<button type="button" class="lb-btn sm" id="lb-retry">Try again</button>'}</td></tr></tbody>`;
    const r = $('lb-retry');
    if (r) r.addEventListener('click', load);
  }
  const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/></svg>';
  function gateHtml(kind) {
    if (kind === 'signin') {
      return `<div class="lb-gate">${LOCK}<h2>Sign in to use the Laboratory</h2>
        <p>Raw tables for every company we cover: statements back 20 years, daily prices, analyst, insider and fund data, with filters and CSV downloads.</p>
        <div class="lb-gate-a"><a class="lb-btn primary" href="login.html">Log in</a><a class="lb-btn" href="signup.html">Create an account</a></div></div>`;
    }
    if (kind === 'export') {
      return `<div class="lb-gate">${LOCK}<h2>CSV downloads are part of KEYN Pro</h2>
        <p>Take any table into Excel, Sheets or your own models. Pro also removes ads and adds broker linking and alerts.</p>
        <div class="lb-gate-a"><a class="lb-btn primary" href="pricing.html">See plans</a><button type="button" class="lb-btn" data-close>Not now</button></div></div>`;
    }
    return `<div class="lb-gate">${LOCK}<h2>The Laboratory is part of KEYN Pro</h2>
      <p>Raw tables for every company we cover: statements back 20 years, daily prices, analyst, insider and fund data, with filters and CSV downloads.</p>
      <div class="lb-gate-a"><a class="lb-btn primary" href="pricing.html">See plans</a><a class="lb-btn" href="screener.html">Open the screener</a></div></div>`;
  }
  function openGate(kind) {
    $('lb-up-b').innerHTML = gateHtml(kind);
    $('lb-up').hidden = false;
    document.body.classList.add('lb-lock');
  }
  function closeGate() { $('lb-up').hidden = true; document.body.classList.remove('lb-lock'); }
  $('lb-up').addEventListener('click', e => { if (e.target === $('lb-up') || e.target.closest('[data-close]')) closeGate(); });

  // ── CSV download (server-side, so the plan check applies) ──
  $('lb-csv').addEventListener('click', async () => {
    if (!DS || !canLoad()) { toast(S.mode === 'group' ? 'Pick a group first' : 'Add a company first'); return; }
    const btn = $('lb-csv'), p = params();
    if (layout() === 'statement') p.set('layout', 'statement');
    btn.disabled = true;
    try {
      const headers = { Accept: 'text/csv' };
      const tok = ACC ? await ACC.token().catch(() => null) : null;
      if (tok) headers.Authorization = 'Bearer ' + tok;
      const r = await fetch('/api/lab/export.csv?' + p, { headers, credentials: 'same-origin' });
      if (!r.ok) {
        let d = null;
        try { d = await r.json(); } catch (e) { /* not JSON */ }
        const err = new Error((d && d.error) || 'The download failed. Try again.');
        err.status = r.status;
        throw err;
      }
      const blob = await r.blob();
      const name = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'keyn-laboratory.csv';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) {
      if (e.status === 402) openGate('export');
      else if (e.status === 401) openGate('signin');
      else toast(e.message || 'The download failed. Try again.');
    } finally { btn.disabled = false; }
  });

  $('lb-share').addEventListener('click', async () => {
    saveState();
    try { await navigator.clipboard.writeText(location.href); toast('Link copied. It opens this exact table.'); }
    catch (e) { prompt('Copy this link:', location.href); }
  });

  // ── Columns dialog ──
  let draft = null, find = '';
  function openCols() {
    draft = new Set(S.cols || DS.columns.filter(c => c.default && !isKey(c.key)).map(c => c.key));
    find = ''; closePop();
    $('lb-modal').hidden = false; document.body.classList.add('lb-lock');
    drawCols();
    $('lb-cols-find').focus();
  }
  function closeCols() { $('lb-modal').hidden = true; document.body.classList.remove('lb-lock'); draft = null; }
  function drawCols(keepFocus) {
    const t = find.trim().toLowerCase(), groups = [];
    DS.columns.filter(c => !isKey(c.key) && (!t || (c.label + ' ' + c.group).toLowerCase().includes(t))).forEach(c => {
      const g = groups.find(x => x[0] === c.group); if (g) g[1].push(c); else groups.push([c.group, [c]]);
    });
    const box = '<span class="lb-box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg></span>';
    const body = groups.map(([g, cs]) => `<section class="lb-cg"><header><b>${esc(g)}</b><button type="button" class="lb-link" data-cgrp="${esc(g)}">${cs.every(c => draft.has(c.key)) ? 'None' : 'All'}</button></header>
      ${cs.map(c => `<button type="button" class="lb-opt${draft.has(c.key) ? ' on' : ''}" data-col="${c.key}">${box}<span>${esc(c.label)}${c.desc ? `<small>${esc(c.desc)}</small>` : ''}</span></button>`).join('')}</section>`).join('');
    if (keepFocus) $('lb-cols-list').innerHTML = body || '<p class="lb-empty">Nothing matches that search.</p>';
    else {
      $('lb-dlg-b').innerHTML = `<label class="lb-search"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg>
        <input id="lb-cols-find" type="search" placeholder="Search ${DS.columns.length - DS.keys.length} columns" autocomplete="off" spellcheck="false" /></label>
        <div class="lb-cols" id="lb-cols-list">${body}</div>`;
    }
    $('lb-cols-n').textContent = `${draft.size} shown`;
  }
  $('lb-cols').addEventListener('click', () => { if (DS) openCols(); });
  $('lb-modal').addEventListener('click', e => {
    if (e.target === $('lb-modal') || e.target.closest('[data-close]')) { closeCols(); return; }
    const o = e.target.closest('[data-col]');
    if (o) { const k = o.dataset.col; if (draft.has(k)) draft.delete(k); else draft.add(k); drawCols(true); return; }
    const g = e.target.closest('[data-cgrp]');
    if (g) {
      const t = find.trim().toLowerCase();
      const cs = DS.columns.filter(c => c.group === g.dataset.cgrp && !isKey(c.key) && (!t || (c.label + ' ' + c.group).toLowerCase().includes(t)));
      const all = cs.every(c => draft.has(c.key));
      cs.forEach(c => all ? draft.delete(c.key) : draft.add(c.key));
      drawCols(true);
    }
  });
  $('lb-modal').addEventListener('input', e => { if (e.target.id === 'lb-cols-find') { find = e.target.value; drawCols(true); } });
  $('lb-cols-def').addEventListener('click', () => { draft = new Set(DS.columns.filter(c => c.default && !isKey(c.key)).map(c => c.key)); drawCols(true); });
  $('lb-cols-all').addEventListener('click', () => { draft = new Set(DS.columns.filter(c => !isKey(c.key)).map(c => c.key)); drawCols(true); });
  $('lb-cols-ok').addEventListener('click', () => {
    const keys = DS.columns.filter(c => draft.has(c.key)).map(c => c.key);   // catalog order
    const defs = DS.columns.filter(c => c.default && !isKey(c.key)).map(c => c.key);
    S.cols = keys.join(',') === defs.join(',') ? null : keys;
    if (S.sort && !isKey(S.sort[0]) && !keys.includes(S.sort[0])) S.sort = null;
    closeCols(); page = 0; load();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('lb-modal').hidden) closeCols();
    else if (!$('lb-up').hidden) closeGate();
    else if (!$('lb-pop').hidden) closePop();
  });

  function toast(t) {
    const el = document.createElement('div');
    el.className = 'lb-toast'; el.textContent = t;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2600);
  }

  function renderAll() {
    renderRail(); renderHead(); renderBuilder(); syncLayout();
    $('lb-exact').setAttribute('aria-pressed', S.exact);
  }

  // ── Start ──
  readUrl();
  (async () => {
    try {
      const r = await fetch('/api/lab/datasets', { headers: { Accept: 'application/json' } });
      if (!r.ok) throw Object.assign(new Error('catalog'), { status: r.status });
      CAT = await r.json();
    } catch (e) {
      $('lb-name').textContent = 'Laboratory';
      $('lb-desc').textContent = 'Raw data tables for every company we cover.';
      renderError(e.status ? e : { status: 503 });
      return;
    }
    DS = CAT.datasets.find(d => d.id === S.d) || CAT.datasets[0];
    S.d = DS.id;
    S.filters = S.filters.filter(f => colOf(f.k));
    if (S.cols) S.cols = S.cols.filter(k => colOf(k) && !isKey(k));
    if (S.sort && !colOf(S.sort[0])) S.sort = null;
    if (DS.date && S.range !== 'custom' && !presets().some(p => p[0] === S.range)) S.range = defaultRange();
    renderAll();
    load();
  })();
  // Sign-in or sign-out in another tab changes what the table may show
  if (ACC) ACC.onChange(ev => { if ((ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') && DS) load(); });
})();
