"""
KEYN Top Rated index, backtested daily: US stocks rated Strong Buy (9–10), held until their rating
falls below 7, weighted by market cap with no stock above jobs/keyn_index.MAX_WEIGHT
(jobs/keyn_index.pick, BUY and HOLD).

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.v3_lab --ship   (the Keyn Score each month, 2013 →)
  SCORE_DATA=/var/tmp/keyn_sf SF_MCAP=… python -m research.score.index_backtest --caps   (choose MAX_WEIGHT)
  SCORE_DATA=/var/tmp/keyn_sf SF_MCAP=… python -m research.score.index_backtest

At each month-end the Keyn Score (research/score/v3_lab.py: section scores from data available
then, fixed weights) scores every stock, any size, from 2016. A stock is bought when it is rated 9 or more and sold at the first month-end it is rated 6 or
less; between rebuilds weights drift with daily dividend-adjusted prices. A company with several
share classes counts once: the best-rated class, then the larger. The data is survivorship-free
(research/score/sharadar.py): a stock delisted mid-month takes its delisting penalty (−30% for
bankruptcy or a forced delisting, none for a takeover) and is then held as cash until the next
rebuild. No trading costs in the levels: it is an index, not a fund; --caps and --turnover also
report the yearly return after 0.3% per dollar traded.

--caps runs the same test at every weight cap in CAPS and writes data/keyn_index_caps.json.
--turnover runs the rule variants in VARIANTS (when to buy and sell, how often to rebuild, how far a
weight may drift, which stocks, how to weight them) and writes data/keyn_index_turnover.json.
SF_MCAP: a month-end Sharadar market-cap file (ticker, ym, marketcap; from the DAILY table), used
instead of SEC share count × price, which some filings misstate (then MIN_TURNOVER is not needed).
The published files are built with it.

Result (Dec 2026, Keyn Score v3, Sharadar market caps, 2016–2026, S&P 500 14.6%/yr): buying at 9
and holding to 7 made 17.2%/yr before costs and 17.0% after, trading 0.8× a year, ahead of the S&P
500 in 82% of years and both before and after 2022 (+1.8% and +3.6%/yr). The old rule (buy at 8,
sell at 7 or lower) made 15.7% (14.6% after costs) at 3.1× a year; buying at 8 and holding to 7,
16.3%. Drift bands and quarterly rebuilds added little; a 9% cap is within 0.1%/yr of the best.
(On the earlier v2 rating the same rule made 16.6%/16.1%.)
"""
import json
import os
import sys

import numpy as np
import pandas as pd

from research.score.export import to_score
from research.score.fetch import load, path
from jobs.keyn_index import BUY, HOLD, MAX_WEIGHT, MIN_MEMBERS, pick

