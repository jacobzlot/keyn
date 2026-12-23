"""The day's change must be measured from the last session's close, also when Yahoo's daily list lacks it."""
import os
import unittest
from unittest import mock

os.environ.setdefault("KEYN_ROLE", "web")
import app

DAY = 86400
T0 = 20000 * DAY + 52200   # 14:30 UTC


def reply(closes, **meta):
    n = len(closes)
    return {"chart": {"result": [{"meta": {"regularMarketPrice": 85.5, "regularMarketTime": T0 + (n - 1) * DAY + 600, "gmtoffset": -18000, **meta},
                                  "timestamp": [T0 + i * DAY for i in range(n)], "indicators": {"quote": [{"close": closes}]}}]}}


class Quote(unittest.TestCase):
    def quote(self, five, one=None):
        def get(path, params, **k):
            if params["range"] == "5d":
                return five
            if one is None:
                raise RuntimeError("down")
            return one
        with mock.patch.object(app, "yahoo_get", side_effect=get) as m:
            return app._fetch_quote("X"), m.call_count

    def test_last_close(self):
        q, calls = self.quote(reply([92.0, 91.85, 86.34, 85.5], chartPreviousClose=99.0))
        self.assertEqual((q["prevClose"], calls), (86.34, 1))

    def test_missing_bar(self):
        q, calls = self.quote(reply([92.0, 91.85, None, 85.5]), reply([85.5], chartPreviousClose=86.34))
        self.assertEqual((q["prevClose"], calls), (86.34, 2))
        self.assertAlmostEqual(q["changePct"], -0.9729, places=3)

    def test_missing_bar_and_no_second_answer(self):
        q, _ = self.quote(reply([92.0, 91.85, None, 85.5]))
        self.assertEqual(q["prevClose"], 91.85)


if __name__ == "__main__":
    unittest.main()
