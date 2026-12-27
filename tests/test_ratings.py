"""
Scoring of analyst calls (features/ratings.py) on small made-up price series. No database or network:
  python -m unittest discover tests
"""
import datetime
import unittest

from features import ratings
from features.ratings import Series, in_todays_shares, measure, score_firms, score_users

D = datetime.date
TODAY = D(2026, 12, 22)


def closes(first, last, start=100.0, step=0.0, skip=()):
    """[(day, close, adj_close)] for every weekday from first to last, the close moving by step a day."""
    out, day, px = [], first, start
    while day <= last:
        if day.weekday() < 5 and day not in skip:
            out.append((day, px, px))
            px += step
        day += datetime.timedelta(days=1)
    return out


def call(day, rating="buy", target=None, price_at=None, horizon=365):
    at = datetime.datetime(day.year, day.month, day.day, 14, tzinfo=datetime.timezone.utc)
    return {"rating": rating, "created_at": at, "horizon_days": horizon, "price_at": price_at, "price_target": target}


class FakeConn:
    """Answers the queries score_firms and score_users make. splits: price_long; profile: company_profile."""

    def __init__(self, actions=(), prices=None, splits=None, profile=None, members=()):
        self.actions, self.prices, self.members = actions, prices or {}, members
        self.splits, self.profile = splits or {}, profile or {}

    def execute(self, sql, params=()):
        if "FROM analyst_actions" in sql:
            rows = self.actions
        elif "FROM ratings" in sql:
            rows = self.members
        elif "INSERT INTO rating_outcomes" in sql:
            rows = []
        elif "price_long" in sql:
            rows = [(s, self.splits.get(s), *self.profile.get(s, (None, None)))
                    for s in params[0] if s in self.splits or s in self.profile]
        elif "FROM price_daily" in sql:
            syms, since = params
            rows = [(s, *r) for s in sorted(syms) for r in self.prices.get(s, ()) if r[0] >= since]
        else:
            raise AssertionError(sql)
        return type("Rows", (list,), {"fetchall": lambda self: list(self)})(rows)


def action(firm, sym, day, grade="Buy", target=None):
    return (firm, sym, grade, target, call(day)["created_at"])


class CallBeforeHistory(unittest.TestCase):
    stock = Series(closes(D(2024, 12, 23), TODAY, step=0.1))
    full = Series(closes(D(2023, 1, 2), TODAY))

    def test_not_measured(self):
        # the reported case: a July 2024 call was measured from the first close in December
        self.assertIsNone(measure(call(D(2024, 7, 5)), self.stock, self.stock, TODAY))

    def test_either_series_starting_late_is_enough(self):
        self.assertIsNone(measure(call(D(2024, 7, 5)), self.stock, self.full, TODAY))
        self.assertIsNone(measure(call(D(2024, 7, 5)), self.full, self.stock, TODAY))
        self.assertIsNotNone(measure(call(D(2024, 7, 5)), self.full, self.full, TODAY))

    def test_listed_but_not_scored(self):
        conn = FakeConn([action("Old & New", "AAA", D(2024, 7, 5), target=101),
                         action("Old & New", "BBB", D(2025, 3, 3), target=101),
                         action("Only Old", "AAA", D(2024, 7, 5))],
                        {"AAA": closes(D(2024, 12, 23), TODAY, step=0.1),
                         "BBB": closes(D(2024, 12, 23), TODAY, step=0.1),
                         "SPY": closes(D(2024, 12, 23), TODAY)})
        out = score_firms(conn, TODAY)
        self.assertEqual((out["Old & New"]["ratings"], out["Old & New"]["scored"], out["Old & New"]["targets"]), (2, 1, 1))
        self.assertEqual((out["Only Old"]["ratings"], out["Only Old"]["scored"], out["Only Old"]["score"]), (1, 0, None))


