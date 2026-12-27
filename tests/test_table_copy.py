"""Just after a restart the screener shows the saved table at once, and only pages ever see that copy."""
import os
import threading
import unittest
from unittest import mock

os.environ.setdefault("KEYN_ROLE", "web")
import app
import table_copy


def table(symbols, **cols):
    n = len(symbols)
    cols = {"symbol": list(symbols), "name": [s + " Inc." for s in symbols], **cols}
    return {"as_of": "2026-12-24", "n": n, "keys": list(cols), "cols": cols, "counts": {k: n for k in cols}, "rates": {"DGS10": 4.1}}


OLD = table(["AAA", "BBB"], price=[1.5, None], pe_ttm=[10, 20])
NEW = table(["BBB", "AAA", "CCC"], price=[9.0, 2.0, 3.0], pe_ttm=[21, 11, 31], fresh=[1, 2, 3])


class Copy(unittest.TestCase):
    def test_round_trip(self):
        got = table_copy.loads(table_copy.dumps(dict(OLD, index={"AAA": 0})))
        self.assertTrue(got.pop("saved"))
        self.assertEqual(got, OLD)

    def test_incomplete_copy_is_refused(self):
        with self.assertRaises(ValueError):
            table_copy.loads(table_copy.dumps(dict(OLD, n=3)))


class AfterRestart(unittest.TestCase):
    def setUp(self):
        self.go = threading.Event()        # the build finishes when the test says so
        app._cache.clear()
        app._refreshing.clear()
        app._last_table.update(table=None, read_at=0.0, saved_at=0.0)
        self.copy = table_copy.loads(table_copy.dumps(OLD))

        def build(*a, **k):
            self.assertTrue(self.go.wait(10))
            return NEW
        conn = mock.MagicMock()
        for p in (mock.patch.object(app.db, "enabled", return_value=True), mock.patch.object(app.db, "pool", return_value=conn),
                  mock.patch.object(app, "_moat_all", return_value={"res": {"1": {}}}), mock.patch.object(app, "_score_data", return_value={}),
                  mock.patch.object(app, "_grade_ranks", return_value={}), mock.patch.object(app, "_screener_locked", return_value=[]),
                  mock.patch.object(app.screener_data, "build", side_effect=build),
                  mock.patch.object(table_copy, "load", side_effect=lambda c: self.copy), mock.patch.object(table_copy, "save")):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(app._cache.clear)
        self.addCleanup(self.go.set)
        self.web = app.app.test_client()

    def get(self, cols):
        r = self.web.get("/api/screener/data?cols=" + cols)
        self.assertEqual(r.status_code, 200)
        return r.get_json()["cols"], r.headers["Cache-Control"]

    def finish(self):
        self.go.set()
        for t in threading.enumerate():
            if t.name in ("warm-screen_table", "save-screen-table"):
                t.join(5)

    def test_copy_first_then_the_new_table(self):
        cols, cache = self.get("price")      # answered while the build still waits
        self.assertEqual((cols["symbol"], cols["price"]), (["AAA", "BBB"], [1.5, None]))
        self.assertIn("max-age=30", cache)
        self.finish()
        cols, cache = self.get("price")
        self.assertEqual(cols["symbol"], NEW["cols"]["symbol"])
        self.assertIn("max-age=600", cache)
        self.assertIsNone(app._last_table["table"])
        table_copy.save.assert_called_once()

    def test_a_column_the_copy_lacks_waits_for_the_build(self):
        threading.Timer(0.2, self.go.set).start()
        self.assertEqual(self.get("price,fresh")[0]["fresh"], [1, 2, 3])

    def test_without_a_copy_it_waits_for_the_build(self):
        self.copy = None
        threading.Timer(0.2, self.go.set).start()
        self.assertEqual(self.get("price")[0]["symbol"], NEW["cols"]["symbol"])

    def test_alerts_never_run_on_the_copy(self):
        self.get("price")                    # the copy is loaded and on show
        threading.Timer(0.2, self.go.set).start()
        self.assertEqual(app._screen_table()["n"], 3)

    def test_a_stock_gets_its_own_row_after_the_order_changed(self):
        pe = lambda: self.web.get("/api/stock/AAA/glance").get_json()["pe_ttm"]
        self.assertEqual(pe(), 10)
        self.finish()
        self.assertEqual(pe(), 11)
        app._cache["screen_table"] = (app.time.time() + 600, table(["AAA", "BBB", "CCC"], pe_ttm=[12, 22, 32]))   # same day and size, new order
        self.assertEqual(pe(), 12)


if __name__ == "__main__":
    unittest.main()
