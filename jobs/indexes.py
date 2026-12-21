"""
Index membership and weights for the screener, weekly, from the holdings files of the ETFs that
track each index:

  sp500  SPDR S&P 500 (SPY)             weights onto the existing sp500 rows (jobs/sp500.py)
  rut    iShares Russell 2000 (IWM)
  ndx    Invesco QQQ (Nasdaq-100), from the holdings API its product page uses
  dji    SPDR Dow Jones Industrial Average (DIA)

An ETF's weights track its index within a few hundredths of a percent. A download that fails or
looks truncated leaves that index as it was. Safe to re-run.
"""
import csv
import io
import re
import zipfile
from xml.etree import ElementTree

from jobs.common import get, log

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/120 Safari/537.36", "Accept": "*/*"}
ISHARES = "https://www.ishares.com/us/products/{}/{}/latest-holdings.csv"
INVESCO = ("https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/{}/holdings/fund"
           "?idType=ticker&interval=monthly&productType=ETF")
SSGA = "https://www.ssga.com/library-content/products/fund-data/etfs/us/holdings-daily-us-en-{}.xlsx"
SOURCES = {
    "sp500": ("S&P 500", SSGA.format("spy"), "ssga", 400),
    "rut": ("Russell 2000", ISHARES.format(239710, "ishares-russell-2000-etf"), "ishares", 1500),
    "ndx": ("Nasdaq-100", INVESCO.format("QQQ"), "invesco", 90),
    "dji": ("Dow Jones", SSGA.format("dia"), "ssga", 28),
}


def _pct(v):
    try:
        return float(str(v).replace("%", "").replace(",", "").strip()) / 100
    except ValueError:
        return None


def _table(text, need=("ticker", "weight")):
    """Rows of the first CSV table whose header has all `need` words (holdings files start with a
    few lines about the fund)."""
    lines = text.lstrip("\ufeff").splitlines()
    for i, line in enumerate(lines):
        low = line.lower()
        if all(n in low for n in need):
            return list(csv.DictReader(io.StringIO("\n".join(lines[i:]))))
    return []


def _col(row, *names):
    for k, v in row.items():
        if k and any(n == k.strip().lower() for n in names):
            return v
    for k, v in row.items():
        if k and any(n in k.strip().lower() for n in names):
            return v
    return None


def parse_ishares(text):
    out = []
    for r in _table(text):
        if (_col(r, "asset class") or "Equity").strip() != "Equity":
            continue
        t, w = (_col(r, "ticker") or "").strip(), _pct(_col(r, "weight (%)", "weight"))
        if t and t != "-" and w is not None:
            out.append((t, w))
    return out


def parse_invesco(data):
    """Invesco's holdings API (JSON): a list of holdings, each with a ticker and its percent of net assets.
    Key names are matched loosely; a CSV download (the old format) still parses."""
    if isinstance(data, str):
        rows = ((_col(r, "holding ticker", "ticker") or "", _pct(_col(r, "weight"))) for r in _table(data))
        return [(t.strip(), w) for t, w in rows if t.strip() and w is not None]
    items = data if isinstance(data, list) else next(
        (v for k, v in data.items() if "holding" in k.lower() and isinstance(v, list)), [])
    out = []
    for h in items:
        if not isinstance(h, dict):
            continue
        low = {k.lower(): v for k, v in h.items()}
        t = next((low[k] for k in ("ticker", "holdingticker", "symbol") if low.get(k)), None)
        w = next((low[k] for k in ("percentageoftotalnetassets", "percentofnetassets", "weight", "percentage")
                  if isinstance(low.get(k), (int, float))), None)
        if t and w is not None:
            out.append((str(t).strip(), w / 100))
    return out


def _xlsx_rows(data):
    """First sheet of an .xlsx as lists of cell strings (no third-party reader needed)."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ElementTree.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{ns['m']}}}t")))
        sheet = sorted(n for n in z.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))[0]
        rows = []
        for row in ElementTree.fromstring(z.read(sheet)).iter(f"{{{ns['m']}}}row"):
            cells = []
            for c in row.findall("m:c", ns):
                v = c.find("m:v", ns)
                txt = v.text if v is not None else "".join(t.text or "" for t in c.iter(f"{{{ns['m']}}}t"))
                cells.append(shared[int(txt)] if c.get("t") == "s" and txt is not None else (txt or ""))
            rows.append(cells)
        return rows


def parse_ssga(data):
    rows, out, hdr = _xlsx_rows(data), [], None
    for r in rows:
        low = [c.strip().lower() for c in r]
        if hdr is None:
            if "ticker" in low and any("weight" in c for c in low):
                hdr = (low.index("ticker"), next(i for i, c in enumerate(low) if "weight" in c))
            continue
        if len(r) > max(hdr):
            t, w = r[hdr[0]].strip(), _pct(r[hdr[1]])
            if t and w is not None and re.fullmatch(r"[A-Z.\-/]{1,6}", t):
                out.append((t, w))
    return out


def fetch(code):
    name, url, kind, _ = SOURCES[code]
    r = get(url, headers=UA, timeout=60)
    if kind != "ssga" and r.text.lstrip()[:15].lower().startswith(("<!doctype", "<html")):
        raise ValueError("got a web page instead of the holdings file (download link moved?)")
    if kind == "invesco":
        return parse_invesco(r.json() if r.text.lstrip()[:1] in "[{" else r.text)
    return parse_ssga(r.content) if kind == "ssga" else parse_ishares(r.text)


def resolve(holdings, known):
    """Fund tickers -> our symbols: BRKB / BRK.B / BRK/B -> BRK-B."""
    out = {}
    for t, w in holdings:
        t = t.upper().replace(".", "-").replace("/", "-").replace(" ", "")
        cands = [t] + ([t[:-1] + "-" + t[-1]] if len(t) > 2 and "-" not in t else [])
        sym = next((c for c in cands if c in known), None)
        if sym:
            out[sym] = out.get(sym, 0) + w
    total = sum(out.values())
    return {s: w / total for s, w in out.items()} if total > 0 else {}


def run(conn, limit=None):
    known = {r[0]: r[1] for r in conn.execute("SELECT symbol, name FROM tickers WHERE active")}
    done = 0
    for code, (name, _, _, min_n) in SOURCES.items():
        try:
            weights = resolve(fetch(code), known)
        except Exception as e:
            log(f"indexes: {name}: {type(e).__name__}: {e}")
            continue
        if len(weights) < min_n:
            log(f"indexes: {name}: only {len(weights)} holdings matched; left as it was")
            continue
        with conn.cursor() as cur:
            if code == "sp500":   # members come from jobs/sp500.py (GICS sectors); add weights only
                cur.execute("UPDATE index_members SET weight = NULL WHERE index_code = 'sp500'")
                cur.executemany("UPDATE index_members SET weight = %s WHERE index_code = 'sp500' AND symbol = %s",
                                [(w, s) for s, w in weights.items()])
            else:
                cur.execute("DELETE FROM index_members WHERE index_code = %s", (code,))
                cur.executemany("INSERT INTO index_members (index_code, symbol, name, weight) VALUES (%s, %s, %s, %s) "
                                "ON CONFLICT (index_code, symbol) DO UPDATE SET weight = EXCLUDED.weight, updated_at = now()",
                                [(code, s, known[s], w) for s, w in weights.items()])
        conn.commit()
        log(f"indexes: {name}: {len(weights)} members")
        done += 1
    if not done:
        raise RuntimeError("no index holdings could be downloaded")
    return done
