"""
Data for the Macro page (macro.html): how countries compare on growth, prices, rates, debt, trade and more.

  GET /api/macro        the indicators, by category (macro_data.INDICATORS)
  GET /data/world-macro.json   the map: country outlines, names, codes and regions
  GET /api/macro/<id>   every country's whole history of one indicator, so the page can move through time by itself

jobs/macro.py keeps macro_series fresh. An indicator that is not stored yet (a new one, or a site without a
database) is read from its source on the first request and kept in memory.
"""
import datetime as dt
import gzip
import json
import logging
import os
import threading
import time
from functools import lru_cache

from flask import Blueprint, Response, jsonify, request

import db
import macro_data
from features.common import ApiError, one

log = logging.getLogger("keyn.macro")
bp = Blueprint("macro", __name__)

TTL = 3600                   # a stored indicator is read again after an hour
LIVE_TTL = 12 * 3600         # one read from its source: they change monthly at most
RETRY = 120                  # leave a source alone this long after it failed
_live = threading.BoundedSemaphore(4)   # slow sources may hold this many request threads, no more
_mem = {}                    # id -> (expires, gzipped body or None after a failure)
_locks = {k: threading.Lock() for k in macro_data.INDICATORS}


def _get(url, params=None, timeout=20):
    from jobs.common import get
    return get(url, params=params, timeout=min(timeout, 20), tries=1)   # someone is waiting: no slow retries


def _stored(key):
    if not db.enabled():
        return None
    try:
        r = one("SELECT body, fetched_at FROM macro_series WHERE indicator = %s", (key,))
    except Exception as e:   # the source can still answer
        log.warning("macro_series read failed for %s: %s: %s", key, type(e).__name__, e)
        return None
    return (r["body"], r["fetched_at"]) if r else None


def _pack(key, body, at):
    # body is JSON already: put it in as it is instead of parsing a megabyte
    return gzip.compress(f'{{"id":{json.dumps(key)},"updated":{json.dumps(at.date().isoformat())},"data":{body}}}'.encode(), 6)


def _load(key):
    """The gzipped answer for one indicator. One thread loads it; the others wait for that copy."""
    now, hit = time.time(), _mem.get(key)
    if hit and hit[0] > now:
        return hit[1]
    with _locks[key]:
        now, hit = time.time(), _mem.get(key)
        if hit and hit[0] > now:
            return hit[1]
        row = _stored(key)
        if row:
            _mem[key] = (now + TTL, _pack(key, *row))
        elif not _live.acquire(blocking=False):
            return hit[1] if hit else None
        else:
            try:
                body = macro_data.dumps(macro_data.fetch(key, _get, partial=True))
                _mem[key] = (time.time() + LIVE_TTL, _pack(key, body, dt.datetime.now(dt.timezone.utc)))
            except Exception as e:
                log.warning("macro %s: source failed: %s: %s", key, type(e).__name__, e)
                _mem[key] = (time.time() + RETRY, hit[1] if hit else None)   # the last copy, if there is one
            finally:
                _live.release()
        return _mem[key][1]


def _gzipped(body, max_age):
    if "gzip" in request.headers.get("Accept-Encoding", ""):
        resp = Response(body, mimetype="application/json", headers={"Content-Encoding": "gzip"})
    else:
        resp = Response(gzip.decompress(body), mimetype="application/json")
    resp.headers["Vary"] = "Accept-Encoding"
    resp.headers["Cache-Control"] = f"public, max-age={max_age}"
    return resp


@lru_cache(maxsize=1)
def _map():
    with open(os.path.join(macro_data.ROOT, "data", "world-macro.json"), "rb") as f:
        return gzip.compress(f.read(), 9)


@bp.route("/data/world-macro.json")
def world_macro_map():
    return _gzipped(_map(), 86400)


@bp.route("/api/macro")
def api_macro():
    resp = jsonify(macro_data.catalog())
    resp.headers["Cache-Control"] = "public, max-age=600"
    return resp


@bp.route("/api/macro/<key>")
def api_macro_series(key):
    if key not in macro_data.INDICATORS:
        raise ApiError("Unknown indicator", 404)
    body = _load(key)
    if body is None:
        raise ApiError("This indicator is not available right now", 503)
    return _gzipped(body, TTL)
