/**
 * Keyn community UI – keyn-community.js (after keyn-account.js and keyn-partials.js; with css/community.css)
 *
 *   KC.feed(el, { query, composer, empty })   posts list with paging, likes, replies, edit/delete/report
 *   KC.rate(symbol, { onDone })               the permanent Buy / Hold / Sell dialog
 *   KC.stockRatings(el, symbol)               consensus card for the stock page's Ratings tab, with member analysis
 *   KC.leaderboard(el, { kind, mini })        analyst rankings
 *   KC.people(el)                             members to follow
 *   KC.follow(btn, handle)                    wires a follow button
 *   helpers: esc, money, pct, ago, avatar, stars, pill, toast, needAccount, me
 */
(function () {
  'use strict';
  const A = () => window.KEYNAccount;

  // ── Formatting ────────────────────────────────────────────────────────────
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => v == null || isNaN(v) ? '–' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (v, signed = true, dp = 1) => v == null || isNaN(v) ? '–' : (signed && v > 0 ? '+' : '') + Number(v).toFixed(dp) + '%';
  const tone = v => v == null ? '' : v > 0 ? 'cm-up' : v < 0 ? 'cm-dn' : '';
  const date = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  function ago(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 86400 * 7) return Math.floor(s / 86400) + 'd';
    const d = new Date(iso), y = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString('en-US', y ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  }
  const horizon = d => ({ 90: '3 months', 180: '6 months', 365: '12 months' }[d] || d + ' days');
  const label = r => ({ buy: 'Buy', hold: 'Hold', sell: 'Sell' }[r] || r);
  const profileUrl = h => 'profile.html?u=' + encodeURIComponent(h);
  const stockUrl = s => 'stock.html?s=' + encodeURIComponent(s);

  const COLORS = ['#7a2fe6', '#2563eb', '#4338ca', '#c2410c', '#0e7490', '#b91c1c', '#4d7c0f', '#be185d', '#475467', '#a16207'];
  function hue(s) { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; }
  function initials(name) {
    const w = String(name || '?').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/);
    return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : (w[0] || '')[1] || '')).toUpperCase();
  }
  /** by: {handle, displayName, avatarUrl, anonymous}; opts: {size, firm, link} */
  function avatar(by, opts = {}) {
    const s = opts.size ? ` style="--s:${opts.size}px"` : '';
    if (!by || by.anonymous && !by.handle) return `<span class="cm-av anon"${s} aria-hidden="true">?</span>`;
    if (opts.firm) return `<span class="cm-av firm"${s} aria-hidden="true">${esc(initials(by.displayName))}</span>`;
    const inner = by.avatarUrl && /^https:\/\//.test(by.avatarUrl)
      ? `<img src="${esc(by.avatarUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : esc(initials(by.displayName || by.handle));
    const tag = opts.link !== false && by.handle ? 'a' : 'span';
    const href = tag === 'a' ? ` href="${profileUrl(by.handle)}" tabindex="-1"` : '';
    return `<${tag} class="cm-av"${href} style="background:${hue(by.handle)};${opts.size ? '--s:' + opts.size + 'px' : ''}" aria-hidden="true">${inner}</${tag}>`;
  }
  const STAR = '<path d="M7 1.2l1.76 3.57 3.94.57-2.85 2.78.67 3.92L7 10.2l-3.52 1.84.67-3.92L1.3 5.34l3.94-.57z"/>';
  function stars(n, title) {
    if (n == null) return '';
    let h = '';
    for (let i = 1; i <= 5; i++) {
      const f = n >= i ? 1 : n >= i - 0.5 ? 0.5 : 0, id = 'st' + Math.random().toString(36).slice(2, 8);
      h += f === 0.5
        ? `<svg viewBox="0 0 14 14"><defs><linearGradient id="${id}"><stop offset="50%" stop-color="#f5a524"/><stop offset="50%" stop-color="#e4e7ec"/></linearGradient></defs><g fill="url(#${id})">${STAR}</g></svg>`
        : `<svg viewBox="0 0 14 14"><g fill="${f ? '#f5a524' : '#e4e7ec'}">${STAR}</g></svg>`;
    }
    return `<span class="cm-stars" role="img" aria-label="${esc(title || n + ' of 5 stars')}">${h}</span>`;
  }
  const pill = r => `<span class="cm-pill ${esc(r)}">${esc(label(r))}</span>`;

  /** Escaped post text with $TICKER, @handle and https links made clickable. */
  function linkify(text) {
    return esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])|\$([A-Za-z][A-Za-z0-9.\-]{0,9})\b|(^|[^\w])@([a-z][a-z0-9_]{2,19})\b/gi, (m, url, sym, pre, h) => {
      if (url) return `<a class="ext" href="${url}" target="_blank" rel="nofollow ugc noopener noreferrer">${url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}${url.length > 56 ? '…' : ''}</a>`;
      if (sym) return `<a href="${stockUrl(sym.toUpperCase())}">$${esc(sym.toUpperCase())}</a>`;
      return `${pre}<a href="${profileUrl(h.toLowerCase())}">@${h}</a>`;
    });
  }

  /** Article body (light markdown) → HTML. Everything is escaped first; only these come back:
   *  ## / ### headings, paragraphs, - and 1. lists, > quotes, **bold**, *italic*, [text](https://…),
   *  bare https links and $TICKER. */
  function md(src) {
    const inline = t => {
      const keep = [];
      const hold = h => '\u0000' + (keep.push(h) - 1) + '\u0000';
      let s = esc(t).replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g,
        (m, txt, url) => hold(`<a class="ext" href="${url}" target="_blank" rel="nofollow ugc noopener noreferrer">${txt}</a>`));
      s = s.replace(/(https?:\/\/[^\s<\u0000]+[^\s<.,;:!?)\]'"\u0000])/g,
        url => hold(`<a class="ext" href="${url}" target="_blank" rel="nofollow ugc noopener noreferrer">${url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}${url.length > 56 ? '…' : ''}</a>`));
      s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
           .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
           .replace(/(^|[^\w&])\$([A-Za-z][A-Za-z0-9.\-]{0,9})\b/g, (m, pre, sym) => `${pre}<a href="${stockUrl(sym.toUpperCase())}">$${sym.toUpperCase()}</a>`);
      return s.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]);
    };
    const out = [], lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    let para = [], list = null, quote = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
    const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; } };
    const flush = () => { flushPara(); flushList(); flushQuote(); };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      let m;
      if (!line.trim()) { flush(); continue; }
      if ((m = line.match(/^\s{0,3}(#{2,3})\s+(.+)$/))) { flush(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
      if ((m = line.match(/^\s{0,3}#\s+(.+)$/))) { flush(); out.push(`<h2>${inline(m[1])}</h2>`); continue; }
      if ((m = line.match(/^\s{0,3}>\s?(.*)$/))) { flushPara(); flushList(); quote.push(m[1]); continue; }
      if ((m = line.match(/^\s{0,3}[-*•]\s+(.+)$/)) || (m = line.match(/^\s{0,3}(\d{1,3})[.)]\s+(.+)$/))) {
        const tag = m.length === 3 ? 'ol' : 'ul', item = m[m.length - 1];
        flushPara(); flushQuote();
        if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
        list.items.push(item); continue;
      }
      if (/^\s{0,3}(-{3,}|\*{3,})$/.test(line)) { flush(); out.push('<hr>'); continue; }
      flushList(); flushQuote(); para.push(line.trim());
    }
    flush();
    return out.join('');
  }

  // ── Toast, modal, account gate ───────────────────────────────────────────
  let toastT = null;
  function toast(msg) {
    let el = document.querySelector('.cm-toast');
    if (!el) { el = document.createElement('div'); el.className = 'cm-toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3200);
  }
  function modal(html, { onClose } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'cm cm-modal';
    wrap.innerHTML = `<div class="cm-dialog" role="dialog" aria-modal="true">${html}</div>`;
    const prev = document.activeElement;
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); onClose && onClose(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
    wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    const f = wrap.querySelector('[autofocus], input, textarea, button:not(.cm-x)');
    if (f) f.focus();
    return { el: wrap, close };
  }
  const X = '<button type="button" class="cm-x" data-close aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>';

  const loginUrl = () => 'login.html?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
  const signedIn = () => !!(A() && A().hasSession());
  /** True (and shows a prompt) when the visitor needs an account for this. */
  function needAccount(what) {
    if (signedIn()) return false;
    const live = A() && A().live();
    const m = modal(`<div class="cm-dialog-hd"><div><div class="cm-h3">${esc(what || 'Join the conversation')}</div>
      <p class="cm-sub" style="margin-top:6px;font-size:14.5px;line-height:1.5">${live
        ? 'Create a free Keyn account to post, rate stocks and follow other investors.'
        : 'Accounts open soon. Posting, ratings and following arrive with them.'}</p></div>${X}</div>
      ${live ? `<div style="display:flex;gap:8px;justify-content:flex-end"><a class="cm-btn" href="${loginUrl()}">Log in</a>
      <a class="cm-btn ink" href="signup.html?next=${encodeURIComponent(location.pathname + location.search)}">Sign up</a></div>` : ''}`);
    void m;
    return true;
  }
  let meP = null;
  const me = force => { if (!signedIn()) return Promise.resolve(null); if (!meP || force) meP = A().me(force).catch(() => null); return meP; };
  const api = (path, opts) => A().api(path, opts);
  const errMsg = e => (e && e.message) || 'Something went wrong. Try again.';

  // ── Posts ─────────────────────────────────────────────────────────────────
  const I = {
    heart: '<svg viewBox="0 0 16 16"><path d="M8 13.6S2 10.1 2 5.9A3.1 3.1 0 0 1 8 4.4a3.1 3.1 0 0 1 6 1.5c0 4.2-6 7.7-6 7.7z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    reply: '<svg viewBox="0 0 16 16"><path d="M2.5 7.6c0-2.8 2.4-4.6 5.5-4.6s5.5 1.8 5.5 4.6-2.4 4.6-5.5 4.6c-.7 0-1.3-.1-1.9-.2L3 13.2l.8-2.5c-.8-.8-1.3-1.9-1.3-3.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    more: '<svg viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg>',
    warn: '<svg viewBox="0 0 18 18"><path d="M9 2.2l7.2 12.6H1.8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 7v3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="9" cy="12.9" r=".9" fill="currentColor"/></svg>',
  };

  function postHTML(p, opts = {}) {
    if (p.removed) {
      return `<article class="cm-post removed" data-id="${p.id}"><span class="cm-av anon" aria-hidden="true"></span><div>
        <div class="cm-post-body">This post was removed.</div>${opts.thread === false ? '' : threadSlot(p)}</div></article>`;
    }
    const by = p.by || {};
    const r = p.rating;
    const rated = r ? `<div class="cm-rated">${pill(r.rating)} <span>on <a class="cm-chip" href="${stockUrl(r.symbol)}">$${esc(r.symbol)}</a></span>
        <span>at <b>${money(r.priceAt)}</b></span>${r.priceTarget ? `<span>target <b>${money(r.priceTarget)}</b></span>` : ''}
        <span>${horizon(r.horizonDays)}</span>${r.thesisId ? `<a class="cm-th-read" href="thesis.html?id=${encodeURIComponent(r.thesisId)}">Read analysis</a>` : ''}</div>` : '';
    const sent = p.sentiment ? `<span class="cm-pill ${p.sentiment}">${p.sentiment === 'bullish' ? 'Bullish' : 'Bearish'}</span>` : '';
    const sym = p.symbol && opts.showSymbol !== false && !r ? `<span class="dot">·</span><a class="cm-chip" href="${stockUrl(p.symbol)}">$${esc(p.symbol)}</a>` : '';
    const body = p.body ? `<div class="cm-post-body">${linkify(p.body)}</div>` : '';
    return `<article class="cm-post" data-id="${p.id}" data-handle="${esc(by.handle)}">
      ${avatar(by)}
      <div style="min-width:0">
        <div class="cm-post-hd"><a class="nm" href="${profileUrl(by.handle)}">${esc(by.displayName)}</a>
          ${by.stars != null ? stars(by.stars, `${by.stars} star analyst`) : ''}
          <a class="hd" href="${profileUrl(by.handle)}">@${esc(by.handle)}</a><span class="dot">·</span>
          <time datetime="${esc(p.createdAt)}" title="${esc(new Date(p.createdAt).toLocaleString())}">${ago(p.createdAt)}</time>
          ${p.edited ? '<span class="cm-muted">· edited</span>' : ''}${sym}${sent ? '&nbsp;' + sent : ''}</div>
        ${rated}${body}
        <div class="cm-post-ft">
          <button type="button" class="cm-act${p.liked ? ' on' : ''}" data-act="like" aria-pressed="${p.liked}" aria-label="Like">${I.heart}<span>${p.likes || ''}</span></button>
          ${opts.reply === false ? '' : `<button type="button" class="cm-act" data-act="reply" aria-label="Reply">${I.reply}<span>${p.replies || ''}</span></button>`}
          <div class="cm-menu"><button type="button" class="cm-act" data-act="menu" aria-label="More" aria-haspopup="true">${I.more}</button></div>
        </div>
        ${opts.thread === false ? '' : threadSlot(p)}
      </div></article>`;
  }
  const threadSlot = p => `<div class="cm-thread" data-thread="${p.id}" hidden></div>`;

  function composerHTML(opts = {}) {
    return `<form class="cm-compose" data-compose>
      <span class="cm-av anon" data-me-av aria-hidden="true"></span>
      <div><textarea class="cm-textarea" name="body" maxlength="2000" rows="2" placeholder="${esc(opts.placeholder || 'Share an idea. Use $TICKER to tag a stock.')}" aria-label="Write a post"></textarea>
        <div class="cm-compose-ft" hidden>
          ${opts.sentiment ? `<button type="button" class="cm-toggle" data-v="bullish" aria-pressed="false">Bullish</button>
          <button type="button" class="cm-toggle" data-v="bearish" aria-pressed="false">Bearish</button>` : ''}
          <span class="cm-err" data-err></span>
          <span class="cm-count" data-count>0 / 2000</span>
          ${opts.cancel ? '<button type="button" class="cm-btn sm ghost" data-cancel>Cancel</button>' : ''}
          <button type="submit" class="cm-btn sm ink">${esc(opts.submit || 'Post')}</button>
        </div></div></form>`;
  }

  /** Wire a composer form. onPost(post) runs after a successful post. */
  function wireComposer(form, { symbol, parentId, onPost, onCancel } = {}) {
    const ta = form.querySelector('textarea'), ft = form.querySelector('.cm-compose-ft');
    const count = form.querySelector('[data-count]'), err = form.querySelector('[data-err]');
    let sentiment = null;
    me().then(m => { if (m) form.querySelector('[data-me-av]').outerHTML = avatar(m, { link: false }); });
    ta.addEventListener('focus', () => { if (needAccount()) { ta.blur(); return; } ft.hidden = false; });
    ta.addEventListener('input', () => {
      count.textContent = ta.value.length + ' / 2000';
      count.classList.toggle('over', ta.value.length > 2000);
      ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 320) + 'px';
    });
    form.querySelectorAll('.cm-toggle').forEach(b => b.addEventListener('click', () => {
      sentiment = sentiment === b.dataset.v ? null : b.dataset.v;
      form.querySelectorAll('.cm-toggle').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === sentiment)));
    }));
    const c = form.querySelector('[data-cancel]');
    if (c) c.addEventListener('click', () => onCancel && onCancel());
    form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const body = ta.value.trim();
      if (!body || needAccount()) return;
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true; err.textContent = '';
      try {
        const p = await api('/api/posts', { method: 'POST', body: { body, symbol, parentId, sentiment } });
        ta.value = ''; ta.dispatchEvent(new Event('input'));
        sentiment = null; form.querySelectorAll('.cm-toggle').forEach(x => x.setAttribute('aria-pressed', 'false'));
        onPost && onPost(p);
      } catch (x) { err.textContent = errMsg(x); }
      btn.disabled = false;
    });
    return { focus: () => ta.focus() };
  }

  function closeMenus(except) {
    document.querySelectorAll('.cm-menu-list').forEach(m => { if (m !== except) m.remove(); });
  }
  document.addEventListener('click', e => { if (!e.target.closest('.cm-menu')) closeMenus(); });

  /** Post actions inside `root` (delegated). find(id) returns the post object, update(post) re-renders it. */
  function wirePosts(root, { find, update, remove }) {
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]');
      if (!b || !root.contains(b)) return;
      const art = b.closest('.cm-post'), id = +art.dataset.id, p = find(id);
      if (!p) return;
      const act = b.dataset.act;
      if (act === 'like') {
        if (needAccount('Log in to like posts')) return;
        const on = !p.liked;
        p.liked = on; p.likes = Math.max(0, (p.likes || 0) + (on ? 1 : -1)); update(p);
        try { const r = await api(`/api/posts/${id}/like`, { method: on ? 'POST' : 'DELETE' }); p.likes = r.likes; p.liked = r.liked; update(p); }
        catch (x) { p.liked = !on; p.likes += on ? -1 : 1; update(p); toast(errMsg(x)); }
      } else if (act === 'reply') {
        openThread(art, p, { find, update });
      } else if (act === 'menu') {
        e.stopPropagation();
        const host = b.parentElement, open = host.querySelector('.cm-menu-list');
        closeMenus(); if (open) return;
        const items = [['copy', 'Copy link']];
        if (p.canEdit) items.push(['edit', 'Edit']);
        if (p.mine) items.push(['delete', 'Delete', 'danger']);
        else if (signedIn()) items.push(['report', 'Report']);
        const m = document.createElement('div');
        m.className = 'cm-menu-list'; m.setAttribute('role', 'menu');
        m.innerHTML = items.map(([k, t, c]) => `<button type="button" role="menuitem" data-menu="${k}"${c ? ` class="${c}"` : ''}>${t}</button>`).join('');
        host.appendChild(m);
        m.addEventListener('click', ev => { const k = ev.target.closest('[data-menu]'); if (k) { closeMenus(); menuAction(k.dataset.menu, p, art, { update, remove }); } });
      }
    });
  }

  async function menuAction(k, p, art, { update, remove }) {
    if (k === 'copy') {
      const url = location.origin + '/community.html?post=' + p.id;
      try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (e) { prompt('Copy this link', url); }
    } else if (k === 'delete') {
      if (!confirm(p.rating ? 'Delete this post? Your rating stays on your record, since ratings are permanent.' : 'Delete this post?')) return;
      try { await api('/api/posts/' + p.id, { method: 'DELETE' }); remove(p); toast('Post deleted'); } catch (x) { toast(errMsg(x)); }
    } else if (k === 'report') {
      const m = modal(`<div class="cm-dialog-hd"><div class="cm-h3">Report this post</div>${X}</div>
        <form class="cm-form"><div class="cm-field"><label for="cm-rr">What's wrong with it?</label>
        <select id="cm-rr" class="cm-select"><option>Spam or promotion</option><option>Harassment or hate</option>
        <option>Pump and dump or market manipulation</option><option>Misleading or false information</option><option>Something else</option></select></div>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="cm-btn" data-close>Cancel</button>
        <button class="cm-btn ink">Report</button></div></form>`);
      m.el.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault();
        try { await api(`/api/posts/${p.id}/report`, { method: 'POST', body: { reason: m.el.querySelector('select').value } }); m.close(); toast('Thanks. We will take a look.'); }
        catch (x) { toast(errMsg(x)); }
      });
    } else if (k === 'edit') {
      const bodyEl = art.querySelector(':scope > div > .cm-post-body');
      const holder = document.createElement('div');
      holder.innerHTML = composerHTML({ submit: 'Save', cancel: true });
      const form = holder.firstElementChild;
      form.style.gridTemplateColumns = 'minmax(0,1fr)'; form.querySelector('[data-me-av]').remove();
      const ta = form.querySelector('textarea'); ta.value = p.body;
      form.querySelector('.cm-compose-ft').hidden = false;
      (bodyEl || art.querySelector('.cm-post-ft')).before(form);
      if (bodyEl) bodyEl.hidden = true;
      ta.focus(); ta.dispatchEvent(new Event('input'));
      const done = () => { form.remove(); if (bodyEl) bodyEl.hidden = false; };
      form.querySelector('[data-cancel]').addEventListener('click', done);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        try { const np = await api('/api/posts/' + p.id, { method: 'PATCH', body: { body: ta.value.trim() } }); Object.assign(p, np); update(p); }
        catch (x) { form.querySelector('[data-err]').textContent = errMsg(x); }
      });
    }
  }

  async function openThread(art, p, { find, update }) {
    const slot = art.querySelector(`[data-thread="${p.id}"]`);
    if (!slot) return;
    if (!slot.hidden) { slot.hidden = true; return; }
    slot.hidden = false;
    slot.innerHTML = '<span class="cm-skel" style="width:40%;margin:12px 0"></span>';
    let data;
    try { data = await api('/api/posts/' + p.id, { auth: signedIn() }); }
    catch (x) { slot.innerHTML = `<p class="cm-err" style="padding:10px 0">${esc(errMsg(x))}</p>`; return; }
    const replies = data.replies || [];
    const byId = new Map(replies.map(r => [r.id, r]));
    const render = () => {
      slot.innerHTML = replies.map(r => postHTML(r, { reply: false, thread: false, showSymbol: false })).join('') +
        composerHTML({ placeholder: 'Write a reply', submit: 'Reply' });
      wireComposer(slot.querySelector('[data-compose]'), {
        parentId: p.id, onPost: r => { replies.push(r); byId.set(r.id, r); p.replies = (p.replies || 0) + 1; update(p, true); render(); },
      });
    };
    if (!slot.dataset.wired) {
      slot.dataset.wired = '1';
      wirePosts(slot, {
        find: id => byId.get(id),
        update: r => { const el = slot.querySelector(`.cm-post[data-id="${r.id}"]`); if (el) el.outerHTML = postHTML(r, { reply: false, thread: false, showSymbol: false }); },
        remove: r => { const i = replies.indexOf(r); if (i >= 0) replies.splice(i, 1); p.replies = Math.max(0, (p.replies || 1) - 1); update(p, true); render(); },
      });
      slot.addEventListener('click', e => e.stopPropagation());
    }
    render();
  }

  /**
   * A feed of posts. query: {symbol} | {user} | {feed:'following'} | {} (everything) | {post:id}.
   * composer: {symbol, sentiment, placeholder} or false. empty: HTML when there are no posts.
   */
  function feed(el, { query = {}, composer = false, empty } = {}) {
    el.classList.add('cm');
    el.innerHTML = (composer ? composerHTML(composer) : '') + '<div class="cm-feed" data-list></div><div class="cm-more" data-more hidden><button class="cm-btn sm" type="button">Load more</button></div>';
    const list = el.querySelector('[data-list]'), more = el.querySelector('[data-more]');
    const posts = new Map();
    let next = null, loading = false;
    const update = (p, keepThread) => {
      const a = list.querySelector(`:scope > .cm-post[data-id="${p.id}"]`);
      if (!a) return;
      if (keepThread) {
        const n = a.querySelector(':scope > div > .cm-post-ft [data-act="reply"] span');
        if (n) n.textContent = p.replies || '';
        return;
      }
      const t = a.querySelector(`[data-thread="${p.id}"]`), open = t && !t.hidden;
      const tmp = document.createElement('div'); tmp.innerHTML = postHTML(p, { showSymbol: !query.symbol });
      const fresh = tmp.firstElementChild;
      if (t) fresh.querySelector(`[data-thread="${p.id}"]`).replaceWith(t);
      a.replaceWith(fresh);
      void open;
    };
    const remove = p => { const a = list.querySelector(`:scope > .cm-post[data-id="${p.id}"]`); if (a) a.remove(); posts.delete(p.id); if (!posts.size) showEmpty(); };
    const showEmpty = () => { list.innerHTML = `<div class="cm-empty">${empty || '<b>No posts yet</b>Be the first to share an idea.'}</div>`; };
    wirePosts(list, { find: id => posts.get(id), update, remove });

    async function load() {
      if (loading) return;
      loading = true;
      if (!posts.size) list.innerHTML = skeleton(3);
      try {
        let items, nx = null;
        if (query.post) {
          const d = await api('/api/posts/' + query.post, { auth: signedIn() });
          items = [d.post];
        } else {
          const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== ''));
          if (next) qs.set('before', next);
          const d = await api('/api/posts?' + qs, { auth: signedIn() });
          items = d.posts; nx = d.next;
        }
        list.querySelectorAll('[data-skel], .cm-empty').forEach(x => x.remove());
        const fresh = items.filter(p => !posts.has(p.id));      // a post made while loading is already shown
        fresh.forEach(p => posts.set(p.id, p));
        list.insertAdjacentHTML('beforeend', fresh.map(p => postHTML(p, { showSymbol: !query.symbol })).join(''));
        next = nx;
        more.hidden = !next;
        if (!posts.size) showEmpty();
        if (query.post && items[0]) { const a = list.querySelector('.cm-post'); if (a) openThread(a, items[0], { find: id => posts.get(id), update }); }
      } catch (x) {
        list.querySelectorAll('[data-skel]').forEach(x => x.remove());
        if (!posts.size) list.innerHTML = `<div class="cm-empty"><b>Couldn't load posts</b>${esc(errMsg(x))}</div>`;
        else toast(errMsg(x));
      }
      loading = false;
    }
    more.querySelector('button').addEventListener('click', load);
    if (composer) {
      wireComposer(el.querySelector('[data-compose]'), {
        symbol: composer.symbol,
        onPost: p => {
          list.querySelectorAll('.cm-empty').forEach(x => x.remove());
          posts.set(p.id, p);
          list.insertAdjacentHTML('afterbegin', postHTML(p, { showSymbol: !query.symbol }));
        },
      });
    }
    load();
    return { reload: () => { posts.clear(); next = null; load(); } };
  }
  const skeleton = n => Array.from({ length: n }, () => `<div class="cm-post" data-skel aria-hidden="true"><span class="cm-av anon" style="border:0"></span><div style="display:grid;gap:8px;padding-top:4px">
    <span class="cm-skel" style="width:32%"></span><span class="cm-skel" style="width:92%"></span><span class="cm-skel" style="width:64%"></span></div></div>`).join('');

  // ── Rating dialog ─────────────────────────────────────────────────────────
  async function quote(symbol) {
    const r = await fetch('/api/quotes?symbols=' + encodeURIComponent(symbol));
    const d = await r.json();
    return d && d[symbol] && d[symbol].price ? d[symbol] : null;
  }

  /** The permanent rating dialog. Resolves with the new rating, or null if closed. */
  function rate(symbol, { onDone, preset } = {}) {
    if (needAccount('Log in to rate ' + symbol)) return Promise.resolve(null);
    symbol = String(symbol).toUpperCase();
    return new Promise(resolve => {
      let done = null;
      const m = modal(`<div class="cm-dialog-hd"><div><div class="cm-label">Rate</div><div class="cm-h2" style="margin-top:4px">$${esc(symbol)}</div>
          <div class="cm-sub" style="margin-top:6px;font-size:14px" data-px>Loading price…</div></div>${X}</div>
        <form class="cm-form" novalidate>
          <div class="cm-field"><span class="cm-label" style="text-transform:none;letter-spacing:0;font-size:13px;color:#344054">Your call</span>
            <div class="cm-seg rate" role="group" aria-label="Your call">
              <button type="button" data-v="buy" aria-pressed="false">Buy</button><button type="button" data-v="hold" aria-pressed="false">Hold</button><button type="button" data-v="sell" aria-pressed="false">Sell</button></div></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="cm-field"><label for="cm-tg">Price target <span class="cm-muted" style="font-weight:500">(optional)</span></label>
              <input id="cm-tg" class="cm-input" inputmode="decimal" placeholder="$0.00" autocomplete="off"><span class="cm-hint" data-up></span></div>
            <div class="cm-field"><label for="cm-hz">Time frame</label>
              <select id="cm-hz" class="cm-select"><option value="90">3 months</option><option value="180">6 months</option><option value="365" selected>12 months</option></select></div>
          </div>
          <div class="cm-field"><label for="cm-nt">Why? <span class="cm-muted" style="font-weight:500">(optional, public)</span></label>
            <textarea id="cm-nt" class="cm-textarea" maxlength="1000" rows="3" placeholder="Your thesis in a few lines, and what would prove you wrong."></textarea></div>
          <label class="cm-check"><input type="checkbox" data-anon> <span>Post anonymously<br><span class="cm-hint">Your name is hidden. The rating still counts toward your score and still can't be changed.</span></span></label>
          <div class="cm-warn">${I.warn}<div><b>Ratings are permanent.</b> Once posted, this rating can't be edited or deleted. It's scored against the S&amp;P 500 from today's price.</div></div>
          <label class="cm-check"><input type="checkbox" data-ok> <span>I understand this rating is permanent</span></label>
          <p class="cm-err" data-err aria-live="polite"></p>
          <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="cm-btn" data-close>Cancel</button>
            <button class="cm-btn ink" data-go disabled>Post rating</button></div>
        </form>`, { onClose: () => resolve(done) });
      const el = m.el, form = el.querySelector('form'), err = el.querySelector('[data-err]');
      const go = el.querySelector('[data-go]'), ok = el.querySelector('[data-ok]'), tg = el.querySelector('#cm-tg');
      let call = null, price = null;
      const setCall = v => { call = v; el.querySelectorAll('.cm-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); check(); };
      el.querySelectorAll('.cm-seg button').forEach(b => b.addEventListener('click', () => setCall(b.dataset.v)));
      const target = () => { const v = parseFloat(String(tg.value).replace(/[$,\s]/g, '')); return isNaN(v) ? null : v; };
      function check() {
        const t = target(), up = el.querySelector('[data-up]');
        up.textContent = t && price ? pct((t / price - 1) * 100) + ' from today' : '';
        up.className = 'cm-hint ' + (t && price ? tone(t - price) : '');
        go.disabled = !(call && ok.checked && price);
      }
      tg.addEventListener('input', check); ok.addEventListener('change', check);
      if (preset) { if (preset.rating) setCall(preset.rating); if (preset.priceTarget) tg.value = preset.priceTarget; }
      me().then(u => { if (u) el.querySelector('[data-anon]').checked = !!(u.settings && u.settings.ratingsAnonymous); });
      quote(symbol).then(q => {
        const px = el.querySelector('[data-px]');
        if (!q) { px.textContent = 'No live price right now. Try again in a minute.'; return; }
        price = q.price;
        px.innerHTML = `Today <b style="color:var(--text)">${money(price)}</b> <span class="${tone(q.changePct)}">${pct(q.changePct, true, 2)}</span>`;
        check();
      }).catch(() => { el.querySelector('[data-px]').textContent = 'No live price right now.'; });
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (go.disabled) return;
        const t = target();
        if (tg.value.trim() && t == null) { err.textContent = 'Price target must be a number.'; return; }
        if (t != null && call === 'buy' && t <= price) { err.textContent = 'A Buy needs a target above today\'s price, or leave it blank.'; return; }
        if (t != null && call === 'sell' && t >= price) { err.textContent = 'A Sell needs a target below today\'s price, or leave it blank.'; return; }
        go.disabled = true; err.textContent = '';
        try {
          done = await api('/api/ratings', { method: 'POST', body: {
            symbol, rating: call, priceTarget: t, horizonDays: +el.querySelector('#cm-hz').value,
            note: el.querySelector('#cm-nt').value.trim(), anonymous: el.querySelector('[data-anon]').checked, confirm: true } });
          m.close();
          toast(`${label(call)} rating on ${symbol} posted`);
          onDone && onDone(done);
        } catch (x) { err.textContent = errMsg(x); go.disabled = false; }
      });
    });
  }

  // ── Stock page: community ratings card ────────────────────────────────────
  function callRow(r) {
    const by = r.by || {};
    const nm = by.handle ? `<a class="cm-call-nm" href="${profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<span class="cm-call-nm">${esc(by.displayName)}</span>`;
    const meta = [by.stars != null ? stars(by.stars) : '', by.successRate != null ? `${pct(by.successRate, false, 0)} success` : '', ago(r.createdAt) + ' ago'].filter(Boolean).join(' <span class="cm-muted">·</span> ');
    return `<div class="cm-call">${avatar(by, { size: 32 })}<div style="min-width:0">${nm}<div class="cm-call-meta">${meta}</div></div>
      <div class="cm-call-r">${pill(r.rating)}<span class="cm-muted">${r.priceTarget ? 'PT ' + money(r.priceTarget) : 'No target'}</span></div></div>`;
  }

  /** A published analysis article in a list: title, author, call, target and the start of it. */
  function thesisRow(t) {
    const by = t.by || {};
    const nm = by.handle ? `<a class="cm-call-nm" href="${profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<span class="cm-call-nm">${esc(by.displayName)}</span>`;
    const meta = [ago(t.createdAt) + ' ago', t.minutes ? t.minutes + ' min read' : '', t.updates ? `${t.updates} update${t.updates === 1 ? '' : 's'}` : ''].filter(Boolean).join(' <span class="cm-muted">·</span> ');
    const url = 'thesis.html?id=' + encodeURIComponent(t.id);
    return `<div class="cm-call cm-th-row">${avatar(by, { size: 32 })}<div style="min-width:0">
      ${t.title ? `<a class="cm-th-t" href="${url}">${esc(t.title)}</a>` : ''}<div class="cm-call-meta">${nm} <span class="cm-muted">·</span> ${meta}</div>
      ${t.excerpt ? `<div class="cm-th-x">${esc(t.excerpt)}</div>` : ''}</div>
      <div class="cm-call-r">${pill(t.rating)}<span class="cm-muted">${t.priceTarget ? 'PT ' + money(t.priceTarget) : 'No target'}</span>
        <a class="cm-th-read" href="${url}">Read</a></div></div>`;
  }

  function stockRatings(el, symbol, { theses = true } = {}) {
    el.classList.add('cm');
    symbol = String(symbol).toUpperCase();
    async function load() {
      el.innerHTML = '<span class="cm-skel" style="width:30%;height:28px"></span><span class="cm-skel" style="width:100%;height:8px;margin-top:18px"></span>';
      let d;
      try { d = await api('/api/ratings?symbol=' + encodeURIComponent(symbol), { auth: signedIn() }); }
      catch (x) { el.innerHTML = `<p class="cm-sub">Member ratings aren't available right now.</p>`; return; }
      const n = d.members, c = d.counts || { buy: 0, hold: 0, sell: 0 };
      const w = k => n ? (c[k] / n * 100).toFixed(1) + '%' : '0';
      const verdict = d.consensus ? `<span class="cm-cr-verdict ${d.consensus}">${label(d.consensus)}</span>` : '<span class="cm-cr-verdict none">No ratings yet</span>';
      const mine = d.mine ? `<div class="cm-mine"><div class="cm-mine-hd">Your last call: ${pill(d.mine.rating)}
          ${d.mine.priceTarget ? `<span>target <b>${money(d.mine.priceTarget)}</b></span>` : ''}<span class="cm-muted">${date(d.mine.createdAt)}${d.mine.by && d.mine.by.anonymous ? ' · anonymous' : ''}</span></div>
          ${d.mine.outcome ? `<div style="margin-top:6px">Since then: <b class="${tone(d.mine.outcome.return)}">${pct(d.mine.outcome.return)}</b> vs S&amp;P 500 <b class="${tone(d.mine.outcome.benchReturn)}">${pct(d.mine.outcome.benchReturn)}</b></div>` : ''}</div>` : '';
      const today = d.mine && (Date.now() - new Date(d.mine.createdAt)) < 86400e3;
      el.innerHTML = `<div class="cm-cr">
        <div>
          <div class="cm-label">Keyn members say</div>
          <div class="cm-cr-top">${verdict}${n ? `<span class="cm-sub" style="font-size:14px">from ${n} member${n === 1 ? '' : 's'}</span>` : ''}</div>
          ${n ? `<div class="cm-dist" role="img" aria-label="${c.buy} buy, ${c.hold} hold, ${c.sell} sell"><i class="b" style="width:${w('buy')}"></i><i class="h" style="width:${w('hold')}"></i><i class="s" style="width:${w('sell')}"></i></div>
          <div class="cm-dist-k"><span class="b">${c.buy} Buy</span><span class="h">${c.hold} Hold</span><span class="s">${c.sell} Sell</span></div>` :
          '<p class="cm-sub" style="margin-top:10px;font-size:14.5px;line-height:1.5">Be the first Keyn member to put a call on the record. Every rating is public, permanent and scored against the S&amp;P 500.</p>'}
          <div class="cm-cr-stats">
            <div><span class="cm-label">Avg target</span><b>${d.avgTarget ? money(d.avgTarget) : '–'}</b></div>
            <div><span class="cm-label">Targets set</span><b>${d.targets || 0}</b></div>
            <div><span class="cm-label">Members</span><b>${n || 0}</b></div>
          </div>
          ${mine}
          <div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">
            <button type="button" class="cm-btn ink" data-rate${today ? ' disabled title="You can rate this stock again tomorrow"' : ''}>${d.mine ? 'Post a new rating' : 'Rate ' + esc(symbol)}</button>
            <a class="cm-btn" href="thesis.html?s=${encodeURIComponent(symbol)}">Write analysis</a>
          </div>
        </div>
        <div>
          <div class="cm-label" style="margin-bottom:6px">Top-ranked calls</div>
          ${(d.top || []).length ? `<div class="cm-calls">${d.top.slice(0, 6).map(callRow).join('')}</div>
            <a class="cm-btn ghost sm" style="margin:8px 0 0 -10px" href="community.html">See the leaderboard</a>` :
            '<p class="cm-sub" style="font-size:14px;padding-top:6px">Calls from ranked members show here.</p>'}
        </div></div>
        <div class="cm-th-list" data-theses hidden></div>`;
      const b = el.querySelector('[data-rate]');
      if (b) b.addEventListener('click', () => rate(symbol, { onDone: load }));
      const tl = el.querySelector('[data-theses]');
      if (!theses) return;   // the stock page lists them on their own page
      api('/api/theses?limit=5&symbol=' + encodeURIComponent(symbol), { auth: signedIn() }).then(t => {
        const items = (t && t.theses) || [];
        if (!items.length) return;
        tl.innerHTML = `<div class="cm-label" style="margin-bottom:6px">Analysis from members</div><div class="cm-calls">${items.map(thesisRow).join('')}</div>`;
        tl.hidden = false;
      }).catch(() => { /* the ratings card stands on its own */ });
    }
    load();
    return { reload: load };
  }

  // ── Leaderboard ───────────────────────────────────────────────────────────
  function lbWho(r) {
    const by = r.by || {}, firm = r.kind === 'firm';
    const nm = by.handle ? `<a href="${profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<span class="n">${esc(by.displayName)}</span>`;
    return `<div class="who">${avatar(by, { firm, size: 30 })}${nm}<span class="cm-pill ${firm ? 'firm' : 'member'}">${firm ? 'Wall Street' : 'Member'}</span></div>`;
  }
  function leaderboard(el, { kind = 'all', mini = false } = {}) {
    el.classList.add('cm');
    let offset = 0, rowsAll = [];
    async function load(reset) {
      if (reset) { offset = 0; rowsAll = []; el.innerHTML = '<span class="cm-skel" style="width:60%"></span>'; }
      let d;
      try { d = await api(`/api/leaderboard?kind=${kind}&offset=${offset}`, { auth: signedIn() }); }
      catch (x) { el.innerHTML = `<p class="cm-sub">${esc(errMsg(x))}</p>`; return; }
      rowsAll = rowsAll.concat(d.rows);
      offset += d.rows.length;
      if (mini) {
        el.innerHTML = rowsAll.length ? `<div class="cm-mini-lb">${rowsAll.slice(0, 5).map((r, i) => {
          const by = r.by || {}, tag = by.handle ? 'a' : 'div', href = by.handle ? ` href="${profileUrl(by.handle)}"` : '';
          return `<${tag} class="${tag === 'div' ? 'row' : ''}"${href}><span class="rk">${r.rank || i + 1}</span>${avatar(by, { firm: r.kind === 'firm', size: 28, link: false })}
            <span class="n">${esc(by.displayName)}</span><span class="v ${tone(r.avgExcess)}">${pct(r.avgExcess)}</span></${tag}>`;
        }).join('')}</div>` : `<p class="cm-sub" style="font-size:14px">Rankings start once members have ${d.minRanked} scored ratings.</p>`;
        return;
      }
      const meRow = d.me ? `<div class="cm-mine" style="margin:0 0 16px">${d.me.ranked
        ? `You're ranked <b>#${d.me.rank}</b> overall${d.me.userRank ? ` and <b>#${d.me.userRank}</b> among members` : ''}, ${pct(d.me.successRate, false, 0)} success over ${d.me.scored} scored calls.`
        : `You have <b>${d.me.scored || 0}</b> of ${d.me.minRanked} scored ratings needed to be ranked. Ratings are scored once they are 30 days old.`}</div>` : '';
      el.innerHTML = meRow + (rowsAll.length ? `<div class="cm-lb-wrap"><table class="cm-lb">
        <thead><tr><th>Rank</th><th>Analyst</th><th>Rating</th><th title="Share of calls that beat the S&P 500 (or lagged it, for Sells)">Success</th>
        <th title="Average return vs the S&P 500 per call">Avg vs S&amp;P</th><th>Calls</th></tr></thead>
        <tbody>${rowsAll.map(r => `<tr><td class="rk">${r.rank}</td><td>${lbWho(r)}</td><td>${stars(r.stars)}</td>
          <td>${pct(r.successRate, false, 0)}</td><td class="${tone(r.avgExcess)}">${pct(r.avgExcess)}</td><td>${r.scored}</td></tr>`).join('')}</tbody></table></div>
        ${offset < d.total ? '<div class="cm-more"><button class="cm-btn sm" type="button" data-more>Show more</button></div>' : ''}`
        : `<div class="cm-empty"><b>No rankings yet</b>Analysts are ranked once they have ${d.minRanked} ratings at least 30 days old.</div>`);
      const more = el.querySelector('[data-more]');
      if (more) more.addEventListener('click', () => load(false));
    }
    load(true);
    return { setKind: k => { kind = k; load(true); } };
  }

  // ── People & follow ───────────────────────────────────────────────────────
  function follow(btn, handle, { onChange } = {}) {
    const paint = on => { btn.dataset.on = on ? '1' : ''; btn.textContent = on ? 'Following' : 'Follow'; btn.classList.toggle('ink', !on); };
    paint(btn.dataset.on === '1');
    btn.addEventListener('mouseenter', () => { if (btn.dataset.on) btn.textContent = 'Unfollow'; });
    btn.addEventListener('mouseleave', () => paint(!!btn.dataset.on));
    btn.addEventListener('click', async e => {
      e.preventDefault(); e.stopPropagation();
      if (needAccount('Log in to follow members')) return;
      const on = !btn.dataset.on;
      btn.disabled = true;
      try { const r = await api(`/api/users/${encodeURIComponent(handle)}/follow`, { method: on ? 'POST' : 'DELETE' }); paint(on); onChange && onChange(on, r); }
      catch (x) { toast(errMsg(x)); }
      btn.disabled = false;
    });
  }
  async function people(el) {
    el.classList.add('cm');
    let d;
    try { d = await api('/api/people', { auth: signedIn() }); } catch (x) { el.innerHTML = ''; return; }
    const m = await me();
    const list = (d.users || []).filter(u => !m || u.handle !== m.handle).slice(0, 6);
    el.innerHTML = list.length ? `<div class="cm-calls">${list.map(u => `<div class="cm-call">${avatar(u, { size: 32 })}
      <div style="min-width:0"><a class="cm-call-nm" href="${profileUrl(u.handle)}">${esc(u.displayName)}</a>
      <div class="cm-call-meta">${u.stars != null ? stars(u.stars) + ' · ' : ''}@${esc(u.handle)}</div></div>
      <button type="button" class="cm-btn sm" data-follow="${esc(u.handle)}">Follow</button></div>`).join('')}</div>`
      : '<p class="cm-sub" style="font-size:14px">Members show up here as they join.</p>';
    el.querySelectorAll('[data-follow]').forEach(b => follow(b, b.dataset.follow));
  }

  // ── Line chart (same look as the stock page chart) ────────────────────────
  function smoothPath(ctx, xs, ys) {
    const n = xs.length;
    ctx.moveTo(xs[0], ys[0]);
    if (n < 3) { for (let i = 1; i < n; i++) ctx.lineTo(xs[i], ys[i]); return; }
    const d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / ((xs[i + 1] - xs[i]) || 1e-6));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], q = a * a + b * b;
      if (q > 9) { const t = 3 / Math.sqrt(q); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    for (let i = 0; i < n - 1; i++) {
      const h = (xs[i + 1] - xs[i]) / 3;
      ctx.bezierCurveTo(xs[i] + h, ys[i] + m[i] * h, xs[i + 1] - h, ys[i + 1] - m[i + 1] * h, xs[i + 1], ys[i + 1]);
    }
  }
  /**
   * Percent-change line chart. points: [{d: 'YYYY-MM-DD', v: %, b: % (comparison, optional)}].
   * onHover(i | null) lets the page update its headline. Returns {set(points), destroy()}.
   */
  function lineChart(host, { points = [], onHover, label: lab } = {}) {
    host.innerHTML = '<canvas></canvas><div class="cm-chart-tip" hidden></div>';
    const cv = host.querySelector('canvas'), tip = host.querySelector('.cm-chart-tip'), ctx = cv.getContext('2d');
    cv.style.width = '100%'; cv.style.height = '100%'; cv.style.display = 'block';
    let pts = points, hover = null, geom = null;
    const BG = '#ffffff', PADT = 28, PADB = 8, PADX = 2;
    function draw() {
      const dpr = window.devicePixelRatio || 1, W = host.clientWidth, H = host.clientHeight;
      if (!W || !H) return;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const n = pts.length;
      if (n < 2) { geom = null; return; }
      const hasB = pts.some(p => p.b != null);
      const vals = pts.map(p => p.v).concat(hasB ? pts.map(p => p.b) : [], [0]);
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }
      const plotW = W - PADX * 2;
      const xs = pts.map((p, i) => PADX + i / (n - 1) * plotW);
      const y = v => PADT + (1 - (v - lo) / (hi - lo)) * (H - PADT - PADB);
      const ys = pts.map(p => y(p.v));
      const up = pts[n - 1].v >= 0, color = up ? '#0a9f3c' : '#d92d20';
      // zero line, dotted
      ctx.strokeStyle = 'rgba(134,134,139,0.7)'; ctx.lineWidth = 1; ctx.setLineDash([1, 3]);
      ctx.beginPath(); ctx.moveTo(0, Math.round(y(0)) + 0.5); ctx.lineTo(W, Math.round(y(0)) + 0.5); ctx.stroke(); ctx.setLineDash([]);
      const hv = hover != null && hover < n ? hover : null;
      const top = Math.min(...ys), grad = ctx.createLinearGradient(0, top, 0, H);
      grad.addColorStop(0, up ? 'rgba(10,159,60,0.14)' : 'rgba(217,45,32,0.14)'); grad.addColorStop(1, 'rgba(16,24,40,0)');
      ctx.save();
      if (hv != null && hv < n - 1) { ctx.beginPath(); ctx.rect(0, 0, xs[hv], H); ctx.clip(); }
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.lineTo(xs[n - 1], H); ctx.lineTo(xs[0], H); ctx.closePath();
      ctx.fillStyle = grad; ctx.fill(); ctx.restore();
      if (hasB) {
        const by = pts.map(p => y(p.b == null ? 0 : p.b));
        ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(134,134,139,0.75)';
        ctx.beginPath(); smoothPath(ctx, xs, by); ctx.stroke();
        if (hv != null) { ctx.fillStyle = 'rgba(134,134,139,0.95)'; ctx.beginPath(); ctx.arc(xs[hv], by[hv], 4, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = color;
      ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
      if (hv != null && hv < n - 1) {
        ctx.save(); ctx.beginPath(); ctx.rect(xs[hv], 0, W - xs[hv], H); ctx.clip();
        ctx.strokeStyle = BG; ctx.lineWidth = 4; ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
        ctx.strokeStyle = 'rgba(134,134,139,0.55)'; ctx.lineWidth = 3; ctx.beginPath(); smoothPath(ctx, xs, ys); ctx.stroke();
        ctx.restore();
      }
      const fade = Math.min(48, W * 0.06);
      let g = ctx.createLinearGradient(0, 0, fade, 0); g.addColorStop(0, BG); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, fade, H);
      g = ctx.createLinearGradient(W - fade, 0, W, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, BG);
      ctx.fillStyle = g; ctx.fillRect(W - fade, 0, fade, H);
      if (hv != null) {
        ctx.strokeStyle = 'rgba(134,134,139,0.8)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(xs[hv]) + 0.5, PADT - 6); ctx.lineTo(Math.round(xs[hv]) + 0.5, H); ctx.stroke();
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(xs[hv], ys[hv], 5, 0, Math.PI * 2); ctx.fill();
        tip.textContent = (lab || (p => new Date(p.d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })))(pts[hv]);
        tip.hidden = false;
        const w = tip.offsetWidth;
        tip.style.left = Math.min(Math.max(xs[hv], w / 2), W - w / 2) + 'px';
      } else tip.hidden = true;
      geom = { xs };
    }
    const pick = x => {
      if (!geom) return null;
      let best = 0, bd = Infinity;
      geom.xs.forEach((gx, i) => { const dd = Math.abs(gx - x); if (dd < bd) { bd = dd; best = i; } });
      return best;
    };
    const move = e => {
      const r = cv.getBoundingClientRect(), t = e.touches ? e.touches[0] : e, i = pick(t.clientX - r.left);
      if (i !== hover) { hover = i; draw(); onHover && onHover(i); }
    };
    const leave = () => { hover = null; draw(); onHover && onHover(null); };
    cv.addEventListener('mousemove', move); cv.addEventListener('mouseleave', leave);
    cv.addEventListener('touchstart', move, { passive: true }); cv.addEventListener('touchmove', move, { passive: true }); cv.addEventListener('touchend', leave);
    const ro = new ResizeObserver(draw); ro.observe(host);
    draw();
    return { set(p) { pts = p || []; hover = null; draw(); }, destroy() { ro.disconnect(); } };
  }

  window.KC = {
    esc, money, pct, tone, date, ago, horizon, label, avatar, stars, pill, linkify, md, toast, modal, X,
    needAccount, signedIn, me, api, errMsg, profileUrl, stockUrl, loginUrl,
    feed, rate, stockRatings, leaderboard, people, follow, callRow, thesisRow, postHTML, quote, lineChart,
  };
})();
