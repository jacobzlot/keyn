"""
Which ETFs hold each stock, nightly, from the funds' own reports to the SEC (form N-PORT).

Every ETF reports its full holdings each quarter; the SEC publishes them about two months after the
quarter ends. For each ETF whose next report should be out by now:
  1. ask EDGAR for the fund's latest N-PORT (one small request)
  2. if it is a new one, download it and keep its positions in stocks we cover (CUSIP -> ticker comes
     from jobs/institutions.py), and in etf_reports.facts what its own page shows (funds.py)
  3. the first time, read the monthly money in and out from the reports before it too
The first run reads every ETF, most traded first, and stops after ETF_MINUTES; the next nights carry on.
"""
import os
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import requests
from psycopg.types.json import Jsonb

import funds as fund_facts
from jobs.common import log, sec_get

FUNDS = "https://www.sec.gov/files/company_tickers_mf.json"
LATEST = ("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={}&type=NPORT-P"
          "&dateb=&owner=include&count=10&output=atom")
REPORT = "https://www.sec.gov/Archives/edgar/data/{}/{}/primary_doc.xml"
TRUSTS = {"SPY": 884394, "DIA": 1041130, "MDY": 936958}   # single-fund trusts: not in the SEC's list of fund tickers
NEXT_REPORT = timedelta(days=92 + 50)   # a quarter later, filed up to 60 days after that
RETRY = timedelta(days=4)
NO_REPORT = timedelta(days=30)          # commodity, currency and brand-new funds
OLD_REPORTS = 7                         # two years of money in and out with the newest one
MIN_VALUE = 100_000                     # dollars; smaller positions are never shown
ENTRY_RE = re.compile(r"<accession-number>([\d-]+)</accession-number>")


def funds():
    """{ETF or fund ticker: (cik, what EDGAR finds its reports by)}"""
    d = sec_get(FUNDS, timeout=60).json()
    i = {k: n for n, k in enumerate(d["fields"])}
    out = {r[i["symbol"]].upper(): (r[i["cik"]], r[i["seriesId"]]) for r in d["data"] if r[i["symbol"]]}
    out.update({s: (c, str(c)) for s, c in TRUSTS.items()})
    return out


def is_due(period, checked, today, facts=True):
    """Whether a fund may have published a report we don't have yet, or one we have not read in full."""
    if checked is None or (period is not None and not facts):
        return True
    if period is None:
        return today - checked >= NO_REPORT
    return today >= period + NEXT_REPORT and today - checked >= RETRY


def parse(xml):
    """N-PORT XML -> (day the holdings are from, {cusip: [share of the fund, dollars]} of the shares it owns, facts)."""
    period, out, facts = None, {}, fund_facts.Report()
    for _, el in ET.iterparse(xml):
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "repPdDate" and period is None:
            period = date.fromisoformat(el.text.strip())
        if tag == "fundInfo":
            facts.head(el, period)
        if tag != "invstOrSec":
            continue
        f = {c.tag.rsplit("}", 1)[-1]: (c.text or "").strip() for c in el}
        facts.position(el, f, period)
        el.clear()
        cusip = f.get("cusip", "").upper()
        if f.get("assetCat") != "EC" or f.get("payoffProfile") != "Long" or not re.fullmatch(r"[0-9A-Z]{8}[0-9]", cusip) or cusip == "0" * 9:
            continue
        try:
            w, v = float(f.get("pctVal", "")) / 100, float(f.get("valUSD", ""))
        except ValueError:
            continue
        if v > 0 and 0 < w <= 1:
            h = out.setdefault(cusip, [0.0, 0.0])
            h[0] += w
            h[1] += v
    if period is None:
        raise ValueError("no report date in the filing")
    return period, out, facts.done()


def parse_flows(xml):
    """Only the monthly money in and out, which stand before the holdings: {"2026-07": [in, out, net assets]}."""
    period = None
    for _, el in ET.iterparse(xml):
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "repPdDate" and period is None:
            period = date.fromisoformat(el.text.strip())
        if tag == "fundInfo":
            facts = fund_facts.Report()
            facts.head(el, period)
            return facts.flows
    return {}


def report(cik, acc, read):
    with sec_get(REPORT.format(cik, acc.replace("-", "")), timeout=120, stream=True) as r:
        r.raw.decode_content = True
        return read(r.raw)


