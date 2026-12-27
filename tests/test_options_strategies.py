"""
The option strategies (options-strategies.js): what they are made of, the strikes they start with, what they pay and the finder.
  python -m unittest discover tests
"""
import json
import os
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# a chain with fair prices at every strike of `ks`, and a spread of 4% around them
JS = """
const S = require(process.argv[1] + '/options-strategies.js'), M = require(process.argv[1] + '/options-math.js');
const inf = v => v === Infinity ? 'inf' : v === -Infinity ? '-inf' : v, out = x => JSON.stringify(x, (k, v) => typeof v === 'number' ? inf(v) : v);
function chain(p, ks, vol = 0.4, t = 0.1) { const price = (type, k) => ks.includes(k) ? M.value(type, p, k, t, vol) : null;
  return { p, t, vol, move: 0.8 * vol * Math.sqrt(t), strikes: () => ks, price, buy: (a, k) => price(a, k) * 1.02, sell: (a, k) => price(a, k) * 0.98 }; }
const every = (a, b, s) => Array.from({ length: Math.round((b - a) / s) + 1 }, (_, i) => a + i * s);
console.log(out((() => { %s })()));
"""


def run(body):
    return json.loads(subprocess.run(["node", "-e", JS % body, ROOT], capture_output=True, text=True, check=True).stdout)


@unittest.skipUnless(shutil.which("node"), "node isn't installed")
class Strategies(unittest.TestCase):
    def test_each_has_its_own_name(self):
        for ks in ("every(60, 140, 1)", "every(50, 200, 5)", "[70, 80, 85, 90, 95, 98, 100, 102, 105, 110, 115, 120, 130]"):
            r = run(f"const c = chain(101, {ks}); return S.LIST.map(x => {{ const l = S.place(x, c); return [x.id, l && (S.named(l) || {{}}).id]; }});")
            self.assertEqual(len(r), 32)
            for want, got in r:
                self.assertEqual(want, got, ks)

    def test_risk_is_what_the_text_says(self):
        r = run("const c = chain(101, every(60, 140, 1)); return S.LIST.map(x => ({ id: x.id, text: x.text, look: x.look, ...S.bounds(S.place(x, c)), at: [60, 101, 140].map(q => S.payoff(S.place(x, c), q)) }));")
        for x in r:
            self.assertEqual(x["min"] == "-inf", "Unlimited risk" in x["text"], x["id"])
            low, mid, high = (v > 0 for v in x["at"])
            for look, ok in (("up", high), ("down", low), ("flat", mid), ("move", low and high)):
                if look in x["look"]:
                    self.assertTrue(ok, (x["id"], look))

    def test_wings_are_even(self):
        r = run("const c = chain(101, [...every(60, 98, 2), 99, 100, 101, 102, 103, ...every(104, 140, 2)]); return ['long-calls-butterfly', 'short-iron-condor'].map(id => S.place(S.BY[id], c).map(l => l.k));")
        a, b = r
        self.assertAlmostEqual(a[1] - a[0], a[2] - a[1])
        self.assertAlmostEqual(b[1] - b[0], b[3] - b[2])

    def test_too_few_strikes(self):
        self.assertEqual(run("return [S.place(S.BY['short-iron-condor'], chain(100, [95, 100])), S.place(S.BY['long-call'], chain(100, []))];"), [None, None])

    def test_payoff_of_a_spread(self):
        r = run("const l = [{ side: 1, n: 1, type: 'call', k: 100, paid: 5 }, { side: -1, n: 1, type: 'call', k: 110, paid: 2 }]; return [S.cost(l), S.bounds(l), S.evens(l), S.payoff(l, 90), S.payoff(l, 105), S.payoff(l, 200)];")
        self.assertEqual(r, [3, {"max": 7, "min": -3}, [103], -3, 2, 7])

    def test_break_evens(self):
        r = run("""const L = (...a) => a.map(([side, type, k, paid, n = 1]) => ({ side, n, type, k, paid }));
          return [S.evens(L([1, 'call', 100, 5], [1, 'put', 100, 4])), S.evens(L([-1, 'put', 90, 2])), S.evens(L([1, 'stock', null, 100], [-1, 'call', 110, 3])), S.evens(L([1, 'call', 100, 3], [-1, 'call', 110, 3])), S.evens(L([1, 'call', 100, 0]))];""")
        self.assertEqual(r[:3], [[91, 109], [88], [97]])
        self.assertEqual(r[3], [100])   # free up to the first strike: it starts to pay there

    def test_chances_add_up(self):
        r = run("const c = chain(100, every(70, 130, 1)), a = S.place(S.BY['long-straddle'], c), b = S.place(S.BY['short-straddle'], c); return [S.chance(a, c), S.chance(b, c)];")
        self.assertAlmostEqual(sum(r), 1, places=6)
        self.assertTrue(0.3 < r[0] < 0.5)

    def test_finder_pays_where_asked(self):
        r = run("const c = chain(100, every(70, 130, 1)), f = S.find(c, 106, 110); return ['both', 'back', 'chance', 'min'].map(by => S.best(f, c, { by }).map(r => ({ id: r.x.id, n: S.named(r.legs).id, avg: r.avg, min: r.min, back: r.back, chance: r.chance, m: (S.payoff(r.legs, 106) + S.payoff(r.legs, 108) + S.payoff(r.legs, 110)) / 3 })));")
        for rows in r:
            self.assertGreater(len(rows), 8)
            self.assertEqual(len({x["id"] for x in rows}), len(rows))   # one of each kind
            for x in rows:
                self.assertEqual(x["id"], x["n"])
                self.assertGreater(x["avg"], 0)
                self.assertNotEqual(x["min"], "-inf")
        self.assertEqual([x["back"] for x in r[1]], sorted((x["back"] for x in r[1]), reverse=True))
        self.assertEqual([x["chance"] for x in r[2]], sorted((x["chance"] for x in r[2]), reverse=True))

    def test_finder_keeps_to_the_budget(self):
        r = run("const c = chain(100, every(70, 130, 1)), f = S.find(c, 106, 110); return [S.best(f, c, { most: 150 }).map(r => r.min), S.best(f, c, { open: true }).filter(r => r.min === -Infinity).length, S.best(f, c, { open: true, most: 150 }).filter(r => r.min === -Infinity).length];")
        self.assertTrue(r[0] and all(m >= -1.5 for m in r[0]))
        self.assertGreater(r[1], 0)
        self.assertEqual(r[2], 0)


if __name__ == "__main__":
    unittest.main()
