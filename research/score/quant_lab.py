"""
Walk-forward experiments for a monthly Buy/Sell rating, judged by portfolios (portfolio.py).

  python -m research.score.quant_lab   → DATA/quant_lab.parquet (out-of-sample predictions)

Each test year Y (2015 →) is scored by models trained only on months whose outcome
was known before Y. Variants differ in target horizon, monotone constraints and features.
"""
import os
import time

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from research.score.backtest import FACTORS, NOT_IN_MODEL, SECTOR_REL, ranks
from research.score.fetch import path
from research.score.portfolio import next_month

FIRST_TEST = 2015
MOM = ["mom_12_1", "mom_6_1", "mom_3", "hi52", "sma200", "vol_1y", "dd_52w", "max_ret", "idio_vol"]


def gbm(mono=None):
    return HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31, min_samples_leaf=500,
                                         l2_regularization=1.0, random_state=0, monotonic_cst=mono)


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[df["sector"].notna() & df["elig"].fillna(False).astype(bool)].reset_index(drop=True)
    df = next_month(df).reset_index(drop=True)
    X = ranks(df)
    gs = df.groupby(["date", "sector"])
    for f in MOM:                                   # momentum and risk against the sector too
        X[f + "_sec"] = gs[f].rank(pct=True).fillna(0.5)
    base = [c for c in FACTORS if c not in NOT_IN_MODEL] + [f + "_sec" for f in SECTOR_REL]
    wide = list(dict.fromkeys(base + ["vol_1y"] + [f + "_sec" for f in MOM]))
    sign = lambda c: FACTORS.get(c[:-4] if c.endswith("_sec") else c, 0)
    targets = {h: df.groupby("date")[col].rank(pct=True) for h, col in (("1", "r1"), ("3", "fwd3"), ("12", "fwd"))}
    variants = {   # name: (features, horizon, monotone)
        "base12": (base, "12", False),
        "mono12": (base, "12", True),
        "wide12": (wide, "12", True),
        "wide3": (wide, "3", True),
        "wide1": (wide, "1", True),
        "free1": (wide, "1", False),
    }
    out = df[["date", "ticker", "sector", "mcap", "r1", "fwd3", "fwd"]].copy()
    years = range(FIRST_TEST, df["date"].dt.year.max() + 1)
    for name, (feats, h, mono) in variants.items():
        out["p_" + name] = np.nan
        cst = [sign(c) for c in feats] if mono else None
        for Y in years:
            t0 = time.time()
            test = df["date"].dt.year == Y
            known = targets[h].notna() & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=int(h)))
            m = gbm(cst).fit(X.loc[known, feats], targets[h][known])
            out.loc[test, "p_" + name] = m.predict(X.loc[test, feats])
            print(f"{name} {Y}: train {known.sum():,} ({time.time() - t0:.0f}s)", flush=True)
        out.to_parquet(path("quant_lab.parquet"))
    # blends: average rank of the short and long horizons
    r = lambda c: out.groupby("date")[c].rank(pct=True)
    out["p_blend_1_12"] = (r("p_wide1") + r("p_wide12")) / 2
    out["p_blend_all"] = (r("p_wide1") + r("p_wide3") + r("p_wide12")) / 3
    out.to_parquet(path("quant_lab.parquet"))


if __name__ == "__main__":
    main()
