"""
Annual history for every SEC filer, dead companies included, from the SEC's bulk XBRL file
(companyfacts.zip): the inputs and outcomes for backtesting the verdicts
(Financial Health, Risk, Capital Allocation and the rest).

Uses the same concept lists and period logic as the site (jobs/financials.py), US GAAP in
dollars only. One row per company and fiscal year, with `filed`: the first date any figure
for that year appeared in a filing, so tests only use what was public at the time.

  curl -A "KEYN Dashboard research@example.com" -o $BT/companyfacts.zip \
       https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip
  python -m research.verdicts.extract          # -> $BT/annual.parquet
"""
import json
import os
import zipfile
from concurrent.futures import ProcessPoolExecutor
from datetime import date

import pandas as pd

from jobs import financials as F

BT = os.environ.get("BT_DATA", "/var/tmp/keyn_bt")
FIELDS = list(F.FLOWS) + ["shares_diluted"]


def first_filed(gaap, concepts, end):
    """Earliest filing date of an annual figure ending on `end`."""
    best = None
    for c in concepts:
        for unit in ((gaap.get(c) or {}).get("units") or {}).values():
            for f in unit:
                if f.get("end") == end and "start" in f and f.get("form") in F.FORMS and f.get("filed"):
                    if 350 <= (date.fromisoformat(f["end"]) - date.fromisoformat(f["start"])).days <= 380:
                        best = min(best or f["filed"], f["filed"])
    return best


def rows(facts):
    gaap = (facts.get("facts") or {}).get("us-gaap") or {}
    if not gaap:
        return []
    flows = {f: F._split(F._durations(gaap, c, "USD"))[0] for f, c in F.FLOWS.items()}
    flows["shares_diluted"] = F._split(F._durations(gaap, F.SHARE_CONCEPTS["us-gaap"], "shares"))[0]
    per = {f: F._split(F._durations(gaap, c, "USD/shares"))[0] for f, c in F.PER_SHARE.items()}
    inst = {f: F._instants(gaap, c) for f, c in F.INSTANTS.items()}
    # a bank lives on deposits; others hold a few (O'Reilly, Telus)
    deposits, assets = F._instants(gaap, ["Deposits"]), inst["total_assets"]
    big = [v >= 0.05 * a for e, v in sorted(deposits.items()) if (a := F._near(assets, e))]
    bank = (big[-1] if big else "Deposits" in gaap) or "InterestAndDividendIncomeOperating" in gaap
    debt = F._debt(gaap, bank)
    ends = sorted({e for k in ("revenue", "net_income") for e in flows[k]})
    out = []
    for end in ends:
        r = {"period_end": end, "fy": end.year, "bank": bank}
        for k, m in {**flows, **per}.items():
            if end in m:
                r[k] = m[end][0]
        for k, m in inst.items():
            r[k] = F._near(m, end)
        r["total_debt"], r["long_debt"] = debt(end)
        F._derive(r, bank)
        r.pop("ebitda", None) if bank else None
        r["filed"] = first_filed(gaap, F.FLOWS["net_income"] + F.FLOWS["revenue"], end.isoformat())
        out.append(r)
    return out


def one(name):
    with zipfile.ZipFile(os.path.join(BT, "companyfacts.zip")) as z:
        try:
            facts = json.loads(z.read(name))
        except Exception:
            return []
    cik = int(name.split("CIK")[-1].split(".")[0])   # the file name always has it; the JSON sometimes not
    try:
        rs = rows(facts)
    except Exception:
        return []
    for r in rs:
        r["cik"] = cik
    return rs


def main():
    with zipfile.ZipFile(os.path.join(BT, "companyfacts.zip")) as z:
        names = [n for n in z.namelist() if n.endswith(".json")]
    out = []
    with ProcessPoolExecutor(max_workers=os.cpu_count()) as ex:
        for i, rs in enumerate(ex.map(one, names, chunksize=64)):
            out.extend(rs)
            if i % 2000 == 0:
                print(i, len(names), len(out), flush=True)
    df = pd.DataFrame(out)
    df["cik"] = df["cik"].astype(int)
    df["bank"] = df["bank"].astype(bool)
    df["period_end"] = pd.to_datetime(df["period_end"])
    df["filed"] = pd.to_datetime(df["filed"])
    df.to_parquet(os.path.join(BT, "annual.parquet"))
    print(df.shape, df.cik.nunique())


if __name__ == "__main__":
    main()
