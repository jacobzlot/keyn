import datetime
import unittest

import forecast

TODAY = datetime.date(2026, 12, 24)


def call(firm, days_ago, target):
    return {"firm": firm, "day": TODAY - datetime.timedelta(days=days_ago), "target": target}


class Revisions(unittest.TestCase):
    def test_same_firms_then_and_now(self):
        rows = [call("A", 200, 100.0), call("A", 10, 120.0), call("B", 150, 100.0), call("B", 20, 90.0), call("C", 100, 100.0)]
        self.assertEqual(forecast.revisions(rows, TODAY, 90), {"days": 90, "n": 3, "up": 1, "down": 1, "change": 0.0333})

    def test_new_firms_do_not_move_the_average(self):
        rows = [call(f, 200, 100.0) for f in "ABC"] + [call("New", 5, 500.0)]
        r = forecast.revisions(rows, TODAY, 90)
        self.assertEqual((r["n"], r["up"], r["down"], r["change"]), (3, 0, 0, 0.0))

    def test_expired_targets_are_left_out(self):
        rows = [call(f, 200, 100.0) for f in "ABC"] + [call("Old", 400, 10.0)]
        self.assertEqual(forecast.revisions(rows, TODAY, 90)["n"], 3)

    def test_calls_without_a_target_are_ignored(self):
        rows = [call(f, 200, 100.0) for f in "ABC"] + [call("A", 5, None)]
        self.assertEqual(forecast.revisions(rows, TODAY, 90)["change"], 0.0)

    def test_too_few_firms(self):
        self.assertIsNone(forecast.revisions([call("A", 200, 100.0), call("B", 200, 90.0)], TODAY, 90))
        self.assertIsNone(forecast.revisions([], TODAY, 365))


if __name__ == "__main__":
    unittest.main()
