"""
F-6: institutional holdings from SEC 13F-HR filings.

Each night:
  1. Read the SEC daily index for new 13F-HR / 13F-HR/A filings, download each
     filing and store its share positions (summed per CUSIP; options, bonds and
     principal amounts are skipped).
  2. Map new CUSIPs to tickers with OpenFIGI (largest holdings first; free tier
     is 250 lookups/minute, more with OPENFIGI_API_KEY).
  3. Rebuild inst_summary (holders / shares / value per stock per quarter).
Only the two most recent report quarters are kept.
The first run backfills INST_BACKFILL_DAYS (default 160, i.e. two quarters of
filings); expect it to take an hour or more.
"""
import os
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import requests

from jobs import sec_index
from jobs.common import http, log, sec_get

FORMS = {"13F-HR", "13F-HR/A"}
ARCHIVE = "https://www.sec.gov/Archives/"
OPENFIGI_URL = "https://api.openfigi.com/v3/mapping"
KEEP_PERIODS = 2

DOC_RE = re.compile(r"<DOCUMENT>(.*?)</DOCUMENT>", re.S)
XML_RE = re.compile(r"<XML>(.*?)</XML>", re.S | re.I)
HDR_PERIOD = re.compile(r"CONFORMED PERIOD OF REPORT:\s*(\d{8})")
HDR_FILED = re.compile(r"FILED AS OF DATE:\s*(\d{8})")
HDR_NAME = re.compile(r"FILER:\s*COMPANY DATA:\s*COMPANY CONFORMED NAME:\s*(.+)")
HDR_CIK = re.compile(r"FILER:\s*COMPANY DATA:.*?CENTRAL INDEX KEY:\s*(\d+)", re.S)
CUSIP_RE = re.compile(r"^[0-9A-Z]{8}[0-9]$")


def _d8(s):
    return date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def quarter_end(d):
    """Most recent calendar quarter end on or before d."""
    q_month = (d.month - 1) // 3 * 3  # 0, 3, 6, 9
    if q_month == 0:
        return date(d.year - 1, 12, 31)
    nxt = date(d.year, q_month + 1, 1)
    return nxt - timedelta(1)


def oldest_kept_period(today=None):
    """Quarter ends we keep: the last KEEP_PERIODS fully-due quarters plus the one being filed."""
    p = quarter_end(today or date.today())
    for _ in range(KEEP_PERIODS):
        p = quarter_end(p - timedelta(1))
    return p


# ── Parsing ─────────────────────────────────────────────────────────────────

def parse_filing(text):
    """Full submission .txt -> (meta dict, {cusip: [shares, value]})."""
    head = text[:5000]
    period, filed = HDR_PERIOD.search(head), HDR_FILED.search(head)
    name, cik = HDR_NAME.search(head), HDR_CIK.search(head)
    if not (period and filed and cik):
        raise ValueError("missing SEC header fields")
    meta = {"period": _d8(period.group(1)), "filed": _d8(filed.group(1)),
            "filer_cik": int(cik.group(1)),
            "filer_name": (name.group(1).strip() if name else "Unknown")[:200],
            "amendment_type": None}
    holdings = {}
    for doc in DOC_RE.findall(text):
        m = XML_RE.search(doc)
        if not m:
            continue
        xml = m.group(1).strip()
        if "informationTable" in xml[:2000]:
            _parse_infotable(xml, holdings)
        elif "edgarSubmission" in xml[:2000]:
            am = re.search(r"<(?:\w+:)?amendmentType>\s*([^<]+)<", xml)
            if am:
                meta["amendment_type"] = am.group(1).strip().upper()
    _fix_thousands(holdings)
    return meta, holdings


