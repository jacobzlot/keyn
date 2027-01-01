/**
 * Stock page: News > Filings (window.KeynPages, page "filings"): what the company told the SEC, newest first, in the same
 * list as every fund and every trade. From /api/stock/<sym>/filings (filings.py).
 */
(function () {
  'use strict';
  const { $, put, show, add, state, list, brief } = window.KeynPages.kit, K = window.KeynKit;
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), esc = s => state.cx.esc(s);
  const SHOW = [['', 'All'], ['report', 'Reports', ['report', 'earnings']], ['news', 'News', ['news']], ['holder', 'Investors', ['holder']], ['more', 'Other', ['vote', 'stock', 'other']]];

  let got = null, req = null, failed = null, listed = null;
  function load() {
    if (!req) req = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/filings`).then(j => { got = j; }).catch(e => { failed = e; req = null; }).then(page);
  }
  function page() {
    const box = $('pg-filings'), on = !!(state.S.stock && !state.S.stock.is_etf); show('pg-filings', on); if (!on) return;
    if (!got) return put(box, `<div class="pg-load">${!failed ? 'Loading…' : failed.status === 404 ? 'No SEC filings for this company.' : 'SEC filings aren’t available right now.'}</div>`);
    if (listed === got) return; listed = got; box._h = null;
    const name = f => f.who ? `${brief(f.who)} reported its stake` : f.title, small = f => [f.amended && 'Corrected', f.about && f.period ? `${f.about}, to ${cx.date(f.period, { month: 'short', day: 'numeric' })}` : f.about].filter(Boolean).join('. ');
    const rows = got.filings.map(f => ({ ...f, find: `${name(f)} ${small(f)} ${f.form} ${f.who || ''}`.toLowerCase() }));
    if (!rows.length) return put(box, `<h2 class="sk-card-title">Every filing</h2><p class="ow-no">${esc(cx.SYM)} hasn’t filed anything with the SEC lately.</p>`);
    const cols = [['Filing', name, f => `<b>${K.from(f.url, esc(name(f)), 'Open on SEC.gov')}</b> <small>${esc(small(f))}</small>`, 'n'], ['Form', f => f.form, f => esc(f.form.replace('SCHEDULE', 'SC')), 'om', 'The SEC’s own name for this kind of filing.'], ['Filed', f => f.filed, f => cx.date(f.filed)]]; cols.cls = 'fl';
    list(box, { title: 'Every filing', find: 'Find a filing', cols, by: [2, -1], rows: k => { const s = SHOW.find(x => x[0] === k)[2]; return s ? rows.filter(f => s.includes(f.kind)) : rows; }, kinds: SHOW.filter(([, , s]) => !s || rows.some(f => s.includes(f.kind))),
      tip: `What the company has told the SEC, newest first. Insider trades are under Ownership.${got.bonds ? ' Notices of the bonds it sells every day are left out.' : ''}` });
    if (/^https:/.test(got.all_url || '')) box.insertAdjacentHTML('beforeend', `<a class="sk-ranklink fl-sec" href="${esc(got.all_url)}" target="_blank" rel="noopener">All on SEC.gov</a>`);
  }
  add([page], { filings: load });
})();
