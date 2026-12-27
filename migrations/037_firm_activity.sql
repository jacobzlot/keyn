-- The leaderboard only lists Wall Street firms that still publish: a rank needs a call in the last three
-- months (features/ratings.py, save_scores). K scores are kept, so a quiet firm's older calls still show one.
ALTER TABLE analyst_scores ADD COLUMN IF NOT EXISTS last_call DATE;
-- How a firm's scored calls turned out, for its page: {"spread": [12 counts], "best": {...}, "worst": {...}}
ALTER TABLE analyst_scores ADD COLUMN IF NOT EXISTS detail JSONB;

UPDATE analyst_scores s SET last_call = a.day
FROM (SELECT btrim(firm) AS firm, max(graded_at)::date AS day FROM analyst_actions GROUP BY 1) a
WHERE s.kind = 'firm' AND s.entity = a.firm;

-- Rank those that are left now, not only at the next nightly run
WITH cut AS (SELECT max(last_call) - 92 AS day FROM analyst_scores WHERE kind = 'firm'),
     kept AS (SELECT kind, entity, row_number() OVER (ORDER BY rank) AS n FROM analyst_scores, cut
              WHERE rank IS NOT NULL AND (kind = 'user' OR last_call >= cut.day)),
     new AS (SELECT s.kind, s.entity, k.n FROM analyst_scores s LEFT JOIN kept k USING (kind, entity))
UPDATE analyst_scores s SET rank = new.n FROM new WHERE s.kind = new.kind AND s.entity = new.entity;
