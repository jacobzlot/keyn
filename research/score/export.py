"""
Score the latest month with the saved KEYN model (data/keyn_model.pkl, research/score/model.py)
and write data/score.json for the stock page.

  python -m research.score.export

Model: two gradient-boosted tree models, one predicting the next month and one the next 12 months,
on factor ranks plus Financial Health, Risk and Capital Allocation, held to economically sensible
directions; the rating is the average of their ranks. Trained on survivorship-free history of every
size of stock; walk-forward results: sf_lab.py and rating_backtest.py (data/keyn_backtest.json).
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.backtest import FACTORS, GROUPS
from research.score.fetch import load, path
from research.score.v2_lab import VERDICT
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
    "Valuation": GROUPS["Valuation"], "Insider Trading": GROUPS["Insiders"],
    "Trading Behavior": GROUPS["Trading behaviour"] + ["vol_1y"],
    "Financial Strength": list(VERDICT),
}
BACKTEST = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_backtest.json")
FAILURE = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_distress_lab.json")


def r(v, n=4):
    return None if v is None or not np.isfinite(v) else round(float(v), n)


# score scale: bell-shaped, so 1s and 10s are rare (2% each); upper percentile bound of scores 1–9
CUTS = np.array([0.02, 0.07, 0.17, 0.335, 0.5, 0.665, 0.83, 0.93, 0.98])


def to_score(pct):
    return 1 + np.searchsorted(CUTS, np.asarray(pct, dtype=float), side="left")


# Analyst estimate revisions: Yahoo keeps no history, so they cannot be backtested; shown on the
# card for information, not part of the score.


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
    # from an estimate under 5 cents the % change means nothing (CNCK showed −19,300%)
    return (a - b) / abs(b) if a is not None and b and abs(b) >= 0.05 else np.nan


def load_price(t):
    try:
        c = [v for v in load(path("prices", t + ".json.gz")).get("c") or [] if v]
        return c[-1] if c else None
    except Exception:
        return None


def _bars(t):
    """Stored daily prices -> (days, closes, adjusted closes), or None if missing or stale."""
    try:
        P = load(path("prices", t + ".json.gz"))
    except Exception:
        return None
    ts, c, a = P.get("t") or [], P.get("c") or [], P.get("a") or P.get("c") or []
    if not ts or ts[-1] < pd.Timestamp.now().timestamp() - 10 * 86400:
        return None
    rows = [(pd.Timestamp(s, unit="s").date(), x, y) for s, x, y in zip(ts, c, a) if x and y and x > 0 and y > 0]
    return tuple(list(z) for z in zip(*rows)) if rows else None


_SPY = {}


def tech_rating(t):
    """Today's technical rating (1-5) from the stored daily prices (against SPY's on the same days);
    None if the history is short or stale."""
    if "b" not in _SPY:
        s = _bars("SPY")
        _SPY["b"] = technical.benchmark(*s) if s else {}
    b = _bars(t)
    if not b or not _SPY["b"] or len(b[1]) < technical.YEAR + 2:
        return None
    days, c, a = b
    try:
        res = technical.latest(c, a, [_SPY["b"].get(d) for d in days])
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


def failure_levels(df, f):
    """Failure risk level per row (research/score/distress.py): the saved model's chance of a
    delisting for bankruptcy or failed exchange rules within 12 months, as Low … Very high.
    SPACs are left out (they wind down by returning their trust cash), as are stocks outside the
    model's training universe (under $10M or $0.50)."""
    from research.score.distress import MODEL, inputs, level
    if not os.path.exists(MODEL):
        return {}
    import pickle
    with open(MODEL, "rb") as fh:
        D = pickle.load(fh)
    p = pd.Series(D["model"].predict_proba(inputs(df, f)[D["feats"]])[:, 1], index=df.index)
    from research.score.model import universe
    spac = pd.to_numeric(df["sic"], errors="coerce") == 6770 if "sic" in df else pd.Series(False, index=df.index)
    return {i: level(v) for i, v in p[universe(df) & ~spac].items()}


