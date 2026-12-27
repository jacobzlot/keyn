/**
 * Keyn accounts – keyn-account.js (load before keyn-partials.js)
 *
 * Supabase Auth in the browser, loaded only when needed (vendor/supabase-*.js), plus:
 *   KEYNAccount.live()            accounts switched on (from /api/config, cached)
 *   KEYNAccount.hasSession()      a Supabase session is stored on this device (sync)
 *   KEYNAccount.client()          Promise<SupabaseClient>
 *   KEYNAccount.token()           Promise<access token | null>, refreshed when needed
 *   KEYNAccount.api(path, opts)   fetch JSON with the user's token; throws Error{status, code}
 *   KEYNAccount.me(force)         Promise</api/me | null>
 *   KEYNAccount.onChange(fn)      fn(event) on sign-in / sign-out / profile change
 *   KEYNAccount.signOut()         Promise; also clears this device's synced data
 *   KEYNAccount.afterSignIn()     Promise; call after a successful sign-in, before redirecting
 *
 * Synced data: keyn_portfolio, keyn_cash, keyn_shortlist, keyn_lists, keyn_goals and keyn_home stay in localStorage
 * (pages keep reading them as before) and are mirrored to the account, so they follow the
 * user to every device. Changes from another device arrive as a "storage" event.
 */
