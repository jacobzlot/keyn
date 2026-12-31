-- Each stock's sector, from the industry Yahoo gives it. It came from the SEC's industry codes, which put Nike
-- ("Rubber & Plastics Footwear") with the materials companies and Alphabet, Visa and Walmart in the wrong sector too.
-- The code's sector stays in sec_sector: it stands in where Yahoo gives no industry, and it still decides which companies
-- are banks or utilities and which sector the Keyn section grades are ranked in (the Keyn rating is made with it).

-- Yahoo's industries and the sector each belongs to, with "Financial Services" as "Financial". An industry that is not
-- here changes nothing: jobs/sectors.py names it in the log.
CREATE TABLE industry_sectors (
    industry TEXT PRIMARY KEY,
    sector   TEXT NOT NULL
);
INSERT INTO industry_sectors (industry, sector) VALUES
    ('Agricultural Inputs', 'Basic Materials'), ('Aluminum', 'Basic Materials'), ('Building Materials', 'Basic Materials'),
    ('Chemicals', 'Basic Materials'), ('Coking Coal', 'Basic Materials'), ('Copper', 'Basic Materials'), ('Gold', 'Basic Materials'),
    ('Lumber & Wood Production', 'Basic Materials'), ('Other Industrial Metals & Mining', 'Basic Materials'),
    ('Other Precious Metals & Mining', 'Basic Materials'), ('Paper & Paper Products', 'Basic Materials'), ('Silver', 'Basic Materials'),
    ('Specialty Chemicals', 'Basic Materials'), ('Steel', 'Basic Materials'),
    ('Advertising Agencies', 'Communication Services'), ('Broadcasting', 'Communication Services'),
    ('Electronic Gaming & Multimedia', 'Communication Services'), ('Entertainment', 'Communication Services'),
    ('Internet Content & Information', 'Communication Services'), ('Publishing', 'Communication Services'),
    ('Telecom Services', 'Communication Services'),
    ('Apparel Manufacturing', 'Consumer Cyclical'), ('Apparel Retail', 'Consumer Cyclical'),
    ('Auto & Truck Dealerships', 'Consumer Cyclical'), ('Auto Manufacturers', 'Consumer Cyclical'), ('Auto Parts', 'Consumer Cyclical'),
    ('Department Stores', 'Consumer Cyclical'), ('Footwear & Accessories', 'Consumer Cyclical'),
    ('Furnishings, Fixtures & Appliances', 'Consumer Cyclical'), ('Gambling', 'Consumer Cyclical'),
    ('Home Improvement Retail', 'Consumer Cyclical'), ('Internet Retail', 'Consumer Cyclical'), ('Leisure', 'Consumer Cyclical'),
    ('Lodging', 'Consumer Cyclical'), ('Luxury Goods', 'Consumer Cyclical'), ('Packaging & Containers', 'Consumer Cyclical'),
    ('Personal Services', 'Consumer Cyclical'), ('Recreational Vehicles', 'Consumer Cyclical'),
    ('Residential Construction', 'Consumer Cyclical'), ('Resorts & Casinos', 'Consumer Cyclical'), ('Restaurants', 'Consumer Cyclical'),
    ('Specialty Retail', 'Consumer Cyclical'), ('Textile Manufacturing', 'Consumer Cyclical'), ('Travel Services', 'Consumer Cyclical'),
    ('Beverages - Brewers', 'Consumer Defensive'), ('Beverages - Non-Alcoholic', 'Consumer Defensive'),
    ('Beverages - Wineries & Distilleries', 'Consumer Defensive'), ('Confectioners', 'Consumer Defensive'),
    ('Discount Stores', 'Consumer Defensive'), ('Education & Training Services', 'Consumer Defensive'),
    ('Farm Products', 'Consumer Defensive'), ('Food Distribution', 'Consumer Defensive'), ('Grocery Stores', 'Consumer Defensive'),
    ('Household & Personal Products', 'Consumer Defensive'), ('Packaged Foods', 'Consumer Defensive'), ('Tobacco', 'Consumer Defensive'),
    ('Oil & Gas Drilling', 'Energy'), ('Oil & Gas E&P', 'Energy'), ('Oil & Gas Equipment & Services', 'Energy'),
    ('Oil & Gas Integrated', 'Energy'), ('Oil & Gas Midstream', 'Energy'), ('Oil & Gas Refining & Marketing', 'Energy'),
    ('Thermal Coal', 'Energy'), ('Uranium', 'Energy'),
    ('Asset Management', 'Financial'), ('Banks - Diversified', 'Financial'), ('Banks - Regional', 'Financial'),
    ('Capital Markets', 'Financial'), ('Credit Services', 'Financial'), ('Financial Conglomerates', 'Financial'),
    ('Financial Data & Stock Exchanges', 'Financial'), ('Insurance - Diversified', 'Financial'), ('Insurance - Life', 'Financial'),
    ('Insurance - Property & Casualty', 'Financial'), ('Insurance - Reinsurance', 'Financial'), ('Insurance - Specialty', 'Financial'),
    ('Insurance Brokers', 'Financial'), ('Mortgage Finance', 'Financial'), ('Shell Companies', 'Financial'),
    ('Biotechnology', 'Healthcare'), ('Diagnostics & Research', 'Healthcare'), ('Drug Manufacturers - General', 'Healthcare'),
    ('Drug Manufacturers - Specialty & Generic', 'Healthcare'), ('Health Information Services', 'Healthcare'),
    ('Healthcare Plans', 'Healthcare'), ('Medical Care Facilities', 'Healthcare'), ('Medical Devices', 'Healthcare'),
    ('Medical Distribution', 'Healthcare'), ('Medical Instruments & Supplies', 'Healthcare'), ('Pharmaceutical Retailers', 'Healthcare'),
    ('Aerospace & Defense', 'Industrials'), ('Airlines', 'Industrials'), ('Airports & Air Services', 'Industrials'),
    ('Building Products & Equipment', 'Industrials'), ('Business Equipment & Supplies', 'Industrials'), ('Conglomerates', 'Industrials'),
    ('Consulting Services', 'Industrials'), ('Electrical Equipment & Parts', 'Industrials'), ('Engineering & Construction', 'Industrials'),
    ('Farm & Heavy Construction Machinery', 'Industrials'), ('Industrial Distribution', 'Industrials'),
    ('Infrastructure Operations', 'Industrials'), ('Integrated Freight & Logistics', 'Industrials'), ('Marine Shipping', 'Industrials'),
    ('Metal Fabrication', 'Industrials'), ('Pollution & Treatment Controls', 'Industrials'), ('Railroads', 'Industrials'),
    ('Rental & Leasing Services', 'Industrials'), ('Security & Protection Services', 'Industrials'),
    ('Specialty Business Services', 'Industrials'), ('Specialty Industrial Machinery', 'Industrials'),
    ('Staffing & Employment Services', 'Industrials'), ('Tools & Accessories', 'Industrials'), ('Trucking', 'Industrials'),
    ('Waste Management', 'Industrials'),
    ('REIT - Diversified', 'Real Estate'), ('REIT - Healthcare Facilities', 'Real Estate'), ('REIT - Hotel & Motel', 'Real Estate'),
    ('REIT - Industrial', 'Real Estate'), ('REIT - Mortgage', 'Real Estate'), ('REIT - Office', 'Real Estate'),
    ('REIT - Residential', 'Real Estate'), ('REIT - Retail', 'Real Estate'), ('REIT - Specialty', 'Real Estate'),
    ('Real Estate - Development', 'Real Estate'), ('Real Estate - Diversified', 'Real Estate'), ('Real Estate Services', 'Real Estate'),
    ('Communication Equipment', 'Technology'), ('Computer Hardware', 'Technology'), ('Consumer Electronics', 'Technology'),
    ('Electronic Components', 'Technology'), ('Electronics & Computer Distribution', 'Technology'),
    ('Information Technology Services', 'Technology'), ('Scientific & Technical Instruments', 'Technology'),
    ('Semiconductor Equipment & Materials', 'Technology'), ('Semiconductors', 'Technology'), ('Software - Application', 'Technology'),
    ('Software - Infrastructure', 'Technology'), ('Solar', 'Technology'),
    ('Utilities - Diversified', 'Utilities'), ('Utilities - Independent Power Producers', 'Utilities'),
    ('Utilities - Regulated Electric', 'Utilities'), ('Utilities - Regulated Gas', 'Utilities'),
    ('Utilities - Regulated Water', 'Utilities'), ('Utilities - Renewable', 'Utilities');

ALTER TABLE tickers ADD COLUMN sec_sector TEXT;
UPDATE tickers SET sec_sector = sector;

-- The sector each stock should have. Every listing of a company gets the one of its largest listing with a known
-- industry, so two share classes never sit in two sectors. Funds have no SEC code and stay without a sector.
CREATE VIEW ticker_sectors AS
WITH company AS (
    SELECT DISTINCT ON (t.cik) t.cik, s.sector
    FROM tickers t
    JOIN company_text c USING (symbol)
    JOIN industry_sectors s ON s.industry = c.yahoo_industry
    LEFT JOIN quotes q USING (symbol)
    WHERE t.cik IS NOT NULL AND NOT t.is_etf
    ORDER BY t.cik, t.active DESC, q.market_cap DESC NULLS LAST, t.symbol
)
SELECT t.symbol, COALESCE(company.sector, t.sec_sector) AS sector
FROM tickers t LEFT JOIN company USING (cik)
WHERE t.sec_sector IS NOT NULL AND NOT t.is_etf;

UPDATE tickers t SET sector = v.sector
FROM ticker_sectors v WHERE v.symbol = t.symbol AND t.sector IS DISTINCT FROM v.sector;
