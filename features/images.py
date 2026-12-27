"""
Pictures in analysis articles.

- The writer's browser shrinks a picture and posts the bytes here (POST /api/images). What comes back is an
  address the article's body uses: ![caption](/api/images/<id>). The first picture is the article's cover.
- Publishing ties the pictures to the article (attach). Ones never published are removed after UNUSED_DAYS,
  unless a draft still uses them, the next time their owner uploads.
- Only JPEG, PNG and WebP, told by their first bytes, never by what the sender says they are.
"""
import re
import secrets

from flask import Blueprint, Response, request

import db
from features import accounts
from features.accounts import admin_required, current_user, login_required
from features.common import ApiError, execute, ok, one, rate_limit, require_db

bp = Blueprint("images", __name__)

MAX_BYTES = 1536 * 1024          # the browser sends far less (1600px wide at most)
UPLOADS_PER_DAY = 60
PER_ARTICLE = 20
UNUSED_DAYS = 30
MARK_RE = re.compile(r"!\[([^\]\n]{0,200})\]\(/api/images/([0-9a-f]{32})\)")
ID_RE = re.compile(r"^[0-9a-f]{32}$")


def sniff(data):
    """The picture's type from its first bytes, or None."""
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def without(md):
    """An article's body without its pictures."""
    return MARK_RE.sub("", md or "")


def ids_in(md):
    return list(dict.fromkeys(m[1] for m in MARK_RE.findall(md or "")))


def attach(conn, user_id, thesis_id, md):
    """Tie the body's pictures to the article just published. Each has to be the author's own."""
    ids = ids_in(md)
    if not ids:
        return
    if len(ids) > PER_ARTICLE:
        raise ApiError(f"An article can hold {PER_ARTICLE} pictures")
    have = conn.execute("SELECT count(*) FROM article_images WHERE id = ANY(%s) AND user_id = %s", (ids, user_id)).fetchone()[0]
    if have != len(ids):
        raise ApiError("One of the pictures is no longer available. Remove it and add it again.")
    conn.execute("UPDATE article_images SET thesis_id = %s WHERE id = ANY(%s) AND thesis_id IS NULL", (thesis_id, ids))


@bp.route("/api/images", methods=["POST"])
@login_required
def api_image_upload():
    """Body: the picture's bytes. Returns {id, url}."""
    user = current_user()
    if (request.content_length or 0) > MAX_BYTES:
        raise ApiError("That picture is too large.", 413)
    data = request.stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ApiError("That picture is too large.", 413)
    mime = sniff(data)
    if not mime:
        raise ApiError("Use a JPEG, PNG or WebP picture.", 415)
    iid = secrets.token_hex(16)
    with db.pool().connection() as conn:
        with conn.transaction():
            rate_limit(f"image:{user['id']}", UPLOADS_PER_DAY, 86400, conn)
            conn.execute("""DELETE FROM article_images i WHERE i.user_id = %s AND i.thesis_id IS NULL
                              AND i.created_at < now() - make_interval(days => %s)
                              AND NOT EXISTS (SELECT 1 FROM thesis_drafts d WHERE d.user_id = i.user_id
                                              AND strpos(d.data->>'body', i.id) > 0)""", (user["id"], UNUSED_DAYS))
            conn.execute("INSERT INTO article_images (id, user_id, mime, data) VALUES (%s, %s, %s, %s)",
                         (iid, user["id"], mime, data))
    return ok({"id": iid, "url": f"/api/images/{iid}"}, 201)


@bp.route("/api/images/<iid>")
def api_image(iid):
    require_db()
    r = one("SELECT mime, data FROM article_images WHERE id = %s", (iid,)) if ID_RE.match(iid) else None
    if not r:
        raise ApiError("Picture not found", 404)
    resp = Response(bytes(r["data"]), mimetype=r["mime"])
    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"      # a picture never changes
    resp.headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
    return resp


@bp.route("/api/images/<iid>", methods=["DELETE"])
@admin_required
def api_image_remove(iid):
    """Moderation: take a picture down. The article stays and shows nothing in its place."""
    if not execute("DELETE FROM article_images WHERE id = %s", (iid,)):
        raise ApiError("Picture not found", 404)
    return ok()


def _close_account(user_id, conn):
    # published pictures stay with their article ("Former member"); the rest are private
    conn.execute("DELETE FROM article_images WHERE user_id = %s AND thesis_id IS NULL", (user_id,))


accounts.ACCOUNT_CLOSERS.append(_close_account)
