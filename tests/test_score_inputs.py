"""Share counts, currencies and gap filling behind the Keyn rating (research/score)."""
from datetime import date

import pytest

import screener_data

pytest.importorskip("pandas")   # the site itself runs without it
import numpy as np
import pandas as pd
from research.score import build, compare, fetch, history

D = date


def fact(end, val, form="40-F"):
    return {"end": end, "val": val, "filed": end, "form": form}


def test_labels_split_in_thirds():
    assert [screener_data.keyn_label(s) for s in range(1, 11)] == \
        ["Strong Sell"] * 2 + ["Sell"] * 2 + ["Hold"] * 2 + ["Buy"] * 2 + ["Strong Buy"] * 2


def test_share_count_between_two_filings_and_today():
    pts = [(D(2020, 1, 1), 100.0), (D(2022, 1, 1), 120.0)]
    n = lambda t, now=130.0: build.share_count(pts, now, D(2026, 1, 1), t)
    assert n(D(2019, 1, 1)) is None                       # before the first one: unknown
    assert abs(n(D(2021, 1, 1)) - 110) < 0.1
    assert abs(n(D(2024, 1, 1)) - 125) < 0.1              # after the last one: toward today's
    assert n(D(2026, 1, 1)) == 130
    assert n(D(2024, 1, 1), 1300.0) is None               # not the same thing any more
    assert n(D(2024, 1, 1), None) is None and n(D(2026, 1, 1), None) is None


def test_exchange_rate_of_the_day(monkeypatch):
    day = (D(2026, 1, 5) - D(1970, 1, 1)).days
    monkeypatch.setattr(build, "_FX", {"": 1, "EUR": [[day, 0.9], [day + 7, 0.8]]})
    assert build.fx_rate("EUR", D(2026, 1, 9)) == 0.9
    assert build.fx_rate("EUR", D(2026, 1, 12)) == 0.8
    assert build.fx_rate("EUR", D(2026, 1, 1)) is None and build.fx_rate("EUR", D(2026, 6, 1)) is None
    assert build.fx_rate("XXX", D(2026, 1, 9)) is None


def test_figures_stay_in_one_currency():
    # Alibaba's kind: everything in yuan, a few figures also in dollars for convenience, listed first
    cny = [fact(f"20{y}-03-31", 100 + y) for y in range(20, 27)]
    d = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [fact("2026-03-31", 18)], "CNY": cny}},
                               "Assets": {"units": {"USD": [fact("2026-03-31", 9)]}}},
                   "ifrs-full": {"AdjustedWeightedAverageShares": {"units": {"shares": [fact("2026-03-31", 5)]}}}}}
    out = fetch.extract_facts(d)
    assert out["_ccy"] == "CNY" and [r[2] for r in out["NetIncomeLoss"]] == [100 + y for y in range(20, 27)]
    assert "Assets" not in out                            # dollars only: not mixed in
    assert out["WeightedAverageNumberOfDilutedSharesOutstanding"][0][2] == 5


def test_currency_changed_to_dollars():
    d = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {
        "CAD": [fact(f"20{y}-12-31", y) for y in range(10, 20)], "USD": [fact("2024-12-31", 7), fact("2025-12-31", 8)]}}}}}
    out = fetch.extract_facts(d)
    assert "_ccy" not in out and [r[2] for r in out["NetIncomeLoss"]] == [7, 8]
    assert "_ccy" not in fetch.extract_facts({})


def test_fill_only_touches_days_without_a_rating():
    fill = history.fill
    assert fill({"A": [0, 7, 100, 0, 200, 6]}, {"A": [0, 3, 150, 5]}, 200) == {"A": [0, 7, 100, 3, 150, 5, 200, 6]}
    assert fill({"A": [0, 7]}, {"A": [0, 3]}, 200) == {"A": [0, 7]}
    assert fill({"A": [0, 7, 100, 0]}, {"A": [0, 3]}, 200) == {"A": [0, 7, 100, 3, 200, 0]}     # live days stay as they were
    assert fill({}, {"B": [20, 4]}, 200) == {"B": [20, 4, 200, 0]}
    assert fill({"A": [0, 7, 100, 0, 200, 6]}, {}, 200) == {"A": [0, 7, 100, 0, 200, 6]}


