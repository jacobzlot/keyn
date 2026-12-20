"""
Brokerage linking through SnapTrade: a user connects Robinhood, Schwab, Fidelity, Webull, IBKR,
E*TRADE, Vanguard ... once, and their real holdings show in every portfolio view without being
typed in. Read-only: connections are requested with connectionType "read" and KEYN never trades.

Flow
  1. POST /api/brokers/connect registers the user at SnapTrade (first time only) and returns a
     Connection Portal URL. The browser goes there, the user signs in to their broker, and the
     portal sends them back to /portfolio.html?linked=1 (or /settings.html?linked=1).
  2. A sync reads every linked account's positions and cash from SnapTrade, stores them in the
     broker_* tables and writes them into the user's synced portfolio (user_state
     'keyn_portfolio') as entries marked "source": "broker". Manual positions are never touched;
     linked entries are replaced on every sync. The browser shows them read-only.
     Syncs run on demand, when the portfolio page opens with data older than STALE_H hours, and
     nightly (python -m jobs.run brokers).
  3. Cash in linked accounts is reported as linkedCash by /api/brokers. It is never written into
     the manual cash balance (keyn_cash); the portfolio page adds the two for display.

Env (all three required, otherwise the feature is off: 503 brokers_off, entry points hidden)
  SNAPTRADE_CLIENT_ID      SnapTrade dashboard, API keys
  SNAPTRADE_CONSUMER_KEY   same place. Server only: it signs every request
  BROKER_SECRET_KEY        Fernet key that encrypts each user's SnapTrade userSecret at rest. Generate:
                             python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
                           To rotate: set "NEW,OLD" (comma separated; the first encrypts, all decrypt).
Optional
  SITE_URL                 e.g. https://keyn.app, where the portal sends users back (default: the
                           host of the request)
  SNAPTRADE_BASE_URL       default https://api.snaptrade.com
  BROKER_STALE_HOURS       default 6
"""
import base64
import functools
import hashlib
import hmac
import json
import logging
import math
import os
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, wait
from urllib.parse import quote, urlencode, urlsplit

import requests
from flask import Blueprint, request

import db
from features import accounts
from features.accounts import current_user, login_required
from features.common import ApiError, body, ok, one, rate_limit, rows
from features.plans import require_feature

log = logging.getLogger("keyn.brokers")
bp = Blueprint("brokers", __name__)

CLIENT_ID = os.environ.get("SNAPTRADE_CLIENT_ID", "").strip()
CONSUMER_KEY = os.environ.get("SNAPTRADE_CONSUMER_KEY", "").strip()
BASE_URL = os.environ.get("SNAPTRADE_BASE_URL", "https://api.snaptrade.com").rstrip("/")
SITE_URL = os.environ.get("SITE_URL", "").rstrip("/")
STALE_H = float(os.environ.get("BROKER_STALE_HOURS", "6"))

TIMEOUT = 8             # seconds per SnapTrade request
SYNC_BUDGET = 20        # seconds for all the reads of one sync (gunicorn kills a request at 30)
SYNC_LEASE_S = 120      # a sync older than this is treated as dead
# Instrument kinds that become portfolio positions. Options, futures, CFDs, bonds and cash lines
# are skipped: KEYN's portfolio views price everything per share from /api/chart.
HOLDING_KINDS = {"stock", "etf", "adr", "cef", "preferred_stock", "mutualfund", "crypto"}
SLUG_RE = re.compile(r"^[A-Z0-9][A-Z0-9_-]{1,39}$")
TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,19}$")
SUFFIX_RE = re.compile(r"^\.[A-Z]{1,3}$")          # exchange suffix such as .TO or .L
MARKET_FIELDS = ("prices", "times", "currentPrice", "change", "changePct", "prevClose")

_http = requests.Session()
_http.mount("https://", requests.adapters.HTTPAdapter(pool_connections=4, pool_maxsize=16))
_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="snaptrade")


# ── Secrets at rest ─────────────────────────────────────────────────────────
def _make_fernet():
    keys = [k.strip() for k in os.environ.get("BROKER_SECRET_KEY", "").split(",") if k.strip()]
    if not keys:
        return None
    try:
        from cryptography.fernet import Fernet, MultiFernet
        return MultiFernet([Fernet(k.encode()) for k in keys])
    except Exception:
        log.error("BROKER_SECRET_KEY is not a valid Fernet key; brokerage linking is off")
        return None


