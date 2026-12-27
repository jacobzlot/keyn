"""
Analysis: a member's written case for a rating, published like an article, and how it plays out.

- An article is a title, up to SUMMARY_MAX summary bullets and a free-form body (light markdown,
  rendered by the browser after escaping). It posts together with its rating (POST /api/theses).
  Older theses were fixed sections (the case, business, valuation, catalysts, risks); they still
  read back through "sections". The API keeps the name "theses".
- Pictures sit in the body (features/images.py), the first one is the cover. Members comment on the article
  itself: posts with its thesis_id (features/social.py).

- A thesis posts together with a rating (POST /api/theses), in one transaction, through the same
  validation and rules as /api/ratings: one call per stock per day, the daily cap, the Buy/Sell
  target direction, and the permanence confirm. The rating carries the call, target, horizon,
  author and anonymity; its note gets a short summary (the case) so feeds and rating rows work.
- Sections: the case (required), business and edge, valuation, catalysts, risks. Up to
  SECTION_MAX characters each.
- Valuation scenarios (bear / base / bull): revenue grown for `years`, times the end net margin,
  per share after the share count change, times the exit P/E. The server recomputes each price.
- Theses and their updates are permanent (DB triggers). The author can append short, dated
  updates, rate-limited. Drafts are private, one per member per stock, and deleted on posting.
- Closing an account deletes drafts; posted theses stay public as "Former member", like ratings.
"""
import datetime
import json
import math
import time

from flask import Blueprint, request

import db
from features import accounts, images, ratings
from features.accounts import current_user, login_required
from features.common import ApiError, body, execute, ok, one, rate_limit, require_db, rows, text

bp = Blueprint("theses", __name__)

SECTION_MAX = 4000
NOTE_MAX = 1000                       # the rating's note (ratings.validate_rating)
TITLE_MAX = 160
SUMMARY_MAX = 5                       # bullets
BULLET_MAX = 300
BODY_MIN = 200                        # an article, not a one-liner (ratings carry short notes)
BODY_MAX = 40000
SECTIONS = (("case", "the_case", "The case"), ("business", "business", "Business and edge"),
            ("valuation", "valuation", "Valuation"), ("catalysts", "catalysts", "Catalysts"),
            ("risks", "risks", "Risks"))
SCENARIOS = ("bear", "base", "bull")
# per-scenario inputs: (min, max), percentages in percent
LIMITS = {"years": (0.1, 10), "growth": (-90, 500), "margin": (-100, 100), "pe": (0.1, 1000), "shares": (-50, 50)}
LABELS = {"years": "years", "growth": "revenue growth", "margin": "net margin", "pe": "exit P/E",
          "shares": "share count change"}
UPDATE_MAX = 1000
UPDATES_PER_THESIS_DAY = 3
UPDATES_PER_USER_DAY = 20
UPDATES_PER_THESIS = 100
DRAFT_MAX_BYTES = 128 * 1024          # an article body is up to BODY_MAX characters
DRAFTS_PER_USER = 50
DRAFT_SAVES_PER_HOUR = 900


# ── Helpers ─────────────────────────────────────────────────────────────────
def _int_arg(name, default, lo, hi):
    try:
        v = int(request.args.get(name) or default)
    except (TypeError, ValueError):
        raise ApiError(f"{name} must be a number")
    return max(lo, min(hi, v))


def _symbol(s):
    s = str(s or "").upper().strip()
    if not ratings.SYMBOL_RE.match(s):
        raise ApiError("Unknown symbol")
    return s


def summary(case, limit=NOTE_MAX):
    """The case, cut to the rating note's limit at a word boundary."""
    if len(case) <= limit:
        return case
    cut = case[:limit - 1]
    sp = max(cut.rfind(" "), cut.rfind("\n"))
    if sp > limit * 0.6:
        cut = cut[:sp]
    return cut.rstrip(" ,;:.-\n") + "…"


