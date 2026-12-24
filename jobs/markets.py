"""
Companies on the home page's stock market maps (market_map.py), into market_members: each market's largest by
market cap, with their Yahoo sector and industry.

Yahoo's screener lists the companies but not their industry, which takes one request a company. A company keeps
the industry already known for it (from the last run, or the list shipped with the code), so only new ones are
looked up: a few a week.

  python -m jobs.run markets
  python -m jobs.markets        # rewrite data/market_members.json, the list shipped with the code (no database)
"""
import json
import time
from concurrent.futures import ThreadPoolExecutor

import market_map
from jobs.common import log

PAGE = 250          # Yahoo's limit
MAX_PAGES = 8
THREADS = 4
MIN_SHARE = 0.6     # of the expected companies; with fewer the last good list is kept


def _retry(fn, tries=4):
    """Yahoo answers 429 in bursts: wait it out, a few times. A 404 is final."""
    for i in range(tries):
        try:
            return fn()
        except Exception as e:
            if i == tries - 1 or getattr(e, "status", None) == 404:
                raise
            time.sleep(3 * 2 ** i)


def fetch_companies(key, yahoo):
    """[(symbol, name)], largest first."""
    m, out = market_map.MARKETS[key], {}
    eq = lambda field, v: {"operator": "eq", "operands": [field, v]}
    ex = [eq("exchange", e) for e in m["exchanges"]]
    query = {"operator": "and", "operands": [eq("region", m["region"]),
                                             ex[0] if len(ex) == 1 else {"operator": "or", "operands": ex}]}
    for page in range(MAX_PAGES):
        body = {"offset": page * PAGE, "size": PAGE, "sortField": "intradaymarketcap", "sortType": "DESC",
                "quoteType": "EQUITY", "query": query, "userId": "", "userIdType": "guid"}
        d = _retry(lambda: yahoo("/v1/finance/screener", {"lang": "en-US", "region": "US", "formatted": "false"},
                                 crumb=True, timeout=20, body=body))
        quotes = ((d.get("finance") or {}).get("result") or [{}])[0].get("quotes") or []
        for q in quotes:
            sym, name = q.get("symbol"), " ".join((q.get("longName") or q.get("shortName") or "").split())
            # both names: Yahoo writes "CDR" and "SDR" in either
            if market_map.listed(key, sym, name) and market_map.listed(key, sym, q.get("shortName") or name):
                out.setdefault(sym, name)
        if len(out) >= m["size"] or len(quotes) < PAGE:
            break
    return list(out.items())[:m["size"]]


def fetch_industry(sym, yahoo):
    """(sector, industry), or None if Yahoo has none."""
    def ask():
        d = yahoo(f"/v10/finance/quoteSummary/{sym}", {"modules": "assetProfile"}, crumb=True, timeout=15)
        p = (((d.get("quoteSummary") or {}).get("result") or [{}])[0] or {}).get("assetProfile") or {}
        return (p["sector"], p["industry"]) if p.get("sector") and p.get("industry") else None
    try:
        return _retry(ask, tries=3)
    except Exception as e:   # one company must not sink the job
        log(f"  {sym}: {type(e).__name__}: {e}")
        return None


def members(key, known, yahoo):
    """[(symbol, name, sector, industry)], largest first. known: {symbol: (sector, industry)}."""
    companies = fetch_companies(key, yahoo)
    new = [s for s, _ in companies if s not in known]
    with ThreadPoolExecutor(max_workers=THREADS) as ex:
        found = dict(zip(new, ex.map(lambda s: fetch_industry(s, yahoo), new)))
    rows = [(s, n, *(known.get(s) or found[s])) for s, n in companies if known.get(s) or found.get(s)]
    log(f"markets: {key}: {len(rows)} companies, {len(new)} looked up, {len(companies) - len(rows)} without an industry")
    if len(rows) < market_map.MARKETS[key]["size"] * MIN_SHARE:
        raise RuntimeError(f"{key}: only {len(rows)} companies; keeping the last list")
    return rows


def _known(key):
    return {m["symbol"]: (m["sector"], m["industry"]) for m in market_map.seed_members(key)}


def save(conn, key, rows):
    with conn.transaction():
        conn.execute("DELETE FROM market_members WHERE market = %s", (key,))
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO market_members (market, symbol, name, sector, industry, rank) "
                            "VALUES (%s, %s, %s, %s, %s, %s)", [(key, *r, i) for i, r in enumerate(rows, 1)])


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get
    total, failed = 0, []
    for key in list(market_map.MARKETS)[:limit]:
        known = _known(key)
        known.update({s: (sec, ind) for s, sec, ind in conn.execute(
            "SELECT symbol, sector, industry FROM market_members WHERE market = %s", (key,))})
        conn.commit()   # no transaction stays open during the downloads
        try:
            rows = members(key, known, yahoo_get)
            save(conn, key, rows)
            conn.commit()
            total += len(rows)
        except Exception as e:   # the other markets still get theirs
            conn.rollback()
            log(f"markets: {key}: {type(e).__name__}: {e}")
            failed.append(key)
    if failed:
        raise RuntimeError(f"not updated: {', '.join(failed)}")
    return total


if __name__ == "__main__":
    from app import yahoo_get as yahoo
    market_map.SEED.exists() or market_map.SEED.write_text("{}")
    out = {k: market_map._seed().get(k, []) for k in market_map.MARKETS}
    for k in out:
        try:
            out[k] = members(k, _known(k), yahoo)
        except Exception as e:
            log(f"{k}: {type(e).__name__}: {e}")
        market_map.SEED.write_text("{\n" + ",\n".join(
            f'"{m}": [\n' + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]"
            for m, rows in out.items()) + "\n}\n", encoding="utf-8")
