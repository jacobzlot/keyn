"""
The profit calculator prices options in the browser (options-math.js). Checked against known prices and the rules every option keeps.
  python -m unittest discover tests
"""
import json
import math
import os
import shutil
import subprocess
import unittest
from statistics import NormalDist

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
N = NormalDist().cdf
JS = """
const M = require(process.argv[1]), q = JSON.parse(require('fs').readFileSync(0));
console.log(JSON.stringify(q.map(([f, ...a]) => M[f](...a))));
"""


def run(calls):
    out = subprocess.run(["node", "-e", JS, os.path.join(ROOT, "options-math.js")], input=json.dumps(calls), capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def book(kind, s, k, t, vol, r=0.04):
    a = (math.log(s / k) + (r + vol * vol / 2) * t) / (vol * math.sqrt(t))
    b = a - vol * math.sqrt(t)
    call = s * N(a) - k * math.exp(-r * t) * N(b)
    return call if kind == "call" else call - s + k * math.exp(-r * t)


@unittest.skipUnless(shutil.which("node"), "node isn't installed")
class OptionsMath(unittest.TestCase):
    CASES = [(kind, s, k, t, v) for kind in ("call", "put") for s in (60, 95, 100, 140) for k in (80, 100, 120)
             for t in (1 / 365, 0.1, 1, 2.5) for v in (0.15, 0.5, 1.4)]

    def test_matches_the_formula(self):
        for c, got in zip(self.CASES, run([["value", *c] for c in self.CASES])):
            kind, s, k, t, v = c
            floor = max(0, s - k if kind == "call" else k - s)
            self.assertAlmostEqual(got, max(floor, book(*c)), places=3, msg=str(c))

    def test_at_expiry_only_the_difference_counts(self):
        self.assertEqual(run([["value", "call", 110, 100, 0, 0.3], ["value", "call", 90, 100, 0, 0.3], ["value", "put", 90, 100, 0, 0.3], ["value", "put", 0, 100, 0.5, 0.3]]), [10, 0, 10, 100])

    def test_swing_comes_back_from_the_price(self):
        c = [x for x in self.CASES if x[1] in (95, 100) and x[2] == 100 and x[3] >= 0.1]
        prices = run([["value", *x] for x in c])
        for x, p, got in zip(c, prices, run([["swing", *x[:4], p] for x, p in zip(c, prices)])):
            if p > max(0, x[1] - x[2] if x[0] == "call" else x[2] - x[1]) + 0.01:
                self.assertAlmostEqual(got, x[4], places=3, msg=str(x))

    def test_no_swing_for_a_stale_price(self):
        self.assertEqual(run([["swing", "call", 120, 100, 0.1, 19], ["swing", "call", 100, 100, 0.1, 0], ["swing", "put", 100, 100, 0, 2]]), [None, None, None])

    def test_break_even(self):
        a, b, none, early = run([["even", "call", 100, 0, 0.3, 4], ["even", "put", 100, 0, 0.3, 4], ["even", "put", 100, 0, 0.3, 101], ["even", "call", 100, 0.1, 0.3, 4]])
        self.assertAlmostEqual(a, 104, places=6)
        self.assertAlmostEqual(b, 96, places=6)
        self.assertIsNone(none)
        self.assertLess(early, 104)   # with time left it is worth more, so it takes a smaller move


if __name__ == "__main__":
    unittest.main()
