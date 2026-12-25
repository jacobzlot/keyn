"""
Past earnings reports put together from several sources (earnings_history.py).
  python -m unittest discover tests
"""
import unittest
from datetime import date, datetime, timezone

import earnings_history as E

ts = lambda *d: int(datetime(*d, tzinfo=timezone.utc).timestamp())
# Apple: the profile's last four, and what its filings say
YAHOO = [{"period_end": ts(2025, 12, 31), "reported": ts(2026, 1, 29), "actual": 2.84, "estimate": 2.67, "fiscal_quarter": "1Q2026"},
         {"period_end": ts(2026, 3, 31), "reported": ts(2026, 4, 30), "actual": 2.01, "estimate": 1.94, "fiscal_quarter": "2Q2026"},
         {"period_end": ts(2026, 6, 30), "reported": ts(2026, 7, 30), "actual": 2.02, "estimate": 1.89, "fiscal_quarter": "3Q2026"},
         {"period_end": ts(2026, 9, 30), "reported": ts(2026, 10, 29), "actual": 2.10, "estimate": 1.98, "fiscal_quarter": "4Q2026"}]
FILED = [("2026-09-26", 2.1000000005), ("2026-06-27", 2.02), ("2026-03-28", 2.01), ("2025-12-27", 2.84), ("2025-09-27", 1.84),
         ("2025-06-28", 1.57), ("2025-03-29", 1.65), ("2024-12-28", 2.40)]


def filings(scale=1):
    return [{"period_end": d, "eps_diluted": v * scale, "filed": "2025-10-31" if d == "2025-09-27" else None} for d, v in FILED]


def calendar(*rows):
    return {"finance": {"result": [{"documents": [{"columns": [{"id": "startdatetime"}, {"id": "epsestimate"}, {"id": "epsactual"}],
                                                   "rows": [list(r) for r in rows]}]}]}}


