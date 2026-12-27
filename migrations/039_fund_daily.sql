-- What a fund holds today, from its company's own file (jobs/fund_daily.py): Direxion, ProShares, ARK, iShares and
-- State Street publish theirs every day. NULL for the others, which show their SEC report (etf_reports.facts).
ALTER TABLE etf_reports ADD COLUMN daily JSONB;
ALTER TABLE etf_reports ADD COLUMN daily_at TIMESTAMPTZ;
