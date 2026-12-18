"""
Does the KEYN rating work on stocks below its training universe (under $300M or under $3)?
The live site scores them anyway, ranking their inputs against the training universe; this
replays exactly that, walk-forward, and checks what their 10s did next.

  KEEP_SMALL=1 PANEL=panel_all.parquet python -m research.score.build
  python -m research.score.small_lab          -> data/keyn_small_lab.json

Caveat: the price data holds only stocks still listed today, and small stocks die far more often,
so every small-stock result here is flattered; a weak result is therefore strong evidence.
"""
import json
import os
import time

import numpy as np
import pandas as pd

from research.score.backtest import FACTORS, NOT_IN_MODEL, SECTOR_REL
from research.score.export import to_score
from research.score.fetch import path
from research.score.portfolio import monthly, next_month, summary
from research.score.quant_lab import MOM, gbm

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_small_lab.json")
FIRST_TEST = 2015


def against(vals, ref):
    rv = np.sort(ref.dropna().values)
    if not len(rv):
        return pd.Series(0.5, index=vals.index)
    return pd.Series(np.searchsorted(rv, vals.values, side="right") / len(rv), index=vals.index).where(vals.notna(), 0.5)


def features(df):
    """Factor ranks: eligible stocks against each other, small ones against the eligible (as live)."""
    X = pd.DataFrame(index=df.index)
    cols = list(FACTORS)
    for d, g in df.groupby("date"):
        el = g[g["elig"]]
        for c in cols:
            X.loc[g.index, c] = against(g[c], el[c])
        for c in SECTOR_REL + MOM:
            for sec, gi in g.groupby("sector"):
                X.loc[gi.index, c + "_sec"] = against(gi[c], el.loc[el["sector"] == sec, c])
    return X.astype(float)


def main():
    df = pd.read_parquet(path("panel_all.parquet"))
    df = df[df["sector"].notna() & df["mcap"].gt(0)].reset_index(drop=True)
    df["elig"] = df["elig"].fillna(False).astype(bool)
    df = next_month(df).reset_index(drop=True)
    t0 = time.time()
    X = features(df)
    print(f"features {time.time() - t0:.0f}s; {df['elig'].sum():,} eligible, {(~df['elig']).sum():,} small stock-months", flush=True)
    feats = list(dict.fromkeys([c for c in FACTORS if c not in NOT_IN_MODEL] + [c + "_sec" for c in SECTOR_REL]
                               + ["vol_1y"] + [c + "_sec" for c in MOM]))
    cst = [FACTORS.get(c[:-4] if c.endswith("_sec") else c, 0) for c in feats]
    el = df["elig"]
    pr = {}
    for h, col in (("1", "r1"), ("12", "fwd")):
        y = df[el].groupby("date")[col].rank(pct=True).reindex(df.index)
        p = pd.Series(np.nan, index=df.index)
        for Y in range(FIRST_TEST, df["date"].dt.year.max() + 1):
            test = df["date"].dt.year == Y
            known = el & y.notna() & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=int(h)))
            p[test] = gbm(cst).fit(X.loc[known, feats], y[known]).predict(X.loc[test, feats])
            print(f"h{h} {Y} ({time.time() - t0:.0f}s)", flush=True)
        # model output ranked against the eligible stocks' outputs that month (as live)
        pr[h] = pd.concat([against(g, g[el.reindex(g.index)]) for _, g in p.dropna().groupby(df["date"])])
    comb = (pr["1"] + pr["12"]) / 2
    o = df.loc[comb.index, ["date", "ticker", "mcap", "elig", "fwd", "spy_fwd", "r1"]].assign(p=comb)
    o["p"] = pd.concat([against(g["p"], g.loc[g["elig"], "p"]) for _, g in o.groupby("date")])
    o["sc"] = to_score(o["p"])
    o["size"] = np.where(o["elig"], "eligible", np.where(o["mcap"] < 50e6, "under $50M", "$50M+ (small or under $3)"))
    xr = o["fwd"] - o["spy_fwd"]
    res = {}
    for size, g in o.groupby("size"):
        ic = g.dropna(subset=["fwd"]).groupby("date").apply(lambda z: z["p"].corr(z["fwd"], method="spearman"), include_groups=False)
        row = {"stock_months": int(len(g)), "ic": round(float(ic.mean()), 4),
               "share_rated_10": round(float((g["sc"] == 10).mean()), 4)}
        for nm, sel in (("10s", g["sc"] == 10), ("9+", g["sc"] >= 9), ("all", g["sc"] > 0), ("1-3", g["sc"] <= 3)):
            k = g[sel]
            kx = xr.reindex(k.index).dropna()
            ret = monthly(k.assign(gg="x"), "gg", cost=0.002)
            sm = summary(ret).loc["x"] if len(ret) > 12 else None
            row[nm] = {"n_month": round(len(k) / max(1, k["date"].nunique()), 1),
                       "xret12_median": round(float(kx.median()), 4), "xret12_mean": round(float(kx.clip(-1, 3).mean()), 4),
                       "beat": round(float((kx > 0).mean()), 3), "crash": round(float((k["fwd"].reindex(kx.index) < -0.5).mean()), 4),
                       "vs_spy_yr": None if sm is None else float(sm["vs_spy_yr"]), "max_dd": None if sm is None else float(sm["max_dd"])}
        res[size] = row
        print(size, json.dumps(row), flush=True)
    with open(OUT, "w") as f:
        json.dump(res, f, indent=1)


if __name__ == "__main__":
    main()