def _article(d):
    """Title, summary bullets and body of a new article, cleaned. Raises ApiError when not publishable."""
    title = text(d.get("title"), TITLE_MAX, "Title", required=True)
    raw = d.get("summary") if isinstance(d.get("summary"), list) else []
    bullets = [b for b in (text(x, BULLET_MAX, "Summary point") for x in raw[:SUMMARY_MAX + 5]) if b]
    if len(bullets) > SUMMARY_MAX:
        raise ApiError(f"Keep the summary to {SUMMARY_MAX} points")
    b = text(d.get("body"), BODY_MAX, "Article", required=True, multiline=True)
    n = len(images.without(b).strip())
    if n < BODY_MIN:
        raise ApiError(f"Write at least {BODY_MIN} characters (you have {n}).")
    return {"title": title, "summary": bullets, "body": b}


def _plain_text(md):
    """Body without markdown marks, for excerpts and the rating note."""
    import re
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", images.without(md))
    s = re.sub(r"^\s{0,3}(#{1,6}|>|[-*]|\d+\.)\s+", "", s, flags=re.M)
    s = re.sub(r"(\*\*|__|\*|_|`)", "", s)
    return re.sub(r"\s+", " ", s).strip()


def reading_minutes(md):
    return max(1, round(len(images.without(md).split()) / 230))


def _sections(d):
    d = d if isinstance(d, dict) else {}
    out = {}
    for key, _, label in SECTIONS:
        out[key] = text(d.get(key), SECTION_MAX, label, required=key == "case", multiline=True) or None
    return out


def _num(v, lo, hi, field):
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        raise ApiError(f"{field} must be a number")
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ApiError(f"{field} must be a number")
    if not math.isfinite(x) or not lo <= x <= hi:
        raise ApiError(f"{field} must be between {lo:g} and {hi:g}")
    return round(x, 4)


def implied_price(start, sc):
    """Price at the end of the scenario's years, or None when an input is missing:
    revenue x (1 + growth)^years x margin / (shares x (1 + share change)^years) x exit P/E."""
    rev, sh = start.get("revenue"), start.get("shares")
    if None in (rev, sh, sc.get("years"), sc.get("growth"), sc.get("margin"), sc.get("pe")):
        return None
    n = sc["years"]
    income = rev * (1 + sc["growth"] / 100) ** n * sc["margin"] / 100
    shares = sh * (1 + (sc.get("shares") or 0) / 100) ** n
    if shares <= 0:
        return None
    return round(max(income / shares * sc["pe"], 0.0), 2)


def _scenarios(d, price):
    """Clean bear/base/bull inputs and recompute their prices from today's price. None if empty."""
    if not isinstance(d, dict):
        return None
    st = d.get("start") if isinstance(d.get("start"), dict) else {}
    start = {"revenue": _num(st.get("revenue"), 1, 1e14, "Revenue"),
             "shares": _num(st.get("shares"), 1, 1e13, "Shares outstanding"),
             "pe": _num(st.get("pe"), -10000, 10000, "Current P/E"),
             "margin": _num(st.get("margin"), -1000, 1000, "Current net margin"),
             "price": round(price, 2)}
    out, any_input = {"start": start}, False
    for name in SCENARIOS:
        sc = d.get(name) if isinstance(d.get(name), dict) else {}
        label = name.capitalize()
        row = {k: _num(sc.get(k), lo, hi, f"{label} {LABELS[k]}") for k, (lo, hi) in LIMITS.items()}
        any_input = any_input or any(row[k] is not None for k in ("growth", "margin", "pe", "shares"))
        row["price"] = implied_price(start, row)
        row["upside"] = round((row["price"] / price - 1) * 100, 2) if row["price"] is not None and price else None
        out[name] = row
    if not any_input and start["revenue"] is None and start["shares"] is None:
        return None
    return out


def _viewer_id():
    return ratings._viewer()


def _excerpt(s, n=280):
    s = (s or "").strip()
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0].rstrip(" ,;:.-\n") + "…"


# ── Tracking ────────────────────────────────────────────────────────────────
_TRACK_CACHE = {}
TRACK_TTL = 600          # thesis pages are public; closes only change nightly


