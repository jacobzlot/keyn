"""Mutual funds: they are not among our tickers, so their pages come from Yahoo and their own SEC reports."""
import unittest
from datetime import date, timedelta
from unittest import mock

import app
import funds as F
from jobs import etf_holdings as E
from tests.test_funds import report, sec


def quote(**k):
    return {"quoteResponse": {"result": [dict({"quoteType": "MUTUALFUND", "longName": "Vanguard 500 Index Admiral", "regularMarketPrice": 670.32}, **k)]}}


class Settle(unittest.TestCase):
    """Closes with the newest payout missing: 250 days at 100, then a day's fall of 10% that is a payout."""

    def setUp(self):
        d0 = date(2026, 1, 2)
        self.days = [(d0 + timedelta(days=i)).isoformat() for i in range(360)]
        self.day = self.days[350]
        self.raw = {d: 100.0 if d < self.day else 90.0 for d in self.days}
        self.market = dict.fromkeys(self.days, 50.0)

    def test_a_missing_payout_is_put_back(self):
        out = F.settle(self.raw, self.raw, self.market, 0.0, self.days[-1])
        self.assertAlmostEqual(out[self.days[-1]] / out[self.days[0]], 1)
        self.assertEqual(out[self.days[-1]], 90)   # the price of today stays

    def test_a_real_fall_stays(self):
        self.assertIs(F.settle(self.raw, self.raw, self.market, -0.1, self.days[-1]), self.raw)   # the published year has it too
        self.assertIs(F.settle(self.raw, self.raw, dict(self.raw), 0.0, self.days[-1]), self.raw)   # so did the market

    def test_a_booked_payout_stays(self):
        adj = {d: 90.0 for d in self.days}
        self.assertIs(F.settle(adj, self.raw, self.market, 0.1, self.days[-1]), adj)

    def test_nothing_published(self):
        self.assertIs(F.settle(self.raw, self.raw, self.market, None, None), self.raw)


class Mutual(unittest.TestCase):
    def test_other_funds_are_not_stocks(self):
        _, _, f = E.parse(report(sec("Vanguard Total Stock Market Index Fund", "60", more="<issuerCat>RF</issuerCat>") + sec("Apple Inc", "40")))
        self.assertEqual(f["kinds"], {"other": .6, "stock": .4})

    def test_only_a_mutual_fund(self):
        with mock.patch.object(app, "yahoo_get", return_value=quote()):
            got = app._load_mutual("VFIAX")
            self.assertTrue(got["mutual"] and got["is_etf"] and not got["steady"])
            self.assertEqual((got["name"], got["quote"]["price"]), ("Vanguard 500 Index Admiral", 670.32))
        with mock.patch.object(app, "yahoo_get", return_value=quote(quoteType="EQUITY")):
            self.assertIsNone(app._load_mutual("ABCDX"))
        with mock.patch.object(app, "yahoo_get", return_value={"quoteResponse": {"result": []}}):
            self.assertIsNone(app._load_mutual("ABCDX"))
        with mock.patch.object(app, "yahoo_get", side_effect=AssertionError("not asked")):
            self.assertIsNone(app._load_mutual("ZZZZ"))

    def test_money_market_funds_are_steady(self):
        with mock.patch.object(app, "yahoo_get", return_value=quote(quoteType="MONEYMARKET")):
            self.assertTrue(app._load_mutual("VMFXX")["steady"])

    def test_found_by_ticker(self):
        with mock.patch.object(app.db, "enabled", return_value=True), mock.patch.object(app, "_db_rows", side_effect=lambda *a: []), \
             mock.patch.object(app, "_load_mutual", return_value={"name": "A fund", "quote": {"price": 1, "change_pct": 0}}) as look:
            c = app.app.test_client()
            self.assertEqual([r["symbol"] for r in c.get("/api/search?q=qqqqx&by=type").json["etfs"]], ["QQQQX"])
            self.assertEqual(c.get("/api/search?q=qqqq").json["results"], [])
            self.assertEqual(look.call_count, 1)

    def test_the_least_it_takes(self):
        raw = lambda v: v
        self.assertEqual(F.about({"fundProfile": {"initInvestment": 3000}}, raw)["min"], 3000)
        self.assertIsNone(F.about({"fundProfile": {"initInvestment": 0}}, raw)["min"])


if __name__ == "__main__":
    unittest.main()
