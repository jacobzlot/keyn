"""Who buys from a company, from the customer shares its annual report tags.

Filings label these every which way: names ("McKesson Corporation"), hidden names ("Customer A"), groups that already
hold the others ("Top Ten Customers"), kinds of customer ("Wholesale Customers") and "No Customer". Added up as they
stand they pass 100%. split() turns them into parts that never overlap, largest customers first, so the parts and
everyone else always make 100.
"""
import re
from itertools import combinations

NUM = {w: i + 2 for i, w in enumerate("two three four five six seven eight nine ten eleven twelve".split())}
NUM.update(fifteen=15, twenty=20, twentyfive=25, thirty=30, fifty=50)
WORD = {v: k for k, v in NUM.items() if v <= 10}
_N = r"(?:" + "|".join(NUM) + r"|\d{1,3})"
_WHO = r"(?:customer|client|compan(?:y|ies)|partner|distributor|reseller|wholesaler?|tenant|licensee|bottler)"
NONE_RE = re.compile(r"^(no|none)\b", re.I)
GROUP_RE = re.compile(rf"^(?:top |largest )?({_N})\b(.*?)\b({_WHO})s?$", re.I)
MAJOR_RE = re.compile(rf"^(?:major|largest|significant|principal)\s+({_WHO})s$", re.I)
_LETTER = r"(?:\(?[a-z]\)?|\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)"
ANON_RE = re.compile(
    r"^(?:(?:an?|one|single|first|second|third|fourth|fifth|largest|major|individual|non-affiliated|unaffiliated) )*"
    r"(customer|client|company|entity|channel partner|partner|distributor|reseller|wholesaler|tenant|bottler|licensee|"
    rf"payment processor)(?:/licensee)?,?(?: number)?(?: {_LETTER})?(?: and its subsidiaries)?$", re.I)
KIND_RE = re.compile(r"\b(customers|clients|distributors|resellers|wholesalers|transactions|channel|purchasing organizations|"
                     r"(channel|distribution|business) partners|semiconductor products|direct channel)$|"
                     r"^(partners|(retail|wholesale|residential|commercial|industrial) customer)$", re.I)
GOV_RE = re.compile(r"\bgovernment\b|\bdepartment of (defense|war)\b", re.I)
US_RE = re.compile(r"\b(u\.\s?s\.|us|united states) (federal )?government\b", re.I)
SUM_RE = re.compile(r"\band\b|&|,|\btotal\b", re.I)
SUFFIX_RE = re.compile(r"[,\s]+(inc(orporat(ed|ion))?|corp(oration)?|co|company|ltd|limited|llc|l\.?p|plc|ag|se|sa|sas|nv|gmbh|"
                       r"group limited|company limited|member|and (its )?affiliates)\.?$", re.I)
ORD = ["Largest", "2nd largest", "3rd largest", "4th largest", "5th largest", "6th largest"]
MAX_PARTS = 6


def _name(label):
    """'Affiliates of McKesson Corporation' -> 'McKesson'."""
    s = re.sub(r"^affiliates of ", "", label, flags=re.I)
    if US_RE.search(s):
        return "US government"
    s = re.sub(r"^the | customers?$", "", s, flags=re.I)
    while True:
        t = SUFFIX_RE.sub("", s).strip(" ,")
        if t == s or len(t) < 2 or t.lower() == "pipeline":
            break
        s = t
    s = re.sub(r"^wal[- ]?mart\b( stores)?", "Walmart", s, flags=re.I)
    return re.sub(r"^mc kesson\b", "McKesson", s, flags=re.I)


def _kind_name(label):
    s = label if re.search(r"\b[A-Z]{2,}|\.", label) else label[:1].upper() + label[1:].lower()
    return re.sub(r"customer$", "customers", s)


def _read(raw):
    """Sort the labels into single customers, groups of them, and kinds of customer. none: a share no customer reaches."""
    one, group, kind, none = [], [], [], None
    for c in raw or []:
        p, s = c.get("pct"), re.sub(r"\s*\([^)]*[“”\"][^)]*\)", "", str(c.get("label") or "")).strip()
        s = re.sub(r"\s+member$", "", re.sub(r"\s+", " ", s), flags=re.I)
        if not p or p <= 0 or not s:
            continue
        p = min(1.0, float(p))
        if NONE_RE.match(s):
            none = p if none is None else min(none, p)
            continue
        m = GROUP_RE.match(s)
        if m:
            n = NUM.get(m.group(1).lower()) or int(m.group(1))
            if n > 1:
                top = n >= 10 or re.search(r"\b(top|largest|major)\b", s, re.I)
                # a customer is only disclosed from 10%: "Three customers 10%" is a share of something else, or each
                if top or p / n >= .095:
                    who = m.group(3).lower()
                    group.append({"n": n, "pct": p, "top": bool(top),
                                  "who": "customer" if who.startswith("compan") else "wholesaler" if who.startswith("wholesale") else who})
                continue
        if re.match(rf"^top {_N}\b", s, re.I):      # "Top 5 Online Games": not customers
            continue
        m = MAJOR_RE.match(s)
        if m:
            group.append({"n": None, "pct": p, "top": True, "who": m.group(1).lower()})
            continue
        m = ANON_RE.match(s)
        if m:
            who = m.group(1).lower()
            one.append({"label": s, "name": None, "who": "customer" if who in ("company", "entity", "client") else who, "pct": p})
        elif KIND_RE.search(s):
            kind.append({"label": s, "name": _kind_name(s), "who": "customer", "pct": p})
        else:
            one.append({"label": s, "name": _name(s), "who": "customer", "pct": p})
    return one, group, kind, none


