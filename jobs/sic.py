"""Map SEC SIC codes to FinViz-style sectors (coarse, by SIC range)."""

# (low, high, sector) checked in order; the first match wins, so specific
# ranges come before the broad 2-digit groups.
_RANGES = [
    (2830, 2836, "Healthcare"),
    (2840, 2844, "Consumer Defensive"),
    (3570, 3579, "Technology"),
    (3630, 3639, "Consumer Cyclical"),
    (3711, 3716, "Consumer Cyclical"),
    (3751, 3751, "Consumer Cyclical"),
    (3840, 3851, "Healthcare"),
    (5122, 5122, "Healthcare"),
    (5140, 5149, "Consumer Defensive"),
    (5400, 5499, "Consumer Defensive"),
    (5912, 5912, "Healthcare"),
    (6770, 6770, "Financial"),          # blank checks / SPACs
    (6798, 6798, "Real Estate"),        # REITs
    (7370, 7379, "Technology"),
    (7800, 7849, "Communication Services"),
    (8731, 8731, "Healthcare"),
    (100, 999, "Consumer Defensive"),
    (1000, 1299, "Basic Materials"),
    (1300, 1399, "Energy"),
    (1400, 1499, "Basic Materials"),
    (1500, 1799, "Industrials"),
    (2000, 2199, "Consumer Defensive"),
    (2200, 2399, "Consumer Cyclical"),
    (2400, 2499, "Basic Materials"),
    (2500, 2599, "Consumer Cyclical"),
    (2600, 2699, "Basic Materials"),
    (2700, 2799, "Communication Services"),
    (2800, 2899, "Basic Materials"),
    (2900, 2999, "Energy"),
    (3000, 3099, "Basic Materials"),
    (3100, 3199, "Consumer Cyclical"),
    (3200, 3399, "Basic Materials"),
    (3400, 3599, "Industrials"),
    (3600, 3699, "Technology"),
    (3700, 3799, "Industrials"),
    (3800, 3899, "Technology"),
    (3900, 3999, "Consumer Cyclical"),
    (4000, 4799, "Industrials"),
    (4800, 4899, "Communication Services"),
    (4900, 4999, "Utilities"),
    (5000, 5099, "Industrials"),
    (5100, 5199, "Consumer Defensive"),
    (5200, 5999, "Consumer Cyclical"),
    (6000, 6499, "Financial"),
    (6500, 6599, "Real Estate"),
    (6700, 6799, "Financial"),
    (7000, 7299, "Consumer Cyclical"),
    (7300, 7399, "Industrials"),
    (7400, 7999, "Consumer Cyclical"),
    (8000, 8099, "Healthcare"),
    (8200, 8299, "Consumer Defensive"),
    (8000, 8999, "Industrials"),
]


def sector_for(sic):
    if not sic:
        return None
    for lo, hi, sector in _RANGES:
        if lo <= sic <= hi:
            return sector
    return None