(function () {
  'use strict';

  const SDK = '/vendor/supabase-2.120.1.js';
  const CFG_KEY = 'keyn_cfg';
  const STORE_KEY = 'keyn-auth';
  const SESSION_ONLY = 'keyn_auth_session_only';
  const DEVICE_KEY = 'keyn_signed_in';
  const SYNC_KEYS = ['keyn_portfolio', 'keyn_cash', 'keyn_shortlist', 'keyn_lists', 'keyn_goals', 'keyn_home'];
  const BASE_KEY = 'keyn_sync_base';
  const AUTH_PAGE = /^\/(auth-callback|reset)\.html$/;

  const store = area => ({
    get(k) { try { return window[area].getItem(k); } catch (e) { return null; } },
    set(k, v) { try { window[area].setItem(k, v); } catch (e) { /* private mode / full */ } },
    del(k) { try { window[area].removeItem(k); } catch (e) { /* ignore */ } },
  });
  const ls = store('localStorage'), ss = store('sessionStorage');
  const readJSON = (s, dflt) => { try { const v = JSON.parse(s); return v == null ? dflt : v; } catch (e) { return dflt; } };

  // ── Config ───────────────────────────────────────────────────────────────
  let cfgP = null;
  const cachedCfg = () => readJSON(ls.get(CFG_KEY), null);
  function config() {
    if (!cfgP) {
      cfgP = fetch('/api/config', { headers: { Accept: 'application/json' } })
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(c => { ls.set(CFG_KEY, JSON.stringify(c)); return c; })
        .catch(() => cachedCfg() || { accounts: { live: false } });
    }
    return cfgP;
  }
  const live = () => { const c = cachedCfg(); return !!(c && c.accounts && c.accounts.live); };

  // ── Session storage: "Keep me logged in" off → this tab only ────────────
  // The PKCE verifier always goes to localStorage so an email link opened in a new tab works.
  const storage = {
    getItem: k => ss.get(k) || ls.get(k),
    setItem: (k, v) => {
      if (ls.get(SESSION_ONLY) === '1' && !/code-verifier$/.test(k)) { ss.set(k, v); ls.del(k); }
      else { ls.set(k, v); ss.del(k); }
    },
    removeItem: k => { ls.del(k); ss.del(k); },
  };
  function hasSession() {
    const s = readJSON(storage.getItem(STORE_KEY), null);
    return !!(s && s.refresh_token);
  }

  // ── Listeners ────────────────────────────────────────────────────────────
  const listeners = new Set();
  const emit = ev => listeners.forEach(fn => { try { fn(ev); } catch (e) { console.error(e); } });
  const setCookie = on => {
    document.cookie = DEVICE_KEY + '=' + (on ? '1; max-age=31536000' : '; max-age=0') + '; path=/; SameSite=Lax' +
      (location.protocol === 'https:' ? '; Secure' : '');
  };

  // ── Supabase client ──────────────────────────────────────────────────────
  function loadScript(src) {
    if (window.supabase && window.supabase.createClient) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => res(); s.onerror = () => rej(new Error('Could not load sign-in'));
      document.head.appendChild(s);
    });
  }
  let clientP = null;
  function client() {
    if (!clientP) {
      clientP = Promise.all([config(), loadScript(SDK)]).then(([c]) => {
        const a = c.accounts || {};
        if (!a.live) { const e = new Error('Accounts are not open yet'); e.code = 'accounts_off'; throw e; }
        const sb = window.supabase.createClient(a.supabaseUrl, a.anonKey, {
          auth: { storageKey: STORE_KEY, storage, flowType: 'pkce', persistSession: true,
                  autoRefreshToken: true, detectSessionInUrl: AUTH_PAGE.test(location.pathname) },
        });
        sb.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
            if (session) setCookie(true);
          }
          if (event === 'SIGNED_OUT') { meP = null; setCookie(!!ls.get(DEVICE_KEY)); }
          if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') { meP = null; emit(event); }
        });
        return sb;
      });
      clientP.catch(() => { clientP = null; });
    }
    return clientP;
  }

  async function token() {
    if (!hasSession()) return null;
    const sb = await client();
    const { data } = await sb.auth.getSession();     // refreshes an expired access token
    return data && data.session ? data.session.access_token : null;
  }

  // ── API ──────────────────────────────────────────────────────────────────
  async function api(path, opts = {}) {
    const { method = 'GET', body, auth = true, signal, keepalive } = opts;
    const headers = { Accept: 'application/json' };
    const raw = body instanceof Blob;   // a file goes as it is, anything else as JSON
    if (body !== undefined) headers['Content-Type'] = raw ? body.type || 'application/octet-stream' : 'application/json';
    if (auth) {
      const t = await token().catch(() => null);
      if (t) headers.Authorization = 'Bearer ' + t;
    }
    const r = await fetch(path, { method, headers, signal, keepalive, credentials: 'same-origin',
                                  body: body === undefined || raw ? body : JSON.stringify(body) });
    let d = null;
    try { d = await r.json(); } catch (e) { /* empty body */ }
    if (!r.ok) {
      const err = new Error((d && d.error) || ('Request failed (' + r.status + ')'));
      err.status = r.status; err.code = d && d.code; err.data = d;
      if (err.code === 'mfa_required') emit('MFA_REQUIRED');
      if (err.code === 'session_expired') emit('SESSION_EXPIRED');
      throw err;
    }
    return d;
  }

  let meP = null;
  function me(force) {
    if (!hasSession()) return Promise.resolve(null);
    if (!meP || force) {
      meP = api('/api/me').catch(e => { meP = null; if (e.status === 401 || e.status === 403) return null; throw e; });
    }
    return meP;
  }

  // ── Sync ─────────────────────────────────────────────────────────────────
  // base[key] = JSON last known to match the server. A key is "edited here" when local != base.
  const norm = raw => raw == null ? null : JSON.stringify(readJSON(raw, raw));
  const base = () => readJSON(ls.get(BASE_KEY), {});
  const setBase = b => ls.set(BASE_KEY, JSON.stringify(b));
  // Linked brokerage holdings ("source": "broker") come from the server only, one per account and
  // ticker: a local copy is never merged back in (it may be one the broker no longer reports).
  const posKey = x => x && (x.source === 'broker' ? 'broker:' + x.accountId + ':' + x.ticker : x.ticker);
  const byTicker = (a, b) => {
    const out = Array.isArray(a) ? a.slice() : [], have = new Set(out.map(posKey));
    (Array.isArray(b) ? b : []).forEach(x => {
      if (x && x.ticker && x.source !== 'broker' && !have.has(posKey(x))) { out.push(x); have.add(posKey(x)); }
    });
    return out;
  };
  function merge(key, server, local) {
    if (key === 'keyn_cash') return server != null && Number(server) ? server : local;
    if (key === 'keyn_home') return ((local && local.at) || 0) > ((server && server.at) || 0) ? local : server;   // home page: the latest edit
    if (key === 'keyn_goals') return [...new Set([...(server || []), ...(local || [])])];
    if (key === 'keyn_lists') {   // named lists: the server's copy of a list wins, lists made only here are added
      const out = Array.isArray(server) ? server.slice() : [], have = new Set(out.map(l => l && l.id));
      (Array.isArray(local) ? local : []).forEach(l => { if (l && l.id && !have.has(l.id)) { out.push(l); have.add(l.id); } });
      return out;
    }
    return byTicker(server, local);   // portfolio, old shortlist: server's positions win, local-only ones added
  }
  function writeLocal(key, value) {
    const oldValue = ls.get(key);
    const newValue = value == null ? null : (typeof value === 'string' ? value : JSON.stringify(value));
    if (newValue == null) ls.del(key); else ls.set(key, newValue);
    try { window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage })); }
    catch (e) { /* old browsers */ }
  }

  let syncing = null;
  async function pull() {
    if (!hasSession()) return;
    const d = await api('/api/me/state');
    const st = (d && d.state) || {}, b = base(), push = {};
    SYNC_KEYS.forEach(k => {
      const L = norm(ls.get(k)), S = st[k] ? JSON.stringify(st[k].value) : null, B = b[k] == null ? null : b[k];
      if (L === S) { b[k] = S; return; }
      if (S == null) { if (L != null) push[k] = L; return; }
      if (L == null || L === B) { writeLocal(k, st[k].value); b[k] = S; return; }
      if (S === B) { push[k] = L; return; }
      const m = merge(k, st[k].value, readJSON(L, null));     // both changed (or first sign-in here)
      writeLocal(k, m); push[k] = JSON.stringify(m);
    });
    setBase(b);
    if (Object.keys(push).length) await send(push);
  }
  async function send(changed, keepalive) {
    const payload = {};
    Object.keys(changed).forEach(k => { payload[k] = { value: changed[k] == null ? null : JSON.parse(changed[k]) }; });
    await api('/api/me/state', { method: 'PUT', body: payload, keepalive });
    const b = base();
    Object.keys(changed).forEach(k => { b[k] = changed[k]; });
    setBase(b);
  }
  function pushChanges(keepalive) {
    if (!hasSession() || syncing) return;
    const b = base(), changed = {};
    SYNC_KEYS.forEach(k => { const L = norm(ls.get(k)); if (L !== (b[k] == null ? null : b[k]) && !(L == null && b[k] == null)) changed[k] = L; });
    if (!Object.keys(changed).length) return;
    syncing = send(changed, keepalive).catch(() => { /* retried next tick */ }).finally(() => { syncing = null; });
  }
  function startSync() {
    if (!hasSession() || startSync.on) return;
    startSync.on = true;
    syncing = pull().catch(() => {}).finally(() => { syncing = null; });
    setInterval(() => { if (!document.hidden) pushChanges(); }, 4000);
    addEventListener('pagehide', () => pushChanges(true));
    document.addEventListener('visibilitychange', () => { if (document.hidden) pushChanges(true); else pull().catch(() => {}); });
  }

  // ── Sign in / out ────────────────────────────────────────────────────────
  async function afterSignIn() {
    setCookie(true);
    ls.set(DEVICE_KEY, '1');
    meP = null;
    try { await pull(); } catch (e) { /* the next page retries */ }
    emit('SIGNED_IN');
  }
  async function signOut(opts = {}) {
    const had = hasSession();
    try {
      if (hasSession()) {
        pushChanges();
        if (syncing) await syncing;
        const sb = await client();
        await sb.auth.signOut({ scope: opts.everywhere ? 'global' : 'local' });
      }
    } catch (e) { /* signed out locally below either way */ }
    storage.removeItem(STORE_KEY);
    // An account's data lives on the server, so it leaves this device; a device-only visitor keeps theirs
    if (had) {
      [...SYNC_KEYS, BASE_KEY].forEach(k => ls.del(k));
      // chart drawings saved to the account (tech-keep.js); ones that could not be sent yet stay
      const M = 'keyn.tx.drawn:'; try { Object.keys(localStorage).filter(k => k.startsWith(M)).forEach(k => { if (!(readJSON(ls.get(k), null) || {}).dirty) ls.del('keyn.tx.draw:' + k.slice(M.length)); ls.del(k); }); } catch (e) { /* storage blocked */ }
    }
    [DEVICE_KEY, SESSION_ONLY].forEach(k => ls.del(k));
    setCookie(false);
    meP = null;
    emit('SIGNED_OUT');
  }

  // Same-origin /api/ calls made with plain fetch (stock page, technicals, screener) carry the
  // user's token too, so the server can apply their plan. Calls that set Authorization are left alone.
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const u = new URL(url, location.href);
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      if (u.origin === location.origin && u.pathname.startsWith('/api/') && u.pathname !== '/api/config' && !h.has('Authorization') && hasSession()) {
        const t = await token().catch(() => null);
        if (t) { h.set('Authorization', 'Bearer ' + t); init = Object.assign({}, init, { headers: h }); }
      }
    } catch (e) { /* fall through to a plain request */ }
    return nativeFetch(input, init);
  };

  window.KEYNAccount = {
    live, config, client, token, api, me, hasSession, afterSignIn, signOut,
    keepSignedIn(on) { if (on) ls.del(SESSION_ONLY); else ls.set(SESSION_ONLY, '1'); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    pull, sync: pushChanges,
  };

  // A 2FA-protected account seen with a one-factor session (2FA was just turned on elsewhere): ask for the code.
  listeners.add(ev => {
    if (ev === 'MFA_REQUIRED' && !/^\/login\.html$/.test(location.pathname)) {
      location.href = '/login.html?mfa=1&next=' + encodeURIComponent(location.pathname + location.search);
    }
  });

  // Refresh the cached config in the background (so live() is right next time), then sync.
  config();
  if (hasSession()) {
    setCookie(true);
    const go = () => startSync();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  }
})();
