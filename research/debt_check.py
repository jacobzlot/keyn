"""Temporary check: prints the balance sheet lines of a few companies' older reports. Writes nothing."""
import base64
import json
import lzma
import sys
from concurrent.futures import ThreadPoolExecutor

from jobs import balance_sheet as B

PAST = [18230, 4904, 886982, 831001, 19617, 70858, 895421, 72971, 6951, 37996, 1467858, 1385280, 1297996, 1664703, 26172, 815556, 715957, 1099219, 75362, 27904, 49938, 906107, 1651308, 1511737, 1109357, 2128626, 875045, 1512673, 1805284, 1176948, 820027, 1660134, 56873, 5272, 1628171, 1137774, 1819994, 788784, 1289490, 1834584, 1002910, 105634, 1415404, 720005, 936340, 73124, 11544, 1130310, 1031296, 922224, 1681459, 1082554, 1665918, 1178670, 1166003, 811156, 1318605, 1067983, 766704, 1283699, 753308, 6281, 315189, 316709, 1381197, 896159, 106040, 1045609, 8670, 76334, 895728, 2023554, 1868275, 107263, 1404912, 31462, 1937926, 796343, 16875, 21665, 87347]
part = int(sys.argv[1])


def lines(s):
    keep, on = [], False
    for x in s["lines"]:
        tag = x["concept"].split(":")[-1]
        on = on or tag == "Assets"
        if on and not tag.startswith(("CommonStock", "PreferredStock", "AdditionalPaid", "TreasuryStock", "RetainedEarn")):
            keep.append([x["concept"].replace("us-gaap:", ""), x["label"][:90], x["values"], {d: v[:40] for d, v in x["split"].items()}])
    return keep


def one(cik):
    out = []
    try:
        for r in B.past(B.filings(cik, 60)):
            try:
                s = B.sheet(cik, r)
                out.append([*r, lines(s) if s else None])
            except Exception as e:
                out.append([*r, f"{type(e).__name__}: {e}"])
    except Exception as e:
        return cik, f"{type(e).__name__}: {e}"
    return cik, out


with ThreadPoolExecutor(6) as ex:
    got = list(ex.map(one, PAST[part::3]))
b = base64.b64encode(lzma.compress(json.dumps(got).encode())).decode()
for i in range(0, len(b), 8000):
    print("DATA" + b[i:i + 8000])
