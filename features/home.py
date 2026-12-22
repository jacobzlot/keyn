"""
Data for the blocks of the home page (home.html). The market map, sentiment and trending endpoints are in app.py.

  GET /api/calendar/earnings?week=YYYY-MM-DD   one week of earnings reports: who, when, the EPS estimate
                                               and, once reported, the result. Everyone gets the same
                                               answer; the page picks out the visitor's own stocks.
  GET /api/calendar/earnings?symbols=A,B       the next report of each of these stocks
  GET /api/ideas?set=keyn&sector=&size=        a short ranked list of stocks (IDEAS)
  GET /api/analyst-moves                       the latest rating upgrades and downgrades
  GET /api/me/rated                            stocks the member rated, still inside the rating's horizon

Report dates come from Yahoo (nightly, jobs/prices.py) and the SEC's 8-K filings (jobs/sec_events.py),
estimates from analyst_estimates, results from company_profile.earnings (jobs/profiles.py).
"""
import datetime as dt
import json
import logging
import re
from zoneinfo import ZoneInfo

from flask import Blueprint, jsonify, request

from features.accounts import current_user, login_required
from features.common import ApiError, ok, require_db, rows
from features.news import rated_symbols

log = logging.getLogger("keyn.home")
bp = Blueprint("home", __name__)

CACHED = None                # set by features.register: app.cached
TABLE_NOW = None             #   app._screen_table_now() -> the screener table, None while it is being built
VIEWER_HAS = None            #   app.viewer_has(feature)
PER_VIEWER = None            #   app.per_viewer(response, ttl)

ET = ZoneInfo("America/New_York")
SYM_RE = re.compile(r"^[A-Z0-9.^=-]{1,12}$")
TTL = 1800
WEEKS_BACK, WEEKS_AHEAD = 4, 9
NOTABLE_CAP = 2e9            # the week bars count companies worth this much or more
MAX_LAG = 91                 # days from a quarter's end to its report; more and the report is about a later quarter


NAME_TAIL = re.compile(r"\s+(?:-\s+)?(?:(?:un)?sponsored\s+)?(?:american deposit|ads\b|(?:class|series) [a-d]\b"
                       r"|common (?:stock|shares?)\b|ordinary shares?\b|closed end fund\b|new york regist).*$", re.I)


def short_name(name):
    """The company without its share class: 'Uxin Limited - American Depositary Shares' -> 'Uxin Limited'."""
    return NAME_TAIL.sub("", name or "") or name


def public(data, ttl):
    resp = jsonify(data)
    resp.headers["Cache-Control"] = f"public, max-age={ttl}"
    return resp


