-- Daily headline collection per stock (Yahoo search news), for a future news-sentiment
-- factor in the KEYN Score. Titles are kept so sentiment can be re-scored later.
CREATE TABLE news_headlines (
    symbol        TEXT NOT NULL REFERENCES tickers (symbol) ON DELETE CASCADE,
    uuid          TEXT NOT NULL,          -- Yahoo story id (one story can tag several stocks)
    published_at  TIMESTAMPTZ NOT NULL,
    title         TEXT NOT NULL,
    publisher     TEXT,
    n_tickers     SMALLINT,               -- stocks tagged on the story (many = market roundup)
    sentiment     REAL,                   -- −1 … +1 from jobs/news.py lexicon; NULL = no signal words
    collected_on  DATE NOT NULL DEFAULT CURRENT_DATE,
    PRIMARY KEY (symbol, uuid)
);
CREATE INDEX news_headlines_symbol_time_idx ON news_headlines (symbol, published_at DESC);
