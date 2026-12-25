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
book, cusips, prev = F.Book({c: syms for c in FUNDS}, {2012383: 1364742}), {**old, **NOW}, None
for _, link in sets:
    t = time.time()
    data = sec_get(F._url(link), timeout=300).content
    t1 = time.time()
    period, reports, by, worth = F.read_set(data, book.at, cusips)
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
    book.step(period, reports, held, price, split)
    a, p = worth.get("037833100"), prices.raw(prices.end, "AAPL", period)
    print(period, f"{len(data) >> 20} MB {t1 - t:.0f}+{time.time() - t1:.0f}s", reports, "AAPL", a and round(a, 2), p and round(p, 2), "Berkshire", held.get(1067983, {}).get("AAPL"), fits, split or "",
          resource.getrusage(resource.RUSAGE_SELF).ru_maxrss >> 10, "MB")
    prev = period
for s, cik, q, n, paid, since, early in sorted(book.rows(prev)):
    k = ownership.factor(prices.splits[s], q)
    print(f"{s:6}{FUNDS[cik]:18}{n * k:>16,.0f}  {'-' if paid is None else f'{paid / n / k:9.2f}'}  now {max(prices.end[s].items())[1]:8.2f}  since {since} {'early' if early else ''}")
