"""
KEYN Rating v3: data point → section → rating, walk-forward on the survivorship-free panel.

  SCORE_DATA=/var/tmp/keyn_sf KEEP_SMALL=1 FIRST=2012-12-31 python -m research.score.build
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.v3_lab            -> data/keyn_v3_lab.json

Every data point is scored 0–1 against the stock's sector peers that month (momentum and risk
against the whole market, where the sector itself is part of the signal), signed so higher is
better. A section's score is the average of its data points, ranked again within the sector, so
50 is the typical peer. The lab compares ways of combining the sections (equal weights, and
weights learned only from earlier years: walk-forward); the shipped rating (SHIP, GATES) uses
fixed weights and two caps, and its 1–10 scale is bell-shaped.

  python -m research.score.v3_lab --ship     only the shipped rating, from the cached sections

What is judged is what a buyer would hold: stocks of $300M+ and $3+ (and $2B+, $10B+), each
label equal- and cap-weighted, rebalanced monthly after 0.3% trading costs each way, against the
S&P 500 (SPY, dividends in) and against simply owning every stock of that size equally.
"""
import json
import os
import sys
import time

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import LinearRegression

from research.score.export import to_score
from research.score.fetch import load, path
from research.score.model import universe, verdict_inputs
from research.score.v2_lab import company_years

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_v3_lab.json")
FIRST_TEST = 2016
COST = 0.003

# section → [(data point, direction)]; "mkt" sections rank against every stock, the rest within the sector
SECTIONS = {
    "Valuation": [("ey", 1), ("sy", 1), ("cfy", 1), ("bm", 1), ("fcf_yield", 1)],
    "Growth": [("sales_g", 1), ("ni_g", 1), ("rev_3y", 1), ("sales_accel", 1)],
    "Profitability": [("gross_m", 1), ("op_m", 1), ("gp_assets", 1), ("roe", 1), ("roic", 1), ("fcf_margin", 1),
                      ("accruals", -1)],
    "Financial Health": [("health_score", 1), ("int_cover", 1), ("debt_ebitda", -1), ("current_ratio", 1),
                         ("net_cash_pct", 1), ("lev", -1), ("profit_years", 1)],
    "Momentum": [("ret_12_1", 1), ("ret_6m", 1), ("ret_3m", 1), ("hi52", 1), ("sma200", 1), ("res_mom", 1)],
    "Earnings Momentum": [("sue", 1), ("ear", 1), ("an_net", 1), ("an_pt_net", 1)],
    "Capital Allocation": [("share_g", -1), ("asset_g", -1), ("ins_net", 1), ("ins_buyers", 1), ("mgmt_score", 1)],
    "Risk": [("vol_1y", -1), ("beta", -1), ("idio_vol", -1), ("max_ret", -1), ("dd_52w", 1)],
}
MKT = {"Momentum", "Risk"}
CORE = ["Valuation", "Profitability", "Momentum", "Financial Health", "Growth"]
# The shipped Keyn Score (Dec 2026). Fixed weights, not fitted each year: the sections that picked
# winners in 2016–2026 tests lead (Valuation, Profitability, Momentum), and Capital Allocation,
# Financial Health and Growth round it out. Earnings Momentum added nothing on top of Momentum and
# Profitability. Risk (shown as Stability) sorted losers well but held back the top picks as a
# weight, and as a cap (very risky stocks Hold at most) it cost 0.25%/yr in Buy or better.
SHIP = {"Valuation": 0.25, "Profitability": 0.25, "Momentum": 0.20, "Capital Allocation": 0.12,
        "Financial Health": 0.10, "Growth": 0.08}
# Live only: analysts' EPS estimate revisions (Yahoo earningsTrend: consensus now vs. 90 days ago,
# and analysts revising up minus down in 30 days), the factor the tests above lack. Yahoo keeps no
# history, so it can't be backtested here; it gets 10% on the strength of the research record
# (estimate revisions predicting returns is among the best-documented effects), taken about evenly
# from the rest, and research/score/revisions_check.py tests it as nightly snapshots build up.
REVISIONS = "Estimate Revisions"
LIVE = {"Valuation": 0.22, "Profitability": 0.22, "Momentum": 0.18, "Capital Allocation": 0.11,
        "Financial Health": 0.09, "Growth": 0.08, REVISIONS: 0.10}
