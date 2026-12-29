"""
Who runs a company: its chief executive, how long they have had the job, and whether they founded it.

Names, titles, ages and pay come from Yahoo. Founders and the dates a chief executive started come from
Wikidata, read by jobs/sec_events.py into sec_events.leaders. Wikidata is behind on many companies, so
its dates are only used for the person Yahoo names today, and a founder must match by surname, first
name and age: a founder's son with the same surname is not the founder.

  founder: True   the chief executive founded the company
           False  someone else did, or the company is older than anyone alive
           None   not known, and the page then says nothing about it
"""
import json
import re
import unicodedata
from datetime import date, timedelta

WIKIDATA = "https://query.wikidata.org/sparql"
_US = "VALUES ?ex { wd:Q13677 wd:Q82059 wd:Q19811902 } "   # NYSE, Nasdaq, NYSE American
_BY = {"cik": "?item wdt:P5531 ?key . ",
       "ticker": _US + "?item p:P414 ?s . ?s ps:P414 ?ex ; pq:P249 ?key . FILTER NOT EXISTS { ?s pq:P582 ?gone } "}
_WHAT = {"founder": ("", "?item wdt:P112 ?who . ?who wdt:P31 wd:Q5 . "),
         "ceo": (" ?start ?end", "?item p:P169 ?c . ?c ps:P169 ?who . OPTIONAL { ?c pq:P580 ?start } OPTIONAL { ?c pq:P582 ?end } ")}
# four small questions: one large one runs into Wikidata's time limit
QUERIES = {(what, by): f'SELECT DISTINCT ?key ?name{cols} WHERE {{ {find}{want}?who rdfs:label ?name . FILTER(LANG(?name) = "en") }}'
           for what, (cols, want) in _WHAT.items() for by, find in _BY.items()}

# founders of large companies Wikidata has none for
FOUNDERS = {
    "AMAT": "Michael McNeilly", "AMT": "Steven Dodge", "ANET": "Andy Bechtolsheim, David Cheriton, Ken Duda",
    "APP": "Adam Foroughi, John Krystynak, Andrew Karam", "ARGX": "Tim Van Hauwermeiren, Hans de Haard, Torsten Dreier",
    "ASX": "Jason Chang, Richard Chang", "CTAS": "Richard Farmer", "DDOG": "Olivier Pomel, Alexis Lê-Quôc",
    "FAST": "Bob Kierlin", "GILD": "Michael Riordan", "HCA": "Thomas Frist Sr., Thomas Frist Jr., Jack Massey",
    "IBKR": "Thomas Peterffy", "IDXX": "David Shaw", "ISRG": "Frederic Moll, Rob Younge, John Freund",
    "KLAC": "Ken Levy, Bob Anderson", "LNG": "Charif Souki", "MPWR": "Michael Hsing",
    "MRNA": "Noubar Afeyan, Robert Langer, Derrick Rossi, Kenneth Chien",
    "MU": "Ward Parkinson, Joe Parkinson, Dennis Wilson, Doug Pitman", "NOW": "Fred Luddy",
    "NU": "David Vélez, Cristina Junqueira, Edward Wible", "PDD": "Colin Huang", "RBLX": "David Baszucki, Erik Cassel",
    "REGN": "Leonard Schleifer, George Yancopoulos", "SNDK": "Eli Harari, Sanjay Mehrotra, Jack Yuan",
    "VRTX": "Joshua Boger", "WDC": "Alvin Phillips",
}

# the day chief executives of large companies started, where Wikidata has none or a wrong one. Only used while the same
# person is in charge. January 2 for January 1, which Wikidata uses for "some time that year"
STARTS = {
    "AAPL": {"John Ternus": "2026-09-01"}, "AVGO": {"Hock Tan": "2006-03-31"}, "BAC": {"Brian Moynihan": "2010-01-02"},
    "BRK-B": {"Greg Abel": "2026-01-02"}, "WMT": {"John Furner": "2026-02-01"},
    "COST": {"Ron Vachris": "2024-01-02"}, "INTC": {"Lip-Bu Tan": "2025-03-18"}, "JPM": {"Jamie Dimon": "2005-12-31"},
    "KO": {"Henrique Braun": "2026-03-31"}, "NFLX": {"Greg Peters": "2023-01-13"}, "PG": {"Shailesh Jejurikar": "2026-01-02"},
    "ORCL": {"Mike Sicilia": "2025-09-22", "Clay Magouyrk": "2025-09-22"}, "T": {"John Stankey": "2020-07-01"},
}

CEO_RE = re.compile(r"\bC\.?E\.?O\b|chief executive", re.I)
# "CEO of Consumer Banking", "Deputy CEO", "Assistant to the CEO": not the one in charge
PART_RE = re.compile(r"(?:\bCEO\b|chief executive(?: officer)?),? (?:of|for|-|–) (?!the (?:company|board))|"
                     r"\b(?:deputy|former|regional|divisional|division|assistant|vice|advis[eo]r|office of)\b[^,&]*(?:\bCEO\b|chief executive)", re.I)