DATA = os.path.join(os.path.dirname(__file__), "..", "..", "data")
OUT = os.path.join(DATA, "keyn_index.json")
CAPS_OUT = os.path.join(DATA, "keyn_index_caps.json")
TURN_OUT = os.path.join(DATA, "keyn_index_turnover.json")
SRC, COL = "v3", "ship"      # v3_ship.parquet with v3_lab.parquet's size columns
CAPS = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10, 0.12, 0.15, 0.20, 0.25, 1.0]
COST = 0.003          # per dollar bought or sold, for the after-cost figure only
# Market cap here is SEC share count × price, and some filings misstate the count by 1,000× or more
# (TBLA at $500B+ in 2026, GOOG at $28T for three months). A stock whose average daily trading is
# under this share of its market cap is left out that month: real companies of any size trade far
# more (median 0.6% a day for $10B+ stocks). Live, market caps come from quotes and need no check.
MIN_TURNOVER = 5e-4
SPLIT = pd.Timestamp("2022-01-01")
SF_MCAP = os.environ.get("SF_MCAP")
# Rule variants: buy (score to join), sell (held while rated this or more), every (rebuild every n
# month-ends), band (a held stock keeps its drifted weight while within this share of its target),
# min_cap (stocks this size or more), tilt (weight = market cap × tilt[score]). {} is the live rule.
VARIANTS = {
    "live: buy 9, hold to 7": {},
    "old: buy 8, sell at 7": {"buy": 8, "sell": 8},
    "buy 8, hold to 7": {"buy": 8, "sell": 7},
    "buy 8, hold to 6": {"buy": 8, "sell": 6},
    "buy 8, quarterly": {"buy": 8, "sell": 8, "every": 3},
    "buy 8, band 25%": {"buy": 8, "sell": 8, "band": 0.25},
    "buy 8, band 50%": {"buy": 8, "sell": 8, "band": 0.5},
    "buy 8, hold to 7, band 25%": {"buy": 8, "sell": 7, "band": 0.25},
    "Strong Buy only": {"buy": 9, "sell": 9},
    "buy 9, hold to 8": {"buy": 9, "sell": 8},
    "buy 9, hold to 7, band 25%": {"band": 0.25},
    "buy 9, hold to 7, quarterly": {"every": 3},
    "buy 8, tilt 1/2/3": {"buy": 8, "sell": 8, "tilt": {8: 1, 9: 2, 10: 3}},
    "buy 8, hold to 7, tilt 1/1/2/3": {"buy": 8, "sell": 7, "tilt": {7: 1, 8: 1, 9: 2, 10: 3}},
    "$10B+, buy 8, sell at 7": {"min_cap": 10e9, "buy": 8, "sell": 8},
    "$10B+, buy 8, hold to 7": {"min_cap": 10e9, "buy": 8, "sell": 7},
    "$10B+, buy 9, hold to 7": {"min_cap": 10e9},
}


def adj_series(sym, folder="prices"):
    d = load(path(folder, f"{sym}.json.gz"))
    if not d or not d.get("t"):
        return None
    s = pd.Series(d["a"], index=pd.to_datetime(np.array(d["t"]), unit="s").normalize(), dtype=float).dropna()
    return s[~s.index.duplicated(keep="last")]


def ratings():
    """Month-end rows of every rated stock with a believable market cap: date, ticker, pct, sc,
    mcap, co."""
    if SRC == "v3":
        o = pd.read_parquet(path("v3_lab.parquet"), columns=["date", "ticker", "mcap", "price"])
        o = o.merge(pd.read_parquet(path("v3_ship.parquet"), columns=["date", "ticker", COL]), on=["date", "ticker"])
        o = o[o["date"].dt.year >= 2016].dropna(subset=[COL])
    else:
        o = pd.read_parquet(path(SRC), columns=["date", "ticker", "mcap", "price", COL]).dropna(subset=[COL])
    size = o.groupby("date").size()
    full = [d for d in size[size > 1000].index if (d + pd.offsets.MonthEnd(0) - d).days <= 4]
    o = o[o["date"].isin(full)].copy()   # full month-end cross-sections only
    o["pct"] = o.groupby("date")[COL].rank(pct=True)
    o["sc"] = to_score(o["pct"])          # rated against every stock, as live
    cik = {t["ticker"]: t["cik"] for t in load(path("tickers.json.gz"))}
    o["co"] = o["ticker"].map(cik).fillna(o["ticker"])
    if SF_MCAP:
        m = pd.read_parquet(SF_MCAP, columns=["ticker", "ym", "marketcap"])
        o["ym"] = o["date"].dt.to_period("M").astype(str)
        o = o.drop(columns="mcap").merge(m.rename(columns={"marketcap": "mcap"}), on=["ticker", "ym"], how="left")
        return o[o["mcap"] > 0]
    dv = pd.read_parquet(path("panel.parquet"), columns=["date", "ticker", "dollar_vol"])   # log $ a day
    o = o.merge(dv, on=["date", "ticker"], how="left")
    return o[(o["mcap"] > 0) & (np.exp(o["dollar_vol"]) >= MIN_TURNOVER * o["mcap"])]


