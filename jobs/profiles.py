"""
Company profile and share statistics from Yahoo quoteSummary, one stock at a time, into
company_profile: country, state, employees, year founded, float, short interest, insider and
institutional ownership, last split, dividend dates, all-time high/low and quarterly EPS
against the estimate (Yahoo gives four quarters; earlier ones are kept, up to 20). The business summary and Yahoo industry go to company_text, with the
investment themes tagged from them (themes.py); every run re-tags all stocks, so rule changes apply at once.
It gives each stock its sector and industry (jobs/sectors.py).

Rolling: each run refreshes the stocks whose profile is oldest (never fetched first), up to
PER_RUN, so every stock is refreshed about every REFRESH_DAYS. Employee counts keep the previous
count when it changes, for employee growth. Safe to re-run.
"""
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

import leadership
import themes
from jobs import sectors
from jobs.common import int_or_none, log, num

MODULES = "assetProfile,defaultKeyStatistics,summaryDetail,calendarEvents,earningsHistory"
PER_RUN = 1500
REFRESH_DAYS = 6
# Companies that just reported go first, nightly until two days after the report: the earnings calendar
# (features/home.py) shows the result from their earnings history.
JUST_REPORTED = ("q.last_earnings_at > now() - interval '10 days' "
                 "AND p.fetched_at < q.last_earnings_at + interval '2 days'")
THREADS = 4
FOUNDED_RE = re.compile(r"\b(?:founded|incorporated|established|formed|organized|organised)\s+in\s+(\d{4})\b", re.I)

COLS = ["country", "state", "city", "employees", "founded", "float_shares", "shares_short", "shares_short_prior",
        "short_date", "short_ratio", "short_pct_float", "short_pct_shares", "insider_pct", "inst_pct",
        "split_factor", "split_date", "ex_div_date", "div_pay_date", "last_div", "last_div_date", "avg_yield_5y",
        "ath", "atl", "fy_end", "last_quarter", "earnings"]


def _raw(d, k):
    v = (d or {}).get(k)
    return num(v.get("raw") if isinstance(v, dict) else v)


def _day(d, k):
    v = _raw(d, k)
    return datetime.fromtimestamp(v, timezone.utc).date() if v else None


def founded(summary):
    """Year founded, from the business summary ("... was founded in 1886 and is headquartered ...")."""
    years = [int(y) for y in FOUNDED_RE.findall(summary or "") if 1600 <= int(y) <= date.today().year]
    return min(years) if years else None


def parse(r):
    """quoteSummary result -> {column: value}."""
    ap, ks = r.get("assetProfile") or {}, r.get("defaultKeyStatistics") or {}
    sd, ce = r.get("summaryDetail") or {}, r.get("calendarEvents") or {}
    hist = []
    for h in (r.get("earningsHistory") or {}).get("history") or []:
        q = _day(h, "quarter")
        a, e = _raw(h, "epsActual"), _raw(h, "epsEstimate")
        if q and a is not None:
            hist.append({"q": q.isoformat(), "a": a, "e": e})
    hist.sort(key=lambda x: x["q"])
    pct = lambda v: v if v is not None and 0 <= v <= 1.5 else None   # Yahoo fractions; beyond 150% is bad data
    split = ks.get("lastSplitFactor")
    return {
        "country": ap.get("country") or None, "state": ap.get("state") or None, "city": ap.get("city") or None,
        "employees": int_or_none(ap.get("fullTimeEmployees")) or None,
        "founded": founded(ap.get("longBusinessSummary")),
        "float_shares": int_or_none(_raw(ks, "floatShares")) or None,
        "shares_short": int_or_none(_raw(ks, "sharesShort")), "shares_short_prior": int_or_none(_raw(ks, "sharesShortPriorMonth")),
        "short_date": _day(ks, "dateShortInterest"), "short_ratio": _raw(ks, "shortRatio"),
        "short_pct_float": pct(_raw(ks, "shortPercentOfFloat")), "short_pct_shares": pct(_raw(ks, "sharesPercentSharesOut")),
        "insider_pct": pct(_raw(ks, "heldPercentInsiders")), "inst_pct": pct(_raw(ks, "heldPercentInstitutions")),
        "split_factor": split if isinstance(split, str) and split else None, "split_date": _day(ks, "lastSplitDate"),
        "ex_div_date": _day(sd, "exDividendDate") or _day(ce, "exDividendDate"), "div_pay_date": _day(ce, "dividendDate"),
        "last_div": _raw(ks, "lastDividendValue"), "last_div_date": _day(ks, "lastDividendDate"),
        "avg_yield_5y": (_raw(sd, "fiveYearAvgDividendYield") or 0) / 100 or None,
        "ath": _raw(sd, "allTimeHigh"), "atl": _raw(sd, "allTimeLow"),
        "fy_end": _day(ks, "lastFiscalYearEnd"), "last_quarter": _day(ks, "mostRecentQuarter"),
        "earnings": json.dumps(hist) if hist else None,
        "summary": (ap.get("longBusinessSummary") or "").strip() or None,
        "yahoo_industry": ap.get("industry") or None,
    }