FOUNDER_RE = re.compile(r"\b(?:co-?\s?)?founder\b", re.I)
_TAIL = {"jr", "sr", "ii", "iii", "iv", "v", "phd", "md", "jd", "cpa", "cfa", "mba", "esq", "bsc", "msc", "ma", "ba", "bs",
         "dds", "dvm", "pe", "obe", "cbe", "mph", "llb", "llm", "dphil", "frcp", "facc", "pharmd", "ca", "aca", "fca"}
_HEAD = {"mr", "ms", "mrs", "miss", "dr", "prof", "sir", "dame", "lord", "hon", "rabbi"}
_NICK = [set(x.split()) for x in (
    "robert bob rob bobby", "william bill will billy", "james jim jimmy jamie", "michael mike mick", "richard rick dick rich",
    "thomas tom tommy", "joseph joe joey", "charles charlie chuck", "john jack johnny jon", "jonathan jon", "daniel dan danny",
    "david dave", "steven stephen steve", "edward ed eddie ted ned", "theodore ted theo", "anthony tony", "kenneth ken kenny",
    "gregory greg", "andrew andy drew", "lawrence larry laurence", "ronald ron", "donald don", "christopher chris",
    "matthew matt", "patrick pat", "samuel sam", "benjamin ben", "nicholas nick", "alexander alex sasha", "peter pete",
    "timothy tim", "jeffrey geoffrey jeff", "gerald jerry gerry", "leonard len lenny", "raymond ray", "henry hank harry",
    "elizabeth liz beth", "margaret peggy meg", "katherine kathryn catherine kate kathy", "susan sue", "deborah debra debbie",
    "philip phillip phil", "frederick fred", "eugene gene", "herbert herb", "bernard bernie", "martin marty",
    "vincent vince", "walter walt", "arthur art", "zhengfei ren", "xiaofeng peng")]


def _plain(s):
    s = "".join(c for c in unicodedata.normalize("NFKD", s or "") if not unicodedata.combining(c))
    return s.replace("ø", "o").replace("ł", "l").replace("ß", "ss").replace("’", "'").lower()


def tidy(name):
    """'Mr. Jen-Hsun  Huang' -> 'Jen-Hsun Huang'; degrees after the name go too."""
    w = re.sub(r"\s+", " ", (name or "").split(",")[0]).strip().split(" ")
    while len(w) > 2 and re.sub(r"\W", "", w[0]).lower() in _HEAD:
        w = w[1:]
    while len(w) > 2 and re.sub(r"\W", "", w[-1]).lower() in _TAIL - {"jr", "sr", "ii", "iii", "iv", "v"}:
        w = w[:-1]
    return " ".join(w)


def _parts(name):
    """(given names, surname), plain letters only."""
    w = [re.sub(r"[^a-z]", "", x) for x in _plain(tidy(name)).split(" ")]
    w = [x for x in w if x]
    while len(w) > 2 and w[-1] in _TAIL:
        w = w[:-1]
    return (w[:-1], w[-1]) if w else ([], "")


def _alike(a, b):
    """One given name against another: the same, short for the other, or a nickname."""
    if a == b or (min(len(a), len(b)) >= 3 and a[:3] == b[:3]):
        return True
    if min(len(a), len(b)) == 1:
        return a[0] == b[0]
    return any(a in n and b in n for n in _NICK)


def same(a, b):
    """Are these two spellings one person? 'Jen-Hsun Huang' is 'Jensen Huang'; Brian Roberts isn't Ralph J. Roberts."""
    (ga, sa), (gb, sb) = _parts(a), _parts(b)
    if not sa or not sb:
        return False
    if sa == sb:
        return not ga or not gb or any(_alike(x, y) for x in ga for y in gb if len(x) > 1 or len(y) > 1) or _alike(ga[0], gb[0])
    # family name first: 'Liu Qiangdong' and 'Qiangdong Liu'
    return len(ga) == len(gb) == 1 and ga[0] == sb and gb[0] == sa


def chiefs(officers):
    """The one in charge, or both of two co-CEOs."""
    all_ = [o for o in officers or [] if o.get("name") and CEO_RE.search(o.get("title") or "") and not PART_RE.search(o["title"])]
    co = [o for o in all_ if re.search(r"\bco-?\s?(?:CEO|chief executive)", o["title"], re.I)]
    if len(co) < 2 and all_:   # two people with one and the same title share the job too (Oracle)
        co = [o for o in all_ if o["title"] == all_[0]["title"]]
    return co[:2] if len(co) > 1 else all_[:1]


