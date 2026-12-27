-- Macro maps (macro.html): one row per indicator with every country's whole history, packed by macro_data.pack().
-- jobs/macro.py refreshes it; /api/macro/<id> serves `body` as it is.
CREATE TABLE IF NOT EXISTS macro_series (
    indicator   TEXT PRIMARY KEY,            -- macro_data.INDICATORS
    body        TEXT NOT NULL,               -- {"US": ["M", 24312, [2.9, 3.0, ...]], ...}
    countries   INTEGER NOT NULL,
    fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
