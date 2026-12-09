"""
KEYN Score experiment harness.

Walk-forward: a test year Y is scored by a model trained only on months whose 12-month outcome was
known before Y began. Variants are compared on the tuning years (DEV, 2015–2021); the hold-out
years (2022–2025) are only scored for the finalists, so the reported results are not tuned on them.

  python -m research.score.lab dev|hold|all <variant> [<variant> ...]
"""
import json
import os
import sys

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor

from jobs.common import log
from research.score.backtest import FACTORS, NOT_IN_MODEL, SECTOR_REL, SI_WEIGHT, ranks
from research.score.fetch import path

DEV = list(range(2015, 2022))
HOLD = list(range(2022, 2026))
CUTS = np.array([0.02, 0.07, 0.17, 0.335, 0.5, 0.665, 0.83, 0.93, 0.98])   # shipped 1–10 scale

PRICE = ["beta", "idio_vol", "max_ret", "skew", "corr_spy", "amihud", "vol_chg", "log_price", "dd_52w"]
MACRO_B = ["b_tlt", "b_uup", "b_uso", "b_gld", "b_hyg", "b_iwm"]
INDUSTRY = ["ind_mom_12_1", "ind_mom_6_1", "ind_rev_1m", "ind_sales_g", "ind_si_pct", "mom_vs_ind", "ey_vs_ind", "roe_vs_ind"]
LOCATION = ["foreign", "cty_mom_12", "cty_mom_1"]
REGIME = ["vix", "vix_chg", "term", "y10_chg", "credit", "credit_chg", "oil_chg", "usd_chg", "ffr", "spy_12", "spy_dd"]
PUSH = ["rate_push", "oil_push", "usd_push"]

_cache = {}


def data():
    if "df" in _cache:
        return _cache["df"], _cache["X"]
    df = pd.read_parquet(path("panel.parquet"))
    df = df[df["sector"].notna()].reset_index(drop=True)
    if os.path.exists(path("extra_panel.parquet")):
        ex = pd.read_parquet(path("extra_panel.parquet"))
        ex = ex[["date", "ticker"] + [c for c in ex.columns if c not in df.columns]]
        df = df.merge(ex, on=["date", "ticker"], how="left")
    X = ranks(df)
    g = df.groupby("date")
    for f in PRICE + MACRO_B + INDUSTRY + LOCATION + PUSH:
        if f in df:
            X[f] = g[f].rank(pct=True).fillna(0.5)
    for f in REGIME:                       # same for every stock on a date: raw value, not a rank
        if f in df:
            X[f] = df[f]
    df["target"] = g["xret"].rank(pct=True)
    df["beat"] = (df["xret"] > 0).astype(float)
    df["sector_code"] = df["sector"].astype("category").cat.codes
    if "sic2" in df:
        X["sic2"] = df["sic2"].fillna(-1)
    _cache["df"], _cache["X"] = df, X
    return df, X


BASE = None


def base_feats(X):
    return [c for c in X.columns if c in FACTORS or c.endswith("_sec")]


def variant(name):
    """name → (features, model kind). Options after '@' (e.g. '@leaf2000,seeds3') only change the model."""
    name = name.split("@")[0]
    df, X = data()
    base = [c for c in base_feats(X) if c not in NOT_IN_MODEL]
    V = {
        "base": (base, "reg"),
        "cls": (base, "cls"),
        "price": (base + PRICE, "reg"),
        "price_cls": (base + PRICE, "cls"),
        "industry": (base + INDUSTRY, "reg"),
        "location": (base + LOCATION, "reg"),
        "macro_beta": (base + MACRO_B + PUSH, "reg"),
        "regime": (base + REGIME, "reg"),
        "regime_beta": (base + MACRO_B + PUSH + REGIME, "reg"),
        "si_in": (base + ["si_pct", "si_dtc", "si_chg"], "reg"),
        "size_vol": (base + ["log_mcap", "dollar_vol", "vol_1y"], "reg"),
        "size_vol_cls": (base + ["log_mcap", "dollar_vol", "vol_1y"], "cls"),
        "all": (base + PRICE + INDUSTRY + LOCATION + MACRO_B + PUSH, "reg"),
        "all_cls": (base + PRICE + INDUSTRY + LOCATION + MACRO_B + PUSH, "cls"),
        "all_regime": (base + PRICE + INDUSTRY + LOCATION + MACRO_B + PUSH + REGIME, "reg"),
    }
    if name in V:
        f, kind = V[name]
        return [c for c in f if c in X.columns], kind
    if name.startswith("set:"):  # set:<kind>:<comma separated feature groups>
        _, kind, groups = name.split(":")
        f = list(base)
        G = {"price": PRICE, "industry": INDUSTRY, "location": LOCATION, "macro": MACRO_B + PUSH, "regime": REGIME,
             "si": ["si_pct", "si_dtc", "si_chg"], "size": ["log_mcap", "dollar_vol"], "vol": ["vol_1y"]}
        for gname in groups.split(","):
            f += G[gname]
        return [c for c in f if c in X.columns], kind
    raise KeyError(name)


