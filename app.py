"""
Keyn Dashboard – Flask backend
Run locally: python app.py
Run on Railway: see Procfile (gunicorn, threaded)

All third-party data (Yahoo, Nasdaq, CNN, rss2json) is fetched server-side and
cached in memory, so upstream load stays flat no matter how many people are
on the site. If an upstream call fails, the last good response is served.
"""

import datetime
import hashlib
import json
import logging
import os
import queue
import re
import ssl
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests
from flask import Flask, abort, jsonify, redirect, request, send_from_directory
from werkzeug.security import safe_join

import business_score
import coins
import customer_split
import earnings_history
import filings
import forecast
import funds
import leadership
import market_map
import money_flow
import phase_score
import moat_score
import ownership
import rivals
import screener_data
import technical
import tech_analysis
import tool_picks
import sentiment_model
import table_copy

app = Flask(__name__, static_folder=None)

# ── Config from environment variables ────────────────────────────────────────
RSS2JSON_KEY = os.environ.get("RSS2JSON_KEY", "")
FRED_API_KEY = os.environ.get("FRED_API_KEY", "")
YAHOO_BASE   = os.environ.get("YAHOO_BASE", "https://query1.finance.yahoo.com")
PORT         = int(os.environ.get("PORT", 5000))
DEBUG        = os.environ.get("DEBUG", "false").lower() == "true"
# all: serve the site and run the background loops (a single process, as on Railway). web: serve
# only, so instances can scale out. worker: the loops only, in one process (worker.py).
ROLE         = os.environ.get("KEYN_ROLE", "all").strip().lower()
if ROLE not in ("all", "web", "worker"):
    raise SystemExit(f"KEYN_ROLE must be all, web or worker, not {ROLE!r}")
BACKGROUND   = ROLE in ("all", "worker")
ROOT         = os.path.dirname(os.path.abspath(__file__))

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
YAHOO_HEADERS = {
    "User-Agent": UA,
    "Accept": "application/json",
    "Referer": "https://finance.yahoo.com/",
}

# Pooled HTTP connections (requests.Session is safe for concurrent GETs)
http = requests.Session()
http.mount("https://", requests.adapters.HTTPAdapter(pool_connections=20, pool_maxsize=50))
_pool = ThreadPoolExecutor(max_workers=16)


# Nasdaq's API never answers a request that does not look like a browser's: the connection opens
# and then hangs until our timeout. It wants Chrome's request headers and Python's standard TLS
# settings (urllib3's own are among the ones it leaves hanging), so it gets its own session.
class _StandardTLS(requests.adapters.HTTPAdapter):
    @staticmethod
    def _context():
        ctx = ssl.create_default_context()
        ctx.set_alpn_protocols(["http/1.1"])
        return ctx

    def init_poolmanager(self, *args, **kwargs):
        return super().init_poolmanager(*args, ssl_context=self._context(), **kwargs)

    def proxy_manager_for(self, proxy, **kwargs):   # same settings when HTTPS_PROXY is set
        return super().proxy_manager_for(proxy, ssl_context=self._context(), **kwargs)


_nasdaq = requests.Session()
_nasdaq.mount("https://", _StandardTLS())
NASDAQ_HEADERS = {
    "User-Agent": UA,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": "https://www.nasdaq.com",
    "Referer": "https://www.nasdaq.com/",
    "sec-ch-ua": '"Chromium";v="124", "Not_A Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-site",
}


def nasdaq_get(path, params=None, timeout=5):
    r = _nasdaq.get(f"https://api.nasdaq.com{path}", params=params, headers=NASDAQ_HEADERS, timeout=timeout)
    if not r.ok:
        raise UpstreamError(f"Nasdaq returned {r.status_code}", r.status_code)
    return r.json()


class UpstreamError(Exception):
    def __init__(self, msg, status=502):
        super().__init__(msg)
        self.status = status


# ── Shared TTL cache with single-flight and stale fallback ───────────────────
_cache = {}            # key -> (expires_at, value)
_cache_lock = threading.Lock()
_key_locks = {}
_retry_at = {}         # key -> when to try its source again after a failure (stale copy served until then)
STALE_FOR = 3600       # serve a stale value up to 1h old if upstream fails


# Responses from outside sources (keys starting with these) are also saved to Postgres, so the
# last good copy survives restarts and is served when the source is down, however long ago it was.
PERSIST = ("quote:", "chart:", "screener:", "options:", "ipos:", "feargreed", "news:", "live:", "tech:",
           "profile:", "extras:", "snews:", "marketmap:", "fred:", "sentiment:", "trending:", "filings:", "mfund:", "coins:")
PERSIST_MAX_BYTES = 2_000_000
PERSIST_KEEP_DAYS = 45
_saved_at = {}           # key -> when we last wrote it to Postgres
_save_q = queue.Queue(maxsize=500)
_save_thread = None
log = logging.getLogger("keyn")


def _persistable(key):
    return key.startswith(PERSIST) and db.enabled()


def _save_worker():
    """Writes snapshots off the request path; prunes old ones once a day."""
    pruned = 0.0
    while True:
        key, body = _save_q.get()
        try:
            with db.pool().connection() as conn:
                conn.execute("""INSERT INTO api_snapshots (key, body, saved_at) VALUES (%s, %s, now())
                                ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, saved_at = now()""",
                             (key, body))
                if time.time() - pruned > 86400:
                    conn.execute("DELETE FROM api_snapshots WHERE saved_at < now() - make_interval(days => %s)",
                                 (PERSIST_KEEP_DAYS,))
                    pruned = time.time()
        except Exception as e:
            log.warning("snapshot save failed for %s: %s", key, e)


def _persist(key, ttl, value):
    now = time.time()
    if now - _saved_at.get(key, 0) < max(ttl, 600):   # at most every 10 minutes per key
        return
    try:
        body = json.dumps(value, separators=(",", ":"))
        # only values that come back exactly as they went in (no dates, tuples or tuple keys)
        if len(body) > PERSIST_MAX_BYTES or json.loads(body) != value:
            return
    except (TypeError, ValueError):
        return
    _saved_at[key] = now
    global _save_thread
    if _save_thread is None:
        with _cache_lock:
            if _save_thread is None:
                _save_thread = threading.Thread(target=_save_worker, name="snapshot-saver", daemon=True)
                _save_thread.start()
    try:
        _save_q.put_nowait((key, body))
    except queue.Full:
        _saved_at.pop(key, None)


def _snapshot(key):
    """The last saved copy of key from Postgres, or None."""
    try:
        with db.pool().connection() as conn:
            row = conn.execute("SELECT body FROM api_snapshots WHERE key = %s", (key,)).fetchone()
        return json.loads(row[0]) if row else None
    except Exception as e:
        log.warning("snapshot read failed for %s: %s", key, e)
        return None


def cached(key, ttl, fn):
    """Return fn() cached for ttl seconds. Only one thread fetches a given key
    at a time; others wait and reuse the result. On failure, serve stale: from
    memory up to STALE_FOR old, then the last copy saved in Postgres. After a
    failure the source is left alone for up to a minute, so a source that is
    down (or hangs until it times out) is not paid for by every request."""
    now = time.time()
    hit = _cache.get(key)
    if hit and (hit[0] > now or _retry_at.get(key, 0) > now):
        return hit[1]
    with _cache_lock:
        lock = _key_locks.setdefault(key, threading.Lock())
    with lock:
        hit = _cache.get(key)
        if hit and (hit[0] > time.time() or _retry_at.get(key, 0) > time.time()):
            return hit[1]
        try:
            value = fn()
        except Exception:
            if hit and hit[0] + STALE_FOR > time.time():
                _retry_at[key] = time.time() + min(ttl, 60)
                return hit[1]
            if _persistable(key):
                snap = _snapshot(key)
                if snap is not None:
                    _cache[key] = (time.time() + min(ttl, 60), snap)   # retry the source within a minute
                    return snap
            raise
        _retry_at.pop(key, None)
        _cache[key] = (time.time() + ttl, value)
        if _persistable(key):
            _persist(key, ttl, value)
        if len(_cache) > 5000:  # crude bound on memory
            cutoff = time.time() - STALE_FOR
            for k in [k for k, v in list(_cache.items()) if v[0] < cutoff]:
                _cache.pop(k, None)
                _retry_at.pop(k, None)
        return value


_refreshing = set()


def cached_swr(key, ttl, fn):
    """For big values shared by every request (built in seconds, not milliseconds): like cached(), but once
    a copy exists no request waits for a rebuild. An expired copy is served while one background thread
    builds the next; with a single web process, a rebuild on the request path stalls every other request."""
    hit = _cache.get(key)
    if hit is None:
        return cached(key, ttl, fn)   # nothing to serve yet: build it now (start-up warms this)
    if hit[0] > time.time():
        return hit[1]
    with _cache_lock:
        if key in _refreshing:
            return hit[1]
        _refreshing.add(key)

    def refresh():
        try:
            _cache[key] = (time.time() + ttl, fn())
        except Exception:
            log.exception("refresh of %s failed; serving the last copy", key)
            _cache[key] = (time.time() + min(ttl, 60), hit[1])   # try again within a minute
        finally:
            _refreshing.discard(key)
    threading.Thread(target=refresh, name="refresh-" + key, daemon=True).start()
    return hit[1]


def warm_in_background(key, fn):
    """Start building key in a thread unless it is cached or already being built."""
    with _cache_lock:
        if key in _cache or key in _refreshing:
            return
        _refreshing.add(key)

    def run():
        try:
            fn()
        except Exception:
            log.exception("warm-up of %s failed", key)
        finally:
            _refreshing.discard(key)
    threading.Thread(target=run, name="warm-" + key, daemon=True).start()


def json_response(data, ttl):
    resp = jsonify(data)
    resp.headers["Cache-Control"] = f"public, max-age={ttl}"
    return resp


def error_response(e):
    status = getattr(e, "status", 500)
    return jsonify({"error": str(e)}), status if 400 <= status < 600 else 500


# ── Plans: what this request's viewer may see (features/plans.py enforces paid features) ──
def viewer_has(feature):
    """True when the person making this request has the feature. A missing, expired or
    one-factor token on a public endpoint counts as signed out, never as an error."""
    from features import plans
    if not plans.paywall_on():
        return True
    from features.accounts import current_user
    from features.common import ApiError
    try:
        user = current_user(required=False)
    except ApiError:
        user = None
    return plans.user_has(user, feature)


def per_viewer(resp, ttl):
    """A response that differs by plan must never be shared by a CDN or browser cache."""
    from features import plans
    if plans.paywall_on():
        resp.headers["Cache-Control"] = f"private, max-age={ttl}"
        resp.headers["Vary"] = "Authorization"
    return resp


def _trim_fy_series(out):
    """Free view of a {series: [{fy, ...}]} payload: the newest FREE_HISTORY_YEARS fiscal years."""
    from features.plans import FREE_HISTORY_YEARS
    ser = out.get("series") or []
    fys = [r.get("fy") for r in ser if r.get("fy") is not None]
    if not fys:
        return out
    keep = [r for r in ser if r.get("fy") is None or r["fy"] > max(fys) - FREE_HISTORY_YEARS]
    return dict(out, series=keep, history={"years": FREE_HISTORY_YEARS, "full": False, "hidden": len(ser) - len(keep)})


# ── Yahoo session (cookie + crumb, needed for screener/options) ──────────────
_crumb = {"value": None, "retry": 0.0, "loaded": False}
_crumb_lock = threading.Lock()
CRUMB_KEY = "yahoo:crumb"   # saved with its cookies, so a restart doesn't have to ask for a new one


def _saved_crumb():
    """The crumb of the process before this one, its cookies put back into the session; or None."""
    got = _snapshot(CRUMB_KEY) if db.enabled() else None
    if not got:
        return None
    for name, value, domain, path in got["cookies"]:
        http.cookies.set(name, value, domain=domain, path=path)
    return got["crumb"]


def _new_crumb():
    try:
        http.cookies.clear()  # a stale A3 cookie makes getcrumb return 401
        http.get("https://fc.yahoo.com", headers={"User-Agent": UA}, timeout=8,
                 allow_redirects=True)  # sets the A3 cookie (status may be 404)
        # getcrumb answers text/plain; an Accept: application/json header gets a 406
        r = http.get("https://query2.finance.yahoo.com/v1/test/getcrumb",
                     headers={"User-Agent": UA, "Accept": "*/*"}, timeout=8)
    except requests.RequestException as e:
        log.warning("no Yahoo crumb: %s", type(e).__name__)
        return None
    crumb = r.text.strip() if r.ok else ""
    if not crumb or "<" in crumb or " " in crumb:
        log.warning("no Yahoo crumb: status %s", r.status_code)
        return None
    if db.enabled():
        _saved_at.pop(CRUMB_KEY, None)
        _persist(CRUMB_KEY, 0, {"crumb": crumb, "cookies": [[c.name, c.value, c.domain, c.path] for c in http.cookies
                                                             if c.domain.endswith("yahoo.com")]})
    return crumb


def _get_crumb(refused=None):
    """refused: the crumb Yahoo just turned down. Many requests can be turned down at once: the first gets a new
    one, the others use it. When Yahoo gives none, it is left alone for a minute: asking on every request keeps
    it refusing."""
    with _crumb_lock:
        if _crumb["value"] and _crumb["value"] != refused:
            return _crumb["value"]
        crumb = None
        if not _crumb["loaded"]:
            _crumb["loaded"] = True
            crumb = _saved_crumb()
        if not crumb or crumb == refused:
            if time.time() < _crumb["retry"]:
                return None
            crumb = _new_crumb()
            _crumb["retry"] = 0.0 if crumb else time.time() + 60
        _crumb["value"] = crumb
        return crumb


def yahoo_get(path, params=None, crumb=False, timeout=8, body=None):
    """body: sent as JSON in a POST (the screener's custom queries)."""
    params, c = dict(params or {}), None
    for attempt in (0, 1):
        if crumb:
            c = _get_crumb(refused=c)
            if c:
                params["crumb"] = c
        r = http.request("GET" if body is None else "POST", f"{YAHOO_BASE}{path}", params=params, json=body,
                         headers=YAHOO_HEADERS, timeout=timeout)
        if r.status_code in (401, 403) and c and attempt == 0:
            continue  # crumb expired: refresh once and retry
        if not r.ok:
            raise UpstreamError(f"Yahoo returned {r.status_code}", r.status_code)
        return r.json()


