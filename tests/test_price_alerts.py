"""
Price alerts (jobs/price_alerts.py): when one fires, which stocks are checked when, splits, the email.
And what the server accepts as a drawing (features/charts.py).
  python -m unittest discover tests
"""
import datetime as dt
import unittest
from zoneinfo import ZoneInfo

from features.charts import clean_shapes
from features.common import ApiError
from jobs import price_alerts as pa

NY = ZoneInfo("America/New_York")


def at(day, h, m=0):
    return dt.datetime.fromisoformat(day).replace(hour=h, minute=m, tzinfo=NY)


def quote(price, high, low, when, tz="America/New_York"):
    return {"regularMarketPrice": price, "regularMarketDayHigh": high, "regularMarketDayLow": low,
            "regularMarketTime": int(when.timestamp()), "exchangeTimezoneName": tz}


def alert(price, above, when, high0=None, low0=None):
    return {"price": price, "above": above, "quote_t": when.timestamp(), "high0": high0, "low0": low0}


class Crossed(unittest.TestCase):
    MON, TUE = "2026-12-28", "2026-12-29"

    def test_price_gets_there(self):
        a = alert(110, True, at(self.MON, 10), 105, 99)
        self.assertFalse(pa.crossed(a, quote(109.99, 109.99, 99, at(self.MON, 11))))
        self.assertTrue(pa.crossed(a, quote(110, 110, 99, at(self.MON, 11))))
        self.assertTrue(pa.crossed(a, quote(115, 116, 99, at(self.TUE, 10))))      # opened past it

    def test_below(self):
        a = alert(90, False, at(self.MON, 10), 105, 99)
        self.assertFalse(pa.crossed(a, quote(91, 105, 91, at(self.MON, 11))))
        self.assertTrue(pa.crossed(a, quote(89, 105, 89, at(self.MON, 11))))

    def test_touched_between_two_checks(self):
        self.assertTrue(pa.crossed(alert(110, True, at(self.MON, 10), 105, 99), quote(108, 110.5, 99, at(self.MON, 11))))
        self.assertTrue(pa.crossed(alert(90, False, at(self.MON, 10), 105, 99), quote(95, 105, 89.5, at(self.MON, 11))))

    def test_a_high_made_before_the_alert_does_not_count(self):
        a = alert(110, True, at(self.MON, 14), 112, 99)                              # it was at 112 in the morning
        self.assertFalse(pa.crossed(a, quote(107, 112, 99, at(self.MON, 15))))
        self.assertTrue(pa.crossed(a, quote(110.2, 112, 99, at(self.MON, 15))))
        self.assertTrue(pa.crossed(a, quote(107, 111, 99, at(self.TUE, 15))))      # the next day's high is new

    def test_set_before_the_open_against_fridays_quote(self):
        a = alert(110, True, at("2026-12-24", 13), 112, 99)
        self.assertFalse(pa.crossed(a, quote(107, 112, 99, at("2026-12-24", 13))))   # still the same quote
        self.assertTrue(pa.crossed(a, quote(107, 110, 99, at(self.MON, 10))))

    def test_unknown_first_high_counts_only_the_price_that_day(self):
        a = alert(110, True, at(self.MON, 10))
        self.assertFalse(pa.crossed(a, quote(107, 112, 99, at(self.MON, 11))))

    def test_no_price(self):
        self.assertFalse(pa.crossed(alert(90, False, at(self.MON, 10)), quote(0, None, None, at(self.TUE, 11))))
        self.assertFalse(pa.crossed(alert(90, False, at(self.MON, 10)), {"regularMarketTime": 1}))

    def test_days_are_the_exchanges_own(self):
        hk = ZoneInfo("Asia/Hong_Kong")
        a = alert(360, True, dt.datetime(2026, 12, 28, 15, 0, tzinfo=hk), 362, 350)
        self.assertTrue(pa.crossed(a, quote(355, 361, 350, dt.datetime(2026, 12, 29, 9, 31, tzinfo=hk), "Asia/Hong_Kong")))


