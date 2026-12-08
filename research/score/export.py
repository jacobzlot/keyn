"""
Train the chosen model on every month with a known 12-month outcome, score the
latest month, and write data/score.json for the stock page.

  python -m research.score.export

Model: gradient-boosted trees on factor ranks, 12-month horizon (best
walk-forward result: IC 0.064, positive in 79% of test months 2015–2025).
"""
import json
import os

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from research.score.backtest import FACTORS, GROUPS, ranks
from research.score.fetch import path

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "score.json")
GROUP_LABEL = {
    "Momentum & trend": "Price Momentum", "Risk & liquidity": "Low Volatility",
    "Growth & surprises": "Growth & Earnings", "Quality": "Profitability",
    "Dilution & investment": "Share Dilution", "Valuation": "Valuation",
    "Analysts": "Analyst Activity", "Insiders": "Insider Trading",
}


def r(v, n=4):
    return None if v is None or not np.isfinite(v) else round(float(v), n)


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[df["sector"].notna()].reset_index(drop=True)
    X = ranks(df)
    df["target"] = df.groupby("date")["xret"].rank(pct=True)
    live = df["xret"].notna()
    g = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31,
                                      min_samples_leaf=500, l2_regularization=1.0, random_state=0)
    g.fit(X.loc[live], df.loc[live, "target"])

    last = df["date"].max()
    cur = df["date"] == last
    pred = pd.Series(g.predict(X.loc[cur]), index=df.index[cur])
    score = np.ceil(pred.rank(pct=True) * 10).clip(1, 10).astype(int)

    # group signals: average signed rank, −1 (worst) … +1 (best)
    sig = {}
    for grp, fs in GROUPS.items():
        fs = [f for f in fs if FACTORS.get(f)]
        if fs:
            sig[grp] = sum((X.loc[cur, f] - 0.5) * 2 * FACTORS[f] for f in fs) / len(fs)

    bt = json.load(open(path("results_12m.json")))
    gb = bt["models"]["gbm"]
    stocks = {}
    for i in df.index[cur]:
        row = df.loc[i]
        stocks[row["ticker"]] = {
            "s": int(score[i]),
            "g": {GROUP_LABEL[k]: round(float(v[i]), 2) for k, v in sig.items()},
            "k": {
                "an_upside": r(row["an_upside"]), "an_net": r(row["an_net"], 3), "an_cov": int(row["an_cov"]),
                "ins_net_90": r(row["ins_net_90"] * row["mcap"], 0), "ins_buyers": int(row["ins_buyers"]),
                "sma20_200": r(row["sma20_200"]), "mom_12_1": r(row["mom_12_1"]),
                "roe": r(row["roe"]), "asset_g": r(row["asset_g"]), "sales_g": r(row["sales_g"]),
                "share_g": r(row["share_g"]), "vol_1y": r(row["vol_1y"]),
            },
        }
    out = {
        "as_of": str(last.date()),
        "horizon_months": 12,
        "backtest": {
            "period": "2015–2025", "stock_months": bt["test_rows"], "base_beat_rate": bt["base_beat_rate"],
            "ic": gb["ic_mean"], "ic_pos": gb["ic_pos"],
            "beat_rate": {k: v["beat_rate"] for k, v in gb["deciles"].items()},
        },
        "stocks": stocks,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"wrote {len(stocks)} scores as of {out['as_of']} → {os.path.relpath(OUT)} "
          f"({os.path.getsize(OUT) // 1024} KB); score counts {score.value_counts().sort_index().to_dict()}")


if __name__ == "__main__":
    main()
