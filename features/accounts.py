"""
Accounts on Supabase Auth.

Supabase handles sign-up, sign-in (password, Google, Apple), email verification, password
reset, 2FA and sessions. The browser keeps the Supabase session and sends its access token
as "Authorization: Bearer ..." on API calls; this module verifies the token (JWKS for
asymmetric signing keys, or SUPABASE_JWT_SECRET for legacy HS256 projects) and maps it to
a row in `profiles`.

Env:
  SUPABASE_URL               https://<project>.supabase.co
  SUPABASE_ANON_KEY          public (anon or publishable) key, sent to the browser
  SUPABASE_JWT_SECRET        optional, legacy HS256 projects: verifies tokens locally (without it
                             each new token is checked once with Supabase)
  SUPABASE_SERVICE_ROLE_KEY  server only: deleting a closed account's login
  AUTH_PROVIDERS             sign-in buttons to offer (default google,apple); each shows only once
                             it is switched on in Supabase
Accounts are off (the site keeps its per-device mode) until URL and anon key are set.
"""
import functools
import os
import re
import secrets
import threading
import time

import jwt
import requests
from flask import Blueprint, g, request

import db
from features.common import ApiError, body, execute, ok, one, rate_limit, require_db, rows, text

bp = Blueprint("accounts", __name__)

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "") or os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
JWT_SECRET = os.environ.get("SUPABASE_JWT_SECRET", "")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "") or os.environ.get("SUPABASE_SECRET_KEY", "")
PROVIDERS = [p.strip() for p in os.environ.get("AUTH_PROVIDERS", "google,apple").split(",") if p.strip()]
CAPTCHA_SITE_KEY = os.environ.get("TURNSTILE_SITE_KEY", "")   # set when CAPTCHA is on in Supabase Auth

HANDLE_RE = re.compile(r"^[a-z][a-z0-9_]{2,19}$")
RESERVED = {"admin", "administrator", "keyn", "support", "help", "api", "root", "staff", "team", "mod",
            "moderator", "official", "security", "billing", "settings", "profile", "login", "signup",
            "me", "null", "undefined", "anonymous", "deleted", "system", "wallstreet", "everyone"}
SYNC_KEYS = {"keyn_portfolio", "keyn_cash", "keyn_shortlist", "keyn_lists", "keyn_goals", "keyn_home"}
MAX_STATE_BYTES = 512 * 1024
RECENT_LOGIN_S = 15 * 60


def live():
    return bool(SUPABASE_URL and ANON_KEY)


_auth_settings = {"at": 0.0, "data": None}


def auth_settings():
    """Supabase's public auth settings (which sign-in providers are switched on), cached 10 minutes.
    A failed read is retried after a minute and keeps the last good answer meanwhile."""
    if not live():
        return None
    now = time.time()
    if now - _auth_settings["at"] < 600:
        return _auth_settings["data"]
    try:
        r = requests.get(f"{SUPABASE_URL}/auth/v1/settings", headers={"apikey": ANON_KEY}, timeout=4)
        data = r.json() if r.status_code == 200 else None
    except (requests.RequestException, ValueError):
        data = None
    ok_ = isinstance(data, dict)
    _auth_settings.update(at=now if ok_ else now - 540, data=data if ok_ else _auth_settings["data"])
    return _auth_settings["data"]


def providers():
    """AUTH_PROVIDERS, minus any Supabase hasn't switched on, so the site never offers a sign-in
    button that fails. If Supabase can't be asked, AUTH_PROVIDERS as set."""
    ext = (auth_settings() or {}).get("external")
    if not isinstance(ext, dict):
        return PROVIDERS
    return [p for p in PROVIDERS if ext.get(p)]


# ── Token verification ──────────────────────────────────────────────────────
_jwks = None
_jwks_lock = threading.Lock()


def _jwks_client():
    global _jwks
    if _jwks is None:
        with _jwks_lock:
            if _jwks is None:
                _jwks = jwt.PyJWKClient(f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json", cache_keys=True,
                                        lifespan=3600, timeout=5, headers={"apikey": ANON_KEY})
    return _jwks


