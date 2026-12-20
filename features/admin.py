"""
Admin commands (run on the app host, with DATABASE_URL set):

  python -m features.admin grant you@example.com     make an account an admin
  python -m features.admin revoke you@example.com
  python -m features.admin comp you@example.com 12   give Keyn Unlocked for 12 months (omit months: forever)
"""
import sys

import db


def _user(conn, email):
    r = conn.execute("SELECT id, handle FROM profiles WHERE lower(email) = lower(%s) AND deleted_at IS NULL",
                     (email,)).fetchone()
    if not r:
        sys.exit(f"No account with email {email}. Sign up on the site first.")
    return r


def main(argv):
    if len(argv) < 2 or argv[0] not in ("grant", "revoke", "comp"):
        sys.exit(__doc__)
    cmd, email = argv[0], argv[1]
    with db.connect(autocommit=True) as conn:
        uid, handle = _user(conn, email)
        if cmd in ("grant", "revoke"):
            conn.execute("UPDATE profiles SET is_admin = %s WHERE id = %s", (cmd == "grant", uid))
            print(f"@{handle} is {'now' if cmd == 'grant' else 'no longer'} an admin")
        else:
            months = int(argv[2]) if len(argv) > 2 else None
            conn.execute("""INSERT INTO entitlements (user_id, plan, source, source_ref, ends_at)
                            VALUES (%s, 'pro', 'admin', 'cli', CASE WHEN %s::int IS NULL THEN NULL
                                    ELSE now() + make_interval(months => %s::int) END)
                            ON CONFLICT (user_id, source, source_ref) DO UPDATE
                            SET ends_at = EXCLUDED.ends_at, status = 'active', updated_at = now()""",
                         (uid, months, months))
            print(f"@{handle} has Keyn Unlocked {'for ' + str(months) + ' months' if months else 'with no end date'}")


if __name__ == "__main__":
    main(sys.argv[1:])
