-- Facts from each company's SEC filings (jobs/sec_events.py): last earnings release (8-K Item 2.02),
-- IPO offer price (424B4/424B1 near the first trade), employee counts from the last two annual
-- reports, and Wikidata's founding year by CIK.
CREATE TABLE IF NOT EXISTS sec_events (
    cik           INTEGER PRIMARY KEY,
    earnings_at   TIMESTAMPTZ,     -- acceptance time of the latest 8-K with Item 2.02
    ipo_checked   BOOLEAN NOT NULL DEFAULT false,
    ipo_filed     DATE,            -- the prospectus's filing date
    ipo_price     REAL,            -- offer price on its cover, before later splits
    ipo_url       TEXT,
    emp_acc       TEXT,            -- accession of the annual report emp is from
    emp           INTEGER,
    emp_fy        DATE,            -- that report's period end
    emp_prev      INTEGER,
    emp_prev_fy   DATE,
    founded_wd    SMALLINT,        -- Wikidata inception year (P571) for this CIK (P5531)
    checked_at    TIMESTAMPTZ
);