def verify(token):
    """Claims of a valid Supabase access token, or ApiError(401)."""
    try:
        alg = jwt.get_unverified_header(token).get("alg")
        if alg == "HS256":
            if not JWT_SECRET:
                return _remote_claims(token)
            key = JWT_SECRET
        elif alg in ("ES256", "RS256", "EdDSA"):
            key = _jwks_client().get_signing_key_from_jwt(token).key
        else:
            raise ApiError("Unsupported sign-in token", 401)
        claims = jwt.decode(token, key, algorithms=[alg], audience="authenticated",
                            issuer=f"{SUPABASE_URL}/auth/v1", leeway=30,
                            options={"require": ["exp", "sub", "aud", "iat"]})
    except ApiError:
        raise
    except jwt.ExpiredSignatureError:
        raise ApiError("Your session expired. Sign in again.", 401, "session_expired")
    except Exception:
        raise ApiError("Sign in to continue.", 401)
    if claims.get("role") != "authenticated" or claims.get("is_anonymous"):
        raise ApiError("Sign in to continue.", 401)
    return claims


# Legacy HS256 project with no SUPABASE_JWT_SECRET here: Supabase checks the signature
# (GET /auth/v1/user accepts only a valid, unexpired, signed-in token), then the claims are
# read from that same token. Results are cached per token until it expires.
_remote = {}
_remote_lock = threading.Lock()


def _remote_claims(token):
    import hashlib
    k = hashlib.sha256(token.encode()).hexdigest()
    now = time.time()
    hit = _remote.get(k)
    if hit and hit["exp"] > now:
        return hit
    claims = jwt.decode(token, options={"verify_signature": False})
    if claims.get("exp", 0) + 30 < now:
        raise jwt.ExpiredSignatureError()
    try:
        r = requests.get(f"{SUPABASE_URL}/auth/v1/user", timeout=8,
                         headers={"apikey": ANON_KEY, "Authorization": f"Bearer {token}"})
    except requests.RequestException:
        raise ApiError("Sign-in check is unavailable. Try again shortly.", 503)
    if r.status_code != 200 or str((r.json() or {}).get("id")) != str(claims.get("sub")):
        raise ApiError("Sign in to continue.", 401)
    if claims.get("aud") != "authenticated" or claims.get("iss") != f"{SUPABASE_URL}/auth/v1":
        raise ApiError("Sign in to continue.", 401)
    if claims.get("role") != "authenticated" or claims.get("is_anonymous"):
        raise ApiError("Sign in to continue.", 401)
    with _remote_lock:
        if len(_remote) > 5000:
            for x in [x for x, v in _remote.items() if v["exp"] <= now] or list(_remote)[:1000]:
                _remote.pop(x, None)
        _remote[k] = claims
    return claims


# ── Profiles ────────────────────────────────────────────────────────────────
_known = {}          # user id -> last time we touched last_seen_at (per process)
_known_lock = threading.Lock()
PROFILE_COLS = ("id, email, handle, display_name, bio, avatar_url, is_admin, ratings_anonymous, "
                "portfolio_public, mfa_enabled, goals, created_at, deleted_at")


def _suggest_handle(email, conn):
    base = re.sub(r"[^a-z0-9_]", "", (email or "").split("@")[0].lower())
    if not base or not base[0].isalpha():
        base = "investor" + base
    base = base[:15]
    if len(base) < 3:
        base = (base + "investor")[:15]
    for i in range(20):
        h = base if i == 0 and base not in RESERVED else f"{base}{secrets.randbelow(9000) + 1000}"
        if not conn.execute("SELECT 1 FROM profiles WHERE lower(handle) = %s", (h,)).fetchone():
            return h
    return "investor" + secrets.token_hex(5)


