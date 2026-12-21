"""
Keyn Top Rated index, live: US stocks rated Strong Buy, held until their rating falls below 7,
weighted by market cap with no stock above MAX_WEIGHT, rebuilt daily. A stock joins the day its
rating reaches BUY (9) and leaves the day it falls below HOLD (7).

Continues the daily backtest in data/keyn_index.json from its last day. At each new close the
portfolio is rebuilt from the current Keyn ratings (data/score.json) and quotes, with the same rule
as the backtest (pick()). Between rebuilds weights drift with prices.
MAX_WEIGHT is the cap that did best in the 2016–2026 walk-forward test
(research/score/index_backtest.py --caps, data/keyn_index_caps.json).

The whole live stretch is recomputed every run from price_daily, so history re-fetched after a
split or a correction fixes past levels too. A one-day move above SPLIT_JUMP on a bar without an
adjusted close counts as no move and queues the ticker's history for re-fetch. Safe to re-run.

The same run follows the index with a NOTIONAL model portfolio (model_trades()): share counts,
average costs and the trades each rebuild makes, for the Trades tab on the index page.
"""
import bisect
import json
import math
import os
from datetime import date

from jobs.common import log
from jobs.technicals import SPLIT_JUMP

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKTEST = os.path.join(ROOT, "data", "keyn_index.json")
SCORES = os.path.join(ROOT, "data", "score.json")
MIN_MEMBERS = 20
BUY = 9               # a stock joins at Strong Buy (9–10)...
HOLD = 7              # ...and stays while rated 7 or more: ratings near the line flip back and forth,
                      # and selling at 7 (bought at 8) traded 3–5× a year for no gain. Buy at 9, hold to 7:
                      # under 1× a year, +2.4%/yr after costs vs. that rule (index_backtest.py --turnover)
MAX_WEIGHT = 0.09     # no stock above 9%: the best cap in the backtest (8–10% all within 0.1%/yr of it)
NOTIONAL = 1_000_000  # model portfolio: dollars following the index from its live start
MOVE_MIN = 0.25       # an add or trim is listed when it changes the holding by 25% or more


def _load(fp):
    with open(fp) as f:
        return json.load(f)


def pick(rows, max_weight=MAX_WEIGHT, held=(), buy=BUY, hold=HOLD):
    """[(symbol, rating percentile, score, market cap, company)] of rated stocks -> members
    [(symbol, score, weight)]: every stock rated `buy` or better, and every one in `held` (the
    portfolio going in) still rated `hold` or better; one share class per company (the best-rated,
    then the larger), weighted by market cap with no stock above max_weight."""
    seen, top = set(), []
    for r in sorted(rows, key=lambda r: (-r[1], -r[3])):
        if (r[2] >= buy or (r[0] in held and r[2] >= hold)) and r[3] > 0 and r[4] not in seen:
            seen.add(r[4])
            top.append(r)
    w = {r[0]: r[3] for r in top}
    for _ in range(20):                       # cap, spread the excess over the rest, repeat
        tot = sum(w.values())
        w = {s: min(v / tot, max_weight) for s, v in w.items()}
        if sum(w.values()) > 1 - 1e-9:
            break
        free = [s for s, v in w.items() if v < max_weight - 1e-12]
        if not free:
            break
        left, base = 1 - sum(w.values()), sum(w[s] for s in free)
        for s in free:
            w[s] += left * w[s] / base
    return [(r[0], r[2], w[r[0]]) for r in top]


def _build(conn, day):
    """Members on `day`: [(symbol, score, weight)], from the current ratings and the portfolio
    formed before that day."""
    held = {s for (s,) in conn.execute(
        "SELECT symbol FROM keyn_index_portfolios WHERE formed = "
        "(SELECT max(formed) FROM keyn_index_portfolios WHERE formed < %s)", (day,))}
    stocks = _load(SCORES)["stocks"]
    rated = {s: v for s, v in stocks.items()
             if v.get("p") is not None and (v.get("s") or 0) >= (HOLD if s in held else BUY)}
    found = conn.execute(
        """SELECT q.symbol, q.market_cap, coalesce(t.cik::text, q.symbol) FROM quotes q JOIN tickers t USING (symbol)
           WHERE q.symbol = ANY(%s) AND t.active AND NOT t.is_etf AND q.market_cap > 0""",
        (list(rated),)).fetchall()
    members = pick([(s, rated[s]["p"], rated[s]["s"], float(cap), co) for s, cap, co in found], held=held)
    if len(members) < MIN_MEMBERS:
        raise RuntimeError(f"only {len(members)} members on {day}")
    return members


def _prices(conn, symbols, start):
    """symbol -> {day: (adjusted price, has its own adjusted close, close)}; the latest adjustment
    factor is carried forward to bars stored after the last history fetch."""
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
        out[sym][d] = (cl * f if f else cl, bool(adj), cl)
    return out


