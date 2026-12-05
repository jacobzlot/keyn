"""
F-5: insider transactions from SEC Form 4.

Each night we read the SEC daily index for new Form 4 / 4-A filings, keep the
ones whose issuer is in our universe, download the filing and store each
non-derivative transaction (buys, sells, grants, option exercises, ...).
First run backfills INSIDER_BACKFILL_DAYS (default 30).

Transaction codes: P buy, S sale, A grant/award, M option exercise,
F tax withholding, G gift, D disposition to issuer, C conversion, X exercise.
"""
import os
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import requests

from jobs import sec_index
from jobs.common import log, num, sec_get

FORMS = {"4", "4/A"}
ARCHIVE = "https://www.sec.gov/Archives/"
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


def run(conn, lookback=None, limit=None):
    lookback = lookback or int(os.environ.get("INSIDER_BACKFILL_DAYS", "30"))
    known = {r[0] for r in conn.execute(
        "SELECT DISTINCT cik FROM tickers WHERE active AND cik IS NOT NULL")}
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
                    with conn.cursor() as cur:
                        cur.executemany(INSERT, trades)
                    day_rows += len(trades)
        conn.commit()
        log(f"  insiders {day}: {len(todo)} filings, {day_rows} transactions, {day_failed} failed")
        written += day_rows
        failed += day_failed
        if day_failed <= max(5, len(todo) // 20):  # mostly fine: don't revisit this day
            sec_index.mark_done(conn, "insiders", day)
    log(f"insiders: {written} transactions written, {failed} filings failed")
    return written
