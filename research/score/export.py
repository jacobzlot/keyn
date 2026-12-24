"""
Score the latest day with the shipped KEYN Score (research/score/v3_lab.py: SHIP, GATES) and
write data/score.json for the stock page.

  python -m research.score.export

Every data point is ranked against the stock's sector peers ($300M+, $3+; momentum and risk
against the whole market), each section is the average of its data points ranked again within
the sector, and the score combines the sections with fixed weights (Valuation, Profitability,
Momentum, Capital Allocation, Financial Health, Growth), capped for very risky stocks and for a
very weak section, on a bell-shaped 1–10 scale. Walk-forward results: rating_backtest.py
(data/keyn_backtest.json).

v4: that composite's rank among all scored stocks is the day's reading (0–1000). The published
points carry over from the last run and move toward the reading (research/score/stability.py),
and the 1–10 rating follows the points, so a rating changes on news, not on a quiet day's noise.
"""
import json
import os

import numpy as np
import pandas as pd

from research.score.fetch import load, path
import technical

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "score.json")
# section names as the stock page shows them ("Risk" is scored so higher = steadier)
SEC_LABEL = {"Risk": "Stability"}
BACKTEST = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_backtest.json")
FAILURE = os.path.join(os.path.dirname(__file__), "..", "..", "data", "keyn_distress_lab.json")


def r(v, n=4):
    return None if v is None or not np.isfinite(v) else round(float(v), n)


# score scale: bell-shaped, so 1s and 10s are rare (2% each); upper percentile bound of scores 1–9
CUTS = np.array([0.02, 0.07, 0.17, 0.335, 0.5, 0.665, 0.83, 0.93, 0.98])


def to_score(pct):
    return 1 + np.searchsorted(CUTS, np.asarray(pct, dtype=float), side="left")


# Analyst estimate revisions: Yahoo keeps no history, so they can't be backtested. They are a live-only
# section of the score (v3_lab.LIVE); research/score/revisions_check.py tests them on the snapshots.
STALE_DAYS = 10   # an older snapshot (the nightly fetch stopped) counts as no data


def estimate_revisions(tickers, file=None, price=None):
    """Per ticker: 90-day EPS estimate change (current and next fiscal year, scaled by price)
    and the share of analysts revising up minus down in 30 days. None where not covered.
    file: a snapshot (default the latest, if under STALE_DAYS old); price: ticker -> price."""
    import glob
    cols = ["rev90", "breadth", "eps_chg"]
    if file is None:
        files = sorted(glob.glob(path("estimates", "*.json.gz")))
        day = files and pd.Timestamp(os.path.basename(files[-1])[:10])
        if not files or (pd.Timestamp.now().normalize() - day).days > STALE_DAYS:
            return pd.DataFrame(index=tickers, columns=cols, dtype=float)
        file = files[-1]
    E = load(file)
    price = price or load_price
    rows = {}
    for t in tickers:
        e = E.get(t)
        if not e:
            continue
        pr = price(t)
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
    return pd.DataFrame.from_dict(rows, orient="index", columns=cols).reindex(tickers)


