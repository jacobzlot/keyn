"""
The Technicals chart, kept with the account (plan feature "technicals"): drawings and price alerts.
Without an account, drawings stay in the browser (tech-keep.js) and there are no alerts.

  GET    /api/drawings/<symbol>       {"shapes", "rev"} (rev 0: none saved yet)
  PUT    /api/drawings/<symbol>       {"shapes", "rev"}: rev is the copy these were drawn on. When a newer
                                      one was saved meanwhile: 409 with that copy, for the browser to merge

  GET    /api/price-alerts            waiting alerts, the ones that fired in the last 30 days, and whether
                                      prices are being checked and emails sent
  POST   /api/price-alerts            {"symbol", "price"}
  DELETE /api/price-alerts/<id>
  POST   /api/price-alerts/read       marks the fired ones as seen

jobs/price_alerts.py checks the prices.
"""
import datetime as dt
import math
import re
from zoneinfo import ZoneInfo

from flask import Blueprint
from psycopg.types.json import Jsonb

import db
from features import accounts
from features.accounts import current_user, login_required
from features.common import ApiError, body, ok, one, rate_limit, rows
from features.plans import require_feature

bp = Blueprint("charts", __name__)

FEATURE = "technicals"
LIVE_QUOTES = None           # set by features.register: [symbol, ...] -> {symbol: Yahoo quote} (app._live_quotes)
SYMBOL_RE = re.compile(r"^[A-Z0-9^=.&\-]{1,20}$")
NY = ZoneInfo("America/New_York")

# ── Drawings ────────────────────────────────────────────────────────────────
KINDS = {"hline": 1, "vline": 1, "avwap": 1, "text": 1, "pos": 3, "trend": 2, "ray": 2, "rect": 2, "fib": 2,
         "meas": 2, "chan": 3, "brush": 2}   # points each needs (tech-chart.js NEED)
MAX_SHAPES = 200
MAX_POINTS = 1500            # in one brush stroke
MAX_ALL_POINTS = 12000       # about 500 KB
MAX_CHARTS = 1000


def _symbol(s):
    s = s.upper() if isinstance(s, str) else ""
    if not SYMBOL_RE.match(s):
        raise ApiError("Unknown stock", 404)
    return s


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and abs(v) < 1e15


