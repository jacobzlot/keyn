# Data jobs

| Job | Ticket | Source | Schedule |
|---|---|---|---|
| `universe` | F-2 | Nasdaq Trader symbol lists + SEC (CIK, SIC → sector) | weekly (auto from `nightly`) |
| `prices` | F-3 | Yahoo v7 quote, 250 symbols/request | nightly, after the close |
| `financials` | F-4 | SEC XBRL company facts → statements, TTM, ratios | nightly: companies that filed a 10-K/10-Q (SEC daily index) + backfill |
| `sec_events` | – | SEC submissions JSON per company: last 8-K Item 2.02 (earnings) time; IPO offer price and shares sold from the 424B4/424B1 filed within 7 days of the first trade (US IPOs since 1996); employee counts from the latest two 10-K/20-F/40-F texts; Wikidata founding year by CIK (`sec_events`) | nightly: companies with a new 8-K, annual report or prospectus (SEC daily index) + 800 never-checked |
| `insiders` | F-5 | SEC Form 4 filings (daily index) | nightly; first run backfills `INSIDER_BACKFILL_DAYS` (30) |
| `news` | – | Yahoo search headlines per stock + headline sentiment (`news_headlines`) | nightly; history starts at the first run |
| `profiles` | – | Yahoo quoteSummary: country, employees, float, short interest, insider %, splits, dividend dates, earnings history (`company_profile`); business summary, Yahoo industry and the investment themes tagged from them by `themes.py` (`company_text`, screener Tags). Every run re-tags all stocks, so rule changes apply the next night | nightly, 1,500 stocks a run, each refreshed weekly; companies that just reported earnings first, for the home page's earnings calendar |
| `longhistory` | – | Yahoo weekly bars back to the first trade, dividends, splits, all-time high/low (`price_long`) | nightly: 1,500 new + stocks that split + 250 oldest |
| `pricestats` | – | stored prices only: returns to 20Y, total return, CAGR, RSI, ATR, beta, Sharpe/Sortino, drawdowns, dividend streaks (`price_stats`); SEC statements → TTM, growth, streaks, Piotroski (`fin_stats`) | nightly, after `technicals` |
| `indexes` | – | ETF holdings files: SPY (S&P 500 weights), iShares Nasdaq 100 ETF (Nasdaq-100), DIA (Dow), IWM (Russell 2000) → `index_members`. Fails (and alerts) if any index isn't updated | weekly (auto from `nightly`) |
| `markets` | – | Yahoo screener: the largest companies of 9 stock markets with their industry → `market_members`, for the home page's Market Map. Until its first run the map uses `data/market_members.json` (rewrite it: `python -m jobs.markets`) | weekly (auto from `nightly`) |
| `macro` | – | World Bank and OECD: every country's history of the Macro page's indicators (`macro_data.py`) → `macro_series` | nightly; yearly indicators weekly |
| `premarket` | – | Yahoo v7 quote: premarket price, change and time; the 9:27 am run also saves `pre_close` | weekdays 7:00–9:27 am ET, started by the site's background worker (`KEYN_ROLE` all/worker), not the cron |
| `check` | F-10 | `job_runs` table | end of `nightly` |

`prices` keeps the morning's premarket fields when Yahoo has dropped them after the close. `prices` also stores ^IRX / ^TNX (and FRED's Aaa yield when reachable) in `market_rates` for Sharpe, WACC and the Graham formula; `universe` marks optionable stocks from Nasdaq Trader's options list.

```bash
python -m jobs.run nightly        # what the cron runs (schedule: render.yaml, or the Railway cron service)
python -m jobs.run prices --limit 50
python db.py                      # apply migrations only
```

## Schedule

The cron runs `nightly` every hour from 22:35 to 09:35 UTC: `35 0-9,22,23 * * *` (Railway: jobs
service → Settings → Cron Schedule). Each run does only the jobs that haven't succeeded since the
night's window opened (22:00 UTC, `NIGHTLY_START_UTC`). The first run does the night's work. A run
stopped by a deploy or restart resumes at the next hour, at the job it was on. Once everything is
done, later runs exit in seconds. A job that fails or is interrupted 3 times in one night is left
for the next night.

Only one `jobs.run` process works at a time: a Postgres advisory lock (7742) makes an overlapping
cron run, or a manual run while the nightly is going, exit without doing anything. The lock needs a
session-capable connection; behind a transaction pooler (port 6543) runs go without it.

## Env

- `DATABASE_URL` – Postgres. Without it the site runs exactly as before.
- `DATABASE_DIRECT_URL` – optional session-capable connection that jobs and migrations use when
  `DATABASE_URL` is a transaction pooler (Supabase: session pooler, port 5432). See docs/setup/hosting.md.
- `SEC_USER_AGENT` – SEC requires a name and contact email, e.g. `Keyn Dashboard you@example.com`.
- `SEC_RATE` – SEC requests/second across all threads (default 8, SEC's limit is 10).
- `ETF_MINUTES` – how long one night's `etf_holdings` run may read fund reports (default 45); the rest waits for the next night.
- `INSIDER_BACKFILL_DAYS` – how far back the first insider run reaches (default 30).
- `ALERT_WEBHOOK_URL` – optional Slack or Discord webhook for failures and stale data.

## Health

`GET /api/stock/<SYM>` → everything the stock page shows. `GET /api/search?q=` → top-bar search.

`GET /api/status` → last run and last success per job, ticker/quote counts, latest price day.
