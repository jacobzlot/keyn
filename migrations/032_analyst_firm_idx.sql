-- A Wall Street firm's own page lists its calls (features/ratings.py, /api/firm)
CREATE INDEX IF NOT EXISTS analyst_actions_firm_idx ON analyst_actions (btrim(firm), graded_at DESC);
