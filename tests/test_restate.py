import unittest
from datetime import date

import forecast


def row(end, eps, ni, sh=None):
    return {"period_end": end, "eps_diluted": eps, "net_income": ni, "shares_out": sh}


class Restate(unittest.TestCase):
    def test_sandisk_after_its_split(self):
        r = forecast.restate([row("2026-07-03", 73.76, 11433e6, 148e6)], [(date(2026, 11, 30), 8.0)], 1138e6)[0]
        self.assertAlmostEqual(r["eps_diluted"], 9.22)
        self.assertEqual(r["shares_out"], 1184e6)

    def test_netflix_years_already_restated_stay(self):
        rows = [row("2025-12-31", 2.53, 10981e6, 4222e6), row("2023-12-31", 1.2, 5408e6, 432e6), row("2022-12-31", 9.95, 4492e6, 445e6), row("2022-12-31", -9.95, -4492e6)]
        a, b, c, d = forecast.restate(rows, [(date(2025, 11, 17), 10.0)], 4106e6)
        self.assertEqual((a["eps_diluted"], a["shares_out"]), (2.53, 4222e6))
        self.assertEqual((b["eps_diluted"], b["shares_out"]), (1.2, 4320e6))    # restated EPS, share count as first filed
        self.assertEqual((c["eps_diluted"], d["eps_diluted"]), (0.995, -0.995))

    def test_split_just_before_the_year_ended(self):
        r = forecast.restate([row("2025-12-31", 1.67, 1748e6, 208e6)], [(date(2025, 12, 18), 5.0)], 1038e6)[0]   # ServiceNow
        self.assertEqual((r["eps_diluted"], r["shares_out"]), (1.67, 1040e6))

    def test_reverse_split_and_nothing_known(self):
        r = forecast.restate([row("2025-12-31", -0.05, -50e6, 1000e6)], [(date(2026, 3, 1), 0.05)], 50e6)[0]
        self.assertEqual((r["eps_diluted"], r["shares_out"]), (-1.0, 50e6))
        self.assertEqual(forecast.restate([row("2025-12-31", None, None)], [(date(2026, 3, 1), 2.0)], 50e6)[0]["eps_diluted"], None)
        self.assertEqual(forecast.restate([row("2025-12-31", 1.0, 5e6)], [(date(2026, 3, 1), 2.0)], None)[0]["eps_diluted"], 1.0)


if __name__ == "__main__":
    unittest.main()
