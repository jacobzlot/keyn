"""
Train the chosen model on every month with a known 12-month outcome, score the
latest month, and write data/score.json for the stock page.

  python -m research.score.export

Model: two gradient-boosted tree models on factor ranks, one predicting the next month and one
the next 12 months, both held to economically sensible directions (monotone constraints); the
rating is the average of their ranks. Walk-forward results: research/score/quant_lab.py and
rating_backtest.py (data/keyn_backtest.json).
"""
import json
import os

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from research.score.backtest import FACTORS, GROUPS, NOT_IN_MODEL, SECTOR_REL, SI_WEIGHT, ranks
from research.score.portfolio import next_month
from research.score.quant_lab import MOM
from research.score.fetch import load, path
import technical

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
    "Trading Behavior": GROUPS["Trading behaviour"] + ["vol_1y"],
}
BACKTEST = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_backtest.json")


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


def tech_rating(t):
    """Today's technical rating (1-5) from the stored daily prices; None if the history is short or stale."""
    try:
        P = load(path("prices", t + ".json.gz"))
    except Exception:
        return None
    ts, c, a = P.get("t") or [], P.get("c") or [], P.get("a") or P.get("c") or []
    if not ts or ts[-1] < pd.Timestamp.now().timestamp() - 10 * 86400:
        return None
    rows = [(x, y) for x, y in zip(c, a) if x and y and x > 0 and y > 0]
    if len(rows) < technical.YEAR + 2:
        return None
    c, a = (list(z) for z in zip(*rows))
    try:
        v = technical.raw(c, a, len(c) - 1)
        res = v and technical.rate(v)
    except (ValueError, ZeroDivisionError):
        return None
    return res and res["rating"]


LARGE = 500  # "large cap" = the 500 largest US-listed stocks by market cap at the time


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
    gs = df.groupby(["date", "sector"])
    for f in MOM:                                   # momentum and risk against the sector too
        X[f + "_sec"] = gs[f].rank(pct=True).fillna(0.5)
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
    for f in SECTOR_REL + MOM:
        for sec, idx in df[cur].groupby("sector").groups.items():
            X.loc[idx, f + "_sec"] = against(df.loc[idx, f], df.loc[ref & (df["sector"] == sec), f])
    df["r1"] = next_month(df)["r1"]
    feats = list(dict.fromkeys([c for c in FACTORS if c not in NOT_IN_MODEL] + [f + "_sec" for f in SECTOR_REL]
                               + ["vol_1y"] + [f + "_sec" for f in MOM]))
    cst = [FACTORS.get(c[:-4] if c.endswith("_sec") else c, 0) for c in feats]
    el = df.loc[cur, "elig"]
    models, rgs = [], []
    for col in ("xret", "r1"):                         # next 12 months, next month
        y = df.groupby("date")[col].rank(pct=True)
        live = y.notna() & df["elig"]
        g = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31, min_samples_leaf=500,
                                          l2_regularization=1.0, random_state=0, monotonic_cst=cst)
        g.fit(X.loc[live, feats], y[live])
        pred = pd.Series(g.predict(X.loc[cur, feats]), index=df.index[cur])
        models.append((g, pred))
        rgs.append(against(pred, pred[el]))            # model rank vs the training universe
    rg = (rgs[0] + rgs[1]) / 2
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
    parts = [shapley(g, X.loc[cur, feats], feats, pred, r, pred[el]) for (g, pred), r in zip(models, rgs)]
    contrib = {k: (parts[0][k] + parts[1][k]) / 2 for k in parts[0]}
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

    stocks = {}
    for i in df.index[cur]:
        row = df.loc[i]
        stocks[row["ticker"]] = {
            "s": int(score[i]),
            "p": round(float(np.searchsorted(rp, comb[i], side="right") / len(rp)), 4),   # percentile, for sector ranks
            "cov": round(float(have[i]), 2),
            **({"t": tr} if (tr := tech_rating(row["ticker"])) is not None else {}),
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
        "backtest": json.load(open(BACKTEST)),
        "stocks": stocks,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"wrote {len(stocks)} scores as of {out['as_of']} → {os.path.relpath(OUT)} "
          f"({os.path.getsize(OUT) // 1024} KB); score counts {score.value_counts().sort_index().to_dict()}")


if __name__ == "__main__":
    main()