def tracking_cached(r):
    key = (r["id"], datetime.date.today())
    hit = _TRACK_CACHE.get(key)
    if hit and time.time() - hit[0] < TRACK_TTL:
        return hit[1]
    out = tracking(r)
    if len(_TRACK_CACHE) > 5000:
        _TRACK_CACHE.clear()
    _TRACK_CACHE[key] = (time.time(), out)
    return out


def tracking(r, today=None):
    """How the call is doing: daily return since posting vs the S&P 500 (points in percent), the
    ratings outcome (ratings.measure), and horizon progress. Ends early if a newer call replaced it."""
    today = today or datetime.date.today()
    r = ratings.adjusted(r)
    d0 = r["created_at"].date()
    end = d0 + datetime.timedelta(days=r["horizon_days"])
    nxt = one("""SELECT created_at FROM ratings WHERE user_id = %s AND symbol = %s AND created_at > %s
                 ORDER BY created_at LIMIT 1""", (r["user_id"], r["symbol"], r["created_at"]))
    replaced = nxt["created_at"].date() if nxt else None
    out = {"start": d0.isoformat(), "end": end.isoformat(), "daysTotal": r["horizon_days"],
           "daysElapsed": max(0, min((today - d0).days, r["horizon_days"])),
           "daysLeft": max(0, (end - today).days) if not replaced else 0,
           "replacedOn": replaced.isoformat() if replaced else None, "outcome": None, "points": []}
    with db.pool().connection() as conn:
        series = ratings.load_series(conn, [r["symbol"], ratings.BENCH], d0 - datetime.timedelta(days=7))
    s, b = series.get(r["symbol"]), series.get(ratings.BENCH)
    o = ratings.measure({"rating": r["rating"], "created_at": r["created_at"], "horizon_days": r["horizon_days"],
                         "price_at": r["price_at"], "price_target": r["price_target"]}, s, b, today, replaced)
    if not o:
        return out
    pct = lambda v: round(v * 100, 2) if v is not None else None
    out["outcome"] = {"endDay": o["end_day"].isoformat(), "endPrice": o["end_price"], "return": pct(o["ret"]),
                      "benchReturn": pct(o["bench_ret"]), "excess": pct(o["excess"]), "success": o["success"],
                      "targetHit": o["target_hit"], "closed": o["closed"]}
    i0, i1, b0 = s.idx_on_or_after(d0), s.idx_on_or_before(o["end_day"]), b.idx_on_or_after(d0)
    pts = [{"d": d0.isoformat(), "v": 0.0, "b": 0.0, "p": r["price_at"], "posted": True}]
    for i in range(i0, i1 + 1):
        j = b.idx_on_or_before(s.days[i])
        v = (s.adj[i] / s.adj[i0]) * (s.raw[i0] / r["price_at"]) - 1
        bv = b.adj[j] / b.adj[b0] - 1 if j is not None and j >= b0 else 0.0
        pts.append({"d": s.days[i].isoformat(), "v": pct(v), "b": pct(bv), "p": round(s.raw[i], 2)})
    out["points"] = pts
    return out


# ── Shapes ──────────────────────────────────────────────────────────────────
LIST_SQL = r"""
    SELECT th.id AS tid, th.rating_id, th.the_case, th.scenarios IS NOT NULL AS has_valuation,
           th.title, th.summary, left(th.body, 2000) AS body_head,
           coalesce(array_length(regexp_split_to_array(trim(th.body), '\s+'), 1), 0) AS words,
           th.created_at AS thesis_at,
           (SELECT count(*) FROM thesis_updates u WHERE u.thesis_id = th.id) AS update_count,
           (SELECT max(u.created_at) FROM thesis_updates u WHERE u.thesis_id = th.id) AS last_update,
           (SELECT i.id FROM article_images i
             WHERE i.id = substring(th.body from '!\[[^]\n]{0,200}\]\(/api/images/([0-9a-f]{32})\)')) AS cover,
           (SELECT count(*) FROM posts c JOIN posts top ON top.id = c.root_id
             WHERE c.thesis_id = th.id AND c.deleted_at IS NULL AND c.hidden_at IS NULL
               AND top.deleted_at IS NULL AND top.hidden_at IS NULL) AS comments
    FROM theses th JOIN ratings r ON r.id = th.rating_id"""