_FERNET = _make_fernet()


def encrypt(secret):
    return _FERNET.encrypt(secret.encode()).decode()


def decrypt(token):
    try:
        return _FERNET.decrypt(token.encode()).decode()
    except Exception:
        log.error("a stored SnapTrade secret could not be decrypted (BROKER_SECRET_KEY changed?)")
        raise ApiError("Brokerage linking isn't available right now.", 503, "brokers_off")


def live():
    return bool(CLIENT_ID and CONSUMER_KEY and _FERNET)


# ── SnapTrade API ───────────────────────────────────────────────────────────
class SnapError(Exception):
    def __init__(self, status, message, code=None):
        super().__init__(f"SnapTrade {status}: {message}")
        self.status, self.message, self.code = status, message, code


def sign(consumer_key, path, query, content=None):
    """SnapTrade request signature: HMAC-SHA256 (key: consumer key) of the canonical JSON
    {"content": body or null, "path": path without query, "query": raw query string},
    keys sorted at every level and no whitespace, Base64-encoded. Sent as the Signature header."""
    payload = {"content": None if content is None or content == {} else content, "path": path, "query": query}
    msg = json.dumps(payload, separators=(",", ":"), sort_keys=True)
    return base64.b64encode(hmac.new(consumer_key.encode(), msg.encode(), hashlib.sha256).digest()).decode()


def _send(method, url, headers, data, timeout):
    """The HTTP call itself (tests replace this)."""
    return _http.request(method, url, headers=headers, data=data, timeout=timeout)


def call(method, path, params=None, content=None, tries=2):
    """One signed SnapTrade request. params go in the query after clientId and timestamp.
    Returns the decoded JSON (None for an empty body); raises SnapError."""
    for attempt in range(tries):
        query = urlencode({"clientId": CLIENT_ID, "timestamp": str(int(time.time())), **(params or {})})
        headers = {"Accept": "application/json",
                   "Signature": sign(CONSUMER_KEY, urlsplit(BASE_URL).path + path, query, content)}
        data = None
        if content is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(content, separators=(",", ":"))
        try:
            r = _send(method, f"{BASE_URL}{path}?{query}", headers, data, TIMEOUT)
        except requests.RequestException as e:
            if attempt + 1 < tries and method == "GET":
                time.sleep(1)
                continue
            raise SnapError(0, f"network error: {type(e).__name__}")
        if r.status_code in (429, 500, 502, 503, 504) and attempt + 1 < tries and method == "GET":
            try:
                wait_s = min(float(r.headers.get("Retry-After") or 1), 3)
            except ValueError:
                wait_s = 1
            time.sleep(wait_s)
            continue
        try:
            out = r.json() if r.content else None
        except ValueError:
            out = None
        if 200 <= r.status_code < 300:
            return out
        d = out if isinstance(out, dict) else {}
        raise SnapError(r.status_code, str(d.get("detail") or d.get("message") or r.reason or "error")[:300],
                        d.get("code"))
    raise SnapError(0, "no response")


def _user(cred):
    return {"userId": cred[0], "userSecret": cred[1]}


def _seg(v):
    return quote(str(v), safe="")


def register_user(snap_user_id):
    return call("POST", "/snapTrade/registerUser", content={"userId": snap_user_id})


def delete_user(snap_user_id):
    return call("DELETE", "/snapTrade/deleteUser", {"userId": snap_user_id})


def login_link(cred, redirect, broker=None, reconnect=None):
    content = {"immediateRedirect": True, "customRedirect": redirect, "connectionType": "read",
               "connectionPortalVersion": "v4"}
    if broker:
        content["broker"] = broker
    if reconnect:
        content["reconnect"] = reconnect
    return call("POST", "/snapTrade/login", _user(cred), content)


def _shape(v, kind):
    if not isinstance(v, kind):
        raise SnapError(0, "unexpected response")
    return v


def list_connections(cred):
    return [c for c in _shape(call("GET", "/authorizations", _user(cred)) or [], list) if isinstance(c, dict)]


