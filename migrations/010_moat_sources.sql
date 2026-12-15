-- Moat sources: spending that builds intangibles, balance-sheet intangibles, and money customers paid ahead.
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS rnd              DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS sga              DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS advertising      DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS goodwill         DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS intangibles      DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS deferred_revenue DOUBLE PRECISION;
