/**
 * Stock page: News > Filings (window.KeynPages, page "filings"), from /api/stock/<sym>/filings (filings.py).
 *
 *   The price over the past year with a dot on the days the company announced something, green or red where the stock
 *   moved more than it does on a usual day; then every filing, in the same list as every fund and every trade.
 */
(function () {
  'use strict';
  const { $, chart, put, show, spct, fin, add, state, list, trail } = window.KeynPages.kit;
  const { topline } = window.KeynViews.parts, K = window.KeynKit, DAY = 864e5;
  const cx = new Proxy({}, { get: (_, k) => state.cx[k] }), esc = s => state.cx.esc(s);
  // how each kind of announcement reads after "NKE fell 5% after"
  const AFTER = { 'Bankruptcy': 'filing for bankruptcy', 'Past financials can’t be relied on': 'saying past financials can’t be relied on', 'Delisting notice': 'a delisting notice', 'Change of control': 'a change of control', 'Bought or sold a business': 'a deal closed',
    'Cybersecurity incident': 'a cybersecurity incident', 'Asset write-down': 'an asset write-down', 'Restructuring or layoffs': 'news of restructuring or layoffs', 'Changed auditor': 'a change of auditor', 'Executive or board change': 'an executive or board change', 'Major agreement': 'a major agreement',
    'Major agreement ended': 'a major agreement ended', 'New debt': 'taking on debt', 'Debt due early': 'debt came due early', 'Sold shares privately': 'a private share sale', 'Change to shareholder rights': 'a change to shareholder rights', 'Shareholder vote results': 'a shareholder vote', 'Bylaws changed': 'a change of bylaws', 'Investor update': 'an investor update', 'Company news': 'company news', 'Company update': 'a company update' };
  const month = d => cx.date(d, { month: 'long' }), after = f => f.kind === 'earnings' ? `${month(f.filed)} earnings` : AFTER[f.title] || 'company news';
  const SHOW = [['', 'All'], ['report', 'Reports', ['report', 'earnings']], ['news', 'News', ['news']], ['holder', 'Investors', ['holder']], ['more', 'Other', ['vote', 'stock', 'other']]];

  let got = null, req = null, failed = null, listed = null;
  function load() {
    if (!req) req = cx.getJSON(`/api/stock/${encodeURIComponent(cx.SYM)}/filings`).then(j => { got = j; }).catch(e => { failed = e; req = null; }).then(page);
    window.KeynViews.loadPrices().then(page);
  }
  // how far the stock went on the first day the market could trade on it
  function moves(px) {
    const day = px.map(p => new Date(p[0]).toISOString().slice(0, 10)), year = px.slice(-253), usual = year.slice(1).reduce((s, p, i) => s + Math.abs(p[1] / year[i][1] - 1), 0) / Math.max(1, year.length - 1);
    const of = f => { const i = f.day ? day.findIndex(d => d >= f.day) : -1; return i < 1 || Date.parse(day[i]) - Date.parse(f.day) > 5 * DAY ? null : { d: day[i], m: px[i][1] / px[i - 1][1] - 1 }; };
    return { of, tone: m => Math.abs(m) <= usual ? 'ok' : m > 0 ? 'up' : 'dn' };
  }
  function page() {
    const on = !!(state.S.stock && !state.S.stock.is_etf); show('pg-filings', on); if (!on) return show('fl-moves', false);
    const box = $('pg-filings'); if (!got) { show('fl-moves', false); return put(box, `<div class="pg-load">${!failed ? 'Loading…' : failed.status === 404 ? 'No SEC filings for this company.' : 'SEC filings aren’t available right now.'}</div>`); }
    const px = window.KeynViews.prices(), at = px && px.length > 20 ? moves(px) : null, rows = got.filings.map(f => { const r = at && at.of(f); return { ...f, r, c: r && at.tone(r.m) }; });
    const year = rows.filter(f => f.r && !f.amended && Date.parse(f.r.d) > Date.now() - 365 * DAY), big = year.reduce((m, f) => !m || Math.abs(f.r.m) > Math.abs(m.r.m) || f.r.d === m.r.d && f.kind === 'earnings' ? f : m, null);
    show('fl-moves', !!big);
    if (big) {
      const quiet = big.c === 'ok', up = big.r.m > 0;
      put($('fl-in'), topline(quiet ? `${cx.SYM}’s announcements *barely moved* the stock` : `${cx.SYM} ${up ? 'rose' : 'fell'} *${spct(Math.abs(big.r.m), 1).replace('+', '')}* after ${after(big)}`, '', quiet ? 'ok' : up ? 'good' : 'bad',
        `<span class="sk-dotted" tabindex="0"${cx.tipAttr('Each dot is a day the company announced something. Green and red are moves bigger than the stock makes on a usual day, and grey is a usual day. Other news can move the price on the same day.')}>Past year</span>`) + '<div class="pg-chart" id="fl-chart"></div>');
      chart('filings', 'fl-chart', b => trail(b, px, year.map(f => ({ d: f.r.d, c: f.c, v: Math.abs(f.r.m), f })), {
        label: () => 'the company announced something', open: o => window.open(o.top.f.url, '_blank', 'noopener'),
        tip: o => `<b>${spct(o.top.f.r.m, 1)}</b>${[...new Set(o.l.filter(x => x.d === o.top.d).flatMap(x => [x.f.title, x.f.about]).filter(Boolean))].slice(0, 3).map(t => `<span>${esc(t)}</span>`).join('')}<small>${cx.date(o.top.d)}</small>` }));
    }
    const key = at ? got : 'bare'; if (listed === key) return; listed = key; box._h = null;
    if (!rows.length) return put(box, `<h2 class="sk-card-title">Every filing</h2><p class="ow-no">${esc(cx.SYM)} hasn’t filed anything with the SEC lately.</p>`);
    const name = f => f.who ? `${window.KeynPages.kit.brief(f.who)} reported its stake` : f.title, small = f => [f.amended && 'Corrected', f.about && f.period ? `${f.about}, to ${cx.date(f.period, { month: 'short', day: 'numeric' })}` : f.about].filter(Boolean).join('. ');
    const cols = [['Filing', name, f => `<b>${K.from(f.url, esc(name(f)), 'Open on SEC.gov')}</b> <small>${esc(small(f))}</small>`, 'n'], ['Form', f => f.form, f => esc(f.form.replace('SCHEDULE', 'SC')), 'om', 'The SEC’s own name for this kind of filing.'], ['Filed', f => f.filed, f => cx.date(f.filed)]];
    if (rows.some(f => f.r)) cols.push(['Stock after', f => f.r ? f.r.m : null, f => f.r ? `<em class="${f.c}">${spct(f.r.m, 1)}</em>` : '', '', 'How the price moved on the first day the market could react. Only for earnings and company news. Grey is a usual day.']);
    cols.cls = `fl${cols.length < 4 ? ' bare' : ''}`;
    list(box, { title: 'Every filing', find: 'Find a filing', cols, by: [2, -1], rows: k => { const s = SHOW.find(x => x[0] === k)[2]; return rows.filter(f => !s || s.includes(f.kind)).map(f => ({ ...f, find: `${name(f)} ${small(f)} ${f.form} ${f.who || ''}`.toLowerCase() })); },
      kinds: SHOW.filter(([, , s]) => !s || rows.some(f => s.includes(f.kind))),
      tip: `What the company has told the SEC, newest first. Insider trades are under Ownership.${got.bonds ? ' Notices of the bonds it sells every day are left out.' : ''}` });
    if (/^https:/.test(got.all_url || '')) box.insertAdjacentHTML('beforeend', `<a class="sk-ranklink fl-sec" href="${esc(got.all_url)}" target="_blank" rel="noopener">All on SEC.gov</a>`);
  }
  add([page], { filings: load });
})();
