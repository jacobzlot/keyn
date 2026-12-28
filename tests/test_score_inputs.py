"""Share counts, currencies and gap filling behind the Keyn rating (research/score)."""
from datetime import date

import pytest

import screener_data

pytest.importorskip("pandas")   # the site itself runs without it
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
    fresh = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [fact(str(date.today()), 1)]}}}}}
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
