/* stock-ownership.js — Keyn Unlocked ownership detail on the stock page (stock.html).
   For users with the "ownership_full" feature, it adds to the Ownership and Insiders tabs:
   institutional holdings over time, every 13F holder with filters (new, increased, decreased,
   closed), insider buying and selling by month, and every Form 4 trade with filters.
   Data: /api/stock/<sym>/ownership (402 without the feature; free users keep the summaries
   and the locked note stock.js draws). Needs keyn-account.js and keyn-lock.js. */
(() => {
  'use strict';
  const sym = (new URLSearchParams(location.search).get('s') || '').toUpperCase().replace(/[^A-Z0-9.^-]/g, '');
  if (!sym || sym.startsWith('^')) return;
  const $ = id => document.getElementById(id);
  const NA = '–';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fin = v => v != null && isFinite(v);
  const num = v => fin(v) ? Math.round(v).toLocaleString('en-US') : NA;
  const big = v => {
    if (!fin(v)) return NA;
    const a = Math.abs(v), s = v < 0 ? '−' : '';
    return s + '$' + (a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a.toFixed(0));
  };
  const short = v => !fin(v) ? NA : Math.abs(v) >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(Math.round(v));
  const signed = (v, f) => !fin(v) ? NA : (v > 0 ? '+' : v < 0 ? '−' : '') + f(Math.abs(v));
  const dir = v => !fin(v) || v === 0 ? '' : v > 0 ? 'sk-up' : 'sk-dn';
  const money = v => fin(v) ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : NA;
  const day = d => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : NA;
  const qLabel = iso => { const d = new Date(iso + 'T12:00:00Z'); return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`; };
  const mLabel = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const KEEP = new Set(['LLC', 'LP', 'LLP', 'FMR', 'UBS', 'AG', 'PLC', 'SA', 'NV', 'USA', 'US', 'II', 'III', 'IV', 'NA', 'BNY', 'HSBC', 'BMO', 'TD', 'RBC', 'AXA', 'DWS', 'MFS', 'AQR', 'ETF', 'CEO', 'CFO', 'COO', 'CTO']);
  const tc = s => !s ? '' : s.replace(/[A-Za-z][A-Za-z']*/g, w => w !== w.toUpperCase() || KEEP.has(w) ? w : w[0] + w.slice(1).toLowerCase());
  const CODES = {
    P: ['Buy', 'buy'], S: ['Sale', 'sell'], A: ['Award', ''], M: ['Option Exercise', ''], F: ['Tax Withholding', ''],
    G: ['Gift', ''], D: ['Return to Issuer', ''], C: ['Conversion', ''], X: ['Option Exercise', ''], J: ['Other', ''],
    I: ['Discretionary', ''], W: ['Inheritance', ''],
  };
  const PAGE = 50;
  const K = window.KeynKit;

  let dataP = null;
  const load = () => dataP || (dataP = fetch(`/api/stock/${encodeURIComponent(sym)}/ownership`, { headers: { Accept: 'application/json' } })
    .then(r => { if (!r.ok) { const e = new Error(r.status); e.status = r.status; throw e; } return r.json(); }));

  const css = document.createElement('style');
  css.textContent = `
.so-sec{margin-top:36px}
.so-tools{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:32px 0 10px}
.so-tools .cm-seg{flex:0 1 auto;min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:none}.so-tools .cm-seg button{white-space:nowrap}
.so-tools .cm-seg button{padding:0 12px;font-size:13px}
.so-tools .cm-input,.so-tools .cm-select{height:38px;padding-top:0;padding-bottom:0;line-height:normal;font-size:13.5px;max-width:240px}
.so-more{padding:12px 0 0}
.so-count{font-size:12.5px;color:#98a2b3;margin-left:auto}
.so-empty{padding:18px 4px;color:#98a2b3;font-size:14px}
@media (max-width:700px){.so-tools .cm-input,.so-tools .cm-select{max-width:none;flex:1 1 160px}.so-count{margin-left:0}}`;
  document.head.appendChild(css);

  // ── Shared bits ──
  function seg(name, opts, cur) {
    return `<div class="cm-seg" role="group" aria-label="${esc(name)}">${opts.map(([v, l]) =>
      `<button type="button" data-v="${v}" aria-pressed="${v === cur}">${esc(l)}</button>`).join('')}</div>`;
  }
  function section(card, id, before) {
    let el = $(id);
    if (!el) { el = document.createElement('div'); el.id = id; el.className = 'so-sec'; (before || card.querySelector('.sk-card-foot')).insertAdjacentElement('beforebegin', el); }
    return el;
  }

  // ── Institutions ──
  function institutions(d) {
    const card = $('sk-inst-card');
    if (!card || !(d.holders || []).length) return;
    const wrap = $('sk-inst-table') && $('sk-inst-table').parentNode;
    if (wrap) wrap.hidden = true;            // replaced by the full table below
    card.hidden = false;
    let hist = d.inst_history || [];
    while (hist.length > 1 && hist[0].holders < hist[1].holders / 2) hist = hist.slice(1);   // the first quarter collected is only partly there
    const el = section(card, 'so-inst');
    let f = 'all', q = '', shown = PAGE;
    const counts = { all: d.holders.length, new: 0, increased: 0, decreased: 0, closed: (d.closed || []).length };
    d.holders.forEach(h => { if (counts[h.status] != null) counts[h.status]++; });
    el.innerHTML = (hist.length > 2 ? '<div id="so-inst-chart"></div>' : '') +
      `<div class="so-tools">${seg('Holders', [['all', `All ${counts.all}`], ['new', `New ${counts.new}`], ['increased', `Added ${counts.increased}`], ['decreased', `Trimmed ${counts.decreased}`], ['closed', `Sold out ${counts.closed}`]].filter(([v]) => v === 'all' || d.prev_period), f)}
        <input class="cm-input" id="so-inst-q" type="search" placeholder="Find a fund" autocomplete="off"><span class="so-count" id="so-inst-n"></span></div>
       <div class="sk-table-wrap"><table class="sk-table sk-inst-table" id="so-inst-table"></table></div><div class="so-more" id="so-inst-more"></div>`;
    if (hist.length > 2) {   // two quarters are the change the figures above already give
      const last = hist.length - 1, at = i => hist[i == null ? last : i];
      const paint = () => K.figure($('so-inst-chart'), { title: 'Shares held by funds', when: i => qLabel(at(i).period),
        read: i => { const h = at(i); return [{ k: 'Shares', v: short(h.shares) }, h.ownership_pct != null ? { k: 'Of the company', v: h.ownership_pct.toFixed(1) + '%' } : null, { k: 'Worth', v: big(h.value) }, { k: 'Funds', v: num(h.holders) }]; },
        draw: (box, pick) => K.cols(box, { items: hist.map(h => ({ l: qLabel(h.period).replace(' 20', ' ’') })), series: [{ v: hist.map(h => h.shares || 0), look: 'soft' }], axis: v => K.short(v), H: 240, label: 'Shares held by funds each quarter', pick }) });
      paint(); addEventListener('resize', paint);
    }
    const most = Math.max(...d.holders.map(h => h.pct_out || 0), 0.01);
    const draw = () => {
      const needle = q.trim().toLowerCase();
      const match = n => !needle || String(n || '').toLowerCase().includes(needle);
      let html, total;
      if (f === 'closed') {
        const rows = (d.closed || []).filter(h => match(h.name));
        total = rows.length;
        html = `<thead><tr><th>Fund</th><th>Shares last quarter</th><th>Value last quarter</th><th>Change<span class="sk-wide"> in the quarter</span></th></tr></thead><tbody>` +
          rows.slice(0, shown).map(h => `<tr><td title="${esc(h.name)}">${esc(tc(h.name))}</td><td>${num(h.prev_shares)}</td><td>${big(h.prev_value)}</td><td class="sk-dn">Sold out</td></tr>`).join('');
      } else {
        const rows = d.holders.filter(h => (f === 'all' || h.status === f) && match(h.name));
        total = rows.length;
        html = `<thead><tr><th>Fund</th><th>Owns</th><th></th><th>Shares</th><th>Value</th><th>Change<span class="sk-wide"> in the quarter</span></th></tr></thead><tbody>` +
          rows.slice(0, shown).map(h => {
            const pct = h.prev_shares ? h.change / h.prev_shares * 100 : null;
            return `<tr><td title="${esc(h.name)}">${esc(tc(h.name))}</td><td><b>${h.pct_out != null ? h.pct_out.toFixed(2) + '%' : NA}</b></td><td class="ow"><i style="width:${((h.pct_out || 0) / most * 100).toFixed(1)}%"></i></td>
              <td>${short(h.shares)}</td><td>${big(h.value)}</td>
              <td class="${h.status === 'new' ? 'sk-up' : Math.abs(pct) < 0.05 ? '' : dir(pct)}" title="${h.change != null ? signed(h.change, num) + ' shares' : ''}">${h.status === 'new' ? 'New' : pct == null ? NA : Math.abs(pct) < 0.05 ? 'None' : pct >= 1000 ? 'Over 1,000%' : signed(pct, v => v.toFixed(1) + '%')}</td></tr>`;
          }).join('');
      }
      $('so-inst-table').innerHTML = html + (total ? '' : `<tr><td class="so-empty" colspan="6">No funds match.</td></tr>`) + '</tbody>';
      $('so-inst-n').textContent = `${num(Math.min(shown, total))} of ${num(total)}`;
      $('so-inst-more').innerHTML = total > shown ? `<button type="button" class="sk-link-btn">Show ${Math.min(PAGE, total - shown)} more</button>` : '';
    };
    el.querySelector('.cm-seg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      f = b.dataset.v; shown = PAGE;
      el.querySelectorAll('.cm-seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      draw();
    });
    $('so-inst-q').addEventListener('input', e => { q = e.target.value; shown = PAGE; draw(); });
    $('so-inst-more').addEventListener('click', e => { if (e.target.closest('button')) { shown += PAGE; draw(); } });
    draw();
  }

  // ── Insiders ──
  const roleOf = r => {
    const s = String(r || '').toLowerCase();
    return /10%|ten percent/.test(s) ? 'owner' : /director/.test(s) && !/officer|chief|president|ceo|cfo|coo|counsel|vp|vice/.test(s) ? 'director' : 'officer';
  };
  function insiders(d) {
    const card = $('sk-ins-card');
    const list = d.insiders || [];
    if (!card || !list.length) return;
    const wrap = $('sk-ins-table') && $('sk-ins-table').parentNode;
    if (wrap) wrap.hidden = true;            // replaced by the full table below
    card.hidden = false;
    const months = d.insider_monthly || [];
    const first = list[list.length - 1];
    if ($('sk-ins-note')) $('sk-ins-note').textContent = `${num(list.length)}${list.length >= 1000 ? '+' : ''} transaction${list.length === 1 ? '' : 's'} since ${day(first.trade_date || first.filed_date)}`;
    const el = section(card, 'so-ins');
    let f = 'all', role = 'all', q = '', shown = PAGE;
    el.innerHTML = (months.length > 3 ? '<div id="so-ins-chart"></div>' : '') +
      `<div class="so-tools">${seg('Trade type', [['all', 'All'], ['P', 'Buys'], ['S', 'Sales'], ['other', 'Other']], f)}
        <select class="cm-select" id="so-ins-role" aria-label="Role"><option value="all">Every role</option><option value="officer">Officers</option><option value="director">Directors</option><option value="owner">10% owners</option></select>
        <input class="cm-input" id="so-ins-q" type="search" placeholder="Find an insider" autocomplete="off"><span class="so-count" id="so-ins-n"></span></div>
       <div class="sk-table-wrap"><table class="sk-table sk-ins-table" id="so-ins-table"></table></div><div class="so-more" id="so-ins-more"></div>`;
    if (months.length > 3) {
      const sum = k => months.reduce((a, m) => a + (m[k] || 0), 0), all = { buys: sum('buys'), sells: sum('sells') };
      const paint = () => K.figure($('so-ins-chart'), { title: 'Bought and sold on the market', when: i => i == null ? `${mLabel(months[0].month)} to ${mLabel(months[months.length - 1].month)}` : mLabel(months[i].month),
        read: i => { const m = i == null ? all : months[i]; return [{ k: 'Bought', sw: 'gd', v: big(m.buys || 0) }, { k: 'Sold', sw: 'r', v: big(m.sells || 0) }]; },
        draw: (box, pick) => K.cols(box, { items: months.map(m => ({ l: mLabel(m.month) })), mode: 'split', series: [{ v: months.map(m => m.buys || 0), look: 'good' }, { v: months.map(m => -(m.sells || 0)), look: 'solid' }], axis: v => big(Math.abs(v)), H: 240, label: 'What insiders bought and sold each month', pick }) });
      paint(); addEventListener('resize', paint);
    }
    const draw = () => {
      const needle = q.trim().toLowerCase();
      const rows = list.filter(t => (f === 'all' || (f === 'other' ? !['P', 'S'].includes(t.code) : t.code === f))
        && (role === 'all' || roleOf(t.relationship) === role)
        && (!needle || String(t.owner_name || '').toLowerCase().includes(needle)));
      $('so-ins-table').innerHTML = `<thead><tr><th>Date</th><th>Insider</th><th>Role</th><th>Transaction</th><th>Shares</th><th>Price</th><th>Value</th><th>Owns now</th></tr></thead><tbody>` +
        rows.slice(0, shown).map(t => {
          const [label, cls] = CODES[t.code] || [t.code || NA, ''];
          const sign = t.acquired === false ? '−' : t.acquired ? '+' : '';
          return `<tr><td>${day(t.trade_date || t.filed_date)}</td><td title="${esc(t.owner_name)}">${esc(tc(t.owner_name))}</td>
            <td title="${esc(t.relationship || '')}">${esc(t.relationship || NA)}</td>
            <td><span class="sk-code ${cls}" title="Form 4 code ${esc(t.code || '')}">${esc(label)}</span></td>
            <td>${t.shares != null ? sign + num(t.shares) : NA}</td><td>${t.price ? money(t.price) : NA}</td>
            <td>${t.value ? big(t.value) : NA}</td><td>${t.shares_after != null ? num(t.shares_after) : NA}</td></tr>`;
        }).join('') + (rows.length ? '' : '<tr><td class="so-empty" colspan="8">No trades match.</td></tr>') + '</tbody>';
      $('so-ins-n').textContent = `${num(Math.min(shown, rows.length))} of ${num(rows.length)}`;
      $('so-ins-more').innerHTML = rows.length > shown ? `<button type="button" class="sk-link-btn">Show ${Math.min(PAGE, rows.length - shown)} more</button>` : '';
    };
    el.querySelector('.cm-seg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      f = b.dataset.v; shown = PAGE;
      el.querySelectorAll('.cm-seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      draw();
    });
    $('so-ins-role').addEventListener('change', e => { role = e.target.value; shown = PAGE; draw(); });
    $('so-ins-q').addEventListener('input', e => { q = e.target.value; shown = PAGE; draw(); });
    $('so-ins-more').addEventListener('click', e => { if (e.target.closest('button')) { shown += PAGE; draw(); } });
    draw();
  }

  // ── Mount when a tab is first shown (charts need a laid-out width) ──
  const done = {};
  async function open(tab) {
    if (done[tab]) return;
    done[tab] = true;
    if (!window.KeynLock || !(await KeynLock.has('ownership_full'))) return;
    let d;
    try { d = await load(); } catch (e) { return; }   // free plan or no data: stock.js shows the summary
    const go = () => (tab === 'ownership' ? institutions(d) : insiders(d));
    // stock.js fills the cards after its own data arrives; wait for it so ours sits after the summary
    const card = $(tab === 'ownership' ? 'sk-inst-card' : 'sk-ins-card');
    if (card && card.hidden) {
      const mo = new MutationObserver(() => { if (!card.hidden) { mo.disconnect(); go(); } });
      mo.observe(card, { attributes: true, attributeFilter: ['hidden'] });
      setTimeout(() => { mo.disconnect(); if (!$(tab === 'ownership' ? 'so-inst' : 'so-ins')) go(); }, 8000);
    } else go();
  }
  ['ownership', 'insiders'].forEach(tab => {
    const pane = document.querySelector(`.sk-tab[data-tab="${tab}"]`);
    if (!pane) return;
    if (!pane.hidden) open(tab);
    new MutationObserver(() => { if (!pane.hidden) open(tab); }).observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  });
})();
