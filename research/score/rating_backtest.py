"""
How the Keyn Score has done, for the stock page: data/keyn_backtest.json.

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.v3_lab            (section scores, 2013 →)
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.v3_lab --ship     (the shipped score)
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.rating_backtest

Each month-end every stock of $10M+ and $0.50+ gets its section scores from data available then
and the shipped 1–10 score (v3_lab.SHIP, GATES). The portfolios hold what a buyer would: stocks of
$300M+ and $3+ with the label, equally weighted, rebalanced monthly after 0.3% trading costs each
way; a stock bought as a Buy or Strong Buy is held until its score drops a notch below the label
(HOLD). They are compared with the S&P 500 (SPY, dividends in) and, the fair yardstick for an
equal-weight pick, with owning every stock of that size equally. The data is survivorship-free:
stocks that later went bust or were taken over are in it (research/score/sharadar.py).
Also: how stocks of each score and size did over the next 12 months.
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.export import LARGE
from research.score.fetch import path
from research.score.v3_lab import FIRST_TEST, SHIP, bench, port

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_backtest.json")
# size tiers for the per-score outcomes (export.py tags each stock with its tier)
TIERS = [("Mega", 200e9), ("Large", 10e9), ("Mid", 2e9), ("Small", 300e6), ("Micro", 50e6), ("Nano", 0)]
GROUPS = {"Strong Buy": (9, 10), "Buy or better": (8, 10), "Hold": (4, 7), "Sell or worse": (1, 3), "Strong Sell": (1, 2)}
# buy labels are held until the score drops a notch below the label, as an owner would (selling a
# Strong Buy the month it slips to 8 costs turnover and, in the test, return: 2016–2026 Strong Buy
# +12.6%/yr held while 8+ vs +10.8% sold at once, ahead in 7 of 11 years)
HOLD = {"Strong Buy": 8, "Buy or better": 7}
PEERS = "All stocks $300M+"


def tier(mcap):
    return next((name for name, lo in TIERS if mcap >= lo), None) if pd.notna(mcap) else None


def by_score_tier(o):
    """Per size tier and score: how the next 12 months went (stocks scored that way each month)."""
    d = o.dropna(subset=["fwd", "spy12"]).copy()
    d["tier"] = d["mcap"].map(tier)
    out = {}
    for (t, sc), g in d.groupby(["tier", "sc"]):
        if len(g) < 300 or g["date"].nunique() < 24:
            continue
        out.setdefault(t, {})[str(int(sc))] = {
            "n": int(len(g)), "median": round(float(g["fwd"].median()), 4),
            "beat": round(float((g["fwd"] > g["spy12"]).mean()), 3),
            "p10": round(float(g["fwd"].quantile(0.1)), 4)}
    return out


def beat(d, col="ship", by="sc"):
    """Rank correlation with the next 12 months' return, and how often each score beat the S&P 500."""
    x = d.dropna(subset=["fwd"])
    xr = x["fwd"] - x["spy12"]
    ic = x.groupby("date").apply(lambda z: z[col].corr(z["fwd"], method="spearman"), include_groups=False)
    rate = (xr > 0).groupby([x["date"], x[by]]).mean().groupby(level=1).mean()
    return {"ic": round(float(ic.mean()), 4), "ic_pos": round(float((ic > 0).mean()), 3),
            "base_beat_rate": round(float((xr > 0).mean()), 4),
            "beat_rate": {str(int(k)): round(float(v), 4) for k, v in rate.items()}}


def outcomes(v):
    """Per label, over the next 12 months (stocks $300M+): how often a stock beat the typical
    stock of its size (the month's median), and how often it lost half its value or more."""
    v = v.dropna(subset=["fwd"])
    med = v.groupby("date")["fwd"].transform("median")
    out = {}
    for name, (lo, hi) in GROUPS.items():
        g = v[v["sc"].between(lo, hi)]
        out[name] = {"beat_peers": round(float((g["fwd"] > med[g.index]).groupby(g["date"]).mean().mean()), 3),
                     "halved": round(float((g["fwd"] <= -0.5).groupby(g["date"]).mean().mean()), 3),
                     "beat_spy": round(float((g["fwd"] > g["spy12"]).groupby(g["date"]).mean().mean()), 3)}
    sc = {}
    for k in sorted(v["sc"].unique()):
        g = v[v["sc"] == k]
        sc[str(int(k))] = {"beat_peers": round(float((g["fwd"] > med[g.index]).groupby(g["date"]).mean().mean()), 3),
                           "halved": round(float((g["fwd"] <= -0.5).groupby(g["date"]).mean().mean()), 3)}
    out["by_score"] = sc
    out["All"] = {"beat_peers": 0.5, "halved": round(float((v["fwd"] <= -0.5).groupby(v["date"]).mean().mean()), 3),
                  "beat_spy": round(float((v["fwd"] > v["spy12"]).groupby(v["date"]).mean().mean()), 3)}
    return out