def _ensure_profile(claims):
    """The caller's profile, created on first sight. last_seen_at is touched at most every 10 minutes
    per process. Only a profile that is known to exist is cached, so two first requests at once
    (page load + sync) both end up creating or finding it instead of one seeing nothing."""
    uid, email = claims["sub"], claims.get("email")
    now = time.time()
    with _known_lock:
        fresh = now - _known.get(uid, 0) < 600
    with db.pool().connection() as conn:
        p = one(f"SELECT {PROFILE_COLS} FROM profiles WHERE id = %s", (uid,), conn) if fresh else None
        if p is None:
            exists = conn.execute("UPDATE profiles SET last_seen_at = now(), email = COALESCE(%s, email) "
                                  "WHERE id = %s RETURNING 1", (email, uid)).fetchone()
            if not exists:
                meta = claims.get("user_metadata") or {}
                name = str(meta.get("full_name") or meta.get("name") or "").strip()[:60]
                for _ in range(3):
                    try:
                        with conn.transaction():
                            conn.execute(
                                "INSERT INTO profiles (id, email, handle, display_name, avatar_url, last_seen_at) "
                                "VALUES (%s, %s, %s, %s, %s, now()) ON CONFLICT (id) DO NOTHING",
                                (uid, email, _suggest_handle(email, conn), name or None,
                                 meta.get("avatar_url") if str(meta.get("avatar_url", "")).startswith("https://") else None))
                        break
                    except Exception as e:   # handle taken between check and insert: pick another
                        if "profiles_handle_idx" not in str(e):
                            raise
            p = one(f"SELECT {PROFILE_COLS} FROM profiles WHERE id = %s", (uid,), conn)
            if p is not None:
                with _known_lock:
                    _known[uid] = now
    if p is None or p["deleted_at"] is not None:
        raise ApiError("This account was closed.", 403, "account_closed")
    return p


def current_user(required=True):
    """The signed-in user ({"id", "email", "aal", "claims", "profile"}) or None / 401."""
    if "user" in g:
        if g.user is None and required:
            raise ApiError("Sign in to continue.", 401)
        return g.user
    g.user = None
    h = request.headers.get("Authorization", "")
    if live() and h.startswith("Bearer ") and db.enabled():
        claims = verify(h[7:].strip())
        profile = _ensure_profile(claims)
        # The 2FA status refresh is exempt: it asks Supabase for the real factors, so it can't
        # lower security, and it must work right after the last factor is removed.
        if profile["mfa_enabled"] and claims.get("aal") != "aal2" and request.endpoint != "accounts.api_me_security":
            raise ApiError("Enter your two-factor code to continue.", 401, "mfa_required")
        g.user = {"id": str(claims["sub"]), "email": claims.get("email"), "aal": claims.get("aal"),
                  "claims": claims, "profile": profile}
    if g.user is None and required:
        raise ApiError("Sign in to continue.", 401)
    return g.user


def login_required(fn):
    @functools.wraps(fn)
    def wrap(*a, **kw):
        require_db()
        current_user()
        return fn(*a, **kw)
    return wrap


def admin_required(fn):
    @functools.wraps(fn)
    def wrap(*a, **kw):
        require_db()
        if not current_user()["profile"]["is_admin"]:
            raise ApiError("Admins only", 403)
        return fn(*a, **kw)
    return wrap


def require_recent_login():
    # amr holds when each sign-in method was used; iat alone moves on every token refresh
    claims = current_user()["claims"]
    amr = [a.get("timestamp") or 0 for a in (claims.get("amr") or []) if isinstance(a, dict)]
    at = max(amr) if amr else (claims.get("iat") or 0)
    if time.time() - at > RECENT_LOGIN_S:
        raise ApiError("For your security, sign in again before doing this.", 401, "reauth_required")


def supabase_user(token):
    """The live Supabase user for this token (also proves the session wasn't signed out)."""
    r = requests.get(f"{SUPABASE_URL}/auth/v1/user", timeout=8,
                     headers={"apikey": ANON_KEY, "Authorization": f"Bearer {token}"})
    if r.status_code != 200:
        raise ApiError("Sign in again to continue.", 401, "reauth_required")
    return r.json()