def market(o):
    """Daily trading days, prices and returns of every stock that could be held, with delisting
    penalties applied on the first day after a delisted stock's last trade."""
    cand = o[o["sc"] >= min(v.get("sell", HOLD) for v in VARIANTS.values())]
    spy = adj_series("SPY", "etf")
    first = cand["date"].min()
    days = spy.index[spy.index >= first][:-1]   # the newest bar can be a partial day
    syms = sorted(cand["ticker"].unique())
    px = pd.DataFrame({s: adj_series(s) for s in syms}).reindex(days)
    seen = px.notna()
    px = px.ffill()
    ret = (px / px.shift(1) - 1).fillna(0.0)
    meta = {t["ticker"]: t for t in load(path("tickers.json.gz"))}
    for s in syms:
        m = meta.get(s) or {}
        if not m.get("delisted") or not m.get("delist_pen"):
            continue
        last = seen[s][seen[s]].index.max() if seen[s].any() else None
        after = days[days > last] if last is not None else []
        if len(after):
            ret.at[after[0], s] = m["delist_pen"]
    return days, px, ret, spy


def members(g, held, cap, rule):
    """The month's members [(symbol, score, weight)] under a rule (see VARIANTS); held: symbols
    in the portfolio going in."""
    if rule.get("min_cap"):
        g = g[g["mcap"] >= rule["min_cap"]]
    tilt = rule.get("tilt")
    size = g["mcap"] * g["sc"].map(tilt).fillna(0) if tilt else g["mcap"]
    return pick(list(zip(g["ticker"], g["pct"], g["sc"], size, g["co"])), cap, held,
                rule.get("buy", BUY), rule.get("sell", HOLD))


def simulate(o, days, px, ret, cap, rule=None):
    """Daily levels (100 at the start), turnover per rebuild, and the last holdings."""
    rule = rule or {}
    groups = dict(list(o.groupby("date")))
    forms = sorted(groups)[::rule.get("every", 1)]
    band = rule.get("band", 0.0)
    level, lv, vals, fi, turn = 100.0, [], None, 0, []
    held_sc = {}
    for k, t in enumerate(days):
        if k and vals is not None:
            new = vals * (1 + ret.loc[t, vals.index])
            level *= new.sum() / vals.sum()
            vals = new
        lv.append(level)
        if fi < len(forms) and t >= forms[fi]:      # month-end close: rebuild from that day's ratings
            held = set(vals.index[vals > 0]) if vals is not None else set()
            mem = [m for m in members(groups[forms[fi]], held, cap, rule)
                   if m[0] in px.columns and pd.notna(px.at[t, m[0]])]
            fi += 1
            if len(mem) < MIN_MEMBERS:
                continue
            w = pd.Series({m[0]: m[2] for m in mem})
            w = w / w.sum()
            old = vals / vals.sum() if vals is not None else pd.Series(dtype=float)
            if band and len(old):
                o_ = old.reindex(w.index).fillna(0.0)
                keep = (o_ > 0) & ((o_ - w).abs() <= band * w)
                w = w.where(~keep, o_)
                w = w / w.sum()
            turn.append((t, float(w.sub(old, fill_value=0).abs().sum()) if vals is not None else 1.0))
            vals = w.copy()
            held_sc = {m[0]: m[1] for m in mem}
    return pd.Series(lv, index=days), turn, vals / vals.sum(), held_sc


