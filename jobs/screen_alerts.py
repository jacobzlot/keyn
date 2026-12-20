"""
New-match alerts for saved screens (features/screens.py). Runs after the data jobs each night: every
screen with alerts on is run against the screener table on the server (screener_data.matches, the
screener page's own rules), and the stocks that match now but didn't at its last run are recorded
for the screener's "N new". The plan is checked here, at run time: users whose plan no longer
includes the advanced screener get nothing (and start afresh if they come back). This check needs
a paid plan even when this process can't see the site's paywall switch (the nightly cron has no
STRIPE_SECRET_KEY); PAYWALL=off here gives everyone alerts, for a site with gating off.

Email is optional and best-effort: with RESEND_API_KEY and ALERTS_FROM ("Keyn <alerts@your.domain>")
set, each user with new, unread matches gets at most one email a day. SITE_URL (https://...) adds
links to it. With either key unset, alerts stay in the app.

Guards against bad data nights: a table with under half the stocks of the last run stops the job,
and a column that lost over half its values holds back the screens that filter on it.
"""
import datetime as dt
import html
import os

import requests
from psycopg.types.json import Jsonb

import screener_data
from jobs.common import log

MAX_NEW = 50          # new matches kept per screen per night (biggest companies first)
KEEP_DAYS = 180
WEAK = 0.5            # a column (or the whole table) under this share of the last run's stocks
DECAY = 0.85          # a column that stays low is accepted as its new normal after about 10 nights
RESEND_URL = "https://api.resend.com/emails"
FEATURE = "advanced_screener"


def _entitled(uid):
    """Whether the user's plan includes alerts now. Fails closed: unlike plans.has, it doesn't take
    a missing Stripe key in this process to mean the site is free."""
    from features import plans
    if os.environ.get("PAYWALL", "").lower() in ("off", "0", "false"):
        return True
    plan = plans.plan_of(str(uid))
    return plans.PLANS.index(plan if plan in plans.PLANS else "free") >= plans.PLANS.index(plans.FEATURES[FEATURE])


def _table():
    from app import _screen_table   # the site's own table: scores, grades and moat included
    return _screen_table()


def run(conn, limit=None, table=None):
    screens = conn.execute(
        """SELECT s.user_id, s.id, s.spec, s.matches, s.updated_at FROM screens s
           JOIN profiles p ON p.id = s.user_id
           WHERE s.alerts AND p.deleted_at IS NULL ORDER BY s.user_id, s.id""").fetchall()
    conn.commit()
    if limit:
        screens = screens[:limit]
    found = 0
    if screens:
        found = _run_screens(conn, screens, table or _table())
    _email(conn)
    conn.execute("DELETE FROM screen_matches WHERE found_at < now() - make_interval(days => %s)", (KEEP_DAYS,))
    conn.commit()
    return found


def _run_screens(conn, screens, table):
    n, counts = len(table["cols"]["symbol"]), table["counts"]
    st = conn.execute("SELECT stocks, counts FROM screen_alert_state WHERE id = 1").fetchone()
    prev_n, prev = (st[0], st[1] or {}) if st else (0, {})
    if prev_n and n < WEAK * prev_n:
        raise RuntimeError(f"the screener table has {n} stocks against {prev_n} at the last run; "
                           "no alerts until it recovers")
    weak = {k for k, c in prev.items() if c >= 20 and counts.get(k, 0) < WEAK * c}
    if weak:
        log(f"screen_alerts: columns with under half their stocks since the last run: {', '.join(sorted(weak))}")
    entitled, now = {}, dt.datetime.now()
    found = ran = held = 0
    for uid, sid, spec, last, updated in screens:
        uid = str(uid)
        if uid not in entitled:
            entitled[uid] = _entitled(uid)
        if not entitled[uid]:
            if last is not None:
                conn.execute("UPDATE screens SET matches = NULL, matched_at = NULL WHERE user_id = %s AND id = %s",
                             (uid, sid))
                conn.commit()
            continue
        filters = (spec or {}).get("filters") or []
        if weak & {f.get("k") for f in filters if isinstance(f, dict)}:
            held += 1
            continue
        cur = screener_data.matches(filters, table, now)
        # updated_at unchanged: the user didn't edit the screen (and take a new starting set) meanwhile
        if not conn.execute("""UPDATE screens SET matches = %s, matched_at = now()
                               WHERE user_id = %s AND id = %s AND updated_at = %s AND alerts RETURNING 1""",
                            (cur, uid, sid, updated)).fetchone():
            conn.rollback()
            continue
        if last is not None:
            seen = set(last)
            new = [s for s in cur if s not in seen][:MAX_NEW]
            for s in new:
                conn.execute("INSERT INTO screen_matches (user_id, screen_id, symbol) VALUES (%s, %s, %s)",
                             (uid, sid, s))
            found += len(new)
        conn.commit()
        ran += 1
    keep = {k: (c if k not in weak else round(prev[k] * DECAY)) for k, c in counts.items()}
    conn.execute("""INSERT INTO screen_alert_state (id, stocks, counts, ran_at) VALUES (1, %s, %s, now())
                    ON CONFLICT (id) DO UPDATE SET stocks = EXCLUDED.stocks, counts = EXCLUDED.counts,
                      ran_at = now()""", (n, Jsonb(keep)))
    conn.commit()
    log(f"screen_alerts: ran {ran} screens, {found} new matches, {held} held back")
    return found


