"""
Job runner (F-10). Every run is recorded in job_runs; failures and stale
jobs post to ALERT_WEBHOOK_URL (Slack or Discord incoming webhook) if set.

  python -m jobs.run universe      # F-2, weekly
  python -m jobs.run prices        # F-3, nightly
  python -m jobs.run history       # 2 years of daily bars per ticker (new tickers + monthly refresh)
  python -m jobs.run balance_sheet # debt from the balance sheet in each company's own filing (new filers + backfill)
  python -m jobs.run financials    # F-4, nightly (new 10-K/10-Q filers + backfill)
  python -m jobs.run business      # revenue breakdowns + customers from the latest 10-K/20-F
  python -m jobs.run insiders      # F-5, nightly (new Form 4 filings)
  python -m jobs.run institutions  # F-6, nightly (new 13F filings + CUSIP mapping)
  python -m jobs.run fund_daily    # what funds hold today, from their companies' own files
  python -m jobs.run etf_holdings  # which ETFs hold each stock, from the funds' SEC reports
  python -m jobs.run fund_costs    # what funds paid for their shares, estimated from every 13F since 2013
  python -m jobs.run analysts      # F-7, nightly (ratings, price targets, estimates)
  python -m jobs.run technicals    # technical rating per ticker from stored daily prices
  python -m jobs.run keyn_index    # Keyn Top Rated index level, rebuilt daily
  python -m jobs.run analyst_scores # member + Wall Street rating track records and leaderboard
  python -m jobs.run news         # daily headlines + sentiment (for a future score factor)
  python -m jobs.run sp500         # S&P 500 constituents for the market map, weekly
  python -m jobs.run markets       # companies on the stock market maps (9 markets), weekly
  python -m jobs.run profiles      # company profile + share stats (Yahoo quoteSummary), rolling weekly
  python -m jobs.run longhistory   # weekly bars back to the first trade, dividends, splits
  python -m jobs.run insiders_past # insider trades of the 7 quarters before this one, once each (SEC quarterly files)
  python -m jobs.run sec_events    # SEC filing facts: last earnings release, IPO offer price, employees; + Wikidata founded
  python -m jobs.run macro         # economic indicators of every country, for the Macro page
  python -m jobs.run premarket     # premarket prices, weekday mornings (the site's worker runs it on its own)
  python -m jobs.run pricestats    # screener price statistics from stored prices (returns, risk, RSI)
  python -m jobs.run indexes       # index weights (S&P 500, Nasdaq-100, Dow, Russell 2000), weekly
  python -m jobs.run brokers       # refresh linked brokerage holdings (SnapTrade), nightly when configured
  python -m jobs.run screen_alerts # new matches for saved screens with alerts on, after the data jobs
  python -m jobs.run nightly       # prices, analysts, filings jobs, + universe if >6 days old, + staleness check;
                                   # resumable: run it hourly through the night (see nightly())
  python -m jobs.run check         # alert on jobs that have not succeeded recently
  python -m jobs.run prices --limit 50
"""
import argparse
import os
import sys
import traceback
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import db
from jobs import (analyst_scores, analysts, balance_sheet, brokers, business, etf_holdings, financials, fund_costs, fund_daily, history, indexes, insiders,
                  institutions, keyn_index, longhistory, macro, markets, news, premarket, pricestats, prices, profiles, renumbered, screen_alerts,
                  sec_events, sp500, technicals, universe)
from jobs.common import http, log

JOBS = {"universe": universe.run, "prices": prices.run, "history": history.run,
        "balance_sheet": balance_sheet.run, "financials": financials.run, "insiders": insiders.run, "insiders_past": insiders.past,
        "institutions": institutions.run, "etf_holdings": etf_holdings.run, "fund_daily": fund_daily.run, "fund_costs": fund_costs.run, "analysts": analysts.run, "sp500": sp500.run,
        "news": news.run, "business": business.run, "technicals": technicals.run, "keyn_index": keyn_index.run,
        "profiles": profiles.run, "longhistory": longhistory.run, "pricestats": pricestats.run, "indexes": indexes.run,
        "markets": markets.run, "macro": macro.run, "premarket": premarket.run, "sec_events": sec_events.run,
        "analyst_scores": analyst_scores.run, "brokers": brokers.run, "screen_alerts": screen_alerts.run}

# jobs that also read the filings under a company's earlier SEC number; the first of the night looks for new pairs
RENUMBERED = ("balance_sheet", "financials", "business", "sec_events")

# job -> hours after which a missing success counts as stale
MAX_AGE_HOURS = {"universe": 24 * 8, "prices": 24 * 4,  # 4 days covers long weekends
                 "balance_sheet": 24 * 4, "financials": 24 * 4, "insiders": 24 * 4, "institutions": 24 * 4,
                 "analysts": 24 * 4, "sp500": 24 * 8, "news": 24 * 4, "business": 24 * 4,
                 "history": 24 * 4, "technicals": 24 * 4, "keyn_index": 24 * 4,
                 "profiles": 24 * 4, "longhistory": 24 * 4, "pricestats": 24 * 4, "indexes": 24 * 8, "markets": 24 * 8,
                 "analyst_scores": 24 * 4, "screen_alerts": 24 * 4, "premarket": 24 * 4,
                 "macro": 24 * 4, "sec_events": 24 * 4, "etf_holdings": 24 * 4, "fund_daily": 24 * 4, "fund_costs": 24 * 8}


RUN_LOCK = 7742   # one jobs.run process at a time (7741 is the web's one-time backfill)
KILLED = "did not finish (killed or crashed)"
# The nightly window opens at this UTC hour; nightly() skips jobs that already succeeded since then.
WINDOW_START_UTC = int(os.environ.get("NIGHTLY_START_UTC", "22"))
MAX_TRIES = 3     # failed or interrupted runs per job per window before later runs stop retrying it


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
            if name in RENUMBERED:
                (renumbered.sync if name == "balance_sheet" else renumbered.load)(conn)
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