# ── Earnings calendar ───────────────────────────────────────────────────────
def _easter(y):
    a, b, c = y % 19, y // 100, y % 100
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    k = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m = (a + 11 * h + 22 * k) // 451
    return dt.date(y, (h + k - 7 * m + 114) // 31, (h + k - 7 * m + 114) % 31 + 1)


def _nth(y, month, weekday, n):
    d = dt.date(y, month, 1)
    return d + dt.timedelta(days=(weekday - d.weekday()) % 7 + 7 * (n - 1))


def holidays(y):
    """{date: name} of the days the US stock market is closed that year."""
    out = {_nth(y, 1, 0, 3): "Martin Luther King Jr. Day", _nth(y, 2, 0, 3): "Presidents' Day",
           _easter(y) - dt.timedelta(days=2): "Good Friday", _nth(y, 6, 0, 1) - dt.timedelta(days=7): "Memorial Day",
           _nth(y, 9, 0, 1): "Labor Day", _nth(y, 11, 3, 4): "Thanksgiving"}
    for m, d, name in ((1, 1, "New Year's Day"), (6, 19, "Juneteenth"), (7, 4, "Independence Day"), (12, 25, "Christmas")):
        day = dt.date(y, m, d)
        if day.weekday() == 6:
            day += dt.timedelta(days=1)
        elif day.weekday() == 5:
            if m == 1:       # a Saturday New Year's Day isn't made up on the Friday (the year's last trading day)
                continue
            day -= dt.timedelta(days=1)
        out[day] = name
    return out


def monday(d):
    return d - dt.timedelta(days=d.weekday())


def _trading_day(d):
    """A weekend date moves to the Monday the market first reacts to it."""
    return d + dt.timedelta(days=7 - d.weekday()) if d.weekday() >= 5 else d


def _session(at):
    """'am' before the open, 'pm' after the close, else None (in market hours, usually a placeholder time)."""
    h = at.hour + at.minute / 60
    return "am" if h < 9.5 else "pm" if h >= 16 else None


def _covers(quarter_end, day):
    """True when a report on `day` is the one for the quarter that ended on quarter_end."""
    return quarter_end is not None and 0 <= (day - quarter_end).days <= MAX_LAG


def _last_report(r, latest):
    """(date, time, matched) of the company's last report, or None. latest: its newest stored quarterly
    result. The report is the first date that fits that quarter: later 8-Ks for the same quarter
    (monthly figures, say) aren't reports. When neither date fits, the newer one wins, unmatched: the
    company has reported and its result isn't stored yet."""
    at = sorted((x.astimezone(ET) for x in (r["last_earnings_at"], r["sec_at"]) if x), key=lambda x: x)
    if not at:
        return None
    q = dt.date.fromisoformat(latest["q"]) if latest else None
    fit = next((x for x in at if _covers(q, x.date())), None)
    best = fit or at[-1]
    return best.date(), _session(best), fit is not None


def _result(h):
    """'beat', 'miss' or 'met', and the surprise as a fraction (None when the estimate is too close to 0)."""
    a, e = h.get("a"), h.get("e")
    if a is None or e is None:
        return None, None
    diff = round(a, 2) - round(e, 2)
    pct = (a - e) / abs(e) if abs(e) >= 0.02 else None
    return ("beat" if diff > 0 else "miss" if diff < 0 else "met"), (pct if pct is not None and abs(pct) <= 5 else None)


def events_of(r, est, today):
    """Up to two calendar entries for one company: its last report and its next one."""
    base = {"s": r["symbol"], "n": short_name(r["name"]), "c": r["market_cap"]}
    hist = r["earnings"] if isinstance(r["earnings"], list) else json.loads(r["earnings"] or "[]")
    latest = next((h for h in reversed(hist) if h.get("q")), None)
    out, last = [], _last_report(r, latest)
    if last and last[0] <= today:
        day, when, matched = last
        res, pct = _result(latest) if matched else (None, None)
        out.append({**base, "d": day, "t": when, "done": True, "r": res, "x": pct,
                    "a": latest["a"] if matched else None, "e": latest.get("e") if matched else None})
    if r["earnings_at"]:
        at = r["earnings_at"].astimezone(ET)
        day, guess = at.date(), bool(r["earnings_estimated"]) or r["earnings_estimated"] is None
        reported = last and abs((day - last[0]).days) <= 5
        # a day already past without a report was only ever a guess, unless it had been confirmed
        if not reported and (day >= today or not guess):
            e = next((x for x in est if _covers(x["end_date"], day)), None)
            out.append({**base, "d": day, "t": None if guess else _session(at), "guess": guess,
                        "e": e["eps_avg"] if e else None})
    return out


def _load_events():
    today = dt.datetime.now(ET).date()
    est = {}
    for e in rows("""SELECT DISTINCT ON (symbol, period) symbol, period, end_date, eps_avg FROM analyst_estimates
                     WHERE period IN ('0q', '+1q') AND day >= CURRENT_DATE - 14 ORDER BY symbol, period, day DESC"""):
        est.setdefault(e["symbol"], []).append(e)
    companies = rows("""
        SELECT t.symbol, t.name, t.cik, q.market_cap, q.avg_volume_3m, q.earnings_at, q.earnings_estimated,
               q.last_earnings_at, s.earnings_at AS sec_at, p.earnings
        FROM quotes q JOIN tickers t USING (symbol)
        LEFT JOIN company_profile p USING (symbol) LEFT JOIN sec_events s ON s.cik = t.cik
        WHERE t.active AND NOT t.is_etf AND q.market_cap > 0
          AND (q.earnings_at IS NOT NULL OR q.last_earnings_at IS NOT NULL OR s.earnings_at IS NOT NULL)
        ORDER BY q.avg_volume_3m DESC NULLS LAST""")
    main, out, results = {}, [], {}
    for r in companies:
        # one company, several share classes: the most traded one stands for it, the others name it ("of")
        of = main.setdefault(r["cik"], r["symbol"]) if r["cik"] else r["symbol"]
        for ev in events_of(r, est.get(r["symbol"], ()), today):
            ev["on"] = _trading_day(ev["d"])
            if of != r["symbol"]:
                ev["of"] = of
            elif ev.get("r"):
                results[r["symbol"]] = ev
            out.append(ev)
    for ev in out:           # a share class without its own figures did as well as the company (its EPS can differ)
        same = results.get(ev.get("of"))
        if same and ev.get("done") and not ev["r"] and abs((ev["d"] - same["d"]).days) <= 5:
            ev.update(r=same["r"], x=same["x"])
    out.sort(key=lambda e: -e["c"])
    return {"today": today, "events": out}


def _events():
    return CACHED("home:earnings", TTL, _load_events)


def _row(e):
    """One entry as the page gets it; empty fields left out."""
    r = {"s": e["s"], "n": e["n"], "c": e["c"], "d": e["on"].isoformat(), "t": e["t"], "guess": e.get("guess"),
         "done": e.get("done"), "e": e.get("e"), "a": e.get("a"), "r": e.get("r"), "x": e.get("x"), "of": e.get("of"),
         "real": e["d"].isoformat() if e["d"] != e["on"] else None}
    return {k: v for k, v in r.items() if v is not None and v is not False}


@bp.route("/api/calendar/earnings")
def api_earnings():
    require_db()
    want = [s for s in request.args.get("symbols", "").upper().split(",") if s]
    if want:
        if len(want) > 100 or not all(SYM_RE.match(s) for s in want):
            raise ApiError("symbols must be up to 100 tickers")
        ev, want = _events(), set(want)
        nxt = [e for e in ev["events"] if e["s"] in want and not e.get("done") and e["d"] >= ev["today"]]
        return public({"next": [_row(e) for e in sorted(nxt, key=lambda e: e["d"])]}, 600)

    ev = _events()
    today = dt.datetime.now(ET).date()
    this = monday(_trading_day(today))
    try:
        week = monday(dt.date.fromisoformat(request.args["week"])) if request.args.get("week") else this
    except ValueError:
        raise ApiError("week must be a date like 2027-01-25") from None
    weeks = [this + dt.timedelta(weeks=i) for i in range(-WEEKS_BACK, WEEKS_AHEAD + 1)]
    if week not in weeks:
        raise ApiError("That week is outside the calendar", 404)
    count = dict.fromkeys(weeks, 0)
    for e in ev["events"]:
        w = monday(e["on"])
        if w in count and e["c"] >= NOTABLE_CAP and "of" not in e:
            count[w] += 1
    days = [week + dt.timedelta(days=i) for i in range(5)]
    closed = {**holidays(week.year), **holidays(days[-1].year)}
    return public({
        "today": today.isoformat(), "week": week.isoformat(), "thisWeek": this.isoformat(),
        "days": [{"d": d.isoformat(), **({"closed": closed[d]} if d in closed else {})} for d in days],
        "weeks": [{"w": w.isoformat(), "n": n} for w, n in count.items()],
        "rows": [_row(e) for e in ev["events"] if days[0] <= e["on"] <= days[-1]],
    }, 600)


# ── Stock ideas ─────────────────────────────────────────────────────────────
# key: (columns it reads, test, sort, best first). A test only sees rows where every column has a value.
IDEAS = {
    "keyn": (("keyn", "keyn_pts"), lambda r: r["keyn"] >= 8, "keyn_pts", True),
    "street": (("wall_street", "analysts", "upside"),
               lambda r: r["wall_street"] >= 4.5 and r["analysts"] >= 10 and 0 < r["upside"] <= 2, "upside", True),
    "dividend": (("div_yield", "div_years", "payout"),
                 lambda r: 0.025 <= r["div_yield"] <= 0.12 and r["div_years"] >= 10 and 0 < r["payout"] <= 0.75,
                 "div_yield", True),
    "insiders": (("ins_buyers_90", "ins_buy_90"), lambda r: r["ins_buyers_90"] >= 3, "ins_buy_90", True),
    "sale": (("keyn", "off_high"), lambda r: r["keyn"] >= 8 and r["off_high"] <= -0.2, "off_high", False),
    "trend": (("technical", "perf_3m"), lambda r: r["technical"] >= 4.5 and r["perf_3m"] > 0, "perf_3m", True),
}
SIZES = {"": (300e6, None), "large": (10e9, None), "mid": (2e9, 10e9), "small": (300e6, 2e9)}
IDEAS_MAX = 30              # the page asks for live prices for all of them: at most 40 per request


def pick(cols, name, sector, size):
    need, test, sort, desc = IDEAS[name]
    lo, hi = SIZES[size]
    keys = dict.fromkeys(("symbol", "name", "price", "change_pct", "market_cap", "sector", *need))
    out = []
    for i, cap in enumerate(cols["market_cap"]):
        if not cap or cap < lo or (hi and cap >= hi) or (sector and cols["sector"][i] != sector):
            continue
        if any(cols[k][i] == bad for k, bad in (("primary", "No"), ("is_spac", "Yes")) if k in cols):
            continue
        r = {k: cols[k][i] for k in keys}
        if all(r[k] is not None for k in need) and test(r):
            out.append(r)
    out.sort(key=lambda r: ((-r[sort] if desc else r[sort]), -r["market_cap"]))
    return [{**r, "name": short_name(r["name"])} for r in out[:IDEAS_MAX]]


@bp.route("/api/ideas")
def api_ideas():
    require_db()
    name, sector, size = (request.args.get(k, "") for k in ("set", "sector", "size"))
    if name not in IDEAS or size not in SIZES or len(sector) > 40:
        raise ApiError("Unknown list")
    import screener_data
    # a list built on advanced screener columns is part of the same plan feature
    paid = any(screener_data.is_paid(k) for k in IDEAS[name][0])
    if paid and not VIEWER_HAS("advanced_screener"):
        resp = jsonify({"locked": True, "rows": []})
        resp.headers["Cache-Control"] = "private, no-store"      # so it opens right after an upgrade
        return resp
    t = TABLE_NOW()
    if t is None:            # just after a deploy; the page asks again
        resp = jsonify({"error": "warming up"})
        resp.headers["Retry-After"] = "5"
        return resp, 503
    if sector and sector not in t["cols"]["sector"]:
        raise ApiError("Unknown sector")
    resp = public({"as_of": t["as_of"], "rows": pick(t["cols"], name, sector, size)}, 600)
    return PER_VIEWER(resp, 600) if paid else resp


# ── Analyst moves ───────────────────────────────────────────────────────────
def _load_moves():
    # a month, not a week: Yahoo's feed of rating changes can stand still for weeks
    return [{"s": r["symbol"], "n": short_name(r["name"]), "c": r["market_cap"], "firm": r["firm"], "up": r["action"] == "up",
             "from": r["from_grade"] or None, "to": r["to_grade"] or None, "pt": r["pt_current"] or None,
             "was": r["pt_prior"] or None, "at": int(r["graded_at"].timestamp())}
            for r in rows("""
        SELECT a.symbol, t.name, q.market_cap, btrim(a.firm) AS firm, a.action, a.from_grade, a.to_grade,
               a.pt_prior, a.pt_current, a.graded_at
        FROM analyst_actions a JOIN tickers t USING (symbol) JOIN quotes q USING (symbol)
        WHERE a.action IN ('up', 'down') AND a.graded_at > now() - interval '30 days' AND a.graded_at <= now()
          AND t.active AND NOT t.is_etf AND q.market_cap >= 300e6
        ORDER BY (a.graded_at AT TIME ZONE 'America/New_York')::date DESC, q.market_cap DESC LIMIT 800""")]


@bp.route("/api/analyst-moves")
def api_analyst_moves():
    require_db()
    return public({"rows": CACHED("home:moves", TTL, _load_moves)}, 600)


# ── The member's stocks ─────────────────────────────────────────────────────
@bp.route("/api/me/rated")
@login_required
def api_rated():
    """Portfolio and lists are already in the browser; ratings aren't."""
    return ok({"symbols": rated_symbols(current_user()["id"])[:100]})
