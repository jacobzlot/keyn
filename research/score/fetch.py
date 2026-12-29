"""
Download the raw history the score backtest needs. Resumable: each symbol/CIK
is one file under DATA (default /var/tmp/keyn_research), skipped if present.

  python -m research.score.fetch tickers     # SEC ticker list (NYSE/Nasdaq)
  python -m research.score.fetch prices      # Yahoo daily prices + splits, 2009 →
  python -m research.score.fetch facts       # SEC XBRL company facts (only the concepts we use)
  python -m research.score.fetch sic         # SEC SIC code per company
  python -m research.score.fetch analysts    # Yahoo upgrade/downgrade + price target history
  python -m research.score.fetch insiders    # SEC Form 3/4/5 quarterly data sets → open-market buys/sells
  python -m research.score.fetch all
"""
import csv
import gzip
import io
import json
import os
import re
import sys
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from zoneinfo import ZoneInfo

import requests

from jobs.common import log, sec_get
from jobs.renumbered import add_facts

DATA = os.environ.get("SCORE_DATA", "/var/tmp/keyn_research")
START = 1230768000  # 2009-01-01

CONCEPTS = {
    "us-gaap": [
        "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet", "SalesRevenueServicesNet",
        "NetIncomeLoss", "OperatingIncomeLoss", "GrossProfit", "CostOfRevenue", "CostOfGoodsAndServicesSold",
        "Assets", "StockholdersEquity", "NetCashProvidedByUsedInOperatingActivities",
        "LongTermDebt", "LongTermDebtNoncurrent", "CommonStockSharesOutstanding",
        "WeightedAverageNumberOfDilutedSharesOutstanding", "ResearchAndDevelopmentExpense",
        "RevenuesNetOfInterestExpense", "RegulatedAndUnregulatedOperatingRevenue",
    ],
    "dei": ["EntityCommonStockSharesOutstanding"],
}
# foreign (20-F) filers report under IFRS: stored under the matching US-GAAP key
IFRS = {
    "Revenue": "Revenues", "ProfitLossAttributableToOwnersOfParent": "NetIncomeLoss", "ProfitLoss": "NetIncomeLoss",
    "ProfitLossFromOperatingActivities": "OperatingIncomeLoss", "GrossProfit": "GrossProfit", "Assets": "Assets",
    "EquityAttributableToOwnersOfParent": "StockholdersEquity", "Equity": "StockholdersEquity",
    "CashFlowsFromUsedInOperatingActivities": "NetCashProvidedByUsedInOperatingActivities",
    "ResearchAndDevelopmentExpense": "ResearchAndDevelopmentExpense",
    "AdjustedWeightedAverageShares": "WeightedAverageNumberOfDilutedSharesOutstanding",
    "WeightedAverageShares": "WeightedAverageNumberOfDilutedSharesOutstanding", "RevenueFromContractsWithCustomers": "Revenues",
}
# second choices: only for the periods the first lacks (Exelon's profit, Suncor's under IFRS)
ALSO = {
    "NetIncomeLossAvailableToCommonStockholdersBasic": "NetIncomeLoss", "ProfitLoss": "NetIncomeLoss",
    "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest": "StockholdersEquity",
    "PartnersCapital": "StockholdersEquity", "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest": "StockholdersEquity",
    "MembersEquity": "StockholdersEquity",
}
# companies under a new parent, which files under its own number from then on: the number their history is under
BEFORE = {
    2115436: 34088,      # Exxon Mobil, 2026
    2134688: 96021,      # Sysco, 2026
    2161815: 1001085,    # Brookfield Corporation, 2026
    2155396: 1406234,    # Brookfield Infrastructure Partners, 2026
}
ANNUAL_FORMS = ("10-K", "10-KT", "20-F", "40-F", "10-K/A", "20-F/A", "40-F/A")
# currencies foreign companies report in, for the exchange rates (fx)
CURRENCIES = ("EUR GBP JPY CNY HKD CAD AUD NZD CHF SEK NOK DKK KRW INR BRL MXN TWD ILS ZAR ARS CLP COP PEN TRY SGD RUB PHP IDR "
              "THB MYR PLN HUF CZK AED SAR KZT VND").split()


def path(*p):
    full = os.path.join(DATA, *p)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    return full


def save(p, obj):
    tmp = p + ".tmp"
    with gzip.open(tmp, "wt") as f:
        json.dump(obj, f)
    os.replace(tmp, p)


def load(p):
    with gzip.open(p, "rt") as f:
        return json.load(f)


def tickers():
    """Common stocks on NYSE/Nasdaq (plus NYSE American) with their CIK."""
    d = sec_get("https://www.sec.gov/files/company_tickers_exchange.json").json()
    rows = [dict(zip(d["fields"], r)) for r in d["data"]]
    rows = [r for r in rows if r["exchange"] in ("Nasdaq", "NYSE") and r["ticker"]
            and len(r["ticker"]) <= 6
            and ("-" not in r["ticker"] or r["ticker"].split("-")[1] in ("A", "B", "C"))]  # keep class shares (BRK-B)
    save(path("tickers.json.gz"), rows)
    log(f"tickers: {len(rows)}")
    return rows


def _tick():
    return load(path("tickers.json.gz"))