def public_profile(p):
    return {"handle": p["handle"], "displayName": p["display_name"] or p["handle"], "bio": p["bio"] or "",
            "avatarUrl": p["avatar_url"], "joined": p["created_at"].isoformat() if p.get("created_at") else None}


# Other feature modules add fields to /api/me (plan, entitlements, ...) through this list.
ME_EXTRAS = []
CONFIG_EXTRAS = []
# Other modules may adjust a synced value before it's saved: fn(user_id, key, value, conn) -> value
# (brokers keeps linked brokerage holdings in keyn_portfolio server-controlled).
STATE_FILTERS = []

LIST_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
LIST_SYM = re.compile(r"^[A-Z0-9.^=-]{1,12}$")


def clean_lists(value):
    """keyn_lists as the browser saves it, cut to a known shape: these names show on public profiles."""
    out, seen = [], set()
    for l in value if isinstance(value, list) else []:
        if not isinstance(l, dict) or len(out) >= 50:
            continue
        lid = str(l.get("id") or "")
        name = re.sub(r"\s+", " ", str(l.get("name") or "")).strip()[:60]
        if not LIST_ID.match(lid) or lid in seen or not name:
            continue
        seen.add(lid)
        items, have = [], set()
        for i in l.get("items") if isinstance(l.get("items"), list) else []:
            sym = str((i or {}).get("ticker") or "").upper().strip() if isinstance(i, dict) else ""
            if LIST_SYM.match(sym) and sym not in have and len(items) < 250:
                have.add(sym)
                items.append({"ticker": sym, "type": "etf" if i.get("type") == "etf" else "stock",
                              "addedAt": str(i.get("addedAt") or "")[:40]})
        out.append({"id": lid, "name": name, "public": l.get("public") is True, "items": items,
                    "createdAt": str(l.get("createdAt") or "")[:40], "updatedAt": str(l.get("updatedAt") or "")[:40]})
    return out


HOME_WORD = re.compile(r"^[a-z0-9-]{1,40}$")


def clean_home(value):
    """keyn_home, the member's home page (home-layout.js), cut to a known shape:
    {"v": 2, "at": ms of the last edit, "page": [nodes] or null for the standard page, "order": [block ids] or
    null, "opts": {block id: {setting: short text}}}. A node is {"id", "t": block type, "h"?: px}, {"row": [nodes]}
    or {"col": [nodes]}, in a row with "w": twelfths (home-tree.js). Version 1, which a browser may still hold:
    "blocks": [{"id", "t", "w": width 1-3}]. Which types exist is the page's business."""
    v = value if isinstance(value, dict) else {}
    word = lambda x: isinstance(x, str) and HOME_WORD.match(x)
    whole = lambda x, lo, hi: isinstance(x, (int, float)) and not isinstance(x, bool) and lo <= x <= hi
    seen, left = set(), [200]          # every node counts, so a value can't be made of endless empty ones

    def node(n, depth):
        left[0] -= 1
        if not isinstance(n, dict) or depth > 8 or left[0] < 0:
            return None
        w = {"w": int(n["w"])} if whole(n.get("w"), 1, 12) else {}
        for way in ("row", "col"):
            if isinstance(n.get(way), list):
                kids = [k for k in (node(k, depth + 1) for k in n[way][:40]) if k]
                return {way: kids, **w} if kids else None
        if not word(n.get("id")) or not word(n.get("t")) or n["id"] in seen or len(seen) >= 40:
            return None
        seen.add(n["id"])
        return {"id": n["id"], "t": n["t"], **({"h": int(n["h"])} if whole(n.get("h"), 40, 4000) else {}), **w}

    old = {}
    if not isinstance(v.get("page"), list) and isinstance(v.get("blocks"), list):
        blocks = []
        for b in v["blocks"][:40]:
            if isinstance(b, dict) and word(b.get("id")) and word(b.get("t")) and b["id"] not in seen:
                seen.add(b["id"])
                blocks.append({"id": b["id"], "t": b["t"], "w": b["w"] if b.get("w") in (1, 2, 3) else 1})
        old = {"blocks": blocks}
    page = [n for n in (node(n, 1) for n in v["page"][:40]) if n] if isinstance(v.get("page"), list) else None
    order = list(dict.fromkeys(x for x in v["order"][:40] if word(x))) if isinstance(v.get("order"), list) else None
    opts = {}
    for k, o in list((v["opts"] if isinstance(v.get("opts"), dict) else {}).items())[:60]:
        if word(k) and isinstance(o, dict):
            opts[k] = {n: s[:60] for n, s in list(o.items())[:8] if word(n) and isinstance(s, str)}
    at = v.get("at")
    at = int(at) if isinstance(at, (int, float)) and 0 <= at < 1e14 else 0
    return {"v": 1, "at": at, **old, "opts": opts} if old else {"v": 2, "at": at, "page": page, "order": order, "opts": opts}


