"""
The moat's four edges and its direction, each against the industry (moat_score.py).
  python -m unittest discover tests
"""
import datetime
import unittest

import moat_score

YEAR = datetime.date.today().year


def company(revenue, growth=1.1, rpo=None, dips=0, ahead=0, filed=None):
    """Ten years of results; the last `dips` years before the latest fall. ahead: years reported before the others.
    filed: the sales its filing states in dollars, when the yearly figures are in another currency."""
    revs = [revenue / growth ** (9 - i) for i in range(10)]
    for i in range(dips):
        revs[2 * i + 1] = revs[2 * i] * 0.9
    hist = [{"fiscal_year": YEAR - 10 + i + ahead, "period_end": datetime.date(YEAR - 10 + i + ahead, 12, 31), "revenue": r,
             "gross_profit": r * .5, "operating_income": r * .2, "net_income": r * .15, "income_tax": r * .04,
             "total_assets": r, "current_liabilities": r * .2, "cash": r * .1, "equity": r * .5}
            for i, r in enumerate(revs)]
    return moat_score.stats(hist, False, {"revenue": filed or revenue, "rpo": rpo})


def edges(companies):
    meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD"} for k in companies}
    res, _, _ = moat_score.score_all(companies, meta)
    return {k: {s["key"]: s["pair"] for s in r["sources"]} for k, r in res.items()}


class Pairs(unittest.TestCase):
    def test_figures_behind_the_graphs(self):
        cos = {i: company(100 * i) for i in range(1, 11)}
        meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD"} for k in cos}
        r = moat_score.score_all(cos, meta)[0][10]
        self.assertEqual({(round(x["gm_ind"], 6), round(x["om_ind"], 6)) for x in r["series"]}, {(0.5, 0.2)})
        scale = next(s for s in r["sources"] if s["key"] == "scale")
        self.assertEqual([c for c, _ in scale["top"]], [10, 9, 8, 7, 6, 5])
        self.assertAlmostEqual(scale["top"][0][1], scale["share"])
        self.assertAlmostEqual(scale["top"][1][1], 9 / 55)

    def test_signed_ahead_against_those_that_report_it(self):
        e = edges({**{i: company(100, rpo=10 * i) for i in range(1, 6)}, **{i: company(100) for i in range(6, 11)}})
        self.assertAlmostEqual(e[5]["lockin"]["me"], 0.5)
        self.assertAlmostEqual(e[5]["lockin"]["them"], 0.3)   # the median of 10% to 50%; the silent five don't count as 0

    def test_years_sales_grew_when_nothing_is_signed_ahead(self):
        e = edges({**{i: company(100) for i in range(1, 9)}, 9: company(100, dips=3)})
        self.assertAlmostEqual(e[9]["lockin"]["me"], 6 / 9)
        self.assertEqual(e[9]["lockin"]["them"], 1)

    def test_too_few_report_it(self):
        e = edges({1: company(100, rpo=40), **{i: company(100) for i in range(2, 10)}})
        self.assertAlmostEqual(e[1]["lockin"]["me"], 0.4)
        self.assertIsNone(e[1]["lockin"]["them"])

    def test_scale_against_an_equal_split(self):
        e = edges({1: company(1100), **{i: company(100) for i in range(2, 11)}})
        self.assertAlmostEqual(e[1]["scale"]["me"], 0.55)
        self.assertAlmostEqual(e[1]["scale"]["them"], 0.1)

    def test_every_edge_has_both_bars(self):
        for pairs in edges({i: company(100 + i, rpo=i) for i in range(1, 11)}).values():
            self.assertEqual(set(pairs), {"pricing", "cost", "lockin", "scale"})
            self.assertTrue(all(p["me"] is not None and p["them"] is not None for p in pairs.values()))


