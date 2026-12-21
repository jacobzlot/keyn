-- Premarket Close: the last premarket price before the 9:30 am open, saved by the 9:27 am premarket run.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS pre_close REAL;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS pre_close_at TIMESTAMPTZ;
