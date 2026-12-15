-- Last good response from each outside data source (Yahoo, Nasdaq, CNN, FRED), so the site can
-- keep serving it through an outage or a restart. Written by app.cached(); old rows pruned there.
CREATE TABLE IF NOT EXISTS api_snapshots (
    key       TEXT PRIMARY KEY,
    body      TEXT NOT NULL,
    saved_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_snapshots_saved_idx ON api_snapshots (saved_at);

-- When jobs/history.py last stored each ticker's 2 years of daily bars in price_daily.
CREATE TABLE IF NOT EXISTS price_history_state (
    symbol        TEXT PRIMARY KEY,
    refreshed_at  TIMESTAMPTZ NOT NULL
);
