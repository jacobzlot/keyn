"""
F-5: insider transactions from SEC Form 4.

Each night we read the SEC daily index for new Form 4 / 4-A filings, keep the
ones whose issuer is in our universe, download the filing and store each
non-derivative transaction (buys, sells, grants, option exercises, ...).
First run backfills INSIDER_BACKFILL_DAYS (default 30). The quarters before that come from
SEC's quarterly data sets (one file per quarter; past(), a job of its own), and the days between
the newest of those files and the first day read here from the daily index.

Transaction codes: P buy, S sale, A grant/award, M option exercise,
F tax withholding, G gift, D disposition to issuer, C conversion, X exercise.
"""
import csv
import io
import os
import re
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

import requests

from jobs import sec_index
from jobs.common import log, num, sec_get

FORMS = {"4", "4/A"}
ARCHIVE = "https://www.sec.gov/Archives/"
QUARTER_URL = ("https://www.sec.gov/files/structureddata/data/insider-transactions-data-sets/"
               "{y}q{q}_form345.zip")
QUARTERS = 7     # before this one; the site shows 8
READ = "insider_quarters_read"   # the quarterly files read with the numbers known now; 'insider_quarters' is what the site can show
GAP_DAYS = 400   # how far back the daily filings are read when SEC hasn't published the quarterly files since
XML_RE = re.compile(r"<XML>(.*?)</XML>", re.S | re.I)


def _t(el, path):
    """Text of el/path, also unwrapping the Form 4 <x><value>..</value></x> pattern."""
    node = el.find(path)
    if node is None:
        return None
    v = node.find("value")
    text = (v if v is not None else node).text
    return text.strip() if text and text.strip() else None


def _flag(el, path):
    return (_t(el, path) or "").lower() in ("1", "true")


def _relationship(owner):
    rel = owner.find("reportingOwnerRelationship")
    if rel is None:
        return None
    parts = []
    if _flag(rel, "isOfficer"):
        parts.append(_t(rel, "officerTitle") or "Officer")
    if _flag(rel, "isDirector"):
        parts.append("Director")
    if _flag(rel, "isTenPercentOwner"):
        parts.append("10% Owner")
    if _flag(rel, "isOther"):
        parts.append(_t(rel, "otherText") or "Other")
    return ", ".join(parts) or None


def parse(xml_text, accession, filed):
    """Form 4 XML -> list of row tuples (see INSERT below)."""
    root = ET.fromstring(xml_text)
    issuer_cik = int(_t(root, "issuer/issuerCik") or 0)
    symbol = (_t(root, "issuer/issuerTradingSymbol") or "").upper().replace(".", "-") or None
    owners = root.findall("reportingOwner")
    if not owners or not issuer_cik:
        return []
    first = owners[0]
    names = [_t(o, "reportingOwnerId/rptOwnerName") for o in owners]
    names = [n for n in names if n]
    owner_name = (" / ".join(names[:2]) + (f" +{len(names) - 2}" if len(names) > 2 else "")) or "Unknown"
    owner_cik = int(_t(first, "reportingOwnerId/rptOwnerCik") or 0) or None
    relationship = _relationship(first)
    rows = []
    for seq, tx in enumerate(root.findall("nonDerivativeTable/nonDerivativeTransaction")):
        shares = num(_t(tx, "transactionAmounts/transactionShares"))
        price = num(_t(tx, "transactionAmounts/transactionPricePerShare"))
        ad = _t(tx, "transactionAmounts/transactionAcquiredDisposedCode")
        trade_date = _t(tx, "transactionDate")
        rows.append((
            accession, seq, issuer_cik, symbol, owner_name, owner_cik, relationship,
            date.fromisoformat(trade_date[:10]) if trade_date else None, filed,
            _t(tx, "transactionCoding/transactionCode"),
            None if ad is None else ad == "A",
            shares, price, round(shares * price, 2) if shares and price else None,
            num(_t(tx, "postTransactionAmounts/sharesOwnedFollowingTransaction")),
            None if _t(tx, "ownershipNature/directOrIndirectOwnership") is None
            else _t(tx, "ownershipNature/directOrIndirectOwnership") == "D",
        ))
    return rows


def fetch(item):
    accession, filename, filed = item
    try:
        text = sec_get(ARCHIVE + filename, timeout=30).text
        m = XML_RE.search(text)
        if not m:
            return accession, [], None
        return accession, parse(m.group(1).strip(), accession, filed), None
    except (requests.RequestException, ET.ParseError, ValueError) as e:
        return accession, None, e


INSERT = """INSERT INTO insider_trades (accession, seq, issuer_cik, symbol, owner_name, owner_cik,
    relationship, trade_date, filed_date, code, acquired, shares, price, value, shares_after, direct)
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT (accession, seq) DO NOTHING"""