# ── Email ───────────────────────────────────────────────────────────────────
def _email(conn):
    """One email per user per day with their new, unread matches. Never fails the job."""
    key, sender = os.environ.get("RESEND_API_KEY", ""), os.environ.get("ALERTS_FROM", "")
    if not (key and sender):
        return 0
    sent = 0
    try:
        site = os.environ.get("SITE_URL", "").rstrip("/")
        users = conn.execute(
            """SELECT DISTINCT m.user_id, p.email FROM screen_matches m
               JOIN profiles p ON p.id = m.user_id
               LEFT JOIN screen_alert_mail e ON e.user_id = m.user_id
               WHERE m.emailed_at IS NULL AND m.read_at IS NULL AND m.found_at > now() - interval '7 days'
                 AND p.email IS NOT NULL AND p.deleted_at IS NULL
                 AND (e.sent_on IS NULL OR e.sent_on < CURRENT_DATE)""").fetchall()
        conn.commit()
        for uid, email in users:
            try:
                if not _entitled(uid):
                    continue
                items = conn.execute(
                    """SELECT m.id, m.screen_id, s.name, m.symbol, t.name FROM screen_matches m
                       JOIN screens s ON s.user_id = m.user_id AND s.id = m.screen_id AND s.alerts
                       LEFT JOIN tickers t ON t.symbol = m.symbol
                       WHERE m.user_id = %s AND m.emailed_at IS NULL AND m.read_at IS NULL
                         AND m.found_at > now() - interval '7 days'
                       ORDER BY s.name, m.screen_id, m.id""", (uid,)).fetchall()
                conn.commit()
                if not items:
                    continue
                r = requests.post(RESEND_URL, timeout=15, json={"from": sender, "to": [email], **message(items, site)},
                                  headers={"Authorization": f"Bearer {key}",
                                           "Idempotency-Key": f"screen-alerts-{uid}-{dt.date.today()}"})
                if r.status_code >= 300:
                    log(f"screen_alerts: email for user {uid} refused: {r.status_code} {r.text[:200]}")
                    continue
                conn.execute("UPDATE screen_matches SET emailed_at = now() WHERE id = ANY(%s)", ([i[0] for i in items],))
                conn.execute("""INSERT INTO screen_alert_mail (user_id, sent_on) VALUES (%s, CURRENT_DATE)
                                ON CONFLICT (user_id) DO UPDATE SET sent_on = EXCLUDED.sent_on""", (uid,))
                conn.commit()
                sent += 1
            except Exception as e:
                conn.rollback()
                log(f"screen_alerts: email for user {uid} failed: {type(e).__name__}: {e}")
    except Exception as e:
        conn.rollback()
        log(f"screen_alerts: emails skipped: {type(e).__name__}: {e}")
    log(f"screen_alerts: {sent} emails sent")
    return sent


def message(items, site=""):
    """Subject, text and HTML for rows of (match id, screen id, screen name, symbol, company)."""
    by = {}
    for _, sid, sname, sym, name in items:
        by.setdefault((sid, sname), []).append((sym, name))
    n, first = len(items), items[0]
    if n == 1:
        subject = f"{first[3]} now matches {first[2]}"
    elif len(by) == 1:
        subject = f"{n} new stocks match {first[2]}"
    else:
        subject = f"{n} new stocks match your screens"
    e = html.escape

    def a(href, label, color):
        return f'<a href="{e(href)}" style="color:{color}">{e(label)}</a>' if site else e(label)

    text, parts = ["New matches on Keyn", ""], []
    for (sid, sname), stocks in by.items():
        link = f"{site}/screener.html?id={sid}" if site else ""
        text.append(sname)
        text += [f"  {sym}  {name or ''}".rstrip() for sym, name in stocks]
        if link:
            text.append(f"  {link}")
        text.append("")
        lis = "".join(f'<li style="margin:4px 0"><b>{a(f"{site}/stock.html?s={sym}", sym, "#0a7f54")}</b> '
                      f'<span style="color:#667085">{e(name or "")}</span></li>' for sym, name in stocks)
        head = a(link, sname, "#101828")
        parts.append(f'<h3 style="margin:20px 0 6px;font-size:16px">{head}</h3>'
                     f'<ul style="margin:0;padding-left:18px;font-size:14px">{lis}</ul>')
    foot = ("You get this email because alerts are on for these screens on Keyn. "
            "To stop them, open a screen in the screener and turn its alerts off.")
    text.append(foot)
    body = (f'<div style="font-family:Inter,Arial,sans-serif;color:#101828;max-width:560px">'
            f'<h2 style="font-size:20px;margin:0 0 4px">New matches on Keyn</h2>{"".join(parts)}'
            f'<p style="margin-top:24px;font-size:12px;color:#667085">{e(foot)}</p></div>')
    return {"subject": subject, "text": "\n".join(text), "html": body}
