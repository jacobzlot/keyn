"""
Billing: Stripe subscriptions, discount codes, comp (free Keyn Unlocked) codes.

Stripe is called over its REST API with `requests` (no SDK). Env:
  STRIPE_SECRET_KEY            sk_live_... / sk_test_...   (billing is off until set)
  STRIPE_WEBHOOK_SECRET        whsec_... from the webhook endpoint for /api/stripe/webhook
  STRIPE_PRICE_PRO_MONTHLY     price_... for Keyn Unlocked billed monthly
  STRIPE_PRICE_PRO_YEARLY      price_... for Keyn Unlocked billed yearly (optional)
  STRIPE_TRIAL_DAYS            optional free trial, in days, for an account's first subscription
                               (a card is collected up front; no card at the end cancels it)

With a test key (sk_test_/rk_test_) only admins can start checkout, and the paywall stays off
unless PAYWALL=on, so a sandbox can be tried on the live site. Before switching to live keys,
clear the sandbox records: python -m features.admin reset-test-billing

Webhook events: checkout.session.completed, customer.subscription.created / .updated / .deleted,
invoice.paid, invoice.payment_failed. Subscription events are re-read from Stripe, so events that
arrive out of order can't leave a stale state.

Codes (admin page or API):
  comp      free Keyn Unlocked for N months (or forever) with no card: friends and family, press, testers
  discount  percent off at checkout for N months (or forever): mirrored into a Stripe coupon +
            promotion code so Stripe applies it and handles proration and invoices
"""
import datetime
import hashlib
import hmac
import os
import secrets
import threading
import time

import requests
from flask import Blueprint, request

import db
from features import accounts, plans
from features.accounts import admin_required, current_user, login_required
from features.common import ApiError, body, execute, ok, one, rate_limit, require_db, rows

bp = Blueprint("billing", __name__)

STRIPE_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
PRICES = {k: v for k, v in (("month", os.environ.get("STRIPE_PRICE_PRO_MONTHLY", "")),
                            ("year", os.environ.get("STRIPE_PRICE_PRO_YEARLY", ""))) if v}
PRICE_PLAN = {v: "pro" for v in PRICES.values()}
TRIAL_DAYS = int(os.environ.get("STRIPE_TRIAL_DAYS", "0") or 0)
API = "https://api.stripe.com/v1"
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"     # no 0/O/1/I
LIVE_STATUSES = ("active", "trialing", "past_due")
TEST_MODE = STRIPE_KEY.startswith(("sk_test_", "rk_test_"))


def live():
    return bool(STRIPE_KEY and PRICES and db.enabled())


# ── Stripe REST ─────────────────────────────────────────────────────────────
def _form(data, prefix=""):
    """Nested dict/list → Stripe's form encoding (a[b][0]=c)."""
    out = []
    items = data.items() if isinstance(data, dict) else enumerate(data)
    for k, v in items:
        key = f"{prefix}[{k}]" if prefix else str(k)
        if isinstance(v, (dict, list)):
            out.extend(_form(v, key))
        elif v is not None:
            out.append((key, "true" if v is True else "false" if v is False else str(v)))
    return out


def stripe(method, path, data=None, idempotency_key=None):
    if not STRIPE_KEY:
        raise ApiError("Payments aren't set up yet", 503, "billing_off")
    headers = {"Authorization": f"Bearer {STRIPE_KEY}"}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    kw = {"params": _form(data)} if method == "GET" and data else {"data": _form(data)} if data else {}
    r = requests.request(method, API + path, headers=headers, timeout=20, **kw)
    d = r.json() if r.content else {}
    if r.status_code >= 400:
        msg = (d.get("error") or {}).get("message") or f"Stripe error {r.status_code}"
        raise ApiError(msg, 502 if r.status_code >= 500 else 400, "stripe_error")
    return d


# ── Plans for the pricing page ──────────────────────────────────────────────
_price_cache = {"at": 0, "data": None}
_price_lock = threading.Lock()