def test_compare_lists_what_changed():
    a = {"stocks": {"A": {"s": 6, "n": 600, "sec": {"Valuation": 50}}, "B": {"s": 2, "n": 80, "sec": {}}}, "past": {"A": [0, 6]}}
    b = {"stocks": {"A": {"s": 7, "n": 700, "z": "Large", "sec": {"Valuation": 80}}, "B": {"s": 2, "n": 81, "sec": {}}}, "past": {"A": [0, 6]}}
    assert list(compare.lines(a, b)) == ['RATING ["A",[6,600,null,50],[7,700,"Large",80]]']


def test_todays_shares_come_from_the_site(monkeypatch):
    class Reply:
        raise_for_status = staticmethod(lambda: None)
        json = staticmethod(lambda: {"cols": {"symbol": ["A", "B", "C"], "price": [10, 5, None], "market_cap": [1000, 50, 7]}})
    kept = {}
    monkeypatch.setattr(fetch.requests, "get", lambda *a, **k: Reply)
    monkeypatch.setattr(fetch, "save", lambda p, o: kept.update(o))
    monkeypatch.setattr(fetch.os.path, "exists", lambda p: False)
    monkeypatch.setattr(fetch, "_tick", lambda: [{"ticker": t} for t in ("A", "B", "C")])
    fetch.shares()
    assert {t: v[0] for t, v in kept.items()} == {"A": 100, "B": 10}
    monkeypatch.setattr(fetch, "_tick", lambda: [{"ticker": t} for t in "ABCDEFG"])
    with pytest.raises(RuntimeError):                     # a mostly empty answer never replaces yesterday's
        fetch.shares()


FILING = b"""<?xml version="1.0"?>
<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:iso4217="http://www.xbrl.org/2003/iso4217"
      xmlns:dei="http://xbrl.sec.gov/dei/2025" xmlns:ifrs-full="https://xbrl.ifrs.org/taxonomy/2025-03-27/ifrs-full">
  <context id="y"><entity><identifier scheme="s">1</identifier></entity><period><startDate>2025-04-01</startDate><endDate>2026-03-31</endDate></period></context>
  <context id="e"><entity><identifier scheme="s">1</identifier></entity><period><instant>2026-03-31</instant></period></context>
  <context id="part"><entity><identifier scheme="s">1</identifier><segment><xbrldi:explicitMember dimension="a">b</xbrldi:explicitMember></segment></entity>
    <period><startDate>2025-04-01</startDate><endDate>2026-03-31</endDate></period></context>
  <unit id="jpy"><measure>iso4217:JPY</measure></unit>
  <unit id="sh"><measure>shares</measure></unit>
  <unit id="eps"><divide><unitNumerator><measure>iso4217:JPY</measure></unitNumerator><unitDenominator><measure>shares</measure></unitDenominator></divide></unit>
  <ifrs-full:ProfitLossAttributableToOwnersOfParent contextRef="y" unitRef="jpy" decimals="-6">3848000000000</ifrs-full:ProfitLossAttributableToOwnersOfParent>
  <ifrs-full:ProfitLossAttributableToOwnersOfParent contextRef="part" unitRef="jpy" decimals="-6">5</ifrs-full:ProfitLossAttributableToOwnersOfParent>
  <ifrs-full:EquityAttributableToOwnersOfParent contextRef="e" unitRef="jpy" decimals="-6">9</ifrs-full:EquityAttributableToOwnersOfParent>
  <ifrs-full:Revenue contextRef="y" unitRef="jpy" decimals="-6"/>
  <dei:EntityCommonStockSharesOutstanding contextRef="e" unitRef="sh" decimals="0">13</dei:EntityCommonStockSharesOutstanding>
</xbrl>"""


