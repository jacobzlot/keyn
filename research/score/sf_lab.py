"""
All-caps KEYN rating lab on survivorship-free data: Sharadar prices including every delisted stock
(with a delisting penalty for bankruptcies and forced delistings), SEC filings of dead companies,
and insider filings for every company. Tests whether one rating can hold up from mega caps to
nano caps, walk-forward like quant_lab.py and v2_lab.py.

  SCORE_DATA=/var/tmp/keyn_sf KEEP_SMALL=1 FIRST=2012-12-31 python -m research.score.build
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.sf_lab      -> data/keyn_sf_lab.json

Versions compared:
  now      today's model: trained on the $300M+/$3+ universe only, every stock scored against it
  v1_all   same inputs, trained on every size
  v2_all   + Financial Health, Risk, Capital Allocation and their inputs (v2_lab.py), every size
  v2_tier  v2_all, with scores handed out within each size tier (same share of 10s in each)
Analyst inputs are left out: Yahoo has no history for delisted stocks, so they would leak survival.
"""
import json
import os
import sys
import time

import numpy as np
import pandas as pd

from research.score.backtest import FACTORS, NOT_IN_MODEL, SECTOR_REL, ranks
from research.score.export import to_score
from research.score.fetch import path
from research.score.portfolio import monthly, summary
from research.score.quant_lab import MOM, gbm
from research.score.v2_lab import VERDICT, attach, company_years, verdict_scores

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_sf_lab.json")
FIRST_TEST = 2016
HOLDOUT = 2022
MIN_CAP, MIN_PRICE = 10e6, 0.5          # below this a stock can't sensibly be bought
TIERS = [("Mega", 200e9), ("Large", 10e9), ("Mid", 2e9), ("Small", 300e6), ("Micro", 50e6), ("Nano", 0)]
ANALYST = ["an_net", "an_pt_net", "an_upside", "an_cov"]
COST = {"Mega": 0.001, "Large": 0.001, "Mid": 0.002, "Small": 0.003, "Micro": 0.006, "Nano": 0.01}


def tier(mcap):
    out = pd.Series("Nano", index=mcap.index)
    for name, lo in reversed(TIERS):
        out[mcap >= lo] = name
    return out


def build():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[df["sector"].notna() & (df["mcap"] >= MIN_CAP) & (df["price"] >= MIN_PRICE)].reset_index(drop=True)
    df["r1"] = df["fwd1"]
    df["tier"] = tier(df["mcap"])
    df["elig"] = df["elig"].fillna(False).astype(bool)
    t0 = time.time()
    m = attach(df, company_years())
    v = verdict_scores(m)
    print(f"verdicts on {v['health_score'].notna().mean():.0%} of {len(df):,} stock-months ({time.time() - t0:.0f}s)", flush=True)
    f = pd.DataFrame(index=df.index)
    f[["health_score", "risk_score", "mgmt_score"]] = v
    mc = df["mcap"].where(df["mcap"] > 0)
    f["profit_years"] = m["profit_years"]
    f["fcf_yield"] = m["fcf"] / mc
    f["fcf_margin"] = m["fcf"] / m["revenue"].where(m["revenue"] > 0)
    f["net_cash_pct"] = (m["cash"] - m["debt"].fillna(0)) / mc
    f["cash_runway"] = m["cash_runway"].where(m["fcf"] < 0, 50.0)
    f["int_cover"] = m["int_cover"].where(m["debt"].fillna(0) > 0, 100.0)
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
                        "profitable": (df["roe"] > 0) | (m["net_income"] > 0),
                        "losing": m["net_income"] < 0, "shrinking": m["rev_growth"].astype(float) < 0})
    return df, f, lab


def walk(df, f):
    X = ranks(df)
    for c in ANALYST:
        X[c] = 0.5
    gs = df.groupby(["date", "sector"])
    for c in MOM:
        X[c + "_sec"] = gs[c].rank(pct=True).fillna(0.5)
    for c in VERDICT:
        X[c] = f[c].groupby(df["date"]).rank(pct=True).fillna(0.5)
        X[c + "_sec"] = f[c].groupby([df["date"], df["sector"]]).rank(pct=True).fillna(0.5)
    base = [c for c in FACTORS if c not in NOT_IN_MODEL and c not in ANALYST] + [c + "_sec" for c in SECTOR_REL]
    v1 = list(dict.fromkeys(base + ["vol_1y"] + [c + "_sec" for c in MOM]))
    v2 = v1 + list(VERDICT) + ["health_score_sec", "mgmt_score_sec", "roic_sec", "fcf_yield_sec"]
    sign = lambda c: FACTORS.get(c[:-4] if c.endswith("_sec") else c, VERDICT.get(c[:-4] if c.endswith("_sec") else c, 0))
    targets = {h: df.groupby("date")[col].rank(pct=True) for h, col in (("1", "fwd1"), ("12", "fwd"))}
    out = df[["date", "ticker", "sector", "mcap", "tier", "elig", "r1", "fwd", "spy_fwd"]].copy()
    years = range(FIRST_TEST, df["date"].dt.year.max() + 1)
    for name, feats, train_on in (("now", v1, df["elig"]), ("v1_all", v1, None), ("v2_all", v2, None)):
        cst = [sign(c) for c in feats]
        for h in ("1", "12"):
            col = f"p_{name}_{h}"
            out[col] = np.nan
            for Y in years:
                t0 = time.time()
                test = df["date"].dt.year == Y
                known = targets[h].notna() & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=int(h)))
                if train_on is not None:
                    known &= train_on
                g = gbm(cst).fit(X.loc[known, feats], targets[h][known])
                out.loc[test, col] = g.predict(X.loc[test, feats])
                print(f"{col} {Y}: train {known.sum():,} ({time.time() - t0:.0f}s)", flush=True)
        r = lambda c: out.groupby("date")[c].rank(pct=True)
        out[f"p_{name}"] = (r(f"p_{name}_1") + r(f"p_{name}_12")) / 2
        out.to_parquet(path("sf_lab.parquet"))
    return out


