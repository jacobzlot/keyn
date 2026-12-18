"""
Failure risk: the chance a company is delisted for bankruptcy, liquidation or failing exchange rules
within 12 months. Learned from every US stock delisted since 2010 (Sharadar records why each one
left; SPACs that wind down return their trust cash and are left out).

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.distress          walk-forward test → data/keyn_distress_lab.json
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.distress --train  → data/keyn_distress.pkl

Like the rating, the nightly job only runs the saved model on its own data (it can't reproduce the
licensed data).
"""
import json
import os
import pickle
import sys
import time
from datetime import date

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score

from research.score.fetch import load, path
from research.score.model import MIN_CAP, MIN_PRICE, verdict_inputs
from research.score.v2_lab import company_years

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "data")
MODEL = os.path.join(ROOT, "keyn_distress.pkl")
LAB = os.path.join(ROOT, "keyn_distress_lab.json")
FAILED = {"bankrupt", "forced", "voluntary"}
FIRST_TEST = 2016
# what the stock page shows: the model's chance → a level (and how often stocks at that level failed,
# from the walk-forward test, saved in keyn_distress_lab.json)
LEVELS = [(0.10, "Very high"), (0.02, "High"), (0.005, "Elevated"), (0.0, "Low")]


def level(p):
    return None if p is None or p != p else next(name for cut, name in LEVELS if p >= cut)
# raw values (trees don't need ranks; raw levels carry the meaning: a $0.60 stock, 3 months of cash)
PANEL = ["log_mcap", "log_price", "mom_12_1", "mom_3", "rev_1m", "vol_1y", "idio_vol", "dd_52w", "max_ret", "skew",
         "amihud", "dollar_vol", "beta", "sales_g", "ni_g", "gross_m", "op_m", "roe", "accruals", "asset_g", "share_g",
         "lev", "ey", "sy", "bm", "cfy", "gp_assets", "days_since_q", "ins_net", "ins_buyers"]
VERD = ["health_score", "risk_score", "mgmt_score", "profit_years", "fcf_yield", "fcf_margin", "net_cash_pct",
        "cash_runway", "int_cover", "debt_ebitda", "current_ratio", "roic", "rev_3y", "shares_3y"]
FEATS = PANEL + VERD
# more volatility, more debt, less cash, lower price, deeper drawdown → more failure risk
MONO = {"log_mcap": -1, "log_price": -1, "dd_52w": -1, "cash_runway": -1, "health_score": -1, "net_cash_pct": -1,
        "profit_years": -1}


def labels(df):
    """1 if the stock was delisted for failure within 12 months of the row's date."""
    t = pd.DataFrame(load(path("tickers.json.gz"))).drop_duplicates("ticker").set_index("ticker")
    spac = t["sic"] == 6770
    last = pd.to_datetime(t["last"])
    failed = t["why"].isin(FAILED) & ~spac
    end = df["ticker"].map(last)
    y = df["ticker"].map(failed).fillna(False).astype(bool) & (end <= df["date"] + pd.DateOffset(months=12))
    # outcome known only once the 12 months are over (keeping early failures but not early survivors
    # would overstate the risk)
    known = df["date"] + pd.DateOffset(months=12) <= last.max()
    return y.astype(int), known, df["ticker"].map(spac).fillna(False).astype(bool)


def inputs(df, f):
    X = pd.concat([df[[c for c in PANEL if c in df]], f[VERD]], axis=1)
    return X.reindex(columns=FEATS).astype(float)


def clf():
    return HistGradientBoostingClassifier(max_iter=300, learning_rate=0.04, max_leaf_nodes=31, min_samples_leaf=300,
                                          l2_regularization=1.0, random_state=0,
                                          monotonic_cst=[MONO.get(c, 0) for c in FEATS])


def load_panel():
    df = pd.read_parquet(path(os.environ.get("PANEL", "panel.parquet")))
    df = df[df["sector"].notna() & (df["mcap"] >= MIN_CAP) & (df["price"] >= MIN_PRICE)].reset_index(drop=True)
    f, _ = verdict_inputs(df, company_years())
    y, known, spac = labels(df)
    keep = ~spac
    return df[keep].reset_index(drop=True), inputs(df, f)[keep].reset_index(drop=True), y[keep].reset_index(drop=True), \
        known[keep].reset_index(drop=True), f[keep].reset_index(drop=True)


def lab():
    df, X, y, known, f = load_panel()
    p = pd.Series(np.nan, index=df.index)
    for Y in range(FIRST_TEST, df["date"].dt.year.max() + 1):
        t0 = time.time()
        test = df["date"].dt.year == Y
        tr = known & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=12))
        m = clf().fit(X[tr], y[tr])
        p[test] = m.predict_proba(X[test])[:, 1]
        print(f"{Y}: train {tr.sum():,} ({y[tr].mean():.2%} failed) {time.time() - t0:.0f}s", flush=True)
    ev = known & p.notna()
    d = pd.DataFrame({"p": p[ev], "y": y[ev], "health": f.loc[ev, "health_score"], "date": df.loc[ev, "date"],
                      "mcap": df.loc[ev, "mcap"], "fwd": df.loc[ev, "fwd"]})
    out = {"rows": int(len(d)), "base_rate": float(d["y"].mean()),
           "auc": float(roc_auc_score(d["y"], d["p"])),
           "auc_health_only": float(roc_auc_score(d["y"], -d["health"].fillna(d["health"].median())))}
    for nm, sel in (("$300M+", d["mcap"] >= 300e6), ("$2B+", d["mcap"] >= 2e9)):
        if d.loc[sel, "y"].nunique() > 1:
            out[f"auc_{nm}"] = float(roc_auc_score(d.loc[sel, "y"], d.loc[sel, "p"]))
    # calibration: predicted vs actual by bucket
    bins = [0, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 1.0]
    d["b"] = pd.cut(d["p"], bins, include_lowest=True)
    cal = d.groupby("b", observed=True).agg(n=("y", "size"), predicted=("p", "mean"), actual=("y", "mean"),
                                            fwd_median=("fwd", "median"))
    out["calibration"] = [{"bucket": str(k), **{c: float(v) for c, v in r.items()}} for k, r in cal.iterrows()]
    d["level"] = d["p"].map(level)
    lv = d.groupby("level").agg(share=("y", "size"), failed=("y", "mean"), fwd_median=("fwd", "median"))
    lv["share"] /= len(d)
    out["levels"] = {k: {c: round(float(v), 4) for c, v in r.items()} for k, r in lv.iterrows()}
    print(lv.round(4).to_string())
    top = d[d.groupby("date")["p"].rank(pct=True) > 0.95]
    out["top5pct_failed"] = float(top["y"].mean())
    out["top5pct_share_of_failures"] = float(top["y"].sum() / d["y"].sum())
    print(json.dumps({k: v for k, v in out.items() if k != "calibration"}, indent=1))
    print(cal.to_string())
    with open(LAB, "w") as fh:
        json.dump(out, fh, indent=1)


def train():
    df, X, y, known, _ = load_panel()
    m = clf().fit(X[known], y[known])
    import sklearn
    with open(MODEL, "wb") as fh:
        pickle.dump({"feats": FEATS, "model": m, "sklearn": sklearn.__version__, "trained": str(date.today()),
                     "data_end": str(df["date"].max().date()), "rows": int(known.sum()),
                     "base_rate": float(y[known].mean())}, fh)
    print(f"saved {os.path.relpath(MODEL)} ({os.path.getsize(MODEL) // 1024} KB), {known.sum():,} rows")


if __name__ == "__main__":
    train() if "--train" in sys.argv else lab()