def _fix_thousands(holdings):
    """Since 2023 13F values are in dollars, but some managers still report
    thousands. Typical implied prices are $10-$500/share; a median under $0.50
    means the filing is in thousands."""
    prices = sorted(v / s for s, v in holdings.values() if s and v)
    if len(prices) >= 3 and prices[len(prices) // 2] < 0.5:
        for h in holdings.values():
            h[1] *= 1000


def _parse_infotable(xml, holdings):
    root = ET.fromstring(xml.encode("utf-8", "replace"))
    for row in root:
        if _local(row.tag) != "infoTable":
            continue
        f = {}
        for el in row.iter():
            tag = _local(el.tag)
            if el.text and el.text.strip():
                f[tag] = el.text.strip()
        if f.get("putCall") or f.get("sshPrnamtType", "SH").upper() != "SH":
            continue
        cusip = (f.get("cusip") or "").upper()
        if not CUSIP_RE.match(cusip):
            continue
        try:
            shares = int(float(f.get("sshPrnamt", "0").replace(",", "")))
            value = int(float(f.get("value", "0").replace(",", "")))
        except ValueError:
            continue
        if shares <= 0:
            continue
        h = holdings.setdefault(cusip, [0, 0])
        h[0] += shares
        h[1] += value


def fetch(item):
    accession, filename, form = item
    try:
        text = sec_get(ARCHIVE + filename, timeout=120).text
        meta, holdings = parse_filing(text)
        meta.update(accession=accession, form=form)
        return meta, holdings, None
    except (requests.RequestException, ET.ParseError, ValueError) as e:
        return {"accession": accession}, None, e


# ── Storage ─────────────────────────────────────────────────────────────────

def save(conn, meta, holdings):
    """Insert one filing and keep `effective` flags right for its manager/period."""
    with conn.cursor() as cur:
        replaces = meta["form"] == "13F-HR" or meta["amendment_type"] != "NEW HOLDINGS"
        if replaces:
            # an original or restatement supersedes earlier filings for the period
            cur.execute("""UPDATE inst_filings SET effective = false
                           WHERE filer_cik = %s AND period = %s AND filed_date <= %s""",
                        (meta["filer_cik"], meta["period"], meta["filed"]))
        cur.execute("""INSERT INTO inst_filings (accession, filer_cik, filer_name, period, form,
                           amendment_type, filed_date, positions, total_value, effective)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, true)
                       ON CONFLICT (accession) DO NOTHING""",
                    (meta["accession"], meta["filer_cik"], meta["filer_name"], meta["period"],
                     meta["form"], meta["amendment_type"], meta["filed"], len(holdings),
                     sum(v for _, v in holdings.values())))
        if cur.rowcount and holdings:
            with cur.copy("COPY inst_holdings (accession, cusip, shares, value) FROM STDIN") as cp:
                for cusip, (shares, value) in holdings.items():
                    cp.write_row((meta["accession"], cusip, shares, value))
    conn.commit()


# ── CUSIP -> ticker ─────────────────────────────────────────────────────────

def map_cusips(conn, limit):
    """Look up unmapped CUSIPs, biggest total holdings first."""
    key = os.environ.get("OPENFIGI_API_KEY", "")
    per_req, pause = (100, 0.25) if key else (10, 2.5)  # 25 req/6s with key, 25 req/min without
    known = {r[0] for r in conn.execute("SELECT symbol FROM tickers")}
    todo = [r[0] for r in conn.execute("""
        SELECT h.cusip FROM inst_holdings h JOIN inst_filings f USING (accession)
        LEFT JOIN cusip_map m ON m.cusip = h.cusip
        WHERE f.effective AND m.cusip IS NULL
        GROUP BY h.cusip ORDER BY sum(h.value) DESC LIMIT %s""", (limit,))]
    headers = {"Content-Type": "application/json"}
    if key:
        headers["X-OPENFIGI-APIKEY"] = key
    mapped = 0
    for i in range(0, len(todo), per_req):
        batch = todo[i:i + per_req]
        jobs = [{"idType": "ID_CUSIP", "idValue": c, "exchCode": "US"} for c in batch]
        for attempt in range(4):
            r = http.post(OPENFIGI_URL, json=jobs, headers=headers, timeout=30)
            if r.status_code == 429:
                time.sleep(int(r.headers.get("ratelimit-reset", "30")) + 1)
                continue
            r.raise_for_status()
            break
        else:
            log("  openfigi: still rate-limited, stopping for this run")
            break
        rows = []
        for cusip, res in zip(batch, r.json()):
            sym = None
            for d in res.get("data") or []:
                t = (d.get("ticker") or "").replace("/", "-").upper()
                if t in known:
                    sym = t
                    break
            rows.append((cusip, sym))
            mapped += sym is not None
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO cusip_map (cusip, symbol) VALUES (%s, %s) "
                            "ON CONFLICT (cusip) DO NOTHING", rows)
        conn.commit()
        time.sleep(pause)
    log(f"  openfigi: {len(todo)} CUSIPs looked up, {mapped} matched a ticker")
    return mapped


