-- Index constituents (S&P 500 for the home-page market map), refreshed weekly
CREATE TABLE index_members (
    index_code    TEXT NOT NULL,          -- 'sp500'
    symbol        TEXT NOT NULL,          -- Yahoo form (BRK-B)
    name          TEXT NOT NULL,
    sector        TEXT,                   -- GICS sector
    sub_industry  TEXT,                   -- GICS sub-industry
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (index_code, symbol)
);
