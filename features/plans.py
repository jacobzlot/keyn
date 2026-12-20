"""
Plans and feature gating.

FEATURES says which plan each gated capability needs. Move a feature between "free" and
"pro" here; the server checks it (require_feature) and the browser gets the same answers in
/api/me "entitlements" to show or hide things.

Until a live Stripe key is set (STRIPE_SECRET_KEY=sk_live_...) every gated feature is open, so the
site works before billing goes live, and a sandbox key alone locks nobody out. PAYWALL=off forces
that too; PAYWALL=on enforces it anyway.
"""
import functools
import os

from features.common import ApiError, one

PLANS = ["free", "pro"]                     # ordered: a plan includes everything below it
PLAN_NAMES = {"free": "Free", "pro": "Keyn Unlocked"}   # "pro" is the stored plan id; this is its name

FEATURES = {
    "no_ads":              "pro",   # ad-free pages
    "lab":                 "pro",   # Laboratory raw data tables (on screen only; no bulk downloads)
    "broker_link":         "pro",   # link Robinhood, Schwab, ... (each linked user costs us per month)
    "technicals":          "pro",   # the stock page's Technicals view and its chart data
    "full_history":        "pro",   # financials, earnings and metrics older than FREE_HISTORY_YEARS
    "ownership_full":      "pro",   # insider and 13F tables, changes over time, filters
    "advanced_screener":   "pro",   # saved screens, extra filters, new-match alerts
    "portfolio_analytics": "pro",   # sector exposure, return vs the S&P 500, dividends, risk
    "time_machine":        "pro",
}

FREE_HISTORY_YEARS = 5


def paywall_on():
    mode = os.environ.get("PAYWALL", "").lower()
    if mode in ("off", "0", "false"):
        return False
    if mode in ("on", "1", "true"):
        return True
    # on by itself only with a live key: a sandbox key on the live site must not lock anyone out
    return os.environ.get("STRIPE_SECRET_KEY", "").startswith(("sk_live_", "rk_live_"))


def plan_of(user_id):
    """The user's current plan name ("free" if nothing active)."""
    if not user_id:
        return "free"
    r = one("""SELECT plan FROM entitlements
               WHERE user_id = %s AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
                 AND status IN ('active', 'trialing', 'past_due')
               ORDER BY array_position(%s::text[], plan) DESC NULLS LAST LIMIT 1""", (user_id, PLANS))
    return r["plan"] if r else "free"


def has(plan, feature):
    need = FEATURES.get(feature, "free")
    if not paywall_on():
        return True
    return PLANS.index(plan if plan in PLANS else "free") >= PLANS.index(need)


def entitlements(plan):
    return {f: has(plan, f) for f in FEATURES}


def paid_features():
    """Feature keys that need a paid plan right now (empty while the paywall is off)."""
    return sorted(f for f, need in FEATURES.items() if need != "free") if paywall_on() else []


def user_has(user, feature):
    """For a current_user() dict (or None for signed-out visitors)."""
    if not paywall_on():
        return True
    if user is None:
        return FEATURES.get(feature, "free") == "free"
    if "plan" not in user:
        user["plan"] = plan_of(user["id"])
    return has(user["plan"], feature)


def require_feature(feature):
    """Decorator: 401 when signed out (for paid features), 402 when the plan doesn't include it."""
    def deco(fn):
        @functools.wraps(fn)
        def wrap(*a, **kw):
            from features.accounts import current_user
            user = current_user(required=False)
            if not user_has(user, feature):
                if user is None:
                    raise ApiError("Sign in to use this.", 401)
                raise ApiError(f"This is part of {PLAN_NAMES[FEATURES[feature]]}.", 402, "upgrade_required",
                               feature=feature, plan=FEATURES[feature])
            return fn(*a, **kw)
        return wrap
    return deco
