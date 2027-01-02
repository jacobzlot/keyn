"""
A fund's own page (/api/stock/<sym>/fund): what is in it, how it compares with funds like it, and the money going in and out.

Report reads a fund's N-PORT report to the SEC (jobs/etf_holdings.py feeds it) into the facts kept in etf_reports.
The functions below it turn those facts, prices and Yahoo's figures into what the page draws; app.py puts them together.
"""
import bisect
import calendar
import re
from collections import defaultdict
from datetime import date, timedelta

TOP = 250          # positions kept per fund; the rest are only counted
MONTHS = 36        # months of money in and out kept
KIND = {"EC": "stock", "EP": "stock", "STIV": "cash", "RA": "cash", "DBT": "bond", "LON": "bond", "SN": "note",
        "ABS-MBS": "bond", "ABS-APCP": "bond", "ABS-CBDO": "bond", "ABS-O": "bond", "COMM": "commodity", "RE": "property"}
DERIVATIVE = re.compile(r"^D(E|CO|CR|FE|IR|O)$")
ISSUER = {"UST": "treasury", "USGA": "agency", "USGSE": "agency", "MUN": "muni", "NUSS": "foreign", "CORP": "corporate"}
DUE = (1, 3, 5, 10, 20)   # years, the edges of the maturity steps

# Funds that bet on a price move or sell options: what they hold is cover, and their price does not follow it
BET_FUND = re.compile(r"\b([\d.]+x|ultra\w*|leveraged?|inverse|bulls?|bears?|short|option|yieldmax|covered call|buffer|autocallable|weeklypay)\b", re.I)
_TIMES = re.compile(r"(?<![\w.])(-?\d(?:\.\d+)?)x\b", re.I)


_CASH = re.compile(r"\bmny mkt|money ?mar?ket|money mkt|liquidity f|(treasury|government|govt?|treas\w*) (obligations|instruments|cash)|cash (management|reserves?)", re.I)


def _local(el):
    return el.tag.rsplit("}", 1)[-1]


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f and abs(f) != float("inf") else None


_WORDS = {"The", "New", "Old", "San", "La", "Le", "El", "Al", "Air", "Big", "Red", "One", "Sun", "Dr", "St", "Mr", "Gap", "Hub", "Oak", "Hon"}
# names in capitals lose which letters were small
_SPELL = {w.lower(): w for w in ("ASML HSBC UFJ BASF ICICI HDFC E.ON AstraZeneca SoftBank MediaTek TotalEnergies OpenAI EchoStar TransDigm BNP AXA ING ABB BBVA NTT KDDI SMC TDK HOYA "
                                 "ENEOS KBC RELX CSL ANZ DBS OCBC AIA PepsiCo eBay MSCI CSX KLA CVS USA US AG SE LLC LP SA AB NV ITOCHU II III IV").split()}
_SPELL.update({x: x for x in ("of", "and", "de", "du", "for", "the")})


def _title(name):
    """NVIDIA CORP -> Nvidia Corp; names that already have small letters stay as they are."""
    name = re.sub(r"\s+", " ", name or "").strip().removesuffix("/The").removesuffix("/THE")
    if not name.isupper() or len(name) < 5:
        return name
    first, _, rest = name.title().replace("'S", "'s").partition(" ")
    first = _SPELL.get(first.lower()) or (first.upper() if len(first) < 4 and first not in _WORDS else first)   # SAP, BP, UBS
    return " ".join([first[0].upper() + first[1:] if first in ("the", "de", "of") else first] + [_SPELL.get(w.lower(), w) for w in rest.split()])