# caps: (section, or "weakest" core section; below this score; highest rating allowed). None ship:
# with every cap tried (Risk < 0.05/0.10 → 7 or 8, weakest core section < 0.05 → 8) Buy or better
# did the same or worse.
GATES = []


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def pct_vs(vals, keys, ref):
    """Percentile (0–1) of each value among the reference rows with the same key; ties share the
    average rank; missing → NaN. vals: Series; keys: list of Series; ref: boolean Series."""
    out = np.full(len(vals), np.nan)
    v = vals.to_numpy(dtype=float)
    grp = pd.Series(np.arange(len(vals))).groupby([k.to_numpy() for k in keys], sort=False).indices
    r = ref.to_numpy()
    for idx in grp.values():
        x = v[idx]
        rv = np.sort(x[r[idx] & ~np.isnan(x)])
        if len(rv) < 5:
            continue
        lo = np.searchsorted(rv, x, side="left")
        hi = np.searchsorted(rv, x, side="right")
        p = (lo + hi) / 2 / len(rv)
        out[idx] = np.where(np.isnan(x), np.nan, p)
    return pd.Series(out, index=vals.index)


def data_points(df, f):
    """Every data point the sections use, as columns of one frame."""
    d = df.copy()
    for c in f.columns:
        if c not in d:
            d[c] = f[c]
    return d


def score_sections(d, ref):
    """Per row: each data point's signed percentile, and each section's score (0–1, sector-relative)."""
    pts, secs = {}, {}
    by_sec = [d["date"], d["sector"]]
    for s, items in SECTIONS.items():
        keys = [d["date"]] if s in MKT else by_sec
        cols = []
        for c, sgn in items:
            if c not in d or d[c].notna().sum() == 0:
                continue
            p = pct_vs(d[c], keys, ref)
            pts[c] = p if sgn > 0 else 1 - p
            cols.append(c)
        P = pd.DataFrame({c: pts[c] for c in cols})
        n = P.notna().sum(axis=1)
        raw = P.mean(axis=1)
        # thin coverage pulls toward the middle: 1 of 6 data points is weak evidence
        cov = (n / max(1, len(cols))).clip(upper=1.0)
        raw = 0.5 + (raw - 0.5) * np.sqrt(cov)
        raw = raw.where(n > 0)
        secs[s] = pct_vs(raw, keys, ref).fillna(0.5)
        log(f"section {s}: {len(cols)} data points, coverage {float((n > 0).mean()):.0%}")
    return pd.DataFrame(pts), pd.DataFrame(secs)


def target(d, ref, cols):
    y = 0
    for c in cols:
        y = y + pct_vs(d[c], [d["date"]], ref)
    return y / len(cols)


def ic_mean(x, t, dates):
    """Average monthly rank correlation of x with t."""
    rx, rt = x.groupby(dates).rank(), t.groupby(dates).rank()
    rx, rt = rx - rx.groupby(dates).transform("mean"), rt - rt.groupby(dates).transform("mean")
    num = (rx * rt).groupby(dates).sum()
    den = np.sqrt((rx ** 2).groupby(dates).sum() * (rt ** 2).groupby(dates).sum())
    return float((num / den).mean())


def walk(d, S, y, kind, ref):
    """Walk-forward composite: fitted only on months whose outcome was known before each test year."""
    out = pd.Series(np.nan, index=d.index)
    W = {}
    years = range(FIRST_TEST, d["date"].dt.year.max() + 1)
    for Y in years:
        test = d["date"].dt.year == Y
        tr = ref & y.notna() & (d["date"] < pd.Timestamp(Y, 1, 1) - pd.DateOffset(months=12))
        X, t = S.loc[tr], y[tr]
        if kind == "ew":
            w = pd.Series(1.0, index=S.columns)
        elif kind == "icw":
            w = pd.Series({c: ic_mean(X[c], t, d.loc[tr, "date"]) for c in S.columns}).clip(lower=0)
        elif kind == "lin":
            m = LinearRegression(positive=True).fit(X, t)
            w = pd.Series(m.coef_, index=S.columns)
        elif kind == "gbm":
            m = HistGradientBoostingRegressor(max_iter=250, learning_rate=0.04, max_leaf_nodes=15, min_samples_leaf=2000,
                                              l2_regularization=1.0, random_state=0, monotonic_cst=[1] * S.shape[1])
            m.fit(X, t)
            out[test] = m.predict(S.loc[test])
            continue
        w = w / w.sum() if w.sum() > 0 else pd.Series(1 / S.shape[1], index=S.columns)
        W[Y] = w.round(3).to_dict()
        out[test] = (S.loc[test] * w).sum(axis=1)
    return out, W


# ── judging ──────────────────────────────────────────────────────────────────
_SPY = {}


def bench(name, dates):
    if name not in _SPY:
        e = load(path("etf", f"{name}.json.gz"))
        _SPY[name] = pd.Series(e["a"], index=pd.to_datetime(np.array(e["t"]), unit="s").normalize()).dropna()
    s = _SPY[name]
    ds = sorted(set(dates))
    idx = s.index.searchsorted(pd.DatetimeIndex(ds), side="right") - 1
    m = pd.Series(s.values[idx], index=ds)
    return (m.shift(-1) / m - 1)


