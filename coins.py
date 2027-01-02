"""What a coin's page shows, worked out from its prices: /api/stock/<sym>/coin (app.py), drawn by stock-coin.js.

COINS is who the coins are and the group each is compared with. What they are for is in coin_words.py. Everything else comes from Yahoo.
No I/O here."""
import bisect
import math
import re
import statistics
from datetime import date, timedelta

import funds
from coin_words import ASKS, USE, WORDS
from industry_compare import _spread

# ticker: (Yahoo's symbol, name, kind, year it started (None: Yahoo's date), how new coins come about, no limit to how many)
COINS = {
    "BTC": ("BTC-USD", "Bitcoin", "Digital money", 2009, "Mining", False),
    "ETH": ("ETH-USD", "Ethereum", "Network for apps", 2015, "Staking", True),
    "SOL": ("SOL-USD", "Solana", "Network for apps", 2020, "Staking", True),
    "BNB": ("BNB-USD", "BNB", "Network for apps", 2017, "None are made", False),
    "XRP": ("XRP-USD", "XRP", "Payments", 2012, "None are made", False),
    "TRX": ("TRX-USD", "TRON", "Network for apps", 2017, "Staking", True),
    "DOGE": ("DOGE-USD", "Dogecoin", "Meme coin", 2013, "Mining", True),
    "ADA": ("ADA-USD", "Cardano", "Network for apps", 2017, "Staking", False),
    "HYPE": ("HYPE32196-USD", "Hyperliquid", "Trading", 2024, "Staking", False),
    "LINK": ("LINK-USD", "Chainlink", "Tools for apps", 2017, "None are made", False),
    "XLM": ("XLM-USD", "Stellar", "Payments", 2014, "None are made", False),
    "XMR": ("XMR-USD", "Monero", "Digital money", 2014, "Mining", True),
    "BCH": ("BCH-USD", "Bitcoin Cash", "Digital money", 2017, "Mining", False),
    "LTC": ("LTC-USD", "Litecoin", "Digital money", 2011, "Mining", False),
    "SUI": ("SUI20947-USD", "Sui", "Network for apps", 2023, "None are made", False),
    "AVAX": ("AVAX-USD", "Avalanche", "Network for apps", 2020, "Staking", False),
    "GRAM": ("GRAM-USD", "Gram", "Network for apps", 2021, "Staking", True),
    "HBAR": ("HBAR-USD", "Hedera", "Network for apps", 2019, "None are made", False),
    "SHIB": ("SHIB-USD", "Shiba Inu", "Meme coin", 2020, "None are made", False),
    "DOT": ("DOT-USD", "Polkadot", "Network for apps", 2020, "Staking", False),
    "UNI": ("UNI7083-USD", "Uniswap", "Trading", 2020, None, False),
    "AAVE": ("AAVE-USD", "Aave", "Lending", 2020, None, False),
    "NEAR": ("NEAR-USD", "NEAR Protocol", "Network for apps", 2020, "Staking", True),
    "ICP": ("ICP-USD", "Internet Computer", "Network for apps", 2021, "Staking", True),
    "ETC": ("ETC-USD", "Ethereum Classic", "Network for apps", 2016, "Mining", False),
    "ATOM": ("ATOM-USD", "Cosmos", "Network for apps", 2019, "Staking", True),
    "ALGO": ("ALGO-USD", "Algorand", "Network for apps", 2019, "None are made", False),
    "APT": ("APT21794-USD", "Aptos", "Network for apps", 2022, "Staking", False),
    "ARB": ("ARB11841-USD", "Arbitrum", "Network for apps", 2023, None, False),
    "OP": ("OP-USD", "Optimism", "Network for apps", 2022, None, False),
    "FIL": ("FIL-USD", "Filecoin", "Storage", 2020, "Mining", False),
    "RENDER": ("RENDER-USD", "Render", "Computing", None, None, False),
    "INJ": ("INJ-USD", "Injective", "Trading", 2020, "Staking", False),
    "PEPE": ("PEPE24478-USD", "Pepe", "Meme coin", 2023, "None are made", False),
    "USDT": ("USDT-USD", "Tether", "Dollar coin", 2014, None, False),
    "USDC": ("USDC-USD", "USDC", "Dollar coin", 2018, None, False),
}
BY_SYMBOL = {c[0]: t for t, c in COINS.items()}
GROUP = [c[0] for c in COINS.values() if c[2] != "Dollar coin"]
# Yahoo's prices start years after these did: the highest price before that
BEFORE = {"BTC": 1177, "LTC": 50, "XRP": 0.39, "DOGE": 0.004, "ETH": 401, "ETC": 23, "XMR": 150}
# Yahoo joined two coins under one symbol: the prices before this day are another coin's
STARTS = {"GRAM-USD": "2026-06-16"}


def ticker(sym):
    """BTC of BTC-USD, UNI of UNI7083-USD (Yahoo adds a number where two coins share a ticker)"""
    return BY_SYMBOL.get(sym) or re.sub(r"(?<=[A-Z])\d{2,}$", "", sym[:-4]) or sym[:-4]


