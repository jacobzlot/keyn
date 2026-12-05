-- F-4: per-period financial statements from SEC XBRL (one row per company/period)
CREATE TABLE financials (
    cik                  INTEGER NOT NULL,
    period_type          CHAR(1) NOT NULL CHECK (period_type IN ('A', 'Q')),
    period_end           DATE NOT NULL,
    period_start         DATE,
    fiscal_year          INTEGER,
    fiscal_period        TEXT,
    revenue              DOUBLE PRECISION,
    cost_of_revenue      DOUBLE PRECISION,
    gross_profit         DOUBLE PRECISION,
    operating_income     DOUBLE PRECISION,
    net_income           DOUBLE PRECISION,
    ebitda               DOUBLE PRECISION,
    d_and_a              DOUBLE PRECISION,
    interest_expense     DOUBLE PRECISION,
    income_tax           DOUBLE PRECISION,
    eps_basic            DOUBLE PRECISION,
    eps_diluted          DOUBLE PRECISION,
    op_cash_flow         DOUBLE PRECISION,
    capex                DOUBLE PRECISION,
    free_cash_flow       DOUBLE PRECISION,
    dividends_per_share  DOUBLE PRECISION,
    total_assets         DOUBLE PRECISION,
    current_assets       DOUBLE PRECISION,
    total_liabilities    DOUBLE PRECISION,
    current_liabilities  DOUBLE PRECISION,
    equity               DOUBLE PRECISION,
    cash                 DOUBLE PRECISION,
    total_debt           DOUBLE PRECISION,
    shares_out           DOUBLE PRECISION,
    PRIMARY KEY (cik, period_type, period_end)
);

-- F-4: trailing-twelve-month totals + computed ratios, one row per company.
-- Price-based ratios (P/S, EV/EBITDA, P/FCF) are computed at read time with quotes.
CREATE TABLE fundamentals (
    cik                  INTEGER PRIMARY KEY,
    period_end           DATE,
    revenue_ttm          DOUBLE PRECISION,
    gross_profit_ttm     DOUBLE PRECISION,
    operating_income_ttm DOUBLE PRECISION,
    net_income_ttm       DOUBLE PRECISION,
    ebitda_ttm           DOUBLE PRECISION,
    eps_ttm              DOUBLE PRECISION,
    fcf_ttm              DOUBLE PRECISION,
    gross_margin         DOUBLE PRECISION,
    operating_margin     DOUBLE PRECISION,
    net_margin           DOUBLE PRECISION,
    roe                  DOUBLE PRECISION,
    roa                  DOUBLE PRECISION,
    debt_to_equity       DOUBLE PRECISION,
    current_ratio        DOUBLE PRECISION,
    revenue_growth       DOUBLE PRECISION,
    eps_growth           DOUBLE PRECISION,
    total_debt           DOUBLE PRECISION,
    cash                 DOUBLE PRECISION,
    equity               DOUBLE PRECISION,
    shares_out           DOUBLE PRECISION,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- When each company's XBRL facts were last fetched (also marks companies with none)
CREATE TABLE sec_facts_state (
    cik         INTEGER PRIMARY KEY,
    fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    periods     INTEGER NOT NULL DEFAULT 0
);

-- F-5: Form 4 insider transactions (non-derivative table)
CREATE TABLE insider_trades (
    accession     TEXT NOT NULL,
    seq           INTEGER NOT NULL,
    issuer_cik    INTEGER NOT NULL,
    symbol        TEXT,
    owner_name    TEXT NOT NULL,
    owner_cik     INTEGER,
    relationship  TEXT,
    trade_date    DATE,
    filed_date    DATE NOT NULL,
    code          TEXT,
    acquired      BOOLEAN,
    shares        DOUBLE PRECISION,
    price         DOUBLE PRECISION,
    value         DOUBLE PRECISION,
    shares_after  DOUBLE PRECISION,
    direct        BOOLEAN,
    PRIMARY KEY (accession, seq)
);
CREATE INDEX insider_trades_issuer_idx ON insider_trades (issuer_cik, trade_date DESC);
CREATE INDEX insider_trades_date_idx ON insider_trades (trade_date DESC);

-- Which SEC daily filing indexes each job has processed
CREATE TABLE sec_index_done (
    job   TEXT NOT NULL,
    day   DATE NOT NULL,
    PRIMARY KEY (job, day)
);
