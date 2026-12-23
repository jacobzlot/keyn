import datetime
import unittest
from zoneinfo import ZoneInfo

import money_flow

NY = ZoneInfo("America/New_York")


def bars(day, closes, vol=1000, first=100.0, start=(9, 30)):
    t0 = datetime.datetime(2026, 12, day, *start, tzinfo=NY)
    ts = [int((t0 + datetime.timedelta(minutes=5 * i)).timestamp()) for i in range(len(closes))]
    return ts, [first] + closes[:-1], closes, [vol] * len(closes)


class MoneyFlow(unittest.TestCase):
    def net(self, x):
        return (x["in"] - x["out"]) / (x["in"] + x["out"])

    def test_rising_day_is_money_in_and_the_total_is_what_traded(self):
        up, dn = bars(1, [100 + i / 10 for i in range(1, 40)]), bars(2, [100 - i / 10 for i in range(1, 40)])
        a, b = money_flow.by_day(*[x + y for x, y in zip(up, dn)])
        self.assertEqual((a["d"], b["d"]), ("2026-12-01", "2026-12-02"))
        self.assertGreater(self.net(a), 0.4)
        self.assertLess(self.net(b), -0.4)
        self.assertAlmostEqual(a["in"] + a["out"], sum(c * 1000 for c in up[2]), delta=2)

    def test_a_flat_day_is_half_and_half(self):
        d = money_flow.by_day(*bars(1, [100.0] * 30))
        self.assertAlmostEqual(self.net(d[0]), 0)

    def test_one_huge_auction_does_not_decide_the_day(self):
        ts, o, c, v = bars(1, [100 + (0.1 if i % 2 else 0) for i in range(60)])
        c[-1], v[-1] = 101.0, 500_000
        self.assertLess(abs(self.net(money_flow.by_day(ts, o, c, v)[0])), 0.05)

    def test_jump_overnight_and_trading_outside_hours_are_left_out(self):
        a, b, pre = bars(1, [100.0] * 20), bars(2, [150.0] * 20, first=150.0), bars(2, [120.0] * 5, start=(8, 0))
        d = money_flow.by_day(*[x + z + y for x, z, y in zip(a, pre, b)])
        self.assertAlmostEqual(self.net(d[1]), 0)
        self.assertAlmostEqual(d[1]["in"] + d[1]["out"], 150 * 1000 * 20, delta=2)

    def test_nothing_traded(self):
        self.assertEqual(money_flow.by_day([], [], [], []), [])
        self.assertEqual(money_flow.by_day(*bars(1, [100.0] * 5, vol=0)), [])


if __name__ == "__main__":
    unittest.main()
