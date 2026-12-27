/**
 * Analysis articles (thesis.html).
 *
 *   thesis.html?s=NVDA   write an article on a stock (or thesis.html, then pick one)
 *   thesis.html?id=123   read a published article, its tracking and the author's updates
 *
 * An article is a title, up to five summary points and a body in light markdown (KC.md renders it),
 * published together with a Buy / Hold / Sell rating, an optional price target and a time frame.
 * Pictures go in the body as ![caption](/api/images/…); the first one is the cover on the stock page.
 * Members comment on the article, under it (#comments).
 * Drafts autosave: to the account when signed in (one per stock), and always to this device.
 * Published articles and their ratings are permanent; the author can append dated updates.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { esc, money, pct, tone, date, label } = KC;
  const params = new URLSearchParams(location.search);
  const VALID = /^[A-Z][A-Z0-9.\-]{0,9}$/;
  const BODY_MIN = 200, SUMMARY_MAX = 5, LOCAL = 'keyn_article_draft:';
  const words = s => (String(s || '').trim().match(/\S+/g) || []).length;
  const PIC = /!\[([^\]\n]{0,200})\]\((\/api\/images\/[0-9a-f]{32})\)/g, PICS_MAX = 20;
  const noPics = s => String(s || '').replace(PIC, '');
  const minutes = n => Math.max(1, Math.round(n / 230));
  const fmtDay = iso => date(iso.length <= 10 ? iso + 'T12:00:00' : iso);

  function showMsg(html) { $('ar-msg').hidden = false; $('ar-msg').innerHTML = html; }

  // Article HTML, shared by the reader and the composer's preview
  function articleHTML(a) {
    const r = a.rating;
    const sum = (a.summary || []).filter(Boolean);
    const tgt = a.priceTarget ? `<span class="ar-tag">Target <b>${money(a.priceTarget)}</b></span>` : '';
    const hz = a.horizonDays ? `<span class="ar-tag">${esc(KC.horizon(a.horizonDays))}</span>` : '';
    const by = a.by || {};
    const who = by.handle ? `<a class="ar-by-nm" href="${KC.profileUrl(by.handle)}">${esc(by.displayName)}</a>` : `<span class="ar-by-nm">${esc(by.displayName || 'You')}</span>`;
    const meta = [a.createdAt ? date(a.createdAt) : 'Draft', a.minutes ? `${a.minutes} min read` : ''].filter(Boolean).join('<i>·</i>');
    const rec = [KC.kscore(by), by.successRate != null ? `<span>${pct(by.successRate, false, 0)} accurate</span>` : '',
      by.rank ? `<span>#${by.rank} ranked</span>` : ''].filter(Boolean).join('');
    let body;
    if (a.body != null) body = KC.md(a.body);
    else body = LEGACY.map(([k, h]) => a.sections && a.sections[k]
      ? `<h2>${h}</h2><p>${KC.linkify(a.sections[k]).replace(/\n\n+/g, '</p><p>').replace(/\n/g, '<br>')}</p>` : '').join('') + scenariosHTML(a.scenarios);
    return `
      <div class="ar-chips">
        <a class="ar-sym" href="${KC.stockUrl(a.symbol)}">${esc(a.symbol)}${a.name ? `<span>${esc(a.name)}</span>` : ''}</a>
        ${r ? `<span class="ar-rating ${esc(r)}">${esc(label(r))}</span>` : ''}${tgt}${hz}
      </div>
      <h1 class="ar-h1">${esc(a.title || (a.body == null ? `${label(r)} ${a.symbol}: the case` : 'Untitled'))}</h1>
      <div class="ar-by">
        ${KC.avatar(by.handle ? by : { displayName: by.displayName || 'You', handle: by.handle }, { size: 40 })}
        <div class="ar-by-txt"><div class="ar-by-l1">${who}${rec ? `<span class="ar-by-rec">${rec}</span>` : ''}</div>
          <div class="ar-by-l2">${meta}</div></div>
      </div>
      ${sum.length ? `<div class="ar-summary"><div class="ar-summary-hd">Summary</div><ul>${sum.map(s => `<li>${KC.md(s).replace(/^<p>|<\/p>$/g, '')}</li>`).join('')}</ul></div>` : ''}
      <div class="ar-prose">${body || '<p class="cm-muted">Nothing written yet.</p>'}</div>
      ${a.priceAt ? `<p class="ar-disc">${esc(by.displayName || 'The author')} rated ${esc(a.symbol)} <b>${esc(label(r))}</b> at ${money(a.priceAt)} on ${date(a.createdAt)}.
        Ratings on Keyn are permanent and scored against the S&amp;P&nbsp;500. Not investment advice.</p>` : ''}`;
  }
  const LEGACY = [['case', 'The case'], ['business', 'Business and edge'], ['valuation', 'Valuation'],
    ['catalysts', 'Catalysts'], ['risks', 'Risks, and what would prove me wrong']];
  function scenariosHTML(sc) {
    if (!sc || !sc.base) return '';
    const cell = (n, k) => sc[n] && sc[n][k] != null ? sc[n][k] : null;
    const row = (lbl, k, f) => `<tr><th>${lbl}</th>${['bear', 'base', 'bull'].map(n => `<td>${cell(n, k) == null ? '–' : f(cell(n, k))}</td>`).join('')}</tr>`;
    return `<h3>Valuation scenarios</h3><div class="ar-table"><table><thead><tr><th></th><th>Bear</th><th>Base</th><th>Bull</th></tr></thead><tbody>
      ${row('Revenue growth', 'growth', v => v + '% a year')}${row('Net margin', 'margin', v => v + '%')}${row('Exit P/E', 'pe', v => v + 'x')}
      ${row('Implied price', 'price', money)}${row('vs posting price', 'upside', v => `<span class="${tone(v)}">${pct(v)}</span>`)}</tbody></table></div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Writing
  // ══════════════════════════════════════════════════════════════════════════
  function compose() {
    $('ar-compose').hidden = false;
    document.title = 'Keyn – Write analysis';
    let sym = (params.get('s') || '').toUpperCase().trim();
    if (!VALID.test(sym)) sym = '';
    let q = null, mine = null, call = null, dirty = false, saveT = null, savedAt = null, preview = false;

    const title = $('ar-title'), bodyIn = $('ar-body'), sumList = $('ar-sum');
    const grow = el => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };

    // ── Summary points ──
    function sumRow(v = '') {
      const li = document.createElement('li');
      li.innerHTML = `<input class="ar-sum-in" maxlength="300" placeholder="A point a reader should take away" value="${esc(v)}">
        <button type="button" class="ar-sum-x" aria-label="Remove point"><svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`;
      li.querySelector('input').addEventListener('input', changed);
      li.querySelector('input').addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); if (sumList.children.length < SUMMARY_MAX) { const n = sumRow(); li.after(n); n.querySelector('input').focus(); syncSumAdd(); } }
        if (e.key === 'Backspace' && !e.target.value && sumList.children.length > 1) { e.preventDefault(); const prev = li.previousElementSibling; li.remove(); if (prev) prev.querySelector('input').focus(); syncSumAdd(); changed(); }
      });
      li.querySelector('.ar-sum-x').addEventListener('click', () => { if (sumList.children.length > 1) li.remove(); else li.querySelector('input').value = ''; syncSumAdd(); changed(); });
      return li;
    }
    const syncSumAdd = () => { $('ar-sum-add').hidden = sumList.children.length >= SUMMARY_MAX; };
    function setSummary(arr) {
      sumList.innerHTML = '';
      const a = (arr || []).filter(x => x != null).slice(0, SUMMARY_MAX);
      while (a.length < 2) a.push('');
      a.forEach(v => sumList.appendChild(sumRow(v)));
      syncSumAdd();
    }
    const summary = () => [...sumList.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean);
    $('ar-sum-add').addEventListener('click', () => { const n = sumRow(); sumList.appendChild(n); n.querySelector('input').focus(); syncSumAdd(); });

    // ── Body toolbar ──
    function wrap(before, after, ph) {
      const s = bodyIn.selectionStart, e = bodyIn.selectionEnd, v = bodyIn.value, sel = v.slice(s, e) || ph;
      bodyIn.setRangeText(before + sel + after, s, e, 'end');
      if (s === e) bodyIn.setSelectionRange(s + before.length, s + before.length + sel.length);
      bodyIn.focus(); onBody();
    }
    function prefix(fn) {
      const v = bodyIn.value; let s = bodyIn.selectionStart, e = bodyIn.selectionEnd;
      s = v.lastIndexOf('\n', s - 1) + 1;
      const endNl = v.indexOf('\n', e); e = endNl === -1 ? v.length : endNl;
      const lines = v.slice(s, e).split('\n').map(fn);
      bodyIn.setRangeText(lines.join('\n'), s, e, 'select');
      bodyIn.focus(); onBody();
    }
    const FMT = {
      h2: () => prefix(l => '## ' + l.replace(/^#{1,6}\s+/, '')),
      h3: () => prefix(l => '### ' + l.replace(/^#{1,6}\s+/, '')),
      bold: () => wrap('**', '**', 'bold text'),
      italic: () => wrap('*', '*', 'italic text'),
      link: () => { const url = prompt('Link address (https://…)', 'https://'); if (url && /^https?:\/\/\S+$/.test(url)) wrap('[', `](${url})`, 'link text'); },
      ul: () => prefix(l => /^[-*]\s/.test(l) ? l.replace(/^[-*]\s+/, '') : '- ' + l),
      ol: () => { let i = 0; prefix(l => /^\d+\.\s/.test(l) ? l.replace(/^\d+\.\s+/, '') : `${++i}. ` + l); },
      quote: () => prefix(l => /^>\s?/.test(l) ? l.replace(/^>\s?/, '') : '> ' + l),
    };
    document.querySelectorAll('[data-fmt]').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); FMT[b.dataset.fmt](); }));
    bodyIn.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && FMT[{ b: 'bold', i: 'italic', k: 'link' }[k]]) { e.preventDefault(); FMT[{ b: 'bold', i: 'italic', k: 'link' }[k]](); }
      // Enter inside a list continues it
      if (e.key === 'Enter' && !e.shiftKey) {
        const v = bodyIn.value, s = bodyIn.selectionStart, ls = v.lastIndexOf('\n', s - 1) + 1, line = v.slice(ls, s);
        const m = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
        if (m) {
          e.preventDefault();
          if (!m[3]) { bodyIn.setRangeText('', ls, s, 'end'); onBody(); return; }
          const next = /\d/.test(m[2]) ? (parseInt(m[2], 10) + 1) + '.' : m[2];
          bodyIn.setRangeText('\n' + m[1] + next + ' ', s, bodyIn.selectionEnd, 'end'); onBody();
        }
      }
    });
    function onBody() {
      grow(bodyIn);
      paintPics();
      const n = words(noPics(bodyIn.value));
      $('ar-count').textContent = `${n.toLocaleString()} word${n === 1 ? '' : 's'} · ${minutes(n)} min read`;
      changed();
    }
    bodyIn.addEventListener('input', onBody);

    // ── Pictures: shrunk here, uploaded, and put in the body where the cursor was ──
    const pics = () => [...bodyIn.value.matchAll(PIC)];
    function paintPics() {
      const el = $('ar-pics'), l = pics(), h = l.map((m, i) => `<span class="ar-pic"><img src="${m[2]}" alt="">${i ? '' : '<b>Cover</b>'}<button type="button" data-i="${i}" aria-label="Remove picture"><svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></span>`).join('');
      if (el._h === h) return;
      el._h = h; el.innerHTML = h; el.hidden = !l.length;
    }
    $('ar-pics').addEventListener('click', e => {
      const b = e.target.closest('[data-i]'), m = b && pics()[+b.dataset.i];
      if (!m) return;
      const v = bodyIn.value;
      bodyIn.value = (v.slice(0, m.index).replace(/\n+$/, '') + '\n\n' + v.slice(m.index + m[0].length).replace(/^\n+/, '')).replace(/^\n+/, '');
      onBody();
    });
    async function shrink(file) {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext('2d'), to = (type, q) => new Promise(r => c.toBlob(r, type, q));
      g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
      let b = await to('image/webp', 0.86);
      if (!b || b.type !== 'image/webp') {   // Safari writes no WebP: a JPEG, on white where the picture was see-through
        g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        b = await to('image/jpeg', 0.86);
      }
      return b;
    }
    async function addPics(files) {
      const l = [...files].filter(f => /^image\//.test(f.type)); if (!l.length) return;
      if (KC.needAccount('Log in to add pictures')) return;
      const btn = $('ar-pic'); btn.classList.add('is-busy');
      for (const f of l) {
        if (pics().length >= PICS_MAX) { KC.toast(`An article can hold ${PICS_MAX} pictures`); break; }
        try {
          const blob = await shrink(f).catch(() => { throw new Error('That file can’t be read as a picture'); });
          const { url } = await KC.api('/api/images', { method: 'POST', body: blob });
          const v = bodyIn.value, at = bodyIn.selectionEnd, a = v.slice(0, at).replace(/\n+$/, ''), z = v.slice(at).replace(/^\n+/, '');
          bodyIn.value = `${a ? a + '\n\n' : ''}![](${url})\n\n${z}`;   // a picture stands on its own line
          const end = bodyIn.value.length - z.length; bodyIn.setSelectionRange(end, end);
          onBody();
        } catch (x) { KC.toast(KC.errMsg(x)); }
      }
      btn.classList.remove('is-busy');
    }
    $('ar-pic').addEventListener('click', () => $('ar-pic-in').click());
    $('ar-pic-in').addEventListener('change', e => { addPics(e.target.files); e.target.value = ''; });
    bodyIn.addEventListener('paste', e => { const f = e.clipboardData && e.clipboardData.files; if (f && f.length) { e.preventDefault(); addPics(f); } });
    bodyIn.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    bodyIn.addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); addPics(e.dataTransfer.files); } });
    title.addEventListener('input', () => { grow(title); changed(); });
    title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sumList.querySelector('input').focus(); } });

    // ── Rating ──
    function setCall(v) {
      call = v;
      document.querySelectorAll('#ar-rate [data-v]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v)));
      checkTarget();
    }
    document.querySelectorAll('#ar-rate [data-v]').forEach(b => b.addEventListener('click', () => { setCall(b.dataset.v); changed(); }));
    function checkTarget() {
      const t = parseFloat($('ar-target').value), note = $('ar-tgt-note');
      note.className = 'ar-tgt-note cm-hint';
      if (!q || !isFinite(t)) { note.textContent = q ? `Today ${money(q.price)}.` : ''; return; }
      const up = (t / q.price - 1) * 100;
      if (call === 'buy' && t <= q.price) { note.textContent = 'A Buy needs a target above today\'s price.'; note.classList.add('bad'); return; }
      if (call === 'sell' && t >= q.price) { note.textContent = 'A Sell needs a target below today\'s price.'; note.classList.add('bad'); return; }
      note.innerHTML = `<span class="${tone(up)}">${pct(up)}</span> from today's ${money(q.price)}.`;
    }
    $('ar-target').addEventListener('input', () => { checkTarget(); changed(); });
    $('ar-horizon').addEventListener('change', changed);
    $('ar-anon').addEventListener('change', changed);

    // ── Stock ──
    const symIn = $('ar-sym-in'), ac = $('ar-ac');
    let acT = null, acItems = [], acIdx = -1;
    function acRender() {
      ac.hidden = !acItems.length;
      ac.innerHTML = acItems.map((r, i) => `<button type="button" class="ar-ac-row${i === acIdx ? ' on' : ''}" data-i="${i}"><b>${esc(r.symbol)}</b><span>${esc(r.name || '')}</span></button>`).join('');
      ac.querySelectorAll('[data-i]').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); pick(acItems[+b.dataset.i].symbol); }));
    }
    symIn.addEventListener('input', () => {
      clearTimeout(acT);
      const v = symIn.value.trim();
      if (!v) { acItems = []; acRender(); return; }
      acT = setTimeout(async () => {
        try { acItems = ((await (await fetch('/api/search?q=' + encodeURIComponent(v))).json()).results || []).slice(0, 7); }
        catch (e) { acItems = []; }
        acIdx = acItems.length ? 0 : -1; acRender();
      }, 140);
    });
    symIn.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (acItems.length) { acIdx = (acIdx + (e.key === 'ArrowDown' ? 1 : acItems.length - 1)) % acItems.length; acRender(); } }
      if (e.key === 'Enter') { e.preventDefault(); const v = acItems[acIdx] ? acItems[acIdx].symbol : symIn.value.trim().toUpperCase(); if (VALID.test(v)) pick(v); }
      if (e.key === 'Escape') { acItems = []; acRender(); }
    });
    symIn.addEventListener('blur', () => setTimeout(() => { acItems = []; acRender(); }, 120));

    async function pick(s) {
      if (s === sym) { acItems = []; acRender(); return; }
      if (sym) await saveNow();
      sym = s;
      history.replaceState(null, '', 'thesis.html?s=' + encodeURIComponent(s));
      acItems = []; acRender(); symIn.value = '';
      await loadStock(true);
    }

    function paintStock() {
      $('ar-kicker-sym').textContent = sym ? '$' + sym : '';
      $('ar-back').href = sym ? KC.stockUrl(sym) : '/';
      $('ar-back').querySelector('span').textContent = sym ? 'Back to ' + sym : 'Back';
      $('ar-stock-pick').hidden = !!sym;
      const el = $('ar-stock');
      el.hidden = !sym;
      if (!sym) return;
      const chg = q && q.changePct != null ? `<span class="${tone(q.changePct)}">${pct(q.changePct, true, 2)}</span>` : '';
      el.innerHTML = `<div class="ar-stock-id"><a href="${KC.stockUrl(sym)}" class="ar-stock-sym">${esc(sym)}</a>
          <span class="ar-stock-nm">${esc(q && q.name && q.name !== sym ? q.name : '')}</span></div>
        <div class="ar-stock-px"><b>${q ? money(q.price) : '<i class="ksk" style="width:64px"></i>'}</b>${chg}</div>
        <button type="button" class="cm-btn ghost sm ar-stock-chg" id="ar-stock-chg">Change</button>`;
      $('ar-stock-chg').addEventListener('click', () => { $('ar-stock-pick').hidden = false; symIn.focus(); });
      const p = $('ar-prev');
      p.hidden = !mine;
      if (mine) p.innerHTML = `Your current rating is <b class="ar-pv ${esc(mine.rating)}">${esc(label(mine.rating))}</b> from ${date(mine.createdAt)}. Publishing posts a new rating that replaces it, so you can reiterate or change your call.`;
    }

    async function loadStock(fresh) {
      q = null; mine = null; paintStock();
      if (!sym) return;
      const [qq] = await Promise.all([
        KC.quote(sym).catch(() => null),
        KC.signedIn() ? KC.api('/api/ratings?symbol=' + encodeURIComponent(sym)).then(d => { mine = d.mine; }).catch(() => {}) : null,
      ]);
      q = qq; paintStock(); checkTarget();
      if (fresh) await loadDraft();
    }

    // ── Drafts ──
    const snapshot = () => ({ title: title.value, summary: summary(), body: bodyIn.value, call,
      target: $('ar-target').value, horizon: $('ar-horizon').value, anonymous: $('ar-anon').checked, savedAt: new Date().toISOString() });
    const localKey = () => LOCAL + (sym || '_new');
    function apply(d) {
      title.value = d.title || ''; bodyIn.value = d.body || '';
      setSummary(d.summary); setCall(d.call || null);
      $('ar-target').value = d.target || ''; $('ar-horizon').value = String(d.horizon || 365);
      if (d.anonymous != null) $('ar-anon').checked = !!d.anonymous;
      grow(title); onBody(); dirty = false; savedAt = d.savedAt || null; setSaved();
    }
    const empty = d => !d || !(d.title || d.body || (d.summary || []).length);
    async function loadDraft() {
      let local = null, server = null;
      try { local = JSON.parse(localStorage.getItem(localKey()) || 'null'); } catch (e) { /* ignore */ }
      if (KC.signedIn() && sym) { try { server = (await KC.api('/api/theses/drafts/' + encodeURIComponent(sym))).draft; } catch (e) { /* offline */ } }
      // carry an unsaved "no stock yet" draft over to the stock just picked
      if (empty(local) && empty(server) && sym) {
        try { const n = JSON.parse(localStorage.getItem(LOCAL + '_new') || 'null'); if (!empty(n)) { local = n; localStorage.removeItem(LOCAL + '_new'); dirty = true; } } catch (e) { /* ignore */ }
      }
      const pickD = !empty(local) && (empty(server) || String(local.savedAt) > String(server.savedAt)) ? local : server;
      if (!empty(pickD)) { const d = dirty; apply(pickD); if (d) changed(); }
      else if (empty(title.value) && !bodyIn.value) setSummary([]);
    }
    function setSaved(state) {
      const el = $('ar-saved');
      el.className = 'ar-saved' + (state ? ' ' + state : '');
      el.textContent = state === 'saving' ? 'Saving…' : state === 'err' ? 'Saved on this device' : savedAt ? `Draft saved ${KC.ago(savedAt) === 'now' ? 'just now' : KC.ago(savedAt) + ' ago'}` : '';
    }
    async function saveNow() {
      clearTimeout(saveT);
      if (!dirty) return;
      const snap = snapshot(); dirty = false;
      try { localStorage.setItem(localKey(), JSON.stringify(snap)); } catch (e) { /* full */ }
      if (KC.signedIn() && sym) {
        setSaved('saving');
        try { await KC.api('/api/theses/drafts/' + encodeURIComponent(sym), { method: 'PUT', body: { data: snap } }); savedAt = snap.savedAt; setSaved(); }
        catch (e) { setSaved('err'); }
      } else { savedAt = snap.savedAt; setSaved(); }
    }
    function changed() { dirty = true; clearTimeout(saveT); saveT = setTimeout(saveNow, 1200); if (preview) renderPreview(); }
    setInterval(() => { if (!dirty) setSaved(); }, 30000);
    window.addEventListener('beforeunload', () => { if (dirty) { try { localStorage.setItem(localKey(), JSON.stringify(snapshot())); } catch (e) { /* ignore */ } } });

    async function loadDrafts() {
      if (!KC.signedIn()) return;
      try {
        const ds = (await KC.api('/api/theses/drafts')).drafts.filter(d => d.symbol !== sym);
        $('ar-drafts-card').hidden = !ds.length;
        $('ar-drafts').innerHTML = ds.map(d => `<a class="ar-draft" href="thesis.html?s=${encodeURIComponent(d.symbol)}">
          <span class="ar-draft-sym">${esc(d.symbol)}</span><span class="ar-draft-t">${esc(d.title || d.excerpt || 'Untitled')}</span>
          <span class="cm-muted">${esc(KC.ago(d.updatedAt))}</span></a>`).join('');
      } catch (e) { /* no drafts card */ }
    }

    // ── Preview ──
    function current() {
      const n = words(noPics(bodyIn.value));
      return { symbol: sym || 'TICKER', name: q && q.name !== sym ? q.name : '', rating: call, title: title.value.trim() || 'Untitled',
        summary: summary(), body: bodyIn.value, priceTarget: parseFloat($('ar-target').value) || null,
        horizonDays: +$('ar-horizon').value, minutes: n ? minutes(n) : null, by: meBy };
    }
    let meBy = { displayName: 'You' };
    KC.me().then(m => { if (m) { meBy = { handle: m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl }; if (!$('ar-anon').dataset.touched && m.settings) $('ar-anon').checked = !!m.settings.ratingsAnonymous; } });
    $('ar-anon').addEventListener('change', () => { $('ar-anon').dataset.touched = '1'; });
    function renderPreview() { $('ar-preview').innerHTML = articleHTML(current()); }
    $('ar-preview-btn').addEventListener('click', () => {
      preview = !preview;
      $('ar-preview-btn').setAttribute('aria-pressed', String(preview));
      $('ar-preview-btn').textContent = preview ? 'Edit' : 'Preview';
      $('ar-edit').hidden = preview; $('ar-preview').hidden = !preview;
      if (preview) renderPreview();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // ── Publish ──
    function problems() {
      const out = [];
      if (!sym) out.push('Choose the stock this is about');
      if (!call) out.push('Choose Buy, Hold or Sell');
      if (!title.value.trim()) out.push('Add a title');
      const n = noPics(bodyIn.value).trim().length;
      if (n < BODY_MIN) out.push(`Write at least ${BODY_MIN} characters (${n} so far)`);
      const t = parseFloat($('ar-target').value);
      if ($('ar-target').value.trim() && !isFinite(t)) out.push('The price target must be a number');
      if (q && isFinite(t) && call === 'buy' && t <= q.price) out.push('A Buy needs a target above today\'s price');
      if (q && isFinite(t) && call === 'sell' && t >= q.price) out.push('A Sell needs a target below today\'s price');
      return out;
    }
    $('ar-publish-btn').addEventListener('click', async () => {
      if (!KC.signedIn()) { dirty = true; await saveNow(); KC.needAccount('Log in to publish your analysis'); return; }
      const bad = problems();
      if (bad.length) {
        KC.modal(`<div class="cm-dialog-hd"><div><div class="cm-h3">Almost there</div>
          <ul class="ar-todo">${bad.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>${KC.X}</div>
          <div class="ar-dlg-btns"><button class="cm-btn ink" data-close>Keep writing</button></div>`);
        return;
      }
      const t = parseFloat($('ar-target').value);
      const m = KC.modal(`<div class="cm-dialog-hd"><div><div class="cm-h3">Publish your analysis?</div>
          <p class="cm-sub ar-dlg-p">It goes on your profile and the ${esc(sym)} page, and your rating starts counting toward your record from today's price.</p></div>${KC.X}</div>
        <div class="ar-dlg-sum"><span class="ar-rating ${esc(call)}">${esc(label(call))}</span><b>${esc(sym)}</b>
          <span>${isFinite(t) ? 'Target ' + money(t) : 'No target'}</span><span>${esc(KC.horizon(+$('ar-horizon').value))}</span>
          ${$('ar-anon').checked ? '<span>Anonymous</span>' : ''}</div>
        <label class="cm-check ar-dlg-ok"><input type="checkbox" id="ar-ok"> I understand published analysis and its rating can't be edited or deleted. I can add dated updates.</label>
        <div class="cm-err" id="ar-pub-err"></div>
        <div class="ar-dlg-btns"><button class="cm-btn" data-close>Cancel</button><button class="cm-btn ink" id="ar-pub" disabled>Publish</button></div>`);
      const ok = m.el.querySelector('#ar-ok'), go = m.el.querySelector('#ar-pub'), err = m.el.querySelector('#ar-pub-err');
      ok.addEventListener('change', () => { go.disabled = !ok.checked; });
      go.addEventListener('click', async () => {
        go.disabled = true; go.classList.add('is-busy'); err.textContent = '';
        try {
          const th = await KC.api('/api/theses', { method: 'POST', body: {
            symbol: sym, rating: call, priceTarget: isFinite(t) ? t : null, horizonDays: +$('ar-horizon').value,
            anonymous: $('ar-anon').checked, confirm: true, title: title.value.trim(), summary: summary(), body: bodyIn.value } });
          dirty = false; clearTimeout(saveT);
          try { localStorage.removeItem(localKey()); } catch (e) { /* ignore */ }
          location.href = 'thesis.html?id=' + encodeURIComponent(th.id);
        } catch (x) { err.textContent = KC.errMsg(x); go.disabled = false; go.classList.remove('is-busy'); }
      });
    });

    // ── Boot ──
    setSummary([]);
    onBody(); dirty = false;
    paintStock();
    loadStock(true).then(() => { if (!sym) symIn.focus(); else if (!title.value) title.focus(); });
    loadDrafts();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Reading
  // ══════════════════════════════════════════════════════════════════════════
  let chart = null;
  async function read(id) {
    $('ar-read').hidden = false;
    let t;
    try { t = await KC.api('/api/theses/' + id, { auth: KC.signedIn() }); }
    catch (x) {
      $('ar-read').hidden = true;
      showMsg(x.status === 404 ? '<b>This analysis doesn\'t exist</b>It may have been posted by an account that was closed.' : `<b>Couldn't load this analysis</b>${esc(KC.errMsg(x))}`);
      return;
    }
    const S = t.symbol;
    document.title = `${t.title || S + ' analysis'} – Keyn`;
    $('ar-r-back').href = KC.stockUrl(S);
    $('ar-r-back').querySelector('span').textContent = 'Back to ' + S;
    $('ar-r-article').innerHTML = articleHTML(t);
    $('ar-r-share').addEventListener('click', async () => {
      const url = location.origin + '/thesis.html?id=' + t.id;
      if (navigator.share) { try { await navigator.share({ title: document.title, url }); return; } catch (e) { /* cancelled: copy instead */ } }
      try { await navigator.clipboard.writeText(url); KC.toast('Link copied'); } catch (e) { prompt('Copy this link', url); }
    });
    renderAuthor(t);
    renderUpdates(t);
    $('comments').hidden = false;
    KC.feed($('ar-r-comments'), { query: { thesis: t.id }, composer: { thesisId: t.id, placeholder: 'What do you think of this analysis?', submit: 'Comment' }, empty: '<b>No comments yet</b>Be the first to reply to this analysis.' });
    if (location.hash === '#comments') $('comments').scrollIntoView();
    KC.quote(S).then(q => renderTracking(t, q)).catch(() => renderTracking(t, null));
  }

  function renderTracking(t, q) {
    const tr = t.tracking, o = tr && tr.outcome, el = $('ar-r-track'), S = t.symbol;
    el.hidden = false;
    const now = o ? o.endPrice : q && q.price ? q.price : null;
    const ret = o ? o.return : now ? (now / t.priceAt - 1) * 100 : null;
    const verdict = o && o.success != null ? `<span class="ar-verdict ${o.success ? 'ok' : 'no'}">${o.closed ? (o.success ? 'Beat the S&P 500' : 'Lagged the S&P 500') : (o.success ? 'Ahead of the S&P 500' : 'Behind the S&P 500')}</span>` : '';
    const pts = (tr && tr.points) || [];
    let tgt = '';
    if (t.priceTarget) {
      const p = now != null ? (now - t.priceAt) / (t.priceTarget - t.priceAt) : null;
      const hit = o && o.targetHit, w = hit ? 100 : p == null ? 0 : Math.max(0, Math.min(1, p)) * 100;
      tgt = `<div class="ar-prog"><i style="width:${w}%;${p != null && p < 0 && !hit ? 'background:#f04438' : ''}"></i></div>
        <div class="ar-prog-k"><span>Posted <b>${money(t.priceAt)}</b></span><span>Target <b>${money(t.priceTarget)}</b></span></div>`;
    }
    el.innerHTML = `<div class="ar-card-hd"><span class="cm-label">How this call is doing</span>${verdict}</div>
      <div class="ar-track-n ${tone(ret)}">${pct(ret)}</div>
      <div class="ar-track-sub">${esc(S)} since ${date(t.createdAt)}${o && o.benchReturn != null ? ` · S&amp;P 500 <span class="${tone(o.benchReturn)}">${pct(o.benchReturn)}</span>` : ''}</div>
      ${pts.length >= 3 ? '<div class="cm-chart ar-track-chart" id="ar-r-chart"></div>' : '<p class="cm-hint" style="margin:10px 0 4px">The chart starts after the first market close since publishing.</p>'}
      ${tgt}
      ${tr ? `<div class="ar-track-days">${tr.replacedOn ? `Replaced by a newer rating on ${fmtDay(tr.replacedOn)}` : tr.daysLeft ? `<b>${tr.daysLeft}</b> of ${tr.daysTotal} days left` : 'Time frame ended'}</div>` : ''}`;
    if (chart) { chart.destroy(); chart = null; }
    if (pts.length >= 3) chart = KC.lineChart($('ar-r-chart'), { points: pts, label: p => p.posted ? `Posted at ${money(p.p)}` : `${fmtDay(p.d)} · ${money(p.p)} · ${S} ${pct(p.v)} · S&P ${pct(p.b)}` });
  }

  function renderAuthor(t) {
    const by = t.by || {}, el = $('ar-r-author');
    el.hidden = false;
    if (!by.handle) {
      el.innerHTML = `<div class="ar-card-hd"><span class="cm-label">About the author</span></div><p class="cm-sub" style="font-size:14px">${esc(by.displayName)}. Anonymous analysis still counts toward the author's record.</p>`;
      return;
    }
    const stat = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
    el.innerHTML = `<div class="ar-card-hd"><span class="cm-label">About the author</span></div>
      <div class="ar-au">${KC.avatar(by, { size: 44 })}<div style="min-width:0"><a class="ar-by-nm" href="${KC.profileUrl(by.handle)}">${esc(by.displayName)}</a>
        <div class="cm-hint">@${esc(by.handle)}</div></div></div>
      <div class="ar-au-stats">${stat(by.successRate != null ? pct(by.successRate, false, 0) : '–', 'Accuracy')}${stat(by.rank ? '#' + by.rank : '–', 'Rank')}${stat(by.kScore != null ? by.kScore : '–', 'K score')}</div>
      <div class="ar-au-btns">${t.mine ? '' : '<button class="cm-btn ink sm" id="ar-follow">Follow</button>'}
        <a class="cm-btn sm" href="${KC.profileUrl(by.handle)}">View profile</a></div>`;
    const f = $('ar-follow');
    if (!f) return;
    f.disabled = true;
    KC.api('/api/users/' + encodeURIComponent(by.handle), { auth: KC.signedIn() })
      .then(u => { f.dataset.on = u.youFollow ? '1' : ''; }).catch(() => {})
      .then(() => { f.disabled = false; KC.follow(f, by.handle); });
  }

  function renderUpdates(t) {
    const el = $('ar-r-updates'), ups = t.updates || [];
    if (!ups.length && !t.mine) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<div class="ar-up-hd"><h2>Updates</h2>${t.mine ? '<button class="cm-btn sm" id="ar-up-add">Add an update</button>' : ''}</div>
      ${ups.length ? ups.map(u => `<div class="ar-up"><div class="ar-up-d">${date(u.createdAt)}${u.priceAt ? ` · ${esc(t.symbol)} at ${money(u.priceAt)}` : ''}</div>
        <div class="ar-up-b">${KC.linkify(u.body).replace(/\n/g, '<br>')}</div></div>`).join('')
        : '<p class="cm-hint">Add dated notes as the story plays out: earnings, news, or why you still hold your view.</p>'}`;
    const add = $('ar-up-add');
    if (!add) return;
    add.addEventListener('click', () => {
      const m = KC.modal(`<div class="cm-dialog-hd"><div><div class="cm-h3">Add an update</div>
          <p class="cm-sub ar-dlg-p">Updates are dated and permanent.</p></div>${KC.X}</div>
        <textarea class="cm-textarea" id="ar-up-in" maxlength="${(t.limits && t.limits.update) || 1000}" rows="5" placeholder="What changed?"></textarea>
        <div class="cm-err" id="ar-up-err"></div>
        <div class="ar-dlg-btns"><button class="cm-btn" data-close>Cancel</button><button class="cm-btn ink" id="ar-up-go">Post update</button></div>`);
      m.el.querySelector('#ar-up-go').addEventListener('click', async e => {
        const b = m.el.querySelector('#ar-up-in').value.trim(), err = m.el.querySelector('#ar-up-err');
        if (!b) { err.textContent = 'Write something first.'; return; }
        e.target.disabled = true;
        try {
          const u = await KC.api(`/api/theses/${t.id}/updates`, { method: 'POST', body: { body: b, confirm: true } });
          t.updates = (t.updates || []).concat([u]); m.close(); renderUpdates(t); KC.toast('Update posted');
        } catch (x) { err.textContent = KC.errMsg(x); e.target.disabled = false; }
      });
    });
  }

  // ── Route ──
  const id = parseInt(params.get('id'), 10);
  if (id) read(id); else compose();
})();
