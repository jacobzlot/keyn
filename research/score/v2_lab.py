"""
KEYN rating v2 lab: does adding the site's verdicts (Financial Health, Risk, Capital Allocation and
their inputs) and the market backdrop improve the rating? Walk-forward, like quant_lab.py.

  python -m research.verdicts.extract     (once: SEC bulk XBRL -> $BT_DATA/annual.parquet)
  python -m research.score.v2_lab         -> $SCORE_DATA/v2_lab.parquet + data/keyn_v2_lab.json

Verdict inputs come from annual filings, used from their filing date (point in time), so a month
only sees what was public then. Health, Risk and Capital Allocation are scored exactly as the
screener scores them (screener_data.py). Each test year is scored by models trained only on months
whose outcome was known before it; 2022 onward is the holdout for choosing between versions.
"""
import json
import math
import os
import sys
import time

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

import screener_data as sd
from research.score.backtest import FACTORS, NOT_IN_MODEL, SECTOR_REL, ranks
from research.score.fetch import load, path
from research.score.portfolio import monthly, next_month, summary
from research.score.quant_lab import MOM, gbm

BT = os.environ.get("BT_DATA", "/var/tmp/keyn_bt")
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_v2_lab.json")
FIRST_TEST = 2015
HOLDOUT = 2022
PRED = {"Steady": 2, "Mixed": 1, "Volatile": 0}
DIV = {"Grower": 3, "Established": 2, "Starter": 1, "Cut": -1, "None": 0}
# verdict features and the direction a better value should push the rating (0 = learn it)
VERDICT = {
    "health_score": 1, "risk_score": -1, "mgmt_score": 1, "profit_years": 1, "fcf_yield": 1,
    "fcf_margin": 1, "net_cash_pct": 0, "cash_runway": 1, "int_cover": 1, "debt_ebitda": -1,
    "current_ratio": 0, "roic": 1, "roic_chg": 1, "rev_3y": 1, "shares_3y": -1, "fcf_conv": 1,
    "predict": 1, "recession": 1, "div": 0,
}
MARKET = ["spy_mom6", "spy_sma200", "vix", "curve"]


# ── Verdict inputs per company-year, point in time ───────────────────────────
def company_years(an=None):
    """`an`: annual rows like $BT_DATA/annual.parquet (research.verdicts.extract); default: that file."""
    import research.verdicts.backtest as vb
    from jobs.sic import sector_for
    from phase_score import FINANCIAL_RE
    vb.FIRST_FY, vb.LAST_FY, vb.MIN_REV = 2008, 2100, 0       # every year, every size: features, not outcomes
    if an is None:
        an = pd.read_parquet(os.path.join(BT, "annual.parquet"))
    an = an.sort_values(["cik", "period_end", "filed"]).drop_duplicates(["cik", "period_end"], keep="last")
    an["period_end"] = an["period_end"].dt.date
    an["filed"] = an["filed"].dt.date
    an = an.astype(object).where(an.notna(), None)
    sic = load(path("sic.json.gz"))
    recs = []
    for cik, g in an.groupby("cik"):
        rows = g.to_dict("records")
        code, ind = (sic.get(str(cik)) or ["", ""])
        fin = bool(rows[-1].get("bank")) or (sector_for(int(code)) == "Financial" if code else False) and bool(FINANCIAL_RE.search(ind or ""))
        try:
            recs += vb.company(rows, fin, None)
        except Exception:
            continue
    keep = ["cik", "fy", "avail", "fin", "fx", "revenue", "debt", "cash", "net_income", "ebitda", "fcf", "net_debt",
            "current_ratio", "int_cover", "cash_runway", "debt_ebitda", "profit_years", "rev_growth", "rev_3y",
            "shares_3y", "fcf_conv", "roic", "roe", "roic_3y_ago", "predictability", "recession", "div_status"]
    df = pd.DataFrame(recs)[keep].rename(columns={"roe": "roe_a"})   # the panel has its own (TTM) roe
    df["avail"] = pd.to_datetime(df["avail"]).astype("datetime64[ns]")
    return df


