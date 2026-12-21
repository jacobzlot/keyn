-- Analysis articles: a thesis is now written like an article (a title, a few summary bullets and a
-- free-form body) and published with its rating. Older theses keep their fixed sections
-- (the_case, business, valuation, catalysts, risks), so the_case is no longer required: a row needs
-- either the old case or the new body. Adding columns doesn't touch existing rows, so the
-- permanence triggers on theses are unaffected.

ALTER TABLE theses ADD COLUMN IF NOT EXISTS title   TEXT;
ALTER TABLE theses ADD COLUMN IF NOT EXISTS summary JSONB;      -- ["bullet", ...], up to 5
ALTER TABLE theses ADD COLUMN IF NOT EXISTS body    TEXT;       -- light markdown: ## headings, **bold**, *italic*, - lists, > quotes, links
ALTER TABLE theses ALTER COLUMN the_case DROP NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'theses_article_shape') THEN
        ALTER TABLE theses ADD CONSTRAINT theses_article_shape CHECK (
            (the_case IS NOT NULL OR body IS NOT NULL)
            AND (title IS NULL OR length(title) BETWEEN 1 AND 160)
            AND (body IS NULL OR length(body) BETWEEN 1 AND 40000)
            AND (summary IS NULL OR (jsonb_typeof(summary) = 'array' AND jsonb_array_length(summary) <= 5)));
    END IF;
END $$;
