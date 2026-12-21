"""
Advanced screener (plan feature "advanced_screener"): screens saved to the account and alerts when a
new stock matches one. The screener itself stays free: screener-lib.js filters every stock in the
browser, and a free visitor's screens live in that browser only. Every filter beyond the free set
(screener_data.FREE_KEYS) is the third part; /api/screener/data withholds those columns.

  GET    /api/screens                 the user's screens, with unread new matches per screen
  PUT    /api/screens/<id>            create or replace one (id: "my-...", made by the browser)
  PATCH  /api/screens/<id>            {"alerts": bool} and/or {"name": text}
  DELETE /api/screens/<id>
  POST   /api/screens/import          {"screens": [...]} from the browser's own list, once per account;
                                      ids already saved are left alone
  GET    /api/screens/alerts          new matches, newest first (?screen=<id> for one screen)
  POST   /api/screens/alerts/read     {"screen": id} marks that screen's as read, {} marks all

Alerts: jobs/screen_alerts.py runs every alert-on screen each night against the same table the
screener shows (screener_data.matches) and records the stocks that match now but didn't at its
last run. Turning alerts on, or changing an alert-on screen's filters, takes a fresh starting set
right away, so only stocks that start matching after that count as new.
"""
import math
import re

from flask import Blueprint, request
from psycopg.types.json import Jsonb

import db
import screener_data
from features import accounts
from features.accounts import current_user, login_required
from features.common import ApiError, body, ok, one, rate_limit, rows, text
from features.plans import require_feature

bp = Blueprint("screens", __name__)

FEATURE = "advanced_screener"
TABLE = None                 # set by features.register: () -> the screener table (app._screen_table)
MAX_SCREENS = 50
MAX_COLS = 60
MAX_FILTERS = 40
MAX_CHOICES = 80
WRITES_PER_HOUR = 120
ID_RE = re.compile(r"^my-[a-z0-9]{4,40}$")
KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


# ── Screens ─────────────────────────────────────────────────────────────────
def _sid(v):
    if not isinstance(v, str) or not ID_RE.match(v):
        raise ApiError("Unknown screen", 404)
    return v


def _bound(v):
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ApiError("Filter bounds must be numbers")
    return v


def _spec(d):
    """(name, description, spec) from a screen as screener-lib.js keeps it. Unknown or malformed
    filters are dropped, as the screener drops them; keys are checked for shape only, so a column
    added later doesn't need a server change."""
    cols = d.get("cols")
    if not isinstance(cols, list):
        raise ApiError("cols must be a list")
    cols = list(dict.fromkeys(c for c in cols if isinstance(c, str) and KEY_RE.match(c)))
    if len(cols) > MAX_COLS:
        raise ApiError(f"At most {MAX_COLS} columns")
    filters, seen = [], set()
    for f in d.get("filters") or []:
        k = f.get("k") if isinstance(f, dict) else None
        if not isinstance(k, str) or not KEY_RE.match(k) or k in seen:
            continue
        seen.add(k)
        if "in" in f:
            vals = f["in"] if isinstance(f["in"], list) else []
            g = {"k": k, "in": [str(v)[:100] for v in vals
                                if isinstance(v, (str, int, float)) and not isinstance(v, bool)][:MAX_CHOICES]}
        elif "days" in f:
            days = f["days"]
            g = {"k": k, "days": max(0, min(366, int(days))) if isinstance(days, (int, float))
                 and not isinstance(days, bool) and math.isfinite(days) else 0}
        else:
            g = {"k": k, "min": _bound(f.get("min")), "max": _bound(f.get("max"))}
        filters.append(g)
    if len(filters) > MAX_FILTERS:
        raise ApiError(f"At most {MAX_FILTERS} filters")
    sort = d.get("sort")
    sort = sort if isinstance(sort, str) and (KEY_RE.match(sort)) else "market_cap"
    spec = {"cols": cols, "filters": filters, "sort": sort, "dir": "asc" if d.get("dir") == "asc" else "desc"}
    name = text(d.get("name"), 60, "Name") or "My screen"
    return name, text(d.get("desc"), 200, "Description"), spec


def _json(r, unread=0):
    s = r["spec"] or {}
    return {"id": r["id"], "name": r["name"], "desc": r["descr"], "cols": s.get("cols") or [],
            "filters": s.get("filters") or [], "sort": s.get("sort") or "market_cap", "dir": s.get("dir") or "desc",
            "alerts": r["alerts"], "updated": int(r["updated_at"].timestamp() * 1000), "new": unread}


