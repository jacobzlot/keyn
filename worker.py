"""
Background worker (KEYN_ROLE=worker): the loops that must run once for the whole site, kept out
of the web service so it can run on any number of instances.

  python worker.py

Starts what app.py runs for this role (the KEYN index intraday sampler, the one-time backfill of
the biggest companies) plus housekeeping (pruning old rate-limit events). A Postgres advisory lock makes it a singleton:
a second worker (an overlapping deploy, a scaled-up service) waits until the first one stops.
Exits non-zero when the lock's connection or the sampler dies, so the platform restarts it.
"""
import os
import signal
import sys
import threading

os.environ["KEYN_ROLE"] = "worker"   # read by app.py at import

import db  # noqa: E402

LEADER_LOCK = 727002   # db.py uses 727001 for migrations
stop = threading.Event()


def log(msg):
    print(f"[worker] {msg}", flush=True)


def _leader():
    """Wait for the singleton lock and return the connection that holds it (None: no lock).
    A session lock, so it needs DATABASE_DIRECT_URL (session pooler or direct), not port 6543."""
    if db.transaction_pooler(db.DIRECT_URL):
        log("no session-capable DATABASE_DIRECT_URL: running without the singleton lock")
        return None
    conn = db.connect(autocommit=True)
    waiting = False
    while not stop.is_set():
        if conn.execute("SELECT pg_try_advisory_lock(%s)", (LEADER_LOCK,)).fetchone()[0]:
            return conn
        if not waiting:
            log("another worker is running; waiting for it to stop")
            waiting = True
        stop.wait(10)
    conn.close()
    return None


def _housekeeping():
    """Clean-up that should run once for the whole site, not once per web instance."""
    from features import common
    while not stop.is_set():
        try:
            common.prune_rate_events()
        except Exception as e:
            log(f"housekeeping failed: {type(e).__name__}: {e}")
        stop.wait(6 * 3600)


def main():
    signal.signal(signal.SIGTERM, lambda *_: stop.set())   # platforms stop services with SIGTERM
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    if not db.enabled():
        log("DATABASE_URL is not set: the background loops need the database; idling")
        while not stop.wait(3600):
            pass
        return 0
    lock = _leader()
    if stop.is_set():
        return 0
    import app  # noqa: F401  (starts the background loops for KEYN_ROLE=worker)
    threading.Thread(target=_housekeeping, name="housekeeping", daemon=True).start()
    log("running: " + ", ".join(sorted(t.name for t in threading.enumerate() if t.daemon)))
    while not stop.wait(30):
        if lock is not None:
            try:
                lock.execute("SELECT 1")
            except Exception as e:   # the lock went with the connection: another worker may take over
                log(f"lost the lock connection ({type(e).__name__}); exiting to restart")
                return 1
        if not any(t.name == "index-sampler" and t.is_alive() for t in threading.enumerate()):
            log("index sampler stopped; exiting to restart")
            return 1
    log("stopping")
    return 0


if __name__ == "__main__":
    sys.exit(main())
