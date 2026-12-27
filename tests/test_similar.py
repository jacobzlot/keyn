"""The panel beside the Technicals chart (app._load_similar): what it shows, and what it does when a source is down."""
import unittest
from unittest import mock

import app

YAHOO = {"finance": {"result": [{"recommendedSymbols": [{"symbol": "9988.HK"}, {"symbol": "bad symbol!"}, {}]}]}}


class Similar(unittest.TestCase):
    def keys(self, out):
        return [(g["key"], [r["symbol"] for r in g["rows"]]) for g in out["groups"]]

    def test_an_index_gets_the_other_indexes_and_its_etfs(self):
        with mock.patch.object(app, "yahoo_get", side_effect=AssertionError("not asked")):
            out = dict(self.keys(app._load_similar("^GSPC")))
        self.assertNotIn("^GSPC", out["indexes"])
        self.assertIn("SPY", out["etfs"])

    def test_empty_groups_are_left_out(self):
        with mock.patch.object(app.db, "enabled", return_value=True), \
             mock.patch.object(app, "_db_rows", return_value=[{"is_etf": False}]), \
             mock.patch.object(app, "_similar_stock", return_value=[("stocks", "Similar stocks", [("AMD", "AMD Inc.")]), ("etfs", "Related ETFs", [])]):
            self.assertEqual(self.keys(app._load_similar("NVDA")), [("stocks", ["AMD"])])

    def test_the_database_failing_falls_back_to_yahoo(self):
        with mock.patch.object(app.db, "enabled", return_value=True), \
             mock.patch.object(app, "_db_rows", side_effect=RuntimeError("down")), \
             mock.patch.object(app, "yahoo_get", return_value=YAHOO):
            self.assertEqual(self.keys(app._load_similar("0700.HK")), [("stocks", ["9988.HK"])])

    def test_nothing_known_is_an_empty_list(self):
        with mock.patch.object(app.db, "enabled", return_value=False), mock.patch.object(app, "yahoo_get", return_value={"finance": {"result": []}}):
            self.assertEqual(app._load_similar("ZZZZ")["groups"], [])


if __name__ == "__main__":
    unittest.main()
