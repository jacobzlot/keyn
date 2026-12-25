"""Temporary: reads every company's own balance sheet with jobs/balance_sheet.py. Writes nothing but a file of lines."""
import gzip
import json
import sys
from concurrent.futures import ThreadPoolExecutor

from jobs import balance_sheet as B
from jobs.common import log, sec_get

part, parts = int(sys.argv[1]), int(sys.argv[2])
L = json.load(open("data/score.json"))["stocks"]
T = sec_get("https://www.sec.gov/files/company_tickers.json").json()
ciks = {}
for r in T.values():     # SEC lists the largest first
    if r["ticker"] in L:
        ciks.setdefault(r["cik_str"], r["ticker"])
todo = list(ciks)
size = 700
todo = todo[part * size:(part + 1) * size] if part < parts - 1 else todo[part * size:]


def one(cik):
    try:
        return cik, B.sheet(cik), None
    except Exception as e:
        return cik, None, f"{type(e).__name__}: {e}"


out, bad = {}, 0
with ThreadPoolExecutor(6) as ex:
    for i, (cik, s, err) in enumerate(ex.map(one, todo)):
        bad += err is not None
        if err and bad < 15:
            log(f"{ciks[cik]} {err}")
        out[cik] = {"t": ciks[cik], "err": err, **(s or {})}
        if i % 100 == 0:
            log(f"{i}/{len(todo)} {ciks[cik]} {len((s or {}).get('lines') or [])} lines, {bad} failed")
log(f"{len(out)} companies, {bad} failed, {sum(1 for v in out.values() if v.get('lines'))} with lines")
json.dump(out, gzip.open(f"sheets_{part}.json.gz", "wt"))
