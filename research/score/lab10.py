"""
Can KEYN 10s beat the S&P 500? Walk-forward test (2016 →) of new inputs and a large-cap model on the
survivorship-free panel.

  SCORE_DATA=/var/tmp/keyn_sf KEEP_SMALL=1 FIRST=2012-12-31 python -m research.score.build
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.lab10        -> data/keyn_lab10.json

Result (Dec 2026): the new inputs add nothing (IC 0.206 either way) and the $2B+ model is no better,
so the shipped model keeps model.V2. What beats the S&P 500 is construction: the top-rated fifth of
$10B+ stocks weighted by size, +3.4%/yr after costs 2016–2026, ahead in 8 of 11 years (all $10B+
stocks weighted by size: −0.3%/yr), see index_backtest.py.

Versions:
  v2      the shipped model's inputs (model.V2)
  v3      + earnings reaction, residual momentum, sales acceleration, industry momentum
  v3_big  v3 trained on $2B+ stocks only (scored on them only)
"""
import json
import os
import sys
import time

import numpy as np
import pandas as pd

from research.score.export import to_score
from research.score.fetch import path
from research.score.model import HORIZONS, V2, matrix, sign, universe, verdict_inputs
from research.score.portfolio import monthly, spy_monthly, summary
from research.score.quant_lab import gbm
from research.score.v2_lab import company_years

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_lab10.json")
FIRST_TEST = 2016
NEW = {"ear": 1, "res_mom": 1, "sales_accel": 1, "ind_mom": 1}
V3 = V2 + list(NEW) + ["res_mom_sec", "ear_sec"]
BIG = 2e9


def feats(df, f):
    X = matrix(df, f)
    g, gs = df.groupby("date"), df.groupby(["date", "sector"])
    for c in NEW:
        X[c] = g[c].rank(pct=True).fillna(0.5)
    for c in ("res_mom", "ear"):
        X[c + "_sec"] = gs[c].rank(pct=True).fillna(0.5)
    return X


def sgn(c):
    b = c[:-4] if c.endswith("_sec") else c
    return NEW.get(b) if b in NEW else sign(c)


def walk(df, X, name, cols, sel=None):
    out = pd.Series(np.nan, index=df.index)
    preds = {}
    for h, col in HORIZONS:
        y = df.groupby("date")[col].rank(pct=True) if sel is None else df[sel].groupby("date")[col].rank(pct=True)
        y = y.reindex(df.index)
        p = pd.Series(np.nan, index=df.index)
        for Y in range(FIRST_TEST, df["date"].dt.year.max() + 1):
            t0 = time.time()
            test = df["date"].dt.year == Y
            known = y.notna() & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=int(h)))
            if sel is not None:
                test &= sel
            m = gbm([sgn(c) for c in cols]).fit(X.loc[known, cols], y[known])
            p[test] = m.predict(X.loc[test, cols])
            print(f"{name} h{h} {Y}: train {known.sum():,} ({time.time() - t0:.0f}s)", flush=True)
        preds[h] = p
    r = lambda s: s.groupby(df["date"]).rank(pct=True)
    out[:] = (r(preds["1"]) + r(preds["12"])) / 2
    return out


def port(o, sel, w=None, cost=0.003):
    d = o[sel].dropna(subset=["r1"])
    if w is None:
        r = monthly(d.assign(g="x"), "g", cost=cost)
    else:
        r = d.assign(wt=w[d.index]).groupby("date").apply(
            lambda z: np.average(z["r1"], weights=z["wt"]), include_groups=False).rename("x").to_frame()
        r["S&P 500"] = spy_monthly(d["date"]).reindex(r.index)
    s = summary(r).loc["x"]
    y = (1 + r["x"]).groupby(r.index.year).prod() - (1 + r["S&P 500"]).groupby(r.index.year).prod()
    return {"n": float(d.groupby("date").size().median()), "cagr": float(s.cagr), "vs_spy_yr": float(s.vs_spy_yr),
            "max_dd": float(s.max_dd), "years_ahead": float(s.years_ahead), "sharpe": s.sharpe,
            "by_year": {int(k): round(float(v), 3) for k, v in y.items()}}


def judge(o, col):
    o = o[o[col].notna()].copy()
    o["sc"] = to_score(o.groupby("date")[col].rank(pct=True))
    big, inv = o["mcap"] >= 10e9, (o["mcap"] >= 300e6) & (o["price"] >= 3)
    rb = o[big].groupby("date")[col].rank(pct=True).reindex(o.index)
    ic = lambda d: float(d.dropna(subset=["fwd"]).groupby("date").apply(
        lambda z: z[col].corr(z["fwd"], method="spearman"), include_groups=False).mean())
    res = {"ic_all": ic(o), "ic_big": ic(o[big]), "ic_inv": ic(o[inv])}
    res["10s_all"] = port(o, o["sc"] >= 10)
    res["10s_inv"] = port(o, (o["sc"] >= 10) & inv)
    res["big_top10pct"] = port(o, big & (rb > 0.9))
    res["big_top10pct_capw"] = port(o, big & (rb > 0.9), w=o["mcap"])
    res["big_top20pct_capw"] = port(o, big & (rb > 0.8), w=o["mcap"])
    res["big_bottom20pct"] = port(o, big & (rb <= 0.2))
    return res


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[universe(df)].reset_index(drop=True)
    df["r1"] = df["fwd1"]
    f, _ = verdict_inputs(df, company_years())
    X = feats(df, f)
    cache = path("lab10.parquet")
    o = pd.read_parquet(cache) if os.path.exists(cache) and "--judge" in sys.argv else \
        df[["date", "ticker", "mcap", "price", "r1", "fwd", "spy_fwd"]].copy()
    if "--judge" not in sys.argv:
        o["v2"] = walk(df, X, "v2", V2)
        o.to_parquet(cache)
        o["v3"] = walk(df, X, "v3", V3)
        o.to_parquet(cache)
        o["v3_big"] = walk(df, X, "v3_big", V3, sel=df["mcap"] >= BIG)
        o.to_parquet(cache)
    out = {"benchmarks": {
        "ew_inv": port(o, (o["mcap"] >= 300e6) & (o["price"] >= 3)),
        "ew_big": port(o, o["mcap"] >= 10e9),
        "capw_big": port(o, o["mcap"] >= 10e9, w=o["mcap"])}}
    for c in ("v2", "v3", "v3_big"):
        if c in o:
            out[c] = judge(o[o["date"].dt.year >= FIRST_TEST], c)
    for k, v in out.items():
        print(f"\n== {k}")
        for g, x in v.items():
            print(f"  {g:20s} " + (f"{x:+.4f}" if isinstance(x, float) else
                  f"n {x['n']:4.0f} cagr {x['cagr']:+.1%} vs SPY {x['vs_spy_yr']:+.1%} dd {x['max_dd']:+.0%} "
                  f"ahead {x['years_ahead']:.0%} sharpe {x['sharpe']}"))
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
