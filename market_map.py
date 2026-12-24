"""
Stock markets of the home page's Market Map: which companies are on each map and how a quote becomes a tile.

Each map holds a market's largest companies, grouped by industry. The list (symbol, name, sector, industry)
comes from the market_members table, refreshed weekly by jobs/markets.py. data/market_members.json is the same
list as shipped with the code: used until that job has run, and without a database.

The prices are live (app.py, /api/marketmap); nothing here makes a request.
"""
import functools
import json
import pathlib
import re

SEED = pathlib.Path(__file__).resolve().parent / "data" / "market_members.json"

# region, exchanges: Yahoo's codes. symbol: what an ordinary share looks like there, which leaves out preferred
# shares, second-currency counters and B shares. skip: names of receipts for foreign companies and preferred shares.
# home: exchanges that also list hundreds of foreign companies (Apple in Frankfurt) keep only those based in these
# countries, and the ones in "also", which are based abroad but belong to the market's main indexes. pool: how many
# to look through for them.
# tile: what a tile says. Where tickers are numbers people know companies by name: the exchange's own short
# name, or the full name without its legal ending where the short one is cut off.
MARKETS = {
    "us": {"region": "us", "exchanges": ["NYQ", "NMS", "NGM", "NCM", "ASE"], "size": 600, "currency": "USD",
           "tz": "America/New_York", "tzl": "ET", "tile": "ticker", "symbol": r"[A-Z]{1,5}(-[A-Z])?"},
    "hk": {"region": "hk", "exchanges": ["HKG"], "size": 400, "currency": "HKD",
           "tz": "Asia/Hong_Kong", "tzl": "HKT", "tile": "short", "symbol": r"\d{4}\.HK",
           "skip": r"-DRS?$"},
    "ca": {"region": "ca", "exchanges": ["TOR"], "size": 300, "currency": "CAD",
           "tz": "America/Toronto", "tzl": "ET", "tile": "ticker", "symbol": r"[A-Z]{1,5}(-(?!P)[A-Z]{1,2})?\.TO",
           "skip": r"\bCDR\b"},
    "jp": {"region": "jp", "exchanges": ["JPX"], "size": 400, "currency": "JPY",
           "tz": "Asia/Tokyo", "tzl": "JST", "tile": "long", "symbol": r"\d[0-9A-Z]{3}\.T"},
    "cn": {"region": "cn", "exchanges": ["SHH", "SHZ"], "size": 400, "currency": "CNY",
           "tz": "Asia/Shanghai", "tzl": "CST", "tile": "long", "symbol": r"(60|68)\d{4}\.SS|(00|30)\d{4}\.SZ"},
    "gb": {"region": "gb", "exchanges": ["LSE"], "size": 250, "pool": 500, "currency": "GBP",
           "tz": "Europe/London", "tzl": "London", "tile": "long", "symbol": r"(?!0|DGED)[A-Z0-9]{1,4}\.L|BT-A\.L",
           "skip": r"%|\bPRE?F\b|\bNON-CUM\b",
           "home": ["United Kingdom", "Guernsey", "Jersey", "Isle of Man", "Bermuda"], "also": ["GLEN.L", "CCH.L", "EXPN.L", "PRU.L", "DCC.L", "INVP.L", "N91.L", "PLUS.L", "IWG.L", "GNC.L", "RHIM.L"]},
    "de": {"region": "de", "exchanges": ["GER"], "size": 150, "pool": 1400, "currency": "EUR",
           "tz": "Europe/Berlin", "tzl": "Berlin", "tile": "long", "symbol": r"[A-Z0-9]{2,5}\.DE",
           "home": ["Germany"], "also": ["AIR.DE", "QIA.DE", "RRTL.DE"]},
    "il": {"region": "il", "exchanges": ["TLV"], "size": 200, "pool": 260, "currency": "ILS",
           "tz": "Asia/Jerusalem", "tzl": "Tel Aviv", "tile": "long", "symbol": r"[A-Z0-9]{2,6}\.TA",
           "home": ["Israel"], "also": ["ORA.TA", "KEN.TA"]},
    "in": {"region": "in", "exchanges": ["NSI"], "size": 400, "currency": "INR",
           "tz": "Asia/Kolkata", "tzl": "Mumbai", "tile": "long", "symbol": r"[A-Z0-9&]+(-AUTO)?\.NS"},
}
# The index that says how each market is doing today, for the list of markets
INDEXES = {"sp500": "^GSPC", "us": "^W5000", "ca": "^GSPTSE", "gb": "^FTSE", "de": "^GDAXI", "il": "^TA125.TA",
           "in": "^NSEI", "jp": "^N225", "cn": "000300.SS", "hk": "^HSI"}
