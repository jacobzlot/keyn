"""
Postgres access + migrations.

DATABASE_URL unset -> database features are off and the site runs as before.
Migrations are plain SQL files in migrations/NNN_name.sql, applied in order
once each, tracked in schema_migrations. Run: python db.py

Connection strings (docs/setup/hosting.md):
  DATABASE_URL         the request pool; may be a transaction pooler (Supabase port 6543).
  DATABASE_DIRECT_URL  optional: a session-capable connection (Supabase session pooler on 5432,
                       or direct) for jobs, migrations and anything that holds session state.
                       Unset: DATABASE_URL is used for everything, as before.
"""
import atexit
import os
import pathlib
import threading

DATABASE_URL = os.environ.get("DATABASE_URL", "")
DIRECT_URL = os.environ.get("DATABASE_DIRECT_URL", "") or DATABASE_URL
MIGRATIONS = pathlib.Path(__file__).resolve().parent / "migrations"
_LOCK_ID = 727001  # pg advisory lock so two processes never migrate at once

_pool = None
_pool_lock = threading.Lock()


def enabled():
    return bool(DATABASE_URL)


def transaction_pooler(url):
    """True when url goes through PgBouncer/Supavisor in transaction mode (Supabase: port 6543;
    or DB_TRANSACTION_POOLER=1). Each transaction may then run on a different server connection,
    so nothing that outlives a transaction (prepared statements, session locks) can be relied on."""
    flag = os.environ.get("DB_TRANSACTION_POOLER", "").lower()
    if flag in ("1", "true", "yes", "0", "false", "no"):
        return flag in ("1", "true", "yes")
    from psycopg.conninfo import conninfo_to_dict
    try:
        return conninfo_to_dict(url).get("port") == "6543"
    except Exception:
        return False


def _options(url):
    # psycopg prepares a query server-side after 5 runs; behind a transaction pooler the next run
    # can land on a connection that never saw it, or one that already has it under that name
    return {"prepare_threshold": None} if transaction_pooler(url) else {}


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
                    kwargs=_options(DATABASE_URL),
                    timeout=10,
                    open=True,
                )
                # closed while threads still run; left to garbage collection at interpreter exit,
                # its threads hang the shutdown (gunicorn workers get killed instead of exiting)
                atexit.register(close)
    return _pool


def close():
    """Close the pool (registered to run at exit)."""
    if _pool is not None:
        _pool.close(timeout=5)


def connect(**kw):
    """A standalone connection (jobs, migrations, admin), on the session-capable URL when set."""
    import psycopg
    return psycopg.connect(DIRECT_URL, **{**_options(DIRECT_URL), **kw})


def migrate(log=print):
    if not enabled():
        log("DATABASE_URL not set; skipping migrations")
        return []
    applied = []
    # Transaction-scoped locks only: they work through any pooler, while a session lock taken
    # through a transaction pooler can stay held on a server connection and block later runs.
    with connect(autocommit=True) as conn:
        with conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(%s)", (_LOCK_ID,))
            conn.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT now())""")
            done = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
        for f in sorted(MIGRATIONS.glob("*.sql")):
            if f.stem in done:
                continue
            with conn.transaction():
                conn.execute("SELECT pg_advisory_xact_lock(%s)", (_LOCK_ID,))
                if conn.execute("SELECT 1 FROM schema_migrations WHERE version = %s", (f.stem,)).fetchone():
                    continue  # another process applied it while this one waited
                conn.execute(f.read_text())
                conn.execute("INSERT INTO schema_migrations (version) VALUES (%s)", (f.stem,))
            applied.append(f.stem)
            log(f"applied migration {f.stem}")
        _close_data_api(conn, log)
    if not applied:
        log("migrations up to date")
    return applied


def _close_data_api(conn, log):
    """Supabase only (it has the anon and authenticated roles). Its Data API (REST and GraphQL,
    reachable with the anon key every browser gets) can read and write any public table those
    roles hold grants on, and Supabase has granted them on new tables by default. KEYN reads its
    data only through this app, so take the grants away, including on tables created later.
    The app's own role owns the tables and is unaffected. Runs on every migrate, so it also
    covers tables restored from a dump; to expose a table on purpose, change this first."""
    import psycopg
    roles = "anon, authenticated"
    try:
        if conn.execute("SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated')").fetchone()[0] < 2:
            return
        granted = conn.execute("""
            SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                                  aclexplode(c.relacl) a
                           WHERE n.nspname = 'public' AND a.grantee::regrole::text IN ('anon', 'authenticated'))
                OR EXISTS (SELECT 1 FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace,
                                  aclexplode(d.defaclacl) a
                           WHERE n.nspname = 'public' AND d.defaclrole = current_user::regrole
                             AND d.defaclobjtype IN ('r', 'S')   -- tables, sequences
                             AND a.grantee::regrole::text IN ('anon', 'authenticated'))""").fetchone()[0]
        if not granted:
            return
        with conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(%s)", (_LOCK_ID,))  # concurrent GRANT/REVOKE can collide
            for kind in ("TABLES", "SEQUENCES"):
                conn.execute(f"REVOKE ALL ON ALL {kind} IN SCHEMA public FROM {roles}")
                conn.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON {kind} FROM {roles}")
        log("revoked Supabase Data API access to public tables")
    except psycopg.Error as e:
        log(f"could not revoke Supabase Data API grants: {type(e).__name__}: {e}")


if __name__ == "__main__":
    migrate()
