"""
Large-cap KEYN index test: can a large-cap version of the KEYN Top Rated index beat the S&P 500?

  python -m research.score.large_cap_index

Universe each month-end: the 500 largest US companies (US GAAP, USD filers in the SEC extract at
BT_DATA/annual.parquet; foreign ADRs are left out because their market caps are often in local
currency). Within it, stocks are ranked by the walk-forward KEYN rating (quant_lab.parquet,
p_blend_1_12, never trained on the months it scores). Variants differ in how many are held and how
they are weighted. Monthly rebuild, daily dividend-adjusted prices, no trading costs.

Design is chosen on 2015-2021 only; 2022 onward is the holdout and decides whether it ships.
Writes data/large_cap_index_test.json.
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.fetch import load, path
from research.score.index_backtest import adj_series, COL

BT = os.environ.get("BT_DATA", "/var/tmp/keyn_bt")
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "large_cap_index_test.json")
TOP = 500
SPLIT = pd.Timestamp("2022-01-01")


def universe():
    o = pd.read_parquet(path("quant_lab.parquet"), columns=["date", "ticker", "mcap", COL]).dropna(subset=[COL, "mcap"])
    size = o.groupby("date").size()
    full = [d for d in size[size > 1000].index if (d + pd.offsets.MonthEnd(0) - d).days <= 4]
    o = o[o["date"].isin(full)]
    cik = {t["ticker"]: t["cik"] for t in load(path("tickers.json.gz"))}
    us = set(pd.read_parquet(os.path.join(BT, "annual.parquet"), columns=["cik"])["cik"].astype(int))
    o["cik"] = o["ticker"].map(cik)
    o = o[o["cik"].isin(us)]
    o = o.sort_values("mcap", ascending=False).drop_duplicates(["date", "cik"])   # one share class
    o["size_rank"] = o.groupby("date")["mcap"].rank(ascending=False)
    o = o[o["size_rank"] <= TOP].copy()
    o["pct"] = o.groupby("date")[COL].rank(pct=True)
    return o


def weights(g, how, cap):
    if how == "equal":
        w = pd.Series(1.0, index=g.index)
    else:   # by market cap, no stock above the cap
        w = g["mcap"].astype(float)
    w = w / w.sum()
    for _ in range(50):
        over = w > cap + 1e-12
        if not over.any():
            break
        ex = (w[over] - cap).sum()
        w[over] = cap
        w[~over] += ex * w[~over] / w[~over].sum()
    return w


def simulate(o, keep, how, cap, days, px, ret):
    forms = sorted(o["date"].unique())
    port = {}
    for d, g in o.groupby("date"):
        g = g[g["pct"] >= 1 - keep].set_index("ticker")
        if len(g) >= 10:
            port[d] = g
    forms = [d for d in forms if d in port]
    vals, fi, level, lv, held = None, 0, 100.0, [], []
    for k, t in enumerate(days):
        if vals is not None:
            r = ret.loc[t, vals.index]
            new = vals * (1 + r)
            level *= new.sum() / vals.sum()
            vals = new
        lv.append(level)
        if fi < len(forms) and t >= forms[fi]:
            g = port[forms[fi]]
            g = g.loc[[x for x in g.index if x in px.columns and pd.notna(px.at[t, x])]]
            vals = weights(g, how, cap) * level
            held.append(len(g))
            fi += 1
    return pd.Series(lv, index=days), int(np.median(held))


def stats(s, spy):
    def tot(x, a, b):
        x = x[(x.index >= a) & (x.index < b)]
        return x.iloc[-1] / x.iloc[0] - 1
    lo, hi = s.index[0], s.index[-1] + pd.Timedelta(days=1)
    yrs = (s.index[-1] - s.index[0]).days / 365.25
    ann = lambda x: (x.iloc[-1] / x.iloc[0]) ** (1 / yrs) - 1
    years = {}
    for y in range(s.index[0].year, s.index[-1].year + 1):
        a, b = pd.Timestamp(f"{y}-01-01") - pd.Timedelta(days=5), pd.Timestamp(f"{y + 1}-01-01")
        a = s.index[s.index <= pd.Timestamp(f"{y}-01-01")].max() if y > s.index[0].year else lo
        years[y] = [round(float(tot(s, a, b)), 4), round(float(tot(spy, a, b)), 4)]
    peak = s.cummax()
    return {"per_year": round(float(ann(s)), 4), "spy_per_year": round(float(ann(spy)), 4),
            "design_2015_21": round(float(tot(s, lo, SPLIT)), 4), "spy_design": round(float(tot(spy, lo, SPLIT)), 4),
            "holdout_2022": round(float(tot(s, s.index[s.index < SPLIT].max(), hi)), 4),
            "spy_holdout": round(float(tot(spy, spy.index[spy.index < SPLIT].max(), hi)), 4),
            "max_dd": round(float((s / peak - 1).min()), 4),
            "years_beat": int(sum(a > b for a, b in years.values())), "years": years}


def main():
    o = universe()
    spy_px = adj_series("SPY", "etf")
    days = spy_px.index[spy_px.index >= o["date"].min()][:-1]
    syms = sorted(o["ticker"].unique())
    px = pd.DataFrame({s: adj_series(s) for s in syms}).reindex(days).ffill()
    ret = (px / px.shift(1) - 1).fillna(0.0)
    spy = 100 * spy_px.reindex(days) / spy_px.reindex(days).iloc[0]
    variants = {}
    for keep in (0.1, 0.2, 0.3):
        for how, cap in (("equal", 1.0), ("cap", 0.05), ("cap", 0.10)):
            name = f"top {int(keep * 100)}% {'equal weight' if how == 'equal' else f'size weight, {int(cap * 100)}% cap'}"
            s, n = simulate(o, keep, how, cap, days, px, ret)
            variants[name] = dict(stats(s, spy), holdings=n)
            v = variants[name]
            print(f"{name:34s} n={n:3d}  {v['per_year']:.1%}/yr (S&P {v['spy_per_year']:.1%})  "
                  f"2015-21 {v['design_2015_21']:+.0%} vs {v['spy_design']:+.0%}  "
                  f"2022+ {v['holdout_2022']:+.0%} vs {v['spy_holdout']:+.0%}  maxDD {v['max_dd']:.0%}  "
                  f"beat {v['years_beat']}/{len(v['years'])} yrs", flush=True)
    with open(OUT, "w") as f:
        json.dump({"start": str(days[0].date()), "end": str(days[-1].date()), "universe": TOP,
                   "variants": variants}, f, indent=1)


if __name__ == "__main__":
    main()
