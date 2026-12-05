-- F-7: Wall Street analyst data (Yahoo quoteSummary), refreshed nightly.

-- Consensus snapshot, one row per stock per day (history builds up over time).
CREATE TABLE analyst_consensus (
    symbol         TEXT NOT NULL REFERENCES tickers (symbol) ON DELETE CASCADE,
    day            DATE NOT NULL,
    rating_mean    REAL,          -- 1 = Strong Buy ... 5 = Strong Sell
    rating_key     TEXT,          -- strong_buy, buy, hold, underperform, sell
    analysts       INTEGER,
    strong_buy     SMALLINT,
    buy            SMALLINT,
    hold           SMALLINT,
    sell           SMALLINT,
    strong_sell    SMALLINT,
    target_mean    REAL,
    target_median  REAL,
    target_high    REAL,
    target_low     REAL,
    price          REAL,
    trend          JSONB,         -- rating counts for this month and the 3 before
    PRIMARY KEY (symbol, day)
);
CREATE INDEX analyst_consensus_day_idx ON analyst_consensus (day);

-- EPS / revenue estimates per forecast period, one set per stock per day.
CREATE TABLE analyst_estimates (
    symbol        TEXT NOT NULL REFERENCES tickers (symbol) ON DELETE CASCADE,
    day           DATE NOT NULL,
    period        TEXT NOT NULL,  -- 0q, +1q, 0y, +1y
    end_date      DATE,
    eps_avg       REAL,
    eps_low       REAL,
    eps_high      REAL,
    eps_year_ago  REAL,
    eps_analysts  SMALLINT,
    eps_growth    REAL,
    rev_avg       DOUBLE PRECISION,
    rev_low       DOUBLE PRECISION,
    rev_high      DOUBLE PRECISION,
    rev_year_ago  DOUBLE PRECISION,
    rev_analysts  SMALLINT,
    rev_growth    REAL,
    eps_7d_ago    REAL,
    eps_30d_ago   REAL,
    eps_90d_ago   REAL,
    up_7d         SMALLINT,
    up_30d        SMALLINT,
    down_7d       SMALLINT,
    down_30d      SMALLINT,
    PRIMARY KEY (symbol, day, period)
);

-- Individual rating / price-target actions by firm (also feeds the Analyst Calls page).
CREATE TABLE analyst_actions (
    symbol      TEXT NOT NULL REFERENCES tickers (symbol) ON DELETE CASCADE,
    firm        TEXT NOT NULL,
    graded_at   TIMESTAMPTZ NOT NULL,
    action      TEXT,             -- up, down, main, init, reit
    from_grade  TEXT,
    to_grade    TEXT,
    pt_action   TEXT,             -- Raises, Lowers, Maintains, Announces
    pt_prior    REAL,
    pt_current  REAL,
    PRIMARY KEY (symbol, firm, graded_at)
);
CREATE INDEX analyst_actions_recent_idx ON analyst_actions (graded_at DESC);
