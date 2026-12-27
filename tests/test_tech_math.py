"""
The Technicals chart works its studies out in the browser (tech-math.js). They have to say what tech_analysis.py says.
  python -m unittest discover tests
"""
import json
import math
import os
import random
import shutil
import subprocess
import unittest

import tech_analysis as ta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def walk(n=400, seed=7):
    r = random.Random(seed)
    s = {"o": [], "h": [], "l": [], "c": [], "v": []}
    p = 100.0
    for i in range(n):
        o = p * (1 + r.gauss(0, 0.004))
        c = o * (1 + r.gauss(0.0004, 0.015))
        s["o"].append(o)
        s["c"].append(c)
        s["h"].append(max(o, c) * (1 + abs(r.gauss(0, 0.006))))
        s["l"].append(min(o, c) * (1 - abs(r.gauss(0, 0.006))))
        s["v"].append(int(1e6 * (1 + r.random())))
        p = c
    return s


JS = """
const M = require(process.argv[1]), s = JSON.parse(require('fs').readFileSync(0));
const m = M.macd(s.c), b = M.bands(s.c), k = M.stochastic(s), a = M.adx(s), st = M.supertrend(s), p = M.psar(s), v = M.profile(s, 300, 399), i = M.ichimoku(s);
console.log(JSON.stringify({ sma50: M.sma(s.c, 50), ema20: M.ema(s.c, 20), rsi: M.rsi(s.c), atr: M.atr(s), macd: m.line, macd_sig: m.signal, macd_hist: m.hist,
  bb_up: b.up, bb_lo: b.lo, stoch_k: k.k, stoch_d: k.d, adx: a.adx, pdi: a.pdi, mdi: a.mdi, obv: M.obv(s), mfi: M.mfi(s), cmf: M.cmf(s), willr: M.willr(s),
  vwap0: M.vwapFrom(s, 0), st, p, v, cloud: [i.a.length, i.b.length] }));
"""


@unittest.skipUnless(shutil.which("node"), "node isn't installed")
class TechMath(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.s = walk()
        out = subprocess.run(["node", "-e", JS, os.path.join(ROOT, "tech-math.js")], input=json.dumps(cls.s), capture_output=True, text=True, check=True)
        cls.js = json.loads(out.stdout)

    def same(self, name, want):
        got = self.js[name]
        self.assertEqual(len(got), len(want), name)
        for i, (a, b) in enumerate(zip(got, want)):
            self.assertEqual(a is None, b is None, f"{name}[{i}]")
            if a is not None:
                self.assertTrue(math.isclose(a, b, rel_tol=1e-7, abs_tol=1e-6), f"{name}[{i}] {a} {b}")

    def test_same_as_the_server(self):
        s = self.s
        c, h, l, o, v = s["c"], s["h"], s["l"], s["o"], s["v"]
        self.same("sma50", ta.sma(c, 50))
        self.same("ema20", ta.ema(c, 20))
        self.same("rsi", ta.rsi(c))
        self.same("atr", ta.wilder(ta.true_range(h, l, c), 14))
        for k, x in zip(("stoch_k", "stoch_d"), ta.stochastic(h, l, c)):
            self.same(k, x)
        for k, x in zip(("adx", "pdi", "mdi"), ta.adx(h, l, c)):
            self.same(k, x)
        line = ta._zip(lambda x, y: x - y, ta.ema(c, 12), ta.ema(c, 26))
        sig = ta.ema(line, 9)
        self.same("macd", line)
        self.same("macd_sig", sig)
        self.same("macd_hist", ta._zip(lambda x, y: x - y, line, sig))
        mid, sd = ta.sma(c, 20), ta.rolling(c, 20, ta._pstd)
        self.same("bb_up", ta._zip(lambda m, d: m + 2 * d, mid, sd))
        self.same("bb_lo", ta._zip(lambda m, d: m - 2 * d, mid, sd))

    def test_ranges(self):
        for k, lo, hi in (("mfi", 0, 100), ("cmf", -1, 1), ("willr", -100, 0)):
            vals = [x for x in self.js[k] if x is not None]
            self.assertGreater(len(vals), 350)
            self.assertTrue(all(lo - 1e-9 <= x <= hi + 1e-9 for x in vals), k)

    def test_trend_lines_sit_on_their_side(self):
        """A line that says up stays under the close, one that says down over it."""
        for i, (x, up) in enumerate(zip(self.js["st"]["v"], self.js["st"]["up"])):
            if x is not None:
                self.assertEqual(self.s["c"][i] >= x, up, i)
        for i, (x, up) in enumerate(zip(self.js["p"]["v"], self.js["p"]["up"])):
            if x is not None and i > 2:
                self.assertTrue(self.s["l"][i] >= x - 1e-9 if up else self.s["h"][i] <= x + 1e-9, i)

    def test_profile_holds_every_share(self):
        p = self.js["v"]
        self.assertAlmostEqual(sum(p["tot"]), sum(self.s["v"][300:400]), delta=1)
        self.assertGreaterEqual(sum(p["tot"][p["from"]:p["to"] + 1]), 0.7 * sum(p["tot"]))
        self.assertEqual(self.js["cloud"], [426, 426])


class WarmCandles(unittest.TestCase):
    def test_candles_before_the_range(self):
        """The chart can be dragged back: candles from before the range come too, with where the range starts."""
        s, t = walk(), [1_700_000_000 + 300 * i for i in range(400)]
        out = ta.candles(t, s["o"], s["h"], s["l"], s["c"], s["v"], 350, 200)
        self.assertEqual((len(out["t"]), out["from"], out["t"][out["from"]]), (250, 200, t[350]))
        self.assertEqual({len(out[k]) for k in "tohlcv"}, {250})
        self.assertAlmostEqual(out["base"], s["c"][349], places=2)
        short = ta.candles(t, s["o"], s["h"], s["l"], s["c"], s["v"], 50, 200)
        self.assertEqual((len(short["t"]), short["from"]), (400, 50))

    def test_gaps_are_dropped(self):
        t, c = [1, 2, 3, 4], [10, None, 11, 12]
        out = ta.candles(t, c, c, c, c, [5, None, None, 7], 1, 10)
        self.assertEqual((out["t"], out["v"], out["from"]), ([1, 3, 4], [5, 0, 7], 1))


if __name__ == "__main__":
    unittest.main()
