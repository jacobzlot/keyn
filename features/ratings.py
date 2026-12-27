"""
Member ratings: public Buy / Hold / Sell calls with optional price targets, scored like a
sell-side analyst's track record and ranked against other members and Wall Street firms.

Rules
- Ratings are permanent (a DB trigger refuses edits and deletes). Changing your mind means
  posting a new rating, which closes the previous one on that stock.
- A rating can be anonymous: it counts toward the member's score, but pages show
  "Anonymous member" instead of the name. The profile setting is the default for new ratings.
- At most one new rating per stock per day, and RATINGS_PER_DAY overall.

Scoring (nightly, plus right after a member rates)
- Each rating is measured from its posting price to the earliest of: horizon end, the member's
  next rating on that stock, or today. Returns use split/dividend-adjusted closes.
- Excess return = stock return - S&P 500 (SPY) return over the same days, signed so a Sell
  scores when the stock lags. Holds are shown but not scored.
- A Buy/Sell counts once it is MIN_AGE_DAYS old or closed: success = positive excess.
- Ranking score = average excess return x n / (n + SHRINK): a few lucky calls can't top the board.
  Ranked once an analyst has MIN_RANKED scored calls. The K score shown on the site is the percentile
  as 0-100 (k_score): 87 is ahead of 87% of the ranked analysts.
- Wall Street firms (analyst_actions: upgrades, downgrades, reiterations) are scored the same way.
  A firm needs a call in the last ACTIVE_DAYS to be ranked, so the board only lists firms that still publish.
- A call from before the stored closes begin has no start price, so it is listed but not scored.
"""
import datetime
import json
import math
import re
import threading
from collections import defaultdict
from zoneinfo import ZoneInfo

from flask import Blueprint, request

import db

from features.accounts import current_user, login_required
from features.common import ApiError, body, ok, one, rate_limit, require_db, rows, text
from forecast import _split_factor, all_splits

bp = Blueprint("ratings", __name__)

QUOTE = None                 # set by features.register: app._quote(sym) -> {"price": ...}
BENCH = "SPY"
ET = ZoneInfo("America/New_York")
MIN_AGE_DAYS = 30
START_GAP = datetime.timedelta(days=5)   # a call can wait this long for its first close (long weekends)
MIN_RANKED = 5
SHRINK = 10
ACTIVE_DAYS = 92              # a firm without a call for this long leaves the leaderboard
RATINGS_PER_DAY = 20
HORIZONS = (90, 180, 365)
SYMBOL_RE = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")

BUY = {"strong buy", "buy", "outperform", "overweight", "positive", "accumulate", "add", "market outperform",
       "sector outperform", "top pick", "conviction buy", "long term buy", "moderate buy", "speculative buy",
       "outperformer", "strong outperform", "above average", "buy (high risk)", "trading buy"}
HOLD = {"hold", "neutral", "equal weight", "market perform", "sector perform", "in line", "inline", "peer perform",
        "sector weight", "mixed", "perform", "fair value", "market weight", "average", "neutral weight"}
SELL = {"sell", "strong sell", "underperform", "underweight", "negative", "reduce", "sector underperform",
        "market underperform", "moderate sell", "below average", "underperformer"}


def k_score(percentile):
    """An analyst's K score, 0-100, from analyst_scores.percentile. None until they are ranked."""
    return None if percentile is None else int(percentile * 100 + 0.5)


# The same in SQL (s: analyst_scores), for the screener's "top firms"
K_SCORE_SQL = "floor(s.percentile * 100 + 0.5)"


def grade_to_rating(g):
    g = re.sub(r"[-_]", " ", (g or "").strip().lower())
    return "buy" if g in BUY else "hold" if g in HOLD else "sell" if g in SELL else None


# ── Prices ──────────────────────────────────────────────────────────────────
class Series:
    """Adjusted daily closes for one symbol. Rows without adj_close (the nightly snapshot)
    carry the last known adj/close factor forward."""

    def __init__(self, rows_):
        self.days, self.adj, self.raw = [], [], []
        f = 1.0
        for day, close, adj in rows_:
            if close is None or close <= 0:
                continue
            if adj and adj > 0:
                f = adj / close
            self.days.append(day); self.raw.append(close); self.adj.append(close * f)

    def idx_on_or_before(self, day):
        import bisect
        i = bisect.bisect_right(self.days, day) - 1
        return i if i >= 0 else None

    def idx_on_or_after(self, day):
        import bisect
        i = bisect.bisect_left(self.days, day)
        return i if i < len(self.days) else None


def load_series(conn, symbols, since):
    out = defaultdict(list)
    for sym, day, close, adj in conn.execute(
            """SELECT symbol, day, close, adj_close FROM price_daily
               WHERE symbol = ANY(%s) AND day >= %s ORDER BY symbol, day""", (list(set(symbols)), since)):
        out[sym].append((day, close, adj))
    return {s: Series(r) for s, r in out.items()}