STATE_FILTERS.append(lambda uid, key, value, conn: clean_home(value) if key == "keyn_home" and value is not None else value)
STATE_FILTERS.append(lambda uid, key, value, conn: clean_lists(value) if key == "keyn_lists" and value is not None else value)


def me_payload(user):
    p = user["profile"]
    out = {"id": user["id"], "email": user["email"], **public_profile(p),
           "isAdmin": p["is_admin"], "mfa": p["mfa_enabled"],
           "settings": {"ratingsAnonymous": p["ratings_anonymous"], "portfolioPublic": p["portfolio_public"]},
           "goals": p["goals"] or []}
    for fn in ME_EXTRAS:
        out.update(fn(user) or {})
    return out


# ── Endpoints ───────────────────────────────────────────────────────────────
@bp.route("/api/config")
def api_config():
    cfg = {"accounts": {"live": live() and db.enabled(), "supabaseUrl": SUPABASE_URL or None,
                        "anonKey": ANON_KEY or None, "providers": providers(),
                        "captchaSiteKey": CAPTCHA_SITE_KEY or None}}
    for fn in CONFIG_EXTRAS:
        cfg.update(fn() or {})
    resp = ok(cfg)
    resp.headers["Cache-Control"] = "public, max-age=300"
    return resp


@bp.route("/api/me")
@login_required
def api_me():
    return ok(me_payload(current_user()))


@bp.route("/api/me", methods=["PATCH"])
@login_required
def api_me_update():
    user, d = current_user(), body()
    sets, vals = [], []
    if "handle" in d:
        h = text(d["handle"], 20, "Username").lower().lstrip("@")
        if not HANDLE_RE.match(h):
            raise ApiError("Usernames are 3-20 letters, numbers or _ and start with a letter.")
        if h in RESERVED:
            raise ApiError("That username isn't available.", 409)
        if h != user["profile"]["handle"].lower():
            rate_limit(f"handle:{user['id']}", 3, 86400)
            if one("SELECT 1 FROM profiles WHERE lower(handle) = %s AND id <> %s", (h, user["id"])):
                raise ApiError("That username is taken.", 409)
            sets.append("handle = %s"); vals.append(h)
    if "displayName" in d:
        sets.append("display_name = %s"); vals.append(text(d["displayName"], 60, "Name") or None)
    if "bio" in d:
        sets.append("bio = %s"); vals.append(text(d["bio"], 280, "Bio", multiline=True) or None)
    if "goals" in d and isinstance(d["goals"], list):
        sets.append("goals = %s"); vals.append([text(x, 30, "Goal") for x in d["goals"][:10] if isinstance(x, str)])
    for key, col in (("ratingsAnonymous", "ratings_anonymous"), ("portfolioPublic", "portfolio_public")):
        if key in (d.get("settings") or {}):
            sets.append(f"{col} = %s"); vals.append(bool(d["settings"][key]))
    if sets:
        try:
            execute(f"UPDATE profiles SET {', '.join(sets)}, updated_at = now() WHERE id = %s", (*vals, user["id"]))
        except Exception as e:
            if "profiles_handle_idx" in str(e):
                raise ApiError("That username is taken.", 409)
            raise
        user["profile"] = one(f"SELECT {PROFILE_COLS} FROM profiles WHERE id = %s", (user["id"],))
    return ok(me_payload(user))