# London, Tel Aviv and Johannesburg quote prices in hundredths, but Yahoo gives market caps in whole pounds
MINOR = {"GBp": "GBP", "ILA": "ILS", "ZAc": "ZAR"}


def listed(key, symbol, name):
    """Is this an ordinary share of a company that belongs on the map?"""
    m = MARKETS[key]
    return bool(symbol and name and re.fullmatch(m["symbol"], symbol)
                and not (m.get("skip") and re.search(m["skip"], name)))


@functools.lru_cache(maxsize=1)
def _seed():
    return json.loads(SEED.read_text(encoding="utf-8"))


def left_out(key):
    """Symbols already known not to belong: foreign companies, and trusts and funds, which have no industry.
    With them the weekly job doesn't look up hundreds of companies again each time."""
    return set(_seed().get("left_out", {}).get(key, []))


def seed_members(key):
    return [dict(zip(("symbol", "name", "sector", "industry"), r)) for r in _seed().get(key, [])]


# ── Tiles ────────────────────────────────────────────────────────────────────
_LEGAL = re.compile(
    r"[\s,]+(?:&\s*)?(?:co|company|corp|corporation|inc|incorporated|ltd|limited|plc|kk|k\.k|group|holdings?|"
    r"joint[- ]stock|share|stock|public|limited partnership|ord|ag|se|n\.v|b\.m|p\.l\.c|kgaa|aktiengesellschaft|\(group\)|\(holdings?\))\.?,?$", re.I)


def short_name(name):
    """'Mitsubishi UFJ Financial Group, Inc.' -> 'Mitsubishi UFJ Financial'. Never down to nothing."""
    s = (name or "").strip()
    while True:
        cut = _LEGAL.sub("", s).strip(" ,-")
        if not cut or cut == s:
            return s
        s = cut


# Companies known by another name than their legal one
KNOWN_AS = {"MUV2.DE": "Munich Re", "BMW.DE": "BMW", "P911.DE": "Porsche", "PAH3.DE": "Porsche SE", "IAG.L": "IAG",
            "LSEG.L": "LSEG", "BATS.L": "BAT"}


def tile_label(key, symbol, quote, name):
    if symbol in KNOWN_AS:
        return KNOWN_AS[symbol]
    kind = MARKETS[key]["tile"]
    if kind == "ticker":
        return symbol.rsplit(".", 1)[0].replace("-", ".") if "." in symbol else symbol.replace("-", ".")
    if kind == "short" and quote.get("shortName"):
        return " ".join(quote["shortName"].split())
    return short_name(name) or symbol


def _cap(q):
    """Market cap; Yahoo leaves it out for a few large companies that do have a share count."""
    cap = q.get("marketCap")
    if not cap:
        shares = q.get("impliedSharesOutstanding") or q.get("sharesOutstanding")
        cap = shares * q["regularMarketPrice"] if shares and q.get("regularMarketPrice") else None
        if cap and q.get("currency") in MINOR:
            cap /= 100
    return cap


def currencies(key, quotes):
    """Currencies other than the market's own that some of its shares trade in (US dollars in Singapore)."""
    own = MARKETS[key]["currency"]
    return sorted({q["currency"] for q in quotes.values() if q.get("currency") and MINOR.get(q["currency"], q["currency"]) != own})


def split_classes(items):
    """Two share classes (GOOGL and GOOG) both carry the whole company's value: they share its area ("w"),
    or the company and its industry would count twice."""
    companies = {}
    for it in items:   # the S&P 500 list says "Alphabet Inc. (Class A)"
        companies.setdefault(re.sub(r"\s*\(.*?\)$", "", it["n"]).lower(), []).append(it)
    for twins in companies.values():
        caps = [t["mc"] for t in twins]
        if len(twins) > 1 and max(caps) < min(caps) * 1.25:
            for t in twins:
                t["w"] = round(t["mc"] / len(twins))


def build(key, members, quotes, rates=None):
    """The map's tiles, largest first. rates: {currency: its value in the market's own currency}; a share in a
    currency without a rate is left out, as its size would be wrong."""
    own, rates, items = MARKETS[key]["currency"], rates or {}, []
    for m in members:
        q = quotes.get(m["symbol"]) or {}
        cap, change, cur = _cap(q), q.get("regularMarketChangePercent"), q.get("currency") or own
        rate = 1 if MINOR.get(cur, cur) == own else rates.get(cur)
        if not cap or change is None or not rate:
            continue
        it = {"s": m["symbol"], "lb": tile_label(key, m["symbol"], q, m["name"]), "n": m["name"],
              "sec": m["sector"], "ind": m["industry"], "mc": round(cap * rate),
              "p": q.get("regularMarketPrice"), "ch": round(change, 3)}
        if cur != own:
            it["cur"] = cur
        items.append(it)
    split_classes(items)
    items.sort(key=lambda t: -t["mc"])
    return items