def summary(ret, spy, peers):
    """Total, yearly return, yearly gap vs the S&P 500 and vs peers, years ahead, worst drop."""
    yrs = len(ret) / 12
    cagr = lambda r: float((1 + r).prod() ** (1 / yrs) - 1)
    year = lambda r: (1 + r).groupby(r.index.year).prod()
    cum = (1 + ret).cumprod()
    return {"total": round(float(cum.iloc[-1] - 1), 3), "cagr": round(cagr(ret), 4),
            "vs_spy_yr": round(cagr(ret) - cagr(spy), 4), "vs_peers_yr": round(cagr(ret) - cagr(peers), 4),
            "years_ahead": round(float((year(ret) > year(spy)).mean()), 2),
            "years_ahead_peers": round(float((year(ret) > year(peers)).mean()), 2),
            "max_dd": round(float((cum / cum.cummax() - 1).min()), 3)}


def held(o, sel, enter, stay):
    """Rows held under the rule: bought when the score reaches `enter`, kept while it is `stay`+."""
    out = np.zeros(len(o), bool)
    prev = set()
    for _, g in o[sel].groupby("date"):
        cur = set(g.loc[g["sc"] >= enter, "ticker"]) | (prev & set(g.loc[g["sc"] >= stay, "ticker"]))
        out[g.index[g["ticker"].isin(cur)]] = True
        prev = cur
    return pd.Series(out, index=o.index)


def main():
    o = pd.read_parquet(path("v3_lab.parquet"), columns=["date", "ticker", "mcap", "price", "r1", "fwd", "spy_fwd"])
    o = o.merge(pd.read_parquet(path("v3_ship.parquet")), on=["date", "ticker"])
    o = o[o["date"].dt.year >= FIRST_TEST].rename(columns={"spy_fwd": "spy12", "score": "sc"}).reset_index(drop=True)
    inv = ((o["mcap"] >= 300e6) & (o["price"] >= 3)).fillna(False)
    big = o[o.groupby("date")["mcap"].rank(ascending=False) <= LARGE].copy()
    big["dec"] = np.ceil(big.groupby("date")["ship"].rank(pct=True) * 10).clip(1, 10).astype(int)

    series = {k: port(o, held(o, inv, lo, HOLD[k]) if k in HOLD else inv & o["sc"].between(lo, hi))
              for k, (lo, hi) in GROUPS.items()}
    series[PEERS] = port(o, inv)
    ret = pd.DataFrame(series).dropna(how="all")
    ret["S&P 500"] = bench("SPY", o["date"]).reindex(ret.index)
    ret = ret[ret["S&P 500"].notna()].fillna(0)
    stats = {k: summary(ret[k], ret["S&P 500"], ret[PEERS]) for k in ret.columns}
    # the same labels among large caps ($10B+), weighted by market cap, vs the S&P 500
    b10 = (o["mcap"] >= 10e9).fillna(False)
    capw = {k: summary(port(o, b10 & o["sc"].between(lo, hi), capw=True).reindex(ret.index).fillna(0),
                       ret["S&P 500"], port(o, b10, capw=True).reindex(ret.index).fillna(0))
            for k, (lo, hi) in GROUPS.items() if k != "Strong Sell"}
    cum = (1 + ret).cumprod()
    start = ret.index[0] + pd.offsets.MonthEnd(0)   # formation dates are last trading days
    out = {
        "version": 3,
        "weights": SHIP,
        "period": f"{ret.index[0].year}–{ret.index[-1].year}",
        "stock_months": int(inv.sum()),
        **beat(o[inv]),
        "outcomes": outcomes(o[inv]),
        "large": {"n": LARGE, **beat(big, by="dec")},
        "large_capw": capw,
        "by_score_tier": by_score_tier(o),
        "portfolios": {
            "cost": 0.003, "universe": "$300M+ and $3+", "peers": PEERS, "hold": HOLD,
            "dates": [str(start.date())] + [str((d + pd.offsets.MonthEnd(0) + pd.offsets.MonthEnd(1)).date()) for d in ret.index],
            "growth": {k: [1.0] + [round(float(v), 4) for v in cum[k]] for k in cum.columns},
            "stats": stats,
        },
    }
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(pd.DataFrame(stats).T.to_string())
    print("large caps, cap-weighted:", {k: (v["cagr"], v["vs_spy_yr"], v["years_ahead"]) for k, v in capw.items()})
    print({k: out[k] for k in ("period", "ic", "ic_pos", "base_beat_rate", "beat_rate", "outcomes")})


if __name__ == "__main__":
    main()
