/* What the Technicals chart keeps with the visitor's account: drawings, and price alerts.
     KeynKeep.start({ drawn(sym), alerts(state) })     while the page is open; stop() when it closes
     KeynKeep.open(sym), changed(sym)                  a chart of this stock opened; something was drawn on it
     KeynKeep.add(sym, price), remove(id), seen()      alerts; add and remove reject with a message to show
     KeynKeep.state                                    { on: signed in, list, checking, email, sad }
   Drawings always live in this browser first (keyn.tx.draw:<symbol>, written by tech-chart.js) and are sent on from there, so the
   chart never waits for the network, and without an account nothing else happens. keyn.tx.drawn:<symbol> says which saved copy
   they come from: { u: whose, rev, dirty: not sent yet }. Drawn on two devices at once: both sets are kept. (features/charts.py) */
(() => {
  'use strict';
  const DRAW = 'keyn.tx.draw:', MARK = 'keyn.tx.drawn:', acc = () => window.KEYNAccount, signed = () => !!(acc() && acc().hasSession());
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  let hooks = null;

  // ── Drawings ─────────────────────────────────────────────────────────────
  // What one looks like, whatever order its parts are stored in
  const sig = s => JSON.stringify([s.k, s.c, s.w || 2, s.d ? 1 : 0, s.txt || '', s.p.map(q => [q.t, q.v])]), sigs = a => a.map(sig).join();
  const local = sym => { const a = read(DRAW + sym, []); return Array.isArray(a) ? a.filter(s => s && Array.isArray(s.p)) : []; };
  function put(sym, shapes) { if (sigs(shapes) === sigs(local(sym))) return true; const ok = write(DRAW + sym, shapes.length ? shapes : null); if (ok && hooks) hooks.drawn(sym); return ok; }
  const both = (a, b) => { const have = new Set(a.map(sig)); return [...a, ...b.filter(s => !have.has(sig(s)))]; };
  async function who() { try { const t = await acc().token(); return t ? JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub : null; } catch (e) { return null; } }
  const url = sym => `/api/drawings/${encodeURIComponent(sym)}`, jobs = {}, job = sym => jobs[sym] || (jobs[sym] = { busy: false, again: false, timer: 0, fails: 0 });

  // Bring the two copies together: fetch the saved one when it may be newer, then send ours if it has something new
  async function sync(sym, fetchFirst, last) {
    const j = job(sym); clearTimeout(j.timer); j.timer = 0; if (!signed()) return; if (j.busy) { j.again = true; return; } j.busy = true; j.again = false;
    try {
      const u = await who(); if (!u) return; let m = read(MARK + sym, null); if (m && m.u !== u) { m = null; put(sym, []); }   // someone else's, from before
      if (fetchFirst || !m || m.rev == null) meet(sym, u, await acc().api(url(sym)));
      for (let k = 0; k < 4 && (m = read(MARK + sym, null)) && m.dirty; k++) {
        const now = local(sym), was = sigs(now);
        try { const r = await acc().api(url(sym), { method: 'PUT', body: { shapes: now, rev: m.rev }, keepalive: !!last }); write(MARK + sym, { u, rev: r.rev, dirty: sigs(local(sym)) !== was }); }
        catch (e) { if (e.code !== 'newer_copy') throw e; meet(sym, u, e.data); }
      }
      j.fails = 0;
    } catch (e) {   // kept in this browser meanwhile. Not a plan that saves, or too much drawn: no use asking again
      if (!e.status || e.status >= 500 || e.status === 429) { if (hooks && j.fails < 8) j.timer = setTimeout(() => sync(sym), Math.min(300, 10 * 2 ** j.fails++) * 1000 * (0.8 + Math.random() * 0.4)); }
    } finally { j.busy = false; if (j.again) sync(sym); }
  }
  function meet(sym, u, saved) {
    const m = read(MARK + sym, null), mine = local(sym), ours = m && m.u === u, theirs = saved.shapes || [];
    if (ours && m.dirty && m.rev === saved.rev) return;                       // only ours changed
    const all = ours && !m.dirty || !mine.length && !ours ? theirs : both(theirs, mine), dirty = sigs(all) !== sigs(theirs);
    if (put(sym, all)) write(MARK + sym, { u, rev: saved.rev, dirty });
  }
  function changed(sym) { if (!signed()) return; const m = read(MARK + sym, null); if (m) write(MARK + sym, { ...m, dirty: true });   // no mark yet: the first sync fetches and puts them together
     const j = job(sym); clearTimeout(j.timer); j.timer = setTimeout(() => sync(sym), 1000); }
  const flush = () => Object.keys(jobs).forEach(s => { if (jobs[s].timer) sync(s, false, true); });
  const onStore = e => { if (hooks && e.key && e.key.startsWith(DRAW)) hooks.drawn(e.key.slice(DRAW.length)); };   // drawn in another tab

  // ── Price alerts ─────────────────────────────────────────────────────────
  // Asked for once a minute while one is waiting and the page is in view
  const state = { on: false, ready: false, list: [], checking: true, email: false, sad: false }; let beat = 0, seq = 0;
  const tell = () => { if (hooks) hooks.alerts(state); };
  async function load() {
    clearTimeout(beat); const id = ++seq; state.on = signed(); if (!hooks) return; if (!state.on) { Object.assign(state, { list: [], ready: true, sad: false }); return tell(); } if (document.hidden) return;
    try { const d = await acc().api('/api/price-alerts'); if (id !== seq || !hooks) return; Object.assign(state, { list: d.alerts, checking: d.checking, email: d.email, ready: true, sad: false }); }
    catch (e) { if (id !== seq || !hooks) return; if (e.status === 401 || e.status === 402) { Object.assign(state, { on: e.status !== 401, list: [], ready: true }); return tell(); } state.sad = true; }
    tell(); beat = setTimeout(load, (state.list.some(a => !a.fired) || state.sad ? 60 : 300) * 1000 * (0.9 + Math.random() * 0.2));
  }
  async function add(symbol, price) { const a = await acc().api('/api/price-alerts', { method: 'POST', body: { symbol, price } }); seq++; state.list = [a, ...state.list]; tell(); load(); return a; }
  async function remove(id) { await acc().api(`/api/price-alerts/${id}`, { method: 'DELETE' }); seq++; state.list = state.list.filter(a => a.id !== id); tell(); load(); }
  function seen() { if (!state.list.some(a => a.fired && !a.seen)) return; state.list = state.list.map(a => a.fired ? { ...a, seen: true } : a); tell(); acc().api('/api/price-alerts/read', { method: 'POST' }).catch(() => { /* shown again next time */ }); }

  const onSee = () => { if (document.hidden) flush(); else load(); }; let off = null;
  window.KeynKeep = {
    state, open: sym => sync(sym, true), changed, add, remove, seen,
    start(h) { hooks = h; document.addEventListener('visibilitychange', onSee); addEventListener('pagehide', flush); addEventListener('storage', onStore); if (acc()) off = acc().onChange(ev => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') load(); }); load(); },
    stop() { flush(); hooks = null; clearTimeout(beat); document.removeEventListener('visibilitychange', onSee); removeEventListener('pagehide', flush); removeEventListener('storage', onStore); if (off) off(); off = null; },
  };
})();
