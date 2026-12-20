-- Theses: the full write-up behind a member's rating (the case, business and edge, valuation,
-- catalysts, risks) plus bear / base / bull valuation scenarios. Posted 1:1 with a rating in the
-- same transaction, and permanent like it: a trigger refuses every UPDATE, DELETE and TRUNCATE.
-- The author can only append dated updates (thesis_updates, also permanent).
-- Drafts are private working copies, one per member per stock: editable and deletable.

CREATE OR REPLACE FUNCTION keyn_rows_are_permanent() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% rows are permanent: they cannot be edited or deleted', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS theses (
    id          BIGSERIAL PRIMARY KEY,
    rating_id   BIGINT NOT NULL UNIQUE REFERENCES ratings (id),   -- the call, target, horizon, author
    the_case    TEXT NOT NULL CHECK (length(the_case) BETWEEN 1 AND 4000),
    business    TEXT CHECK (length(business) <= 4000),
    valuation   TEXT CHECK (length(valuation) <= 4000),
    catalysts   TEXT CHECK (length(catalysts) <= 4000),
    risks       TEXT CHECK (length(risks) <= 4000),                -- what would prove the author wrong
    scenarios   JSONB,           -- {"start": {...}, "bear": {...}, "base": {...}, "bull": {...}}
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS theses_permanent ON theses;
CREATE TRIGGER theses_permanent BEFORE UPDATE OR DELETE ON theses
    FOR EACH ROW EXECUTE FUNCTION keyn_rows_are_permanent();
DROP TRIGGER IF EXISTS theses_permanent_truncate ON theses;
CREATE TRIGGER theses_permanent_truncate BEFORE TRUNCATE ON theses
    FOR EACH STATEMENT EXECUTE FUNCTION keyn_rows_are_permanent();

-- Follow-ups by the author: append-only, dated, short.
CREATE TABLE IF NOT EXISTS thesis_updates (
    id          BIGSERIAL PRIMARY KEY,
    thesis_id   BIGINT NOT NULL REFERENCES theses (id),
    body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
    price_at    REAL CHECK (price_at > 0),       -- the stock's price when the update was posted
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS thesis_updates_thesis_idx ON thesis_updates (thesis_id, id);

DROP TRIGGER IF EXISTS thesis_updates_permanent ON thesis_updates;
CREATE TRIGGER thesis_updates_permanent BEFORE UPDATE OR DELETE ON thesis_updates
    FOR EACH ROW EXECUTE FUNCTION keyn_rows_are_permanent();
DROP TRIGGER IF EXISTS thesis_updates_permanent_truncate ON thesis_updates;
CREATE TRIGGER thesis_updates_permanent_truncate BEFORE TRUNCATE ON thesis_updates
    FOR EACH STATEMENT EXECUTE FUNCTION keyn_rows_are_permanent();

-- Private drafts, autosaved while writing. Removed when the thesis posts or the account closes.
CREATE TABLE IF NOT EXISTS thesis_drafts (
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    symbol      TEXT NOT NULL,
    data        JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, symbol)
);
CREATE INDEX IF NOT EXISTS thesis_drafts_recent_idx ON thesis_drafts (user_id, updated_at DESC);