class EarlyReporters(unittest.TestCase):
    """Ten equal companies; five have reported a year the others haven't."""
    def setUp(self):
        self.companies = {i: company(100, growth=1, ahead=int(i <= 5)) for i in range(1, 11)}

    def test_first_to_report_do_not_look_bigger(self):
        e = edges(self.companies)
        for i in (1, 10):   # one that has reported the newest year, one that hasn't
            self.assertAlmostEqual(e[i]["scale"]["me"], 0.1)
            self.assertAlmostEqual(e[i]["scale"]["them"], 0.1)

    def test_no_false_jump_in_the_yearly_share(self):
        meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD"} for k in self.companies}
        nums = {n["key"]: n for n in moat_score.score_all(self.companies, meta)[0][1]["direction"]["nums"]}
        self.assertEqual({round(y["v"], 6) for y in nums["share"]["years"]}, {0.1})
        self.assertEqual(nums["share"]["move"], 0)

    def test_margins_come_only_from_years_reported(self):
        meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD"} for k in self.companies}
        ctx = moat_score.industry_context(self.companies, meta)["Tools"]
        self.assertAlmostEqual(ctx["med"][YEAR]["gm"], 0.5)
        self.assertEqual(ctx["n"][YEAR], 10)

    def test_other_currencies_stay_out(self):
        meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD" if k < 10 else "JPY"} for k in self.companies}
        self.assertEqual(moat_score.industry_context(self.companies, meta)["Tools"]["n"][YEAR], 9)


class WhoCounts(unittest.TestCase):
    """Whose sales make up the industry total, beside ten companies selling $100 each."""
    TEN = {i: company(100, growth=1) for i in range(1, 11)}

    def score(self, other, currency="USD"):
        meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD"} for k in (*self.TEN, 11)}
        meta[11]["currency"] = currency
        return moat_score.score_all({**self.TEN, 11: other}, meta)

    def shares(self, res, k):
        return next((n["years"] for n in res[k]["direction"]["nums"] if n["key"] == "share"), None)

    def test_a_company_that_stopped_reporting_drops_out(self):
        for gone, total in ((-2, 1000), (-1, 1500)):   # no report for 2 years: out; one year late: still counted
            _, ctx, _ = self.score(company(500, growth=1, ahead=gone))
            self.assertAlmostEqual(ctx["Tools"]["rev"][YEAR - 1], total)

    def test_pesos_labelled_dollars_stay_out(self):
        res, ctx, _ = self.score(company(9000, growth=1, filed=500))
        self.assertAlmostEqual(ctx["Tools"]["rev"][YEAR - 1], 1000)
        self.assertAlmostEqual(self.shares(res, 1)[-1]["v"], 0.1)
        self.assertIsNone(self.shares(res, 11))

    def test_no_share_for_a_company_in_another_currency(self):
        res, _, _ = self.score(company(9000, growth=1), "CLP")
        self.assertIsNone(self.shares(res, 11))
        self.assertEqual({n["key"] for n in res[11]["direction"]["nums"]}, {"ret", "gm"})

    def test_fast_growth_is_not_another_currency(self):
        _, ctx, _ = self.score(company(500, growth=2))
        self.assertAlmostEqual(ctx["Tools"]["rev"][YEAR - 1], 1500)


class Direction(unittest.TestCase):
    def test_all_six_years_and_the_same_averages(self):
        companies = {**{i: company(100) for i in range(1, 10)}, 10: company(900, growth=1.3)}
        meta = {k: {"industry": "Tools", "sector": "Industrials", "currency": "USD"} for k in companies}
        nums = {n["key"]: n for n in moat_score.score_all(companies, meta)[0][10]["direction"]["nums"]}
        self.assertEqual(set(nums), {"ret", "gm", "share"})
        for n in nums.values():
            self.assertEqual([y["fy"] for y in n["years"]], list(range(YEAR - 6, YEAR)))
        v = [y["v"] for y in nums["ret"]["years"]]
        self.assertAlmostEqual(nums["ret"]["then"], sum(v[:3]) / 3)
        self.assertAlmostEqual(nums["ret"]["now"], sum(v[3:]) / 3)
        self.assertEqual((nums["share"]["then"], nums["share"]["now"]),
                         (nums["share"]["years"][2]["v"], nums["share"]["years"][5]["v"]))


if __name__ == "__main__":
    unittest.main()
