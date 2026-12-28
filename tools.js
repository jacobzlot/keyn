/* What the Technicals and Options pages share (window.KeynTools): the box a stock is looked up in, the quick links under it
   and how numbers are written. Load after tech-desk.js, whose finder it uses. */
(() => {
  'use strict';
  const { getJSON, finder } = window.KeynDesk, fin = v => typeof v === 'number' && isFinite(v);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v, d = 2) => !fin(v) ? '–' : `${+v.toFixed(d) > 0 ? '+' : +v.toFixed(d) < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`;
  const dir = v => !fin(v) || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'dn';
  const money = v => !fin(v) ? '–' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 });
  const href = (s, page) => `stock.html?s=${encodeURIComponent(s)}#${page}`;
  // "Alphabet Inc. - Class C Capital Stock" -> "Alphabet"
  const short = n => String(n || '').replace(/\s+-\s.*$/, '').replace(/\s*\([^)]*\)/g, '').replace(/\s+(?:American Depositary|Depositary|Common Stock|Common Shares|Ordinary Shares).*$/i, '').replace(/,? (?:Incorporated|Inc|Corporation|Corp|Limited|Ltd|PLC|N\.V)\.?$/i, '');
  const recent = () => { try { const r = JSON.parse(localStorage.getItem('keyn_recent') || '[]'); return (Array.isArray(r) ? r : []).map(x => x && x.s).filter(s => typeof s === 'string' && /^[A-Z]{1,5}(-[A-Z])?$/.test(s)); } catch (e) { return []; } };
  // the latest prices, by symbol; {} when they can't be had
  const cards = async syms => { if (!syms.length) return {}; try { return await getJSON('/api/cards?symbols=' + encodeURIComponent(syms.join(','))); } catch (e) { console.warn('[tools] prices:', e.message); return {}; } };

  // The box and, under it, the stocks last opened, or those people look at most today. page: the stock page's page to open
  async function lookup({ hint, page }) {
    const box = finder({ id: 'tl-res', hint, say: hint, skip: () => '', onPick: s => { location.href = href(s, page); } });
    document.getElementById('tl-find').append(box.el);
    if (matchMedia('(hover: hover) and (min-width: 1001px)').matches && !location.hash) box.input.focus({ preventScroll: true });
    box.shut();   // the list opens when asked for, not with the page
    box.input.addEventListener('click', () => { if (!box.input.value && box.input.getAttribute('aria-expanded') === 'false') box.input.dispatchEvent(new Event('focus')); });
    const el = document.getElementById('tl-quick'), mine = recent().slice(0, 6); let rows = mine.map(s => ({ symbol: s }));
    if (!rows.length) try { rows = ((await getJSON('/api/trending/tickers')).tickers || []).filter(r => /^[A-Z]{1,5}$/.test(r.symbol)).slice(0, 6); } catch (e) { rows = []; }
    if (!rows.length) return [];
    const draw = q => { el.innerHTML = `<span>${mine.length ? 'Recently viewed' : 'Popular today'}</span>` + rows.map(r => { const c = (q[r.symbol] || {}).changePct; return `<a href="${href(r.symbol, page)}">${esc(r.symbol)}${fin(c) ? `<em class="${dir(c)}">${pct(c)}</em>` : ''}</a>`; }).join(''); };
    draw({}); const syms = rows.map(r => r.symbol); cards(syms).then(draw); return syms;
  }
  window.KeynTools = { getJSON, fin, esc, pct, dir, money, href, short, recent, cards, lookup };
})();
