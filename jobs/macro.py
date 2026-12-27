"""
Macro page data: every indicator of macro_data.py, whole history, into macro_series.

Runs nightly and reads what is due: yearly indicators once a week, the others every night. A source that
fails, or suddenly covers far fewer countries, leaves the stored copy as it was.
"""
import time

import macro_data
from jobs.common import get, log

YEARLY_EVERY, OTHERS_EVERY = 6.5 * 24, 20   # hours
KEEP_SHARE = 0.7     # a new copy must have at least this share of the countries stored before


def save(conn, key, data):
    had = conn.execute("SELECT countries FROM macro_series WHERE indicator = %s", (key,)).fetchone()
    if had and len(data) < had[0] * KEEP_SHARE:
        raise macro_data.SourceError(f"{len(data)} countries, {had[0]} stored: kept the old copy")
    conn.execute("""INSERT INTO macro_series (indicator, body, countries, fetched_at) VALUES (%s, %s, %s, now())
                    ON CONFLICT (indicator) DO UPDATE SET body = EXCLUDED.body, countries = EXCLUDED.countries,
                    fetched_at = now()""", (key, macro_data.dumps(data), len(data)))


def run(conn, limit=None, fetch=None):
    fetch = fetch or (lambda key: macro_data.fetch(key, get))
    age = {k: float(h) for k, h in conn.execute(
        "SELECT indicator, EXTRACT(EPOCH FROM now() - fetched_at) / 3600 FROM macro_series")}
    conn.execute("DELETE FROM macro_series WHERE NOT indicator = ANY(%s)", (list(macro_data.INDICATORS),))   # ones we dropped
    conn.commit()   # no transaction stays open during the downloads
    due = [k for k in macro_data.INDICATORS
           if age.get(k, 1e9) > (YEARLY_EVERY if macro_data.yearly(k) else OTHERS_EVERY)][:limit]
    done, failed = 0, []
    for key in due:
        try:
            save(conn, key, fetch(key))
            conn.commit()
            done += 1
        except Exception as e:   # the other indicators still get theirs
            conn.rollback()
            log(f"macro: {key}: {type(e).__name__}: {e}")
            failed.append(key)
        time.sleep(0.2)
    if len(failed) > max(3, len(due) * 0.2):   # a few hiccups are retried tomorrow; more means a source is down
        raise RuntimeError(f"{len(failed)} of {len(due)} not updated: {', '.join(failed[:12])}")
    return done