def _is_sum(x, others):
    """True when x is only others added together ("Medicaid and Medicare" beside "Medicaid" and "Medicare")."""
    small = [o["pct"] for o in others if o is not x and o["pct"] < x["pct"]]
    return any(abs(sum(c) - x["pct"]) <= .011 for k in (2, 3) for c in combinations(small, k))


def _lists(x, others):
    """True when a label reads as several of the others at once: "Walmart and Kroger", "Customers A, B & C", "Total ..."."""
    if not SUM_RE.search(x["label"]):
        return False
    first = [o["name"].split()[0].lower() for o in others if o is not x and o["name"]]
    return bool(re.search(r"\btotal\b|\bcustomers?\b", x["label"], re.I)) or any(len(w) > 2 and w in x["label"].lower() for w in first)


def _parents(one, kind):
    """A label that names two or more of the others holds them: keep it, not them."""
    for x in one + kind:
        inside = [o for o in one if o is not x and o["name"] and len(o["name"]) > 3 and o["name"].lower() in x["label"].lower()]
        if len(inside) >= 2 and x["pct"] > sum(o["pct"] for o in inside) + .011:
            name = re.sub(r" customers$", "", x["label"], flags=re.I)
            return [o for o in one if o not in inside and o is not x] + [{**x, "name": name}], [k for k in kind if k is not x]
    return one, kind


def split(raw):
    """{"parts": [{"name", "pct", "n"}], "none": share} with whole percents that never overlap, or None when the labels
    can't be read as shares of sales. n: how many customers a part stands for (None: a kind of customer)."""
    one, group, kind, none = _read(raw)
    if not (one or group or kind):
        return {"parts": [], "none": none or .1} if none or not raw else None
    one = [x for x in one if not (_lists(x, one) and _is_sum(x, one))]
    one, kind = _parents(one, kind)
    kind = [x for x in kind if not _is_sum(x, kind)]
    one.sort(key=lambda x: -x["pct"])
    if sum(x["pct"] for x in one) > 1.02:
        named = [x for x in one if x["name"]]
        if named and sum(x["pct"] for x in named) <= 1.02:
            one = named
        elif named and GOV_RE.search(one[0]["label"]):
            one = one[:1]                           # an agency is part of the government above it
        else:
            return None                             # shares of different things: nothing true to add up
    parts = []
    at = lambda: sum(p["pct"] for p in parts)

    def add(name, whole, n):
        whole = min(whole, 100 - at())
        if whole > 0:
            parts.append({"name": name, "pct": whole, "n": n})

    pc = lambda x: int(x["pct"] * 100 + .5)
    if one or group:
        rank = {}
        for x in one[:MAX_PARTS - 1]:
            i = rank[x["who"]] = rank.get(x["who"], -1) + 1       # "2nd largest" among customers, among distributors...
            add(x["name"] or f"{ORD[i]} {x['who']}", pc(x), 1)
        for g in sorted(group, key=lambda g: g["pct"]):
            held = sum(x["pct"] for x in one[:g["n"] or len(one)])
            if pc(g) <= at() + 1 and parts or g["pct"] + .011 < held or len(parts) >= MAX_PARTS:
                continue
            n = g["n"]
            size = WORD.get(n) or (str(n) if n else "")
            whole = f"{size.capitalize()} {'largest ' if g['top'] else ''}{g['who']}s" if n else f"Major {g['who']}s"
            add(whole if not parts else f"Rest of the top {size}" if n else f"Other major {g['who']}s", pc(g) - at(),
                n if not parts else (n or 0) - len(one) or None)
    else:
        if sum(x["pct"] for x in kind) > 1.02:
            return None
        for x in sorted(kind, key=lambda x: -x["pct"])[:MAX_PARTS]:
            add(x["name"], pc(x), None)
    return {"parts": parts, "none": None} if parts else None


def floor(raw):
    """The least the largest single customer can be: its share, or the average inside a group of large ones. None below 10%."""
    s = split(raw)
    top = s["parts"][0] if s and s["parts"] else None
    share = top["pct"] / 100 / top["n"] if top and top["n"] else 0
    return share if share >= .095 else None


def largest(raw):
    """(share, name) of the largest single customer, name None when the filing hides it; None when no single one is known."""
    s = split(raw)
    if not s or not s["parts"] or s["parts"][0]["n"] != 1:
        return None
    top = s["parts"][0]
    return top["pct"] / 100, None if top["name"].startswith("Largest ") else top["name"]
