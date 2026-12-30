"""
Companies that got a new SEC number (CIK).

A company that puts a new parent on top (ExxonMobil Holdings, Sysco Holdings) keeps its ticker, but the parent files
under a number of its own and SEC has none of the earlier years there. sync() finds such pairs, checks them and joins
what is stored under the old number to the new one; the SEC jobs then read both numbers (before(), numbers()).

Where a pair comes from: the universe job sees a ticker's number change, or SEC's insider filings have a ticker under
another number than its own (jobs/insiders.py). A ticker can also pass to an unrelated company, so SEC's own record has to confirm the pair.
"""
import re

import requests

from jobs.common import log, sec_get

SUBMISSIONS = "https://data.sec.gov/submissions/CIK{:010d}.json"
_before = {}     # new number -> old one, as load() read it


def load(conn):
    _before.clear()
    _before.update(conn.execute("SELECT cik, before FROM cik_before WHERE ok ORDER BY found_at").fetchall())


def before(cik):
    return _before.get(cik)


def numbers(cik):
    """The numbers to look under, today's first."""
    return [cik, _before[cik]] if cik in _before else [cik]


def add_facts(d, more):
    """companyfacts d with the periods of `more` it lacks."""
    for ns, names in more.items():
        for n, c in names.items():
            units = d.setdefault("facts", {}).setdefault(ns, {}).setdefault(n, {"units": {}})["units"]
            for u, rs in c.get("units", {}).items():
                old = units.setdefault(u, [])
                have = {(r.get("start"), r["end"]) for r in old}
                old += [r for r in rs if (r.get("start"), r["end"]) not in have]
    return d


SAME = (("us-gaap", "Assets"), ("us-gaap", "NetIncomeLoss"), ("ifrs-full", "Assets"), ("ifrs-full", "ProfitLoss"))


def same_books(new, old):
    """False when both report the same periods and most figures differ: in a merger the books that go on can be the other
    company's."""
    met = agree = 0
    for ns, name in SAME:
        a, b = (((d.get("facts") or {}).get(ns) or {}).get(name, {}).get("units") or {} for d in (new, old))
        for unit in a.keys() & b.keys():
            was = {(r.get("start"), r["end"]): r["val"] for r in b[unit]}
            for key, v in {(r.get("start"), r["end"]): r["val"] for r in a[unit]}.items():
                if key in was:
                    met += 1
                    agree += abs(v - was[key]) <= 0.05 * abs(was[key])
    return not met or 2 * agree >= met


def took_over(new, old):
    """Whether SEC's records (submissions JSON) show `new` as the company `old` was: the same trade and first word of the
    name, or one of the two when it filed as a successor (8-K12B, 8-K12G3)."""
    word = lambda d: re.sub(r"^the ", "", (d.get("name") or "").lower()).split(" ")[0].strip(",.")
    alike = (bool(word(new)) and word(new) == word(old)) + (bool(new.get("sic")) and new.get("sic") == old.get("sic"))
    forms = ((new.get("filings") or {}).get("recent") or {}).get("form") or []
    return alike >= (1 if any(f.startswith("8-K12") for f in forms) else 2)


def _record(cik):
    try:
        return sec_get(SUBMISSIONS.format(cik), timeout=30).json()
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return {}
        raise


def changed(conn, now):
    """Notes the tickers whose number is about to change. now: {symbol: its number in the new list}."""
    pairs = {(now[s], cik) for s, cik in conn.execute("SELECT symbol, cik FROM tickers WHERE active AND NOT is_etf AND cik IS NOT NULL")
             if now.get(s) and now[s] != cik}
    for p in pairs:
        conn.execute("INSERT INTO cik_before (cik, before) VALUES (%s, %s) ON CONFLICT DO NOTHING", p)
    return len(pairs)


def sync(conn):
    """Finds pairs, checks the new ones and joins their history. Then load()."""
    conn.execute("""INSERT INTO cik_before (cik, before)
        SELECT DISTINCT t.cik, i.issuer_cik FROM insider_trades i JOIN tickers t ON t.symbol = i.symbol
        WHERE t.active AND NOT t.is_etf AND t.cik IS NOT NULL AND i.issuer_cik <> t.cik
        ON CONFLICT DO NOTHING""")
    conn.commit()
    # a number still in use by a listed company isn't one that was left behind
    todo = conn.execute("""SELECT b.cik, b.before FROM cik_before b WHERE b.ok IS NULL
        AND EXISTS (SELECT 1 FROM tickers t WHERE t.active AND t.cik = b.cik)
        AND NOT EXISTS (SELECT 1 FROM tickers t WHERE t.active AND t.cik = b.before)
        AND NOT EXISTS (SELECT 1 FROM cik_before o WHERE o.ok AND (o.cik = b.cik OR (o.cik = b.before AND o.before = b.cik)))""").fetchall()
    for cik, old in todo:
        try:
            ok = took_over(_record(cik), _record(old))
        except Exception as e:      # looked at again next time
            log(f"  renumbered: {old} -> {cik}: {type(e).__name__}: {e}")
            continue
        conn.execute("UPDATE cik_before SET ok = %s WHERE cik = %s AND before = %s", (ok, cik, old))
        conn.commit()
    new = conn.execute("SELECT cik, before FROM cik_before WHERE ok AND NOT adopted").fetchall()
    for cik, old in new:
        adopt(conn, cik, old)
    if todo or new:
        log(f"renumbered: {len(todo)} pairs checked, {len(new)} companies joined to their history")
    load(conn)


def adopt(conn, cik, old):
    """Joins what is stored under the old number to the new one and has the SEC jobs read the company again."""
    both = {"cik": cik, "old": old}
    conn.execute("UPDATE insider_trades SET issuer_cik = %(cik)s WHERE issuer_cik = %(old)s", both)
    cols = "period_end, total, long_term, adds_up, long_only, overnight, lines, accession, filed"
    conn.execute(f"INSERT INTO balance_debt (cik, {cols}) SELECT %(cik)s, {cols} FROM balance_debt WHERE cik = %(old)s "
                 "ON CONFLICT DO NOTHING", both)
    conn.execute("DELETE FROM balance_sheets_read WHERE cik = %(cik)s AND accession = 'none'", both)
    conn.execute("DELETE FROM business_facts WHERE cik = %(cik)s AND accession IS NULL", both)   # "no annual report", from the new number only
    conn.execute("UPDATE sec_facts_state SET version = 0 WHERE cik = %(cik)s", both)
    conn.execute("INSERT INTO sec_events (cik, founded_wd) SELECT %(cik)s, founded_wd FROM sec_events WHERE cik = %(old)s "
                 "ON CONFLICT (cik) DO UPDATE SET founded_wd = COALESCE(sec_events.founded_wd, EXCLUDED.founded_wd)", both)
    conn.execute("UPDATE sec_events SET checked_at = NULL WHERE cik = %(cik)s", both)
    conn.execute("DELETE FROM sec_index_done WHERE job = 'insider_quarters_read'")   # its older insider trades are read next
    conn.execute("UPDATE cik_before SET adopted = true WHERE cik = %(cik)s AND before = %(old)s", both)
    conn.commit()
