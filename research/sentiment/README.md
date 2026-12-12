# Market sentiment composites: research

Builds and validates the short- and long-term dials on the home page
(production code: `sentiment_model.py`, endpoint `/api/sentiment`).

## Data (put in one folder, pass it as the first argument)
- Yahoo Finance daily chart JSON (`/v8/finance/chart/<SYM>?interval=1d&period1=0&period2=9999999999`), saved as `<SYM without ^>.json`:
  `^GSPC ^VIX ^VIX3M SPY TLT HYG IEF RSP XLY XLP`
- FRED CSV (`fred.stlouisfed.org/graph/fredgraph.csv?id=<ID>`), saved as `<ID>.csv`:
  `NFCI STLFSI4 BAA10Y T10Y3M ICSA SAHMREALTIME UMCSENT USREC`

Run in order: `research.py` (indicators + percentile scores), `analyze.py` (agreement,
recession test, episodes), `compose.py` (composite designs), `final.py` (chosen design).

## Method
1. Orient every indicator so higher = more bullish.
2. Rank today's value against its own trailing history: 5 years for short term, 10 for long term. No look-ahead.
3. Average indicators inside each group, then average the groups with equal weight.
4. Smooth with an EMA (span 3 days short, 10 days long).
5. Bands: 0–20 strong bearish, 20–40 bearish, 40–60 neutral, 60–80 bullish, 80–100 strong bullish.

| Dial | Group | Indicators |
|---|---|---|
| Short | Price action | S&P 500 vs 50-day average; distance from 52-week high |
| Short | Volatility | VIX; VIX vs its 50-day average; VIX ÷ VIX3M |
| Short | Safe-haven flows | SPY − TLT 20-day return; HYG − IEF 20-day return |
| Short | Sector rotation | XLY − XLP 20-day return |
| Long | Market trend | S&P 500 vs 200-day average; 12-month return |
| Long | Financial conditions | Chicago Fed NFCI; St. Louis Fed Financial Stress Index; Baa − 10y spread |
| Long | Economy | Initial claims (4-wk avg) vs a year ago; Sahm rule (real time) |

## Results (2008–2026)
- Internal consistency: Cronbach's alpha 0.82 (short candidates), 0.81 (long).
- Long term vs NBER recessions: AUC 0.99. Short term: 0.72 (it is meant to react to panics, not recessions).
- Label changes: short every ~6.5 trading days, long every ~42.
- Short vs long correlation ≈ 0.3–0.4: they measure different things.
- Episodes (short / long): Lehman 0 / 1, Mar-2009 7 / 1, Covid low 1 / 5, Oct-2022 13 / 27,
  Apr-2025 tariff low 7 / 31, 2013 calm bull 86 / 76, Nov-2021 peak 66 / 91.
- Neither dial predicts next-month or next-6-month returns (|r| ≤ 0.07). They describe mood, not direction.

## Tested and dropped
- Equal-weight vs cap-weight (RSP − SPY): no agreement with any other indicator (item-rest r 0.00).
- Yield curve (10y − 3m): reads bullish inside recessions because the Fed cuts (recession AUC 0.21).
- UMich consumer sentiment: weak agreement (0.25), distorted by inflation and partisanship since 2021.
- SKEW and the Buffett indicator: not mood gauges (tail-hedging demand and long-run valuation).
- CNN Fear & Greed: proprietary. The short dial follows the same logic using public data.
