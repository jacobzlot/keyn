"""
Nightly KEYN Score refresh: bring the research data up to date incrementally, rebuild the
panel and write data/score.json. Run by .github/workflows/score-refresh.yml.

  python -m research.score.refresh

Steps (each skips work that is already current):
  tickers     weekly (SEC list of NYSE/Nasdaq stocks); new companies get prices, facts, SIC
  shares, fx  today's share counts (the site's own quotes) and exchange rates, for market values SEC's figures can't give
  prices      new daily bars appended per stock, finished trading days only (full re-download after a split)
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
from datetime import date, timedelta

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


def merge(P, ts, close, adj, vol, now=None):
    """Brings one stock's stored bars up to date with freshly downloaded ones, finished days only. Days in both take the new
    figures, so a bar stored before its day was over is put right. Older adjusted closes are rescaled on the first day in both:
    the last one may be such a bar, or miss a dividend."""
    keep = [i for i, x in enumerate(P["t"]) if fetch.finished(x, now)]
    if len(keep) < len(P["t"]):
        for k in "tcav":
            P[k] = [P[k][i] for i in keep]
    new = {fetch.bar_day(x): i for i, x in enumerate(ts) if close[i] is not None and fetch.finished(x, now)}
    old = {fetch.bar_day(x): j for j, x in enumerate(P["t"]) if x >= ts[0] - 86400}
    first = next((d for d in sorted(new) if d in old and adj[new[d]] and P["a"][old[d]]), None)
    f = adj[new[first]] / P["a"][old[first]] if first else 1
    if abs(f - 1) > 1e-6:
        P["a"] = [a * f if a else a for a in P["a"]]
    last = fetch.bar_day(P["t"][-1]) if P["t"] else None
    for d in sorted(new):
        i = new[d]
        if d in old:
            j = old[d]
            P["c"][j], P["a"][j], P["v"][j] = close[i], adj[i], vol[i]
        elif last is None or d > last:
            P["t"].append(ts[i]); P["c"].append(close[i]); P["a"].append(adj[i]); P["v"].append(vol[i])


def prices():
    """Append bars after each stock's last stored day. Yahoo's adjusted closes are rescaled on an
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
        merge(P, res["timestamp"], q["close"], adj, q["volume"])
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
