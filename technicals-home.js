/* The Technicals page (technicals.html): look up a stock, open the full-screen charts, or start from stocks with a signal.
   One stock's own technicals are the Technicals tab of stock.html. Signals: /api/technicals/signals (tool_picks.py). */
(() => {
  'use strict';
  const { getJSON, fin, esc, pct, dir, money, href, short, lookup } = window.KeynTools, $ = id => document.getElementById(id);

  // ── Small lines of the past year ──
  function line(v, W, H, fill) {
    const lo = Math.min(...v), hi = Math.max(...v), d = v.map((y, i) => `${i ? 'L' : 'M'}${(i / (v.length - 1) * W).toFixed(1)} ${(H - 3 - (y - lo) / (hi - lo || 1) * (H - 6)).toFixed(1)}`).join('');
    return `<svg class="tl-line ${v[v.length - 1] >= v[0] ? 'up' : 'dn'}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${fill ? `<path class="f" d="${d}L${W} ${H}L0 ${H}Z"/>` : ''}<path d="${d}"/></svg>`;
  }
  const paths = {};
  async function lines(syms) {
    const want = syms.filter(s => !paths[s]).slice(0, 20); if (want.length) try { Object.assign(paths, await getJSON('/api/lines?symbols=' + encodeURIComponent(want.join(',')))); } catch (e) { console.warn('[technicals] lines:', e.message); }
    return paths;
  }

  // ── The full-screen charts: one, two or four at once ──
  const DESKS = [['one', 1, 'One chart'], ['cols', 2, 'Two side by side'], ['four', 4, 'Four at once']], USUAL = ['AAPL', 'NVDA', 'MSFT', 'AMZN'];
  const desks = (syms, got) => { $('tl-desks').innerHTML = DESKS.map(([kind, n, name]) => `<a class="tl-desk" href="stock.html?s=${encodeURIComponent(syms[0])}&chart=1&split=${kind}${n > 1 ? '&with=' + syms.slice(1, n).map(encodeURIComponent).join() : ''}#technicals"><span class="tl-scr ${kind}" aria-hidden="true">${syms.slice(0, n).map(s => `<span><b>${esc(s)}</b>${got[s] ? line(got[s], 200, 80, true) : ''}</span>`).join('')}</span><b>${name}</b></a>`).join(''); };
  async function charts(syms) {
    // the charts as they were left, then the stocks last opened
    let left = []; try { left = (JSON.parse(localStorage.getItem('keyn.tx.split')) || {}).cells.map(c => c.s).filter(s => /^[A-Z0-9^][A-Z0-9.^=-]{0,11}$/.test(s)); } catch (e) { left = []; }
    const four = [...new Set([...left, ...syms, ...USUAL])].slice(0, 4); desks(four, {}); desks(four, await lines(four));
  }

  // ── Signals ──
  const LIST = [
    ['highs', 'Near 52-week high', 'Within 2% of the highest price in a year.', 'hi'],
    ['trend', 'Strong uptrend', 'Above both averages and up more than 10% in three months.', 'm50'],
    ['oversold', 'Oversold', 'RSI of 30 or less: sold hard lately. It can bounce, or keep falling.', 'rsi'],
    ['overbought', 'Overbought', 'RSI of 70 or more: bought hard lately. It can pause, or keep rising.', 'rsi'],
    ['volume', 'Unusual volume', 'Trading at least 1.5 times as much as usual.', 'vol'],
  ];
  const COLS = [['rsi', 'RSI', v => v.toFixed(0)], ['m50', 'vs 50-day', v => pct(v * 100, 1)], ['m200', 'vs 200-day', v => pct(v * 100, 1)], ['hi', 'From high', v => pct(v * 100, 1)], ['vol', 'Volume', v => v.toFixed(1) + '×']];
  const asked = () => { const h = location.hash.slice(1); return LIST.some(l => l[0] === h) ? h : null; };
  let on = asked() || 'highs', data = null;
  const chips = () => { $('tl-chips').innerHTML = LIST.map(([k, n]) => `<button type="button" data-k="${k}" aria-pressed="${k === on}">${n}</button>`).join(''); };
  function table() {
    const [, , what, key] = LIST.find(l => l[0] === on), box = $('tl-tbl');
    if (!data) { box.innerHTML = '<i class="ksk"></i>'.repeat(8); $('tl-say').textContent = what; return; }
    const { n, rows } = data.signals[on]; $('tl-say').textContent = `${what} ${n} ${n === 1 ? 'company' : 'companies'} worth $5 billion or more${n > rows.length ? `, ${rows.length} shown` : ''}.`;
    if (!rows.length) { box.innerHTML = '<p class="tl-none">None right now.</p>'; return; }
    box.innerHTML = `<table><thead><tr><th>Stock</th><th class="l">Past year</th><th>Price</th><th>Today</th>${COLS.map(([k, t]) => `<th class="c-${k}${k === key ? ' on' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td><a href="${href(r.s, 'technicals')}"><b>${esc(r.s)}</b><span>${esc(short(r.n))}</span></a></td><td class="l" data-l="${esc(r.s)}">${paths[r.s] ? line(paths[r.s], 110, 30) : ''}</td><td>${money(r.p)}</td><td class="${dir(r.c * 100)}">${fin(r.c) ? pct(r.c * 100) : '–'}</td>${COLS.map(([k, , f]) => `<td class="c-${k}${k === key ? ' on' : ''}">${fin(r[k]) ? f(r[k]) : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const mine = on; lines(rows.map(r => r.s)).then(p => { if (mine === on) box.querySelectorAll('[data-l]').forEach(td => { const v = p[td.dataset.l]; if (v && !td.firstChild) td.innerHTML = line(v, 110, 30); }); });
  }
  async function load() {
    data = null; table();
    try { const d = await getJSON('/api/technicals/signals', { ms: 45000 }); if (!d || !d.signals) throw new Error('empty'); data = d; table(); }
    catch (e) { console.warn('[technicals] signals:', e.message); $('tl-tbl').innerHTML = '<p class="tl-none">The signals didn’t load. <button type="button" data-again>Try again</button></p>'; }
  }
  $('tl-chips').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (!b) return; on = b.dataset.k; chips(); $('tl-chips').querySelector(`[data-k="${on}"]`).focus(); if (data) table(); history.replaceState(null, '', '#' + on); });
  $('tl-tbl').addEventListener('click', e => { if (e.target.closest('[data-again]')) return load(); const tr = e.target.closest('tbody tr'); if (tr && !e.target.closest('a')) tr.querySelector('a').click(); });
  const show = () => $('signals').scrollIntoView({ block: 'start' });
  addEventListener('hashchange', () => { const k = asked(); if (!k) return; on = k; chips(); if (data) table(); show(); });

  chips(); load(); desks(USUAL, {});
  lookup({ hint: 'Search a stock or ETF', page: 'technicals' }).then(charts);
  if (asked()) requestAnimationFrame(show);
})();
