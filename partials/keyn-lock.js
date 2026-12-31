/*
 * keyn-lock.js — the locked state for paid features (window.KeynLock).
 *
 * The server enforces every paid feature (features/plans.py); this only draws what a free
 * user sees instead: a clean card with an upgrade link, never a broken section.
 *
 *   KeynLock.paid('technicals')            true when that feature needs a paid plan right now
 *   await KeynLock.has('technicals')       true when this visitor can use it
 *   KeynLock.isLocked(err)                 true for a 401/402 from a gated endpoint
 *   KeynLock.html({ feature, title, body, compact, preview, account })   markup for the locked state
 *                                          (account: needs a free account rather than a plan)
 *   KeynLock.mount(el, opts)               el.innerHTML = KeynLock.html(opts)
 *
 * Needs partials/keyn-account.js first. Styles are injected once (class prefix "kl-").
 */
(function () {
  'use strict';
  if (window.KeynLock) return;

  const PLAN = 'Keyn Unlocked';
  const COPY = {
    technicals: ['Technical analysis is part of Keyn Unlocked',
      'A chart to draw on, a guide that teaches you to read it, 26 studies, price levels and the backtested technical rating.'],
    full_history: ['Full history is part of Keyn Unlocked',
      'Free shows the last 5 years. Unlock every year we have for financials, earnings and metrics.'],
    forward_pe: ['Forward P/E is part of Keyn Unlocked',
      'What a share is worth on the profit analysts expect next.'],
    ownership_full: ['Full ownership data is part of Keyn Unlocked',
      'Every insider trade and fund position, how holdings changed quarter by quarter, and filters by role, trade type and holder.'],
    advanced_screener: ['Saved screens and alerts are part of Keyn Unlocked',
      'Save your screens to your account, use the extra filters and get told when a new stock matches.'],
    portfolio_analytics: ['Portfolio analytics are part of Keyn Unlocked',
      'See your sector exposure, your return against the S&P 500, dividend income and how much risk you carry.'],
    broker_link: ['Brokerage linking is part of Keyn Unlocked',
      'Connect Robinhood, Schwab, Fidelity and more, read-only, and see your real holdings here.'],
  };

  const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/></svg>';
  const USER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6"/></svg>';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const A = () => window.KEYNAccount;

  function cfg() {
    try { return JSON.parse(localStorage.getItem('keyn_cfg') || 'null'); } catch (e) { return null; }
  }
  let cfgNow = null;
  if (A() && A().config) A().config().then(c => { cfgNow = c; }).catch(() => {});

  function paid(feature) {
    const c = cfgNow || cfg();
    const b = c && c.billing;
    return !!(b && b.paywall && Array.isArray(b.paid) && b.paid.includes(feature));
  }

  async function has(feature) {
    const c = A() && A().config ? await A().config().catch(() => null) : null;
    if (c) cfgNow = c;
    if (!paid(feature)) return true;
    const me = A() && A().me ? await A().me().catch(() => null) : null;
    return !!(me && me.entitlements && me.entitlements[feature]);
  }

  const isLocked = e => !!e && (e.status === 402 || e.code === 'upgrade_required' || (e.status === 401 && !(A() && A().hasSession && A().hasSession())));

  function html(o = {}) {
    const [t, b] = COPY[o.feature] || [`This is part of ${PLAN}`, ''];
    const title = o.title || t, body = o.body != null ? o.body : b;
    const signedIn = !!(A() && A().hasSession && A().hasSession());
    const back = encodeURIComponent(location.pathname + location.search);
    const go = `pricing.html?from=${encodeURIComponent(o.feature || '')}`;
    const login = `login.html?next=${back}`;
    if (o.compact) {
      return `<div class="kl kl-compact" role="note">${LOCK}<div class="kl-t"><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}</div>
        <a class="kl-btn kl-pri" href="${go}">See ${PLAN}</a></div>`;
    }
    // account: the thing needs a free account, not a plan (signed-out visitors)
    const acts = o.account
      ? `<a class="kl-btn kl-pri" href="signup.html?next=${back}">Create a free account</a><a class="kl-btn" href="${login}">Log in</a>`
      : `<a class="kl-btn kl-pri" href="${go}">See ${PLAN}</a>${signedIn ? '' : `<a class="kl-btn" href="${login}">Log in</a>`}`;
    return `<div class="kl${o.preview ? ' kl-over' : ''}${o.dark ? ' kl-dark' : ''}" role="note">${o.account ? USER : LOCK}<h3>${esc(title)}</h3>${body ? `<p>${esc(body)}</p>` : ''}
      <div class="kl-a">${acts}</div></div>`;
  }

  function mount(el, o) {
    if (!el) return;
    el.innerHTML = html(o);
    el.hidden = false;
  }

  const css = document.createElement('style');
  css.textContent = `
.kl{box-sizing:border-box;max-width:560px;margin:8px auto;padding:32px 28px;text-align:center;background:#fff;border:1px solid #e6e8ec;border-radius:14px;font-family:inherit;color:#101828}
.kl>svg{width:44px;height:44px;padding:11px;box-sizing:border-box;border-radius:12px;background:rgba(122,47,230,.09);fill:none;stroke:#7a2fe6;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.kl h3{margin:14px 0 0;font-size:18px;font-weight:700;letter-spacing:-.2px;line-height:1.3}
.kl p{margin:8px auto 0;max-width:440px;font-size:14px;line-height:1.55;color:#667085}
.kl-a{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:18px}
.kl-btn{display:inline-flex;align-items:center;justify-content:center;height:38px;padding:0 16px;border-radius:10px;border:1px solid #d0d5dd;background:#fff;color:#101828;font-size:14px;font-weight:600;text-decoration:none;white-space:nowrap}
.kl-btn:hover{background:#f8f9fb}
.kl-btn.kl-pri{background:#101828;border-color:#101828;color:#fff}
.kl-btn.kl-pri:hover{background:#344054}
.kl-compact{display:flex;align-items:center;gap:14px;max-width:none;margin:12px 0 0;padding:14px 16px;text-align:left;background:#f8f9fb;border-color:#eaecf0}
.kl-compact>svg{flex:none;width:36px;height:36px;padding:8px}
.kl-compact .kl-t{flex:1;min-width:0;font-size:13.5px;line-height:1.45;color:#667085}
.kl-compact .kl-t b{display:block;color:#101828;font-size:14px}
.kl-compact .kl-btn{height:34px;font-size:13px}
.kl-over{margin:0 auto}
.kl-dark{background:#111418;border-color:rgba(255,255,255,.12);color:#f2f4f7}
.kl-dark>svg{background:rgba(183,148,255,.16);stroke:#b794ff}
.kl-dark p{color:#98a2b3}
.kl-dark .kl-btn{background:transparent;border-color:rgba(255,255,255,.22);color:#f2f4f7}
.kl-dark .kl-btn:hover{background:rgba(255,255,255,.06)}
.kl-dark .kl-btn.kl-pri{background:#f2f4f7;border-color:#f2f4f7;color:#101828}
.kl-dark .kl-btn.kl-pri:hover{background:#fff}
.tx-locked{padding:72px 16px}
@media (max-width:600px){.kl{padding:26px 18px}.kl-compact{flex-wrap:wrap}.kl-compact .kl-btn{width:100%}}`;
  document.head.appendChild(css);

  window.KeynLock = { paid, has, isLocked, html, mount, COPY, PLAN };
})();
