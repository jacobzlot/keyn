-- Companies on the home page's stock market maps, refreshed weekly (jobs/markets.py)
CREATE TABLE market_members (
    market    TEXT NOT NULL,        -- 'us', 'hk', ... (market_map.py)
    symbol    TEXT NOT NULL,        -- Yahoo form (0700.HK)
    name      TEXT NOT NULL,
    sector    TEXT NOT NULL,
    industry  TEXT NOT NULL,
    rank      INTEGER NOT NULL,     -- by market cap, 1 = largest
    PRIMARY KEY (market, symbol)
);
