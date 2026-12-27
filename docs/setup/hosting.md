# Hosting: Supabase + Render + Cloudflare

How Keyn runs in production after the move off Railway, what it costs, and the exact steps to
move. Railway keeps working unchanged until the cutover: nothing here affects it until you
switch DNS. Dashboard menu names can shift slightly over time.

## Why this stack

- **Supabase Postgres** (Pro, US East): the project that already runs sign-in also holds the
  data, so there is one vendor, one bill and one dashboard for users and their data. Managed
  backups, a connection pooler for many app instances, and room to grow by changing the
  compute size.
- **Render** (Docker): web service, background worker, cron jobs and migrations all described in
  `render.yaml` in this repo. Health-checked zero-downtime deploys, autoscaling, deploy on push
  to `main` (as Railway does today). The image is plain Docker, so the same `deploy/Dockerfile` (kept out of the repo root so Railway's build is unchanged until you move) runs
  on AWS ECS, Fly.io or Cloud Run later without changes.
- **Cloudflare** (free plan): DNS, CDN for images and fonts, TLS, WAF and DDoS protection, and
  Turnstile, which sign-up already uses.

## What runs where

| Piece | Where | Command | Notes |
|---|---|---|---|
| Site + API | Render web `keyn-web` | Dockerfile CMD (gunicorn) | `KEYN_ROLE=web`; 1 to 3 instances; health check `/healthz` |
| Migrations | Render pre-deploy of `keyn-web` | `python db.py` | before traffic moves to a new deploy |
| Background loops | Render worker `keyn-worker` | `python worker.py` | Keyn index minute sampler, price alerts once a minute, one-time top-company backfill, housekeeping. Always 1 instance |
| Data jobs | Render cron `keyn-nightly` | `python -m jobs.run nightly` | hourly 22:35 to 09:35 UTC, `35 0-9,22,23 * * *` (same as Railway); later runs only resume unfinished jobs |
| Staleness alarm | Render cron `keyn-check` | `python -m jobs.run check` | daily; alerts if any job has not succeeded recently |
| Keyn Score refresh | GitHub Actions (unchanged) | `research.score.refresh` | commits `data/score.json`; Render redeploys on that push |
| Database + Auth | Supabase | | one project |

`KEYN_ROLE` decides which background threads a process starts:

| Role | Serves requests | Index sampler + backfill | Moat cache warm-up |
|---|---|---|---|
| `all` (default; Railway, local) | yes | yes | yes |
| `web` | yes | no | yes |
| `worker` (`worker.py`) | no | yes | no |

The sampler writes one shared minute series, so it must run in exactly one process. `worker.py`
also holds a Postgres advisory lock: if a second worker starts (an overlapping deploy, a scaled
service), it waits until the first one stops. Request caches stay per instance, which is fine.

## Costs at launch (per month)

Checked in December 2026 against Render's and Supabase's docs and pricing pages as quoted in
search results (render.com itself could not be opened from the build machine). Confirm on
the pricing pages before buying.

| Item | Price | Status |
|---|---|---|
| Supabase Pro | $25, includes $10 of compute credit = one Micro instance (1 GB) | verified |
| Supabase Small compute, if Micro is tight | $15 instead of $10, so +$5 net | verified |
| Supabase IPv4 add-on | not needed: Render uses the IPv4 pooler | verified ($4 if ever wanted) |
| Render Pro workspace (needed for autoscaling) | $25 flat | verified (plan change of April 2026) |
| Render web, Standard (2 GB, 1 CPU) | $25 per instance: $25 to $75 for 1 to 3 | verified |
| Render worker, Starter (512 MB) | $7 | verified |
| Render cron jobs | $1 minimum each, billed per second of run time | verified |
| Nightly run time (about 2 to 3 h on Standard, 22 runs) | about $2 to $3 | estimate |
| Cloudflare | $0 (free plan) | verified |
| Domain | about $10 to $15 a year | estimate |

**Launch total: about $85 a month** with one web instance, about $135 at the autoscaling
ceiling. Without autoscaling (Render Hobby workspace, fixed 1 instance) about $60.
Check the Railway web service's memory graph first: if it runs above about 1.5 GB, use the
`pro` plan (4 GB, $85) for `keyn-web` instead of adding instances.

## Database connections

Supabase gives three connection strings (project page, **Connect** button). Use:

| Use | String | Port | Env var |
|---|---|---|---|
| App request pool (web, worker) | Transaction pooler | 6543 | `DATABASE_URL` |
| Jobs, migrations, worker lock, admin CLI | Session pooler | 5432 | `DATABASE_DIRECT_URL` |
| `pg_restore` from your computer | Session pooler (or Direct if your network has IPv6) | 5432 | |

- Render has no outbound IPv6 and Supabase's direct host (`db.<ref>.supabase.co`) is IPv6 only,
  so Render uses the pooler hosts (`aws-...pooler.supabase.com`, IPv4).
- The transaction pooler gives each transaction to whichever server connection is free.
  `db.py` therefore turns off psycopg's prepared statements on port 6543 (or with
  `DB_TRANSACTION_POOLER=1`), and migrations use transaction-scoped locks. Anything that keeps
  session state (the worker's lock, the one-time backfill's lock, long jobs) goes through
  `DATABASE_DIRECT_URL`.
