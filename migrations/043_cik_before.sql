-- Companies under a new parent (Exxon Mobil, Sysco), which files with the SEC under a number of its own from then on:
-- the number their history is under. Found and checked by jobs/renumbered.py, read by the jobs and the filing lists.
CREATE TABLE IF NOT EXISTS cik_before (
    cik       INTEGER NOT NULL,        -- the number the ticker has now
    before    INTEGER NOT NULL,        -- the one it had
    ok        BOOLEAN,                 -- NULL: still to check. false: another company that had the ticker
    adopted   BOOLEAN NOT NULL DEFAULT false,   -- its history was joined to the new number
    found_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (cik, before)
);
-- known when this began; the unchecked ones file no insider reports, which is where the others are found
INSERT INTO cik_before (cik, before, ok) VALUES
    (2115436, 34088, true),            -- Exxon Mobil
    (2134688, 96021, true),            -- Sysco
    (2161815, 1001085, true),          -- Brookfield Corporation
    (2155396, 1406234, true),          -- Brookfield Infrastructure Partners
    (2152859, 1581804, NULL),          -- Navigator Gas
    (2037400, 1157762, NULL),          -- China Automotive Systems
    (2136387, 1862461, NULL)           -- Real REMAX Group
ON CONFLICT DO NOTHING;
