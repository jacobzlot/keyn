"""/api/options/all puts every expiry day in one answer, and one day that fails doesn't take the others down."""
import os
import unittest
from unittest import mock

os.environ.setdefault("KEYN_ROLE", "web")
import app


def reply(days, date=None):
    c = [{"strike": 10.0, "bid": 1.0, "ask": 1.2, "lastPrice": 1.1, "openInterest": 5}]
    return {"optionChain": {"result": [{"expirationDates": days, "quote": {"regularMarketPrice": 10.5},
                                        "options": [{"expirationDate": date or days[0], "calls": c, "puts": []}]}]}}


class AllOptions(unittest.TestCase):
    def setUp(self):
        app._cache.clear()

    def ask(self, get, sym):
        with mock.patch.object(app, "yahoo_get", side_effect=get):
            return app.app.test_client().get(f"/api/options/all?symbol={sym}")

    def test_every_day(self):
        j = self.ask(lambda path, params, **k: reply([100, 200, 300], params and int(params["date"])), "AAA").get_json()
        self.assertEqual([d["exp"] for d in j["days"]], [100, 200, 300])
        self.assertEqual(dict(zip(j["fields"], j["days"][0]["calls"][0])),
                         {"strike": 10, "bid": 1, "ask": 1.2, "lastPrice": 1.1, "volume": 0, "openInterest": 5, "impliedVolatility": 0})
        self.assertEqual(j["quote"]["regularMarketPrice"], 10.5)

    def test_one_day_fails(self):
        def get(path, params, **k):
            if params and params["date"] == "200":
                raise app.UpstreamError("down", 502)
            return reply([100, 200, 300])
        self.assertEqual([d["exp"] for d in self.ask(get, "BBB").get_json()["days"]], [100, 300])

    def test_all_down(self):
        def get(*a, **k):
            raise app.UpstreamError("down", 502)
        self.assertEqual(self.ask(get, "CCC").status_code, 502)

    def test_no_options(self):
        self.assertEqual(self.ask(lambda *a, **k: {"optionChain": {"result": []}}, "DDD").get_json()["days"], [])

    def test_bad_symbol(self):
        self.assertEqual(app.app.test_client().get("/api/options/all?symbol=<x>").status_code, 400)

    def test_which_days(self):
        self.assertEqual(app._some_days([1, 2, 3], 5), [1, 2, 3])
        d = app._some_days(list(range(33)), 20)
        self.assertEqual((len(set(d)), d[:12], d[-1]), (20, list(range(12)), 32))


if __name__ == "__main__":
    unittest.main()
