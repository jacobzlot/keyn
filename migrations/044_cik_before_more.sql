-- More companies under a new SEC number, each confirmed with SEC's own record. Their insider trades under the old number
-- were never stored, which is where the others were to be found.
INSERT INTO cik_before (cik, before, ok) VALUES
    (2152623, 1593538, true),          -- Navient
    (2074176, 1602065, true),          -- Viper Energy
    (2082866, 1115055, true)           -- Pinnacle Financial Partners
ON CONFLICT (cik, before) DO UPDATE SET ok = true;
