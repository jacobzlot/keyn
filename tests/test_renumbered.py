"""Companies under a new SEC number (jobs/renumbered.py)."""
import pytest

from jobs import business, financials, renumbered as R


@pytest.fixture(autouse=True)
def pairs():
    R._before.clear()
    R._before[2] = 1
    yield
    R._before.clear()


def fact(start, end, val, form="10-K"):
    return {"start": start, "end": end, "val": val, "filed": end, "form": form, "fy": int(end[:4]), "fp": "FY"}


def books(**years):
    return {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [fact(f"{y[1:]}-01-01", f"{y[1:]}-12-31", v) for y, v in years.items()]}}}}}


def record(name, sic="2911", forms=()):
    return {"name": name, "sic": sic, "filings": {"recent": {"form": list(forms)}}}


def test_sec_confirms_the_pair():
    assert R.took_over(record("ExxonMobil Holdings Corp", forms=["10-Q", "8-K12B"]), record("EXXON MOBIL CORP"))
    assert R.took_over(record("Navigator Gas plc", "4412"), record("Navigator Holdings Ltd.", "4412"))
    assert not R.took_over(record("Navigator Gas plc", "4412"), record("Navigator Bank", "6022"))
    assert not R.took_over(record("Viva Biotech"), record("Old Mining Co"))       # the ticker went to another company
    assert not R.took_over(record("ExxonMobil Holdings Corp", forms=["8-K12B"]), record("SYSCO CORP", "5140"))
    assert not R.took_over({}, {})


def test_years_of_both_numbers(monkeypatch):
    by = {1: books(y2023=5, y2024=6), 2: books(y2024=6, y2025=7)}
    monkeypatch.setattr(financials, "_company", lambda cik: by[cik])
    cik, facts, err = financials.fetch(2)
    history = financials.extract(facts)[2]
    assert err is None and [(h["fiscal_year"], h["net_income"]) for h in history] == [(2025, 7), (2024, 6), (2023, 5)]


def test_the_other_companys_books_after_a_merger(monkeypatch):
    by = {1: books(y2023=5, y2024=6), 2: books(y2024=90, y2025=95)}
    monkeypatch.setattr(financials, "_company", lambda cik: by[cik])
    assert [h["fiscal_year"] for h in financials.extract(financials.fetch(2)[1])[2]] == [2025, 2024]


def test_nothing_filed_under_the_new_number_yet(monkeypatch):
    monkeypatch.setattr(financials, "_company", lambda cik: {} if cik == 2 else books(y2024=6))
    assert financials.extract(financials.fetch(2)[1])[2][0]["net_income"] == 6
    asked = []
    monkeypatch.setattr(business, "latest_annual", lambda cik: asked.append(cik) or (("0-1", "10-K", "2026-02-18", "x.xml", None) if cik == 1 else None))

    class Page:
        content = b""
    urls = []
    monkeypatch.setattr(business, "sec_get", lambda url, **kw: urls.append(url) or Page)
    monkeypatch.setattr(business, "extract", lambda a, b: {"rows": []})
    cik, data, found, err = business.fetch(2)
    assert (cik, asked, err) == (2, [2, 1], None) and "/data/1/" in urls[0]


def test_filing_lists_of_both_numbers(monkeypatch):
    import app
    rows = lambda *f: {"filings": {"recent": dict(zip(("form", "filingDate", "reportDate", "accessionNumber", "primaryDocument", "items"), zip(*f)))}}
    lists = {"CIK0000000002.json": rows(("10-Q", "2026-11-02", "2026-09-30", "2-1", "q.htm", ""), ("8-K", "2026-07-01", "", "1-9", "k.htm", "8.01")),
             "CIK0000000001.json": rows(("8-K", "2026-07-01", "", "1-9", "k.htm", "8.01"), ("10-K", "2026-02-18", "2025-12-31", "1-1", "a.htm", ""))}
    monkeypatch.setattr(app, "_submissions", lambda name: lists[name])
    monkeypatch.setattr(app, "_db_rows", lambda sql, args: [{"cik": 2}] if "tickers" in sql else [{"before": 1}])
    got = app._load_filings("X")["filings"]
    assert [(f["form"], f["url"].split("/")[6]) for f in got] == [("10-Q", "2"), ("8-K", "2"), ("10-K", "1")]
    assert [f["form"] for f in app._load_reports("X")["filings"]] == ["10-Q", "10-K"]
