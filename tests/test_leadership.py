"""
Who runs a company and whether they founded it (leadership.py).
  python -m unittest discover tests
"""
import unittest
from datetime import date

import leadership as L

DAY = date(2026, 12, 23)


class Names(unittest.TestCase):
    def test_one_person_two_spellings(self):
        for a, b in (("Mr. Jen-Hsun  Huang", "Jensen Huang"), ("Mr. Tobias  Lutke", "Tobias Lütke"), ("Mr. Vladimir Tenev", "Vlad Tenev"),
                     ("Mr. Stephen Allen Schwarzman", "Stephen A. Schwarzman"), ("Dr. Leonard S. Schleifer M.D., Ph.D.", "Leonard Schleifer"),
                     ("Mr. James Dimon", "Jamie Dimon"), ("Mr. Michael Saul Dell", "Michael Dell")):
            self.assertTrue(L.same(a, b), (a, b))

    def test_relatives_are_not_the_founder(self):
        self.assertFalse(L.same("Mr. Brian L. Roberts", "Ralph J. Roberts"))
        self.assertFalse(L.same("Mr. Stuart A. Miller", "Leonard Miller"))
        # same name as the founder, but not born yet when it was founded
        self.assertFalse(L.is_founder({"name": "Mr. William T. Dillard II", "title": "CEO", "age": 81}, ["William T. Dillard"], 1938, DAY))


class Chiefs(unittest.TestCase):
    def pick(self, *titles):
        return [o["name"] for o in L.chiefs([{"name": str(i), "title": t} for i, t in enumerate(titles)])]

    def test_the_one_in_charge(self):
        self.assertEqual(self.pick("CEO of the Commercial & Investment Bank and Co-President", "Chairman & CEO"), ["1"])
        self.assertEqual(self.pick("Deputy CEO & CFO", "Chief Executive Officer"), ["1"])
        self.assertEqual(self.pick("Chief Executive Officer of the Company", "CFO"), ["0"])
        self.assertEqual(self.pick("CFO"), [])

    def test_two_at_the_top(self):
        self.assertEqual(self.pick("Co-CEO & Director", "CFO", "Chairman & Co-CEO"), ["0", "2"])
        self.assertEqual(self.pick("Chief Executive Officer & Director", "Chief Executive Officer & Director"), ["0", "1"])


class Since(unittest.TestCase):
    HUANG = [{"n": "Jensen Huang", "s": "1993-01-01", "e": "2026-11-12"}, {"n": "Jensen Huang", "s": "2026-11-23", "e": None},
             {"n": "Colette Kress", "s": "2026-11-12", "e": "2026-11-23"}]

    def test_a_gap_of_days_is_no_gap(self):
        self.assertEqual(L.since("Mr. Jen-Hsun Huang", self.HUANG, 62, DAY), 1993)

    def test_a_return_counts_from_the_return(self):
        iger = [{"n": "Bob Iger", "s": "2005-10-01", "e": "2020-02-25"}, {"n": "Bob Iger", "s": "2022-11-20", "e": None}]
        self.assertEqual(L.since("Mr. Robert A. Iger", iger, 74, DAY), 2022)

    def test_dates_that_cannot_be_right(self):
        self.assertIsNone(L.since("Tim Cook", [{"n": "Tim Cook", "s": "2011-08-24", "e": "2026-08-31"}], 65, DAY))   # gone, says Wikidata
        self.assertIsNone(L.since("Ann Lee", [{"n": "Ann Lee", "s": "1980-01-01", "e": None}], 50, DAY))   # four years old
        self.assertIsNone(L.since("John Ternus", [{"n": "Tim Cook", "s": "2011-08-24", "e": None}], 51, DAY))


class Read(unittest.TestCase):
    def read(self, title, founders, founded=None, sym="X"):
        return L.read(sym, [{"name": "Mr. Jen-Hsun Huang", "title": title, "age": 62}], {"founders": founders, "ceos": []}, founded)

    def test_founder(self):
        r = self.read("President & CEO", ["Jensen Huang", "Curtis Priem"])
        self.assertEqual((r["founder"], r["ceos"][0]["name"]), (True, "Jensen Huang"))
        self.assertTrue(self.read("Co-Founder & CEO", [])["founder"])
        self.assertIs(self.read("CEO", ["Ann Lee"])["founder"], False)
        self.assertIs(self.read("CEO", [], 1799)["founder"], False)
        self.assertIsNone(self.read("CEO", [])["founder"])   # not known: say nothing

    def test_wikidata_rows(self):
        t = {("founder", "cik"): [{"key": "0000000007", "name": "A B"}], ("founder", "ticker"): [{"key": "brk/b", "name": "A B"}, {"key": "ZZZ", "name": "Q"}],
             ("ceo", "cik"): [{"key": "7", "name": "C D", "start": "2020-01-01T00:00:00Z"}], ("ceo", "ticker"): []}
        self.assertEqual(L.parse(t, {"BRK-B": 7}), {7: {"founders": ["A B"], "ceos": [{"n": "C D", "s": "2020-01-01", "e": None}]}})

    def test_eps_rows(self):
        r = lambda d, e, a, k="2": {"startdatetime": d + "T20:00:00.000Z", "epsestimate": e, "epsactual": a, "eventtype": k}
        got = L.eps_record([r("2027-01-28", 7.1, None), r("2026-10-29", 5.8, 6.2), r("2026-10-28", 5.8, 6.2, "1"), r("2026-07-30", 4.3, 4.1), r("2026-07-28", 4.3, 4.1)])
        self.assertEqual([(x["at"], x["a"]) for x in got], [("2026-07-28", 4.1), ("2026-10-29", 6.2)])


if __name__ == "__main__":
    unittest.main()