def _pool(fn, items, workers, label):
    done = [0]
    lock = threading.Lock()
    errors = []

    def run(x):
        try:
            fn(x)
        except Exception as e:  # keep going; report at the end
            errors.append((x, str(e)[:120]))
        with lock:
            done[0] += 1
            if done[0] % 250 == 0:
                log(f"{label}: {done[0]}/{len(items)} ({len(errors)} errors)")

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(run, items))
    log(f"{label}: done {len(items)}, {len(errors)} errors {errors[:5]}")


# ── Yahoo ──────────────────────────────────────────────────────────────────
_ys = requests.Session()
_ys.headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
_crumb = [None]
_crumb_lock = threading.Lock()


def _get_crumb(force=False):
    with _crumb_lock:
        if _crumb[0] and not force:
            return _crumb[0]
        _ys.cookies.clear()
        _ys.get("https://fc.yahoo.com", timeout=10)
        c = _ys.get("https://query2.finance.yahoo.com/v1/test/getcrumb", timeout=10).text.strip()
        _crumb[0] = c if c and "<" not in c and " " not in c else None
        return _crumb[0]


def yahoo(url, params, crumb=False, tries=6):
    for i in range(tries):
        p = dict(params)
        if crumb:
            p["crumb"] = _get_crumb(force=i > 0)
        try:
            r = _ys.get(url, params=p, timeout=20)
        except requests.RequestException:
            time.sleep(2 ** i)
            continue
        if r.status_code == 404:
            return None
        if r.status_code in (401, 429) or r.status_code >= 500:
            time.sleep(min(60, 2 ** i * 2))
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError(f"yahoo gave up: {url}")


NY = ZoneInfo("America/New_York")


def bar_day(t):
    return datetime.fromtimestamp(t, NY).date()


def finished(t, now=None):
    """True once the trading day of a bar is over (from 5 pm in New York, when its closing price has settled). GitHub can start
    the nightly run hours late, with the market open: the day so far is not a day's price or volume."""
    now = now or datetime.now(NY)
    return bar_day(t) < now.date() or (bar_day(t) == now.date() and now.hour >= 17)


def prices():
    def one(t):
        p = path("prices", t["ticker"] + ".json.gz")
        if os.path.exists(p):
            return
        d = yahoo(f"https://query1.finance.yahoo.com/v8/finance/chart/{t['ticker']}",
                  {"period1": START, "period2": int(time.time()), "interval": "1d", "events": "split,div"})
        res = ((d or {}).get("chart") or {}).get("result") or [None]
        res = res[0]
        if not res or not res.get("timestamp"):
            save(p, {"t": [], "missing": True})
            return
        q = res["indicators"]["quote"][0]
        adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose") or q["close"]
        n = sum(finished(x) for x in res["timestamp"])   # bars come oldest first
        if not n:
            return  # its first day of trading: not saved, so the next run looks again
        splits = [[int(v["date"]), v["numerator"] / v["denominator"]]
                  for v in ((res.get("events") or {}).get("splits") or {}).values() if v.get("denominator")]
        save(p, {"t": res["timestamp"][:n], "c": q["close"][:n], "a": adj[:n], "v": q["volume"][:n],
                 "splits": sorted(splits), "type": res["meta"].get("instrumentType")})
    items = _tick() + [{"ticker": "SPY"}]
    _pool(one, items, 6, "prices")


SITE = os.environ.get("KEYN_SITE", "https://keyninvest.com")


def shares():
    """Today's shares of every stock: market value ÷ price as the site's own quotes have them, so every share class counts, in
    the units of the listing (a depositary share may stand for several ordinary ones). shares.json.gz: {ticker: [shares, day]}."""
    p, today = path("shares.json.gz"), str(date.today())
    out, names = (load(p) if os.path.exists(p) else {}), {t["ticker"] for t in _tick()}
    r = requests.get(f"{SITE}/api/screener/data", params={"cols": "price,market_cap"}, timeout=60)
    r.raise_for_status()
    c = r.json()["cols"]
    new = {t: [cap / px, today] for t, px, cap in zip(c["symbol"], c["price"], c["market_cap"]) if t in names and px and cap}
    if len(new) < len(names) / 2:
        raise RuntimeError(f"only {len(new)} of {len(names)} stocks have a market value")
    save(p, {**out, **new})
    log(f"shares: {len(new)} of {len(names)}")