def load_splits(conn, symbols):
    """{symbol: [(date, ratio)]} for the symbols that have split."""
    return {sym: sp for sym, js, day, ratio in conn.execute(
        """SELECT symbol, l.splits, c.split_date, c.split_factor FROM unnest(%s::text[]) AS s (symbol)
           LEFT JOIN price_long l USING (symbol) LEFT JOIN company_profile c USING (symbol)
           WHERE l.splits <> '[]' OR c.split_date IS NOT NULL""", (list(set(symbols)),))
        if (sp := all_splits(js, {"split_date": day, "split_factor": ratio}))}


def in_todays_shares(r, splits):
    """A member rating with its posting price and target converted for splits since it was posted, like the
    stored closes. New York's date: a rating the evening before a split is already the next day in UTC."""
    f = _split_factor(r["created_at"].astimezone(ET).date(), splits)
    return r if f == 1 else {**r, "price_at": r["price_at"] / f, "price_target": r["price_target"] and r["price_target"] / f}


def measure(r, s, bench, today, closed_by_day=None):
    """Outcome of one rating dict (rating, created_at, horizon_days, price_at|None, price_target).
    price_at None = start at the close of the posting day (Wall Street actions).
    price_at and price_target must be in today's shares, like the closes (in_todays_shares, score_firms).
    None when it can't be measured, including a call from before the closes of the stock or SPY begin."""
    d0 = r["created_at"].date() if hasattr(r["created_at"], "date") else r["created_at"]
    limit = min(d0 + datetime.timedelta(days=r["horizon_days"]), today)
    closed = limit < today
    if closed_by_day is not None and closed_by_day < limit:
        limit, closed = closed_by_day, True
    if s is None or bench is None:
        return None
    i0, b0 = s.idx_on_or_after(d0), bench.idx_on_or_after(d0)
    i1, b1 = s.idx_on_or_before(limit), bench.idx_on_or_before(limit)
    if None in (i0, b0, i1, b1) or i1 < i0 or b1 < b0:
        return None
    if d0 < max(s.days[0], bench.days[0]) - START_GAP:
        return None      # else it would be measured from the first stored close, months after the call
    if r.get("price_at"):
        # posting price -> that day's close (same day, no dividend between), then adjusted closes
        ret = (s.adj[i1] / s.adj[i0]) * (s.raw[i0] / r["price_at"]) - 1
    else:
        ret = s.adj[i1] / s.adj[i0] - 1
    bret = bench.adj[b1] / bench.adj[b0] - 1
    sign = {"buy": 1, "sell": -1}.get(r["rating"])
    excess = (ret - bret) * sign if sign else None
    old_enough = closed or (today - d0).days >= MIN_AGE_DAYS
    success = (excess > 0) if (sign and old_enough) else None
    hit = None
    tgt, start = r.get("price_target"), r.get("price_at") or s.raw[i0]
    if tgt:
        window = s.raw[i0:i1 + 1]
        hit = (max(window) >= tgt) if tgt >= start else (min(window) <= tgt)
    return {"start_price": s.raw[i0], "end_day": s.days[i1], "end_price": s.raw[i1], "ret": ret, "bench_ret": bret, "excess": excess,
            "success": success, "target_hit": hit, "closed": closed, "scored": success is not None}


def aggregate(outcomes):
    sc = [o for o in outcomes if o and o["scored"]]
    tg = [o for o in outcomes if o and o["target_hit"] is not None and (o["closed"] or o["target_hit"])]
    n = len(sc)
    out = {"ratings": len(outcomes), "scored": n, "success_rate": None, "avg_excess": None, "avg_return": None,
           "target_hits": sum(1 for o in tg if o["target_hit"]), "targets": len(tg), "score": None}
    if n:
        out["success_rate"] = sum(1 for o in sc if o["success"]) / n
        out["avg_excess"] = sum(o["excess"] for o in sc) / n
        out["avg_return"] = sum(o["ret"] * o.get("dir", 1) for o in sc) / n      # direction-adjusted
        out["score"] = out["avg_excess"] * n / (n + SHRINK)
    return out


# ── Scoring job ─────────────────────────────────────────────────────────────
def _closers(items, key):
    """For ratings sorted by time: the day the next rating by the same entity on the same stock replaced it."""
    nxt, last = {}, {}
    for it in sorted(items, key=lambda x: x["created_at"], reverse=True):
        k = (key(it), it["symbol"])
        if k in last:
            nxt[id(it)] = last[k]
        last[k] = it
    return nxt


