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
  const TICK = '<span class="su-tick"><svg viewBox="0 0 12 12"><path d="M2 6.5l2.5 2.5L10 3.5" /></svg></span>';
  const money = v => v == null || !isFinite(v) ? '–' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

  /* ── Login ─────────────────────────────────────────────── */
  function login() {
    ready();
    initEyes();
    if (window.keynField) {
      keynField($('au-field'), {
        gap: 16, len: 8, radius: 180, ink: 'rgba(11,15,20,0.2)',
        shape: { d: keynField.MARK.d, w: keynField.MARK.w, h: keynField.MARK.h, cx: 0.5, cy: 0.47, size: 0.52, minH: 420,
          color: (u, v) => `hsl(${Math.round(292 - 42 * v + 10 * (0.5 - u))} 82% 58%)` },   // orchid at the head to violet-blue at the foot, like the logo
      });
    }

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

  /* ── Signup ────────────────────────────────────────────── */
  // Line illustrations for the left column, drawn on when a step opens
  const ART = {
    goals: `<svg viewBox="0 0 360 260">
      <circle class="d l" cx="150" cy="135" r="104" pathLength="1" style="--d:0s"/>
      <circle class="d" cx="150" cy="135" r="74" pathLength="1" style="--d:.1s"/>
      <circle class="d" cx="150" cy="135" r="44" pathLength="1" style="--d:.2s"/>
      <circle class="f" cx="150" cy="135" r="15" style="--d:1s"/>
      <path class="d g" d="M318 24L156 129" pathLength="1" style="--d:.5s"/>
      <path class="d g" d="M318 24l-6 26M318 24l-26 6M300 36l-6 24M300 36l-24 6" pathLength="1" style="--d:.8s"/>
      <path class="d l" d="M30 240h300" pathLength="1" style="--d:.3s"/>
    </svg>`,
    stocks: `<svg viewBox="0 0 360 260">
      <rect class="d l" x="70" y="20" width="250" height="64" rx="14" pathLength="1" style="--d:0s"/>
      <rect class="d" x="50" y="98" width="260" height="68" rx="14" pathLength="1" style="--d:.15s"/>
      <rect class="d" x="30" y="180" width="270" height="70" rx="14" pathLength="1" style="--d:.3s"/>
      <circle class="d" cx="66" cy="215" r="16" pathLength="1" style="--d:.5s"/>
      <path class="d g" d="M98 228l26-14 20 8 26-22 24 10 28-18" pathLength="1" style="--d:.7s"/>
      <rect class="d g" x="240" y="200" width="44" height="30" rx="8" pathLength="1" style="--d:.9s"/>
      <circle class="d" cx="86" cy="132" r="16" pathLength="1" style="--d:.45s"/>
      <path class="d l" d="M118 144l24-10 22 6 26-18 26 8" pathLength="1" style="--d:.6s"/>
      <circle class="f" cx="262" cy="215" r="6" style="--d:1.3s"/>
    </svg>`,
    account: `<svg viewBox="0 0 360 260">
      <rect class="d" x="24" y="70" width="190" height="130" rx="16" pathLength="1" style="--d:0s"/>
      <path class="d" d="M28 78l91 66 91-66" pathLength="1" style="--d:.25s"/>
      <g transform="translate(232 22) scale(1.05)">
        <path class="d g" pathLength="1" style="--d:.5s" d="M41.27 9.94A13.88 13.88 0 0 1 60.59 9.88L91.72 39.86A14.61 14.61 0 0 1 91.83 60.81L66.42 85.78A9.15 9.15 0 0 0 63.68 92.31L63.71 128.03A3.84 3.84 0 0 0 70.22 130.78L105.55 96.46A12.42 12.42 0 0 1 120.74 94.8L120.73 94.79A11.36 11.36 0 0 1 122.67 112.59L88.98 145.38A5.4 5.4 0 0 0 88.88 153.03L113.77 178.55A11.13 11.13 0 0 1 113.63 194.23L113.64 194.23A13.05 13.05 0 0 1 95.16 194.1L70.89 169.44A4.04 4.04 0 0 0 63.97 172.24L63.89 185.1A12.88 12.88 0 0 1 49.56 197.82L49.56 197.82A13.02 13.02 0 0 1 38.01 184.94L37.61 91.71A10.05 10.05 0 0 0 34.7 84.69L9.88 59.59A13.58 13.58 0 0 1 10.07 40.31Z" transform="scale(.98)"/>
        <path class="d g" pathLength="1" style="--d:.8s" d="M48.73 35.75A3.49 3.49 0 0 1 53.64 35.72L65.79 47.65A2.94 2.94 0 0 1 65.78 51.84L53.77 63.6A3.64 3.64 0 0 1 48.7 63.63L36.96 52.36A3.32 3.32 0 0 1 36.9 47.63Z" transform="scale(.98)"/>
      </g>
      <path class="d l" d="M10 236h220" pathLength="1" style="--d:.4s"/>
    </svg>`,
    done: `<svg viewBox="0 0 360 260">
      <path class="d l" d="M30 230h300M30 230V30" pathLength="1" style="--d:0s"/>
      <path class="d l" d="M30 180h300M30 130h300M30 80h300" pathLength="1" style="--d:.1s" stroke-dasharray="1"/>
      <path class="d g" d="M34 210l46-22 38 12 44-46 40 18 48-60 44-30" pathLength="1" style="--d:.3s"/>
      <circle class="f" cx="294" cy="82" r="22" style="--d:1.1s"/>
      <path class="d" d="M284 82l7 7 13-14" pathLength="1" style="--d:1.35s;stroke:#fff;stroke-width:3"/>
    </svg>`,
  };

  const STEPS = [
    { id: 'goals', title: 'What brings you to Keyn?', desc: 'Pick all that fit. We\u2019ll set up your dashboard around them.' },
    { id: 'stocks', title: 'Pick stocks to follow', desc: 'They\u2019ll go on your Watchlist with their Keyn Scores. You can change them any time.' },
    { id: 'account', title: 'Create your login', desc: 'Use the same Keyn on every device once accounts open.' },
    { id: 'done', title: 'You\u2019re all set', desc: 'Here\u2019s what you\u2019re following. Scores refresh after every market close.' },
  ];
  const POPULAR = ['AAPL', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'META', 'TSLA', 'JPM', 'COST', 'NFLX', 'SPY', 'QQQ'];
  const ETFS = new Set(['SPY', 'QQQ', 'VOO', 'VTI', 'IWM', 'DIA']);

  function readJSON(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
  function writeJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode */ } }


  function signup() {
    ready();
    initEyes();
    const state = { goals: new Set(readJSON('keyn_goals') || []), picks: new Map(), info: {} };
    let cur = -1, pushed = 0;

    const next = $('su-next'), back = $('su-back'), hint = $('su-hint'), bar = $('su-bar'), art = $('su-art'), headtext = $('su-headtext');
    const stepEls = Object.fromEntries([...document.querySelectorAll('.su-step')].map(el => [el.dataset.step, el]));
    const nextLabel = txt => { next.innerHTML = `${esc(txt)} <svg class="au-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>`; };

    function validate() {
      const id = STEPS[cur].id;
      if (id === 'goals') {
        next.disabled = !state.goals.size;
        hint.textContent = state.goals.size ? `${state.goals.size} selected` : 'Pick at least one';
        nextLabel('Continue');
      } else if (id === 'stocks') {
        next.disabled = false;
        hint.textContent = state.picks.size ? `Following ${state.picks.size}` : 'You can skip this';
        nextLabel(state.picks.size ? 'Continue' : 'Skip for now');
      } else if (id === 'account') {
        next.disabled = false;
        hint.textContent = ACCOUNTS_LIVE ? '' : 'No login needed yet';
        nextLabel(ACCOUNTS_LIVE ? 'Create account' : 'Continue on this device');
      } else {
        next.disabled = false;
        hint.textContent = '';
        nextLabel('Go to my dashboard');
      }
    }

    function show(n, opts = {}) {
      n = Math.max(0, Math.min(STEPS.length - 1, n));
      const goingBack = n < cur, first = cur < 0;
      if (n === cur) return;
      const s = STEPS[n];
      Object.values(stepEls).forEach(el => { el.hidden = true; el.classList.remove('is-back'); });
      const el = stepEls[s.id];
      el.hidden = false;
      el.classList.toggle('is-back', goingBack);
      cur = n;

      const paint = () => {
        $('su-step-k').textContent = `Step ${n + 1} of ${STEPS.length}`;
        $('su-title').textContent = s.title;
        $('su-desc').textContent = s.desc;
        headtext.classList.remove('is-out');
      };
      if (first) paint(); else { headtext.classList.add('is-out'); setTimeout(paint, 220); }
      art.classList.remove('is-drawn');
      art.innerHTML = ART[s.id];
      requestAnimationFrame(() => requestAnimationFrame(() => art.classList.add('is-drawn')));

      bar.style.width = ((n + 1) / STEPS.length * 100) + '%';
      bar.parentElement.setAttribute('aria-valuenow', String(n + 1));
      back.hidden = n === 0 || s.id === 'done';
      if (s.id === 'stocks') loadPicks();
      if (s.id === 'done') finish();
      validate();
      if (!opts.fromHistory) {
        const push = !first && !opts.replace;
        history[push ? 'pushState' : 'replaceState']({ step: n }, '', '#' + s.id);
        if (push) pushed++;
      }
      if (!first) { window.scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' }); $('su-title').focus({ preventScroll: true }); }
    }

    addEventListener('popstate', e => {
      const n = e.state && typeof e.state.step === 'number' ? e.state.step : 0;
      if (STEPS[cur] && STEPS[cur].id === 'done') { history.replaceState({ step: cur }, '', '#done'); return; }   // already saved: stay
      pushed = Math.max(0, pushed - 1);
      show(n, { fromHistory: true });
    });

    // Step 1: goals
    document.querySelectorAll('.su-goal').forEach(b => {
      if (state.goals.has(b.dataset.goal)) b.setAttribute('aria-pressed', 'true');
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        b.setAttribute('aria-pressed', String(on));
        state.goals[on ? 'add' : 'delete'](b.dataset.goal);
        validate();
      });
    });

    // Step 2: stocks
    const picks = $('su-picks'), clear = $('su-clear');
    let picksLoaded = false;
    const pickHTML = (sym, d, i) => `<button type="button" class="su-pick" data-sym="${esc(sym)}" aria-pressed="${state.picks.has(sym)}" style="--d:${(i * 0.035).toFixed(3)}s">
      <span class="su-pick-id"><b>${esc(sym)}</b><span>${esc(d && d.name || (ETFS.has(sym) ? 'ETF' : ''))}</span></span>
      ${d && d.score != null ? `<span class="au-score ${tier(d.score)}" title="Keyn Score">${d.score}</span>` : ''}${TICK}</button>`;
    function syncClear() { clear.hidden = !state.picks.size; }
    function togglePick(sym, on, type) {
      if (on) state.picks.set(sym, type || (ETFS.has(sym) ? 'etf' : 'stock')); else state.picks.delete(sym);
      const b = picks.querySelector(`[data-sym="${CSS.escape(sym)}"]`);
      if (b) b.setAttribute('aria-pressed', String(on));
      syncClear(); validate();
    }
    async function loadPicks() {
      if (picksLoaded) return;
      picksLoaded = true;
      const d = await settle(getJSON('/api/cards?symbols=' + POPULAR.join(',')));
      if (d) Object.assign(state.info, d);
      picks.innerHTML = POPULAR.map((s, i) => pickHTML(s, state.info[s], i)).join('');
    }
    picks.addEventListener('click', e => {
      const b = e.target.closest('.su-pick');
      if (b) togglePick(b.dataset.sym, b.getAttribute('aria-pressed') !== 'true', b.dataset.type);
    });
    clear.addEventListener('click', () => { [...state.picks.keys()].forEach(s => togglePick(s, false)); });

    // search to add any symbol
    const q = $('su-q'), list = $('su-search-list');
    const SYM_RE = /^[A-Za-z][A-Za-z0-9.\-]{0,9}$/;
    let results = [], sel = -1, seq = 0, timer = 0;
    function renderList() {
      const v = q.value.trim();
      if (!v) { list.hidden = true; return; }
      const rows = results.map((r, i) => `<li role="option" id="su-sr-${i}" aria-selected="${i === sel}" data-sym="${esc(r.symbol)}" data-type="${r.is_etf ? 'etf' : 'stock'}"><b>${esc(r.symbol)}</b><span>${esc(r.name || '')}</span></li>`);
      if (!results.length) rows.push(SYM_RE.test(v)
        ? `<li role="option" id="su-sr-0" aria-selected="${sel === 0}" data-sym="${esc(v.toUpperCase())}"><b>${esc(v.toUpperCase())}</b><span>Add this ticker</span></li>`
        : '<li class="empty">No matches</li>');
      list.innerHTML = rows.join('');
      list.hidden = false;
      if (sel >= 0) q.setAttribute('aria-activedescendant', 'su-sr-' + sel); else q.removeAttribute('aria-activedescendant');
    }
    async function add(sym, type) {
      sym = sym.toUpperCase();
      q.value = ''; results = []; sel = -1; renderList();
      if (!picks.querySelector(`[data-sym="${CSS.escape(sym)}"]`)) {
        if (!state.info[sym]) {
          const d = await settle(getJSON('/api/cards?symbols=' + encodeURIComponent(sym)));
          if (d && d[sym]) state.info[sym] = d[sym];
        }
        picks.insertAdjacentHTML('afterbegin', pickHTML(sym, state.info[sym], 0));
        if (type) picks.firstElementChild.dataset.type = type;
      }
      togglePick(sym, true, type);
    }
    q.addEventListener('input', () => {
      clearTimeout(timer); sel = -1;
      const v = q.value.trim();
      if (!v) { results = []; renderList(); return; }
      timer = setTimeout(async () => {
        const my = ++seq;
        const d = await settle(getJSON('/api/search?q=' + encodeURIComponent(v), 6000));
        if (my !== seq) return;
        results = (d && d.results || []).slice(0, 6);
        renderList();
      }, 140);
      renderList();
    });
    q.addEventListener('keydown', e => {
      const n = list.querySelectorAll('li[data-sym]').length;
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); sel = (sel + 1) % n; renderList(); }
      else if (e.key === 'ArrowUp' && n) { e.preventDefault(); sel = (sel - 1 + n) % n; renderList(); }
      else if (e.key === 'Escape') list.hidden = true;
    });
    $('su-search').addEventListener('submit', e => {
      e.preventDefault();
      const li = list.querySelectorAll('li[data-sym]')[Math.max(sel, 0)];
      if (li) add(li.dataset.sym, li.dataset.type);
    });
    list.addEventListener('mousedown', e => {
      const li = e.target.closest('li[data-sym]');
      if (li) { e.preventDefault(); add(li.dataset.sym, li.dataset.type); }
    });
    q.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 120));

    // Step 3: account
    const email = $('su-email'), pass = $('su-pass'), meter = $('su-meter'), meterT = $('su-meter-t');
    let cap = captcha(null), cfg = null;
    function applyMode() {
      [email, pass].forEach(i => { i.disabled = !ACCOUNTS_LIVE; });
      document.querySelectorAll('.su-account .au-eye, .su-account [data-sso]').forEach(b => { b.disabled = !ACCOUNTS_LIVE; });
      $('su-notice').hidden = ACCOUNTS_LIVE;
      $('su-skip-wrap').hidden = !ACCOUNTS_LIVE;
      document.querySelectorAll('[data-soon]').forEach(el => { el.hidden = ACCOUNTS_LIVE; });
      if (ACCOUNTS_LIVE) showProviders(cfg);
      if (cur >= 0) validate();
    }
    applyMode();
    if (ACC()) ACC().config().then(c => {
      cfg = c;
      ACCOUNTS_LIVE = !!(c.accounts && c.accounts.live);
      applyMode();
      if (ACCOUNTS_LIVE) cap = captcha($('su-captcha'), c.accounts.captchaSiteKey);
    });
    // Save goals and picks in this browser first: they sync to the account once it signs in
    function saveLocal() {
      writeJSON('keyn_goals', [...state.goals]);
      if (state.picks.size) {   // picks go on the "Watchlist" list (see partials/keyn-lists.js)
        const t = new Date().toISOString(), saved = readJSON('keyn_lists');
        const lists = Array.isArray(saved) ? saved : [];
        let wl = lists.find(l => l && l.id === 'watchlist');
        if (!wl) {
          const old = Array.isArray(saved) ? [] : (readJSON('keyn_shortlist') || []);
          wl = { id: 'watchlist', name: 'Watchlist', public: false, createdAt: t, updatedAt: t,
            items: (Array.isArray(old) ? old : []).filter(x => x && x.ticker).map(x => ({ ticker: x.ticker, type: x.type, addedAt: t })) };
          lists.unshift(wl);
        }
        const have = new Set(wl.items.map(i => i.ticker));
        state.picks.forEach((type, ticker) => { if (!have.has(ticker)) wl.items.push({ ticker, type, addedAt: t }); });
        wl.updatedAt = t;
        writeJSON('keyn_lists', lists);
      }
    }
    async function submitSignup(v, p) {
      saveLocal();
      ACC().keepSignedIn(true);
      const sb = await ACC().client();
      const { data, error } = await sb.auth.signUp({ email: v, password: p, options: {
        emailRedirectTo: callbackUrl(), captchaToken: await cap.token(), data: { goals: [...state.goals] } } });
      cap.reset();
      if (error) throw error;
      state.email = v;
      state.confirm = !data.session;      // email confirmation on: the account opens from the link
      if (data.session) await ACC().afterSignIn();
    }
    document.querySelectorAll('.su-account [data-sso]').forEach(b => b.addEventListener('click', async () => {
      if (!ACCOUNTS_LIVE) return;
      saveLocal();
      ACC().keepSignedIn(true);
      const sb = await ACC().client();
      const { error } = await sb.auth.signInWithOAuth({ provider: b.dataset.sso, options: { redirectTo: callbackUrl() } });
      if (error) setError(email, errText(error, 'That sign-up option isn\u2019t available right now.'));
    }));
    $('su-skip').addEventListener('click', e => { e.preventDefault(); state.skipped = true; show(cur + 1); });
    pass.addEventListener('input', () => {
      const v = pass.value;
      const s = !v ? 0 : v.length < 8 ? 1 : 1 + [/[a-z]/.test(v) && /[A-Z]/.test(v), /\d/.test(v), /[^A-Za-z0-9]/.test(v) || v.length >= 16].filter(Boolean).length;
      meter.dataset.s = String(Math.min(4, s));
      meterT.textContent = ['At least 8 characters.', 'Too short – use at least 8 characters.', 'Okay. Mix in numbers or symbols.', 'Good.', 'Strong.'][Math.min(4, s)];
      if (pass.closest('.is-bad')) setError(pass, '');
    });
    email.addEventListener('input', () => { if (email.closest('.is-bad')) setError(email, ''); });

    async function accountStep() {
      if (!ACCOUNTS_LIVE) return true;
      const v = email.value.trim();
      let bad = null;
      if (!EMAIL_RE.test(v)) { setError(email, 'Enter a valid email address.'); bad = email; }
      if (pass.value.length < 8) { setError(pass, 'Use at least 8 characters.'); bad = bad || pass; }
      if (bad) { bad.focus(); return false; }
      next.classList.add('is-busy');
      try { await submitSignup(v, pass.value); return true; }
      catch (err) {
        const pw = err && err.code === 'weak_password';
        setError(pw ? pass : email, errText(err, 'We couldn\u2019t create your account. Try again.'));
        return false;
      }
      finally { next.classList.remove('is-busy'); }
    }

    // Step 4: save everything on this device
    function finish() {
      saveLocal();
      signIn();
      const viaAccount = ACCOUNTS_LIVE && !state.skipped;
      $('su-done-title').textContent = !viaAccount ? 'Keyn is ready on this device.'
        : state.confirm ? 'Check your email' : 'Your account is ready.';
      $('su-done-sub').textContent = !viaAccount ? 'Your choices are saved in this browser.'
        : state.confirm ? `We sent a link to ${state.email}. Open it to finish creating your account.`
        : 'Everything you follow is saved to your account.';
      const ul = $('su-done-list');
      const syms = [...state.picks.keys()];
      if (!syms.length) {
        ul.outerHTML = `<p class="su-empty">You're not following any stocks yet. Save any stock to a list from its page.</p>`;
        return;
      }
      ul.innerHTML = syms.map((s, i) => {
        const d = state.info[s] || {};
        return `<li style="--d:${(i * 0.06).toFixed(2)}s"><span class="su-pick-id"><b>${esc(s)}</b><span>${esc(d.name || '')}</span></span>
          <span class="px"><b>${money(d.price)}</b><span class="${dir(d.changePct)}">${pct(d.changePct)}</span></span>
          ${d.score != null ? `<span class="au-score ${tier(d.score)}" title="Keyn Score">${d.score}</span>` : '<span class="au-score" style="visibility:hidden" aria-hidden="true">0</span>'}</li>`;
      }).join('');
    }

    next.addEventListener('click', async () => {
      if (next.disabled) return;
      const id = STEPS[cur].id;
      if (id === 'account' && !(await accountStep())) return;
      if (id === 'done') { location.href = nextUrl(); return; }
      show(cur + 1);
    });
    // Back walks our own history entries; on a deep link with none, it steps back in place
    back.addEventListener('click', () => { if (pushed > 0) history.back(); else show(cur - 1, { replace: true }); });
    addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
      const t = e.target;
      if (t.closest && (t.closest('.su-search') || t.closest('button') || t.closest('a'))) return;
      e.preventDefault();
      next.click();
    });

    // Start on the step in the URL if it's one we can open directly
    const start = STEPS.findIndex(s => '#' + s.id === location.hash);
    show(start > 0 && start < 3 ? start : 0);
  }

  window.KEYNAuth = { login, signup };
})();
