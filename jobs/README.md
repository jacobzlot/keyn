# Data jobs

| Job | Ticket | Source | Schedule |
|---|---|---|---|
| `universe` | F-2 | Nasdaq Trader symbol lists + SEC (CIK, SIC → sector) | weekly (auto from `nightly`) |
| `prices` | F-3 | Yahoo v7 quote, 250 symbols/request | nightly, after the close |
| `check` | F-10 | `job_runs` table | end of `nightly` |

```bash
python -m jobs.run nightly        # what the cron runs
python -m jobs.run prices --limit 50
python db.py                      # apply migrations only
```

## Env

- `DATABASE_URL` — Postgres. Without it the site runs exactly as before.
- `SEC_USER_AGENT` — SEC requires a name and contact email, e.g. `KEYN Dashboard you@example.com`.
- `ALERT_WEBHOOK_URL` — optional Slack or Discord webhook for failures and stale data.

## Health

`GET /api/status` → last run and last success per job, ticker/quote counts, latest price day.
