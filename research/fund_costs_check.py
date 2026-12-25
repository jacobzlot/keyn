"""Temporary: jobs/fund_costs.py on the real SEC files, for a few funds and stocks. No database."""
import json
import os
import re
import resource
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import forecast  # noqa: E402
import ownership  # noqa: E402
from jobs import fund_costs as F, longhistory  # noqa: E402
from app import yahoo_get  # noqa: E402
from jobs.common import sec_get  # noqa: E402

NOW = {"037833100": "AAPL", "67066G104": "NVDA", "02079K305": "GOOGL", "46625H100": "JPM", "191216100": "KO", "30303M102": "META", "80004C200": "SNDK", "369604301": "GE", "674599105": "OXY"}
FUNDS = {1067983: "Berkshire", 2012383: "BlackRock", 1364742: "BlackRock before", 102909: "Vanguard before", 93751: "State Street", 315066: "Fidelity", 1423053: "Citadel", 1037389: "Renaissance", 1374170: "Norges Bank"}
syms = sorted(NOW.values())
prices = F.Prices.__new__(F.Prices)
prices.avg, prices.end, prices.splits = {}, {}, {}
for s in syms:
    r = longhistory.fetch(s, yahoo_get)[1]
    prices.add(s, zip(r["days"], r["closes"]))
    prices.splits[s] = forecast.all_splits(json.loads(r["splits"]), None)
    print(s, r["days"][0], prices.splits[s], flush=True)
sets = sorted((d, l) for l in F._links(F.SETS, r"form13f\.zip") if (d := F.set_start(l)))
print(len(sets), "files", [l.rsplit("/", 1)[-1] for _, l in sets][:2], [l.rsplit("/", 1)[-1] for _, l in sets][-8:])
fails = [(m[1] + m[2], l) for l in F._links(F.FAILS, r"cnsfails\d{6}b\.zip") if (m := re.search(r"cnsfails(\d{4})(\d{2})b", l, re.I)) and int(m[2]) % 3 == 0 and int(m[1]) >= 2013]
print(len(fails), "lists of failed trades")
lists = [F.fails_symbols(sec_get(F._url(l), timeout=120).content) for _, l in sorted(fails)]
old = F.earlier(NOW, lists)
print("earlier CUSIPs", old)
class Everyone(dict):
    def __contains__(self, k): return True
    def __missing__(self, k): return set(syms)


history, order, names = {}, [], {}
book, cusips, prev = F.Book({c: syms for c in FUNDS}, {2012383: 1364742}), {**old, **NOW}, None
for _, link in sets:
    t = time.time()
    data = sec_get(F._url(link), timeout=300).content
    t1 = time.time()
    period, reports, by, worth = F.read_set(data, Everyone(), cusips)
    if prev and period <= prev:
        print(link, "again", period)
        continue
    fits = {c for c in old if (p := prices.raw(prices.end, old[c], period)) and c in worth and 0.7 < worth[c] / p < 1.4}
    held = {}
    for cik, l in by.items():
        for c, n in l.items():
            if c in NOW or c in fits:
                mine = held.setdefault(cik, {})
                mine[cusips[c]] = mine.get(cusips[c], 0) + n
    price, split = prices.step(prev, period)
    order.append(period)
    for cik, l in held.items():
        for sym, n in l.items():
            history.setdefault((cik, sym), {})[period] = n * ownership.factor(prices.splits[sym], period)
    if period.year == 2026:
        z = F.zipfile.ZipFile(F.io.BytesIO(data))
        col, rows = F._table(z, "SUBMISSION.TSV")
        who = {F._get(r, col["ACCESSION_NUMBER"]): F._get(r, col["CIK"]) for r in rows}
        col, rows = F._table(z, "COVERPAGE.TSV")
        for r in rows:
            name = F._get(r, col["FILINGMANAGER_NAME"]).upper()
            if name.startswith(("VANGUARD", "BLACKROCK, INC")):
                names[name, who.get(F._get(r, col["ACCESSION_NUMBER"]))] = reports.get(int(who.get(F._get(r, col["ACCESSION_NUMBER"])) or 0))
    allr, reports = reports, {k: v for k, v in reports.items() if k in book.at}
    seen_reports = globals().setdefault("seen_reports", {})
    seen_reports[period] = allr
    book.step(period, reports, held, price, split)
    a, p = worth.get("037833100"), prices.raw(prices.end, "AAPL", period)
    print(period, f"{len(data) >> 20} MB {t1 - t:.0f}+{time.time() - t1:.0f}s", reports, "AAPL", a and round(a, 2), p and round(p, 2), "Berkshire", held.get(1067983, {}).get("AAPL"), fits, split or "",
          resource.getrusage(resource.RUSAGE_SELF).ru_maxrss >> 10, "MB")
    prev = period
for s, cik, q, n, paid, since, early in sorted(book.rows(prev)):
    k = ownership.factor(prices.splits[s], q)
    print(f"{s:6}{FUNDS[cik]:18}{n * k:>16,.0f}  {'-' if paid is None else f'{paid / n / k:9.2f}'}  now {max(prices.end[s].items())[1]:8.2f}  since {since} {'early' if early else ''}")

print("names", names)
print("State Street GOOGL", [(str(p), round(n)) for p, n in sorted(history[93751, "GOOGL"].items())][:14])
gone = back = same = 0
big = []
for (cik, sym), h in history.items():
    for i in range(1, len(order) - 1):
        a, b, c = order[i - 1:i + 2]
        n, m = seen_reports[b].get(cik, 0), seen_reports[a].get(cik, 0)
        if a in h and b not in h and n >= 0.5 * m > 0:
            gone += 1
            if c in h:
                back += 1
                if 0.8 < h[c] / h[a] < 1.25:
                    same += 1
                    big.append((round(h[a] * max(prices.end[sym].items())[1] / 1e6), cik, sym, str(b)))
print("left out of a report", gone, "back a quarter later", back, "at the same size", same)
print(sorted(big, reverse=True)[:40])
