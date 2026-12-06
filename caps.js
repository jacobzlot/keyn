// Market-cap class list: caps.html?c=mega|large|mid|small|micro|nano
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const CLASSES = [
    ['mega', 'Mega', '$200B+'], ['large', 'Large', '$10B – $200B'], ['mid', 'Mid', '$2B – $10B'],
    ['small', 'Small', '$300M – $2B'], ['micro', 'Micro', '$50M – $300M'], ['nano', 'Nano', 'Under $50M'],
  ];
  const cls = (new URLSearchParams(location.search).get('c') || 'mega').toLowerCase();
  const cur = CLASSES.find(c => c[0] === cls) || CLASSES[0];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = v => v == null ? '—' : v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : '$' + (v / 1e6).toFixed(1) + 'M';
  const money = v => v == null ? '—' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  const dir = v => v == null || Math.abs(v) < 1e-9 ? 'cp-flat' : v > 0 ? 'cp-up' : 'cp-dn';

  document.title = `KEYN – ${cur[1]} Cap Stocks`;
  $('cp-title').textContent = `${cur[1]} Cap Stocks`;
  $('cp-tabs').innerHTML = CLASSES.map(c =>
    `<a class="cp-tab${c[0] === cur[0] ? ' active' : ''}" href="caps.html?c=${c[0]}">${c[1]}</a>`).join('');

  fetch(`/api/caps/${cur[0]}`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    $('cp-sub').textContent = `${d.count.toLocaleString()} US-listed companies worth ${cur[2]} · ${big(d.total_cap)} combined`;
    $('cp-body').innerHTML = d.stocks.map(s => `
      <tr data-ticker="${esc(s.symbol)}">
        <td class="cp-rank">${s.rank}</td>
        <td><a class="cp-sym" href="stock.html?s=${encodeURIComponent(s.symbol)}">${esc(s.symbol)}</a><div class="cp-name">${esc(s.name)}</div></td>
        <td>${money(s.price)}</td>
        <td class="cp-hide-xs ${dir(s.change_pct)}">${pct(s.change_pct)}</td>
        <td>${big(s.market_cap)}</td>
        <td class="cp-hide-sm">${s.pe_ttm != null && s.pe_ttm > 0 ? s.pe_ttm.toFixed(2) : '—'}</td>
        <td class="cp-hide-sm cp-muted">${esc(s.sector || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="7" class="cp-msg">No companies in this range.</td></tr>';
    $('cp-foot').textContent = (d.count > d.stocks.length ? `Showing the largest ${d.stocks.length.toLocaleString()}. ` : '')
      + '# is the overall rank by market cap among US-listed stocks (ETFs excluded). Updated nightly.';
  }).catch(() => {
    $('cp-body').innerHTML = '<tr><td colspan="7" class="cp-msg">Couldn’t load this list. Try again shortly.</td></tr>';
  });
})();
