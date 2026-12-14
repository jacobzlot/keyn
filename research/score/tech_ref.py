"""
Reference distributions and backtest for the technical rating (technical.py).

  python -m research.score.tech_ref

Ranks every eligible stock-month 2011–2026 in the research panel against the pooled
history, combines the parts with technical.PARTS weights and writes data/technical_ref.json:
quantiles for each part and for the combined value, plus backtest numbers for the card.
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.fetch import path
from technical import LABELS, PARTS

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "technical_ref.json")
COLS = {"high": "hi52", "calm": "vol_1y", "trend": "sma200", "momentum": "mom_6_1"}
N = 200


def quantiles(s):
    return [round(float(x), 5) for x in np.quantile(s.dropna().values, np.linspace(0, 1, N + 1))]


def main():
    d = pd.read_parquet(path("panel.parquet"))
    d = d[d["elig"].fillna(False).astype(bool) & (d["date"] >= "2011-06-30")].copy()
    d = d.dropna(subset=list(COLS.values()))
    q = {k: quantiles(d[c]) for k, c in COLS.items()}
    tot = 0
    for k, c in COLS.items():
        p = np.interp(d[c].values, q[k], np.linspace(0, 1, N + 1))
        tot = tot + PARTS[k] * (1 - p if k == "calm" else p)
    d["x"] = tot / sum(PARTS.values())
    q["combined"] = quantiles(d["x"])
    d["rating"] = 1 + 4 * np.interp(d["x"].values, q["combined"], np.linspace(0, 1, N + 1))
    d["label"] = pd.cut(d["rating"], [0] + [c for c, _ in LABELS], labels=[n for _, n in LABELS], right=False)

    # backtest: rank correlation with the next 6 months' return, and how often each label
    # beat the typical (median) stock of the same month over the next 6 months
    t = d.dropna(subset=["fwd6"]).copy()
    ic = t.groupby("date").apply(lambda z: z["x"].corr(z["fwd6"], method="spearman"), include_groups=False)
    t["rel"] = t["fwd6"] - t.groupby("date")["fwd6"].transform("median")
    beat = (t["rel"] > 0).groupby(t["label"], observed=True).mean()
    lag = t.groupby(["date", "label"], observed=True)["rel"].median().groupby("label", observed=True).mean()
    out = {
        "q": q,
        "backtest": {
            "period": f"{d['date'].min().year}–{d['date'].max().year}",
            "stock_months": int(len(d)),
            "ic_6m": round(float(ic.mean()), 3),
            "ic_pos": round(float((ic > 0).mean()), 2),
            "beat_6m": {k: round(float(v), 3) for k, v in beat.items()},
            "rel_6m": {k: round(float(v), 4) for k, v in lag.items()},
        },
    }
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(json.dumps(out["backtest"], indent=1))
    print(d["label"].value_counts(normalize=True).round(3).to_dict())


if __name__ == "__main__":
    main()