def price_list():
    """[{interval, amount, currency}] from Stripe, cached for an hour."""
    if not live():
        return []
    with _price_lock:
        if _price_cache["data"] is not None and time.time() - _price_cache["at"] < 3600:
            return _price_cache["data"]
        out = []
        for interval, pid in PRICES.items():
            try:
                p = stripe("GET", f"/prices/{pid}")
                out.append({"interval": interval, "amount": (p.get("unit_amount") or 0) / 100,
                            "currency": (p.get("currency") or "usd").upper()})
            except Exception:
                pass
        _price_cache.update(at=time.time(), data=out)
        return out


# ── Entitlements ────────────────────────────────────────────────────────────
def _ts(v):
    return datetime.datetime.fromtimestamp(int(v), datetime.timezone.utc) if v else None


def _sub_period_end(sub):
    # Newer Stripe API versions keep the period on each item; older ones on the subscription.
    items = ((sub.get("items") or {}).get("data")) or []
    ends = [it.get("current_period_end") for it in items if it.get("current_period_end")]
    return max(ends) if ends else sub.get("current_period_end")


def sync_subscription(sub, user_id=None):
    """Mirror one Stripe subscription into entitlements."""
    customer = sub.get("customer")
    if user_id is None:
        user_id = (sub.get("metadata") or {}).get("user_id")
    if user_id is None and customer:
        r = one("SELECT user_id FROM billing_customers WHERE stripe_customer_id = %s", (customer,))
        user_id = r and str(r["user_id"])
    if not user_id or not one("SELECT 1 FROM profiles WHERE id = %s", (user_id,)):
        return None
    items = ((sub.get("items") or {}).get("data")) or []
    price = items[0]["price"]["id"] if items and items[0].get("price") else None
    plan = PRICE_PLAN.get(price, "pro")
    status = sub.get("status") or "active"
    period_end = _ts(_sub_period_end(sub))
    if status in ("canceled", "incomplete_expired", "unpaid"):
        ends = _ts(sub.get("ended_at")) or datetime.datetime.now(datetime.timezone.utc)
    elif sub.get("cancel_at_period_end") or sub.get("cancel_at"):
        ends = _ts(sub.get("cancel_at")) or period_end
    else:
        ends = None          # renews: open-ended while Stripe says it's live
    execute("""INSERT INTO entitlements (user_id, plan, source, source_ref, status, starts_at, ends_at, cancel_at_period_end)
               VALUES (%s, %s, 'stripe', %s, %s, COALESCE(%s, now()), %s, %s)
               ON CONFLICT (user_id, source, source_ref) DO UPDATE SET plan = EXCLUDED.plan,
                 status = EXCLUDED.status, ends_at = EXCLUDED.ends_at,
                 cancel_at_period_end = EXCLUDED.cancel_at_period_end, updated_at = now()""",
            (user_id, plan, sub["id"], status, _ts(sub.get("start_date")), ends,
             bool(sub.get("cancel_at_period_end"))))
    return user_id


def billing_state(user_id):
    """What the account page shows: the best active entitlement."""
    r = one("""SELECT plan, source, source_ref, status, ends_at, cancel_at_period_end FROM entitlements
               WHERE user_id = %s AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
                 AND status IN ('active', 'trialing', 'past_due')
               ORDER BY array_position(%s::text[], plan) DESC NULLS LAST, (source = 'stripe') DESC,
                        ends_at DESC NULLS FIRST LIMIT 1""", (user_id, plans.PLANS))
    has_customer = bool(one("SELECT 1 FROM billing_customers WHERE user_id = %s", (user_id,)))
    if not r:
        return {"plan": "free", "source": None, "hasCustomer": has_customer, "trialEligible": trial_eligible(user_id)}
    return {"plan": r["plan"], "source": r["source"], "status": r["status"],
            "endsAt": r["ends_at"].isoformat() if r["ends_at"] else None,
            "cancelAtPeriodEnd": r["cancel_at_period_end"], "hasCustomer": has_customer,
            "code": r["source_ref"] if r["source"] == "code" else None}


