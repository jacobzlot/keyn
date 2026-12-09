"""
Walk-forward backtest of the 12-month "beat the market" score.

  python -m research.score.backtest     → DATA/results.json (+ printed summary)

For each test year Y (2015 →) models are trained only on formation months whose
12-month outcome was already known by the start of Y (dates ≤ Dec Y-2), then
score every stock each month of Y. Scores 1–10 are the monthly decile of the
prediction. We compare:
  momentum   – 12-1 month momentum alone (the classic single factor)
  composite  – equal-weight average of every factor's rank, signed by theory
  ridge      – linear model on factor ranks
  gbm        – gradient-boosted trees on factor ranks
  blend      – average of ridge and gbm ranks
"""
import json
import os

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.linear_model import Ridge

from research.score.fetch import path

# factor → expected direction (+1 higher is better, -1 lower is better, 0 no prior)
FACTORS = {
    "mom_12_1": 1, "mom_6_1": 1, "mom_3": 1, "rev_1m": -1, "vol_1y": -1, "hi52": 1, "sma200": 1, "sma20_200": 1,
    "dollar_vol": 0, "log_mcap": 0,
    "sales_g": 1, "ni_g": 1, "sue": 1, "days_since_q": 0,
    "gross_m": 1, "op_m": 1, "gp_assets": 1, "roe": 1, "accruals": -1, "asset_g": -1, "share_g": -1, "lev": -1,
    "ey": 1, "sy": 1, "bm": 1, "cfy": 1, "rd_cap": 1,
    "an_net": 1, "an_pt_net": 1, "an_upside": 1, "an_cov": 0,
    "ins_buyers": 1, "ins_net": 1, "ins_net_90": 1,
    "si_pct": -1, "si_dtc": -1, "si_chg": -1,
    "inst_own": 1, "inst_chg": 1, "inst_holders_chg": 1,
    # trading behaviour over the past year (no assumed direction; the model learns it)
    "beta": 0, "idio_vol": 0, "max_ret": 0, "skew": 0, "corr_spy": 0, "amihud": 0, "vol_chg": 0, "log_price": 0, "dd_52w": 0,
}
SECTOR_REL = ["ey", "sy", "bm", "cfy", "gross_m", "op_m", "roe", "sales_g", "gp_assets"]
GROUPS = {
    "Momentum & trend": ["mom_12_1", "mom_6_1", "mom_3", "hi52", "sma200", "sma20_200", "rev_1m"],
    "Risk & liquidity": ["vol_1y", "dollar_vol", "log_mcap"],
    "Growth & surprises": ["sales_g", "ni_g", "sue", "days_since_q"],
    "Quality": ["gross_m", "op_m", "gp_assets", "roe", "accruals", "lev"],
    "Dilution & investment": ["asset_g", "share_g"],
    "Valuation": ["ey", "sy", "bm", "cfy", "rd_cap"],
    "Analysts": ["an_net", "an_pt_net", "an_upside", "an_cov"],
    "Insiders": ["ins_buyers", "ins_net", "ins_net_90"],
    "Short interest": ["si_pct", "si_dtc", "si_chg"],
    "Institutions": ["inst_own", "inst_chg", "inst_holders_chg"],
    "Trading behaviour": ["beta", "idio_vol", "max_ret", "skew", "corr_spy", "amihud", "vol_chg", "log_price", "dd_52w"],
}
FIRST_TEST = 2015
# history too short (short interest from 2018) or no gain in tests (13F): kept out of the tree model
NOT_IN_MODEL = ["si_pct", "si_dtc", "si_chg", "inst_own", "inst_chg", "inst_holders_chg",
                # size: no gain in tests (IC 0.086 without vs 0.083 with), but it made every mega cap a 10
                "log_mcap", "dollar_vol",
                # volatility: slightly better without it (2019–25 IC 0.089 vs 0.086; top 500 0.043 vs 0.037)
                "vol_1y"]