@bp.route("/api/me/security/refresh", methods=["POST"])
@login_required
def api_me_security():
    """Re-read 2FA status from Supabase after the user adds or removes a factor."""
    token = request.headers["Authorization"][7:].strip()
    u = supabase_user(token)
    mfa = any(f.get("status") == "verified" for f in (u.get("factors") or []))
    execute("UPDATE profiles SET mfa_enabled = %s, updated_at = now() WHERE id = %s", (mfa, current_user()["id"]))
    return ok({"mfa": mfa})


@bp.route("/api/me/state")
@login_required
def api_state_get():
    st = rows("SELECT key, value, updated_at FROM user_state WHERE user_id = %s", (current_user()["id"],))
    return ok({"state": {r["key"]: {"value": r["value"], "updatedAt": r["updated_at"].isoformat()} for r in st}})


@bp.route("/api/me/state", methods=["PUT"])
@login_required
def api_state_put():
    """Body: {"key": {"value": <json>}, ...} for the synced keys only."""
    import json
    from psycopg.types.json import Jsonb
    d, uid = body(), current_user()["id"]
    bad = [k for k in d if k not in SYNC_KEYS]
    if bad:
        raise ApiError(f"Unknown key: {bad[0]}")
    with db.pool().connection() as conn:
        for k, v in d.items():
            val = v.get("value") if isinstance(v, dict) else None
            for fn in STATE_FILTERS:
                val = fn(uid, k, val, conn)
            if len(json.dumps(val)) > MAX_STATE_BYTES:
                raise ApiError(f"{k} is too large to save")
            if val is None:
                conn.execute("DELETE FROM user_state WHERE user_id = %s AND key = %s", (uid, k))
            else:
                conn.execute("""INSERT INTO user_state (user_id, key, value) VALUES (%s, %s, %s)
                                ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
                             (uid, k, Jsonb(val)))
    return ok()


@bp.route("/api/handles/<h>")
def api_handle_free(h):
    require_db()
    h = h.lower().lstrip("@")
    if not HANDLE_RE.match(h) or h in RESERVED:
        return ok({"available": False, "reason": "invalid"})
    taken = one("SELECT 1 FROM profiles WHERE lower(handle) = %s", (h,))
    return ok({"available": not taken})


@bp.route("/api/me", methods=["DELETE"])
@login_required
def api_me_delete():
    """Close the account. Ratings are permanent, so they stay public as "Former member";
    everything else personal is removed, and the Supabase login is deleted."""
    user = current_user()
    require_recent_login()
    if (body().get("confirm") or "") != "DELETE":
        raise ApiError('Type DELETE to confirm.')
    uid = user["id"]
    with db.pool().connection() as conn:
        with conn.transaction():
            conn.execute("DELETE FROM user_state WHERE user_id = %s", (uid,))
            conn.execute("""UPDATE profiles SET deleted_at = now(), email = NULL, bio = NULL, display_name = NULL,
                            avatar_url = NULL, goals = NULL, handle = %s, portfolio_public = false
                            WHERE id = %s""", ("former_" + secrets.token_hex(6), uid))
            for fn in ACCOUNT_CLOSERS:
                fn(uid, conn)
    if SERVICE_KEY:
        try:
            requests.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{uid}", timeout=10,
                            headers={"apikey": SERVICE_KEY} if SERVICE_KEY.startswith("sb_")
                            else {"apikey": SERVICE_KEY, "Authorization": f"Bearer {SERVICE_KEY}"})
        except requests.RequestException:
            pass   # profile is closed either way; the login can be removed by hand
    with _known_lock:
        _known.pop(uid, None)
    return ok()


# Other modules clean up their own rows when an account closes: fn(user_id, conn).
ACCOUNT_CLOSERS = []
