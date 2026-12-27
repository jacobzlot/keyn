-- The check that a sheet adds up stopped at a share class named above the sheet itself, so some incomplete ones passed.
-- Every report that gave a figure is read once more; until then what it gave stays.
ALTER TABLE balance_sheets_read ADD COLUMN IF NOT EXISTS again BOOLEAN NOT NULL DEFAULT false;
UPDATE balance_sheets_read r SET again = true
WHERE EXISTS (SELECT 1 FROM balance_debt b WHERE b.cik = r.cik AND b.accession = r.accession AND b.adds_up);
