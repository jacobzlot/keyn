/* Keyn login + signup.
 *
 * With accounts live (/api/config, Supabase Auth via keyn-account.js) the forms sign in,
 * sign up, reset passwords, handle Google/Apple and two-factor codes. Before accounts open
 * they keep the old behaviour: nothing is sent and "Continue on this device" is offered. */
(function () {
  'use strict';

  const ACC = () => window.KEYNAccount || null;
  let ACCOUNTS_LIVE = !!(ACC() && ACC().live());

  const $ = id => document.getElementById(id);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const signIn = () => { if (window.KEYN && KEYN.auth) KEYN.auth.signIn(); };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const pct = v => v == null || !isFinite(v) ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
  const dir = v => v > 0 ? 'up' : v < 0 ? 'dn' : '';
  const tier = s => s >= 8 ? '' : s <= 3 ? 'lo' : 'mid';
  const label = s => s >= 9 ? 'Strong Buy' : s >= 8 ? 'Buy' : s >= 4 ? 'Hold' : s >= 3 ? 'Sell' : 'Strong Sell';

  async function getJSON(url, ms = 10000) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (d && d.error) throw new Error(d.error);
      return d;
    } finally { clearTimeout(t); }
  }
  const settle = p => p.then(v => v, () => null);

  function ready() {
    const go = () => requestAnimationFrame(() => document.body.classList.add('is-ready'));
    if (document.fonts && document.fonts.ready) Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 500))]).then(go);
    else go();
  }

  // Show/hide password buttons
  function initEyes() {
    document.querySelectorAll('.au-eye').forEach(b => b.addEventListener('click', () => {
      const input = $(b.getAttribute('aria-controls'));
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      input.classList.add('has-eye');
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      input.focus({ preventScroll: true });
    }));
  }

  function setError(input, msg) {
    const field = input.closest('.au-field'), err = field.querySelector('.au-err');
    field.classList.toggle('is-bad', !!msg);
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    err.innerHTML = msg ? `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="8" r="6.5"/><path d="M8 5v3.5M8 11v.01"/></svg>${esc(msg)}` : '';
  }

  function flash(el) {
    el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
  }

  /* ── Accounts helpers ──────────────────────────────────── */
  const ERRORS = {
    invalid_credentials: 'That email and password don\u2019t match.',
    email_not_confirmed: 'Confirm your email first. We sent you a link when you signed up.',
    over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
    over_email_send_rate_limit: 'We just sent you an email. Wait a minute before asking for another.',
    captcha_failed: 'The security check didn\u2019t pass. Try again.',
    weak_password: 'Choose a stronger password: at least 8 characters with letters and numbers.',
    user_already_exists: 'There\u2019s already an account with this email. Log in instead.',
    email_exists: 'There\u2019s already an account with this email. Log in instead.',
    email_address_invalid: 'Enter a valid email address.',
    signup_disabled: 'Sign-ups are paused right now. Try again soon.',
    mfa_verification_failed: 'That code didn\u2019t work. Check your app and try again.',
  };
  const errText = (e, dflt) => (e && (ERRORS[e.code] || (e.status === 429 && ERRORS.over_request_rate_limit))) || dflt;
  // Only same-site paths are allowed as a destination after signing in.
  function nextUrl() {
    const n = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?![\/\\])/.test(n) ? n : '/';
  }
  const callbackUrl = () => location.origin + '/auth-callback.html' + (nextUrl() !== '/' ? '?next=' + encodeURIComponent(nextUrl()) : '');

  // Cloudflare Turnstile, when CAPTCHA is on (TURNSTILE_SITE_KEY): invisible unless it needs a click.
  function captcha(el, siteKey) {
    if (!siteKey || !el) return { token: () => Promise.resolve(undefined), reset() {} };
    el.hidden = false;
    let widget = null, tok = null;
    const waiters = [];
    const load = window.turnstile ? Promise.resolve() : new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      sc.async = true; sc.onload = res; sc.onerror = rej;
      document.head.appendChild(sc);
    });
    load.then(() => {
      widget = window.turnstile.render(el, {
        sitekey: siteKey, size: 'flexible', appearance: 'interaction-only',
        callback: t => { tok = t; waiters.splice(0).forEach(w => w(t)); },
        'expired-callback': () => { tok = null; },
      });
    }, () => { /* blocked: Supabase rejects the request and we show captcha_failed */ });
    return {
      token: () => tok ? Promise.resolve(tok) : new Promise(res => { waiters.push(res); setTimeout(() => res(undefined), 15000); }),
      reset() { tok = null; if (widget != null) try { window.turnstile.reset(widget); } catch (e) { /* ignore */ } },
    };
  }

  function showProviders(cfg) {
    const providers = (cfg && cfg.accounts && cfg.accounts.providers) || [];
    document.querySelectorAll('[data-sso]').forEach(b => {
      b.hidden = !providers.includes(b.dataset.sso);   // passkeys aren't offered by Supabase yet
    });
    const any = providers.some(p => document.querySelector(`[data-sso="${p}"]`));
    document.querySelectorAll('.au-or, .au-sso').forEach(el => { el.hidden = !any; });
  }

  async function needsMfa(sb) {
    const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    return !!(data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2');
  }

  /* ── Art panel (both pages): the field and live values ── */
  function initArt() {
    if (window.keynField) {
      keynField($('au-field'), {
        gap: 16, len: 8, radius: 180, ink: 'rgba(11,15,20,0.2)',
        shape: { d: keynField.MARK.d, w: keynField.MARK.w, h: keynField.MARK.h, cx: 0.5, cy: 0.47, size: 0.52, minH: 420,
          color: (u, v) => `hsl(${Math.round(292 - 42 * v + 10 * (0.5 - u))} 82% 58%)` },   // orchid at the head to violet-blue at the foot, like the logo
      });
    }

    // Live values on the art panel
    const fi = $('au-float-index'), fs = $('au-float-score');
    settle(getJSON('/api/quotes?symbols=%5EKEYN')).then(q => {
      const k = q && q['^KEYN'];
      if (!k || k.price == null) return;
      fi.querySelector('.au-float-v').innerHTML = `<b>${k.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b><span class="${dir(k.changePct)}">${pct(k.changePct)} today</span>`;
      fi.classList.add('is-on');
      settle(getJSON('/api/index/keyn')).then(d => {
        if (!d || !d.index) return;
        const v = d.index.slice(-90), lo = Math.min(...v), hi = Math.max(...v), sp = hi - lo || 1;
        const path = v.map((y, i) => (i ? 'L' : 'M') + (i / (v.length - 1) * 200).toFixed(1) + ' ' + (3 + (1 - (y - lo) / sp) * 32).toFixed(1)).join('');
        const c = v[v.length - 1] >= v[0] ? '#0a8f45' : '#d92d20';
        fi.querySelector('svg.spark').innerHTML = `<path d="${path}" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
      });
    });
    const SHOW = ['NVDA', 'MSFT', 'AAPL', 'GOOGL', 'AMZN'];
    settle(getJSON('/api/cards?symbols=' + SHOW.join(','))).then(c => {
      const list = SHOW.filter(s => c && c[s] && c[s].score != null);
      if (!list.length) return;
      let i = 0;
      const paint = () => {
        const s = list[i % list.length], d = c[s];
        fs.querySelector('.au-score').className = 'au-score ' + tier(d.score);
        fs.querySelector('.au-score').textContent = d.score;
        fs.querySelector('.au-float-k').textContent = s + ' · Keyn Score';
        fs.querySelector('.au-float-v b').textContent = label(d.score);
        i++;
      };
      paint();
      fs.classList.add('is-on');
      if (!REDUCED && list.length > 1) setInterval(() => {
        if (document.hidden) return;
        fs.style.opacity = '0';
        setTimeout(() => { paint(); fs.style.opacity = ''; }, 450);
      }, 4200);
    });
  }

  /* ── Login ─────────────────────────────────────────────── */
  function login() {
    ready();
    initEyes();
    initArt();

    const form = $('au-login'), email = $('au-email'), pass = $('au-pass'), notice = $('au-notice'), submit = $('au-submit');
    const mfaForm = $('au-mfa'), code = $('au-code'), msg = $('au-msg');
    let cap = captcha(null), cfg = null;
    const toDevice = () => { signIn(); location.href = '/'; };
    $('au-device').addEventListener('click', toDevice);

    function showMsg(html) { $('au-msg-t').innerHTML = html; msg.hidden = !html; if (html) flash(msg); }
    function applyMode() {
      notice.hidden = ACCOUNTS_LIVE;
      if (ACCOUNTS_LIVE) showProviders(cfg);
      else document.querySelectorAll('[data-sso="passkey"]').forEach(b => { b.hidden = false; });
    }
    function mfaStep(on) {
      form.hidden = on; mfaForm.hidden = !on;
      document.querySelectorAll('.au-or, .au-sso, .au-alt').forEach(el => { el.hidden = on; });
      if (!on) showProviders(cfg);
      $('au-h1').textContent = on ? 'Two-factor check' : 'Log in to Keyn';
      if (on) setTimeout(() => code.focus(), 50);
    }
    async function done() {
      await ACC().afterSignIn();
      location.href = nextUrl();
    }
    applyMode();
    if (ACC()) ACC().config().then(c => {
      cfg = c;
      ACCOUNTS_LIVE = !!(c.accounts && c.accounts.live);
      applyMode();
      if (!ACCOUNTS_LIVE) return;
      cap = captcha($('au-captcha'), c.accounts.captchaSiteKey);
      // Arrived here mid-sign-in (Google account with 2FA, or a 2FA prompt from another page)
      if (ACC().hasSession()) ACC().client().then(async sb => { if (await needsMfa(sb)) mfaStep(true); });
    });

    email.addEventListener('input', () => { if (email.closest('.is-bad')) setError(email, ''); });
    pass.addEventListener('input', () => { if (pass.closest('.is-bad')) setError(pass, ''); });
    email.addEventListener('blur', () => { const v = email.value.trim(); if (v && !EMAIL_RE.test(v)) setError(email, 'Enter a valid email address.'); });

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const v = email.value.trim();
      let bad = null;
      if (!EMAIL_RE.test(v)) { setError(email, v ? 'Enter a valid email address.' : 'Enter your email address.'); bad = bad || email; }
      if (!pass.value) { setError(pass, 'Enter your password.'); bad = bad || pass; }
      if (bad) { bad.focus(); return; }
      if (!ACCOUNTS_LIVE) {
        pass.value = '';                 // don't keep a password around for nothing
        flash(notice);
        $('au-device').focus();
        return;
      }
      submit.classList.add('is-busy'); submit.disabled = true; showMsg('');
      try {
        ACC().keepSignedIn($('au-keep').checked);
        const sb = await ACC().client();
        const { error } = await sb.auth.signInWithPassword({ email: v, password: pass.value, options: { captchaToken: await cap.token() } });
        cap.reset();
        if (error) throw error;
        pass.value = '';
        if (await needsMfa(sb)) mfaStep(true); else await done();
      } catch (err) {
        if (err && err.code === 'email_not_confirmed') {
          showMsg(esc(ERRORS.email_not_confirmed) + '<br><a href="#" class="au-link" id="au-resend">Send the link again</a>');
          $('au-resend').addEventListener('click', async ev => {
            ev.preventDefault();
            const sb = await ACC().client();
            const { error } = await sb.auth.resend({ type: 'signup', email: v, options: { emailRedirectTo: callbackUrl(), captchaToken: await cap.token() } });
            cap.reset();
            showMsg(error ? esc(errText(error, 'We couldn\u2019t send it. Try again in a minute.')) : 'Sent. Check your inbox for the link.');
          });
        } else setError(pass, errText(err, 'We couldn\u2019t log you in. Try again.'));
      } finally { submit.classList.remove('is-busy'); submit.disabled = false; }
    });

    mfaForm.addEventListener('submit', async e => {
      e.preventDefault();
      const c = code.value.replace(/\D/g, '');
      if (c.length !== 6) { setError(code, 'Enter the 6-digit code.'); code.focus(); return; }
      const btn = $('au-mfa-submit');
      btn.classList.add('is-busy'); btn.disabled = true;
      try {
        const sb = await ACC().client();
        const { data } = await sb.auth.mfa.listFactors();
        const factor = data && (data.totp || []).find(f => f.status === 'verified');
        if (!factor) throw { code: 'mfa_verification_failed' };
        const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: c });
        if (error) throw error;
        await done();
      } catch (err) { setError(code, errText(err, ERRORS.mfa_verification_failed)); code.select(); }
      finally { btn.classList.remove('is-busy'); btn.disabled = false; }
    });
    code.addEventListener('input', () => { if (code.closest('.is-bad')) setError(code, ''); });
    $('au-mfa-cancel').addEventListener('click', async e => { e.preventDefault(); await ACC().signOut(); mfaStep(false); });

    $('au-forgot').addEventListener('click', async e => {
      e.preventDefault();
      if (!ACCOUNTS_LIVE) { flash(notice); $('au-device').focus(); return; }
      const v = email.value.trim();
      if (!EMAIL_RE.test(v)) { setError(email, 'Enter your email, then choose Forgot your password.'); email.focus(); return; }
      const sb = await ACC().client();
      const { error } = await sb.auth.resetPasswordForEmail(v, { redirectTo: location.origin + '/reset.html', captchaToken: await cap.token() });
      cap.reset();
      showMsg(error ? esc(errText(error, 'We couldn\u2019t send a reset link. Try again in a minute.'))
                    : `If there\u2019s a Keyn account for <b>${esc(v)}</b>, a reset link is on its way.`);
    });
    document.querySelectorAll('[data-sso]').forEach(b => b.addEventListener('click', async () => {
      if (!ACCOUNTS_LIVE) { flash(notice); $('au-device').focus(); return; }
      ACC().keepSignedIn($('au-keep').checked);
      const sb = await ACC().client();
      const { error } = await sb.auth.signInWithOAuth({ provider: b.dataset.sso, options: { redirectTo: callbackUrl() } });
      if (error) showMsg(esc(errText(error, 'That sign-in option isn\u2019t available right now.')));
    }));
  }

  /* ── Sign up: the login page with one form ───────────────── */
  function signup() {
    ready();
    initEyes();
    initArt();
    const form = $('au-signup'), email = $('au-email'), pass = $('au-pass'), notice = $('au-notice'), submit = $('au-submit'), msg = $('au-msg');
    let cap = captcha(null), cfg = null;
    $('au-device').addEventListener('click', () => { signIn(); location.href = nextUrl(); });

    function showMsg(html) { $('au-msg-t').innerHTML = html; msg.hidden = !html; if (html) flash(msg); }
    function applyMode() {
      notice.hidden = ACCOUNTS_LIVE;
      if (ACCOUNTS_LIVE) showProviders(cfg);
    }
    applyMode();
    if (ACC()) ACC().config().then(c => {
      cfg = c;
      ACCOUNTS_LIVE = !!(c.accounts && c.accounts.live);
      applyMode();
      if (ACCOUNTS_LIVE) cap = captcha($('au-captcha'), c.accounts.captchaSiteKey);
    });

    email.addEventListener('input', () => { if (email.closest('.is-bad')) setError(email, ''); });
    pass.addEventListener('input', () => { if (pass.closest('.is-bad')) setError(pass, ''); });
    email.addEventListener('blur', () => { const v = email.value.trim(); if (v && !EMAIL_RE.test(v)) setError(email, 'Enter a valid email address.'); });

    // email confirmation on: the account opens from the link, so the page turns into "check your email"
    function checkEmail(v) {
      form.querySelectorAll('.au-field, #au-captcha, #au-submit').forEach(el => { el.hidden = true; });
      document.querySelectorAll('.au-or, .au-sso, .au-alt, .au-terms').forEach(el => { el.hidden = true; });
      $('au-h1').textContent = 'Check your email';
      showMsg(`We sent a link to <b>${esc(v)}</b>. Open it to finish creating your account.<br><a href="#" class="au-link" id="au-resend">Send it again</a>`);
      $('au-resend').addEventListener('click', async ev => {
        ev.preventDefault();
        const sb = await ACC().client();
        const { error } = await sb.auth.resend({ type: 'signup', email: v, options: { emailRedirectTo: callbackUrl(), captchaToken: await cap.token() } });
        cap.reset();
        showMsg(error ? esc(errText(error, 'We couldn\u2019t send it. Try again in a minute.')) : `Sent again to <b>${esc(v)}</b>. Check your inbox.`);
      });
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const v = email.value.trim();
      let bad = null;
      if (!EMAIL_RE.test(v)) { setError(email, v ? 'Enter a valid email address.' : 'Enter your email address.'); bad = email; }
      if (pass.value.length < 8) { setError(pass, pass.value ? 'Use at least 8 characters.' : 'Create a password.'); bad = bad || pass; }
      if (bad) { bad.focus(); return; }
      if (!ACCOUNTS_LIVE) {
        pass.value = '';                 // don't keep a password around for nothing
        flash(notice);
        $('au-device').focus();
        return;
      }
      submit.classList.add('is-busy'); submit.disabled = true; showMsg('');
      try {
        ACC().keepSignedIn(true);
        const sb = await ACC().client();
        const { data, error } = await sb.auth.signUp({ email: v, password: pass.value, options: { emailRedirectTo: callbackUrl(), captchaToken: await cap.token() } });
        cap.reset();
        if (error) throw error;
        pass.value = '';
        if (data.session) { await ACC().afterSignIn(); location.href = nextUrl(); }
        else checkEmail(v);
      } catch (err) {
        setError(err && err.code === 'weak_password' ? pass : email, errText(err, 'We couldn\u2019t create your account. Try again.'));
      } finally { submit.classList.remove('is-busy'); submit.disabled = false; }
    });

    document.querySelectorAll('[data-sso]').forEach(b => b.addEventListener('click', async () => {
      if (!ACCOUNTS_LIVE) { flash(notice); $('au-device').focus(); return; }
      ACC().keepSignedIn(true);
      const sb = await ACC().client();
      const { error } = await sb.auth.signInWithOAuth({ provider: b.dataset.sso, options: { redirectTo: callbackUrl() } });
      if (error) showMsg(esc(errText(error, 'That sign-up option isn\u2019t available right now.')));
    }));
  }

  window.KEYNAuth = { login, signup };
})();
