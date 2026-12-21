"""
Reference distributions and backtest for the technical rating (technical.py): data/technical_ref.json.

  SHARADAR_DIR=/var/tmp/sharadar TECH_DATA=/var/tmp/keyn_tech python -m research.score.tech_lab   (panel)
  TECH_DATA=/var/tmp/keyn_tech python -m research.score.tech_ref

Universe: each month-end since 1999, the 3,000 most traded US common stocks at $3+ (Sharadar,
delisted stocks included). Every measure is taken against SPY on the same day,
ranked against the pooled history, and combined as technical.series does; a quarter of the combined value is
its value a month earlier (technical.series: 21 trading days).

Backtest: each month, how stocks of each label did over the next 6 months against the median
stock of the universe, by size tier (Large = 500 most traded, Mid = next 1,000, Small = next 1,500).
"""
import json
import os

import numpy as np
import pandas as pd
import requests

import technical
from research.score import tech_lab
from research.score.tech_eval import TIERS, ic, panel, spread

TECH = os.environ.get("TECH_DATA", "/var/tmp/keyn_tech")
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "technical_ref.json")
N = 200


def spy_features():
    """SPY's measures at each month-end, from Yahoo daily bars (cached in $TECH_DATA)."""
    fp = os.path.join(TECH, "spy.parquet")
    if not os.path.exists(fp):
        r = requests.get("https://query1.finance.yahoo.com/v8/finance/chart/SPY",
                         params={"period1": 725846400, "period2": 4102444800, "interval": "1d"},
                         headers={"User-Agent": "Mozilla/5.0"}, timeout=60).json()["chart"]["result"][0]
        q = r["indicators"]["quote"][0]
        s = pd.DataFrame({"date": (pd.to_datetime(r["timestamp"], unit="s") - pd.Timedelta(hours=5)).normalize(),
                          "close": q["close"], "high": q["high"], "low": q["low"], "volume": q["volume"],
                          "closeadj": r["indicators"]["adjclose"][0]["adjclose"]}).dropna(subset=["close"])
        s.to_parquet(fp)
    s = pd.read_parquet(fp)
    tech_lab.G.update(bounds=[(0, len(s))], tickers=np.array(["SPY"]), date=s["date"].values.astype("datetime64[D]"),
                      open=s["close"].values, high=s["high"].values, low=s["low"].values, close=s["close"].values,
                      volume=s["volume"].values.astype(float), closeadj=s["closeadj"].values,
                      closeunadj=s["close"].values, delisted=[False], penalty=[False])
    return pd.DataFrame(tech_lab.one(0)).set_index("date")


def quantiles(v):
    v = np.asarray(v, float)
    return [round(float(x), 5) for x in np.quantile(v[np.isfinite(v)], np.linspace(0, 1, N + 1))]


def main():
    d = panel()
    spy = spy_features().reindex(d["date"].values)
    # the panel's names -> technical.py's
    names = {"px200": "trend200", "x50_200": "cross", "sl200": "slope200", "r3": "r3", "r6": "r6", "r12": "r12",
             "hi52": "high", "vol1y": "vol"}
    rel = {}
    for col, key in names.items():
        v, m = d[col].values, spy[col].values
        if key == "vol":
            rel[key] = v
        elif key in technical.RETURNS:
            rel[key] = np.log1p(v) - np.log1p(m)
        else:
            rel[key] = v - m
    rel = pd.DataFrame(rel, index=d.index)
    q = {k: quantiles(rel[k]) for k in rel}
    grid = np.linspace(0, 1, N + 1)
    pct = {k: pd.Series(np.where(rel[k].isna(), np.nan, np.interp(rel[k], q[k], grid)), index=d.index) for k in rel}
    pil = {p: pd.concat([pct[k] for k in keys], axis=1).mean(axis=1) for p, keys in technical.PILLARS.items()}
    pil["risk"] = 1 - (pct["vol"] - technical.RISK_FROM).clip(lower=0) / (1 - technical.RISK_FROM)
    x = sum(pil[p] * technical.WEIGHTS[p] for p in technical.WEIGHTS) / sum(technical.WEIGHTS.values())
    x = (1 - technical.SMOOTH) * x + technical.SMOOTH * x.groupby(d["ticker"]).shift(1).fillna(x)
    q["combined"] = quantiles(x)
    d["rating"] = 1 + 4 * np.interp(x, q["combined"], grid)
    d["label"] = pd.cut(d["rating"], [0] + [c for c, _ in technical.LABELS], labels=[n for _, n in technical.LABELS], right=False)

    t = d.dropna(subset=["f6"])
    t = t[t.groupby("date")["date"].transform("size") >= 100]

    def by_label(z):
        g = z.groupby("label", observed=True)["xf6"]
        beat = z.assign(b=z["xf6"] > 0).groupby(["date", "label"], observed=True)["b"].mean().groupby("label", observed=True).mean()
        return {"beat_6m": {k: round(float(v), 3) for k, v in beat.items()},
                "rel_6m": {k: round(float(v), 4) for k, v in g.mean().items()},
                "median_6m": {k: round(float(v), 4) for k, v in g.median().items()}}

    sp = spread(t, "rating", "f6")
    icm = t.groupby("date").apply(lambda z: z["rating"].corr(z["f6"], method="spearman"), include_groups=False)
    out = {"q": q, "backtest": {
        "period": f"{t['date'].min().year}–{t['date'].max().year}",
        "stock_months": int(len(t)),
        "ic_6m": round(float(icm.mean()), 3),
        "ic_pos": round(float((icm > 0).mean()), 2),
        "spread_6m": round(float(sp.mean()), 4),
        **by_label(t),
        "tiers": {name: {"ic_6m": round(float(ic(t[t["tier"] == name], "rating", "f6")), 3),
                         "spread_6m": round(float(spread(t[t["tier"] == name], "rating", "f6").mean()), 4),
                         **by_label(t[t["tier"] == name])} for name, _, _ in TIERS},
    }}
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(json.dumps(out["backtest"], indent=1))
    print(d["label"].value_counts(normalize=True).round(3).to_dict())
    last = d[d["date"] == d["date"].max()]
    print(last[last["ticker"].isin(["AVGO", "NVDA", "AAPL", "MSFT", "PLTR", "INTC"])][["ticker", "rating", "label"]].to_string(index=False))


if __name__ == "__main__":
    main()
