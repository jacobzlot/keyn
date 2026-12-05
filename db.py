"""
Postgres access + migrations.

DATABASE_URL unset -> database features are off and the site runs as before.
Migrations are plain SQL files in migrations/NNN_name.sql, applied in order
once each, tracked in schema_migrations. Run: python db.py
"""
import os
import pathlib
import threading

DATABASE_URL = os.environ.get("DATABASE_URL", "")
MIGRATIONS = pathlib.Path(__file__).resolve().parent / "migrations"
_LOCK_ID = 727001  # pg advisory lock so two processes never migrate at once

_pool = None
_pool_lock = threading.Lock()


def enabled():
    return bool(DATABASE_URL)


def pool():
    """Shared connection pool. Use: with db.pool().connection() as conn: ..."""
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                from psycopg_pool import ConnectionPool
                _pool = ConnectionPool(
                    DATABASE_URL,
                    min_size=1,
                    max_size=int(os.environ.get("DB_POOL_MAX", "10")),
                    timeout=10,
                    open=True,
                )
    return _pool


def connect(**kw):
    """A standalone connection (for jobs)."""
    import psycopg
    return psycopg.connect(DATABASE_URL, **kw)


def migrate(log=print):
    if not enabled():
        log("DATABASE_URL not set; skipping migrations")
        return []
    applied = []
    with connect(autocommit=True) as conn:
        conn.execute("SELECT pg_advisory_lock(%s)", (_LOCK_ID,))
        try:
            conn.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT now())""")
            done = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
            for f in sorted(MIGRATIONS.glob("*.sql")):
                if f.stem in done:
                    continue
                with conn.transaction():
                    conn.execute(f.read_text())
                    conn.execute("INSERT INTO schema_migrations (version) VALUES (%s)", (f.stem,))
                applied.append(f.stem)
                log(f"applied migration {f.stem}")
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (_LOCK_ID,))
    if not applied:
        log("migrations up to date")
    return applied


if __name__ == "__main__":
    migrate()