SI_WEIGHT = 0.5   # final = rank(model) − 0.5 × rank(short interest % of shares)


def ranks(df):
    """Per-month percentile ranks (0–1); missing → 0.5 (neutral)."""
    X = pd.DataFrame(index=df.index)
    g = df.groupby("date")
    for f in FACTORS:
        X[f] = g[f].rank(pct=True) if f in df else np.nan   # factor not in this panel → neutral
    gs = df.groupby(["date", "sector"])
    for f in SECTOR_REL:
        X[f + "_sec"] = gs[f].rank(pct=True)
    return X.fillna(0.5)


def monthly_ic(df, col):
    ic = df.groupby("date").apply(lambda d: d[col].corr(d["xret"], method="spearman"), include_groups=False)
    return ic.dropna()


def deciles(df, col):
    d = df.copy()
    d["score"] = d.groupby("date")[col].transform(lambda s: np.ceil(s.rank(pct=True) * 10).clip(1, 10))
    by = d.groupby(["date", "score"]).agg(x=("xret", "mean"), hit=("xret", lambda s: (s > 0).mean()))
    out = by.groupby("score").mean()
    return d, {int(k): {"avg_excess": round(float(r.x), 4), "beat_rate": round(float(r.hit), 4)} for k, r in out.iterrows()}


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[df["sector"].notna()].reset_index(drop=True)
    H = int(os.environ.get("HORIZON", "12"))  # months ahead: 3, 6 or 12
    if H != 12:
        df["xret"] = df[f"xret{H}"]
    X = ranks(df)
    df["target"] = df.groupby("date")["xret"].rank(pct=True)
    live = df["xret"].notna()
    feats = [c for c in X.columns if c not in NOT_IN_MODEL]  # short interest is added as a fixed tilt (export.py)
    signed = [f for f, s in FACTORS.items() if s]
    df["p_momentum"] = X["mom_12_1"]
    df["p_composite"] = sum(X[f] * FACTORS[f] for f in signed) / len(signed)

    years = sorted(df.loc[live, "date"].dt.year.unique())
    for m in ("ridge", "gbm", "cls"):
        df["p_" + m] = np.nan
    imp = {}
    for Y in [y for y in years if y >= FIRST_TEST] + [max(df["date"].dt.year)]:
        test = (df["date"].dt.year == Y)
        if Y == max(df["date"].dt.year):
            test = df["date"] >= df.loc[live, "date"].max() + pd.offsets.MonthEnd(1)  # months with no outcome yet → live scores
        train = live & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=H))  # outcome known before Y
        if Y == max(df["date"].dt.year):
            train = live  # live scores: learn from every month with a known outcome
        if not test.any() or train.sum() < 10000:
            continue
        r = Ridge(alpha=10.0).fit(X.loc[train, feats], df.loc[train, "target"])
        df.loc[test, "p_ridge"] = r.predict(X.loc[test, feats])
        g = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31,
                                          min_samples_leaf=500, l2_regularization=1.0, random_state=0)
        g.fit(X.loc[train, feats], df.loc[train, "target"])
        df.loc[test, "p_gbm"] = g.predict(X.loc[test, feats])
        k = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.04, max_leaf_nodes=31,
                                           min_samples_leaf=500, l2_regularization=1.0, random_state=0)
        k.fit(X.loc[train, feats], (df.loc[train, "xret"] > 0).astype(int))
        df.loc[test, "p_cls"] = k.predict_proba(X.loc[test, feats])[:, 1]
        if Y == years[-1]:
            imp["ridge_coef"] = dict(zip(feats, map(float, r.coef_)))
        print(f"year {Y}: trained on {train.sum():,} rows, scored {test.sum():,}", flush=True)
    df["p_blend"] = (df.groupby("date")["p_ridge"].rank(pct=True) + df.groupby("date")["p_gbm"].rank(pct=True)) / 2

    ev = df[live & (df["date"].dt.year >= FIRST_TEST)].copy()
    res = {"rows": int(len(df)), "stocks": int(df["ticker"].nunique()),
           "months": [str(df["date"].min().date()), str(df["date"].max().date())],
           "test_rows": int(len(ev)), "base_beat_rate": round(float((ev["xret"] > 0).mean()), 4),
           "models": {}}
    for m in ("momentum", "composite", "ridge", "gbm", "cls", "blend"):
        col = "p_" + m
        ic = monthly_ic(ev, col)
        d, dec = deciles(ev, col)
        yr = {}
        for y, dy in d.groupby(d["date"].dt.year):
            t = dy[dy.score == 10].groupby("date")["xret"].mean().mean()
            b = dy[dy.score == 1].groupby("date")["xret"].mean().mean()
            yr[int(y)] = {"top": round(float(t), 4), "bottom": round(float(b), 4), "spread": round(float(t - b), 4)}
        res["models"][m] = {"ic_mean": round(float(ic.mean()), 4), "ic_pos": round(float((ic > 0).mean()), 3),
                            "ic_t": round(float(ic.mean() / ic.std() * np.sqrt(len(ic) / 12)), 2),  # /12: overlapping 12m windows
                            "deciles": dec, "years": yr,
                            "spread": round(dec[10]["avg_excess"] - dec[1]["avg_excess"], 4)}
    # single-factor ICs over the full sample, signed so positive = works as expected
    single = {}
    full = df[live].copy()
    for f in feats:
        full["_r"] = X.loc[live, f].values
        ic = monthly_ic(full, "_r")
        single[f] = {"ic": round(float(ic.mean()), 4), "ic_pos": round(float((ic > 0).mean()), 3)}
    res["single_factor"] = single
    res["importance"] = imp
    res["groups"] = GROUPS
    # latest live scores for the stock page / spot checks
    last = df["date"].max()
    cur = df[df["date"] == last].copy()
    cur["score"] = np.ceil(cur["p_blend"].rank(pct=True) * 10).clip(1, 10)
    res["live_date"] = str(last.date())
    res["live_scores"] = {t: int(s) for t, s in zip(cur["ticker"], cur["score"]) if pd.notna(s)}
    with open(path(f"results_{H}m.json"), "w") as f:
        json.dump(res, f)
    df[["date", "ticker", "sector", "xret", "p_momentum", "p_composite", "p_ridge", "p_gbm", "p_cls", "p_blend"]].to_parquet(path(f"scores_{H}m.parquet"))

    print(f"\n{res['stocks']} stocks, {res['months']}, test rows {res['test_rows']:,}, base beat rate {res['base_beat_rate']:.1%}")
    print(f"{'model':10} {'IC':>6} {'IC>0':>6} {'t':>5} {'D1 xret':>8} {'D10 xret':>9} {'D1 beat':>8} {'D10 beat':>9}")
    for m, r in res["models"].items():
        d = r["deciles"]
        print(f"{m:10} {r['ic_mean']:6.3f} {r['ic_pos']:6.1%} {r['ic_t']:5.1f} {d[1]['avg_excess']:8.1%} {d[10]['avg_excess']:9.1%} {d[1]['beat_rate']:8.1%} {d[10]['beat_rate']:9.1%}")
    print("\nblend deciles:", {k: (f"{v['avg_excess']:.1%}", f"{v['beat_rate']:.0%}") for k, v in res["models"]["blend"]["deciles"].items()})
    print("blend by year:", {y: f"{v['spread']:.1%}" for y, v in res["models"]["blend"]["years"].items()})
    print("\nsingle-factor IC (top 12 by |IC|):")
    for f, v in sorted(single.items(), key=lambda kv: -abs(kv[1]["ic"]))[:12]:
        print(f"  {f:16} {v['ic']:+.3f}  ({v['ic_pos']:.0%} of months > 0)")


if __name__ == "__main__":
    main()
