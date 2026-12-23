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
# shares, second-currency counters and B shares. skip: names of receipts for foreign companies, and Singapore's
# second counter for the same shares in lots of 10.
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
    "au": {"region": "au", "exchanges": ["ASX"], "size": 300, "currency": "AUD",
           "tz": "Australia/Sydney", "tzl": "AET", "tile": "ticker", "symbol": r"[A-Z0-9]{3}\.AX"},
    "sg": {"region": "sg", "exchanges": ["SES"], "size": 150, "currency": "SGD",
           "tz": "Asia/Singapore", "tzl": "SGT", "tile": "short", "symbol": r"[A-Z0-9]{2,4}\.SI",
           "skip": r"\bSDR|\b10$"},
    "my": {"region": "my", "exchanges": ["KLS"], "size": 250, "currency": "MYR",
           "tz": "Asia/Kuala_Lumpur", "tzl": "MYT", "tile": "short", "symbol": r"\d{4}(SS)?\.KL"},
    "cn": {"region": "cn", "exchanges": ["SHH", "SHZ"], "size": 400, "currency": "CNY",
           "tz": "Asia/Shanghai", "tzl": "CST", "tile": "long", "symbol": r"(60|68)\d{4}\.SS|(00|30)\d{4}\.SZ"},
}


def listed(key, symbol, name):
    """Is this an ordinary share of a company that belongs on the map?"""
    m = MARKETS[key]
    return bool(symbol and name and re.fullmatch(m["symbol"], symbol)
                and not (m.get("skip") and re.search(m["skip"], name)))


@functools.lru_cache(maxsize=1)
def _seed():
    return json.loads(SEED.read_text(encoding="utf-8"))


def seed_members(key):
    return [dict(zip(("symbol", "name", "sector", "industry"), r)) for r in _seed().get(key, [])]


# ── Tiles ────────────────────────────────────────────────────────────────────
_LEGAL = re.compile(
    r"[\s,]+(?:&\s*)?(?:co|company|corp|corporation|inc|incorporated|ltd|limited|plc|kk|k\.k|group|holdings?|"
    r"joint[- ]stock|share|stock|\(group\)|\(holdings?\))\.?,?$", re.I)


def short_name(name):
    """'Mitsubishi UFJ Financial Group, Inc.' -> 'Mitsubishi UFJ Financial'. Never down to nothing."""
    s = (name or "").strip()
    while True:
        cut = _LEGAL.sub("", s).strip(" ,")
        if not cut or cut == s:
            return s
        s = cut


def tile_label(key, symbol, quote, name):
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
    return cap


def currencies(key, quotes):
    """Currencies other than the market's own that some of its shares trade in (US dollars in Singapore)."""
    own = MARKETS[key]["currency"]
    return sorted({q["currency"] for q in quotes.values() if q.get("currency") and q["currency"] != own})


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
        rate = 1 if cur == own else rates.get(cur)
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