def _me_extras(user):
    st = billing_state(user["id"])
    user["plan"] = st["plan"]
    return {"plan": st["plan"], "planName": plans.PLAN_NAMES.get(st["plan"], st["plan"]),
            "billing": st, "entitlements": plans.entitlements(st["plan"])}


def _config_extras():
    return {"billing": {"live": live(), "paywall": plans.paywall_on(), "trialDays": TRIAL_DAYS,
                        "paid": plans.paid_features(), "planName": plans.PLAN_NAMES["pro"]},
            "plans": {"features": plans.FEATURES, "names": plans.PLAN_NAMES}}


def _close_account(user_id, conn):
    """Stop paid subscriptions right away when an account closes."""
    subs = conn.execute("""SELECT source_ref FROM entitlements WHERE user_id = %s AND source = 'stripe'
                           AND status IN ('active', 'trialing', 'past_due')""", (user_id,)).fetchall()
    for (sid,) in subs:
        try:
            stripe("DELETE", f"/subscriptions/{sid}")
        except Exception:
            pass   # the webhook still marks it; worst case cancel it in the Stripe dashboard


accounts.ME_EXTRAS.append(_me_extras)
accounts.CONFIG_EXTRAS.append(_config_extras)
accounts.ACCOUNT_CLOSERS.append(_close_account)


# ── Customer + checkout ─────────────────────────────────────────────────────
def _customer(user):
    r = one("SELECT stripe_customer_id FROM billing_customers WHERE user_id = %s", (user["id"],))
    if r:
        return r["stripe_customer_id"]
    c = stripe("POST", "/customers", {"email": user["email"], "metadata": {"user_id": user["id"]}},
               idempotency_key=f"customer-{user['id']}")
    execute("INSERT INTO billing_customers (user_id, stripe_customer_id) VALUES (%s, %s) ON CONFLICT (user_id) DO NOTHING",
            (user["id"], c["id"]))
    return one("SELECT stripe_customer_id FROM billing_customers WHERE user_id = %s", (user["id"],))["stripe_customer_id"]


def trial_eligible(user_id):
    """One free trial per account: only if it never had a Stripe subscription."""
    return bool(TRIAL_DAYS) and not one(
        "SELECT 1 FROM entitlements WHERE user_id = %s AND source = 'stripe' LIMIT 1", (user_id,))


def _base_url():
    return (os.environ.get("SITE_URL") or os.environ.get("APP_URL") or request.host_url).rstrip("/")


def _code_row(code):
    code = (code or "").strip().upper()
    r = one("SELECT * FROM promo_codes WHERE code = %s", (code,)) if code else None
    now = datetime.datetime.now(datetime.timezone.utc)
    if (not r or r["disabled_at"] or (r["expires_at"] and r["expires_at"] < now)
            or (r["max_redemptions"] and r["redemptions"] >= r["max_redemptions"])):
        raise ApiError("That code isn't valid or has been used up.", 404, "bad_code")
    return r


def _describe(r):
    months = r["months"]
    span = "forever" if not months else f"{months} month{'s' if months != 1 else ''}"
    if r["kind"] == "comp":
        return {"code": r["code"], "kind": "comp", "months": months, "label": f"Free {plans.PLAN_NAMES['pro']} for {span}" if months else f"Free {plans.PLAN_NAMES['pro']}, no end date"}
    return {"code": r["code"], "kind": "discount", "percentOff": r["percent_off"], "months": months,
            "label": f"{r['percent_off']}% off {plans.PLAN_NAMES['pro']} " + (f"for {span}" if months else "for as long as you subscribe")}


@bp.route("/api/billing/plans")
def api_plans():
    resp = ok({"live": live(), "prices": price_list(), "trialDays": TRIAL_DAYS,
               "features": plans.FEATURES, "names": plans.PLAN_NAMES})
    resp.headers["Cache-Control"] = "public, max-age=300"
    return resp