def _baseline(filters):
    """The stocks a screen matches right now (its starting set for alerts), or None when the table
    isn't available here; the nightly job then starts from its own run."""
    if TABLE is None:
        return None
    try:
        return screener_data.matches(filters, TABLE())
    except Exception:
        return None


def _unread(uid, conn=None):
    return {r["screen_id"]: r["n"] for r in rows(
        """SELECT screen_id, count(*) AS n FROM screen_matches WHERE user_id = %s AND read_at IS NULL
           GROUP BY screen_id""", (uid,), conn)}


def _list(uid, conn=None):
    unread = _unread(uid, conn)
    out = [_json(r, unread.get(r["id"], 0)) for r in rows(
        """SELECT id, name, descr, spec, alerts, updated_at FROM screens WHERE user_id = %s
           ORDER BY updated_at DESC""", (uid,), conn)]
    return {"screens": out, "max": MAX_SCREENS, "unread": sum(unread.values())}


def _room(conn, uid, n=1):
    """Locks the user's screens for this transaction; raises when n more won't fit."""
    conn.execute("SELECT 1 FROM profiles WHERE id = %s FOR UPDATE", (uid,))
    have = conn.execute("SELECT count(*) FROM screens WHERE user_id = %s", (uid,)).fetchone()[0]
    if have + n > MAX_SCREENS:
        raise ApiError(f"You have {have} saved screens, the most there's room for. Delete one to save another.",
                       409, "too_many_screens")
    return MAX_SCREENS - have


@bp.route("/api/screens")
@login_required
@require_feature(FEATURE)
def api_list():
    return ok(_list(current_user()["id"]))


@bp.route("/api/screens/<sid>", methods=["PUT"])
@login_required
@require_feature(FEATURE)
def api_put(sid):
    uid, sid, d = current_user()["id"], _sid(sid), body()
    name, descr, spec = _spec(d)
    old = one("SELECT spec, alerts FROM screens WHERE user_id = %s AND id = %s", (uid, sid))
    alerts = bool(d["alerts"]) if isinstance(d.get("alerts"), bool) else bool(old and old["alerts"])
    # a fresh starting set when alerts come on or the filters behind them change
    rebase = alerts and (old is None or not old["alerts"] or (old["spec"] or {}).get("filters") != spec["filters"])
    base = _baseline(spec["filters"]) if rebase else None
    with db.pool().connection() as conn:
        rate_limit(f"screens:{uid}", WRITES_PER_HOUR, 3600, conn)
        with conn.transaction():
            if not conn.execute("SELECT 1 FROM screens WHERE user_id = %s AND id = %s", (uid, sid)).fetchone():
                _room(conn, uid)
            conn.execute(
                """INSERT INTO screens (user_id, id, name, descr, spec, alerts, matches, matched_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, CASE WHEN %s::text[] IS NULL THEN NULL ELSE now() END)
                   ON CONFLICT (user_id, id) DO UPDATE SET name = EXCLUDED.name, descr = EXCLUDED.descr,
                     spec = EXCLUDED.spec, alerts = EXCLUDED.alerts, updated_at = now(),
                     matches = CASE WHEN NOT EXCLUDED.alerts OR %s THEN EXCLUDED.matches ELSE screens.matches END,
                     matched_at = CASE WHEN NOT EXCLUDED.alerts OR %s THEN EXCLUDED.matched_at ELSE screens.matched_at END""",
                (uid, sid, name, descr, Jsonb(spec), alerts, base, base, rebase, rebase))
        r = one("SELECT id, name, descr, spec, alerts, updated_at FROM screens WHERE user_id = %s AND id = %s",
                (uid, sid), conn)
        return ok({"screen": _json(r, _unread(uid, conn).get(sid, 0))})


@bp.route("/api/screens/<sid>", methods=["PATCH"])
@login_required
@require_feature(FEATURE)
def api_patch(sid):
    uid, sid, d = current_user()["id"], _sid(sid), body()
    r = one("SELECT spec, alerts FROM screens WHERE user_id = %s AND id = %s", (uid, sid))
    if not r:
        raise ApiError("Unknown screen", 404)
    sets, vals = [], []
    if "name" in d:
        sets.append("name = %s"); vals.append(text(d["name"], 60, "Name", required=True))
    if isinstance(d.get("alerts"), bool) and d["alerts"] != r["alerts"]:
        base = _baseline((r["spec"] or {}).get("filters")) if d["alerts"] else None
        sets += ["alerts = %s", "matches = %s", "matched_at = CASE WHEN %s::text[] IS NULL THEN NULL ELSE now() END"]
        vals += [d["alerts"], base, base]
    if sets:
        with db.pool().connection() as conn:
            rate_limit(f"screens:{uid}", WRITES_PER_HOUR, 3600, conn)
            conn.execute(f"UPDATE screens SET {', '.join(sets)}, updated_at = now() WHERE user_id = %s AND id = %s",
                         (*vals, uid, sid))
    r = one("SELECT id, name, descr, spec, alerts, updated_at FROM screens WHERE user_id = %s AND id = %s", (uid, sid))
    return ok({"screen": _json(r, _unread(uid).get(sid, 0))})