class When(unittest.TestCase):
    ALL = ["AAPL", "BRK-B", "BTC-USD", "0700.HK", "^GSPC"]

    def test_everything_while_us_markets_trade(self):
        self.assertEqual(pa.due(self.ALL, at("2026-12-28", 9, 31)), self.ALL)
        self.assertEqual(pa.due(self.ALL, at("2026-12-28", 16, 10)), self.ALL)

    def test_the_rest_every_five_minutes(self):
        self.assertEqual(pa.due(self.ALL, at("2026-12-28", 20, 5)), ["BTC-USD", "0700.HK", "^GSPC"])
        self.assertEqual(pa.due(self.ALL, at("2026-12-28", 20, 6)), [])
        self.assertEqual(pa.due(self.ALL, at("2026-12-27", 12, 0)), ["BTC-USD", "0700.HK", "^GSPC"])   # a Sunday


class Splits(unittest.TestCase):
    def test_moves_with_the_price(self):
        d = dt.date
        s = [(d(2024, 6, 10), 10), (d(2027, 1, 5), 4), (d(2027, 3, 1), 0.5)]
        self.assertEqual(pa.after_splits(200, d(2026, 12, 28), s, d(2027, 1, 5)), (50, d(2027, 1, 5)))
        self.assertEqual(pa.after_splits(200, d(2026, 12, 28), s, d(2027, 1, 4)), (200, d(2026, 12, 28)))
        self.assertEqual(pa.after_splits(200, d(2026, 12, 28), s, d(2027, 4, 1)), (100, d(2027, 3, 1)))


class Email(unittest.TestCase):
    def test_one(self):
        m = pa.message([(1, "NVDA", 150.0, True, "USD")], "https://keyn.test")
        self.assertEqual(m["subject"], "NVDA rose to $150.00")
        self.assertIn("https://keyn.test/stock.html?s=NVDA&chart=1#technicals", m["text"])

    def test_many_and_no_site(self):
        m = pa.message([(1, "NVDA", 150.0, True, "USD"), (2, "0700.HK", 350.5, False, "HKD"), (3, "X-USD", 0.01234, False, "SEK")])
        self.assertEqual(m["subject"], "3 of your price alerts were reached")
        self.assertIn("0700.HK fell to HK$350.50", m["text"])
        self.assertIn("X-USD fell to 0.01234 SEK", m["text"])
        self.assertNotIn("href", m["html"])


class Drawings(unittest.TestCase):
    P = [{"t": 1, "v": 2.5}, {"t": 2, "v": 3}]

    def test_keeps_what_the_chart_uses(self):
        out = clean_shapes([{"k": "trend", "p": [{**q, "x": 1} for q in self.P], "c": "#60a5fa", "w": 3, "d": 1, "evil": "<b>"},
                            {"k": "text", "p": self.P[:1], "c": "red;", "w": 99, "txt": "a\nb" + "c" * 200}])
        self.assertEqual(out[0], {"k": "trend", "p": self.P, "c": "#60a5fa", "w": 3, "d": 1})
        self.assertEqual((out[1]["c"], out[1]["w"], out[1]["d"], len(out[1]["txt"]), out[1]["txt"][:3]), ("#b794ff", 2, 0, 120, "abc"))

    def test_refuses_the_rest(self):
        for bad in ("x", [1], [{"k": "nope", "p": self.P}], [{"k": ["trend"], "p": self.P}], [{"k": "trend", "p": self.P[:1]}],
                    [{"k": "hline", "p": [{"t": 1, "v": float("nan")}]}], [{"k": "hline", "p": [{"t": True, "v": 1}]}],
                    [{"k": "hline", "p": self.P[:1]}] * 201, [{"k": "brush", "p": self.P[:1] * 1501}], [{"k": "brush", "p": self.P[:1] * 1400}] * 9):
            with self.assertRaises(ApiError):
                clean_shapes(bad)


if __name__ == "__main__":
    unittest.main()