def score_users(conn, user_ids=None, today=None):
    """Outcomes for member ratings (all, or just these users). Returns per-user aggregates."""
    today = today or datetime.date.today()
    q = "SELECT id, user_id, symbol, rating, price_target, horizon_days, price_at, created_at FROM ratings"
    params = ()
    if user_ids:
        q += " WHERE user_id = ANY(%s)"; params = ([str(u) for u in user_ids],)
    rs = [dict(zip(("id", "user_id", "symbol", "rating", "price_target", "horizon_days", "price_at", "created_at"), r))
          for r in conn.execute(q, params).fetchall()]
    if not rs:
        return {}
    since = min(r["created_at"] for r in rs).date() - datetime.timedelta(days=7)
    series = load_series(conn, [r["symbol"] for r in rs] + [BENCH], since)
    splits = load_splits(conn, [r["symbol"] for r in rs])
    nxt = _closers(rs, lambda r: r["user_id"])
    per = defaultdict(list)
    for r in rs:
        rep = nxt.get(id(r))
        o = measure(in_todays_shares(r, splits.get(r["symbol"], ())), series.get(r["symbol"]), series.get(BENCH), today,
                    rep["created_at"].date() if rep else None)
        if o:
            o["dir"] = 1 if r["rating"] == "buy" else -1
            conn.execute("""INSERT INTO rating_outcomes (rating_id, end_day, end_price, ret, bench_ret, excess, success,
                                                         target_hit, closed, closed_by, updated_at)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                            ON CONFLICT (rating_id) DO UPDATE SET end_day = EXCLUDED.end_day, end_price = EXCLUDED.end_price,
                              ret = EXCLUDED.ret, bench_ret = EXCLUDED.bench_ret, excess = EXCLUDED.excess,
                              success = EXCLUDED.success, target_hit = EXCLUDED.target_hit, closed = EXCLUDED.closed,
                              closed_by = EXCLUDED.closed_by, updated_at = now()""",
                         (r["id"], o["end_day"], o["end_price"], o["ret"], o["bench_ret"], o["excess"], o["success"],
                          o["target_hit"], o["closed"], rep["id"] if rep else None))
        per[str(r["user_id"])].append(o)
    return {u: aggregate(v) for u, v in per.items()}


def score_firms(conn, today=None):
    today = today or datetime.date.today()
    acts = conn.execute("""SELECT firm, symbol, to_grade, pt_current, graded_at FROM analyst_actions
                           WHERE graded_at > now() - interval '3 years'""").fetchall()
    items = firm_items(acts)
    if not items:
        return {}
    nxt = _closers(items, lambda i: i["firm"])
    per = defaultdict(list)
    for it, o in zip(items, measure_firm_items(conn, items, nxt, today)):
        if o:
            o["dir"] = 1 if it["rating"] == "buy" else -1
        per[it["firm"]].append((it, o))
    return {f: {**aggregate([o for _, o in v]), "last_call": max(i["created_at"] for i, _ in v).date(), "detail": turned_out(v)}
            for f, v in per.items()}


def turned_out(pairs):
    """How a firm's scored calls did against the S&P 500, from (item, outcome) pairs: how many landed in each
    10-point step (below -50, -50 to -40, ... 40 to 50, 50 and up), and its best and worst call."""
    sc = [(i, o) for i, o in pairs if o and o["scored"]]
    if not sc:
        return None
    spread = [0] * 12
    for _, o in sc:
        spread[max(0, min(11, math.floor(o["excess"] * 10) + 6))] += 1
    sc.sort(key=lambda x: x[1]["excess"])
    call = lambda x: {"symbol": x[0]["symbol"], "rating": x[0]["rating"], "day": x[0]["created_at"].date().isoformat(),
                      "excess": round(x[1]["excess"] * 100, 1)}
    best, worst = call(sc[-1]), call(sc[0])
    return {"spread": spread, "best": best if best["excess"] > 0 else None, "worst": worst if worst["excess"] < 0 else None}


def firm_items(acts):
    """(firm, symbol, to_grade, pt_current, graded_at) rows as ratings measure() takes, without grades that
    aren't a Buy, Hold or Sell."""
    out = []
    for firm, sym, grade, pt, at in acts:
        rt = grade_to_rating(grade)
        if rt and firm:
            out.append({"firm": firm.strip(), "symbol": sym, "rating": rt, "price_target": pt or None,
                        "horizon_days": 365, "price_at": None, "created_at": at, "grade": grade})
    return out


def measure_firm_items(conn, items, closers, today):
    """measure() for each item, in order. Puts their price targets in today's shares: Yahoo leaves targets
    from before a split as published, while the stored closes are split-adjusted."""
    splits = load_splits(conn, [i["symbol"] for i in items])
    for i in items:
        if i["price_target"]:
            i["price_target"] /= _split_factor(i["created_at"].date(), splits.get(i["symbol"], ()))
    since = min(i["created_at"] for i in items).date() - datetime.timedelta(days=7)
    series = load_series(conn, [i["symbol"] for i in items] + [BENCH], since)
    out = []
    for it in items:
        rep = closers.get(id(it))
        out.append(measure(it, series.get(it["symbol"]), series.get(BENCH), today, rep["created_at"].date() if rep else None))
    return out


def active(last_call, newest):
    return bool(last_call and newest) and (newest - last_call).days <= ACTIVE_DAYS


