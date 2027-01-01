-- Each stock's industry from Yahoo too, next to its sector (045). The SEC's codes are old: Visa, Uber and Alibaba are all
-- "Services-Business Services, Nec", so every comparison "with its industry" was with companies nothing like it.
-- The code's industry stays in sec_industry, for what is told from its words: banks, REITs, blank-check companies, income
-- that repeats.

-- what the site calls each industry: "Banks - Regional" is "Regional Banks"
ALTER TABLE industry_sectors ADD COLUMN name TEXT;
UPDATE industry_sectors SET name = industry;
UPDATE industry_sectors s SET name = v.name FROM (VALUES
    ('Banks - Diversified', 'Diversified Banks'), ('Banks - Regional', 'Regional Banks'), ('Beverages - Brewers', 'Brewers'),
    ('Beverages - Non-Alcoholic', 'Non-Alcoholic Beverages'), ('Beverages - Wineries & Distilleries', 'Wineries & Distilleries'),
    ('Drug Manufacturers - General', 'Large Drug Manufacturers'), ('Drug Manufacturers - Specialty & Generic', 'Specialty & Generic Drugs'),
    ('Insurance - Diversified', 'Diversified Insurance'), ('Insurance - Life', 'Life Insurance'),
    ('Insurance - Property & Casualty', 'Property & Casualty Insurance'), ('Insurance - Reinsurance', 'Reinsurance'),
    ('Insurance - Specialty', 'Specialty Insurance'), ('Oil & Gas E&P', 'Oil & Gas Producers'),
    ('Oil & Gas Integrated', 'Integrated Oil & Gas'), ('Other Industrial Metals & Mining', 'Industrial Metals & Mining'),
    ('Other Precious Metals & Mining', 'Precious Metals & Mining'), ('REIT - Diversified', 'Diversified REITs'),
    ('REIT - Healthcare Facilities', 'Healthcare REITs'), ('REIT - Hotel & Motel', 'Hotel REITs'),
    ('REIT - Industrial', 'Industrial REITs'), ('REIT - Mortgage', 'Mortgage REITs'), ('REIT - Office', 'Office REITs'),
    ('REIT - Residential', 'Residential REITs'), ('REIT - Retail', 'Retail REITs'), ('REIT - Specialty', 'Specialty REITs'),
    ('Real Estate - Development', 'Real Estate Development'), ('Real Estate - Diversified', 'Diversified Real Estate'),
    ('Software - Application', 'Application Software'), ('Software - Infrastructure', 'Infrastructure Software'),
    ('Utilities - Diversified', 'Diversified Utilities'), ('Utilities - Independent Power Producers', 'Independent Power Producers'),
    ('Utilities - Regulated Electric', 'Electric Utilities'), ('Utilities - Regulated Gas', 'Gas Utilities'),
    ('Utilities - Regulated Water', 'Water Utilities'), ('Utilities - Renewable', 'Renewable Utilities')
) AS v (industry, name) WHERE v.industry = s.industry;
ALTER TABLE industry_sectors ALTER COLUMN name SET NOT NULL;

ALTER TABLE tickers ADD COLUMN sec_industry TEXT;
UPDATE tickers SET sec_industry = industry;
CREATE INDEX tickers_sec_industry_idx ON tickers (sec_industry) WHERE active;

-- As in 045, with the industry. Yahoo calls some companies with a real business "Shell Companies" (new spin-offs): only a
-- blank-check company by its SEC code (6770) is one.
CREATE OR REPLACE VIEW ticker_sectors AS
WITH company AS (
    SELECT DISTINCT ON (t.cik) t.cik, s.sector, s.name AS industry
    FROM tickers t
    JOIN company_text c USING (symbol)
    JOIN industry_sectors s ON s.industry = c.yahoo_industry
    LEFT JOIN quotes q USING (symbol)
    WHERE t.cik IS NOT NULL AND NOT t.is_etf AND (c.yahoo_industry <> 'Shell Companies' OR t.sic = 6770)
    ORDER BY t.cik, t.active DESC, q.market_cap DESC NULLS LAST, t.symbol
)
SELECT t.symbol, COALESCE(company.sector, t.sec_sector) AS sector, COALESCE(company.industry, t.sec_industry) AS industry
FROM tickers t LEFT JOIN company USING (cik)
WHERE t.sec_sector IS NOT NULL AND NOT t.is_etf;

UPDATE tickers t SET sector = v.sector, industry = v.industry
FROM ticker_sectors v WHERE v.symbol = t.symbol AND (t.sector, t.industry) IS DISTINCT FROM (v.sector, v.industry);
