"""
Facts from each company's SEC filings for the screener (sec_events):

  earnings_at    the latest 8-K with Item 2.02 (results of operations): the last earnings release
  ipo_price      the offer price on the cover of the 424B4/424B1 prospectus filed within 7 days of
                 the first trade. US IPOs on EDGAR (1996 on); none for direct listings, spin-offs
                 and companies that listed elsewhere first
  ipo_shares     the shares sold in it, with the underwriters' option (0: read, none found)
  emp, emp_prev  employee counts stated in the last two annual reports (10-K, 20-F, 40-F)
  founded_wd     Wikidata's inception year (P571) for the company's CIK (P5531)
  leaders        founders, and chief executives with their dates, from Wikidata too (leadership.py)

Each company is read once in full (BACKFILL a run), then again when the SEC daily index shows a
new 8-K, annual report or prospectus. Safe to re-run.
"""
import html
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

import leadership
from jobs import renumbered, sec_index
from jobs.common import get, log, sec_get

JOB = "sec_events"
BACKFILL = 800
SUBMISSIONS = "https://data.sec.gov/submissions/{}"
ARCHIVE = "https://www.sec.gov/Archives/edgar/data/{cik}/{acc}/{doc}"
WATCH = {"8-K", "10-K", "20-F", "40-F", "424B4", "424B1"}
ANNUAL = ("10-K", "20-F", "40-F")
IPO_FORMS = ("424B4", "424B1")
RECENT = 730                    # days after a listing in which the shares sold still matter
IPO_WINDOW = 7                  # days between the prospectus and the first trade
EDGAR_START = date(1996, 6, 1)  # electronic filing required from May 1996
WIKIDATA = "https://query.wikidata.org/sparql"
WD_QUERY = ("SELECT ?cik (MIN(YEAR(?inc)) AS ?y) WHERE { ?item wdt:P5531 ?cik . "
            "?item p:P571/psv:P571 [wikibase:timeValue ?inc; wikibase:timePrecision ?prec] . "
            "FILTER(?prec >= 9) } GROUP BY ?cik")   # precision 9 = year or finer

# ── IPO offer price ─────────────────────────────────────────────────────────
_PX = r"(?:US)?\$\s?(\d{1,4}(?:\.\d{1,4})?)"
_SEC = r"(?:(?:our|the) )?(?:class [a-c] )?(?:common stock|ordinary shares|common shares|ADSs|American depositary shares)"
PRICE_RES = [re.compile(p, re.I) for p in (
    r"initial public offering price (?:is|of|per (?:share|ADS|unit|(?:ordinary|common) share)(?: of [^.$]{1,80}?)? is) " + _PX,
    r"public offering price (?:of|for) " + _SEC + r" is " + _PX,
    r"public offering price (?:is|of) " + _PX + r" per",
    r"price to (?:the )?public\W{0,20}" + _PX,
    r"(?:initial )?public offering price " + _PX,
    r"offering price of " + _PX + r" per")]
PREFERRED_RE = re.compile(r"preferred (?:stock|shares|prospectus)|notes due|debentures", re.I)


def _text(markup):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", markup)))


def offer_price(text):
    """The offer price on a prospectus cover ("... the initial public offering price is $34.00 per share")."""
    for rx in PRICE_RES:
        m = rx.search(text)
        if m and 0.5 <= float(m.group(1)) <= 5000:
            return float(m.group(1))
    return None


OPTION_RE = re.compile(r"purchase (?:up to )?(?:an? )?(?:additional |aggregate of |total of )*(\d{1,3}(?:,\d{3})+)", re.I)
COVER = 25_000                  # characters of a prospectus that hold its cover


def offer_shares(text, price):
    """Shares sold in the IPO, from the prospectus cover: the count that times the price is the total in its table.
    With the underwriters' option (at most 15%): those shares are sold to the public on the first day too."""
    if not price:
        return None
    cover = text[:COVER]
    totals = {float(m.replace(",", "")) for m in re.findall(r"\$\s?(\d{1,3}(?:,\d{3}){2,}(?:\.\d+)?)", cover)}
    counts = {int(m.replace(",", "")) for m in re.findall(r"(?<![$\d,.])(?<!\$ )(\d{1,3}(?:,\d{3})+)(?![\d,]*\.\d)", cover)}
    n = max((c for c in counts if c >= 50_000 and any(abs(c * price - t) <= max(1, t * 1e-6) for t in totals)), default=None)
    if not n:
        return None
    m = OPTION_RE.search(cover)
    extra = int(m.group(1).replace(",", "")) if m else 0
    return n + (extra if extra <= n * 0.151 else 0)