def fx():
    """Weekly exchange rates since 2009: fx.json.gz, {currency: [[days since 1970, units per dollar]]}."""
    p = path("fx.json.gz")
    out = load(p) if os.path.exists(p) else {}
    for c in CURRENCIES:
        d = yahoo(f"https://query1.finance.yahoo.com/v8/finance/chart/{c}=X",
                  {"period1": START, "period2": int(time.time()), "interval": "1wk"})
        r = (((d or {}).get("chart") or {}).get("result") or [None])[0]
        if r and r.get("timestamp"):
            rows = [[int(t // 86400), x] for t, x in zip(r["timestamp"], r["indicators"]["quote"][0]["close"]) if x and x > 0]
            if rows:
                out[c] = rows
    save(p, out)
    log(f"exchange rates: {len(out)} of {len(CURRENCIES)}")


def analysts():
    def one(t):
        p = path("analysts", t["ticker"] + ".json.gz")
        if os.path.exists(p):
            return
        d = yahoo(f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{t['ticker']}",
                  {"modules": "upgradeDowngradeHistory"}, crumb=True)
        res = (((d or {}).get("quoteSummary") or {}).get("result") or [{}])[0] or {}
        save(p, ((res.get("upgradeDowngradeHistory") or {}).get("history")) or [])
    _pool(one, _tick(), 4, "analysts")


def estimates():
    """Today's analyst EPS estimates with their 7/30/90-day-ago values (Yahoo earningsTrend).
    Yahoo keeps no older history, so this is a snapshot: estimates/<YYYY-MM-DD>.json.gz."""
    from datetime import date
    from jobs.analysts import parse
    dest = path("estimates", f"{date.today()}.json.gz")
    out, lock = (load(dest) if os.path.exists(dest) else {}), threading.Lock()   # re-run: only the missing

    def one(t):
        d = yahoo(f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{t['ticker']}",
                  {"modules": "earningsTrend"}, crumb=True)
        res = (((d or {}).get("quoteSummary") or {}).get("result") or [None])[0]
        if res:
            _, ests, _ = parse(res)
            if ests:
                with lock:
                    out[t["ticker"]] = {e["period"]: {k: v for k, v in e.items() if k != "period"} for e in ests}
    import pandas as pd
    pn = pd.read_parquet(path("panel.parquet"), columns=["date", "ticker", "an_cov"])
    pn = pn[pn["date"] >= pn["date"].max() - pd.Timedelta(days=10)]
    cov = set(pn.loc[pn["an_cov"] > 0, "ticker"])           # stocks with analyst coverage
    items = [t for t in _tick() if t["ticker"] in cov and t["ticker"] not in out]
    if len(sys.argv) > 2:
        items = items[:int(sys.argv[2])]
    _pool(one, items, 8, "estimates")
    save(dest, out)


# ── SEC ────────────────────────────────────────────────────────────────────
def main_currency(d):
    """The currency a company reports in. Some add a few figures in dollars for convenience (Alibaba), and some changed
    currency: of those its newest figures come in, the one with the most of them."""
    n, last = {}, {}
    for ns, names in (("us-gaap", CONCEPTS["us-gaap"]), ("ifrs-full", IFRS)):
        for c in names:
            for unit, rows in ((((d.get("facts") or {}).get(ns) or {}).get(c) or {}).get("units") or {}).items():
                if re.fullmatch("[A-Z]{3}", unit) and rows:
                    n[unit] = n.get(unit, 0) + len(rows)
                    last[unit] = max(last.get(unit, ""), max(r["end"] for r in rows))
    if not n:
        return "USD"
    new = date.fromisoformat(max(last.values()))
    return max((u for u in n if (new - date.fromisoformat(last[u])).days <= 100), key=n.get)


def parse_filing(xml, filed, form):
    """A filing's own XBRL figures (whole company only) in the shape of SEC's companyfacts."""
    root = ET.fromstring(xml)
    X = "{http://www.xbrl.org/2003/instance}"
    when, unit, out = {}, {}, {}
    for c in root.iter(X + "context"):
        if c.find(f".//{X}segment") is None and c.find(f".//{X}scenario") is None:
            p = c.find(X + "period")
            when[c.get("id")] = tuple((p.findtext(X + k) or "").strip()[:10] or None for k in ("startDate", "endDate", "instant"))
    for u in root.iter(X + "unit"):
        m = u.findtext(X + "measure")
        if m:
            unit[u.get("id")] = m.strip().split(":")[-1]
    for e in root:
        ns = next((n for n in ("us-gaap", "ifrs-full", "dei") if f"/{n}" in str(e.tag).split("}")[0]), None)
        w, u = when.get(e.get("contextRef")), unit.get(e.get("unitRef"))
        if not ns or not w or not u:
            continue
        try:
            val = float(e.text)
        except (TypeError, ValueError):
            continue
        r = {"end": w[1] or w[2], "val": val, "filed": filed, "form": form, "fy": None, "fp": "FY"}
        if w[0]:
            r["start"] = w[0]
        out.setdefault(ns, {}).setdefault(e.tag.split("}")[1], {"units": {}})["units"].setdefault(u, []).append(r)
    return out


def known_until(d):
    """The end of the newest twelve months with a profit and of the newest balance sheet with equity: ("", "") for none."""
    from research.score.build import annuals, instants, quarters, ttm_series
    F, _ = pick(d)
    ni = F.get("NetIncomeLoss", [])
    return (str(max((e for e, _, _ in ttm_series(quarters(ni), annuals(ni))), default="")),
            str(max((e for e, _, _ in instants(F.get("StockholdersEquity", []))), default="")))


def current(end):
    return end >= str(date.fromordinal(date.today().toordinal() - 400))


def newer_filings(cik, d):
    """SEC's companyfacts leaves out some annual reports, for a year or more (Toyota's, TSMC's) or for good (Tanger's): without
    twelve recent months of profit in it, the figures come from the reports themselves."""
    last = known_until(d)[0]
    if current(last):
        return d
    r = sec_get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json").json()["filings"]["recent"]
    new = [i for i in range(len(r["form"])) if r["form"][i] in ANNUAL_FORMS and r["isXBRL"][i] and r["reportDate"][i] > last]
    for i in new[:3]:
        folder = f"https://www.sec.gov/Archives/edgar/data/{cik}/{r['accessionNumber'][i].replace('-', '')}"
        names = [x["name"] for x in sec_get(folder + "/index.json").json()["directory"]["item"]]
        inst = [n for n in names if n.endswith("_htm.xml")] or \
               [n for n in names if re.fullmatch(r"[\w.-]+-\d{8}\.xml", n)]
        for n in inst[:1]:
            add_facts(d, parse_filing(sec_get(f"{folder}/{n}", timeout=120).content, r["filingDate"][i], r["form"][i]))
    return d


def company(cik):
    """SEC's figures of a company, whole: with its years under an earlier number and the reports companyfacts lacks."""
    def get(c):
        try:
            return sec_get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{c:010d}.json").json()
        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code == 404:
                return {}
            raise
    d = get(cik)
    if cik in BEFORE:
        add_facts(d, get(BEFORE[cik]).get("facts") or {})
    try:
        return newer_filings(cik, d)
    except Exception as e:      # what companyfacts has is still good
        log(f"facts: newer filings of {cik}: {type(e).__name__}: {str(e)[:100]}")
        return d


# Yahoo's names → SEC's, for companies whose reports have no figures a program can read (ICICI Bank) or are too new (IPOs)
YAHOO_FLOW = {
    "OperatingRevenue": "Revenues", "CostOfRevenue": "CostOfRevenue", "GrossProfit": "GrossProfit", "OperatingIncome": "OperatingIncomeLoss",
    "NetIncomeCommonStockholders": "NetIncomeLoss", "OperatingCashFlow": "NetCashProvidedByUsedInOperatingActivities",
    "CapitalExpenditure": "PaymentsToAcquirePropertyPlantAndEquipment", "InterestExpense": "InterestExpense",
    "TaxProvision": "IncomeTaxExpenseBenefit", "DepreciationAndAmortization": "DepreciationDepletionAndAmortization",
    "ResearchAndDevelopment": "ResearchAndDevelopmentExpense",
}
YAHOO_STOCK = {
    "TotalAssets": "Assets", "CurrentAssets": "AssetsCurrent", "TotalLiabilitiesNetMinorityInterest": "Liabilities",
    "CurrentLiabilities": "LiabilitiesCurrent", "StockholdersEquity": "StockholdersEquity",
    "CashAndCashEquivalents": "CashAndCashEquivalentsAtCarryingValue", "TotalDebt": "DebtLongtermAndShorttermCombinedAmount",
    "LongTermDebt": "LongTermDebtNoncurrent",
}
YAHOO_FACTS = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/"


def from_yahoo(tick):
    """Yahoo's yearly and quarterly statements in the shape of SEC's companyfacts. It doesn't say when they came out: a year is
    taken as known 120 days after it ended, a quarter 60."""
    types = [p + n for p in ("annual", "quarterly") for n in (*YAHOO_FLOW, *YAHOO_STOCK)]
    r = yahoo(YAHOO_FACTS + tick, {"type": ",".join(types), "period1": START, "period2": int(time.time())})
    out = {}
    for x in ((r or {}).get("timeseries") or {}).get("result") or []:
        kind = (x.get("meta", {}).get("type") or [""])[0]
        year, name = kind.startswith("annual"), re.sub("^(annual|quarterly)", "", kind)
        gaap = YAHOO_FLOW.get(name) or YAHOO_STOCK.get(name)
        for v in x.get(kind) or []:
            if not gaap or not v or (v.get("reportedValue") or {}).get("raw") is None:
                continue
            end = date.fromisoformat(v["asOfDate"])
            row = {"end": str(end), "val": abs(v["reportedValue"]["raw"]) if name == "CapitalExpenditure" else v["reportedValue"]["raw"],
                   "filed": str(min(date.today(), date.fromordinal(end.toordinal() + (120 if year else 60)))),
                   "form": "10-K" if year else "10-Q", "fy": None, "fp": "FY" if year else None}
            if name in YAHOO_FLOW:
                row["start"] = str(date.fromordinal(end.toordinal() - (364 if year else 90)))
            out.setdefault(gaap, {"units": {}})["units"].setdefault(v.get("currencyCode") or "USD", []).append(row)
    return {"us-gaap": out} if out else {}


# the revenue line of companies that report no total (Novartis, Sanofi); only then, as others split their total by these
IFRS_SALES = ("RevenueFromSaleOfGoods", "RevenueFromRenderingOfServices")


def pick(d):
    """SEC companyfacts JSON → (the concept subset the panel uses, all in the company's own currency, and that currency)."""
    out, ccy = {}, main_currency(d)

    def rows(c):
        units = (c or {}).get("units") or {}
        for unit, rs in units.items():
            if unit == ccy or not re.fullmatch("[A-Z]{3}", unit):
                return [[r.get("start"), r["end"], r["val"], r.get("filed"), r.get("form")] for r in rs]
        return None
    for ns, names in CONCEPTS.items():
        for n in names:
            if x := rows(((d.get("facts") or {}).get(ns) or {}).get(n)):
                out[n] = x
    for ns, names in (("us-gaap", ALSO), ("ifrs-full", IFRS)):
        for n, key in names.items():
            if x := rows(((d.get("facts") or {}).get(ns) or {}).get(n)):
                have = {(r[0], r[1]) for r in out.get(key, [])}
                out[key] = out.get(key, []) + [r for r in x if (r[0], r[1]) not in have]
    if "ifrs-full" in (d.get("facts") or {}) and not any(out.get(n) for n in CONCEPTS["us-gaap"] if "Revenue" in n and "Cost" not in n):
        if x := next((x for n in IFRS_SALES if (x := rows(d["facts"]["ifrs-full"].get(n)))), None):
            out["Revenues"] = x
    return out, ccy


def extract_facts(d):
    """What is kept of a company: its figures (pick), their currency (_ccy, if not dollars) and its yearly history."""
    out, ccy = pick(d)
    if ccy != "USD":
        out["_ccy"] = ccy
    out["_annual"], out["_v"] = annual_rows(d), ANNUAL_V
    return out


ANNUAL_V = 6   # bump when what is kept changes, so refresh.py downloads every company again once


# IFRS names → the US-GAAP ones the yearly history reads, in order of preference
IFRS_YEAR = [
    ("Revenue", "Revenues"), ("RevenueFromContractsWithCustomers", "Revenues"), ("CostOfSales", "CostOfRevenue"), ("GrossProfit", "GrossProfit"),
    ("ProfitLossFromOperatingActivities", "OperatingIncomeLoss"), ("ProfitLossAttributableToOwnersOfParent", "NetIncomeLoss"),
    ("ProfitLoss", "ProfitLoss"), ("DepreciationAndAmortisationExpense", "DepreciationDepletionAndAmortization"),
    ("AdjustmentsForDepreciationAndAmortisationExpense", "DepreciationDepletionAndAmortization"),
    ("InterestExpense", "InterestExpense"), ("FinanceCosts", "InterestExpense"), ("IncomeTaxExpenseContinuingOperations", "IncomeTaxExpenseBenefit"),
    ("CashFlowsFromUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivities"),
    ("PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "PaymentsToAcquirePropertyPlantAndEquipment"),
    ("PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets",
     "PaymentsToAcquirePropertyPlantAndEquipment"),
    ("PaymentsToAcquireOrRedeemEntitysShares", "PaymentsForRepurchaseOfCommonStock"),
    ("DividendsPaidClassifiedAsFinancingActivities", "PaymentsOfDividends"),
    ("DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities", "PaymentsOfDividends"),
    ("ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpense"),
    ("AdjustedWeightedAverageShares", "WeightedAverageNumberOfDilutedSharesOutstanding"),
    ("WeightedAverageShares", "WeightedAverageNumberOfDilutedSharesOutstanding"),
    ("Assets", "Assets"), ("CurrentAssets", "AssetsCurrent"), ("Liabilities", "Liabilities"), ("CurrentLiabilities", "LiabilitiesCurrent"),
    ("EquityAttributableToOwnersOfParent", "StockholdersEquity"), ("Equity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
    ("CashAndCashEquivalents", "CashAndCashEquivalentsAtCarryingValue"), ("Goodwill", "Goodwill"),
    ("IntangibleAssetsOtherThanGoodwill", "IntangibleAssetsNetExcludingGoodwill"), ("Inventories", "InventoryNet"),
    ("PropertyPlantAndEquipment", "PropertyPlantAndEquipmentNet"), ("RetainedEarnings", "RetainedEarningsAccumulatedDeficit"),
    ("Borrowings", "DebtLongtermAndShorttermCombinedAmount"), ("LongtermBorrowings", "LongTermDebtNoncurrent"),
    ("NoncurrentPortionOfNoncurrentBorrowings", "LongTermDebtNoncurrent"),
    ("CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings", "DebtCurrent"), ("CurrentPortionOfLongtermBorrowings", "LongTermDebtCurrent"),
    ("ShorttermBorrowings", "ShortTermBorrowings"), ("DepositsFromCustomers", "Deposits"),
]


def as_gaap(d, ccy):
    """A foreign company's figures under US-GAAP names, its currency standing in for the dollar, as the yearly history reads them."""
    F, out = d.get("facts") or {}, {}
    foreign = F.get("ifrs-full") or {}
    sales = [] if {"Revenue", "RevenueFromContractsWithCustomers"} & set(foreign) else [(n, "Revenues") for n in IFRS_SALES if n in foreign][:1]
    to = {ccy: "USD", f"{ccy}/shares": "USD/shares", "shares": "shares"}
    for ns, names in (("us-gaap", [(n, n) for n in F.get("us-gaap") or {}]), ("ifrs-full", IFRS_YEAR + sales)):
        more = {}
        for n, key in names:
            units = ((F.get(ns) or {}).get(n) or {}).get("units") or {}
            add_facts(more, {"x": {key: {"units": {to[u]: rs for u, rs in units.items() if u in to}}}})
        add_facts(out, {"us-gaap": (more.get("facts") or {}).get("x") or {}})
    return {"facts": {"us-gaap": {n: c for n, c in ((out.get("facts") or {}).get("us-gaap") or {}).items() if any(c["units"].values())}}}


def annual_rows(d):
    """Yearly history for the Health, Risk and Capital Allocation inputs (as research.verdicts.extract), in the company's own
    currency (ccy, if not dollars)."""
    from research.verdicts.extract import rows
    try:
        ccy = main_currency(d)
        rs = rows(d if ccy == "USD" and "ifrs-full" not in (d.get("facts") or {}) else as_gaap(d, ccy))
        if "ifrs-full" in (d.get("facts") or {}):
            for r in rs:       # Brookfield reports only its own borrowings, not its businesses': no interest to tell by, and tiny
                owed = (r.get("total_assets") or 0) - (r.get("equity") or 0)
                if r.get("interest_expense") is None and 0 < (r.get("total_debt") or 0) < 0.1 * owed:
                    r["total_debt"] = r["long_debt"] = None
        if ccy != "USD":
            rs = [{**r, "ccy": ccy} for r in rs]
    except Exception:
        return []
    return [{k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in r.items()} for r in rs]


def facts():
    sic = load(path("sic.json.gz")) if os.path.exists(path("sic.json.gz")) else {}
    first = {t["cik"]: t["ticker"] for t in reversed(_tick())}

    def one(cik):
        p = path("facts", f"{cik}.json.gz")
        if os.path.exists(p):
            return
        d = company(cik)
        # funds (no industry) and blank-check companies (6770) have no business to have figures of
        if str((sic.get(str(cik)) or [""])[0] or "") not in ("", "0", "6770") and not all(map(current, known_until(d))):
            try:
                add_facts(d, from_yahoo(first[cik]))
            except Exception as e:
                log(f"facts: Yahoo's {first[cik]}: {type(e).__name__}: {str(e)[:100]}")
        save(p, extract_facts(d) if d else {})
    ciks = sorted({t["cik"] for t in _tick()})
    if os.environ.get("REFETCH_EMPTY"):  # re-download companies saved without any income data
        for cik in ciks:
            p = path("facts", f"{cik}.json.gz")
            if os.path.exists(p) and "NetIncomeLoss" not in load(p):
                os.remove(p)
    _pool(one, ciks, 8, "facts")


def sic():
    p = path("sic.json.gz")
    have = load(p) if os.path.exists(p) else {}
    lock = threading.Lock()

    def one(cik):
        if str(cik) in have:
            return
        d = sec_get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json").json()
        with lock:
            have[str(cik)] = [d.get("sic"), d.get("sicDescription")]
    ciks = sorted({t["cik"] for t in _tick()})
    _pool(one, ciks, 8, "sic")
    save(p, have)


def insiders():
    """Open-market purchases (P) and sales (S) of non-derivative stock by insiders,
    from SEC's quarterly Form 3/4/5 data sets. One row per filing:
    issuer CIK, filing date, owner CIK, buy value, sell value, officer/director flag."""
    ciks = {t["cik"] for t in _tick()}
    today = date.today()
    for y in range(2009, today.year + 1):
        for q in range(1, 5):
            if (y, q) >= (today.year, (today.month - 1) // 3 + 1):
                break
            p = path("insiders", f"{y}q{q}.json.gz")
            if os.path.exists(p):
                continue
            url = f"https://www.sec.gov/files/structureddata/data/insider-transactions-data-sets/{y}q{q}_form345.zip"
            try:
                z = zipfile.ZipFile(io.BytesIO(sec_get(url, timeout=120).content))
            except Exception as e:
                log(f"insiders {y}q{q}: {e}")
                continue

            def table(name):
                fn = next(n for n in z.namelist() if n.upper().endswith(name))
                with z.open(fn) as f:
                    yield from csv.DictReader(io.TextIOWrapper(f, "utf-8", errors="replace"), delimiter="\t")

            sub = {}
            for r in table("SUBMISSION.TSV"):
                try:
                    c = int(r["ISSUERCIK"])
                except ValueError:
                    continue
                if c in ciks and r["DOCUMENT_TYPE"] in ("4", "4/A"):
                    sub[r["ACCESSION_NUMBER"]] = [c, r["FILING_DATE"]]
            rel = {}
            for r in table("REPORTINGOWNER.TSV"):
                if r["ACCESSION_NUMBER"] in sub:
                    rel[r["ACCESSION_NUMBER"]] = r.get("RPTOWNER_RELATIONSHIP", "")
            agg = {}
            for r in table("NONDERIV_TRANS.TSV"):
                a = r["ACCESSION_NUMBER"]
                code = r.get("TRANS_CODE")
                if a not in sub or code not in ("P", "S"):
                    continue
                try:
                    v = float(r["TRANS_SHARES"] or 0) * float(r["TRANS_PRICEPERSHARE"] or 0)
                except ValueError:
                    continue
                row = agg.setdefault(a, [0.0, 0.0])
                row[0 if code == "P" else 1] += v
            out = [[sub[a][0], sub[a][1], a, b, s, rel.get(a, "")] for a, (b, s) in agg.items()]
            save(p, out)
            log(f"insiders {y}q{q}: {len(out)} filings with open-market trades")


def insiders_daily():
    """Form 4 filings after the newest SEC quarterly data set (SEC publishes those months late),
    read one day at a time from the EDGAR daily index. Same rows as insiders(), one file per day
    under insiders_daily/; build.py drops them once a quarterly set covers the same filings."""
    from datetime import timedelta
    from jobs import sec_index
    from jobs.insiders import fetch as form4
    qs = sorted(f[:6] for f in os.listdir(path("insiders", "x")[:-1]) if f.endswith(".json.gz"))
    y, q = int(qs[-1][:4]), int(qs[-1][5])
    d = date(y + (q == 4), q % 4 * 3 + 1, 1)          # first day after the newest quarterly set
    ours = {t["cik"] for t in _tick()}
    while d < date.today():
        p = path("insiders_daily", f"{d}.json.gz")
        if os.path.exists(p):
            d += timedelta(days=1)
            continue
        idx = sec_index.filings(d)
        if idx is None:                                # weekend/holiday, or not published yet
            if d < date.today() - timedelta(days=4):
                save(p, [])
            d += timedelta(days=1)
            continue
        items = {fn: (fn.rsplit("/", 1)[-1].removesuffix(".txt"), fn, d) for form, cik, fn in idx
                 if form in ("4", "4/A") and cik in ours}
        out, failed = [], 0
        with ThreadPoolExecutor(32) as ex:            # slow responses; sec_get keeps us under SEC's rate limit
            for acc, rows, err in ex.map(form4, items.values()):
                if err is not None or rows is None:
                    failed += 1
                    continue
                buy = sum(r[13] or 0 for r in rows if r[9] == "P")
                sell = sum(r[13] or 0 for r in rows if r[9] == "S")
                if (buy or sell) and rows[0][2] in ours:
                    out.append([rows[0][2], str(d), acc, buy, sell, rows[0][6] or ""])
        if failed > len(items) / 10:
            log(f"insiders {d}: {failed} of {len(items)} failed; will retry next run")
        else:
            save(p, out)
            log(f"insiders {d}: {len(items)} Form 4s, {len(out)} with open-market trades")
        d += timedelta(days=1)


# ── FINRA short interest (bi-monthly, Dec 2017 →), fetched per settlement date ──
FINRA_SI = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest"


def _finra(body):
    for i in range(6):
        try:
            r = requests.post(FINRA_SI, json=body, timeout=60, headers={"Content-Type": "application/json", "Accept": "application/json"})
        except requests.RequestException:
            time.sleep(2 ** i)
            continue
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(min(60, 2 ** i * 2))
            continue
        return r.json() if r.status_code == 200 and r.text.strip() else []
    raise RuntimeError("finra gave up")


def shortint():
    """One file per settlement date: {symbol: [short shares, avg daily volume]}."""
    dates = sorted({x["settlementDate"] for x in _finra({
        "limit": 5000, "fields": ["settlementDate"],
        "compareFilters": [{"compareType": "EQUAL", "fieldName": "symbolCode", "fieldValue": "AAPL"}],
        "dateRangeFilters": [{"fieldName": "settlementDate", "startDate": "2009-01-01", "endDate": "2030-01-01"}]})})
    names = {t["ticker"] for t in _tick()}
    want = {n.replace("-", ""): n for n in sorted(names, key=lambda n: "-" not in n) if "-" not in n or n.replace("-", "") not in names}   # BRK-B: BRKB

    def one(d):
        p = path("shortint", d + ".json.gz")
        if os.path.exists(p):
            return
        out, off = {}, 0
        while True:
            rows = _finra({"limit": 5000, "offset": off,
                           "fields": ["symbolCode", "currentShortPositionQuantity", "averageDailyVolumeQuantity"],
                           "compareFilters": [{"compareType": "EQUAL", "fieldName": "settlementDate", "fieldValue": d}]})
            for x in rows:
                sym = x.get("symbolCode")
                if sym in want and x.get("currentShortPositionQuantity") is not None:
                    v = out.setdefault(want[sym], [0.0, 0.0])
                    v[0] += float(x["currentShortPositionQuantity"])
                    v[1] += float(x.get("averageDailyVolumeQuantity") or 0)
            if len(rows) < 5000:
                break
            off += 5000
        save(p, out)
    _pool(one, dates, 4, "shortint")
    # share classes were looked up under a name FINRA doesn't use: once, their history goes into the files already there
    late = {}
    for sym, n in want.items():
        if "-" in n and n not in load(path("shortint", dates[-13] + ".json.gz")):
            for x in _finra({"limit": 5000, "fields": ["settlementDate", "currentShortPositionQuantity", "averageDailyVolumeQuantity"],
                             "compareFilters": [{"compareType": "EQUAL", "fieldName": "symbolCode", "fieldValue": sym}]}):
                if x.get("currentShortPositionQuantity") is not None:
                    v = late.setdefault(x["settlementDate"], {}).setdefault(n, [0.0, 0.0])
                    v[0] += float(x["currentShortPositionQuantity"])
                    v[1] += float(x.get("averageDailyVolumeQuantity") or 0)
    for d, more in late.items():
        p = path("shortint", d + ".json.gz")
        if os.path.exists(p):
            save(p, {**more, **load(p)})


# ── SEC fails-to-deliver: CUSIP → ticker map ─────────────────────────────────
def cusips():
    import re
    p = path("cusip_map.json.gz")
    page = sec_get("https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data").text
    # oldest → newest so the latest ticker for a CUSIP wins (FB → META)
    links = sorted(set(re.findall(r'href="([^"]+cnsfails[^"]*\.zip)"', page, re.I)),
                   key=lambda u: re.search(r"cnsfails(\d{6}[ab]?)", u).group(1))
    m = {}
    done = set()
    for ln in links:
        if ln in done:
            continue
        try:
            z = zipfile.ZipFile(io.BytesIO(sec_get("https://www.sec.gov" + ln, timeout=120).content))
            with z.open(z.namelist()[0]) as f:
                for line in io.TextIOWrapper(f, "latin-1"):
                    parts = line.rstrip("\n").split("|")
                    if len(parts) >= 4 and len(parts[1]) == 9 and parts[2] and parts[2] != "SYMBOL":
                        m[parts[1]] = parts[2]  # later files win (ticker changes)
            done.add(ln)
        except Exception as e:
            log(f"ftd {ln}: {e}")
    m["_files"] = sorted(done)
    save(p, m)
    log(f"cusip map: {len(m) - 1} CUSIPs from {len(done)} files")


# ── SEC 13F data sets: institutional shares held per CUSIP per quarter ──────
def thirteenf():
    import re
    page = sec_get("https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets").text
    links = sorted(set(re.findall(r'href="([^"]+13f[^"]*\.zip)"', page, re.I)))
    cm = load(path("cusip_map.json.gz"))
    want = set(cm) - {"_files"}
    sp = path("13f_seen.json.gz")       # accessions already counted (SEC file windows overlap)
    seen_acc = set(load(sp)) if os.path.exists(sp) else set()
    for ln in links:
        name = ln.rsplit("/", 1)[1].replace(".zip", "")
        p = path("13f", name + ".json.gz")
        if os.path.exists(p):
            continue
        try:
            z = zipfile.ZipFile(io.BytesIO(sec_get("https://www.sec.gov" + ln, timeout=300).content))
        except Exception as e:
            log(f"13f {name}: {e}")
            continue

        def table(nm):
            fn = next(n for n in z.namelist() if n.upper().endswith(nm))
            with z.open(fn) as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8", errors="replace"), delimiter="\t")

        sub = {}
        for r in table("SUBMISSION.TSV"):
            if r.get("SUBMISSIONTYPE") == "13F-HR":
                sub[r["ACCESSION_NUMBER"]] = r.get("FILING_DATE")
        period = {}
        for r in table("COVERPAGE.TSV"):
            a = r["ACCESSION_NUMBER"]
            if a in sub and a not in seen_acc and (r.get("ISAMENDMENT") or "N").upper() != "Y":
                period[a] = r.get("REPORTCALENDARORQUARTER")
        per_acc = {}  # (accession, cusip) → [shares, value]
        for r in table("INFOTABLE.TSV"):
            a = r["ACCESSION_NUMBER"]
            if a not in period or r.get("PUTCALL") or (r.get("SSHPRNAMTTYPE") or "SH") != "SH":
                continue
            cu = (r.get("CUSIP") or "").upper()
            if cu not in want:
                continue
            try:
                sh, val = float(r.get("SSHPRNAMT") or 0), float(r.get("VALUE") or 0)
            except ValueError:
                continue
            v = per_acc.setdefault((a, cu), [0.0, 0.0])
            v[0] += sh
            v[1] += val
        # drop filer typos (e.g. dollars typed as shares): implied price far from the median for that stock
        prices = {}
        for (a, cu), (sh, val) in per_acc.items():
            if sh > 0 and val > 0:
                prices.setdefault((period[a], cu), []).append(val / sh)
        med = {k: sorted(v)[len(v) // 2] for k, v in prices.items()}
        agg = {}  # (period, cusip) → [shares, filers, last filing date]
        for (a, cu), (sh, val) in per_acc.items():
            k = (period[a], cu)
            m = med.get(k)
            if m and sh > 0 and val > 0 and not (m / 4 <= val / sh <= m * 4):
                continue
            v = agg.setdefault(k, [0.0, 0, ""])
            v[0] += sh
            v[1] += 1
            v[2] = max(v[2], sub[a] or "")
        save(p, [[pr, cu, sh, n, fd] for (pr, cu), (sh, n, fd) in agg.items()])
        seen_acc |= set(period)
        save(sp, sorted(seen_acc))
        log(f"13f {name}: {len(agg)} holdings rows from {len(period)} filings")


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    steps = {"tickers": tickers, "prices": prices, "facts": facts, "sic": sic,
             "analysts": analysts, "insiders": insiders, "shortint": shortint, "cusips": cusips,
             "thirteenf": thirteenf, "estimates": estimates,
             "insiders_daily": insiders_daily}
    if cmd == "all":
        if not os.path.exists(path("tickers.json.gz")):
            tickers()
        for k in ("prices", "facts", "sic", "insiders", "analysts"):
            steps[k]()
    else:
        steps[cmd]()


if __name__ == "__main__":
    main()
