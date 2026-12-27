"""Temporary check: prints every balance sheet line of a few reports. Writes nothing."""
from jobs import balance_sheet as B

for cik, day in ((int(c), d) for c, d in (x.split(":") for x in "1561032:2026-09-30 37996:2020-12-31 1653653:2026-09-30".split())):
    r = next(r for r in B.filings(cik, 60) if r[3] == day)
    s = B.sheet(cik, r)
    for d in (day, "2019-12-31"):
        o = B.owed(s["lines"], d)
        print("DATA ==", cik, r, d, o and o[:2], o and B.adds_up(s["lines"], d))
    for x in s["lines"]:
        print("DATA", x["concept"], "|", x["label"][:50], "|", x["values"].get(day), "|", len(x["split"].get(day) or ()), (x["split"].get(day) or ())[:2])