class Report:
    """One N-PORT report, read a piece at a time so that its thousands of positions are never in memory together."""

    def __init__(self):
        self.net, self.flows, self.n = None, {}, 0
        self.kinds, self.countries, self.issuers = defaultdict(float), defaultdict(float), defaultdict(float)
        self.due = [0.0] * (len(DUE) + 1)
        self.top = []

    def head(self, el, period):
        """<fundInfo>: net assets and the last three months of money in and out, each with the net assets at its end."""
        flow, gain = {}, None
        for c in el:
            tag = _local(c)
            if tag == "netAssets":
                self.net = _num(c.text)
            m = re.fullmatch(r"mon([123])Flow", tag)
            if m:
                come, new, out = (_num(c.get(a)) for a in ("sales", "reinvestment", "redemption"))
                if come is not None and out is not None:
                    flow[int(m[1])] = [round(come + (new or 0)), round(abs(out))]
            if tag == "returnInfo" and gain is None:
                gain = next((x for x in c.iter() if _local(x) == "monthlyTotReturn"), None)
        # net assets are known for the last day; a month earlier they were that, less the new money, before the month's return
        left = self.net
        for m in (3, 2, 1):
            if m in flow and period:
                k = period.year * 12 + period.month - 1 - (3 - m)
                self.flows[f"{k // 12}-{k % 12 + 1:02d}"] = flow[m] + [round(left) if left and left > 0 else None]
            r = _num(gain.get(f"rtn{m}")) if gain is not None else None
            left = (left - flow[m][0] + flow[m][1]) / (1 + r / 100) if left and m in flow and r is not None and r > -99 else None

    def position(self, el, f, period):
        """One <invstOrSec>; f holds its plain child elements."""
        w = _num(f.get("pctVal"))
        if w is None:
            return
        w /= 100
        cat, kind_of = f.get("assetCat"), f.get("issuerCat")
        ticker = due = coupon = None
        for c in el.iter():
            tag = _local(c)
            if tag == "assetConditional":
                cat = cat or c.get("assetCat")
            elif tag == "issuerConditional":
                kind_of = kind_of or c.get("issuerCat")
            elif tag == "ticker":
                ticker = (c.get("value") or "").strip().upper() or None
            elif tag == "debtSec":
                d = {_local(x): (x.text or "").strip() for x in c}
                due, coupon = d.get("maturityDt"), _num(d.get("annualizedRt"))
        kind = "swap" if DERIVATIVE.match(cat or "") else KIND.get(cat, "other")
        if kind in ("other", "stock") and _CASH.search(f"{f.get('name')} {f.get('title')}"):
            kind = "cash"   # a money market fund, filed as anything
        if kind == "stock" and kind_of == "RF":
            kind = "other"   # shares of another fund
        self.kinds[kind] += w
        self.n += 1
        if kind in ("cash", "swap") or w <= 0:
            return
        if kind in ("stock", "bond", "property"):
            self.countries[(f.get("invCountry") or "").upper()] += w
        years = None
        if kind == "bond":
            self.issuers["mortgage" if cat == "ABS-MBS" else "asset" if (cat or "").startswith("ABS") else ISSUER.get(kind_of, "other")] += w
            try:
                years = (date.fromisoformat(due[:10]) - period).days / 365.25
                self.due[sum(years >= e for e in DUE)] += w
            except (TypeError, ValueError):
                pass
        cusip = f.get("cusip", "").upper()
        row = {"n": _title(f.get("title") if kind == "bond" and f.get("title") else f.get("name") or f.get("title")), "w": round(w, 6),
               "k": kind, "c": f.get("invCountry") or None, "cusip": cusip if re.fullmatch(r"[0-9A-Z]{8}[0-9]", cusip) and cusip != "0" * 9 else None}
        if ticker and kind == "stock" and row["c"] == "US" and re.fullmatch(r"[A-Z][A-Z.\-/]{0,6}", ticker):
            row["s"] = re.sub(r"[./]", "-", ticker)
        if kind == "bond":
            row["due"], row["rate"] = due[:10] if due else None, coupon
        self.top.append(row)
        if len(self.top) > TOP * 4:
            self._trim()

    def _trim(self):
        self.top = sorted(self.top, key=lambda r: -r["w"])[:TOP]

    def done(self):
        self._trim()
        small = lambda d: {k: round(v, 5) for k, v in sorted(d.items(), key=lambda x: -abs(x[1])) if abs(v) >= 0.0001}
        return {"net": self.net, "n": self.n, "flows": self.flows, "kinds": small(self.kinds), "countries": small(self.countries),
                "issuers": small(self.issuers), "due": [round(v, 5) for v in self.due], "top": self.top}


def months(flows):
    """The newest months of {"2026-07": [in, out, net assets]}."""
    return dict(sorted(flows.items())[-MONTHS:])


def times(name):
    """How many times the index a fund aims for each day, from its name: 3, 2, 1.5; None for an ordinary fund.
    Minus for one that gains when the index falls."""
    name = name or ""
    m = _TIMES.search(name)
    t = abs(float(m[1])) if m else 3.0 if re.search(r"\bultrapro\b", name, re.I) else 2.0 if re.search(r"\bultra(short)?\b(?!.{0,3}(short.?term|bond))", name, re.I) and "proshares" in name.lower() else None
    if t is None or t > 5 or (t == 1 and not re.search(r"bear|inverse|short", name, re.I)):
        return None
    down = (m and m[1].startswith("-")) or re.search(r"\b(bear|inverse|ultrashort|ultrapro short|short)\b", name, re.I)
    return -t if down else t


