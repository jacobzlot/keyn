"""
Does the live score's Estimate Revisions section predict returns? Yahoo keeps no estimate history,
so it went into the score (v3_lab.LIVE, 10%) untested; this tests it on the history Keyn stores
itself: the nightly analyst job's analyst_estimates table (jobs/analysts.py, one row per stock,
day and fiscal period) and price_daily.

  DATABASE_URL=… python -m research.score.revisions_check [--horizon 21] [--every 5]

Every `every` trading days with estimates: each stock's two data points as the score computes them
(research/score/export.estimate_revisions: 90-day EPS change of this and next fiscal year over
price; analysts revising up minus down in 30 days, over analysts), then its return over the next
`horizon` trading days. Reports the average rank correlation (IC) with that return, the share of
dates it was positive, and the return of the top fifth minus all covered stocks. Overlapping
horizons make the t-stat optimistic; treat under ~12 months of dates as too early to judge.
"""
import argparse

import numpy as np
import pandas as pd

import db


def load(conn):
    est = pd.read_sql(
        "SELECT symbol, day, period, eps_avg, eps_90d_ago, eps_analysts, up_30d, down_30d "
        "FROM analyst_estimates WHERE period IN ('0y', '+1y')", conn, parse_dates=["day"])
    px = pd.read_sql("SELECT symbol, day, close FROM price_daily WHERE day >= %(d)s", conn,
                     params={"d": est["day"].min().date()}, parse_dates=["day"])
    return est, px.pivot(index="day", columns="symbol", values="close").sort_index()


def points(e, price):
    """Per symbol on one day: rev90 and breadth, as in export.estimate_revisions."""
    e = e.assign(price=e["symbol"].map(price))
    e["rev"] = (e["eps_avg"] - e["eps_90d_ago"]) / e["price"]
    e["br"] = (e["up_30d"] - e["down_30d"]) / e["eps_analysts"].where(e["eps_analysts"] > 0)
    g = e.groupby("symbol")
    return pd.DataFrame({"rev90": g["rev"].mean(), "breadth": g["br"].mean()})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--horizon", type=int, default=21)
    ap.add_argument("--every", type=int, default=5)
    a = ap.parse_args()
    with db.connect() as conn:
        est, close = load(conn)
    days = [d for d in sorted(est["day"].unique()) if d in close.index]
    last = close.index[-1 - a.horizon] if len(close) > a.horizon else None
    days = [d for d in days[::a.every] if last is not None and d <= last]
    if not days:
        print("not enough history yet")
        return
    rows = []
    for d in days:
        i = close.index.get_loc(d)
        fwd = close.iloc[i + a.horizon] / close.iloc[i] - 1
        p = points(est[est["day"] == d], close.iloc[i])
        p["ret"] = fwd.reindex(p.index)
        p = p.replace([np.inf, -np.inf], np.nan).dropna(subset=["ret"])
        r = p.rank(pct=True)
        p["sec"] = r[["rev90", "breadth"]].mean(axis=1)
        out = {"day": d, "n": len(p)}
        for c in ("rev90", "breadth", "sec"):
            out[f"ic_{c}"] = p[c].corr(p["ret"], method="spearman")
            top = p[c] >= p[c].quantile(0.8)
            out[f"top_{c}"] = p.loc[top, "ret"].mean() - p["ret"].mean()
        rows.append(out)
    R = pd.DataFrame(rows).set_index("day")
    print(f"{len(R)} dates, {R.index[0].date()} → {R.index[-1].date()}, {R['n'].median():.0f} stocks a date, "
          f"next {a.horizon} trading days")
    for c in ("rev90", "breadth", "sec"):
        ic = R[f"ic_{c}"]
        t = ic.mean() / ic.std() * np.sqrt(len(ic)) if len(ic) > 1 and ic.std() > 0 else np.nan
        print(f"  {c:8s} IC {ic.mean():+.3f} (t {t:+.1f}, positive {np.mean(ic > 0):.0%})  "
              f"top fifth vs all {R[f'top_{c}'].mean():+.2%} per {a.horizon} days")


if __name__ == "__main__":
    main()
