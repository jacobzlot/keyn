/**
 * Stock page: Community (window.KeynPages, pages "calls" and "analysis"; the tab opens on both).
 *
 *   Ratings    how members rate the stock, in the same ribbons as Wall Street's on Forecast, then every rating in the
 *              same list as every trade. Until someone rates it, the three ribbons are how to be the first;
 *              after that, the buttons above the tabs are
 *   Analysis   members' articles, newest first, one under the other like the news
 *
 * Data: /api/ratings and /api/theses by symbol.
 */
(function () {
  'use strict';
  const { $, chart, put, spct, fin, add, state, list, since, priceNow } = window.KeynPages.kit;
  const K = window.KeynKit, { topline } = window.KeynViews.parts, cx = new Proxy({}, { get: (_, k) => state.cx[k] });
  const WORD = { buy: 'Buy', hold: 'Hold', sell: 'Sell' }, KINDS = ['buy', 'hold', 'sell'], TONE = { buy: 'good', hold: 'ok', sell: 'bad' };
  const MEANS = { buy: 'Will beat the S&P 500', hold: 'Will roughly match the S&P 500', sell: 'Will do worse than the S&P 500' };
  const MARK = { buy: 'M3 7.6L6 4.4l3 3.2', hold: 'M3 6h6', sell: 'M3 4.4l3 3.2 3-3.2' };
  const esc = s => state.cx.esc(s), money = v => state.cx.money(v), sym = () => state.cx.SYM;
  const whenKC = fn => (window.KC ? fn() : document.addEventListener('DOMContentLoaded', () => window.KC && fn(), { once: true }));
  const url = q => `${q}${encodeURIComponent(sym())}`, plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const pill = r => `<span class="an-pill ${r}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="${MARK[r]}"/></svg>${WORD[r]}</span>`;
  const person = by => by.handle ? `<a class="cm-who" href="${window.KC.profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<span class="cm-who">${esc(by.displayName)}</span>`;

  // ── Ratings ─────────────────────────────────────────────────────────────
  let rt = null, rtReq = null;
  function loadRatings(again) {
    if (rtReq && !again) return;
    rtReq = window.KC.api(url('/api/ratings?limit=100&symbol='), { auth: window.KC.signedIn() }).then(d => { rt = d; ratings(); }, () => { if (rt) return; rtReq = null; put($('rc-ratings'), '<div class="pg-load">Ratings aren’t available right now.</div>'); });
  }
  function ratings() {
    const n = rt.members, c = rt.counts, k = rt.consensus, split = k && c[k] !== Math.max(c.buy, c.hold, c.sell);   // Buys and Sells that cancel out
    const p = priceNow(), up = rt.avgTarget && p ? rt.avgTarget / p - 1 : null, who = r => [...new Set(rt.recent.filter(x => x.rating === r && !x.by.anonymous).map(x => x.by.displayName))], rows = n ? KINDS.filter(r => c[r]) : KINDS;
    const row = (r, i) => n ? `<div class="kmx-r" data-i="${i}"><span class="kmx-n">${WORD[r]}</span><span class="fcg-w"${who(r).length ? cx.tipAttr(who(r).slice(0, 12).join(', ')) : ''}>${esc(who(r).slice(0, 3).join(', '))}</span><b>${plural(c[r], 'member')}</b></div>`
      : `<button type="button" class="kmx-r" data-i="${i}" data-rate="${r}"><span class="kmx-n">${WORD[r]}</span><span class="fcg-w">${MEANS[r]}</span><b>Rate ${WORD[r]}</b></button>`;
    put($('rc-ratings'), topline(!n ? `Nobody has rated ${sym()} *yet*` : split ? 'Members are *split*' : `Members say *${WORD[k]}*`, '', !n ? 'v' : split ? 'ok' : TONE[k])
      + `<div class="kmx fcg ow-r rc${n ? '' : ' none'}" id="rc-g"><div class="kmx-tot">${n ? `<span>Members</span><b>${n}</b>${rt.avgTarget ? `<small>Average target <em>${money(rt.avgTarget)}</em>${fin(up) ? ` <i class="${up > 0 ? 'up' : up < 0 ? 'dn' : ''}">${spct(up)}</i>` : ''}</small>` : ''}` : p ? `<span>Today</span><b>${money(p)}</b>` : ''}</div><div class="kmx-s" id="rc-gs"></div><div class="kmx-l">${rows.map(row).join('')}</div></div>`);
    chart('calls', 'rc-gs', b => K.split(b, { rows: rows.map(r => ({ share: n ? c[r] : 1 })), H: $('rc-g').querySelector('.kmx-l').offsetHeight, shade: i => `var(--k-${n ? TONE[rows[i]] : 'g'})` }));
    every();
  }
  // The Ratings page also lists them (the tab's first page leaves that out, css/stock-community.css)
  function every() {
    const box = $('rc-calls'), l = rt.recent; box.hidden = !l.length; if (!l.length) return;
    const gain = r => r.outcome && r.outcome.return != null ? r.outcome.return / 100 : null, why = r => r.thesisId ? `<a href="thesis.html?id=${r.thesisId}">Read the analysis</a>` : r.note ? window.KC.linkify(r.note) : '';
    const cols = [['Member', r => r.by.displayName.toLowerCase(), r => `<b>${person(r.by)}</b>${window.KC.kscore(r.by)}${why(r) ? `<small>${why(r)}</small>` : ''}`, 'n'], ['Rated', r => r.createdAt, r => cx.date(r.createdAt.slice(0, 10))], ['Price then', r => r.priceAt, r => money(r.priceAt), 'om'], ['Target', r => r.priceTarget, r => r.priceTarget ? money(r.priceTarget) : '–', 'om'],
      ['Price since', gain, r => since(gain(r)), '', 'How much the price has moved since the rating.'], ['Rating', r => KINDS.indexOf(r.rating), r => pill(r.rating)]]; cols.cls = 'rt';
    const has = KINDS.filter(k => l.some(r => r.rating === k)), rows = l.map(r => ({ ...r, find: `${r.by.displayName} ${r.by.handle || ''} ${r.note || ''}`.toLowerCase() }));
    list(box, { title: 'Every rating', find: 'Find a member', cols, by: [1, -1], kinds: [['', 'All'], ...(has.length > 1 ? has.map(k => [k, WORD[k]]) : [])], rows: k => k ? rows.filter(r => r.rating === k) : rows,
      tip: `A rating can’t be changed or deleted once it is posted, so the record stays honest.${l.length > 99 ? ' These are the newest 100.' : ''}` });
  }

  // ── Analysis ────────────────────────────────────────────────────────────
  let an = null, anNext = null, anReq = null;
  function loadAnalysis(more) {
    if (anReq && !more) return;
    anReq = window.KC.api(url(`/api/theses?limit=10${more && anNext ? '&before=' + anNext : ''}&symbol=`), { auth: window.KC.signedIn() }).then(d => { an = more ? an.concat(d.theses) : d.theses; anNext = d.next; analysis(); })
      .catch(e => { if (more) { window.KC.toast(window.KC.errMsg(e)); return analysis(true); } anReq = null; put($('an-list'), '<div class="pg-load">Analysis isn’t available right now.</div>'); });
  }
  function analysis(again) {
    const el = $('an-list'), write = `<a class="cm-btn" href="${url('thesis.html?s=')}">Write analysis</a>`; if (again) el._h = null;
    put(el, topline(an.length ? 'Analysis' : `Nobody has written about ${sym()} *yet*`, '', 'v') + (an.length ? `<div class="an">${an.map(row).join('')}</div>${anNext ? '<button type="button" class="sk-read-more" data-more>Show more</button>' : ''}` : '<p class="ow-no">Make the case for buying, holding or selling. Members can comment on it.</p>' + write));
    const b = el.querySelector('[data-more]'); if (b) b.onclick = () => { b.disabled = true; loadAnalysis(true); };
    el.querySelectorAll('.an-r img').forEach(i => { i.onerror = () => i.remove(); });
  }
  function row(t) {
    const by = t.by || {}, to = `thesis.html?id=${encodeURIComponent(t.id)}`, up = t.priceTarget && t.priceAt ? t.priceTarget / t.priceAt - 1 : null;
    return `<article class="an-r">${t.cover && /^\/api\/images\/[0-9a-f]{32}$/.test(t.cover) ? `<img src="${t.cover}" alt="" loading="lazy">` : ''}<div class="an-b"><h3><a href="${to}">${esc(t.title || `${WORD[t.rating]} ${sym()}: the case`)}</a></h3>${t.excerpt ? `<p>${esc(t.excerpt)}</p>` : ''}
      <div class="an-by">${person(by)}${window.KC.kscore(by)}<span>${window.KC.date(t.createdAt)}</span>${t.minutes ? `<span>${t.minutes} min read</span>` : ''}${t.comments ? `<a href="${to}#comments">${plural(t.comments, 'comment')}</a>` : ''}</div></div>
      <div class="an-t">${pill(t.rating)}${t.priceTarget ? `<span>Target ${money(t.priceTarget)}${fin(up) ? ` <em class="${up > 0 ? 'up' : up < 0 ? 'dn' : ''}">${spct(up)}</em>` : ''}</span>` : ''}</div></article>`;
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  add([], { calls: () => whenKC(() => loadRatings()), analysis: () => whenKC(() => loadAnalysis()) });
  document.addEventListener('click', e => { const b = e.target.closest('#rc-ratings [data-rate]'); if (b) window.KC.rate(sym(), { preset: { rating: b.dataset.rate } }); });
  document.addEventListener('keyn:rated', () => { if (rtReq) loadRatings(true); });
})();
