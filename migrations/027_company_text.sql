-- Yahoo business summary and industry per stock, and the themes tagged from them (screener Tags column).
-- Kept out of company_profile so the screener build doesn't load every summary.
CREATE TABLE IF NOT EXISTS company_text (
    symbol         TEXT PRIMARY KEY REFERENCES tickers(symbol) ON DELETE CASCADE,
    summary        TEXT,
    yahoo_industry TEXT,
    themes         TEXT[] NOT NULL DEFAULT '{}',
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