def newest(facts, daily):
    """What a fund holds as of its company's own file, on top of its SEC report: that one tells better who owes the bonds."""
    if not daily or ((facts or {}).get("kinds") or {}).get("bond", 0) >= 0.5 > daily["kinds"].get("bond", 0):
        return facts   # Treasury bills, which the files count as cash
    f = dict(facts or {"net": None, "flows": {}}, **{k: daily[k] for k in ("n", "kinds", "top", "swaps", "day")})
    f["countries"] = daily.get("countries") or f.get("countries") or {}
    f["issuers"] = f.get("issuers") or daily["issuers"]
    f["due"] = daily["due"] if any(daily["due"]) else f.get("due") or daily["due"]
    return f


def settle(adj, raw, market, year, asof):
    """A mutual fund's closes with its payouts in, put right when Yahoo has not booked the newest one yet. Most pay out the year's
    gains in December and the price falls by as much that day, 10% is common: it reads as a loss until the payout is in, weeks later.
    One is missing when, on a day of the last two months, the price fell 3% more than the market with no payout booked, and the
    fund's published return for the year is higher too (it is only good to a point or two, so the size is taken from the day).
    adj, raw, market: {day: close}, adj with the payouts known; year: the published return to asof."""
    days = sorted(d for d in adj if d in raw and d in market)
    if len(days) < 200 or year is None or not asof:
        return adj
    recent = (date.fromisoformat(days[-1]) - timedelta(days=60)).isoformat()
    steps = [(raw[y] / raw[x] / (market[y] / market[x]), x, y) for x, y in zip(days, days[1:]) if y > recent]
    fell, x, y = min(steps, default=(1, None, None))
    if fell > 0.97 or adj[y] / adj[x] > raw[y] / raw[x] + (1 - fell) / 2:
        return adj   # an ordinary day, or the payout is in
    start, end = (max(0, bisect.bisect_right(days, d) - 1) for d in (f"{int(asof[:4]) - 1}{asof[4:]}", asof))
    short = (1 + year) * adj[days[start]] / adj[days[end]] - 1   # what the closes are missing of the published year
    if not 0.5 < short / (1 / fell - 1) < 2:
        return adj
    return {d: c * fell if d < y else c for d, c in adj.items()}


def moves_with(fund, stocks):
    """How much it moved for each 1% the S&P 500 did, over the last year of days (its beta). None with too few days."""
    days = sorted(set(fund) & set(stocks))[-253:]
    a, b = ([m[y] / m[x] - 1 for x, y in zip(days, days[1:])] for m in (fund, stocks))
    if len(a) < 120:
        return None
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    spread = sum((y - mb) ** 2 for y in b)
    return round(sum((x - ma) * (y - mb) for x, y in zip(a, b)) / spread, 2) if spread else None


def growth(fund, index=None, today=None):
    """How a fund did, dividends counted: {day: close with dividends in} for it and an index to hold it against.
    path: [[day, fund, index]] as a multiple of the first day, thinned; since: [[period, fund, index]]; falls: worst drop by years back."""
    days = sorted(fund)
    if len(days) < 25:
        return None
    index, last = index or {}, date.fromisoformat(days[-1])

    def before(d):   # the last close on or before a day, not one much older; the first one when the prices start just after it
        i = bisect.bisect_right(days, d.isoformat()) - 1
        if i < 0 and (date.fromisoformat(days[0]) - d).days <= 5:
            return days[0]
        return days[i] if i >= 0 and (d - date.fromisoformat(days[i])).days <= 10 else None

    def back(years=0, months=0):
        m = last.year * 12 + last.month - 1 - years * 12 - months
        y, m = m // 12, m % 12 + 1
        return date(y, m, min(last.day, calendar.monthrange(y, m)[1]))
    marks = [("1M", back(months=1)), ("3M", back(months=3)), ("YTD", date(last.year - 1, 12, 31))] + [(f"{y}Y", back(years=y)) for y in (1, 3, 5, 10)]
    since, falls, starts = [], {}, {}
    for k, d in marks:
        a = before(d)
        if a:
            since.append([k, round(fund[days[-1]] / fund[a] - 1, 4), round(index[days[-1]] / index[a] - 1, 4) if a in index and days[-1] in index else None])
        if k.endswith("Y"):
            if a:
                starts[k] = a
                high = low = 0
                for x in days[days.index(a):]:
                    high = max(high, fund[x])
                    low = min(low, fund[x] / high - 1)
                falls[k] = round(low, 4)
    if days[0] not in starts.values() and (last - date.fromisoformat(days[0])).days > 40 and len(starts) < 4:   # younger than the next step
        starts["ALL"] = days[0]
        high = low = 0
        for x in days:
            high = max(high, fund[x])
            low = min(low, fund[x] / high - 1)
        falls["ALL"] = round(low, 4)
    # each picture has about 250 points: every day of the last year, then fewer
    year, keep = (last - timedelta(days=366)).isoformat(), set(starts.values()) | {days[-1]}
    both = [d for d in days if not index or d in index or d in keep]
    path = [[d, round(fund[d], 4), round(index[d], 4) if d in index else None] for i, d in enumerate(both) if d in keep or i % (2 if d >= year else 8) == 0]
    return {"path": path, "since": since, "falls": falls, "starts": starts}


