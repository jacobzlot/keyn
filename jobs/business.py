"""
Business section data from each company's latest annual report (10-K, 20-F, 40-F).

The XBRL instance of the filing tags revenue by product/service, operating
segment and geography, the share of revenue from major customers (>= 10%),
remaining performance obligations (contracted backlog) and deferred revenue.
companyfacts (financials job) drops these dimensional facts, so we read the
filing itself: submissions JSON -> filing index -> instance + label linkbase.

Refreshed for companies that filed an annual report since the last run (SEC
daily index), plus a backfill of companies never read.
"""
import itertools
import json
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import requests

from jobs import renumbered, sec_index
from jobs.common import log, sec_get

ANNUAL_FORMS = ("10-K", "20-F", "40-F", "10-KT")
INDEX_FORMS = {"10-K", "20-F", "40-F", "10-KT", "10-K/A", "20-F/A", "40-F/A"}
SUBMISSIONS = "https://data.sec.gov/submissions/CIK{:010d}.json"
ARCHIVE = "https://www.sec.gov/Archives/edgar/data/{cik}/{acc}/{name}"

REVENUE = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax",
           "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet",
           "Revenue", "RevenueFromContractsWithCustomers"]          # last two: IFRS
AXES = {"ProductOrServiceAxis": "product", "ProductsAndServicesAxis": "product",
        "StatementBusinessSegmentsAxis": "segment", "SegmentsAxis": "segment",
        "StatementGeographicalAxis": "geo", "GeographicalAreasAxis": "geo"}
# contexts may also carry this axis set to the operating-segments total; anything else
# (eliminations, corporate) is not a clean revenue split
OK_EXTRA = {("ConsolidationItemsAxis", "OperatingSegmentsMember"),
            ("SegmentConsolidationItemsAxis", "OperatingSegmentsMember")}
RPO = ["RevenueRemainingPerformanceObligation"]
DEFERRED = ["ContractWithCustomerLiability", "DeferredRevenue", "ContractWithCustomerLiabilityCurrent",
            "DeferredRevenueCurrent", "ContractLiabilities"]
COUNTRIES = {"US": "United States", "CN": "China", "TW": "Taiwan", "JP": "Japan", "GB": "United Kingdom",
             "DE": "Germany", "FR": "France", "CA": "Canada", "KR": "South Korea", "IN": "India",
             "MX": "Mexico", "BR": "Brazil", "NL": "Netherlands", "CH": "Switzerland", "IE": "Ireland",
             "SG": "Singapore", "HK": "Hong Kong", "AU": "Australia", "IT": "Italy", "ES": "Spain",
             "SE": "Sweden", "IL": "Israel", "MY": "Malaysia", "VN": "Vietnam", "TH": "Thailand"}


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _humanize(member):
    """'us-gaap:OilAndGasMember' -> 'Oil And Gas' (used when the label linkbase has nothing)."""
    prefix, _, name = member.partition(":")
    if prefix == "country":
        return COUNTRIES.get(name, name)
    name = re.sub(r"(Segment)?Member$", "", name)
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name).strip()


def _clean_label(text):
    text = re.sub(r"\s*\[(Member|Domain|Axis)\]\s*$", "", (text or "").strip())
    return re.sub(r"\s+(Segment|segment)$", "", text)


def labels(xml_bytes):
    """Label linkbase -> {'prefix:Name': label}, preferring terse over standard labels."""
    root = ET.fromstring(xml_bytes)
    loc, arcs, res = {}, [], {}
    X = "{http://www.w3.org/1999/xlink}"
    for el in root.iter():
        t = _local(el.tag)
        if t == "loc":
            href = el.get(X + "href", "")
            loc[el.get(X + "label")] = href.split("#", 1)[-1].replace("_", ":", 1)
        elif t == "labelArc":
            arcs.append((el.get(X + "from"), el.get(X + "to")))
        elif t == "label":
            role = el.get(X + "role", "").rsplit("/", 1)[-1]
            res.setdefault(el.get(X + "label"), {})[role] = el.text
    out = {}
    for frm, to in arcs:
        if frm in loc and to in res:
            r = res[to]
            text = r.get("terseLabel") or r.get("label")
            if text:
                out[loc[frm]] = _clean_label(text)
    return out


def _parse_instance(xml_bytes, typed=False):
    """typed: also count qualifiers the company wrote itself (like the year an amount falls in) as dimensions."""
    root = ET.fromstring(xml_bytes)
    contexts, units, facts = {}, {}, []
    for el in root:
        t = _local(el.tag)
        if t == "context":
            start = end = inst = None
            dims = []
            for e in el.iter():
                lt = _local(e.tag)
                if lt == "startDate":
                    start = e.text
                elif lt == "endDate":
                    end = e.text
                elif lt == "instant":
                    inst = e.text
                elif lt == "explicitMember":
                    dims.append((e.get("dimension").split(":")[-1], e.text.strip()))
                elif typed and lt == "typedMember":
                    dims.append((e.get("dimension").split(":")[-1], "typed:" + "".join(e.itertext()).strip()))
            try:
                contexts[el.get("id")] = (date.fromisoformat(start) if start else None,
                                          date.fromisoformat(end or inst), tuple(dims))
            except (TypeError, ValueError):
                continue
        elif t == "unit":
            m = [e.text for e in el.iter() if _local(e.tag) == "measure"]
            units[el.get("id")] = m[0].split(":")[-1] if len(m) == 1 else None
        elif el.get("contextRef") and el.text:
            try:
                v = float(el.text)
            except ValueError:
                continue
            facts.append((_local(el.tag), el.get("contextRef"), el.get("unitRef"), v))
    return contexts, units, facts