def about(sym, prof):
    """Who the coin is. prof: Yahoo's assetProfile, for the site, and for coins we have no words of our own for."""
    t = ticker(sym)
    c = COINS.get(t) if BY_SYMBOL.get(sym) else None
    site = prof.get("website") if re.match(r"https?://", prof.get("website") or "") else None
    year = (prof.get("startDate") or "")[:4]
    year = int(year) if year.isdigit() else None
    if c:
        return {"name": c[1], "kind": c[2], "launched": c[3] or year, "made": c[4], "endless": c[5], "site": site, "logo": True,
                "text": WORDS[t][1], "words": [[a, w] for a, w in zip(ASKS, WORDS[t][1:])], "use": {"at": WORDS[t][0], "word": USE[WORDS[t][0]]}}
    text = re.match(r".*? is a cryptocurrency\b.*?\.(?= )", prof.get("description") or "")
    text = re.sub(r" (?=[.,])", "", re.sub(r"(\d{4})and", r"\1 and", text.group(0))) if text else None
    return {"name": prof.get("name") or t, "kind": None, "launched": year, "made": None, "endless": False, "text": text, "site": site}


def clean(closes):
    """Without the odd day a source gets badly wrong: a price 5 times off from both the day before and the day after."""
    days = sorted(d for d, c in closes.items() if c and c > 0)
    off = lambda a, b: a / b > 5 or b / a > 5
    bad = {b for a, b, c in zip(days, days[1:], days[2:]) if off(closes[b], closes[a]) and off(closes[b], closes[c]) and not off(closes[a], closes[c])}
    return {d: closes[d] for d in days if d not in bad}


TINY = 0.001   # coins under this are worth so little that Yahoo's 6 decimals hide their moves


def exact(closes):
    """Without the days a price rounded to 6 decimals can be off by more than 5%."""
    return {d: c for d, c in closes.items() if c >= 1e-5}


def is_steady(closes):
    """A coin kept at one dollar: the past year's closes, nearly all within 2 cents of it."""
    last = [closes[d] for d in sorted(closes)[-365:]]
    return len(last) > 30 and sum(abs(c - 1) <= 0.02 for c in last) >= 0.97 * len(last)


def every_day(index, days):
    """The market's closes carried over the days it is shut: coins trade every day."""
    known, out = sorted(index), {}
    for d in days:
        i = bisect.bisect_right(known, d) - 1
        if i >= 0 and (date.fromisoformat(d) - date.fromisoformat(known[i])).days <= 7:
            out[d] = index[known[i]]
    return out


def growth(closes, index):
    """funds.growth() for a coin: it trades on weekends, and some cost a tiny part of a cent."""
    if not closes:
        return None
    k = 100 / min(closes.values())
    own = {d: c * k for d, c in closes.items()}
    out = funds.growth(own, every_day(index, own) if index else None)
    return dict(out, against="S&P 500" if index else None, beta=funds.moves_with(own, index or {})) if out else None


def _worst(closes):
    high = low = 0
    for c in closes:
        high = max(high, c)
        low = min(low, c / high - 1)
    return low


def figures(closes, index):
    """{vol_1y, beta_1y, mdd_1y, mdd_5y}. None where the prices don't go back far enough."""
    days = sorted(closes)
    out = dict.fromkeys(("vol_1y", "beta_1y", "mdd_1y", "mdd_5y"))
    if len(days) < 300:
        return out
    last = date.fromisoformat(days[-1])
    since = lambda n: [closes[d] for d in days if d >= (last - timedelta(days=n)).isoformat()]
    year = since(365)
    if len(year) >= 300:
        moves = [math.log(b / a) for a, b in zip(year, year[1:])]
        out["vol_1y"] = statistics.stdev(moves) * math.sqrt(365)
        out["mdd_1y"] = _worst(year)
        out["beta_1y"] = funds.moves_with(closes, index or {})
    if (last - date.fromisoformat(days[0])).days >= 1800:
        out["mdd_5y"] = _worst(since(1826))
    return out


RISK = [(0.3, "Very high"), (0.2, "High"), (0.12, "Moderate"), (0, "Low")]   # the limits of the funds' risk dial (stock-fund.js)


def risk(vol):
    return None if vol is None else next(w for at, w in RISK if vol >= at)


