"""
Fit the Moat Size and Moat Direction rules on research/moat/panel.parquet (backtest.py).

Production has no numpy, so the rule is a weighted average of percentile ranks
(each signal ranked against every company that year), which moat_score.py can
compute in plain Python. Weights are fitted on 2012-2016 and checked on 2017-2021.

  python -m research.moat.model
"""
import json
import os

import numpy as np
import pandas as pd

from research.moat.backtest import OUT, ic
from research.score.fetch import path

# signal -> sign (+1: higher is a stronger moat)
SIGNALS = {
    "ret_gap": 1, "ret_med": 1, "above": 1, "ret_min": 1,           # lasting returns
    "gm_gap": 1, "adv": 1,                                           # pricing power
    "cost_gap": 1, "sga_gap": -1,                                    # cost edge
    "defrev": 1, "rev_down": -1, "om_dd": -1,                        # lock-in / steadiness
    "share": 1, "lev": 1, "d_share": 1,                              # scale
    "n_years": 1,
}
TRAIN, TEST = (2012, 2016), (2017, 2021)
FIT = path("moat", "fit.json")


def ranked(df, cols):
    R = pd.DataFrame(index=df.index)
    for c in cols:
        R[c] = df.groupby("fy")[c].rank(pct=True)
        if SIGNALS.get(c, 1) < 0:
            R[c] = 1 - R[c]
    return R


def v1_like(F):
    """The current score's rules, rebuilt from the panel signals (for comparison)."""
    pts, mx = pd.Series(0.0, index=F.index), pd.Series(0.0, index=F.index)
    m = F.ret_med
    pts += np.select([m < .08, m < .12, m < .20], [0, 1, 2], 3) * m.notna(); mx += 3 * m.notna()
    a = F.above
    pts += np.select([(a == 1) & (F.n_years >= 7), a >= .6], [2, 1], 0); mx += 2
    g = F.om_gap
    pts += np.select([g >= .08, g >= -.02], [2, 1], 0) * g.notna(); mx += 2 * g.notna()
    s = F.share_rank.notna()
    pts += ((F.share_rank <= 3) | (F.share >= .15)).astype(float) * s; mx += s
    lk = F.defrev >= .25
    pts += (F.defrev >= .4).astype(float) * lk; mx += lk
    d = F.om_dd.notna()
    pts += (F.om_dd <= .03).astype(float) * d; mx += d
    return (pts / mx * 10).round().where(F.n_years >= 5)


def fit_weights(R, y):
    """Least squares on ranks (missing = 0.5), weights clipped at 0 and refitted."""
    cols = list(R.columns)
    X = R[cols].fillna(0.5).values - 0.5
    while True:
        w, *_ = np.linalg.lstsq(X, y - y.mean(), rcond=None)
        neg = [c for c, v in zip(cols, w) if v <= 0]
        if not neg:
            return dict(zip(cols, w / w.sum()))
        cols = [c for c in cols if c not in neg]
        X = R[cols].fillna(0.5).values - 0.5


def score(R, w):
    """Weighted average over the signals a company has (weights renormalised)."""
    num = sum(R[c].fillna(0) * v for c, v in w.items())
    den = sum(R[c].notna() * v for c, v in w.items())
    return num / den


def main():
    F = pd.read_parquet(OUT)
    F["cost_gap"] = F.om_gap - F.gm_gap
    F = F[F.fy.between(2008, 2026)]
    R = ranked(F, list(SIGNALS))
    F["v1"] = v1_like(F)
    T = F[F.fy.between(TRAIN[0], TEST[1]) & F.fut_ret.notna()].copy()
    tr = T.fy.between(*TRAIN)
    te = T.fy.between(*TEST)
    y = T.groupby("fy").fut_gap.rank(pct=True)
    yv = y[tr].fillna(0.5).values
    print(f"train {tr.sum()} rows, test {te.sum()} rows")

    best = {}
    for name, cols in {
        "returns only": ["ret_gap", "ret_med", "above", "ret_min"],
        "all": list(SIGNALS),
        "all - n_years": [c for c in SIGNALS if c != "n_years"],
    }.items():
        w = fit_weights(R.loc[T.index[tr], cols], yv)
        T["s_" + name] = score(R.loc[T.index], w)
        print(f"\n{name}: test IC fut_gap {ic(T[te], 's_' + name, 'fut_gap'):.3f}  "
              f"fut_above {ic(T[te], 's_' + name, 'fut_above'):.3f}  fut_ret {ic(T[te], 's_' + name, 'fut_ret'):.3f}")
        print("  weights", {k: round(v, 3) for k, v in sorted(w.items(), key=lambda kv: -kv[1])})
        best[name] = w
    print(f"\nv1 (current): test IC fut_gap {ic(T[te], 'v1', 'fut_gap'):.3f}  fut_above {ic(T[te], 'v1', 'fut_above'):.3f}"
          f"  coverage {T.loc[te, 'v1'].notna().mean():.2f}")

    # durability: given today's returns, which signals predict returns that hold up better?
    # partial rank correlation with future excess returns, holding today's returns fixed
    def partial(c, target):
        out = []
        for _, g in T.assign(_s=R.loc[T.index, c]).groupby("fy"):
            g = g[["_s", "ret_gap", target]].dropna()
            if len(g) < 50 or g._s.nunique() < 3:
                continue
            x, s_, y_ = (g[k].rank(pct=True).values for k in ("ret_gap", "_s", target))
            X = np.c_[np.ones_like(x), x, x ** 2]
            rs = s_ - X @ np.linalg.lstsq(X, s_, rcond=None)[0]
            ry = y_ - X @ np.linalg.lstsq(X, y_, rcond=None)[0]
            out.append(np.corrcoef(rs, ry)[0, 1])
        return np.mean(out) if out else np.nan
    print("\ndurability: partial IC with future excess returns, holding today's returns fixed")
    print(f"  {'signal':9s} {'fut_gap':>8s} {'fut_above':>9s} {'direction':>9s}")
    for c in SIGNALS:
        print(f"  {c:9s} {partial(c, 'fut_gap'):8.3f} {partial(c, 'fut_above'):9.3f} {partial(c, 'dir_target'):9.3f}")
    # how well it works with a short record (recent IPOs)
    k = "s_all"
    for lo, hi in ((2, 3), (4, 5), (6, 10)):
        m = te & T.n_years.between(lo, hi)
        print(f"  {lo}-{hi} years of history: n={m.sum()}, IC fut_gap {ic(T[m], k, 'fut_gap'):.3f}")
    json.dump({"weights": best["all"]}, open(FIT, "w"), indent=1)
    T.to_parquet(path("moat", "scored.parquet"))


if __name__ == "__main__":
    main()