def connection_accounts(cred, connection_id):
    r = _shape(call("GET", f"/connections/{_seg(connection_id)}/accounts", _user(cred)) or {}, dict)
    return [a for a in _shape(r.get("results") or [], list) if isinstance(a, dict)]


def account_positions(cred, account_id):
    return _shape(call("GET", f"/accounts/{_seg(account_id)}/positions/all", _user(cred)) or {}, dict)


def account_balances(cred, account_id):
    return _shape(call("GET", f"/accounts/{_seg(account_id)}/balances/v2", _user(cred)) or {}, dict)


def delete_connection(cred, connection_id):
    return call("DELETE", f"/connection/{_seg(connection_id)}", _user(cred))


def _friendly(e):
    """What to tell the user about a failed SnapTrade call."""
    if e.status in (401, 403):
        log.error("SnapTrade refused our credentials: %s", e)
        return "Brokerage linking isn't available right now."
    if e.status == 402:
        return "Your broker connection needs to be reconnected."
    if e.status == 429:
        return "Your broker is busy. Try again in a minute."
    return "We couldn't reach your broker. Try again in a few minutes."


# ── Holdings → KEYN positions ───────────────────────────────────────────────
def _d(v):
    return v if isinstance(v, dict) else {}


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def keyn_ticker(inst):
    """KEYN uses Yahoo-style tickers: class shares with a dash (BRK.B → BRK-B), exchange suffix
    kept (VAB.TO), crypto against its currency (BTC → BTC-USD)."""
    sym = str(inst.get("symbol") or "").strip().upper()
    raw = str(inst.get("raw_symbol") or sym).strip().upper()
    if not sym:
        return None
    if inst.get("kind") == "crypto":
        base = re.split(r"[-/ ]", raw)[0]
        t = f"{base}-{str(inst.get('currency') or 'USD').upper()}"
    else:
        tail = sym[len(raw):] if sym != raw and sym.startswith(raw) else ""
        t = re.sub(r"[./ ]", "-", raw) + (tail if SUFFIX_RE.match(tail) else "")
    return t if TICKER_RE.match(t) else None


def parse_positions(results):
    """SnapTrade positions → {ticker: {...}}: long holdings of the kinds KEYN can price, lots of
    the same ticker merged (cost weighted by units). Cash-equivalents are left to the cash balance."""
    out = {}
    for p in results if isinstance(results, list) else []:
        inst = p.get("instrument") if isinstance(p, dict) else None
        if not isinstance(inst, dict) or inst.get("kind") not in HOLDING_KINDS or p.get("cash_equivalent"):
            continue
        units = _num(p.get("units"))
        t = keyn_ticker(inst)
        if not t or not units or units <= 0:
            continue
        cost, price = _num(p.get("cost_basis")), _num(p.get("price"))
        e = out.get(t)
        if e is None:
            out[t] = {"ticker": t, "symbol": str(inst.get("symbol") or "")[:40],
                      "name": str(inst.get("description") or "").strip()[:120] or None,
                      "kind": inst.get("kind"), "units": units, "avg_cost": cost if cost and cost > 0 else None,
                      "price": price if price and price > 0 else None,
                      "currency": (p.get("currency") or inst.get("currency") or None)}
            continue
        if e["avg_cost"] is not None and cost and cost > 0:
            e["avg_cost"] = (e["avg_cost"] * e["units"] + cost * units) / (e["units"] + units)
        else:
            e["avg_cost"] = None
        e["units"] += units
        e["price"] = e["price"] or (price if price and price > 0 else None)
    return out


def _ts(v):
    """An ISO 8601 timestamp from SnapTrade as a datetime (None if missing or unreadable)."""
    import datetime
    if not isinstance(v, str):
        return None
    try:
        d = datetime.datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)


def _cash(bal):
    """Cash in the account's own currency, all cash lines in that currency added up."""
    lines = [c for c in bal.get("cash") or [] if isinstance(c, dict)] if isinstance(bal.get("cash"), list) else []
    cur = _d(bal.get("net_value")).get("currency") or (lines[0].get("currency") if lines else None)
    vals = [_num(c.get("amount")) for c in lines if c.get("currency") == cur]
    vals = [v for v in vals if v is not None]
    return (sum(vals) if vals else None), cur


