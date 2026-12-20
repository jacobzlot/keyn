-- More screener measures: extra statement lines, quote fields, company profiles, long price
-- history, per-stock price statistics, index weights, optionable stocks and market rates.

-- Statement lines (SEC XBRL) and when each report was filed
ALTER TABLE financials ADD COLUMN IF NOT EXISTS sbc DOUBLE PRECISION;               -- stock-based compensation
ALTER TABLE financials ADD COLUMN IF NOT EXISTS ncf_investing DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS ncf_financing DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS ncf_net DOUBLE PRECISION;           -- change in cash
ALTER TABLE financials ADD COLUMN IF NOT EXISTS net_borrowing DOUBLE PRECISION;     -- debt issued - repaid
ALTER TABLE financials ADD COLUMN IF NOT EXISTS pretax_income DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS inventory DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS receivables DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS payables DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS ppe DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS retained_earnings DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS short_investments DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS long_debt DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS goodwill DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS intangibles DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS rnd DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS buybacks DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS dividends_paid DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS shares_diluted DOUBLE PRECISION;
ALTER TABLE financials ADD COLUMN IF NOT EXISTS filed DATE;

-- Quote fields Yahoo sends with every quote
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS pre_price DOUBLE PRECISION;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS pre_change_pct DOUBLE PRECISION;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS pre_time TIMESTAMPTZ;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS post_price DOUBLE PRECISION;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS post_change_pct DOUBLE PRECISION;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS post_time TIMESTAMPTZ;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS div_rate DOUBLE PRECISION;          -- forward annual dividend
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS div_rate_ttm DOUBLE PRECISION;      -- paid over the last 12 months
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS div_pay_date DATE;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS first_trade DATE;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS last_earnings_at TIMESTAMPTZ;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS earnings_estimated BOOLEAN;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS fin_currency TEXT;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS avg_volume_10d BIGINT;

-- Company profile and share statistics (Yahoo quoteSummary), refreshed about weekly per stock
CREATE TABLE IF NOT EXISTS company_profile (
    symbol             TEXT PRIMARY KEY REFERENCES tickers (symbol) ON DELETE CASCADE,
    country            TEXT,
    state              TEXT,
    city               TEXT,
    employees          INTEGER,
    employees_prev     INTEGER,          -- the count before the latest change
    employees_prev_at  DATE,             -- when that earlier count was first seen
    employees_at       DATE,             -- when the current count was first seen
    founded            SMALLINT,
    float_shares       BIGINT,
    shares_short       BIGINT,
    shares_short_prior BIGINT,
    short_date         DATE,
    short_ratio        REAL,
    short_pct_float    REAL,
    short_pct_shares   REAL,
    insider_pct        REAL,
    inst_pct           REAL,
    split_factor       TEXT,
    split_date         DATE,
    ex_div_date        DATE,
    div_pay_date       DATE,
    last_div           REAL,
    last_div_date      DATE,
    avg_yield_5y       REAL,
    ath                REAL,
    atl                REAL,
    fy_end             DATE,
    last_quarter       DATE,
    earnings           JSONB,            -- [{quarter, actual, estimate}] newest last
    fetched_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Weekly closes back to the first trade, for long-run returns and risk; dividends and splits
CREATE TABLE IF NOT EXISTS price_long (
    symbol      TEXT PRIMARY KEY REFERENCES tickers (symbol) ON DELETE CASCADE,
    days        DATE[] NOT NULL,         -- week start
    closes      REAL[] NOT NULL,         -- split-adjusted
    adj         REAL[] NOT NULL,         -- split- and dividend-adjusted
    first_day   DATE,
    first_open  REAL,
    ath         REAL,
    ath_day     DATE,                    -- week of the high
    atl         REAL,
    atl_day     DATE,
    divs        JSONB,                   -- [[ex-date, amount]] newest last
    splits      JSONB,                   -- [[date, "4:1"]] newest last
    fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Price statistics per stock, rebuilt nightly from price_daily + price_long
CREATE TABLE IF NOT EXISTS price_stats (
    symbol       TEXT PRIMARY KEY REFERENCES tickers (symbol) ON DELETE CASCADE,
    day          DATE NOT NULL,
    s            JSONB NOT NULL,
    computed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE index_members ADD COLUMN IF NOT EXISTS weight REAL;   -- fraction of the index
ALTER TABLE tickers ADD COLUMN IF NOT EXISTS has_options BOOLEAN;

-- Yields used by fair-value formulas: tnx (10-year Treasury), aaa (Moody's Aaa corporate)
CREATE TABLE IF NOT EXISTS market_rates (
    key         TEXT PRIMARY KEY,
    value       REAL NOT NULL,
    day         DATE NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Statement measures per company (TTM, growth, ratios, scores), rebuilt nightly by pricestats
CREATE TABLE IF NOT EXISTS fin_stats (
    cik          INTEGER PRIMARY KEY,
    s            JSONB NOT NULL,
    computed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
