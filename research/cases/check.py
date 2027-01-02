"""Drops any point that the company's own papers don't bear out. No AI.

A point stays only if each sentence it rests on stands in the paper it names, and each figure it gives
appears in those sentences (the same amount in another unit counts: 20.3 billion for 20,300 million)."""
import re

QUOTES = str.maketrans({"\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u2011": "-", "\u00a0": " "})
NUMBER = re.compile(r"(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(%|percent\b|thousand\b|million\b|billion\b|trillion\b|[mbk]\b)?", re.I)
SCALE = {"thousand": 1e3, "k": 1e3, "million": 1e6, "m": 1e6, "billion": 1e9, "b": 1e9, "trillion": 1e12}
WORDS = {w: n for n, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve".split())}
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
    """Whether each figure said is in the quotes, give or take its own rounding. A table's figure may be in thousands or millions."""
    have = numbers(quotes) + [(WORDS[w], False, 0, 1) for w in re.findall(r"[a-z]+", quotes.lower()) if w in WORDS]
    for v, share, places, unit in numbers(said):
        slack = 0.5 * 10 ** -places * unit + 1e-9
        tables = (1,) if unit == 1 else (1, 1e3, 1e6)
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
    text = plain(doc["text"])
    for q in point["quotes"]:
        if len(plain(q)) < 20 or plain(q) not in text:
            return "quote not in the paper"
    if not borne_out(f"{point['lead']}. {point['text']}", " ".join(point["quotes"])):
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