def stats(lv, sp, turn):
    yrs = (lv.index[-1] - lv.index[0]).days / 365.25
    cagr = (lv.iloc[-1] / lv.iloc[0]) ** (1 / yrs) - 1
    spy_cagr = (sp.iloc[-1] / sp.iloc[0]) ** (1 / yrs) - 1
    r = lv.pct_change().dropna()
    cost = pd.Series(1.0, index=lv.index)
    for t, x in turn:
        cost[cost.index >= t] *= 1 - COST * x
    net = lv * cost
    by_y = lv.groupby(lv.index.year).last() / lv.groupby(lv.index.year).first() - 1
    sp_y = sp.groupby(sp.index.year).last() / sp.groupby(sp.index.year).first() - 1

    def part(a, b=None):
        x = lv[(lv.index >= a) & ((lv.index < b) if b is not None else True)]
        y = sp[(sp.index >= a) & ((sp.index < b) if b is not None else True)]
        n = (x.index[-1] - x.index[0]).days / 365.25
        return round((x.iloc[-1] / x.iloc[0]) ** (1 / n) - (y.iloc[-1] / y.iloc[0]) ** (1 / n), 4)

    return {
        "cagr": round(cagr, 4), "vs_spy_yr": round(cagr - spy_cagr, 4),
        "cagr_after_costs": round((net.iloc[-1] / net.iloc[0]) ** (1 / yrs) - 1, 4),
        "max_dd": round(float((lv / lv.cummax() - 1).min()), 3),
        "sharpe": round(float(r.mean() / r.std() * np.sqrt(252)), 2),
        "years_ahead": round(float((by_y > sp_y).mean()), 2),
        "turnover_yr": round(sum(x for _, x in turn[1:]) / yrs, 2),
        "vs_spy_to_2021": part(lv.index[0], SPLIT), "vs_spy_2022_on": part(SPLIT),
    }


def main():
    o = ratings()
    days, px, ret, spy = market(o)
    sp = 100.0 * spy.reindex(days).ffill() / spy.reindex(days).ffill().iloc[0]
    if "--turnover" in sys.argv:
        res = {"mcap": "Sharadar" if SF_MCAP else "SEC shares x price"}
        for name, rule in VARIANTS.items():
            lv, turn, w, _ = simulate(o, days, px, ret, MAX_WEIGHT, rule)
            res[name] = s = {**stats(lv, sp, turn), "holdings": len(w), "rule": rule}
            print(f"{name:28s} " + " ".join(f"{k} {v}" for k, v in s.items() if k != "rule"), flush=True)
        yrs = (days[-1] - days[0]).days / 365.25
        res["S&P 500"] = {"cagr": round(float((sp.iloc[-1] / sp.iloc[0]) ** (1 / yrs) - 1), 4)}
        with open(TURN_OUT, "w") as f:
            json.dump(res, f, indent=1, default=str)
        return
    if "--caps" in sys.argv:
        res = {}
        for cap in CAPS:
            lv, turn, w, _ = simulate(o, days, px, ret, cap)
            res[f"{cap:.2f}"] = s = {**stats(lv, sp, turn), "holdings": len(w), "top_weight": round(float(w.max()), 4)}
            print(f"cap {cap:5.0%}: " + " ".join(f"{k} {v}" for k, v in s.items()), flush=True)
        res["S&P 500"] = {"cagr": round(float((sp.iloc[-1] / sp.iloc[0]) ** (365.25 / (days[-1] - days[0]).days) - 1), 4)}
        with open(CAPS_OUT, "w") as f:
            json.dump(res, f, indent=1)
        return
    lv, turn, w, sc = simulate(o, days, px, ret, MAX_WEIGHT)
    out = {
        "start": str(days[0].date()), "last_formed": str(turn[-1][0].date()),
        "dates": [str(d.date()) for d in days],
        "index": [round(float(x), 3) for x in lv],
        "spy": [round(float(x), 3) for x in sp],
        "holdings": [{"symbol": s, "weight": round(float(w[s]), 6), "score": int(sc[s])} for s in w.sort_values(ascending=False).index],
    }
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    s = stats(lv, sp, turn)
    print(f"{days[0].date()} → {days[-1].date()}: index {s['cagr']:.1%}/yr ({s['vs_spy_yr']:+.1%} vs S&P 500), "
          f"{len(w)} holdings, top weight {w.max():.1%}, cap {MAX_WEIGHT:.0%}")


if __name__ == "__main__":
    main()