def attach(panel, cy):
    """Each month gets the latest company-year already filed (and no older than 18 months)."""
    p = panel.reset_index().rename(columns={"index": "_i"}).dropna(subset=["cik"]).copy()
    p["cik"] = p["cik"].astype("int64")
    p["date"] = p["date"].astype("datetime64[ns]")
    cy = cy.astype({"cik": "int64"}).sort_values("avail")
    m = pd.merge_asof(p.sort_values("date"), cy.rename(columns={"avail": "date"}), on="date", by="cik",
                      direction="backward", tolerance=pd.Timedelta(days=550))
    return m.set_index("_i").reindex(panel.index)


def verdict_scores(m):
    """Health, Risk and Capital Allocation, monthly, as the screener scores them."""
    nan = lambda v: v is None or (isinstance(v, float) and math.isnan(v))
    cols = ["fin", "debt", "cash", "net_income", "ebitda", "fcf", "net_debt", "current_ratio", "int_cover",
            "cash_runway", "debt_ebitda", "profit_years", "shares_3y", "fcf_conv", "roic", "roe_a", "roic_3y_ago",
            "predictability", "vol_1y", "si_pct", "ins_net_90", "mcap"]
    H, R, M = [], [], []
    for row in m[cols].itertuples(index=False):
        r = {k: (None if nan(v) else v) for k, v in zip(cols, row)}
        if r["fin"] is None:
            H.append(np.nan), R.append(np.nan), M.append(np.nan)
            continue
        r.update(roe=r["roe_a"], market_cap=r["mcap"], short_pct=r["si_pct"], top_customer=None,
                 ins_net=r["ins_net_90"] * r["mcap"] if r["ins_net_90"] is not None and r["mcap"] else None)
        h = sd.health_score({**r, "market_cap": 1}, bool(r["fin"]))
        r["health_score"] = h
        H.append(np.nan if h is None else h)
        R.append(sd.risk_score(r) if r["vol_1y"] is not None else np.nan)
        ret = r["roic"] if r["roic"] is not None else r["roe_a"]
        M.append(sd.mgmt_score(r, {"roic": ret, "roic_3y_ago": r["roic_3y_ago"]}) if ret is not None else np.nan)
    return pd.DataFrame({"health_score": H, "risk_score": R, "mgmt_score": M}, index=m.index).astype(float)


def market(dates):
    """Market backdrop on each month-end: S&P 500 trend, VIX, 10y-2y curve."""
    d = load(path("etf", "SPY.json.gz"))
    s = pd.Series(d["a"], index=pd.to_datetime(np.array(d["t"]), unit="s").normalize()).dropna()
    s = s[~s.index.duplicated(keep="last")]
    fred = lambda k: pd.read_csv(path("macro", f"{k}.csv"), index_col=0, parse_dates=True).iloc[:, 0].pipe(pd.to_numeric, errors="coerce").dropna()
    vix, t10, t2 = fred("VIXCLS"), fred("DGS10"), fred("DGS2")
    at = lambda ser, t: ser[ser.index <= t].iloc[-1] if (ser.index <= t).any() else np.nan
    rows = {}
    for t in sorted(set(dates)):
        x = s[s.index <= t]
        rows[t] = {"spy_mom6": x.iloc[-1] / x.iloc[-127] - 1 if len(x) > 127 else np.nan,
                   "spy_sma200": x.iloc[-1] / x.iloc[-200:].mean() - 1 if len(x) > 200 else np.nan,
                   "vix": at(vix, t), "curve": at(t10, t) - at(t2, t)}
    return pd.DataFrame(rows).T