def test_a_report_sec_has_not_added_yet(monkeypatch):
    # Toyota's kind: companyfacts stops a year early, the report itself has the figures
    old = {"facts": {"ifrs-full": {"ProfitLossAttributableToOwnersOfParent": {"units": {"JPY": [
        {"start": "2023-04-01", "end": "2024-03-31", "val": 4, "filed": "2024-06-20", "form": "20-F"}]}}}}}
    recent = {"form": ["6-K", "20-F", "20-F"], "isXBRL": [1, 1, 1], "reportDate": ["2026-05-01", "2026-03-31", "2024-03-31"],
              "filingDate": ["2026-05-02", "2026-06-10", "2024-06-20"], "accessionNumber": ["0-0-1", "0-26-2", "0-24-3"]}
    asked = []

    class R:
        def __init__(self, url):
            self.url, self.content = url, FILING

        def json(self):
            if "submissions" in self.url:
                return {"filings": {"recent": recent}}
            return {"directory": {"item": [{"name": "d1_htm.xml"}, {"name": "R1.htm"}]}}
    monkeypatch.setattr(fetch, "sec_get", lambda url, **kw: asked.append(url) or R(url))
    out = fetch.extract_facts(fetch.newer_filings(1, old))
    assert [r[1:4] for r in out["NetIncomeLoss"]] == [["2024-03-31", 4, "2024-06-20"], ["2026-03-31", 3848e9, "2026-06-10"]]
    assert out["_ccy"] == "JPY" and out["StockholdersEquity"][0][2] == 9 and out["EntityCommonStockSharesOutstanding"][0][2] == 13
    assert "Revenues" not in out and len(asked) == 3                       # one report, not the one it had
    fresh = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [
        fact(str(date.today()), 1) | {"start": str(date.fromordinal(date.today().toordinal() - 364))}]}}}}}
    assert fetch.newer_filings(1, fresh) is fresh and len(asked) == 3


def test_a_name_no_longer_used_does_not_hide_the_next():
    # Suncor's kind: profit "of the owners" until 2017, then only profit
    d = {"facts": {"ifrs-full": {"ProfitLossAttributableToOwnersOfParent": {"units": {"CAD": [fact("2016-12-31", 1), fact("2017-12-31", 2)]}},
                                 "ProfitLoss": {"units": {"CAD": [fact(f"20{y}-12-31", y) for y in range(17, 26)]}}}}}
    assert [r[2] for r in fetch.extract_facts(d)["NetIncomeLoss"]] == [1, 2, *range(18, 26)]


def test_years_under_an_earlier_number(monkeypatch):
    # Exxon's kind: a new parent files from 2026 on
    f = lambda end, v: {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [fact(end, v, "10-Q")]}}}}}
    today = str(date.today())

    class R:
        def __init__(self, url):
            self.url = url

        def json(self):
            return f("2025-12-31", 1) if "0000034088" in self.url else f(today, 2)
    monkeypatch.setattr(fetch, "sec_get", lambda url, **kw: R(url))
    assert sorted(r[2] for r in fetch.extract_facts(fetch.company(2115436))["NetIncomeLoss"]) == [1, 2]


def test_counts_filed_in_thousands_or_ordinary_shares():
    k = D(2026, 1, 1)
    u = lambda rows, now, abroad=False: [round(n, 1) for _, n, _ in build.same_units([(D(y, 1, 1), n, k) for y, n in rows], now, abroad)]
    # Hub Group: millions, then the same in thousands
    assert u([(2021, 67e6), (2023, 63e3), (2025, 60e3)], 61e6) == [67e6, 63e6, 60e6]
    # Honda: one share here stood for one ordinary share, since 2023 for three
    assert u([(2022, 1700), (2023, 1690), (2024, 4900), (2025, 3900)], 1300, True) == [1700, 1690, 1633.3, 1300]
    # Toyota: always ten
    assert u([(2020, 14000), (2025, 13000)], 1300, True) == [1400, 1300]
    # Berkshire counts in A shares, 1,500 B shares each: not thousands. Ares: one share class of several
    assert u([(2024, 1.44e6), (2025, 1.44e6)], 2.16e9) == [1.44e6, 1.44e6]
    assert u([(2018, 98e6), (2019, 103e6)], 332e6) == [98e6, 103e6]


