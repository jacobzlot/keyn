"""Forward P/E on the Valuation page: free visitors get its name, never its figures, and the shared copy stays whole."""
import json
import os
import unittest
from unittest import mock

os.environ.setdefault("KEYN_ROLE", "web")
import app

MODEL = {"name": "x", "group": "industry", "fits": True, "low": 1.0, "high": 3.0, "why": None}
OUT = {"symbol": "X", "groups": [], "fair": {"answer": {"value": 2.0}, "models": [
    dict(MODEL, key="pe_ttm", value=2.0, what="a"), dict(MODEL, key="pe_fwd", value=77.7, what="b")]}}


class FairLock(unittest.TestCase):
    def ask(self, allowed):
        with mock.patch.object(app.db, "enabled", return_value=True), \
             mock.patch.object(app, "_screen_table_now", return_value={"as_of": "d", "n": 1}), \
             mock.patch.object(app, "_table_index", return_value={"X": 0}), \
             mock.patch.object(app, "cached", return_value=OUT), \
             mock.patch.object(app, "viewer_has", return_value=allowed):
            r = app.app.test_client().get("/api/stock/X/compare")
        self.assertEqual(r.status_code, 200)
        return r.get_data(as_text=True)

    def test_paid(self):
        self.assertEqual(json.loads(self.ask(True)), OUT)

    def test_free(self):
        text = self.ask(False)
        a, b = json.loads(text)["fair"]["models"]
        self.assertEqual(a["value"], 2.0)
        self.assertEqual(b, {"key": "pe_fwd", "name": "x", "group": "industry", "fits": True, "locked": True})
        self.assertNotIn("77.7", text)
        self.assertEqual(OUT["fair"]["models"][1]["value"], 77.7)


if __name__ == "__main__":
    unittest.main()