def opts(name):
    o = {}
    for t in (name.split("@")[1].split(",") if "@" in name else []):
        k = t.rstrip("0123456789.")
        o[k] = float(t[len(k):])
    return o


def model(kind, seed=0, o=None):
    o = o or {}
    kw = dict(max_iter=int(o.get("iter", 300)), learning_rate=o.get("lr", 0.04), max_leaf_nodes=int(o.get("leaves", 31)),
              min_samples_leaf=int(o.get("leaf", 500)), l2_regularization=o.get("l2", 1.0), random_state=seed)
    return HistGradientBoostingClassifier(**kw) if kind == "cls" else HistGradientBoostingRegressor(**kw)


def run(name, years):
    out_p = path("lab", f"{name.replace(':', '_').replace(',', '+').replace('@', '__')}.parquet")
    have = pd.read_parquet(out_p) if os.path.exists(out_p) else None
    done = set(have["date"].dt.year.unique()) if have is not None else set()
    df, X = data()
    feats, kind = variant(name)
    live = df["xret"].notna()
    parts = [have] if have is not None else []
    for Y in years:
        if Y in done:
            continue
        test = live & (df["date"].dt.year == Y)
        train = live & (df["date"] < pd.Timestamp(Y - 1, 1, 1))
        o = opts(name)
        p = 0
        for seed in range(int(o.get("seeds", 1))):
            m = model(kind, seed, o)
            if kind == "cls":
                m.fit(X.loc[train, feats], df.loc[train, "beat"])
                p = p + m.predict_proba(X.loc[test, feats])[:, 1]
            else:
                m.fit(X.loc[train, feats], df.loc[train, "target"])
                p = p + m.predict(X.loc[test, feats])
        parts.append(pd.DataFrame({"date": df.loc[test, "date"].values, "ticker": df.loc[test, "ticker"].values, "pred": p}))
        log(f"lab {name}: {Y} ({len(feats)} features)")
    res = pd.concat(parts, ignore_index=True)
    res.to_parquet(out_p)
    return res


def score(d, col="pred", si=SI_WEIGHT):
    """Shipped scoring: rank of the model − SI_WEIGHT × short-interest rank, on the bell 1–10 scale."""
    g = d.groupby("date")
    c = g[col].rank(pct=True) - si * g["si_pct"].rank(pct=True).fillna(0.5)
    return 1 + np.searchsorted(CUTS, c.groupby(d["date"]).rank(pct=True), side="left"), c


def evaluate(pred, years, si=SI_WEIGHT, label=""):
    df, _ = data()
    d = pred.merge(df[["date", "ticker", "xret", "si_pct", "mcap", "elig"]], on=["date", "ticker"])
    d = d[d["date"].dt.year.isin(years) & d["xret"].notna() & d["elig"].fillna(True).astype(bool)].copy()
    d["sc"], d["c"] = score(d, si=si)
    ic = d.groupby("date").apply(lambda q: q["c"].corr(q["xret"], method="spearman"), include_groups=False)
    m = d.groupby(["date", "sc"])["xret"].apply(lambda x: (x > 0).mean()).unstack()
    beat = m.mean()
    se = m.std() / np.sqrt(len(m) / 12)          # 12-month outcomes overlap: ~1 independent draw a year
    big = d[d.groupby("date")["mcap"].rank(ascending=False) <= 500]
    icb = big.groupby("date").apply(lambda q: q["c"].corr(q["xret"], method="spearman"), include_groups=False)
    r = {"label": label, "years": f"{min(years)}–{max(years)}", "ic": round(float(ic.mean()), 4),
         "ic_top500": round(float(icb.mean()), 4), "base": round(float((d["xret"] > 0).mean()), 4),
         "beat": {int(k): round(float(v), 4) for k, v in beat.items()},
         "se": {int(k): round(float(v), 4) for k, v in se.items()}}
    r["spread_10_1"] = round(r["beat"].get(10, np.nan) - r["beat"].get(1, np.nan), 4)
    r["spread_top_bottom"] = round(float(np.mean([r["beat"][k] for k in (9, 10)]) - np.mean([r["beat"][k] for k in (1, 2)])), 4)
    return r


def line(r):
    b = r["beat"]
    return (f"{r['label']:28s} {r['years']}  IC {r['ic']:.4f}  top500 {r['ic_top500']:.4f}  "
            + " ".join(f"{k}:{b[k]:.0%}" for k in range(1, 11)) + f"   10−1 {r['spread_10_1']:+.0%}")


if __name__ == "__main__":
    # python -m research.score.lab dev|hold|all <variant> [<variant> ...]
    which, names = sys.argv[1], sys.argv[2:]
    yrs = DEV if which == "dev" else HOLD if which == "hold" else DEV + HOLD
    for name in names:
        pred = run(name, yrs)
        r = evaluate(pred, yrs, si=float(os.environ.get("LAB_SI", SI_WEIGHT)), label=name)
        print(line(r), flush=True)
        with open(path("lab", "results.jsonl"), "a") as f:
            f.write(json.dumps(r) + "\n")