# ── Walk-forward ─────────────────────────────────────────────────────────────
def build():
    df = pd.read_parquet(path("panel.parquet"))
    df = df[df["sector"].notna() & df["elig"].fillna(False).astype(bool)].reset_index(drop=True)
    df = next_month(df).reset_index(drop=True)
    t0 = time.time()
    m = attach(df, company_years())
    print(f"verdict inputs attached to {m['fy'].notna().mean():.0%} of stock-months ({time.time() - t0:.0f}s)", flush=True)
    v = verdict_scores(m)
    print(f"verdicts scored ({time.time() - t0:.0f}s)", flush=True)
    f = pd.DataFrame(index=df.index)
    f[["health_score", "risk_score", "mgmt_score"]] = v
    mc = df["mcap"].where(df["mcap"] > 0)
    f["profit_years"] = m["profit_years"]
    f["fcf_yield"] = m["fcf"] / mc
    f["fcf_margin"] = m["fcf"] / m["revenue"].where(m["revenue"] > 0)
    f["net_cash_pct"] = (m["cash"] - m["debt"]) / mc
    f["cash_runway"] = m["cash_runway"].where(m["fcf"] < 0, 50.0)          # not burning cash: no limit
    f["int_cover"] = m["int_cover"].where(m["debt"].isna() | (m["debt"] > 0), 100.0)  # no debt: best
    f["debt_ebitda"] = m["debt_ebitda"]
    f["current_ratio"] = m["current_ratio"]
    f["roic"] = m["roic"].astype(float).fillna(m["roe_a"].astype(float))
    f["roic_chg"] = m["roic"] - m["roic_3y_ago"]
    f["rev_3y"] = m["rev_3y"]
    f["shares_3y"] = m["shares_3y"]
    f["fcf_conv"] = m["fcf_conv"]
    f["predict"] = m["predictability"].map(PRED)
    f["recession"] = m["recession"]
    f["div"] = m["div_status"].map(DIV)
    f = f.astype(float)
    mk = market(df["date"])
    for k in MARKET:
        f[k] = df["date"].map(mk[k]).astype(float)
    labels = pd.DataFrame({"health": v["health_score"], "risk": v["risk_score"], "profitable": m["net_income"] > 0,
                           "rev_growth": m["rev_growth"].astype(float)}, index=df.index)
    return df, f, labels


