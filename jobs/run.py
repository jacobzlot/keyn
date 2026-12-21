"""
Job runner (F-10). Every run is recorded in job_runs; failures and stale
jobs post to ALERT_WEBHOOK_URL (Slack or Discord incoming webhook) if set.

  python -m jobs.run universe      # F-2, weekly
  python -m jobs.run prices        # F-3, nightly
  python -m jobs.run history       # 2 years of daily bars per ticker (new tickers + monthly refresh)
  python -m jobs.run financials    # F-4, nightly (new 10-K/10-Q filers + backfill)
  python -m jobs.run business      # revenue breakdowns + customers from the latest 10-K/20-F
  python -m jobs.run insiders      # F-5, nightly (new Form 4 filings)
  python -m jobs.run institutions  # F-6, nightly (new 13F filings + CUSIP mapping)
  python -m jobs.run analysts      # F-7, nightly (ratings, price targets, estimates)
  python -m jobs.run technicals    # technical rating per ticker from stored daily prices
  python -m jobs.run keyn_index    # Keyn Top Rated index level, rebuilt daily
  python -m jobs.run analyst_scores # member + Wall Street rating track records and leaderboard
  python -m jobs.run news         # daily headlines + sentiment (for a future score factor)
  python -m jobs.run sp500         # S&P 500 constituents for the market map, weekly
  python -m jobs.run profiles      # company profile + share stats (Yahoo quoteSummary), rolling weekly
  python -m jobs.run longhistory   # weekly bars back to the first trade, dividends, splits
  python -m jobs.run premarket     # premarket prices, weekday mornings (the site's worker runs it on its own)
  python -m jobs.run pricestats    # screener price statistics from stored prices (returns, risk, RSI)
  python -m jobs.run indexes       # index weights (S&P 500, Nasdaq-100, Dow, Russell 2000), weekly
  python -m jobs.run brokers       # refresh linked brokerage holdings (SnapTrade), nightly when configured
  python -m jobs.run screen_alerts # new matches for saved screens with alerts on, after the data jobs
  python -m jobs.run nightly       # prices, analysts, filings jobs, + universe if >6 days old, + staleness check
  python -m jobs.run check         # alert on jobs that have not succeeded recently
  python -m jobs.run prices --limit 50
"""
import argparse
import os
import sys
import traceback

import db
from jobs import (analyst_scores, analysts, brokers, business, financials, history, indexes, insiders, institutions,
                  keyn_index, longhistory, news, premarket, pricestats, prices, profiles, screen_alerts, sp500, technicals, universe)
from jobs.common import http, log

JOBS = {"universe": universe.run, "prices": prices.run, "history": history.run,
        "financials": financials.run, "insiders": insiders.run,
        "institutions": institutions.run, "analysts": analysts.run, "sp500": sp500.run,
        "news": news.run, "business": business.run, "technicals": technicals.run, "keyn_index": keyn_index.run,
        "profiles": profiles.run, "longhistory": longhistory.run, "pricestats": pricestats.run, "indexes": indexes.run,
        "premarket": premarket.run,
        "analyst_scores": analyst_scores.run, "brokers": brokers.run, "screen_alerts": screen_alerts.run}

# job -> hours after which a missing success counts as stale
MAX_AGE_HOURS = {"universe": 24 * 8, "prices": 24 * 4,  # 4 days covers long weekends
                 "financials": 24 * 4, "insiders": 24 * 4, "institutions": 24 * 4,
                 "analysts": 24 * 4, "sp500": 24 * 8, "news": 24 * 4, "business": 24 * 4,
                 "history": 24 * 4, "technicals": 24 * 4, "keyn_index": 24 * 4,
                 "profiles": 24 * 4, "longhistory": 24 * 4, "pricestats": 24 * 4, "indexes": 24 * 8,
                 "analyst_scores": 24 * 4, "screen_alerts": 24 * 4, "premarket": 24 * 4}


def alert(text):
    url = os.environ.get("ALERT_WEBHOOK_URL")
    log(f"ALERT: {text}")
    if not url:
        return
    try:  # "text" for Slack, "content" for Discord
        http.post(url, json={"text": f"Keyn: {text}", "content": f"Keyn: {text}"}, timeout=10)
    except Exception as e:
        log(f"alert webhook failed: {e}")


