"""
What funds hold today, nightly, from the files their companies publish every day.

The SEC gets a fund's holdings once a quarter and publishes them two months later (jobs/etf_holdings.py). Five companies
put today's on their site, which is what a fund's page shows when there is one:

  Direxion, iShares, State Street, ARK   a file for each fund
  ProShares                              one file with all its funds

Vanguard and Invesco answer only to a browser, so theirs stay on the SEC report. A file that is missing, old or doesn't
add up leaves what was there. Kept in etf_reports.daily, in the same form as the facts of the SEC report.
"""
import csv
import io
import re
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime

import requests
from psycopg.types.json import Jsonb

import funds as fund_facts
from jobs.common import get, log
from jobs.indexes import SSGA, UA, _xlsx_rows

DIREXION = "https://www.direxion.com/holdings/{}.csv"
PROSHARES = "https://accounts.profunds.com/etfdata/psdlyhld.csv"
ARK = "https://assets.ark-funds.com/fund-documents/funds-etf-csv/{}_HOLDINGS.csv"
ARK_FILES = {"ARKK": "ARK_INNOVATION_ETF_ARKK", "ARKQ": "ARK_AUTONOMOUS_TECH._&_ROBOTICS_ETF_ARKQ", "ARKW": "ARK_NEXT_GENERATION_INTERNET_ETF_ARKW",
             "ARKG": "ARK_GENOMIC_REVOLUTION_ETF_ARKG", "ARKF": "ARK_BLOCKCHAIN_&_FINTECH_INNOVATION_ETF_ARKF",
             "ARKX": "ARK_SPACE_&_DEFENSE_INNOVATION_ETF_ARKX", "PRNT": "THE_3D_PRINTING_ETF_PRNT", "IZRL": "ARK_ISRAEL_INNOVATIVE_TECHNOLOGY_ETF_IZRL"}
ISHARES = "https://www.ishares.com"
ISHARES_LIST = (ISHARES + "/us/product-screener/product-screener-v3.1.jsn?dcrPath=/templatedata/config/product-screener-v3/data/en/us-ishares/"
                "ishares-product-screener-backend-config&siteEntryPassthrough=true")
MAX_AGE = 12        # days; an older file is one the company stopped updating
COUNTRY = {n: c for c, n in (x.split(":") for x in (
    "US:United States|CA:Canada|MX:Mexico|BR:Brazil|CL:Chile|CO:Colombia|PE:Peru|AR:Argentina|UY:Uruguay|PA:Panama|GB:United Kingdom|IE:Ireland|FR:France|"
    "DE:Germany|NL:Netherlands|BE:Belgium|LU:Luxembourg|CH:Switzerland|AT:Austria|IT:Italy|ES:Spain|PT:Portugal|GR:Greece|DK:Denmark|SE:Sweden|NO:Norway|"
    "FI:Finland|IS:Iceland|PL:Poland|CZ:Czech Republic|HU:Hungary|RO:Romania|RU:Russian Federation|TR:Turkey|IL:Israel|SA:Saudi Arabia|AE:United Arab Emirates|"
    "QA:Qatar|KW:Kuwait|EG:Egypt|ZA:South Africa|NG:Nigeria|KE:Kenya|MA:Morocco|JP:Japan|CN:China|HK:Hong Kong|TW:Taiwan|KR:Korea (South)|KR:South Korea|RU:Russia|CZ:Czechia|CW:Curaçao|MO:Macao|IN:India|"
    "SG:Singapore|MY:Malaysia|TH:Thailand|ID:Indonesia|PH:Philippines|VN:Vietnam|PK:Pakistan|KZ:Kazakhstan|AU:Australia|NZ:New Zealand|BM:Bermuda|"
    "KY:Cayman Islands|CW:Curacao|JE:Jersey|MO:Macau|DO:Dominican Republic|OM:Oman|BH:Bahrain|JO:Jordan|CR:Costa Rica|GT:Guatemala|EC:Ecuador|"
    "LK:Sri Lanka|HR:Croatia|RS:Serbia|BG:Bulgaria|UA:Ukraine|PR:Puerto Rico").split("|"))}
