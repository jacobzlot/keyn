-- F-6: institutional holdings from SEC 13F-HR filings

-- One row per 13F filing. `effective` marks the filings that make up a
-- manager's current report for a period (latest original/restatement plus
-- any later "new holdings" amendments).
CREATE TABLE inst_filings (
    accession       TEXT PRIMARY KEY,
    filer_cik       INTEGER NOT NULL,
    filer_name      TEXT NOT NULL,
    period          DATE NOT NULL,
    form            TEXT NOT NULL,
    amendment_type  TEXT,
    filed_date      DATE NOT NULL,
    positions       INTEGER NOT NULL DEFAULT 0,
    total_value     BIGINT,
    effective       BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX inst_filings_filer_idx ON inst_filings (filer_cik, period);
CREATE INDEX inst_filings_period_idx ON inst_filings (period) WHERE effective;

-- Share positions per filing, summed per CUSIP (options and bonds excluded)
CREATE TABLE inst_holdings (
    accession  TEXT NOT NULL REFERENCES inst_filings (accession) ON DELETE CASCADE,
    cusip      CHAR(9) NOT NULL,
    shares     BIGINT NOT NULL,
    value      BIGINT,
    PRIMARY KEY (accession, cusip)
);
CREATE INDEX inst_holdings_cusip_idx ON inst_holdings (cusip);

-- CUSIP -> ticker (OpenFIGI). symbol NULL = looked up, no match in our universe.
CREATE TABLE cusip_map (
    cusip         CHAR(9) PRIMARY KEY,
    symbol        TEXT,
    looked_up_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cusip_map_symbol_idx ON cusip_map (symbol) WHERE symbol IS NOT NULL;

-- Per-stock totals per quarter, rebuilt after each run
CREATE TABLE inst_summary (
    symbol   TEXT NOT NULL,
    period   DATE NOT NULL,
    holders  INTEGER NOT NULL,
    shares   BIGINT NOT NULL,
    value    BIGINT,
    PRIMARY KEY (symbol, period)
);
