"""
Price alerts set on the Technicals chart (features/charts.py). app.py runs `run` once a minute in the
background process: every minute during US trading hours, every 5 minutes outside them for what trades
elsewhere or around the clock.

An alert fires when the price is at or past it, or was during the day since it was set: the day's high
and low cover the time between two checks. It fires once. After a stock split a waiting alert moves
with the price. The plan is checked when it fires, by the site's rule (features/plans.py), so this
process needs the web service's STRIPE_SECRET_KEY and PAYWALL.

Email is optional: RESEND_API_KEY and ALERTS_FROM, and SITE_URL for links, as in jobs/screen_alerts.py.
Without them alerts show on the site only, and the site says so.
"""
import datetime as dt
import html
import os
import re
from zoneinfo import ZoneInfo

import requests

from jobs.common import log

NY = ZoneInfo("America/New_York")
RESEND_URL = "https://api.resend.com/emails"
FEATURE = "technicals"
MAIL_TRIES = 3
KEEP_DAYS = 180
US = re.compile(r"^[A-Z0-9\-]+$")          # no exchange ending, not an index, future or currency


def us_hours(now):
    """Now in New York: regular trading, with some minutes after the close for the last price."""
    m = now.hour * 60 + now.minute
    return now.weekday() < 5 and 9 * 60 + 30 <= m < 16 * 60 + 20


def due(symbols, now):
    """The symbols to check this minute."""
    if us_hours(now):
        return symbols
    return [s for s in symbols if not US.match(s) or s.endswith("-USD")] if now.minute % 5 == 0 else []


def _day(t, tz):
    try:
        z = ZoneInfo(tz or "America/New_York")
    except Exception:
        z = NY
    return dt.datetime.fromtimestamp(t, z).date()


def crossed(a, q):
    """Whether the quote takes the price to the alert. a: price, above, quote_t, high0, low0 (the quote it was set
    against). The day's high or low counts when it was made after the alert: on a later day always, on the
    same day only if it was not already past the alert's price then."""
    price, t = q.get("regularMarketPrice"), q.get("regularMarketTime")
    if not price or not t or t <= a["quote_t"]:
        return False
    hit = (lambda v: v >= a["price"]) if a["above"] else (lambda v: v <= a["price"])
    if hit(price):
        return True
    far, far0 = (q.get("regularMarketDayHigh"), a["high0"]) if a["above"] else (q.get("regularMarketDayLow"), a["low0"])
    if not far or not hit(far):
        return False
    tz = q.get("exchangeTimezoneName")
    return _day(t, tz) > _day(a["quote_t"], tz) or bool(far0) and not hit(far0)


def after_splits(price, since, splits, today):
    """(price in today's shares, day it is good to) for the splits after `since`: [(date, ratio), ...]"""
    for day, ratio in splits:
        if since < day <= today and ratio and ratio > 0:
            price, since = price / ratio, day
    return price, since


def _yahoo_splits(yahoo_get, sym, since, today):
    """Splits since that day, straight from Yahoo: ours are read at night, after the split's first day."""
    start = dt.datetime.combine(since, dt.time(), NY)
    r = yahoo_get(f"/v8/finance/chart/{sym}", {"period1": int(start.timestamp()), "period2": int(dt.datetime.now().timestamp()),
                                               "interval": "1d", "events": "split"}, timeout=10)
    ev = ((((r.get("chart") or {}).get("result") or [{}])[0]).get("events") or {}).get("splits") or {}
    return sorted((_day(x["date"], "America/New_York"), x["numerator"] / x["denominator"]) for x in ev.values()
                  if x.get("numerator") and x.get("denominator"))


def _entitled(uid, seen):
    if uid not in seen:
        from features import plans
        seen[uid] = plans.has(plans.plan_of(uid), FEATURE)
    return seen[uid]


def _move(conn, a, splits, today):
    """Put a waiting alert in today's shares. Its first quote no longer compares, so the high and low go."""
    price, day = after_splits(a["price"], a["split_day"], splits, today)
    if day == a["split_day"]:
        return
    price = float(f"{price:.6g}")
    conn.execute("UPDATE price_alerts SET price = %s, split_day = %s, high0 = NULL, low0 = NULL WHERE id = %s AND fired_at IS NULL",
                 (price, day, a["id"]))
    conn.commit()
    log(f"price_alerts: {a['symbol']} alert {a['id']} moved from {a['price']} to {price} for a split")
    a.update(price=price, split_day=day, high0=None, low0=None)


