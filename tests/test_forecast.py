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


def test_firm_carries_its_earlier_calls():
    """The latest call from the past year, with up to three before it, newest first, however old."""
    def act(firm, day, grade, target, was=None, action="main"):
        return {"firm": firm, "graded_at": datetime.datetime.fromisoformat(day + "T15:00:00+00:00"), "action": action,
                "from_grade": was, "to_grade": grade, "pt_prior": None, "pt_current": target}
    today = datetime.date(2026, 12, 24)
    days = [today - datetime.timedelta(days=k) for k in range(900, -1, -1)]
    acts = [act("A", d, g, t) for d, g, t in (("2024-09-01", "Hold", 90.0), ("2025-01-10", "Hold", 95.0), ("2025-06-10", "Buy", 120.0),
                                              ("2026-02-10", "Buy", 130.0), ("2026-11-10", "Buy", 110.0))]
    acts += [act("B", "2026-12-01", "Neutral", None), act("OLD", "2025-03-01", "Buy", 100.0)]
    rows = forecast.clean_actions(acts, days, [100.0] * len(days), [])
    rate = lambda g: {"Buy": "buy", "Hold": "hold", "Neutral": "hold"}.get(g)
    b, a = forecast.firms_now(rows, {}, rate, today)
    assert (b["firm"], b["target"], b["before"]) == ("B", None, [])
    assert (a["firm"], a["target"], a["prior"]) == ("A", 110.0, 130.0)
    assert [(c["at"][:10], c["rating"], c["target"], c["prior"]) for c in a["before"]] == [
        ("2026-02-10", "buy", 130.0, 120.0), ("2025-06-10", "buy", 120.0, 95.0), ("2025-01-10", "hold", 95.0, 90.0)]


def test_target_before_a_call():
    """What the firm said before, also when a call is missing from the list or a split came in between."""
    day = datetime.date(2026, 12, 24)
    days = [day - datetime.timedelta(days=k) for k in range(500, -1, -1)]
    act = lambda firm, d, new, was: {"firm": firm, "graded_at": datetime.datetime.fromisoformat(d + "T15:00:00+00:00"), "action": "main",
                                     "from_grade": "Buy", "to_grade": "Buy", "pt_prior": was, "pt_current": new}
    prior = lambda acts, price, splits: forecast.clean_actions(acts, days, [price] * len(days), splits)[-1]["prior"]
    assert prior([act("J", "2026-07-01", 320.0, None), act("J", "2026-12-01", 360.0, 365.0)], 310.0, []) == 365.0
    split = [(datetime.date(2026, 11, 23), 8.0)]
    old = act("J", "2026-01-10", 235.0, None)   # $29.38 in today's shares, almost a year old
    assert prior([old, act("J", "2026-12-08", 281.0, 2250.0)], 87.0, split) == 281.0     # only the split
    assert prior([old, act("J", "2026-11-24", 175.0, 200.0)], 87.0, split) == 200.0      # already after the split
    assert prior([old, act("J", "2026-11-24", 175.0, None)], 87.0, split) == 235 / 8     # nothing quoted: its own last one
    assert prior([act("J", "2026-10-30", 1400.0, 1600.0)], 87.0, split) == 200.0         # both from before it


if __name__ == "__main__":
    unittest.main()
