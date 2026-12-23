"""
Who competes with whom (rivals.py).
  python -m unittest discover tests
"""
import unittest

import rivals

CAPS = {s: 5e10 for s in {*rivals.LISTED, *rivals.NAMED_BY}}


class Listed(unittest.TestCase):
    def test_sandisk_starts_with_the_memory_makers(self):
        self.assertEqual(rivals.pick("SNDK", CAPS)[:2], ["MU", "SKHY"])
        self.assertIn("SNDK", rivals.pick("MU", CAPS))

    def test_every_line_is_clean(self):
        for s, l in rivals.LISTED.items():
            self.assertTrue(l, s)
            self.assertNotIn(s, l)
            self.assertEqual(len(l), len(set(l)), s)
        self.assertEqual(len(rivals.RIVALS.splitlines()), len(rivals.LISTED))   # one line a company

    def test_gone_companies_and_twins(self):
        caps = {**CAPS, "SKHY": None}
        self.assertNotIn("SKHY", rivals.pick("SNDK", caps))
        self.assertNotIn("GOOGL", rivals.pick("GOOG", CAPS))
        for s in CAPS:
            got = rivals.pick(s, CAPS)
            self.assertFalse(any(rivals._TWIN.get(a, set()) & set(got) for a in got), s)

    def test_a_small_company_is_not_a_giants_rival(self):
        self.assertNotIn("DBX", rivals.pick("GOOGL", {**CAPS, "GOOGL": 4e12, "DBX": 7e9}))
        self.assertIn("GOOGL", rivals.pick("DBX", {**CAPS, "GOOGL": 4e12, "DBX": 7e9}))


class Match(unittest.TestCase):
    ME = {"symbol": "A1", "cap": 1e9, "industry": "Restaurants", "summary": "Operates fast casual burger restaurants and franchises burger restaurants."}
    POOL = [
        {"symbol": "B1", "cap": 2e9, "industry": "Restaurants", "summary": "Franchises burger restaurants under the Grill brand."},
        {"symbol": "C1", "cap": 1e9, "industry": "Restaurants", "summary": "Owns coffee shops and sells roasted coffee beans."},
        {"symbol": "D1", "cap": 1e9, "industry": "Biotechnology", "summary": "Develops antibody drugs for cancer."},
        {"symbol": "E1", "cap": 1e9, "industry": "Biotechnology", "summary": "Develops vaccines."}]

    def test_the_most_alike_first_and_strangers_left_out(self):
        got = rivals.match(self.ME, self.POOL)
        self.assertEqual(got[0], "B1")
        self.assertNotIn("D1", got)


if __name__ == "__main__":
    unittest.main()