@bp.route("/api/billing/code/<code>")
@login_required
def api_code_check(code):
    rate_limit(f"code:{current_user()['id']}", 20, 3600)
    return ok(_describe(_code_row(code)))


@bp.route("/api/billing/redeem", methods=["POST"])
@login_required
def api_redeem():
    """Comp codes grant Keyn Unlocked here and now. Discount codes are applied at checkout instead."""
    user = current_user()
    rate_limit(f"code:{user['id']}", 20, 3600)
    r = _code_row(body().get("code"))
    if r["kind"] != "comp":
        return ok({**_describe(r), "applied": False})
    with db.pool().connection() as conn:
        with conn.transaction():
            if conn.execute("SELECT 1 FROM promo_redemptions WHERE code = %s AND user_id = %s",
                            (r["code"], user["id"])).fetchone():
                raise ApiError("You've already used this code.", 409)
            got = conn.execute("""UPDATE promo_codes SET redemptions = redemptions + 1 WHERE code = %s
                                  AND (max_redemptions IS NULL OR redemptions < max_redemptions) RETURNING 1""",
                               (r["code"],)).fetchone()
            if not got:
                raise ApiError("That code has been used up.", 404, "bad_code")
            conn.execute("INSERT INTO promo_redemptions (code, user_id) VALUES (%s, %s)", (r["code"], user["id"]))
            conn.execute("""INSERT INTO entitlements (user_id, plan, source, source_ref, ends_at)
                            VALUES (%s, 'pro', 'code', %s, CASE WHEN %s::int IS NULL THEN NULL
                                    ELSE now() + make_interval(months => %s::int) END)""",
                         (user["id"], r["code"], r["months"], r["months"]))
    return ok({**_describe(r), "applied": True, **_me_extras(user)})


@bp.route("/api/billing/checkout", methods=["POST"])
@login_required
def api_checkout():
    if not live():
        raise ApiError("Payments aren't set up yet", 503, "billing_off")
    user, d = current_user(), body()
    rate_limit(f"checkout:{user['id']}", 10, 3600)
    interval = d.get("interval") if d.get("interval") in PRICES else next(iter(PRICES))
    if TEST_MODE and not user["profile"]["is_admin"]:
        raise ApiError("Payments open soon.", 503, "billing_test_mode")
    st = billing_state(user["id"])
    if st["source"] == "stripe":
        raise ApiError(f"You already have {plans.PLAN_NAMES['pro']}. Manage it from Billing.", 409, "already_subscribed")
    data = {
        "mode": "subscription", "customer": _customer(user), "client_reference_id": user["id"],
        "line_items": [{"price": PRICES[interval], "quantity": 1}],
        "success_url": f"{_base_url()}/pricing.html?checkout=success",
        "cancel_url": f"{_base_url()}/pricing.html?checkout=canceled",
        "subscription_data": {"metadata": {"user_id": user["id"]}},
        "metadata": {"user_id": user["id"]},
        "billing_address_collection": "auto",
        "payment_method_collection": "if_required",
    }
    if trial_eligible(user["id"]):
        # Checkout skips the card when nothing is due today, so ask for it; a trial that still
        # ends with no card is cancelled rather than left past due (which keeps access).
        data["subscription_data"]["trial_period_days"] = TRIAL_DAYS
        data["subscription_data"]["trial_settings"] = {"end_behavior": {"missing_payment_method": "cancel"}}
        data["payment_method_collection"] = "always"
    code = (d.get("code") or "").strip()
    if code:
        r = _code_row(code)
        if r["kind"] != "discount" or not r["stripe_promo_id"]:
            raise ApiError("That code can't be used at checkout.", 400, "bad_code")
        data["discounts"] = [{"promotion_code": r["stripe_promo_id"]}]
        data["metadata"]["keyn_code"] = r["code"]
    else:
        data["allow_promotion_codes"] = True        # codes can also be typed on Stripe's page
    s = stripe("POST", "/checkout/sessions", data)
    return ok({"url": s["url"]})


