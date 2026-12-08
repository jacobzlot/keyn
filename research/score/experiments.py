"""
Compare model variants with the same walk-forward test (2015 →, 12-month horizon).

  python -m research.score.experiments

Each variant is judged on two groups: every stock ≥ $300M, and the 500 largest
(where the first version did worst). Reported: rank correlation (IC) and how
often scores 8–10 vs 1–3 beat the S&P 500.
"""
import json

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from research.score.backtest import FACTORS, SECTOR_REL, ranks
from research.score.fetch import path

NEW = ["si_pct", "si_dtc", "si_chg", "inst_own", "inst_chg", "inst_holders_chg"]


def gbm():
    return HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31,
                                         min_samples_leaf=500, l2_regularization=1.0, random_state=0)


def evaluate(d, col):
    d = d[d[col].notna()].copy()
    d["sc"] = d.groupby("date")[col].transform(lambda s: np.ceil(s.rank(pct=True) * 10).clip(1, 10))
    ic = d.groupby("date").apply(lambda x: x[col].corr(x["xret"], method="spearman"), include_groups=False)
    hi, lo = d[d.sc >= 8], d[d.sc <= 3]
    by_year = d.groupby(d["date"].dt.year).apply(
        lambda x: round(float((x[x.sc >= 8].xret > 0).mean() - (x[x.sc <= 3].xret > 0).mean()), 3), include_groups=False)
    return {"ic": round(float(ic.mean()), 4), "ic_pos": round(float((ic > 0).mean()), 2),
            "beat_8_10": round(float((hi.xret > 0).mean()), 3), "beat_1_3": round(float((lo.xret > 0).mean()), 3),
            "med_8_10": round(float(hi.xret.median()), 3), "med_1_3": round(float(lo.xret.median()), 3),
            "gap_by_year": by_year.to_dict()}


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df["sector"] = df["sector"].fillna("Other")
    if "elig" in df:
        df = df[df["elig"].fillna(True).astype(bool)].reset_index(drop=True)
    df = df[df["xret"].notna()].reset_index(drop=True)
    X = ranks(df)
    df["target"] = df.groupby("date")["xret"].rank(pct=True)
    df["size_rank"] = df.groupby("date")["mcap"].rank(ascending=False)
    big = df["size_rank"] <= 500
    allf = list(X.columns)
    base = [f for f in allf if f not in NEW]
    variants = {
        "v1 (no short/13F)": (base, None),
        "v2 (+ short interest & institutions)": (allf, None),
        "v2 large-cap model": (allf, 1000),      # trained only on the 1,000 largest each month
    }
    for name in variants:
        df["p_" + name] = np.nan
    for Y in range(2015, df["date"].dt.year.max() + 1):
        test = df["date"].dt.year == Y
        train = df["date"] < pd.Timestamp(Y - 1, 1, 1)
        for name, (feats, top) in variants.items():
            tr = train & (df["size_rank"] <= top) if top else train
            m = gbm().fit(X.loc[tr, feats], df.loc[tr, "target"])
            df.loc[test, "p_" + name] = m.predict(X.loc[test, feats])
        print("year", Y, flush=True)
    out = {}
    ev = df[df["date"].dt.year >= 2015]
    for name in variants:
        out[name] = {"all": evaluate(ev, "p_" + name), "largest_500": evaluate(ev[big[ev.index]], "p_" + name)}
    with open(path("experiments.json"), "w") as f:
        json.dump(out, f, indent=1)
    print(f"{'variant':40} {'group':12} {'IC':>6} {'8-10 beat':>9} {'1-3 beat':>8} {'8-10 med':>8} {'1-3 med':>8}")
    for name, r in out.items():
        for grp, v in r.items():
            print(f"{name:40} {grp:12} {v['ic']:6.3f} {v['beat_8_10']:9.1%} {v['beat_1_3']:8.1%} {v['med_8_10']:8.1%} {v['med_1_3']:8.1%}")
        print(" " * 41 + "gap by year (all):", {k: f"{v:+.0%}" for k, v in r["all"]["gap_by_year"].items()})


if __name__ == "__main__":
    main()
