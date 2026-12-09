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

from research.score.backtest import FACTORS, GROUPS, NOT_IN_MODEL, SECTOR_REL, SI_WEIGHT, ranks
from research.score.fetch import load, path

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "score.json")
GROUP_LABEL = {
    "Momentum & trend": "Price Momentum", "Risk & liquidity": "Low Volatility",
    "Growth & surprises": "Growth & Earnings", "Quality": "Profitability",
    "Dilution & investment": "Share Dilution", "Valuation": "Valuation",
    "Analysts": "Analyst Activity", "Insiders": "Insider Trading",
    "Short interest": "Short Interest", "Institutions": "Hedge Fund & Institutional Trend",
    "Trading behaviour": "Trading Behavior",
}
# groups as the model sees them (for explaining a score)
EXPLAIN = {
    "Price Momentum": GROUPS["Momentum & trend"], "Growth & Earnings": GROUPS["Growth & surprises"],
    "Profitability": GROUPS["Quality"], "Share Dilution": GROUPS["Dilution & investment"],
    "Valuation": GROUPS["Valuation"], "Analyst Activity": GROUPS["Analysts"], "Insider Trading": GROUPS["Insiders"],
    "Trading Behavior": GROUPS["Trading behaviour"],
}


def r(v, n=4):
    return None if v is None or not np.isfinite(v) else round(float(v), n)


# score scale: bell-shaped, so 1s and 10s are rare (2% each); upper percentile bound of scores 1–9
CUTS = np.array([0.02, 0.07, 0.17, 0.335, 0.5, 0.665, 0.83, 0.93, 0.98])


def to_score(pct):
    return 1 + np.searchsorted(CUTS, np.asarray(pct, dtype=float), side="left")


# Analyst estimate revisions: Yahoo keeps no history, so they cannot be backtested here; added as a
# fixed tilt, the same size as short interest, on the strength of published research
# (stocks whose EPS estimates are being raised have tended to beat the market).
EST_WEIGHT = 0.5


def estimate_revisions(tickers):
    """Per ticker: 90-day EPS estimate change (current and next fiscal year, scaled by price)
    and the share of analysts revising up minus down in 30 days. None where not covered."""
    import glob
    files = sorted(glob.glob(path("estimates", "*.json.gz")))
    if not files:
        return pd.DataFrame(index=tickers, columns=["rev90", "breadth"], dtype=float)
    E = load(files[-1])
    rows = {}
    for t in tickers:
        e = E.get(t)
        if not e:
            continue
        pr = load_price(t)
        rv, br = [], []
        for per in ("0y", "+1y"):
            x = e.get(per) or {}
            if pr and x.get("eps_avg") is not None and x.get("eps_90d_ago") is not None:
                rv.append((x["eps_avg"] - x["eps_90d_ago"]) / pr)
            n = x.get("eps_analysts") or 0
            if n and x.get("up_30d") is not None and x.get("down_30d") is not None:
                br.append((x["up_30d"] - x["down_30d"]) / n)
        rows[t] = {"rev90": np.mean(rv) if rv else np.nan, "breadth": np.mean(br) if br else np.nan,
                   "eps_chg": eps_chg(e.get("+1y") or {})}
    return pd.DataFrame.from_dict(rows, orient="index").reindex(tickers)


def eps_chg(x):
    a, b = x.get("eps_avg"), x.get("eps_90d_ago")
    return (a - b) / abs(b) if a is not None and b else np.nan


def load_price(t):
    try:
        c = [v for v in load(path("prices", t + ".json.gz")).get("c") or [] if v]
        return c[-1] if c else None
    except Exception:
        return None


LARGE = 500  # "large cap" = the 500 largest US-listed stocks by market cap at the time