@bp.route("/api/billing/portal", methods=["POST"])
@login_required
def api_portal():
    user = current_user()
    r = one("SELECT stripe_customer_id FROM billing_customers WHERE user_id = %s", (user["id"],))
    if not r:
        raise ApiError("No billing history yet.", 404)
    s = stripe("POST", "/billing_portal/sessions", {"customer": r["stripe_customer_id"],
                                                     "return_url": f"{_base_url()}/settings.html#subscription"})
    return ok({"url": s["url"]})


# ── Webhook ─────────────────────────────────────────────────────────────────
def verify_signature(payload, header, secret, tolerance=300, now=None):
    """Stripe-Signature: t=<ts>,v1=<hex hmac of "<ts>.<payload>">."""
    parts = {}
    for item in (header or "").split(","):
        k, _, v = item.strip().partition("=")
        parts.setdefault(k, []).append(v)
    try:
        ts = int(parts["t"][0])
    except (KeyError, ValueError):
        return False
    if abs((now or time.time()) - ts) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{ts}.".encode() + payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, sig) for sig in parts.get("v1", []))


@bp.route("/api/stripe/webhook", methods=["POST"])
def api_stripe_webhook():
    require_db()
    payload = request.get_data()
    if not WEBHOOK_SECRET or not verify_signature(payload, request.headers.get("Stripe-Signature"), WEBHOOK_SECRET):
        raise ApiError("bad signature", 400)
    import json
    event = json.loads(payload)
    with db.pool().connection() as conn:
        fresh = conn.execute("INSERT INTO stripe_events (id, type) VALUES (%s, %s) ON CONFLICT DO NOTHING RETURNING 1",
                             (event["id"], event["type"])).fetchone()
    if not fresh:
        return ok({"duplicate": True})
    try:
        _handle(event)
    except Exception:
        execute("DELETE FROM stripe_events WHERE id = %s", (event["id"],))   # let Stripe retry
        raise
    return ok()