def walk(df, f, variants):
    X = ranks(df)
    gs = df.groupby(["date", "sector"])
    for c in MOM:
        X[c + "_sec"] = gs[c].rank(pct=True).fillna(0.5)
    for c in VERDICT:
        X[c] = f[c].groupby(df["date"]).rank(pct=True).fillna(0.5)
        X[c + "_sec"] = f[c].groupby([df["date"], df["sector"]]).rank(pct=True).fillna(0.5)
    for c in MARKET:
        X[c] = f[c].fillna(f[c].median())
    base = [c for c in FACTORS if c not in NOT_IN_MODEL] + [c + "_sec" for c in SECTOR_REL]
    wide = list(dict.fromkeys(base + ["vol_1y"] + [c + "_sec" for c in MOM]))
    sets = {"v1": wide,
            "v2": wide + list(VERDICT) + ["health_score_sec", "mgmt_score_sec", "roic_sec", "fcf_yield_sec"],
            "v2m": wide + list(VERDICT) + ["health_score_sec", "mgmt_score_sec", "roic_sec", "fcf_yield_sec"] + MARKET}
    sign = lambda c: FACTORS.get(c[:-4] if c.endswith("_sec") else c, VERDICT.get(c[:-4] if c.endswith("_sec") else c, 0))
    targets = {h: df.groupby("date")[col].rank(pct=True) for h, col in (("1", "r1"), ("12", "fwd"))}
    out = df[["date", "ticker", "sector", "mcap", "r1", "fwd", "spy_fwd"]].copy()
    years = range(FIRST_TEST, df["date"].dt.year.max() + 1)
    for name in variants:
        feats = sets[name]
        cst = [sign(c) for c in feats]
        for h in ("1", "12"):
            col = f"p_{name}_{h}"
            out[col] = np.nan
            for Y in years:
                t0 = time.time()
                test = df["date"].dt.year == Y
                known = targets[h].notna() & (df["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=int(h)))
                g = gbm(cst).fit(X.loc[known, feats], targets[h][known])
                out.loc[test, col] = g.predict(X.loc[test, feats])
                print(f"{col} {Y}: train {known.sum():,} ({time.time() - t0:.0f}s)", flush=True)
        r = lambda c: out.groupby("date")[c].rank(pct=True)
        out[f"p_{name}"] = (r(f"p_{name}_1") + r(f"p_{name}_12")) / 2
        out.to_parquet(path("v2_lab.parquet"))
    return out


# ── Judging a rating ─────────────────────────────────────────────────────────
def guard(o, lab, col, rule):
    """Scores after a guardrail: a stock failing the rule can't rate above `cap`."""
    from research.score.export import to_score
    sc = to_score(o.groupby("date")[col].rank(pct=True))
    sc = pd.Series(sc, index=o.index)
    if rule == "none":
        return sc
    distressed = lab["health"] < 20
    weak = lab["health"] < 40
    very_risky = lab["risk"] >= 60
    losing = lab["profitable"] == False   # noqa: E712 (NaN stays False)
    shrinking = lab["rev_growth"] < 0
    if rule == "distressed<=6":
        bad = distressed
        cap = 6
    elif rule == "weak&losing<=7":
        bad = (weak & losing) | distressed
        cap = 7
    elif rule == "risky&losing&shrinking<=7":
        bad = (very_risky & losing & shrinking) | distressed
        cap = 7
    else:
        raise ValueError(rule)
    return sc.where(~bad.reindex(o.index).fillna(False), np.minimum(sc, cap))


def judge(o, sc, col, lab):
    from research.score.export import LARGE
    o = o.assign(sc=sc.values)
    xr = o["fwd"] - o["spy_fwd"]
    res = {}
    for name, sel in (("all", o["date"].dt.year >= FIRST_TEST), ("2015-21", o["date"].dt.year < HOLDOUT),
                      ("2022+", o["date"].dt.year >= HOLDOUT)):
        d = o[sel & o[col].notna()]
        ic = d.dropna(subset=["fwd"]).groupby("date").apply(lambda z: z[col].corr(z["fwd"], method="spearman"), include_groups=False)
        big = d[d.groupby("date")["mcap"].rank(ascending=False) <= LARGE]
        icb = big.dropna(subset=["fwd"]).groupby("date").apply(lambda z: z[col].corr(z["fwd"], method="spearman"), include_groups=False)
        x = {"ic": round(float(ic.mean()), 4), "ic_large": round(float(icb.mean()), 4)}
        for s, nm in ((10, "10s"), (9, "9+"), (1, "1s")):
            k = d[d["sc"] >= s] if s > 1 else d[d["sc"] <= 1]
            kx = xr.reindex(k.index).dropna()
            ret = monthly(k.assign(g="x"), "g", cost=0.002)
            sm = summary(ret).loc["x"] if len(ret) > 12 else None
            x[nm] = {"n_month": round(len(k) / max(1, k["date"].nunique()), 1),
                     "xret12": round(float(kx.clip(-1, 2).mean()), 4),
                     "beat": round(float((kx > 0).mean()), 3),
                     "crash": round(float((k["fwd"].reindex(kx.index) < -0.5).mean()), 4),
                     "cagr": None if sm is None else float(sm["cagr"]),
                     "vs_spy_yr": None if sm is None else float(sm["vs_spy_yr"]),
                     "max_dd": None if sm is None else float(sm["max_dd"])}
        t = d[d["sc"] >= 10]
        lt = lab.reindex(t.index)
        x["10s_mix"] = {"unprofitable": round(float((lt["profitable"] == False).mean()), 3),   # noqa: E712
                        "health_weak": round(float((lt["health"] < 40).mean()), 3),
                        "risk_very_high": round(float((lt["risk"] >= 60).mean()), 3)}
        res[name] = x
    return res


def main():
    if "--judge" in sys.argv and os.path.exists(path("v2_lab.parquet")):
        o = pd.read_parquet(path("v2_lab.parquet"))
        df, f, lab = build()
    else:
        df, f, lab = build()
        o = walk(df, f, ["v1", "v2", "v2m"])
    lab.index = o.index
    out = {}
    for name in ("v1", "v2", "v2m"):
        col = f"p_{name}"
        if col not in o:
            continue
        for rule in ("none", "distressed<=6", "weak&losing<=7", "risky&losing&shrinking<=7"):
            if rule != "none" and name == "v2m":
                continue
            key = f"{name} | {rule}"
            out[key] = judge(o, guard(o, lab, col, rule), col, lab)
            a, h = out[key]["all"], out[key]["2022+"]
            print(f"{key:36s} IC {a['ic']:.3f} (2022+ {h['ic']:.3f}, large {a['ic_large']:.3f})  "
                  f"10s {a['10s']['vs_spy_yr']:+.1%}/yr vs S&P (2022+ {h['10s']['vs_spy_yr']:+.1%})  "
                  f"crash {a['10s']['crash']:.1%}  1s {a['1s']['vs_spy_yr']:+.1%}/yr  "
                  f"10s unprofitable {a['10s_mix']['unprofitable']:.0%}, very high risk {a['10s_mix']['risk_very_high']:.0%}", flush=True)
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