def began(name, stints, age=None, today=None):
    """The day this person got the job, from [{"n", "s", "e"}]. Two stints less than a year apart are one.
    Wikidata gives January 1 when it only knows the year."""
    today = today or date.today()
    mine = sorted(((x["s"], x.get("e") or "") for x in stints or [] if x.get("s") and same(name, x["n"])), reverse=True)
    if not mine or (mine[0][1] and mine[0][1] < today.isoformat()[:10]):
        return None   # Wikidata says they have left, and Yahoo that they haven't
    start = mine[0][0]
    for s, e in mine[1:]:
        if e and int(start[:4]) * 12 + int(start[5:7] or 1) - int(e[:4]) * 12 - int(e[5:7] or 1) > 12:
            break
        start = min(start, s)
    y = int(start[:4])
    return start if start <= today.isoformat()[:10] and (not age or y - (today.year - age) >= 16) else None


def is_founder(chief, founders, founded=None, today=None):
    """True, False or None: see the top of the file. chief is Yahoo's {"name", "title", "age"}."""
    today = today or date.today()
    if FOUNDER_RE.search(chief.get("title") or ""):
        return True
    age = chief.get("age")
    if founded and (founded <= today.year - 85 or (age and founded - (today.year - age) < 14)):
        return False   # founded before they were grown up
    if not founders:
        return None
    return any(same(chief["name"], f) for f in founders)


def read(sym, officers, leaders, founded):
    """What the Management page shows about the people: {"ceos", "founders", "founder", "founded"}."""
    leaders = leaders or {}
    names = leaders.get("founders") or [x for x in FOUNDERS.get(sym, "").split(", ") if x]
    # the name people know them by, where Wikidata has it: Jensen Huang, not Jen-Hsun Huang
    known = names + [x["n"] for x in leaders.get("ceos") or []]
    ceos = []
    for o in chiefs(officers):
        day = next((d for n, d in STARTS.get(sym, {}).items() if same(o["name"], n)), None) or began(o["name"], leaders.get("ceos"), o.get("age"))
        ceos.append({"name": next((k for k in known if same(o["name"], k)), tidy(o["name"])), "filed": o["name"], "title": o.get("title"), "age": o.get("age"), "pay": o.get("pay"),
                     "since": int(day[:4]) if day else None, "began": day, "founder": is_founder(o, names, founded)})
    f = [c["founder"] for c in ceos]
    return {"ceos": ceos, "founders": names[:4], "founded": founded,
            "founder": True if True in f else False if f and None not in f else None}


def calendar_quarter(q):
    """The calendar quarter Yahoo files a fiscal one under, from its last day: Nvidia's to 2026-10-31 is (2026, 3)."""
    d = date.fromisoformat(q) - timedelta(days=45)
    return d.year, (d.month + 2) // 3


def quarters(kept, new, keep=20):
    """Reported and expected EPS by quarter, [{"q": quarter's last day, "a", "e"}] oldest first. Yahoo only gives the
    last four, so earlier ones are kept as they came. After a share split the kept ones go on the new share basis."""
    kept = (json.loads(kept) if isinstance(kept, str) else kept) or []
    kept = {calendar_quarter(x["q"]): x for x in kept if x.get("q")}
    new = {calendar_quarter(x["q"]): x for x in new or [] if x.get("q") and x.get("a") is not None}
    both = [k for k in kept if k in new and kept[k].get("e") and new[k].get("e")]
    if both:
        f = new[max(both)]["e"] / kept[max(both)]["e"]
        if f > 0 and not 0.7 < f < 1.4:
            kept = {k: {**x, "a": x["a"] * f, "e": x["e"] * f if x.get("e") is not None else None} for k, x in kept.items()}
    out = {**kept, **new}
    return [out[k] for k in sorted(out)][-keep:]


def parse(tables, by_ticker):
    """Wikidata's answers, {(what, by): rows} -> {cik: {"founders": [name], "ceos": [{"n", "s", "e"}]}}."""
    out = {}
    for (what, by), rows in tables.items():
        for r in rows:
            k = r["key"].strip()
            cik = (int(k) if k.isdigit() else None) if by == "cik" else by_ticker.get(k.upper().replace("/", "-").replace(".", "-"))
            if not cik:
                continue
            x = r["name"] if what == "founder" else {"n": r["name"], "s": r.get("start", "")[:10] or None, "e": r.get("end", "")[:10] or None}
            have = out.setdefault(cik, {"founders": [], "ceos": []})["founders" if what == "founder" else "ceos"]
            if x not in have:
                have.append(x)
    return out


def fetch(get, by_ticker, agent):
    """Ask Wikidata. get: requests.get or alike."""
    t = {}
    for k, q in QUERIES.items():
        r = get(WIKIDATA, params={"query": q, "format": "json"}, timeout=70,
                headers={"User-Agent": agent, "Accept": "application/sparql-results+json"})
        r.raise_for_status()
        t[k] = [{a: b["value"] for a, b in x.items()} for x in r.json()["results"]["bindings"]]
    return parse(t, by_ticker)
