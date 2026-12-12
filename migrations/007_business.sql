-- Business section: long annual history + revenue breakdown from 10-K / 20-F XBRL.

-- Up to 20 fiscal years per company (financials keeps 6), for recession and
-- predictability checks. Filled by the financials job.
CREATE TABLE annual_history (
    cik              INTEGER NOT NULL,
    period_end       DATE NOT NULL,
    fiscal_year      INTEGER,
    revenue          DOUBLE PRECISION,
    gross_profit     DOUBLE PRECISION,
    operating_income DOUBLE PRECISION,
    net_income       DOUBLE PRECISION,
    op_cash_flow     DOUBLE PRECISION,
    capex            DOUBLE PRECISION,
    PRIMARY KEY (cik, period_end)
);

-- Bumped when the financials extract changes, so old rows get re-fetched once.
ALTER TABLE sec_facts_state ADD COLUMN IF NOT EXISTS version SMALLINT NOT NULL DEFAULT 1;

-- One row per company: latest annual report read, plus facts that are not a breakdown.
CREATE TABLE business_facts (
    cik              INTEGER PRIMARY KEY,
    accession        TEXT,             -- NULL: no annual XBRL report found
    form             TEXT,
    filed            DATE,
    fiscal_end       DATE,
    currency         TEXT,
    revenue          DOUBLE PRECISION,
    rpo              DOUBLE PRECISION, -- remaining performance obligations (contracted backlog)
    deferred_revenue DOUBLE PRECISION,
    customers        JSONB,            -- [{"label", "pct"}] customers >= 10% of revenue
    fetched_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Revenue by product / segment / geography, per fiscal year in the report.
CREATE TABLE business_breakdown (
    cik        INTEGER NOT NULL,
    fiscal_end DATE NOT NULL,
    axis       TEXT NOT NULL CHECK (axis IN ('product', 'segment', 'geo')),
    member     TEXT NOT NULL,
    label      TEXT,
    value      DOUBLE PRECISION,
    is_parent  BOOLEAN NOT NULL DEFAULT false,  -- a subtotal of other members
    PRIMARY KEY (cik, fiscal_end, axis, member)
);