def _handle(event):
    t, obj = event["type"], event["data"]["object"]
    if t == "checkout.session.completed" and obj.get("mode") == "subscription":
        uid = obj.get("client_reference_id") or (obj.get("metadata") or {}).get("user_id")
        if uid and obj.get("customer"):
            execute("INSERT INTO billing_customers (user_id, stripe_customer_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                    (uid, obj["customer"]))
        if obj.get("subscription"):
            sync_subscription(stripe("GET", f"/subscriptions/{obj['subscription']}"), uid)
        code = (obj.get("metadata") or {}).get("keyn_code")
        if code and uid:
            with db.pool().connection() as conn:
                if conn.execute("INSERT INTO promo_redemptions (code, user_id) VALUES (%s, %s) ON CONFLICT DO NOTHING RETURNING 1",
                                (code, uid)).fetchone():
                    conn.execute("UPDATE promo_codes SET redemptions = redemptions + 1 WHERE code = %s", (code,))
    elif t.startswith("customer.subscription."):
        # Stripe doesn't promise event order: mirror the subscription as it is now, not as the
        # event saw it (a canceled subscription can still be read)
        sync_subscription(stripe("GET", f"/subscriptions/{obj['id']}"))
    elif t in ("invoice.paid", "invoice.payment_failed"):
        sub = obj.get("subscription") or ((obj.get("parent") or {}).get("subscription_details") or {}).get("subscription")
        if sub:
            sync_subscription(stripe("GET", f"/subscriptions/{sub}"))


# ── Admin: codes ────────────────────────────────────────────────────────────
def _new_code(prefix):
    body_ = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
    return f"{prefix}-{body_[:4]}-{body_[4:]}" if prefix else f"{body_[:4]}-{body_[4:]}"


@bp.route("/api/admin/codes")
@admin_required
def api_admin_codes():
    rs = rows("""SELECT code, kind, percent_off, months, max_redemptions, redemptions, expires_at, note,
                        created_at, disabled_at FROM promo_codes ORDER BY created_at DESC LIMIT 500""")
    return ok({"codes": [{**{k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in r.items()},
                          "label": _describe(r)["label"]} for r in rs], "billingLive": live()})


@bp.route("/api/admin/codes", methods=["POST"])
@admin_required
def api_admin_codes_create():
    """Body: kind comp|discount, percentOff (discount), months (blank = forever), maxRedemptions
    (blank = unlimited), expiresAt (YYYY-MM-DD, optional), count (1-500), prefix, note, code (one custom code)."""
    d, user = body(), current_user()
    kind = d.get("kind")
    if kind not in ("comp", "discount"):
        raise ApiError("kind must be comp or discount")
    pct = None
    if kind == "discount":
        try:
            pct = int(d.get("percentOff"))
        except (TypeError, ValueError):
            raise ApiError("percentOff must be 1-100")
        if not 1 <= pct <= 100:
            raise ApiError("percentOff must be 1-100")
        if not STRIPE_KEY:
            raise ApiError("Discount codes need Stripe. Use a free-access code instead.", 503, "billing_off")
    months = int(d["months"]) if str(d.get("months") or "").strip() else None
    maxr = int(d["maxRedemptions"]) if str(d.get("maxRedemptions") or "").strip() else None
    if (months is not None and not 1 <= months <= 120) or (maxr is not None and maxr < 1):
        raise ApiError("months must be 1-120 and maxRedemptions at least 1")
    expires = None
    if d.get("expiresAt"):
        try:
            expires = datetime.datetime.fromisoformat(d["expiresAt"]).replace(tzinfo=datetime.timezone.utc)
        except ValueError:
            raise ApiError("expiresAt must be YYYY-MM-DD")
    count = max(1, min(500, int(d.get("count") or 1)))
    prefix = "".join(ch for ch in str(d.get("prefix") or "").upper() if ch.isalnum())[:12]
    custom = "".join(ch for ch in str(d.get("code") or "").upper() if ch.isalnum() or ch == "-")[:32]
    note = str(d.get("note") or "")[:200] or None
    codes = [custom] if custom else [_new_code(prefix) for _ in range(count)]

    coupon = None
    if kind == "discount":
        cp = {"percent_off": pct, "name": f"{pct}% off" + (f" for {months} mo" if months else ""),
              "duration": "repeating" if months else "forever"}
        if months:
            cp["duration_in_months"] = months
        coupon = stripe("POST", "/coupons", cp)["id"]
    made = []
    for code in codes:
        if one("SELECT 1 FROM promo_codes WHERE code = %s", (code,)):
            if custom:
                raise ApiError("That code already exists.", 409)
            continue
        promo = None
        if coupon:
            pc = {"coupon": coupon, "code": code, "metadata": {"keyn": "1"}}
            if maxr:
                pc["max_redemptions"] = maxr
            if expires:
                pc["expires_at"] = int(expires.timestamp())
            promo = stripe("POST", "/promotion_codes", pc)["id"]
        execute("""INSERT INTO promo_codes (code, kind, percent_off, months, max_redemptions, expires_at,
                                            stripe_coupon_id, stripe_promo_id, note, created_by)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (code, kind, pct, months, maxr, expires, coupon, promo, note, user["id"]))
        made.append(code)
    return ok({"codes": made}, 201)


@bp.route("/api/admin/codes/<code>/disable", methods=["POST"])
@admin_required
def api_admin_code_disable(code):
    r = one("SELECT stripe_promo_id FROM promo_codes WHERE code = %s", (code.upper(),))
    if not r:
        raise ApiError("No such code", 404)
    if r["stripe_promo_id"]:
        stripe("POST", f"/promotion_codes/{r['stripe_promo_id']}", {"active": False})
    execute("UPDATE promo_codes SET disabled_at = now() WHERE code = %s", (code.upper(),))
    return ok()
