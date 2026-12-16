-- KEYN Top Rated index during the trading day: one row a minute from live quotes (app.py sampler).
-- % change from the previous close for the index and the S&P 500 (SPY). Kept 10 days.
CREATE TABLE IF NOT EXISTS keyn_index_intraday (
    ts       TIMESTAMPTZ PRIMARY KEY,
    day      DATE NOT NULL,
    chg      REAL NOT NULL,
    spy_chg  REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS keyn_index_intraday_day ON keyn_index_intraday (day);