def v2_backtest():
    """Walk-forward results of the shipped score (model + short-interest tilt), 2019–2025:
    the years with short-interest data."""
    s = pd.read_parquet(path("scores_12m.parquet"))[["date", "ticker", "p_gbm", "xret"]]
    p = pd.read_parquet(path("panel.parquet"))[["date", "ticker", "si_pct", "elig", "mcap"]]
    d = s.merge(p, on=["date", "ticker"])
    d = d[d["xret"].notna() & d["p_gbm"].notna() & (d["date"].dt.year >= 2019) & d["elig"].fillna(True).astype(bool)]
    d["c"] = d.groupby("date")["p_gbm"].rank(pct=True) - SI_WEIGHT * d.groupby("date")["si_pct"].rank(pct=True).fillna(0.5)
    d["sc"] = to_score(d.groupby("date")["c"].rank(pct=True))
    ic = d.groupby("date").apply(lambda z: z["c"].corr(z["xret"], method="spearman"), include_groups=False)
    beat = d.groupby(["date", "sc"])["xret"].apply(lambda x: (x > 0).mean()).groupby("sc").mean()
    # large-cap ranking: the same score, re-ranked among the 500 largest that month
    big = d[d.groupby("date")["mcap"].rank(ascending=False) <= LARGE].copy()
    big["sc"] = big.groupby("date")["c"].transform(lambda v: np.ceil(v.rank(pct=True) * 10).clip(1, 10)).astype(int)
    lic = big.groupby("date").apply(lambda z: z["c"].corr(z["xret"], method="spearman"), include_groups=False)
    lbeat = big.groupby(["date", "sc"])["xret"].apply(lambda x: (x > 0).mean()).groupby("sc").mean()
    large = {"n": LARGE, "ic": round(float(lic.mean()), 4), "ic_pos": round(float((lic > 0).mean()), 3),
             "base_beat_rate": round(float((big["xret"] > 0).mean()), 4),
             "beat_rate": {str(k): round(float(v), 4) for k, v in lbeat.items()}}
    return {"period": "2019–2025", "large": large, "stock_months": int(len(d)), "base_beat_rate": round(float((d["xret"] > 0).mean()), 4),
            "ic": round(float(ic.mean()), 4), "ic_pos": round(float((ic > 0).mean()), 3),
            "beat_rate": {str(k): round(float(v), 4) for k, v in beat.items()}}


def shapley(model, Xc, feats, pred, rg, ref):
    from math import factorial
    names = list(EXPLAIN)
    cols = [[feats.index(c) for c in feats if c in fs or (c.endswith("_sec") and c[:-4] in fs)] for fs in EXPLAIN.values()]
    n, A = len(names), Xc.values
    v = {}
    for m in range(1 << n):                     # value of every coalition of groups
        Z = np.full_like(A, 0.5)
        for i in range(n):
            if m >> i & 1:
                Z[:, cols[i]] = A[:, cols[i]]
        v[m] = model.predict(Z)
    w = [factorial(k) * factorial(n - k - 1) / factorial(n) for k in range(n)]
    phi = {}
    for i, lbl in enumerate(names):
        t = np.zeros(len(A))
        for m in range(1 << n):
            if not m >> i & 1:
                t += w[bin(m).count("1")] * (v[m | 1 << i] - v[m])
        phi[lbl] = t
    # prediction units → percentile points: share the stock's rank gap vs an all-neutral stock
    rv = np.sort(ref.values)
    r0 = np.searchsorted(rv, v[0], side="right") / len(rv)
    gap = pred.values - v[0]
    scale = np.where(np.abs(gap) > 1e-9, (rg.values - r0) / np.where(np.abs(gap) > 1e-9, gap, 1), 0.0)
    return {k: pd.Series(p * scale, index=pred.index) for k, p in phi.items()}


