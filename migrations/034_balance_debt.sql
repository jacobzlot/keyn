-- What each company had borrowed, added up from the balance sheets in its own filings (jobs/balance_sheet.py).
CREATE TABLE IF NOT EXISTS balance_debt (
    cik         INTEGER NOT NULL,
    period_end  DATE NOT NULL,
    total       DOUBLE PRECISION NOT NULL,   -- leases left out; 0 = the sheet has no debt line
    long_term   DOUBLE PRECISION NOT NULL,   -- the part due after a year
    adds_up     BOOLEAN NOT NULL,            -- false: the sheet's total liabilities are more than the lines read
    long_only   BOOLEAN NOT NULL,            -- true: it has no line for debt due within a year, only the notes may give that
    overnight   DOUBLE PRECISION NOT NULL,   -- a bank's or broker's overnight funding that total leaves out
    lines       JSONB NOT NULL,              -- [[line, dollars], ...] that make up the total
    accession   TEXT NOT NULL,               -- the filing it was read from
    filed       DATE NOT NULL,
    PRIMARY KEY (cik, period_end)
);
-- which filings were read, so none is read twice
CREATE TABLE IF NOT EXISTS balance_sheets_read (
    cik         INTEGER NOT NULL,
    accession   TEXT NOT NULL,
    ok          BOOLEAN NOT NULL,            -- false: it has no balance sheet that can be read
    read_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (cik, accession)
);
-- true: some of the company's past debt is blank until its older balance sheets are read
ALTER TABLE sec_facts_state ADD COLUMN IF NOT EXISTS debt_gaps BOOLEAN NOT NULL DEFAULT false;
