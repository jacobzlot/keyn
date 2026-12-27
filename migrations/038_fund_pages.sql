-- What a fund's page shows from its own SEC report (jobs/etf_holdings.py, funds.py): net assets, money in and out by
-- month, kinds of assets, countries, when its bonds come due and its biggest positions, foreign ones and bonds included.
-- NULL until the nightly job, or the first visit to the page, has read the report again.
ALTER TABLE etf_reports ADD COLUMN facts JSONB;
