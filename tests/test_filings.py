"""What the Filings page shows, from EDGAR's list (filings.py)."""
import filings as F


def listed(*rows):
    keys = ("form", "filingDate", "reportDate", "accessionNumber", "primaryDocument", "items", "acceptanceDateTime", "fileNumber")
    return {k: [r.get(k, "") for r in rows] for k in keys}


def row(form, day="2026-12-17", **more):
    return {"form": form, "filingDate": day, "accessionNumber": "0000320187-26-000001", "primaryDocument": "a.htm", **more}


def test_an_announcement_says_the_most_telling_thing_first():
    (r,), left = F.rows(listed(row("8-K", items="5.02,2.05,2.02,9.01", acceptanceDateTime="2026-12-17T21:15:11.000Z")), 320187)
    assert (r["kind"], r["title"], r["about"]) == ("earnings", "Earnings release", "Restructuring or layoffs and executive or board change") and left == 0
    assert r["url"] == "https://www.sec.gov/Archives/edgar/data/320187/000032018726000001/a.htm"


def test_the_market_reacts_the_next_day_to_what_comes_after_the_close():
    assert F.first_day("2026-12-17T21:15:11.000Z") == "2026-12-18"   # 4:15 pm in winter
    assert F.first_day("2026-07-14T20:05:00.000Z") == "2026-07-15"   # 4:05 pm in summer
    assert F.first_day("2026-07-14T10:30:38.000Z") == "2026-07-14"   # before the open
    assert F.first_day("2026-07-15T01:00:00.000Z") == "2026-07-15"   # the evening before in New York
    assert F.first_day("") is None and F.first_day(None) is None


def test_reports_carry_their_period_and_no_reaction():
    (r,), _ = F.rows(listed(row("10-Q/A", reportDate="2026-11-30", acceptanceDateTime="2026-12-17T21:15:11.000Z")), 1)
    assert r["title"] == "Quarterly report" and r["amended"] and r["period"] == "2026-11-30" and "day" not in r


def test_stakes_the_company_reports_in_others_are_left_out():
    got, _ = F.rows(listed(row("SCHEDULE 13G/A"), row("SCHEDULE 13G", accessionNumber="0000102909-26-000002", fileNumber="005-34242")), 19617)
    assert [r["by"] for r in got] == [102909]
    assert F.named(got, {102909: "VANGUARD GROUP INC"})[0]["who"] == "VANGUARD GROUP INC" and "by" not in got[0]


def test_an_investor_nobody_knows_stays_unnamed():
    got, _ = F.rows(listed(row("SC 13D", fileNumber="005-1", accessionNumber="0001104659-26-000002")), 1)
    assert "who" not in F.named(got, {})[0] and got[0]["title"] == "A big investor reported its stake"


def test_a_banks_daily_notes_dont_bury_its_reports():
    got, left = F.rows(listed(*[row("424B2")] * 500, row("10-K")), 19617)
    assert [r["form"] for r in got] == ["10-K"] and left == 500
    got, left = F.rows(listed(*[row("424B3")] * 5, row("10-K")), 1)
    assert len(got) == 6 and left == 0


def test_an_empty_list_and_forms_nobody_reads():
    assert F.rows({}, 1) == ([], 0) and F.rows(listed(row("4"), row("144")), 1) == ([], 0)
    assert len(F.rows(listed(*[row("8-K")] * 300), 1)[0]) == F.MAX


def test_the_page_gets_the_names_and_both_numbers_a_company_filed_under(monkeypatch):
    import app
    lists = {"CIK0000000002.json": listed(row("10-Q"), row("SC 13G", "2026-01-02", accessionNumber="0000102909-26-000009", fileNumber="005-1")),
             "CIK0000000001.json": listed(row("10-K", "2020-07-01", accessionNumber="0000000001-20-000003"))}
    monkeypatch.setattr(app, "_submissions", lambda name: {"filings": {"recent": lists[name]}})
    monkeypatch.setattr(app, "_db_rows", lambda sql, args=(): [{"cik": 2}] if "FROM tickers" in sql else [{"before": 1}] if "cik_before" in sql
                        else [{"filer_cik": n, "name": "VANGUARD"} for n in args[0]])
    d = app._load_filings("X")
    assert [(r["form"], r.get("who")) for r in d["filings"]] == [("10-Q", None), ("SC 13G", "VANGUARD"), ("10-K", None)] and d["bonds"] == 0