def overlap(mine, theirs):
    """How much of two funds is the same: the share of money in the same stocks, each fund's stocks counted as 100%."""
    a, b = sum(mine.values()), sum(theirs.values())
    return sum(min(w / a, theirs[s] / b) for s, w in mine.items() if s in theirs) if a > 0 and b > 0 else 0.0


def to_today(rows, moved, fund):
    """Report weights at today's prices: a holding's weight moves with its price against the fund's. rows are changed in place."""
    for r in rows:
        m = moved.get(r.get("s"))
        if m and fund:
            r["w"] = round(min(1.0, r["w"] * m / fund), 6)
    rows.sort(key=lambda r: -r["w"])
    return rows


def mix(kinds):
    """The parts of the ring: shares of what the fund holds, losses on its swaps left out."""
    parts = {k: v for k, v in (kinds or {}).items() if v > 0}
    total = sum(parts.values())
    if not total:
        return []
    # what the listed positions leave open (or borrow) is cash the fund has (or owes)
    if total < 0.995 and "swap" not in kinds:
        parts["cash"] = parts.get("cash", 0) + 1 - total
        total = 1.0
    return [[k, round(v / total, 5)] for k, v in sorted(parts.items(), key=lambda x: -x[1]) if v / total >= 0.0005]


# ── The page ────────────────────────────────────────────────────────────────

SECTORS = {"realestate": "Real estate", "consumer_cyclical": "Consumer cyclical", "basic_materials": "Materials",
           "consumer_defensive": "Consumer staples", "technology": "Technology", "communication_services": "Communication",
           "financial_services": "Financials", "utilities": "Utilities", "industrials": "Industrials", "energy": "Energy", "healthcare": "Healthcare"}


SITES = {"direxion": "www.direxion.com", "proshares": "www.proshares.com", "ishares": "www.ishares.com", "state street": "www.ssga.com", "spdr": "www.ssga.com",
         "vanguard": "investor.vanguard.com", "invesco": "www.invesco.com", "ark ": "www.ark-funds.com", "schwab": "www.schwabassetmanagement.com",
         "jpmorgan": "am.jpmorgan.com", "vaneck": "www.vaneck.com", "global x": "www.globalxetfs.com", "first trust": "www.ftportfolios.com",
         "fidelity": "www.fidelity.com", "wisdomtree": "www.wisdomtree.com", "dimensional": "www.dimensional.com", "graniteshares": "graniteshares.com",
         "roundhill": "www.roundhillinvestments.com", "yieldmax": "yieldmaxetfs.com", "pimco": "www.pimco.com"}


def site(family):
    return next((v for k, v in SITES.items() if (family or "").lower().startswith(k)), None)


