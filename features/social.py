"""
Community: comments on analysis articles, replies, likes, follows, blocks, reports.

- A comment is a post with the article's thesis_id; so are the replies to it. Stocks themselves take no
  comments: only ratings and analysis. Comments show on their article (?thesis=), not in the feeds.
- Posts from before that still belong to a stock and to every $TICKER in them (post_symbols).
- Non-anonymous ratings are announced as posts automatically (ratings.ON_RATED), theses included
  (a rating posted with a thesis links to it).
- Authors can edit a post for EDIT_MINUTES and delete it any time. Moderators (admins) can hide
  posts; hidden and deleted posts keep a placeholder in threads so replies still make sense.
- Text only, escaped by the browser when shown; links are made clickable client-side.
"""
import re

from flask import Blueprint, request

import db
from features import accounts, ratings
from features.accounts import admin_required, current_user, login_required
from features.common import ApiError, body, execute, ok, one, rate_limit, require_db, rows, text
from features.ratings import k_score

bp = Blueprint("social", __name__)

MAX_LEN = 2000
EDIT_MINUTES = 15
POSTS_PER_HOUR = 30
CASHTAG_RE = re.compile(r"(?<![A-Za-z0-9])\$([A-Za-z][A-Za-z0-9.\-]{0,9})(?![A-Za-z0-9])")
PAGE = 25

POST_SQL = """
    SELECT po.id, po.user_id, po.symbol, po.parent_id, po.root_id, po.body, po.sentiment, po.rating_id,
           po.thesis_id AS on_thesis,
           po.like_count, po.reply_count, po.created_at, po.edited_at, po.deleted_at, po.hidden_at,
           p.handle, p.display_name, p.avatar_url, p.deleted_at AS user_deleted,
           s.percentile, s.success_rate, s.avg_excess, s.scored, s.rank,
           r.rating AS r_rating, r.price_target AS r_target, r.price_at AS r_price, r.horizon_days AS r_horizon,
           r.symbol AS r_symbol, (SELECT th.id FROM theses th WHERE th.rating_id = po.rating_id) AS thesis_id,
           (%(viewer)s::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM post_likes l
               WHERE l.post_id = po.id AND l.user_id = %(viewer)s::uuid)) AS liked
    FROM posts po JOIN profiles p ON p.id = po.user_id
    LEFT JOIN analyst_scores s ON s.kind = 'user' AND s.entity = po.user_id::text
    LEFT JOIN ratings r ON r.id = po.rating_id"""

VISIBLE = """po.deleted_at IS NULL AND po.hidden_at IS NULL AND p.deleted_at IS NULL
             AND (%(viewer)s::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM blocks b
                  WHERE b.user_id = %(viewer)s::uuid AND b.blocked_id = po.user_id))"""


def _viewer():
    try:
        u = current_user(required=False)
    except ApiError:
        u = None
    return u


