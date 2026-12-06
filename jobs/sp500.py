"""
S&P 500 constituents with GICS sectors, for the home-page market map.

Source: github.com/datasets/s-and-p-500-companies (community-maintained,
refreshed from Wikipedia). Members that left the index are deleted.
"""
import csv
import io

from jobs.common import get, log

URL = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"


def fetch():
    rows = []
    for r in csv.DictReader(io.StringIO(get(URL).text)):
        sym = (r.get("Symbol") or "").strip().upper().replace(".", "-")
        if sym:
            rows.append((sym, (r.get("Security") or sym).strip(),
                         (r.get("GICS Sector") or "").strip() or None,
                         (r.get("GICS Sub-Industry") or "").strip() or None))
    return rows


def save(conn, rows, index_code="sp500"):
    if len(rows) < 400:  # a truncated/changed file must not wipe the map
        raise RuntimeError(f"only {len(rows)} constituents parsed; refusing to replace")
    with conn.cursor() as cur:
        cur.execute("DELETE FROM index_members WHERE index_code = %s", (index_code,))
        cur.executemany("INSERT INTO index_members (index_code, symbol, name, sector, sub_industry) "
                        "VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
                        [(index_code, *r) for r in rows])
    conn.commit()
    return len(rows)


def run(conn, limit=None):
    rows = fetch()
    log(f"sp500: {len(rows)} constituents")
    return save(conn, rows)