PAPER = {"CW", "KY", "BM", "JE", "PA", "VG", "MH", "LR", "GG", "IM"}
CINS = {"N": "NL", "M": "IL", "H": "CH", "K": "DK", "L": "LU", "J": "JP", "D": "DE", "F": "FR", "E": "ES", "T": "IT", "W": "SE", "R": "NO", "Q": "AU"}
US_MARKET = re.compile(r"nasdaq|nyse|new york stock|cboe|bats", re.I)
SECTOR = ((r"^treasur", "treasury"), (r"^agency$|government agenc|government related", "agency"), (r"mbs|mortgage|cmo", "mortgage"), (r"\babs\b|asset.backed", "asset"),
          (r"sovereign|supranational|foreign", "foreign"), (r"municipal|local authorit|tax|state|revenue|\bgo\b|school|prerefund", "muni"))


def source(sym, name):
    """Which company's file a fund is in, or None."""
    name = name or ""
    if sym in ARK_FILES:
        return "ark"
    return next((k for k, rx in (("direxion", r"\bDirexion\b"), ("proshares", r"^ProShares\b"), ("ishares", r"\biShares\b"), ("ssga", r"\bSPDR\b|\bState Street\b"))
                 if re.search(rx, name)), None)


def _num(v):
    try:
        return float(re.sub(r"[$,%\s]", "", str(v)))
    except ValueError:
        return None


def _day(v, *forms):
    for f in forms:
        try:
            return datetime.strptime(v.strip(), f).date()
        except (ValueError, AttributeError):
            pass
    return None


# what follows a company's name: the kind of share, how a bond ranks, its date and rate (shown apart)
NOISE = re.compile(r"(\s*-\s*(cl(ass)? [a-z]|reg|cdi|adr|sp(on)? adr|ny reg shs|[ab])|\s+(class|series) [a-z]|\s+gdr reg s|\s+reg|\s+ps par(?= ag)|\s+[nhe](?= ag$|$)|\s+mtn"
                   r"|(\s+(co|sr|jr))?\s+(un)?secured\b.*|\s+\(?(144a|regs)\)?|\s+\d\d/\d\d\s+[\d.]+|(?<=\w)\s+\((?!gov)[^)]*\))+(?=\s+ag$|$)", re.I)


class Daily:
    """One fund's file as facts, a position at a time."""

    def __init__(self, day):
        self.day, self.kinds, self.top, self.n, self.swaps = day, defaultdict(float), [], 0, 0.0
        self.countries, self.issuers, self.due = defaultdict(float), defaultdict(float), [0.0] * (len(fund_facts.DUE) + 1)

    def add(self, kind, w, name, ticker=None, cusip=None, country=None, due=None, rate=None, issuer=None):
        """w: its part of the fund. For a swap or future, how much of the index it stands for against the fund's size."""
        if w is None:
            return
        if kind == "swap":
            self.swaps += w
            return
        self.kinds[kind] += w
        if kind == "cash" or w <= 0:
            return
        self.n += 1
        if kind == "bond":
            self.issuers[issuer or "other"] += w
            if due:
                self.due[sum((due - self.day).days / 365.25 >= e for e in fund_facts.DUE)] += w
        adr = bool(re.search(r"\badr\b", name, re.I))
        name = NOISE.sub("", name).strip()
        row = {"n": fund_facts._title(name), "w": round(w, 6), "k": kind, "c": country, "cusip": cusip, "t": ticker, "adr": adr}
        if kind == "bond":
            row["due"], row["rate"] = due.isoformat() if due else None, rate
        self.top.append(row)

    def done(self):
        """The facts, or ValueError for a file that can't be right."""
        total = sum(self.kinds.values())
        if not self.day or (date.today() - self.day).days > MAX_AGE:
            raise ValueError(f"file is from {self.day}")
        if not (0.6 < total < 1.6 or abs(self.swaps) > 0.5):
            raise ValueError(f"holdings add up to {total:.0%}")
        self.top.sort(key=lambda r: -r["w"])
        small = lambda d: {k: round(v, 5) for k, v in sorted(d.items(), key=lambda x: -abs(x[1])) if abs(v) >= 0.0001}
        return {"day": self.day.isoformat(), "n": self.n, "kinds": small(self.kinds), "swaps": round(self.swaps, 4), "issuers": small(self.issuers),
                "due": [round(v, 5) for v in self.due], "top": self.top[:fund_facts.TOP]}


CASH = re.compile(r"treasury bill|^t-?bill|net other assets|^us dollar|currency$|\bcash\b|mny mkt|trsry|trsy|treas\w* (inst|oblig)|repo\b", re.I)
_is_cash = lambda name: bool(CASH.search(name) or fund_facts._CASH.search(name))


