"""Nightly refresh of linked brokerage holdings (features/brokers.py), so portfolios stay current
for users who don't open the site. Skips users whose plan no longer includes broker_link."""
import os
import time

from jobs.common import log


def enabled():
    return all(os.environ.get(k) for k in ("SNAPTRADE_CLIENT_ID", "SNAPTRADE_CONSUMER_KEY", "BROKER_SECRET_KEY"))


def run(conn, limit=None):
    from features import brokers, plans
    from features.common import ApiError
    if not brokers.live():
        log("brokers: SnapTrade is not configured, nothing to do")
        return 0
    users = [str(r[0]) for r in conn.execute(
        """SELECT u.user_id FROM broker_users u
           WHERE EXISTS (SELECT 1 FROM broker_connections c WHERE c.user_id = u.user_id)
             AND (u.synced_at IS NULL OR u.synced_at < now() - interval '12 hours')
           ORDER BY u.synced_at NULLS FIRST""").fetchall()]
    conn.commit()
    done = failed = 0
    for uid in users[:limit] if limit else users:
        if not plans.has(plans.plan_of(uid), "broker_link"):
            continue
        try:
            brokers.sync_user(uid)
            done += 1
        except ApiError as e:
            failed += 1
            log(f"brokers: {uid}: {e}")
        time.sleep(0.5)   # stay far below SnapTrade's 250 requests/minute
    log(f"brokers: synced {done} users, {failed} failed")
    return done