@contextmanager
def run_lock():
    """Yields True while this process holds the runner lock, False if another run holds it, and
    None when the lock can't be used (DATABASE_DIRECT_URL is a transaction pooler)."""
    if db.transaction_pooler(db.DIRECT_URL):
        yield None
        return
    conn = db.connect(autocommit=True)
    try:
        # A container stopped by a deploy can leave its connection open on the server for hours;
        # short keepalives let Postgres drop it, and the lock with it, within about 2 minutes.
        for k, v in (("idle", 60), ("interval", 15), ("count", 4)):
            conn.execute(f"SET tcp_keepalives_{k} = {v}")
        yield conn.execute("SELECT pg_try_advisory_lock(%s)", (RUN_LOCK,)).fetchone()[0]
    finally:
        conn.close()


def reap():
    """With the lock held no other run is alive, so any 'running' row was killed (usually a deploy)."""
    with db.connect() as conn:
        n = conn.execute("UPDATE job_runs SET status = 'failed', finished_at = now(), message = %s "
                         "WHERE status = 'running' AND job = ANY(%s)", (KILLED, list(JOBS))).rowcount
        conn.commit()
    if n:
        log(f"marked {n} interrupted run(s) as failed")


def window_start(now=None):
    """Start of the current nightly window: the latest WINDOW_START_UTC:00 UTC at or before now."""
    now = now or datetime.now(timezone.utc)
    start = now.replace(hour=WINDOW_START_UTC, minute=0, second=0, microsecond=0)
    return start if start <= now else start - timedelta(days=1)


def due(name, since):
    """False once the job succeeded since `since`, or failed or was interrupted MAX_TRIES times
    (a job that crashes the process every time shouldn't be retried all night)."""
    with db.connect() as conn:
        ok, failed = conn.execute(
            "SELECT count(*) FILTER (WHERE status = 'ok'), count(*) FILTER (WHERE status = 'failed') "
            "FROM job_runs WHERE job = %s AND started_at >= %s", (name, since)).fetchone()
    return ok == 0 and failed < MAX_TRIES


def check():
    ok = True
    with db.connect() as conn:
        # runs stuck in 'running' for over 3h were killed mid-way
        conn.execute("UPDATE job_runs SET status = 'failed', finished_at = now(), message = %s "
                     "WHERE status = 'running' AND started_at < now() - interval '3 hours'", (KILLED,))
        conn.commit()
        for name, max_h in MAX_AGE_HOURS.items():
            age = hours_since_success(conn, name)
            if age is None or age > max_h:
                ok = False
                alert(f"job '{name}' has not succeeded in "
                      f"{'ever' if age is None else f'{age:.0f}h'} (limit {max_h}h)")
    return ok


# nightly order; weekly jobs run when their last success is over 6 days old
WEEKLY = ["universe", "sp500", "indexes", "markets"]
NIGHTLY = ["prices",
           # SEC jobs first: they don't depend on Yahoo, so a slow Yahoo job can't hold them up
           "balance_sheet",  # what each company owes, which financials uses
           "financials", "business", "sec_events", "insiders_past", "insiders", "institutions", "analysts", "news",
           "profiles",      # before longhistory: a new split there queues a re-fetch
           "history",       # the longest Yahoo job, and nothing above needs it
           "longhistory",
           "technicals",    # from stored prices only: runs even if Yahoo jobs failed
           "pricestats",    # screener returns and risk, from stored prices only
           "keyn_index",    # Keyn Top Rated index, from stored prices and scores
           "analyst_scores",  # rating track records, from stored prices + analyst actions
           "brokers",       # linked brokerage holdings (SnapTrade), when configured
           "screen_alerts",  # saved screens' new matches, from tonight's data
           "macro",         # the Macro page; nothing else needs it
           "fund_daily",    # what funds hold today, from their companies' files
           "etf_holdings",  # its first runs are long, and nothing needs it
           "fund_costs"]    # last: its first run reads every 13F file since 2013


def nightly():
    """Runs every job that hasn't succeeded in tonight's window, so it can be scheduled hourly
    through the night: a run stopped by a deploy or restart picks up at the job it was on, and
    once everything is done the later runs exit at once."""
    try:   # rate-limit records (some hold IP addresses) are kept 2 days; worker.py also prunes when it runs
        from features import common
        common.prune_rate_events()
    except Exception as e:
        log(f"pruning rate events failed: {type(e).__name__}: {e}")
    since = window_start()
    ok, ran = True, 0
    for name in WEEKLY + NIGHTLY:
        if name == "brokers" and not brokers.enabled():
            continue
        if name in WEEKLY:
            with db.connect() as conn:
                age = hours_since_success(conn, name)
            if age is not None and age <= 24 * 6:
                continue
        if not due(name, since):
            continue
        ok = run_job(name) and ok
        ran += 1
    if not ran:
        log(f"nightly: every job is done for the window that opened {since:%Y-%m-%d %H:%M} UTC")
        return True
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
    if a.job == "check":
        return 0 if check() else 1
    with run_lock() as held:
        if held is False:   # an overlapping cron run, or a manual run while the nightly is going
            log("another jobs.run process is running; exiting")
            return 0 if a.job == "nightly" else 1
        if held:
            reap()
        if a.job == "nightly":
            return 0 if nightly() else 1
        kw = {"limit": a.limit} if a.limit else {}
        return 0 if run_job(a.job, **kw) else 1


if __name__ == "__main__":
    sys.exit(main())
