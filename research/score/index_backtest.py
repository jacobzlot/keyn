"""
KEYN Top Rated index, backtested daily: every stock rated 9 or 10, weighted by market cap.

  python -m research.score.quant_lab        (out-of-sample ratings, 2015 →)
  python -m research.score.index_backtest

At each month-end the walk-forward rating (trained only on earlier data) picks every eligible stock
(≥ $300M, ≥ $3) scoring 9 or 10. They are weighted by market cap that day with no stock above 5%
(jobs.keyn_index.cap_weights) and held with drifting weights until the next month-end, using daily
dividend-adjusted prices. A company with several share classes counts once, as its market cap is the
whole company's: the best-rated class, then the larger. No trading costs: it is an index, not a fund. Output data/keyn_index.json: daily levels (100 at the start) for the index and the
S&P 500 (SPY, dividends in), and the last portfolio's weights on the last day. jobs/keyn_index.py
carries the index forward live from that day.
Caveat: the research data holds only companies still listed today, so stocks that went bust are missing.
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.export import to_score
from research.score.fetch import load, path
from jobs.keyn_index import MAX_WEIGHT, cap_weights

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_index.json")
COL = "p_blend_1_12"
MIN_MEMBERS = 20


def adj_series(sym, folder="prices"):
    d = load(path(folder, f"{sym}.json.gz"))
    if not d or not d.get("t"):
        return None
    s = pd.Series(d["a"], index=pd.to_datetime(np.array(d["t"]), unit="s").normalize(), dtype=float).dropna()
    return s[~s.index.duplicated(keep="last")]


def main():
    o = pd.read_parquet(path("quant_lab.parquet"), columns=["date", "ticker", "mcap", COL]).dropna(subset=[COL])
    size = o.groupby("date").size()
    full = [d for d in size[size > 1000].index if (d + pd.offsets.MonthEnd(0) - d).days <= 4]
    o = o[o["date"].isin(full)]          # full month-end cross-sections only
    o["sc"] = to_score(o.groupby("date")[COL].rank(pct=True))
    m = o[(o["sc"] >= 9) & (o["mcap"] > 0)].copy()
    cik = {t["ticker"]: t["cik"] for t in load(path("tickers.json.gz"))}
    m["co"] = m["ticker"].map(cik).fillna(m["ticker"])
    m = m.sort_values(["sc", "mcap"], ascending=False).drop_duplicates(["date", "co"])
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
            vals = pd.Series(cap_weights(g["mcap"].astype(float).to_dict(), MAX_WEIGHT))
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