@bp.route("/api/screens/<sid>", methods=["DELETE"])
@login_required
@require_feature(FEATURE)
def api_delete(sid):
    uid, sid = current_user()["id"], _sid(sid)
    with db.pool().connection() as conn:
        rate_limit(f"screens:{uid}", WRITES_PER_HOUR, 3600, conn)
        conn.execute("DELETE FROM screens WHERE user_id = %s AND id = %s", (uid, sid))
    return ok()


@bp.route("/api/screens/import", methods=["POST"])
@login_required
@require_feature(FEATURE)
def api_import():
    """The browser's own screens, sent once after sign-in. Screens already saved (same id) stay as
    they are; anything past MAX_SCREENS is left in the browser."""
    uid, d = current_user()["id"], body()
    items = d.get("screens")
    if not isinstance(items, list):
        raise ApiError("screens must be a list")
    clean = []
    for s in items[:200]:
        if not isinstance(s, dict) or not isinstance(s.get("id"), str) or not ID_RE.match(s["id"]):
            continue
        try:
            clean.append((s["id"], *_spec(s)))
        except ApiError:
            continue
    added = 0
    with db.pool().connection() as conn:
        rate_limit(f"screens-import:{uid}", 10, 3600, conn)
        with conn.transaction():
            conn.execute("SELECT 1 FROM profiles WHERE id = %s FOR UPDATE", (uid,))
            have = {r[0] for r in conn.execute("SELECT id FROM screens WHERE user_id = %s", (uid,))}
            room = MAX_SCREENS - len(have)
            for sid, name, descr, spec in clean:
                if sid in have or room <= 0:
                    continue
                conn.execute("INSERT INTO screens (user_id, id, name, descr, spec) VALUES (%s, %s, %s, %s, %s)",
                             (uid, sid, name, descr, Jsonb(spec)))
                have.add(sid)
                room -= 1
                added += 1
        return ok({**_list(uid, conn), "imported": added})


# ── New matches ─────────────────────────────────────────────────────────────
@bp.route("/api/screens/alerts")
@login_required
@require_feature(FEATURE)
def api_alerts():
    uid = current_user()["id"]
    sid = request.args.get("screen")
    where, params = "m.user_id = %s", [uid]
    if sid:
        where += " AND m.screen_id = %s"
        params.append(_sid(sid))
    items = [{"id": r["id"], "screen": r["screen_id"], "screenName": r["screen_name"], "symbol": r["symbol"],
              "name": r["name"], "at": r["found_at"].isoformat(), "read": r["read_at"] is not None}
             for r in rows(f"""SELECT m.id, m.screen_id, s.name AS screen_name, m.symbol, t.name, m.found_at, m.read_at
                               FROM screen_matches m JOIN screens s ON s.user_id = m.user_id AND s.id = m.screen_id
                               LEFT JOIN tickers t ON t.symbol = m.symbol
                               WHERE {where} AND m.found_at > now() - interval '90 days'
                               ORDER BY m.found_at DESC, m.id DESC LIMIT 200""", tuple(params))]
    unread = _unread(uid)
    return ok({"items": items, "unread": sum(unread.values()), "byScreen": unread})


@bp.route("/api/screens/alerts/read", methods=["POST"])
@login_required
@require_feature(FEATURE)
def api_alerts_read():
    uid, d = current_user()["id"], body()
    with db.pool().connection() as conn:
        rate_limit(f"screens-read:{uid}", 600, 3600, conn)
        if d.get("screen") is not None:
            conn.execute("UPDATE screen_matches SET read_at = now() WHERE user_id = %s AND screen_id = %s "
                         "AND read_at IS NULL", (uid, _sid(d["screen"])))
        else:
            conn.execute("UPDATE screen_matches SET read_at = now() WHERE user_id = %s AND read_at IS NULL", (uid,))
        unread = _unread(uid, conn)
    return ok({"unread": sum(unread.values()), "byScreen": unread})


def _close_account(user_id, conn):
    conn.execute("DELETE FROM screens WHERE user_id = %s", (user_id,))      # and their matches
    conn.execute("DELETE FROM screen_alert_mail WHERE user_id = %s", (user_id,))


accounts.ACCOUNT_CLOSERS.append(_close_account)