def _list_items(items, viewer):
    if not items:
        return []
    rs = {r["id"]: r for r in rows(ratings.RATING_SQL + " WHERE r.id = ANY(%s)", ([x["rating_id"] for x in items],))}
    out = []
    for x in items:
        rj = ratings.rating_json(rs[x["rating_id"]], viewer)
        rj.pop("note", None)
        first = (x["summary"] or [None])[0]
        rj.update(id=x["tid"], ratingId=x["rating_id"], thesisId=x["tid"], title=x["title"],
                  excerpt=_excerpt(x["the_case"] if x["the_case"] is not None else (first or _plain_text(x["body_head"]))),
                  minutes=max(1, round(x["words"] / 230)) if x["words"] else None,
                  hasValuation=x["has_valuation"], updates=x["update_count"], comments=x["comments"],
                  cover=f"/api/images/{x['cover']}" if x["cover"] else None,
                  lastUpdate=x["last_update"].isoformat() if x["last_update"] else None)
        out.append(rj)
    return out


def update_json(u):
    return {"id": u["id"], "body": u["body"], "priceAt": u["price_at"], "createdAt": u["created_at"].isoformat()}


def thesis_payload(tid, viewer):
    th = one("SELECT * FROM theses WHERE id = %s", (tid,))
    if not th:
        raise ApiError("Thesis not found", 404)
    r = one(ratings.RATING_SQL + " WHERE r.id = %s", (th["rating_id"],))
    out = ratings.rating_json(r, viewer)
    out.pop("note", None)
    name = one("SELECT name FROM tickers WHERE symbol = %s", (r["symbol"],))
    out.update(id=th["id"], ratingId=r["id"], thesisId=th["id"], name=name["name"] if name else None,
               title=th["title"], summary=th["summary"] or [], body=th["body"],
               minutes=reading_minutes(th["body"]) if th["body"] else None,
               sections={k: th[col] or "" for k, col, _ in SECTIONS}, scenarios=th["scenarios"],
               updates=[update_json(u) for u in rows(
                   "SELECT * FROM thesis_updates WHERE thesis_id = %s ORDER BY id", (th["id"],))],
               limits={"update": UPDATE_MAX})
    try:
        out["tracking"] = tracking_cached(r)
    except Exception:      # never lose the thesis over the chart
        out["tracking"] = None
    return out


# ── Endpoints ───────────────────────────────────────────────────────────────
@bp.route("/api/theses", methods=["POST"])
@login_required
def api_thesis_create():
    """Body: the /api/ratings fields (symbol, rating, priceTarget, horizonDays, anonymous, confirm) plus
    the article {title, summary: [..], body}. (Older clients may still send sections {case, business,
    valuation, catalysts, risks} and scenarios {start, bear, base, bull}.)"""
    user, d = current_user(), body()
    if "body" in d or "title" in d:
        art = _article(d)
        note = summary(" ".join(art["summary"]) or _plain_text(art["body"]))
        v = ratings.validate_rating(user, {**d, "note": note})
        cols = {"title": art["title"], "summary": json.dumps(art["summary"]) if art["summary"] else None,
                "body": art["body"], "the_case": None, "business": None, "valuation": None, "catalysts": None,
                "risks": None, "scenarios": None}
    else:
        secs = _sections(d.get("sections"))
        v = ratings.validate_rating(user, {**d, "note": summary(secs["case"])})
        sc = _scenarios(d.get("scenarios"), v["price"])
        cols = {"title": None, "summary": None, "body": None, "the_case": secs["case"], "business": secs["business"],
                "valuation": secs["valuation"], "catalysts": secs["catalysts"], "risks": secs["risks"],
                "scenarios": json.dumps(sc) if sc else None}
    with db.pool().connection() as conn:
        with conn.transaction():
            rid = ratings.insert_rating(conn, user, v)
            tid = conn.execute("""INSERT INTO theses (rating_id, title, summary, body, the_case, business, valuation,
                                                      catalysts, risks, scenarios)
                                  VALUES (%s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, %s::jsonb) RETURNING id""",
                               (rid, cols["title"], cols["summary"], cols["body"], cols["the_case"], cols["business"],
                                cols["valuation"], cols["catalysts"], cols["risks"], cols["scenarios"])).fetchone()[0]
            images.attach(conn, user["id"], tid, cols["body"])
            conn.execute("DELETE FROM thesis_drafts WHERE user_id = %s AND symbol = %s", (user["id"], v["symbol"]))
    ratings.after_rating(user)
    return ok(thesis_payload(tid, user["id"]), 201)


