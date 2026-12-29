"""
The KEYN rating model: inputs, training and scoring, shared by the lab (sf_lab.py) and the nightly
export (export.py).

Trained once, offline, on the survivorship-free history (Sharadar prices with every delisted stock,
SEC filings of dead companies), every size of stock from $10M up:

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.model       -> data/keyn_model.pkl

The nightly job only scores: it builds the same inputs from its own data (Yahoo prices, SEC filings)
and runs the saved model, so it never depends on the licensed data (the model can't reproduce it).
Inputs: the factor ranks of backtest.py (analyst ones held neutral: no history for delisted stocks)
plus Financial Health, Risk, Capital Allocation and their inputs, scored as the screener scores them.
"""
import gzip
import json
import os
import pickle
from datetime import date

import numpy as np
import pandas as pd

from research.score.backtest import FACTORS, NOT_IN_MODEL, SECTOR_REL, ranks
from research.score.fetch import path
from research.score.quant_lab import MOM, gbm
from research.score.v2_lab import VERDICT, attach, company_years, verdict_scores

MODEL = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_model.pkl")
MIN_CAP, MIN_PRICE = 10e6, 0.5          # training universe: below this a stock can't sensibly be bought
ANALYST = ["an_net", "an_pt_net", "an_upside", "an_cov"]
V1 = list(dict.fromkeys([c for c in FACTORS if c not in NOT_IN_MODEL and c not in ANALYST]
                        + [c + "_sec" for c in SECTOR_REL] + ["vol_1y"] + [c + "_sec" for c in MOM]))
V2 = V1 + list(VERDICT) + ["health_score_sec", "mgmt_score_sec", "roic_sec", "fcf_yield_sec"]
HORIZONS = (("1", "fwd1"), ("12", "fwd"))


def sign(c):
    b = c[:-4] if c.endswith("_sec") else c
    return FACTORS.get(b, VERDICT.get(b, 0))


def verdict_inputs(df, cy):
    """Per stock-month: Health, Risk, Capital Allocation and their inputs (point in time)."""
    m = attach(df, cy)
    v = verdict_scores(m)
    f = pd.DataFrame(index=df.index)
    f[["health_score", "risk_score", "mgmt_score"]] = v
    mc = df["mcap"].where(df["mcap"] > 0) * pd.to_numeric(m["fx"], errors="coerce")   # in the currency of the yearly figures
    f["profit_years"] = m["profit_years"]
    f["fcf_yield"] = m["fcf"] / mc
    f["fcf_margin"] = m["fcf"] / m["revenue"].where(m["revenue"] > 0)
    f["net_cash_pct"] = (m["cash"] - m["debt"]) / mc
    f["cash_runway"] = m["cash_runway"].where(m["fcf"] < 0, 50.0)           # not burning cash: no limit
    f["int_cover"] = m["int_cover"].where(m["debt"].isna() | (m["debt"] > 0), 100.0)   # no debt: best
    f["debt_ebitda"] = m["debt_ebitda"]
    f["current_ratio"] = m["current_ratio"]
    f["roic"] = m["roic"].astype(float).fillna(m["roe_a"].astype(float))
    f["roic_chg"] = m["roic"] - m["roic_3y_ago"]
    f["rev_3y"] = m["rev_3y"]
    f["shares_3y"] = m["shares_3y"]
    f["fcf_conv"] = m["fcf_conv"]
    f["predict"] = m["predictability"].map({"Steady": 2, "Mixed": 1, "Volatile": 0})
    f["recession"] = m["recession"]
    f["div"] = m["div_status"].map({"Grower": 3, "Established": 2, "Starter": 1, "Cut": -1, "None": 0})
    f = f.astype(float)
    lab = pd.DataFrame({"health": v["health_score"], "risk": v["risk_score"],
                        "losing": m["net_income"] < 0, "shrinking": m["rev_growth"].astype(float) < 0})
    return f, lab


