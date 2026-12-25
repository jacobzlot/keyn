-- What each large holder of a stock paid for its shares, estimated from its quarterly reports (jobs/fund_costs.py):
-- the position at the end of `period`, a quarter whose reports are all in. The page adds the quarter after it.
CREATE TABLE IF NOT EXISTS fund_costs (
    symbol      TEXT NOT NULL,
    filer_cik   INTEGER NOT NULL,
    period      DATE NOT NULL,
    shares      DOUBLE PRECISION NOT NULL,   -- as reported that day (a later split is not in them)
    paid        DOUBLE PRECISION,            -- dollars for those shares; NULL = can't be told
    since       DATE,                        -- the first quarter in a row it was reported
    early       BOOLEAN NOT NULL DEFAULT false,   -- it already owned the stock in the first report we have of it
    PRIMARY KEY (symbol, filer_cik)
);