def main():
    df = pd.read_parquet(path("panel.parquet"))
    df["sector"] = df["sector"].fillna("Other")
    df["elig"] = df["elig"].fillna(True).astype(bool)
    X = ranks(df)
    # live month: rank every stock against the training universe (≥ $300M, ≥ $3, 1y+ history),
    # so a score means the same thing for a micro-cap as it did in the backtest
    last = df["date"].max()
    # each stock's latest row, if it traded in the last 10 days (some lag a day on Yahoo)
    latest = df.groupby("ticker")["date"].transform("max")
    cur = (df["date"] == latest) & (df["date"] >= last - pd.Timedelta(days=10))
    ref = cur & df["elig"]

    def against(vals, refvals):
        rv = np.sort(refvals.dropna().values)
        if not len(rv):
            return pd.Series(0.5, index=vals.index)
        out = pd.Series(np.searchsorted(rv, vals.values, side="right") / len(rv), index=vals.index)
        return out.where(vals.notna(), 0.5)
    for f in FACTORS:
        X.loc[cur, f] = against(df.loc[cur, f], df.loc[ref, f])
    for f in SECTOR_REL:
        for sec, idx in df[cur].groupby("sector").groups.items():
            X.loc[idx, f + "_sec"] = against(df.loc[idx, f], df.loc[ref & (df["sector"] == sec), f])
    df["target"] = df.groupby("date")["xret"].rank(pct=True)
    live = df["xret"].notna()
    g = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31,
                                      min_samples_leaf=500, l2_regularization=1.0, random_state=0)
    feats = [c for c in X.columns if c not in NOT_IN_MODEL]
    g.fit(X.loc[live, feats], df.loc[live, "target"])

    pred = pd.Series(g.predict(X.loc[cur, feats]), index=df.index[cur])
    el = df.loc[cur, "elig"]
    rg = against(pred, pred[el])                       # model rank vs the training universe
    er = estimate_revisions(df.loc[cur, "ticker"].tolist())
    er.index = df.index[cur]
    est = (against(er["rev90"], er.loc[el, "rev90"]) + against(er["breadth"], er.loc[el, "breadth"])) / 2
    comb = (rg - SI_WEIGHT * X.loc[cur, "si_pct"]       # heavily shorted stocks pulled down
            + EST_WEIGHT * (est - 0.5))                  # rising earnings estimates pushed up
    rp = np.sort(comb[el].values)                      # deciles of the training-universe scores
    score = pd.Series(to_score(np.searchsorted(rp, comb.values, side="right") / len(rp)), index=comb.index)
    mc = df.loc[cur, "mcap"].where(df.loc[cur, "mcap"] > 0)
    big = mc.rank(ascending=False) <= LARGE
    lrank = comb[big].rank(ascending=False, method="first").astype(int)   # 1 = best of the 500
    # why: exact Shapley values over the factor groups (inputs absent = neutral 0.5), so the
    # groups' effects add up to the stock's score; scaled to percentile points of the score
    contrib = shapley(g, X.loc[cur, feats], feats, pred, rg, pred[el])
    contrib["Short Interest"] = -SI_WEIGHT * (X.loc[cur, "si_pct"] - 0.5)
    contrib["Estimate Revisions"] = EST_WEIGHT * (est - 0.5)
    # news sentiment: shown on the card for information only (no predictive value in tests)
    from research.score.news import latest
    nw = latest()
    nw = nw[nw["arts"] >= 3]
    nw["pct"] = nw["chg"].rank(pct=True)
    have = df.loc[cur, [f for f, sgn in FACTORS.items() if sgn]].notna().mean(axis=1)

    # group signals: average signed rank, −1 (worst) … +1 (best)
    sig = {}
    for grp, fs in GROUPS.items():
        if grp == "Institutions":   # not used by the score
            continue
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
            "cov": round(float(have[i]), 2),
            **({"L": int(lrank[i])} if i in lrank.index else {}),
            "g": {GROUP_LABEL[k]: round(float(v[i]), 2) for k, v in sig.items()},
            "c": {k: round(float(v[i]), 3) for k, v in contrib.items()},   # effect on the score (rank points)
            "k": {
                "an_upside": r(row["an_upside"]), "an_net": r(row["an_net"], 3), "an_cov": int(row["an_cov"]),
                "ins_net_90": r(row["ins_net_90"] * row["mcap"], 0), "ins_buyers": int(row["ins_buyers"]),
                "sma20_200": r(row["sma20_200"]), "mom_12_1": r(row["mom_12_1"]),
                "roe": r(row["roe"]), "asset_g": r(row["asset_g"]), "sales_g": r(row["sales_g"]),
                "share_g": r(row["share_g"]), "vol_1y": r(row["vol_1y"]), "si_pct": r(row["si_pct"]), "eps_rev": r(er.loc[i, "eps_chg"]),
                **({"est": round(float(est[i]), 2)} if pd.notna(er.loc[i, "rev90"]) or pd.notna(er.loc[i, "breadth"]) else {}),
                **({"news": {"n": int(nw.at[row["ticker"], "arts"]), "p": round(float(nw.at[row["ticker"], "pct"]), 2)}}
                   if row["ticker"] in nw.index else {}),
            },
        }
    out = {
        "as_of": str(last.date()),
        "horizon_months": 12,
        "backtest": v2_backtest(),
        "stocks": stocks,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"wrote {len(stocks)} scores as of {out['as_of']} → {os.path.relpath(OUT)} "
          f"({os.path.getsize(OUT) // 1024} KB); score counts {score.value_counts().sort_index().to_dict()}")


if __name__ == "__main__":
    main()
