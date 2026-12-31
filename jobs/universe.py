"""
F-2: ticker universe.

Sources (free, no key):
  - Nasdaq Trader symbol directory: every NASDAQ / NYSE / NYSE American /
    NYSE Arca / Cboe listing, with an ETF flag.
  - SEC company_tickers_exchange.json: ticker -> CIK (needed for filings).
  - SEC submissions API: SIC code -> industry, and the sector until Yahoo's industry is known (jobs/sectors.py).
Warrants, rights, units, preferreds, notes and test issues are skipped.
Symbols are stored in Yahoo form (BRK.B -> BRK-B).
"""
import re
from concurrent.futures import ThreadPoolExecutor

from jobs import renumbered, sectors
from jobs.common import get, log, sec_get
from jobs.sic import sector_for

NASDAQ_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt"
OTHER_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt"
SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers_exchange.json"
SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{:010d}.json"

OTHER_EXCHANGES = {"A": "AMEX", "N": "NYSE", "P": "NYSE Arca", "Z": "Cboe", "V": "IEX", "F": "NYSE Texas"}
SKIP_NAME = re.compile(
    r"\b(warrants?|rights?|units?|preferred|notes due|subordinated|debentures?)\b", re.I)
# ... but these are the shares themselves: partnerships trade as units (Energy Transfer), depositary shares name what they
# stand for (Itau's preferred shares, America Movil's "right to receive"), and "Preferred" can be a company's name
SHARES_NAME = re.compile(
    r"\bcommon units?\b|\bunits? (representing|of)\b.*\b(limited|beneficial)|\bdepositary units?\b|\btrust units?\b|\btrust - units?\b"
    r"|\bamerican depositary (shares?|receipts?)\b|\bADRs?\b|\bcommon (stock|shares?)\b|\bcapital stock\b|\bpreferred\b.*\bfund\b", re.I)
NOT_SHARES = re.compile(r"\bwarrants?\b|\brights\b|\bacquisition corp|\bnotes due\b|\bdebentures?\b|\bcumulative\b|\d%", re.I)
SYMBOL_OK = re.compile(r"^[A-Z][A-Z0-9]{0,5}(-[A-Z])?$")


def _rows(text):
    lines = [l for l in text.splitlines() if l and not l.startswith("File Creation Time")]
    header = lines[0].split("|")
    return [dict(zip(header, l.split("|"))) for l in lines[1:]]


def _keep(symbol, name, test_issue):
    if test_issue == "Y" or not SYMBOL_OK.match(symbol):
        return False
    return not SKIP_NAME.search(name) or bool(SHARES_NAME.search(name) and not NOT_SHARES.search(name) and not re.search(r"-[RUW]$", symbol))


def _clean_name(name):
    # "Apple Inc. - Common Stock" -> "Apple Inc."
    return re.sub(r"\s*(-\s*)?(Class [A-Z]\s+)?(New\s+)?"
                  r"(Common Stocks?|Ordinary Shares|Common Shares|Common Units|Depositary Units|American Depositary Shares|"
                  r"(Operating Partnership )?Units (Representing|of Beneficial))\b.*$", "", name, flags=re.I).strip() or name


def fetch_listings():
    out = {}
    for r in _rows(get(NASDAQ_URL).text):
        sym = r["Symbol"].replace(".", "-")
        if _keep(sym, r["Security Name"], r["Test Issue"]):
            out[sym] = {"name": _clean_name(r["Security Name"]), "exchange": "NASDAQ",
                        "is_etf": r["ETF"] == "Y"}
    for r in _rows(get(OTHER_URL).text):
        sym = r["ACT Symbol"].replace(".", "-")
        if _keep(sym, r["Security Name"], r["Test Issue"]):
            out[sym] = {"name": _clean_name(r["Security Name"]),
                        "exchange": OTHER_EXCHANGES.get(r["Exchange"], r["Exchange"]),
                        "is_etf": r["ETF"] == "Y"}
    return out


def fetch_ciks():
    data = sec_get(SEC_TICKERS_URL).json()
    fields = data["fields"]
    i_cik, i_tic = fields.index("cik"), fields.index("ticker")
    return {row[i_tic].upper(): int(row[i_cik]) for row in data["data"] if row[i_tic]}


