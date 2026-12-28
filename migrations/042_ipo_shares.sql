-- Shares sold in the IPO with the underwriters' option, from the prospectus cover (jobs/sec_events.py).
-- NULL: not read yet. 0: read, none found. ownership.free_float uses it as the least that trades freely.
ALTER TABLE sec_events ADD COLUMN IF NOT EXISTS ipo_shares BIGINT;
