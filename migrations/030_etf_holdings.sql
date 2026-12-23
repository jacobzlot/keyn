-- Which ETFs hold a stock, from each fund's latest N-PORT report to the SEC (jobs/etf_holdings.py)
CREATE TABLE etf_reports (
    symbol       TEXT PRIMARY KEY,        -- the ETF
    period       DATE,                    -- the day its holdings are from; NULL = it files no such report
    accession    TEXT,
    checked_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE etf_holdings (
    etf      TEXT NOT NULL REFERENCES etf_reports (symbol) ON DELETE CASCADE,
    symbol   TEXT NOT NULL,               -- the stock
    weight   REAL NOT NULL,               -- share of the fund on that day, 0.05 = 5%
    value    BIGINT NOT NULL,             -- dollars on that day
    PRIMARY KEY (etf, symbol)
);
CREATE INDEX etf_holdings_symbol_idx ON etf_holdings (symbol, value DESC);