def save_scores(conn, users, firms):
    """Write analyst_scores and rank everyone with enough scored calls."""
    allrows = [("user", k, v) for k, v in users.items()] + [("firm", k, v) for k, v in firms.items()]
    scored = sorted([x for x in allrows if x[2]["scored"] >= MIN_RANKED], key=lambda x: -x[2]["score"])
    place = {(k, e): i for i, (k, e, _) in enumerate(scored)}      # everyone's, for the K score
    n = len(scored)
    # counted from the newest call there is, so a feed that goes quiet doesn't empty the board
    newest = max((a["last_call"] for _, _, a in allrows if a.get("last_call")), default=None)
    ranked = [x for x in scored if x[0] == "user" or active(x[2]["last_call"], newest)]
    rank = {(k, e): i + 1 for i, (k, e, _) in enumerate(ranked)}
    urank = {e: i + 1 for i, (_, e, _) in enumerate([x for x in ranked if x[0] == "user"])}
    conn.execute("DELETE FROM analyst_scores")
    for kind, ent, a in allrows:
        rk, at = rank.get((kind, ent)), place.get((kind, ent))
        pct = None if at is None else 1 - at / n
        conn.execute("""INSERT INTO analyst_scores (kind, entity, ratings, scored, success_rate, avg_excess, avg_return,
                            target_hits, targets, score, rank, user_rank, percentile, last_call, detail)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                     (kind, ent, a["ratings"], a["scored"], a["success_rate"], a["avg_excess"], a["avg_return"],
                      a["target_hits"], a["targets"], a["score"], rk, urank.get(ent) if kind == "user" else None, pct,
                      a.get("last_call"), json.dumps(a["detail"]) if a.get("detail") else None))


def score_all(conn, today=None):
    users = score_users(conn, today=today)
    firms = score_firms(conn, today=today)
    save_scores(conn, users, firms)
    return len(users) + len(firms)


def rescore_user(user_id):
    """Right after a member rates: refresh their outcomes and their row (rank waits for the nightly job)."""
    with db.pool().connection() as conn:
        agg = score_users(conn, [user_id]).get(str(user_id))
        if not agg:
            return
        conn.execute("""INSERT INTO analyst_scores (kind, entity, ratings, scored, success_rate, avg_excess, avg_return,
                            target_hits, targets, score) VALUES ('user', %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (kind, entity) DO UPDATE SET ratings = EXCLUDED.ratings, scored = EXCLUDED.scored,
                          success_rate = EXCLUDED.success_rate, avg_excess = EXCLUDED.avg_excess,
                          avg_return = EXCLUDED.avg_return, target_hits = EXCLUDED.target_hits,
                          targets = EXCLUDED.targets, score = EXCLUDED.score, updated_at = now()""",
                     (str(user_id), agg["ratings"], agg["scored"], agg["success_rate"], agg["avg_excess"],
                      agg["avg_return"], agg["target_hits"], agg["targets"], agg["score"]))


# ── Shapes ──────────────────────────────────────────────────────────────────
def scorecard(row):
    if not row:
        return None
    pct = lambda v: round(v * 100, 1) if v is not None else None
    return {"ratings": row["ratings"], "scored": row["scored"], "successRate": pct(row["success_rate"]),
            "avgExcess": pct(row["avg_excess"]), "avgReturn": pct(row["avg_return"]),
            "targetHits": row["target_hits"], "targets": row["targets"], "rank": row["rank"],
            "userRank": row.get("user_rank"), "percentile": pct(row["percentile"]), "kScore": k_score(row["percentile"]),
            "ranked": row["rank"] is not None, "minRanked": MIN_RANKED}


def _who(r, viewer_id=None):
    """Public identity for a rating/leaderboard row: hidden when anonymous or the account is closed."""
    hide = r.get("anonymous") or r.get("deleted_at") is not None
    if hide and not (viewer_id and str(r.get("user_id")) == str(viewer_id)):
        return {"anonymous": True, "handle": None, "displayName": "Former member" if r.get("deleted_at") else "Anonymous member"}
    return {"anonymous": bool(hide), "handle": r["handle"], "displayName": r["display_name"] or r["handle"],
            "avatarUrl": r.get("avatar_url")}


RATING_SQL = """
    SELECT r.id, r.user_id, r.symbol, r.rating, r.price_target, r.horizon_days, r.price_at, r.anonymous, r.note,
           r.created_at, o.end_day, o.end_price, o.ret, o.bench_ret, o.excess, o.success, o.target_hit, o.closed,
           o.closed_by, p.handle, p.display_name, p.avatar_url, p.deleted_at,
           s.percentile, s.success_rate AS user_success, s.avg_excess AS user_excess, s.rank AS user_rank_all, s.scored AS user_scored,
           (SELECT th.id FROM theses th WHERE th.rating_id = r.id) AS thesis_id,
           pl.splits, cp.split_date, cp.split_factor
    FROM ratings r JOIN profiles p ON p.id = r.user_id
    LEFT JOIN price_long pl ON pl.symbol = r.symbol
    LEFT JOIN company_profile cp ON cp.symbol = r.symbol
    LEFT JOIN rating_outcomes o ON o.rating_id = r.id
    LEFT JOIN analyst_scores s ON s.kind = 'user' AND s.entity = r.user_id::text"""


def adjusted(r):
    """in_todays_shares for a RATING_SQL row."""
    return in_todays_shares(r, all_splits(r["splits"], r))


def rating_json(r, viewer_id=None):
    pct = lambda v: round(v * 100, 2) if v is not None else None
    r = adjusted(r)
    who = _who(r, viewer_id)
    if not who["anonymous"] or (viewer_id and str(r["user_id"]) == str(viewer_id)):
        who.update(kScore=k_score(r.get("percentile")), successRate=pct(r.get("user_success")),
                   avgExcess=pct(r.get("user_excess")), scored=r.get("user_scored"), rank=r.get("user_rank_all"))
    return {"id": r["id"], "symbol": r["symbol"], "rating": r["rating"], "priceTarget": r["price_target"],
            "horizonDays": r["horizon_days"], "priceAt": r["price_at"], "note": r["note"] or "",
            "createdAt": r["created_at"].isoformat(), "by": who,
            "mine": bool(viewer_id and str(r["user_id"]) == str(viewer_id)), "thesisId": r.get("thesis_id"),
            "outcome": None if r.get("end_day") is None else {
                "endDay": r["end_day"].isoformat(), "endPrice": r["end_price"], "return": pct(r["ret"]),
                "benchReturn": pct(r["bench_ret"]), "excess": pct(r["excess"]), "success": r["success"],
                "targetHit": r["target_hit"], "closed": r["closed"], "replaced": r["closed_by"] is not None}}


# ── Endpoints ───────────────────────────────────────────────────────────────
def _viewer():
    try:
        u = current_user(required=False)
    except ApiError:
        u = None
    return u["id"] if u else None


def validate_rating(user, d):
    """Check a new rating request (symbol, rating, priceTarget, horizonDays, note, anonymous, confirm)
    and stamp today's price. Returns the values insert_rating() needs; raises ApiError otherwise."""
    sym = str(d.get("symbol") or "").upper().strip()
    if not SYMBOL_RE.match(sym):
        raise ApiError("Unknown symbol")
    rating = d.get("rating")
    if rating not in ("buy", "hold", "sell"):
        raise ApiError("Choose Buy, Hold or Sell")
    horizon = int(d.get("horizonDays") or 365)
    if horizon not in HORIZONS:
        raise ApiError("Horizon must be 3, 6 or 12 months")
    if not one("SELECT 1 FROM tickers WHERE symbol = %s AND active", (sym,)):
        raise ApiError(f"{sym} isn't a stock Keyn covers")
    q = QUOTE(sym) if QUOTE else {}
    price = q.get("price") if isinstance(q, dict) else None
    if not price or price <= 0:
        raise ApiError("No live price for this stock right now. Try again in a minute.", 503)
    target = d.get("priceTarget")
    if target in ("", None):
        target = None
    else:
        try:
            target = round(float(target), 2)
        except (TypeError, ValueError):
            raise ApiError("Price target must be a number")
        if not price * 0.1 <= target <= price * 10:
            raise ApiError("That price target is too far from today's price")
        if rating == "buy" and target <= price:
            raise ApiError("A Buy needs a target above today's price (or leave it blank)")
        if rating == "sell" and target >= price:
            raise ApiError("A Sell needs a target below today's price (or leave it blank)")
    anonymous = bool(d["anonymous"]) if "anonymous" in d else user["profile"]["ratings_anonymous"]
    note = text(d.get("note"), 1000, "Note", multiline=True) or None
    if d.get("confirm") is not True:
        raise ApiError("Ratings are permanent. Confirm to post.", 400, "confirm_required")
    return {"symbol": sym, "rating": rating, "target": target, "horizon": horizon, "price": price,
            "anonymous": anonymous, "note": note}


def insert_rating(conn, user, v):
    """Insert a validated rating inside the caller's transaction (so other rows, like a thesis, can
    post with it atomically). Enforces one rating per stock per day and the daily cap."""
    conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"rate:{user['id']}",))
    if conn.execute("""SELECT 1 FROM ratings WHERE user_id = %s AND symbol = %s
                       AND created_at > now() - interval '1 day'""", (user["id"], v["symbol"])).fetchone():
        raise ApiError("You already rated this stock today. You can post a new rating tomorrow.", 429)
    rate_limit(f"rate:{user['id']}", RATINGS_PER_DAY, 86400, conn)
    rid = conn.execute("""INSERT INTO ratings (user_id, symbol, rating, price_target, horizon_days, price_at,
                                               anonymous, note) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                          RETURNING id""",
                       (user["id"], v["symbol"], v["rating"], v["target"], v["horizon"], v["price"],
                        v["anonymous"], v["note"])).fetchone()[0]
    for fn in ON_RATED:
        fn(conn, user, rid, v["symbol"], v["rating"], v["target"], v["anonymous"], v["note"])
    return rid