def test_yearly_figures_of_a_foreign_company():
    y = lambda v: {"units": {"JPY": [{"start": "2025-04-01", "end": "2026-03-31", "val": v, "filed": "2026-06-10", "form": "20-F", "fy": 2025, "fp": "FY"}]}}
    e = lambda v: {"units": {"JPY": [{"end": "2026-03-31", "val": v, "filed": "2026-06-10", "form": "20-F", "fy": 2025, "fp": "FY"}]}}
    d = {"facts": {"ifrs-full": {
        "Revenue": y(1000), "ProfitLossAttributableToOwnersOfParent": y(80), "CashFlowsFromUsedInOperatingActivities": y(150),
        "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities": y(50), "ProfitLossFromOperatingActivities": y(120),
        "DepreciationAndAmortisationExpense": y(40), "FinanceCosts": y(10), "Assets": e(2000), "CurrentAssets": e(600), "CurrentLiabilities": e(400),
        "CashAndCashEquivalents": e(300), "EquityAttributableToOwnersOfParent": e(900), "Borrowings": e(500)}}}
    r, = fetch.annual_rows(d)
    assert (r["ccy"], r["revenue"], r["net_income"], r["free_cash_flow"], r["ebitda"]) == ("JPY", 1000, 80, 100, 160)
    assert (r["current_assets"], r["current_liabilities"], r["cash"], r["total_debt"], r["filed"]) == (600, 400, 300, 500, "2026-06-10")


def test_a_us_company_reads_as_before():
    d = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [fact("2025-12-31", 5, "10-K") | {"start": "2025-01-01", "fp": "FY"}]}}}}}
    r, = fetch.annual_rows(d)
    assert r["net_income"] == 5 and "ccy" not in r


def test_yahoo_figures_stand_in(monkeypatch):
    v = lambda end, x: {"asOfDate": end, "currencyCode": "INR", "reportedValue": {"raw": x}}
    res = [{"meta": {"type": ["annualNetIncomeCommonStockholders"]}, "annualNetIncomeCommonStockholders": [v("2025-03-31", 510), None, v("2026-03-31", 542)]},
           {"meta": {"type": ["annualStockholdersEquity"]}, "annualStockholdersEquity": [v("2026-03-31", 3000)]},
           {"meta": {"type": ["annualCapitalExpenditure"]}, "annualCapitalExpenditure": [v("2026-03-31", -20)]},
           {"meta": {"type": ["quarterlyTotalAssets"]}}]
    monkeypatch.setattr(fetch, "yahoo", lambda url, p, **kw: {"timeseries": {"result": res}})
    d = fetch.add_facts({}, fetch.from_yahoo("IBN"))
    out = fetch.extract_facts(d)
    assert out["_ccy"] == "INR" and [r[2] for r in out["NetIncomeLoss"]] == [510, 542]
    assert out["NetIncomeLoss"][1][3] == "2026-07-29"                     # taken as known 120 days after the year
    assert d["facts"]["us-gaap"]["PaymentsToAcquirePropertyPlantAndEquipment"]["units"]["INR"][0]["val"] == 20
    assert fetch.known_until(d) == ("2026-03-31", "2026-03-31")


def test_short_interest_of_share_classes(monkeypatch, tmp_path):
    monkeypatch.setattr(fetch, "path", lambda *p: str(tmp_path.joinpath(*p)))
    (tmp_path / "shortint").mkdir()
    monkeypatch.setattr(fetch, "_tick", lambda: [{"ticker": t} for t in ("AAPL", "BRK-B", "ABC", "AB-C")])
    days = [f"2026-{m:02d}-15" for m in range(1, 13)] + ["2026-12-31"]
    for d in days[:-1]:
        fetch.save(str(tmp_path / "shortint" / f"{d}.json.gz"), {"AAPL": [5, 1]})       # from before the fix
    row = lambda s, n, d: {"symbolCode": s, "settlementDate": d, "currentShortPositionQuantity": n, "averageDailyVolumeQuantity": 2}

    def finra(b):
        f = b["compareFilters"][0]
        if f["fieldName"] == "settlementDate":
            return [row("AAPL", 6, ""), row("BRKB", 17, ""), row("ABC", 1, "")]
        return [{"settlementDate": d} for d in days] if f["fieldValue"] == "AAPL" else [row("BRKB", 16, d) for d in days]
    monkeypatch.setattr(fetch, "_finra", finra)
    fetch.shortint()
    got = lambda d: fetch.load(str(tmp_path / "shortint" / f"{d}.json.gz"))
    assert got(days[0]) == {"AAPL": [5, 1], "BRK-B": [16, 2]}
    assert got(days[-1]) == {"AAPL": [6, 2], "BRK-B": [17, 2], "ABC": [1, 2]}