def about(r, raw):
    """What Yahoo knows about a fund; r is its quoteSummary result, raw unwraps a figure. None for a company."""
    fp, th, ks, sd = (r.get(k) or {} for k in ("fundProfile", "topHoldings", "defaultKeyStatistics", "summaryDetail"))
    if not (fp or th.get("sectorWeightings") or ks.get("fundFamily") or sd.get("yield")):
        return None
    fees = fp.get("feesExpensesInvestment") or {}
    sectors = [[SECTORS[k], round(raw(v) or 0, 5)] for x in th.get("sectorWeightings") or [] for k, v in x.items() if k in SECTORS]
    born = raw(ks.get("fundInceptionDate"))
    return {"family": fp.get("family") or ks.get("fundFamily"), "category": fp.get("categoryName") or ks.get("category"),
            "fee": raw(fees.get("annualReportExpenseRatio")) or raw(sd.get("expenseRatio")) or raw(ks.get("annualReportExpenseRatio")),
            "nav": raw(sd.get("navPrice")), "yield": raw(ks.get("yield")) or raw(sd.get("yield")),
            "min": raw(fp.get("initInvestment")) or None,   # the least a mutual fund takes from a new buyer; Yahoo's 0 can also mean not known
            "started": born if isinstance(born, (int, float)) else None, "site": site(fp.get("family") or ks.get("fundFamily")),
            "sectors": sorted([s for s in sectors if s[1] >= 0.0005], key=lambda s: -s[1])}


def industries(top, known, stocks):
    """A sector fund's stocks by industry, largest first: [[name, share]]. top: the holdings kept, known: {symbol: industry},
    stocks: the fund's part in stocks. Empty when too much of it is unknown or it is all one industry."""
    out = defaultdict(float)
    for h in top:
        if known.get(h.get("s")):
            out[known[h["s"]]] += h["w"]
    if len(out) < 2 or not stocks or sum(out.values()) / stocks < 0.75:
        return []
    return [[k, round(v, 5)] for k, v in sorted(out.items(), key=lambda x: -x[1])]


def often(days):
    """Payments a year (12, 4, 2, 1; 52 for weekly) from the days between them, newest first; None when there is no rhythm."""
    d = [date.fromisoformat(x) for x in days[:9]]
    gaps = sorted((a - b).days for a, b in zip(d, d[1:]))
    if not gaps:
        return None
    mid = gaps[len(gaps) // 2]
    return next((n for lo, hi, n in ((5, 10, 52), (24, 38, 12), (75, 110, 4), (160, 205, 2), (330, 400, 1)) if lo <= mid <= hi), None)


def like_mix(me, others):
    """Bond funds by who owes the money and when it comes due, funds of foreign stocks by country: how alike they are,
    from 0 to 1. me and each of others: a fund's {kinds, issuers, due, countries}. Returns (what was compared, {fund: share})."""
    part = lambda f, k: (f.get("kinds") or {}).get(k) or 0

    def same(a, b):
        ta, tb = sum(a.values()), sum(b.values())
        return sum(min(v / ta, b.get(k, 0) / tb) for k, v in a.items()) if ta > 0 and tb > 0 else 0
    if part(me, "bond") >= 0.7:
        steps = lambda f: dict(enumerate(f.get("due") or []))
        return "bonds", {s: same(me["issuers"], f["issuers"]) * same(steps(me), steps(f)) for s, f in others.items() if part(f, "bond") >= 0.7}
    c = me.get("countries") or {}
    if part(me, "stock") >= 0.7 and sum(c.values()) > 0 and c.get("US", 0) / sum(c.values()) < 0.5:
        return "countries", {s: same(c, f["countries"]) for s, f in others.items() if part(f, "stock") >= 0.7}
    return None, {}


def alike(shares, quotes, n=6):
    """The funds that hold most of the same, big ones first among those equally close. shares: {fund: how much is the same}."""
    rows = []
    for sym, same in shares.items():
        size = (quotes.get(sym) or {}).get("size")
        if same >= 0.3 and size:
            rows.append({"symbol": sym, "same": round(same, 3), "rank": same ** 2 * max(0.1, len(str(int(size))) - 6 + size / 10 ** len(str(int(size)))), **quotes[sym]})
    rows.sort(key=lambda r: -r.pop("rank"))
    return sorted(rows[:n], key=lambda r: -r["same"])


def compare(fund, index, k):
    """What a fund that moves k times an index each day did over the same days: both paths from 0, and k times the index's.
    fund and index: {day: close with dividends in}."""
    days = sorted(set(fund) & set(index))
    if len(days) < 120:
        return None
    f, i = [fund[d] / fund[days[0]] - 1 for d in days], [index[d] / index[days[0]] - 1 for d in days]
    step = max(1, len(days) // 125)
    keep = sorted(set(range(0, len(days), step)) | {len(days) - 1})
    return {"times": k, "from": days[0], "days": [days[j] for j in keep], "fund": [round(f[j], 4) for j in keep], "index": [round(i[j], 4) for j in keep]}