def revisions_section(er, dates, peers):
    """Estimate Revisions, 0–1: the average percentile of the two data points against every stock
    of $300M+ (like Momentum: when a whole industry's estimates rise, that is part of the signal),
    pulled toward the middle when one is missing; 0.5 where no analyst covers the stock."""
    from research.score.v3_lab import pct_vs
    P = pd.DataFrame({c: pct_vs(er[c], [dates], peers) for c in ("rev90", "breadth")})
    n = P.notna().sum(axis=1)
    raw = 0.5 + (P.mean(axis=1) - 0.5) * np.sqrt(n / 2)
    return pct_vs(raw.where(n > 0), [dates], peers).fillna(0.5)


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
    from research.score.model import annual_from_facts, universe, verdict_inputs, against
    from research.score.v2_lab import company_years
    from research.score.v3_lab import CORE, GATES, LIVE, REVISIONS, SECTIONS, SHIP, data_points, pct_vs, score_sections, ship
    df = pd.read_parquet(path("panel.parquet"))
    df["sector"] = df["sector"].fillna("Other")
    panel = df
    last = df["date"].max()
    # each stock's latest row, if it traded in the last 10 days (some lag a day on Yahoo)
    latest = df.groupby("ticker")["date"].transform("max")
    df = df[(df["date"] == latest) & (df["date"] >= last - pd.Timedelta(days=10))].reset_index(drop=True)
    df["date"] = last                                  # one cross-section
    # every stock is ranked against the backtest's universe ($10M+, $0.50+); data points against
    # sector peers of $300M+ and $3+, as in the backtest
    ref = universe(df)
    cy = company_years(annual_from_facts(df["cik"].dropna().unique()))
    f, _ = verdict_inputs(df, cy)
    d = data_points(df, f)
    peers = ((d["mcap"] >= 300e6) & (d["price"] >= 3)).fillna(False)
    P, S = score_sections(d, peers)
    er = estimate_revisions(df["ticker"].tolist())
    er.index = df.index
    S[REVISIONS] = revisions_section(er, d["date"], peers)
    comb, pct, score = ship(S, d["date"], ref=ref, weights=LIVE)
    # v4: carry the points over from the last run (stability.py); the rating follows the points
    from research.score.stability import ALPHA, BANDS, BUFFER, FAST, nightly
    prev = None
    if os.path.exists(OUT):
        try:
            with open(OUT) as fh:
                prev = json.load(fh)
        except ValueError:
            prev = None
    from research.score import history
    try:
        past = history.extend(prev, str(last.date())) or history.rebuild(panel, cy, str(last.date()))
    except Exception as e:   # the chart of past ratings never holds up tonight's ratings
        print(f"rating history FAILED: {type(e).__name__}: {e}")
        past = ({}, None)
    raw = {df.at[i, "ticker"]: float(pct[i]) * 1000 for i in df.index if pd.notna(pct[i])}
    state, base_as_of, base = nightly(prev, str(last.date()), raw)
    pts = pd.Series({i: state[df.at[i, "ticker"]][0] for i in df.index if df.at[i, "ticker"] in state}, dtype=float)
    rating = pd.Series({i: state[df.at[i, "ticker"]][1] for i in df.index if df.at[i, "ticker"] in state})
    fail = failure_levels(df, f)
    from research.score.rating_backtest import tier
    est = (against(er["rev90"], er.loc[ref, "rev90"]) + against(er["breadth"], er.loc[ref, "breadth"])) / 2
    mc = df["mcap"].where(df["mcap"] > 0)
    big = mc.rank(ascending=False) <= LARGE
    lrank = pts[big[big].index.intersection(pts.index)].rank(ascending=False, method="first").astype(int)   # 1 = best of the 500
    # why: each weighted section's pull on the composite, w × (section − 50th percentile)
    contrib = {k: w * (S[k] - 0.5) for k, w in LIVE.items()}
    # which cap held the score down, if any
    uncapped = pd.Series(to_score(pct_vs(comb, [d["date"]], ref)), index=d.index)
    capped = {}
    for rule, lo, cap in GATES:
        x = S[CORE].min(axis=1) if rule == "weakest" else S[rule]
        for i in x.index[(x < lo) & (uncapped > cap)]:
            name = S.loc[i, CORE].idxmin() if rule == "weakest" else rule
            capped.setdefault(i, {"by": SEC_LABEL.get(name, name), "max": cap})
    # news sentiment: shown on the card for information only (no predictive value in tests)
    from research.score.news import latest
    nw = latest()
    nw = nw[nw["arts"] >= 3]
    nw["pct"] = nw["chg"].rank(pct=True)
    used = [c for k in SHIP for c, _ in SECTIONS[k] if c in P]
    have = P[used].notna().mean(axis=1)

    stocks = {}
    for i in df.index:
        row = df.loc[i]
        if i not in pts.index:
            continue
        stocks[row["ticker"]] = {
            "v": 4,
            "s": int(rating[i]),
            "n": round(float(pts[i]), 1),     # Keyn points, 0–1000: the rating's band (stability.BANDS)
            "nr": int(round(raw[row["ticker"]])),   # the day's reading the points move toward
            "p": round(float(pts[i]) / 1000, 4),   # the points as a percentile, for sector ranks
            "cov": round(float(have[i]), 2),
            **({"h": h} if (h := past[0].get(row["ticker"])) else {}),   # past month-end ratings (history.py)
            **({"t": tr} if (tr := tech_rating(row["ticker"])) is not None else {}),
            **({"L": int(lrank[i])} if i in lrank.index else {}),
            **({"f": fail[i]} if fail.get(i) else {}),
            **({"z": z} if (z := tier(row["mcap"])) else {}),
            **({"cap": capped[i]} if i in capped else {}),
            # section scores, 0–100 vs sector peers (50 = typical)
            "sec": {SEC_LABEL.get(k, k): int(round(float(S.at[i, k]) * 100)) for k in S.columns},
            # signed section signal −1 … +1 (screener grades)
            "g": {SEC_LABEL.get(k, k): round(float(S.at[i, k] - 0.5) * 2, 2) for k in S.columns},
            "c": {k: round(float(v[i]), 3) for k, v in contrib.items()},   # pull on the score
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
        "version": 4,
        "points": {"bands": BANDS, "alpha": ALPHA, "fast": list(FAST), "buffer": BUFFER},
        "weights": LIVE,
        "backtested_weights": SHIP,   # the backtest has no estimate revisions (no history)
        "backtest": json.load(open(BACKTEST)),
        "failure": json.load(open(FAILURE))["levels"] if os.path.exists(FAILURE) else None,
        **({"hist": past[1]} if past[1] else {}),
        "stocks": stocks,
        # the state this run started from: a second run for the same day starts from it again
        "base_as_of": base_as_of,
        "base": base,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    sc = pd.Series([v["s"] for v in stocks.values()])
    print(f"wrote {len(stocks)} scores as of {out['as_of']} → {os.path.relpath(OUT)} "
          f"({os.path.getsize(OUT) // 1024} KB); score counts {sc.value_counts().sort_index().to_dict()}")


if __name__ == "__main__":
    main()
