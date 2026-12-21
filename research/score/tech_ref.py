"""
Reference distributions, weights and backtest for the technical rating (technical.py).

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.tech_lab     (weights, walk-forward test)
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.tech_ref     -> data/technical_ref.json

Pools every eligible stock-month ($300M+, $3+) from 2013 in the research panel: quantiles of each
data point, the weights the lab fitted on all years, quantiles of the weighted score, and the
walk-forward test numbers the stock page quotes.
"""
import json
import os

import numpy as np
import pandas as pd

import technical
from research.score.fetch import path
from research.score.tech_lab import OUT as LAB, add_excess

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "technical_ref.json")
N = 200


def quantiles(s):
    return [round(float(x), 5) for x in np.quantile(s.dropna().values, np.linspace(0, 1, N + 1))]


def main():
    lab = json.load(open(LAB))
    w = technical.W
    d = pd.read_parquet(path("panel.parquet"))
    d = d[(d["mcap"] >= 300e6) & (d["price"] >= 3) & d["ret_12m"].notna() & (d["date"] >= "2013-01-31")].copy()
    add_excess(d)
    q = {k: quantiles(d[k]) for k in technical.POINTS}
    tot, tw = 0.0, 0.0
    for k, (_, sgn) in technical.POINTS.items():
        p = np.interp(d[k].values, q[k], np.linspace(0, 1, N + 1))
        p = p if sgn > 0 else 1 - p
        if technical.POINTS[k][0] == "Volatility":
            p = np.minimum(1.0, p / technical.VOL_CAP)
        p = np.where(np.isnan(d[k].values), np.nan, p)
        tot = tot + np.nan_to_num(p) * w[k]
        tw = tw + np.where(np.isnan(p), 0, w[k])
    d["x"] = np.where(tw >= 0.5, tot / np.where(tw > 0, tw, 1), np.nan)
    q["combined"] = quantiles(d["x"])
    new = lab["new"]
    out = {"version": 2, "q": q,
           "backtest": {"period": f"{min(lab['fit_weights_by_year'])}–{d['date'].max().year}", "ic_3m": new["ic_3m"],
                        "ic_6m": new["ic_6m"], "beat_6m": new["beat_6m"],
                        "ret": {k: v["vs_ew"] for k, v in new["port"].items()},
                        "old_ic_6m": lab["old"]["ic_6m"]}}
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    pc = np.interp(d["x"].dropna(), q["combined"], np.linspace(0, 1, N + 1))
    r = np.array([technical.scale(p) for p in pc])
    print(json.dumps(out["backtest"], indent=1))
    print("label shares", pd.Series([technical.label(x) for x in r]).value_counts(normalize=True).round(3).to_dict())


if __name__ == "__main__":
    main()
