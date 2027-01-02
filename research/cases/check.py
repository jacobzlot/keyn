"""Drops any point that the company's own papers don't bear out. No AI.

A point stays only if the passages it rests on stand in the company's papers, at least one in the paper it names, and each figure it gives appears
in those passages (the same amount in another unit counts: 20.3 billion for 20,300 million). A passage that
isn't in the paper counts for nothing; a year only has to be named somewhere in the paper, and a day of
the month isn't checked."""
import re

QUOTES = str.maketrans({"\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u2011": "-", "\u00a0": " "})
NUMBER = re.compile(r"(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(%|percent\b|thousand\b|million\b|billion\b|trillion\b|[mbkx]\b)?(?![a-z\d])", re.I)   # not the 14 of "14A"
SCALE = {"thousand": 1e3, "k": 1e3, "million": 1e6, "m": 1e6, "billion": 1e9, "b": 1e9, "trillion": 1e12}
WORDS = {w: n for n, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve".split())}
YEAR = re.compile(r"(?<![\w$\u20ac\u00a3.,])(?:19|20)\d\d\b(?![,.]?\d|\s*(?:%|percent|thousand|million|billion))")
DAY = re.compile(r"\b(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}\b(?!\s*(?:%|percent|million|billion))", re.I)
LEAD, TEXT = 60, 260   # the most a title and its explanation may run to


def plain(s):
    return re.sub(r"\s+", " ", s.translate(QUOTES)).strip().lower()


def numbers(s):
    """[(value, is a share of something, decimals, unit)] for each figure in a text."""
    out = []
    for raw, unit in NUMBER.findall(s.translate(QUOTES)):
        unit = (unit or "").lower()
        out.append((float(raw.replace(",", "")), unit in ("%", "percent"), len(raw.partition(".")[2]), SCALE.get(unit, 1)))
    return out


def borne_out(said, quotes):
    """Whether each figure said is in the quotes, give or take its own rounding. A table's figure may be in thousands, millions or billions."""
    have = numbers(quotes) + [(WORDS[w], False, 0, 1) for w in re.findall(r"[a-z]+", quotes.lower()) if w in WORDS]
    for v, share, places, unit in numbers(said):
        slack = 0.5 * 10 ** -places * unit + 1e-9
        tables = (1,) if unit == 1 else (1, 1e3, 1e6, 1e9)
        if not any(share == s and any(abs(x * u * k - v * unit) <= slack for k in (tables if u == 1 else (1,))) or
                   share and not s and abs(x * u - v) <= slack for x, s, _, u in have):
            return False
    return True


def why_not(point, docs):
    """What is wrong with a point, or None."""
    doc = next((d for d in docs if d["id"] == point["doc"]), None)
    if not doc:
        return "names a paper we didn't give"
    if not point["quotes"]:
        return "rests on nothing"
    text = "\n".join(plain(d["text"]) for d in docs)   # a comparison can take a second paper
    quotes = [q for q in point["quotes"] if len(plain(q)) > 3 and plain(q) in text]
    if sum(len(plain(q)) for q in quotes) < 20 or not any(plain(q) in plain(doc["text"]) for q in quotes):
        return "quote not in the paper"
    said = f"{point['lead']}. {point['text']}"
    if any(y not in text and y != doc["day"][:4] for y in YEAR.findall(said)):
        return "a year isn't in the paper"
    if not borne_out(DAY.sub("", YEAR.sub("", said)), " ".join(quotes)):
        return "a figure isn't in the quotes"
    if len(point["lead"]) > LEAD or len(point["text"]) > TEXT:
        return "too long"
    return None


def check(answer, docs):
    """(the sides with only the points that hold, [(side, title, what was wrong)])."""
    kept, out = {}, []
    for side in ("bulls", "bears"):
        kept[side] = []
        for p in answer.get(side) or []:
            bad = why_not(p, docs)
            if bad:
                out.append((side, p["lead"], bad))
            elif len(kept[side]) < 4:
                d = next(d for d in docs if d["id"] == p["doc"])
                kept[side].append({"lead": p["lead"], "text": p["text"], "day": d["day"], "url": d["url"], "src": d["what"], "quotes": p["quotes"]})
    return kept, out
