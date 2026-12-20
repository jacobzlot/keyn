-- Accounts (Supabase Auth). Supabase owns sign-in, passwords, 2FA and sessions; this
-- database keeps the KEYN side of each user, keyed by the Supabase user id (JWT "sub").
-- No foreign key to auth.users, so this works whether or not the database is Supabase's.

CREATE TABLE IF NOT EXISTS profiles (
    id                 UUID PRIMARY KEY,
    email              TEXT,
    handle             TEXT NOT NULL,
    display_name       TEXT,
    bio                TEXT,
    avatar_url         TEXT,
    is_admin           BOOLEAN NOT NULL DEFAULT false,
    ratings_anonymous  BOOLEAN NOT NULL DEFAULT false,   -- default for new ratings
    portfolio_public   BOOLEAN NOT NULL DEFAULT false,
    mfa_enabled        BOOLEAN NOT NULL DEFAULT false,   -- has a verified 2FA factor: aal1 tokens refused
    goals              TEXT[],
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at       TIMESTAMPTZ,
    deleted_at         TIMESTAMPTZ                       -- account closed: profile hidden, ratings stay
);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_handle_idx ON profiles (lower(handle));

-- Synced browser state (portfolio, cash, shortlist, goals): one JSON value per key.
CREATE TABLE IF NOT EXISTS user_state (
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    key         TEXT NOT NULL,
    value       JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);

-- Write rate limits shared by every app instance (posts, ratings, handle changes ...).
CREATE TABLE IF NOT EXISTS rate_events (
    bucket  TEXT NOT NULL,
    at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rate_events_bucket_idx ON rate_events (bucket, at);
