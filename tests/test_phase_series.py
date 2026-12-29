"""The yearly cash figures behind "What do they do with the cash?" (phase_score.series)."""
import unittest

import phase_score


def year(fy, **k):
    return dict({"fiscal_year": fy, "period_end": f"{fy}-12-31", "revenue": 100.0, "net_income": 10.0}, **k)


class CashUse(unittest.TestCase):
    def test_share_counts_filed_in_millions(self):
        w = phase_score.whole_shares
        self.assertEqual(w([765e6, 750e6, 751.8, None, 717.8]), [765e6, 750e6, 751.8e6, None, 717.8e6])   # McDonald's
        self.assertEqual(w([1.45e6, 1441e6, 1429e6]), [1450e6, 1441e6, 1429e6])      # Royal Bank: thousands
        self.assertEqual(w([700e6, 710e9, 720e6]), [700e6, 710e6, 720e6])            # one year too big
        self.assertEqual(w([117e6, 196e6, 2400e6]), [117e6, 196e6, 2400e6])          # real growth stays
        self.assertEqual(w([None, 5.0]), [None, 5.0])

    def test_splits_of_shares_listed_abroad(self):
        f = phase_score.level_splits
        self.assertEqual(f([2995.0, 2919.0, None, 13995.0, 13976.0], [1] * 5), [14975.0, 14595.0, None, 13995.0, 13976.0])   # Toyota
        self.assertEqual(f([25380.0, 25374.0, 2537.0], [1] * 3), [2538.0, 2537.4, 2537.0])   # Mizuho, ten into one
        self.assertEqual(f([600.0, 100.0, 602.0], [-1, 1, 1]), [600.0, 600.0, 602.0])        # one year alone is off
        self.assertEqual(f([100.0, 300.0], [-1, 1]), [100.0, 300.0])     # new shares sold by a company losing money
        self.assertEqual(f([100.0, 170.0], [1, 1]), [100.0, 170.0])      # a merger

    def test_sales_profit_and_shares(self):
        rows = phase_score.series([year(2021), year(2022, shares_diluted=2100.0),
                                   year(2023, shares_diluted=2000.0, revenue=200.0, operating_income=50.0, net_income=30.0, rnd=20.0)], False)
        self.assertEqual([r["shares"] for r in rows], [None, 2100.0, 2000.0])
        self.assertEqual((rows[-1]["revenue"], rows[-1]["profit"], rows[-1]["margin"]), (200.0, 50.0, 0.25))
        self.assertEqual([r["rnd"] for r in rows], [None, None, 20.0])

    def test_debt_change_is_from_one_year_end_to_the_next(self):
        rows = phase_score.series([year(2021, total_debt=50.0), year(2022, total_debt=30.0), year(2023, total_debt=45.0)], False)
        self.assertEqual([r["debt_change"] for r in rows], [None, -20.0, 15.0])

    def test_debt_unknown_on_either_side_is_unknown(self):
        rows = phase_score.series([year(2021), year(2022, total_debt=30.0), year(2023)], False)
        self.assertEqual([r["debt_change"] for r in rows], [None, None, None])

    def test_capex_counts_as_money_spent_whatever_its_sign(self):
        rows = phase_score.series([year(2022, op_cash_flow=40.0, capex=-15.0), year(2023, op_cash_flow=-5.0, capex=15.0)], False)
        self.assertEqual([(r["ocf"], r["capex"]) for r in rows], [(40.0, 15.0), (-5.0, 15.0)])

    def test_banks_have_no_split(self):
        r = phase_score.series([year(2022, total_debt=9.0), year(2023, op_cash_flow=40.0, capex=1.0, total_debt=5.0)], True)[-1]
        self.assertEqual((r["ocf"], r["capex"], r["debt_change"]), (None, None, None))


if __name__ == "__main__":
    unittest.main()
