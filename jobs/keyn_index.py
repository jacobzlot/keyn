"""
KEYN Top Rated index, live: the best-rated fifth of US stocks worth $10B+, weighted by market cap,
rebuilt daily.

Continues the daily backtest in data/keyn_index.json from its last day. At each new close the
portfolio is rebuilt from the current KEYN ratings (data/score.json) and quotes, with the same rule
as the backtest (pick()). Between rebuilds weights drift with prices.
Why this rule: in the 2016–2026 walk-forward test it beat the S&P 500 by 3.4% a year after costs and
in 8 of 11 years, while every stock rated 10 at equal weight trailed it (research/score/lab10.py).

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
MIN_CAP, MIN_PRICE, MIN_MEMBERS = 10e9, 3.0, 20
TOP_SHARE = 0.2       # the best-rated fifth of the eligible stocks
MAX_WEIGHT = 0.10     # no stock above 10% (in the backtest it helped: +3.7%/yr vs +3.4% uncapped)


def _load(fp):
    with open(fp) as f:
        return json.load(f)


def pick(rows):
    """[(symbol, rating percentile, score, market cap, company)] of eligible stocks -> members
    [(symbol, score, weight)]: one share class per company (the best-rated, then the larger), the
    best-rated TOP_SHARE of them, weighted by market cap with no stock above MAX_WEIGHT."""
    seen, one = set(), []
    for r in sorted(rows, key=lambda r: (-r[1], -r[3])):
        if r[4] not in seen:
            seen.add(r[4])
            one.append(r)
    top = one[:math.ceil(len(one) * TOP_SHARE)]
    w = {r[0]: r[3] for r in top}
    for _ in range(20):                       # cap, spread the excess over the rest, repeat
        tot = sum(w.values())
        w = {s: min(v / tot, MAX_WEIGHT) for s, v in w.items()}
        if sum(w.values()) > 1 - 1e-9:
            break
        free = [s for s, v in w.items() if v < MAX_WEIGHT - 1e-12]
        if not free:
            break
        left, base = 1 - sum(w.values()), sum(w[s] for s in free)
        for s in free:
            w[s] += left * w[s] / base
    return [(r[0], r[2], w[r[0]]) for r in top]


def _build(conn, day):
    """Today's members: [(symbol, score, weight)]."""
    stocks = _load(SCORES)["stocks"]
    rated = {s: v for s, v in stocks.items() if v.get("p") is not None}
    found = conn.execute(
        """SELECT q.symbol, q.market_cap, coalesce(t.cik::text, q.symbol) FROM quotes q JOIN tickers t USING (symbol)
           WHERE q.symbol = ANY(%s) AND t.active AND NOT t.is_etf AND q.market_cap >= %s AND q.price >= %s""",
        (list(rated), MIN_CAP, MIN_PRICE)).fetchall()
    members = pick([(s, rated[s]["p"], rated[s]["s"], float(cap), co) for s, cap, co in found])
    if len(members) < MIN_MEMBERS:
        raise RuntimeError(f"only {len(members)} members on {day}")
    return members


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
    # rebuilt at every new close from that night's ratings (the backtest rebuilds monthly: its
    # ratings are month-end only)
    if latest > formed:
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
