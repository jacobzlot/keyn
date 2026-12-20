-- Public analyst ratings by members: Buy / Hold / Sell with an optional price target.
-- Permanent: a trigger refuses every UPDATE and DELETE, so a call can never be edited or removed
-- (a member who changes their mind posts a new rating, which closes the old one).
CREATE TABLE IF NOT EXISTS ratings (
    id            BIGSERIAL PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES profiles (id),
    symbol        TEXT NOT NULL,
    rating        TEXT NOT NULL CHECK (rating IN ('buy', 'hold', 'sell')),
    price_target  REAL CHECK (price_target > 0),
    horizon_days  SMALLINT NOT NULL DEFAULT 365 CHECK (horizon_days IN (90, 180, 365)),
    price_at      REAL NOT NULL CHECK (price_at > 0),   -- price when posted: returns are measured from here
    anonymous     BOOLEAN NOT NULL DEFAULT false,
    note          TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ratings_symbol_idx ON ratings (symbol, created_at DESC);
CREATE INDEX IF NOT EXISTS ratings_user_idx ON ratings (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION ratings_are_permanent() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'ratings are permanent: they cannot be edited or deleted';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ratings_permanent ON ratings;
CREATE TRIGGER ratings_permanent BEFORE UPDATE OR DELETE ON ratings
    FOR EACH ROW EXECUTE FUNCTION ratings_are_permanent();
-- TRUNCATE skips row triggers, so block it too
DROP TRIGGER IF EXISTS ratings_permanent_truncate ON ratings;
CREATE TRIGGER ratings_permanent_truncate BEFORE TRUNCATE ON ratings
    FOR EACH STATEMENT EXECUTE FUNCTION ratings_are_permanent();

-- How each rating is doing (recomputed nightly from price_daily; kept apart so ratings stay untouched).
CREATE TABLE IF NOT EXISTS rating_outcomes (
    rating_id    BIGINT PRIMARY KEY REFERENCES ratings (id),
    end_day      DATE NOT NULL,          -- last day measured: today, the horizon end, or when replaced
    end_price    REAL,
    ret          REAL,                   -- stock return since the rating
    bench_ret    REAL,                   -- S&P 500 (SPY) return over the same days
    excess       REAL,                   -- signed: sell ratings score when the stock lags
    success      BOOLEAN,                -- buy beat the S&P 500 / sell lagged it; NULL for hold or too new
    target_hit   BOOLEAN,                -- price reached the target within the horizon
    closed       BOOLEAN NOT NULL,       -- horizon over or replaced by a newer rating
    closed_by    BIGINT,                 -- the newer rating that replaced it
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Leaderboard rows for members ('user') and Wall Street firms ('firm', from analyst_actions).
CREATE TABLE IF NOT EXISTS analyst_scores (
    kind           TEXT NOT NULL CHECK (kind IN ('user', 'firm')),
    entity         TEXT NOT NULL,        -- user id or firm name
    ratings        INTEGER NOT NULL,     -- all ratings
    scored         INTEGER NOT NULL,     -- buy/sell ratings old enough to judge
    success_rate   REAL,
    avg_excess     REAL,
    avg_return     REAL,
    target_hits    INTEGER,
    targets        INTEGER,
    score          REAL,                 -- ranking value: average excess return, shrunk toward 0 for few calls
    rank           INTEGER,              -- among everyone with enough scored ratings (users and firms)
    user_rank      INTEGER,              -- among members only
    percentile     REAL,
    stars          REAL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, entity)
);
CREATE INDEX IF NOT EXISTS analyst_scores_rank_idx ON analyst_scores (rank) WHERE rank IS NOT NULL;
