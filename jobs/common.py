"""Shared helpers for data jobs: HTTP, number cleaning, logging."""
import math
import os
import sys
import time
from datetime import datetime, timezone

import requests

SEC_UA = os.environ.get("SEC_USER_AGENT", "KEYN Dashboard keyn-admin@example.com")

http = requests.Session()
http.mount("https://", requests.adapters.HTTPAdapter(pool_connections=10, pool_maxsize=20))


def log(msg):
    print(f"[{datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S}Z] {msg}", flush=True)


def get(url, headers=None, timeout=30, tries=3, **kw):
    """GET with retry/backoff on network errors, 429 and 5xx."""
    for i in range(tries):
        try:
            r = http.get(url, headers=headers, timeout=timeout, **kw)
            if r.status_code == 429 or r.status_code >= 500:
                raise requests.HTTPError(f"{r.status_code} from {url}")
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(2 ** i * 2)


def sec_get(url, **kw):
    """SEC asks for a descriptive User-Agent and <=10 requests/second."""
    time.sleep(0.12)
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
