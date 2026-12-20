"""
Setup check for admins (/api/admin/setup, shown on admin.html): whether each outside service the
site depends on is connected, read from the running site itself, with the next step for anything
missing. Read-only. Nothing secret is returned: only modes, ids, counts and dates.
"""
import datetime
import os
import pathlib

from flask import Blueprint, request

import db
from features import accounts, billing, plans
from features.accounts import admin_required
from features.common import ok, one, rows

bp = Blueprint("setup", __name__)
ROOT = pathlib.Path(__file__).resolve().parent.parent

# Jobs the nightly run does every day, and how old their last success may be
DAILY_JOBS = ("prices", "financials", "insiders", "institutions", "analysts", "technicals", "screen_alerts")
STALE_H = 36


def _item(label, state, detail="", fix=""):
    """state: ok | todo (needed) | optional (not needed to launch) | check (can't be read from here)."""
    return {"label": label, "state": state, "detail": detail, "fix": fix}


def _domain():
    site = os.environ.get("SITE_URL", "").rstrip("/")
    canon = os.environ.get("CANONICAL_HOST", "")
    hsts = os.environ.get("HSTS", "").lower() in ("1", "true")
    https = request.headers.get("X-Forwarded-Proto", request.scheme) == "https"
    return [
        _item("SITE_URL", "ok" if site.startswith("https://") else "todo", site or "not set",
              "Railway web and jobs: SITE_URL=https://keyninvest.com"),
        _item("CANONICAL_HOST", "ok" if canon else "todo", canon or "not set",
              "Railway web: CANONICAL_HOST=keyninvest.com"),
        _item("This page over HTTPS", "ok" if https else "todo", "yes" if https else "no",
              "Cloudflare SSL/TLS mode Full; Railway serves HTTPS"),
        _item("HSTS", "ok" if hsts else "optional", "on" if hsts else "off",
              "After a day of clean HTTPS, Railway web: HSTS=1"),
        _item("Terms and Privacy pages", "ok" if (ROOT / "terms.html").exists() and (ROOT / "privacy.html").exists() else "todo",
              "/terms.html, /privacy.html"),
    ]


def _accounts():
    if not accounts.live():
        return [_item("Supabase", "todo", "SUPABASE_URL or SUPABASE_ANON_KEY not set", "docs/setup/supabase.md")]
    out = [_item("Supabase project", "ok", accounts.SUPABASE_URL.split("//")[-1].split(".")[0])]
    s = accounts.auth_settings()
    if not s:
        out.append(_item("Supabase auth settings", "todo", "couldn't be read", "Check SUPABASE_URL and the publishable key"))
        return out
    ext = s.get("external") or {}
    out.append(_item("Email sign-up", "ok" if ext.get("email") else "todo", "on" if ext.get("email") else "off",
                     "Supabase: Authentication, Sign In / Providers, Email"))
    out.append(_item("Confirm email", "ok" if not s.get("mailer_autoconfirm") else "todo",
                     "required" if not s.get("mailer_autoconfirm") else "off: anyone can sign up as any address",
                     "Supabase: Email provider, Confirm email on"))
    out.append(_item("Sign-up open", "ok" if not s.get("disable_signup") else "todo",
                     "open" if not s.get("disable_signup") else "closed", "Supabase: Authentication, Sign In / Providers"))
    for p in accounts.PROVIDERS:
        on = bool(ext.get(p))
        out.append(_item(f"{p.title()} sign-in", "ok" if on else ("todo" if p == "google" else "optional"),
                         "on, button shown" if on else "off, button hidden",
                         "Google Cloud OAuth client, then Supabase: Sign In / Providers, Google"
                         if p == "google" else f"Set it up in Supabase, or remove {p} from AUTH_PROVIDERS"))
    out.append(_item("Custom email sender (SMTP)", "check", "Supabase doesn't report this",
                     "Supabase: Authentication, Emails, SMTP Settings, with Resend. Its built-in sender only "
                     "reaches your own team's addresses, so other people can't confirm their email without it"))
    out.append(_item("Bot check on sign-up", "ok" if accounts.CAPTCHA_SITE_KEY else "optional",
                     "Turnstile on" if accounts.CAPTCHA_SITE_KEY else "off", "docs/setup/supabase.md, section 9"))
    out.append(_item("Account deletion removes the login", "ok" if accounts.SERVICE_KEY else "todo",
                     "service key set" if accounts.SERVICE_KEY else "SUPABASE_SERVICE_ROLE_KEY not set"))
    n = one("SELECT count(*) AS n FROM profiles WHERE is_admin AND deleted_at IS NULL")["n"]
    out.append(_item("Admins", "ok", str(n)))
    return out


