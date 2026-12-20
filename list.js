// Stock lists: list.html?cap=mega | sector=Energy[&sort=dividend] | industry=… | index=sp500 | tag=high-dividend
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = v => v == null ? '–' : v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : '$' + (v / 1e6).toFixed(1) + 'M';
  const money = v => v == null ? '–' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (v, dp = 2) => v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : '') + v.toFixed(dp) + '%';
  const dir = v => v == null || Math.abs(v) < 1e-9 ? 'cp-flat' : v > 0 ? 'cp-up' : 'cp-dn';
  const METRICS = {
    pe: ['P/E', s => s.pe_ttm != null && s.pe_ttm > 0 ? s.pe_ttm.toFixed(2) : '–'],
    dividend: ['Div Yield', s => s.dividend_yield ? s.dividend_yield.toFixed(2) + '%' : '–'],
    growth: ['Rev Growth', s => s.revenue_growth != null ? pct(s.revenue_growth * 100, 1) : '–'],
    margin: ['Net Margin', s => s.net_margin != null ? (s.net_margin * 100).toFixed(1) + '%' : '–'],
    from_high: ['From 52W High', s => s.high_52w && s.price ? pct((s.price / s.high_52w - 1) * 100, 1) : '–'],
    from_low: ['From 52W Low', s => s.low_52w && s.price ? pct((s.price / s.low_52w - 1) * 100, 1) : '–'],
  };
  const qs = new URLSearchParams(location.search);
  const isCap = qs.has('cap');
  const bySector = qs.has('sector');   // sector pages show each company's industry instead
  const niceInd = s => (s || '').replace(/\s*\([^)]*\)/g, '').split(';')[0].replace(', NEC', '').trim();

  // Placeholder rows (skeleton) in the table's own columns until the list arrives
  const bar = w => `<i class="ksk" style="width:${w}px"></i>`;
  $('cp-body').innerHTML = Array.from({ length: 14 }, (_, i) => `<tr class="cp-skel" aria-hidden="true">
    <td class="cp-rank">${bar(14)}</td><td>${bar(38 + i * 7 % 16)}<div class="cp-name">${bar(96 + i * 37 % 110)}</div></td>
    <td>${bar(58)}</td><td class="cp-hide-xs">${bar(46)}</td><td>${bar(54)}</td><td class="cp-hide-sm">${bar(38)}</td><td class="cp-hide-sm">${bar(84 + i * 23 % 40)}</td></tr>`).join('');

  fetch('/api/list?' + qs.toString()).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    document.title = `Keyn – ${d.title}`;
    $('cp-title').textContent = d.title;
    $('cp-sub').textContent = [d.subtitle, `${d.count.toLocaleString()} companies`, `${big(d.total_cap)} combined`].filter(Boolean).join(', ');
    $('cp-tabs').innerHTML = (d.nav || []).map(n =>
      `<a class="cp-tab${n.active ? ' active' : ''}" href="${esc(n.url)}">${esc(n.label)}</a>`).join('');
    $('cp-tabs').hidden = !(d.nav || []).length;
    const act = $('cp-tabs').querySelector('.active');
    if (act) act.scrollIntoView({ block: 'nearest', inline: 'center' });
    const [mLabel, mFn] = METRICS[d.metric] || METRICS.pe;
    $('cp-metric').textContent = mLabel;
    if (bySector) $('cp-group').textContent = 'Industry';
    $('cp-body').innerHTML = d.stocks.map((s, i) => `
      <tr data-ticker="${esc(s.symbol)}">
        <td class="cp-rank">${isCap ? s.rank : i + 1}</td>
        <td><a class="cp-sym" href="stock.html?s=${encodeURIComponent(s.symbol)}">${esc(s.symbol)}</a><div class="cp-name">${esc(s.name)}</div></td>
        <td>${money(s.price)}</td>
        <td class="cp-hide-xs ${dir(s.change_pct)}">${pct(s.change_pct)}</td>
        <td>${big(s.market_cap)}</td>
        <td class="cp-hide-sm">${mFn(s)}</td>
        <td class="cp-hide-sm cp-muted cp-grp">${bySector
          ? (s.industry ? `<a class="cp-sec" href="list.html?industry=${encodeURIComponent(s.industry)}">${esc(niceInd(s.industry))}</a>` : '–')
          : (s.sector ? `<a class="cp-sec" href="list.html?sector=${encodeURIComponent(s.sector)}">${esc(s.sector)}</a>` : '–')}</td>
      </tr>`).join('') || '<tr><td colspan="7" class="cp-msg">No companies match.</td></tr>';
    $('cp-foot').textContent = (d.count > d.stocks.length ? `Showing the first ${d.stocks.length.toLocaleString()}. ` : '')
      + (isCap ? '# is the overall rank by market cap among US-listed stocks (ETFs excluded). ' : '')
      + 'Updated nightly.';
  }).catch(() => {
    $('cp-title').textContent = 'Stocks';
    $('cp-tabs').innerHTML = '';
    $('cp-sub').textContent = '';
    $('cp-body').innerHTML = '<tr><td colspan="7" class="cp-msg">Couldn’t load this list. Check the link or try again shortly.</td></tr>';
  });
})();
