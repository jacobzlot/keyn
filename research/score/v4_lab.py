"""
KEYN Score v4: how much the rating moves from one day to the next, and how to make it steady.

  SCORE_DATA=/var/tmp/keyn_sf FREQ=D KEEP_SMALL=1 FIRST=2026-08-14 PANEL=panel_daily.parquet \
      python -m research.score.build                       # daily panel, last ~4 months
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.v4_lab           -> data/keyn_v4_lab.json

v3 rebuilt the rating from scratch every night: every stock ranked against every other, the 1–10
scale cut from that rank. A stock near a cut flipped on a 1% price move or a peer's, so about a
third of scores and a tenth of ratings changed each day. v4 keeps a 0–1000 point score that
carries over: each night it moves part of the way toward what that day's data says (more for a
big change, which only real news causes), and a rating changes only once the points are clear of
the band edge. This lab scores every day of the daily panel with v3, then replays the nightly
update with different settings and reports how often ratings change and how far they move.
"""
import json
import os
import sys

import numpy as np
import pandas as pd

from research.score.fetch import path
from research.score.stability import ALPHA, BUFFER, FAST, step

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_v4_lab.json")


def daily_sections():
    """v3 sections and composite for every day of the daily panel (cached)."""
    cache = path("v4_daily.parquet")
    if os.path.exists(cache) and "--fresh" not in sys.argv:
        return pd.read_parquet(cache)
    from research.score.model import universe, verdict_inputs
    from research.score.v2_lab import company_years
    from research.score.v3_lab import data_points, score_sections, ship
    df = pd.read_parquet(path("panel_daily.parquet"))
    df["sector"] = df["sector"].fillna("Other")
    ref = universe(df)
    f, _ = verdict_inputs(df, company_years())
    d = data_points(df, f)
    peers = ((d["mcap"] >= 300e6) & (d["price"] >= 3)).fillna(False)
    P, S = score_sections(d, peers)
    comb, pct, score = ship(S, d["date"], ref=ref)
    out = pd.concat([d[["date", "ticker", "sector", "mcap", "price", "days_since_q"]].reset_index(drop=True),
                     S.add_prefix("S_").reset_index(drop=True)], axis=1)
    out["ref"] = ref.to_numpy()
    out["comb"], out["pct"], out["s"] = comb.to_numpy(), pct.to_numpy(), score.to_numpy()
    out.to_parquet(cache)
    return out


def churn(x, col, lab):
    """Day-over-day change of a 1–10 column (and of points, if given) per stock."""
    x = x.sort_values(["ticker", "date"])
    prev = x.groupby("ticker")[col].shift()
    m = prev.notna()
    a, b = prev[m], x.loc[m, col]
    grp = lambda s: pd.cut(s, [0, 2, 3, 7, 8, 10], labels=False)
    days = x.loc[m, "date"]
    by_day = lambda s: float(s.groupby(days).mean().mean())
    out = {"score_changed": by_day(a != b), "rating_changed": by_day(grp(a) != grp(b)),
           "sell_to_buy": int(((a <= 3) & (b >= 8)).sum() + ((a >= 8) & (b <= 3)).sum()),
           "moved_2plus": by_day((a - b).abs() >= 2)}
    sb = a >= 9
    out["strong_buy_left"] = by_day((b < 9)[sb]) if sb.any() else None
    # over the whole window: how many times a stock's rating label changed
    lab_ = grp(x[col])
    flips = (lab_ != lab_.groupby(x["ticker"]).shift()) & m
    out["label_changes_per_stock"] = float(flips.groupby(x["ticker"]).sum().mean())
    out["share_10"] = float((x[col] == 10).mean())
    out["share_9_10"] = float((x[col] >= 9).mean())
    out["share_1_2"] = float((x[col] <= 2).mean())
    print(f"{lab:34s} score Δ {out['score_changed']:6.1%}  rating Δ {out['rating_changed']:6.2%}  2+ pts {out['moved_2plus']:5.2%}  "
          f"SB left {out['strong_buy_left'] or 0:5.1%}  flips/stock {out['label_changes_per_stock']:.2f} over the window  "
          f"Sell<->Buy {out['sell_to_buy']}  10s {out['share_10']:.1%} 9-10 {out['share_9_10']:.1%}", flush=True)
    return out


def replay(x, **kw):
    """Run the nightly update over the daily panel, stock by stock, in date order."""
    x = x.sort_values(["date", "ticker"]).reset_index(drop=True)
    days = np.sort(x["date"].unique())
    state = {}
    pts, rat = np.empty(len(x)), np.empty(len(x), dtype=int)
    for dd in days:
        idx = np.flatnonzero(x["date"].to_numpy() == dd)
        for i, t, raw in zip(idx, x["ticker"].to_numpy()[idx], x["pct"].to_numpy()[idx] * 1000):
            p, r = step(state.get(t), raw, gap=1, **kw)
            state[t] = (p, r)
            pts[i], rat[i] = p, r
    return x.assign(points=pts, s4=rat)