def _id(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ApiError("Not found", 404)


def analyst_brief(r):
    """The analyst_scores part of a member's identity: what the K score's hover card shows."""
    pct = lambda v: round(v * 100, 1) if v is not None else None
    return {"kScore": k_score(r["percentile"]), "successRate": pct(r["success_rate"]), "avgExcess": pct(r["avg_excess"]),
            "scored": r["scored"], "rank": r["rank"]}


def post_json(r, viewer):
    vid = viewer["id"] if viewer else None
    gone = r["deleted_at"] is not None or r["hidden_at"] is not None or r["user_deleted"] is not None
    mine = bool(vid and str(r["user_id"]) == str(vid))
    out = {"id": r["id"], "symbol": r["symbol"], "parentId": r["parent_id"], "rootId": r["root_id"],
           "thesisId": r["on_thesis"],
           "body": None if gone else r["body"], "removed": gone, "sentiment": None if gone else r["sentiment"],
           "likes": r["like_count"], "replies": r["reply_count"], "liked": bool(r["liked"]),
           "createdAt": r["created_at"].isoformat(), "edited": r["edited_at"] is not None, "mine": mine,
           "by": None if gone else {"handle": r["handle"], "displayName": r["display_name"] or r["handle"],
                                    "avatarUrl": r["avatar_url"], **analyst_brief(r)},
           "rating": None}
    if r["rating_id"] and not gone:
        out["rating"] = {"id": r["rating_id"], "rating": r["r_rating"], "priceTarget": r["r_target"],
                         "priceAt": r["r_price"], "horizonDays": r["r_horizon"], "symbol": r["r_symbol"],
                         "thesisId": r.get("thesis_id")}
    if mine and not gone:
        import datetime
        age = datetime.datetime.now(datetime.timezone.utc) - r["created_at"]
        out["canEdit"] = age.total_seconds() < EDIT_MINUTES * 60 and not r["rating_id"]
    return out


def _symbols_in(body_text, own=None):
    syms = {m.upper() for m in CASHTAG_RE.findall(body_text or "")}
    if own:
        syms.add(own)
    if not syms:
        return []
    known = rows("SELECT symbol FROM tickers WHERE symbol = ANY(%s)", (list(syms)[:10],))
    return [k["symbol"] for k in known]


def _create(conn, user, body_text, symbol=None, parent=None, sentiment=None, rating_id=None, thesis_id=None):
    root = None
    if parent:
        root = parent["root_id"] or parent["id"]
    pid = conn.execute("""INSERT INTO posts (user_id, symbol, parent_id, root_id, body, sentiment, rating_id, thesis_id)
                          VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
                       (user["id"], symbol, parent["id"] if parent else None, root, body_text, sentiment,
                        rating_id, thesis_id)).fetchone()[0]
    if root is None:
        conn.execute("UPDATE posts SET root_id = id WHERE id = %s", (pid,))
    if parent:
        conn.execute("UPDATE posts SET reply_count = reply_count + 1 WHERE id = %s", (parent["id"],))
    elif not thesis_id:
        for s in _symbols_in(body_text, symbol):
            conn.execute("INSERT INTO post_symbols (post_id, symbol) VALUES (%s, %s) ON CONFLICT DO NOTHING", (pid, s))
    return pid


def _on_rated(conn, user, rid, sym, rating, target, anonymous, note):
    if not anonymous:
        _create(conn, user, note or "", symbol=sym, rating_id=rid)


def _close_account(user_id, conn):
    conn.execute("UPDATE posts SET deleted_at = COALESCE(deleted_at, now()), body = '' WHERE user_id = %s", (user_id,))
    liked = [r[0] for r in conn.execute("DELETE FROM post_likes WHERE user_id = %s RETURNING post_id", (user_id,))]
    if liked:
        conn.execute("""UPDATE posts SET like_count = (SELECT count(*) FROM post_likes l WHERE l.post_id = posts.id)
                        WHERE id = ANY(%s)""", (liked,))
    conn.execute("DELETE FROM follows WHERE follower_id = %s OR followee_id = %s", (user_id, user_id))
    conn.execute("DELETE FROM blocks WHERE user_id = %s OR blocked_id = %s", (user_id, user_id))


ratings.ON_RATED.append(_on_rated)
accounts.ACCOUNT_CLOSERS.append(_close_account)


def _profile_by_handle(handle):
    p = one("SELECT * FROM profiles WHERE lower(handle) = %s AND deleted_at IS NULL", (handle.lower().lstrip("@"),))
    if not p:
        raise ApiError("No such member", 404)
    return p


# ── Feeds ───────────────────────────────────────────────────────────────────
@bp.route("/api/posts")
def api_posts():
    """?thesis=12 (an article's comments) | ?symbol=AAPL | ?user=handle | ?feed=following | (default) everything; ?before=<id> to page."""
    require_db()
    viewer = _viewer()
    a = request.args
    params = {"viewer": viewer["id"] if viewer else None, "limit": max(1, min(50, int(a.get("limit") or PAGE)))}
    where = [VISIBLE]
    if a.get("before"):
        where.append("po.id < %(before)s"); params["before"] = int(a["before"])
    if a.get("thesis"):
        where.append("po.parent_id IS NULL AND po.thesis_id = %(thesis)s"); params["thesis"] = _id(a["thesis"])
    else:
        where.append("po.thesis_id IS NULL")
    if a.get("symbol"):
        where.append("po.parent_id IS NULL AND po.id IN (SELECT post_id FROM post_symbols WHERE symbol = %(sym)s)")
        params["sym"] = a["symbol"].upper()
    elif a.get("user"):
        where.append("p.id = %(uid)s"); params["uid"] = _profile_by_handle(a["user"])["id"]
    elif a.get("feed") == "following":
        if not viewer:
            raise ApiError("Sign in to see who you follow.", 401)
        where.append("""po.parent_id IS NULL AND (po.user_id = %(viewer)s::uuid OR po.user_id IN
                        (SELECT followee_id FROM follows WHERE follower_id = %(viewer)s::uuid))""")
    elif not a.get("thesis"):
        where.append("po.parent_id IS NULL")
    rs = rows(POST_SQL + " WHERE " + " AND ".join(where) + " ORDER BY po.id DESC LIMIT %(limit)s", params)
    items = [post_json(r, viewer) for r in rs]
    return ok({"posts": items, "next": items[-1]["id"] if len(items) == params["limit"] else None})


@bp.route("/api/posts/<int:pid>")
def api_post(pid):
    """A post with its replies (oldest first). Removed posts keep a placeholder."""
    require_db()
    viewer = _viewer()
    params = {"viewer": viewer["id"] if viewer else None, "id": pid}
    r = one(POST_SQL + " WHERE po.id = %(id)s", params)
    if not r:
        raise ApiError("Post not found", 404)
    root = r["root_id"] or r["id"]
    params["root"] = root
    thread = rows(POST_SQL + """ WHERE po.root_id = %(root)s AND po.id <> %(root)s
                                 AND (%(viewer)s::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM blocks b
                                      WHERE b.user_id = %(viewer)s::uuid AND b.blocked_id = po.user_id))
                                 ORDER BY po.id LIMIT 500""", params)
    top = r if r["id"] == root else one(POST_SQL + " WHERE po.id = %(root)s", params)
    return ok({"post": post_json(top, viewer), "replies": [post_json(x, viewer) for x in thread], "focus": pid})


# ── Writing ─────────────────────────────────────────────────────────────────
@bp.route("/api/posts", methods=["POST"])
@login_required
def api_post_create():
    user, d = current_user(), body()
    b = text(d.get("body"), MAX_LEN, "Post", required=True, multiline=True)
    if not d.get("parentId") and not d.get("thesisId"):
        raise ApiError("Comments go on an analysis.")
    with db.pool().connection() as conn:
        with conn.transaction():
            rate_limit(f"post:{user['id']}", POSTS_PER_HOUR, 3600, conn)
            parent = None
            if d.get("parentId"):
                parent = conn.execute("SELECT id, root_id, symbol, deleted_at, hidden_at, thesis_id FROM posts WHERE id = %s",
                                      (_id(d["parentId"]),)).fetchone()
                if not parent or parent[3] or parent[4]:
                    raise ApiError("That post is no longer available.", 404)
                parent = {"id": parent[0], "root_id": parent[1], "symbol": parent[2], "thesis_id": parent[5]}
                symbol, thesis = parent["symbol"], parent["thesis_id"]
            else:
                th = conn.execute("SELECT th.id, r.symbol FROM theses th JOIN ratings r ON r.id = th.rating_id WHERE th.id = %s",
                                  (_id(d["thesisId"]),)).fetchone()
                if not th:
                    raise ApiError("That analysis is no longer available.", 404)
                thesis, symbol = th
            pid = _create(conn, user, b, symbol=symbol, parent=parent, thesis_id=thesis)
    r = one(POST_SQL + " WHERE po.id = %(id)s", {"viewer": user["id"], "id": pid})
    return ok(post_json(r, user), 201)


def _own_post(pid, user, conn):
    r = conn.execute("SELECT user_id, created_at, rating_id, deleted_at FROM posts WHERE id = %s", (pid,)).fetchone()
    if not r or r[3]:
        raise ApiError("Post not found", 404)
    if str(r[0]) != str(user["id"]) and not user["profile"]["is_admin"]:
        raise ApiError("That's not your post.", 403)
    return r


@bp.route("/api/posts/<int:pid>", methods=["PATCH"])
@login_required
def api_post_edit(pid):
    user = current_user()
    b = text(body().get("body"), MAX_LEN, "Post", required=True, multiline=True)
    with db.pool().connection() as conn:
        with conn.transaction():
            r = conn.execute("""SELECT user_id, rating_id, created_at > now() - make_interval(mins => %s),
                                       parent_id, symbol, thesis_id
                                FROM posts WHERE id = %s AND deleted_at IS NULL AND hidden_at IS NULL""",
                             (EDIT_MINUTES, pid)).fetchone()
            if not r or str(r[0]) != str(user["id"]):
                raise ApiError("Post not found", 404)
            if r[1]:
                raise ApiError("Rating posts can't be edited. Ratings are permanent.", 403)
            if not r[2]:
                raise ApiError(f"Posts can only be edited for {EDIT_MINUTES} minutes.", 403)
            conn.execute("UPDATE posts SET body = %s, edited_at = now() WHERE id = %s", (b, pid))
            if r[3] is None and r[5] is None:
                conn.execute("DELETE FROM post_symbols WHERE post_id = %s", (pid,))
                for s in _symbols_in(b, r[4]):
                    conn.execute("INSERT INTO post_symbols (post_id, symbol) VALUES (%s, %s) ON CONFLICT DO NOTHING", (pid, s))
    return ok(post_json(one(POST_SQL + " WHERE po.id = %(id)s", {"viewer": user["id"], "id": pid}), user))


@bp.route("/api/posts/<int:pid>", methods=["DELETE"])
@login_required
def api_post_delete(pid):
    """Removes the post's text. A post announcing a rating can be removed; the rating itself stays."""
    user = current_user()
    with db.pool().connection() as conn:
        with conn.transaction():
            _own_post(pid, user, conn)
            conn.execute("UPDATE posts SET deleted_at = now(), body = '' WHERE id = %s", (pid,))
            conn.execute("""UPDATE posts SET reply_count = GREATEST(reply_count - 1, 0)
                            WHERE id = (SELECT parent_id FROM posts WHERE id = %s)""", (pid,))
    return ok()


@bp.route("/api/posts/<int:pid>/like", methods=["POST", "DELETE"])
@login_required
def api_like(pid):
    user = current_user()
    with db.pool().connection() as conn:
        with conn.transaction():
            if not conn.execute("SELECT 1 FROM posts WHERE id = %s AND deleted_at IS NULL AND hidden_at IS NULL", (pid,)).fetchone():
                raise ApiError("Post not found", 404)
            if request.method == "POST":
                changed = conn.execute("INSERT INTO post_likes (post_id, user_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                                       (pid, user["id"])).rowcount
                delta = 1 if changed else 0
            else:
                delta = -conn.execute("DELETE FROM post_likes WHERE post_id = %s AND user_id = %s", (pid, user["id"])).rowcount
            n = conn.execute("UPDATE posts SET like_count = GREATEST(like_count + %s, 0) WHERE id = %s RETURNING like_count",
                             (delta, pid)).fetchone()[0]
    return ok({"liked": request.method == "POST", "likes": n})


@bp.route("/api/posts/<int:pid>/report", methods=["POST"])
@login_required
def api_report(pid):
    user = current_user()
    rate_limit(f"report:{user['id']}", 20, 86400)
    reason = text(body().get("reason"), 300, "Reason")
    if not one("SELECT 1 FROM posts WHERE id = %s", (pid,)):
        raise ApiError("Post not found", 404)
    execute("""INSERT INTO post_reports (post_id, reporter_id, reason) VALUES (%s, %s, %s)
               ON CONFLICT (post_id, reporter_id) DO UPDATE SET reason = EXCLUDED.reason""", (pid, user["id"], reason))
    return ok()


# ── People ──────────────────────────────────────────────────────────────────
@bp.route("/api/users/<handle>")
def api_user(handle):
    """Public profile: identity, counts, analyst score card, and the viewer's relationship."""
    require_db()
    viewer = _viewer()
    p = _profile_by_handle(handle)
    counts = one("""SELECT (SELECT count(*) FROM follows WHERE followee_id = %(id)s) AS followers,
                           (SELECT count(*) FROM follows WHERE follower_id = %(id)s) AS following,
                           (SELECT count(*) FROM posts WHERE user_id = %(id)s AND deleted_at IS NULL AND hidden_at IS NULL) AS posts,
                           (SELECT count(*) FROM ratings WHERE user_id = %(id)s) AS ratings,
                           (SELECT count(*) FROM theses th JOIN ratings r ON r.id = th.rating_id
                             WHERE r.user_id = %(id)s AND NOT r.anonymous) AS articles""", {"id": p["id"]})
    vid = viewer["id"] if viewer else None
    rel = {"isMe": bool(vid and str(vid) == str(p["id"])), "youFollow": False, "followsYou": False, "blocked": False}
    if vid and not rel["isMe"]:
        r = one("""SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = %(v)s AND followee_id = %(p)s) AS a,
                          EXISTS (SELECT 1 FROM follows WHERE follower_id = %(p)s AND followee_id = %(v)s) AS b,
                          EXISTS (SELECT 1 FROM blocks WHERE user_id = %(v)s AND blocked_id = %(p)s) AS c""",
                {"v": vid, "p": p["id"]})
        rel.update(youFollow=r["a"], followsYou=r["b"], blocked=r["c"])
    out = {**accounts.public_profile(p), **{k: counts[k] for k in counts}, **rel,
           "analyst": ratings.analyst_card(p["id"]), "portfolioPublic": p["portfolio_public"]}
    for fn in PROFILE_EXTRAS:
        out.update(fn(p, viewer) or {})
    return ok(out)


# Other modules add to public profiles: fn(profile_row, viewer) -> dict
PROFILE_EXTRAS = []


def _lists(p, viewer):
    """Named stock lists: the public ones, or all of them on your own profile."""
    own = bool(viewer and str(viewer["id"]) == str(p["id"]))
    r = one("SELECT value FROM user_state WHERE user_id = %s AND key = 'keyn_lists'", (p["id"],))
    lists = [l for l in accounts.clean_lists(r["value"] if r else None) if own or l["public"]]
    lists.sort(key=lambda l: l["updatedAt"], reverse=True)
    return {"lists": [{"id": l["id"], "name": l["name"], "public": l["public"], "count": len(l["items"]),
                       "symbols": [i["ticker"] for i in l["items"][:40]], "updatedAt": l["updatedAt"] or None}
                      for l in lists]}


PROFILE_EXTRAS.append(_lists)


@bp.route("/api/users/<handle>/follow", methods=["POST", "DELETE"])
@login_required
def api_follow(handle):
    user = current_user()
    p = _profile_by_handle(handle)
    if str(p["id"]) == str(user["id"]):
        raise ApiError("You can't follow yourself.")
    if request.method == "POST":
        rate_limit(f"follow:{user['id']}", 200, 86400)
        execute("INSERT INTO follows (follower_id, followee_id) VALUES (%s, %s) ON CONFLICT DO NOTHING", (user["id"], p["id"]))
    else:
        execute("DELETE FROM follows WHERE follower_id = %s AND followee_id = %s", (user["id"], p["id"]))
    n = one("SELECT count(*) AS n FROM follows WHERE followee_id = %s", (p["id"],))["n"]
    return ok({"following": request.method == "POST", "followers": n})


@bp.route("/api/users/<handle>/block", methods=["POST", "DELETE"])
@login_required
def api_block(handle):
    user = current_user()
    p = _profile_by_handle(handle)
    if str(p["id"]) == str(user["id"]):
        raise ApiError("You can't block yourself.")
    if request.method == "POST":
        execute("INSERT INTO blocks (user_id, blocked_id) VALUES (%s, %s) ON CONFLICT DO NOTHING", (user["id"], p["id"]))
        execute("DELETE FROM follows WHERE follower_id = %s AND followee_id = %s", (user["id"], p["id"]))
    else:
        execute("DELETE FROM blocks WHERE user_id = %s AND blocked_id = %s", (user["id"], p["id"]))
    return ok({"blocked": request.method == "POST"})


@bp.route("/api/users/<handle>/<which>")
def api_follow_list(handle, which):
    if which not in ("followers", "following"):
        raise ApiError("Not found", 404)
    require_db()
    p = _profile_by_handle(handle)
    col, other = ("follower_id", "followee_id") if which == "following" else ("followee_id", "follower_id")
    rs = rows(f"""SELECT q.handle, q.display_name, q.avatar_url, q.bio, q.created_at, s.percentile, s.success_rate, s.avg_excess,
                         s.scored, s.rank
                  FROM follows f JOIN profiles q ON q.id = f.{other} AND q.deleted_at IS NULL
                  LEFT JOIN analyst_scores s ON s.kind = 'user' AND s.entity = q.id::text
                  WHERE f.{col} = %s ORDER BY f.created_at DESC LIMIT 200""", (p["id"],))
    return ok({"users": [{**accounts.public_profile(r), **analyst_brief(r)} for r in rs]})


@bp.route("/api/people")
def api_people():
    """Members to follow: top-ranked analysts and the most followed."""
    require_db()
    rs = rows("""SELECT p.handle, p.display_name, p.avatar_url, p.bio, p.created_at, s.percentile, s.success_rate, s.avg_excess,
                        s.scored, s.rank,
                        (SELECT count(*) FROM follows f WHERE f.followee_id = p.id) AS followers
                 FROM profiles p LEFT JOIN analyst_scores s ON s.kind = 'user' AND s.entity = p.id::text
                 WHERE p.deleted_at IS NULL AND NOT p.ratings_anonymous
                 ORDER BY s.user_rank NULLS LAST, followers DESC, p.created_at LIMIT 12""")
    return ok({"users": [{**accounts.public_profile(r), **analyst_brief(r), "followers": r["followers"]} for r in rs]})


# ── Moderation ──────────────────────────────────────────────────────────────
@bp.route("/api/admin/reports")
@admin_required
def api_admin_reports():
    rs = rows("""SELECT r.post_id, count(*) AS reports, max(r.created_at) AS last, array_agg(r.reason) AS reasons,
                        po.body, po.hidden_at, p.handle
                 FROM post_reports r JOIN posts po ON po.id = r.post_id JOIN profiles p ON p.id = po.user_id
                 WHERE r.resolved_at IS NULL GROUP BY r.post_id, po.body, po.hidden_at, p.handle
                 ORDER BY count(*) DESC, max(r.created_at) DESC LIMIT 200""")
    return ok({"reports": [{"postId": r["post_id"], "reports": r["reports"], "last": r["last"].isoformat(),
                            "reasons": [x for x in r["reasons"] if x], "body": r["body"], "handle": r["handle"],
                            "hidden": r["hidden_at"] is not None} for r in rs]})


@bp.route("/api/admin/posts/<int:pid>/<action>", methods=["POST"])
@admin_required
def api_admin_moderate(pid, action):
    if action == "hide":
        execute("UPDATE posts SET hidden_at = now() WHERE id = %s", (pid,))
    elif action == "unhide":
        execute("UPDATE posts SET hidden_at = NULL WHERE id = %s", (pid,))
    elif action != "dismiss":
        raise ApiError("Unknown action", 404)
    execute("UPDATE post_reports SET resolved_at = now() WHERE post_id = %s AND resolved_at IS NULL", (pid,))
    return ok()
