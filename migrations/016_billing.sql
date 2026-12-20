-- Plans and payments. Stripe is the source of truth for paid subscriptions (mirrored here by
-- its webhook); comp codes and admin grants give Pro without Stripe.

CREATE TABLE IF NOT EXISTS billing_customers (
    user_id             UUID PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
    stripe_customer_id  TEXT NOT NULL UNIQUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every reason a user has a paid plan. The user's plan is the best active row.
CREATE TABLE IF NOT EXISTS entitlements (
    id          BIGSERIAL PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    plan        TEXT NOT NULL,
    source      TEXT NOT NULL CHECK (source IN ('stripe', 'code', 'admin')),
    source_ref  TEXT NOT NULL,                 -- Stripe subscription id, promo code, or admin note
    status      TEXT NOT NULL DEFAULT 'active',-- Stripe status for subscriptions (active, trialing, past_due, canceled ...)
    starts_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    ends_at     TIMESTAMPTZ,                   -- NULL: until cancelled
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, source, source_ref)
);
CREATE INDEX IF NOT EXISTS entitlements_user_idx ON entitlements (user_id);

-- Codes you generate. comp: free Pro for `months` (NULL = forever), no card needed.
-- discount: percent off at Stripe checkout for `months` (NULL = forever), mirrored to a Stripe promotion code.
CREATE TABLE IF NOT EXISTS promo_codes (
    code              TEXT PRIMARY KEY,         -- stored upper-case
    kind              TEXT NOT NULL CHECK (kind IN ('comp', 'discount')),
    percent_off       SMALLINT CHECK (percent_off BETWEEN 1 AND 100),
    months            SMALLINT CHECK (months > 0),
    max_redemptions   INTEGER CHECK (max_redemptions > 0),
    redemptions       INTEGER NOT NULL DEFAULT 0,
    expires_at        TIMESTAMPTZ,
    stripe_coupon_id  TEXT,
    stripe_promo_id   TEXT,
    note              TEXT,
    created_by        UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    disabled_at       TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
    code         TEXT NOT NULL REFERENCES promo_codes (code),
    user_id      UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    redeemed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (code, user_id)
);

-- Stripe webhook events already handled (Stripe can deliver the same event more than once).
CREATE TABLE IF NOT EXISTS stripe_events (
    id           TEXT PRIMARY KEY,
    type         TEXT NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
