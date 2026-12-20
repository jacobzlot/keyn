/**
 * KEYN brokerage linking – keyn-brokers.js (load after keyn-account.js and keyn-partials.js)
 * Styles: css/keyn-brokers.css
 *
 * Portfolio page (#pp-list): "Link brokerage" button, a status line for linked accounts, a sync
 * when the page opens with data older than a few hours, and the return from the SnapTrade
 * portal (?linked=1), which syncs and pulls the new holdings into this device.
 * Settings page (#kb-settings): linked accounts with Refresh, Reconnect and Disconnect.
 *
 * window.KEYNBrokers = { linkedCash, state, connect(opts) }; 'keyn:brokers' fires on every update.
 * Nothing shows unless /api/config says brokers.live.
 */
(function () {
  'use strict';

  const A = window.KEYNAccount;
  const $ = id => document.getElementById(id);
  const page = $('kb-settings') ? 'settings' : ($('pp-list') ? 'portfolio' : null);
  if (!A || !page) return;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const money = v => (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const BEFORE_KEY = 'keyn_brokers_before';

  const api = window.KEYNBrokers = { linkedCash: 0, state: null, connect };
  let state = null, hidden = true, busy = false, linking = false, message = null, msgTimer = null;

  function publish(st) {
    state = api.state = st;
    api.linkedCash = (st && st.linkedCash) || 0;
    window.dispatchEvent(new CustomEvent('keyn:brokers', { detail: st }));
    render();
  }

  function note(text, isError, keep) {
    message = text ? { text, isError: !!isError } : null;
    clearTimeout(msgTimer);
    if (text && !keep) msgTimer = setTimeout(() => { message = null; render(); }, 8000);
    render();
  }

  function ago(iso) {
    if (!iso) return '';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 90) return 'just now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  // ── Dialog ───────────────────────────────────────────────────────────────
  function dialog({ title, text, ok, cancel = 'Not now', danger = false }) {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'kb-overlay';
      wrap.innerHTML = `<div class="kb-dialog" role="dialog" aria-modal="true" aria-labelledby="kb-dlg-title">
          <div class="kb-dlg-title" id="kb-dlg-title">${esc(title)}</div>
          <p class="kb-dlg-text">${esc(text)}</p>
          <div class="kb-dlg-btns">
            <button type="button" class="kb-dlg-cancel">${esc(cancel)}</button>
            <button type="button" class="kb-dlg-ok${danger ? ' danger' : ''}">${esc(ok)}</button>
          </div></div>`;
      const done = v => { document.removeEventListener('keydown', onKey); wrap.remove(); resolve(v); };
      const onKey = e => { if (e.key === 'Escape') done(false); };
      wrap.addEventListener('click', e => { if (e.target === wrap) done(false); });
      wrap.querySelector('.kb-dlg-cancel').addEventListener('click', () => done(false));
      wrap.querySelector('.kb-dlg-ok').addEventListener('click', () => done(true));
      document.addEventListener('keydown', onKey);
      document.body.appendChild(wrap);
      requestAnimationFrame(() => { wrap.classList.add('open'); wrap.querySelector('.kb-dlg-ok').focus(); });
    });
  }

  async function signInPrompt() {
    if (await dialog({ title: 'Sign in to link a brokerage', ok: 'Sign in',
      text: 'Link Robinhood, Schwab, Fidelity and more, and your real holdings show up here on their own. Access is read-only.' })) {
      location.href = 'login.html';
    }
  }

  async function upgradePrompt() {
    if (await dialog({ title: 'Part of Keyn Unlocked', ok: 'See plans',
      text: 'Linking a brokerage is included with Keyn Unlocked. Your holdings stay in sync with no typing.' })) {
      location.href = 'pricing.html';
    }
  }

  function handle(e) {
    if (e.status === 401) return signInPrompt();
    if (e.status === 402) return upgradePrompt();
    if (e.code === 'brokers_off') { state = null; hidden = true; render(); return; }
    note(e.message || 'Something went wrong. Try again.', true);
  }

  // ── Actions ──────────────────────────────────────────────────────────────
  async function connect(opts = {}) {
    if (!A.hasSession()) return signInPrompt();
    const re = opts.reconnect && state && state.connections.find(c => c.id === opts.reconnect);
    const ok = await dialog(re
      ? { title: `Reconnect ${re.broker}`, ok: 'Continue', cancel: 'Cancel',
          text: `Sign in to ${re.broker} again so your holdings keep updating.` }
      : { title: 'Link a brokerage', ok: 'Continue', cancel: 'Cancel',
          text: "You'll sign in to your broker through SnapTrade, our connection partner. KEYN gets read-only " +
                "access to your holdings and balances. We never see your broker password and can't place trades." });
    if (!ok) return;
    try {
      const r = await A.api('/api/brokers/connect', { method: 'POST',
        body: { returnTo: page, reconnect: opts.reconnect || undefined, broker: opts.broker || undefined } });
      try { sessionStorage.setItem(BEFORE_KEY, String(state ? state.connections.length : 0)); } catch (e) { /* ignore */ }
      location.href = r.url;
    } catch (e) { handle(e); }
  }

  async function pullIf(st) {
    if (st && st.changed) await A.pull().catch(() => {});
  }

  async function refresh(opts = {}) {
    if (busy) return;
    busy = true; render();
    try {
      const st = await A.api('/api/brokers/refresh', { method: 'POST', body: opts.ifStale ? { ifStale: true } : {} });
      publish(st);
      await pullIf(st);
      if (!opts.quiet && st.syncError) note(st.syncError, true);
    } catch (e) { if (!opts.quiet) handle(e); }
    finally { busy = false; render(); }
  }

  // Back from the SnapTrade portal: sync until the new connection's holdings are in (SnapTrade
  // can take a little while to read a new account the first time).
  async function afterLink() {
    let before = 0;
    try { before = +(sessionStorage.getItem(BEFORE_KEY) || 0); sessionStorage.removeItem(BEFORE_KEY); } catch (e) { /* ignore */ }
    linking = true; busy = true; render();
    const waits = [0, 5000, 10000, 20000, 40000];
    for (let i = 0; i < waits.length; i++) {
      if (waits[i]) await sleep(waits[i]);
      let st;
      try { st = await A.api('/api/brokers/refresh', { method: 'POST', body: {} }); }
      catch (e) { if (e.status === 429 || e.status === 502) continue; handle(e); break; }
      publish(st);
      await pullIf(st);
      if (!st.pending && !st.busy && (st.connections.length > before || i >= 1)) break;
    }
    linking = false; busy = false;
    if (state && !state.connections.length) note('No brokerage was linked.');
    else if (state && state.syncError) note(state.syncError, true);
    render();
  }

  async function disconnect(id) {
    const c = state && state.connections.find(x => x.id === id);
    if (!c) return;
    if (!await dialog({ title: `Disconnect ${c.broker}?`, ok: 'Disconnect', cancel: 'Cancel', danger: true,
      text: 'Its holdings will be removed from your portfolio. You can link it again any time.' })) return;
    try {
      const st = await A.api('/api/brokers/connections/' + encodeURIComponent(id), { method: 'DELETE' });
      publish(st);
      await A.pull().catch(() => {});
      note(`${c.broker} disconnected.`);
    } catch (e) { handle(e); }
  }

  // ── Rendering ────────────────────────────────────────────────────────────
  function statusText() {
    if (linking) return 'Syncing your holdings…';
    if (busy) return 'Syncing…';
    if (!state || !state.connections.length) return '';
    if (state.pending) return 'Reading your accounts…';
    return state.syncedAt ? 'Synced ' + ago(state.syncedAt) : 'Not synced yet';
  }

  function renderPortfolio() {
    const hdr = document.querySelector('.pp-pos-hdr'), add = $('pp-add-btn');
    if (!hdr || !add) return;
    let btn = $('kb-link-btn'), strip = $('kb-strip'), empty = $('kb-empty-link');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.id = 'kb-link-btn'; btn.className = 'kb-link-btn'; btn.textContent = 'Link brokerage';
      btn.addEventListener('click', () => connect());
      hdr.insertBefore(btn, add);
      strip = document.createElement('div');
      strip.id = 'kb-strip'; strip.className = 'kb-strip';
      strip.addEventListener('click', e => {
        const b = e.target.closest('[data-kb]');
        if (!b) return;
        if (b.dataset.kb === 'refresh') refresh();
        if (b.dataset.kb === 'reconnect') connect({ reconnect: b.dataset.id });
      });
      hdr.after(strip);
      const cta = $('pp-empty-btn');
      if (cta) {
        empty = document.createElement('button');
        empty.type = 'button'; empty.id = 'kb-empty-link'; empty.className = 'kb-empty-link';
        empty.textContent = 'Or link a brokerage';
        empty.addEventListener('click', () => connect());
        cta.after(empty);
      }
    }
    btn.hidden = hidden; if (empty) empty.hidden = hidden;
    const conns = (state && state.connections) || [];
    const show = !hidden && (conns.length || busy || message);
    strip.hidden = !show;
    if (!show) return;
    const off = conns.find(c => c.disabled);
    const names = conns.map(c => esc(c.broker)).join(', ');
    strip.innerHTML =
      (names ? `<span class="kb-strip-names">${names}</span>` : '') +
      (message ? `<span class="kb-strip-msg${message.isError ? ' err' : ''}">${esc(message.text)}</span>`
               : `<span class="kb-strip-time">${esc(statusText())}</span>`) +
      `<span class="kb-strip-acts">` +
      (off && !busy ? `<button type="button" data-kb="reconnect" data-id="${esc(off.id)}">Reconnect</button>` : '') +
      (conns.length && !busy ? `<button type="button" data-kb="refresh">Refresh</button>` : '') +
      (conns.length ? `<a href="settings.html#kb-settings">Manage</a>` : '') + `</span>`;
  }

  function accountLine(a) {
    const bits = [esc([a.name, a.number].filter(Boolean).join(' '))];
    bits.push(`${a.positions} holding${a.positions === 1 ? '' : 's'}`);
    if (a.value != null) bits.push(money(a.value));
    return `<div class="kb-acct">${bits.join(' · ')}${a.error ? `<span class="kb-acct-err">${esc(a.error)}</span>` : ''}</div>`;
  }

  function renderSettings() {
    const card = $('kb-settings');
    card.hidden = hidden;
    if (hidden) return;
    const head = `<div class="sp-eyebrow">Brokerages</div><h2 class="sp-title">Linked accounts</h2>
      <p class="sp-text">Link Robinhood, Schwab, Fidelity and more. Your holdings show in your portfolio and update on their own. Access is read-only.</p>`;
    if (!A.hasSession()) {
      card.innerHTML = head + `<div class="sp-actions"><a class="sp-btn primary" href="login.html">Sign in to link a brokerage</a></div>`;
      return;
    }
    const conns = (state && state.connections) || [];
    const list = conns.map(c => `<div class="kb-conn">
        <div class="kb-conn-top">
          <div><div class="kb-conn-name">${esc(c.broker)}</div>
            <div class="kb-conn-sub${c.disabled ? ' err' : ''}">${c.disabled ? 'Needs to be reconnected' : esc(statusText())}</div></div>
          <div class="kb-conn-acts">
            ${c.disabled ? `<button type="button" class="kb-btn" data-kb="reconnect" data-id="${esc(c.id)}">Reconnect</button>` : ''}
            <button type="button" class="kb-btn danger" data-kb="disconnect" data-id="${esc(c.id)}">Disconnect</button>
          </div>
        </div>
        ${c.accounts.length ? c.accounts.map(accountLine).join('') : `<div class="kb-acct">${state.pending ? 'Reading your accounts…' : 'No investment accounts found'}</div>`}
      </div>`).join('');
    const cash = state && state.linkedCash ? `<p class="sp-note">Cash in linked accounts: ${money(state.linkedCash)}</p>` : '';
    const msg = message ? `<p class="kb-note${message.isError ? ' err' : ''}">${esc(message.text)}</p>` : '';
    card.innerHTML = head + (list ? `<div class="kb-list">${list}</div>` : '') + msg +
      `<div class="sp-actions"><button type="button" class="sp-btn primary" data-kb="link"${busy ? ' disabled' : ''}>Link a brokerage</button>` +
      (conns.length ? `<button type="button" class="sp-btn" data-kb="refresh"${busy ? ' disabled' : ''}>${busy ? 'Syncing…' : 'Refresh now'}</button>` : '') +
      `</div>` + cash;
  }

  function render() {
    if (page === 'portfolio') renderPortfolio(); else renderSettings();
  }

  if (page === 'settings') {
    $('kb-settings').addEventListener('click', e => {
      const b = e.target.closest('[data-kb]');
      if (!b || b.disabled) return;
      const act = b.dataset.kb;
      if (act === 'link') connect();
      else if (act === 'refresh') refresh();
      else if (act === 'reconnect') connect({ reconnect: b.dataset.id });
      else if (act === 'disconnect') disconnect(b.dataset.id);
    });
  }

  // ── Start ────────────────────────────────────────────────────────────────
  async function start() {
    const cfg = await A.config();
    if (!(cfg && cfg.brokers && cfg.brokers.live)) return;
    hidden = false;
    render();
    if (!A.hasSession()) return;
    const q = new URLSearchParams(location.search);
    const back = q.has('linked') ? ([...q.values()].some(v => /error|fail|abandon|cancel/i.test(v)) ? 'failed' : 'ok') : null;
    if (back) history.replaceState(null, '', location.pathname + location.hash);
    try { publish(await A.api('/api/brokers')); }
    catch (e) { if (e.code === 'brokers_off') { hidden = true; render(); } return; }
    if (back === 'ok') return afterLink();
    if (back === 'failed') note('The brokerage was not linked.');
    if (state.connections.length && state.stale) refresh({ ifStale: true, quiet: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