- Append `?sslmode=require` to both strings, and URL-encode the password if it has symbols.
- Limits on Micro: 60 direct connections and 200 pooler clients. The pooler's own server
  connections ("Pool Size", Database settings) are shared by all clients. Keyn uses
  `DB_POOL_MAX` (10) pooler clients per web instance and 4 for the worker, so 3 web
  instances use 34 of 200; session connections stay around 5 (worker lock, cron jobs,
  pre-deploy, admin CLI). Raise the compute size before raising these.

## Environment variables

Set on Render per service (`render.yaml` lists them; secrets are `sync: false`, asked once when
the Blueprint is first applied). W = web, K = worker, C = cron jobs.

| Variable | Services | Required | Notes |
|---|---|---|---|
| `DATABASE_URL` | W K C | yes | Supabase transaction pooler (6543) |
| `DATABASE_DIRECT_URL` | W K C | yes on Supabase | Supabase session pooler (5432); unset means `DATABASE_URL` for everything |
| `KEYN_ROLE` | W K | yes | `web` / `worker` (in render.yaml); default `all` |
| `DB_POOL_MAX` | W K | no | pool size per process (default 10) |
| `DB_TRANSACTION_POOLER` | any | no | `1` forces prepared statements off (a pooler on another port); `0` forces on |
| `CANONICAL_HOST` | W | at cutover | e.g. `keyn.com`: every other hostname redirects there |
| `HSTS` | W | after cutover | `1` once the site is HTTPS only |
| `SUPABASE_URL` | W | yes | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`) | W | yes | publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`) | W | yes | server only |
| `SUPABASE_JWT_SECRET` | W | legacy only | only if the project still uses the legacy JWT secret |
| `AUTH_PROVIDERS` | W | no | `google` (add `,apple` later) |
| `TURNSTILE_SITE_KEY` | W | with CAPTCHA | see `supabase.md` |
| `RSS2JSON_KEY` | W | yes | news feeds |
| `FRED_API_KEY` | W | yes | macro charts |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_PRO_YEARLY` | W (`STRIPE_SECRET_KEY` and `PAYWALL` on C too) | to charge | billing; while `STRIPE_SECRET_KEY` is blank everything is free and pricing shows "Opening soon". A live key (`sk_live_`/`rk_live_`) turns the paywall on; a sandbox key doesn't, and only admins can check out with it. Webhook endpoint: `https://<site>/api/stripe/webhook`. Name the Stripe product "Keyn Unlocked" so checkout and receipt emails match |
| `PAYWALL`, `STRIPE_TRIAL_DAYS`, `SITE_URL` | W | no | `PAYWALL=off` keeps gating off with a live key, `PAYWALL=on` turns it on with a sandbox key; trial days for an account's first subscription; public URL that Stripe and broker portals return to (default: request host) |
| `RESEND_API_KEY`, `ALERTS_FROM` | C and `keyn-worker` | no | alert emails (Resend): new screen matches, at most one a day per user, from the nightly cron; price alerts from the worker (on Railway, from the web service). Blank keeps alerts on the site. `SITE_URL` there adds links; the worker needs `STRIPE_SECRET_KEY` and `PAYWALL` too, to apply the plan rules |
| `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY` | W C | for brokers | brokerage linking; blank hides the Connect card |
| `BROKER_SECRET_KEY` | W C | for brokers | Fernet key that encrypts broker secrets; generate once and never change it |
| `ADSENSE_CLIENT` | W | for ads | `ca-pub-...`; blank means no ads and an empty `/ads.txt` |
| `ADSENSE_SLOTS` | W | for ads | `home=123,stock=456,screener=789,community=012` (display ad unit IDs) |
| `ADSENSE_AUTO` | W | no | `1` fills a placement that has no unit ID with a responsive ad; off, that placement stays hidden |
| `YAHOO_BASE`, `QUOTE_CACHE_SECONDS` | W | no | defaults are fine |
| `WEB_CONCURRENCY`, `WEB_THREADS`, `WEB_TIMEOUT` | W | no | gunicorn processes (1), threads (32), timeout (30 s) |
| `GUNICORN_CMD_ARGS` | W | no | e.g. `--access-logfile -` for request logs |
| `PORT` | W | set by Render | |
| `SEC_USER_AGENT` | K C | yes | `Keyn Dashboard you@yourdomain` (SEC requires a contact) |
| `ALERT_WEBHOOK_URL` | C | recommended | Slack or Discord webhook for failed or stale jobs |
| `OPENFIGI_API_KEY` | C | no | faster CUSIP mapping for 13F holdings |
| `SEC_RATE`, `INSIDER_BACKFILL_DAYS`, `INST_BACKFILL_DAYS`, `OPENFIGI_MAX_PER_RUN`, `ANALYST_MIN_MCAP`, `ANALYST_MAX_MINUTES` | C | no | job tuning, defaults are fine |
| `DEBUG` | local | no | never in production |