def scores(o, name):
    """Percentile → 1–10, the way each version hands out scores."""
    if name == "now":   # live: every stock placed against the training universe's spread of predictions
        pct = pd.Series(np.nan, index=o.index)
        for _, d in o.groupby("date"):
            ref = np.sort(d.loc[d["elig"], "p_now"].dropna().values)
            if len(ref):
                pct[d.index] = np.searchsorted(ref, d["p_now"].values, side="right") / len(ref)
        return pd.Series(to_score(pct.clip(0, 1)), index=o.index)
    if name == "v2_tier":
        return pd.Series(to_score(o.groupby(["date", "tier"])["p_v2_all"].rank(pct=True)), index=o.index)
    return pd.Series(to_score(o.groupby("date")[f"p_{name}"].rank(pct=True)), index=o.index)


def judge(o, sc, col, lab):
    o = o.assign(sc=sc.values)
    xr = (o["fwd"] - o["spy_fwd"]).clip(-1, 3)
    res = {}
    for period, sel in (("all", o["date"].dt.year >= FIRST_TEST), ("2022+", o["date"].dt.year >= HOLDOUT)):
        d = o[sel & o[col].notna()]
        res[period] = {}
        for tname in ["All"] + [t for t, _ in TIERS]:
            dt = d if tname == "All" else d[d["tier"] == tname]
            if dt.empty:
                continue
            ic = dt.dropna(subset=["fwd"]).groupby("date").apply(
                lambda z: z[col].corr(z["fwd"], method="spearman") if len(z) > 20 else np.nan, include_groups=False)
            x = {"stocks_month": round(len(dt) / dt["date"].nunique()), "ic": round(float(ic.mean()), 4)}
            for s, nm in ((10, "10s"), (9, "9+"), (2, "1-2")):
                k = dt[dt["sc"] >= s] if s > 2 else dt[dt["sc"] <= 2]
                kx = xr.reindex(k.index).dropna()
                cost = COST.get(tname, 0.003)
                ret = monthly(k.assign(g="x"), "g", cost=cost)
                sm = summary(ret).loc["x"] if len(ret) > 12 else None
                x[nm] = {"n_month": round(len(k) / max(1, dt["date"].nunique()), 1),
                         "xret12": round(float(kx.mean()), 4) if len(kx) else None,
                         "beat": round(float((kx > 0).mean()), 3) if len(kx) else None,
                         "crash": round(float((o["fwd"].reindex(kx.index) < -0.5).mean()), 4) if len(kx) else None,
                         "vs_spy_yr": None if sm is None else float(sm["vs_spy_yr"]),
                         "max_dd": None if sm is None else float(sm["max_dd"])}
            t = dt[dt["sc"] >= 10]
            lt = lab.reindex(t.index)
            x["10s_mix"] = {"unprofitable": round(float(lt["losing"].mean()), 3),
                            "health_weak": round(float((lt["health"] < 40).mean()), 3),
                            "risk_very_high": round(float((lt["risk"] >= 60).mean()), 3),
                            "losing_shrinking_risky": round(float((lt["losing"] & lt["shrinking"] & (lt["risk"] >= 60)).mean()), 3)}
            res[period][tname] = x
        tens = d[d["sc"] >= 10]
        res[period]["10s_by_tier"] = {k: round(float(v), 3) for k, v in tens["tier"].value_counts(normalize=True).items()}
    return res


def main():
    df, f, lab = build()
    if "--judge" in sys.argv and os.path.exists(path("sf_lab.parquet")):
        o = pd.read_parquet(path("sf_lab.parquet"))
    else:
        o = walk(df, f)
    lab.index = o.index
    out = {}
    for name, col in (("now", "p_now"), ("v1_all", "p_v1_all"), ("v2_all", "p_v2_all"), ("v2_tier", "p_v2_all")):
        out[name] = judge(o, scores(o, name), col, lab)
        a = out[name]["all"]
        print(f"\n== {name}  10s by tier: {a['10s_by_tier']}")
        for t, x in a.items():
            if t == "10s_by_tier":
                continue
            h = out[name]["2022+"].get(t, {})
            print(f"  {t:6s} n/mo {x['stocks_month']:5d}  IC {x['ic']:+.3f} (2022+ {h.get('ic', np.nan):+.3f})  "
                  f"10s {x['10s']['n_month']:5.1f}/mo {x['10s']['vs_spy_yr'] or 0:+.1%}/yr (2022+ {(h.get('10s') or {}).get('vs_spy_yr') or 0:+.1%}) "
                  f"crash {x['10s']['crash'] or 0:.1%}  9+ {x['9+']['vs_spy_yr'] or 0:+.1%}/yr  1-2 {x['1-2']['vs_spy_yr'] or 0:+.1%}/yr  "
                  f"10s losing {x['10s_mix']['unprofitable']:.0%} risky {x['10s_mix']['risk_very_high']:.0%}", flush=True)
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
