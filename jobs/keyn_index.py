"""
KEYN Top Rated index, live: every stock rated 9 or 10, weighted by market cap, rebuilt monthly.

Continues the daily backtest in data/keyn_index.json from its last day. On the first live day and
the first run of each month the portfolio is rebuilt at that day's close from the current KEYN Scores (data/score.json)
and market caps (quotes), with the same eligibility as the backtest (≥ $300M, ≥ $3, one share
class per company) and no stock above MAX_WEIGHT. Between rebuilds weights drift with prices, like a market-cap index.

The whole live stretch is recomputed every run from price_daily, so history re-fetched after a
split or a correction fixes past levels too. A one-day move above SPLIT_JUMP on a bar without an
adjusted close counts as no move and queues the ticker's history for re-fetch. Safe to re-run.
"""
import json
import math
import os
from datetime import date

from jobs.common import log
from jobs.technicals import SPLIT_JUMP

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKTEST = os.path.join(ROOT, "data", "keyn_index.json")
SCORES = os.path.join(ROOT, "data", "score.json")
MIN_CAP, MIN_PRICE, MIN_MEMBERS = 3e8, 3.0, 20
MAX_WEIGHT = 0.05     # no stock above 5% at a rebuild, like a capped ETF index


def cap_weights(caps, cap=MAX_WEIGHT):
    """Market-cap weights with no stock above cap: the excess of capped stocks is spread over the
    rest in proportion to their size, repeated until none is over. {symbol: market cap} → {symbol: weight}."""
    tot = sum(caps.values())
    w = {s: c / tot for s, c in caps.items()}
    fixed = set()
    while True:
        over = {s for s, v in w.items() if v > cap + 1e-12 and s not in fixed}
        if not over:
            return w
        fixed |= over
        free = sum(v for s, v in w.items() if s not in fixed)
        left = 1 - cap * len(fixed)
        w = {s: cap if s in fixed else (v / free * left if free else 0.0) for s, v in w.items()}


def _load(fp):
    with open(fp) as f:
        return json.load(f)


def _build(conn, day):
    """Today's members and market-cap weights: [(symbol, score, weight)]."""
    stocks = _load(SCORES)["stocks"]
    top = {s: v["s"] for s, v in stocks.items() if (v.get("s") or 0) >= 9}
    found = conn.execute(
        """SELECT q.symbol, q.market_cap, coalesce(t.cik::text, q.symbol) FROM quotes q JOIN tickers t USING (symbol)
           WHERE q.symbol = ANY(%s) AND t.active AND NOT t.is_etf AND q.market_cap >= %s AND q.price >= %s""",
        (list(top), MIN_CAP, MIN_PRICE)).fetchall()
    # one line per company (market cap is the whole company's): the best-rated class, then the larger
    rows, seen = [], set()
    for sym, cap, co in sorted(found, key=lambda r: (-top[r[0]], -float(r[1]))):
        if co not in seen:
            seen.add(co)
            rows.append((sym, cap))
    if len(rows) < MIN_MEMBERS:
        raise RuntimeError(f"only {len(rows)} eligible stocks rated 9 or 10 on {day}")
    w = cap_weights({s: float(c) for s, c in rows})
    return [(s, top[s], w[s]) for s, _ in rows]


def _prices(conn, symbols, start):
    """symbol -> {day: (adjusted price, has its own adjusted close)}; the latest adjustment factor
    is carried forward to bars stored after the last history fetch."""
    out = {}
    cur = None
    for sym, d, cl, adj in conn.execute(
            "SELECT symbol, day, close, adj_close FROM price_daily WHERE symbol = ANY(%s) AND day >= %s - 10 "
            "ORDER BY symbol, day", (symbols, start)):
        if sym != cur:
            cur, f = sym, None
            out[sym] = {}
        if adj and cl:
            f = adj / cl
        out[sym][d] = (cl * f if f else cl, bool(adj))
    return out