def fetch(item):
    """(symbol, cik, series, accession we have, its flows) -> (symbol, accession, period, holdings, facts, error);
    holdings None = nothing new, accession None = the fund files no such report."""
    sym, cik, series, have, flows = item
    try:
        feed = sec_get(LATEST.format(series), timeout=60).text
        found = ENTRY_RE.findall(feed)
        if not found:
            return sym, None, None, None, None, None
        acc = found[0]
        if acc == have:
            return sym, acc, None, None, None, None
        period, holdings, facts = report(cik, acc, parse)
        flows = dict(flows or {})
        if not flows:   # two years of money in and out are in the reports before this one
            for old in found[1:1 + OLD_REPORTS]:
                try:
                    flows = {**report(cik, old, parse_flows), **flows}
                except (requests.RequestException, ET.ParseError, ValueError, OSError):
                    pass   # a gap in the history, not a reason to drop the holdings
        facts["flows"] = fund_facts.months({**flows, **facts["flows"]})
        return sym, acc, period, holdings, facts, None
    except (requests.RequestException, ET.ParseError, ValueError, OSError) as e:
        return sym, None, None, None, None, e


def save(conn, sym, acc, period, holdings, facts, cusips):
    rows = {}
    for cusip, (w, v) in holdings.items():
        s = cusips.get(cusip)
        if s and s != sym:
            r = rows.setdefault(s, [0.0, 0.0])
            r[0] += w
            r[1] += v
    for h in facts["top"]:
        h["s"] = cusips.get(h.pop("cusip", None)) or h.get("s")
        if h["s"] == sym:
            h["s"] = None
    with conn.cursor() as cur:
        cur.execute("INSERT INTO etf_reports (symbol, period, accession, facts, checked_at) VALUES (%s, %s, %s, %s, now()) "
                    "ON CONFLICT (symbol) DO UPDATE SET period = EXCLUDED.period, accession = EXCLUDED.accession, facts = EXCLUDED.facts, checked_at = now()",
                    (sym, period, acc, Jsonb(facts)))
        cur.execute("DELETE FROM etf_holdings WHERE etf = %s", (sym,))
        with cur.copy("COPY etf_holdings (etf, symbol, weight, value) FROM STDIN") as cp:
            for s, (w, v) in rows.items():
                if v >= MIN_VALUE:
                    cp.write_row((sym, s, w, round(v)))
    conn.commit()


def load_one(conn, sym, known):
    """Read one fund's report now, for a page opened before the nightly job got to it. False: it files none."""
    if sym not in known:
        return False
    sym, acc, period, holdings, facts, err = fetch((sym, *known[sym], None, None))
    if err is not None:
        raise err
    if holdings is None:
        return False
    want = list(set(holdings) | {h["cusip"] for h in facts["top"] if h.get("cusip")})
    cusips = dict(conn.execute("SELECT cusip, symbol FROM cusip_map WHERE symbol IS NOT NULL AND cusip = ANY(%s)", (want,)).fetchall())
    save(conn, sym, acc, period, holdings, facts, cusips)
    return True


def run(conn, limit=None):
    cusips = dict(conn.execute("SELECT cusip, symbol FROM cusip_map WHERE symbol IS NOT NULL").fetchall())
    if not cusips:
        raise RuntimeError("no CUSIPs mapped yet: run the institutions job first")
    known, today = funds(), date.today()
    if len(known) < 5000:
        raise RuntimeError(f"the SEC's fund list has only {len(known)} tickers")
    conn.execute("DELETE FROM etf_reports r USING tickers t WHERE t.symbol = r.symbol AND NOT (t.active AND t.is_etf)")
    conn.commit()
    todo = [(s, *known[s], acc if full else None, flows) for s, acc, period, checked, full, flows in conn.execute("""
                SELECT t.symbol, r.accession, r.period, r.checked_at::date, r.facts IS NOT NULL, r.facts->'flows' FROM tickers t
                LEFT JOIN etf_reports r USING (symbol) LEFT JOIN quotes q USING (symbol)
                WHERE t.is_etf AND t.active
                ORDER BY q.price * q.avg_volume_3m DESC NULLS LAST, t.symbol""").fetchall()
            if s in known and is_due(period, checked, today, full)][:limit]
    stop = time.monotonic() + 60 * float(os.environ.get("ETF_MINUTES", "45"))
    new = seen = failed = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        for i in range(0, len(todo), 60):   # in small batches, so few filings are in memory at once
            if time.monotonic() > stop:
                log(f"  etf_holdings: time is up, {len(todo) - i} funds left for the next run")
                break
            for sym, acc, period, holdings, facts, err in ex.map(fetch, todo[i:i + 60]):
                if err is not None:   # not marked as checked: tried again tomorrow
                    failed += 1
                    if failed <= 10:
                        log(f"  etf_holdings {sym}: {type(err).__name__}: {err}")
                    continue
                seen += 1
                if holdings is None:
                    conn.execute("INSERT INTO etf_reports (symbol) VALUES (%s) ON CONFLICT (symbol) DO UPDATE SET checked_at = now()", (sym,))
                    conn.commit()
                else:
                    save(conn, sym, acc, period, holdings, facts, cusips)
                    new += 1
    log(f"etf_holdings: {seen} funds checked, {new} new reports, {failed} failed")
    if failed > max(20, (seen + failed) // 5):
        raise RuntimeError(f"{failed} of {seen + failed} fund reports could not be read")
    return new
