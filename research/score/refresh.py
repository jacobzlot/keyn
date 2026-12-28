"""
Nightly KEYN Score refresh: bring the research data up to date incrementally, rebuild the
panel and write data/score.json. Run by .github/workflows/score-refresh.yml.

  python -m research.score.refresh

Steps (each skips work that is already current):
  tickers     weekly (SEC list of NYSE/Nasdaq stocks); new companies get prices, facts, SIC
  shares, fx  today's share counts (the site's own quotes) and exchange rates, for market values SEC's figures can't give
  prices      new daily bars appended per stock (full re-download after a split)
  facts       SEC XBRL facts re-downloaded for companies that filed a 10-K/10-Q/20-F/40-F since the last run
  analysts    upgrade/downgrade history re-downloaded for covered stocks (all stocks on Sundays)
  insiders    new SEC quarterly Form 4 data set, when one is published, plus daily Form 4
              filings since the newest set (SEC publishes the quarterly sets months late)
  shortint    new FINRA settlement dates
  estimates   today's analyst EPS estimate snapshot
  news        GDELT daily news files since the last run
then build the panel and export the Keyn Score (research/score/export.py: section scores and the
fixed weights in research/score/v3_lab.py); the backtest numbers on the card come from the last
full backtest (rating_backtest.py) and do not change here.
"""
import os
import time
from datetime import date, datetime, timedelta, timezone

from jobs import sec_index
from jobs.common import log
from research.score import build, export, fetch, news
from research.score.fetch import load, path, save, yahoo

STATE = "refresh_state.json.gz"
FILING_FORMS = {"10-K", "10-Q", "10-K/A", "10-Q/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT"}


def state():
    return load(path(STATE)) if os.path.exists(path(STATE)) else {}


def tickers(st):
    last = st.get("tickers")
    if not last or date.fromisoformat(last) <= date.today() - timedelta(days=7):
        fetch.tickers()
        st["tickers"] = str(date.today())
    fetch.sic()  # only companies not seen before


def prices():
    """Append bars after each stock's last stored day. Yahoo's adjusted closes are rescaled on the
    overlapping day, so a dividend paid since the last run adjusts the older history too."""
    redo = []

    def one(t):
        sym = t["ticker"]
        p = path("prices", sym + ".json.gz")
        if not os.path.exists(p):
            return  # new stock: fetch.prices() below downloads the full history
        P = load(p)
        if P.get("missing") or not P.get("t"):
            return
        last = P["t"][-1]
        d = yahoo(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                  {"period1": last - 7 * 86400, "period2": int(time.time()), "interval": "1d", "events": "split,div"})
        res = (((d or {}).get("chart") or {}).get("result") or [None])[0]
        if not res or not res.get("timestamp"):
            return
        splits = ((res.get("events") or {}).get("splits") or {}).values()
        if any(int(s["date"]) > last - 86400 for s in splits):
            redo.append(p)  # split since the last run: re-download everything
            return
        q = res["indicators"]["quote"][0]
        adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose") or q["close"]
        ts = res["timestamp"]
        day = lambda x: datetime.fromtimestamp(x, timezone.utc).date()
        old = {day(x): i for i, x in enumerate(P["t"][-10:], len(P["t"]) - 10)}
        f = None
        for i, x in enumerate(ts):
            j = old.get(day(x))
            if j is not None and adj[i] and P["a"][j]:
                f = adj[i] / P["a"][j]
        if f and abs(f - 1) > 1e-6:
            P["a"] = [a * f if a else a for a in P["a"]]
        lastday = day(last)
        if day(ts[-1]) == lastday and q["close"][-1] is not None:  # today's bar was partial last run
            P["c"][-1], P["a"][-1], P["v"][-1] = q["close"][-1], adj[-1], q["volume"][-1]
        for i, x in enumerate(ts):
            if day(x) > lastday and q["close"][i] is not None:
                P["t"].append(x); P["c"].append(q["close"][i]); P["a"].append(adj[i]); P["v"].append(q["volume"][i])
        save(p, P)

    fetch._pool(one, fetch._tick() + [{"ticker": "SPY"}], 6, "prices update")
    for p in redo:
        os.remove(p)
    fetch.prices()  # new stocks and re-downloads after splits


def facts(st):
    """Companies that filed financial statements since the last run get their facts re-downloaded."""
    since = date.fromisoformat(st.get("facts", str(date.today() - timedelta(days=3))))
    ours = {t["cik"] for t in fetch._tick()}
    stale, d = set(), since
    while d < date.today():
        for form, cik, _ in sec_index.filings(d) or []:
            if form in FILING_FORMS and cik in ours:
                stale.add(cik)
        d += timedelta(days=1)
    for cik in stale:
        p = path("facts", f"{cik}.json.gz")
        if os.path.exists(p):
            os.remove(p)
    if st.get("annual") != fetch.ANNUAL_V:   # once: older files lack what the rating now uses
        for cik in ours:
            p = path("facts", f"{cik}.json.gz")
            if os.path.exists(p) and fetch.load(p).get("_v") != fetch.ANNUAL_V:
                os.remove(p)
    log(f"facts: {len(stale)} companies filed since {since}")
    fetch.facts()  # downloads every missing file
    st["annual"] = fetch.ANNUAL_V
    st["facts"] = str(date.today() - timedelta(days=1))  # SEC's index for today may still grow


def analysts():
    """Re-download rating histories: covered stocks nightly, every stock on Sundays."""
    import pandas as pd
    if date.today().weekday() == 6:
        names = [t["ticker"] for t in fetch._tick()]
    else:
        pn = pd.read_parquet(path("panel.parquet"), columns=["date", "ticker", "an_cov"])
        pn = pn[pn["date"] >= pn["date"].max() - pd.Timedelta(days=10)]
        names = list(pn.loc[pn["an_cov"] > 0, "ticker"])
    for n in names:
        p = path("analysts", n + ".json.gz")
        if os.path.exists(p):
            os.remove(p)
    fetch.analysts()


def bootstrap():
    """No research data yet (first run, or the cache was lost): download the full history.
    Every fetcher skips files it already has, so a run that times out resumes next time."""
    if not os.path.exists(path("tickers.json.gz")):
        fetch.tickers()
    for fn in (fetch.prices, fetch.sic, fetch.facts, fetch.insiders, fetch.analysts, fetch.shortint, fetch.insiders_daily, news.fetch):
        fn()
    build.main()
    save(path(STATE), {"tickers": str(date.today()), "facts": str(date.today() - timedelta(days=1))})


def main():
    t0 = time.time()
    if not os.path.exists(path(STATE)):
        bootstrap()
    if not os.path.exists(path("scores_12m.parquet")):   # walk-forward results behind the card's test numbers
        from research.score import backtest
        backtest.main()
    st = state()
    steps = [("tickers", lambda: tickers(st)), ("prices", prices), ("shares", fetch.shares), ("fx", fetch.fx), ("facts", lambda: facts(st)),
             ("analysts", analysts), ("insiders", fetch.insiders), ("insiders_daily", fetch.insiders_daily), ("shortint", fetch.shortint),
             ("estimates", fetch.estimates), ("news", news.fetch)]
    for name, fn in steps:
        t = time.time()
        try:
            fn()
        except Exception as e:  # one source failing keeps yesterday's data for it
            log(f"refresh: {name} FAILED: {type(e).__name__}: {e}")
        log(f"refresh: {name} done in {time.time() - t:.0f}s")
        save(path(STATE), st)
    build.main()
    export.main()
    log(f"refresh: finished in {(time.time() - t0) / 60:.0f} min")


if __name__ == "__main__":
    main()