Copy the current values from Railway (service, Variables tab). The GitHub Action uses only
`SEC_USER_AGENT` (a repository variable) and needs no change.

## Moving from Railway, step by step

You need: Postgres 17 client tools (`brew install libpq` on a Mac, then add its `bin` to PATH),
a Render account signed in with GitHub, a Cloudflare account, and the site's domain.

### 1. Cloudflare DNS (a few days ahead)
1. Cloudflare → **Add a domain** → Free plan. It copies your current DNS records; check that
   the record for the site still points at Railway.
2. At your registrar, change the nameservers to the two Cloudflare gives you. Wait until
   Cloudflare says the domain is **Active** (minutes to a day).
3. On the site's records, set TTL to 1 to 5 minutes while they are **DNS only** (grey cloud).
   Proxied records (orange) switch instantly anyway.
4. **SSL/TLS → Overview**: Full. **Edge Certificates**: Always Use HTTPS on, minimum TLS 1.2.

No domain yet (the site lives at the `up.railway.app` address)? Buy one in Cloudflare
(**Domain Registration**, sold at cost), skip the TTL step, and redirect the old address in
step 6.

### 2. Supabase project
1. Use the project created for sign-in (`supabase.md`). It must be in **US East**.
2. **Upgrade to Pro before restoring**: the free plan caps the database at 500 MB.
3. **Database → Settings**: SSL enforcement on. Note the Pool Size.
4. **Data API**: Keyn reads its data only through the app, never through Supabase's REST or
   GraphQL API. Remove `public` from **Exposed schemas** (or turn the Data API off; sign-in does
   not use it). `python db.py` also revokes the API roles' access to Keyn's tables on every run,
   because Supabase grants them full access to new tables by default.
