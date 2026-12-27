"""
The Options pages price options in the browser (options-math.js). Checked against known prices and the rules every option keeps.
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

    def test_delta_is_the_slope_of_the_price(self):
        c = [x for x in self.CASES if x[3] >= 0.1 and x[4] <= 0.5 and x[1] in (95, 100)]
        for x, got in zip(c, run([["delta", *x] for x in c])):
            kind, s, k, t, v = x
            self.assertAlmostEqual(got, (book(kind, s + .01, k, t, v) - book(kind, s - .01, k, t, v)) / .02, places=3, msg=str(x))
        self.assertEqual(run([["delta", "call", 110, 100, 0, .3], ["delta", "put", 90, 100, 0, .3], ["delta", "put", 110, 100, 0, .3]]), [1, -1, 0])

    def test_chance_of_ending_below(self):
        none, low, mid, high = run([["below", 0, 100, .5, .3], ["below", 80, 100, .5, .3], ["below", 100, 100, .5, .3], ["below", 140, 100, .5, .3]])
        self.assertEqual(none, 0)
        self.assertAlmostEqual(mid, N(-(.04 - .045) * .5 / (.3 * math.sqrt(.5))), places=6)
        self.assertTrue(low < mid < high < 1)

    def test_both_sides_of_a_strike_agree_on_the_share_price(self):
        self.assertAlmostEqual(run([["parity", book("call", 97.5, 100, .4, .6), book("put", 97.5, 100, .4, .6), 100, .4]])[0], 97.5, places=6)


if __name__ == "__main__":
    unittest.main()
