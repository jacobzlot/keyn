"""
Walk-forward results of the KEYN rating, for the stock page: data/keyn_backtest.json.

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.lab10           (out-of-sample ratings, 2016 →)
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.rating_backtest

Each month-end the rating (average rank of the 1-month and 12-month models, both trained only on
earlier data) puts every stock of $10M+ and $0.50+ on the 1–10 scale. Equal-weight portfolios of
each label are held for a month, with 0.3% trading cost each way, and compounded. The data is
survivorship-free: stocks that later went bust or were taken over are in it (research/score/sharadar.py).
Also: how stocks of each score did over the next 12 months, by size (for the stock page).
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.export import LARGE, to_score
from research.score.fetch import path
from research.score.portfolio import monthly, summary

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_backtest.json")
SRC = os.environ.get("RATING_SRC", "lab10.parquet")
COL = os.environ.get("RATING_COL", "v2")
# size tiers for the per-score outcomes (export.py tags each stock with its tier)
TIERS = [("Mega", 200e9), ("Large", 10e9), ("Mid", 2e9), ("Small", 300e6), ("Micro", 50e6), ("Nano", 0)]


def tier(mcap):
    return next((name for name, lo in TIERS if mcap >= lo), None) if pd.notna(mcap) else None


def by_score_tier(o):
    """Per size tier and score: how the next 12 months went (stocks scored that way each month)."""
    d = o.dropna(subset=["fwd", "spy12"]).copy()
    d["tier"] = d["mcap"].map(tier)
    out = {}
    for (t, sc), g in d.groupby(["tier", "sc"]):
        if len(g) < 300 or g["date"].nunique() < 24:
            continue
        out.setdefault(t, {})[str(int(sc))] = {
            "n": int(len(g)), "median": round(float(g["fwd"].median()), 4),
            "beat": round(float((g["fwd"] > g["spy12"]).mean()), 3),
            "p10": round(float(g["fwd"].quantile(0.1)), 4)}
    return out
COST = 0.003
GROUPS = {"Strong Buy": (9, 10), "Buy or better": (8, 10), "Hold": (4, 7), "Sell or worse": (1, 3), "Strong Sell": (1, 2)}


def beat(d):
    x = d.dropna(subset=["fwd"])
    xr = x["fwd"] - x["spy12"]
    ic = x.groupby("date").apply(lambda z: z[COL].corr(z["fwd"], method="spearman"), include_groups=False)
    by = (xr > 0).groupby([x["date"], x["sc"]]).mean().groupby("sc").mean()
    return {"ic": round(float(ic.mean()), 4), "ic_pos": round(float((ic > 0).mean()), 3),
            "base_beat_rate": round(float((xr > 0).mean()), 4),
            "beat_rate": {str(int(k)): round(float(v), 4) for k, v in by.items()}}


def main():
    o = pd.read_parquet(path(SRC)).dropna(subset=[COL]).rename(columns={"spy_fwd": "spy12"})
    o["sc"] = to_score(o.groupby("date")[COL].rank(pct=True))
    big = o[o.groupby("date")["mcap"].rank(ascending=False) <= LARGE].copy()
    big["sc"] = big.groupby("date")[COL].transform(lambda v: np.ceil(v.rank(pct=True) * 10).clip(1, 10)).astype(int)

    series, stats = {}, {}
    for name, (lo, hi) in GROUPS.items():
        d = o[o["sc"].between(lo, hi)].assign(g=name)
        m = monthly(d, "g", cost=COST)
        series[name] = m[name]
        series["S&P 500"] = m["S&P 500"]
    ret = pd.DataFrame(series).dropna(how="all")
    ret = ret[ret["S&P 500"].notna()]
    sm = summary(ret)
    for k, r in sm.iterrows():
        stats[k] = {c: (None if pd.isna(r[c]) else float(r[c])) for c in ("total", "cagr", "vs_spy_yr", "years_ahead", "max_dd")}
    cum = (1 + ret.fillna(0)).cumprod()
    start = ret.index[0] + pd.offsets.MonthEnd(0)   # formation dates are last trading days
    out = {
        "period": f"{ret.index[0].year}–{ret.index[-1].year}",
        "stock_months": int(len(o)),
        **beat(o),
        "large": {"n": LARGE, **beat(big)},
        "by_score_tier": by_score_tier(o),
        "portfolios": {
            "cost": COST,
            "dates": [str(start.date())] + [str((d + pd.offsets.MonthEnd(0) + pd.offsets.MonthEnd(1)).date()) for d in ret.index],
            "growth": {k: [1.0] + [round(float(v), 4) for v in cum[k]] for k in cum.columns},
            "stats": stats,
        },
    }
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(sm.round(3).to_string())
    print({k: out[k] for k in ("period", "ic", "ic_pos", "base_beat_rate", "beat_rate")})


if __name__ == "__main__":
    main()
