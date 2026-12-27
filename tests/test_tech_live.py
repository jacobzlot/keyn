"""
The Technicals chart moves its last candle with the live quote (tech-math.js: live, placeDay).
  python -m unittest discover tests
"""
import json
import os
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

JS = """
const M = require(process.argv[1]), jobs = JSON.parse(require('fs').readFileSync(0));
console.log(JSON.stringify(jobs.map(j => { if (j.last) return M.placeDay(j.last, j.on, j.iv); const s = j.s, moved = M.live(s, j.q, j.span, j.next); return { moved, s }; })));
"""


def run(jobs):
    out = subprocess.run(["node", "-e", JS, os.path.join(ROOT, "tech-math.js")], input=json.dumps(jobs),
                         capture_output=True, text=True, timeout=30, check=True)
    return json.loads(out.stdout)


def candle(o=100, h=105, l=98, c=103, v=1000):
    return {"o": [90, o], "h": [95, h], "l": [89, l], "c": [94, c], "v": [500, v]}


QUOTE = {"price": 107, "open": 101, "dayHigh": 108, "dayLow": 97, "volume": 4000}


@unittest.skipUnless(shutil.which("node"), "needs node")
class LiveCandle(unittest.TestCase):
    def test_todays_candle_takes_the_days_range_and_volume(self):
        r, = run([{"s": candle(), "q": QUOTE, "span": "day"}])
        self.assertTrue(r["moved"])
        self.assertEqual({k: v[-1] for k, v in r["s"].items()}, {"o": 100, "h": 108, "l": 97, "c": 107, "v": 4000})
        self.assertEqual(r["s"]["c"][0], 94)   # the candles before it stay

    def test_a_new_day_adds_a_candle(self):
        r, = run([{"s": candle(), "q": QUOTE, "span": "day", "next": 1}])
        self.assertEqual({k: (len(v), v[-1]) for k, v in r["s"].items()},
                         {"o": (3, 101), "h": (3, 108), "l": (3, 97), "c": (3, 107), "v": (3, 4000)})

    def test_a_short_candle_ignores_the_days_range(self):
        r, = run([{"s": candle(), "q": dict(QUOTE, price=104), "span": "part"}])
        self.assertEqual({k: v[-1] for k, v in r["s"].items()}, {"o": 100, "h": 105, "l": 98, "c": 104, "v": 1000})

    def test_a_week_keeps_its_volume(self):
        r, = run([{"s": candle(v=9000), "q": QUOTE, "span": "long"}])
        self.assertEqual((r["s"]["h"][-1], r["s"]["v"][-1]), (108, 9000))

    def test_nothing_moves_without_a_new_price(self):
        same = {"price": 103, "open": 100, "dayHigh": 105, "dayLow": 98, "volume": 1000}
        bad = [{"price": None}, {"price": 0}, {"price": -4}, {}]
        for r in run([{"s": candle(), "q": q, "span": "day"} for q in [same] + bad]):
            self.assertFalse(r["moved"])
            self.assertEqual(r["s"], candle())

    def test_a_quote_with_only_a_price(self):
        r, = run([{"s": candle(), "q": {"price": 110, "dayHigh": None, "dayLow": None, "volume": None}, "span": "day", "next": 1}])
        self.assertEqual({k: v[-1] for k, v in r["s"].items()}, {"o": 110, "h": 110, "l": 110, "c": 110, "v": 0})

    def test_which_candle_a_quote_belongs_to(self):
        cases = [("2026-12-24", "2026-12-24", "1d", 0), ("2026-12-24", "2026-12-28", "1d", 1),
                 ("2026-12-24", "2026-12-23", "1d", None), ("2026-12-10", "2026-12-24", "1d", None),   # days are missing in between
                 ("2026-12-21", "2026-12-24", "1wk", 0), ("2026-12-21", "2026-12-28", "1wk", 1),
                 ("2026-12-21", "2027-01-04", "1wk", None), ("2026-12-01", "2026-12-31", "1mo", 0),
                 ("2026-12-01", "2027-01-04", "1mo", 1), ("2026-12-24", "", "1d", None)]
        got = run([{"last": a, "on": b, "iv": iv} for a, b, iv, _ in cases])
        self.assertEqual(got, [w for *_, w in cases])


if __name__ == "__main__":
    unittest.main()
