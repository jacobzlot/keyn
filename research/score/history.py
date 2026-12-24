"""
Each stock's Keyn rating at every month-end of the last YEARS years, for the chart on the stock page.

Kept in data/score.json: "hist" {"from": "2021-12", "to": "2026-11", "live": "2026-12"} and, per stock,
"h": one character a month (1–9, A for 10, "." where it had no rating), ending at "to".

The first run works the months out from the panel with today's method and only what was known at each
month-end, as the backtest does (without estimate revisions, which have no history). From "live" on,
every month is added once it is over with the rating the site showed at the time, and past months are
never touched again.
"""
import pandas as pd

YEARS = 5
CODE = {**{i: str(i) for i in range(1, 10)}, 10: "A"}


def _period(day):
    return pd.Period(str(day)[:7], "M")


def extend(prev, as_of):
    """({ticker: months}, meta) for the run of `as_of`, from the last score.json; None if that has none.
    The month of the last run is added when this run opens a new one."""
    meta = prev and prev.get("hist")
    if not meta:
        return None
    H = {t: s["h"] for t, s in prev["stocks"].items() if s.get("h")}
    to, last, now = _period(meta["to"]), _period(prev["as_of"]), _period(as_of)
    new = (now - to).n - 1                     # months over since "to"
    if new <= 0:
        return H, meta
    n, keep = (to - _period(meta["from"])).n + 1, YEARS * 12
    out = {}
    for t, s in prev["stocks"].items():
        months = H.get(t, "").rjust(n, ".")
        for m in range(1, new + 1):            # a month without any run stays empty
            months += CODE.get(s.get("s"), ".") if to + m == last else "."
        if months.strip("."):
            out[t] = months[-keep:]
    frm = max(_period(meta["from"]), to + new - keep + 1)
    return out, {**meta, "from": str(frm), "to": str(to + new)}


def rebuild(panel, cy, as_of):
    """({ticker: months}, meta) from the monthly panel."""
    from research.score.model import universe, verdict_inputs
    from research.score.stability import step
    from research.score.v3_lab import SHIP, data_points, score_sections, ship
    end = _period(as_of) - 1                   # the running month is the live rating
    d = panel.copy()
    d["sector"] = d["sector"].fillna("Other")
    d["_m"] = d["date"].dt.to_period("M")
    # a year more than is shown, for the points to settle (they carry over from month to month)
    d = d[(d["_m"] <= end) & (d["_m"] > end - 12 * (YEARS + 1))].sort_values("date")
    d = d.drop_duplicates(["ticker", "_m"], keep="last").reset_index(drop=True)
    f, _ = verdict_inputs(d, cy)               # filings out by each stock's own last trading day of the month
    x = data_points(d, f)
    x["date"] = d["_m"].dt.to_timestamp()      # one cross-section a month
    peers = ((x["mcap"] >= 300e6) & (x["price"] >= 3)).fillna(False)
    _, S = score_sections(x, peers)
    _, pct, _ = ship(S, x["date"], ref=universe(x), weights=SHIP)
    months = [end - k for k in range(12 * YEARS - 1, -1, -1)]
    out = {}
    for t, g in pd.DataFrame({"t": d["ticker"], "m": d["_m"], "raw": pct * 1000}).dropna().groupby("t"):
        state, prev, seen = None, None, {}
        for m, raw in zip(g["m"], g["raw"]):
            gap = (m - prev).n if prev is not None else 1
            state, prev = step(state if gap <= 6 else None, float(raw), 21 * gap), m
            seen[m] = CODE.get(state[1], ".")
        h = "".join(seen.get(m, ".") for m in months)
        if h.strip("."):
            out[t] = h
    return out, {"from": str(months[0]), "to": str(end), "live": str(_period(as_of))}