def rebuild_summary(conn, oldest):
    with conn.cursor() as cur:
        cur.execute("DELETE FROM inst_summary")
        cur.execute("""
            INSERT INTO inst_summary (symbol, period, holders, shares, value)
            SELECT m.symbol, f.period, count(DISTINCT f.filer_cik), sum(h.shares), sum(h.value)
            FROM inst_holdings h
            JOIN inst_filings f USING (accession)
            JOIN cusip_map m ON m.cusip = h.cusip AND m.symbol IS NOT NULL
            WHERE f.effective AND f.period >= %s
            GROUP BY m.symbol, f.period""", (oldest,))
        n = cur.rowcount
        # drop quarters we no longer show
        cur.execute("DELETE FROM inst_filings WHERE period < %s", (oldest,))
    conn.commit()
    return n


# ── Job ─────────────────────────────────────────────────────────────────────

def run(conn, lookback=None, limit=None, map_limit=None):
    lookback = lookback or int(os.environ.get("INST_BACKFILL_DAYS", "160"))
    map_limit = map_limit or int(os.environ.get("OPENFIGI_MAX_PER_RUN", "6000"))
    oldest = oldest_kept_period()
    filings = failed = 0
    for day in sec_index.pending_days(conn, "institutions", lookback):
        rows = sec_index.filings(day)
        if rows is None:
            if sec_index.missing_ok(day):
                sec_index.mark_done(conn, "institutions", day)
            continue
        todo = {}
        for form, _cik, filename in rows:
            if form in FORMS:
                acc = filename.rsplit("/", 1)[-1].removesuffix(".txt")
                todo.setdefault(acc, (acc, filename, form))
        seen = {r[0] for r in conn.execute(
            "SELECT accession FROM inst_filings WHERE accession = ANY(%s)", (list(todo),))}
        items = sorted(v for k, v in todo.items() if k not in seen)
        if limit:
            items = items[:limit]
        day_ok = day_failed = 0
        with ThreadPoolExecutor(max_workers=4) as ex:
            for meta, holdings, err in ex.map(fetch, items):
                if err is not None:
                    day_failed += 1
                    log(f"  13F {meta['accession']}: {type(err).__name__}: {err}")
                    continue
                if meta["period"] < oldest:
                    continue  # late filing for a quarter we no longer keep
                try:
                    save(conn, meta, holdings)
                    day_ok += 1
                except Exception as e:
                    conn.rollback()
                    day_failed += 1
                    log(f"  13F {meta['accession']}: save failed: {type(e).__name__}: {e}")
        if items:
            log(f"  13F {day}: {day_ok}/{len(items)} filings stored, {day_failed} failed")
        filings += day_ok
        failed += day_failed
        if day_failed <= max(3, len(items) // 20):
            sec_index.mark_done(conn, "institutions", day)

    map_cusips(conn, map_limit)
    stocks = rebuild_summary(conn, oldest)
    log(f"institutions: {filings} filings stored, {failed} failed; {stocks} stock-quarters summarised")
    return filings