def port(d, sel, capw=False):
    """Monthly return of holding the selected rows (next month's return), after trading costs."""
    x = d[sel & d["r1"].notna()]
    if capw:
        w = x["mcap"] / x.groupby("date")["mcap"].transform("sum")
    else:
        w = 1 / x.groupby("date")["r1"].transform("size")
    ret = (x["r1"] * w).groupby(x["date"]).sum()
    # turnover: half the sum of absolute weight changes, per month
    W = pd.Series(w.values, index=pd.MultiIndex.from_arrays([x["date"], x["ticker"]])).unstack(fill_value=0)
    turn = W.diff().abs().sum(axis=1) / 2
    turn.iloc[0] = 1.0
    return ret - COST * 2 * turn.reindex(ret.index).fillna(1.0)


def stats(r, spy, ew):
    r = r.dropna()
    spy, ew = spy.reindex(r.index).fillna(0), ew.reindex(r.index).fillna(0)
    yrs = len(r) / 12
    g = lambda x: float((1 + x).prod() ** (1 / yrs) - 1)
    cum = (1 + r).cumprod()
    by_y = (1 + r).groupby(r.index.year).prod()
    return {"cagr": round(g(r), 4), "vs_spy": round(g(r) - g(spy), 4), "vs_ew": round(g(r) - g(ew), 4),
            "total": round(float(cum.iloc[-1] - 1), 3), "max_dd": round(float((cum / cum.cummax() - 1).min()), 3),
            "ahead_spy": round(float((by_y > (1 + spy).groupby(spy.index.year).prod()).mean()), 2),
            "sharpe": round(float(r.mean() / r.std() * np.sqrt(12)), 2)}


LABELS = {"Strong Buy": (9, 10), "Buy or better": (8, 10), "Hold": (4, 7), "Sell or worse": (1, 3)}
UNIV = {"all $10M+": lambda d: d["mcap"] >= 10e6,
        "$300M+": lambda d: (d["mcap"] >= 300e6) & (d["price"] >= 3),
        "$2B+": lambda d: d["mcap"] >= 2e9,
        "$10B+": lambda d: d["mcap"] >= 10e9}


def judge(d, col, label=None):
    """Bucket portfolios of a rating column (scored 1–10 among all $10M+ stocks each month)."""
    x = d[d[col].notna() & (d["date"].dt.year >= FIRST_TEST)].copy()
    x["sc"] = to_score(x.groupby("date")[col].rank(pct=True))
    spy = bench("SPY", x["date"])
    res = {}
    for un, fn in UNIV.items():
        u = fn(x)
        ew = port(x, u)
        row = {"ew_universe": stats(ew, spy, ew)}
        for lab, (lo, hi) in LABELS.items():
            s = u & x["sc"].between(lo, hi)
            row[lab] = stats(port(x, s), spy, ew)
            if un != "all $10M+":
                row[lab + " capw"] = stats(port(x, s, capw=True), spy, port(x, u, capw=True))
        res[un] = row
    v = x[x["fwd"].notna()]
    xr = v["fwd"] - v["spy_fwd"]
    res["beat_rate"] = {str(k): round(float(g), 3) for k, g in (xr > 0).groupby([v["date"], v["sc"]]).mean().groupby("sc").mean().items()}
    inv = UNIV["$300M+"](v)
    res["ic_inv"] = round(float(v[inv].groupby("date").apply(lambda z: z[col].corr(z["fwd"], method="spearman"),
                                                             include_groups=False).mean()), 4)
    res["share"] = {str(k): round(float(c), 3) for k, c in x["sc"].value_counts(normalize=True).sort_index().items()}
    if label:
        b = res["$300M+"]
        log(f"{label:24s} IC {res['ic_inv']:+.3f} | $300M+ BoB {b['Buy or better']['cagr']:+.1%} vs SPY {b['Buy or better']['vs_spy']:+.1%} "
            f"vs EW {b['Buy or better']['vs_ew']:+.1%} | SB vs SPY {b['Strong Buy']['vs_spy']:+.1%} | Sell {b['Sell or worse']['vs_ew']:+.1%} | "
            f"$2B+ BoB vs SPY {res['$2B+']['Buy or better']['vs_spy']:+.1%} | $10B+ BoB capw vs SPY {res['$10B+']['Buy or better capw']['vs_spy']:+.1%}")
    return res