def monthly():
    """Does carrying the points over cost accuracy? The 2016–2026 monthly backtest, judged on the
    ratings as v3 gives them and as the v4 update leaves them at each month-end (21 trading days of
    carry-over: what the daily update keeps of a month-old reading, plus the band buffer)."""
    from research.score.model import universe, verdict_inputs
    from research.score.v2_lab import company_years
    from research.score.v3_lab import (FIRST_TEST, LABELS, UNIV, bench, data_points, port, score_sections,
                                       ship, stats)
    cache = path("v4_monthly.parquet")
    if os.path.exists(cache) and "--fresh" not in sys.argv:
        d = pd.read_parquet(cache)
    else:
        df = pd.read_parquet(path("panel.parquet"))
        df = df[universe(df)].reset_index(drop=True)
        df["r1"] = df["fwd1"]
        f, _ = verdict_inputs(df, company_years())
        d = data_points(df, f)
        ref = ((d["mcap"] >= 300e6) & (d["price"] >= 3)).fillna(False)
        P, S = score_sections(d, ref)
        comb, pct, sc = ship(S, d["date"])
        d = d[["date", "ticker", "sector", "mcap", "price", "r1", "fwd", "spy_fwd"]].assign(pct=pct, s=sc)
        d.to_parquet(cache)
    out = {}
    spy = None
    for name, kw in [("v3", None), ("v4 buffer 10", dict(alpha=ALPHA, fast=FAST, buffer=10)),
                     ("v4 (shipped, buffer 15)", dict(alpha=ALPHA, fast=FAST, buffer=BUFFER)),
                     ("v4 buffer 20", dict(alpha=ALPHA, fast=FAST, buffer=20))]:
        x = d.sort_values(["date", "ticker"]).reset_index(drop=True)
        if kw:
            state, rat = {}, np.empty(len(x), dtype=int)
            dates = x["date"].to_numpy()
            last = None
            for dd in np.unique(dates):
                idx = np.flatnonzero(dates == dd)
                for i, t, raw in zip(idx, x["ticker"].to_numpy()[idx], x["pct"].to_numpy()[idx] * 1000):
                    # a stock missing last month starts afresh, as a new listing would
                    prev = state.get(t)
                    prev = prev[1:] if prev and prev[0] == last else None
                    p, r = step(prev, raw, gap=21, **kw)
                    state[t] = (dd, p, r)
                    rat[i] = r
                last = dd
            x["sc"] = rat
        else:
            x["sc"] = x["s"]
        x = x[x["date"].dt.year >= FIRST_TEST]
        spy = bench("SPY", x["date"]) if spy is None else spy
        row = {}
        for un in ("$300M+", "$2B+", "$10B+"):
            u = UNIV[un](x)
            ew = port(x, u)
            for lab, (lo, hi) in LABELS.items():
                sel = u & x["sc"].between(lo, hi)
                row[f"{un} {lab}"] = stats(port(x, sel), spy, ew)
        out[name] = row
        b = row["$300M+ Buy or better"]
        sb = row["$300M+ Strong Buy"]
        print(f"{name:24s} $300M+ Buy or better {b['cagr']:+.2%}/yr (vs S&P {b['vs_spy']:+.2%}, vs equal-weight {b['vs_ew']:+.2%})  "
              f"Strong Buy {sb['cagr']:+.2%}  Sell or worse vs EW {row['$300M+ Sell or worse']['vs_ew']:+.2%}  "
              f"$10B+ Buy or better {row['$10B+ Buy or better']['cagr']:+.2%}", flush=True)
    return out



def main():
    if "--monthly" in sys.argv:
        res = json.load(open(OUT)) if os.path.exists(OUT) else {}
        res["monthly_backtest"] = monthly()
        with open(OUT, "w") as fh:
            json.dump(res, fh, indent=1, default=float)
        return
    x = daily_sections()
    x = x[x["pct"].notna()]
    print(f"{len(x):,} stock-days, {x['date'].nunique()} days, {x['ticker'].nunique()} stocks", flush=True)
    res = {"days": int(x["date"].nunique()), "stocks": int(x["ticker"].nunique()), "variants": {}}
    res["v3"] = churn(x, "s", "v3 (rebuilt nightly)")
    # what drives it: each section's day-over-day move (percentile points)
    xs = x.sort_values(["ticker", "date"])
    secs = [c for c in x.columns if c.startswith("S_")]
    dmove = {c[2:]: float((xs[c] - xs.groupby("ticker")[c].shift()).abs().mean() * 100) for c in secs}
    dmove["composite rank"] = float((xs["pct"] - xs.groupby("ticker")["pct"].shift()).abs().mean() * 100)
    res["daily_move_pct_points"] = {k: round(v, 2) for k, v in dmove.items()}
    print("average daily move, percentile points:", res["daily_move_pct_points"], flush=True)
    # hysteresis alone (no carry-over): does the flicker at the band edges explain most of it?
    grid = [dict(alpha=1.0, fast=None, buffer=b) for b in (0, 10, 20)]
    grid += [dict(alpha=a, fast=fz, buffer=b) for a in (0.1, 0.15, 0.25) for fz in ((60, 300), (100, 400)) for b in (0, 10, 15)]
    for kw in grid:
        name = f"alpha {kw['alpha']} fast {kw['fast']} buffer {kw['buffer']}"
        y = replay(x, **kw)
        res["variants"][name] = {**kw, **churn(y, "s4", name),
                                 "rank_corr_with_v3": float(y.groupby("date").apply(lambda z: z["points"].corr(z["pct"], method="spearman"),
                                                                                     include_groups=False).mean())}
    with open(OUT, "w") as fh:
        json.dump(res, fh, indent=1, default=float)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