def quarter_starts(today, n=QUARTERS):
    """First days of the n quarters before today's, oldest first."""
    out, d = [], date(today.year, (today.month - 1) // 3 * 3 + 1, 1)
    for _ in range(n):
        d = date(d.year - (d.month == 1), (d.month - 4) % 12 + 1, 1)
        out.append(d)
    return out[::-1]


def next_quarter(start):
    return date(start.year + (start.month == 10), start.month % 12 + 3 if start.month < 10 else 1, 1)


def _day(s):
    """'15-JAN-2026' -> date."""
    try:
        return datetime.strptime(s.strip(), "%d-%b-%Y").date()
    except (AttributeError, ValueError):
        return None


def parse_quarter(data, known):
    """SEC's quarterly Form 3/4/5 data set (zip of tab-separated tables) -> rows as parse() gives them,
    for issuers in `known` ({number a company files under or did: today's}). An amended filing repeats the trades it corrects: only its new ones count."""
    z = zipfile.ZipFile(io.BytesIO(data))

    def table(name):
        with z.open(next(n for n in z.namelist() if n.upper().endswith(name))) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, "utf-8", errors="replace"), delimiter="\t",
                                      quoting=csv.QUOTE_NONE)

    subs, owners = {}, {}
    for r in table("SUBMISSION.TSV"):
        cik, filed = num(r["ISSUERCIK"]), _day(r["FILING_DATE"])
        if r["DOCUMENT_TYPE"] in FORMS and filed and cik in known:
            sym = (r.get("ISSUERTRADINGSYMBOL") or "").upper().replace(".", "-") or None
            subs[r["ACCESSION_NUMBER"]] = (known[int(cik)], sym, filed, r["DOCUMENT_TYPE"] != "4")
    for r in table("REPORTINGOWNER.TSV"):
        if r["ACCESSION_NUMBER"] in subs:
            owners.setdefault(r["ACCESSION_NUMBER"], []).append(r)

    def who(acc):
        ls = owners.get(acc) or [{}]
        names = [n for n in (o.get("RPTOWNERNAME") for o in ls) if n]
        name = " / ".join(names[:2]) + (f" +{len(names) - 2}" if len(names) > 2 else "")
        rel = (ls[0].get("RPTOWNER_RELATIONSHIP") or "").upper()
        parts = [t for key, t in (("OFFICER", ls[0].get("RPTOWNER_TITLE") or "Officer"), ("DIRECTOR", "Director"),
                                  ("TENPERCENT", "10% Owner"), ("OTHER", ls[0].get("RPTOWNER_TXT") or "Other")) if key in rel]
        return name or "Unknown", int(num(ls[0].get("RPTOWNERCIK")) or 0) or None, ", ".join(parts) or None

    rows, amended, seqs, seen = [], [], {}, set()
    for r in table("NONDERIV_TRANS.TSV"):
        acc = r["ACCESSION_NUMBER"]
        if acc not in subs:
            continue
        cik, sym, filed, is_amended = subs[acc]
        name, owner, rel = who(acc)
        shares, price = num(r["TRANS_SHARES"]), num(r["TRANS_PRICEPERSHARE"])
        ad, held = r.get("TRANS_ACQUIRED_DISP_CD"), r.get("DIRECT_INDIRECT_OWNERSHIP")
        seq = seqs[acc] = seqs.get(acc, -1) + 1
        row = (acc, seq, cik, sym, name, owner, rel, _day(r["TRANS_DATE"]), filed, r.get("TRANS_CODE") or None,
               ad == "A" if ad else None, shares, price, round(shares * price, 2) if shares and price else None,
               num(r.get("SHRS_OWND_FOLWNG_TRANS")), held == "D" if held else None)
        if is_amended:
            amended.append(row)
        else:
            seen.add((cik, owner, *row[7:8], row[9], shares, price))
            rows.append(row)
    return rows + [r for r in amended if (r[2], r[5], r[7], r[9], r[11], r[12]) not in seen]


def moved(data, now, known):
    """Pairs (today's number, another one) of the tickers that a quarterly file has under a number no listed company uses:
    the company may have moved to a new number since. now: {ticker: today's number}."""
    z, pairs = zipfile.ZipFile(io.BytesIO(data)), set()
    with z.open(next(n for n in z.namelist() if n.upper().endswith("SUBMISSION.TSV"))) as f:
        for r in csv.DictReader(io.TextIOWrapper(f, "utf-8", errors="replace"), delimiter="\t", quoting=csv.QUOTE_NONE):
            cik, sym = num(r["ISSUERCIK"]), (r.get("ISSUERTRADINGSYMBOL") or "").strip().upper().replace(".", "-")
            if cik and int(cik) not in known and sym in now:
                pairs.add((now[sym], int(cik)))
    return pairs


def _known(conn):
    """{number a listed company files under, or did before it got a new one: today's number}"""
    ciks = {r[0]: r[0] for r in conn.execute("SELECT DISTINCT cik FROM tickers WHERE active AND cik IS NOT NULL")}
    old = conn.execute("SELECT before, cik FROM cik_before WHERE ok").fetchall()
    return {**{before: cik for before, cik in old if cik in ciks}, **ciks}


