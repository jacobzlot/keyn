-- Founders and chief executives with their dates, from Wikidata by SEC CIK or ticker (leadership.py),
-- filled by jobs/sec_events.py: {"founders": [name], "ceos": [{"n": name, "s": start, "e": end}]}
ALTER TABLE sec_events ADD COLUMN IF NOT EXISTS leaders JSONB;