class CallOnAClosedDay(unittest.TestCase):
    def test_weekend_starts_at_mondays_close(self):
        s = Series(closes(D(2025, 1, 6), D(2025, 1, 31)) + closes(D(2025, 2, 3), TODAY, start=200))
        flat = Series(closes(D(2025, 1, 6), TODAY))
        o = measure(call(D(2025, 2, 1)), s, flat, TODAY)     # Saturday
        self.assertAlmostEqual(o["ret"], 0)                  # from Monday's 200, not Friday's 100

    def test_weekend_right_before_the_first_close(self):
        s = Series(closes(D(2025, 1, 6), TODAY, step=1))      # Monday
        for day in (D(2025, 1, 4), D(2025, 1, 5)):
            self.assertTrue(measure(call(day), s, s, TODAY)["scored"], day)

    def test_long_weekend_right_before_the_first_close(self):
        s = Series(closes(D(2025, 5, 27), TODAY))             # Tuesday after Memorial Day
        self.assertTrue(measure(call(D(2025, 5, 23)), s, s, TODAY)["scored"])

    def test_more_than_a_few_days_is_too_early(self):
        s = Series(closes(D(2025, 1, 6), TODAY))
        self.assertIsNotNone(measure(call(D(2025, 1, 1)), s, s, TODAY))
        self.assertIsNone(measure(call(D(2024, 12, 31)), s, s, TODAY))


class NewListing(unittest.TestCase):
    listed = D(2026, 10, 1)                                   # Thursday
    stock = Series(closes(listed, TODAY, start=50, step=0.5))
    spy = Series(closes(D(2024, 12, 23), TODAY))

    def test_firm_call_after_listing(self):
        o = measure(call(D(2026, 10, 26)), self.stock, self.spy, TODAY)
        i = self.stock.days.index(D(2026, 10, 26))
        self.assertAlmostEqual(o["ret"], self.stock.raw[-1] / self.stock.raw[i] - 1)
        self.assertTrue(o["scored"] and o["success"])

    def test_firm_call_long_before_listing(self):
        self.assertIsNone(measure(call(D(2026, 9, 1)), self.stock, self.spy, TODAY))

    def test_member_rating_on_the_first_day(self):
        o = measure(call(self.listed, price_at=40.0, target=60.0), self.stock, self.spy, TODAY)
        self.assertAlmostEqual(o["ret"], self.stock.raw[-1] / 40 - 1)     # from the price when posted
        self.assertTrue(o["scored"] and o["success"] and o["target_hit"])

    def test_member_rating_with_only_a_week_of_closes(self):
        # rescore_user and theses.tracking load closes from 7 days before the rating
        day = D(2026, 10, 12)
        window = [r for r in closes(self.listed, TODAY, start=50, step=0.5) if r[0] >= day - datetime.timedelta(days=7)]
        full = measure(call(day, "sell", price_at=54.0), self.stock, self.spy, TODAY)
        self.assertEqual(measure(call(day, "sell", price_at=54.0), Series(window), self.spy, TODAY), full)

    def test_member_rating_posted_today(self):
        s = Series(closes(TODAY, TODAY, start=50))
        o = measure(call(TODAY, price_at=50.0), s, self.spy, TODAY)
        self.assertEqual((o["ret"], o["scored"]), (0, False))              # tracked, too new to count
        self.assertIsNone(measure(call(TODAY, price_at=50.0), None, self.spy, TODAY))


class CallBeforeASplit(unittest.TestCase):
    """Closes are in today's shares, targets as published."""
    split = D(2025, 6, 10)

    def hits(self, day, target, ratio="10:1", grade="Buy", start=100.0, step=0.1):
        conn = FakeConn([action("Firm", "AAA", day, grade, target)],
                        {"AAA": closes(D(2024, 12, 23), TODAY, start, step), "SPY": closes(D(2024, 12, 23), TODAY)},
                        {"AAA": [[self.split.isoformat(), ratio]]})
        out = score_firms(conn, TODAY)["Firm"]
        return out["target_hits"], out["targets"]

    def test_target_is_converted(self):
        self.assertEqual(self.hits(D(2025, 3, 3), 1200), (1, 1))      # $120 in today's shares: reached
        self.assertEqual(self.hits(D(2025, 3, 3), 2000), (0, 1))      # $200: not reached

    def test_sell_target_is_converted(self):
        self.assertEqual(self.hits(D(2025, 3, 3), 900, grade="Sell", step=-0.1), (1, 1))
        self.assertEqual(self.hits(D(2025, 3, 3), 500, grade="Sell", step=-0.1), (0, 1))

    def test_reverse_split(self):
        self.assertEqual(self.hits(D(2025, 3, 3), 12, "1:10"), (1, 1))   # $120 in today's shares
        self.assertEqual(self.hits(D(2025, 3, 3), 20, "1:10"), (0, 1))

    def test_call_on_or_after_the_split_is_left_alone(self):
        for day in (self.split, D(2025, 7, 1)):
            self.assertEqual(self.hits(day, 120), (1, 1), day)
            self.assertEqual(self.hits(day, 1200), (0, 1), day)


