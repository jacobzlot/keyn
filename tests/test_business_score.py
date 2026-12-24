"""
Recurring revenue and capital needs, each against the industry (business_score.py).
  python -m unittest discover tests
"""
import unittest

import business_score as b


def mix(share):
    return {"product": {"items": [{"label": "Subscriptions", "share": share}, {"label": "Devices", "share": 1 - share}]}}


def company(share=None, rpo=None, advance=None, capex=None, industry="Tools"):
    return {"industry": industry, "sector": "Industrials", "mix": mix(share) if share is not None else {},
            "facts": {"revenue": 100, "rpo": rpo, "deferred_revenue": advance},
            "hist": [{"revenue": 100, "capex": capex}] * 3}


class Pairs(unittest.TestCase):
    def setUp(self):
        self.fig = b.industry_figures([company(share=i / 10, rpo=10 * i, capex=i) for i in range(1, 6)]
                                      + [company(capex=9, industry="Small")])

    def pair(self, c, base=None):
        return b.recurring(c["mix"], c["facts"], c["industry"], base).get("pair")

    def test_medians_of_those_that_report(self):
        tools, sector = self.fig["industry", "Tools"], self.fig["sector", "Industrials"]
        self.assertAlmostEqual(tools["share"], 0.3)
        self.assertAlmostEqual(tools["rpo"], 0.3)
        self.assertAlmostEqual(tools["capex"], 0.03)
        self.assertEqual(tools["grade"], 1)
        self.assertNotIn("deferred_revenue", tools)           # nobody reports it
        self.assertEqual(self.fig["industry", "Small"], {})   # one company is no yardstick
        self.assertAlmostEqual(sector["capex"], 0.035)
        self.assertNotIn("grade", sector)

    def test_the_strongest_measure_is_compared_with_the_same_one(self):
        base = {"share": 0.3, "rpo": 0.4, "deferred_revenue": 0.1}
        self.assertEqual(self.pair(company(share=0.26, advance=3), base), {"name": b.RECURRING_NAMES["share"], "me": 0.26, "them": 0.3})
        self.assertEqual(self.pair(company(share=0.42, rpo=206, advance=23), base), {"name": b.RECURRING_NAMES["rpo"], "me": 2.06, "them": 0.4})
        self.assertEqual(self.pair(company(advance=4), base), {"name": b.RECURRING_NAMES["deferred_revenue"], "me": 0.04, "them": 0.1})
        self.assertEqual(self.pair(company(share=0), base)["me"], 0)
        self.assertIsNone(self.pair(company(share=0.2))["them"])

    def test_nothing_reported_falls_back_to_the_industry(self):
        c = company()
        item = b.recurring(c["mix"], c["facts"], "Tools", {"grade": 1})
        self.assertEqual((item["grade"], item["rows"]), (1, [["Typical for its industry", "Some"]]))
        self.assertNotIn("pair", item)

    def test_grades_and_words_are_unchanged(self):
        c = company(share=0.17, rpo=258, advance=15)
        item = b.recurring(c["mix"], c["facts"], "Tools")
        self.assertEqual((item["grade"], item["rows"]), (2, [["Subscriptions and services", "17%"], ["Contracted backlog", "2.6× yearly sales"],
                                                            ["Paid in advance", "15% of yearly sales"]]))

    def test_capital(self):
        item = b.capital([{"revenue": 100, "capex": -2}, {"revenue": 100, "capex": 4}], {"capex": 0.05})
        self.assertEqual((item["grade"], item["pair"]["me"], item["pair"]["them"]), (2, 0.03, 0.05))
        self.assertNotIn("pair", b.capital([{"revenue": 100, "capex": None}]))


if __name__ == "__main__":
    unittest.main()
