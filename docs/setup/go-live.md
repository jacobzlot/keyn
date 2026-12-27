# Going live on keyninvest.com (Railway + Cloudflare + Stripe)

Do the steps in order. Every variable below goes on the Railway **web** service unless it says
**jobs**. Railway stages variable edits: set a group, then deploy once.

## 1. Domain: Cloudflare DNS to Railway

1. Cloudflare: **Add a domain** → `keyninvest.com` → Free plan. If the domain is registered
   elsewhere, change its nameservers at the registrar to the two Cloudflare gives you, and wait
   for Cloudflare to show the domain as **Active**.
2. Cloudflare → **SSL/TLS → Overview**: encryption mode **Full**. Not Flexible (redirect loop:
   Railway already redirects HTTP to HTTPS) and not Full (strict) (it breaks Railway's
   certificate renewal). **SSL/TLS → Edge Certificates**: Universal SSL on.
3. Railway → web service → **Settings → Networking → Custom Domain** → `keyninvest.com`
   (port 8080 if it asks; the deploy log shows `Listening at: http://0.0.0.0:8080`).
   Railway shows a **CNAME** target (`something.up.railway.app`) and a **TXT** record named
   `_railway-verify`. Add both in Cloudflare → DNS → Records. Cloudflare flattens a CNAME on the
   root automatically. Repeat for `www.keyninvest.com`.
4. Leave the records **DNS only** (grey cloud) until Railway shows a green check and an issued
   certificate for both names, then switch the CNAMEs to **Proxied** (orange). Railway then
   shows "Cloudflare proxy detected". If verification sticks, go back to DNS only, wait, retry.
5. Check `https://keyninvest.com/healthz?db=1` returns `"ok": true`.
6. Railway variables, then deploy:
   - `SITE_URL=https://keyninvest.com` (Stripe, portal and broker return links, alert emails)
   - `CANONICAL_HOST=keyninvest.com` (www and the `*.up.railway.app` address redirect here)
   - jobs: `SITE_URL=https://keyninvest.com`
7. A day later, if everything is on HTTPS: `HSTS=1`.
8. Leave Cloudflare **Bot Fight Mode off**. It can't exempt paths and can block Stripe's webhooks.

## 2. Support email

The Terms, Privacy Policy and Settings list `support@keyninvest.com`. Cloudflare →
**Email → Email Routing** → create `support@keyninvest.com` → forward to your inbox (Cloudflare
adds the MX and SPF records). Resend's sending records live on a subdomain and don't conflict.

## 3. Sign-in on the new domain

- Supabase → **Authentication → URL Configuration**: Site URL `https://keyninvest.com`;
  Redirect URLs add `https://keyninvest.com/**`. Keep the old Railway URL only until step 1
  works.
- Supabase → **Authentication → Sign In / Providers → Google**: enabled.
- Google Cloud → **Google Auth Platform → Branding**: home page `https://keyninvest.com`,
  privacy policy `https://keyninvest.com/privacy.html`, terms `https://keyninvest.com/terms.html`,
  authorized domain `keyninvest.com`. The OAuth client's redirect URI stays the Supabase
  callback (`https://<ref>.supabase.co/auth/v1/callback`).
- Supabase → **Authentication → Emails → SMTP Settings**: your own sender (Resend, see
  `supabase.md` section 5). Supabase's built-in sender only reaches your own team's addresses,
  so without this nobody else can confirm their email and finish signing up.
- Make yourself admin: sign up on the site, then either
  - in a shell on the web service (Railway CLI: `railway login`, `railway link`, `railway ssh`):
    `python -m features.admin grant you@example.com`
  - or, without the CLI, Railway → Postgres → **Data** → `profiles` → your row → `is_admin` = true
- Give yourself Keyn Unlocked: **Admin → Make codes** → Free access, months blank → redeem the
  code on Pricing (or `python -m features.admin comp you@example.com`).
- **Admin → Setup** then lists every service with what's done and what's left, read from the
  live site (Supabase providers, Stripe account, prices, portal, webhook deliveries, nightly jobs).
  Sign-in buttons appear only for providers switched on in Supabase.

## 4. Optional: try the Stripe sandbox on the live site

With a sandbox key (`sk_test_`/`rk_test_`), the paywall stays off and only admins can check
out, so visitors see no change.

1. Sandbox: webhook endpoint `https://keyninvest.com/api/stripe/webhook` with the events in
   step 5.
2. Railway: the four variables from step 6 with sandbox values (no trial needed), deploy.
3. As an admin: subscribe with card `4242 4242 4242 4242`, check Settings shows Keyn Unlocked,
   open **Manage billing**, switch plans, cancel (access stays until the period end).
4. Clean up before going live, in `railway ssh` on the web service, while the sandbox key is
   still set (it refuses with a live key):
   ```
   python -m features.admin reset-test-billing
   ```
   Then delete the sandbox webhook endpoint.

## 5. Stripe live mode (after Stripe approves the account)

1. Recreate the product **Keyn Unlocked** with the $5.99 monthly and $47.99 yearly prices, the
   customer portal settings and branding.
2. **Settings → Business → Public details**: website `https://keyninvest.com`, support email
   `support@keyninvest.com`, terms and privacy URLs (shown on Checkout and the portal).
3. **Developers → Webhooks → Add endpoint**: `https://keyninvest.com/api/stripe/webhook`, events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.paid`
   - `invoice.payment_failed`

   Copy the signing secret (`whsec_...`).
4. Optional but safer than the secret key: a restricted key (`rk_live_...`) with write access
   to Customers, Checkout Sessions, Customer portal, Subscriptions, Coupons and Promotion codes,
   and read access to Prices.

## 6. Railway variables for billing, in this order

Web service:

| Order | Variable | Value |
|---|---|---|
| 1 | `STRIPE_PRICE_PRO_MONTHLY` | live `price_...` for $5.99/month |
| 2 | `STRIPE_PRICE_PRO_YEARLY` | live `price_...` for $47.99/year |
| 3 | `STRIPE_WEBHOOK_SECRET` | `whsec_...` from the live endpoint |
| 4 | `STRIPE_TRIAL_DAYS` | optional, e.g. `7`; leave empty for no trial |
| 5 | `STRIPE_SECRET_KEY` | `sk_live_...` or `rk_live_...`, **last**: it turns on billing and the paywall |

Jobs service: `STRIPE_SECRET_KEY` (the same value), so nightly jobs apply the same plan rules.
Leave `PAYWALL` unset on both (`PAYWALL=off` would keep everything free with a live key).

Deploy both. Then buy Keyn Unlocked with your own card, check Settings, and refund it in Stripe.

## 7. Optional extras

- AdSense: `ADSENSE_CLIENT`, `ADSENSE_SLOTS` (see `hosting.md`). In AdSense → **Privacy &
  messaging**, publish the European regulations message and the US state regulations message
  (Google requires a consent message for EEA/UK visitors).
- Alert emails: `RESEND_API_KEY`, `ALERTS_FROM` (`Keyn <alerts@keyninvest.com>`), on the jobs service for screen
  alerts and on the web service (Render: `keyn-worker`) for price alerts.
- Nightly jobs: jobs service → Settings → Cron Schedule `35 0-9,22,23 * * *`, so a deploy during
  the run costs an hour, not a night (see `jobs/README.md`).
- Brokerage linking: `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY`, `BROKER_SECRET_KEY`
  on web and jobs.