5. **Connect**: copy the Transaction pooler and Session pooler strings.

### 3. Rehearsal copy (no downtime)
In a terminal, from a checkout of `main` with `pip install -r requirements.txt` done:

```bash
export RAILWAY_URL='postgresql://...'   # Railway: Postgres service, Connect, public URL
export SB_SESSION='postgresql://postgres.<ref>:<password>@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require'

# Tools must be at least the newer of the two server versions
psql "$RAILWAY_URL" -Atc "show server_version"; psql "$SB_SESSION" -Atc "show server_version"; pg_dump --version

# Size (Pro includes 8 GB of disk) and extensions (Keyn uses none: expect only plpgsql)
psql "$RAILWAY_URL" -Atc "select pg_size_pretty(pg_database_size(current_database()))"
psql "$RAILWAY_URL" -Atc "select extname from pg_extension"

# Dump: custom format; owners and grants left out because Supabase's roles differ
pg_dump "$RAILWAY_URL" --format=custom --no-owner --no-privileges --file=keyn.dump

# Restore. --clean --if-exists makes it safe to repeat (it replaces Keyn's tables only)
pg_restore --no-owner --no-privileges --clean --if-exists --jobs=4 --dbname="$SB_SESSION" keyn.dump
psql "$SB_SESSION" -c "ANALYZE"

# Every table's row count must match
COUNT_SQL="select table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1"
diff <(psql "$RAILWAY_URL" -Atc "$COUNT_SQL") <(psql "$SB_SESSION" -Atc "$COUNT_SQL") && echo "row counts match"

# Pending migrations + lock the Data API out of Keyn's tables
DATABASE_URL="$SB_SESSION" python db.py
```

`db.py` should print `revoked Supabase Data API access to public tables` the first time.
Extension other than plpgsql listed? Enable it under **Database → Extensions** before restoring.

### 4. Render
Restore first: every service migrates on start, so a service pointed at an empty database
would create empty tables (and the one-time backfill would record itself as done).

1. render.com → sign up with GitHub, allow access to the Keyn repo. Workspace plan **Pro** for
   autoscaling; on Hobby, replace the `scaling:` block in `render.yaml` with `numInstances: 1`.
2. Optional check: install the Render CLI and run `render blueprints validate`.
3. **New → Blueprint** → the repo, branch `main` → Render lists `keyn-web`, `keyn-worker`,
   `keyn-nightly`, `keyn-check` → fill in the values (table above; leave optional ones empty)
   → **Apply**. Leave `CANONICAL_HOST` unset for now.
4. Watch the first deploys: `keyn-web` pre-deploy prints `migrations up to date`; the worker
   prints `running: housekeeping, index-sampler, top-backfill`.

### 5. Smoke test on `https://keyn-web.onrender.com`
- `/healthz?db=1` returns `{"db": true, "ok": true, "role": "web"}`.
- `/api/status`: the same jobs and last-success times as on Railway.
- Home, markets, a stock page (`/stock.html?s=AAPL`) with every tab, the screener, the Keyn
  index page. In market hours, the index's 1D chart gains a point every minute (the worker).
- Sign-in: add `https://keyn-web.onrender.com/*` to Supabase **Authentication → URL
  Configuration → Redirect URLs** for the test, then sign in and check the profile and a
  synced portfolio.
- `keyn-check` → **Trigger Run** → its log ends without errors.

### 6. Cutover (about 30 minutes, at a quiet hour, not while a nightly run is due)
1. Railway: pause the cron service, then stop the web service. From here sign-ups and edits
   would be lost, so the site is down until step 4.