def model_trades(ports, levels, close, quiet=()):
    """A NOTIONAL-dollar model portfolio that follows the index.

    ports: {rebuild day: {symbol: weight}}, the first being the live start; levels: {day: index
    level}; close: {symbol: {day: close}} (split-adjusted, no dividends); quiet: symbols whose
    adds and trims are not listed (a likely unadjusted split makes their share counts jump).
    At every rebuild each stock is set to weight × portfolio value at that close; the value grows
    with the index level, so dividends are reinvested there. Costs are averaged: a buy blends its
    price in, a sale leaves the average as it was.
    Returns (trades, positions): trades are dicts with day, symbol, kind (new, add, exit, trim),
    shares, price, shares_after, avg_cost (after a buy; of the shares sold for a sale) and since;
    positions {symbol: {shares, avg_cost, since}}. The holdings at the start are not trades."""
    days = {s: sorted(c) for s, c in close.items()}

    def price(s, d):
        ds = days.get(s)
        i = bisect.bisect_right(ds, d) if ds else 0
        return close[s][ds[i - 1]] if i else None

    forms = sorted(ports)
    if not forms or forms[0] not in levels:
        return [], {}
    v0, pos, trades = levels[forms[0]], {}, []
    for k, d in enumerate(forms):
        if d not in levels:
            continue
        value = NOTIONAL * levels[d] / v0
        for s in sorted(set(pos) | set(ports[d])):
            p = price(s, d)
            if not p:
                continue                    # no price yet: the holding stays as it is
            h = pos.get(s)
            have, want = (h["shares"] if h else 0.0), ports[d].get(s, 0.0) * value / p
            if k == 0:
                pos[s] = {"shares": want, "avg_cost": p, "since": d}
                continue
            n = want - have
            if abs(n) <= 1e-9 * max(want, have):
                continue
            if n > 0:
                if not h:
                    h = pos[s] = {"shares": 0.0, "avg_cost": p, "since": d}
                h["avg_cost"] = (h["avg_cost"] * have + p * n) / want
                h["shares"] = want
                kind = "add" if have else "new"
                listed = kind == "new" or (n >= MOVE_MIN * have and s not in quiet)
            else:
                kind = "exit" if want <= 0 else "trim"
                listed = kind == "exit" or (-n >= MOVE_MIN * have and s not in quiet)
                if kind == "exit":
                    del pos[s]
                else:
                    h["shares"] = want
            if listed:
                trades.append({"day": d, "symbol": s, "kind": kind, "shares": abs(n), "price": p,
                               "shares_after": max(want, 0.0), "avg_cost": h["avg_cost"], "since": h["since"]})
    return trades, pos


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
        return p[best] if best else (None, False, None)

    spy_base = last_px("SPY", start)[0]
    if not spy_base:
        raise RuntimeError("no SPY price on the index start day")
    vals = dict(ports[start])
    prev = {s: last_px(s, start)[0] for s in vals}
    level, rows, suspect = lvl0, [(start, lvl0, spy0, len(vals))], set()
    for d in days[1:]:
        before = sum(vals.values())
        for s in vals:
            p, own, _ = (px.get(s) or {}).get(d, (None, False, None))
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

    trades, held = model_trades(ports, {d: lv for d, lv, _, _ in rows},
                                {s: {d: x[2] for d, x in p.items() if x[2]} for s, p in px.items() if s != "SPY"},
                                quiet=suspect)

    with conn.cursor() as cur:
        cur.execute("DELETE FROM keyn_index_daily")
        cur.executemany("INSERT INTO keyn_index_daily (day, level, spy, n) VALUES (%s, %s, %s, %s)", rows)
        cur.execute("DELETE FROM keyn_index_trades")
        cur.executemany("INSERT INTO keyn_index_trades (day, symbol, kind, shares, price, shares_after, avg_cost, since) "
                        "VALUES (%(day)s, %(symbol)s, %(kind)s, %(shares)s, %(price)s, %(shares_after)s, %(avg_cost)s, %(since)s)",
                        trades)
        cur.execute("DELETE FROM keyn_index_positions")
        cur.executemany("INSERT INTO keyn_index_positions (symbol, shares, avg_cost, since) VALUES (%s, %s, %s, %s)",
                        [(s, h["shares"], h["avg_cost"], h["since"]) for s, h in held.items()])
        if suspect:
            cur.executemany("INSERT INTO price_history_state (symbol, refreshed_at) VALUES (%s, 'epoch') "
                            "ON CONFLICT (symbol) DO UPDATE SET refreshed_at = 'epoch'", [(s,) for s in suspect])
    conn.commit()
    log(f"keyn_index: {len(rows)} days {start} → {latest}, level {level:.2f}, {len(trades)} trades listed, "
        f"{len(suspect)} queued for history re-fetch")
    return len(rows)