@bp.route("/api/theses")
def api_theses():
    """?symbol=AAPL: recent theses on a stock; ?handle=name (or ?user=): a member's theses
    (anonymous ones only to their author). ?before=<thesis id>&limit= to page."""
    require_db()
    viewer = _viewer_id()
    limit = _int_arg("limit", 20, 1, 50)
    before = _int_arg("before", 0, 0, 2 ** 62)
    sym = (request.args.get("symbol") or "").upper().strip()
    handle = (request.args.get("handle") or request.args.get("user") or "").lower().lstrip("@").strip()
    if sym:
        where, params = "r.symbol = %s", [_symbol(sym)]
    elif handle:
        p = one("SELECT id FROM profiles WHERE lower(handle) = %s AND deleted_at IS NULL", (handle,))
        if not p:
            raise ApiError("No such member", 404)
        own = viewer and str(p["id"]) == str(viewer)
        where, params = "r.user_id = %s" + ("" if own else " AND NOT r.anonymous"), [p["id"]]
    else:
        raise ApiError("Pass symbol or handle")
    if before:
        where += " AND th.id < %s"
        params.append(before)
    items = rows(LIST_SQL + f" WHERE {where} ORDER BY th.id DESC LIMIT %s", (*params, limit))
    out = _list_items(items, viewer)
    return ok({"theses": out, "next": out[-1]["id"] if len(out) == limit else None})


@bp.route("/api/theses/<int:tid>")
def api_thesis(tid):
    require_db()
    return ok(thesis_payload(tid, _viewer_id()))


@bp.route("/api/theses/<int:tid>/updates", methods=["POST"])
@login_required
def api_thesis_update(tid):
    """The author appends a dated follow-up. Permanent, like the thesis."""
    user, d = current_user(), body()
    b = text(d.get("body"), UPDATE_MAX, "Update", required=True, multiline=True)
    th = one("""SELECT th.id, r.user_id, r.symbol FROM theses th JOIN ratings r ON r.id = th.rating_id
                WHERE th.id = %s""", (tid,))
    if not th:
        raise ApiError("Thesis not found", 404)
    if str(th["user_id"]) != str(user["id"]):
        raise ApiError("Only the author can add updates.", 403)
    if d.get("confirm") is not True:
        raise ApiError("Updates are permanent. Confirm to post.", 400, "confirm_required")
    price = None
    try:
        q = ratings.QUOTE(th["symbol"]) if ratings.QUOTE else {}
        price = q.get("price") if isinstance(q, dict) and (q.get("price") or 0) > 0 else None
    except Exception:
        pass
    with db.pool().connection() as conn:
        with conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"thesis-update:{tid}",))
            n = conn.execute("SELECT count(*) FROM thesis_updates WHERE thesis_id = %s", (tid,)).fetchone()[0]
            if n >= UPDATES_PER_THESIS:
                raise ApiError("This thesis has as many updates as it can hold.", 409)
            rate_limit(f"thesis-update:{tid}", UPDATES_PER_THESIS_DAY, 86400, conn)
            rate_limit(f"thesis-update-user:{user['id']}", UPDATES_PER_USER_DAY, 86400, conn)
            u = conn.execute("""INSERT INTO thesis_updates (thesis_id, body, price_at) VALUES (%s, %s, %s)
                                RETURNING id, body, price_at, created_at""", (tid, b, price)).fetchone()
    return ok(update_json(dict(zip(("id", "body", "price_at", "created_at"), u))), 201)