class Past(unittest.TestCase):
    def test_older_quarters_come_from_the_filings(self):
        r = E.past(YAHOO, [], [], filings())
        self.assertEqual([x["quarter"] for x in r], ["4Q2024", "1Q2025", "2Q2025", "3Q2025", "4Q2025", "1Q2026", "2Q2026", "3Q2026"])
        self.assertEqual((r[3]["actual"], r[3]["estimate"], r[3]["filed"], r[3]["as_filed"]), (1.84, None, "2025-10-31", False))
        self.assertEqual((r[-1]["actual"], r[-1]["estimate"]), (2.10, 1.98))
        self.assertEqual([x["fiscal_quarter"] for x in r[:4]], ["1Q2025", "2Q2025", "3Q2025", "4Q2025"])

    def test_filed_figures_that_differ_are_marked(self):
        r = E.past(YAHOO, [], [], filings(0.6))   # Salesforce files $2.47 where analysts count $4.14
        self.assertTrue(all(x["as_filed"] for x in r[:4]))
        self.assertFalse(any(x["as_filed"] for x in r[4:]))
        self.assertEqual(r[-1]["actual"], 2.10)

    def test_calendar_brings_expected_figures(self):
        cal = E.parse_calendar(calendar(("2027-01-28T21:00:00.000Z", 2.9, None), ("2026-10-29T20:00:00.000Z", 1.97, 2.10),
                                        ("2025-10-30T20:00:00.000Z", 1.77, 1.85), ("2025-10-30T20:00:00.000Z", 1.77, 1.85),
                                        ("2025-07-31T20:00:00.000Z", 1.43, 1.57), ("2025-05-01T20:00:00.000Z", 1.62, 1.65),
                                        ("2025-01-30T21:00:00.000Z", 2.35, 2.40), ("2024-10-31T20:00:00.000Z", 1.60, 1.64),
                                        ("2024-08-01T20:00:00.000Z", 1.35, 1.40), ("2024-05-02T20:00:00.000Z", 1.50, 1.53)))
        r = {x["quarter"]: x for x in E.past(YAHOO, [], cal, filings())}
        self.assertEqual(list(r)[:3], ["1Q2024", "2Q2024", "3Q2024"])   # before the filings we hold: counted back from them
        self.assertEqual((r["3Q2025"]["estimate"], r["3Q2025"]["actual"]), (1.77, 1.85))
        self.assertEqual(r["3Q2026"]["estimate"], 1.98)                 # the profile's own figure wins
        self.assertEqual(len(r), 11)                                    # the next report is not a past one

    def test_quarters_we_kept(self):
        r = E.past(YAHOO, [{"q": "2025-09-30", "a": 1.85, "e": 1.77}], [], filings())
        self.assertEqual((r[3]["actual"], r[3]["estimate"]), (1.85, 1.77))

    def test_a_year_that_ends_in_january(self):   # Nvidia: the quarter to 25 January 2026, reported in February
        cal = [{"at": datetime(2026, 2, 25, tzinfo=timezone.utc), "a": 1.62, "e": 1.54}]
        r = E.past([], [], cal, [{"period_end": date(2026, 1, 25), "eps_diluted": 1.76}])
        self.assertEqual([(x["quarter"], x["actual"]) for x in r], [("4Q2025", 1.62)])

    def test_splits_the_calendar_missed(self):   # Nvidia: 4 for 1 in 2021 is in its figures, 10 for 1 in 2024 is not
        at = lambda *d: datetime(*d, tzinfo=timezone.utc)
        cal = [{"at": at(2024, 8, 28), "a": 0.68, "e": 0.64}, {"at": at(2024, 5, 22), "a": 6.12, "e": 5.59}, {"at": at(2021, 5, 26), "a": 0.92, "e": None}]
        r = E.on_todays_shares(cal, [(date(2021, 7, 20), 4.0), (date(2024, 6, 10), 10.0)])
        self.assertEqual([(x["a"], x["e"]) for x in r], [(0.68, 0.64), (0.612, 0.559), (0.092, None)])
        self.assertEqual(E.on_todays_shares(cal, []), cal)

    def test_any_source_can_be_missing(self):
        self.assertEqual(E.past([], [], [], []), [])
        self.assertEqual(len(E.past(YAHOO, None, [], [])), 4)
        for bad in (None, {}, {"finance": {"result": None}}, calendar(("soon", 1, 2), (None, None, None)), calendar(("2026-01-01T00:00:00Z", "x", "y"))):
            self.assertEqual(E.parse_calendar(bad), [])



class Reports(unittest.TestCase):
    LIST = {"form": ["10-Q", "8-K", "8-K", "4", "10-K/A", "10-K", "10-Q"],
            "filingDate": ["2026-10-22", "2026-10-21", "2026-10-05", "2026-10-01", "2026-04-30", "2026-01-29", "2015-01-05"],
            "reportDate": ["2026-09-30", "2026-10-21", "2026-10-05", "", "2025-12-31", "2025-12-31", "2014-09-30"],
            "accessionNumber": [f"0001-26-00000{i}" for i in range(7)],
            "primaryDocument": ["q3.htm", "r.htm", "x.htm", "f.xml", "ka.htm", "k.htm", "old.htm"],
            "items": ["", "2.02,9.01", "5.02", "", "", "", ""]}

    def test_each_quarter_has_its_filing(self):
        r = E.reports([self.LIST, {}, self.LIST], 1318605, "2016-01-01")   # the same list twice adds nothing
        self.assertEqual([(f["quarter"], f["form"]) for f in r["filings"]], [("3Q2026", "10-Q"), ("4Q2025", "10-K")])
        self.assertEqual(r["filings"][0]["url"], "https://www.sec.gov/Archives/edgar/data/1318605/000126000000/q3.htm")
        self.assertEqual([x["filed"] for x in r["releases"]], ["2026-10-21"])   # not every 8-K is a release

if __name__ == "__main__":
    unittest.main()
