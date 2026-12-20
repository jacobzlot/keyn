"""Shared helpers for the account-backed features (accounts, billing, ratings, social, ...)."""
import datetime
import decimal
import uuid

from flask import jsonify

import db


class ApiError(Exception):
    """Raised inside a feature endpoint; becomes {"error": message, "code": code} with this status."""

    def __init__(self, message, status=400, code=None, **extra):
        super().__init__(message)
        self.status = status
        self.code = code or {400: "bad_request", 401: "unauthorized", 402: "upgrade_required",
                             403: "forbidden", 404: "not_found", 409: "conflict",
                             429: "rate_limited", 503: "unavailable"}.get(status, "error")
        self.extra = extra


def require_db():
    if not db.enabled():
        raise ApiError("This feature needs the database", 503, "no_database")


def _plain(v):
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.isoformat()
    if isinstance(v, decimal.Decimal):
        return float(v)
    if isinstance(v, uuid.UUID):
        return str(v)
    return v


def plain(row):
    """A DB row dict with JSON-ready values."""
    return {k: _plain(v) for k, v in row.items()} if row else row


def rows(sql, params=(), conn=None):
    def run(c):
        cur = c.execute(sql, params)
        if cur.description is None:
            return []
        cols = [d.name for d in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]
    if conn is not None:
        return run(conn)
    with db.pool().connection() as c:
        return run(c)


def one(sql, params=(), conn=None):
    r = rows(sql, params, conn)
    return r[0] if r else None


def execute(sql, params=(), conn=None):
    if conn is not None:
        return conn.execute(sql, params).rowcount
    with db.pool().connection() as c:
        return c.execute(sql, params).rowcount


def rate_limit(bucket, limit, seconds, conn=None):
    """Allow at most `limit` events per `seconds` in this bucket across all app instances.
    Records the event when allowed; raises 429 otherwise."""
    def run(c):
        n = c.execute("SELECT count(*) FROM rate_events WHERE bucket = %s AND at > now() - make_interval(secs => %s)",
                      (bucket, seconds)).fetchone()[0]
        if n >= limit:
            raise ApiError("You're doing that too often. Try again a little later.", 429)
        c.execute("INSERT INTO rate_events (bucket) VALUES (%s)", (bucket,))
    if conn is not None:
        return run(conn)
    with db.pool().connection() as c:
        run(c)


def prune_rate_events():
    execute("DELETE FROM rate_events WHERE at < now() - interval '2 days'")


def ok(data=None, status=200):
    resp = jsonify(data if data is not None else {"ok": True})
    resp.status_code = status
    resp.headers["Cache-Control"] = "private, no-store"
    return resp


def body():
    """The request's JSON object (or {})."""
    from flask import request
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


def text(v, max_len, field, required=False, multiline=False):
    """Trimmed user text: control characters removed, length checked."""
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise ApiError(f"{field} must be text")
    keep = "\n" if multiline else ""
    v = "".join(ch for ch in v if ch >= " " or ch in keep).strip()
    if multiline:
        while "\n\n\n" in v:
            v = v.replace("\n\n\n", "\n\n")
    if required and not v:
        raise ApiError(f"{field} is required")
    if len(v) > max_len:
        raise ApiError(f"{field} is too long (max {max_len} characters)")
    return v
