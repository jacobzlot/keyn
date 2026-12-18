"""
KEYN Top Rated index, backtested daily: the best-rated fifth of US stocks worth $10B+, weighted by
market cap (jobs/keyn_index.pick).

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.lab10           (out-of-sample ratings, 2016 →)
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.index_backtest

At each month-end the walk-forward rating (trained only on earlier data) ranks every eligible stock
(≥ $10B, ≥ $3); the top fifth is bought at market-cap weights that day and held with drifting weights
until the next month-end, using daily dividend-adjusted prices. A company with several share classes
counts once: the best-rated class, then the larger. No trading costs: it is an index, not a fund. Output data/keyn_index.json: daily levels (100 at the start) for the index and the
S&P 500 (SPY, dividends in), and the last portfolio's weights on the last day. jobs/keyn_index.py
carries the index forward live from that day.
The data is survivorship-free (research/score/sharadar.py): a stock that is delisted mid-month is
held at its last price until the next rebuild.
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.export import to_score
from research.score.fetch import load, path
from jobs.keyn_index import MIN_CAP, MIN_PRICE, pick

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_index.json")
SRC, COL = "lab10.parquet", "v2"
MIN_MEMBERS = 20


def adj_series(sym, folder="prices"):
    d = load(path(folder, f"{sym}.json.gz"))
    if not d or not d.get("t"):
        return None
    s = pd.Series(d["a"], index=pd.to_datetime(np.array(d["t"]), unit="s").normalize(), dtype=float).dropna()
    return s[~s.index.duplicated(keep="last")]


def main():
    o = pd.read_parquet(path(SRC), columns=["date", "ticker", "mcap", "price", COL]).dropna(subset=[COL])
    size = o.groupby("date").size()
    full = [d for d in size[size > 1000].index if (d + pd.offsets.MonthEnd(0) - d).days <= 4]
    o = o[o["date"].isin(full)]          # full month-end cross-sections only
    o["pct"] = o.groupby("date")[COL].rank(pct=True)
    o["sc"] = to_score(o["pct"])          # rated against every stock, as live
    cik = {t["ticker"]: t["cik"] for t in load(path("tickers.json.gz"))}
    o["co"] = o["ticker"].map(cik).fillna(o["ticker"])
    el = o[(o["mcap"] >= MIN_CAP) & (o["price"] >= MIN_PRICE)]
    rows = []
    for d, g in el.groupby("date"):
        for s, sc, w in pick(list(zip(g["ticker"], g["pct"], g["sc"], g["mcap"], g["co"]))):
            rows.append({"date": d, "ticker": s, "sc": int(sc), "w": w})
    m = pd.DataFrame(rows)
    n = m.groupby("date").size()
    forms = sorted(n[n >= MIN_MEMBERS].index)

    spy = adj_series("SPY", "etf")
    days = spy.index[(spy.index >= forms[0])][:-1]   # the newest bar can be a partial day
    syms = sorted(m["ticker"].unique())
    px = pd.DataFrame({s: adj_series(s) for s in syms}).reindex(days).ffill()
    ret = (px / px.shift(1) - 1).fillna(0.0)

    port = {f: g.set_index("ticker") for f, g in m[m["date"].isin(forms)].groupby("date")}
    level, lv, sp = 100.0, [100.0], [100.0]
    vals = None
    fi = 0
    for k, t in enumerate(days):
        if k:
            r = ret.loc[t, vals.index]
            new = vals * (1 + r)
            level *= new.sum() / vals.sum()
            vals = new
            lv.append(level)
            sp.append(100.0 * spy[t] / spy[days[0]])
        if fi < len(forms) and t >= forms[fi]:      # month-end close: rebuild from that day's ratings
            g = port[forms[fi]]
            g = g.loc[[x for x in g.index if x in px.columns and pd.notna(px.at[t, x])]]   # priced that day
            vals = g["w"] / g["w"].sum()
            last = forms[fi]
            fi += 1
    w = vals / vals.sum()
    sc = port[last]["sc"]
    out = {
        "start": str(days[0].date()), "last_formed": str(last.date()),
        "dates": [str(d.date()) for d in days],
        "index": [round(x, 3) for x in lv],
        "spy": [round(x, 3) for x in sp],
        "holdings": [{"symbol": s, "weight": round(float(w[s]), 6), "score": int(sc[s])} for s in w.sort_values(ascending=False).index],
    }
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    yrs = (days[-1] - days[0]).days / 365.25
    print(f"{days[0].date()} → {days[-1].date()}: index {lv[-1] / 100 - 1:+.1%} ({(lv[-1] / 100) ** (1 / yrs) - 1:.1%}/yr), "
          f"S&P 500 {sp[-1] / 100 - 1:+.1%} ({(sp[-1] / 100) ** (1 / yrs) - 1:.1%}/yr), {len(w)} holdings, top weight {w.max():.1%}")


if __name__ == "__main__":
    main()