def main():
    from research.score.model import annual_from_facts, live_matrix, load_model, universe, verdict_inputs, against
    from research.score.v2_lab import company_years
    M = load_model()
    feats = M["feats"]
    df = pd.read_parquet(path("panel.parquet"))
    df["sector"] = df["sector"].fillna("Other")
    last = df["date"].max()
    # each stock's latest row, if it traded in the last 10 days (some lag a day on Yahoo)
    latest = df.groupby("ticker")["date"].transform("max")
    df = df[(df["date"] == latest) & (df["date"] >= last - pd.Timedelta(days=10))]
    # every stock is ranked against the model's training universe ($10M+, $0.50+), as in the backtest
    ref = universe(df)
    cy = company_years(annual_from_facts(df["cik"].dropna().unique()))
    f, _ = verdict_inputs(df, cy)
    X = live_matrix(df, f, ref)
    fail = failure_levels(df, f)
    from research.score.rating_backtest import tier
    models, rgs = [], []
    for h in ("12", "1"):                              # next 12 months, next month
        g = M["models"][h]
        pred = pd.Series(g.predict(X[feats]), index=df.index)
        models.append((g, pred))
        rgs.append(against(pred, pred[ref]))
    comb = (rgs[0] + rgs[1]) / 2
    pct = against(comb, comb[ref])
    score = pd.Series(to_score(pct), index=df.index)
    er = estimate_revisions(df["ticker"].tolist())     # shown on the card; not part of the score
    er.index = df.index
    est = (against(er["rev90"], er.loc[ref, "rev90"]) + against(er["breadth"], er.loc[ref, "breadth"])) / 2
    mc = df["mcap"].where(df["mcap"] > 0)
    big = mc.rank(ascending=False) <= LARGE
    lrank = comb[big].rank(ascending=False, method="first").astype(int)   # 1 = best of the 500
    # why: exact Shapley values over the input groups (inputs absent = neutral 0.5), so the
    # groups' effects add up to the stock's score; scaled to percentile points of the score
    parts = [shapley(g, X[feats], feats, pred, r, pred[ref]) for (g, pred), r in zip(models, rgs)]
    contrib = {k: (parts[0][k] + parts[1][k]) / 2 for k in parts[0]}
    cur = pd.Series(True, index=df.index)
    Xs = pd.DataFrame({c: against(df[c], df.loc[ref, c]) for c in FACTORS if c in df}, index=df.index)
    # news sentiment: shown on the card for information only (no predictive value in tests)
    from research.score.news import latest
    nw = latest()
    nw = nw[nw["arts"] >= 3]
    nw["pct"] = nw["chg"].rank(pct=True)
    have = df[[f for f, sgn in FACTORS.items() if sgn]].notna().mean(axis=1)

    # group signals: average signed rank, −1 (worst) … +1 (best)
    sig = {}
    for grp, fs in GROUPS.items():
        if grp == "Institutions":   # not used by the score
            continue
        fs = [f for f in fs if FACTORS.get(f)]
        if fs:
            sig[grp] = sum((Xs[f] - 0.5) * 2 * FACTORS[f] for f in fs) / len(fs)

    stocks = {}
    for i in df.index:
        row = df.loc[i]
        stocks[row["ticker"]] = {
            "s": int(score[i]),
            "p": round(float(pct[i]), 4),   # percentile, for sector ranks
            "cov": round(float(have[i]), 2),
            **({"t": tr} if (tr := tech_rating(row["ticker"])) is not None else {}),
            **({"L": int(lrank[i])} if i in lrank.index else {}),
            **({"f": fail[i]} if fail.get(i) else {}),
            **({"z": z} if (z := tier(row["mcap"])) else {}),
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
        "failure": json.load(open(FAILURE))["levels"] if os.path.exists(FAILURE) else None,
        "stocks": stocks,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"wrote {len(stocks)} scores as of {out['as_of']} → {os.path.relpath(OUT)} "
          f"({os.path.getsize(OUT) // 1024} KB); score counts {score.value_counts().sort_index().to_dict()}")


if __name__ == "__main__":
    main()