# ── employees ───────────────────────────────────────────────────────────────
_NUM = r"(?P<n>\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?P<unit>million|thousand)?"
_QUAL = r"(?:a total of|approximately|about|around|over|more than|roughly|nearly|some)"
_VERB = (r"(?:had|have|has|employ(?:ed|s)?|employing|workforce (?:of|consisted of|included|totaled|was)"
         r"|total of|headcount (?:of|was))")
_WHO = (r"(?:(?:full|part)[- ]time(?: and (?:full|part)[- ]time)?(?: equivalent)?\s+|permanent\s+|total\s+|regular\s+"
        r"|hourly and salaried\s+|salaried and hourly\s+)?(?:employees|associates|team members|people"
        r"|persons|colleagues|workers|staff|personnel|FTEs)\b")
EMP_RE = re.compile(r"(?:(?P<verb>" + _VERB + r")\s+(?:" + _QUAL + r"\s+)*|" + _QUAL + r"\s+)" + _NUM
                    + r"(?:\s+and\s+(?:" + _QUAL + r"\s+)?(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:million|thousand)?)?\s+"
                    + _WHO, re.I)
# a headcount sentence says when or where; a count of employees who did something is not one
CUE_RE = re.compile(r"\bas of\b|\bat (?:the end of|year[- ]end|december|january|february|march|april|may|june"
                    r"|july|august|september|october|november)|\bworldwide\b|\bglobally\b|\bfull[- ]time\b"
                    r"|\bworkforce\b|\bheadcount\b", re.I)
# after the count: people who did something, or a part of the workforce ("..., or 40% of our workforce, were union
# represented", "... are located in Texas"), not the company's headcount
ACT_RE = re.compile(r"^\W*(?:\w+\s+)?(?:completed|participated|participating|attended|took|received|enrolled|volunteered"
                    r"|joined|responded|advancing|advanced|promoted|were promoted|were trained|are eligible|are represented"
                    r"|were represented|are union|were union|are located|were located|located|based in|work in|working in"
                    r"|or \d+%|in the U\.?S)", re.I)
SCAN_AFTER = 60_000   # characters read past the first count: the rest of that section
MAX_DOC = 6_000_000


def employees(text):
    """Headcounts stated in the text: [(position, count)]. A count of people who did something
    ("1,800 employees completed training") or of "people" without "employ" is not one."""
    out = []
    for m in EMP_RE.finditer(text):
        n = float(m["n"].replace(",", "")) * {"million": 1e6, "thousand": 1e3}.get((m["unit"] or "").lower(), 1)
        if not 10 <= n <= 5e6 or ACT_RE.match(text[m.end():m.end() + 40]):
            continue
        verb = (m["verb"] or "").lower()
        if re.search(r"(?:people|persons)$", m.group(0), re.I) and not verb.startswith("employ"):
            continue
        if verb or CUE_RE.search(text[max(0, m.start() - 160):m.start()] + " " + m.group(0)[-40:]
                                 + text[m.end():m.end() + 60]):
            out.append((m.start(), int(n)))
    return out


def doc_employees(url):
    """The company's total headcount from an annual report: the largest count stated near the first
    one (a team's or a country's count comes first in some reports). Streams the document and stops
    SCAN_AFTER characters past that first count."""
    r = sec_get(url, stream=True, timeout=60)
    text, raw, got, found = "", "", 0, []
    try:
        for chunk in r.iter_content(262144):
            got += len(chunk)
            raw += chunk.decode("utf-8", "replace")
            cut = raw.rfind(">")
            if cut < 0:
                continue
            start = max(0, len(text) - 400)   # a sentence split across chunks is read again
            text += _text(raw[:cut + 1])
            raw = raw[cut + 1:]
            found += [(p + start, n) for p, n in employees(text[start:]) if p + start not in {q for q, _ in found}]
            if found and len(text) > found[0][0] + SCAN_AFTER or got > MAX_DOC:
                break
    finally:
        r.close()
    return max((n for _, n in found), default=None)


# ── filings ─────────────────────────────────────────────────────────────────
COLS = ("form", "filingDate", "reportDate", "acceptanceDateTime", "accessionNumber", "primaryDocument", "items")


def _rows(page):
    n = len(page.get("form") or [])
    return [{k: (page.get(k) or [None] * n)[i] for k in COLS} for i in range(n)]


def _day(s):
    try:
        return date.fromisoformat(s[:10]) if s else None
    except ValueError:
        return None


