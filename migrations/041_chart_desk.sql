-- The Technicals chart, kept with the account: drawings (features/charts.py) and price alerts
-- (features/charts.py, checked by jobs/price_alerts.py).

-- What a user drew on one stock, as tech-chart.js keeps it. rev goes up with every save, so a save
-- made from an older copy (another device) is noticed. An emptied chart keeps its row with [].
CREATE TABLE IF NOT EXISTS chart_drawings (
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    symbol      TEXT NOT NULL,
    shapes      JSONB NOT NULL,
    rev         INTEGER NOT NULL DEFAULT 1,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, symbol)
);

-- "Tell me when it gets there." One alert fires once. quote_at, high0 and low0 are the quote it was
-- set against: a high or low the day had already made does not count.
CREATE TABLE IF NOT EXISTS price_alerts (
    id          BIGSERIAL PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    symbol      TEXT NOT NULL,
    price       DOUBLE PRECISION NOT NULL CHECK (price > 0),
    above       BOOLEAN NOT NULL,               -- waits for the price to rise to it (false: fall to it)
    currency    TEXT,
    quote_at    TIMESTAMPTZ NOT NULL,
    high0       DOUBLE PRECISION,
    low0        DOUBLE PRECISION,
    split_day   DATE NOT NULL,                  -- splits up to this day are in the price
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    fired_at    TIMESTAMPTZ,
    read_at     TIMESTAMPTZ,
    emailed_at  TIMESTAMPTZ,
    mail_tries  SMALLINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS price_alerts_user_idx ON price_alerts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS price_alerts_waiting_idx ON price_alerts (symbol) WHERE fired_at IS NULL;
CREATE INDEX IF NOT EXISTS price_alerts_mail_idx ON price_alerts (fired_at) WHERE fired_at IS NOT NULL AND emailed_at IS NULL;

-- When the checker last got prices, and whether it can send email: the site says so.
CREATE TABLE IF NOT EXISTS price_alert_state (
    id      INTEGER PRIMARY KEY CHECK (id = 1),
    ran_at  TIMESTAMPTZ NOT NULL,
    email   BOOLEAN NOT NULL DEFAULT false
);
