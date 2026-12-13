"""
F-7: Wall Street analyst data from Yahoo quoteSummary.

For every covered stock (has a Yahoo analyst rating, or a non-ETF worth
over ANALYST_MIN_MCAP, default $300M) store:
  - analyst_consensus  rating, buy/hold/sell counts, price targets (daily)
  - analyst_estimates  EPS / revenue estimates for 0q, +1q, 0y, +1y (daily)
  - analyst_actions    individual upgrades / downgrades / price-target changes
Daily rows are overwritten if the job runs twice on the same day.
Stocks with no analysts are skipped quietly.
"""
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

from jobs.common import int_or_none, log, num

MODULES = "financialData,recommendationTrend,upgradeDowngradeHistory,earningsTrend"
ACTIONS_YEARS = 3          # keep this much rating-action history
THREADS = 4

CONS_COLS = ["rating_mean", "rating_key", "analysts", "strong_buy", "buy", "hold", "sell",
             "strong_sell", "target_mean", "target_median", "target_high", "target_low",
             "price", "trend"]
EST_COLS = ["end_date", "eps_avg", "eps_low", "eps_high", "eps_year_ago", "eps_analysts",
            "eps_growth", "rev_avg", "rev_low", "rev_high", "rev_year_ago", "rev_analysts",
            "rev_growth", "eps_7d_ago", "eps_30d_ago", "eps_90d_ago", "up_7d", "up_30d",
            "down_7d", "down_30d"]


def _raw(d, *path):
    """Nested Yahoo value: {'raw': 1.2, 'fmt': ...} -> 1.2; missing -> None."""
    for k in path:
        if not isinstance(d, dict):
            return None
        d = d.get(k)
    if isinstance(d, dict):
        d = d.get("raw")
    return num(d)


def _int(d, *path):
    v = _raw(d, *path)
    return int_or_none(v)


def fetch(sym, yahoo_get):
    """Yahoo quoteSummary for one symbol -> raw result dict, or None."""
    data = yahoo_get(f"/v10/finance/quoteSummary/{sym}", {"modules": MODULES},
                     crumb=True, timeout=15)
    res = ((data or {}).get("quoteSummary") or {}).get("result") or []
    return res[0] if res else None