def _url(cik, f):
    cik = f.get("cik", cik)
    if not f["primaryDocument"]:   # filings before about 2001: one text file for the whole submission
        return f"https://www.sec.gov/Archives/edgar/data/{cik}/{f['accessionNumber']}.txt"
    return ARCHIVE.format(cik=cik, acc=f["accessionNumber"].replace("-", ""), doc=f["primaryDocument"])


def _lacks_shares(have, first_trade):
    """A recent listing read before the shares sold were kept."""
    return have.get("ipo_shares") is None and (date.today() - first_trade).days <= RECENT


def read(cik, first_trade, have):
    """New values for one company (only the keys it could work out)."""
    d = sec_get(SUBMISSIONS.format(f"CIK{cik:010d}.json")).json()
    rows = _rows(d["filings"]["recent"])
    old = renumbered.before(cik)
    if old:   # what it filed under an earlier number
        rows += [{**f, "cik": old} for f in _rows(sec_get(SUBMISSIONS.format(f"CIK{old:010d}.json")).json()["filings"]["recent"])]
    out = {}
    rel = [f for f in rows if f["form"] == "8-K" and "2.02" in (f["items"] or "").split(",")]
    if rel:
        at = max(f["acceptanceDateTime"] or f["filingDate"] for f in rel)
        out["earnings_at"] = datetime.fromisoformat(at.replace("Z", "+00:00")) if "T" in at else at

    if first_trade and (not have.get("ipo_checked") or _lacks_shares(have, first_trade)):
        out["ipo_checked"] = True
        if first_trade >= EDGAR_START:
            lo, hi = first_trade - timedelta(days=IPO_WINDOW), first_trade + timedelta(days=IPO_WINDOW)
            cands = rows
            oldest = min((_day(f["filingDate"]) for f in rows if f["filingDate"]), default=None)
            if oldest is None or oldest > lo:   # the IPO is on an older page
                for p in d["filings"].get("files") or []:
                    a, z = _day(p.get("filingFrom")), _day(p.get("filingTo"))
                    if a and z and a <= hi and z >= lo:
                        cands = cands + _rows(sec_get(SUBMISSIONS.format(p["name"])).json())
            ipo = sorted((f for f in cands if f["form"] in IPO_FORMS and lo <= (_day(f["filingDate"]) or lo - lo.resolution) <= hi),
                         key=lambda f: f["filingDate"])
            found, out["ipo_shares"] = [], 0
            for f in ipo[:4]:   # a common-stock prospectus first: preferred or notes offered alongside come after
                url = _url(cik, f)
                text = _text(sec_get(url).text[:600_000])
                found.append((bool(PREFERRED_RE.search(text[:400])), f["filingDate"], url, offer_price(text), text[:COVER]))
            found.sort(key=lambda x: (x[0], x[3] is None, x[1]))
            if found:
                _, filed, url, px, cover = found[0]
                out.update(ipo_filed=_day(filed), ipo_url=url, ipo_price=px, ipo_shares=offer_shares(cover, px) or 0)
            elif date.today() <= hi:   # the prospectus can come days after the first trade: look again tomorrow
                del out["ipo_checked"], out["ipo_shares"]

    annual = [f for f in rows if f["form"] in ANNUAL][:2]
    if annual and annual[0]["accessionNumber"] != have.get("emp_acc"):
        cur = annual[0]
        out.update(emp_acc=cur["accessionNumber"], emp=doc_employees(_url(cik, cur)), emp_fy=_day(cur["reportDate"]))
        if len(annual) > 1:
            prev = annual[1]
            if prev["accessionNumber"] == have.get("emp_acc"):   # last year's report: already read
                out.update(emp_prev=have.get("emp"), emp_prev_fy=have.get("emp_fy"))
            else:
                out.update(emp_prev=doc_employees(_url(cik, prev)), emp_prev_fy=_day(prev["reportDate"]))
    return out


def wikidata(conn, ciks):
    """Inception years for our CIKs (one query for every company Wikidata has a CIK for)."""
    r = get(WIKIDATA, params={"query": WD_QUERY, "format": "json"}, timeout=90,
            headers={"User-Agent": "KeynScreener/1.0 (stock screener; founding years by SEC CIK)",
                     "Accept": "application/sparql-results+json"})
    years = {}
    for b in r.json()["results"]["bindings"]:
        try:
            c, y = int(b["cik"]["value"]), int(b["y"]["value"])
        except (KeyError, ValueError):
            continue
        if c in ciks and 1600 <= y <= date.today().year:
            years[c] = y
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO sec_events (cik, founded_wd) VALUES (%s, %s) "
                        "ON CONFLICT (cik) DO UPDATE SET founded_wd = EXCLUDED.founded_wd", list(years.items()))
    conn.commit()
    log(f"sec_events: Wikidata founding years for {len(years)} companies")


