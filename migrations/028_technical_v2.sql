-- Technical rating v2 (technical.py: trend, momentum and 52-week high against SPY, plus a risk check).
-- Old-model values must not mix with new ones: clear both tables. The next technicals job re-rates
-- every ticker's past year in full; until then the stock page computes the rating from live bars.
DELETE FROM technical_history;
DELETE FROM technical_ratings;
