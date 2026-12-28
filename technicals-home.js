/* The Technicals page (technicals.html): the full-screen chart of technicals.js, empty until a ticker is typed.
     ?s=NVDA         opens on that stock
     ?split=four     more than one chart: cols, rows or four
     #oversold       opens that list in the panel: highs, trend, oversold, overbought or volume
   The panel starts with lists to pick from: the stocks last opened, then /api/technicals/signals (tool_picks.py). */
(() => {
  'use strict';
  const OK = /^[A-Z0-9^][A-Z0-9.^=-]{0,11}$/, LISTS = [['highs', 'Near 52-week high'], ['trend', 'Strong uptrend'], ['oversold', 'Oversold'], ['overbought', 'Overbought'], ['volume', 'Unusual volume']];
  const want = location.hash.slice(1), asked = LISTS.some(l => l[0] === want) ? want : null, sym = (new URLSearchParams(location.search).get('s') || '').trim().toUpperCase();
  const recent = () => { try { const a = JSON.parse(localStorage.getItem('keyn_recent')); return (Array.isArray(a) ? a : []).map(r => r && r.s).filter(s => typeof s === 'string' && OK.test(s)).slice(0, 8); } catch (e) { return []; } };
  // A list that was asked for in the address is open, whatever was folded before; its key is its own so that isn't remembered
  async function start() {
    const mine = recent(), groups = mine.length ? [{ key: 'start-recent', title: 'Recently viewed', shut: !!asked, rows: mine.map(s => ({ symbol: s })) }] : [], cards = {};
    let got = null; try { got = (await KeynDesk.getJSON('/api/technicals/signals', { ms: 45000 })).signals; } catch (e) { console.warn('[technicals] lists:', e.message); if (!groups.length) throw e; }
    if (got) LISTS.forEach(([k, title], i) => {
      const rows = (got[k] || {}).rows || []; if (!rows.length) return;
      rows.forEach(r => { const c = r.c; cards[r.s] = { name: r.n, price: r.p, change: typeof c === 'number' ? r.p - r.p / (1 + c) : null, changePct: typeof c === 'number' ? c * 100 : null }; });
      const g = { key: k === asked ? 'asked-' + k : 'start-' + k, title, shut: asked ? k !== asked : i > 0, rows: rows.map(r => ({ symbol: r.s, name: r.n })) }; if (k === asked) groups.unshift(g); else groups.push(g);
    });
    return { groups, cards };
  }
  // Back to where the visitor came from, or to the markets when the page was opened by itself
  function onClose() { let here = false; try { here = new URL(document.referrer).origin === location.origin; } catch (e) { here = false; } if (here && history.length > 1) history.back(); else location.href = '/markets'; }
  KeynTech.mount(document.getElementById('tx'), { solo: true, symbol: OK.test(sym) ? sym : '', lists: !!asked, start, onClose });
})();