def after_rating(user):
    try:
        rescore_user(user["id"])
    except Exception:
        pass      # nightly job catches up


@bp.route("/api/ratings", methods=["POST"])
@login_required
def api_rate():
    user = current_user()
    v = validate_rating(user, body())
    with db.pool().connection() as conn:
        with conn.transaction():
            rid = insert_rating(conn, user, v)
    after_rating(user)
    r = one(RATING_SQL + " WHERE r.id = %s", (rid,))
    return ok(rating_json(r, user["id"]), 201)


# Other modules react to a new rating (social posts it to the feed): fn(conn, user, id, sym, rating, target, anon, note)
ON_RATED = []


@bp.route("/api/ratings")
def api_ratings():
    """?symbol=AAPL: community consensus + latest call per member; ?user=handle: a member's calls."""
    require_db()
    viewer = _viewer()
    limit = max(1, min(100, int(request.args.get("limit") or 30)))
    before = request.args.get("before")
    sym = (request.args.get("symbol") or "").upper()
    handle = (request.args.get("user") or "").lower().lstrip("@")
    if sym:
        # each member's latest rating on this stock that is still inside its horizon
        ids = [r["id"] for r in rows("""SELECT DISTINCT ON (user_id) id FROM ratings
                                         WHERE symbol = %s AND created_at > now() - make_interval(days => horizon_days)
                                         ORDER BY user_id, created_at DESC""", (sym,))]
        cur = rows(RATING_SQL + " WHERE r.id = ANY(%s)", (ids,)) if ids else []
        counts = {"buy": 0, "hold": 0, "sell": 0}
        targets = []
        for r in cur:
            counts[r["rating"]] += 1
            if r["price_target"]:
                targets.append(adjusted(r)["price_target"])
        total = sum(counts.values())
        consensus = None
        if total:
            s = (counts["buy"] - counts["sell"]) / total
            consensus = "buy" if s >= 0.33 else "sell" if s <= -0.33 else "hold"
        cur.sort(key=lambda r: (r["user_rank_all"] is None, r["user_rank_all"] or 0, -r["created_at"].timestamp()))
        recent = rows(RATING_SQL + " WHERE r.symbol = %s" + (" AND r.id < %s" if before else "") +
                      " ORDER BY r.id DESC LIMIT %s", (sym, *( [int(before)] if before else []), limit))
        mine = None
        if viewer:
            m = one(RATING_SQL + " WHERE r.symbol = %s AND r.user_id = %s ORDER BY r.id DESC LIMIT 1", (sym, viewer))
            mine = rating_json(m, viewer) if m else None
        return ok({"symbol": sym, "consensus": consensus, "counts": counts, "members": total,
                   "avgTarget": round(sum(targets) / len(targets), 2) if targets else None, "targets": len(targets),
                   "top": [rating_json(r, viewer) for r in cur[:10]],
                   "recent": [rating_json(r, viewer) for r in recent], "mine": mine})
    if handle:
        p = one("SELECT id FROM profiles WHERE lower(handle) = %s AND deleted_at IS NULL", (handle,))
        if not p:
            raise ApiError("No such member", 404)
        own = viewer and str(p["id"]) == str(viewer)
        rs = rows(RATING_SQL + " WHERE r.user_id = %s" + ("" if own else " AND NOT r.anonymous") +
                  (" AND r.id < %s" if before else "") + " ORDER BY r.id DESC LIMIT %s",
                  (p["id"], *([int(before)] if before else []), limit))
        hidden = 0 if own else one("SELECT count(*) AS n FROM ratings WHERE user_id = %s AND anonymous", (p["id"],))["n"]
        return ok({"ratings": [rating_json(r, viewer) for r in rs], "anonymousCount": hidden})
    raise ApiError("Pass symbol or user")