def run(conn, quotes, yahoo_get, splits=None, now=None):
    """One check. quotes([symbol]) -> {symbol: Yahoo quote}; splits(symbol) -> [(date, ratio)] as read at night.
    Returns how many alerts fired."""
    now = (now or dt.datetime.now(NY)).astimezone(NY)
    today = now.date()
    cur = conn.execute("""SELECT id, user_id::text, symbol, price, above, extract(epoch FROM quote_at)::float8, high0, low0, split_day
                          FROM price_alerts WHERE fired_at IS NULL""")
    keys = ("id", "uid", "symbol", "price", "above", "quote_t", "high0", "low0", "split_day")
    alerts = [dict(zip(keys, r)) for r in cur.fetchall()]
    conn.commit()
    check = set(due(sorted({a["symbol"] for a in alerts}), now))
    fired, seen, got = 0, {}, quotes(sorted(check)) if check else {}
    if splits:
        for a in alerts:
            if a["symbol"] in check:
                try:
                    _move(conn, a, splits(a["symbol"]), today)
                except Exception as e:   # the check at firing time still catches a split
                    conn.rollback()
                    log(f"price_alerts: splits of {a['symbol']} not read: {type(e).__name__}: {e}")
    fresh = {}                           # symbol -> Yahoo's splits, asked for once
    for a in alerts:
        q = got.get(a["symbol"])
        if not q or not crossed(a, q) or not _entitled(a["uid"], seen):
            continue
        try:
            if a["split_day"] < today:   # a price that fell to a tenth may only be a split
                key = (a["symbol"], a["split_day"])
                if key not in fresh:
                    fresh[key] = _yahoo_splits(yahoo_get, a["symbol"], a["split_day"], today)
                _move(conn, a, fresh[key], today)
                if not crossed(a, q):
                    continue
        except Exception as e:
            conn.rollback()
            log(f"price_alerts: {a['symbol']} alert {a['id']} waits, its splits could not be checked: {type(e).__name__}: {e}")
            continue
        if conn.execute("UPDATE price_alerts SET fired_at = now() WHERE id = %s AND fired_at IS NULL RETURNING 1", (a["id"],)).fetchone():
            fired += 1
        conn.commit()
    if check and not got:
        log(f"price_alerts: no prices for {len(check)} stocks")   # ran_at stays, so the site says alerts aren't being checked
    else:
        conn.execute("""INSERT INTO price_alert_state (id, ran_at, email) VALUES (1, now(), %s)
                        ON CONFLICT (id) DO UPDATE SET ran_at = now(), email = EXCLUDED.email""", (mail_on(),))
        conn.commit()
    if fired:
        log(f"price_alerts: {fired} fired")
    _email(conn)
    if now.hour == 4 and now.minute == 0:
        conn.execute("DELETE FROM price_alerts WHERE fired_at < now() - make_interval(days => %s)", (KEEP_DAYS,))
        conn.commit()
    return fired


# ── Email ───────────────────────────────────────────────────────────────────
def mail_on():
    return bool(os.environ.get("RESEND_API_KEY") and os.environ.get("ALERTS_FROM"))


def _email(conn):
    """One email per user for what fired since the last check. At most 3 tries, 10 minutes and more apart, and nothing
    older than a day. A try is counted before it is sent, so two processes never send the same one."""
    if not mail_on():
        return 0
    site, sent = os.environ.get("SITE_URL", "").rstrip("/"), 0
    claimed = conn.execute(
        """UPDATE price_alerts a SET mail_tries = a.mail_tries + 1 FROM profiles p
           WHERE p.id = a.user_id AND p.email IS NOT NULL AND p.deleted_at IS NULL
             AND a.fired_at > now() - interval '1 day' AND a.emailed_at IS NULL AND a.mail_tries < %s
             AND a.fired_at <= now() - make_interval(mins => a.mail_tries * 10)
           RETURNING a.id, a.user_id::text, p.email, a.symbol, a.price, a.above, a.currency""", (MAIL_TRIES,)).fetchall()
    conn.commit()
    by = {}
    for aid, uid, email, *what in claimed:
        by.setdefault((uid, email), []).append((aid, *what))
    for (uid, email), items in by.items():
        ids = sorted(i[0] for i in items)
        try:
            r = requests.post(RESEND_URL, timeout=15, json={"from": os.environ["ALERTS_FROM"], "to": [email], **message(items, site)},
                              headers={"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}",
                                       "Idempotency-Key": "price-alerts-" + "-".join(map(str, ids))[:200]})
            if r.status_code >= 300:
                log(f"price_alerts: email for user {uid} refused: {r.status_code} {r.text[:200]}")
                continue
            conn.execute("UPDATE price_alerts SET emailed_at = now() WHERE id = ANY(%s)", (ids,))
            conn.commit()
            sent += 1
        except Exception as e:
            conn.rollback()
            log(f"price_alerts: email for user {uid} failed: {type(e).__name__}: {e}")
    if sent:
        log(f"price_alerts: {sent} emails sent")
    return sent


SIGNS = {"USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥", "HKD": "HK$", "CAD": "C$", "AUD": "A$", "INR": "₹"}


def amount(v, currency):
    n = f"{v:,.2f}" if v >= 1 else f"{v:.4g}"
    c = currency or "USD"
    return SIGNS[c] + n if c in SIGNS else f"{n} {c}"


def message(items, site=""):
    """Subject, text and HTML for rows of (alert id, symbol, price, above, currency)."""
    e = html.escape
    says = [(sym, f"{sym} {'rose' if above else 'fell'} to {amount(price, cur)}") for _, sym, price, above, cur in items]
    subject = says[0][1] if len(says) == 1 else f"{len(says)} of your price alerts were reached"
    foot = "You get this email because you set a price alert on Keyn. Each alert is sent once."
    link = lambda sym: f"{site}/stock.html?s={requests.utils.quote(sym)}&chart=1#technicals"
    text = "\n".join([line + (f"\n  {link(sym)}" if site else "") for sym, line in says] + ["", foot])
    lis = "".join(f'<li style="margin:6px 0"><b>{e(line)}</b>' + (f' <a href="{e(link(sym))}" style="color:#7a2fe6">Open the chart</a>' if site else "") + "</li>"
                  for sym, line in says)
    body = (f'<div style="font-family:Inter,Arial,sans-serif;color:#101828;max-width:560px">'
            f'<h2 style="font-size:20px;margin:0 0 8px">{e(subject)}</h2><ul style="margin:0;padding-left:18px;font-size:14px">{lis}</ul>'
            f'<p style="margin-top:24px;font-size:12px;color:#667085">{e(foot)}</p></div>')
    return {"subject": subject, "text": text, "html": body}