# ── Drafts (private) ────────────────────────────────────────────────────────
@bp.route("/api/theses/drafts")
@login_required
def api_drafts():
    rs = rows("""SELECT symbol, updated_at, data->>'call' AS call, left(data->>'title', 160) AS title,
                        left(coalesce(data->>'body', data #>> '{sections,case}'), 200) AS excerpt
                 FROM thesis_drafts WHERE user_id = %s ORDER BY updated_at DESC LIMIT %s""",
              (current_user()["id"], DRAFTS_PER_USER))
    return ok({"drafts": [{"symbol": r["symbol"], "updatedAt": r["updated_at"].isoformat(),
                           "call": r["call"] if r["call"] in ("buy", "hold", "sell") else None,
                           "title": r["title"] or "", "excerpt": r["excerpt"] or ""} for r in rs]})


@bp.route("/api/theses/drafts/<sym>", methods=["GET", "PUT", "DELETE"])
@login_required
def api_draft(sym):
    uid, sym = current_user()["id"], _symbol(sym)
    if request.method == "GET":
        r = one("SELECT data, updated_at FROM thesis_drafts WHERE user_id = %s AND symbol = %s", (uid, sym))
        return ok({"draft": r["data"] if r else None, "updatedAt": r["updated_at"].isoformat() if r else None})
    if request.method == "DELETE":
        execute("DELETE FROM thesis_drafts WHERE user_id = %s AND symbol = %s", (uid, sym))
        return ok()
    data = body().get("data")
    if not isinstance(data, dict):
        raise ApiError("Draft must be an object")
    try:
        raw = json.dumps(_clean(data), ensure_ascii=False, allow_nan=False)
    except ValueError:
        raise ApiError("Draft has a value that can't be saved")
    if len(raw.encode()) > DRAFT_MAX_BYTES:
        raise ApiError("This draft is too large to save.", 413)
    with db.pool().connection() as conn:
        with conn.transaction():
            rate_limit(f"thesis-draft:{uid}", DRAFT_SAVES_PER_HOUR, 3600, conn)
            exists = conn.execute("SELECT 1 FROM thesis_drafts WHERE user_id = %s AND symbol = %s", (uid, sym)).fetchone()
            if not exists:
                if not conn.execute("SELECT 1 FROM tickers WHERE symbol = %s", (sym,)).fetchone():
                    raise ApiError(f"{sym} isn't a stock Keyn covers")
                if conn.execute("SELECT count(*) FROM thesis_drafts WHERE user_id = %s", (uid,)).fetchone()[0] >= DRAFTS_PER_USER:
                    raise ApiError(f"You have {DRAFTS_PER_USER} drafts. Post or delete one to start another.", 409)
            at = conn.execute("""INSERT INTO thesis_drafts (user_id, symbol, data) VALUES (%s, %s, %s::jsonb)
                                 ON CONFLICT (user_id, symbol) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
                                 RETURNING updated_at""", (uid, sym, raw)).fetchone()[0]
    return ok({"updatedAt": at.isoformat()})


def _clean(v, depth=0):
    """Postgres JSON can't hold NUL characters; drafts are small and shallow."""
    if depth > 8:
        raise ApiError("Draft is nested too deeply")
    if isinstance(v, str):
        return v.replace("\x00", "")
    if isinstance(v, dict):
        return {str(k).replace("\x00", ""): _clean(x, depth + 1) for k, x in v.items()}
    if isinstance(v, list):
        return [_clean(x, depth + 1) for x in v]
    return v


def _close_account(user_id, conn):
    # posted theses and their updates stay, like ratings ("Former member"); drafts are private
    conn.execute("DELETE FROM thesis_drafts WHERE user_id = %s", (user_id,))


accounts.ACCOUNT_CLOSERS.append(_close_account)