@bp.route("/api/leaderboard")
def api_leaderboard():
    """?kind=all|members|firms|following&offset=0. "following": the members the viewer follows plus the
    viewer, ranked or not (unranked ones last). Member rows carry the viewer's follow state."""
    require_db()
    kind = request.args.get("kind", "all")
    offset = max(0, int(request.args.get("offset") or 0))
    viewer = _viewer()
    base = """SELECT s.*, p.handle, p.display_name, p.avatar_url, p.ratings_anonymous AS anonymous,
                     p.deleted_at, p.id AS user_id
              FROM analyst_scores s LEFT JOIN profiles p ON s.kind = 'user' AND p.id::text = s.entity"""
    if kind == "following":
        if not viewer:
            raise ApiError("Sign in to see the people you follow.", 401)
        # from profiles, so people who haven't rated yet still show
        base = """SELECT s.*, 'user' AS kind, p.handle, p.display_name, p.avatar_url, p.ratings_anonymous AS anonymous,
                         p.deleted_at, p.id AS user_id
                  FROM profiles p LEFT JOIN analyst_scores s ON s.kind = 'user' AND s.entity = p.id::text"""
        where = """p.deleted_at IS NULL AND (p.id = %(v)s OR p.id IN (SELECT followee_id FROM follows WHERE follower_id = %(v)s))"""
        order = "s.rank NULLS LAST, s.score DESC NULLS LAST, s.ratings DESC NULLS LAST, p.display_name"
    else:
        where = "s.rank IS NOT NULL AND " + {"members": "s.kind = 'user'", "firms": "s.kind = 'firm'"}.get(kind, "true")
        order = "s.rank"
    args = {"v": str(viewer) if viewer else None, "off": offset}
    rs = rows(f"{base} WHERE {where} ORDER BY {order} LIMIT 50 OFFSET %(off)s", args)
    followed = set()
    if viewer:
        ids = [r["user_id"] for r in rs if r["user_id"]]
        if ids:
            followed = {str(r["followee_id"]) for r in rows(
                "SELECT followee_id FROM follows WHERE follower_id = %s AND followee_id = ANY(%s)", (viewer, ids))}
    out = []
    for r in rs:
        if r["kind"] == "user":
            who = _who(r, viewer)
            if not who["anonymous"]:
                who.update(youFollow=str(r["user_id"]) in followed, isMe=str(r["user_id"]) == str(viewer))
        else:
            who = {"anonymous": False, "handle": None, "displayName": r["entity"]}
        out.append({"kind": "member" if r["kind"] == "user" else "firm", "by": who, **scorecard(r)})
    me = None
    if viewer:
        m = one("SELECT * FROM analyst_scores WHERE kind = 'user' AND entity = %s", (str(viewer),))
        me = scorecard(m)
    total = one(f"SELECT count(*) AS n FROM ({base} WHERE {where}) t", args)["n"]
    ranked_total = one("SELECT count(*) AS n FROM analyst_scores WHERE rank IS NOT NULL")["n"]
    return ok({"rows": out, "total": total, "rankedTotal": ranked_total, "me": me, "minRanked": MIN_RANKED})