def parse(r, since=None):
    """quoteSummary result -> (consensus dict or None, [estimate dicts], [action dicts])."""
    fd = r.get("financialData") or {}
    trend = [t for t in (r.get("recommendationTrend") or {}).get("trend") or []
             if isinstance(t, dict) and t.get("period")]
    now = next((t for t in trend if t["period"] == "0m"), None) or {}
    counts = {k: int_or_none(now.get(k)) for k in ("strongBuy", "buy", "hold", "sell", "strongSell")}
    analysts = _int(fd, "numberOfAnalystOpinions")
    cons = None
    if analysts or any(counts.values()) or _raw(fd, "targetMeanPrice"):
        key = fd.get("recommendationKey")
        cons = {
            "rating_mean": _raw(fd, "recommendationMean"),
            "rating_key": key if key and key != "none" else None,
            "analysts": analysts,
            "strong_buy": counts["strongBuy"], "buy": counts["buy"], "hold": counts["hold"],
            "sell": counts["sell"], "strong_sell": counts["strongSell"],
            "target_mean": _raw(fd, "targetMeanPrice"),
            "target_median": _raw(fd, "targetMedianPrice"),
            "target_high": _raw(fd, "targetHighPrice"),
            "target_low": _raw(fd, "targetLowPrice"),
            "price": _raw(fd, "currentPrice"),
            "trend": [{"period": t["period"], **{k: int_or_none(t.get(k)) for k in counts}}
                      for t in trend],
        }

    ests = []
    for t in (r.get("earningsTrend") or {}).get("trend") or []:
        if t.get("period") not in ("0q", "+1q", "0y", "+1y"):
            continue
        ee, re_ = t.get("earningsEstimate") or {}, t.get("revenueEstimate") or {}
        et, rv = t.get("epsTrend") or {}, t.get("epsRevisions") or {}
        e = {
            "period": t["period"],
            "end_date": t.get("endDate") or None,
            "eps_avg": _raw(ee, "avg"), "eps_low": _raw(ee, "low"), "eps_high": _raw(ee, "high"),
            "eps_year_ago": _raw(ee, "yearAgoEps"), "eps_analysts": _int(ee, "numberOfAnalysts"),
            "eps_growth": _raw(ee, "growth"),
            "rev_avg": _raw(re_, "avg"), "rev_low": _raw(re_, "low"), "rev_high": _raw(re_, "high"),
            "rev_year_ago": _raw(re_, "yearAgoRevenue"), "rev_analysts": _int(re_, "numberOfAnalysts"),
            "rev_growth": _raw(re_, "growth"),
            "eps_7d_ago": _raw(et, "7daysAgo"), "eps_30d_ago": _raw(et, "30daysAgo"),
            "eps_90d_ago": _raw(et, "90daysAgo"),
            "up_7d": _int(rv, "upLast7days"), "up_30d": _int(rv, "upLast30days"),
            "down_7d": _int(rv, "downLast7Days") if "downLast7Days" in rv else _int(rv, "downLast7days"),
            "down_30d": _int(rv, "downLast30days"),
        }
        if e["eps_avg"] is not None or e["rev_avg"] is not None:
            ests.append(e)

    since = since or datetime.now(timezone.utc) - timedelta(days=365 * ACTIONS_YEARS)
    acts, seen = [], set()
    for h in (r.get("upgradeDowngradeHistory") or {}).get("history") or []:
        epoch, firm = h.get("epochGradeDate"), (h.get("firm") or "").strip()
        if not epoch or not firm:
            continue
        at = datetime.fromtimestamp(int(epoch), timezone.utc)
        if at < since or (firm, at) in seen:
            continue
        seen.add((firm, at))
        acts.append({
            "firm": firm[:120], "graded_at": at, "action": h.get("action") or None,
            "from_grade": h.get("fromGrade") or None, "to_grade": h.get("toGrade") or None,
            "pt_action": h.get("priceTargetAction") or None,
            "pt_prior": num(h.get("priorPriceTarget")) or None,      # 0 means none
            "pt_current": num(h.get("currentPriceTarget")) or None,
        })
    return cons, ests, acts