def ship(S, dates, ref=None, weights=None):
    """The shipped rating from section scores (0–1, one row per stock-month): (composite, its
    percentile among the rows of each date, or among the ref rows, and score 1–10). A cap moves
    a stock below every stock of the capped level; the 1–10 scale is then re-cut so it keeps its
    bell shape, and the caps hold (scores above a cap are clipped to it)."""
    pct = (lambda x: x.groupby(dates).rank(pct=True)) if ref is None else (lambda x: pct_vs(x, [dates], ref))
    comb = sum(S[k] * w for k, w in (weights or SHIP).items())
    p = pct(comb)
    sc = pd.Series(to_score(p), index=S.index)
    cap = pd.Series(10, index=S.index)
    for rule, lo, mx in GATES:
        x = S[CORE].min(axis=1) if rule == "weakest" else S[rule]
        cap = cap.where(~(x < lo), np.minimum(cap, mx))
    final = pct(np.minimum(sc, cap) + p * 0.01)
    return comb, final, pd.Series(np.minimum(to_score(final), cap), index=S.index)


def breadth(d, comb, S, lo=0.15, hi=0.85):
    """Rating with the breadth rule: a stock whose weakest core section is in its sector's bottom
    15% can't rate above Buy (8); one whose strongest is in the top 15% can't rate below Sell (3)."""
    p = comb.groupby(d["date"]).rank(pct=True)
    sc = pd.Series(to_score(p), index=d.index)
    weak, strong = S[CORE].min(axis=1), S[CORE].max(axis=1)
    sc = sc.where(~(weak < lo), sc.clip(upper=8))
    sc = sc.where(~(strong > hi), sc.clip(lower=3))
    return sc + p * 0.01   # keeps the within-score order for ranking


def main_ship():
    """Only the shipped rating, from the cached section scores of a full run."""
    d = pd.read_parquet(path("v3_lab.parquet"))
    S = d[[c for c in d.columns if c.startswith("S_")]].rename(columns=lambda c: c[2:])
    comb, p, sc = ship(S, d["date"])
    d["ship"] = p
    out = json.load(open(OUT)) if os.path.exists(OUT) else {}
    out["ship"] = {"weights": SHIP, "gates": GATES, **judge(d, "ship", "ship")}
    d[["date", "ticker"]].assign(ship=p, comb=comb, score=sc).to_parquet(path("v3_ship.parquet"))
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1, default=float)
    log("wrote", OUT)


def main():
    if "--ship" in sys.argv and os.path.exists(path("v3_lab.parquet")):
        return main_ship()
    df = pd.read_parquet(path("panel.parquet"))
    df = df[universe(df)].reset_index(drop=True)
    df["r1"] = df["fwd1"]
    log(f"panel {len(df):,} rows, {df['date'].min().date()} → {df['date'].max().date()}")
    f, _ = verdict_inputs(df, company_years())
    d = data_points(df, f)
    ref = ((d["mcap"] >= 300e6) & (d["price"] >= 3)).fillna(False)
    P, S = score_sections(d, ref)
    cache = path("v3_lab.parquet")
    keep = ["date", "ticker", "sector", "mcap", "price", "r1", "fwd", "spy_fwd"]
    pd.concat([d[keep], S.add_prefix("S_"), P.add_prefix("P_")], axis=1).to_parquet(cache)

    out = {"sections": {k: [c for c, _ in v] for k, v in SECTIONS.items()}, "variants": {}}
    # each section alone: does it pick stocks?
    single = {}
    for s in S.columns:
        d["_c"] = S[s]
        single[s] = judge(d, "_c", f"section {s}")
    out["single"] = {s: {"ic_inv": v["ic_inv"], "bob_300m": v["$300M+"]["Buy or better"]} for s, v in single.items()}
    comb, p, sc = ship(S, d["date"])
    d["ship"] = p
    out["ship"] = {"weights": SHIP, "gates": GATES, **judge(d, "ship", "ship")}
    d[["date", "ticker"]].assign(ship=d["ship"], comb=comb, score=sc).to_parquet(path("v3_ship.parquet"))
    if "--ship" in sys.argv:
        with open(OUT, "w") as fh:
            json.dump(out, fh, indent=1, default=float)
        return
    for tgt_name, cols in (("t12", ["fwd"]), ("t3_12", ["fwd3", "fwd"])):
        y = target(d, ref, cols)
        for kind in ("ew", "icw", "lin", "gbm"):
            name = f"{kind}_{tgt_name}"
            if kind == "ew" and tgt_name != "t12":
                continue
            comb, W = walk(d, S, y, kind, ref)
            d[name] = comb
            out["variants"][name] = {"weights": W, **judge(d, name, name)}
            d[name + "_br"] = breadth(d, comb, S)
            out["variants"][name + "_br"] = judge(d, name + "_br", name + "_br")
            d[[name, name + "_br"]].to_parquet(path(f"v3_{name}.parquet"))
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1, default=float)
    log("wrote", OUT)


if __name__ == "__main__":
    main()
