# Supabase setup (accounts)

Keyn uses Supabase only for sign-in for now. The site's data stays in the current Postgres
until the hosting move (`hosting.md`). Nothing changes on the live site until the accounts code is merged
and the variables below are set. Dashboard menu names can shift slightly over time.

## 1. Project
1. supabase.com → **New project**. Name `keyn`, generate a strong database password and save it
   in your password manager, region **US East** (close to users and the app server).
2. Plan: Free is fine while building. Before launch switch to **Pro ($25/mo)**: free projects
   pause after a week without traffic, and Pro adds daily backups and leaked-password checks.

## 2. Keys → environment variables
**Project Settings → API Keys**
| Copy | Set on the app host as |
|---|---|
| Project URL (`https://<ref>.supabase.co`) | `SUPABASE_URL` |
| Publishable key (`sb_publishable_…`) or legacy `anon` key | `SUPABASE_ANON_KEY` |
| Secret key (`sb_secret_…`) or legacy `service_role` key | `SUPABASE_SERVICE_ROLE_KEY` (server only, never in the browser or git) |

**Project Settings → JWT Keys**: new projects sign with asymmetric keys, so there's nothing to copy.
If it says the **legacy JWT secret** is in use, copy it to `SUPABASE_JWT_SECRET`.

## 3. URLs
**Authentication → URL Configuration**
- Site URL: `https://<your domain>`
- Redirect URLs: `https://<your domain>/auth-callback.html`, `https://<your domain>/reset.html`,
  and for local testing `http://localhost:5000/*`

## 4. Email + password
**Authentication → Sign In / Providers → Email**
- Enable Email provider, **Confirm email: on**, **Secure email change: on**
- Minimum password length **8**, require letters and digits
- **Leaked password protection: on** (Pro plan)

## 5. Email sending (required before real users)
Supabase's built-in sender allows only a few emails an hour, so use your own:
1. resend.com → add and verify your domain (it gives you DNS records to add) → create an API key.
2. **Authentication → Emails → SMTP Settings**: host `smtp.resend.com`, port `465`,
   user `resend`, password = the Resend API key, sender `Keyn <no-reply@your domain>`.
3. **Authentication → Emails → Templates**: paste the branded templates from `email-templates.md`.

## 6. Google sign-in
1. console.cloud.google.com → new project `Keyn` → **APIs & Services → OAuth consent screen**:
   External, app name Keyn, support email, your domain, logo optional → Publish.
2. **Credentials → Create credentials → OAuth client ID** → Web application.
   Authorized redirect URI: `https://<ref>.supabase.co/auth/v1/callback`
3. Paste the Client ID and Client secret into **Supabase → Authentication → Sign In / Providers → Google** and enable it.

## 7. Apple sign-in (optional, later)
Needs an Apple Developer account ($99/yr). Until then set `AUTH_PROVIDERS=google` so the
Apple button is hidden.

## 8. Two-factor codes
**Authentication → Multi-Factor**: TOTP (authenticator app) **enabled**. Users turn it on in Keyn Settings.

## 9. Bot protection
1. Cloudflare dashboard → **Turnstile → Add widget** for your domain (Managed mode).
2. **Supabase → Authentication → Attack Protection**: enable CAPTCHA, provider Turnstile, paste the **secret key**.
3. Set the **site key** on the app host as `TURNSTILE_SITE_KEY`. Do 2 and 3 together:
   with CAPTCHA on in Supabase but no site key on the site, sign-ups fail.

## 10. Make yourself an admin
After you sign up on Keyn, on the app host run:
`python -m features.admin grant you@example.com`
(admins can create discount and comp codes and moderate posts).

## Variables summary
```
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_ANON_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
SUPABASE_JWT_SECRET=...          # only if the project uses the legacy JWT secret
AUTH_PROVIDERS=google            # add ,apple once Apple is set up
TURNSTILE_SITE_KEY=...           # with CAPTCHA on in Supabase
HSTS=1                           # once the site is only served over HTTPS
```