class MemberRatingBeforeASplit(unittest.TestCase):
    split = D(2026, 9, 15)
    at = datetime.datetime(2026, 7, 1, 15, tzinfo=datetime.timezone.utc)
    splits = [(split, 10.0)]
    spy = Series(closes(D(2024, 12, 23), TODAY))

    def rating(self, at=None, **kw):
        return {"rating": "buy", "created_at": at or self.at, "horizon_days": 365, "price_at": 100.0, "price_target": 120.0, **kw}

    def test_flat_price_is_a_zero_return(self):
        s = Series(closes(D(2024, 12, 23), TODAY, start=10))
        o = measure(in_todays_shares(self.rating(), self.splits), s, self.spy, TODAY)
        self.assertAlmostEqual(o["ret"], 0)
        self.assertFalse(o["target_hit"])

    def test_target_and_reverse_split(self):
        s = Series(closes(D(2024, 12, 23), D(2026, 7, 1), start=10) + closes(D(2026, 7, 2), TODAY, start=12.5))
        o = measure(in_todays_shares(self.rating(), self.splits), s, self.spy, TODAY)
        self.assertAlmostEqual(o["ret"], 0.25)
        self.assertTrue(o["target_hit"])
        r = in_todays_shares(self.rating(price_at=1.0, price_target=None), [(self.split, 0.1)])
        self.assertAlmostEqual(r["price_at"], 10)
        self.assertIsNone(r["price_target"])

    def test_return_is_right_before_the_closes_are_refetched(self):
        s = Series(closes(D(2024, 12, 23), D(2026, 9, 14), start=100) + closes(self.split, TODAY, start=10))
        o = measure(in_todays_shares(self.rating(), self.splits), s, self.spy, TODAY)
        self.assertAlmostEqual(o["ret"], 0)

    def test_split_day_is_new_yorks(self):
        utc = lambda *a: datetime.datetime(*a, tzinfo=datetime.timezone.utc)
        evening_before, split_day = self.rating(utc(2026, 9, 15, 1)), self.rating(utc(2026, 9, 15, 15))
        self.assertAlmostEqual(in_todays_shares(evening_before, self.splits)["price_at"], 10)
        self.assertEqual(in_todays_shares(split_day, self.splits)["price_at"], 100)

    def test_score_users_converts(self):
        conn = FakeConn(members=[(1, "u", "AAA", "buy", 120.0, 365, 100.0, self.at)], profile={"AAA": (self.split, "10:1")},
                        prices={"AAA": closes(D(2024, 12, 23), TODAY, start=10), "SPY": closes(D(2024, 12, 23), TODAY)})
        self.assertAlmostEqual(score_users(conn, today=TODAY)["u"]["avg_excess"], 0)


class LoadSplits(unittest.TestCase):
    def test_company_profile_fills_in_for_price_long(self):
        conn = FakeConn(profile={"AAA": (D(2025, 6, 10), "10:1"), "BBB": (D(2025, 6, 10), None)})
        self.assertEqual(ratings.load_splits(conn, ["AAA", "BBB"]), {"AAA": [(D(2025, 6, 10), 10.0)]})
        conn = FakeConn(splits={"AAA": [["2025-06-10", "10:1"]]}, profile={"AAA": (D(2025, 6, 10), "10:1")})
        self.assertEqual(ratings.load_splits(conn, ["AAA"]), {"AAA": [(D(2025, 6, 10), 10.0)]})   # counted once

    def test_parses_ratios(self):
        conn = FakeConn([], {}, {"AAA": [["2025-06-10", "10:1"], ["2020-08-31", "4:1"]]})
        self.assertEqual(ratings.load_splits(conn, ["AAA", "BBB"]),
                         {"AAA": [(D(2020, 8, 31), 4.0), (D(2025, 6, 10), 10.0)]})