def direxion(text):
    rows = list(csv.DictReader(io.StringIO(text[text.index('"TradeDate"'):])))
    out = Daily(_day(rows[0]["TradeDate"].split(" ")[0], "%m/%d/%Y") if rows else None)
    for r in rows:
        name, tick, w = r["SecurityDescription"].strip(), r["StockTicker"].strip(), _num(r["HoldingsPercent"])
        kind = "swap" if re.search(r"\bswap\b|\bfutures?\b", name, re.I) else "cash" if _is_cash(name) or (not tick and _num(r["Price"]) == 1) \
            else "bond" if re.search(r"treasury b|\bbond\b", name, re.I) else "stock"
        out.add(kind, w / 100 if w is not None else None, name, tick or None, r["Cusip"].strip() or None,
                issuer="treasury" if re.search("treasury", name, re.I) else None)
    return out.done()


def proshares(text):
    """{fund: facts} for all of its funds; one that doesn't add up is left out."""
    day = _day((re.search(r"AS OF (\d+/\d+/\d{4})", text) or [None, ""])[1], "%m/%d/%Y")
    books = defaultdict(list)
    for r in csv.reader(io.StringIO(text)):
        if len(r) > 9 and re.fullmatch(r"[A-Z]{2,5}", r[0].strip()):
            books[r[0].strip()].append(r)
    out = {}
    for sym, rows in books.items():
        net, d = sum(_num(r[9]) or 0 for r in rows), Daily(day)
        if net <= 0:
            continue
        for r in rows:
            name, tick, stands, value = r[4].strip(), r[2].strip(), _num(r[8]), _num(r[9])
            if stands is not None and value is None:
                d.add("swap", stands / net, name)
            elif value is not None:
                due = _day(r[6], "%Y-%m-%d")
                kind = "cash" if _is_cash(name) else "bond" if due else "stock"
                d.add(kind, value / net, name, tick or None, due=due, rate=_num(r[5]))
        try:
            out[sym] = d.done()
        except ValueError as e:
            log(f"  fund_daily {sym}: {e}")
    return out


def ark(text):
    rows = [r for r in csv.DictReader(io.StringIO(text)) if r.get("weight (%)")]
    out = Daily(_day(rows[0]["date"], "%m/%d/%Y") if rows else None)
    for r in rows:
        name, tick, ident = r["company"].strip(), (r["ticker"] or "").strip(), (r["cusip"] or "").strip()
        out.add("cash" if not tick and _is_cash(name) else "stock", _num(r["weight (%)"]) / 100, name, tick if len(ident) == 9 else None, ident)   # foreign shares carry a shorter number
    return out.done()


def ishares(text):
    lines = text.lstrip("\ufeff").splitlines()
    at = next(i for i, x in enumerate(lines) if "Asset Class" in x and "Market Value" in x)
    out = Daily(_day((re.search(r'holdings as of,"([^"]+)"', text[:2000], re.I) or [None, ""])[1], "%b %d, %Y"))
    # futures only keep the spare cash invested; the cash itself is listed too. Weights are rounded to 0.01%, too coarse for bonds
    rows = [(r, v) for r in csv.DictReader(io.StringIO("\n".join(lines[at:])))
            if (r.get("Name") or "").strip() and r.get("Asset Class") != "Futures" and (v := _num(r.get("Market Value"))) is not None]
    if sum(_num(r.get("Weight (%)") or r.get("Market Weight")) or 0 for r, _ in rows) > 130:
        raise ValueError("lists what is inside the funds it holds as well")
    total = sum(v for _, v in rows)
    for r, value in rows:
        kind, name, w = r.get("Asset Class") or "", re.sub(r"\s*\(\d?OLD\)", "", r["Name"].strip()), value / total
        kind = "stock" if kind.startswith("Equity") else "bond" if kind == "Fixed Income" else "commodity" if kind.startswith("Commodit") else "cash"
        tick, place = (r.get("Ticker") or "").strip(), COUNTRY.get((r.get("Location") or "").strip())
        sector = r.get("Sector") or ""
        out.add(kind, w, re.sub(r"^TREASURY (\w+)", lambda m: "US Treasury " + m[1].title(), name), tick if tick != "-" and US_MARKET.search(r.get("Exchange") or "") else None, (r.get("CUSIP") or "").strip("- ") or None, place,
                _day(r.get("Maturity"), "%b %d, %Y"), _num(r.get("Coupon (%)")), next((k for rx, k in SECTOR if re.search(rx, sector, re.I)), "corporate") if kind == "bond" else None)
    return out.done()


