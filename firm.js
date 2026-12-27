/* Keyn – firm.js: a Wall Street firm's record and every call it made in three years (firm.html?name=, /api/firm, /api/firm/record) */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { esc, money, pct, tone, date, callPill, target, CHECK, api, errMsg, stockUrl, toast } = window.KC;
  const name = (new URLSearchParams(location.search).get('name') || '').trim();
  const DID = { up: 'Upgraded', down: 'Downgraded', init: 'Started coverage', main: 'Reiterated', reit: 'Reiterated' }, WORD = { buy: 'Buy', hold: 'Hold', sell: 'Sell' };
  const num = n => n.toLocaleString('en-US'), some = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`, f1 = v => v.toFixed(1), noon = d => date(d + 'T12:00:00');
  const co = c => String(c.name || c.symbol).replace(/ - .*$/, ''), dir = v => v == null || Math.abs(v) < 0.05 ? '' : tone(v);   // the company without its share class
  let pick = '', offset = 0, req = 0;

  const get = () => api('/api/firm?' + new URLSearchParams({ name, offset, ...(pick ? { rating: pick } : {}) }));

  function message(h, p) { $('fm').hidden = true; $('fm-msg').hidden = false; $('fm-msg-h').textContent = h; $('fm-msg-p').textContent = p; }

  function header(d) {
    const a = d.analyst || {}, by = { displayName: d.name }, n = d.counts.buy + d.counts.hold + d.counts.sell;
    document.title = `${d.name} | Keyn`;
    $('fm-name').textContent = d.name;
    $('fm-about').textContent = KScore.about(d.name);
    $('fm-meta').innerHTML = `<span><b>${num(n)}</b> call${n === 1 ? '' : 's'} on <b>${num(d.stocks)}</b> stock${d.stocks === 1 ? '' : 's'} in 3 years</span><span>${a.rank ? `Ranked <b>#${a.rank}</b> of ${num(d.rankedTotal)}` : `Last call <b>${noon(d.lastCall)}</b>`}</span>`;
    $('fm-k').innerHTML = KC.kscore(by, a, { firm: true, size: 'lg' });
    $('fm-pick').innerHTML = [['', 'All', n], ['buy', 'Buy', d.counts.buy], ['hold', 'Hold', d.counts.hold], ['sell', 'Sell', d.counts.sell]]
      .filter(x => x[2]).map(([k, l, c]) => `<button type="button" data-k="${k}" aria-pressed="${k === pick}">${l} ${num(c)}</button>`).join('');
    $('fm-key').innerHTML = `${CHECK}Target reached`;
    $('fm').hidden = false;
    record(a);
  }

  // ── Track record: how often it was right, how each call did, and its best and worst one ──
  function ring(share) {
    const W = 280, R = 126, c = W / 2, y = 140, at = t => { const q = Math.PI * (1 - t); return `${f1(c + R * Math.cos(q))},${f1(y - R * Math.sin(q))}`; }, arc = (s, e, k) => e - s < 0.004 ? '' : `<path class="${k}" d="M${at(s)}A${R},${R} 0 0 1 ${at(e)}"/>`;
    const gap = share > 0 && share < 1 ? 0.026 : 0, cut = Math.max(0.03, Math.min(0.97, share));
    return `<svg viewBox="0 0 ${W} 152" role="img" aria-label="Right on ${Math.round(share * 100)}% of its scored calls">${share > 0 ? arc(0, share < 1 ? cut - gap : 1, 'ok') : ''}${share < 1 ? arc(share > 0 ? cut + gap : 0, 1, 'no') : ''}<text x="${c}" y="104" class="fm-rn">${Math.round(share * 100)}%</text><text x="${c}" y="130" class="fm-rs">of calls right</text></svg>`;
  }
  let rec = null, avg = null;
  function record(a) {
    const el = $('fm-rec');
    if (!a.scored) { el.innerHTML = '<div class="fm-top"><h2 class="fm-h2">Track record</h2></div><div class="pf-empty"><b>No scored calls yet</b>A Buy or Sell counts once it is 30 days old.</div>'; return; }
    const v = a.avgExcess, [w, t] = v >= 1 ? ['Beats the market', 'up'] : v <= -1 ? ['Lags the market', 'dn'] : ['Even with the market', '']; avg = v;
    const right = Math.round(a.successRate / 100 * a.scored);
    el.innerHTML = `<div class="fm-top"><h2 class="fm-h2">Track record</h2><b class="${t}">${w}</b></div>
      <div class="fm-g"><div><div class="fm-ring">${ring(a.successRate / 100)}</div><div class="fm-rk"><span class="ok"><b>${num(right)}</b>Right</span><span class="no"><b>${num(a.scored - right)}</b>Wrong</span></div></div>
        <div class="fm-sp"><h3>How each call did against the S&amp;P 500<span>Average <b class="${dir(v)}">${pct(v)}</b></span></h3><div id="fm-chart"></div></div></div>
      <div class="fm-c"><div id="fm-best"></div><div id="fm-worst"></div>${a.targets ? `<div><h3>Price targets reached</h3><b>${Math.round(a.targetHits / a.targets * 100)}%</b><p>${num(a.targetHits)} of ${num(a.targets)}</p><i class="fm-bar"><i style="width:${a.targetHits / a.targets * 100}%"></i></i></div>` : ''}</div>`;
    api('/api/firm/record?' + new URLSearchParams({ name })).then(d => { rec = d; }).catch(() => { rec = { spread: null }; }).then(() => {
      if (!rec.spread) { el.classList.add('plain'); return; }
      spread();
      for (const [k, l] of [['best', 'Best call'], ['worst', 'Worst call']]) {
        const c = rec[k], box = $('fm-' + k);
        if (!c) { box.remove(); continue; }
        box.innerHTML = `<h3>${l}</h3><b class="${k === 'best' ? 'up' : 'dn'}">${pct(c.excess, true, 0)}</b><p>${WORD[c.rating]} on <a href="${stockUrl(c.symbol)}">${esc(co(c))}</a><br>${noon(c.day)}</p>`;
      }
    });
  }
  // Every scored call in 10-point steps: right of the middle it was right
  function spread() {
    const box = $('fm-chart'), W = Math.round(box.clientWidth); if (W < 80 || !rec || !rec.spread) return;
    const s = rec.spread, n = s.length, sm = W < 520, H = sm ? 218 : 236, T = 24, B = H - 34, mid = 14, w = (W - mid) / n, gap = sm ? 3 : 6, top = Math.max(...s), X = i => i * w + (i >= n / 2 ? mid : 0), h = v => v ? Math.max(4, v / top * (B - T)) : 0;
    const lbl = v => sm && v >= 1000 ? f1(v / 1000) + 'k' : num(v), step = i => i === 0 ? 'More than 50% behind' : i === n - 1 ? 'More than 50% ahead' : i < n / 2 ? `${(n / 2 - i - 1) * 10} to ${(n / 2 - i) * 10}% behind` : `${(i - n / 2) * 10} to ${(i - n / 2 + 1) * 10}% ahead`;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${s.map((v, i) => `${step(i)}: ${v}`).join(', ')}">
      <line x1="0" x2="${W}" y1="${B}" y2="${B}" class="fm-ax"/><line x1="${W / 2}" x2="${W / 2}" y1="${T - 12}" y2="${B}" class="fm-mid"/>
      ${s.map((v, i) => `<g class="${i < n / 2 ? 'no' : 'ok'}"><title>${step(i)}: ${some(v, 'call')}</title><rect x="${f1(X(i))}" y="0" width="${f1(w)}" height="${B}" fill="transparent"/>${v ? `<path d="M${f1(X(i) + gap / 2)},${B}v${f1(-h(v) + 4)}q0,-4 4,-4h${f1(w - gap - 8)}q4,0 4,4v${f1(h(v) - 4)}z"/><text x="${f1(X(i) + w / 2)}" y="${f1(B - h(v) - 7)}">${lbl(v)}</text>` : ''}</g>`).join('')}
      <text x="0" y="${H - 8}" class="fm-x">${sm ? '−50%' : '50%+ behind'}</text><text x="${W / 2}" y="${H - 8}" class="fm-x" text-anchor="middle">Same as the S&amp;P</text><text x="${W}" y="${H - 8}" class="fm-x" text-anchor="end">${sm ? '+50%' : '50%+ ahead'}</text></svg>`;
  }
  let was = 0;
  addEventListener('resize', () => { if (innerWidth !== was) { was = innerWidth; spread(); } });

  // ── Calls ──
  function result(c) {
    const o = c.outcome, mute = t => `<span class="cm-muted">${t}</span>`;
    if (!o) return mute('No price data');
    if (c.rating === 'hold') return mute('Not scored');
    if (o.success == null) return mute('Too early');
    return `<span class="${o.success ? 'ok' : 'bad'}">${o.closed ? (o.success ? 'Right' : 'Wrong') : (o.success ? 'Ahead' : 'Behind')}</span>`;
  }
  // how far from the index, as a bar left or right of the middle; 60 points fill it
  const lean = v => v == null ? '' : `<i class="fm-ln ${v >= 0 ? 'up' : 'dn'}"><i style="width:${Math.min(50, Math.max(2, Math.abs(v) / 60 * 50)).toFixed(1)}%"></i></i>`;
  const row = c => {
    const o = c.outcome || {};
    return `<tr><td class="s"><a href="${stockUrl(c.symbol)}">${esc(co(c))}</a><small>${esc(c.symbol)}</small></td>
      <td class="c" title="${esc(DID[c.action] || c.grade)}">${callPill(c.rating, c.was)}</td><td class="d">${date(c.createdAt)}<small>${o.startPrice ? `at ${money(o.startPrice)}` : ''}</small></td>
      <td class="g${c.priceTarget ? '' : ' na'}">${target(c.priceTarget, o.targetHit)}</td><td class="r">${pct(o.return)}</td>
      <td class="e ${o.excess == null ? 'na' : dir(o.excess)}"><span>${pct(o.excess)}</span>${lean(o.excess)}</td><td class="o">${result(c)}</td></tr>`;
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
