/* Keyn – firm.js: a Wall Street firm's record and every call it made in three years (firm.html?name=, /api/firm) */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { esc, money, pct, tone, date, pill, avatar, api, errMsg, stockUrl, toast } = window.KC;
  const name = (new URLSearchParams(location.search).get('name') || '').trim();
  const DID = { up: 'Upgrade', down: 'Downgrade', init: 'New coverage', main: 'Reiterated', reit: 'Reiterated' };
  let pick = '', offset = 0, req = 0;

  const get = () => api('/api/firm?' + new URLSearchParams({ name, offset, ...(pick ? { rating: pick } : {}) }));

  function message(h, p) { $('fm').hidden = true; $('fm-msg').hidden = false; $('fm-msg-h').textContent = h; $('fm-msg-p').textContent = p; }

  function header(d) {
    const a = d.analyst || {}, by = { displayName: d.name }, n = d.counts.buy + d.counts.hold + d.counts.sell;
    document.title = `${d.name} | Keyn`;
    $('fm-av').outerHTML = avatar(by, { firm: true, size: 96 });
    $('fm-name').textContent = d.name;
    $('fm-meta').innerHTML = `<span><b>${n.toLocaleString('en-US')}</b> call${n === 1 ? '' : 's'} in 3 years</span><span><b>${d.stocks.toLocaleString('en-US')}</b> stock${d.stocks === 1 ? '' : 's'}</span>`;
    $('fm-k').innerHTML = KC.kscore(by, a, { firm: true, size: 'lg' });
    $('fm-rec').innerHTML = a.ranked ? `K score ${a.kScore}: ahead of <b>${Math.min(a.kScore, 99)}%</b> of the analysts Keyn scores` : `Not ranked yet. That takes ${a.minRanked || 5} scored calls.`;
    const kpi = (l, v, t) => `<div class="pf-kpi"><span class="cm-label">${l}</span><div class="pf-kpi-v">${v}</div><div class="pf-kpi-d">${t}</div></div>`;
    const right = a.scored ? Math.round(a.successRate / 100 * a.scored) : 0;
    $('fm-kpis').innerHTML = kpi('Accuracy', pct(a.successRate, false, 0), a.scored ? `${right.toLocaleString('en-US')} of ${a.scored.toLocaleString('en-US')} scored calls were right` : 'No scored calls yet')
      + kpi('Avg vs S&amp;P 500', `<span class="${tone(a.avgExcess)}">${pct(a.avgExcess)}</span>`, 'Per call')
      + kpi('Rank', a.rank ? '#' + a.rank : '–', a.rank ? `Of ${d.rankedTotal.toLocaleString('en-US')} firms and members` : 'Not ranked yet')
      + kpi('Targets hit', a.targets ? `${Math.round(a.targetHits / a.targets * 100)}%` : '–', a.targets ? `${a.targetHits.toLocaleString('en-US')} of ${a.targets.toLocaleString('en-US')} price targets` : 'No finished targets');
    $('fm-pick').innerHTML = [['', 'All', n], ['buy', 'Buy', d.counts.buy], ['hold', 'Hold', d.counts.hold], ['sell', 'Sell', d.counts.sell]]
      .filter(x => x[2]).map(([k, l, c]) => `<button type="button" data-k="${k}" aria-pressed="${k === pick}">${l} ${c.toLocaleString('en-US')}</button>`).join('');
    $('fm').hidden = false;
  }

  function result(c) {
    const o = c.outcome, mute = t => `<span class="cm-muted">${t}</span>`;
    if (!o) return mute('No price data');
    const hit = o.targetHit ? ' <span class="cm-pill bullish">Target hit</span>' : '';
    if (c.rating === 'hold') return mute('Not scored') + hit;
    if (o.success == null) return mute('Too early') + hit;
    return `<span class="${o.success ? 'ok' : 'bad'}">${o.closed ? (o.success ? 'Right' : 'Wrong') : (o.success ? 'Ahead' : 'Behind')}</span>${hit}`;
  }
  const row = c => {
    const o = c.outcome || {};
    return `<tr><td><a class="sym" href="${stockUrl(c.symbol)}">${esc(c.symbol)}</a><div class="fm-co">${esc(c.name)}</div></td>
      <td>${pill(c.rating)}<div class="cm-hint">${DID[c.action] || esc(c.grade)}</div></td><td>${date(c.createdAt)}</td>
      <td class="pf-hide-sm">${money(o.startPrice)}</td><td class="pf-hide-sm">${money(c.priceTarget)}</td>
      <td class="${tone(o.return)}">${pct(o.return)}</td><td class="${tone(o.excess)}">${pct(o.excess)}</td><td>${result(c)}</td></tr>`;
  };

  async function load(first) {
    const id = ++req, btn = $('fm-more');
    btn.disabled = true;
    let d;
    try { d = await get(); } catch (x) {
      if (id !== req) return;
      btn.disabled = false;
      if (!first) toast(errMsg(x));
      else if (x.status === 404) message('No firm with that name', 'Keyn has no calls from it in the past three years.');
      else message('Couldn’t load this firm', errMsg(x));
      return;
    }
    if (id !== req) return;
    if (first) header(d);
    if (!offset) $('fm-rows').innerHTML = '';
    $('fm-rows').insertAdjacentHTML('beforeend', d.calls.map(row).join(''));
    offset = d.offset;
    btn.disabled = false; btn.hidden = offset >= d.total;
  }

  $('fm-pick').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.dataset.k === pick) return;
    pick = b.dataset.k; offset = 0;
    $('fm-pick').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    load(false);
  });
  $('fm-more').addEventListener('click', () => load(false));
  load(true);
})();
