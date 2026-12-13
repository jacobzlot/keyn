-- Moat section: year-end balances and tax, for return on invested capital by year.
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS income_tax          DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS total_assets        DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS current_liabilities DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS cash                DOUBLE PRECISION;
ALTER TABLE annual_history ADD COLUMN IF NOT EXISTS equity              DOUBLE PRECISION;
