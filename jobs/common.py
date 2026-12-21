"""Shared helpers for data jobs: HTTP, number cleaning, logging."""
import math
import os
import sys
import threading
import time
from datetime import datetime, timezone

import requests

SEC_UA = os.environ.get("SEC_USER_AGENT", "Keyn Dashboard keyn-admin@example.com")

http = requests.Session()
http.mount("https://", requests.adapters.HTTPAdapter(pool_connections=10, pool_maxsize=20))


def log(msg):
    print(f"[{datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S}Z] {msg}", flush=True)


def get(url, headers=None, timeout=30, tries=3, session=None, **kw):
    """GET with retry/backoff on network errors, 429 and 5xx."""
    for i in range(tries):
        try:
            r = (session or http).get(url, headers=headers, timeout=timeout, **kw)
            if r.status_code == 429 or r.status_code >= 500:
                raise requests.HTTPError(f"{r.status_code} from {url}", response=r)
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(2 ** i * 2)
            continue
        r.raise_for_status()  # other 4xx: no point retrying
        return r


_sec_lock = threading.Lock()
_sec_next = [0.0]
SEC_RATE = float(os.environ.get("SEC_RATE", "8"))  # requests/second, SEC allows 10


def sec_get(url, **kw):
    """SEC asks for a descriptive User-Agent and <=10 requests/second (all threads)."""
    with _sec_lock:
        now = time.monotonic()
        wait = _sec_next[0] - now
        _sec_next[0] = max(now, _sec_next[0]) + 1.0 / SEC_RATE
    if wait > 0:
        time.sleep(wait)
    return get(url, headers={"User-Agent": SEC_UA, "Accept-Encoding": "gzip"}, **kw)


def num(v):
    """Finite float or None."""
    if isinstance(v, dict):  # Yahoo sometimes wraps values: {"raw": 1.2}
        v = v.get("raw")
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def int_or_none(v):
    f = num(v)
    return int(f) if f is not None else None


def ts(v):
    """Unix seconds -> aware datetime, or None."""
    f = num(v)
    return datetime.fromtimestamp(f, timezone.utc) if f and f > 0 else None


def die(msg):
    log(msg)
    sys.exit(1)
