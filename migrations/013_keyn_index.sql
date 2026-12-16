-- KEYN Top Rated index, live (jobs/keyn_index.py). The backtest before the live start is data/keyn_index.json.
-- One portfolio per month: every stock rated 9 or 10, weights by market cap on the day it was built.
CREATE TABLE IF NOT EXISTS keyn_index_portfolios (
    formed  DATE NOT NULL,          -- close the portfolio was built at
    symbol  TEXT NOT NULL,
    score   SMALLINT,
    weight  REAL NOT NULL,
    PRIMARY KEY (formed, symbol)
);
-- Closing levels, continuing the backtest's scale (100 at its start).
CREATE TABLE IF NOT EXISTS keyn_index_daily (
    day    DATE PRIMARY KEY,
    level  REAL NOT NULL,
    spy    REAL NOT NULL,
    n      INT NOT NULL
);