def _stripe():
    key = billing.STRIPE_KEY
    if not key:
        return [_item("Stripe", "todo", "STRIPE_SECRET_KEY not set: payments off, everything free",
                      "docs/setup/go-live.md, step 6")]
    mode = "sandbox" if billing.TEST_MODE else "live"
    out = [_item("Stripe key", "ok" if mode == "live" else "todo",
                 f"{mode} ({'restricted' if key.startswith('rk_') else 'secret'} key)",
                 "Switch to live keys once Stripe approves the account; run reset-test-billing first")]
    try:
        a = billing.stripe("GET", "/account")
        bp_ = a.get("business_profile") or {}
        desc = ((a.get("settings") or {}).get("payments") or {}).get("statement_descriptor")
        out.append(_item("Account can take payments", "ok" if a.get("charges_enabled") else "todo",
                         "yes" if a.get("charges_enabled") else "not yet (Stripe review)"))
        out.append(_item("Website on Stripe", "ok" if (bp_.get("url") or "").startswith("https://keyninvest.com") else "todo",
                         bp_.get("url") or "not set", "Stripe: Settings, Business, Public details"))
        out.append(_item("Support email on Stripe", "ok" if bp_.get("support_email") else "todo", bp_.get("support_email") or "not set"))
        out.append(_item("Statement descriptor", "ok" if desc else "todo", desc or "not set",
                         "Stripe: Settings, Business, Public details, e.g. KEYNINVEST.COM"))
    except Exception as e:
        out.append(_item("Stripe account", "check", f"couldn't read it ({str(e) or type(e).__name__})",
                         "A restricted key needs read access to Account to show this"))
    for interval, want in (("month", "month"), ("year", "year")):
        pid = billing.PRICES.get(interval)
        env = "STRIPE_PRICE_PRO_MONTHLY" if interval == "month" else "STRIPE_PRICE_PRO_YEARLY"
        if not pid:
            out.append(_item(env, "todo", "not set"))
            continue
        try:
            p = billing.stripe("GET", f"/prices/{pid}")
            rec = (p.get("recurring") or {}).get("interval")
            good = p.get("active") and rec == want
            out.append(_item(env, "ok" if good else "todo",
                             f"${(p.get('unit_amount') or 0) / 100:.2f} per {rec}" + ("" if p.get("active") else ", archived"),
                             "" if good else f"Use an active price billed every {want}"))
        except Exception as e:
            out.append(_item(env, "todo", f"Stripe says: {str(e) or type(e).__name__}",
                             "Price from the same mode (sandbox or live) as the key"))
    try:
        c = billing.stripe("GET", "/billing_portal/configurations", {"is_default": "true", "limit": 1})
        cfg = (c.get("data") or [None])[0]
        out.append(_item("Customer portal", "ok" if cfg and cfg.get("active") else "todo",
                         "saved" if cfg else "not saved", "Stripe: Settings, Billing, Customer portal, Save"))
    except Exception:
        out.append(_item("Customer portal", "check", "couldn't read it"))
    last = one("SELECT max(received_at) AS at, count(*) AS n FROM stripe_events")
    out.append(_item("Webhook secret", "ok" if billing.WEBHOOK_SECRET else "todo",
                     "set" if billing.WEBHOOK_SECRET else "not set", "Endpoint https://keyninvest.com/api/stripe/webhook, 6 events"))
    out.append(_item("Webhook deliveries", "ok" if last["n"] else "check",
                     f"{last['n']} received, last {last['at']:%Y-%m-%d %H:%M} UTC" if last["n"] else "none yet",
                     "Make a test purchase; Stripe, Webhooks shows failed deliveries"))
    out.append(_item("Paywall", "ok" if plans.paywall_on() else ("todo" if mode == "live" else "optional"),
                     "on" if plans.paywall_on() else "off: everything is free"))
    out.append(_item("Free trial", "optional", f"{billing.TRIAL_DAYS} days" if billing.TRIAL_DAYS else "none"))
    out.append(_item("Jobs service has the Stripe key", "check", "can't be read from the web service",
                     "Railway jobs: STRIPE_SECRET_KEY, same value as web"))
    return out


def _jobs():
    rs = {r["job"]: r for r in rows("""SELECT job, max(finished_at) FILTER (WHERE status = 'ok') AS ok_at,
                                              (array_agg(status ORDER BY started_at DESC))[1] AS last
                                       FROM job_runs GROUP BY job""")}
    now = datetime.datetime.now(datetime.timezone.utc)
    out = []
    for j in DAILY_JOBS:
        r = rs.get(j)
        at = r and r["ok_at"]
        fresh = at and (now - at).total_seconds() < STALE_H * 3600
        out.append(_item(f"Nightly: {j}", "ok" if fresh else "todo",
                         (f"last success {at:%Y-%m-%d %H:%M} UTC" if at else "never succeeded") +
                         (f", last run {r['last']}" if r and r["last"] != "ok" else ""),
                         "" if fresh else "Railway jobs service logs"))
    return out


def _extras():
    ads = os.environ.get("ADSENSE_CLIENT", "")
    snap = all(os.environ.get(k) for k in ("SNAPTRADE_CLIENT_ID", "SNAPTRADE_CONSUMER_KEY", "BROKER_SECRET_KEY"))
    return [
        _item("Google AdSense", "ok" if ads else "optional", ads or "off",
              "ADSENSE_CLIENT and ADSENSE_SLOTS; publish the consent messages in AdSense, Privacy & messaging"),
        _item("Brokerage linking", "ok" if snap else "optional", "on" if snap else "off",
              "SNAPTRADE_CLIENT_ID, SNAPTRADE_CONSUMER_KEY, BROKER_SECRET_KEY on web and jobs"),
        _item("Alert emails", "check", "set on the jobs service", "Railway jobs: RESEND_API_KEY, ALERTS_FROM"),
    ]


@bp.route("/api/admin/setup")
@admin_required
def api_admin_setup():
    groups = []
    for title, fn in (("Domain", _domain), ("Accounts", _accounts), ("Payments", _stripe),
                      ("Data jobs", _jobs), ("Optional", _extras)):
        try:
            items = fn()
        except Exception as e:
            items = [_item(title, "check", f"check failed: {type(e).__name__}")]
        groups.append({"title": title, "items": items})
    resp = ok({"groups": groups, "paywall": plans.paywall_on(), "db": db.enabled()})
    resp.headers["Cache-Control"] = "private, no-store"
    return resp
