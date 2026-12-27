/**
 * Community (community.html): the leaderboard.
 *
 *   Everyone      members and Wall Street firms ranked together (/api/leaderboard?kind=all)
 *   Following     you and the members you follow, ranked or not (kind=following)
 *   Keyn members  members only (kind=members)
 *   Wall Street   firms only (kind=firms)
 *
 * Member rows open the member's profile (their analysis, ratings and public lists), firm rows the firm's page
 * (firm.html: its record and every call). Names and K scores show the record on hover (partials/keyn-kscore.js).
 * community.html?post=ID still shows one shared post (links from share buttons and moderation).
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { esc, pct, tone } = KC;
  const params = new URLSearchParams(location.search);

  const post = parseInt(params.get('post'), 10);
  if (post) {
    $('lb-board').hidden = true; $('lb-post').hidden = false;
    KC.feed($('lb-post-body'), { query: { post }, empty: '<b>That post is gone</b>' });
    return;
  }

  let kind = 'all', offset = 0, req = 0;
  const MEDAL = ['#d4a72c', '#98a2b3', '#c07a45'];
  const FIRM = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6.2L8 3l6 3.2M3.5 6.5v5.5M6.5 6.5v5.5M9.5 6.5v5.5M12.5 6.5v5.5M2 13.5h12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const urlOf = r => r.kind === 'firm' ? KScore.firmUrl(r.by.displayName) : r.by && r.by.handle ? KC.profileUrl(r.by.handle) : '';
  const hover = r => KScore.attr(KC.analyst(r.by || {}, r, r.kind === 'firm'));
  const score = (r, opts) => KC.kscore(r.by || {}, r, { firm: r.kind === 'firm', ...opts });

  function who(r, size) {
    const by = r.by || {};
    if (r.kind === 'firm') {
      return `<span class="lb-who"${hover(r)}>${KC.avatar(by, { size, firm: true })}<span class="lb-who-t"><a href="${urlOf(r)}" class="lb-nm">${esc(by.displayName)}</a><span class="lb-firm">${FIRM}Wall Street firm</span></span></span>`;
    }
    const nm = by.handle ? `<a href="${KC.profileUrl(by.handle)}" class="lb-nm">${esc(by.displayName)}</a>` : `<b>${esc(by.displayName)}</b>`;
    return `<span class="lb-who"${hover(r)}>${KC.avatar(by, { size })}<span class="lb-who-t">${nm}<span>${by.handle ? '@' + esc(by.handle) : 'Hidden'}${by.isMe ? '<i class="lb-you-tag">You</i>' : ''}</span></span></span>`;
  }
  const bar = v => v == null ? '' : `<i class="lb-acc-bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></i>`;
  function followBtn(r) {
    const by = r.by || {};
    if (r.kind !== 'member' || !by.handle || by.isMe) return '';
    return `<button class="cm-btn sm lb-follow" data-h="${esc(by.handle)}" data-on="${by.youFollow ? '1' : ''}">Follow</button>`;
  }

  function rowHTML(r) {
    const by = r.by || {};
    const link = urlOf(r) ? ` data-href="${urlOf(r)}"` : '';
    const rank = r.rank ? r.rank : '<span class="cm-muted">–</span>';
    return `<div class="lb-row${link ? ' link' : ''}${by.isMe ? ' me' : ''}" role="row"${link}>
      <span class="lb-c-rank" role="cell">${rank}</span>
      <span role="cell" class="lb-c-who">${who(r, 36)}</span>
      <span role="cell" class="lb-c-num lb-hide-sm"><b>${r.successRate != null ? pct(r.successRate, false, 0) : '–'}</b>${bar(r.successRate)}</span>
      <span role="cell" class="lb-c-num ${tone(r.avgExcess)}"><b>${pct(r.avgExcess)}</b></span>
      <span role="cell" class="lb-c-num lb-hide-md">${r.scored != null ? `<span class="lb-frac"><b>${r.scored}</b><span class="cm-muted">/${r.ratings}</span></span>` : '<span class="cm-muted">–</span>'}</span>
      <span role="cell" class="lb-c-k">${r.kScore != null ? score(r) : `<span class="cm-hint">${r.ratings ? 'Not ranked yet' : 'No ratings yet'}</span>`}</span>
      <span role="cell" class="lb-c-act">${followBtn(r)}</span>
    </div>`;
  }

  function podiumHTML(top) {
    return top.map((r, i) => {
      const by = r.by || {};
      const href = urlOf(r);
      return `<div class="lb-pod"${href ? ` data-href="${href}"` : ''}>
        <div class="lb-pod-top"><span class="lb-medal" style="--m:${MEDAL[i]}">${r.rank}</span>${r.kind === 'firm' ? `<span class="lb-firm">${FIRM}Wall Street</span>` : '<span class="lb-mem">Keyn member</span>'}</div>
        <div class="lb-pod-id">${KC.avatar(by, { size: 52, firm: r.kind === 'firm', link: false })}
          <div class="lb-pod-nm">${href ? `<a href="${href}">${esc(by.displayName)}</a>` : `<b>${esc(by.displayName)}</b>`}</div>${score(r, { size: 'lg' })}</div>
        <div class="lb-pod-stats">
          <div><span>Accuracy</span><b>${pct(r.successRate, false, 0)}</b></div>
          <div><span>Avg vs S&amp;P</span><b class="${tone(r.avgExcess)}">${pct(r.avgExcess)}</b></div>
          <div><span>Scored</span><b>${r.scored}</b></div>
        </div></div>`;
    }).join('');
  }

  const skel = () => Array.from({ length: 8 }, (_, i) => `<div class="lb-row" aria-hidden="true"><span class="lb-c-rank"><i class="ksk" style="width:14px"></i></span>
    <span class="lb-who"><i class="ksk" style="width:36px;height:36px;border-radius:50%"></i><span class="lb-who-t"><i class="ksk" style="width:${110 + i * 23 % 60}px"></i><i class="ksk" style="width:70px;height:9px"></i></span></span>
    <span class="lb-c-num lb-hide-sm"><i class="ksk" style="width:40px"></i></span><span class="lb-c-num"><i class="ksk" style="width:46px"></i></span>
    <span class="lb-c-num lb-hide-md"><i class="ksk" style="width:36px"></i></span><span class="lb-c-k"><i class="ksk" style="width:46px"></i></span><span></span></div>`).join('');

  async function load(more) {
    const id = ++req;
    if (!more) { offset = 0; $('lb-rows').innerHTML = skel(); $('lb-podium').innerHTML = ''; $('lb-more').hidden = true; }
    let d;
    try { d = await KC.api(`/api/leaderboard?kind=${kind}&offset=${offset}`, { auth: KC.signedIn() }); }
    catch (x) {
      if (id !== req) return;
      $('lb-rows').innerHTML = `<div class="cm-empty"><b>Couldn't load the leaderboard</b>${esc(KC.errMsg(x))}</div>`;
      return;
    }
    if (id !== req) return;
    let rs = d.rows;
    $('lb-count').textContent = kind === 'following' ? `${d.total} ${d.total === 1 ? 'person' : 'people'}` : `${d.total.toLocaleString()} ranked`;
    if (!more) {
      const pod = kind !== 'following' && rs.length >= 6 ? rs.slice(0, 3) : [];
      $('lb-podium').innerHTML = podiumHTML(pod);
      $('lb-podium').hidden = !pod.length;
      $('lb-rows').innerHTML = '';
      if (!rs.length) {
        $('lb-rows').innerHTML = kind === 'following'
          ? '<div class="cm-empty"><b>You aren\'t following anyone yet</b>Follow members from their profile or the Everyone tab to compare records here.</div>'
          : '<div class="cm-empty"><b>No one is ranked yet</b>Rankings start once analysts have 5 scored calls.</div>';
      }
    }
    $('lb-rows').insertAdjacentHTML('beforeend', rs.map(rowHTML).join(''));
    $('lb-rows').querySelectorAll('.lb-follow:not([data-wired])').forEach(b => { b.dataset.wired = '1'; KC.follow(b, b.dataset.h); });
    offset += rs.length;
    $('lb-more').hidden = offset >= d.total;
    if (!more) you(d.me);
  }

  // Your standing (signed in)
  let meShown = false;
  async function you(card) {
    if (meShown || !KC.signedIn()) return;
    const m = await KC.me();
    if (!m) return;
    meShown = true;
    const a = card || {};
    const el = $('lb-you');
    el.hidden = false;
    const stat = (l, v, c = '') => `<div class="lb-you-s"><span>${l}</span><b class="${c}">${v}</b></div>`;
    const state = !a.ratings ? 'Rate a stock or publish analysis to start your record.'
      : a.ranked ? `You're <b>#${a.rank}</b> overall${a.userRank ? ` and <b>#${a.userRank}</b> among members` : ''}.`
        : `${a.scored || 0} of ${a.minRanked} scored calls needed to be ranked.`;
    el.innerHTML = `<div class="lb-you-id">${KC.avatar({ handle: m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl }, { size: 44 })}
        <div><div class="lb-you-nm">Your record</div><div class="lb-you-st">${state}</div></div></div>
      <div class="lb-you-stats">${stat('Rank', a.rank ? '#' + a.rank : '–')}${stat('Accuracy', pct(a.successRate, false, 0))}
        ${stat('Avg vs S&amp;P', pct(a.avgExcess), tone(a.avgExcess))}${stat('Scored', a.scored != null ? `${a.scored}<span class="cm-muted"> / ${a.ratings}</span>` : '–')}</div>
      <a class="cm-btn sm" href="${KC.profileUrl(m.handle)}">Your profile</a>`;
  }

  // Row and podium clicks open the member or firm (buttons and links inside keep their own behavior)
  $('lb-board').addEventListener('click', e => {
    if (e.target.closest('a, button')) return;
    const row = e.target.closest('[data-href]');
    if (row) location.href = row.dataset.href;
  });

  function setKind(k) {
    if (k === 'following' && KC.needAccount('Log in to see the people you follow')) return;
    kind = k;
    document.querySelectorAll('#lb-tabs [data-kind]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.kind === k)));
    history.replaceState(null, '', location.pathname + (k === 'all' ? '' : '#' + k));
    load(false);
  }
  document.querySelectorAll('#lb-tabs [data-kind]').forEach(b => b.addEventListener('click', () => { if (b.dataset.kind !== kind) setKind(b.dataset.kind); }));
  $('lb-more').addEventListener('click', () => load(true));

  addEventListener('hashchange', () => {      // the header's links to a board, while on this page
    const k = location.hash.slice(1);
    if (['all', 'following', 'members', 'firms'].includes(k) && k !== kind) setKind(k);
  });
  const start = location.hash.slice(1);
  if (['following', 'members', 'firms'].includes(start) && !(start === 'following' && !KC.signedIn())) {
    kind = start;
    document.querySelectorAll('#lb-tabs [data-kind]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.kind === kind)));
  }
  load(false);
})();