FIRM_PAGE = 25


@bp.route("/api/firm")
def api_firm():
    """?name=JP Morgan: a Wall Street firm's record and its calls of the past three years, newest first, each
    measured the way score_firms does. &rating=buy|hold|sell keeps one kind; &offset= pages."""
    require_db()
    name = (request.args.get("name") or "").strip()[:120]
    rating = request.args.get("rating") or None
    if rating not in (None, "buy", "hold", "sell"):
        raise ApiError("rating must be buy, hold or sell")
    try:
        offset = max(0, int(request.args.get("offset") or 0))
    except ValueError:
        raise ApiError("offset must be a number")
    acts = rows("""SELECT a.firm, a.symbol, a.to_grade, a.pt_current, a.graded_at, a.action, a.from_grade, t.name
                   FROM analyst_actions a JOIN tickers t ON t.symbol = a.symbol
                   WHERE btrim(a.firm) = %s AND a.graded_at > now() - interval '3 years'
                   ORDER BY a.graded_at DESC, a.symbol""", (name,)) if name else []
    items = firm_items([(a["firm"], a["symbol"], a["to_grade"], a["pt_current"], a["graded_at"]) for a in acts])
    if not items:
        raise ApiError("No such firm", 404)
    more = {(a["symbol"], a["graded_at"]): a for a in acts}
    counts = {k: sum(i["rating"] == k for i in items) for k in ("buy", "hold", "sell")}
    closers = _closers(items, lambda i: i["firm"])
    shown = [i for i in items if rating in (None, i["rating"])]
    part = shown[offset:offset + FIRM_PAGE]
    out = []
    if part:
        with db.pool().connection() as conn:
            outcomes = measure_firm_items(conn, part, closers, datetime.date.today())
        pct = lambda v: round(v * 100, 2) if v is not None else None
        for i, o in zip(part, outcomes):
            a = more[(i["symbol"], i["created_at"])]
            out.append({"symbol": i["symbol"], "name": a["name"], "rating": i["rating"], "grade": i["grade"],
                        "action": a["action"], "was": was if (was := grade_to_rating(a["from_grade"])) != i["rating"] else None,
                        "createdAt": i["created_at"].isoformat(), "priceTarget": i["price_target"],
                        "outcome": None if not o else {
                            "startPrice": o["start_price"], "endPrice": o["end_price"], "endDay": o["end_day"].isoformat(),
                            "return": pct(o["ret"]), "excess": pct(o["excess"]), "success": o["success"],
                            "targetHit": o["target_hit"], "closed": o["closed"]}})
    ranked = one("SELECT count(*) AS n FROM analyst_scores WHERE rank IS NOT NULL")["n"]
    return ok({"name": name, "analyst": scorecard(one("SELECT * FROM analyst_scores WHERE kind = 'firm' AND entity = %s", (name,))),
               "rankedTotal": ranked, "counts": counts, "stocks": len({i["symbol"] for i in items}),
               "lastCall": items[0]["created_at"].date().isoformat(),
               "calls": out, "total": len(shown), "offset": offset + len(out)})


_DETAIL, _DETAIL_LOCK = {}, threading.Lock()      # firm -> (day, turned_out), for a firm the nightly job hasn't saved one for


def firm_detail(conn, name, today):
    """turned_out for one firm, measured now, a few stocks at a time to stay small in memory."""
    items = firm_items(conn.execute("""SELECT firm, symbol, to_grade, pt_current, graded_at FROM analyst_actions
                                       WHERE btrim(firm) = %s AND graded_at > now() - interval '3 years'""", (name,)).fetchall())
    closers, by, pairs = _closers(items, lambda i: i["firm"]), defaultdict(list), []
    for i in items:
        by[i["symbol"]].append(i)
    syms = sorted(by)
    for k in range(0, len(syms), 100):
        part = [i for s in syms[k:k + 100] for i in by[s]]
        pairs += zip(part, measure_firm_items(conn, part, closers, today))
    return turned_out(pairs)


