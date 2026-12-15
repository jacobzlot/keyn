-- Dividend- and split-adjusted close from Yahoo's daily bars (jobs/history.py). Rows written by the
-- nightly quote snapshot have none; jobs/technicals.py carries the last adjustment factor forward.
ALTER TABLE price_daily ADD COLUMN IF NOT EXISTS adj_close REAL;

-- Technical rating per ticker, computed nightly from price_daily by jobs/technicals.py.
CREATE TABLE IF NOT EXISTS technical_ratings (
    symbol       TEXT PRIMARY KEY REFERENCES tickers (symbol) ON DELETE CASCADE,
    day          DATE NOT NULL,              -- trading day the rating is for
    rating       REAL NOT NULL,              -- 1 (Strong Sell) to 5 (Strong Buy)
    label        TEXT NOT NULL,
    parts        JSONB NOT NULL,             -- percentile of each part vs US stocks
    raw          JSONB NOT NULL,             -- the part values themselves
    computed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS technical_ratings_rating_idx ON technical_ratings (rating DESC);

-- One rating per ticker per trading day, about a year back (the stock page's chart).
CREATE TABLE IF NOT EXISTS technical_history (
    symbol  TEXT NOT NULL REFERENCES tickers (symbol) ON DELETE CASCADE,
    day     DATE NOT NULL,
    rating  REAL NOT NULL,
    PRIMARY KEY (symbol, day)
);
