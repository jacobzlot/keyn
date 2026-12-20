-- Advanced screener (plan feature "advanced_screener"): screens saved to the account and
-- new-match alerts (features/screens.py, jobs/screen_alerts.py).

-- A saved screen. id is the "my-..." id of screener.html?id=..., kept from the browser's own list
-- when imported, so links made before the import keep working.
CREATE TABLE IF NOT EXISTS screens (
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    id          TEXT NOT NULL,
    name        TEXT NOT NULL,
    descr       TEXT NOT NULL DEFAULT '',
    spec        JSONB NOT NULL,                -- {"cols", "filters", "sort", "dir"} as screener-lib.js keeps them
    alerts      BOOLEAN NOT NULL DEFAULT false,
    matches     TEXT[],                        -- symbols matching at the last alert run (NULL: not run yet)
    matched_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS screens_alerts_idx ON screens (user_id) WHERE alerts;

-- Stocks that started matching an alert-on screen: the "N new" in the screener and the alert email.
CREATE TABLE IF NOT EXISTS screen_matches (
    id          BIGSERIAL PRIMARY KEY,
    user_id     UUID NOT NULL,
    screen_id   TEXT NOT NULL,
    symbol      TEXT NOT NULL,
    found_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at     TIMESTAMPTZ,
    emailed_at  TIMESTAMPTZ,
    FOREIGN KEY (user_id, screen_id) REFERENCES screens (user_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS screen_matches_user_idx ON screen_matches (user_id, found_at DESC);
CREATE INDEX IF NOT EXISTS screen_matches_unread_idx ON screen_matches (user_id, screen_id) WHERE read_at IS NULL;

-- Alert emails: at most one per user per day.
CREATE TABLE IF NOT EXISTS screen_alert_mail (
    user_id  UUID PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
    sent_on  DATE NOT NULL
);

-- Stocks per column at the last alert run. A column that suddenly loses most of its values (a data
-- job failed) holds back the screens that filter on it, so its return isn't a flood of "new" matches.
CREATE TABLE IF NOT EXISTS screen_alert_state (
    id      SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    stocks  INTEGER NOT NULL,
    counts  JSONB NOT NULL,
    ran_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