def _tickers(conn):
    return dict(conn.execute("SELECT symbol, cik FROM tickers WHERE active AND NOT is_etf AND cik IS NOT NULL").fetchall())


def past(conn, limit=None):
    """The quarters before the daily filings begin, then the days in between. Fails when a file can't be read,
    after loading the others, so that it is tried again."""
    rows, failed = backfill(conn, _known(conn), now=_tickers(conn))
    if rows and not limit:
        run(conn)
    if failed:
        raise RuntimeError("; ".join(failed))
    return rows


def backfill(conn, known, today=None, now=None):
    """Loads the quarters before the daily filings begin, once each. -> (transactions written, [what failed])."""
    today = today or date.today()
    first = conn.execute("SELECT min(day) FROM sec_index_done WHERE job = 'insiders'").fetchone()[0]
    done = {r[0] for r in conn.execute("SELECT day FROM sec_index_done WHERE job = %s", (READ,))}
    written, failed, starts = 0, [], quarter_starts(today)
    for start in reversed(starts):   # newest first: a gap hides everything before it
        if start in done or (first and first <= start):
            continue
        name = f"{start.year}q{(start.month + 2) // 3}"
        try:
            data = sec_get(QUARTER_URL.format(y=start.year, q=(start.month + 2) // 3), timeout=120).content
            rows, pairs = parse_quarter(data, known), moved(data, now or {}, known)
        except (requests.RequestException, zipfile.BadZipFile, KeyError, StopIteration, RuntimeError) as e:
            log(f"  insiders {name}: not loaded, {type(e).__name__}: {e}")
            failed.append(f"{name}: {type(e).__name__}: {e}")
            continue
        if start < starts[-4]:   # older than any 12-month figure on the site: only what the quarterly chart needs
            rows = [r for r in rows if r[9] in ("P", "S")]
        have = {r[0] for r in conn.execute(
            "SELECT DISTINCT accession FROM insider_trades WHERE filed_date >= %s AND filed_date < %s",
            (start, next_quarter(start)))}
        rows = [r for r in rows if r[0] not in have]
        with conn.cursor() as cur:
            for i in range(0, len(rows), 5000):
                cur.executemany(INSERT, rows[i:i + 5000])
            if pairs:   # looked into by jobs/renumbered.py
                cur.executemany("INSERT INTO cik_before (cik, before) VALUES (%s, %s) ON CONFLICT DO NOTHING", sorted(pairs))
        conn.execute("INSERT INTO sec_index_done (job, day) VALUES (%s, %s) ON CONFLICT DO NOTHING", (READ, start))
        sec_index.mark_done(conn, "insider_quarters", start)   # commits the rows with it
        written += len(rows)
        log(f"  insiders {name}: {len(rows)} transactions from the quarterly file")
    return written, failed


def run(conn, lookback=None, limit=None):
    lookback = lookback or int(os.environ.get("INSIDER_BACKFILL_DAYS", "30"))
    known = _known(conn)
    last = conn.execute("SELECT max(day) FROM sec_index_done WHERE job = 'insider_quarters'").fetchone()[0]
    if last and not limit:   # the days between the last quarterly file and the first daily one
        lookback = max(lookback, min(GAP_DAYS, (date.today() - next_quarter(last)).days))
    written = failed = 0
    for day in sec_index.pending_days(conn, "insiders", lookback):
        rows = sec_index.filings(day)
        if rows is None:
            if sec_index.missing_ok(day):
                sec_index.mark_done(conn, "insiders", day)
            continue
        # A Form 4 is listed under both the issuer and each reporting owner
        by_acc = {}
        for form, cik, filename in rows:
            if form not in FORMS:
                continue
            acc = filename.rsplit("/", 1)[-1].removesuffix(".txt")
            entry = by_acc.setdefault(acc, [filename, False])
            entry[1] = entry[1] or cik in known
        seen = {r[0] for r in conn.execute(
            "SELECT DISTINCT accession FROM insider_trades WHERE filed_date = %s", (day,))}
        todo = [(acc, fn, day) for acc, (fn, ours) in by_acc.items() if ours and acc not in seen]
        if limit:
            todo = todo[:limit]
        day_rows = day_failed = 0
        with ThreadPoolExecutor(max_workers=4) as ex:
            for acc, trades, err in ex.map(fetch, todo):
                if err is not None:
                    day_failed += 1
                    continue
                if trades:
                    trades = [(*r[:2], known.get(r[2], r[2]), *r[3:]) for r in trades]
                    with conn.cursor() as cur:
                        cur.executemany(INSERT, trades)
                    day_rows += len(trades)
        conn.commit()
        log(f"  insiders {day}: {len(todo)} filings, {day_rows} transactions, {day_failed} failed")
        written += day_rows
        failed += day_failed
        # a filing that couldn't be read is tried again for a few nights, then the day is left if it is mostly fine
        if not day_failed or (sec_index.missing_ok(day) and day_failed <= max(5, len(todo) // 20)):
            sec_index.mark_done(conn, "insiders", day)
    log(f"insiders: {written} transactions written, {failed} filings failed")
    return written