def matrix(df, f):
    """Model inputs for a monthly panel: every value as a percentile within its month (and sector)."""
    X = ranks(df)
    for c in ANALYST:
        X[c] = 0.5
    gs = df.groupby(["date", "sector"])
    cols = {c + "_sec": gs[c].rank(pct=True).fillna(0.5) for c in MOM}
    for c in VERDICT:
        cols[c] = f[c].groupby(df["date"]).rank(pct=True).fillna(0.5)
        cols[c + "_sec"] = f[c].groupby([df["date"], df["sector"]]).rank(pct=True).fillna(0.5)
    return pd.concat([X, pd.DataFrame(cols, index=df.index)], axis=1)


def against(vals, refvals):
    """Percentile of each value within a reference set (missing → neutral 0.5); ties share the
    average rank, as pandas' rank(pct=True) gives them in training."""
    rv = np.sort(refvals.dropna().values)
    if not len(rv):
        return pd.Series(0.5, index=vals.index)
    lo = np.searchsorted(rv, vals.values, side="left")
    hi = np.searchsorted(rv, vals.values, side="right")
    out = pd.Series((lo + hi + 1) / 2 / len(rv), index=vals.index).clip(upper=1.0)
    return out.where(vals.notna(), 0.5)


def live_matrix(df, f, ref):
    """Model inputs for the live cross-section: each stock against the reference stocks (`ref`),
    the way the training months were ranked (rows may sit on slightly different dates)."""
    X = pd.DataFrame(index=df.index)
    for c in FACTORS:
        X[c] = against(df[c], df.loc[ref, c]) if c in df else 0.5
    for c in ANALYST:
        X[c] = 0.5
    for c in VERDICT:
        X[c] = against(f[c], f.loc[ref, c])
    sec = {c + "_sec": pd.Series(0.5, index=df.index) for c in SECTOR_REL + MOM + list(VERDICT)}
    for s, idx in df.groupby("sector").groups.items():
        r = ref & (df["sector"] == s)
        for c in SECTOR_REL + MOM:
            sec[c + "_sec"][idx] = against(df.loc[idx, c], df.loc[r, c])
        for c in VERDICT:
            sec[c + "_sec"][idx] = against(f.loc[idx, c], f.loc[r, c])
    return pd.concat([X, pd.DataFrame(sec, index=df.index)], axis=1).fillna(0.5)


def universe(df):
    return df["sector"].notna() & (df["mcap"] >= MIN_CAP) & (df["price"] >= MIN_PRICE)


def train():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[universe(df)].reset_index(drop=True)
    f, _ = verdict_inputs(df, company_years())
    X = matrix(df, f)
    models = {}
    for h, col in HORIZONS:
        y = df.groupby("date")[col].rank(pct=True)
        known = y.notna()
        models[h] = gbm([sign(c) for c in V2]).fit(X.loc[known, V2], y[known])
        print(f"horizon {h}m: trained on {known.sum():,} stock-months", flush=True)
    import sklearn
    meta = {"feats": V2, "models": models, "sklearn": sklearn.__version__, "trained": str(date.today()),
            "data_end": str(df["date"].max().date()), "stock_months": int(len(df))}
    with open(MODEL, "wb") as fh:
        pickle.dump(meta, fh)
    print(f"saved {os.path.relpath(MODEL)} ({os.path.getsize(MODEL) // 1024} KB)")


def load_model():
    with open(MODEL, "rb") as fh:
        return pickle.load(fh)


# ── live verdict inputs: annual history saved with each company's SEC facts (fetch.py) ──
def annual_from_facts(ciks):
    from research.score.build import fx_rate
    rows = []
    for cik in ciks:
        p = path("facts", f"{int(cik)}.json.gz")
        if not os.path.exists(p):
            continue
        with gzip.open(p, "rt") as fh:
            for r in json.load(fh).get("_annual") or []:
                fx = fx_rate(r["ccy"], date.fromisoformat(r["filed"] or r["period_end"])) if r.get("ccy") else 1
                rows.append({**r, "cik": int(cik), "fx": fx or float("nan")})
    an = pd.DataFrame(rows)
    if an.empty:
        return an
    an["period_end"] = pd.to_datetime(an["period_end"])
    an["filed"] = pd.to_datetime(an["filed"])
    an["bank"] = an["bank"].astype(bool)
    return an


if __name__ == "__main__":
    train()