def fetch_sic(cik):
    try:
        d = sec_get(SEC_SUBMISSIONS_URL.format(cik)).json()
        sic = int(d.get("sic") or 0) or None
        return cik, sic, (d.get("sicDescription") or "").title() or None
    except Exception as e:  # one bad CIK should not sink the job
        log(f"  sic lookup failed for CIK {cik}: {e}")
        return cik, None, None


OPTIONS_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/options.txt"


def fetch_optionable():
    """Underlying symbols with listed options (Nasdaq Options Market series list, ~100 MB, streamed)."""
    from jobs.common import http
    out = set()
    with http.get(OPTIONS_URL, stream=True, timeout=120) as r:
        r.raise_for_status()
        col = None
        for line in r.iter_lines(decode_unicode=True):
            parts = (line or "").split("|")
            if col is None:
                col = parts.index("Underlying Symbol") if "Underlying Symbol" in parts else None
                if col is None:
                    raise RuntimeError("options list: no 'Underlying Symbol' column")
                continue
            if len(parts) > col and parts[col]:
                t = parts[col].strip().upper().replace(".", "-").replace(" ", "-")
                out.add(t)
                if len(t) >= 4 and t[-1] in "ABC" and "-" not in t:   # class shares: BRKB -> BRK-B
                    out.add(t[:-1] + "-" + t[-1])
    return out


def mark_options(conn):
    try:
        syms = fetch_optionable()
    except Exception as e:   # optional extra: never fails the universe job
        log(f"universe: options list unavailable: {type(e).__name__}: {e}")
        return
    if len(syms) < 2000:
        log(f"universe: options list has only {len(syms)} underlyings; left as it was")
        return
    with conn.cursor() as cur:
        cur.execute("UPDATE tickers SET has_options = (symbol = ANY(%s)) WHERE active", (list(syms),))
    conn.commit()
    log(f"universe: {len(syms)} optionable underlyings")


def run(conn, sic_limit=8000):
    listings = fetch_listings()
    if len(listings) < 3000:  # guard: never deactivate the universe on a bad download
        raise RuntimeError(f"only {len(listings)} listings downloaded; refusing to update")
    ciks = fetch_ciks()
    log(f"universe: {len(listings)} listings, {len(ciks)} SEC tickers")

    rows = [(s, v["name"], v["exchange"], v["is_etf"], ciks.get(s)) for s, v in listings.items()]
    moved = renumbered.changed(conn, {s: ciks.get(s) for s in listings})
    if moved:
        log(f"universe: {moved} tickers under a new SEC number")
    with conn.cursor() as cur:
        cur.executemany("""
            INSERT INTO tickers (symbol, name, exchange, is_etf, cik, active, updated_at)
            VALUES (%s, %s, %s, %s, %s, true, now())
            ON CONFLICT (symbol) DO UPDATE SET
                name = EXCLUDED.name, exchange = EXCLUDED.exchange, is_etf = EXCLUDED.is_etf,
                cik = COALESCE(EXCLUDED.cik, tickers.cik), active = true, updated_at = now()
        """, rows)
        cur.execute("UPDATE tickers SET active = false, updated_at = now() "
                    "WHERE active AND NOT (symbol = ANY(%s))", (list(listings),))
        delisted = cur.rowcount
        conn.commit()

        # Sector/industry for companies we have not classified yet.
        cur.execute("""SELECT DISTINCT cik FROM tickers
                       WHERE active AND NOT is_etf AND cik IS NOT NULL AND sic IS NULL
                       LIMIT %s""", (sic_limit,))
        todo = [r[0] for r in cur.fetchall()]
    log(f"universe: {delisted} delisted; looking up SIC for {len(todo)} companies")

    classified = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        batch = []
        for cik, sic, industry in ex.map(fetch_sic, todo):
            if sic:
                batch.append((sic, sector_for(sic), industry, cik))
            if len(batch) >= 200:
                classified += _write_sic(conn, batch)
                batch = []
        classified += _write_sic(conn, batch)
    sectors.update(conn)
    mark_options(conn)
    return len(rows)


def _write_sic(conn, batch):
    if not batch:
        return 0
    with conn.cursor() as cur:
        cur.executemany("UPDATE tickers SET sic = %s, sec_sector = %s, industry = %s, "
                        "updated_at = now() WHERE cik = %s", batch)
    conn.commit()
    return len(batch)