def _is_parent(values, i, tol=0.006):
    """True if member i equals the sum of 2+ other (smaller) members."""
    target = values[i]
    if target <= 0:
        return False
    others = [v for j, v in enumerate(values) if j != i and 0 < v < target]
    if len(others) < 2 or len(others) > 16:
        return False
    for n in range(2, len(others) + 1):
        for combo in itertools.combinations(others, n):
            if abs(sum(combo) - target) <= target * tol:
                return True
    return False


def extract(inst_bytes, lab_bytes=None):
    """Instance (+ labels) -> dict with fiscal_end, currency, revenue, rpo, deferred,
    customers and rows [(fiscal_end, axis, member, label, value, is_parent)]."""
    contexts, units, facts = _parse_instance(inst_bytes)
    names = labels(lab_bytes) if lab_bytes else {}
    label = lambda m: names.get(m) or _humanize(m)

    def annual(cid):
        c = contexts.get(cid)
        return c and c[0] and 350 <= (c[1] - c[0]).days <= 380

    # Total revenue per fiscal year (no dimensions), first concept that has one
    totals, currency, concept = {}, None, None
    for name in REVENUE:
        for n, cid, unit, v in facts:
            if n == name and annual(cid) and not contexts[cid][2]:
                totals.setdefault(contexts[cid][1], v)
                currency = currency or units.get(unit)
        if totals:
            concept = name
            break
    if not totals:
        return None
    fy = max(totals)
    years = sorted(totals, reverse=True)[:3]

    rows = []
    for axis_name, axis in AXES.items():
        for end in years:
            best = {}
            for name in [concept] + [c for c in REVENUE if c != concept]:
                vals = {}
                for n, cid, unit, v in facts:
                    if n != name or not annual(cid) or contexts[cid][1] != end:
                        continue
                    dims = contexts[cid][2]
                    mine = [m for a, m in dims if a == axis_name]
                    if len(mine) != 1 or any((a, m.split(":")[-1]) not in OK_EXTRA
                                             for a, m in dims if a != axis_name):
                        continue
                    vals.setdefault(mine[0], v)
                if len(vals) > len(best):
                    best = vals
            if len(best) < 2:
                continue
            members = list(best)
            values = [best[m] for m in members]
            parent = [_is_parent(values, i) for i in range(len(values))]
            leaves = sum(v for v, p in zip(values, parent) if not p)
            total = totals.get(end)
            # keep only splits that add up to reported revenue (within 5%)
            if total and abs(leaves - total) > abs(total) * 0.05:
                continue
            rows += [(end, axis, m, label(m)[:120], v, p) for m, v, p in zip(members, values, parent)]

    # Customers >= 10% of revenue (benchmark = revenue/sales, not receivables)
    customers = {}
    for n, cid, unit, v in facts:
        if n != "ConcentrationRiskPercentage1" or cid not in contexts:
            continue
        start, end, dims = contexts[cid]
        d = dict(dims)
        bench = d.get("ConcentrationRiskByBenchmarkAxis", "")
        if "MajorCustomersAxis" not in d or end != fy or not re.search(r"Revenue|Sales", bench) \
                or "Receivable" in bench:
            continue
        m = d["MajorCustomersAxis"]
        pct = v if v <= 1 else v / 100
        lab = label(m)
        # skip aggregates that are not customers ("All others", "US based end customers")
        if re.search(r"\ball other|\bothers?\b|\bbased\b|region|countr|segment", lab, re.I):
            continue
        if 0.05 <= pct <= 1 and pct > customers.get(m, (None, 0))[1]:
            customers[m] = (lab[:80], pct)
    cust = sorted(({"label": l, "pct": round(p, 4)} for l, p in customers.values()), key=lambda c: -c["pct"])

    def latest_instant(concepts):
        for name in concepts:
            vals = [(contexts[cid][1], v) for n, cid, unit, v in facts
                    if n == name and cid in contexts and contexts[cid][0] is None and not contexts[cid][2]]
            if vals:
                end, v = max(vals)
                if abs((end - fy).days) <= 40:
                    return v
        return None

    return {"fiscal_end": fy, "currency": currency or "USD", "revenue": totals[fy],
            "rpo": latest_instant(RPO), "deferred": latest_instant(DEFERRED),
            "customers": cust[:8], "rows": rows}


