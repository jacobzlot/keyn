"""Temporary check: reads the older reports of a few companies and prints what each shows they owed. Writes nothing."""
import base64
import json
import lzma
from concurrent.futures import ThreadPoolExecutor

from jobs import balance_sheet as B

NEWEST = [1791706, 1736541, 1722608, 1654795, 1920294]
PAST = [18230, 4904, 886982, 831001, 19617, 70858, 895421, 72971, 6951, 37996, 1467858, 1385280, 1297996, 1664703, 26172, 815556, 715957, 1099219, 75362, 27904, 49938, 906107, 1651308, 1511737, 1109357, 2128626, 875045, 1512673, 1805284, 1176948, 820027, 1660134, 56873, 5272, 1628171, 1137774, 1819994, 788784, 1289490, 1834584, 1002910, 105634, 1415404, 720005, 936340, 73124, 11544, 1130310, 1031296, 922224, 1681459, 1082554, 1665918, 1178670, 1166003, 811156]


def one(job):
    cik, older = job
    try:
        out = []
        for r in B.past(B.filings(cik, 60)) if older else B.filings(cik):
            s = B.sheet(cik, r)
            days = sorted({d for x in (s or {"lines": []})["lines"] for d in x["values"]})
            debt = [[x["concept"], x["label"][:60]] for x in (s or {"lines": []})["lines"] if not x["values"] and not x["split"] and B._is_debt(x, False)][:8]
            out.append([*r, debt, [[d, *B.owed(s["lines"], d), B.adds_up(s["lines"], d)] for d in days if B.owed(s["lines"], d)]])
        return job, out
    except Exception as e:
        return job, f"{type(e).__name__}: {e}"


with ThreadPoolExecutor(6) as ex:
    got = [[*j, r] for j, r in ex.map(one, [(c, False) for c in NEWEST] + [(c, True) for c in PAST])]
b = base64.b64encode(lzma.compress(json.dumps(got).encode())).decode()
for i in range(0, len(b), 8000):
    print("DATA" + b[i:i + 8000])