class KScore(unittest.TestCase):
    def test_percentile_as_0_to_100(self):
        self.assertEqual([ratings.k_score(p) for p in (None, 1.0, 0.875, 0.694, 0.695, 0.0)], [None, 100, 88, 69, 70, 0])


class FirmPage(unittest.TestCase):
    """/api/firm measures one page of calls at a time; the result must match what the nightly scores use."""
    prices = {"AAA": closes(D(2024, 12, 23), TODAY, step=0.1), "SPY": closes(D(2024, 12, 23), TODAY)}

    def test_page_matches_the_scores(self):
        acts = [action("Firm ", "AAA", D(2025, 2, 3), target=130), action("Firm ", "AAA", D(2025, 6, 2), "Sell")]
        conn = FakeConn(acts, self.prices)
        items = ratings.firm_items(acts)
        nxt = ratings._closers(items, lambda i: i["firm"])
        first = ratings.measure_firm_items(conn, items[:1], nxt, TODAY)[0]    # without the call that replaced it
        self.assertEqual((first["closed"], first["end_day"], first["success"]), (True, D(2025, 6, 2), True))
        self.assertAlmostEqual(first["start_price"], dict((d, c) for d, c, _ in self.prices["AAA"])[D(2025, 2, 3)])
        self.assertEqual((score_firms(conn, TODAY)["Firm"]["scored"], score_firms(conn, TODAY)["Firm"]["success_rate"]), (2, 0.5))

    def test_unknown_grades_are_left_out(self):
        self.assertEqual(ratings.firm_items([action("Firm", "AAA", D(2025, 2, 3), "Not Rated"), action("", "AAA", D(2025, 2, 3))]), [])


class ActiveFirms(unittest.TestCase):
    """Only firms with a call in the last three months are ranked; the others keep their K score."""

    def saved(self, firms, users=()):
        out = {}

        class Conn:
            def execute(self, sql, params=()):
                if "INSERT" in sql:
                    out[params[1]] = dict(rank=params[10], user_rank=params[11], percentile=params[12], last_call=params[13])
        agg = lambda score, last=None, scored=9: {**ratings.aggregate([]), "scored": scored, "score": score, **({"last_call": last, "detail": None} if last else {})}
        ratings.save_scores(Conn(), {u: agg(s) for u, s in users}, {f: agg(*a) for f, a in firms.items()})
        return out

    def test_quiet_firms_leave_no_gap(self):
        r = self.saved({"Quiet": (.9, D(2025, 3, 31)), "Busy": (.5, D(2026, 12, 9)), "Edge": (.1, D(2026, 9, 8)), "Gone": (.05, D(2026, 9, 7))},
                       users=[("me", .3)])
        self.assertEqual([r[k]["rank"] for k in ("Quiet", "Busy", "me", "Edge", "Gone")], [None, 1, 2, 3, None])
        self.assertEqual((r["me"]["user_rank"], r["Quiet"]["percentile"], r["Busy"]["percentile"]), (1, 1, .8))

    def test_too_few_calls_is_still_unranked(self):
        r = self.saved({"New": (.9, D(2026, 12, 9), 4)})
        self.assertEqual((r["New"]["rank"], r["New"]["percentile"]), (None, None))

    def test_how_calls_turned_out(self):
        item = lambda s: {"symbol": s, "rating": "buy", "created_at": call(D(2026, 1, 5))["created_at"]}
        pair = lambda s, e, scored=True: (item(s), {"scored": scored, "excess": e})
        d = ratings.turned_out([pair("A", 2.5), pair("B", .001), pair("C", -.001), pair("D", -.9), pair("E", .45), pair("F", 9, False), (item("G"), None)])
        self.assertEqual(d["spread"], [1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1])
        self.assertEqual((d["best"]["symbol"], d["best"]["excess"], d["worst"]["symbol"]), ("A", 250.0, "D"))
        self.assertIsNone(ratings.turned_out([pair("F", 9, False)]))
        self.assertIsNone(ratings.turned_out([pair("A", .2)])["worst"])


if __name__ == "__main__":
    unittest.main()