def clean_shapes(shapes):
    """The drawings with only what the chart uses. Raises on anything it could not have made."""
    if not isinstance(shapes, list):
        raise ApiError("shapes must be a list")
    if len(shapes) > MAX_SHAPES:
        raise ApiError(f"At most {MAX_SHAPES} drawings on one stock can be saved to your account.", 413, "too_many_drawings")
    out, points = [], 0
    for s in shapes:
        kind, pts = (s.get("k"), s.get("p")) if isinstance(s, dict) else (None, None)
        if not isinstance(kind, str) or kind not in KINDS or not isinstance(pts, list) or not KINDS[kind] <= len(pts) <= MAX_POINTS:
            raise ApiError("That drawing can't be saved")
        if not all(isinstance(q, dict) and _num(q.get("t")) and _num(q.get("v")) for q in pts):
            raise ApiError("That drawing can't be saved")
        points += len(pts)
        one_ = {"k": kind, "p": [{"t": q["t"], "v": q["v"]} for q in pts],
                "c": s["c"] if isinstance(s.get("c"), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", s["c"]) else "#b794ff",
                "w": s["w"] if s.get("w") in (1, 2, 3, 4) else 2, "d": 1 if s.get("d") else 0}
        if isinstance(s.get("txt"), str):
            one_["txt"] = "".join(ch for ch in s["txt"] if ch >= " ")[:120]
        out.append(one_)
    if points > MAX_ALL_POINTS:
        raise ApiError("There is too much drawn on this stock to save to your account.", 413, "too_many_drawings")
    return out


@bp.route("/api/drawings/<symbol>")
@login_required
@require_feature(FEATURE)
def api_drawings(symbol):
    r = one("SELECT shapes, rev FROM chart_drawings WHERE user_id = %s AND symbol = %s",
            (current_user()["id"], _symbol(symbol)))
    return ok(r or {"shapes": [], "rev": 0})


@bp.route("/api/drawings/<symbol>", methods=["PUT"])
@login_required
@require_feature(FEATURE)
def api_drawings_save(symbol):
    uid, sym, d = current_user()["id"], _symbol(symbol), body()
    shapes, rev = clean_shapes(d.get("shapes")), d.get("rev")
    if not isinstance(rev, int) or isinstance(rev, bool) or rev < 0:
        raise ApiError("rev must be a whole number")
    with db.pool().connection() as conn:
        rate_limit(f"drawings:{uid}", 900, 3600, conn)
        if rev == 0:
            if one("SELECT count(*) AS n FROM chart_drawings WHERE user_id = %s", (uid,), conn)["n"] >= MAX_CHARTS:
                raise ApiError("Drawings on this many stocks can't be saved.", 409, "too_many_drawings")
            r = one("""INSERT INTO chart_drawings (user_id, symbol, shapes) VALUES (%s, %s, %s)
                       ON CONFLICT (user_id, symbol) DO NOTHING RETURNING rev""", (uid, sym, Jsonb(shapes)), conn)
        else:
            r = one("""UPDATE chart_drawings SET shapes = %s, rev = rev + 1, updated_at = now()
                       WHERE user_id = %s AND symbol = %s AND rev = %s RETURNING rev""", (Jsonb(shapes), uid, sym, rev), conn)
        if r is None:
            now = one("SELECT shapes, rev FROM chart_drawings WHERE user_id = %s AND symbol = %s", (uid, sym), conn)
            now = now or {"shapes": [], "rev": 0}
            raise ApiError("These were changed on another device.", 409, "newer_copy", **now)
    return ok(r)


# ── Price alerts ────────────────────────────────────────────────────────────
MAX_ALERTS = 50              # waiting at once
KEEP_DAYS = 30               # fired ones are listed this long
QUIET_MIN = 15               # no prices for this long: the site says alerts aren't being checked

COLS = "id, symbol, price, above, currency, created_at, fired_at, read_at"


def _alert(r):
    return {"id": r["id"], "symbol": r["symbol"], "price": r["price"], "above": r["above"], "currency": r["currency"],
            "created": int(r["created_at"].timestamp()), "fired": int(r["fired_at"].timestamp()) if r["fired_at"] else None,
            "seen": r["read_at"] is not None}


@bp.route("/api/price-alerts")
@login_required
@require_feature(FEATURE)
def api_alerts():
    out = rows(f"""SELECT {COLS} FROM price_alerts WHERE user_id = %s
                   AND (fired_at IS NULL OR fired_at > now() - make_interval(days => %s))
                   ORDER BY fired_at DESC NULLS FIRST, created_at DESC LIMIT 150""", (current_user()["id"], KEEP_DAYS))
    st = one("SELECT ran_at > now() - make_interval(mins => %s) AS fresh, email FROM price_alert_state WHERE id = 1", (QUIET_MIN,))
    return ok({"alerts": [_alert(r) for r in out], "max": MAX_ALERTS, "checking": bool(st and st["fresh"]),
               "email": bool(st and st["email"])})


def _quote(sym):
    q = (LIVE_QUOTES([sym]) if LIVE_QUOTES else {}).get(sym)
    if q is None:
        raise ApiError(f"{sym}'s price isn't available right now. Try again in a minute.", 503, "no_price")
    if not q.get("regularMarketPrice") or not q.get("regularMarketTime"):
        raise ApiError(f"There is no live price for {sym}, so an alert can't watch it.", 400, "no_price")
    return q


@bp.route("/api/price-alerts", methods=["POST"])
@login_required
@require_feature(FEATURE)
def api_alert_add():
    uid, d = current_user()["id"], body()
    sym, price = _symbol(d.get("symbol")), d.get("price")
    if not _num(price) or not 0 < price < 1e9:
        raise ApiError("Enter a price above 0")
    price = float(f"{price:.2f}" if price >= 1 else f"{price:.4g}")
    rate_limit(f"price-alerts:{uid}", 120, 3600)
    q = _quote(sym)
    now = q["regularMarketPrice"]
    if price == now:
        raise ApiError("That is the price right now. Pick one above or below it.")
    with db.pool().connection() as conn:
        conn.execute("SELECT 1 FROM profiles WHERE id = %s FOR UPDATE", (uid,))   # two at once can't pass the limit
        have = rows("SELECT id, symbol, price FROM price_alerts WHERE user_id = %s AND fired_at IS NULL", (uid,), conn)
        if any(r["symbol"] == sym and r["price"] == price for r in have):
            raise ApiError("You already have an alert at this price.", 409, "same_alert")
        if len(have) >= MAX_ALERTS:
            raise ApiError(f"You have {len(have)} alerts waiting, the most there's room for. Delete one to add another.",
                           409, "too_many_alerts")
        r = one(f"""INSERT INTO price_alerts (user_id, symbol, price, above, currency, quote_at, high0, low0, split_day)
                    VALUES (%s, %s, %s, %s, %s, to_timestamp(%s), %s, %s, %s) RETURNING {COLS}""",
                (uid, sym, price, price > now, q.get("currency"), q["regularMarketTime"], q.get("regularMarketDayHigh"),
                 q.get("regularMarketDayLow"), dt.datetime.now(NY).date()), conn)
    return ok(_alert(r), 201)


@bp.route("/api/price-alerts/<int:aid>", methods=["DELETE"])
@login_required
def api_alert_delete(aid):
    with db.pool().connection() as conn:
        conn.execute("DELETE FROM price_alerts WHERE id = %s AND user_id = %s", (aid, current_user()["id"]))
    return ok()


@bp.route("/api/price-alerts/read", methods=["POST"])
@login_required
def api_alerts_read():
    with db.pool().connection() as conn:
        conn.execute("UPDATE price_alerts SET read_at = now() WHERE user_id = %s AND fired_at IS NOT NULL AND read_at IS NULL",
                     (current_user()["id"],))
    return ok()


def _close_account(uid, conn):
    for t in ("chart_drawings", "price_alerts"):
        conn.execute(f"DELETE FROM {t} WHERE user_id = %s", (uid,))


accounts.ACCOUNT_CLOSERS.append(_close_account)
