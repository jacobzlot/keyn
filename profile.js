/* KEYN – profile.js: member profile (profile.html?u=handle) */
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
  function renderHeader() {
    document.title = `KEYN – ${user.displayName} (@${user.handle})`;
    $('pf-av').outerHTML = avatar(user, { link: false });
    $('pf-name').textContent = user.displayName;
    $('pf-handle').textContent = '@' + user.handle;
    $('pf-follows-you').hidden = !user.followsYou;
    $('pf-bio').hidden = !user.bio; $('pf-bio').textContent = user.bio || '';
    $('pf-followers').textContent = user.followers;
    $('pf-following').textContent = user.following;
    $('pf-ratings-n').textContent = user.ratings;
    $('pf-joined').textContent = user.joined ? 'Joined ' + new Date(user.joined).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
    const act = $('pf-act');
    if (user.isMe) {
      act.innerHTML = `<a class="cm-btn" href="settings.html#profile">Edit profile</a>
        <button class="cm-btn ghost" type="button" data-share>Share</button><button class="cm-btn ghost" type="button" data-signout>Sign out</button>`;
      act.querySelector('[data-signout]').addEventListener('click', async () => { await KEYN.auth.signOut(); location.href = '/'; });
    } else {
      act.innerHTML = `<button class="cm-btn${user.youFollow ? '' : ' ink'}" type="button" data-on="${user.youFollow ? '1' : ''}" id="pf-follow">Follow</button>
        <button class="cm-btn ghost" type="button" data-share>Share</button>
        <div class="cm-menu"><button class="cm-btn ghost" type="button" aria-label="More" id="pf-more" style="padding:0 10px">
          <svg viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg></button></div>`;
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
    document.querySelectorAll('[data-list]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); followList(a.dataset.list); }));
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
    const tile = (label, value, desc) => `<div class="cm-stat"><span class="cm-label">${label}</span><div class="cm-stat-v">${value}</div><div class="cm-stat-d">${desc}</div></div>`;
    if (!a || !a.ratings) {
      $('pf-score').innerHTML = tile('Rank', '–', 'Not ranked yet') + tile('Success rate', '–', 'No scored ratings') +
        tile('Avg vs S&amp;P 500', '–', 'Per call') + tile('Rating', stars(0), user.isMe ? 'Rate a stock to start your record' : 'No ratings yet');
      return;
    }
    const rank = a.ranked ? `#${a.rank}<small>overall</small>` : '–';
    const rankD = a.ranked ? (a.userRank ? `#${a.userRank} among KEYN members` : 'Among members and Wall Street') : `${a.scored || 0} of ${a.minRanked} scored ratings to be ranked`;
    $('pf-score').innerHTML =
      tile('Rank', rank, rankD) +
      tile('Success rate', a.successRate != null ? pct(a.successRate, false, 0) : '–', `${a.scored || 0} scored of ${a.ratings} ratings`) +
      tile('Avg vs S&amp;P 500', `<span class="${tone(a.avgExcess)}">${pct(a.avgExcess)}</span>`, `Avg return per call <b class="${tone(a.avgReturn)}">${pct(a.avgReturn)}</b>`) +
      tile('Rating', a.stars != null ? stars(a.stars) : stars(0), a.percentile != null ? `Better than ${Math.round(a.percentile)}% of analysts` : (a.targets ? `${a.targetHits} of ${a.targets} price targets hit` : 'Stars come with a ranking'));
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
    const note = r.note ? `<div class="cm-hint" style="white-space:normal;max-width:280px;margin-top:3px">${esc(r.note.length > 140 ? r.note.slice(0, 140) + '…' : r.note)}</div>` : '';
    const th = r.thesisId ? `<div style="margin-top:3px"><a class="cm-th-read" href="thesis.html?id=${encodeURIComponent(r.thesisId)}">Read thesis</a></div>` : '';
    return `<tr><td><a class="sym" href="${stockUrl(r.symbol)}">${esc(r.symbol)}</a>${anon}${note}${th}</td>
      <td>${pill(r.rating)}<div class="cm-hint">${horizon(r.horizonDays)}</div></td>
      <td title="${esc(new Date(r.createdAt).toLocaleString())}">${date(r.createdAt)}</td>
      <td>${money(r.priceAt)}</td><td>${r.priceTarget ? money(r.priceTarget) : '<span class="cm-muted">–</span>'}</td>
      <td class="${tone(o.return)}">${pct(o.return)}</td><td class="${tone(o.excess)}">${pct(o.excess)}</td><td>${result(r)}</td></tr>`;
  }
  async function loadRatings() {
    const qs = new URLSearchParams({ user: user.handle, limit: 30 });
    if (lastId) qs.set('before', lastId);
    let d;
    try { d = await api('/api/ratings?' + qs, { auth: signedIn() }); }
    catch (x) { $('pf-rt-empty').hidden = false; $('pf-rt-empty').innerHTML = `<b>Couldn't load ratings</b>${esc(errMsg(x))}`; return; }
    const tb = $('pf-rt').querySelector('tbody');
    tb.insertAdjacentHTML('beforeend', d.ratings.map(rowHTML).join(''));
    if (d.ratings.length) lastId = d.ratings[d.ratings.length - 1].id;
    $('pf-rt').hidden = !tb.children.length;
    $('pf-rt-more').hidden = d.ratings.length < 30;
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

  // ── Portfolio ─────────────────────────────────────────────────────────────
  async function renderPortfolio(pane) {
    const pf = user.portfolio;
    if (!pf || !pf.holdings.length) {
      pane.innerHTML = `<div class="cm-empty"><b>No holdings yet</b>${user.isMe ? 'Add stocks on your <a href="portfolio.html">portfolio</a> or link a brokerage in <a href="settings.html#kb-settings">Settings</a>.' : ''}</div>`;
      return;
    }
    const note = user.isMe && !pf.public ? `<div class="cm-mine" style="margin:0 0 16px">Only you can see this. <a href="settings.html#privacy" style="color:var(--accent);font-weight:600;text-decoration:none">Show it on your profile</a></div>` : '';
    pane.innerHTML = note + `<div class="cm-lb-wrap"><table class="cm-rt"><thead><tr><th>Stock</th><th style="width:40%">Weight</th><th>Today</th><th>Total return</th></tr></thead><tbody>
      ${pf.holdings.map(h => `<tr data-s="${esc(h.symbol)}"><td><a class="sym" href="${stockUrl(h.symbol)}">${esc(h.symbol)}</a></td>
        <td><div style="display:flex;align-items:center;gap:10px"><span style="flex:1;height:6px;border-radius:99px;background:#f2f4f7;overflow:hidden;min-width:60px">
          <i style="display:block;height:100%;width:${Math.min(100, h.weight)}%;background:var(--accent)"></i></span><span style="min-width:46px">${h.weight.toFixed(1)}%</span></div></td>
        <td data-day class="cm-muted">–</td><td class="${tone(h.returnPct)}">${pct(h.returnPct)}</td></tr>`).join('')}</tbody></table></div>
      ${pf.count > pf.holdings.length ? `<p class="cm-hint" style="margin-top:10px">Top ${pf.holdings.length} of ${pf.count} holdings</p>` : ''}`;
    try {
      const syms = pf.holdings.map(h => h.symbol).slice(0, 50);
      const q = await (await fetch('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')))).json();
      pane.querySelectorAll('tr[data-s]').forEach(tr => {
        const v = q[tr.dataset.s] && q[tr.dataset.s].changePct, td = tr.querySelector('[data-day]');
        if (v != null) { td.textContent = pct(v, true, 2); td.className = tone(v); }
      });
    } catch (e) { /* prices are a nice-to-have */ }
  }

  // ── Tabs ──────────────────────────────────────────────────────────────────
  function wireTabs() {
    const loaded = {};
    const show = t => {
      document.querySelectorAll('#pf-tabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
      document.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== t; });
      const pane = document.querySelector(`[data-pane="${t}"]`);
      if (!loaded[t]) {
        loaded[t] = true;
        if (t === 'posts') KC.feed(pane, { query: { user: user.handle }, composer: user.isMe ? {} : false,
          empty: user.isMe ? '<b>No posts yet</b>Share an idea with the community.' : '<b>No posts yet</b>' });
        if (t === 'portfolio') renderPortfolio(pane);
      }
      history.replaceState(null, '', location.pathname + location.search + (t === 'ratings' ? '' : '#' + t));
    };
    const pfTab = document.querySelector('[data-tab="portfolio"]');
    pfTab.hidden = !user.portfolio;
    document.querySelectorAll('#pf-tabs [data-tab]').forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
    const want = location.hash.slice(1);
    show(['posts', 'portfolio'].includes(want) && !(want === 'portfolio' && pfTab.hidden) ? want : 'ratings');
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
        if (A.live()) message('Your profile', 'Log in to see your analyst record, ratings and posts, and to follow other investors.',
          `<a class="cm-btn ink" href="${KC.loginUrl()}">Log in</a><a class="cm-btn" href="signup.html">Create an account</a>`);
        else message('Using KEYN on this device', 'Profiles arrive with accounts. For now your data stays in this browser.',
          '<a class="cm-btn ink" href="portfolio.html">Open portfolio</a>');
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
    renderHeader(); renderScore(); wireTabs(); loadRatings(); renderTrack();
    $('pf-rt-more').querySelector('button').addEventListener('click', loadRatings);
  }
  start();
})();