@bp.route("/api/firm/record")
def api_firm_record():
    """?name=JP Morgan: how the firm's scored calls turned out (turned_out), with the companies' names."""
    require_db()
    name = (request.args.get("name") or "").strip()[:120]
    row = one("SELECT detail FROM analyst_scores WHERE kind = 'firm' AND entity = %s", (name,))
    if not row:
        raise ApiError("No such firm", 404)
    d = row["detail"]
    if not d:
        today = datetime.date.today()
        with _DETAIL_LOCK:
            if _DETAIL.get(name, (None,))[0] != today:
                with db.pool().connection() as conn:
                    _DETAIL[name] = (today, firm_detail(conn, name, today))
            d = _DETAIL[name][1]
    if not d:
        return ok({"spread": None, "best": None, "worst": None})
    names = {r["symbol"]: r["name"] for r in rows("SELECT symbol, name FROM tickers WHERE symbol = ANY(%s)",
                                                  ([d[k]["symbol"] for k in ("best", "worst") if d[k]],))}
    return ok({"spread": d["spread"], **{k: d[k] and {**d[k], "name": names.get(d[k]["symbol"])} for k in ("best", "worst")}})


def analyst_card(user_id):
    return scorecard(one("SELECT * FROM analyst_scores WHERE kind = 'user' AND entity = %s", (str(user_id),)))


# ── Track record chart ──────────────────────────────────────────────────────
_TRACK_CACHE = {}
TRACK_TTL = 600


def track(user_id, include_anonymous=False, today=None):
    """Following a member's calls vs the S&P 500. An equal-weight book, rebalanced daily, of their
    open calls: Buy = long, Sell = short, Hold = sits out. Each call is held from the close of the day
    it was posted until its horizon ends or a newer call on the same stock replaces it.
    Returns {"points": [{"d", "v", "b"}], "calls", "open", "ret", "benchRet"} with returns in percent."""
    today = today or datetime.date.today()
    rs = rows("""SELECT symbol, rating, created_at, horizon_days FROM ratings WHERE user_id = %s"""
              + ("" if include_anonymous else " AND NOT anonymous") + " ORDER BY created_at", (user_id,))
    empty = {"points": [], "calls": len(rs), "open": 0, "ret": None, "benchRet": None}
    calls, last = [], {}
    for r in reversed(rs):                       # newest first, so each call knows its replacement
        d0 = r["created_at"].date()
        end = min(d0 + datetime.timedelta(days=r["horizon_days"]), today)
        nxt = last.get(r["symbol"])
        if nxt is not None and nxt < end:
            end = nxt
        last[r["symbol"]] = d0
        if r["rating"] != "hold" and end > d0:
            calls.append((r["symbol"], -1 if r["rating"] == "sell" else 1, d0, end))
    if not calls:
        return empty
    start = min(c[2] for c in calls)
    with db.pool().connection() as conn:
        series = load_series(conn, [c[0] for c in calls] + [BENCH], start - datetime.timedelta(days=7))
    bench = series.get(BENCH)
    if not bench:
        return empty
    k0 = bench.idx_on_or_before(start)
    if k0 is None:
        k0 = bench.idx_on_or_after(start)
    if k0 is None:
        return empty
    pts, idx = [(bench.days[k0], 0.0, 0.0)], 1.0
    for k in range(k0 + 1, len(bench.days)):
        prev, day = bench.days[k - 1], bench.days[k]
        rets = []
        for sym, sign, d0, end in calls:
            if d0 <= prev and day <= end:
                s = series.get(sym)
                i, j = (s.idx_on_or_before(prev), s.idx_on_or_before(day)) if s else (None, None)
                rets.append(sign * (s.adj[j] / s.adj[i] - 1) if i is not None and j is not None and j > i else 0.0)
        if rets:
            idx *= 1 + sum(rets) / len(rets)
        pts.append((day, (idx - 1) * 100, (bench.adj[k] / bench.adj[k0] - 1) * 100))
    step = max(1, len(pts) // 400)
    keep = pts[::step] + ([pts[-1]] if (len(pts) - 1) % step else [])
    return {"points": [{"d": d.isoformat(), "v": round(v, 2), "b": round(b, 2)} for d, v, b in keep],
            "calls": len(rs), "open": sum(1 for c in calls if c[3] >= today),
            "ret": round(pts[-1][1], 2), "benchRet": round(pts[-1][2], 2)}


@bp.route("/api/users/<handle>/track")
def api_track(handle):
    require_db()
    p = one("SELECT id FROM profiles WHERE lower(handle) = %s AND deleted_at IS NULL", (handle.lower().lstrip("@"),))
    if not p:
        raise ApiError("No such member", 404)
    own = str(_viewer() or "") == str(p["id"])
    import time
    key = (str(p["id"]), own)
    hit = _TRACK_CACHE.get(key)
    if hit and time.time() - hit[0] < TRACK_TTL:
        return ok(hit[1])
    out = track(p["id"], include_anonymous=own)
    if len(_TRACK_CACHE) > 2000:
        _TRACK_CACHE.clear()
    _TRACK_CACHE[key] = (time.time(), out)
    return ok(out)