def linked_entries(uid, conn):
    """The user's linked holdings as keyn_portfolio entries (portfolio.html / home.js shape)."""
    out = []
    for r in rows("""SELECT p.ticker, p.name, p.units, p.avg_cost, p.price, p.currency,
                            a.id AS account_id, a.name AS account_name, a.number_masked, c.broker_name
                     FROM broker_positions p
                     JOIN broker_accounts a ON a.id = p.account_id
                     JOIN broker_connections c ON c.id = a.connection_id
                     WHERE p.user_id = %s
                     ORDER BY c.broker_name, a.name, a.id, p.units * COALESCE(p.price, p.avg_cost, 0) DESC, p.ticker""",
                  (uid,), conn):
        price = float(r["price"]) if r["price"] is not None else None
        cost = float(r["avg_cost"]) if r["avg_cost"] is not None else None
        cur = price or cost or 0.0
        label = " ".join(x for x in (r["account_name"], r["number_masked"]) if x) or None
        e = {"ticker": r["ticker"], "shares": round(float(r["units"]), 8), "avgPrice": cost or cur,
             "purchaseDate": None, "currentPrice": cur, "change": None, "changePct": None,
             "name": r["name"] or r["ticker"], "prices": [], "times": [],
             "source": "broker", "broker": r["broker_name"], "accountId": r["account_id"], "account": label,
             "currency": r["currency"] or "USD"}
        if cost is None:
            e["costUnknown"] = True
        out.append(e)
    return out


def _key(p):
    return f"{p.get('accountId')}|{p.get('ticker')}"


def compose(prev, linked):
    """The portfolio with `linked` as its brokerage holdings. Manual entries stay exactly as they
    are, in order. Linked entries replace the old ones in place (keeping the market data the
    browser already fetched for them); linked entries no longer held are dropped; new ones are
    appended."""
    want = {_key(e): e for e in linked}
    out, seen = [], set()
    for p in prev if isinstance(prev, list) else []:
        if not (isinstance(p, dict) and p.get("source") == "broker"):
            out.append(p)
            continue
        k = _key(p)
        if k not in want or k in seen:
            continue
        e = dict(want[k])
        for f in MARKET_FIELDS:
            v = p.get(f)
            if f in ("prices", "times"):
                if isinstance(v, list):
                    e[f] = v
            elif isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v):
                e[f] = v
        out.append(e)
        seen.add(k)
    out.extend(e for e in linked if _key(e) not in seen)
    return out