def ssga(data):
    rows, col, out = _xlsx_rows(data), None, None
    day = next((_day(c.lower().replace("as of ", ""), "%d-%b-%Y") for r in rows[:6] for c in r if c.lower().startswith("as of")), None)
    for r in rows:
        if col is None:
            low = [c.strip().lower() for c in r]
            if "name" in low and "weight" in low:
                col, out = {n: i for i, n in enumerate(low)}, Daily(day)
            continue
        cell = lambda k: (r[col[k]].strip() if k in col and col[k] < len(r) else "")
        name, w = cell("name"), _num(cell("weight"))
        if not name or w is None:
            continue
        tick, ident = cell("ticker"), cell("identifier")
        cusip = ident if len(ident) == 9 else ident[2:11] if re.fullmatch(r"US[0-9A-Z]{10}", ident) else None
        if "coupon" in col:
            out.add("cash" if _is_cash(name) or "MONEY MARKET" in name else "bond", w / 100, name, None, cusip, None, _day(cell("maturity"), "%m/%d/%Y"), _num(cell("coupon")))
        else:
            out.add("cash" if tick in ("-", "") or _is_cash(name) else "stock", w / 100, name, tick if cell("local currency") == "USD" else None, cusip)
    if out is None:
        raise ValueError("no holdings table in the file")
    return out.done()


def ishares_pages():
    """{fund: its page on ishares.com}"""
    d = get(ISHARES_LIST, headers=UA, timeout=60).json()
    out = {v["localExchangeTicker"]: v["productPageUrl"] for v in d.values() if v.get("localExchangeTicker") and v.get("productPageUrl")}
    if len(out) < 300:
        raise ValueError(f"iShares lists only {len(out)} funds")
    return out


def fetch(sym, src, pages=None):
    """Today's facts of one fund, None if its company has no file for it."""
    url = {"direxion": DIREXION.format(sym), "ark": ARK.format(ARK_FILES.get(sym)), "ssga": SSGA.format(sym.lower()), "proshares": PROSHARES,
           "ishares": f"{ISHARES}{(pages or {}).get(sym)}/latest-holdings.csv"}[src]
    if src == "ishares" and sym not in (pages or {}):
        return None
    try:
        r = get(url, headers=UA, timeout=60)
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code in (400, 404):   # iShares answers 400 for its metals trusts
            return None
        raise
    if src == "ssga":
        return ssga(r.content)
    if r.text.lstrip()[:15].lower().startswith(("<!doctype", "<html")):
        return None
    return proshares(r.text).get(sym) if src == "proshares" else {"direxion": direxion, "ark": ark, "ishares": ishares}[src](r.text)