# ── Input validation (keeps user input from reshaping upstream URLs) ─────────
SYMBOL_RE   = re.compile(r"^[A-Za-z0-9^=.&\-]{1,20}$")   # & as in M&M.NS
INTERVALS   = {"1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h", "1d", "5d", "1wk", "1mo", "3mo"}
RANGES      = {"1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "20y", "ytd", "max"}
SCREENER_RE = re.compile(r"^[a-z0-9_]{1,40}$")
MONTH_RE    = re.compile(r"^\d{4}-\d{2}$")


def valid_symbol(sym):
    if not sym or not SYMBOL_RE.match(sym):
        abort(400, description="invalid symbol")
    return sym


def chart_ttl(interval):
    if interval in ("1m", "2m", "5m"):
        return 30
    if interval in ("15m", "30m", "60m", "90m", "1h"):
        return 60
    return 300


# ── Regions & Tickers ─────────────────────────────────────────────────────────
REGIONS = {
    "us": {
        "label": "United States",
        "flag":  "svg/flags/us.svg",
        "tickers": [
            {"symbol": "^GSPC",  "name": "SPX"},
            {"symbol": "^DJI",   "name": "DJIA"},
            {"symbol": "^IXIC",  "name": "COMP"},
            {"symbol": "^RUT",   "name": "RUT"},
            {"symbol": "^NYA",   "name": "NYSE"},
            {"symbol": "^VIX",   "name": "VIX"},
            {"symbol": "^TNX",   "name": "10Y"},
            {"symbol": "^TYX",   "name": "30Y"},
            {"symbol": "^MOVE",  "name": "MOVE"},
            {"symbol": "^SKEW",  "name": "SKEW"},
        ],
    },
    "ca": {
        "label": "Canada",
        "flag":  "svg/flags/ca.svg",
        "tickers": [
            {"symbol": "^GSPTSE",  "name": "TSX"},
            {"symbol": "TX60.TS",  "name": "TSX60"},
            {"symbol": "^SPCDNX",  "name": "TSX-V"},
            {"symbol": "^GSPC",    "name": "SPX"},
            {"symbol": "^TNX",     "name": "US10Y"},
            {"symbol": "CADUSD=X", "name": "CAD"},
            {"symbol": "^VIX",     "name": "VIX"},
            {"symbol": "^GVZ",     "name": "GLDVOL"},
            {"symbol": "^OVX",     "name": "OILVOL"},
            {"symbol": "^SPGSCI",  "name": "CMDTY"},
        ],
    },
    "eu": {
        "label": "European Union",
        "flag":  "svg/flags/eu.svg",
        "tickers": [
            {"symbol": "^GDAXI",     "name": "DAX"},
            {"symbol": "^FCHI",      "name": "CAC40"},
            {"symbol": "^STOXX50E",  "name": "EU50"},
            {"symbol": "^STOXX",     "name": "STX600"},
            {"symbol": "^IBEX",      "name": "IBEX"},
            {"symbol": "^AEX",       "name": "AEX"},
            {"symbol": "FTSEMIB.MI", "name": "MIB"},
            {"symbol": "^BFX",       "name": "BEL20"},
            {"symbol": "^ATX",       "name": "ATX"},
            {"symbol": "EURUSD=X",   "name": "EUR"},
        ],
    },
    "cn": {
        "label": "China",
        "flag":  "svg/flags/cn.svg",
        "tickers": [
            {"symbol": "000001.SS", "name": "SSE"},
            {"symbol": "399001.SZ", "name": "SZSE"},
            {"symbol": "^HSI",      "name": "HSI"},
            {"symbol": "^HSCE",     "name": "HSCE"},
            {"symbol": "000300.SS", "name": "CSI300"},
            {"symbol": "^STI",      "name": "SGX"},
            {"symbol": "^TWII",     "name": "TWSE"},
            {"symbol": "^KS11",     "name": "KOSPI"},
            {"symbol": "^N225",     "name": "N225"},
            {"symbol": "CNYUSD=X",  "name": "CNY"},
        ],
    },
    "globe_am": {
        "label": "Americas",
        "flag":  "svg/flags/americas.svg",
        "tickers": [
            {"symbol": "^GSPC",     "name": "SPX"},
            {"symbol": "^BVSP",     "name": "BVSP"},
            {"symbol": "^MXX",      "name": "IPC"},
            {"symbol": "^MERV",     "name": "MERV"},
            {"symbol": "^IPSA",     "name": "IPSA"},
            {"symbol": "^SPCOSLCP", "name": "COLCAP"},
            {"symbol": "^SPBLPGPT", "name": "LIMA"},
            {"symbol": "^GSPTSE",   "name": "TSX"},
            {"symbol": "^NYA",      "name": "NYSE"},
            {"symbol": "^RUT",      "name": "RUT"},
        ],
    },
    "globe_eu": {
        "label": "Europe & Africa",
        "flag":  "svg/flags/europe-africa.svg",
        "tickers": [
            {"symbol": "^FTSE",      "name": "FTSE"},
            {"symbol": "^GDAXI",     "name": "DAX"},
            {"symbol": "^FCHI",      "name": "CAC40"},
            {"symbol": "^SSMI",      "name": "SMI"},
            {"symbol": "^AEX",       "name": "AEX"},
            {"symbol": "^IBEX",      "name": "IBEX"},
            {"symbol": "FTSEMIB.MI", "name": "MIB"},
            {"symbol": "^OMX",       "name": "OMX"},
            {"symbol": "^JN0U.JO",   "name": "JSE"},
            {"symbol": "^CASE30",    "name": "EGX30"},
        ],
    },
    "globe_as": {
        "label": "Asia",
        "flag":  "svg/flags/asia.svg",
        "tickers": [
            {"symbol": "^N225",  "name": "N225"},
            {"symbol": "^HSI",   "name": "HSI"},
            {"symbol": "^KS11",  "name": "KOSPI"},
            {"symbol": "^AXJO",  "name": "ASX"},
            {"symbol": "^BSESN", "name": "SENSEX"},
            {"symbol": "^NSEI",  "name": "NIFTY"},
            {"symbol": "^STI",   "name": "SGX"},
            {"symbol": "^TWII",  "name": "TWSE"},
            {"symbol": "^KLSE",  "name": "KLCI"},
            {"symbol": "^SET",   "name": "SET"},
        ],
    },
}

DEFAULT_REGION = "us"


# ── Static files (front-end assets only – never source or config) ───────────
STATIC_EXT = {".html", ".css", ".js", ".svg", ".png", ".jpg", ".jpeg", ".gif",
              ".webp", ".ico", ".woff", ".woff2", ".ttf", ".map"}
BLOCKED    = {"app.py", "requirements.txt", "Procfile"}
PRIVATE_DIRS = {"docs", "research", "jobs", "tests"}   # how the ratings are made: never served, whatever the file type


# Every deploy stamps the pages' own scripts and stylesheets with a new version
# (?v=...), so a browser can never run last deploy's JS or CSS against this
# deploy's HTML. Stamped files are then safe to cache for a year.
_DEPLOY_SHA = (os.environ.get("RAILWAY_GIT_COMMIT_SHA") or os.environ.get("RENDER_GIT_COMMIT") or "")[:12]
BUILD = _DEPLOY_SHA or format(int(time.time()), "x")   # local dev: a new stamp on each restart
ASSET_REF = re.compile(r'(<(?:script|link)\b[^>]*?\b(?:src|href)=")(?![a-z]+:|//)([^"?#]+\.(?:js|css))(")', re.I)
_pages = {}   # name -> (mtime, body, etag)


def serve_page(name):
    """An HTML page with its local .js/.css links stamped with this deploy's version."""
    path = safe_join(ROOT, name)
    if not path or not os.path.isfile(path):
        abort(404)
    mtime = os.path.getmtime(path)
    hit = _pages.get(name)
    if not hit or hit[0] != mtime:
        with open(path, encoding="utf-8") as f:
            html = ASSET_REF.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={BUILD}{m.group(3)}", f.read())
        body = html.encode("utf-8")
        hit = _pages[name] = (mtime, body, hashlib.sha1(body).hexdigest()[:20])
    resp = app.response_class(hit[1], mimetype="text/html")
    resp.set_etag(hit[2])
    resp.headers["Cache-Control"] = "no-cache"
    return resp.make_conditional(request)


@app.route("/")
@app.route("/markets")
def markets():
    """The site opens on the market dashboard, signed in or not."""
    return serve_page("home.html")


# Pages that were retired: old links land somewhere useful instead of a 404
RETIRED = {"laboratory.html": "/screener.html", "welcome.html": "/"}


@app.route("/<path:path>")
def static_files(path):
    if path in RETIRED:
        return redirect(RETIRED[path], 301)
    parts = path.split("/")
    if (any(p.startswith(".") for p in parts) or path in BLOCKED or parts[0] in PRIVATE_DIRS
            or os.path.splitext(path)[1].lower() not in STATIC_EXT):
        abort(404)
    if path.endswith(".html"):
        return serve_page(path)
    resp = send_from_directory(ROOT, path)
    if path.endswith((".js", ".css")):
        if _DEPLOY_SHA and request.args.get("v") == BUILD:
            resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            resp.headers["Cache-Control"] = "no-cache"   # unstamped: always revalidate
    else:
        resp.headers["Cache-Control"] = "public, max-age=86400"  # images, fonts
    return resp


@app.route("/data/world.json")
def world_map():
    """Country outlines for the stock page's revenue map (pre-projected SVG paths,
    built from world-atlas, ISC licence; region tags hand-written)."""
    resp = send_from_directory(os.path.join(ROOT, "data"), "world.json")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.errorhandler(400)
def bad_request(e):
    return jsonify({"error": getattr(e, "description", "bad request")}), 400


# ── API: regions config ───────────────────────────────────────────────────────

@app.route("/api/regions")
def api_regions():
    return json_response({"regions": REGIONS, "default": DEFAULT_REGION}, 3600)


# ── API: Yahoo Finance quotes ─────────────────────────────────────────────────

QUOTE_TTL = int(os.environ.get("QUOTE_CACHE_SECONDS", "15"))


def _fetch_quote(sym):
    data = yahoo_get(f"/v8/finance/chart/{sym}",
                     {"interval": "1d", "range": "5d", "includePrePost": "false"})
    res        = ((data.get("chart") or {}).get("result") or [{}])[0]
    meta       = res.get("meta", {})
    price      = meta.get("regularMarketPrice")
    # chartPreviousClose is the close before the chart window, not yesterday's
    # close, so take the last daily bar from before the current session.
    prev_close = meta.get("regularMarketPreviousClose") or meta.get("previousClose")
    if prev_close is None:
        off = meta.get("gmtoffset") or 0
        day = lambda t: (t + off) // 86400
        now = meta.get("regularMarketTime")
        closes = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
        for t, c in zip(reversed(res.get("timestamp") or []), reversed(closes)):
            if not now or day(t) >= day(now):
                continue
            if c is None:   # Yahoo sometimes lacks the last session's bar: its one-day chart still has that close
                one = _safe(yahoo_get, f"/v8/finance/chart/{sym}", {"interval": "1d", "range": "1d"})
                prev_close = (((((one or {}).get("chart") or {}).get("result") or [{}])[0]).get("meta") or {}).get("chartPreviousClose")
                if prev_close:
                    break
                continue
            prev_close = c
            break
        prev_close = prev_close or meta.get("chartPreviousClose")
    change     = round(price - prev_close, 4) if price is not None and prev_close else None
    change_pct = round((change / prev_close) * 100, 4) if change is not None and prev_close else None
    return {
        "symbol":    sym,
        "name":      meta.get("shortName") or meta.get("longName") or sym,
        "price":     price,
        "change":    change,
        "changePct": change_pct,
        "prevClose": prev_close,
        "currency":  meta.get("currency", "USD"),
    }


def _quote(sym):
    try:
        if sym.upper() == KEYN_SYM:
            return _keyn_quote()
        return cached(f"quote:{sym}", QUOTE_TTL, lambda: _fetch_quote(sym))
    except Exception as e:
        return {"symbol": sym, "error": str(e)}


@app.route("/api/quotes")
def api_quotes():
    symbols = request.args.get("symbols", "")
    syms = list(dict.fromkeys(s.strip() for s in symbols.split(",") if s.strip()))
    if not syms:
        return jsonify({"error": "symbols param required"}), 400
    if len(syms) > 50:
        return jsonify({"error": "max 50 symbols"}), 400
    for s in syms:
        valid_symbol(s)
    results = dict(zip(syms, _pool.map(_quote, syms)))
    return json_response(results, QUOTE_TTL)


# ── API: stock cards (name, price, % change, Keyn score) ───────────────────────

def _sparks(symbols, rng="1d", interval="5m"):
    """Closes for many symbols, 20 per Yahoo call: today's by default."""
    out = {}

    def one(batch):
        return yahoo_get("/v8/finance/spark", {"symbols": ",".join(batch), "range": rng, "interval": interval},
                         timeout=8)
    for res in _pool.map(lambda b: _safe(one, b), [symbols[i:i + 20] for i in range(0, len(symbols), 20)]):
        for sym, v in (res or {}).items():
            if isinstance(v, dict):
                closes = [c for c in (v.get("close") or []) if c is not None]
                step = max(1, len(closes) // 60)          # ~60 points is plenty for a card
                pts = closes[::step]
                if closes and (len(closes) - 1) % step:
                    pts.append(closes[-1])                # always end on the latest price
                out[sym] = {"spark": [round(c, 4) for c in pts], "last": closes[-1] if closes else None,
                            "prevClose": v.get("chartPreviousClose") or v.get("previousClose")}
    return out


@app.route("/api/lines")
def api_lines():
    """The past year's price path of up to 20 symbols, about 60 closes each, for small pictures."""
    syms = list(dict.fromkeys(s.strip().upper() for s in request.args.get("symbols", "").split(",") if s.strip()))
    if not syms:
        return jsonify({"error": "symbols param required"}), 400
    if len(syms) > 20:
        return jsonify({"error": "max 20 symbols"}), 400
    for s in syms:
        valid_symbol(s)

    def stored(sym):
        r = _chart_from_db(sym, "1d", "1y")
        closes = [c for c in r["chart"]["result"][0]["indicators"]["quote"][0]["close"] if c is not None] if r else []
        return closes[::max(1, len(closes) // 60)] + closes[-1:]

    def load():
        got = _sparks(syms, "1y", "1d")
        out = {s: got[s]["spark"] for s in syms if len((got.get(s) or {}).get("spark") or []) > 9}
        for s in syms:
            if s not in out:
                line = _safe(stored, s)
                if line and len(line) > 9:
                    out[s] = line
        return out
    try:
        return json_response(cached("lines:" + ",".join(sorted(syms)), 900, load), 900)
    except Exception as e:
        return error_response(e)


@app.route("/api/cards")
def api_cards():
    syms = list(dict.fromkeys(s.strip().upper() for s in request.args.get("symbols", "").split(",") if s.strip()))
    if not syms:
        return jsonify({"error": "symbols param required"}), 400
    if len(syms) > 40:
        return jsonify({"error": "max 40 symbols"}), 400
    for s in syms:
        valid_symbol(s)

    def load():
        quotes, sparks = _pool.map(lambda f: f(syms), (_live_quotes, _sparks))
        scores = (_score_data() or {}).get("stocks") or {}
        out = {}
        for s in syms:
            q, sp = quotes.get(s) or {}, sparks.get(s) or {}
            price, chg, move = q.get("regularMarketPrice"), q.get("regularMarketChangePercent"), q.get("regularMarketChange")
            if price is None and sp.get("last"):          # quote call failed: use the intraday bars
                price = sp["last"]
                chg = (price / sp["prevClose"] - 1) * 100 if sp.get("prevClose") else None
                move = price - sp["prevClose"] if sp.get("prevClose") else None
            out[s] = {"symbol": s, "name": q.get("shortName") or q.get("longName") or s,
                      "price": price, "change": move, "changePct": chg,
                      "prevClose": sp.get("prevClose"), "marketCap": q.get("marketCap"),
                      "score": (scores.get(s) or {}).get("s"), "spark": sp.get("spark") or []}
        return out
    try:
        out = cached("cards:" + ",".join(sorted(syms)), 120, load)
        if request.args.get("spark") != "1":      # today's line, for the search results
            out = {s: {k: v for k, v in c.items() if k != "spark"} for s, c in out.items()}
        return json_response(out, 120)
    except Exception as e:
        return error_response(e)


# ── API: Yahoo Finance chart ──────────────────────────────────────────────────

@app.route("/api/chart")
def api_chart():
    symbol   = valid_symbol(request.args.get("symbol", ""))
    interval = request.args.get("interval", "5m")
    rng      = request.args.get("range", "1d")
    if interval not in INTERVALS or rng not in RANGES:
        return jsonify({"error": "invalid interval or range"}), 400
    ttl = chart_ttl(interval)
    regular = request.args.get("hours") == "regular"   # leave out pre-market and after hours
    if symbol.upper() == KEYN_SYM:
        try:
            return json_response(cached(f"chart:{KEYN_SYM}:{interval}:{rng}", 30, lambda: _keyn_chart(interval, rng)), 30)
        except Exception as e:
            return error_response(e)
    try:
        # weekly over a stock's whole life: Yahoo only gives quarters for "max", so ask by date
        span = {"period1": 0, "period2": int(time.time())} if (interval, rng) == ("1wk", "max") else {"range": rng}
        data = cached(f"chart:{symbol}:{interval}:{rng}" + (":reg" if regular else ""), ttl, lambda: yahoo_get(
            f"/v8/finance/chart/{symbol}",
            {"interval": interval, **span, "includePrePost": "false" if regular else "true"}))
        return json_response(data, ttl)
    except Exception as e:
        try:
            data = _chart_from_db(symbol.upper(), interval, rng)
        except Exception:
            data = None
        return json_response(data, 60) if data else error_response(e)


CHART_DAYS = {"5d": 7, "1mo": 31, "3mo": 92, "6mo": 183, "1y": 366, "2y": 731, "5y": 1827, "10y": 3653, "20y": 7305, "max": 36500}


def _chart_from_db(sym, interval, rng):
    """Daily, weekly or monthly bars from stored price_daily, shaped like Yahoo's chart reply.
    Used only when Yahoo fails and no saved copy exists."""
    if not db.enabled() or interval not in ("1d", "1wk", "1mo") or (rng not in CHART_DAYS and rng != "ytd"):
        return None
    today = datetime.date.today()
    start = datetime.date(today.year, 1, 1) if rng == "ytd" else today - datetime.timedelta(days=CHART_DAYS[rng])
    rows = _db_rows("SELECT day, open, high, low, close, volume FROM price_daily "
                    "WHERE symbol = %s AND day >= %s ORDER BY day", (sym, start))
    if len(rows) < 2:
        return None
    if interval != "1d":   # first bar of each week / month, carrying that period's close
        groups = {}
        for r in rows:
            k = r["day"].isocalendar()[:2] if interval == "1wk" else (r["day"].year, r["day"].month)
            g = groups.get(k)
            if g is None:
                groups[k] = dict(r)
            else:
                g.update(high=max((x for x in (g["high"], r["high"]) if x is not None), default=None),
                         low=min((x for x in (g["low"], r["low"]) if x is not None), default=None),
                         close=r["close"], volume=(g["volume"] or 0) + (r["volume"] or 0))
        rows = list(groups.values())
    ts = [int(datetime.datetime(r["day"].year, r["day"].month, r["day"].day, 14, 30,
                                tzinfo=datetime.timezone.utc).timestamp()) for r in rows]
    col = lambda k: [r[k] for r in rows]
    return {"chart": {"error": None, "result": [{
        "meta": {"symbol": sym, "currency": "USD", "dataGranularity": interval, "range": rng,
                 "regularMarketPrice": rows[-1]["close"], "chartPreviousClose": rows[0]["close"],
                 "previousClose": rows[-2]["close"], "regularMarketTime": ts[-1], "fromStore": True},
        "timestamp": ts,
        "indicators": {"quote": [{"open": col("open"), "high": col("high"), "low": col("low"),
                                  "close": col("close"), "volume": col("volume")}],
                       "adjclose": [{"adjclose": col("close")}]}}]}}


# ── API: Yahoo Finance screener ───────────────────────────────────────────────

def _screener_quotes(data):
    return ((data.get("finance") or {}).get("result") or [{}])[0].get("quotes", [])


@app.route("/api/screener")
def api_screener():
    scr_id = request.args.get("id", "day_gainers")
    count  = request.args.get("count", "10")
    if not SCREENER_RE.match(scr_id) or not count.isdigit() or not 1 <= int(count) <= 100:
        return jsonify({"error": "invalid id or count"}), 400
    params = {"scrIds": scr_id, "count": count,
              "fields": "symbol,shortName,regularMarketPrice,regularMarketChange,regularMarketChangePercent"}

    def fetch():
        data = yahoo_get("/v1/finance/screener/predefined/saved", params, crumb=True, timeout=10)
        if not _screener_quotes(data):
            data2 = yahoo_get("/v1/finance/screener", params, crumb=True, timeout=10)
            if _screener_quotes(data2):
                return data2
            raise UpstreamError("Yahoo screener returned no quotes")
        return data

    try:
        return json_response(cached(f"screener:{scr_id}:{count}", 60, fetch), 60)
    except Exception as e:
        return error_response(e)


# ── API: Yahoo Finance options ────────────────────────────────────────────────

OPTIONS_TTL = 180    # the source itself is up to 15 minutes old
OPTIONS_DAYS = 20    # expiry days read at most: SPY has more than 30


def _options(symbol, date=""):
    """Yahoo's answer for one expiry day (Unix seconds as text); the nearest without one."""
    return cached(f"options:{symbol}" + (f":{date}" if date else ""), OPTIONS_TTL,
                  lambda: yahoo_get(f"/v7/finance/options/{symbol}", {"date": date} if date else None, crumb=True))


@app.route("/api/options")
def api_options():
    """One expiry's option chain: the nearest, or ?date= (Unix seconds, from expirationDates)."""
    symbol, date = valid_symbol(request.args.get("symbol", "SPY")), request.args.get("date", "")
    if date and not re.fullmatch(r"\d{9,11}", date):
        return jsonify({"error": "date must be Unix seconds"}), 400
    try:
        return json_response(_options(symbol, date), 60)
    except Exception as e:
        return error_response(e)


def _some_days(days, most=OPTIONS_DAYS):
    """The nearest expiry days, then a few spread evenly over the rest up to the last one."""
    if len(days) <= most:
        return days
    near = most * 3 // 5
    far, n = days[near:], most - near
    return days[:near] + [far[round(i * (len(far) - 1) / (n - 1))] for i in range(n)]


OPTION_FIELDS = ("strike", "bid", "ask", "lastPrice", "volume", "openInterest", "impliedVolatility")


def _option_rows(day, side):
    return [[c.get(f) or 0 for f in OPTION_FIELDS] for c in day.get(side) or [] if c.get("strike")]


def _all_options(symbol):
    """Every expiry day's contracts, each as a list in the order of OPTION_FIELDS. A day that can't be read is left
    out, and asked for again a minute later; the days that were read are kept by _options."""
    first = ((_options(symbol).get("optionChain") or {}).get("result") or [None])[0]
    if not first:
        return {"fields": OPTION_FIELDS, "quote": {}, "days": []}

    def day(d):
        try:
            res = (_options(symbol, str(d)).get("optionChain") or {}).get("result") or [{}]
            o = (res[0].get("options") or [{}])[0]
        except Exception as e:
            print(f"[options] {symbol} {d}: {type(e).__name__}: {e}")
            return None
        out = {"exp": d, "calls": _option_rows(o, "calls"), "puts": _option_rows(o, "puts")}
        return out if out["calls"] or out["puts"] else None

    q = first.get("quote") or {}
    days = [d for d in _pool.map(day, _some_days(first.get("expirationDates") or [])) if d]
    return {"fields": OPTION_FIELDS, "days": days,
            "quote": {k: q.get(k) for k in ("regularMarketPrice", "regularMarketTime", "marketState")}}


@app.route("/api/options/all")
def api_options_all():
    """Every expiry day at once, for the pages that compare them (volatility, activity)."""
    symbol = valid_symbol(request.args.get("symbol", ""))
    try:
        return json_response(cached(f"optall:{symbol}", 60, lambda: _all_options(symbol)), 60)
    except Exception as e:
        return error_response(e)


def _near_expiry(days, now, want, after=0):
    """The expiry day closest to `want` days from now, none before `after` days; None when there is none."""
    ahead = [d for d in days if d > now + max(0, after - 1) * 86400]
    return min(ahead, key=lambda d: abs(d - now - want * 86400)) if ahead else None


def _option_day(symbol, want, after):
    """One expiry day in the compact form of _all_options."""
    first = ((_options(symbol).get("optionChain") or {}).get("result") or [None])[0]
    exp = _near_expiry((first or {}).get("expirationDates") or [], time.time(), want, after)
    if not exp:
        return {"fields": OPTION_FIELDS, "quote": {}, "day": None}
    res = ((_options(symbol, str(exp)).get("optionChain") or {}).get("result") or [{}])[0]
    o, q = (res.get("options") or [{}])[0], res.get("quote") or first.get("quote") or {}
    day = {"exp": exp, "calls": _option_rows(o, "calls"), "puts": _option_rows(o, "puts")}
    return {"fields": OPTION_FIELDS, "day": day if day["calls"] and day["puts"] else None,
            "quote": {k: q.get(k) for k in ("regularMarketPrice", "regularMarketTime", "marketState")}}


@app.route("/api/options/day")
def api_options_day():
    """The expiry about ?days= from now, not before ?after= days: what a trade idea is priced from (options.js)."""
    symbol = valid_symbol(request.args.get("symbol", ""))
    days, after = (request.args.get(k, d, type=int) for k, d in (("days", 30), ("after", 0)))
    if days is None or after is None or not (0 < days <= 800 and 0 <= after <= 800):
        return jsonify({"error": "days and after must be numbers up to 800"}), 400
    try:
        return json_response(cached(f"optday:{symbol}:{days}:{after}", 60, lambda: _option_day(symbol, days, after)), 60)
    except Exception as e:
        return error_response(e)


def _tool_picks(pick):
    """A pick from the screener table (tool_picks.py). The saved copy of a fresh deploy may miss a column."""
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        t = _screen_table_now() or _screen_table()
        return json_response(pick(t), 30 if t.get("saved") else 600)
    except Exception as e:
        log.exception("tool picks failed")
        return error_response(e)


@app.route("/api/options/ideas")
def api_options_ideas():
    """Stocks that suit an option trade, by what is expected of them, for options.html."""
    now = datetime.datetime.now(NY).date()
    return _tool_picks(lambda t: tool_picks.option_ideas(t, now))


@app.route("/api/technicals/signals")
def api_technicals_signals():
    """Stocks near their highs, oversold, on unusual volume and so on, for technicals.html."""
    return _tool_picks(tool_picks.signals)


# ── API: Nasdaq IPO calendar ──────────────────────────────────────────────────

@app.route("/api/ipos")
def api_ipos():
    month = request.args.get("month", "")
    if month and not MONTH_RE.match(month):
        return jsonify({"error": "month must be YYYY-MM"}), 400

    def fetch():
        return nasdaq_get("/api/ipo/calendar", {"date": month} if month else None)

    try:
        return json_response(cached(f"ipos:{month}", 3600, fetch), 600)
    except Exception as e:
        return error_response(e)


# ── API: CNN Fear & Greed ─────────────────────────────────────────────────────

@app.route("/api/feargreed")
def api_feargreed():
    def fetch():
        r = http.get("https://production.dataviz.cnn.io/index/fearandgreed/graphdata",
                     headers={"User-Agent": UA}, timeout=8)
        if not r.ok:
            raise UpstreamError(f"CNN returned {r.status_code}", r.status_code)
        return r.json()

    try:
        return json_response(cached("feargreed", 300, fetch), 300)
    except Exception as e:
        return error_response(e)


# ── API: News (rss2json, keyed and cached server-side) ───────────────────────

@app.route("/api/news")
def api_news():
    rss_url = request.args.get("rss_url", "")
    if not re.match(r"^https?://[^\s]{4,500}$", rss_url):
        return jsonify({"status": "error", "message": "invalid rss_url"}), 400
    if not RSS2JSON_KEY:
        return jsonify({"status": "error", "message": "RSS2JSON_KEY not configured"}), 503

    def fetch():
        r = http.get("https://api.rss2json.com/v1/api.json",
                     params={"rss_url": rss_url, "api_key": RSS2JSON_KEY, "count": 100},
                     timeout=10)
        data = r.json()
        if data.get("status") != "ok":
            raise UpstreamError(data.get("message") or "rss2json error", 502)
        return data

    try:
        return json_response(cached(f"news:{rss_url}", 600, fetch), 300)
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 502


# ── Database-backed endpoints (need DATABASE_URL) ────────────────────────────
import db  # noqa: E402
from features.plans import require_feature  # noqa: E402

# Apply migrations at startup too, so the schema exists even if the platform's
# start command skips `python db.py`. Advisory-locked and a no-op when current.
if db.enabled():
    try:
        db.migrate(lambda m: print(f"[db] {m}", flush=True))
    except Exception as e:  # never keep the site down over a migration problem
        print(f"[db] migration failed: {type(e).__name__}: {e}", flush=True)


def _db_rows(sql, params=()):
    with db.pool().connection() as conn:
        cur = conn.execute(sql, params)
        cols = [c.name for c in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]


def _jsonable(row):
    return {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()}


@app.route("/api/status")
def api_status():
    """Data job health (F-10): last run and last success per job, plus row counts."""
    if not db.enabled():
        return jsonify({"database": False}), 503
    try:
        def load():
            jobs = _db_rows("""
                SELECT DISTINCT ON (job) job, status, started_at, finished_at, rows,
                       (SELECT max(finished_at) FROM job_runs o
                         WHERE o.job = r.job AND o.status = 'ok') AS last_success
                FROM job_runs r ORDER BY job, started_at DESC""")
            counts = _db_rows("""SELECT
                (SELECT count(*) FROM tickers WHERE active) AS tickers,
                (SELECT count(*) FROM quotes) AS quotes,
                (SELECT max(day) FROM price_daily) AS latest_day""")[0]
            return {"database": True, "jobs": [_jsonable(j) for j in jobs],
                    "counts": _jsonable(counts)}
        return json_response(cached("status", 30, load), 30)
    except Exception as e:
        return jsonify({"database": True, "error": type(e).__name__}), 500


@app.route("/healthz")
def healthz():
    """Load balancer health check: no upstream calls, so a slow source never fails it. ?db=1 also
    checks Postgres (for uptime monitors; a database blip should not take every instance out)."""
    out = {"ok": True, "role": ROLE}
    if request.args.get("db") and db.enabled():
        try:
            with db.pool().connection(timeout=3) as conn:
                conn.execute("SELECT 1")
            out["db"] = True
        except Exception as e:
            out.update(ok=False, db=False, error=type(e).__name__)
    resp = jsonify(out)
    resp.headers["Cache-Control"] = "no-store"
    return resp, 200 if out["ok"] else 503


# The site's one address (e.g. keyn.com). When set, any other hostname (the platform's own
# *.onrender.com or *.up.railway.app, www, an old domain) redirects there: sign-in is per origin.
CANONICAL_HOST = os.environ.get("CANONICAL_HOST", "").strip().lower()


@app.before_request
def _canonical_host():
    if CANONICAL_HOST and request.path != "/healthz" and request.host.split(":")[0].lower() != CANONICAL_HOST:
        from flask import redirect
        qs = request.query_string.decode("latin-1")
        return redirect(f"https://{CANONICAL_HOST}{request.path}{'?' + qs if qs else ''}",
                        301 if request.method in ("GET", "HEAD") else 308)


FIN_FIELDS = ("period_type, period_end, fiscal_year, fiscal_period, revenue, gross_profit, "
              "operating_income, net_income, ebitda, eps_diluted, op_cash_flow, capex, "
              "free_cash_flow, total_assets, total_liabilities, equity, cash, total_debt, "
              "shares_out")


def _price_ratios(q, f):
    """Valuation ratios that need today's price/market cap."""
    mcap = q.get("market_cap")
    if not mcap or not f:
        return {}
    def r(a, b):
        return round(a / b, 2) if a is not None and b else None
    ev = mcap + f["total_debt"] - (f.get("cash") or 0) if f.get("total_debt") is not None else None   # debt not given: unknown
    return {
        "enterprise_value": ev,
        "ps": r(mcap, f.get("revenue_ttm")) if (f.get("revenue_ttm") or 0) > 0 else None,
        "ev_ebitda": r(ev, f.get("ebitda_ttm")) if (f.get("ebitda_ttm") or 0) > 0 else None,
        "ev_sales": r(ev, f.get("revenue_ttm")) if (f.get("revenue_ttm") or 0) > 0 else None,
        "p_fcf": r(mcap, f.get("fcf_ttm")) if (f.get("fcf_ttm") or 0) > 0 else None,
    }


def _report_periods():
    """(latest quarter whose 13F deadline has passed, the quarter before)."""
    today = datetime.date.today()
    q = datetime.date(today.year, (today.month - 1) // 3 * 3 + 1, 1) - datetime.timedelta(1)
    while (today - q).days < 46:  # 13Fs are due 45 days after quarter end
        q = datetime.date(q.year, (q.month - 1) // 3 * 3 + 1, 1) - datetime.timedelta(1)
    prev = datetime.date(q.year, (q.month - 1) // 3 * 3 + 1, 1) - datetime.timedelta(1)
    return q, prev


def _holders(cusips, period):
    rows = _db_rows("""SELECT f.filer_cik, max(f.filer_name) AS name,
                              sum(h.shares)::bigint AS shares, sum(h.value)::bigint AS value, max(f.accession) AS accession
                       FROM inst_holdings h JOIN inst_filings f USING (accession)
                       WHERE h.cusip = ANY(%s) AND f.effective AND f.period = %s
                       GROUP BY f.filer_cik""", (cusips, period))
    return {r["filer_cik"]: r for r in rows}


def _filers(period):
    """{manager: positions} of every 13F for the quarter, whatever it holds."""
    return cached(f"13f:{period}", 3600, lambda: {r["filer_cik"]: r["n"] for r in _db_rows(
        "SELECT filer_cik, sum(positions)::int AS n FROM inst_filings WHERE effective AND period = %s GROUP BY 1", (period,))})


def _funds(sym):
    """13F holders of one stock this quarter and how they changed since the last (ownership.funds)."""
    def load():
        cusips = [r["cusip"] for r in _db_rows("SELECT cusip FROM cusip_map WHERE symbol = %s", (sym,))]
        if not cusips:
            return None
        period, prev = _report_periods()
        q = (_db_rows("SELECT shares_out, price FROM quotes WHERE symbol = %s", (sym,)) or [{}])[0]
        sp, now, was = _splits(sym), _filers(period), _filers(prev)
        d = ownership.funds(_holders(cusips, period), _holders(cusips, prev), ownership.reported(now, was), ownership.reported(was, now),
                            q.get("shares_out"), q.get("price"), ownership.factor(sp, period), ownership.factor(sp, prev))
        if not d:
            return None
        hist = _db_rows("""SELECT f.period, count(DISTINCT f.filer_cik) AS holders, sum(h.shares)::float8 AS shares
                           FROM inst_holdings h JOIN inst_filings f USING (accession)
                           WHERE h.cusip = ANY(%s) AND f.effective AND f.period = ANY(%s)
                           GROUP BY f.period ORDER BY f.period""", (cusips, _quarter_ends(period, 8)))
        _fund_costs(sym, d["list"], period, sp)
        return {**d, "period": period.isoformat(), "prev_period": prev.isoformat() if d["shares_change_pct"] is not None else None,
                "history": ownership.quarters(hist, sp, q.get("shares_out"))}
    return cached(f"funds:{sym}", 3600, load)


def _fund_costs(sym, rows, period, splits):
    """Adds what each fund paid a share, estimated (ownership.cost), once jobs/fund_costs.py has worked it out."""
    base = {r["filer_cik"]: r for r in _db_rows(
        "SELECT filer_cik, period, shares, paid, since, early FROM fund_costs WHERE symbol = %s", (sym,))}
    start = datetime.date(period.year, period.month - 2, 1)
    # only when it holds the quarter right before the one shown
    ok = base and all(r["period"] == start - datetime.timedelta(1) for r in base.values())
    price = ok and _db_rows("SELECT avg(close)::float8 AS p FROM price_daily WHERE symbol = %s AND day BETWEEN %s AND %s",
                            (sym, start, period))[0]["p"]
    old = ok and any(r["early"] for r in base.values()) and _db_rows("SELECT days, closes FROM price_long WHERE symbol = %s", (sym,))
    lean = {q: ownership.bias(old[0]["days"], old[0]["closes"], q) for q in {r["since"] for r in base.values() if r["early"]}} if old else {}
    for r in rows:
        b, new = base.get(r.pop("cik")), r["status"] == "new"
        if ok:
            b = b and {**b, "shares": b["shares"] * ownership.factor(splits, b["period"])}
            r.update(ownership.cost(b, r["shares"], price, period, new) or {})
            if r.get("early"):   # whether that makes the estimate too high or too low
                r["bias"] = lean.get(b["since"])


def _load_institutions(sym):
    """The funds that own a stock: totals, what changed in the quarter, and the biggest 25."""
    d = _funds(sym)
    return d and {**{k: v for k, v in d.items() if k not in ("list", "closed")}, 
                  "top": [{k: v for k, v in r.items() if k not in ("cost", "since", "early", "bias")} for r in d["list"][:25]]}


def _load_analysts(sym):
    """Latest consensus, estimates and recent rating actions (F-7). Falls back to a
    live Yahoo lookup for stocks the nightly job has not stored yet."""
    cons = _db_rows("""SELECT * FROM analyst_consensus WHERE symbol = %s
                       AND day >= CURRENT_DATE - 7 ORDER BY day DESC LIMIT 1""", (sym,))
    if cons:
        c = _jsonable(cons[0])
        ests = [_jsonable(r) for r in _db_rows(
            "SELECT * FROM analyst_estimates WHERE symbol = %s AND day = %s", (sym, cons[0]["day"]))]
        acts = [_jsonable(r) for r in _db_rows(
            """SELECT firm, graded_at, action, from_grade, to_grade, pt_action, pt_prior, pt_current
               FROM analyst_actions WHERE symbol = %s ORDER BY graded_at DESC LIMIT 40""", (sym,))]
        hist = [_jsonable(r) for r in _db_rows(
            """SELECT day, rating_mean, target_mean, analysts FROM analyst_consensus
               WHERE symbol = %s AND day >= CURRENT_DATE - 365 ORDER BY day""", (sym,))]
        as_of = c.pop("day")
        c.pop("symbol", None)
        for e in ests:
            e.pop("symbol", None)
            e.pop("day", None)
    else:
        from jobs import analysts as an
        res = an.fetch(sym, yahoo_get)
        if not res:
            return None
        cons_d, ests, acts = an.parse(res)
        if not (cons_d or ests or acts):
            return None
        c, hist, as_of = cons_d or {}, [], datetime.date.today().isoformat()
        acts = [_jsonable(a) for a in sorted(acts, key=lambda a: a["graded_at"], reverse=True)[:40]]
        ests = [_jsonable(e) for e in ests]
    order = {"0q": 0, "+1q": 1, "0y": 2, "+1y": 3}
    ests.sort(key=lambda e: order.get(e["period"], 9))
    return {"as_of": as_of, "consensus": c or None, "estimates": ests,
            "actions": acts, "history": hist}


def _find_rivals(sym, k=6):
    """Symbols of the companies sym competes with, closest first: the written list (rivals.py), then the most alike
    business descriptions, and for a company without a description its own industry by size."""
    me = _db_rows("""SELECT t.symbol, t.sec_industry AS sic, q.market_cap::float8 AS cap, ct.summary, ct.yahoo_industry AS industry,
                            ct.themes
                     FROM tickers t JOIN quotes q USING (symbol) LEFT JOIN company_text ct USING (symbol)
                     WHERE t.symbol = %s""", (sym,))
    if not me or not me[0]["cap"]:
        return []
    me = me[0]
    caps = cached("rival_caps", 3600, lambda: {r["symbol"]: r["cap"] for r in _db_rows(
        """SELECT t.symbol, q.market_cap::float8 AS cap FROM tickers t JOIN quotes q USING (symbol)
           WHERE t.active AND NOT t.is_etf AND q.price IS NOT NULL AND q.market_cap > 0 AND t.symbol = ANY(%s)""",
        (sorted({*rivals.LISTED, *rivals.NAMED_BY}),))})
    out = rivals.pick(sym, {**caps, sym: me["cap"]}, k)
    if len(out) >= 5:
        return out
    if me["summary"]:
        pool = _db_rows("""SELECT t.symbol, ct.summary, ct.yahoo_industry AS industry, q.market_cap::float8 AS cap
                           FROM tickers t JOIN quotes q USING (symbol) JOIN company_text ct USING (symbol)
                           WHERE t.active AND NOT t.is_etf AND q.price IS NOT NULL AND q.market_cap >= %s
                             AND ct.summary IS NOT NULL AND t.symbol <> ALL(%s)
                             AND (ct.yahoo_industry = %s OR t.sec_industry = %s OR ct.themes && %s::text[])
                           ORDER BY ct.yahoo_industry IS DISTINCT FROM %s, abs(ln(q.market_cap) - ln(%s)) LIMIT 400""",
                        (max(5e7, me["cap"] / 200), [sym, *out], me["industry"], me["sic"], me["themes"] or [],
                         me["industry"], me["cap"]))
        out += rivals.match(me, pool, k=5 - len(out))
    if len(out) < 2 and me["sic"]:
        out += [r["symbol"] for r in _db_rows(
            """SELECT t.symbol FROM tickers t JOIN quotes q USING (symbol)
               WHERE t.active AND NOT t.is_etf AND t.sec_industry = %s AND t.symbol <> ALL(%s) AND q.price IS NOT NULL
                 AND q.market_cap BETWEEN %s AND %s ORDER BY abs(ln(q.market_cap) - ln(%s)) LIMIT %s""",
            (me["sic"], [sym, *out], me["cap"] / 20, me["cap"] * 20, me["cap"], 5 - len(out)))]
    return out


def _load_peers(sym, is_etf):
    """The rivals of a company with their names and quotes, closest first."""
    if is_etf:
        return []
    syms = cached(f"rivals:{sym}", 3600, lambda: _find_rivals(sym))
    rows = {r["symbol"]: r for r in _db_rows(
        """SELECT t.symbol, t.cik, t.name, q.price, q.change_pct, q.market_cap, q.pe_ttm
           FROM tickers t JOIN quotes q USING (symbol) WHERE t.symbol = ANY(%s)""", (syms,))} if syms else {}
    return [_jsonable(rows[s]) for s in syms if s in rows]


def _insider_summary(cik):
    """Open-market buying and selling by insiders over 3, 6 and 12 months (Form 4, codes P and S)."""
    r = _db_rows("""SELECT
          count(*) AS trades, max(trade_date) AS last_trade, min(trade_date) AS first_trade,
          coalesce(sum(value) FILTER (WHERE code = 'P' AND trade_date >= CURRENT_DATE - 90), 0) AS buys_90,
          coalesce(sum(value) FILTER (WHERE code = 'S' AND trade_date >= CURRENT_DATE - 90), 0) AS sells_90,
          coalesce(sum(value) FILTER (WHERE code = 'P' AND trade_date >= CURRENT_DATE - 182), 0) AS buys_182,
          coalesce(sum(value) FILTER (WHERE code = 'S' AND trade_date >= CURRENT_DATE - 182), 0) AS sells_182,
          coalesce(sum(value) FILTER (WHERE code = 'P' AND trade_date >= CURRENT_DATE - 365), 0) AS buys_365,
          coalesce(sum(value) FILTER (WHERE code = 'S' AND trade_date >= CURRENT_DATE - 365), 0) AS sells_365,
          count(DISTINCT owner_name) FILTER (WHERE code = 'P' AND trade_date >= CURRENT_DATE - 365) AS buyers_365,
          count(DISTINCT owner_name) FILTER (WHERE code = 'S' AND trade_date >= CURRENT_DATE - 365) AS sellers_365
        FROM insider_trades WHERE issuer_cik = %s""", (cik,))
    if not r:
        return None
    out = _jsonable(r[0])
    out.update(_insider_quarters(cik) if r[0]["trades"] else {"quarters": [], "quarters_from": None})
    return out


def _insider_quarters(cik):
    """What insiders bought and sold on the market in this quarter and the 7 before it. Quarters from before the
    trades we hold are left out: nothing stored is not the same as nothing traded."""
    done = _db_rows("""SELECT min(day) FILTER (WHERE job = 'insiders') AS daily,
                              array_agg(day) FILTER (WHERE job = 'insider_quarters') AS quarters
                       FROM sec_index_done WHERE job IN ('insiders', 'insider_quarters')""")[0]
    daily, loaded = done["daily"], set(done["quarters"] or ())
    rows = _db_rows("""SELECT q::date AS start,
          coalesce(sum(t.value) FILTER (WHERE t.code = 'P'), 0) AS buys,
          coalesce(sum(t.value) FILTER (WHERE t.code = 'S'), 0) AS sells,
          count(DISTINCT t.owner_name) FILTER (WHERE t.code = 'P') AS buyers,
          count(DISTINCT t.owner_name) FILTER (WHERE t.code = 'S') AS sellers,
          count(DISTINCT (t.owner_name, t.code, t.trade_date)) FILTER (WHERE t.code IS NOT NULL) AS trades
        FROM generate_series(date_trunc('quarter', CURRENT_DATE) - interval '21 months',
                             date_trunc('quarter', CURRENT_DATE), interval '3 months') q
        LEFT JOIN insider_trades t ON t.issuer_cik = %s AND t.code IN ('P', 'S')
              AND t.trade_date >= q AND t.trade_date < q + interval '3 months'
        GROUP BY 1 ORDER BY 1""", (cik,))
    held = []
    for r in reversed(rows):   # back from today, as far as there is no gap
        end = _quarter_ends(r["start"] + datetime.timedelta(100), 2)[0]
        if r["start"] not in loaded and not (daily and daily <= end):
            break
        held.insert(0, r)
        if r["start"] not in loaded and daily > r["start"] + datetime.timedelta(4):   # only its last days (4: a holiday, a weekend)
            break
    first = held[0]["start"] if held else None
    return {"quarters": [_jsonable(r) for r in held],
            "quarters_from": first and (first if first in loaded else max(first, daily)).isoformat()}


TRADES_SHOWN = 150   # per quarter


def _load_insider_trades(sym):
    """Each buy and sale on the market in this quarter and the 7 before it, newest first. A person's sales of one day
    are one trade here: a filing lists every price they were done at."""
    t = _db_rows("SELECT cik FROM tickers WHERE symbol = %s", (sym,))
    if not t or not t[0]["cik"]:
        return []
    rows = ownership.trades_today([_jsonable(r) for r in _db_rows(
        """SELECT quarter, owner_name, relationship, code, trade_date, shares, value, accession FROM (
             SELECT date_trunc('quarter', trade_date)::date AS quarter, owner_name, max(relationship) AS relationship, code,
                    trade_date, sum(shares) AS shares, sum(value) AS value, max(accession) AS accession,
                    row_number() OVER (PARTITION BY date_trunc('quarter', trade_date)
                                       ORDER BY trade_date DESC, sum(value) DESC NULLS LAST, owner_name) AS n
             FROM insider_trades WHERE issuer_cik = %s AND code IN ('P', 'S')
               AND trade_date >= date_trunc('quarter', CURRENT_DATE) - interval '21 months' AND trade_date <= CURRENT_DATE
             GROUP BY owner_name, code, trade_date) x
           WHERE n <= %s ORDER BY quarter DESC, n""", (t[0]["cik"], TRADES_SHOWN))], _splits(sym))
    return [{**{k: v for k, v in r.items() if k != "accession"}, "url": ownership.filing_url(t[0]["cik"], r["accession"])} for r in rows]


@app.route("/api/stock/<sym>/insider-trades")
def api_stock_insider_trades(sym):
    sym = valid_symbol(sym).upper()
    try:
        return json_response({"trades": cached(f"instrades:{sym}", 1800, lambda: _load_insider_trades(sym))}, 900)
    except Exception as e:
        return error_response(e)


def _splits(sym):
    def load():
        ls = _db_rows("SELECT splits FROM price_long WHERE symbol = %s", (sym,))
        pr = _db_rows("SELECT split_date, split_factor FROM company_profile WHERE symbol = %s", (sym,))
        return forecast.all_splits(ls[0]["splits"] if ls else None, pr[0] if pr else None)
    return cached(f"splits:{sym}", 1800, load)


MUTUAL_RE = re.compile(r"^[A-Z]{4}X$")   # every US mutual fund: five letters, the last an X


def _load_mutual(sym):
    """A mutual fund, which is not among our tickers: its name and price from Yahoo. None for anything else."""
    if not MUTUAL_RE.match(sym):
        return None
    q = ((yahoo_get("/v7/finance/quote", {"symbols": sym}, crumb=True, timeout=8).get("quoteResponse") or {}).get("result") or [{}])[0]
    if q.get("quoteType") not in ("MUTUALFUND", "MONEYMARKET"):
        return None
    of = {"price": "regularMarketPrice", "change": "regularMarketChange", "change_pct": "regularMarketChangePercent",
          "prev_close": "regularMarketPreviousClose", "high_52w": "fiftyTwoWeekHigh", "low_52w": "fiftyTwoWeekLow", "dividend_yield": "dividendYield"}
    # steady: a money market fund, always $1 a share
    return {"symbol": sym, "name": q.get("longName") or q.get("shortName") or sym, "exchange": None, "active": True, "is_etf": True, "mutual": True,
            "steady": q["quoteType"] == "MONEYMARKET", "sector": None, "sec_sector": None, "industry": None, "fundamentals": None, "ratios": {},
            "financials": [], "insiders": [], "institutions": None, "peers": [], "quote": {k: _yraw(q.get(v)) for k, v in of.items()}}


def _load_stock(sym):
    rows = _db_rows("""SELECT t.symbol, t.name, t.exchange, t.is_etf, t.sector, t.sec_sector, t.industry,
                              t.cik, t.active
                       FROM tickers t WHERE t.symbol = %s""", (sym,))
    if not rows:
        return _load_mutual(sym)
    out = _jsonable(rows[0])
    cik = out.pop("cik")
    q = _db_rows("SELECT * FROM quotes WHERE symbol = %s", (sym,))
    out["quote"] = _jsonable(q[0]) if q else None
    out["quote"] and out["quote"].pop("symbol", None)
    out["fundamentals"], out["ratios"], out["financials"], out["insiders"] = None, {}, [], []
    if cik:
        f = _db_rows("SELECT * FROM fundamentals WHERE cik = %s", (cik,))
        # a foreign company that stopped filing dollar statements (Toyota: 2013) must not show its last ones as today's
        stale = bool(f and out.get("active") and f[0]["period_end"] and (datetime.date.today() - f[0]["period_end"]).days > 550)
        if f and not stale:
            f = _jsonable(f[0])
            f.pop("cik", None)
            out["fundamentals"] = f
            out["ratios"] = _price_ratios(out["quote"] or {}, f)
        out["financials"] = [] if stale else [_jsonable(r) for r in _db_rows(
            f"SELECT {FIN_FIELDS} FROM financials WHERE cik = %s "
            "ORDER BY period_type, period_end DESC", (cik,))]
        out["financials"] = forecast.restate(out["financials"], _splits(sym), (out["quote"] or {}).get("shares_out"))
        out["insiders"] = ownership.trades_today([_jsonable(r) for r in _db_rows(
            """SELECT owner_name, relationship, trade_date, filed_date, code, acquired,
                      shares, price, value, shares_after
               FROM insider_trades WHERE issuer_cik = %s
               ORDER BY trade_date DESC NULLS LAST, accession DESC, seq LIMIT 100""", (cik,))], _splits(sym))
        out["insider_summary"] = _insider_summary(cik)
    try:
        out["institutions"] = _load_institutions(sym)
    except Exception as e:  # never break the page over this section
        print(f"[inst] {sym}: {type(e).__name__}: {e}", flush=True)
        out["institutions"] = None
    try:
        out["peers"] = [{k: v for k, v in p.items() if k != "cik"} for p in _load_peers(sym, out.get("is_etf"))]
    except Exception as e:
        print(f"[peers] {sym}: {type(e).__name__}: {e}", flush=True)
        out["peers"] = []
    if not out["is_etf"]:
        try:
            out["analysts"] = cached(f"analysts:{sym}", 3600, lambda: _load_analysts(sym))
        except Exception as e:
            print(f"[analysts] {sym}: {type(e).__name__}: {e}", flush=True)
            out["analysts"] = None
    return out


@app.route("/api/stock/<sym>")
def api_stock(sym):
    """Everything the stock page needs: profile, latest quote snapshot,
    fundamentals + ratios, financial statements and recent insider trades."""
    if not valid_symbol(sym):
        abort(400)
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    sym = sym.upper()
    try:
        row = cached(f"stock:{sym}", 60, lambda: _load_stock(sym))
    except Exception as e:
        return jsonify({"error": type(e).__name__}), 500
    if row is None:
        return jsonify({"error": "unknown symbol"}), 404
    if not row.get("is_etf"):
        row = dict(row, peer_margins=_safe(_peer_margins, sym, row.get("industry"), row.get("sector")))
    return per_viewer(json_response(_stock_for_viewer(row), 60), 60)


@app.route("/api/stock/<sym>/ownership")
@require_feature("ownership_full")
def api_stock_ownership(sym):
    """Keyn Unlocked: every insider trade we hold, what each insider sold and kept over the past year, and
    every fund that owns the stock with its change in the quarter (those that sold out too)."""
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"own:{sym}", 3600, lambda: _load_ownership(sym))
    except Exception as e:
        return error_response(e)
    if out is None:
        return jsonify({"error": "not available"}), 404
    return per_viewer(json_response(out, 900), 900)


def _quarter_ends(last, n):
    out, q = [], last
    for _ in range(n):
        out.append(q)
        q = datetime.date(q.year, (q.month - 1) // 3 * 3 + 1, 1) - datetime.timedelta(1)
    return out[::-1]


def _load_ownership(sym):
    t = _db_rows("SELECT cik FROM tickers WHERE symbol = %s", (sym,))
    if not t:
        return None
    out = {"symbol": sym, "insiders": [], "stakes": [], "holders": [], "closed": []}
    if t[0]["cik"]:
        rows = ownership.trades_today([_jsonable(r) for r in _db_rows(
            """SELECT owner_name, relationship, trade_date, filed_date, code, acquired,
                      shares, price, value, shares_after, direct, accession, seq
               FROM insider_trades WHERE issuer_cik = %s
               ORDER BY trade_date DESC NULLS LAST, accession DESC, seq LIMIT 1000""", (t[0]["cik"],))], _splits(sym))
        out["stakes"] = ownership.stakes(rows)
        out["insiders"] = [{**{k: v for k, v in r.items() if k not in ("direct", "accession", "seq")},
                            "url": ownership.filing_url(t[0]["cik"], r["accession"])} for r in rows]
    d = _funds(sym)
    if d:
        out["holders"], out["closed"] = d["list"][:300], d["closed"][:100]
        out["period"], out["prev_period"] = d["period"], d["prev_period"]
    return out


def _stock_for_viewer(row):
    """The stock payload trimmed to the viewer's plan: free users get FREE_HISTORY_YEARS of
    statements and the ownership summaries; the full tables stay on the server."""
    from features.plans import FREE_HISTORY_YEARS
    row = dict(row)
    fins = row.get("financials") or []
    if viewer_has("full_history"):
        row["history"] = {"full": True, "years": None, "hidden": 0}
    else:
        n = {"A": FREE_HISTORY_YEARS, "Q": FREE_HISTORY_YEARS * 4}   # the newest 5 annual reports, 20 quarters
        keep = []
        for pt, k in n.items():
            keep += sorted((r for r in fins if r.get("period_type") == pt),
                           key=lambda r: r.get("period_end") or "", reverse=True)[:k]
        row["financials"] = keep
        row["history"] = {"full": False, "years": FREE_HISTORY_YEARS, "hidden": len(fins) - len(keep)}
    if not viewer_has("ownership_full"):
        row["ownership_locked"] = True
        row["insiders"] = []
        if row.get("institutions"):
            row["institutions"] = dict(row["institutions"], top=None)
    return row


def _peer_margins(sym, industry, sector):
    """Median gross / operating / net margin (TTM) of companies worth $300M+ in the
    same industry, or the sector when the industry has fewer than 5 to compare."""
    import statistics
    u = _universe()["rows"]
    for col, val, label in (("industry", industry, _nice_industry(industry) if industry else None),
                            ("sector", sector, sector)):
        if not val:
            continue
        grp = [r for r in u if r[col] == val and r["symbol"] != sym and r["market_cap"] >= 3e8]
        out = {}
        for k in ("gross_margin", "operating_margin", "net_margin"):
            vals = [r[k] for r in grp if r[k] is not None and -5 < r[k] < 1.5]
            out[k] = statistics.median(vals) if len(vals) >= 5 else None
        if out["net_margin"] is not None:
            return dict(out, group=label, kind=col, count=len(grp))
    return None


def _yraw(v):
    return v.get("raw") if isinstance(v, dict) else v


@app.route("/api/stock/<sym>/live")
def api_stock_live(sym):
    """Fresh quote incl. pre/after-hours and day range (Yahoo v7)."""
    sym = valid_symbol(sym).upper()
    if sym == KEYN_SYM:
        try:
            return json_response(_keyn_live_quote(), 20)
        except Exception as e:
            return error_response(e)

    def load():
        res = (yahoo_get("/v7/finance/quote", {"symbols": sym}, crumb=True, timeout=8)
               .get("quoteResponse") or {}).get("result") or []
        if not res:
            raise UpstreamError("no quote", 404)
        q = res[0]
        keys = {"price": "regularMarketPrice", "change": "regularMarketChange",
                "changePct": "regularMarketChangePercent", "prevClose": "regularMarketPreviousClose",
                "open": "regularMarketOpen", "dayHigh": "regularMarketDayHigh",
                "dayLow": "regularMarketDayLow", "volume": "regularMarketVolume",
                "avgVolume": "averageDailyVolume3Month", "high52": "fiftyTwoWeekHigh",
                "low52": "fiftyTwoWeekLow", "marketCap": "marketCap", "time": "regularMarketTime",
                "state": "marketState", "prePrice": "preMarketPrice", "preChange": "preMarketChange",
                "prePct": "preMarketChangePercent", "preTime": "preMarketTime",
                "postPrice": "postMarketPrice", "postChange": "postMarketChange",
                "postPct": "postMarketChangePercent", "postTime": "postMarketTime",
                "currency": "currency", "exchange": "fullExchangeName", "type": "quoteType",
                "tz": "exchangeTimezoneName"}
        out = {k: q.get(v) for k, v in keys.items()}
        out["name"] = q.get("longName") or q.get("shortName") or sym
        return out
    try:
        return json_response(cached(f"live:{sym}", 20, load), 20)
    except Exception as e:
        return error_response(e)


# ── Keyn Score (research/score → data/score.json) ───────────────────────────
_score = {"mtime": 0, "data": None}
_score_lock = threading.Lock()


def _score_data():
    fp = os.path.join(ROOT, "data", "score.json")
    try:
        mt = os.path.getmtime(fp)
    except OSError:
        return None
    with _score_lock:
        if mt != _score["mtime"]:
            import json
            with open(fp) as f:
                _score.update(mtime=mt, data=json.load(f))
        return _score["data"]


@app.route("/api/score/<sym>")
def api_score(sym):
    sym = valid_symbol(sym).upper()
    d = _score_data()
    st = d and d["stocks"].get(sym)
    if not st:
        return jsonify({"error": "no score"}), 404
    # only the 1–10 rating is public: the points behind it, and what they can be worked out from, stay here
    out = {k: v for k, v in d.items() if k not in ("stocks", "base", "base_as_of", "past", "points")}
    out.update({k: v for k, v in st.items() if k not in ("n", "nr", "p", "c", "g")})
    if (d.get("past") or {}).get(sym):
        out["h"] = d["past"][sym]   # past ratings (research/score/history.py)
    return json_response(out, 3600)


# ── Keyn Top Rated index: stocks rated Strong Buy, held to 7, by market value ─
# History before the live start is a backtest (research/score/index_backtest.py,
# month-end ratings, no look-ahead); after it, jobs/keyn_index.py extends it nightly.

INDEX_FILE = os.path.join(ROOT, "data", "keyn_index.json")
_index_file = {"mtime": None, "data": None}


def _index_backtest():
    m = os.path.getmtime(INDEX_FILE)
    if _index_file["mtime"] != m:
        with open(INDEX_FILE) as f:
            _index_file["data"] = json.load(f)
        _index_file["mtime"] = m
    return _index_file["data"]


def _index_holdings(live_from, live=True):
    """Current members as of the latest rebuild, with weights drifted by price
    since. Before the nightly job has built one from the site's ratings, they are worked out now
    from the current ratings, so the list never shows the backtest's picks."""
    if not db.enabled():
        return [], None
    rows = _db_rows("""
        WITH p AS (SELECT * FROM keyn_index_portfolios
                    WHERE formed = (SELECT max(formed) FROM keyn_index_portfolios) AND formed > %s)
        SELECT p.symbol, p.weight, p.score, p.formed,
               (SELECT close FROM price_daily d WHERE d.symbol = p.symbol AND d.day <= p.formed
                 ORDER BY day DESC LIMIT 1) AS p0,
               (SELECT close FROM price_daily d WHERE d.symbol = p.symbol
                 ORDER BY day DESC LIMIT 1) AS p1
        FROM p""", (datetime.date.fromisoformat(live_from),)) if live else []
    if rows:
        formed = rows[0]["formed"].isoformat()
    else:
        from jobs.keyn_index import _build
        with db.pool().connection() as conn:
            rows = [{"symbol": sym, "score": sc, "weight": w, "p0": None, "p1": None}
                    for sym, sc, w in _build(conn, datetime.date.today())]
        formed = datetime.date.today().isoformat()
    q = {r["symbol"]: r for r in _db_rows(
        "SELECT t.symbol, t.name, q.price, q.change_pct FROM tickers t LEFT JOIN quotes q USING (symbol) "
        "WHERE t.symbol = ANY(%s)", ([r["symbol"] for r in rows],))}
    out = []
    for r in rows:
        g = (r["p1"] / r["p0"]) if r["p0"] and r["p1"] else 1.0
        if not 1 / 1.6 < g < 1.6:   # likely an unadjusted split: keep the formation weight
            g = 1.0
        x = q.get(r["symbol"]) or {}
        out.append({"symbol": r["symbol"], "name": x.get("name"), "w": r["weight"] * g, "score": r["score"],
                    "price": x.get("price"), "chg": x.get("change_pct")})
    return out, formed


def _index_stats(dates, idx, spy):
    def cagr(a):
        yrs = (datetime.date.fromisoformat(dates[-1]) - datetime.date.fromisoformat(dates[0])).days / 365.25
        return (a[-1] / a[0]) ** (1 / yrs) - 1 if yrs > 0 else None
    peak, mdd = idx[0], 0.0
    for v in idx:
        peak = max(peak, v)
        mdd = min(mdd, v / peak - 1)
    return {"total": idx[-1] / idx[0] - 1, "spy_total": spy[-1] / spy[0] - 1,
            "cagr": cagr(idx), "spy_cagr": cagr(spy), "max_dd": mdd}


_index_sync = {"lock": threading.Lock(), "tried": None}


def _index_live_in_step(bt):
    """True when the stored live days continue this backtest. A deploy that changes the backtest
    (new method or start) leaves days computed the old way until the nightly job reruns; joined
    to the new backtest they show a jump that never happened. Then the live stretch is recomputed
    here, once per backtest file; if that fails, live days are left out rather than shown wrong."""
    start = datetime.date.fromisoformat(bt["dates"][-1])

    def ok():
        r = _db_rows("SELECT level FROM keyn_index_daily WHERE day = %s", (start,))
        return bool(r) and abs(r[0]["level"] / bt["index"][-1] - 1) < 1e-6
    if ok():
        return True
    with _index_sync["lock"]:
        if ok():
            return True
        if _index_sync["tried"] != _index_file["mtime"]:
            _index_sync["tried"] = _index_file["mtime"]
            try:
                from jobs import keyn_index
                with db.pool().connection() as conn:
                    keyn_index.run(conn)
            except Exception:
                log.exception("Keyn index: live recompute failed")
        return ok()


def _index_payload():
    bt = _index_backtest()
    dates, idx, spy = list(bt["dates"]), list(bt["index"]), list(bt["spy"])
    live_from = bt["dates"][-1]
    live = db.enabled() and _index_live_in_step(bt)
    if live:
        for r in _db_rows("SELECT day, level, spy FROM keyn_index_daily WHERE day > %s ORDER BY day",
                          (datetime.date.fromisoformat(live_from),)):
            dates.append(r["day"].isoformat())
            idx.append(round(r["level"], 3))
            spy.append(round(r["spy"], 3))
    hold, formed = _index_holdings(live_from, live)
    tot = sum(h["w"] for h in hold) or 1
    for h in hold:
        h["w"] = round(h["w"] / tot, 6)
    hold.sort(key=lambda h: -h["w"])
    from jobs.keyn_index import MAX_WEIGHT
    return {"dates": dates, "index": idx, "spy": spy, "live_from": live_from, "formed": formed,
            "holdings": hold, "max_weight": MAX_WEIGHT, "stats": _index_stats(dates, idx, spy)}


@app.route("/api/index/keyn")
def api_index_keyn():
    try:
        return json_response(cached("index:keyn", 600, _index_payload), 300)
    except Exception as e:
        return error_response(e)


def _index_trades_payload():
    """The index as a model portfolio (jobs/keyn_index.model_trades): stocks it sold, with the return
    on the shares sold, and stocks it bought, with the holding's shares and average cost now."""
    from jobs.keyn_index import NOTIONAL, MOVE_MIN
    bt = _index_backtest()
    out = {"live_from": bt["dates"][-1], "notional": NOTIONAL, "move_min": MOVE_MIN, "value": None,
           "sold": [], "bought": [], "positions": 0}
    if not db.enabled() or not _index_live_in_step(bt):
        return out
    if not _db_rows("SELECT 1 FROM keyn_index_positions LIMIT 1"):
        # first request after the tables were added: build them now rather than wait for the nightly job
        with _index_sync["lock"]:
            if not _index_sync.get("trades_tried") and not _db_rows("SELECT 1 FROM keyn_index_positions LIMIT 1"):
                _index_sync["trades_tried"] = True
                try:
                    from jobs import keyn_index
                    with db.pool().connection() as conn:
                        keyn_index.run(conn)
                except Exception:
                    log.exception("Keyn index: model portfolio build failed")
    trades = _db_rows("SELECT * FROM keyn_index_trades ORDER BY day DESC, shares * price DESC LIMIT 2000")
    pos = {r["symbol"]: r for r in _db_rows("SELECT * FROM keyn_index_positions")}
    lv = _db_rows("SELECT (SELECT level FROM keyn_index_daily ORDER BY day DESC LIMIT 1) AS last, "
                  "(SELECT level FROM keyn_index_daily WHERE day = %s) AS first",
                  (datetime.date.fromisoformat(out["live_from"]),))[0]
    q = {r["symbol"]: r for r in _db_rows(
        "SELECT t.symbol, t.name, q.price FROM tickers t LEFT JOIN quotes q USING (symbol) WHERE t.symbol = ANY(%s)",
        (sorted({t["symbol"] for t in trades}),))}
    for t in trades:
        x = q.get(t["symbol"]) or {}
        row = {"day": t["day"].isoformat(), "symbol": t["symbol"], "name": (x.get("name") or "").split(" - ")[0],
               "kind": t["kind"], "shares": t["shares"], "price": t["price"], "value": t["shares"] * t["price"],
               "since": t["since"].isoformat()}
        if t["kind"] in ("exit", "trim"):
            row.update(avg_cost=t["avg_cost"], ret=t["price"] / t["avg_cost"] - 1,
                       gain=t["shares"] * (t["price"] - t["avg_cost"]), days=(t["day"] - t["since"]).days)
            out["sold"].append(row)
        else:
            h, now = pos.get(t["symbol"]), x.get("price")
            if h and h["since"] <= t["day"]:          # still held: shares and average cost today
                row.update(held=h["shares"], avg_cost=h["avg_cost"], now=now,
                           ret=now / h["avg_cost"] - 1 if now and h["avg_cost"] else None)
            else:                                     # sold since: as it stood after this buy
                row.update(held=None, shares_after=t["shares_after"], avg_cost=t["avg_cost"])
            out["bought"].append(row)
    out["positions"] = len(pos)
    if lv["last"] and lv["first"]:
        out["value"] = NOTIONAL * lv["last"] / lv["first"]
    return out


@app.route("/api/index/keyn/trades")
def api_index_keyn_trades():
    try:
        return json_response(cached("index:keyn:trades", 600, _index_trades_payload), 300)
    except Exception as e:
        return error_response(e)


NY = __import__("zoneinfo").ZoneInfo("America/New_York")


def _index_live_load():
    hold = cached("index:keyn", 600, _index_payload)["holdings"]
    live = _live_quotes([h["symbol"] for h in hold] + ["SPY"])
    num = den = 0.0
    for h in hold:
        c = (live.get(h["symbol"]) or {}).get("regularMarketChangePercent")
        if c is not None:
            num += h["w"] * c
            den += h["w"]
    spy = live.get("SPY") or {}
    t = spy.get("regularMarketTime")
    if den < 0.8 or t is None or spy.get("regularMarketChangePercent") is None:
        return {"chg": None}
    day = datetime.datetime.fromtimestamp(t, NY).date().isoformat()
    quotes = {s: {"price": q.get("regularMarketPrice"), "chg": q.get("regularMarketChangePercent")}
              for s, q in live.items()}
    return {"day": day, "t": t, "chg": num / den, "spy_chg": spy["regularMarketChangePercent"],
            "state": spy.get("marketState"), "quotes": quotes}


def _index_live():
    """Today's move from live quotes, weighted like the index (one Yahoo fetch a minute, shared)."""
    return cached("index:keyn:live", 55, _index_live_load)


@app.route("/api/index/keyn/live")
def api_index_keyn_live():
    """The page adds it as a point only when the quotes' trading day is after the last stored day."""
    try:
        return json_response(_index_live(), 30)
    except Exception as e:
        return error_response(e)


def _session(day):
    """(open, close) of a regular session as epoch seconds."""
    o = datetime.datetime.combine(day, datetime.time(9, 30), NY)
    return int(o.timestamp()), int(o.timestamp()) + 390 * 60


def _index_tick():
    """Record the index's move once a minute during the regular session, so every visitor
    shares one intraday series rather than each browser fetching ~200 quotes."""
    now = datetime.datetime.now(NY)
    if now.weekday() >= 5:
        return
    op, cl = _session(now.date())
    if not op <= now.timestamp() <= cl + 300:   # a few minutes past 4pm to catch the close
        return
    lv = _index_live()
    if lv.get("chg") is None or lv["day"] != now.date().isoformat():   # holiday: quotes are from an earlier day
        return
    ts = min(int(now.timestamp()) // 60 * 60, cl)
    with db.pool().connection() as conn:
        conn.execute("""INSERT INTO keyn_index_intraday (ts, day, chg, spy_chg) VALUES (to_timestamp(%s), %s, %s, %s)
                        ON CONFLICT (ts) DO UPDATE SET chg = EXCLUDED.chg, spy_chg = EXCLUDED.spy_chg""",
                     (ts, now.date(), lv["chg"], lv["spy_chg"]))
        conn.execute("DELETE FROM keyn_index_intraday WHERE day < %s", (now.date() - datetime.timedelta(days=10),))
    _cache.pop("index:keyn:intraday", None)


def _minute_bars(sym):
    """(previous close, {epoch minute: close}) for the latest session from Yahoo's 1-minute bars."""
    r = yahoo_get(f"/v8/finance/chart/{sym}", {"range": "1d", "interval": "1m"})["chart"]["result"][0]
    closes = (r.get("indicators", {}).get("quote") or [{}])[0].get("close") or []
    return (r["meta"].get("chartPreviousClose") or r["meta"].get("previousClose"),
            {t // 60 * 60: c for t, c in zip(r.get("timestamp") or [], closes) if c})


_backfilled = {"key": None}


def _index_backfill():
    """Rebuild the latest session's minute series from 1-minute bars of the current members, so
    the 1D chart runs from the open even when the sampler started late (a deploy or restart) and
    never mixes two sets of holdings. Runs again whenever the session or the holdings change."""
    hold = cached("index:keyn", 600, _index_payload)["holdings"]
    key = (datetime.datetime.now(NY).date(), tuple(sorted((h["symbol"], h["w"]) for h in hold)))
    top, cum = [], 0.0               # the largest members, 99% of the weight: one request each
    for h in hold:                   # (sorted by weight)
        if cum >= 0.99:
            break
        top.append(h)
        cum += h["w"]
    hold = top
    syms = [h["symbol"] for h in hold]
    if not hold or _backfilled["key"] == key:
        return
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(8) as ex:
        bars = dict(zip(syms + ["SPY"], ex.map(lambda s: _safe(_minute_bars, s), syms + ["SPY"])))
    spy = bars.get("SPY")
    if not spy or not spy[0] or not spy[1]:
        return
    grid = sorted(spy[1])
    day = datetime.datetime.fromtimestamp(grid[0], NY).date()
    op, cl = _session(day)
    grid = [t for t in grid if op <= t <= cl]
    rows, last = [], {}
    for t in grid:
        num = den = 0.0
        for h in hold:
            b = bars.get(h["symbol"])
            if not b or not b[0]:
                continue
            last[h["symbol"]] = b[1].get(t, last.get(h["symbol"], b[0]))   # not traded yet: unchanged
            num += h["w"] * (last[h["symbol"]] / b[0] - 1)
            den += h["w"]
        sp = spy[1][t]
        if den >= 0.8 and sp:
            rows.append((t, day, num / den * 100, (sp / spy[0] - 1) * 100))
    if len(rows) < 2:
        return
    with db.pool().connection() as conn:
        conn.execute("DELETE FROM keyn_index_intraday WHERE day = %s", (day,))
        conn.cursor().executemany("INSERT INTO keyn_index_intraday (ts, day, chg, spy_chg) "
                                  "VALUES (to_timestamp(%s), %s, %s, %s) ON CONFLICT (ts) DO NOTHING", rows)
    for k in ("index:keyn:intraday", "index:keyn:sessions"):
        _cache.pop(k, None)
    _backfilled["key"] = key
    print(f"[index] backfilled {day}: {len(rows)} minutes", flush=True)


def _index_sampler():
    time.sleep(15)
    while True:
        try:
            _index_backfill()
        except Exception as e:
            print(f"[index] intraday backfill failed: {type(e).__name__}: {e}", flush=True)
        try:
            _index_tick()
        except Exception as e:
            print(f"[index] intraday tick failed: {type(e).__name__}: {e}", flush=True)
        time.sleep(60 - time.time() % 60 + 5)   # a few seconds after each minute


if db.enabled() and BACKGROUND:   # one sampler for the whole site: it writes the shared minute series
    threading.Thread(target=_index_sampler, name="index-sampler", daemon=True).start()


def _premarket_runner():
    """Premarket prices on weekday mornings (jobs/premarket.py SLOTS, New York time). A slot runs once,
    within 10 minutes of its time, so a restart mid-morning picks up the next slot instead of catching up."""
    from jobs import premarket
    from jobs.run import run_job
    done = set()
    while True:
        now = datetime.datetime.now(NY)
        for h, m in premarket.SLOTS:
            key = (now.date(), h, m)
            mins = (now.hour * 60 + now.minute) - (h * 60 + m)
            if now.weekday() < 5 and 0 <= mins < 10 and key not in done:
                done.add(key)
                try:
                    run_job("premarket", yahoo_get=yahoo_get)
                except Exception as e:
                    print(f"[premarket] failed: {type(e).__name__}: {e}", flush=True)
        done = {k for k in done if k[0] == now.date()}
        time.sleep(30)


if db.enabled() and BACKGROUND:
    threading.Thread(target=_premarket_runner, name="premarket", daemon=True).start()


def _price_alert_runner():
    """Price alerts set on the Technicals chart (jobs/price_alerts.py), once a minute."""
    from jobs import price_alerts
    while True:
        time.sleep(60 - time.time() % 60)
        try:
            with db.pool().connection() as conn:
                price_alerts.run(conn, _live_quotes, yahoo_get, _splits)
        except Exception as e:
            print(f"[price_alerts] failed: {type(e).__name__}: {e}", flush=True)


if db.enabled() and BACKGROUND:
    threading.Thread(target=_price_alert_runner, name="price-alerts", daemon=True).start()


@app.route("/api/index/keyn/intraday")
def api_index_keyn_intraday():
    """The latest session's minute points: [epoch seconds, index % change, S&P 500 % change]."""
    def load():
        rows = _db_rows("""SELECT extract(epoch FROM ts)::bigint AS t, day, chg, spy_chg FROM keyn_index_intraday
                           WHERE day = (SELECT max(day) FROM keyn_index_intraday) ORDER BY ts""") if db.enabled() else []
        if not rows:
            return {"day": None, "points": []}
        op, cl = _session(rows[0]["day"])
        return {"day": rows[0]["day"].isoformat(), "open": op, "close": cl,
                "points": [[r["t"], round(r["chg"], 4), round(r["spy_chg"], 4)] for r in rows]}
    try:
        return json_response(cached("index:keyn:intraday", 30, load), 30)
    except Exception as e:
        return error_response(e)


# ── The index as a symbol: ^KEYN on the stock page, search and quotes ─────────
# Served from our own data in the shapes Yahoo uses, so stock.html shows it like any index.

KEYN_SYM, KEYN_NAME = "^KEYN", "Keyn Top Rated"


def _close_ts(day):
    return int(datetime.datetime.combine(day, datetime.time(16, 0), NY).timestamp())


def _keyn_daily(spy=False):
    p = cached("index:keyn", 600, _index_payload)
    out = [datetime.date.fromisoformat(d) for d in p["dates"]], p["index"]
    return out + (p["spy"],) if spy else out


def _keyn_sessions():
    """{day: [(epoch seconds, index and S&P 500 % change from the previous close)]} for the stored sessions."""
    def load():
        out = {}
        for r in _db_rows("SELECT day, extract(epoch FROM ts)::bigint AS t, chg, spy_chg FROM keyn_index_intraday ORDER BY ts"):
            out.setdefault(r["day"].isoformat(), []).append((r["t"], r["chg"], r["spy_chg"]))
        return out
    return cached("index:keyn:sessions", 30, load) if db.enabled() else {}


def _keyn_now():
    """The latest level and the session it belongs to."""
    days, lv = _keyn_daily()
    last = days[-1].isoformat()
    try:
        lq = _index_live()
    except Exception:
        lq = {"chg": None}
    sess = _keyn_sessions()
    if lq.get("chg") is not None and lq["day"] > last:
        chg, spy_chg, day, t, state = lq["chg"], lq["spy_chg"], lq["day"], lq["t"], lq.get("state")
    elif sess and max(sess) > last:   # live quotes down: the latest stored minute
        day = max(sess)
        t, chg, spy_chg = sess[day][-1]
        state = None
    else:                             # nothing since the last close
        return {"price": lv[-1], "prev": lv[-2], "day": last, "t": _close_ts(days[-1]),
                "state": lq.get("state") or "CLOSED", "spy_chg": None}
    return {"price": lv[-1] * (1 + chg / 100), "prev": lv[-1], "day": day, "t": t, "state": state,
            "spy_chg": spy_chg}


def _keyn_live_quote():
    days, lv = _keyn_daily()
    now = _keyn_now()
    p, prev = now["price"], now["prev"]
    sess = [prev * (1 + c / 100) for _, c, _ in _keyn_sessions().get(now["day"], [])] + [p]
    year = lv[-252:] + [p]
    return {"price": round(p, 2), "change": round(p - prev, 2), "changePct": (p / prev - 1) * 100,
            "prevClose": round(prev, 2), "open": round(prev, 2), "dayHigh": round(max(sess), 2),
            "dayLow": round(min(sess), 2), "volume": None, "avgVolume": None,
            "high52": round(max(year), 2), "low52": round(min(year), 2), "marketCap": None,
            "time": now["t"], "state": now["state"], "currency": "USD", "exchange": "KEYN",
            "type": "INDEX", "name": KEYN_NAME}


def _keyn_quote():
    q = _keyn_live_quote()
    return {"symbol": KEYN_SYM, "name": KEYN_NAME, "price": q["price"], "change": q["change"],
            "changePct": round(q["changePct"], 4), "prevClose": q["prevClose"], "currency": "USD"}


def _keyn_chart(interval, rng):
    """Yahoo-shaped chart for ^KEYN, with the S&P 500 (SPY, dividends in) as a comparison series
    on the same timestamps, like Yahoo's comparisons."""
    days, lv, sv = _keyn_daily(spy=True)
    now = _keyn_now()
    level, spy = dict(zip(days, lv)), dict(zip(days, sv))
    meta = {"symbol": KEYN_SYM, "currency": "USD", "exchangeTimezoneName": "America/New_York",
            "instrumentType": "INDEX", "dataGranularity": interval, "range": rng,
            "regularMarketPrice": now["price"], "regularMarketTime": now["t"], "previousClose": now["prev"]}
    pts, spy_prev = [], None   # (time, index level, S&P 500 level)
    if rng in ("1d", "5d"):
        sess = _keyn_sessions()
        keep = [d for d in sorted(sess) if d <= now["day"]][-(1 if rng == "1d" else 5):]
        for d in keep:
            dd = datetime.date.fromisoformat(d)
            base = max((x for x in days if x < dd), default=None)
            if base is None:
                continue
            step = 1 if rng == "1d" else 5
            rows = sess[d][::step] + ([sess[d][-1]] if (len(sess[d]) - 1) % step else [])
            if dd in level and rows:   # closed session: ease the minutes onto the official close
                op, cl = _session(dd)
                off = (level[dd] / level[base] - 1) * 100 - rows[-1][1]
                soff = (spy[dd] / spy[base] - 1) * 100 - rows[-1][2]
                f = lambda t: min(1, max(0, (t - op) / (cl - op)))
                rows = [(t, c + off * f(t), sc + soff * f(t)) for t, c, sc in rows]
            pts += [(t, level[base] * (1 + c / 100), spy[base] * (1 + sc / 100)) for t, c, sc in rows]
            spy_prev = spy[base]
        if rng == "1d":
            meta["chartPreviousClose"] = now["prev"]
            if keep and keep[-1] != now["day"]:
                pts = []
    if rng not in ("1d", "5d") or (rng == "5d" and len(pts) < 2):
        today = datetime.date.fromisoformat(now["day"])
        start = (datetime.date(today.year, 1, 1) - datetime.timedelta(days=1) if rng == "ytd"
                 else days[0] if rng == "max" else today - datetime.timedelta(days=CHART_DAYS.get(rng, 366)))
        daily = [(d, v, spy[d]) for d, v in zip(days, lv) if d >= start]
        if interval in ("1wk", "1mo"):   # the last close of each week or month
            key = (lambda d: d.isocalendar()[:2]) if interval == "1wk" else (lambda d: (d.year, d.month))
            daily = [x for i, x in enumerate(daily) if i == len(daily) - 1 or key(daily[i + 1][0]) != key(x[0])]
        pts = [(_close_ts(d), v, sp) for d, v, sp in daily]
        if now["day"] > days[-1].isoformat():
            pts.append((now["t"], now["price"], sv[-1] * (1 + (now["spy_chg"] or 0) / 100)))
    if len(pts) < 2:
        return {"chart": {"error": None, "result": [{"meta": meta, "timestamp": [], "indicators": {"quote": [{}]}}]}}
    return {"chart": {"error": None, "result": [{
        "meta": meta, "timestamp": [t for t, _, _ in pts],
        "indicators": {"quote": [{"close": [round(v, 3) for _, v, _ in pts], "volume": [0] * len(pts)}]},
        "comparisons": [{"symbol": "SPY", "name": "S&P 500", "previousClose": spy_prev,
                         "close": [round(x, 3) for _, _, x in pts]}]}]}}


# ── Ratings: Keyn Score, technical rating, Wall Street, factor grades ─────────

GRADES = ["F", "D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"]
GRADE_KEYS = [("Valuation", "Valuation"), ("Growth", "Growth"),
              ("Profitability", "Profitability"), ("Momentum", "Momentum"), ("Revisions", None)]
# score.json before v3 named the groups differently
_GRADE_OLD = {"Growth": "Growth & Earnings", "Momentum": "Price Momentum"}
_grades = {"mtime": None, "data": None}
_sector_of = {}
_grades_lock = threading.Lock()


def _grade_val(st, key):
    if not key:
        return (st.get("k") or {}).get("est")
    g = st.get("g") or {}
    return g.get(key, g.get(_GRADE_OLD.get(key)))


def _grade_ranks():
    """{sector: {grade name: sorted values}} over every scored stock, rebuilt when score.json changes. By the SEC code's
    sector: score.json's sections are percentiles within it."""
    d = _score_data()
    if not d:
        return None
    with _grades_lock:
        if _grades["mtime"] != _score["mtime"]:
            rows = _db_rows("SELECT symbol, sector, sec_sector FROM tickers WHERE sector IS NOT NULL")
            _sector_of.clear()
            _sector_of.update((r["symbol"], r["sector"]) for r in rows)
            sectors = {r["symbol"]: r["sec_sector"] for r in rows}
            by = {}
            for sym, st in d["stocks"].items():
                sec = sectors.get(sym)
                for name, key in GRADE_KEYS if sec else ():
                    v = _grade_val(st, key)
                    if v is not None:
                        by.setdefault(sec, {}).setdefault(name, []).append(v)
            for g in by.values():
                for v in g.values():
                    v.sort()
            _grades.update(mtime=_score["mtime"], data=by)
        return _grades["data"]


def _grades_for(sym, sector):
    st = ((_score_data() or {}).get("stocks") or {}).get(sym)
    ranks = sector and st and (_grade_ranks() or {}).get(sector)
    if not ranks:
        return None
    import bisect
    rows = []
    for name, key in GRADE_KEYS:
        v, ref = _grade_val(st, key), ranks.get(name) or []
        if v is None or len(ref) < 20:
            continue
        p = (bisect.bisect_left(ref, v) + bisect.bisect_right(ref, v)) / 2 / len(ref)
        rows.append({"name": name, "grade": GRADES[min(12, int(p * 13))], "pct": round(p, 3)})
    return {"sector": sector, "rows": rows} if rows else None


def _technical_db(sym):
    """The nightly rating from jobs/technicals.py, or None if missing or more than a week old."""
    r = _db_rows("SELECT day, rating, label, parts, raw FROM technical_ratings "
                 "WHERE symbol = %s AND day >= CURRENT_DATE - 7", (sym,))
    if not r:
        return None
    r = r[0]
    hist = _db_rows("SELECT day, rating FROM technical_history WHERE symbol = %s ORDER BY day", (sym,))
    return {"rating": round(r["rating"], 2), "label": r["label"], "parts": r["parts"], "raw": r["raw"],
            "as_of": r["day"].isoformat(), "history": [[h["day"].isoformat(), round(h["rating"], 2)] for h in hist],
            "backtest": technical.ref()["backtest"]}


def _technical(sym):
    """Technical rating now, its parts, and its daily history for the last year: the stored nightly
    rating when there is one, else computed from live Yahoo bars (new listings, first deploy)."""
    if db.enabled():
        try:
            got = cached(f"techdb:{sym}", 1800, lambda: _technical_db(sym))
            if got:
                return got
        except Exception as e:
            print(f"[technical db] {sym}: {type(e).__name__}: {e}", flush=True)

    def bars(s):
        """Yahoo daily bars -> (days, closes, adjusted closes); 5 years so a year of ratings has its lookback."""
        d = yahoo_get(f"/v8/finance/chart/{s}", {"range": "5y", "interval": "1d"}, timeout=10)
        r = ((d.get("chart") or {}).get("result") or [None])[0] or {}
        ind = r.get("indicators") or {}
        c = ((ind.get("quote") or [{}])[0] or {}).get("close") or []
        a = ((ind.get("adjclose") or [{}])[0] or {}).get("adjclose") or c
        rows = [(datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date().isoformat(), x, y)
                for t, x, y in zip(r.get("timestamp") or [], c, a) if x and y]
        return tuple(list(z) for z in zip(*rows)) if rows else ([], [], [])

    def load():
        days, c, a = bars(sym)
        if len(c) < technical.YEAR + 2:
            return None
        spy = cached("tech:SPY:bench", 3 * 3600, lambda: technical.benchmark(*bars("SPY")))
        ser = technical.series(c, a, [spy.get(d) for d in days])
        if not ser or ser[-1][0] < len(c) - 5:   # SPY's bars lag the stock's by more than a few days
            return None
        i, now = ser[-1]
        return {**now, "as_of": days[i], "history": [[days[j], res["rating"]] for j, res in ser],
                "backtest": technical.ref()["backtest"]}
    return cached(f"tech:{sym}", 3 * 3600, load)


KEYN_GROUP = {"Strong Buy": "Strong Buy", "Buy": "Buy or better", "Hold": "Hold",
              "Sell": "Sell or worse", "Strong Sell": "Strong Sell"}
_kbt = {"mtime": None, "data": None}


def _keyn_backtest():
    fp = os.path.join(ROOT, "data", "keyn_backtest.json")
    mt = os.path.getmtime(fp)
    if _kbt["mtime"] != mt:
        import json
        with open(fp) as f:
            _kbt.update(mtime=mt, data=json.load(f))
    return _kbt["data"]


def _sector_rank(sym, sector):
    """(rank, count) of the stock's Keyn percentile among scored stocks in its sector; 1 = best."""
    stocks = ((_score_data() or {}).get("stocks")) or {}
    me = (stocks.get(sym) or {}).get("p")
    if me is None or not sector:
        return None
    _grade_ranks()   # builds the sector map
    peers = [st["p"] for t, st in stocks.items() if st.get("p") is not None and _sector_of.get(t) == sector]
    return (1 + sum(p > me for p in peers), len(peers)) if len(peers) >= 10 else None


def _load_ratings(sym):
    out = {"keyn": None, "technical": None, "wall_street": None, "grades": None}
    d = _score_data()
    st = d and d["stocks"].get(sym)
    if st and st.get("s"):
        lab = screener_data.keyn_label(st["s"])
        out["keyn"] = {"score": st["s"], "label": lab, "as_of": d.get("as_of")}
        try:
            bt, grp = _keyn_backtest(), KEYN_GROUP[lab]
            # without "groups" the file was made when Hold was 4 to 7 and Buy 8: only the Strong labels still mean the same
            if "groups" in bt or grp.startswith("Strong"):
                pf = bt["portfolios"]
                # v3 files also hold the fair yardstick for an equal-weight pick: every stock of that size
                keys = [grp, "S&P 500"] + [pf[k] for k in ("peers", "ew") if pf.get(k) in pf["growth"]]
                out["keyn"]["backtest"] = {"group": grp, "period": bt["period"], "cost": pf["cost"], "dates": pf["dates"],
                                           "peers": pf.get("peers"), "ew": pf.get("ew"), "universe": pf.get("universe"),
                                           "growth": {k: pf["growth"][k] for k in keys},
                                           "stats": {k: pf["stats"][k] for k in keys},
                                           "large_capw": (bt.get("large_capw") or {}).get(grp),
                                           "hold": (pf.get("hold") or {}).get(grp),
                                           "large_ew": (bt.get("large_ew") or {}).get(grp)}
            # how stocks of this score and size did over the next 12 months
            cell = (bt.get("by_score_tier") or {}).get(st.get("z") or "", {}).get(str(st["s"]))
            if cell:
                out["keyn"]["outlook"] = {"tier": st["z"], **cell}
        except (OSError, KeyError, ValueError) as e:
            print(f"[keyn backtest] {type(e).__name__}: {e}", flush=True)
        lv = (d.get("failure") or {}).get(st.get("f") or "")
        if lv:
            out["keyn"]["failure"] = {"level": st["f"], "rate": lv["failed"]}
    try:
        out["technical"] = _technical(sym)
    except Exception as e:
        print(f"[technical] {sym}: {type(e).__name__}: {e}", flush=True)
    if db.enabled():
        try:
            an = cached(f"analysts:{sym}", 3600, lambda: _load_analysts(sym))
            c = (an or {}).get("consensus") or {}
            if c.get("rating_mean"):
                r = round(6 - c["rating_mean"], 2)
                # those who rate it; c["analysts"] counts the ones with a price target
                raters = sum(c.get(k) or 0 for k in ("strong_buy", "buy", "hold", "sell", "strong_sell"))
                out["wall_street"] = {"rating": r, "label": technical.label(r), "analysts": raters or c.get("analysts")}
        except Exception as e:
            print(f"[ratings] {sym}: {type(e).__name__}: {e}", flush=True)
        try:
            t = _db_rows("SELECT sector, sec_sector FROM tickers WHERE symbol = %s", (sym,))
            sec = t and t[0]["sector"]
            out["grades"] = _grades_for(sym, t and t[0]["sec_sector"])
            rk = out["keyn"] and _sector_rank(sym, sec)
            if rk:
                out["keyn"]["rank"] = {"n": rk[0], "of": rk[1], "sector": sec}
        except Exception as e:
            print(f"[grades] {sym}: {type(e).__name__}: {e}", flush=True)
    return out


@app.route("/api/stock/<sym>/ratings")
def api_stock_ratings(sym):
    sym = valid_symbol(sym).upper()
    try:
        out = cached(f"ratings:{sym}", 1800, lambda: _load_ratings(sym))
    except Exception as e:
        return error_response(e)
    if not any(out.values()):
        return jsonify({"error": "not available"}), 404
    return json_response(out, 900)


def _daily_bars(sym):
    """Five years of daily bars as columns {t, o, h, l, c, v, a}: Yahoo, else stored prices."""
    try:
        d = cached(f"chart:{sym}:1d:5y", 300, lambda: yahoo_get(
            f"/v8/finance/chart/{sym}", {"interval": "1d", "range": "5y"}, timeout=10))
    except Exception:
        d = _chart_from_db(sym, "1d", "5y")
        if not d:
            raise
    r = (((d or {}).get("chart") or {}).get("result") or [None])[0] or {}
    ind = r.get("indicators") or {}
    q = (ind.get("quote") or [{}])[0] or {}
    ts = r.get("timestamp") or []
    col = lambda k: q.get(k) or [None] * len(ts)
    adj = ((ind.get("adjclose") or [{}])[0] or {}).get("adjclose")
    return {"t": ts, "o": col("open"), "h": col("high"), "l": col("low"), "c": col("close"),
            "v": col("volume"), "a": adj or col("close")}


def _technicals(sym):
    bars = _daily_bars(sym)
    bench = None
    if sym != "SPY":
        try:
            bench = _daily_bars("SPY")
        except Exception as e:
            print(f"[technicals] SPY: {type(e).__name__}: {e}", flush=True)
    out = tech_analysis.analyze(bars, bench)
    if not out:
        raise UpstreamError("not enough price history", 404)
    return out


# Candle sizes the Technicals chart offers -> (Yahoo interval, history fetched; None = all of it).
# More is fetched than shown so the 200-bar average is warmed up at the first candle. Hourly bars are
# merged into 4-hour candles; daily candles come from the /technicals series itself.
TX_IV = {"1m": ("1m", "7d"), "5m": ("5m", "1mo"), "15m": ("15m", "60d"), "30m": ("30m", "60d"),
         "1h": ("60m", "1y"), "4h": ("60m", "730d"), "1wk": ("1wk", None), "1mo": ("1mo", None)}
# Ranges each size can show: Yahoo keeps 1-min bars ~30 days, 5 to 30-min bars ~60 days, hourly ~2 years
TX_FIT = {"1m": ("1D", "5D"), "5m": ("1D", "5D"), "15m": ("1D", "5D", "1M"), "30m": ("1D", "5D", "1M"),
          "1h": ("5D", "1M", "3M", "6M"), "4h": ("1M", "3M", "6M", "YTD", "1Y"),
          "1wk": ("6M", "YTD", "1Y", "5Y", "ALL"), "1mo": ("1Y", "5Y", "ALL")}
# Each range's own candle size when none is picked (3M to 1Y default to the daily series)
TX_AUTO = {"1D": "5m", "5D": "15m", "1M": "1h", "5Y": "1wk", "ALL": "1mo"}
# What each range shows, counted back from the latest candle
TX_SHOW = {"1D": ("sessions", 1), "5D": ("sessions", 5), "1M": ("days", 30), "3M": ("days", 91),
           "6M": ("days", 182), "YTD": ("ytd", 0), "1Y": ("days", 365), "5Y": ("days", 1826), "ALL": None}


TX_BEFORE = 600   # candles sent from before the range, to drag the chart back into


def _tech_bars(sym, rng, iv, picked, warm=False):
    interval, fetch = TX_IV[iv]

    def get(yiv):
        # range=max quietly returns quarterly bars, so the full history is asked for by date
        span = {"range": fetch} if fetch else {"period1": "0", "period2": str(int(time.time()))}
        d = yahoo_get(f"/v8/finance/chart/{sym}", {"interval": yiv, "includePrePost": "false", **span}, timeout=10)
        return (((d or {}).get("chart") or {}).get("result") or [None])[0] or {}

    r = get(interval)
    if rng == "ALL" and not picked and iv == "1mo" and len(r.get("timestamp") or []) < 120:
        iv, interval, r = "1wk", "1wk", get("1wk")    # under ten years listed: weekly candles
    ts = r.get("timestamp") or []
    q = ((r.get("indicators") or {}).get("quote") or [{}])[0] or {}
    if len(ts) < 2:
        raise UpstreamError("no price history", 404)
    meta = r.get("meta") or {}
    off = meta.get("gmtoffset") or 0
    session = lambda x: (x + off) // 86400   # exchange-local day number
    intraday = interval.endswith("m")
    # Drop Yahoo's filler candles: the empty closing tick on intraday charts, and the live
    # "today" candle that repeats the current week or month on weekly and monthly charts
    keep = list(range(len(ts)))
    vol, hi, lo = q.get("volume") or [], q.get("high") or [], q.get("low") or []
    if intraday and any(vol):
        keep = [i for i in keep if vol[i] or hi[i] is None or hi[i] != lo[i]]
    elif not intraday and len(ts) > 2:
        period = (lambda x: time.gmtime(x + off)[:2]) if interval == "1mo" else (lambda x: (session(x) + 3) // 7)
        if period(ts[-1]) == period(ts[-2]):
            keep = keep[:-1]
    col = lambda key: [x[i] for i in keep] if (x := q.get(key)) else [None] * len(keep)
    ts, O, H, L, C, V = [ts[i] for i in keep], col("open"), col("high"), col("low"), col("close"), col("volume")
    if iv == "4h":
        ts, O, H, L, C, V = _merge_4h(ts, O, H, L, C, V, session)
    if len(ts) < 2:
        raise UpstreamError("no price history", 404)
    show, k = TX_SHOW[rng], 0
    if show and show[0] == "sessions":
        days = sorted({session(x) for x in ts})
        first = days[-show[1]] if len(days) >= show[1] else days[0]
        k = next(i for i, x in enumerate(ts) if session(x) >= first)
    elif show and show[0] == "ytd":
        year = time.gmtime(ts[-1] + off).tm_year
        k = next(i for i, x in enumerate(ts) if time.gmtime(x + off).tm_year == year)
    elif show:
        k = next(i for i, x in enumerate(ts) if x >= ts[-1] - show[1] * 86400)
    # session VWAP only where it reads cleanly: several candles a session, a month or less shown
    vwap = intraday and iv != "4h" and rng in ("1D", "5D", "1M")
    if warm:
        out = tech_analysis.candles(ts, O, H, L, C, V, k, TX_BEFORE, session if vwap else None)
    else:
        out = tech_analysis.chart_series(ts, O, H, L, C, V, k, session if vwap else None)
    if not out:
        raise UpstreamError("no price history", 404)
    out.update(interval=iv, tz=meta.get("exchangeTimezoneName") or "America/New_York", range=rng)
    return out


def _merge_4h(ts, O, H, L, C, V, session):
    """Hourly bars merged into 4-hour candles counted from each session's first bar."""
    out, start, key = ([], [], [], [], [], []), {}, None
    for x, o, h, l, c, v in zip(ts, O, H, L, C, V):
        if c is None or h is None or l is None:
            continue
        day = session(x)
        b = (day, (x - start.setdefault(day, x)) // 14400)
        if b != key:
            key = b
            for arr, val in zip(out, (x, o if o is not None else c, h, l, c, v or 0)):
                arr.append(val)
        else:
            out[2][-1] = max(out[2][-1], h)
            out[3][-1] = min(out[3][-1], l)
            out[4][-1] = c
            out[5][-1] += v or 0
    return out


@app.route("/api/stock/<sym>/technicals/bars")
@require_feature("technicals")
def api_stock_technicals_bars(sym):
    """Candles of a chosen size, with the chart's studies, for the Technicals chart.
    ?range= picks the window; ?interval= the candle size (default: the range's own); ?warm=1 sends the candles
    alone with some from before the range (the chart works out its own studies; without it, pages loaded earlier)."""
    sym = valid_symbol(sym).upper()
    rng, picked = request.args.get("range", ""), request.args.get("interval", "")
    iv, warm = picked or TX_AUTO.get(rng), request.args.get("warm") == "1"
    if sym == KEYN_SYM or iv not in TX_FIT or rng not in TX_FIT[iv]:
        return jsonify({"error": "not available"}), 404
    ttl = 3600 if iv in ("1wk", "1mo") else 60
    try:
        return per_viewer(json_response(cached(f"txbars:{sym}:{rng}:{iv}:{int(bool(picked))}:{int(warm)}", ttl,
                                               lambda: _tech_bars(sym, rng, iv, bool(picked), warm)), ttl), ttl)
    except Exception as e:
        return error_response(e)


@app.route("/api/stock/<sym>/technicals")
@require_feature("technicals")
def api_stock_technicals(sym):
    """Everything the stock page's Technicals view shows, plus the backtested technical rating."""
    sym = valid_symbol(sym).upper()
    if sym == KEYN_SYM:
        return jsonify({"error": "not available"}), 404
    try:
        out = cached(f"techx:{sym}", 300, lambda: _technicals(sym))
    except Exception as e:
        return error_response(e)
    try:
        rating = _technical(sym)
    except Exception as e:
        print(f"[technical] {sym}: {type(e).__name__}: {e}", flush=True)
        rating = None
    return per_viewer(json_response({**out, "symbol": sym, "rating": rating}, 300), 300)


# ── Screener: every rated stock with its Keyn, Technical, Wall Street ratings and grades ──
def _screen_table():
    def load():
        try:
            res = _moat_all()["res"]
            moat = {}
            for c, r in res.items():
                src = {x["key"]: x.get("verdict") for x in r.get("sources") or []}
                ser = r.get("series") or []
                last = ser[-1] if ser else {}
                then = next((x for x in ser if x.get("fy") == (last.get("fy") or 0) - 3), {})
                moat[c] = {"score": r.get("score"), "level": r.get("level"), "trend": r.get("trend"),
                           "roic": last.get("ret"), "roic_3y_ago": then.get("ret"),
                           "financial": r.get("financial"), **src}
        except Exception:
            log.exception("screener: moat scores unavailable")
            moat = {}
        table = screener_data.build(_db_rows, _score_data() or {}, _grade_ranks() or {}, GRADE_KEYS, _grade_val, moat,
                                    inst_periods=_report_periods())
        if moat and table["n"]:
            _keep_table(table)
        return table
    return cached_swr("screen_table", 600, load)


# The last table, saved in Postgres (table_copy.py): what the pages show for the half minute a restarted
# process needs to build its own. It never enters _cache, so _screen_table() is always a table built by
# this process: the nightly alerts (jobs/screen_alerts.py) must not run on yesterday's.
_last_table = {"table": None, "read_at": 0.0, "saved_at": 0.0}
_last_table_lock = threading.Lock()


def _keep_table(table):
    """Save a freshly built table, at most once an hour, off the request path."""
    with _last_table_lock:
        _last_table.update(table=None, read_at=0.0)   # the process has its own now
        if time.time() - _last_table["saved_at"] < 3600:
            return
        _last_table["saved_at"] = time.time()

    def run():
        try:
            with db.pool().connection() as conn:
                table_copy.save(conn, table)
        except Exception:
            log.exception("screener: saving the table failed")
            _last_table["saved_at"] = 0.0   # the next build tries again
    threading.Thread(target=run, name="save-screen-table", daemon=True).start()


def _saved_table():
    """The table saved before this process started, or None. A miss is not looked up again for a minute."""
    with _last_table_lock:
        if _last_table["table"] is None and time.time() - _last_table["read_at"] > 60:
            _last_table["read_at"] = time.time()
            try:
                with db.pool().connection() as conn:
                    _last_table["table"] = table_copy.load(conn)
            except Exception:
                log.exception("screener: reading the saved table failed")
        return _last_table["table"]


def _screen_table_now():
    """The screener table for a page: this process's own, or just after a deploy the saved copy while the
    build runs in the background. None when there is neither yet."""
    if "screen_table" in _cache:
        return _screen_table()
    table = _saved_table()
    warm_in_background("screen_table", _screen_table)
    return table


def _table_index(t):
    """{symbol: row} of this very table. Rows are ordered by market cap, so another build's don't fit."""
    if "index" not in t:
        t["index"] = {s: i for i, s in enumerate(t["cols"]["symbol"])}
    return t["index"]


def _screener_locked(want):
    """The paid columns (advanced screener) among want that this request's user can't have."""
    from features import plans
    from features.accounts import current_user
    from features.common import ApiError
    paid = [k for k in want if screener_data.is_paid(k)]
    if not paid or not plans.paywall_on():
        return []
    try:
        user = current_user(required=False)
    except ApiError:   # an expired or bad token: the free screener still works
        user = None
    try:
        return [] if plans.user_has(user, "advanced_screener") else paid
    except Exception:
        log.exception("screener: plan check failed")
        return paid


@app.route("/api/screener/data")
def api_screener_data():
    """Columns of the screener table: ?cols=symbol,price,... (symbol and name always included)."""
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    asked = [k for k in (request.args.get("cols") or "").split(",") if k]
    try:
        t = _screen_table_now()
        if t is None or any(k not in t["cols"] for k in asked):   # no copy, or one from before a column was added
            t = _screen_table()
    except Exception as e:
        return error_response(e)
    ttl = 30 if t.get("saved") else 600   # the saved copy is replaced within a minute
    want = [k for k in asked if k in t["cols"]]
    want = list(dict.fromkeys(["symbol", "name"] + want))
    # The advanced screener's columns (all but the free set) go only to users whose plan has them; the rest are named
    # in "locked". Whenever the paywall is on and they were asked for, the answer depends on who asks:
    # private, so a shared cache never hands one user's columns to another.
    from features import plans
    locked = _screener_locked(want)
    per_user = plans.paywall_on() and any(screener_data.is_paid(k) for k in want)
    want = [k for k in want if k not in locked]
    counts = {k: v for k, v in t["counts"].items() if k not in locked} if locked else t["counts"]
    import gzip
    import json
    # not cached per column set: the combinations are unbounded, and gzip of a few columns is fast
    body = gzip.compress(json.dumps({"as_of": t["as_of"], "n": t["n"], "counts": counts, "locked": locked,
                                     "cols": {k: t["cols"][k] for k in want}},
                                    separators=(",", ":"), default=str).encode(), 5)
    if "gzip" in request.headers.get("Accept-Encoding", ""):
        resp = app.response_class(body, mimetype="application/json")
        resp.headers["Content-Encoding"] = "gzip"
        resp.headers["Vary"] = "Accept-Encoding"
    else:
        resp = app.response_class(gzip.decompress(body), mimetype="application/json")
    if per_user:   # withheld columns: not kept at all, so they appear right after an upgrade
        resp.headers["Cache-Control"] = "private, no-store" if locked else f"private, max-age={ttl}"
        resp.headers["Vary"] = ", ".join(filter(None, [resp.headers.get("Vary"), "Authorization"]))
    else:
        resp.headers["Cache-Control"] = f"public, max-age={ttl}"
    return resp


# One stock's row of the screener table, for the stock page's scorecard: the same verdicts the screener
# filters on (valuation, growth, health, risk, moat) and the numbers behind them.
GLANCE_KEYS = ("val_view", "pe_ttm", "pe_fwd", "sector_pe", "ev_sales", "growth_view", "rev_growth", "rev_3y",
               "eps_growth", "profitable", "net_margin", "gross_margin", "roic", "roe", "health", "net_debt",
               "debt_ebitda", "current_ratio", "risk", "vol_1y", "beta_1y", "moat_level", "moat_dir", "moat",
               "mgmt", "div_status", "sector", "pe_avg_5y", "graham_num", "div_years")


@app.route("/api/stock/<sym>/glance")
def api_stock_glance(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        t = _screen_table_now()
        if t is None:
            resp = jsonify({"error": "warming up"})
            resp.headers["Retry-After"] = "5"
            return resp, 503
        at = _table_index(t)
    except Exception as e:
        return error_response(e)
    i = at.get(sym)
    if i is None:
        return jsonify({"error": "not available"}), 404
    out = {k: t["cols"][k][i] for k in GLANCE_KEYS if k in t["cols"] and t["cols"][k][i] is not None}
    out["as_of"] = t["as_of"]
    return json_response(out, 600)


# Compare: every metric of a stock against its industry (industry_compare.py), for Ratios, Statements and Risk.
@app.route("/api/stock/<sym>/compare")
def api_stock_compare(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    import fair_value
    import industry_compare
    def load(ver, at):
        out = industry_compare.for_stock(t, sym, at, _plain_industry)
        i = at.get(sym)
        if i is not None and t["cols"]["sector"][i]:
            peers = {m["key"]: m for g in (out or {}).get("groups", []) for m in g["rows"]}
            fair = fair_value.for_stock({k: v[i] for k, v in t["cols"].items()}, t.get("rates"), peers)
            if fair and fair["models"]:
                out = dict(out or {"symbol": sym, "groups": []}, fair=fair)
        return out
    try:
        t = _screen_table_now()
        if t is None:
            resp = jsonify({"error": "warming up"})
            resp.headers["Retry-After"] = "5"
            return resp, 503
        ver = f"{t['as_of']}:{t['n']}"
        at = _table_index(t)
        out = cached(f"compare:{ver}:{sym}", 600, lambda: load(ver, at))
    except Exception as e:
        log.warning("compare %s: %s: %s", sym, type(e).__name__, e)
        return error_response(e)
    if not out:
        return jsonify({"error": "not available"}), 404
    if out.get("fair") and not viewer_has("forward_pe"):   # a copy: the cached answer serves everyone
        out = dict(out, fair=dict(out["fair"], models=[
            {k: m[k] for k in ("key", "name", "group", "fits")} | {"locked": True} if m["key"] == "pe_fwd" else m
            for m in out["fair"]["models"]]))
    return per_viewer(json_response(out, 600), 600)


# Bulls say, Bears say: the strongest points for and against a company, from figures the page already shows (cases.py)
def _load_cases(sym):
    t = _screen_table_now()
    if t is None:
        return None
    import cases
    import fair_value
    import industry_compare
    at = _table_index(t)
    i = at.get(sym)
    stock = cached(f"stock:{sym}", 60, lambda: _load_stock(sym))
    if i is None or not stock or stock.get("is_etf"):
        return {}
    cols = {k: v[i] for k, v in t["cols"].items()}
    compare = industry_compare.for_stock(t, sym, at, _plain_industry) or {"groups": []}
    compare["fair"] = _safe(fair_value.for_stock, cols, t.get("rates"), {m["key"]: m for g in compare["groups"] for m in g["rows"]}) or {}
    return cases.build(sym, stock, compare,
                       _safe(lambda: cached(f"moat:{sym}", 3600, lambda: _load_moat(sym))), cols,
                       _safe(lambda: cached(f"business:{sym}", 3600, lambda: _load_business(sym))),
                       {"short_interest": _safe(_short_interest, sym)}) or {}


@app.route("/api/stock/<sym>/cases")
def api_stock_cases(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"cases:{sym}", 1800, lambda: _load_cases(sym))
    except Exception as e:
        return error_response(e)
    if out is None:   # the table of every stock is still being built
        _cache.pop(f"cases:{sym}", None)
        resp = jsonify({"error": "warming up"})
        resp.headers["Retry-After"] = "5"
        return resp, 503
    return json_response(out, 900) if out else (jsonify({"error": "not available"}), 404)


# Filings: the company's recent SEC filings (News > Filings), straight from EDGAR (filings.py says what each one is)
def _submissions(name):
    """One of EDGAR's lists of a company's filings, or None when there is none."""
    from jobs.common import SEC_UA
    r = http.get(f"https://data.sec.gov/submissions/{name}", headers={"User-Agent": SEC_UA, "Accept-Encoding": "gzip"}, timeout=8)
    if r.status_code == 404:
        return None
    if not r.ok:
        raise UpstreamError(f"SEC returned {r.status_code}", r.status_code)
    return r.json()


def _cik_before(cik):
    """The SEC number the company filed under before a new parent took its place (jobs/renumbered.py), or None."""
    r = _safe(_db_rows, "SELECT before FROM cik_before WHERE cik = %s AND ok", (cik,))
    return int(r[0]["before"]) if r else None


def _load_filings(sym):
    t = _db_rows("SELECT cik FROM tickers WHERE symbol = %s", (sym,))
    if not t or not t[0]["cik"]:
        return None
    cik = t[0]["cik"]
    d = _submissions(f"CIK{int(cik):010d}.json")
    if d is None:
        return None
    rows, bonds = filings.rows((d.get("filings") or {}).get("recent") or {}, cik)
    old = _cik_before(cik)
    if old and len(rows) < filings.MAX:
        have = {r["url"].split("/")[-2] for r in rows}   # filed under both numbers at once
        past = filings.rows(((_submissions(f"CIK{old:010d}.json") or {}).get("filings") or {}).get("recent") or {}, old)[0]
        rows = sorted(rows + [r for r in past if r["url"].split("/")[-2] not in have], key=lambda r: r["filed"], reverse=True)[:filings.MAX]
    by = sorted({r["by"] for r in rows if r.get("by")})
    names = _safe(_db_rows, "SELECT filer_cik, max(filer_name) AS name FROM inst_filings WHERE filer_cik = ANY(%s) GROUP BY 1", (by,)) if by else []
    return {"symbol": sym, "filings": filings.named(rows, {r["filer_cik"]: r["name"] for r in names or []}), "bonds": bonds,
            "all_url": f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={int(cik):010d}"}


@app.route("/api/stock/<sym>/filings")
def api_stock_filings(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"filings:2:{sym}", 1800, lambda: _load_filings(sym))
    except Exception as e:
        log.warning("filings %s: %s: %s", sym, type(e).__name__, e)
        return error_response(e)
    if not out:
        return jsonify({"error": "not available"}), 404
    return json_response(out, 1800)


def _load_reports(sym):
    """The filing behind each quarter and year of the last ten years (earnings_history.reports), for the links in the tables."""
    t = _db_rows("SELECT cik FROM tickers WHERE symbol = %s", (sym,))
    if not t or not t[0]["cik"]:
        return None
    cik = t[0]["cik"]
    since = (datetime.date.today() - datetime.timedelta(days=366 * 10 + 120)).isoformat()
    out = {"filings": [], "releases": []}
    for c in filter(None, (cik, _cik_before(cik))):
        f = (_submissions(f"CIK{int(c):010d}.json") or {}).get("filings") or {}
        older = [x["name"] for x in f.get("files") or [] if (x.get("filingTo") or "") >= since][:3]   # a big company's list comes in parts
        got = earnings_history.reports([f.get("recent") or {}] + [_safe(_submissions, n) or {} for n in older], c, since)
        for k in out:
            have = {r["url"].split("/")[-2] for r in out[k]}
            out[k] = sorted(out[k] + [r for r in got[k] if r["url"].split("/")[-2] not in have], key=lambda r: r["filed"], reverse=True)
    return out


@app.route("/api/stock/<sym>/reports")
def api_stock_reports(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"reports:{sym}", 6 * 3600, lambda: _load_reports(sym))
    except Exception as e:
        log.warning("reports %s: %s: %s", sym, type(e).__name__, e)
        return error_response(e)
    if not out:
        return jsonify({"error": "not available"}), 404
    return json_response(out, 3600)


@app.route("/api/stock/<sym>/forecast")
def api_stock_forecast(sym):
    """Each analyst firm's latest call and the past year's average price target (forecast.py)."""
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"forecast:{sym}", 3600, lambda: forecast.load(_db_rows, sym))
    except Exception as e:
        log.warning("forecast %s: %s: %s", sym, type(e).__name__, e)
        return error_response(e)
    if not out:
        return jsonify({"error": "not available"}), 404
    return json_response(out, 3600)


# Sections: every data point of a stock against its sector's investable peers, summed up per
# section (factor_sections.py). Rebuilt whenever the screener table is.
def _sections_obj():
    import factor_sections
    return cached_swr("sections", 600, lambda: factor_sections.Sections(_screen_table()))


@app.route("/api/stock/<sym>/sections")
def api_stock_sections(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    if "sections" not in _cache:   # never build the tables on a page load (see api_stock_glance)
        warm_in_background("sections", lambda: _sections_obj())
        resp = jsonify({"error": "warming up"})
        resp.headers["Retry-After"] = "5"
        return resp, 503
    try:
        out = _sections_obj().for_stock(sym)
    except Exception as e:
        return error_response(e)
    if not out:
        return jsonify({"error": "not available"}), 404
    out["as_of"] = _screen_table()["as_of"]
    return json_response(out, 600)


def _eps_rows(hist):
    """The profile's last quarters as leadership.quarters() takes them."""
    return [{"q": datetime.datetime.fromtimestamp(x["period_end"], datetime.timezone.utc).date().isoformat(), "a": x["actual"], "e": x["estimate"]}
            for x in hist if x["period_end"]]


_calendar_pause = 0   # until then the calendar isn't asked: it refused, and every try also renews the Yahoo session


def _earnings_calendar(sym):
    global _calendar_pause
    if time.time() < _calendar_pause:
        return []
    try:
        return earnings_history.parse_calendar(yahoo_get(
            earnings_history.CALENDAR, {"lang": "en-US", "region": "US"}, crumb=True, timeout=5,
            body=earnings_history.calendar_query(sym)))
    except Exception as e:
        _calendar_pause = time.time() + 6 * 3600
        log.warning("earnings calendar %s, not asked again for 6 hours: %s: %s", sym, type(e).__name__, e)
        return []


def _past_earnings(sym, hist, currency):
    """Every past report we can find (earnings_history.py). Each source may be missing; the page still loads."""
    # for companies that report in another currency the calendar mixes it with dollars, with nothing to tell which is which
    cal, kept, filings = _earnings_calendar(sym) if currency in (None, "USD") else [], None, []
    try:
        if db.enabled():
            splits = _splits(sym)
            cal = earnings_history.on_todays_shares(cal, splits)
            p = _db_rows("SELECT earnings FROM company_profile WHERE symbol = %s", (sym,))
            kept = p[0]["earnings"] if p else None
            if currency == "USD":   # filings are stored in dollars; analysts' figures are in the company's own currency
                filings = [_jsonable(r) for r in _db_rows(
                    """SELECT f.period_end, f.fiscal_year, f.fiscal_period, f.net_income, f.eps_diluted, f.shares_out, f.filed
                       FROM financials f JOIN tickers t USING (cik) WHERE t.symbol = %s AND f.period_type = 'Q'""", (sym,))]
                q = _db_rows("SELECT shares_out FROM quotes WHERE symbol = %s", (sym,))
                filings = forecast.restate(filings, splits, q[0]["shares_out"] if q else None)
    except Exception as e:
        cal = []   # without the splits its older figures can be many times too high
        log.warning("past earnings %s: %s: %s", sym, type(e).__name__, e)
    try:
        return earnings_history.past(hist, leadership.quarters(kept, _eps_rows(hist)), cal, filings)
    except Exception as e:   # odd figures from one source must not take the whole profile down
        log.warning("past earnings %s: %s: %s", sym, type(e).__name__, e)
        return [dict(h, filed=None, as_filed=False) for h in hist]


def _dividend_years(sym):
    r = _db_rows("SELECT divs, days, closes FROM price_long WHERE symbol = %s", (sym,)) if db.enabled() else []
    row = r[0] if r else None
    if row is None and "." in sym:   # price_long only has the US listings
        from jobs import longhistory
        row = longhistory.fetch(sym, lambda path, params, **k: yahoo_get(path, params, timeout=8))[1]
        row = row and dict(row, divs=json.loads(row["divs"]))
    return forecast.dividend_years(row["divs"], row["days"], row["closes"], datetime.date.today()) if row else []


def _load_profile(sym):
    """Company profile, earnings history/calendar and extra stats (Yahoo quoteSummary)."""
    d = yahoo_get(f"/v10/finance/quoteSummary/{sym}",
                  {"modules": "assetProfile,summaryProfile,earnings,calendarEvents,"
                              "summaryDetail,defaultKeyStatistics,fundProfile,topHoldings"},
                  crumb=True, timeout=10)
    r = ((d.get("quoteSummary") or {}).get("result") or [None])[0] or {}
    ap = r.get("assetProfile") or r.get("summaryProfile") or {}
    sd, ks = r.get("summaryDetail") or {}, r.get("defaultKeyStatistics") or {}
    ce = (r.get("calendarEvents") or {}).get("earnings") or {}
    ec = (r.get("earnings") or {}).get("earningsChart") or {}
    dates = [_yraw(x) for x in ce.get("earningsDate") or [] if _yraw(x)]
    hist = []
    for q in ec.get("quarterly") or []:
        hist.append({"quarter": q.get("calendarQuarter") or q.get("date"),
                     "fiscal_quarter": q.get("fiscalQuarter"),
                     "period_end": _yraw(q.get("periodEndDate")),
                     "reported": _yraw(q.get("reportedDate")),
                     "actual": _yraw(q.get("actual")), "estimate": _yraw(q.get("estimate"))})
    officers = [{"name": o.get("name"), "title": o.get("title"), "age": o.get("age"),
                 "pay": _yraw(o.get("totalPay"))} for o in (ap.get("companyOfficers") or [])[:10]]
    related = []
    try:
        rec = yahoo_get(f"/v6/finance/recommendationsbysymbol/{sym}", timeout=6)
        res = ((rec.get("finance") or {}).get("result") or [{}])[0]
        related = [x["symbol"] for x in res.get("recommendedSymbols") or [] if x.get("symbol")][:8]
    except Exception:
        pass
    return {
        "profile": {
            "summary": ap.get("longBusinessSummary"), "sector": ap.get("sectorDisp") or ap.get("sector"),
            "industry": ap.get("industryDisp") or ap.get("industry"),
            "employees": ap.get("fullTimeEmployees"), "website": ap.get("website"),
            "city": ap.get("city"), "state": ap.get("state"), "country": ap.get("country"),
            "officers": officers,
        },
        "earnings": {
            "next_date": dates[0] if dates else None,
            "next_end": dates[1] if len(dates) > 1 else None,
            "next_is_estimate": ce.get("isEarningsDateEstimate"),
            "eps_est": _yraw(ce.get("earningsAverage")), "eps_low": _yraw(ce.get("earningsLow")),
            "eps_high": _yraw(ce.get("earningsHigh")), "rev_est": _yraw(ce.get("revenueAverage")),
            "next_quarter": ec.get("currentCalendarQuarter"),
            "currency": (r.get("earnings") or {}).get("financialCurrency"),   # what the company reports in
            "history": hist,   # the last four
            "past": _past_earnings(sym, hist, (r.get("earnings") or {}).get("financialCurrency")),
        },
        "stats": {
            "beta": _yraw(sd.get("beta")) or _yraw(ks.get("beta")),
            "dividend_rate": _yraw(sd.get("dividendRate")),
            "ex_dividend": _yraw(sd.get("exDividendDate")),
            "payout_ratio": _yraw(sd.get("payoutRatio")),
            "float_shares": _yraw(ks.get("floatShares")),
            "short_pct_float": _yraw(ks.get("shortPercentOfFloat")),
            "short_ratio": _yraw(ks.get("shortRatio")),
            "insiders_pct": _yraw(ks.get("heldPercentInsiders")),
            "institutions_pct": _yraw(ks.get("heldPercentInstitutions")),
            "expense_ratio": _yraw(sd.get("expenseRatio")) or _yraw(ks.get("annualReportExpenseRatio")),
            "net_assets": _yraw(sd.get("totalAssets")) or _yraw(ks.get("totalAssets")),
        },
        "dividends": _safe(_dividend_years, sym) or [],
        "related": related,
        "fund": funds.about(r, _yraw),
    }


@app.route("/api/stock/<sym>/profile")
def api_stock_profile(sym):
    sym = valid_symbol(sym).upper()
    try:
        out = cached(f"profile:{sym}", 3600, lambda: _load_profile(sym))
        if not viewer_has("full_history"):
            from features.plans import FREE_HISTORY_YEARS
            past = out["earnings"].get("past") or []   # copies saved before this field existed can still be served
            out = dict(out, earnings=dict(out["earnings"], past=past[-4 * FREE_HISTORY_YEARS:] or None),
                       dividends=(out.get("dividends") or [])[-FREE_HISTORY_YEARS:])
        return per_viewer(json_response(out, 600), 600)
    except Exception as e:
        return error_response(e)


@app.route("/api/stock/<sym>/leaders")
def api_stock_leaders(sym):
    """Who is in charge, whether they founded the company, and how often it missed the expected EPS."""
    sym = valid_symbol(sym).upper()
    try:
        prof = cached(f"profile:{sym}", 3600, lambda: _load_profile(sym))
        row = (_db_rows("""SELECT s.leaders, coalesce(p.founded, s.founded_wd) AS founded
                           FROM tickers t LEFT JOIN sec_events s USING (cik) LEFT JOIN company_profile p USING (symbol)
                           WHERE t.symbol = %s""", (sym,)) or [{}])[0]
    except Exception as e:
        return error_response(e)
    out = leadership.read(sym, prof["profile"]["officers"], row.get("leaders"), row.get("founded"))
    out["eps"] = [{"a": x["actual"], "e": x["estimate"], "l": f"Q{x['quarter'][0]} {x['quarter'][2:]}"}
                  for x in prof["earnings"].get("past") or [h for h in prof["earnings"]["history"] if h["quarter"]] if x["estimate"] is not None][-20:]
    return json_response(out, 3600)


# ── Which ETFs hold the stock ─────────────────────────────────────────────────

def _fund_name(name):
    return re.sub(r",? Series \d+$|\s+-\s+.*$", "", name or "")


def _load_etf_holders(sym):
    """The ETFs that own the most of the stock, and how much of each fund it is. A fund's report is up to five
    months old, so both are brought to today's prices: a holding moves with the stock, its weight with the
    stock against the fund. Checked against SPY and XLK's own files, that lands within 2% of the real weight."""
    rows = _db_rows("""
        WITH h AS (SELECT h.etf, h.weight, h.value, r.period, t.name FROM etf_holdings h
                   JOIN etf_reports r ON r.symbol = h.etf JOIN tickers t ON t.symbol = h.etf WHERE h.symbol = %(s)s),
             x AS (SELECT * FROM h ORDER BY value DESC LIMIT 40)
        SELECT x.*, s0.close AS s0, s1.close AS s1, e0.close AS e0, e1.close AS e1, (SELECT count(*) FROM h) AS n
        FROM x
        LEFT JOIN LATERAL (SELECT close FROM price_daily WHERE symbol = %(s)s AND day <= x.period ORDER BY day DESC LIMIT 1) s0 ON true
        LEFT JOIN LATERAL (SELECT close FROM price_daily WHERE symbol = %(s)s ORDER BY day DESC LIMIT 1) s1 ON true
        LEFT JOIN LATERAL (SELECT close FROM price_daily WHERE symbol = x.etf AND day <= x.period ORDER BY day DESC LIMIT 1) e0 ON true
        LEFT JOIN LATERAL (SELECT close FROM price_daily WHERE symbol = x.etf ORDER BY day DESC LIMIT 1) e1 ON true""", {"s": sym})
    out = []
    for r in rows:
        if funds.BET_FUND.search(r["name"] or ""):
            continue
        moved = r["s1"] / r["s0"] if r["s0"] and r["s1"] else 1
        fund = r["e1"] / r["e0"] if r["e0"] and r["e1"] else None
        out.append({"symbol": r["etf"], "name": _fund_name(r["name"]), "period": r["period"].isoformat(),
                    "weight": round(min(1, r["weight"] * (moved / fund if fund else 1)), 6), "value": round(r["value"] * moved)})
    out = sorted(out, key=lambda x: -x["value"])[:15]
    # each fund's biggest holdings by weight, for a picture of where this one stands among them
    big = {}
    for r in _db_rows("""SELECT etf, symbol, weight, n FROM (SELECT etf, symbol, weight, row_number() OVER (PARTITION BY etf ORDER BY weight DESC, symbol) n
                         FROM etf_holdings WHERE etf = ANY(%s)) q WHERE n <= 26 OR symbol = %s ORDER BY etf, n""", ([x["symbol"] for x in out], sym)):
        if r["n"] <= 26:
            big.setdefault(r["etf"], []).append(round(r["weight"], 5))
        if r["symbol"] == sym:
            next(x for x in out if x["symbol"] == r["etf"])["rank"] = r["n"]
    for x in out:
        x["big"] = big.get(x["symbol"], [])
    return {"n": rows[0]["n"] if rows else 0, "etfs": out}


@app.route("/api/stock/<sym>/etfs")
def api_stock_etfs(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        return json_response(cached(f"etfs:{sym}", 3600, lambda: _load_etf_holders(sym)), 3600)
    except Exception as e:
        return error_response(e)


# ── What is like it: the panel beside the Technicals chart ───────────────────

SIMILAR_N = 8


def _etf_name(name):
    return re.sub(r",? Series \d+$|\s+-\s+.*$", "", name or "")


def _similar_stock(sym):
    """The companies a stock competes with, and ETFs that move with it: its industry's own fund first, then the funds
    with the most of their money in it."""
    import foryou
    names = lambda syms: {r["symbol"]: r["name"] for r in _db_rows(
        "SELECT symbol, name FROM tickers WHERE active AND symbol = ANY(%s)", (syms,))} if syms else {}
    peers = _find_rivals(sym, SIMILAR_N)
    seed = _db_rows("""SELECT t.symbol, t.sector, ct.yahoo_industry, ct.themes FROM tickers t LEFT JOIN company_text ct USING (symbol)
                       WHERE t.symbol = %s""", (sym,))
    known = {r["symbol"]: r for r in _db_rows("SELECT t.symbol, t.name, q.change_pct FROM tickers t LEFT JOIN quotes q USING (symbol) "
                                              "WHERE t.active AND t.symbol = ANY(%s)", (foryou.etf_symbols(),))}
    etfs = [(e["symbol"], e["name"]) for e in foryou.rank_etfs({sym: 1.0}, seed, known, n=3)]
    for r in _db_rows("""SELECT h.etf, t.name FROM etf_holdings h JOIN tickers t ON t.symbol = h.etf JOIN quotes q ON q.symbol = h.etf
                         WHERE h.symbol = %s AND t.active AND h.weight >= 0.03 AND q.price * q.avg_volume_3m >= 2e6
                         ORDER BY h.weight DESC LIMIT 30""", (sym,)):
        if len(etfs) < 6 and not funds.BET_FUND.search(r["name"] or "") and r["etf"] not in {f for f, _ in etfs}:
            etfs.append((r["etf"], r["name"]))
    called = names(peers)
    return [("stocks", "Similar stocks", [(s, called[s]) for s in peers if s in called]),
            ("etfs", "Related ETFs", [(s, _etf_name(n)) for s, n in etfs])]


def _similar_etf(sym):
    """The funds that own much the same things (how much of the two overlaps, weight by weight), and what the fund owns most of."""
    alike = [r for r in _db_rows("""
        WITH me AS (SELECT symbol, weight FROM etf_holdings WHERE etf = %(s)s ORDER BY weight DESC LIMIT 150),
             o AS (SELECT h.etf, sum(least(h.weight, me.weight)) AS same FROM me JOIN etf_holdings h USING (symbol)
                   WHERE h.etf <> %(s)s GROUP BY h.etf ORDER BY same DESC LIMIT 60)
        SELECT o.etf, o.same, t.name FROM o JOIN tickers t ON t.symbol = o.etf LEFT JOIN quotes q ON q.symbol = o.etf
        WHERE t.active AND o.same >= 0.2 ORDER BY round(o.same::numeric, 1) DESC, q.price * q.avg_volume_3m DESC NULLS LAST""", {"s": sym})
             if not funds.BET_FUND.search(r["name"] or "")][:SIMILAR_N]
    top = _db_rows("""SELECT h.symbol, t.name FROM etf_holdings h JOIN tickers t USING (symbol)
                      WHERE h.etf = %s AND t.active ORDER BY h.weight DESC LIMIT %s""", (sym, SIMILAR_N))
    return [("etfs", "Similar ETFs", [(r["etf"], _etf_name(r["name"])) for r in alike]),
            ("stocks", "Biggest holdings", [(r["symbol"], r["name"]) for r in top])]


_INDEXES = [("^GSPC", "S&P 500"), ("^IXIC", "Nasdaq Composite"), ("^NDX", "Nasdaq-100"), ("^DJI", "Dow Jones Industrial Average"),
            ("^RUT", "Russell 2000"), ("^VIX", "Expected S&P 500 swings (VIX)"), ("^TNX", "10-year Treasury yield")]
_INDEX_ETFS = [("SPY", "S&P 500"), ("QQQ", "Nasdaq-100"), ("DIA", "Dow Jones"), ("IWM", "Russell 2000"), ("VTI", "Total US market")]


def _load_similar(sym):
    groups = []
    if sym in dict(_INDEXES):
        groups = [("indexes", "Indexes", [x for x in _INDEXES if x[0] != sym]), ("etfs", "Index ETFs", _INDEX_ETFS)]
    elif db.enabled():
        try:
            me = _db_rows("SELECT is_etf FROM tickers WHERE symbol = %s", (sym,))
            if me:
                groups = [g for g in (_similar_etf if me[0]["is_etf"] else _similar_stock)(sym) if g[2]]
        except Exception as e:
            log.warning("similar %s: %s: %s", sym, type(e).__name__, e)
    if not groups:   # not in our tables (an index, a stock listed abroad, a bond fund): what Yahoo's readers look at with it
        res = (yahoo_get(f"/v6/finance/recommendationsbysymbol/{sym}", {}, timeout=6).get("finance") or {}).get("result") or [{}]
        rel = [x["symbol"] for x in res[0].get("recommendedSymbols") or [] if x.get("symbol") and SYMBOL_RE.match(x["symbol"])]
        groups = [("stocks", "Similar", [(s, "") for s in rel[:SIMILAR_N]])] if rel else []
    return {"symbol": sym, "groups": [{"key": k, "title": t, "rows": [{"symbol": s, "name": n} for s, n in r]} for k, t, r in groups]}


@app.route("/api/stock/<sym>/similar")
def api_stock_similar(sym):
    sym = valid_symbol(sym).upper()
    try:
        return json_response(cached(f"similar:{sym}", 3600, lambda: _load_similar(sym)), 3600)
    except Exception as e:
        return error_response(e)


# ── A fund's own page: what is in it, funds like it, money in and out, dividends (funds.py) ──

_fund_reading = threading.Semaphore(2)   # reports read for a visitor at once; the biggest are 15 MB


def _read_fund_today(sym, name):
    """In the background: read what the fund holds today from its company's file, before the nightly job does."""
    from jobs import fund_daily
    _cache["nodaily:" + sym] = (time.time() + 6 * 3600, True)   # one try, unless it works
    with _fund_reading, db.connect() as conn:
        fund_daily.load_one(conn, sym, name, lambda: cached("isharespages", 86400, fund_daily.ishares_pages))
    _cache.pop("fund:" + sym, None)


def _read_fund_report(sym):
    """In the background: read the fund's SEC report for a page opened before the nightly job got to it."""
    from jobs import etf_holdings
    with _fund_reading:
        known = cached("secfunds", 86400, etf_holdings.funds)
        with db.connect() as conn:
            found = etf_holdings.load_one(conn, sym, known)
    if not found:   # commodity, currency and crypto funds file no such report: ask again in a day
        _cache["nofund:" + sym] = (time.time() + 86400, True)
    _cache.pop("fund:" + sym, None)


def _mutual_report(sym):
    """What a mutual fund holds, from its newest report to the SEC: {"read": when, "period", "facts", "own": {stock we cover: share}}.
    None while it is being read in the background. Kept a week, in Postgres too; period None = it files no such report."""
    key, now = "mfund:" + sym, time.time()
    have = _cache.get(key, (0, None))[1] or _snapshot(key)
    if have:
        _cache[key] = (now + 7 * 86400, have)
    if not have or now - have["read"] > 7 * 86400:
        warm_in_background("readfund:" + sym, lambda: _read_mutual(sym))
    return have


def _read_mutual(sym):
    from jobs import etf_holdings
    with _fund_reading:
        known = cached("secfunds", 86400, etf_holdings.funds)
        period = holdings = facts = err = None
        if sym in known:
            _, _, period, holdings, facts, err = etf_holdings.fetch((sym, *known[sym], None, None))
        if err is not None:
            raise err
    own = {}
    if facts:
        want = list(set(holdings) | {h["cusip"] for h in facts["top"] if h.get("cusip")})
        cusips = {r["cusip"]: r["symbol"] for r in _db_rows("SELECT cusip, symbol FROM cusip_map WHERE symbol IS NOT NULL AND cusip = ANY(%s)", (want,))}
        for cusip, (w, _) in holdings.items():
            if cusip in cusips:
                own[cusips[cusip]] = round(own.get(cusips[cusip], 0) + w, 7)
        for h in facts["top"]:
            h["s"] = cusips.get(h.pop("cusip", None)) or h.get("s")
    out = json.loads(json.dumps({"read": time.time(), "period": period.isoformat() if period else None, "facts": facts, "own": own}))
    _cache["mfund:" + sym] = (time.time() + 7 * 86400, out)
    _persist("mfund:" + sym, 600, out)
    _cache.pop("fund:" + sym, None)


def _moves(syms, since):
    """{symbol: price now / price on the day} from stored closes."""
    rows = _db_rows("""SELECT s.symbol, a.close AS a, b.close AS b FROM unnest(%s::text[]) AS s(symbol)
        CROSS JOIN LATERAL (SELECT close FROM price_daily WHERE symbol = s.symbol AND day <= %s ORDER BY day DESC LIMIT 1) a
        CROSS JOIN LATERAL (SELECT close FROM price_daily WHERE symbol = s.symbol ORDER BY day DESC LIMIT 1) b""", (list(syms), since))
    return {r["symbol"]: r["b"] / r["a"] for r in rows if r["a"]}


def _fund_quotes(syms):
    """{fund: name, size, yearly fee, past year} from Yahoo, 50 at a time."""
    out = {}
    for i in range(0, len(syms), 50):
        d = yahoo_get("/v7/finance/quote", {"symbols": ",".join(syms[i:i + 50])}, crumb=True, timeout=8)
        for q in (d.get("quoteResponse") or {}).get("result") or []:
            if q.get("quoteType") in ("ETF", "MUTUALFUND"):
                fee, year = _yraw(q.get("netExpenseRatio")), _yraw(q.get("fiftyTwoWeekChangePercent"))
                if (_yraw(q.get("firstTradeDateMilliseconds")) or 0) / 1000 > time.time() - 360 * 86400:
                    year = None   # started less than a year ago: Yahoo's figure is since then
                out[q["symbol"]] = {"name": q.get("longName") or q.get("shortName"), "size": _yraw(q.get("netAssets")), "fee": fee / 100 if fee is not None else None, "year": year / 100 if year is not None else None}
    return out


def _fund_mixes():
    """{fund: its kinds of assets, issuers, maturities and countries}, for funds that can't be compared stock by stock."""
    return {r["symbol"]: r["f"] for r in _db_rows("""SELECT r.symbol, jsonb_build_object('kinds', facts->'kinds', 'issuers', facts->'issuers', 'due', facts->'due',
        'countries', facts->'countries') AS f FROM etf_reports r JOIN tickers t USING (symbol) WHERE facts IS NOT NULL AND t.active""")}


def _funds_alike(sym, name, facts, related, own=None):
    """The funds that hold most of the same; with nothing to compare, the ones people look at next.
    by: what "the same" is made of, or None. own: a mutual fund's stocks, which are not in etf_holdings."""
    mine = own if own is not None else {r["symbol"]: r["weight"] for r in _db_rows("SELECT symbol, weight FROM etf_holdings WHERE etf = %s", (sym,))}
    bet, by, shares = bool(funds.BET_FUND.search(name)), None, {}
    if sum(mine.values()) >= (0.15 if bet else 0.5):
        near = _db_rows("""SELECT h.etf, t.name FROM unnest(%s::text[], %s::real[]) AS m(symbol, weight) JOIN etf_holdings h ON h.symbol = m.symbol AND h.etf <> %s
                           JOIN tickers t ON t.symbol = h.etf AND t.active
                           GROUP BY h.etf, t.name ORDER BY sum(least(m.weight, h.weight)) DESC LIMIT 120""", (list(mine), list(mine.values()), sym))
        near, others = [r["etf"] for r in near if not funds.BET_FUND.search(r["name"] or "")][:60], {}
        for r in _db_rows("SELECT etf, symbol, weight FROM etf_holdings WHERE etf = ANY(%s)", (near,)):
            others.setdefault(r["etf"], {})[r["symbol"]] = r["weight"]
        # a fund mostly in stocks we don't cover (foreign ones) can't be compared by the rest
        by, shares = "stocks", {k: funds.overlap(mine, v) for k, v in others.items() if sum(v.values()) >= 0.5}
    elif facts and not bet:
        by, shares = funds.like_mix(facts, {k: v for k, v in cached_swr("fundmixes", 6 * 3600, _fund_mixes).items() if k != sym})
        shares = dict(sorted(shares.items(), key=lambda x: -x[1])[:60])
    also = [s for s in related if s != sym and VALID_ETF.match(s)][:8]
    quotes = _fund_quotes([sym] + list(dict.fromkeys(list(shares) + also)))
    rows = funds.alike(shares, quotes)
    if len(rows) < 3:
        by, rows = None, [{"symbol": s, "same": None, **quotes[s]} for s in also if s in quotes][:6]
    names = {r["symbol"]: _fund_name(r["name"]) for r in _db_rows("SELECT symbol, name FROM tickers WHERE symbol = ANY(%s)", ([r["symbol"] for r in rows],))}
    rows = [dict(r, name=names.get(r["symbol"]) or r.get("name") or r["symbol"]) for r in rows]
    me = quotes.get(sym)
    # Yahoo's past year leaves out what a fund paid, which for a bond fund, or one that paid out its gains, is most of it
    for r in rows + ([dict(me, symbol=sym)] if me else []):
        c = _safe(lambda: cached("closes1:" + r["symbol"], 6 * 3600, lambda: _total_closes(r["symbol"])))
        if c and len(c) > 240:
            v = c[max(c)] / c[min(c)] - 1
            r["year"] = v
            if r["symbol"] == sym:
                me = dict(me, year=v)
    return {"by": by, "me": me, "rows": rows}


VALID_ETF = re.compile(r"^[A-Z]{1,5}$")


def _total_closes(sym, span="1y"):
    """{day: close with dividends in}"""
    d = yahoo_get(f"/v8/finance/chart/{sym}", {"interval": "1d", "range": span}, timeout=8)
    r = (((d or {}).get("chart") or {}).get("result") or [None])[0] or {}
    ind = r.get("indicators") or {}
    adj = ((ind.get("adjclose") or [{}])[0] or {}).get("adjclose") or []
    by_day = lambda l: {datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date().isoformat(): c for t, c in zip(r.get("timestamp") or [], l) if c}
    out = by_day(adj)
    if out and MUTUAL_RE.match(sym):
        year, asof = _safe(lambda: cached("fundyear:" + sym, 6 * 3600, lambda: _published_year(sym))) or (None, None)
        market = _safe(lambda: cached_swr("closes10:SPY", 6 * 3600, lambda: _total_closes("SPY", "10y"))) or {}
        out = funds.settle(out, by_day(((ind.get("quote") or [{}])[0] or {}).get("close") or []), market, year, asof)
    return out


def _published_year(sym):
    """(a fund's published return over the past year with its payouts in, the day it is of)"""
    d = yahoo_get(f"/v10/finance/quoteSummary/{sym}", {"modules": "fundPerformance"}, crumb=True, timeout=8)
    t = ((((d.get("quoteSummary") or {}).get("result") or [{}])[0] or {}).get("fundPerformance") or {}).get("trailingReturns") or {}
    year, asof = _yraw(t.get("oneYear")), _yraw(t.get("asOfDate"))
    return year, datetime.datetime.fromtimestamp(asof, datetime.timezone.utc).date().isoformat() if asof else None


def _fund_dividends(sym):
    # asked for everything, Yahoo leaves out years of some mutual funds' payouts; asked for ten years of days, it does not
    ask = {"interval": "1d", "range": "10y"} if MUTUAL_RE.match(sym) else {"interval": "3mo", "range": "max"}
    d = yahoo_get(f"/v8/finance/chart/{sym}", dict(ask, events="div"), timeout=8)
    ev = (((((d or {}).get("chart") or {}).get("result") or [None])[0] or {}).get("events") or {}).get("dividends") or {}
    rows = sorted(((datetime.datetime.fromtimestamp(x["date"], datetime.timezone.utc).date().isoformat(), x["amount"])
                   for x in ev.values() if x.get("amount")), reverse=True)
    return {"every": funds.often([r[0] for r in rows]), "rows": rows[:120]}


def _fund_growth(sym, facts, same_index=False):
    """How it did against the S&P 500, a bond fund against all US bonds; nothing beside a fund of the index itself."""
    twin = ("AGG", "US bonds") if ((facts or {}).get("kinds") or {}).get("bond", 0) >= 0.7 else ("SPY", "S&P 500")
    of = lambda s: _safe(lambda: cached_swr("closes10:" + s, 6 * 3600, lambda: _total_closes(s, "10y")))
    alone = sym == twin[0] or sym in ("IVV", "VOO", "SPYM", "SPLG") or same_index
    index, mine = None if alone else of(twin[0]), _total_closes(sym, "10y")
    out = funds.growth(mine, index)
    return dict(out, against=twin[1] if index else None, beta=funds.moves_with(mine, of("SPY") or {})) if out else None


def _load_fund(sym, row, related):
    f, name = funds.newest(row["facts"], row["daily"]), row["name"] or ""
    today = bool(f and f.get("day"))
    out = {"period": f["day"] if today else row["period"].isoformat() if row["period"] else None, "times": funds.times(name)}
    own, steady = row.get("own"), row.get("steady")   # own: a mutual fund, whose stocks are not in etf_holdings
    f_grow = _pool.submit(_safe, (lambda *_: None) if steady else _fund_growth, sym, f, own is not None and bool(re.search(r"\b500 (index|idx)\b", name, re.I)))
    f_div, f_like = _pool.submit(_safe, _fund_dividends, sym), _pool.submit(_safe, _funds_alike, sym, name, f, related, own)
    big_first = lambda d: [[k, v] for k, v in sorted(d.items(), key=lambda x: -x[1])]
    if f:
        top, bet, fresh = f["top"], bool(funds.BET_FUND.search(name)), False
        syms = sorted({h["s"] for h in top if h.get("s")})
        if not bet and not today:   # brought to today's prices, as on the stock pages
            moved = _moves(syms + [sym], row["period"])
            if own is not None:
                c = _safe(_total_closes, sym) or {}
                then = max((d for d in c if d <= row["period"].isoformat()), default=None)
                moved = dict(moved, **{sym: c[max(c)] / c[then]}) if then else {}
            fresh = sum(h["w"] for h in top if moved.get(h.get("s"))) >= 0.5 * sum(h["w"] for h in top)
            if fresh:   # not for a fund whose stocks we mostly have no prices of
                funds.to_today(top, moved, moved.get(sym))
        known = {r["symbol"]: r for r in _db_rows("""SELECT t.symbol, t.name, t.sector, c.yahoo_industry AS industry FROM tickers t
                                                     LEFT JOIN company_text c USING (symbol) WHERE t.symbol = ANY(%s)""", (syms,))}
        out.update({"industries": funds.industries(top, {s: r["industry"] for s, r in known.items()}, sum(h["w"] for h in top if h["k"] == "stock")),
                    "n": f["n"], "net": f["net"], "mix": funds.mix(f["kinds"]), "countries": big_first(f["countries"]), "issuers": big_first(f["issuers"]), "due": f["due"],
                    "today": fresh, "live": today, "own": round(sum(f["kinds"].get(k, 0) for k in ("stock", "bond", "property", "commodity", "other")), 4), "swaps": f.get("swaps"),
                    "flows": [[k, *v] for k, v in sorted((f.get("flows") or {}).items())],
                    "top": [{"s": h.get("s") if h.get("s") in known else None, "n": (known.get(h.get("s")) or {}).get("name") or h["n"], "w": h["w"], "k": h["k"],
                             "c": h.get("c"), "sec": (known.get(h.get("s")) or {}).get("sector"), "ind": (known.get(h.get("s")) or {}).get("industry"), "due": h.get("due"), "rate": h.get("rate")} for h in top]})
    out["growth"], out["dividends"], out["alike"] = f_grow.result(timeout=25), f_div.result(timeout=25), f_like.result(timeout=25)
    twin = next((r for r in (out["alike"] or {}).get("rows") or [] if out["alike"]["by"] == "stocks" and r["same"] >= 0.7), None)
    if out["times"] and out["times"] > 1 and twin:
        a, b = _safe(_total_closes, sym), _safe(_total_closes, twin["symbol"])
        c = funds.compare(a, b, out["times"]) if a and b else None
        out["lever"] = dict(c, index_symbol=twin["symbol"], index_name=twin["name"]) if c else None
    return out


@app.route("/api/stock/<sym>/fund")
def api_stock_fund(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        row = (_db_rows("""SELECT t.name, t.is_etf, r.period, r.facts, r.daily, r.daily_at FROM tickers t LEFT JOIN etf_reports r USING (symbol)
                           WHERE t.symbol = %s""", (sym,)) or [None])[0]
        if not row:
            fund = cached(f"stock:{sym}", 60, lambda: _load_stock(sym))   # a mutual fund, or nothing we know
            if not fund or not fund.get("mutual"):
                return jsonify({"error": "not a fund"}), 404
            got = {"read": 0, "period": None, "facts": None, "own": {}} if fund["steady"] else _mutual_report(sym)
            d = got and got["period"] and datetime.date.fromisoformat(got["period"])
            row = {"name": fund["name"], "period": d or None, "facts": got and got["facts"], "daily": None, "own": (got or {}).get("own") or {}, "steady": fund["steady"]}
            prof = _safe(lambda: cached(f"profile:{sym}", 3600, lambda: _load_profile(sym))) or {}
            # the cached holdings are changed in place (brought to today): work on a copy
            load = lambda: _load_fund(sym, dict(row, facts=json.loads(json.dumps(row["facts"]))), prof.get("related") or [])
            out = cached(("fund:" if got else "fundpart:") + sym, 3600, load)
            return json_response(dict(out, reading=not got), 1800 if got else 5)
        if not row["is_etf"]:
            return jsonify({"error": "not a fund"}), 404
        reading = row["facts"] is None and not (_cache.get("nofund:" + sym, (0,))[0] > time.time())
        if reading:
            warm_in_background("readfund:" + sym, lambda: _read_fund_report(sym))
        # its company's own list: the first time the page waits for it, a stale one is renewed for the next visitor
        from jobs.fund_daily import source
        if source(sym, row["name"]) and not _cache.get("nodaily:" + sym, (0,))[0] > time.time():
            if not row["daily"] or time.time() - row["daily_at"].timestamp() > 3 * 86400:
                warm_in_background("fundtoday:" + sym, lambda: _read_fund_today(sym, row["name"]))
                reading = reading or not row["daily"]
        prof = _safe(lambda: cached(f"profile:{sym}", 3600, lambda: _load_profile(sym))) or {}
        load = lambda: _load_fund(sym, row, prof.get("related") or [])
        out = cached(("fundpart:" if reading else "fund:") + sym, 3600, load)
        return json_response(dict(out, reading=reading), 5 if reading else 1800)
    except Exception as e:
        return error_response(e)


# ── A coin's own page (coins.py) ─────────────────────────────────────────────

def _coin_closes(sym):
    """{day: close}, all Yahoo has. Asked for as "max", days come back as weeks or months."""
    def read(interval, since):
        d = yahoo_get(f"/v8/finance/chart/{sym}", {"interval": interval, "period1": int(since), "period2": int(time.time())}, timeout=10)
        r = (((d or {}).get("chart") or {}).get("result") or [None])[0] or {}
        px = (((r.get("indicators") or {}).get("quote") or [{}])[0] or {}).get("close") or []
        return {datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date().isoformat(): c for t, c in zip(r.get("timestamp") or [], px) if c}
    out = read("1d", 1262304000)
    if out and out[max(out)] < coins.TINY:   # days are rounded to 6 decimals, hours aren't: the last two years from those
        out = dict(coins.exact(out), **(_safe(lambda: read("1h", time.time() - 729 * 86400)) or {}))
    return coins.clean({d: c for d, c in out.items() if d >= coins.STARTS.get(sym, "")})


def _coin_facts(q, launched=None):
    """Size, trading, age and coins still to come, from a Yahoo quote."""
    cap, now, most = _yraw(q.get("marketCap")), _yraw(q.get("circulatingSupply")), _yraw(q.get("maxSupply"))
    traded, start = _yraw(q.get("averageDailyVolume3Month")), _yraw(q.get("startDate"))
    year = launched or (datetime.datetime.fromtimestamp(start, datetime.timezone.utc).year if start else None)
    return {"cap": cap or None, "traded": traded or None, "age": datetime.date.today().year - year if year else None,
            "left": max(0.0, most / now - 1) if most and now else None}


def _coin_group():
    """{coin: its figures and a small picture of its year}: the big coins, to hold one against the others."""
    syms, spy = coins.GROUP, _safe(lambda: cached_swr("closes10:SPY", 6 * 3600, lambda: _total_closes("SPY", "10y"))) or {}
    spark = {}
    for i in range(0, len(syms), 20):
        spark.update(yahoo_get("/v8/finance/spark", {"symbols": ",".join(syms[i:i + 20]), "range": "5y", "interval": "1d"}, timeout=12) or {})
    quotes = {q["symbol"]: q for q in (yahoo_get("/v7/finance/quote", {"symbols": ",".join(syms)}, crumb=True, timeout=10).get("quoteResponse") or {}).get("result") or []}
    out = {}
    for s in syms:
        v, q = spark.get(s) if isinstance(spark.get(s), dict) else {}, quotes.get(s)
        if not q:
            continue
        t = coins.BY_SYMBOL[s]
        px = coins.clean({datetime.datetime.fromtimestamp(x, datetime.timezone.utc).date().isoformat(): c for x, c in zip(v.get("timestamp") or [], v.get("close") or []) if c})
        if px and px[max(px)] < coins.TINY:
            px = _safe(lambda: _coin_closes(s)) or {}
        year = [px[d] for d in sorted(px)[-366:]]
        line = year[::max(1, len(year) // 60)] + year[-1:] if len(year) > 300 else None
        out[s] = dict(coins.figures(px, spy), **_coin_facts(q, coins.COINS[t][3]), ticker=t, name=coins.COINS[t][1],
                      year=year[-1] / year[0] - 1 if line else None, line=[float(f"{c / year[0]:.4g}") for c in line] if line else None)
    if len(out) < 10:
        raise UpstreamError("coins not available", 502)
    return out


def _coin_funds(name):
    """The ETFs that hold the coin, the biggest first."""
    rows = _db_rows("SELECT symbol, name FROM tickers WHERE is_etf AND active AND name ILIKE %s", (f"%{name}%",)) if db.enabled() else []
    syms = coins.held_by(name, rows)
    got = _fund_quotes(syms[:50]) if syms else {}
    l = sorted((dict(q, symbol=s) for s, q in got.items() if q.get("size")), key=lambda r: -r["size"])[:6]
    return [dict(r, name=_fund_name(r["name"] or r["symbol"])) for r in l]


def _load_coin(sym):
    r = (((yahoo_get(f"/v10/finance/quoteSummary/{sym}", {"modules": "assetProfile,summaryDetail,price"}, crumb=True, timeout=10)
           .get("quoteSummary") or {}).get("result")) or [None])[0] or {}
    if (r.get("price") or {}).get("quoteType") != "CRYPTOCURRENCY":
        return None
    sd, about = r.get("summaryDetail") or {}, coins.about(sym, r.get("assetProfile") or {})
    f_px, f_group = _pool.submit(_coin_closes, sym), _pool.submit(_safe, lambda: cached_swr("coins:group", 6 * 3600, _coin_group))
    f_spy = _pool.submit(_safe, lambda: cached_swr("closes10:SPY", 6 * 3600, lambda: _total_closes("SPY", "10y")))
    f_funds = _pool.submit(_safe, _coin_funds, about["name"])
    px, spy, group, t = f_px.result(timeout=25), f_spy.result(timeout=25) or {}, f_group.result(timeout=25) or {}, coins.ticker(sym)
    now, most = _yraw(sd.get("circulatingSupply")), _yraw(sd.get("maxSupply"))
    high, steady = _yraw(sd.get("allTimeHigh")), coins.is_steady(px) or about["kind"] == "Dollar coin"
    top = max(px, key=px.get) if px else None
    year = [px[d] for d in sorted(px)[-366:]]
    line = year[::max(1, len(year) // 60)] + year[-1:] if len(year) > 300 else None
    out = {"symbol": sym, "ticker": t, "about": about, "starts": coins.STARTS.get(sym), "line": [float(f"{c / year[0]:.4g}") for c in line] if line else None, "steady": steady, "supply": now or None, "most": most or None,
           "high": max(high or 0, px[top]) if top else high, "high_day": top, "etfs": f_funds.result(timeout=25) or [],
           "like": [dict({k: g[k] for k in ("ticker", "name", "cap", "year", "line")}, symbol=s)
                    for s, g in sorted(group.items(), key=lambda x: -(x[1]["cap"] or 0)) if s != sym and g["line"]][:10]}
    if steady:
        return out
    mine = dict(coins.figures(px, spy), **_coin_facts(dict(sd, averageDailyVolume3Month=sd.get("averageVolume")), about["launched"]))
    return dict(out, growth=coins.growth({d: c for d, c in px.items() if d >= (datetime.date.today() - datetime.timedelta(days=3660)).isoformat()}, spy),
                falls=coins.falls(px, coins.BEFORE.get(t) if sym in coins.BY_SYMBOL else None), years=coins.years(px, spy, datetime.date.today()), vol=mine["vol_1y"], risk=coins.risk(mine["vol_1y"]),
                compare=coins.compare(mine, [g for s, g in group.items() if s != sym]) if len(group) > 10 else None)


@app.route("/api/stock/<sym>/coin")
def api_stock_coin(sym):
    sym = valid_symbol(sym).upper()
    if not sym.endswith("-USD"):
        return jsonify({"error": "not a coin"}), 404
    try:
        out = cached(f"coin:{sym}", 1800, lambda: _load_coin(sym))
    except Exception as e:
        return error_response(e)
    return json_response(out, 600) if out else (jsonify({"error": "not a coin"}), 404)


@app.route("/api/stock/<sym>/flow")
def api_stock_flow(sym):
    """Dollars going in and out by day, week and month, estimated from 5-minute and hourly bars (money_flow.py)."""
    sym = valid_symbol(sym).upper()

    def days(interval, span):
        d = yahoo_get(f"/v8/finance/chart/{sym}", {"interval": interval, "range": span}, timeout=10)
        r = (((d or {}).get("chart") or {}).get("result") or [None])[0] or {}
        q = ((r.get("indicators") or {}).get("quote") or [{}])[0] or {}
        ts, col = r.get("timestamp") or [], lambda k: q.get(k) or [None] * len(r.get("timestamp") or [])
        return money_flow.by_day(ts, col("open"), col("close"), col("volume"),
                                 (r.get("meta") or {}).get("exchangeTimezoneName") or "America/New_York", keep=None)

    def load():
        past = _pool.submit(cached, f"flow1h:{sym}", 6 * 3600, lambda: days("60m", "730d"))
        fine = days("5m", "60d")
        try:
            coarse = past.result()
        except Exception:   # the recent days still stand on their own
            coarse = []
        return money_flow.periods(fine, coarse)
    try:
        return json_response(cached(f"flow2:{sym}", 300, load), 300)
    except Exception as e:
        return error_response(e)


# ── Stock page extras: short interest vs 12M avg, put/call, size rank ────────

FINRA_SI_URL = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest"


def _finra_short_reports(sym):
    """[(date, shares sold short, average daily volume)] from FINRA's reports, two a month, newest first."""
    start = (datetime.date.today() - datetime.timedelta(days=400)).isoformat()
    body = {"limit": 60,
            "compareFilters": [{"compareType": "EQUAL", "fieldName": "symbolCode", "fieldValue": sym.replace("-", "")}],   # BRK-B: BRKB
            "dateRangeFilters": [{"fieldName": "settlementDate", "startDate": start,
                                  "endDate": (datetime.date.today() + datetime.timedelta(days=1)).isoformat()}]}
    r = http.post(FINRA_SI_URL, json=body, timeout=10,
                  headers={"Content-Type": "application/json", "Accept": "application/json"})
    if r.status_code == 204 or not r.text.strip():
        return []
    r.raise_for_status()
    by_date = {}
    for x in r.json() or []:
        d, q = x.get("settlementDate"), x.get("currentShortPositionQuantity")
        if d and q is not None:   # one row per settlement date (a stock can list in two markets)
            n, vol = by_date.get(d, (0, 0))
            by_date[d] = (n + float(q), vol + float(x.get("averageDailyVolumeQuantity") or 0))
    return [(d, n, vol) for d, (n, vol) in sorted(by_date.items(), reverse=True)]


def _shares_out_history(sym):
    """[(period_end, shares_out)] from SEC filings, newest first."""
    if not db.enabled():
        return []
    rows = _db_rows("""SELECT f.period_end, max(f.shares_out) AS shares_out
                       FROM financials f JOIN tickers t ON t.cik = f.cik
                       WHERE t.symbol = %s AND f.shares_out > 0
                       GROUP BY f.period_end ORDER BY f.period_end DESC LIMIT 12""", (sym,))
    return [(r["period_end"], float(r["shares_out"])) for r in rows]


def _free_float(sym):
    """The shares that trade freely: Yahoo's count, checked against everything else we know (ownership.free_float). The
    figures are the ones the screener uses, stored nightly; a stock without them yet is asked for."""
    rows = _safe(lambda: _db_rows("""SELECT q.shares_out, q.market_cap, q.price, q.first_trade, s.ipo_shares, s.ipo_filed,
                                            p.float_shares, p.insider_pct, p.shares_short, p.short_pct_float
                                     FROM quotes q JOIN tickers t USING (symbol) LEFT JOIN sec_events s USING (cik)
                                     LEFT JOIN company_profile p USING (symbol) WHERE q.symbol = %s""", (sym,))) if db.enabled() else None
    q = dict(rows[0]) if rows else {}
    if not q.get("float_shares") or not q.get("shares_out"):
        d = yahoo_get(f"/v10/finance/quoteSummary/{sym}", {"modules": "defaultKeyStatistics"}, crumb=True, timeout=8)
        ks = (((d.get("quoteSummary") or {}).get("result") or [None])[0] or {}).get("defaultKeyStatistics") or {}
        q["shares_out"] = q.get("shares_out") or _yraw(ks.get("sharesOutstanding"))
        q.update(float_shares=_yraw(ks.get("floatShares")), insider_pct=_yraw(ks.get("heldPercentInsiders")),
                 shares_short=_yraw(ks.get("sharesShort")), short_pct_float=_yraw(ks.get("shortPercentOfFloat")))
    ipo = q.get("ipo_shares")
    if ipo:
        ipo *= ownership.factor(_safe(_splits, sym) or [], q["ipo_filed"])
    return ownership.free_float(q["float_shares"], q["shares_out"], q["market_cap"] / q["price"] if q.get("market_cap") and q.get("price") else None,
                                q["insider_pct"], q["shares_short"], q["short_pct_float"], ipo, q.get("first_trade"))


def _short_interest(sym):
    """Shares sold short as a share of those that trade freely: the latest report, the past year of them
    (one every two weeks) and their average (ownership.short_history)."""
    reps = _finra_short_reports(sym)[:24]
    if not reps:
        return None
    float_now = _free_float(sym)
    q = _safe(lambda: _db_rows("SELECT shares_out FROM quotes WHERE symbol = %s", (sym,))) if db.enabled() else None
    pts = ownership.short_history(reps, _shares_out_history(sym), (_safe(_splits, sym) or []) if db.enabled() else [],
                                  float_now, q[0]["shares_out"] if q else None)
    cur = pts[0]["pct"]
    avg = sum(p["pct"] for p in pts) / len(pts) if float_now else None
    rel = None if not avg else (cur - avg) / avg * 100
    return {"current_pct": cur, "avg_pct": avg, "rel_pct": rel, "samples": len(pts),
            "as_of": pts[0]["date"], "shares": pts[0]["shares"], "days": pts[0]["days"],
            "history": list(reversed(pts)), "peers": (_safe(_short_peers, sym) if db.enabled() else None) or {}}


def _short_peers(sym):
    """The middle short interest (of the shares that trade freely, in %) of the stock's industry (its sector when
    fewer than 8 others are in the industry) and of all US stocks worth $300M or more."""
    rows = cached("shortpeers", 6 * 3600, lambda: _db_rows(
        """SELECT t.symbol, t.industry, t.sector, p.short_pct_float::float8 * 100 AS pct
           FROM company_profile p JOIN tickers t USING (symbol) JOIN quotes q USING (symbol)
           WHERE p.short_pct_float IS NOT NULL AND q.market_cap >= 300000000"""))
    import statistics
    me = next((r for r in rows if r["symbol"] == sym), {})
    group = lambda k: [r["pct"] for r in rows if me.get(k) and r[k] == me[k] and r["symbol"] != sym]
    kind = next((k for k in ("industry", "sector") if len(group(k)) >= 8), None)
    return {"kind": kind, "group": round(statistics.median(group(kind)), 2) if kind else None,
            "all": round(statistics.median(r["pct"] for r in rows), 2) if len(rows) > 100 else None}


def _put_call(sym):
    """Put/call open-interest ratio across the nearest ~6 expirations."""
    first = (yahoo_get(f"/v7/finance/options/{sym}", crumb=True, timeout=8)
             .get("optionChain") or {}).get("result") or []
    if not first:
        return None
    exps = (first[0].get("expirationDates") or [])[:6]

    def chain(e):
        try:
            res = (yahoo_get(f"/v7/finance/options/{sym}", {"date": e}, crumb=True, timeout=8)
                   .get("optionChain") or {}).get("result") or []
            return (res[0].get("options") or [{}])[0] if res else {}
        except Exception:
            return {}
    opts = list(_pool.map(chain, exps[1:])) if len(exps) > 1 else []
    opts.insert(0, (first[0].get("options") or [{}])[0])
    poi = coi = pv = cv = 0
    for o in opts:
        for c in o.get("calls") or []:
            coi += c.get("openInterest") or 0
            cv += c.get("volume") or 0
        for p in o.get("puts") or []:
            poi += p.get("openInterest") or 0
            pv += p.get("volume") or 0
    if not coi and not cv:
        return None
    return {"oi_ratio": poi / coi if coi else None, "vol_ratio": pv / cv if cv else None,
            "put_oi": poi, "call_oi": coi, "expirations": len(opts)}


CAP_CLASSES = {  # key: (label, min market cap, max market cap)
    "mega": ("Mega cap", 200e9, None), "large": ("Large cap", 10e9, 200e9),
    "mid": ("Mid cap", 2e9, 10e9), "small": ("Small cap", 300e6, 2e9),
    "micro": ("Micro cap", 50e6, 300e6), "nano": ("Nano cap", 0, 50e6),
}


def _cap_key(mc):
    return next(k for k, (_, lo, hi) in CAP_CLASSES.items() if mc >= lo and (hi is None or mc < hi))


# Tag lists: key -> (title, description, filter, sort key, descending, metric column)
LIST_TAGS = {
    "high-dividend": ("High Dividend Stocks", "Dividend yield of 4% or more · companies worth $300M+",
                      lambda r: (r["dividend_yield"] or 0) >= 4 and r["market_cap"] >= 3e8,
                      "dividend_yield", True, "dividend"),
    "near-high": ("Near 52-Week Highs", "Within 2% of their 52-week high · companies worth $300M+",
                  lambda r: r["high_52w"] and r["price"] and r["price"] >= r["high_52w"] * 0.98 and r["market_cap"] >= 3e8,
                  "market_cap", True, "from_high"),
    "near-low": ("Near 52-Week Lows", "Within 2% of their 52-week low · companies worth $300M+",
                 lambda r: r["low_52w"] and r["price"] and r["price"] <= r["low_52w"] * 1.02 and r["market_cap"] >= 3e8,
                 "market_cap", True, "from_low"),
    "fast-growth": ("Fast Growers", "Revenue up 25%+ year over year · companies worth $2B+",
                    lambda r: (r["revenue_growth"] or 0) >= 0.25 and r["market_cap"] >= 2e9,
                    "revenue_growth", True, "growth"),
    "high-margin": ("Highly Profitable", "Net profit margin of 25%+ · companies worth $2B+",
                    lambda r: (r["net_margin"] or 0) >= 0.25 and r["market_cap"] >= 2e9,
                    "net_margin", True, "margin"),
    "value": ("Low P/E for Their Sector", "P/E in the cheapest 20% of their sector · companies worth $2B+",
              lambda r: r["value"], "pe_ttm", False, "pe"),
}
LIST_SORTS = {"cap": ("market_cap", True, "pe"), "dividend": ("dividend_yield", True, "dividend"),
              "growth": ("revenue_growth", True, "growth"), "margin": ("net_margin", True, "margin"),
              "pe": ("pe_ttm", False, "pe")}
INDEX_NAMES = {"sp500": "S&P 500"}


def _universe():
    """Every active US-listed stock (no ETFs) with the ranks the tags and lists need."""
    def load():
        rows = _db_rows("""SELECT t.symbol, t.name, t.sector, t.industry, t.sec_industry, q.price, q.change_pct,
                                  q.market_cap::float8 AS market_cap, q.pe_ttm, q.dividend_yield,
                                  q.high_52w, q.low_52w, f.revenue_growth, f.net_margin,
                                  f.gross_margin, f.operating_margin,
                                  (im.symbol IS NOT NULL) AS sp500
                           FROM tickers t JOIN quotes q USING (symbol)
                           LEFT JOIN fundamentals f ON f.cik = t.cik
                           LEFT JOIN index_members im ON im.symbol = t.symbol AND im.index_code = 'sp500'
                           WHERE t.active AND NOT t.is_etf AND q.market_cap > 0
                           ORDER BY q.market_cap DESC""")
        groups = {}
        for i, r in enumerate(rows):
            r["rank"] = i + 1
            r["cap_key"] = _cap_key(r["market_cap"])
            r["value"] = False
            if r["industry"]:
                g = groups.setdefault(("ind", r["industry"]), [])
                g.append(r)
                r["ind_rank"] = len(g)
        bysec = {}
        for r in rows:
            if r["sector"] and r["market_cap"] >= 2e9:
                bysec.setdefault(r["sector"], []).append(r)
        for sec, rs in bysec.items():
            divs = sorted((r for r in rs if (r["dividend_yield"] or 0) > 0), key=lambda r: -r["dividend_yield"])
            for i, r in enumerate(divs):
                r["div_rank"] = i + 1
            pes = sorted((r for r in rs if r["pe_ttm"] and r["pe_ttm"] > 0), key=lambda r: r["pe_ttm"])
            if len(pes) >= 10:
                for r in pes[:max(1, len(pes) // 5)]:
                    r["value"] = True
        return {"rows": rows, "by_symbol": {r["symbol"]: r for r in rows}}
    return cached("universe", 600, load)


def _nice_industry(s):
    """Industry names, those from the SEC tidied: 'Telephone Communications (No Radiotelephone)' -> 'Telephone Communications'."""
    if not s:
        return s
    return re.sub(r"\s*\([^)]*\)", "", s).split(";")[0].replace(", NEC", "").strip()


def _plain_industry(s):
    """An industry name to read in a sentence: 'Services-Prepackaged Software' -> 'Prepackaged Software'."""
    s = re.sub(r"^(Services|Retail|Wholesale)-", "", _nice_industry(s) or "")
    return re.sub(r",? Etc\.?$", "", s)


def _list_url(**kw):
    from urllib.parse import urlencode
    return "list.html?" + urlencode(kw)


def _stock_tags(sym):
    """Short labels for what stands out about a stock; each links to a list."""
    r = _universe()["by_symbol"].get(sym)
    if not r:
        return [], None
    tags = []

    def add(label, url, tip):
        tags.append({"label": label, "url": url, "tip": tip})
    if r["sp500"]:
        add("S&P 500", _list_url(index="sp500"), "Member of the S&P 500 index")
    if r.get("ind_rank") and r["ind_rank"] <= 10 and r["industry"]:
        ind = _nice_industry(r["industry"])
        add(f"#{r['ind_rank']} in {ind}", _list_url(industry=r["industry"]),
            f"#{r['ind_rank']} by market cap in {ind}")
    if r.get("div_rank") and r["div_rank"] <= 10:
        add(f"#{r['div_rank']} dividend in {r['sector']}", _list_url(sector=r["sector"], sort="dividend"),
            f"#{r['div_rank']} highest dividend yield among {r['sector']} companies worth $2B+")
    for key in ("high-dividend", "near-high", "near-low", "fast-growth", "high-margin", "value"):
        title, desc, fn, *_ = LIST_TAGS[key]
        if key == "high-dividend" and r.get("div_rank", 99) <= 10:
            continue   # already said more precisely
        if fn(r):
            label = {"high-dividend": "High dividend", "near-high": "Near 52-week high",
                     "near-low": "Near 52-week low", "fast-growth": "Fast grower",
                     "high-margin": "Highly profitable", "value": "Low P/E for sector"}[key]
            add(label, _list_url(tag=key), desc)
    size = {"rank": r["rank"], "class": CAP_CLASSES[r["cap_key"]][0], "key": r["cap_key"],
            "sector": r["sector"], "industry": r["industry"], "industry_label": _nice_industry(r["industry"])}
    return tags, size


@app.route("/api/list")
def api_list():
    """Stocks filtered by size class, sector, industry, index or tag."""
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    a = request.args
    cap, sector, industry = a.get("cap", ""), a.get("sector", ""), a.get("industry", "")
    index, tag, sort = a.get("index", ""), a.get("tag", ""), a.get("sort", "")
    if (cap and cap not in CAP_CLASSES) or (tag and tag not in LIST_TAGS) or (index and index not in INDEX_NAMES) \
            or (sort and sort not in LIST_SORTS) or len(sector) > 80 or len(industry) > 120:
        abort(400)
    try:
        u = _universe()["rows"]
    except Exception as e:
        return error_response(e)
    rows, sk, desc_, metric = u, "market_cap", True, "pe"
    title, sub, nav = "Stocks", "", []
    if cap:
        lo, hi = CAP_CLASSES[cap][1:]
        rows = [r for r in rows if r["cap_key"] == cap]
        title = CAP_CLASSES[cap][0].title() + " Stocks"
        sub = "Worth " + ("$200B+" if hi is None else
                          f"${lo / 1e9:g}B – ${hi / 1e9:g}B" if lo >= 1e9 else
                          f"${lo / 1e6:g}M – ${hi / 1e9:g}B" if hi >= 1e9 else
                          f"${lo / 1e6:g}M – ${hi / 1e6:g}M" if lo else f"Under ${hi / 1e6:g}M")
        nav = [{"label": v[0].split()[0], "url": _list_url(cap=k), "active": k == cap} for k, v in CAP_CLASSES.items()]
    if sector:
        rows = [r for r in rows if r["sector"] == sector]
        title, sub = sector, "Sector"
        secs = sorted({r["sector"] for r in u if r["sector"]})
        nav = [{"label": s, "url": _list_url(sector=s, **({"sort": sort} if sort else {})), "active": s == sector} for s in secs]
    if industry:
        rows = [r for r in rows if r["industry"] == industry] or [r for r in rows if r["sec_industry"] == industry]   # an old link
        title = _nice_industry(industry)
        sec = next((r["sector"] for r in rows if r["sector"]), None)
        sub = f"Industry in {sec}" if sec else "Industry"
        if sec:
            nav = [{"label": f"← {sec} sector", "url": _list_url(sector=sec), "active": False}]
    if index:
        rows = [r for r in rows if r[index]]
        title, sub = INDEX_NAMES[index], "Index members"
    if tag:
        title, sub, fn, sk, desc_, metric = LIST_TAGS[tag]
        rows = [r for r in rows if fn(r)]
        nav = [{"label": v[0], "url": _list_url(tag=k), "active": k == tag} for k, v in LIST_TAGS.items()]
    if sort:
        sk, desc_, metric = LIST_SORTS[sort]
        if sort == "dividend":
            rows = [r for r in rows if (r["dividend_yield"] or 0) > 0 and r["market_cap"] >= 2e9]
            sub = (sub + " · " if sub else "") + "highest dividend yields · companies worth $2B+"
    rows = sorted(rows, key=lambda r: (r[sk] is None, -(r[sk] or 0) if desc_ else (r[sk] or 0)))
    keep = ("symbol", "name", "sector", "industry", "price", "change_pct", "market_cap", "pe_ttm",
            "dividend_yield", "revenue_growth", "net_margin", "high_52w", "low_52w", "rank")
    return json_response({
        "title": title, "subtitle": sub, "nav": nav, "metric": metric, "count": len(rows),
        "total_cap": sum(r["market_cap"] for r in rows),
        "stocks": [{k: r[k] for k in keep} for r in rows[:1000]],
    }, 300)


@app.route("/api/caps/<cls>")
def api_caps(cls):
    """Kept for old links: same data as /api/list?cap=<cls>."""
    if cls not in CAP_CLASSES:
        abort(404)
    from flask import redirect
    return redirect(f"/api/list?cap={cls}")


@app.route("/api/stock/<sym>/extras")
def api_stock_extras(sym):
    """Slower add-ons for the stock page's stats column; each part is optional."""
    sym = valid_symbol(sym).upper()

    def load():
        f_si = _pool.submit(_short_interest, sym)
        f_pc = _pool.submit(_put_call, sym)
        out = {}
        for k, f in (("short_interest", f_si), ("put_call", f_pc)):
            try:
                out[k] = f.result(timeout=20)
            except Exception as e:
                print(f"[extras] {sym} {k}: {type(e).__name__}: {e}", flush=True)
                out[k] = None
        return out
    try:
        out = dict(cached(f"extras:{sym}", 1800, load))
        out["tags"], out["size"] = _safe(_stock_tags, sym) or ([], None)
        return json_response(out, 900)
    except Exception as e:
        return error_response(e)


# ── Stock page: Business tab (revenue mix, customers, quality scorecard) ─────

def _closes(sym):
    """{date: close with dividends} daily from Yahoo, since just before the first of the crashes."""
    since = business_score.CRASHES[0][1] - datetime.timedelta(days=5)
    p1 = int(datetime.datetime(since.year, since.month, since.day, tzinfo=datetime.timezone.utc).timestamp())
    d = yahoo_get(f"/v8/finance/chart/{sym}", {"period1": p1, "period2": int(time.time()), "interval": "1d"}, timeout=10)
    r = ((d.get("chart") or {}).get("result") or [None])[0] or {}
    ts = r.get("timestamp") or []
    adj = (((r.get("indicators") or {}).get("adjclose") or [{}])[0] or {}).get("adjclose") \
        or (((r.get("indicators") or {}).get("quote") or [{}])[0] or {}).get("close") or []
    return {datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date(): c
            for t, c in zip(ts, adj) if c is not None}


def _crashes(sym):
    """The crashes the stock traded through (business_score.crashes)."""
    def load():
        try:
            px = _closes(sym)
        except UpstreamError as e:
            if getattr(e, "status", None) == 400:  # no prices for these dates
                return []
            raise
        return business_score.crashes(px, cached("closes:^GSPC", 86400, lambda: _closes("^GSPC")))
    return cached(f"crashes:{sym}", 86400, load)


def _monthly(sym):
    def load():
        d = yahoo_get(f"/v8/finance/chart/{sym}", {"range": "5y", "interval": "1mo"}, timeout=10)
        r = ((d.get("chart") or {}).get("result") or [None])[0] or {}
        adj = (((r.get("indicators") or {}).get("adjclose") or [{}])[0] or {}).get("adjclose") \
            or (((r.get("indicators") or {}).get("quote") or [{}])[0] or {}).get("close") or []
        out = {}
        for t, c in zip(r.get("timestamp") or [], adj):
            if c is not None:
                d0 = datetime.datetime.fromtimestamp(t, datetime.timezone.utc)
                out[(d0.year, d0.month)] = c
        # the last bar is the month in progress
        return dict(sorted(out.items())[:-1])
    return cached(f"monthly:{sym}", 86400, load)


def _down_capture(sym):
    return business_score.down_month_capture(_monthly(sym), _monthly("^GSPC"))


def _recession_baselines():
    """{("industry"|"sector", name): median worst recession-year sales change} over
    companies with records (5+ needed), for companies too young to have their own."""
    import statistics

    def load():
        hist = {}
        for r in _db_rows("SELECT h.cik, h.period_end, h.revenue FROM annual_history h "
                          "WHERE h.period_end < '2021-07-01' ORDER BY h.cik, h.period_end"):
            hist.setdefault(r["cik"], []).append(r)
        worst = {cik: business_score.worst_recession_growth(rows) for cik, rows in hist.items()}
        groups = {}
        for r in _db_rows("SELECT DISTINCT cik, industry, sector FROM tickers "
                          "WHERE active AND NOT is_etf AND cik IS NOT NULL"):
            w = worst.get(r["cik"])
            if w is not None:
                groups.setdefault(("industry", r["industry"]), []).append(w)
                groups.setdefault(("sector", r["sector"]), []).append(w)
        return {k: statistics.median(v) for k, v in groups.items() if k[1] and len(v) >= 5}
    return cached("recession_baselines", 86400, load)


def _last4_quarters(sym):
    """[(period_end, revenue)] for the last 4 quarters from Yahoo, for companies that send
    the SEC no quarterly reports (most foreign filers)."""
    def load():
        d = yahoo_get(f"/v10/finance/quoteSummary/{sym}", {"modules": "incomeStatementHistoryQuarterly"},
                      crumb=True, timeout=10)
        r = ((d.get("quoteSummary") or {}).get("result") or [None])[0] or {}
        out = []
        for q in (r.get("incomeStatementHistoryQuarterly") or {}).get("incomeStatementHistory") or []:
            end, rev = _yraw(q.get("endDate")), _yraw(q.get("totalRevenue"))
            if end and rev:
                out.append((datetime.datetime.fromtimestamp(end, datetime.timezone.utc).date(), rev))
        return sorted(out)
    return cached(f"last4:{sym}", 86400, load)


def _business_baselines():
    """What is typical in each industry and sector (business_score.industry_figures)."""
    def load():
        facts = {r["cik"]: r for r in _db_rows(
            "SELECT cik, revenue, rpo, deferred_revenue FROM business_facts WHERE revenue > 0")}
        rows, hist = {}, {}
        for r in _db_rows("SELECT cik, fiscal_end, axis, member, label, value, is_parent "
                          "FROM business_breakdown WHERE axis IN ('product', 'segment')"):
            rows.setdefault(r["cik"], []).append(r)
        for r in _db_rows("SELECT cik, revenue, capex FROM annual_history "
                          "WHERE period_end > now() - interval '4 years' ORDER BY cik, period_end"):
            hist.setdefault(r["cik"], []).append(r)
        return business_score.industry_figures(
            {"industry": t["industry"], "sec_industry": t["sec_industry"], "sector": t["sector"], "facts": facts.get(t["cik"]),
             "mix": business_score.revenue_mix(rows.get(t["cik"], [])), "hist": hist.get(t["cik"], [])}
            for t in _db_rows("SELECT DISTINCT cik, industry, sec_industry, sector FROM tickers "
                              "WHERE active AND NOT is_etf AND cik IS NOT NULL AND industry IS NOT NULL"))
    return cached("business_baselines", 86400, load)


def _load_business(sym):
    t = _db_rows("SELECT cik, industry, sector, sec_industry, sec_sector, is_etf FROM tickers WHERE symbol = %s", (sym,))
    # funds, BDCs (no industry) and blank-check shells have no operating business to describe
    if not t or not t[0]["cik"] or t[0]["is_etf"] or t[0]["sec_industry"] in (None, "", "Blank Checks"):
        return None
    cik = t[0]["cik"]
    facts = _db_rows("SELECT * FROM business_facts WHERE cik = %s", (cik,))
    facts = facts[0] if facts else {}
    rows = _db_rows("SELECT fiscal_end, axis, member, label, value, is_parent FROM business_breakdown "
                    "WHERE cik = %s", (cik,))
    hist = _db_rows("SELECT * FROM annual_history WHERE cik = %s ORDER BY period_end", (cik,))
    quarters = [(r["period_end"], r["revenue"]) for r in _db_rows(
        "SELECT period_end, revenue FROM financials WHERE cik = %s AND period_type = 'Q' "
        "ORDER BY period_end", (cik,))]
    mix = business_score.revenue_mix(rows)
    partial = False  # a Yahoo fetch failed: cache briefly so it's retried soon
    try:
        crashes = _crashes(sym)
    except Exception as e:
        print(f"[business] {sym} crashes: {type(e).__name__}: {e}", flush=True)
        crashes, partial = [], True
    try:
        down_capture = _down_capture(sym)
    except Exception as e:
        print(f"[business] {sym} down months: {type(e).__name__}: {e}", flush=True)
        down_capture, partial = None, True
    peer = _safe(_peer_margins, sym, t[0]["industry"], t[0]["sector"])
    fund = _db_rows("SELECT cash, total_debt, fcf_ttm, ebitda_ttm, gross_margin, operating_margin, net_income_ttm, revenue_ttm FROM fundamentals WHERE cik = %s", (cik,))
    base = _safe(_recession_baselines) or {}
    ind_worst = base.get(("industry", t[0]["industry"])) or base.get(("sector", t[0]["sector"]))
    typical = _safe(_business_baselines) or {}   # the sector stands in where the industry has too few companies
    typical = {**typical.get(("sector", t[0]["sector"]), {}), **typical.get(("industry", t[0]["industry"]), {})}
    score = business_score.scorecard(hist, quarters, facts, mix, peer, [(c["name"], c["fell"], c["market"]) for c in crashes],
                                     t[0]["sec_sector"], t[0]["sec_industry"],
                                     down_capture=down_capture, industry_worst=ind_worst,
                                     fund=fund[0] if fund else None,
                                     industry_base=typical,
                                     last4=_safe(_last4_quarters, sym) if len(quarters) < 7 else None)
    for m in mix.values():
        m["fiscal_end"] = m["fiscal_end"].isoformat()
    return {
        "fiscal_end": facts["fiscal_end"].isoformat() if facts.get("fiscal_end") else None,
        "form": facts.get("form"), "currency": facts.get("currency"), "revenue": facts.get("revenue"),
        "rpo": facts.get("rpo"), "deferred_revenue": facts.get("deferred_revenue"),
        "buyers": customer_split.split(facts.get("customers")), "mix": mix, "scorecard": score,
        "years": business_score.years(hist), "crashes": crashes,
        "pre_revenue": not business_score.has_revenue(hist, facts, fund[0] if fund else None),
        "partial": partial,
    }


@app.route("/api/stock/<sym>/business")
def api_stock_business(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"business:{sym}", 3600, lambda: _load_business(sym))
    except Exception as e:
        return error_response(e)
    if out and out.get("partial"):
        _cache[f"business:{sym}"] = (time.time() + 120, out)
    if out is None:
        return jsonify({"error": "not available"}), 404
    return json_response(out, 900)


def _load_phase(sym):
    t = _db_rows("SELECT cik, industry, sector, sec_industry, sec_sector, is_etf FROM tickers WHERE symbol = %s", (sym,))
    if not t or not t[0]["cik"] or t[0]["is_etf"] or t[0]["sec_industry"] in (None, "", "Blank Checks"):
        return None
    cik = t[0]["cik"]
    hist = _db_rows("SELECT * FROM annual_history WHERE cik = %s ORDER BY period_end", (cik,))
    cur = _db_rows("SELECT currency, form FROM business_facts WHERE cik = %s", (cik,))
    currency = (cur[0]["currency"] if cur else None) or "USD"
    if currency == "USD":   # the financials table is in dollars. By the day the year ended: some years are labelled twice
        debt = {r["period_end"]: r["total_debt"] for r in _db_rows(
            "SELECT period_end, total_debt FROM financials WHERE cik = %s AND period_type = 'A'", (cik,))}
        hist = [dict(r, total_debt=debt.get(r["period_end"])) for r in hist]
    hist = [dict(r, shares_diluted=n) for r, n in zip(hist, phase_score.whole_shares([r.get("shares_diluted") for r in hist]))]
    sp = _splits(sym)
    if sp:   # yearly reports from before a split count the old shares
        # measured against the newest report's own count: the market's can be in ADRs, each worth several shares
        last = next((r for r in reversed(hist) if r["shares_diluted"]), None)
        now = last["shares_diluted"] if last and all(d <= last["period_end"] for d, _ in sp) else None
        if now is None:
            q = _db_rows("SELECT shares_out FROM quotes WHERE symbol = %s", (sym,))
            now = q[0]["shares_out"] if q else None
        rows = forecast.restate([{"period_end": r["period_end"], "shares_out": r["shares_diluted"]} for r in hist], sp, now)
        hist = [dict(r, shares_diluted=n["shares_out"]) for r, n in zip(hist, rows)]
    if cur and (cur[0]["form"] or "").startswith(("20-F", "40-F")):
        hist = [dict(r, shares_diluted=n) for r, n in zip(hist, phase_score.level_splits(
            [r["shares_diluted"] for r in hist], [r.get("net_income") for r in hist]))]
    out = phase_score.phase(hist, t[0]["sec_sector"], t[0]["sec_industry"], currency)
    if out:
        # some foreign companies (Alibaba) file dollar figures next to their own: the history is then in dollars, like
        # the financials table, whatever currency the business facts are in
        dollars = currency != "USD" and _db_rows(
            """SELECT 1 FROM annual_history h JOIN financials f ON f.cik = h.cik AND f.period_type = 'A'
               AND f.period_end = h.period_end AND f.revenue = h.revenue WHERE h.cik = %s AND h.revenue > 0 LIMIT 1""", (cik,))
        out["currency"] = "USD" if dollars else currency
    return out


@app.route("/api/stock/<sym>/phase")
def api_stock_phase(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"phase2:{sym}", 3600, lambda: _load_phase(sym))
    except Exception as e:
        return error_response(e)
    if out is None:
        return jsonify({"error": "not available"}), 404
    if not viewer_has("full_history"):
        out = _trim_fy_series(out)
    return per_viewer(json_response(out, 900), 900)


def _moat_all():
    """Moat score for every company (cached 6h), so each can be ranked against its industry."""
    cols = ("cik, period_end, fiscal_year, revenue, gross_profit, operating_income, net_income, income_tax, "
            "total_assets, current_liabilities, cash, equity, sga, advertising, deferred_revenue")

    def load():
        facts = {r["cik"]: r for r in _db_rows(
            "SELECT cik, revenue, rpo, deferred_revenue, customers, currency FROM business_facts")}
        meta = {}
        for r in _db_rows("SELECT DISTINCT ON (cik) cik, industry, sector, sec_industry, sec_sector FROM tickers "
                          "WHERE active AND NOT is_etf AND cik IS NOT NULL ORDER BY cik, symbol"):
            # currency only when known: a missing one must not count yen or won sales as dollars
            meta[r["cik"]] = dict(r, currency=(facts.get(r["cik"]) or {}).get("currency"))
        # one company at a time, so the full history table never sits in memory
        stats, cur_cik, rows = {}, None, []

        def flush():
            if cur_cik in meta and rows:
                m = meta[cur_cik]
                stats[cur_cik] = moat_score.stats(rows, moat_score.is_financial(m["sec_sector"], m["sec_industry"]),
                                                  facts.get(cur_cik))
        with db.pool().connection() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT {cols} FROM annual_history ORDER BY cik, period_end")
            names = [c.name for c in cur.description]
            for t in cur:
                r = dict(zip(names, t))
                if r["cik"] != cur_cik:
                    flush()
                    cur_cik, rows = r["cik"], []
                rows.append(r)
            flush()
        res, ctx, ref = moat_score.score_all(stats, meta)
        return {"res": res, "ctx": ctx, "ref": ref, "meta": meta, "facts": facts}
    return cached_swr("moat_all", 6 * 3600, load)


def _short_name(s):
    """'Apple Inc.' -> 'Apple', 'IREN Limited' -> 'IREN'."""
    s = re.sub(r"\s*\(.*$|\s+-\s+.*$|\s+American Depositary.*$", "", s or "", flags=re.I)
    s = re.sub(r",?\s+(Inc\.?|Corp(oration)?\.?|Incorporated|Ltd\.?|Limited|plc|Holdings?|Co\.?|Company|N\.V\.|S\.A\.|LLC|L\.P\.)$",
               "", s, flags=re.I)
    return s.strip() or None


def _load_moat(sym):
    t = _db_rows("SELECT cik, industry, sector, sec_industry, sec_sector, is_etf FROM tickers WHERE symbol = %s", (sym,))
    if not t or not t[0]["cik"] or t[0]["is_etf"] or t[0]["sec_industry"] in (None, "", "Blank Checks"):
        return None
    cik, ind, sec = t[0]["cik"], t[0]["industry"], t[0]["sector"]   # the SEC code's only tell the banks apart
    allm = _moat_all()
    hist = _db_rows("SELECT * FROM annual_history WHERE cik = %s ORDER BY period_end", (cik,))
    st = moat_score.stats(hist, moat_score.is_financial(t[0]["sec_sector"], t[0]["sec_industry"]), allm["facts"].get(cik))
    ctx, label = moat_score.pick_context(allm["ctx"], ind, sec, _nice_industry(ind))
    nm = _db_rows("SELECT name FROM tickers WHERE symbol = %s", (sym,))
    out = moat_score.score(st, ctx, label, cik, allm["ref"], st is not None and moat_score.in_dollars(st, allm["meta"].get(cik)),
                           _short_name(nm[0]["name"]) if nm and nm[0]["name"] else sym)
    if out is None or out.get("score") is None:
        return out
    out["compare"] = label
    for s in out["sources"]:
        if s.get("top"):   # the biggest sellers by ticker, the main one of each
            names = {r["cik"]: r["symbol"] for r in _db_rows(
                "SELECT DISTINCT ON (t.cik) t.cik, t.symbol FROM tickers t LEFT JOIN quotes q USING (symbol) "
                "WHERE t.active AND NOT t.is_etf AND t.cik = ANY(%s) ORDER BY t.cik, q.market_cap DESC NULLS LAST, t.symbol",
                ([c for c, _ in s["top"]],))}
            s["top"] = [{"symbol": sym if c == cik else names[c], "share": v} for c, v in s["top"] if c == cik or c in names]
    group, scores = None, []
    for g, key, val in ((_nice_industry(ind), "industry", ind), (f"the {sec} sector", "sector", sec)):
        scores = [r["score"] for c, r in allm["res"].items()
                  if r.get("score") is not None and allm["meta"][c][key] == val]
        if len(scores) >= 10:
            group = g
            break
    if group is None:
        group, scores = "all companies", [r["score"] for r in allm["res"].values() if r.get("score") is not None]
    out["rank"] = {"pct": moat_score.percentile(out["score"], scores), "group": group, "n": len(scores)}
    # its rivals (rivals.py), those that have a score
    near = [p for p in _load_peers(sym, False) if (allm["res"].get(p["cik"]) or {}).get("score") is not None and p["cik"] != cik][:5]
    peers = [{"symbol": p["symbol"], "name": p["name"], "cap": p["market_cap"],
              "score": allm["res"][p["cik"]]["score"], "level": allm["res"][p["cik"]]["level"]} for p in near]
    own = _db_rows("SELECT t.name, q.market_cap::float8 AS cap FROM tickers t LEFT JOIN quotes q USING (symbol) WHERE t.symbol = %s", (sym,))
    peers.append({"symbol": sym, "name": own[0]["name"] if own else sym, "cap": own[0]["cap"] if own else None,
                  "score": out["score"], "level": out["level"], "self": True})
    out["peers"] = sorted(peers, key=lambda p: (-p["score"], -(p["cap"] or 0)))
    out["industry"] = group if group != "all companies" else _nice_industry(ind)
    return out


def _moat_warm():
    """Builds the shared tables once the process is up, so no visitor waits for them."""
    time.sleep(45)
    for name, fn in (("moat", _moat_all), ("screener", _screen_table), ("sections", _sections_obj)):
        try:
            fn()
        except Exception as e:
            print(f"[{name}] warm-up failed: {type(e).__name__}: {e}", flush=True)


if db.enabled() and ROLE != "worker":   # warms this process's cache, so only where requests are served
    threading.Thread(target=_moat_warm, name="moat-warm", daemon=True).start()


def _top_backfill(n=2000):
    """One-time: load the Moat (financials) and Business data of the n biggest companies
    so their tabs work without waiting for nightly jobs. Recorded in job_runs and never repeated."""
    time.sleep(30)  # let the site finish starting
    try:
        from jobs import business, financials
        with db.connect() as conn:
            if conn.execute("SELECT 1 FROM job_runs WHERE job = 'top_backfill' AND status = 'ok' "
                            "LIMIT 1").fetchone():
                return
            if not conn.execute("SELECT pg_try_advisory_lock(7741)").fetchone()[0]:
                return  # another process is already doing it
            run_id = conn.execute("INSERT INTO job_runs (job, status) VALUES ('top_backfill', 'running') "
                                  "RETURNING id").fetchone()[0]
            conn.commit()
            top = """SELECT t.cik, max(q.market_cap) AS cap FROM tickers t JOIN quotes q ON q.symbol = t.symbol
                     WHERE t.active AND NOT t.is_etf AND t.cik IS NOT NULL
                     GROUP BY t.cik ORDER BY cap DESC NULLS LAST LIMIT %s"""
            fin = [r[0] for r in conn.execute(
                f"""SELECT top.cik FROM ({top}) top LEFT JOIN sec_facts_state s ON s.cik = top.cik
                    WHERE s.cik IS NULL OR s.version < %s ORDER BY top.cap DESC""", (n, financials.VERSION))]
            print(f"[backfill] financials for {len(fin)} of the top {n} companies", flush=True)
            done = financials.run(conn, ciks=fin) if fin else 0
            for k in [k for k in list(_cache) if k.startswith(("moat", "phase:"))]:
                _cache.pop(k, None)
            biz = [r[0] for r in conn.execute(
                f"""SELECT top.cik FROM ({top}) top LEFT JOIN business_facts b ON b.cik = top.cik
                    WHERE b.cik IS NULL ORDER BY top.cap DESC""", (n,))]
            print(f"[backfill] business for {len(biz)} of the top {n} companies", flush=True)
            done += business.run(conn, ciks=biz) if biz else 0
            conn.execute("UPDATE job_runs SET status = 'ok', finished_at = now(), rows = %s WHERE id = %s",
                         (done, run_id))
            conn.commit()
        for k in [k for k in list(_cache) if k.startswith(("moat:", "phase:", "business:"))]:
            _cache.pop(k, None)
        print("[backfill] done", flush=True)
    except Exception as e:  # not recorded as ok, so the next start tries again
        print(f"[backfill] failed: {type(e).__name__}: {e}", flush=True)


if db.enabled() and BACKGROUND:
    threading.Thread(target=_top_backfill, name="top-backfill", daemon=True).start()


@app.route("/api/stock/<sym>/moat")
def api_stock_moat(sym):
    sym = valid_symbol(sym).upper()
    if not db.enabled():
        return jsonify({"error": "database not configured"}), 503
    try:
        out = cached(f"moat:{sym}", 3600, lambda: _load_moat(sym))
    except Exception as e:
        return error_response(e)
    if out is None:
        return jsonify({"error": "not available"}), 404
    if not viewer_has("full_history"):
        out = _trim_fy_series(out)
    return per_viewer(json_response(out, 900), 900)


@app.route("/api/stock/<sym>/news")
def api_stock_news(sym):
    """Latest headlines mentioning the symbol (Yahoo search)."""
    sym = valid_symbol(sym).upper()

    def found(q):
        return yahoo_get("/v1/finance/search", {"q": q, "newsCount": 20, "quotesCount": 0}, timeout=8).get("news") or []

    def load():
        if sym.endswith("-USD"):   # a coin is found by its name; for a small one, also among the news of the big ones
            t = coins.ticker(sym)
            name = coins.COINS[t][1] if sym in coins.BY_SYMBOL else t
            asked = [name] + [n for n in ("Bitcoin", "Ethereum", "Solana", "XRP") if n != name]
            l = [n for r in _pool.map(lambda q: _safe(found, q), asked) for n in r or []]
            about = re.compile(rf"\b{re.escape(name)}\b", re.I)
            l = {n.get("link"): n for n in l if sym in (n.get("relatedTickers") or [])[:8] or about.search(n.get("title") or "")}.values()
            when = lambda n: -(n.get("providerPublishTime") or 0)
            l = sorted(l, key=when)[:20]
            wide = len(l) < 5
            if wide:   # too little about this one: filled up with what the crypto market is reading
                seen = {n.get("link") for n in l}
                l += sorted([n for n in _safe(found, "Bitcoin") or [] if n.get("link") not in seen and "BTC-USD" in (n.get("relatedTickers") or [])], key=when)[:12]
        else:
            l, wide = found(sym), False
        out = []
        for n in l:
            if not n.get("link") or not n.get("title"):
                continue
            res = sorted(((n.get("thumbnail") or {}).get("resolutions") or []),
                         key=lambda r: r.get("width") or 0)
            thumb = next((r["url"] for r in res if (r.get("width") or 0) >= 140), None)
            full = next((r["url"] for r in res if r.get("tag") == "original"), None)   # the story's own picture, uncut
            out.append({"title": n["title"], "publisher": n.get("publisher"), "link": n["link"],
                        "time": n.get("providerPublishTime"), "thumb": thumb, "img": full,
                        "tickers": (n.get("relatedTickers") or [])[:6]})
        return {"news": out, "wide": True} if wide else {"news": out}
    try:
        return json_response(cached(f"snews:{sym}", 600, load), 300)
    except Exception as e:
        return error_response(e)


SEARCH_RE = re.compile(r"^[\w .&'^=-]{1,40}$")
SEED_RE = re.compile(r"^([A-Z0-9][A-Z0-9.\-]{0,9}):(\d{1,2}(?:\.\d{1,2})?)$")


@app.route("/api/search")
def api_search():
    """Ticker/company search for the top bar. Empty q -> most active stocks.
    by=type: the best stocks and the best ETFs apart, {"stocks": [...], "etfs": [...]}."""
    q = request.args.get("q", "").strip()
    by_type = bool(q) and request.args.get("by") == "type"
    if not db.enabled() or (q and not SEARCH_RE.match(q)):
        return jsonify({"stocks": [], "etfs": []} if by_type else {"results": []})
    cols = ("SELECT t.symbol, t.name, t.is_etf, q.price, q.change_pct "
            "FROM tickers t LEFT JOIN quotes q USING (symbol) WHERE t.active ")

    def load():
        if not q:
            return _db_rows(cols + "AND NOT t.is_etf AND q.price > 1 "       # the dropdown shows 5 or 6 not listed above
                            "ORDER BY q.volume * q.price DESC NULLS LAST LIMIT 18")
        sym = q.upper().replace(".", "-")
        like = q.replace("\\", "").replace("%", "").replace("_", r"\_")
        args = {"s": sym, "p": sym + "%", "w": "%" + like + "%", "n": like + "%"}
        where = "AND (t.symbol LIKE %(p)s OR t.name ILIKE %(w)s) "
        order = """ORDER BY (t.symbol = %(s)s) DESC,
                     (t.symbol LIKE %(p)s OR t.name ILIKE %(n)s) DESC,
                     COALESCE(q.market_cap, q.volume * q.price) DESC NULLS LAST, t.symbol """
        if by_type:
            out = {k: _db_rows(cols + where + f"AND {cond} " + order + "LIMIT 10", args)
                   for k, cond in (("stocks", "t.is_etf IS NOT TRUE"), ("etfs", "t.is_etf"))}
        else:
            out = _db_rows(cols + where + order + "LIMIT 12", args)
        found = (out["stocks"] + out["etfs"]) if by_type else out
        if MUTUAL_RE.match(sym) and not any(r["symbol"] == sym for r in found):   # a mutual fund's ticker, which our list does not have
            m = _safe(_load_mutual, sym)
            if m:
                (out["etfs"] if by_type else out).insert(0, {"symbol": sym, "name": m["name"], "is_etf": True, "price": m["quote"]["price"], "change_pct": m["quote"]["change_pct"]})
        return out
    try:
        rows = cached(f"search:{'type:' if by_type else ''}{q.lower()}", 60, load)
    except Exception as e:
        return jsonify({"results": [], "error": type(e).__name__}), 500
    if by_type:
        return json_response(rows, 60)
    return json_response({"results": rows}, 60)


@app.route("/api/search/foryou")
def api_search_foryou():
    """Stocks and ETFs for the search dropdown's "For you", from the visitor's own stocks (foryou.py).
    s = SYM:weight,... (holdings, lists and recent views, weighed in the browser); at most 20."""
    import foryou
    seeds = {}
    for part in request.args.get("s", "").upper().split(",")[:20]:
        m = SEED_RE.match(part.strip())
        if m:
            seeds[m.group(1)] = min(10.0, float(m.group(2)))
    seeds = {k: v for k, v in seeds.items() if v > 0}
    if not seeds or not db.enabled():
        return jsonify({"stocks": [], "etfs": [], "sector": None})
    key = ",".join(f"{k}:{seeds[k]:g}" for k in sorted(seeds))

    def load():
        syms = list(seeds)
        seed_rows = _db_rows("""SELECT t.symbol, t.cik, t.sector, ct.yahoo_industry, ct.themes, q.market_cap, cp.country
            FROM tickers t LEFT JOIN company_text ct USING (symbol) LEFT JOIN quotes q USING (symbol)
            LEFT JOIN company_profile cp USING (symbol)
            WHERE t.symbol = ANY(%s)""", (syms,))
        inds = sorted({r["yahoo_industry"] for r in seed_rows if r.get("yahoo_industry")})
        themes = sorted({t for r in seed_rows for t in (r.get("themes") or [])})
        cands = _db_rows("""SELECT t.symbol, t.name, t.cik, ct.yahoo_industry, ct.themes,
                   q.market_cap, q.change_pct, q.volume, q.avg_volume_3m, cp.country
            FROM tickers t JOIN quotes q USING (symbol) JOIN company_text ct USING (symbol)
            LEFT JOIN company_profile cp USING (symbol)
            WHERE t.active AND NOT t.is_etf AND q.price > 2 AND q.market_cap >= 5e8
              AND (ct.yahoo_industry = ANY(%s) OR ct.themes && %s::text[])
            ORDER BY q.market_cap DESC LIMIT 600""", (inds, themes)) if inds or themes else []
        etf_rows = {r["symbol"]: r for r in _db_rows(
            "SELECT t.symbol, t.name, q.change_pct FROM tickers t LEFT JOIN quotes q USING (symbol) "
            "WHERE t.active AND t.symbol = ANY(%s)", (foryou.etf_symbols(),))}
        ratings = {k: v.get("s") for k, v in ((_score_data() or {}).get("stocks") or {}).items()}
        return {"stocks": foryou.rank_stocks(seeds, seed_rows, cands, ratings),
                "etfs": foryou.rank_etfs(seeds, seed_rows, etf_rows),
                "sector": foryou.top_sector(seeds, seed_rows)}
    try:
        out = cached("foryou:" + key, 600, load)
    except Exception as e:
        print(f"[foryou] {type(e).__name__}: {e}", flush=True)
        return jsonify({"stocks": [], "etfs": [], "sector": None, "error": type(e).__name__}), 500
    return json_response(out, 300)

# ── Home page: market map ─────────────────────────────────────────────────────

_members_lock = threading.Lock()


def _sp500_members():
    """Constituents from index_members; filled on first use if the weekly job hasn't run."""
    rows = _db_rows("SELECT symbol, name, sector, sub_industry FROM index_members "
                    "WHERE index_code = 'sp500'")
    if rows:
        return rows
    with _members_lock:
        rows = _db_rows("SELECT symbol, name, sector, sub_industry FROM index_members "
                        "WHERE index_code = 'sp500'")
        if rows:
            return rows
        from jobs import sp500
        with db.pool().connection() as conn:
            sp500.save(conn, sp500.fetch())
        return _db_rows("SELECT symbol, name, sector, sub_industry FROM index_members "
                        "WHERE index_code = 'sp500'")


def _live_quotes(symbols, chunk=150):
    """Yahoo v7 quotes for many symbols (price, % change, market cap). Missing on failure."""
    out = {}

    def one(batch):
        res = (yahoo_get("/v7/finance/quote", {
            "symbols": ",".join(batch),
            "fields": "shortName,quoteType,regularMarketPrice,regularMarketChange,regularMarketChangePercent,marketCap,"
                      "netAssets,marketState,fiftyDayAverage,twoHundredDayAverage,regularMarketTime,currency,"
                      "sharesOutstanding,impliedSharesOutstanding,regularMarketDayHigh,regularMarketDayLow"},
            crumb=True, timeout=10).get("quoteResponse") or {}).get("result") or []
        return res
    batches = [symbols[i:i + chunk] for i in range(0, len(symbols), chunk)]
    for res in _pool.map(lambda b: _safe(one, b), batches):
        for q in res or []:
            out[q.get("symbol")] = q
    return out


def _safe(fn, *a):
    try:
        return fn(*a)
    except Exception as e:
        print(f"[home] {getattr(fn, '__name__', 'call')} failed: {type(e).__name__}: {e}", flush=True)
        return None


# Curated maps: (symbol, label, group). ETFs are sized by net assets, crypto by
# market cap; futures have no size measure, so their tiles are equal.
MAP_ETFS = [
    *[(s, s, "US stocks") for s in ("SPY", "IVV", "VOO", "VTI", "QQQ", "IWM", "DIA", "VUG", "VTV", "SCHD", "RSP", "MDY")],
    *[(s, s, "Sectors & themes") for s in ("XLK", "XLF", "XLV", "XLE", "XLI", "XLY", "XLP", "XLU", "XLB", "XLRE", "XLC", "SMH", "ARKK")],
    *[(s, s, "International") for s in ("VEA", "IEFA", "VWO", "IEMG", "EFA", "EEM", "VXUS", "EWJ", "FXI", "INDA")],
    *[(s, s, "Bonds & cash") for s in ("BND", "AGG", "TLT", "IEF", "SHY", "LQD", "HYG", "BIL", "SGOV", "TIP", "VCIT")],
    *[(s, s, "Commodities") for s in ("GLD", "IAU", "SLV", "USO", "DBC", "GDX")],
    *[(s, s, "Crypto") for s in ("IBIT", "FBTC", "ETHA")],
]
MAP_FUTURES = [
    ("ES=F", "S&P 500", "Indexes"), ("NQ=F", "Nasdaq 100", "Indexes"), ("YM=F", "Dow", "Indexes"),
    ("RTY=F", "Russell 2000", "Indexes"),
    ("CL=F", "WTI Crude", "Energy"), ("BZ=F", "Brent", "Energy"), ("NG=F", "Nat Gas", "Energy"),
    ("RB=F", "Gasoline", "Energy"), ("HO=F", "Heating Oil", "Energy"),
    ("GC=F", "Gold", "Metals"), ("SI=F", "Silver", "Metals"), ("HG=F", "Copper", "Metals"),
    ("PL=F", "Platinum", "Metals"), ("PA=F", "Palladium", "Metals"),
    ("ZC=F", "Corn", "Grains"), ("ZW=F", "Wheat", "Grains"), ("ZS=F", "Soybeans", "Grains"),
    ("ZM=F", "Soy Meal", "Grains"), ("ZL=F", "Soy Oil", "Grains"),
    ("KC=F", "Coffee", "Softs"), ("SB=F", "Sugar", "Softs"), ("CC=F", "Cocoa", "Softs"),
    ("CT=F", "Cotton", "Softs"), ("OJ=F", "Orange Juice", "Softs"),
    ("LE=F", "Live Cattle", "Livestock"), ("HE=F", "Lean Hogs", "Livestock"), ("GF=F", "Feeder Cattle", "Livestock"),
    ("ZT=F", "2Y Note", "Treasuries"), ("ZF=F", "5Y Note", "Treasuries"), ("ZN=F", "10Y Note", "Treasuries"),
    ("ZB=F", "30Y Bond", "Treasuries"),
    ("6E=F", "Euro", "Currencies"), ("6J=F", "Yen", "Currencies"), ("6B=F", "Pound", "Currencies"),
    ("6C=F", "CAD", "Currencies"), ("6A=F", "AUD", "Currencies"), ("6S=F", "Franc", "Currencies"),
    ("DX-Y.NYB", "Dollar Index", "Currencies"),
    ("BTC=F", "Bitcoin", "Crypto"), ("ETH=F", "Ether", "Crypto"),
]
MAP_CRYPTO = [
    ("BTC-USD", "BTC", "Bitcoin"),
    *[(f"{s}-USD", s, "Smart-contract platforms") for s in ("ETH", "SOL", "BNB", "TRX", "ADA", "AVAX", "DOT", "NEAR", "ICP", "ETC", "ATOM", "ALGO", "OP")],
    ("SUI20947-USD", "SUI", "Smart-contract platforms"), ("APT21794-USD", "APT", "Smart-contract platforms"),
    ("GRAM-USD", "GRAM", "Smart-contract platforms"), ("ARB11841-USD", "ARB", "Smart-contract platforms"),
    *[(f"{s}-USD", s, "Payments") for s in ("XRP", "XLM", "LTC", "BCH", "XMR", "HBAR")],
    *[(f"{s}-USD", s, "DeFi & infrastructure") for s in ("LINK", "AAVE", "INJ", "FIL", "RENDER")],
    ("UNI7083-USD", "UNI", "DeFi & infrastructure"), ("HYPE32196-USD", "HYPE", "DeFi & infrastructure"),
    ("DOGE-USD", "DOGE", "Meme coins"), ("SHIB-USD", "SHIB", "Meme coins"), ("PEPE24478-USD", "PEPE", "Meme coins"),
]
MAP_SETS = {"etf": (MAP_ETFS, "netAssets", 3), "futures": (MAP_FUTURES, None, 3), "crypto": (MAP_CRYPTO, "marketCap", 6)}


def _quoted_at(live):
    """When the newest of these prices was made (unix seconds), or None."""
    return max((q.get("regularMarketTime") or 0 for q in live.values()), default=0) or None


def _market_members(key):
    """The companies on a stock market's map: the weekly job's list, else the one shipped with the code."""
    if db.enabled():
        try:
            rows = _db_rows("SELECT symbol, name, sector, industry FROM market_members "
                            "WHERE market = %s ORDER BY rank", (key,))
            if rows:
                return rows
        except Exception as e:
            log.warning("market_members unavailable for %s, using the shipped list: %s: %s", key, type(e).__name__, e)
    return market_map.seed_members(key)


def _stock_market_map(key):
    """A stock market's largest companies by industry, live from Yahoo. US stocks Yahoo doesn't answer for
    come from the nightly snapshot; the other markets fall back to their last good map (cached())."""
    def load():
        members = cached("mapmembers:" + key, 3600, lambda: _market_members(key))
        syms = [m["symbol"] for m in members]
        live = _live_quotes(syms)
        at, state = _quoted_at(live), next((q["marketState"] for q in live.values() if q.get("marketState")), None)
        quotes = dict(live)
        if key == "us" and db.enabled() and len(live) < len(syms):
            for r in _safe(_db_rows, "SELECT symbol, price, change_pct, market_cap FROM quotes "
                                     "WHERE symbol = ANY(%s)", ([s for s in syms if s not in live],)) or []:
                quotes[r["symbol"]] = {"regularMarketPrice": r["price"], "regularMarketChangePercent": r["change_pct"],
                                       "marketCap": r["market_cap"]}
        own = market_map.MARKETS[key]["currency"]
        pairs = {f"{c}{own}=X": c for c in market_map.currencies(key, quotes)}
        rates = {pairs[s]: q.get("regularMarketPrice") for s, q in _live_quotes(list(pairs)).items() if s in pairs}
        items = market_map.build(key, members, quotes, rates)
        if not items or len(items) < len(syms) / 2:   # half a market would be a wrong map: better the last good one
            raise UpstreamError(f"quotes for only {len(items)} of {len(syms)} {key} stocks", 502)
        return {"items": items, "live": bool(live), "state": state, "scale": 3, "currency": own,
                "tz": market_map.MARKETS[key]["tz"], "tzl": market_map.MARKETS[key]["tzl"],
                "asOf": int(time.time()), "at": at}
    return cached("marketmap:" + key, 60, load)


def _sp500_map():
    """S&P 500 members sized by market cap: live Yahoo quotes, else the nightly snapshot.
    Also carries each stock's 50/200-day averages (used by the breadth gauge)."""
    def load():
        members = _sp500_members()
        syms = [m["symbol"] for m in members]
        snap = {r["symbol"]: r for r in _db_rows(
            "SELECT symbol, price, change_pct, market_cap, ma50, ma200 FROM quotes "
            "WHERE symbol = ANY(%s)", (syms,))}
        live = _live_quotes(syms)
        state, items = None, []
        for m in members:
            s, q, l = m["symbol"], snap.get(m["symbol"]) or {}, live.get(m["symbol"]) or {}
            state = state or l.get("marketState")
            mc = l.get("marketCap") or q.get("market_cap")
            if not mc:
                continue
            ch = l.get("regularMarketChangePercent")
            items.append({"s": s, "lb": s.replace("-", "."), "n": m["name"], "sec": m["sector"], "ind": m["sub_industry"],
                          "mc": mc, "p": l.get("regularMarketPrice") or q.get("price"),
                          "ch": round(ch if ch is not None else (q.get("change_pct") or 0), 3),
                          "ma50": l.get("fiftyDayAverage") or q.get("ma50"),
                          "ma200": l.get("twoHundredDayAverage") or q.get("ma200")})
        market_map.split_classes(items)
        items.sort(key=lambda x: -x["mc"])
        return {"items": items, "live": bool(live), "state": state, "scale": 3,
                "asOf": int(time.time()), "at": _quoted_at(live)}
    return cached("marketmap:sp500", 60, load)


def _curated_map(key):
    spec, size_field, scale = MAP_SETS[key]

    def load():
        live = _live_quotes([s for s, _, _ in spec])
        state, items = None, []
        for sym, label, group in spec:
            q = live.get(sym) or {}
            if q.get("regularMarketChangePercent") is None:
                continue
            state = state or q.get("marketState")
            size = q.get(size_field) if size_field else 1
            if not size:
                continue
            items.append({"s": sym, "lb": label, "n": q.get("shortName") or label, "sec": group,
                          "mc": size, "p": q.get("regularMarketPrice"),
                          "ch": round(q["regularMarketChangePercent"], 3)})
        if not items:
            raise UpstreamError("no quotes", 502)
        if size_field:
            items.sort(key=lambda x: -x["mc"])
        return {"items": items, "live": True, "state": state, "scale": scale,
                "sized": size_field is not None, "asOf": int(time.time()), "at": _quoted_at(live)}
    return cached(f"marketmap:{key}", 60, load)


@app.route("/api/marketmap/today")
def api_marketmap_today():
    """How each market on the map is doing today, by its main index: {set: {"ch": % change, "open": bool}}."""
    def load():
        live = _live_quotes(list(market_map.INDEXES.values()))
        out = {k: {"ch": round(q["regularMarketChangePercent"], 2), "open": q.get("marketState") == "REGULAR"}
               for k, s in market_map.INDEXES.items() if (q := live.get(s) or {}).get("regularMarketChangePercent") is not None}
        if not out:
            raise UpstreamError("no index quotes", 502)
        return out
    try:
        return json_response(cached("marketmap:today", 60, load), 60)
    except Exception as e:
        return error_response(e)


@app.route("/api/marketmap")
def api_marketmap():
    """Treemap data. set=sp500 (default) | etf | futures | crypto | a stock market (market_map.MARKETS)."""
    key = request.args.get("set", "sp500")
    if key != "sp500" and key not in MAP_SETS and key not in market_map.MARKETS:
        return jsonify({"error": "invalid set"}), 400
    try:
        if key == "sp500":
            if not db.enabled():
                return jsonify({"error": "database not configured"}), 503
            d = _sp500_map()
            d = dict(d, items=[{k: v for k, v in it.items() if k not in ("ma50", "ma200")}
                               for it in d["items"]])
        elif key in market_map.MARKETS:
            d = _stock_market_map(key)
        else:
            d = _curated_map(key)
        return json_response(d, 60)
    except Exception as e:
        return error_response(e)


# ── Home page: market sentiment ──────────────────────────────────────────────
# Short- and long-term sentiment composites: sentiment_model.py (method + validation notes).

def _fred_series(series_id, years=3):
    """FRED observations as [[unix_ts, value]]: the API when FRED_API_KEY is set,
    otherwise the public CSV download."""
    def ts(day):
        return int(datetime.datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc).timestamp())

    def load():
        start = (datetime.date.today() - datetime.timedelta(days=365 * years)).isoformat()
        pts = []
        if FRED_API_KEY:
            r = http.get("https://api.stlouisfed.org/fred/series/observations",
                         params={"series_id": series_id, "api_key": FRED_API_KEY, "file_type": "json",
                                 "observation_start": start}, timeout=10)
            if not r.ok:
                raise UpstreamError(f"FRED {series_id} returned {r.status_code}", r.status_code)
            rows = [(o.get("date"), o.get("value")) for o in r.json().get("observations") or []]
        else:
            r = http.get("https://fred.stlouisfed.org/graph/fredgraph.csv",
                         params={"id": series_id, "cosd": start}, timeout=30)
            if not r.ok:
                raise UpstreamError(f"FRED {series_id} CSV returned {r.status_code}", r.status_code)
            rows = [ln.split(",", 1) for ln in r.text.strip().splitlines()[1:] if "," in ln]
        for day, val in rows:
            try:
                pts.append([ts(day), round(float(val), 4)])
            except (TypeError, ValueError):
                continue
        return pts
    return cached(f"fred:{series_id}:{years}", 6 * 3600, load)


def _yahoo_hist(sym, years, adj=False):
    """Daily closes for `years` years as [[day_ts, close]] (adjusted for dividends if adj)."""
    now = int(time.time())
    d = yahoo_get(f"/v8/finance/chart/{sym}", {"interval": "1d", "period1": now - int(years * 365.25 * 86400), "period2": now})
    r = ((d.get("chart") or {}).get("result") or [{}])[0]
    ts = r.get("timestamp") or []
    ind = r.get("indicators") or {}
    cl = None
    if adj:
        cl = ((ind.get("adjclose") or [{}])[0]).get("adjclose")
    if not cl:
        cl = ((ind.get("quote") or [{}])[0]).get("close") or []
    out = {}
    for t, c in zip(ts, cl):
        if c is not None:
            out[t - t % 86400] = c          # one point per calendar day
    if not out:
        raise UpstreamError(f"no history for {sym}", 502)
    return sorted(out.items())


@app.route("/api/sentiment")
def api_sentiment():
    """Short- and long-term sentiment composites (see sentiment_model.py)."""
    def load():
        yjobs = {"spx": ("^GSPC", 12, False), "vix": ("^VIX", 7, False), "vix3m": ("^VIX3M", 7, False),
                 "spy": ("SPY", 7, True), "tlt": ("TLT", 7, True), "hyg": ("HYG", 7, True), "ief": ("IEF", 7, True),
                 "xly": ("XLY", 7, True), "xlp": ("XLP", 7, True)}
        fjobs = {"nfci": "NFCI", "stlfsi": "STLFSI4", "baa": "BAA10Y", "icsa": "ICSA", "sahm": "SAHMREALTIME"}
        futs = {k: _pool.submit(_yahoo_hist, *a) for k, a in yjobs.items()}
        futs.update({k: _pool.submit(_fred_series, sid, 12) for k, sid in fjobs.items()})
        # A slow or failed source drops out of its group; the result is then kept
        # only briefly so the next request picks it up once it has loaded.
        deadline, partial = time.time() + 20, False
        raw = {}
        for k, f in futs.items():
            try:
                raw[k] = f.result(timeout=max(0.1, deadline - time.time()))
            except Exception as e:
                print(f"[sentiment] {k} unavailable: {type(e).__name__}: {e}"[:300], flush=True)
                raw[k], partial = None, True
        if not raw["spx"]:
            raise UpstreamError("S&P 500 history unavailable", 502)
        days = [t for t, _ in raw["spx"]]
        icsa = raw.pop("icsa") or []
        avg4 = [[icsa[i][0], sum(v for _, v in icsa[i - 3:i + 1]) / 4] for i in range(3, len(icsa))]
        raw["claims_yoy"] = [[avg4[i][0], avg4[i][1] / avg4[i - 52][1] - 1] for i in range(52, len(avg4))]
        raw = {k: v or [] for k, v in raw.items()}
        series = {k: sentiment_model.align(days, pts) for k, pts in raw.items()}
        out = sentiment_model.build(days, series)
        out["partial"] = partial
        return out
    try:
        key = "sentiment:v2"
        out = cached(key, 600, load)
        hit = _cache.get(key)
        if out.get("partial") and hit and hit[0] > time.time() + 60:
            _cache[key] = (time.time() + 60, hit[1])
        return json_response(out, 60 if out.get("partial") else 300)
    except Exception as e:
        return error_response(e)


# ── Home page: trending news + trending tickers ──────────────────────────────

TRENDING_QUERIES = ("stock market", "Wall Street", "earnings", "Federal Reserve", "S&P 500")


def _yahoo_news(q, n=15):
    d = yahoo_get("/v1/finance/search", {"q": q, "newsCount": n, "quotesCount": 0}, timeout=8)
    out = []
    for item in d.get("news") or []:
        if not item.get("link") or not item.get("title"):
            continue
        res = sorted(((item.get("thumbnail") or {}).get("resolutions") or []),
                     key=lambda r: r.get("width") or 0)
        thumb = next((r["url"] for r in res if (r.get("width") or 0) >= 140), None)
        out.append({"id": item.get("uuid") or item["link"], "title": item["title"],
                    "publisher": item.get("publisher"), "link": item["link"],
                    "time": item.get("providerPublishTime"), "thumb": thumb,
                    "tickers": [t for t in (item.get("relatedTickers") or []) if SYMBOL_RE.match(t)]})
    return out


def _trending_news():
    """The market headlines, the same for everyone. features/news.py puts a member's own stocks first."""
    def load():
        seen, items = set(), []
        for res in _pool.map(lambda q: _safe(_yahoo_news, q), TRENDING_QUERIES):
            for n in res or []:
                key = n["title"].strip().lower()
                if key not in seen:
                    seen.add(key)
                    items.append(n)
        if not items:
            raise UpstreamError("no news available", 502)
        items.sort(key=lambda n: -(n["time"] or 0))
        return {"news": items[:40]}
    return cached("trending:news", 600, load)


@app.route("/api/trending/news")
def api_trending_news():
    try:
        return json_response(_trending_news(), 300)
    except Exception as e:
        return error_response(e)


@app.route("/api/trending/tickers")
def api_trending_tickers():
    """Most-searched US tickers right now (Yahoo), with live % change."""
    def load():
        d = yahoo_get("/v1/finance/trending/US", {"count": 25}, timeout=8)
        syms = [q.get("symbol") for q in (((d.get("finance") or {}).get("result") or [{}])[0]
                                          .get("quotes") or []) if q.get("symbol")]
        syms = [s for s in syms if SYMBOL_RE.match(s) and "=" not in s and not s.startswith("^")]
        live = _live_quotes(syms) if syms else {}
        out = []
        for s in syms:
            q = live.get(s) or {}
            if q.get("quoteType") not in (None, "EQUITY", "ETF"):
                continue  # crypto, currencies, futures
            out.append({"symbol": s, "name": q.get("shortName") or q.get("longName") or s,
                        "price": q.get("regularMarketPrice"),
                        "changePct": q.get("regularMarketChangePercent")})
        return {"tickers": out[:12]}
    try:
        return json_response(cached("trending:tickers", 120, load), 120)
    except Exception as e:
        return error_response(e)


@app.route("/api/trending/ipos")
def api_trending_ipos():
    """IPOs priced in the last ~2 months with their move since the IPO price."""
    def month(offset):
        d = datetime.date.today().replace(day=1)
        for _ in range(offset):
            d = (d - datetime.timedelta(days=1)).replace(day=1)
        return d.strftime("%Y-%m")

    def fetch(m):
        return (((nasdaq_get("/api/ipo/calendar", {"date": m}).get("data") or {}).get("priced") or {}).get("rows")) or []

    def load():
        rows = []
        for res in _pool.map(lambda m: _safe(fetch, m), (month(0), month(1))):
            rows.extend(res or [])
        ipos, seen = [], set()
        for r in rows:
            sym = (r.get("proposedTickerSymbol") or "").strip().upper().replace(".", "-")
            if not sym or sym in seen or not SYMBOL_RE.match(sym):
                continue
            seen.add(sym)
            try:
                ipo_price = float(str(r.get("proposedSharePrice") or "").replace("$", "").split("-")[-1])
            except ValueError:
                ipo_price = None
            try:
                day = datetime.datetime.strptime(r.get("pricedDate") or "", "%m/%d/%Y").date()
            except ValueError:
                day = None
            ipos.append({"symbol": sym, "name": r.get("companyName") or sym,
                         "date": day.isoformat() if day else None, "ipoPrice": ipo_price})
        if not ipos:
            raise UpstreamError("no IPO data", 502)
        ipos.sort(key=lambda x: x["date"] or "", reverse=True)
        ipos = ipos[:20]
        live = _live_quotes([i["symbol"] for i in ipos])
        for i in ipos:
            q = live.get(i["symbol"]) or {}
            i["price"] = q.get("regularMarketPrice")
            i["changePct"] = q.get("regularMarketChangePercent")
            i["sinceIpo"] = (round((i["price"] / i["ipoPrice"] - 1) * 100, 2)
                             if i["price"] and i["ipoPrice"] else None)
        return {"ipos": [i for i in ipos if i["price"]][:12]}
    try:
        return json_response(cached("trending:ipos", 900, load), 600)
    except Exception as e:
        return error_response(e)


# ── Accounts, billing, ratings, social ... (features/: one blueprint per feature) ──
import features  # noqa: E402

app.config["HSTS"] = os.environ.get("HSTS", "").lower() in ("1", "true")
features.register(app, quote=_quote, yahoo_get=yahoo_get, cached=cached, table=_screen_table,
                  yahoo_news=_yahoo_news, trending_news=_trending_news, table_now=_screen_table_now,
                  viewer_has=viewer_has, per_viewer=per_viewer, live_quotes=_live_quotes)


# ── Run ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    print(f"\n  Keyn Dashboard running at http://localhost:{PORT}\n")
    app.run(host="0.0.0.0", port=PORT, debug=DEBUG, threaded=True)