def write_portfolio(uid, conn):
    """Rewrite the linked entries of the user's synced portfolio. True if it changed."""
    from psycopg.types.json import Jsonb
    cur = conn.execute("SELECT value FROM user_state WHERE user_id = %s AND key = 'keyn_portfolio' FOR UPDATE",
                       (uid,)).fetchone()
    prev = cur[0] if cur else None
    new = compose(prev, linked_entries(uid, conn))
    if new == prev or (prev is None and not new):
        return False
    conn.execute("""INSERT INTO user_state (user_id, key, value) VALUES (%s, 'keyn_portfolio', %s)
                    ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
                 (uid, Jsonb(new)))
    return True


def _filter_state(uid, key, value, conn):
    """accounts.STATE_FILTERS hook: a browser saving its portfolio can't add, edit or keep
    linked holdings. The server's copy wins, with the browser's fresher market data kept."""
    if key != "keyn_portfolio":
        return value
    if not conn.execute("SELECT 1 FROM broker_users WHERE user_id = %s", (uid,)).fetchone():
        if isinstance(value, list) and any(isinstance(p, dict) and p.get("source") == "broker" for p in value):
            return [p for p in value if not (isinstance(p, dict) and p.get("source") == "broker")]
        return value
    linked = linked_entries(uid, conn)
    if value is None and not linked:
        return None
    return compose(value if isinstance(value, list) else [], linked)


# ── Sync ────────────────────────────────────────────────────────────────────
def _cred(uid):
    bu = one("SELECT snap_user_id, secret_enc FROM broker_users WHERE user_id = %s", (uid,))
    return (bu["snap_user_id"], decrypt(bu["secret_enc"])) if bu else None


def ensure_snap_user(uid):
    """(userId, userSecret) at SnapTrade for this KEYN user, registering them the first time.
    The SnapTrade userId is random so KEYN ids never leave the server."""
    cred = _cred(uid)
    if cred:
        return cred
    snap_id = "keyn-" + uuid.uuid4().hex
    try:
        r = register_user(snap_id) or {}
    except SnapError as e:
        raise ApiError(_friendly(e), 502, "broker_error")
    if not r.get("userSecret"):
        raise ApiError("Brokerage linking isn't available right now.", 502, "broker_error")
    added = one("""INSERT INTO broker_users (user_id, snap_user_id, secret_enc) VALUES (%s, %s, %s)
                   ON CONFLICT (user_id) DO NOTHING RETURNING 1""", (uid, snap_id, encrypt(r["userSecret"])))
    if not added:   # another request registered this user at the same moment: keep theirs
        try:
            delete_user(snap_id)
        except SnapError as e:
            log.warning("could not delete duplicate SnapTrade user %s: %s", snap_id, e)
        return _cred(uid)
    return (snap_id, r["userSecret"])


def _read_broker(cred):
    """Everything a sync needs from SnapTrade. Connections must load; a connection or account
    that fails keeps its last stored data."""
    deadline = time.monotonic() + SYNC_BUDGET
    conns = list_connections(cred)
    ids = [c.get("id") for c in conns if c.get("id")]

    def gather(futs):
        wait(list(futs.values()), timeout=max(0.1, deadline - time.monotonic()))
        out = {}
        for k, f in futs.items():
            if not f.done():
                out[k] = SnapError(0, "timed out")
            else:
                try:
                    out[k] = f.result()
                except Exception as e:
                    out[k] = e if isinstance(e, SnapError) else SnapError(0, type(e).__name__)
        return out

    accts_by_conn = gather({cid: _pool.submit(connection_accounts, cred, cid) for cid in ids})
    accounts_ = {}
    for cid, res in accts_by_conn.items():
        if isinstance(res, Exception):
            continue
        for a in res:
            if a.get("id") and a.get("kind", "investment") == "investment" and a.get("status") not in ("closed", "archived"):
                accounts_[a["id"]] = {**a, "connection_id": a.get("connection_id") or cid}
    jobs = {}
    for aid in accounts_:
        jobs[(aid, "pos")] = _pool.submit(account_positions, cred, aid)
        jobs[(aid, "bal")] = _pool.submit(account_balances, cred, aid)
    got = gather(jobs)
    failed_conns = {cid for cid, res in accts_by_conn.items() if isinstance(res, Exception)}
    return {"connections": conns, "accounts": accounts_, "failed_connections": failed_conns,
            "positions": {aid: got[(aid, "pos")] for aid in accounts_},
            "balances": {aid: got[(aid, "bal")] for aid in accounts_},
            "errors": [r for r in list(accts_by_conn.values()) + list(got.values()) if isinstance(r, Exception)]}


def _store(uid, data, conn):
    """Save a sync's results. Returns the problem to show the user, if any."""
    conns = [c for c in data["connections"] if c.get("id")]
    keep_conns = [c["id"] for c in conns]
    for c in conns:
        b = _d(c.get("brokerage"))
        conn.execute("""INSERT INTO broker_connections (id, user_id, broker_slug, broker_name, logo_url, disabled)
                        VALUES (%s, %s, %s, %s, %s, %s)
                        ON CONFLICT (id) DO UPDATE SET broker_slug = EXCLUDED.broker_slug,
                          broker_name = EXCLUDED.broker_name, logo_url = EXCLUDED.logo_url,
                          disabled = EXCLUDED.disabled, updated_at = now()
                        WHERE broker_connections.user_id = EXCLUDED.user_id""",
                     (c["id"], uid, b.get("slug"),
                      str(b.get("display_name") or b.get("name") or c.get("name") or "Brokerage")[:80],
                      b.get("aws_s3_square_logo_url") or b.get("aws_s3_logo_url"), bool(c.get("disabled"))))
    conn.execute("DELETE FROM broker_connections WHERE user_id = %s AND NOT (id = ANY(%s::text[]))", (uid, keep_conns))

    # Accounts of connections that listed fine are replaced; the others keep what they had.
    listed = [cid for cid in keep_conns if cid not in data["failed_connections"]]
    keep_accts = list(data["accounts"])
    conn.execute("DELETE FROM broker_accounts WHERE user_id = %s AND connection_id = ANY(%s::text[]) "
                 "AND NOT (id = ANY(%s::text[]))",
                 (uid, listed, keep_accts))
    problems = []
    for aid, a in data["accounts"].items():
        if a["connection_id"] not in keep_conns:
            continue
        nv = _d(a.get("net_value"))
        conn.execute("""INSERT INTO broker_accounts (id, user_id, connection_id, name, number_masked, currency, total_value)
                        VALUES (%s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (id) DO UPDATE SET connection_id = EXCLUDED.connection_id, name = EXCLUDED.name,
                          number_masked = EXCLUDED.number_masked, currency = EXCLUDED.currency,
                          total_value = COALESCE(EXCLUDED.total_value, broker_accounts.total_value)
                        WHERE broker_accounts.user_id = EXCLUDED.user_id""",
                     (aid, uid, a["connection_id"], str(a.get("display_name") or "Account")[:80] or None,
                      str(a.get("masked_account_number") or "")[:20] or None, nv.get("currency"), _num(nv.get("amount"))))
        pos = data["positions"][aid]
        if isinstance(pos, Exception):
            msg = _friendly(pos)
            problems.append(msg)
            conn.execute("UPDATE broker_accounts SET sync_error = %s WHERE id = %s AND user_id = %s", (msg, aid, uid))
        else:
            held = parse_positions(pos.get("results"))
            conn.execute("DELETE FROM broker_positions WHERE account_id = %s AND user_id = %s", (aid, uid))
            for p in held.values():
                conn.execute("""INSERT INTO broker_positions (account_id, user_id, ticker, symbol, name, kind, units,
                                                              avg_cost, price, currency)
                                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                             (aid, uid, p["ticker"], p["symbol"], p["name"], p["kind"], p["units"],
                              p["avg_cost"], p["price"], p["currency"]))
            as_of = _ts(_d(pos.get("data_freshness")).get("as_of"))
            conn.execute("""UPDATE broker_accounts SET positions_as_of = COALESCE(%s, now()),
                              synced_at = now(), sync_error = NULL WHERE id = %s AND user_id = %s""",
                         (as_of, aid, uid))
        bal = data["balances"][aid]
        if not isinstance(bal, Exception):
            cash, _ = _cash(bal)
            nv2 = _num(_d(bal.get("net_value")).get("amount"))
            conn.execute("""UPDATE broker_accounts SET cash = %s, total_value = COALESCE(%s, total_value)
                            WHERE id = %s AND user_id = %s""", (cash, nv2, aid, uid))
    if data["failed_connections"]:
        problems.append("Some accounts couldn't be updated. Showing the last data we have.")
    if any(c.get("disabled") for c in conns):
        problems.append("A broker connection needs to be reconnected.")
    return problems[0] if problems else None


def sync_user(uid):
    """Read the user's linked accounts from SnapTrade now. Returns {"changed": bool} or
    {"busy": True} when a sync for this user is already running."""
    cred = _cred(uid)
    if cred is None:
        return {"changed": False}
    got = one("""UPDATE broker_users SET sync_started_at = now() WHERE user_id = %s
                 AND (sync_started_at IS NULL OR sync_started_at < now() - make_interval(secs => %s))
                 RETURNING 1""", (uid, SYNC_LEASE_S))
    if not got:
        return {"busy": True, "changed": False}
    try:
        try:
            data = _read_broker(cred)
        except SnapError as e:
            log.warning("sync %s failed: %s", uid, e)
            msg = _friendly(e)
            with db.pool().connection() as conn:
                conn.execute("UPDATE broker_users SET sync_error = %s WHERE user_id = %s", (msg, uid))
            raise ApiError(msg, 502, "broker_error")
        for e in data["errors"]:
            log.info("sync %s: partial failure: %s", uid, e)
        with db.pool().connection() as conn:
            with conn.transaction():
                problem = _store(uid, data, conn)
                changed = write_portfolio(uid, conn)
                conn.execute("UPDATE broker_users SET synced_at = now(), sync_error = %s WHERE user_id = %s",
                             (problem, uid))
        return {"changed": changed}
    finally:
        with db.pool().connection() as conn:
            conn.execute("UPDATE broker_users SET sync_started_at = NULL WHERE user_id = %s", (uid,))


def remove_connection(uid, connection_id):
    """Disconnect one connection at SnapTrade and drop its holdings from the portfolio."""
    cred = _cred(uid)
    if cred:
        try:
            delete_connection(cred, connection_id)
        except SnapError as e:
            if e.status != 404:   # already gone at SnapTrade is fine
                raise ApiError("We couldn't disconnect that broker. Try again in a minute.", 502, "broker_error")
    with db.pool().connection() as conn:
        with conn.transaction():
            conn.execute("DELETE FROM broker_connections WHERE id = %s AND user_id = %s", (connection_id, uid))
            write_portfolio(uid, conn)


def _close_account(uid, conn):
    """accounts.ACCOUNT_CLOSERS hook: delete the SnapTrade user (and with it every connection)."""
    r = conn.execute("SELECT snap_user_id FROM broker_users WHERE user_id = %s", (uid,)).fetchone()
    if r:
        if live():
            try:
                delete_user(r[0])
            except SnapError as e:
                log.error("closed account %s: could not delete SnapTrade user %s (delete it in the SnapTrade "
                          "dashboard): %s", uid, r[0], e)
        else:
            log.error("closed account %s: SnapTrade keys unset, delete SnapTrade user %s by hand", uid, r[0])
    for t in ("broker_positions", "broker_accounts", "broker_connections", "broker_users"):
        conn.execute(f"DELETE FROM {t} WHERE user_id = %s", (uid,))


# ── Status for the browser ──────────────────────────────────────────────────
def _iso(v):
    return v.isoformat() if v else None


def status_payload(uid):
    bu = one("""SELECT synced_at, sync_error, sync_started_at > now() - make_interval(secs => %s) AS syncing,
                       synced_at IS NULL OR synced_at < now() - make_interval(secs => %s) AS stale
                FROM broker_users WHERE user_id = %s""", (SYNC_LEASE_S, int(STALE_H * 3600), uid))
    conns = rows("""SELECT id, broker_slug, broker_name, disabled, created_at,
                           created_at > now() - interval '15 minutes' AS new FROM broker_connections
                    WHERE user_id = %s ORDER BY created_at, broker_name""", (uid,))
    accts = rows("""SELECT a.id, a.connection_id, a.name, a.number_masked, a.currency, a.total_value, a.cash,
                           a.positions_as_of, a.synced_at, a.sync_error,
                           (SELECT count(*) FROM broker_positions p WHERE p.account_id = a.id) AS positions
                    FROM broker_accounts a WHERE a.user_id = %s ORDER BY a.name, a.id""", (uid,))
    by_conn = {}
    for a in accts:
        by_conn.setdefault(a["connection_id"], []).append({
            "id": a["id"], "name": a["name"] or "Account", "number": a["number_masked"],
            "currency": a["currency"] or "USD",
            "value": float(a["total_value"]) if a["total_value"] is not None else None,
            "cash": float(a["cash"]) if a["cash"] is not None else None,
            "positions": a["positions"], "asOf": _iso(a["positions_as_of"]), "syncedAt": _iso(a["synced_at"]),
            "error": a["sync_error"]})
    out = [{"id": c["id"], "broker": c["broker_name"], "slug": c["broker_slug"], "disabled": c["disabled"],
            "linkedAt": _iso(c["created_at"]), "accounts": by_conn.get(c["id"], [])} for c in conns]
    linked_cash = sum(a["cash"] for c in out for a in c["accounts"] if a["cash"] is not None)
    return {"live": True, "connections": out,
            "syncedAt": _iso(bu["synced_at"]) if bu else None,
            "syncError": bu["sync_error"] if bu else None,
            "syncing": bool(bu and bu["syncing"]),
            "stale": bool(bu and conns and bu["stale"]),
            # a just-linked connection with no accounts yet: SnapTrade is still reading it
            "pending": any(c["new"] and not c["disabled"] and not by_conn.get(c["id"]) for c in conns),
            "linkedCash": round(linked_cash, 2)}


# ── Endpoints ───────────────────────────────────────────────────────────────
def brokers_on(fn):
    @functools.wraps(fn)
    def wrap(*a, **kw):
        if not live():
            raise ApiError("Brokerage linking isn't available yet.", 503, "brokers_off")
        return fn(*a, **kw)
    return wrap


def _site():
    if SITE_URL:
        return SITE_URL
    proto = (request.headers.get("X-Forwarded-Proto") or request.scheme).split(",")[0].strip().lower()
    return f"{'http' if proto == 'http' else 'https'}://{request.host}"


@bp.route("/api/brokers")
@brokers_on
@login_required
def api_brokers():
    return ok(status_payload(current_user()["id"]))


@bp.route("/api/brokers/connect", methods=["POST"])
@brokers_on
@login_required
@require_feature("broker_link")
def api_connect():
    """Body: {"broker": "ROBINHOOD"?, "reconnect": connection id?, "returnTo": "portfolio" | "settings"}
    → {"url": Connection Portal link, valid for 5 minutes}."""
    uid, d = current_user()["id"], body()
    broker = str(d.get("broker") or "").strip().upper() or None
    if broker and not SLUG_RE.match(broker):
        raise ApiError("Unknown brokerage")
    reconnect = d.get("reconnect") or None
    if reconnect and not one("SELECT 1 FROM broker_connections WHERE id = %s AND user_id = %s", (str(reconnect), uid)):
        raise ApiError("Connection not found", 404)
    page = "settings" if d.get("returnTo") == "settings" else "portfolio"
    rate_limit(f"brokers:connect:{uid}", 10, 3600)
    cred = ensure_snap_user(uid)
    try:
        r = login_link(cred, f"{_site()}/{page}.html?linked=1", broker, reconnect) or {}
    except SnapError as e:
        log.warning("login link for %s failed: %s", uid, e)
        raise ApiError(_friendly(e) if e.status != 400 else "That brokerage can't be linked right now.", 502,
                       "broker_error")
    url = r.get("redirectURI") if isinstance(r, dict) else None
    if not isinstance(url, str) or not url.startswith("https://"):
        raise ApiError("Brokerage linking isn't available right now.", 502, "broker_error")
    return ok({"url": url})


@bp.route("/api/brokers/refresh", methods=["POST"])
@brokers_on
@login_required
@require_feature("broker_link")
def api_refresh():
    """Body: {"ifStale": true} to sync only when the last sync is older than STALE_H hours.
    → the /api/brokers payload plus "changed" (the portfolio was rewritten: pull it)."""
    uid, d = current_user()["id"], body()
    if d.get("ifStale"):
        st = status_payload(uid)
        if not st["connections"] or not st["stale"] or st["syncing"]:
            return ok({**st, "changed": False})
        rate_limit(f"brokers:auto:{uid}", 6, 3600)
    else:
        rate_limit(f"brokers:refresh:{uid}", 20, 3600)
    res = sync_user(uid)
    return ok({**status_payload(uid), "changed": res.get("changed", False), "busy": res.get("busy", False)})


@bp.route("/api/brokers/connections/<cid>", methods=["DELETE"])
@brokers_on
@login_required
def api_disconnect(cid):
    """Not plan-gated, so anyone can always remove a connection."""
    uid = current_user()["id"]
    if not one("SELECT 1 FROM broker_connections WHERE id = %s AND user_id = %s", (cid, uid)):
        raise ApiError("Connection not found", 404)
    rate_limit(f"brokers:disconnect:{uid}", 20, 3600)
    remove_connection(uid, cid)
    return ok({**status_payload(uid), "changed": True})


accounts.CONFIG_EXTRAS.append(lambda: {"brokers": {"live": live() and accounts.live() and db.enabled()}})
accounts.ACCOUNT_CLOSERS.append(_close_account)
accounts.STATE_FILTERS.append(_filter_state)