def run(conn, limit=None):
    bt = _load(BACKTEST)
    start = date.fromisoformat(bt["dates"][-1])
    lvl0, spy0 = bt["index"][-1], bt["spy"][-1]
    seed = {s: w for s, w in conn.execute("SELECT symbol, weight FROM keyn_index_portfolios WHERE formed = %s", (start,))}
    want = {h["symbol"]: h["weight"] for h in bt["holdings"]}
    if set(seed) != set(want) or any(abs(seed[s] - want[s]) > 1e-4 for s in want):
        # first run, or the backtest was rebuilt (new start or method): the backtest's last portfolio,
        # as it stood on its last day, carries on live, and the live stretch starts over from it
        conn.execute("DELETE FROM keyn_index_portfolios")
        conn.cursor().executemany("INSERT INTO keyn_index_portfolios (formed, symbol, score, weight) VALUES (%s, %s, %s, %s)",
                                  [(start, h["symbol"], h["score"], h["weight"]) for h in bt["holdings"]])
    days = [r[0] for r in conn.execute(
        "SELECT day FROM price_daily WHERE symbol = 'SPY' AND day >= %s ORDER BY day", (start,))]
    if not days or days[0] != start:
        days = [start] + [d for d in days if d > start]
    latest = days[-1]
    formed = max(r[0] for r in conn.execute("SELECT formed FROM keyn_index_portfolios"))
    # rebuilt on the first trading day of each month, and on the first live day so the live
    # portfolio comes from the site's own ratings rather than the backtest's
    if latest > formed and (formed == start or (latest.year, latest.month) != (formed.year, formed.month)):
        members = _build(conn, latest)
        conn.cursor().executemany("INSERT INTO keyn_index_portfolios (formed, symbol, score, weight) VALUES (%s, %s, %s, %s) "
                                  "ON CONFLICT DO NOTHING", [(latest, s, sc, w) for s, sc, w in members])
        log(f"keyn_index: rebuilt on {latest} with {len(members)} stocks")

    ports = {}
    for f, s, w in conn.execute("SELECT formed, symbol, weight FROM keyn_index_portfolios WHERE formed >= %s", (start,)):
        ports.setdefault(f, {})[s] = w
    px = _prices(conn, sorted({s for p in ports.values() for s in p} | {"SPY"}), start)
    spy = px.get("SPY") or {}

    def last_px(sym, d):
        p = px.get(sym) or {}
        best = max((x for x in p if x <= d), default=None)
        return p[best] if best else (None, False)

    spy_base = last_px("SPY", start)[0]
    if not spy_base:
        raise RuntimeError("no SPY price on the index start day")
    vals = dict(ports[start])
    prev = {s: last_px(s, start)[0] for s in vals}
    level, rows, suspect = lvl0, [(start, lvl0, spy0, len(vals))], set()
    for d in days[1:]:
        before = sum(vals.values())
        for s in vals:
            p, own = (px.get(s) or {}).get(d, (None, False))
            if p and prev.get(s):
                r = p / prev[s] - 1
                if abs(math.log(1 + r)) > SPLIT_JUMP and not own:   # likely an unadjusted split
                    suspect.add(s)
                    r = 0.0
                vals[s] *= 1 + r
            if p:
                prev[s] = p
        level *= sum(vals.values()) / before
        sp = spy.get(d, (None,))[0] or last_px("SPY", d)[0]
        rows.append((d, level, spy0 * sp / spy_base, len(vals)))
        if d in ports and d != start:          # rebuilt at this close
            vals = dict(ports[d])
            prev = {s: last_px(s, d)[0] for s in vals}

    with conn.cursor() as cur:
        cur.execute("DELETE FROM keyn_index_daily")
        cur.executemany("INSERT INTO keyn_index_daily (day, level, spy, n) VALUES (%s, %s, %s, %s)", rows)
        if suspect:
            cur.executemany("INSERT INTO price_history_state (symbol, refreshed_at) VALUES (%s, 'epoch') "
                            "ON CONFLICT (symbol) DO UPDATE SET refreshed_at = 'epoch'", [(s,) for s in suspect])
    conn.commit()
    log(f"keyn_index: {len(rows)} days {start} → {latest}, level {level:.2f}, {len(suspect)} queued for history re-fetch")
    return len(rows)