def test_only_a_company_living_on_deposits_is_a_bank():
    from research.verdicts.extract import rows
    y = {"units": {"USD": [fact("2025-12-31", 5, "10-K") | {"start": "2025-01-01", "fp": "FY"}]}}
    at = lambda v: {"units": {"USD": [fact("2025-12-31", v, "10-K") | {"fp": "FY"}]}}
    bank = lambda dep: rows({"facts": {"us-gaap": {"NetIncomeLoss": y, "Assets": at(1000), "Deposits": at(dep)}}})[0]["bank"]
    assert bank(700) and not bank(4)


def test_sales_of_a_company_without_a_total():
    y = lambda v: {"units": {"USD": [fact("2025-12-31", v, "20-F") | {"start": "2025-01-01", "fp": "FY"}]}}
    f = {"ProfitLoss": y(5), "RevenueFromSaleOfGoods": y(50), "RevenueFromRenderingOfServices": y(3)}
    out = fetch.extract_facts({"facts": {"ifrs-full": f}})
    assert out["Revenues"][0][2] == 50 and out["_annual"][0]["revenue"] == 50
    out = fetch.extract_facts({"facts": {"ifrs-full": {**f, "Revenue": y(60)}}})
    assert out["Revenues"][0][2] == 60 and out["_annual"][0]["revenue"] == 60


def test_months_without_a_share_count_are_still_rated(monkeypatch, tmp_path):
    """The counts stop in 2020 and come back in 2024; quarterly profits, which are no share counts, go on throughout."""
    p = lambda *a: str(tmp_path.joinpath(*a))
    monkeypatch.setattr(build, "path", p)
    for d in ("prices", "facts"):
        (tmp_path / d).mkdir()
    ts = [int(t.timestamp()) for t in pd.bdate_range("2017-01-02", "2026-12-24", tz="UTC") + pd.Timedelta(hours=15)]
    px = [20 + np.sin(i / 50) for i in range(len(ts))]
    prices = {"t": ts, "c": px, "a": px, "v": [1e6] * len(ts), "type": "EQUITY"}
    fetch.save(p("prices", "XX.json.gz"), prices), fetch.save(p("prices", "SPY.json.gz"), prices)
    monkeypatch.setattr(build, "_SPY", {})
    q = pd.period_range("2017Q1", "2026Q3", freq="Q")
    known = lambda e: str((e + pd.Timedelta(days=30)).date())
    fetch.save(p("facts", "1.json.gz"), {
        "NetIncomeLoss": [[str(x.start_time.date()), str(x.end_time.date()), 9e6 + i, known(x.end_time), "10-Q"] for i, x in enumerate(q)],
        "EntityCommonStockSharesOutstanding": [[None, str(x.end_time.date()), n, known(x.end_time), "10-Q"]
                                               for x in q for n in [100e6 if x.year <= 2020 else 120e6] if x.year <= 2020 or x.year >= 2024]})
    r = build._build_one("XX", {"cik": 1, "shares": 121e6})
    rows = [x for x in (r if isinstance(r, list) else r.to_dict("records")) if x["elig"]]
    year = lambda y: [x["mcap"] / x["price"] for x in rows if x["date"].year == y]
    assert [len(year(y)) for y in range(2019, 2026)] == [12] * 7
    assert all(100e6 <= n <= 120e6 for n in year(2022))                      # a line between the two, not the 9 million of profit


def test_debt_that_covers_only_part_of_a_group_is_left_out():
    y = {"units": {"USD": [fact("2025-12-31", 5, "20-F") | {"start": "2025-01-01", "fp": "FY"}]}}
    at = lambda v: {"units": {"USD": [fact("2025-12-31", v, "20-F") | {"fp": "FY"}]}}
    debt = lambda v: fetch.annual_rows({"facts": {"ifrs-full": {"ProfitLoss": y, "Assets": at(500), "Equity": at(150), "Borrowings": at(v)}}})[0]["total_debt"]
    assert debt(14) is None and debt(200) == 200
