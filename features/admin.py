"""
Admin commands (run on the app host, with DATABASE_URL set):

  python -m features.admin grant you@example.com     make an account an admin
  python -m features.admin revoke you@example.com
  python -m features.admin comp you@example.com 12   give Keyn Unlocked for 12 months (omit months: forever)
  python -m features.admin reset-test-billing        clear Stripe sandbox records before switching to live keys
"""
import os
import sys

import db


def _user(conn, email):
    r = conn.execute("SELECT id, handle FROM profiles WHERE lower(email) = lower(%s) AND deleted_at IS NULL",
                     (email,)).fetchone()
    if not r:
        sys.exit(f"No account with email {email}. Sign up on the site first.")
    return r


def reset_test_billing(yes=False):
    """Sandbox customers, subscriptions and coupons don't exist in live mode: drop the records of them
    (Stripe subscriptions' access, customer ids, processed event ids, discount codes) so live checkout
    starts clean. Free-access codes and admin grants stay. Refuses while a live key is set here."""
    if os.environ.get("STRIPE_SECRET_KEY", "").startswith(("sk_live_", "rk_live_")):
        sys.exit("STRIPE_SECRET_KEY is a live key here: this would remove real subscriptions. Run it before "
                 "switching to live keys.")
    with db.connect() as conn:
        counts = {
            "Stripe subscriptions": conn.execute("SELECT count(*) FROM entitlements WHERE source = 'stripe'").fetchone()[0],
            "Stripe customers": conn.execute("SELECT count(*) FROM billing_customers").fetchone()[0],
            "discount codes": conn.execute("SELECT count(*) FROM promo_codes WHERE kind = 'discount'").fetchone()[0],
        }
        print(", ".join(f"{v} {k}" for k, v in counts.items()))
        if not yes and input("Delete these sandbox records? Type yes: ").strip().lower() != "yes":
            sys.exit("Nothing changed.")
        codes = [r[0] for r in conn.execute("SELECT code FROM promo_codes WHERE kind = 'discount' ORDER BY code")]
        with conn.transaction():
            conn.execute("DELETE FROM entitlements WHERE source = 'stripe'")
            conn.execute("DELETE FROM billing_customers")
            conn.execute("DELETE FROM stripe_events")
            conn.execute("DELETE FROM promo_redemptions WHERE code = ANY(%s)", (codes,))
            conn.execute("DELETE FROM promo_codes WHERE code = ANY(%s)", (codes,))
    print("Done." + (f" Recreate discount codes in live mode if you still want them: {', '.join(codes)}" if codes else ""))


def main(argv):
    if argv[:1] == ["reset-test-billing"]:
        return reset_test_billing(yes="--yes" in argv)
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
