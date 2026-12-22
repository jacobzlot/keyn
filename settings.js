/* Keyn – settings.js: profile, privacy, subscription, security and account deletion (settings.html) */
(function () {
  'use strict';
  const A = window.KEYNAccount, $ = id => document.getElementById(id);
  const { esc, toast, modal, X, errMsg, date } = window.KC;
  let me = null;

  const ERR = {
    same_password: 'That is your current password. Choose a new one.',
    weak_password: 'Choose a stronger password: at least 8 characters with letters and numbers.',
    reauthentication_needed: 'For your security, log in again before changing your password.',
    email_exists: 'That email is already used by another account.',
    email_address_invalid: 'Enter a valid email address.',
    over_email_send_rate_limit: 'Too many emails. Try again in a few minutes.',
    mfa_verification_failed: 'That code didn\'t match. Check your app and try again.',
    insufficient_aal: 'For your security, log in again with your code first.',
  };
  const authErr = e => ERR[e && e.code] || (e && e.message) || 'Something went wrong. Try again.';
  const msg = (form, err, ok) => {
    const e = form.querySelector('.cm-err'), o = form.querySelector('.cm-ok');
    if (e) e.textContent = err || '';
    if (o) o.textContent = ok || '';
  };

  // ── Signed-out view ───────────────────────────────────────────────────────
  function showSignedOut() {
    $('st-out').hidden = false;
    if (!A.live()) {
      $('st-out-h').textContent = 'Accounts open soon';
      $('st-out-p').textContent = 'Profiles, subscriptions, linked brokerages and two-step verification arrive with accounts.';
      $('st-out-act').hidden = true;
    }
    $('st-clear').addEventListener('click', () => {
      if (!confirm('Remove your portfolio, cash balance, lists and home page layout from this browser?')) return;
      ['keyn_portfolio', 'keyn_cash', 'keyn_shortlist', 'keyn_lists', 'keyn_goals', 'keyn_home'].forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
      $('st-clear-msg').textContent = 'Cleared.';
    });
  }

  // ── Nav highlight ─────────────────────────────────────────────────────────
  function wireNav() {
    const links = [...document.querySelectorAll('.st-nav a[href^="#"]')];
    const secs = links.map(a => document.querySelector(a.getAttribute('href'))).filter(Boolean);
    const io = new IntersectionObserver(es => {
      es.forEach(e => {
        if (!e.isIntersecting) return;
        links.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id));
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    secs.forEach(s => io.observe(s));
    const kb = $('kb-settings');
    new MutationObserver(() => { $('st-nav-brokers').hidden = kb.hidden; }).observe(kb, { attributes: true, attributeFilter: ['hidden'] });
    $('st-nav-brokers').hidden = kb.hidden;
  }

  // ── Profile ───────────────────────────────────────────────────────────────
  function fillProfile() {
    $('st-name').value = me.displayName === me.handle ? '' : (me.displayName || '');
    $('st-name').placeholder = me.handle;
    $('st-handle').value = me.handle;
    $('st-bio').value = me.bio || '';
    $('st-bio-n').textContent = (me.bio || '').length + ' / 280';
    $('st-view').href = KC.profileUrl(me.handle);
    $('st-handle-pv').textContent = me.handle;
    $('st-who-av').outerHTML = KC.avatar(me, { link: false, size: 36 }).replace('class="cm-av"', 'class="cm-av" id="st-who-av"');
    $('st-who-nm').textContent = me.displayName || me.handle;
    $('st-who-em').textContent = me.email || '@' + me.handle;
  }
  function wireProfile() {
    const form = $('st-profile'), save = $('st-save');
    const val = () => ({ displayName: $('st-name').value.trim(), handle: $('st-handle').value.trim().toLowerCase().replace(/^@/, ''), bio: $('st-bio').value.trim() });
    const dirty = () => {
      const v = val();
      return v.handle !== me.handle || v.bio !== (me.bio || '') || v.displayName !== (me.displayName === me.handle ? '' : me.displayName || '');
    };
    let t = null;
    const onInput = () => {
      save.disabled = !dirty();
      $('st-profile-ok').textContent = '';
      $('st-bio-n').textContent = $('st-bio').value.length + ' / 280';
    };
    form.addEventListener('input', onInput);
    $('st-handle').addEventListener('input', () => {
      const h = val().handle, hint = $('st-handle-hint');
      clearTimeout(t);
      hint.className = 'cm-hint';
      $('st-handle-pv').textContent = h || me.handle;
      if (h === me.handle) { hint.textContent = '3 to 20 letters, numbers or _'; return; }
      if (!/^[a-z][a-z0-9_]{2,19}$/.test(h)) { hint.textContent = 'Start with a letter. 3 to 20 letters, numbers or _'; hint.className = 'cm-err'; return; }
      hint.textContent = 'Checking…';
      t = setTimeout(async () => {
        try {
          const r = await A.api('/api/handles/' + encodeURIComponent(h), { auth: false });
          if (val().handle !== h) return;
          hint.textContent = r.available ? `@${h} is available` : (r.reason || `@${h} is taken`);
          hint.className = r.available ? 'cm-ok' : 'cm-err';
        } catch (e) { hint.textContent = ''; }
      }, 350);
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (save.disabled) return;
      const v = val(), body = {};
      if (v.handle !== me.handle) body.handle = v.handle;
      body.displayName = v.displayName; body.bio = v.bio;
      save.disabled = true; $('st-profile-err').textContent = '';
      try {
        await A.api('/api/me', { method: 'PATCH', body });
        me = await A.me(true);
        fillProfile();
        $('st-profile-ok').textContent = 'Saved';
        $('st-handle-hint').textContent = '3 to 20 letters, numbers or _'; $('st-handle-hint').className = 'cm-hint';
      } catch (x) { $('st-profile-err').textContent = errMsg(x); save.disabled = false; }
    });
  }

  // ── Privacy ───────────────────────────────────────────────────────────────
  function wirePrivacy() {
    const pairs = [['st-anon', 'ratingsAnonymous']];
    pairs.forEach(([id, key]) => {
      const el = $(id);
      el.checked = !!(me.settings && me.settings[key]);
      el.addEventListener('change', async () => {
        el.disabled = true;
        try { await A.api('/api/me', { method: 'PATCH', body: { settings: { [key]: el.checked } } }); me.settings[key] = el.checked; toast('Saved'); }
        catch (x) { el.checked = !el.checked; toast(errMsg(x)); }
        el.disabled = false;
      });
    });
  }

  // ── Subscription ──────────────────────────────────────────────────────────
  const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const INCLUDES = {
    free: ['Keyn Score, financials and ownership on every stock', 'Screener and lists', 'Rate stocks and publish analysis', 'The leaderboard'],
    pro: ['Technical analysis', 'Full financial and ownership history', 'Portfolio analytics and brokerage linking', 'No ads'],
  };
  async function renderPlan() {
    const cfg = await A.config(), b = me.billing || { plan: 'free' };
    const paywall = cfg.billing && cfg.billing.paywall, billingLive = cfg.billing && cfg.billing.live;
    const pro = b.plan !== 'free';
    $('st-plan').innerHTML = esc(me.planName || (pro ? 'Keyn Unlocked' : 'Free'));
    let d = '';
    if (!pro) d = paywall ? 'Upgrade for technical analysis, full history, full ownership data, portfolio analytics, the advanced screener and no ads.' : 'Everything is free while Keyn is in beta.';
    else if (b.source === 'code') d = b.endsAt ? `Free access from a code until ${date(b.endsAt)}` : 'Free access from a code, with no end date';
    else if (b.source === 'admin') d = 'Complimentary access';
    else if (b.status === 'trialing') d = `Free trial${b.endsAt ? ' until ' + date(b.endsAt) : ''}`;
    else if (b.status === 'past_due') d = 'Your last payment didn\'t go through. Update your card to keep Keyn Unlocked.';
    else if (b.cancelAtPeriodEnd) d = `Ends ${b.endsAt ? date(b.endsAt) : 'at the end of this period'}`;
    else d = b.endsAt ? `Renews ${date(b.endsAt)}` : 'Active';
    $('st-plan-d').textContent = d;
    $('st-plan-card').classList.toggle('pro', pro);
    $('st-plan-incl').innerHTML = INCLUDES[pro ? 'pro' : 'free'].map(t => `<li>${TICK}${esc(t)}</li>`).join('');
    const act = [];
    if (!pro && (paywall || billingLive)) act.push('<a class="cm-btn brand" href="pricing.html">Upgrade to Keyn Unlocked</a>');
    else if (!pro) act.push('<a class="cm-btn" href="pricing.html">Compare plans</a>');
    if (b.hasCustomer && billingLive) act.push('<button class="cm-btn" type="button" id="st-portal">Manage billing</button>');
    $('st-plan-act').innerHTML = act.join('');
    const p = $('st-portal');
    if (p) p.addEventListener('click', async () => {
      p.disabled = true;
      try { const r = await A.api('/api/billing/portal', { method: 'POST' }); location.href = r.url; }
      catch (x) { toast(errMsg(x)); p.disabled = false; }
    });
  }
  function wireRedeem() {
    $('st-redeem').addEventListener('submit', async e => {
      e.preventDefault();
      const code = $('st-code').value.trim();
      $('st-redeem-err').textContent = ''; $('st-redeem-ok').textContent = '';
      if (!code) return;
      try {
        const r = await A.api('/api/billing/redeem', { method: 'POST', body: { code } });
        if (r.applied) {
          $('st-redeem-ok').textContent = 'Code applied. Enjoy Keyn Unlocked.';
          $('st-code').value = '';
          me = await A.me(true); renderPlan();
        } else {
          location.href = 'pricing.html?code=' + encodeURIComponent(code);
        }
      } catch (x) { $('st-redeem-err').textContent = errMsg(x); }
    });
  }

  // ── Security ──────────────────────────────────────────────────────────────
  function toggle(formId, open) {
    const f = $(formId);
    f.hidden = !open; msg(f);
    if (open) { const i = f.querySelector('input'); if (i) i.focus(); }
  }
  function wireSecurity(sb) {
    $('st-email').textContent = me.email || '';
    document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => toggle('st-' + b.dataset.open + '-form', true)));
    document.querySelectorAll('#security [data-cancel]').forEach(b => b.addEventListener('click', () => {
      const f = b.closest('form'); if (f.id === 'st-mfa-form') cancelEnroll(); else toggle(f.id, false);
    }));

    $('st-email-form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.currentTarget, v = $('st-email-new').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return msg(f, 'Enter a valid email address.');
      const { error } = await sb.auth.updateUser({ email: v }, { emailRedirectTo: location.origin + '/auth-callback.html?next=%2Fsettings.html' });
      if (error) return msg(f, authErr(error));
      msg(f, '', 'Check both inboxes. The change finishes when you confirm the link.');
    });

    $('st-password-form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.currentTarget, p1 = $('st-pw1').value, p2 = $('st-pw2').value;
      if (p1.length < 8) return msg(f, 'Use at least 8 characters.');
      if (p1 !== p2) return msg(f, 'The passwords don\'t match.');
      const btn = f.querySelector('[type=submit]'); btn.disabled = true;
      const { error } = await sb.auth.updateUser({ password: p1 });
      btn.disabled = false;
      if (error) {
        if (error.code === 'reauthentication_needed' || /reauthenticat/i.test(error.message || '')) return reauth('change your password');
        return msg(f, authErr(error));
      }
      $('st-pw1').value = $('st-pw2').value = '';
      msg(f, '', 'Password updated.');
    });

    $('st-out-all').addEventListener('click', async () => {
      if (!confirm('Sign out of Keyn on every device?')) return;
      await A.signOut({ everywhere: true });
      location.href = 'login.html';
    });
    renderMfa(sb);
  }

  let enrolling = null;
  async function renderMfa(sb) {
    const { data, error } = await sb.auth.mfa.listFactors();
    const verified = (!error && data && data.totp ? data.totp : []).filter(f => f.status === 'verified');
    const on = verified.length > 0;
    const st = $('st-mfa-status');
    st.textContent = on ? 'On' : 'Off'; st.classList.toggle('on', on);
    $('st-mfa-act').innerHTML = on
      ? '<button class="cm-btn sm" type="button" id="st-mfa-off">Turn off</button>'
      : '<button class="cm-btn ink sm" type="button" id="st-mfa-on">Set up</button>';
    if (on) $('st-mfa-off').addEventListener('click', () => disableMfa(sb, verified));
    else $('st-mfa-on').addEventListener('click', () => enroll(sb, data));
    if (!!me.mfa !== on) A.api('/api/me/security/refresh', { method: 'POST' }).then(() => A.me(true)).catch(() => {});
  }
  async function enroll(sb, factors) {
    // clear half-finished setups from earlier attempts
    for (const f of ((factors && factors.all) || []).filter(f => f.status !== 'verified')) {
      await sb.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
    }
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Keyn ' + new Date().toISOString().slice(0, 16) });
    if (error) { toast(authErr(error)); return; }
    enrolling = data.id;
    $('st-qr').src = data.totp.qr_code;
    $('st-secret').textContent = data.totp.secret;
    $('st-mfa-setup').hidden = false;
    $('st-mfa-code').value = ''; $('st-mfa-code').focus();
    const f = $('st-mfa-form');
    f.onsubmit = async e => {
      e.preventDefault();
      const code = $('st-mfa-code').value.replace(/\D/g, '');
      if (code.length !== 6) return msg(f, 'Enter the 6-digit code.');
      const btn = f.querySelector('[type=submit]'); btn.disabled = true;
      const r = await sb.auth.mfa.challengeAndVerify({ factorId: enrolling, code });
      btn.disabled = false;
      if (r.error) return msg(f, authErr(r.error));
      enrolling = null;
      $('st-mfa-setup').hidden = true;
      await A.api('/api/me/security/refresh', { method: 'POST' }).catch(() => {});
      me = await A.me(true);
      toast('Two-step verification is on');
      renderMfa(sb);
    };
  }
  async function cancelEnroll() {
    $('st-mfa-setup').hidden = true;
    if (enrolling) {
      const sb = await A.client();
      await sb.auth.mfa.unenroll({ factorId: enrolling }).catch(() => {});
      enrolling = null;
    }
  }
  async function disableMfa(sb, verified) {
    if (!confirm('Turn off two-step verification? Your account will only be protected by your password.')) return;
    for (const f of verified) {
      const { error } = await sb.auth.mfa.unenroll({ factorId: f.id });
      if (error) {
        if (error.code === 'insufficient_aal' || /aal2/i.test(error.message || '')) return reauth('turn off two-step verification');
        toast(authErr(error)); return;
      }
    }
    await A.api('/api/me/security/refresh', { method: 'POST' }).catch(() => {});
    await sb.auth.refreshSession().catch(() => {});
    me = await A.me(true);
    toast('Two-step verification is off');
    renderMfa(sb);
  }

  /** Some actions need a fresh login: sign out here and come back after. */
  function reauth(what) {
    const m = modal(`<div class="cm-dialog-hd"><div class="cm-h3">Log in again to ${esc(what)}</div>${X}</div>
      <p class="cm-sub" style="font-size:14.5px;line-height:1.5">For your security, this needs a recent login. You'll come straight back here.</p>
      <div class="cm-save" style="justify-content:flex-end"><button class="cm-btn" data-close>Cancel</button><button class="cm-btn ink" data-go>Log in again</button></div>`);
    m.el.querySelector('[data-go]').addEventListener('click', async () => {
      const back = location.pathname + location.hash;
      await A.signOut();
      location.href = 'login.html?next=' + encodeURIComponent(back);
    });
  }

  // ── Delete account ────────────────────────────────────────────────────────
  function wireDelete() {
    $('st-delete').addEventListener('click', () => {
      const m = modal(`<div class="cm-dialog-hd"><div class="cm-h3">Delete your Keyn account?</div>${X}</div>
        <form class="cm-form" novalidate>
          <p class="cm-sub" style="font-size:14.5px;line-height:1.5">This can't be undone. Your profile, follows, lists, synced portfolio and linked brokerages are removed and any subscription is canceled. Your ratings and analysis stay public as "Former member".</p>
          <div class="cm-field"><label for="st-del-c">Type DELETE to confirm</label><input id="st-del-c" class="cm-input" autocomplete="off" spellcheck="false"></div>
          <p class="cm-err" data-err></p>
          <div class="cm-save" style="justify-content:flex-end;margin-top:0"><button type="button" class="cm-btn" data-close>Cancel</button>
            <button class="cm-btn danger solid" data-go disabled>Delete account</button></div>
        </form>`);
      const inp = m.el.querySelector('#st-del-c'), go = m.el.querySelector('[data-go]');
      inp.addEventListener('input', () => { go.disabled = inp.value.trim() !== 'DELETE'; });
      m.el.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault();
        if (go.disabled) return;
        go.disabled = true;
        try {
          await A.api('/api/me', { method: 'DELETE', body: { confirm: 'DELETE' } });
          await A.signOut();
          location.href = '/?closed=1';
        } catch (x) {
          if (x.code === 'reauth_required') { m.close(); reauth('delete your account'); return; }
          m.el.querySelector('[data-err]').textContent = errMsg(x); go.disabled = false;
        }
      });
    });
  }

  // ── Start ─────────────────────────────────────────────────────────────────
  async function start() {
    await A.config();
    if (!A.hasSession()) { showSignedOut(); return; }
    try { me = await A.me(); } catch (e) { me = null; }
    if (!me) { showSignedOut(); return; }
    $('st-in').hidden = false;
    fillProfile(); wireProfile(); wirePrivacy(); renderPlan(); wireRedeem(); wireDelete(); wireNav();
    try { wireSecurity(await A.client()); } catch (e) { $('security').hidden = true; }
    if (location.hash === '#billing' || location.hash === '#plan') history.replaceState(null, '', '#subscription');   // older links
    if (location.hash) { const t = document.querySelector(location.hash); if (t) setTimeout(() => t.scrollIntoView(), 50); }
  }
  start();
})();