def latest_annual(cik):
    """(accession, form, filed, instance name, label name) of the newest annual report."""
    try:
        sub = sec_get(SUBMISSIONS.format(cik), timeout=30).json()
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return None  # no filings on record: saved as empty, not retried nightly
        raise
    r = (sub.get("filings") or {}).get("recent") or {}
    for i, form in enumerate(r.get("form") or []):
        if form in ANNUAL_FORMS and r["isXBRL"][i]:
            acc = r["accessionNumber"][i]
            idx = sec_get(ARCHIVE.format(cik=cik, acc=acc.replace("-", ""), name="index.json"),
                          timeout=30).json()
            files = [x["name"] for x in idx["directory"]["item"]]
            inst = next((f for f in files if f.endswith("_htm.xml")), None) or next(
                (f for f in files if f.endswith(".xml") and not re.search(r"_(cal|def|lab|pre)\.xml$|FilingSummary", f)),
                None)
            lab = next((f for f in files if f.endswith("_lab.xml")), None)
            return acc, form, r["filingDate"][i], inst, lab
    return None


def fetch(cik):
    try:
        for src in renumbered.numbers(cik):   # the last annual report can be under an earlier number
            found = latest_annual(src)
            if found:
                break
        if not found or not found[3]:
            return cik, None, found, None
        acc, form, filed, inst, lab = found
        base = dict(cik=src, acc=acc.replace("-", ""))
        inst_b = sec_get(ARCHIVE.format(name=inst, **base), timeout=60).content
        lab_b = sec_get(ARCHIVE.format(name=lab, **base), timeout=60).content if lab else None
        return cik, extract(inst_b, lab_b), found, None
    except Exception as e:
        return cik, None, None, e


def save(conn, cik, data, found):
    acc, form, filed = (found[:3] if found else (None, None, None))
    with conn.cursor() as cur:
        cur.execute("DELETE FROM business_breakdown WHERE cik = %s", (cik,))
        if data and data["rows"]:
            cur.executemany(
                "INSERT INTO business_breakdown (cik, fiscal_end, axis, member, label, value, is_parent) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
                [(cik, *r) for r in data["rows"]])
        d = data or {}
        cur.execute(
            """INSERT INTO business_facts (cik, accession, form, filed, fiscal_end, currency, revenue,
                   rpo, deferred_revenue, customers, fetched_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
               ON CONFLICT (cik) DO UPDATE SET accession = EXCLUDED.accession, form = EXCLUDED.form,
                   filed = EXCLUDED.filed, fiscal_end = EXCLUDED.fiscal_end, currency = EXCLUDED.currency,
                   revenue = EXCLUDED.revenue, rpo = EXCLUDED.rpo,
                   deferred_revenue = EXCLUDED.deferred_revenue, customers = EXCLUDED.customers,
                   fetched_at = now()""",
            (cik, acc, form, filed, d.get("fiscal_end"), d.get("currency"), d.get("revenue"),
             d.get("rpo"), d.get("deferred"), json.dumps(d.get("customers") or [])))
    conn.commit()


def companies_to_refresh(conn, lookback, backfill_limit):
    known = {r[0] for r in conn.execute(
        "SELECT DISTINCT cik FROM tickers WHERE active AND NOT is_etf AND cik IS NOT NULL")}
    todo = set()
    for day in sec_index.pending_days(conn, "business", lookback):
        rows = sec_index.filings(day)
        if rows is None:
            if sec_index.missing_ok(day):
                sec_index.mark_done(conn, "business", day)
            continue
        todo |= {cik for form, cik, _ in rows if form in INDEX_FORMS and cik in known}
        sec_index.mark_done(conn, "business", day)
    # Never read; largest companies first so the backfill helps the most pages early
    never = [r[0] for r in conn.execute(
        """SELECT t.cik FROM tickers t
           LEFT JOIN business_facts b ON b.cik = t.cik
           LEFT JOIN quotes q ON q.symbol = t.symbol
           WHERE t.active AND NOT t.is_etf AND t.cik IS NOT NULL AND b.cik IS NULL
           GROUP BY t.cik ORDER BY max(q.market_cap) DESC NULLS LAST""")]
    return sorted(todo), never[:backfill_limit]


def run(conn, limit=None, ciks=None, lookback=10, backfill_limit=800):
    if ciks is None:
        recent, backfill = companies_to_refresh(conn, lookback, backfill_limit)
        ciks = list(dict.fromkeys([*recent, *backfill]))
        log(f"business: {len(recent)} new annual reports, {len(backfill)} to backfill")
    if limit:
        ciks = ciks[:limit]
    done = failed = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        for cik, data, found, err in ex.map(fetch, ciks):
            if err is not None:
                failed += 1
                log(f"  CIK {cik}: {type(err).__name__}: {err}")
                continue
            try:
                save(conn, cik, data, found)
                done += 1
            except Exception as e:
                conn.rollback()
                failed += 1
                log(f"  CIK {cik}: save failed: {type(e).__name__}: {e}")
            if done and done % 250 == 0:
                log(f"  {done}/{len(ciks)} companies")
    log(f"business: {done} companies updated, {failed} failed")
    if ciks and failed > max(20, len(ciks) // 5):
        raise RuntimeError(f"{failed} of {len(ciks)} companies failed")
    return done
