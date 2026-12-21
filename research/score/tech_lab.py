"""
Technical rating v2: which price data points tell the next 3–6 months, and how to weigh them.

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.tech_lab        -> data/technical_lab.json

The old rating (technical.py v1: 52-week high ×2, low volatility ×2, 200-day trend, 6-month
momentum) only looked back six months and spread stocks evenly over 1–5, so one in eight was a
Strong Sell. Here every data point is a percentile against all US stocks that month: returns over
1, 3, 6, 9 and 12 months versus the S&P 500, the 50- and 200-day trends, the 200-day average's
slope, distance from the 52-week high and low, RSI and volatility. Weights come from earlier years
only (walk-forward); labels are bell-shaped: 5% Strong Buy, 20% Buy, 50% Hold, 20% Sell,
5% Strong Sell.
"""
import json
import os

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

from research.score.fetch import path
from research.score.v3_lab import bench, ic_mean, log, pct_vs, port, stats
import technical

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "technical_lab.json")
FIRST_TEST = 2014
# data point → direction (+1 higher is better), as technical.py rates them
POINTS = {k: sgn for k, (_, sgn) in technical.POINTS.items()}
OLD = {"hi52": 2, "vol_1y": -2, "sma200": 1, "mom_6_1": 1}
# share of stocks below each label's top edge (Strong Sell … Buy); the rest are Strong Buy
CUTS = [0.05, 0.25, 0.75, 0.95]
LABELS = ["Strong Sell", "Sell", "Hold", "Buy", "Strong Buy"]


def rating_of(p):
    """Percentile (0–1) → rating 1–5 on the bell-shaped scale: 1.5, 2.5, 3.5, 4.5 at the cuts."""
    return np.interp(p, [0] + CUTS + [1], [1, 1.5, 2.5, 3.5, 4.5, 5])


def label_of(r):
    return np.select([r < 1.5, r < 2.5, r < 3.5, r < 4.5], LABELS[:4], LABELS[4])


def add_excess(df):
    """x_*: the stock's return minus the S&P 500's (SPY) over the same trading-day windows."""
    bench("SPY", df["date"].iloc[:1])
    from research.score.v3_lab import _SPY
    s = _SPY["SPY"]
    i = s.index.searchsorted(df["date"].values, side="right") - 1
    back = lambda n: s.values[np.maximum(i - n, 0)]
    for k, n in (("1m", 21), ("3m", 63), ("6m", 126), ("9m", 189), ("12m", 252)):
        df[f"x_{k}"] = df[f"ret_{k}"] - (s.values[i] / back(n) - 1)
    df["x_12_1"] = df["ret_12_1"] - (back(21) / back(252) - 1)
    return df


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[(df["mcap"] >= 300e6) & (df["price"] >= 3) & df["ret_12m"].notna()].reset_index(drop=True)
    df["r1"] = df["fwd1"]
    add_excess(df)
    ref = pd.Series(True, index=df.index)
    P = pd.DataFrame({c: (lambda p: p if sg > 0 else 1 - p)(pct_vs(df[c], [df["date"]], ref)) for c, sg in POINTS.items()}).fillna(0.5)
    y = (pct_vs(df["fwd3"], [df["date"]], ref) + pct_vs(df["fwd6"], [df["date"]], ref)) / 2
    old = sum(w * pct_vs(df[c], [df["date"]], ref).fillna(0.5) for c, w in OLD.items())
    df["old"] = pd.Series(old).groupby(df["date"]).rank(pct=True)
    # each point alone
    out = {"single": {}}
    for c in POINTS:
        out["single"][c] = {"ic_3m": round(ic_mean(P[c], df["fwd3"], df["date"]), 4),
                            "ic_6m": round(ic_mean(P[c], df["fwd6"], df["date"]), 4)}
        log(f"{c:14s} IC3 {out['single'][c]['ic_3m']:+.3f} IC6 {out['single'][c]['ic_6m']:+.3f}")
    # walk-forward fitted weights (positive regression on earlier years) vs. technical.py's design:
    # fixed group shares, volatility counting only against the more volatile half
    design = pd.Series(technical.W)
    D = P.copy()
    for k in POINTS:
        D[k] = (P[k] / technical.VOL_CAP).clip(upper=1) if technical.POINTS[k][0] == "Volatility" else P[k]
    W = {}
    variants = {"fit": pd.Series(np.nan, index=df.index), "design": (D * design).sum(axis=1)}
    for Y in range(FIRST_TEST, df["date"].dt.year.max() + 1):
        test = df["date"].dt.year == Y
        tr = y.notna() & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=6))
        m = LinearRegression(positive=True).fit(P[tr], y[tr])
        w = pd.Series(m.coef_, index=P.columns)
        W[Y] = (w / w.sum()).round(3).to_dict()
        variants["fit"][test] = (P[test] * w / w.sum()).sum(axis=1)
    for name, v in variants.items():
        df[name] = v.groupby(df["date"]).rank(pct=True)
    ev = df[df["date"].dt.year >= FIRST_TEST].copy()
    spy = bench("SPY", ev["date"])
    ew = port(ev, pd.Series(True, index=ev.index))
    for col in ("old", "fit", "design"):
        lab = pd.Series(label_of(rating_of(ev[col].values)), index=ev.index)
        rel6 = ev["fwd6"] - ev.groupby("date")["fwd6"].transform("median")
        res = {"ic_3m": round(ic_mean(ev[col], ev["fwd3"], ev["date"]), 4),
               "ic_6m": round(ic_mean(ev[col], ev["fwd6"], ev["date"]), 4),
               "beat_6m": {k: round(float((rel6[lab == k] > 0).mean()), 3) for k in LABELS},
               "port": {k: stats(port(ev, lab == k), spy, ew) for k in LABELS}}
        for big in (2e9, 10e9):
            bg = ev["mcap"] >= big
            res[f"ic_6m_{int(big / 1e9)}B"] = round(ic_mean(ev.loc[bg, col], ev.loc[bg, "fwd6"], ev.loc[bg, "date"]), 4)
        out[col] = res
        log(col, json.dumps({k: v for k, v in res.items() if k != "port"}))
        log(col, {k: (v["cagr"], v["vs_ew"], v["vs_spy"]) for k, v in res["port"].items()})
    out["new"] = out["design"]
    out["fit_weights_by_year"] = W
    out["design_weights"] = {k: round(v, 4) for k, v in technical.W.items()}
    out["vol_cap"] = technical.VOL_CAP
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1, default=float)


if __name__ == "__main__":
    main()
