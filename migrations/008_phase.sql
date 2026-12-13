-- Phase section: cash returned to shareholders and share count, per fiscal year.
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS buybacks       DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS dividends_paid DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS shares_diluted DOUBLE PRECISION;
