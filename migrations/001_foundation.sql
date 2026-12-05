-- F-2: ticker universe (Yahoo-style symbols, e.g. BRK-B)
CREATE TABLE tickers (
    symbol      TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    exchange    TEXT,
    is_etf      BOOLEAN NOT NULL DEFAULT false,
    cik         INTEGER,
    sic         INTEGER,
    sector      TEXT,
    industry    TEXT,
    active      BOOLEAN NOT NULL DEFAULT true,
    first_seen  DATE NOT NULL DEFAULT CURRENT_DATE,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tickers_cik_idx ON tickers (cik);
CREATE INDEX tickers_sector_idx ON tickers (sector) WHERE active;

-- F-3: latest quote + snapshot fields per ticker
CREATE TABLE quotes (
    symbol          TEXT PRIMARY KEY REFERENCES tickers (symbol) ON DELETE CASCADE,
    price           DOUBLE PRECISION,
    change          DOUBLE PRECISION,
    change_pct      DOUBLE PRECISION,
    prev_close      DOUBLE PRECISION,
    open            DOUBLE PRECISION,
    day_high        DOUBLE PRECISION,
    day_low         DOUBLE PRECISION,
    volume          BIGINT,
    avg_volume_3m   BIGINT,
    market_cap      BIGINT,
    shares_out      BIGINT,
    pe_ttm          DOUBLE PRECISION,
    pe_fwd          DOUBLE PRECISION,
    eps_ttm         DOUBLE PRECISION,
    eps_fwd         DOUBLE PRECISION,
    price_to_book   DOUBLE PRECISION,
    book_value      DOUBLE PRECISION,
    dividend_yield  DOUBLE PRECISION,
    high_52w        DOUBLE PRECISION,
    low_52w         DOUBLE PRECISION,
    ma50            DOUBLE PRECISION,
    ma200           DOUBLE PRECISION,
    analyst_rating  TEXT,
    earnings_at     TIMESTAMPTZ,
    currency        TEXT,
    market_time     TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX quotes_mcap_idx ON quotes (market_cap DESC NULLS LAST);

-- F-3: one row per ticker per trading day
CREATE TABLE price_daily (
    symbol  TEXT NOT NULL REFERENCES tickers (symbol) ON DELETE CASCADE,
    day     DATE NOT NULL,
    open    REAL,
    high    REAL,
    low     REAL,
    close   REAL NOT NULL,
    volume  BIGINT,
    PRIMARY KEY (symbol, day)
);

-- F-10: job history for monitoring
CREATE TABLE job_runs (
    id           BIGSERIAL PRIMARY KEY,
    job          TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
    started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at  TIMESTAMPTZ,
    rows         INTEGER,
    message      TEXT
);
CREATE INDEX job_runs_job_idx ON job_runs (job, started_at DESC);