def falls(closes, before=None):
    """How far below its highest close so far the coin stood, and its biggest falls.
    path: [[day, share below]], about 300 points; rows, the newest first: {peak, fell, low, back: the day it was past the peak again}"""
    days = sorted(closes)
    if before:   # its earlier high came before our prices: start where that was passed
        days = days[next((i for i, d in enumerate(days) if closes[d] > before), len(days)):]
    if len(days) < 120:
        return None
    path, rows, peak, low = [], [], days[0], None
    for d in days:
        if closes[d] >= closes[peak]:
            if low:
                rows.append({"peak": peak, "fell": closes[low] / closes[peak] - 1, "low": low, "back": d})
            peak, low = d, None
        elif low is None or closes[d] < closes[low]:
            low = d
        path.append([d, round(closes[d] / closes[peak] - 1, 4)])
    now = {"peak": peak, "fell": closes[low] / closes[peak] - 1, "low": low, "back": None} if low else None
    deep = sorted([r for r in rows + ([now] if now else []) if r["fell"] <= -0.2], key=lambda r: r["fell"])[:6]
    if now and now["fell"] <= -0.2 and now not in deep:
        deep[-1] = now
    step, keep = max(1, len(path) // 300), {r["low"] for r in deep} | {r["peak"] for r in deep} | {days[-1]}
    return {"path": [p for i, p in enumerate(path) if i % step == 0 or p[0] in keep], "now": path[-1][1], "since": days[0],
            "rows": [dict(r, fell=round(r["fell"], 4)) for r in sorted(deep, key=lambda r: r["peak"], reverse=True)]}


def years(closes, index, today):
    """[[year, coin, S&P 500]], the last 9 whole years and this one so far."""
    def end(c):
        out = {}
        for d in sorted(c):
            out[int(d[:4])] = (d, c[d])
        return out
    own, idx, out = end(closes), end(index or {}), []
    for y in sorted(own):
        was = own.get(y - 1)
        if was and was[0][5:] >= "12-25":   # from a whole year's end
            out.append([y, round(own[y][1] / was[1] - 1, 4), round(idx[y][1] / idx[y - 1][1] - 1, 4) if y in idx and y - 1 in idx else None])
    return [r for r in out if r[0] > today.year - 10]


# The table on the Risk page: (key, name, better side, format, what it is, rule of thumb)
TABLE = [("The price", [
    ("vol_1y", "Price swings", "low", "pct", "How far the price typically moves in a year, up or down.", "The S&P 500 usually moves 15 to 20%."),
    ("beta_1y", "Moves with the market", "low", "num", "Beta: how much the coin moves when the S&P 500 moves 1%.", "1 moves with the market, over 1.5 is jumpy."),
    ("mdd_1y", "Biggest fall, past year", "high", "pct", "The largest drop from a high to a later low in the past 12 months.", ""),
    ("mdd_5y", "Biggest fall, 5 years", "high", "pct", "The largest drop from a high to a later low in the past 5 years.", ""),
]), ("The coin", [
    ("cap", "Market cap", "high", "usd", "What all the coins are worth together. Smaller coins are easier to push around, and more of them disappear.", ""),
    ("traded", "Traded a day", "high", "usd", "The dollars that change hands on a normal day. The more, the easier it is to sell when you want to.", ""),
    ("age", "Years since it started", "high", "int", "Coins that have been through several falls have shown they can come back from one.", ""),
    ("left", "Coins still to come", "low", "pct", "How many more coins can still be made or released, as a share of those out there. New coins water down the old ones.", "Left out for coins without a limit."),
])]


def compare(me, others):
    """The coin's figures beside the other big coins', in the shape of industry_compare.for_stock()."""
    groups = []
    for name, rows in TABLE:
        out = []
        for key, label, better, fmt, what, rule in rows:
            v = me.get(key)
            if v is None:
                continue
            m = {"key": key, "name": label, "better": better, "fmt": fmt, "what": what, "rule": rule, "value": round(v, 4), "loss": False}
            vals = sorted(o[key] for o in others if o.get(key) is not None)
            if len(vals) >= 8:
                at = lambda q: round(vals[min(len(vals) - 1, int(q * len(vals)))], 4)
                mid = (bisect.bisect_left(vals, v) + bisect.bisect_right(vals, v)) / 2
                m.update(median=round(statistics.median(vals), 4), low=at(.25), high=at(.75), n=len(vals),
                         spread=_spread(vals),
                         rank=round((mid if better == "high" else len(vals) - mid) / len(vals) * 100))
            out.append(m)
        if out:
            groups.append({"key": name, "name": name, "rows": out})
    return {"kind": "coins", "group": "coins", "peers": len(others), "groups": groups}


# Funds with a coin in their name that don't simply hold it
_NOT_HELD = re.compile(r"futures|strateg|income|premium|equit|miner|treasur|blockchain|hedg|corporat|compan|gold|risk|momentum|trend|bond|s&p|nasdaq|index|basket|select|yield|target|plus|\d%", re.I)
_BY_FUTURES = {"BITO", "BTF", "BITC", "SOLZ", "XRPI", "CHNL", "EETH", "AETH", "ARKA", "ARKZ", "EFUT"}


def held_by(name, rows):
    """Of the funds {symbol, name} with the coin in their name, the ones that hold the coin itself."""
    rest = [c[1] for c in COINS.values() if c[1].lower() != name.lower() and c[1].lower() not in name.lower()]
    other = re.compile(r"\b(" + "|".join(map(re.escape, rest)) + r"|ether)\b", re.I)
    return [r["symbol"] for r in rows if re.search(rf"\b{re.escape(name)}\b", r["name"] or "", re.I) and r["symbol"] not in _BY_FUTURES
            and not funds.BET_FUND.search(r["name"]) and not _NOT_HELD.search(r["name"]) and not other.search(r["name"])]