def leaders(conn, ciks):
    """Founders and chief executives for our companies, by CIK or ticker."""
    by_ticker = dict(conn.execute("SELECT symbol, cik FROM tickers WHERE active AND NOT is_etf AND cik IS NOT NULL").fetchall())
    got = {c: v for c, v in leadership.fetch(get, by_ticker, "StockScreener/1.0 (founders and chief executives by SEC CIK)").items()
           if c in ciks}
    if len(got) < 500:   # a cut-off answer must not replace a full one
        raise RuntimeError(f"only {len(got)} companies in Wikidata's answer")
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO sec_events (cik, leaders) VALUES (%s, %s) "
                        "ON CONFLICT (cik) DO UPDATE SET leaders = EXCLUDED.leaders", [(c, json.dumps(v)) for c, v in got.items()])
    conn.commit()
    log(f"sec_events: Wikidata founders and chief executives for {len(got)} companies")


FIELDS = ("earnings_at", "ipo_checked", "ipo_filed", "ipo_price", "ipo_shares", "ipo_url", "emp_acc", "emp", "emp_fy",
          "emp_prev", "emp_prev_fy")


def save(conn, cik, vals):
    keys = [k for k in FIELDS if k in vals]
    sets = ", ".join([f"{k} = EXCLUDED.{k}" for k in keys] + ["checked_at = now()"])
    conn.execute(f"INSERT INTO sec_events (cik, {', '.join(keys + ['checked_at'])}) "
                 f"VALUES ({', '.join(['%s'] * (len(keys) + 1))}, now()) ON CONFLICT (cik) DO UPDATE SET {sets}",
                 [cik] + [vals[k] for k in keys])


def run(conn, limit=None, backfill=BACKFILL, lookback=10):
    cos = {r[0]: r[1] for r in conn.execute(
        """SELECT t.cik, COALESCE(min(q.first_trade), min((s.s->>'first_day')::date))
           FROM tickers t LEFT JOIN quotes q USING (symbol) LEFT JOIN price_stats s USING (symbol)
           WHERE t.active AND NOT t.is_etf AND t.cik IS NOT NULL GROUP BY t.cik ORDER BY t.cik""")}
    if limit:
        cos = dict(list(cos.items())[:limit])
    for fill in (wikidata, leaders):   # fill-ins: the filings still get read without them
        try:
            fill(conn, set(cos))
        except Exception as e:
            conn.rollback()
            log(f"sec_events: Wikidata {fill.__name__} failed: {type(e).__name__}: {e}")
    have = {r[0]: dict(zip([c.name for c in conn.execute("SELECT * FROM sec_events LIMIT 0").description], r))
            for r in conn.execute("SELECT * FROM sec_events")}
    todo = [c for c in cos if not (have.get(c) or {}).get("checked_at")][:backfill]
    todo += [c for c, d in cos.items() if d and c in have and _lacks_shares(have[c], d)][:backfill]
    days = sec_index.pending_days(conn, JOB, lookback)
    done_days = []
    for day in days:
        fl = sec_index.filings(day)
        if fl is None:
            if sec_index.missing_ok(day):
                done_days.append(day)
            continue
        todo += [c for f, c, _ in fl if f in WATCH and c in cos]
        done_days.append(day)
    todo = list(dict.fromkeys(todo))
    log(f"sec_events: {len(todo)} companies to read ({len(cos)} tracked)")

    def one(cik):
        try:
            return cik, read(cik, cos[cik], have.get(cik) or {}), None
        except Exception as e:
            return cik, None, f"{type(e).__name__}: {e}"

    saved = failed = 0
    with ThreadPoolExecutor(4) as pool:   # sec_get keeps all threads under SEC's rate limit
        for cik, vals, err in pool.map(one, todo):
            if err:
                failed += 1
                if failed <= 20:
                    log(f"  CIK {cik}: {err}")
                continue
            save(conn, cik, vals)
            saved += 1
            if saved % 100 == 0:
                conn.commit()
    conn.commit()
    for day in done_days:
        sec_index.mark_done(conn, JOB, day)
    log(f"sec_events: {saved} read, {failed} failed")
    if todo and failed > max(20, len(todo) // 5):
        raise RuntimeError(f"{failed} of {len(todo)} companies failed")
    return saved