2. Final copy: the dump, restore, ANALYZE, row count and `python db.py` commands from step 3.
3. Render: **Restart** `keyn-web` and `keyn-worker` (they cached rehearsal data).
4. Render `keyn-web` → **Settings → Custom Domains**: add `keyn.com` and `www.keyn.com`.
   Cloudflare DNS: point both at `keyn-web.onrender.com` (CNAME; Cloudflare flattens it at
   the root), **DNS only** until Render shows the domain verified and its certificate issued,
   then switch both to **Proxied**.
5. Render `keyn-web` → Environment: `CANONICAL_HOST=keyn.com`. Then `www` and the onrender
   address redirect to it.
6. Supabase Auth: Site URL `https://keyn.com`; remove the onrender redirect URL.
7. Only if the old Railway address had visitors: start the Railway web service again with
   `CANONICAL_HOST=keyn.com` and `KEYN_ROLE=web`, so old links redirect (until you decommission).
8. Check the live site, sign-in and `/healthz?db=1` through Cloudflare. After a day of clean
   HTTPS, set `HSTS=1` on `keyn-web`.

### 7. The days after
- That evening: `keyn-nightly` runs (Render → keyn-nightly → Logs); next morning `/api/status`
  shows fresh successes.
- Next score refresh: the GitHub Action commits `data/score.json` to `main` and Render redeploys
  all services (`autoDeployTrigger: commit`). The Action never touches the database, so it
  needs no change. Keep `commit`: `checksPass` would skip those deploys, as the repo has no CI
  checks.
- Optional Cloudflare hardening: Security → WAF managed rules on. Leave **Bot Fight Mode off**:
  rules cannot exempt paths from it, and it can block webhooks such as Stripe's.
  Visitors' real IP is in the `CF-Connecting-IP` header if per-IP limits are added later.

### Rollback
- Before step 4 of the cutover: start the Railway web service and cron again. Nothing else
  changed.
- After it: in Cloudflare, point the records back at Railway's target (keep the custom domain
  set up in Railway until you decommission), unset `CANONICAL_HOST` and `KEYN_ROLE` on Railway
  and start its web service and cron. Copy back what users wrote on Supabase since
  the cutover:
  ```bash
  pg_dump "$SB_SESSION" --format=custom --no-owner --no-privileges --schema=public --file=back.dump
  pg_restore --no-owner --no-privileges --clean --if-exists --dbname="$RAILWAY_URL" back.dump
  ```
- Keep Railway (stopped or redirecting, database intact) for two weeks.

### Decommission Railway (after two quiet weeks)
1. Archive: `pg_dump "$RAILWAY_URL" --format=custom --file=railway-final.dump`, and store it
   encrypted (it holds user emails).
2. Delete Railway's cron and web services, then the Postgres service and its volume, then the
   project, and cancel the plan. Keep a tiny redirecting web service only if the old address
   still gets visits.
3. Repo: the `Procfile` can stay (any Heroku-style host can use it). Remove Railway mentions in
   `app.py`'s header and `research/score/lookback.py`.

## Operating notes
- **Scaling**: each web instance keeps its own caches and fetches Yahoo and Nasdaq on its own,
  so instances multiply upstream traffic. Grow the instance (`pro`: 4 GB, 2 CPU) before
  raising `maxInstances`. `WEB_CONCURRENCY` above 1 multiplies memory the same way.
- **Health**: `/healthz` makes no upstream or database calls, so a slow source or a database
  blip never takes instances out of rotation; `/healthz?db=1` (for an uptime monitor) also
  checks Postgres.
- **Backups**: Supabase Pro keeps 7 daily backups. Add point-in-time recovery once user data
  (ratings, posts, payments) matters.
- **Moving off Render later**: the image does not change. Web: the default command with
  `KEYN_ROLE=web` behind a load balancer checking `/healthz`; worker: `python worker.py` as a
  single task; jobs: scheduled tasks running `python -m jobs.run nightly`; migrations:
  `python db.py` before each rollout.
- **Local run of the image**: `docker build -f deploy/Dockerfile -t keyn .` then
  `docker run -p 5000:5000 -e DATABASE_URL=... keyn` (role `all`).
