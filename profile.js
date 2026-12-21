/* Keyn – profile.js: member profile (profile.html?u=handle) */
(function () {
  'use strict';
  const A = window.KEYNAccount, $ = id => document.getElementById(id);
  const { esc, money, pct, tone, date, ago, horizon, pill, stars, avatar, toast, modal, X, errMsg, api, signedIn, profileUrl, stockUrl } = window.KC;
  const params = new URLSearchParams(location.search);
  let handle = (params.get('u') || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
  let user = null;

  function message(h, p, actions) {
    $('pf-msg').hidden = false;
    $('pf-msg-h').textContent = h;
    $('pf-msg-p').textContent = p;
    $('pf-msg-act').innerHTML = actions || '';
  }

  // ── Header ────────────────────────────────────────────────────────────────
  const SVG = {
    edit: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.6 2.9l2.5 2.5M3 13l.6-3.1 7.6-7.6a1.3 1.3 0 011.8 0l.7.7a1.3 1.3 0 010 1.8L6.1 12.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    share: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10V2.5M5 5.25L8 2.25l3 3M3.25 8.5v4.25c0 .55.45 1 1 1h7.5c.55 0 1-.45 1-1V8.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    more: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg>',
    medal: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 1.75h5.6L9.4 6.1H6.6z" fill="currentColor" opacity=".55"/><circle cx="8" cy="10" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 8.1l.6 1.2 1.3.2-.95.9.22 1.3L8 11.1l-1.17.6.22-1.3-.95-.9 1.3-.2z" fill="currentColor"/></svg>',
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  };
  function renderHeader() {
    document.title = `${user.displayName} (@${user.handle}) | Keyn`;
    $('pf-av').outerHTML = avatar(user, { link: false, size: 96 });
    $('pf-name').textContent = user.displayName;
    $('pf-handle').textContent = '@' + user.handle;
    $('pf-follows-you').hidden = !user.followsYou;
    $('pf-bio').hidden = !user.bio; $('pf-bio').textContent = user.bio || '';
    $('pf-followers').textContent = user.followers;
    $('pf-following').textContent = user.following;
    $('pf-ratings-n').textContent = user.ratings;
    $('pf-articles-n').textContent = user.articles || 0;
    $('pf-joined').textContent = user.joined ? 'Joined ' + new Date(user.joined).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
    const a = user.analyst;
    if (a && a.ranked) {
      $('pf-badge').innerHTML = `${SVG.medal}#${a.rank} on Keyn`;
      $('pf-badge').title = a.userRank ? `#${a.rank} of all analysts, #${a.userRank} among Keyn members` : `#${a.rank} of all analysts`;
      $('pf-badge').hidden = false;
    }
    const act = $('pf-act');
    const shareBtn = `<button class="cm-btn icon" type="button" data-share aria-label="Copy profile link" title="Copy profile link">${SVG.share}</button>`;
    if (user.isMe) {
      act.innerHTML = `<a class="cm-btn" href="settings.html#profile">${SVG.edit}Edit profile</a>${shareBtn}`;
    } else {
      act.innerHTML = `<button class="cm-btn pf-follow" type="button" data-on="${user.youFollow ? '1' : ''}" id="pf-follow">Follow</button>${shareBtn}
        <div class="cm-menu"><button class="cm-btn icon" type="button" aria-label="More" id="pf-more">${SVG.more}</button></div>`;
      KC.follow($('pf-follow'), user.handle, { onChange: (on, r) => { if (r && r.followers != null) $('pf-followers').textContent = r.followers; } });
      $('pf-more').addEventListener('click', e => {
        e.stopPropagation();
        const host = e.currentTarget.parentElement;
        if (host.querySelector('.cm-menu-list')) { host.querySelector('.cm-menu-list').remove(); return; }
        const m = document.createElement('div');
        m.className = 'cm-menu-list';
        m.innerHTML = `<button type="button" class="danger">${user.blocked ? 'Unblock' : 'Block'} @${esc(user.handle)}</button>`;
        host.appendChild(m);
        m.firstElementChild.addEventListener('click', block);
      });
    }
    act.querySelector('[data-share]').addEventListener('click', async () => {
      const url = location.origin + '/profile.html?u=' + encodeURIComponent(user.handle);
      try { await navigator.clipboard.writeText(url); toast('Profile link copied'); } catch (e) { prompt('Copy this link', url); }
    });
    document.querySelectorAll('[data-list]').forEach(el => el.addEventListener('click', e => { e.preventDefault(); followList(el.dataset.list); }));
  }

  async function block() {
    document.querySelectorAll('.cm-menu-list').forEach(m => m.remove());
    if (KC.needAccount('Log in to block members')) return;
    const on = !user.blocked;
    if (on && !confirm(`Block @${user.handle}? You won't see their posts, and they won't see yours in their feeds.`)) return;
    try {
      await api(`/api/users/${encodeURIComponent(user.handle)}/block`, { method: on ? 'POST' : 'DELETE' });
      user.blocked = on;
      toast(on ? 'Blocked' : 'Unblocked');
    } catch (x) { toast(errMsg(x)); }
  }

  async function followList(which) {
    const m = modal(`<div class="cm-dialog-hd"><div class="cm-h3">${which === 'followers' ? 'Followers' : 'Following'}</div>${X}</div><div data-list><span class="cm-skel" style="width:50%"></span></div>`);
    try {
      const d = await api(`/api/users/${encodeURIComponent(user.handle)}/${which}`, { auth: signedIn() });
      m.el.querySelector('[data-list]').innerHTML = d.users.length ? `<div class="cm-calls">${d.users.map(u => `<div class="cm-call">${avatar(u, { size: 32 })}
        <div style="min-width:0"><a class="cm-call-nm" href="${profileUrl(u.handle)}">${esc(u.displayName)}</a>
        <div class="cm-call-meta">${u.stars != null ? stars(u.stars) + ' · ' : ''}@${esc(u.handle)}</div></div><span></span></div>`).join('')}</div>`
        : `<p class="cm-sub" style="font-size:14.5px">${which === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</p>`;
    } catch (x) { m.el.querySelector('[data-list]').innerHTML = `<p class="cm-err">${esc(errMsg(x))}</p>`; }
  }

  // ── Analyst record ────────────────────────────────────────────────────────
  function renderScore() {
    const a = user.analyst;
    const kpi = (label, value, desc, extra = '') => `<div class="pf-kpi"><span class="cm-label">${label}</span><div class="pf-kpi-v">${value}</div>${extra}<div class="pf-kpi-d">${desc}</div></div>`;
    if (!a || !a.ratings) {
      $('pf-rec-sub').innerHTML = user.isMe ? 'Rate a stock to start your record. Every call is scored against the S&amp;P 500.' : 'No ratings yet.';
      $('pf-kpis').innerHTML = kpi('Accuracy', '–', 'Share of calls that beat the S&amp;P 500') + kpi('Avg vs S&amp;P 500', '–', 'Per call')
        + kpi('Rank', '–', `Ranked after ${(a && a.minRanked) || 5} scored ratings`) + kpi('Targets hit', '–', 'Price targets reached');
      return;
    }
    const right = a.successRate != null && a.scored ? Math.round(a.successRate / 100 * a.scored) : null;
    $('pf-rec-sub').innerHTML = `${a.stars != null ? stars(a.stars) + ' ' : ''}` + (a.percentile != null
      ? `Better than <b>${Math.round(a.percentile)}%</b> of analysts on Keyn`
      : a.ranked ? 'Ranked on the Keyn leaderboard' : `${a.scored || 0} of ${a.minRanked} scored ratings needed to be ranked`);
    const bar = a.successRate != null ? `<div class="pf-bar"><i style="width:${Math.max(2, Math.min(100, a.successRate))}%"></i></div>` : '';
    $('pf-kpis').innerHTML =
      kpi('Accuracy', a.successRate != null ? pct(a.successRate, false, 0) : '–',
        right != null ? `${right} of ${a.scored} scored calls beat the S&amp;P 500` : 'Calls are scored after 30 days', bar) +
      kpi('Avg vs S&amp;P 500', `<span class="${tone(a.avgExcess)}">${pct(a.avgExcess)}</span>`, `Avg return per call <b class="${tone(a.avgReturn)}">${pct(a.avgReturn)}</b>`) +
      kpi('Rank', a.ranked ? `#${a.rank}` : '–', a.ranked ? (a.userRank ? `#${a.userRank} among Keyn members` : 'Members and Wall Street') : 'Not ranked yet') +
      kpi('Targets hit', a.targets ? `${a.targetHits}<small>/${a.targets}</small>` : '–', a.targets ? 'Price targets reached' : 'No price targets yet');
  }

  // ── Calls vs S&P chart ────────────────────────────────────────────────────
  async function renderTrack() {
    let d;
    try { d = await api(`/api/users/${encodeURIComponent(user.handle)}/track`, { auth: signedIn() }); }
    catch (x) { $('pf-track-card').hidden = true; return; }
    if (!d.points || d.points.length < 2) {
      $('pf-track-big').textContent = '–';
      $('pf-track-sub').textContent = d.calls ? 'The chart starts once a Buy or Sell call has a day of trading behind it.' : (user.isMe ? 'Rate a stock to start your track record.' : 'No ratings yet.');
      $('pf-chart').style.height = '0px';
      return;
    }
    const pts = d.points;
    const head = i => {
      const p = pts[i == null ? pts.length - 1 : i], diff = p.v - p.b;
      $('pf-track-big').innerHTML = `<span class="${tone(p.v)}">${pct(p.v, true, 2)}</span>`;
      $('pf-track-sub').innerHTML = `S&amp;P 500 <b class="${tone(p.b)}">${pct(p.b, true, 2)}</b> · <b class="${tone(diff)}">${pct(diff, true, 2)}</b> ${diff >= 0 ? 'ahead' : 'behind'}` +
        (i == null ? ` · since ${date(pts[0].d + 'T12:00:00')}${d.open ? ` · ${d.open} open call${d.open === 1 ? '' : 's'}` : ''}` : '');
    };
    $('pf-leg-a').style.setProperty('--c', pts[pts.length - 1].v >= 0 ? '#0a9f3c' : '#d92d20');
    head(null);
    KC.lineChart($('pf-chart'), { points: pts, onHover: head });
  }

  // ── Ratings table ─────────────────────────────────────────────────────────
  let lastId = null;
  function result(r) {
    const o = r.outcome;
    if (!o) return '<span class="cm-muted">Pending</span>';
    const age = (Date.now() - new Date(r.createdAt)) / 864e5;
    if (!o.closed && age < 30) return '<span class="cm-muted">Too early</span>';
    const word = o.closed ? (o.success ? 'Beat' : 'Missed') : (o.success ? 'Ahead' : 'Behind');
    return `<span class="${o.success ? 'ok' : 'bad'}">${word}</span>${o.targetHit ? ' <span class="cm-pill bullish" title="Price target reached">Target hit</span>' : ''}`;
  }
  function rowHTML(r) {
    const o = r.outcome || {};
    const anon = r.by && r.by.anonymous ? ' <span class="cm-pill firm" title="Only you can see this is yours">Anonymous</span>' : '';
    const note = r.note ? `<div class="cm-hint" style="margin-top:3px" title="${esc(r.note)}">${esc(r.note.length > 140 ? r.note.slice(0, 140) + '…' : r.note)}</div>` : '';
    const th = r.thesisId ? `<div style="margin-top:3px"><a class="cm-th-read" href="thesis.html?id=${encodeURIComponent(r.thesisId)}">Read analysis</a></div>` : '';
    return `<tr><td><a class="sym" href="${stockUrl(r.symbol)}">${esc(r.symbol)}</a>${anon}${note}${th}</td>
      <td>${pill(r.rating)}<div class="cm-hint">${horizon(r.horizonDays)}</div></td>
      <td title="${esc(new Date(r.createdAt).toLocaleString())}">${date(r.createdAt)}</td>
      <td>${money(r.priceAt)}</td><td>${r.priceTarget ? money(r.priceTarget) : '<span class="cm-muted">–</span>'}</td>
      <td class="${tone(o.return)}">${pct(o.return)}</td><td class="${tone(o.excess)}">${pct(o.excess)}</td><td>${result(r)}</td></tr>`;
  }
  async function loadRatings() {
    const qs = new URLSearchParams({ user: user.handle, limit: 15 });
    if (lastId) qs.set('before', lastId);
    let d;
    try { d = await api('/api/ratings?' + qs, { auth: signedIn() }); }
    catch (x) { $('pf-rt-empty').hidden = false; $('pf-rt-empty').innerHTML = `<b>Couldn't load ratings</b>${esc(errMsg(x))}`; return; }
    const tb = $('pf-rt').querySelector('tbody');
    tb.insertAdjacentHTML('beforeend', d.ratings.map(rowHTML).join(''));
    if (d.ratings.length) lastId = d.ratings[d.ratings.length - 1].id;
    $('pf-rt').hidden = !tb.children.length;
    $('pf-rt-more').hidden = d.ratings.length < 15;
    if (!tb.children.length) {
      $('pf-rt-empty').hidden = false;
      $('pf-rt-empty').innerHTML = user.isMe
        ? '<b>No ratings yet</b>Open any stock and rate it Buy, Hold or Sell. Your calls are scored against the S&amp;P 500.'
        : '<b>No public ratings yet</b>';
    }
    if (d.anonymousCount) {
      $('pf-anon').hidden = false;
      $('pf-anon').textContent = `${d.anonymousCount} anonymous rating${d.anonymousCount === 1 ? ' is' : 's are'} not shown. They still count toward this member's score.`;
    }
  }

  // ── Analysis articles ─────────────────────────────────────────────────────
  let nextArticle = null;
  function articleHTML(t) {
    const o = t.outcome;
    const tracked = o && o.return != null && o.endDay && o.endDay > String(t.createdAt).slice(0, 10);
    const perf = tracked
      ? `<span>Since published <b class="${tone(o.return)}">${pct(o.return)}</b></span>${o.excess != null ? `<span>vs S&amp;P 500 <b class="${tone(o.excess)}">${pct(o.excess)}</b></span>` : ''}`
      : '<span>Tracking starts at the next close</span>';
    return `<a class="pf-art" href="thesis.html?id=${encodeURIComponent(t.id)}">
      <div class="pf-art-top"><span class="pf-sym">${esc(t.symbol)}</span>${pill(t.rating)}${t.priceTarget ? `<span class="pf-art-pt">PT ${money(t.priceTarget)}</span>` : ''}
        ${t.by && t.by.anonymous ? '<span class="cm-pill firm" title="Only you can see this is yours">Anonymous</span>' : ''}</div>
      <h3 class="pf-art-t">${esc(t.title || ('$' + t.symbol + ': ' + (t.rating || '').toUpperCase()))}</h3>
      ${t.excerpt ? `<p class="pf-art-x">${esc(t.excerpt)}</p>` : ''}
      <div class="pf-art-ft"><span>${date(t.createdAt)}</span>${t.minutes ? `<span>${t.minutes} min read</span>` : ''}${perf}${t.updates ? `<span>${t.updates} update${t.updates === 1 ? '' : 's'}</span>` : ''}</div>
    </a>`;
  }
  async function loadArticles() {
    const box = $('pf-articles'), more = $('pf-an-more');
    const qs = new URLSearchParams({ handle: user.handle, limit: 6 });
    if (nextArticle) qs.set('before', nextArticle);
    let d;
    try { d = await api('/api/theses?' + qs, { auth: signedIn() }); }
    catch (x) { box.innerHTML = `<div class="cm-empty"><b>Couldn't load analysis</b>${esc(errMsg(x))}</div>`; return; }
    const items = d.theses || [];
    if (!nextArticle) box.innerHTML = '';
    if (!items.length && !box.children.length) {
      box.innerHTML = `<div class="pf-empty">${user.isMe
        ? '<b>Publish your first analysis</b><span>Make the case for a stock, attach your rating, and it goes on your record.</span><a class="cm-btn ink sm" href="thesis.html">Write analysis</a>'
        : '<b>No analysis yet</b><span>Articles this member publishes show up here.</span>'}</div>`;
    } else {
      if (!box.querySelector('.pf-arts')) box.insertAdjacentHTML('beforeend', '<div class="pf-arts"></div>');
      box.querySelector('.pf-arts').insertAdjacentHTML('beforeend', items.map(articleHTML).join(''));
    }
    nextArticle = d.next;
    more.hidden = !d.next;
    if (user.isMe && items.length) $('pf-an-act').innerHTML = `<a class="cm-btn sm" href="thesis.html">${SVG.plus}Write analysis</a>`;
  }

  // ── Lists ─────────────────────────────────────────────────────────────────
  // Your own lists come from this browser (freshest); anyone else's from their profile (public only).
  const SHOW = 6;
  function listsData() {
    if (user.isMe && window.KL) {
      return KL.all().map(l => ({ id: l.id, name: l.name, public: l.public, count: l.items.length, symbols: l.items.map(i => i.ticker), updatedAt: l.updatedAt }))
        .sort((x, y) => String(y.updatedAt).localeCompare(String(x.updatedAt)));
    }
    return user.lists || [];
  }
  let quotes = {};
  async function renderLists() {
    const box = $('pf-lists'), lists = listsData();
    $('lists').hidden = !user.isMe && !lists.length;   // someone else's profile: no section without public lists
    $('pf-ls-act').innerHTML = user.isMe ? `<a class="cm-btn sm" href="portfolio.html#lists">Manage lists</a>` : '';
    if (!lists.length) {
      box.innerHTML = `<div class="pf-empty">${user.isMe
        ? '<b>No lists yet</b><span>Save stocks you\'re researching from any stock page. Make a list public to show it here.</span><a class="cm-btn sm" href="screener.html">Find stocks</a>'
        : '<b>No public lists</b><span>Lists this member makes public show up here.</span>'}</div>`;
      return;
    }
    const want = [...new Set(lists.flatMap(l => l.symbols.slice(0, SHOW)))].filter(s => !quotes[s]).slice(0, 50);
    if (want.length) {
      try { Object.assign(quotes, await (await fetch('/api/quotes?symbols=' + encodeURIComponent(want.join(',')))).json()); }
      catch (e) { /* the names and changes are a nice-to-have */ }
    }
    const row = s => {
      const q = quotes[s] || {};
      return `<a class="pf-li" href="${stockUrl(s)}"><span class="pf-li-s">${esc(s)}</span><span class="pf-li-n">${esc(q.name || '')}</span>
        <span class="pf-li-p">${q.price != null ? money(q.price) : ''}</span><span class="pf-li-c ${tone(q.changePct)}">${q.changePct != null ? pct(q.changePct, true, 2) : ''}</span></a>`;
    };
    box.innerHTML = `<div class="pf-lists">${lists.map(l => `<div class="pf-list" data-id="${esc(l.id)}">
      <div class="pf-list-hd"><div style="min-width:0"><div class="pf-list-nm">${esc(l.name)}</div>
        <div class="pf-list-m">${l.count} stock${l.count === 1 ? '' : 's'}${l.updatedAt ? ' · updated ' + ago(l.updatedAt) + ' ago' : ''}</div></div>
        ${user.isMe ? `<button type="button" class="pf-vis${l.public ? ' on' : ''}" data-vis title="${l.public ? 'Shown on your profile. Click to make private.' : 'Only you can see this list. Click to show it on your profile.'}">${l.public ? 'Public' : 'Private'}</button>` : ''}</div>
      <div class="pf-li-rows">${l.symbols.slice(0, SHOW).map(row).join('') || '<p class="pf-hint" style="padding:10px 0">No stocks in this list yet.</p>'}</div>
      ${l.count > SHOW ? `<button type="button" class="pf-list-more" data-more>Show all ${l.count}</button>` : ''}
    </div>`).join('')}</div>`;
    box.querySelectorAll('[data-vis]').forEach(b => b.addEventListener('click', () => {
      const id = b.closest('.pf-list').dataset.id, l = KL.get(id);
      if (!l) return;
      KL.setPublic(id, !l.public);
      toast(l.public ? `"${l.name}" is now private` : `"${l.name}" now shows on your profile`);
      renderLists();
    }));
    box.querySelectorAll('[data-more]').forEach(b => b.addEventListener('click', async () => {
      const card = b.closest('.pf-list'), l = lists.find(x => x.id === card.dataset.id);
      const rest = l.symbols.slice(SHOW).filter(s => !quotes[s]).slice(0, 50);
      b.disabled = true;
      if (rest.length) { try { Object.assign(quotes, await (await fetch('/api/quotes?symbols=' + encodeURIComponent(rest.join(',')))).json()); } catch (e) { /* ignore */ } }
      card.querySelector('.pf-li-rows').innerHTML = l.symbols.map(row).join('');
      b.remove();
    }));
  }

  // ── Start ─────────────────────────────────────────────────────────────────
  async function start() {
    await A.config();
    if (!handle) {
      if (signedIn()) {
        const m = await A.me().catch(() => null);
        if (m) { handle = m.handle; history.replaceState(null, '', 'profile.html?u=' + encodeURIComponent(handle) + location.hash); }
      }
      if (!handle) {
        if (A.live()) message('Your profile', 'Log in to see your analyst record, your analysis and your lists.',
          `<a class="cm-btn ink" href="${KC.loginUrl()}">Log in</a><a class="cm-btn" href="signup.html">Create an account</a>`);
        else message('Using Keyn on this device', 'Profiles arrive with accounts. For now your data stays in this browser.',
          '<a class="cm-btn ink" href="community.html">See the leaderboard</a>');
        return;
      }
    }
    try { user = await api('/api/users/' + encodeURIComponent(handle), { auth: signedIn() }); }
    catch (x) {
      if (x.status === 404) message('No member with that username', `@${handle} doesn't exist or closed their account.`, '<a class="cm-btn" href="community.html">Browse the community</a>');
      else message('Couldn\'t load this profile', errMsg(x), '<button class="cm-btn" onclick="location.reload()">Try again</button>');
      return;
    }
    $('pf').hidden = false;
    renderHeader(); renderScore(); renderTrack(); loadArticles(); renderLists(); loadRatings();
    $('pf-rt-more').querySelector('button').addEventListener('click', loadRatings);
    $('pf-an-more').querySelector('button').addEventListener('click', loadArticles);
    if (user.isMe && window.KL) KL.onChange(() => renderLists());
    if (location.hash.length > 1) { const t = document.getElementById(location.hash.slice(1)); if (t) setTimeout(() => t.scrollIntoView(), 300); }
  }
  start();
})();
