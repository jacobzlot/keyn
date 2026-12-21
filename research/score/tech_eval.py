"""
Scoring and evaluation helpers for technical-rating research (panel from research/score/tech_lab.py).

Universe each month: the 3,000 most traded stocks (median daily dollar volume, 3 months) at $3+,
split into Large (top 500), Mid (501-1,500) and Small (1,501-3,000), roughly the Russell 1000/2000 split.
Train 1999-2014, test 2015 on: weights are chosen on train only and reported on both.
"""
import os

import numpy as np
import pandas as pd

TECH = os.environ.get("TECH_DATA", "/var/tmp/keyn_tech")
SPLIT = pd.Timestamp("2015-01-01")
TIERS = (("Large", 0, 500), ("Mid", 500, 1500), ("Small", 1500, 3000))


def panel(first="1999-01-01"):
    d = pd.read_parquet(os.path.join(TECH, "panel.parquet"))
    d = d[d["date"] >= first].copy()
    # true month-ends only (a delisted stock's last day is not one)
    me = d.groupby(d["date"].dt.to_period("M"))["date"].transform("max")
    d = d[d["date"] == me]
    d = d[d.groupby("date")["date"].transform("size") >= 1000].copy()
    d["dvr"] = d.groupby("date")["dv63"].rank(ascending=False, method="first")
    d = d[d["dvr"] <= 3000].copy()
    d["tier"] = np.select([d["dvr"] <= 500, d["dvr"] <= 1500], ["Large", "Mid"], "Small")
    for f in ("f1", "f3", "f6", "f12"):
        x = d[f].clip(-0.95, 5)
        d["x" + f] = x - x.groupby(d["date"]).transform("median")   # excess over the typical stock
    return d


def xrank(d, col):
    """Cross-sectional percentile (0-1) within each month."""
    return d.groupby("date")[col].rank(pct=True)


def ic(d, score, fwd="f6", by=None):
    """Mean monthly Spearman rank correlation between score and the forward return."""
    keys = ["date"] + ([by] if by else [])
    t = d.dropna(subset=[score, fwd])
    s = t.groupby(keys).apply(lambda z: z[score].corr(z[fwd], method="spearman") if len(z) > 30 else np.nan,
                              include_groups=False)
    return s.groupby(level=1).mean() if by else s.mean()


def spread(d, score, fwd="f6", q=5):
    """Top-minus-bottom quintile of the score: mean of the monthly differences in forward excess return."""
    t = d.dropna(subset=[score, fwd]).copy()
    t = t[t.groupby("date")["date"].transform("size") >= 100]   # months whose window has ended
    t["q"] = t.groupby("date")[score].transform(lambda z: pd.qcut(z.rank(method="first"), q, labels=False))
    m = t.groupby(["date", "q"])["x" + fwd].mean().unstack()
    return m[q - 1] - m[0]


def report(d, scores, fwd="f6"):
    """IC table: score x (period, tier)."""
    rows = []
    for s in scores:
        r = {"score": s}
        for per, z in (("train", d[d["date"] < SPLIT]), ("test", d[d["date"] >= SPLIT])):
            r[per] = ic(z, s, fwd)
            for name, ic_ in ic(z, s, fwd, by="tier").items():
                r[f"{per}:{name}"] = ic_
            sp = spread(z, s, fwd)
            r[f"{per}:q5-q1"] = sp.mean()
        rows.append(r)
    return pd.DataFrame(rows).set_index("score").round(4)


def labels(d, score, fwd="f6"):
    """Forward excess return and beat rate by rating label (score already a pooled 1-5 rating)."""
    cuts = [0, 1.5, 2.5, 3.5, 4.5, 9]
    names = ["Strong Sell", "Sell", "Hold", "Buy", "Strong Buy"]
    t = d.dropna(subset=[score, fwd]).copy()
    t["label"] = pd.cut(t[score], cuts, labels=names, right=False)
    g = t.groupby("label", observed=True)
    return pd.DataFrame({"share": g.size() / len(t), "mean_x": g["x" + fwd].mean(), "median_x": g["x" + fwd].median(),
                         "beat": g["x" + fwd].apply(lambda z: (z > 0).mean()), "abs_mean": g[fwd].mean()}).round(4)


def compose(d, parts):
    """Weighted mean of monthly percentile ranks. parts: {column: weight}; negative weight = lower is better."""
    tot, w = 0, 0
    for c, wt in parts.items():
        p = xrank(d, c)
        p = 1 - p if wt < 0 else p
        tot = tot + abs(wt) * p.fillna(0.5)
        w += abs(wt)
    return tot / w


def scorecard(d, s, fwd="f6"):
    """One row: rank IC and mean top-minus-bottom quintile spread, train/test, by tier."""
    r = {}
    for per, z in (("tr", d[d["date"] < SPLIT]), ("te", d[d["date"] >= SPLIT])):
        r[f"{per}_ic"] = ic(z, s, fwd)
        r[f"{per}_sp"] = spread(z, s, fwd).mean()
        for name, _, _ in TIERS:
            zz = z[z["tier"] == name]
            r[f"{per}_ic_{name[0]}"] = ic(zz, s, fwd)
            r[f"{per}_sp_{name[0]}"] = spread(zz, s, fwd).mean()
    return r