def save(conn, sym, day, cons, ests, acts):
    with conn.cursor() as cur:
        if cons:
            vals = [json.dumps(cons[c]) if c == "trend" else cons[c] for c in CONS_COLS]
            cur.execute(
                f"INSERT INTO analyst_consensus (symbol, day, {', '.join(CONS_COLS)}) "
                f"VALUES ({', '.join(['%s'] * (len(CONS_COLS) + 2))}) ON CONFLICT (symbol, day) "
                f"DO UPDATE SET {', '.join(f'{c} = EXCLUDED.{c}' for c in CONS_COLS)}",
                (sym, day, *vals))
        if ests:
            cur.executemany(
                f"INSERT INTO analyst_estimates (symbol, day, period, {', '.join(EST_COLS)}) "
                f"VALUES ({', '.join(['%s'] * (len(EST_COLS) + 3))}) ON CONFLICT (symbol, day, period) "
                f"DO UPDATE SET {', '.join(f'{c} = EXCLUDED.{c}' for c in EST_COLS)}",
                [(sym, day, e["period"], *[e[c] for c in EST_COLS]) for e in ests])
        if acts:
            cur.executemany(
                "INSERT INTO analyst_actions (symbol, firm, graded_at, action, from_grade, to_grade, "
                "pt_action, pt_prior, pt_current) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (symbol, firm, graded_at) DO UPDATE SET action = EXCLUDED.action, "
                "from_grade = EXCLUDED.from_grade, to_grade = EXCLUDED.to_grade, "
                "pt_action = EXCLUDED.pt_action, pt_prior = EXCLUDED.pt_prior, "
                "pt_current = EXCLUDED.pt_current",
                [(sym, a["firm"], a["graded_at"], a["action"], a["from_grade"], a["to_grade"],
                  a["pt_action"], a["pt_prior"], a["pt_current"]) for a in acts])
    conn.commit()


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get  # reuse the site's crumb-aware Yahoo client
    min_mcap = float(os.environ.get("ANALYST_MIN_MCAP", "300e6"))
    symbols = [r[0] for r in conn.execute("""
        SELECT t.symbol FROM tickers t JOIN quotes q USING (symbol)
        WHERE t.active AND NOT t.is_etf
          AND (q.analyst_rating IS NOT NULL OR q.market_cap >= %s)
        ORDER BY q.market_cap DESC NULLS LAST""", (min_mcap,))]
    if limit:
        symbols = symbols[:limit]
    if not symbols:
        raise RuntimeError("no covered tickers; run the prices job first")

    day = date.today()
    since = datetime.now(timezone.utc) - timedelta(days=365 * ACTIONS_YEARS)

    # Stop early instead of sleeping for hours when Yahoo blocks us: a time budget,
    # and a breaker that trips after a long run of back-to-back failures.
    deadline = time.monotonic() + 60 * float(os.environ.get("ANALYST_MAX_MINUTES", "40"))
    state = {"streak": 0, "tripped": False}

    def work(sym, tries=3):
        err = None
        for attempt in range(tries):
            if state["tripped"] or time.monotonic() > deadline:
                state["tripped"] = True
                return sym, None, err or RuntimeError("skipped: Yahoo blocking or time budget used")
            try:
                res = fetch(sym, yahoo_get)
                state["streak"] = 0
                return sym, res, None
            except Exception as e:
                if "404" in str(e):
                    state["streak"] = 0
                    return sym, None, None  # Yahoo has no summary for this one
                err = e
                time.sleep((10 if "429" in str(e) else 2) * (attempt + 1))
        state["streak"] += 1
        if state["streak"] >= 25:
            state["tripped"] = True
        return sym, None, err

    def results():
        retry = []
        with ThreadPoolExecutor(max_workers=THREADS) as ex:
            for sym, res, err in ex.map(work, symbols):
                if err is not None:
                    retry.append(sym)
                else:
                    yield sym, res, None
        if state["tripped"]:
            log(f"  stopped early (Yahoo blocking or time budget); {len(retry)} symbols skipped")
            for sym in retry:
                yield sym, None, RuntimeError("skipped")
            return
        if retry:  # rate-limited ones: once more, slowly
            log(f"  retrying {len(retry)} symbols")
            time.sleep(30)
            for sym in retry:
                yield work(sym, tries=4)
                time.sleep(1)

    stored = empty = failed = 0
    for sym, res, err in results():
        if err is not None:
            failed += 1
            if failed <= 20:
                log(f"  {sym}: {type(err).__name__}: {str(err)[:160]}")
            continue
        if res is None:
            empty += 1
            continue
        try:
            cons, ests, acts = parse(res, since)
            if not (cons or ests or acts):
                empty += 1
                continue
            save(conn, sym, day, cons, ests, acts)
            stored += 1
        except Exception as e:
            conn.rollback()
            failed += 1
            log(f"  {sym}: save failed: {type(e).__name__}: {e}")
    conn.execute("DELETE FROM analyst_actions WHERE graded_at < %s", (since,))
    conn.commit()
    log(f"analysts: {stored} stored, {empty} without coverage, {failed} failed "
        f"(of {len(symbols)})")
    if failed > len(symbols) / 4:
        raise RuntimeError(f"{failed} of {len(symbols)} symbols failed")
    return stored