def fetch(sym, yahoo_get):
    try:
        d = yahoo_get(f"/v10/finance/quoteSummary/{sym}", {"modules": MODULES}, crumb=True, timeout=15)
        res = ((d.get("quoteSummary") or {}).get("result") or [None])[0]
        return sym, parse(res) if res else None, None
    except Exception as e:
        return sym, None, e


def save(conn, rows):
    """rows: [(symbol, parsed)]. An employee count that changed keeps the old one as employees_prev."""
    if not rows:
        return
    cols = ", ".join(COLS)
    sql = (f"INSERT INTO company_profile (symbol, {cols}, employees_at, fetched_at) "
           f"VALUES (%s, {', '.join(['%s'] * len(COLS))}, CASE WHEN %s::int IS NULL THEN NULL ELSE CURRENT_DATE END, now()) "
           "ON CONFLICT (symbol) DO UPDATE SET "
           + ", ".join(f"{c} = EXCLUDED.{c}" for c in COLS if c != "employees") + ", "
           "employees_prev = CASE WHEN EXCLUDED.employees IS DISTINCT FROM company_profile.employees "
           "  AND EXCLUDED.employees IS NOT NULL AND company_profile.employees IS NOT NULL "
           "  THEN company_profile.employees ELSE company_profile.employees_prev END, "
           "employees_prev_at = CASE WHEN EXCLUDED.employees IS DISTINCT FROM company_profile.employees "
           "  AND EXCLUDED.employees IS NOT NULL AND company_profile.employees IS NOT NULL "
           "  THEN company_profile.employees_at ELSE company_profile.employees_prev_at END, "
           "employees_at = CASE WHEN EXCLUDED.employees IS DISTINCT FROM company_profile.employees "
           "  AND EXCLUDED.employees IS NOT NULL THEN CURRENT_DATE ELSE company_profile.employees_at END, "
           "employees = COALESCE(EXCLUDED.employees, company_profile.employees), fetched_at = now()")
    kept = dict(conn.execute("SELECT symbol, earnings FROM company_profile WHERE symbol = ANY(%s)", ([s for s, _ in rows],)).fetchall())
    for s, p in rows:   # keep the quarters Yahoo no longer lists
        got = leadership.quarters(kept.get(s), json.loads(p["earnings"] or "[]"))
        p["earnings"] = json.dumps(got) if got else None
    with conn.cursor() as cur:
        cur.executemany(sql, [(s, *[p[c] for c in COLS], p["employees"]) for s, p in rows])
        cur.executemany(
            "INSERT INTO company_text (symbol, summary, yahoo_industry, themes, updated_at) "
            "VALUES (%s, %s, %s, %s, now()) ON CONFLICT (symbol) DO UPDATE SET summary = EXCLUDED.summary, "
            "yahoo_industry = COALESCE(EXCLUDED.yahoo_industry, company_text.yahoo_industry), themes = EXCLUDED.themes, updated_at = now()",
            [(s, p["summary"], p["yahoo_industry"], themes.tags(p["summary"], p["yahoo_industry"]))
             for s, p in rows if p.get("summary")])
    conn.commit()


def retag(conn):
    """Re-tag every stored summary with the current rules; returns how many changed."""
    rows = conn.execute("SELECT symbol, summary, yahoo_industry, themes FROM company_text").fetchall()
    changed = [(t, s) for s, text, ind, old in rows if (t := themes.tags(text, ind)) != list(old or [])]
    if changed:
        with conn.cursor() as cur:
            cur.executemany("UPDATE company_text SET themes = %s WHERE symbol = %s", changed)
        conn.commit()
    return len(changed)


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get
    symbols = [r[0] for r in conn.execute(
        """SELECT t.symbol FROM tickers t JOIN quotes q USING (symbol)
           LEFT JOIN company_profile p USING (symbol)
           WHERE t.active AND NOT t.is_etf AND q.market_cap > 0
             AND (p.symbol IS NULL OR p.fetched_at < now() - make_interval(days => %s) OR """ + JUST_REPORTED + """)
           ORDER BY (""" + JUST_REPORTED + """) IS TRUE DESC, p.fetched_at NULLS FIRST, q.market_cap DESC LIMIT %s""",
        (REFRESH_DAYS, limit or PER_RUN))]
    log(f"profiles: {len(symbols)} to fetch")
    done = failed = 0
    batch = []
    with ThreadPoolExecutor(max_workers=THREADS) as ex:
        for sym, p, err in ex.map(lambda s: fetch(s, yahoo_get), symbols):
            if err is not None:
                failed += 1
                if failed <= 20:
                    log(f"  {sym}: {type(err).__name__}: {err}")
                if "429" in str(err):
                    time.sleep(5)
                continue
            if p:
                batch.append((sym, p))
                done += 1
            if len(batch) >= 200:
                save(conn, batch)
                batch = []
    save(conn, batch)
    log(f"profiles: {done} saved, {failed} failed; themes re-tagged for {retag(conn)} stocks, sector or industry changed for {sectors.update(conn)}")
    if symbols and failed > max(30, len(symbols) // 2):
        raise RuntimeError(f"{failed} of {len(symbols)} profiles failed")
    return done
