-- KEYN Top Rated index as a model portfolio (jobs/keyn_index.py): shares and average costs of
-- NOTIONAL dollars following the index from its live start, rebuilt with it. Recomputed in full
-- every run, like keyn_index_daily.
-- Listed trades: every stock bought into or sold out of the index, plus adds and trims that
-- change a holding by MOVE_MIN or more (the small daily trades that keep weights on target are not).
CREATE TABLE IF NOT EXISTS keyn_index_trades (
    day          DATE NOT NULL,      -- close the trade was made at
    symbol       TEXT NOT NULL,
    kind         TEXT NOT NULL,      -- new, add (bought); exit, trim (sold)
    shares       REAL NOT NULL,      -- shares bought or sold
    price        REAL NOT NULL,      -- that day's close
    shares_after REAL NOT NULL,      -- 0 after an exit
    avg_cost     REAL NOT NULL,      -- after a buy; of the shares sold for a sale
    since        DATE NOT NULL,      -- first buy of the holding
    PRIMARY KEY (day, symbol)
);
-- The model portfolio's holdings after the latest rebuild.
CREATE TABLE IF NOT EXISTS keyn_index_positions (
    symbol   TEXT PRIMARY KEY,
    shares   REAL NOT NULL,
    avg_cost REAL NOT NULL,
    since    DATE NOT NULL
);