class Names:
    """Which of our stocks a position is, and its country: the files give a CUSIP or a ticker, and most no country."""

    def __init__(self, conn, facts=None):
        """facts: only for these funds (a visitor waits); None = everything (nightly)."""
        rows = [h for f in facts or [] for h in f["top"]]
        cusips = list({h["cusip"] for h in rows if h.get("cusip")})
        some = (lambda col, vals: (f" AND {col} = ANY(%s)", (vals,))) if facts is not None else (lambda col, vals: ("", ()))
        q, a = some("cusip", cusips)
        self.cusip = dict(conn.execute(f"SELECT cusip, symbol FROM cusip_map WHERE symbol IS NOT NULL{q}", a).fetchall())
        self.known = {r[0] for r in conn.execute("SELECT symbol FROM tickers WHERE active")}
        syms = list({s for s in map(self.symbol, rows) if s})
        q, a = some("h->>'s'", syms)
        q2, a2 = some("symbol", syms)
        lives = {s: COUNTRY.get(c) for s, c in conn.execute(f"SELECT symbol, country FROM company_profile WHERE country IS NOT NULL{q2}", a2).fetchall()}
        filed = dict(conn.execute(f"""SELECT h->>'s', mode() WITHIN GROUP (ORDER BY h->>'c') FROM etf_reports, jsonb_array_elements(facts->'top') h
                                          WHERE h->>'s' IS NOT NULL AND h->>'c' IS NOT NULL{q} GROUP BY 1""", a).fetchall())
        # the SEC reports' own first, unless it's only where the company is registered: SLB is not a Curaçao business
        self.home = {**{s: c for s, c in lives.items() if c}, **{s: c for s, c in filed.items() if c not in PAPER or not lives.get(s)}}

    def symbol(self, h):
        t = (h.get("t") or "").upper().replace(".", "-").replace("/", "-")
        # BRKB -> BRK-B; "DSY FP" is a foreign listing, not our DSY
        tries = [t] + ([t[:-1] + "-" + t[-1]] if 2 < len(t) < 6 and "-" not in t else []) if re.fullmatch(r"[A-Z-]{1,6}", t) else []
        return self.cusip.get(h.get("cusip")) or next((c for c in tries if c in self.known), None)

    def settle(self, sym, facts):
        """Gives each position its stock and country and adds the countries up."""
        where = defaultdict(float)
        for h in facts["top"]:
            s = self.symbol(h)
            h["s"] = s if s != sym else None
            # a CUSIP that starts with a letter is foreign, and the letter says from where
            abroad = CINS.get((h.get("cusip") or "")[:1]) if (h.get("cusip") or "")[:1].isalpha() else None
            h["c"] = h.get("c") or self.home.get(s) or abroad or ("US" if s and (h.get("cusip") or "0")[0].isdigit() and not h.get("adr") else None)
            for k in ("cusip", "t", "adr"):
                h.pop(k, None)
            if h["k"] in ("stock", "bond", "property") and h["c"]:
                where[h["c"]] += h["w"]
        held = sum(h["w"] for h in facts["top"] if h["k"] in ("stock", "bond", "property"))
        # with too much of it unplaced, the SEC report's countries say more
        facts["countries"] = {k: round(v, 5) for k, v in sorted(where.items(), key=lambda x: -x[1])} if held and sum(where.values()) / held > 0.9 else None
        return facts


def save(conn, sym, facts):
    conn.execute("INSERT INTO etf_reports (symbol, daily, daily_at, checked_at) VALUES (%s, %s, now(), 'epoch') "
                 "ON CONFLICT (symbol) DO UPDATE SET daily = EXCLUDED.daily, daily_at = now()", (sym, Jsonb(facts)))
    conn.commit()


def load_one(conn, sym, name, pages):
    """Read one fund's file now, for a page opened before the nightly job got to it. pages: () -> ishares_pages(). False: it has none."""
    src = source(sym, name)
    facts = src and fetch(sym, src, pages() if src == "ishares" else None)
    if not facts:
        return False
    save(conn, sym, Names(conn, [facts]).settle(sym, facts))
    return True


def run(conn, limit=None):
    want = defaultdict(list)
    for sym, name in conn.execute("SELECT t.symbol, t.name FROM tickers t LEFT JOIN quotes q USING (symbol) WHERE t.is_etf AND t.active "
                                  "ORDER BY q.price * q.avg_volume_3m DESC NULLS LAST, t.symbol").fetchall():
        if source(sym, name):
            want[source(sym, name)].append(sym)
    names, saved, failed, t0 = Names(conn), 0, [], time.monotonic()
    for src, syms in want.items():
        syms, got = syms[:limit], 0
        try:
            pages = ishares_pages() if src == "ishares" else None
            book = proshares(get(PROSHARES, headers=UA, timeout=90).text) if src == "proshares" else None
        except Exception as e:
            log(f"fund_daily: {src}: {type(e).__name__}: {e}")
            failed.append(src)
            continue

        def one(sym):
            try:
                return sym, book.get(sym) if book is not None else fetch(sym, src, pages), None
            except Exception as e:   # one bad file must not stop the others
                return sym, None, e
        with ThreadPoolExecutor(max_workers=4) as ex:
            for i in range(0, len(syms), 40):   # few files in memory at once
                for sym, facts, err in ex.map(one, syms[i:i + 40]):
                    if err is not None:
                        log(f"  fund_daily {sym}: {type(err).__name__}: {str(err)[:120]}")
                    elif facts:
                        save(conn, sym, names.settle(sym, facts))
                        got += 1
        log(f"fund_daily: {src}: {got} of {len(syms)} funds")
        saved += got
        if got < len(syms) * 0.5:
            failed.append(src)
    log(f"fund_daily: {saved} funds in {time.monotonic() - t0:.0f}s")
    if failed:   # the others are saved; this marks the run failed, so it alerts
        raise RuntimeError("holdings files not read: " + ", ".join(failed))
    return saved