def run_job(name, **kw):
    with db.connect() as conn:
        run_id = conn.execute("INSERT INTO job_runs (job, status) VALUES (%s, 'running') "
                              "RETURNING id", (name,)).fetchone()[0]
        conn.commit()
        log(f"{name}: started (run {run_id})")
        try:
            rows = JOBS[name](conn, **kw)
        except Exception as e:
            conn.rollback()
            msg = f"{type(e).__name__}: {e}"
            conn.execute("UPDATE job_runs SET status = 'failed', finished_at = now(), "
                         "message = %s WHERE id = %s", (msg[:2000], run_id))
            conn.commit()
            traceback.print_exc()
            alert(f"job '{name}' failed: {msg[:300]}")
            return False
        conn.execute("UPDATE job_runs SET status = 'ok', finished_at = now(), rows = %s "
                     "WHERE id = %s", (rows, run_id))
        conn.commit()
        log(f"{name}: ok ({rows} rows)")
        return True


def hours_since_success(conn, name):
    r = conn.execute("SELECT EXTRACT(EPOCH FROM now() - max(finished_at)) / 3600 "
                     "FROM job_runs WHERE job = %s AND status = 'ok'", (name,)).fetchone()
    return float(r[0]) if r and r[0] is not None else None


def check():
    ok = True
    with db.connect() as conn:
        # runs stuck in 'running' for over 3h were killed mid-way
        conn.execute("UPDATE job_runs SET status = 'failed', finished_at = now(), "
                     "message = 'did not finish (killed or crashed)' "
                     "WHERE status = 'running' AND started_at < now() - interval '3 hours'")
        conn.commit()
        for name, max_h in MAX_AGE_HOURS.items():
            age = hours_since_success(conn, name)
            if age is None or age > max_h:
                ok = False
                alert(f"job '{name}' has not succeeded in "
                      f"{'ever' if age is None else f'{age:.0f}h'} (limit {max_h}h)")
    return ok


def nightly():
    try:   # rate-limit records (some hold IP addresses) are kept 2 days; worker.py also prunes when it runs
        from features import common
        common.prune_rate_events()
    except Exception as e:
        log(f"pruning rate events failed: {type(e).__name__}: {e}")
    with db.connect() as conn:
        age = hours_since_success(conn, "universe")
    ok = True
    if age is None or age > 24 * 6:
        ok = run_job("universe") and ok
    with db.connect() as conn:
        age = hours_since_success(conn, "sp500")
    if age is None or age > 24 * 6:
        ok = run_job("sp500") and ok
    with db.connect() as conn:
        age = hours_since_success(conn, "indexes")
    if age is None or age > 24 * 6:
        ok = run_job("indexes") and ok
    ok = run_job("prices") and ok
    # SEC jobs first: they don't depend on Yahoo, so a slow Yahoo job can't hold them up
    ok = run_job("financials") and ok
    ok = run_job("business") and ok
    ok = run_job("insiders") and ok
    ok = run_job("institutions") and ok
    ok = run_job("analysts") and ok
    ok = run_job("news") and ok
    ok = run_job("profiles") and ok   # before longhistory: a new split there queues a re-fetch
    ok = run_job("history") and ok   # the longest Yahoo job, and nothing above needs it
    ok = run_job("longhistory") and ok
    ok = run_job("technicals") and ok   # from stored prices only: runs even if Yahoo jobs failed
    ok = run_job("pricestats") and ok   # screener returns and risk, from stored prices only
    ok = run_job("keyn_index") and ok   # Keyn Top Rated index, from stored prices and scores
    ok = run_job("analyst_scores") and ok   # rating track records, from stored prices + analyst actions
    if brokers.enabled():
        ok = run_job("brokers") and ok  # linked brokerage holdings (SnapTrade)
    ok = run_job("screen_alerts") and ok   # saved screens' new matches, from tonight's data
    return check() and ok


def main(argv=None):
    p = argparse.ArgumentParser(prog="python -m jobs.run")
    p.add_argument("job", choices=[*JOBS, "nightly", "check", "migrate"])
    p.add_argument("--limit", type=int, help="testing: only the first N tickers/companies/filings")
    a = p.parse_args(argv)
    if not db.enabled():
        log("DATABASE_URL is not set")
        return 1
    db.migrate(log)
    if a.job == "migrate":
        return 0
    if a.job == "nightly":
        return 0 if nightly() else 1
    if a.job == "check":
        return 0 if check() else 1
    kw = {"limit": a.limit} if a.limit else {}
    return 0 if run_job(a.job, **kw) else 1


if __name__ == "__main__":
    sys.exit(main())
