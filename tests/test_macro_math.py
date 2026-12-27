"""
The Macro page's numbers (macro-math.js): which value counts at a date, where colours change, how values are written.
  python -m unittest discover tests
"""
import json
import os
import re
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = """
const M = require(process.argv[1]), q = JSON.parse(require('fs').readFileSync(0));
console.log(JSON.stringify(q.map(([f, ...a]) => M[f](...a))));
"""


def run(*calls):
    out = subprocess.run(["node", "-e", JS, os.path.join(ROOT, "macro-math.js")], input=json.dumps(calls), capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@unittest.skipUnless(shutil.which("node"), "needs node")
class MacroMath(unittest.TestCase):
    def test_value_at_a_date(self):
        yearly, monthly = ["A", 2020, [1, None, 3]], ["M", 2026 * 12, [5, 6, None]]
        r = run(["at", yearly, 2022 * 12 + 5, 5], ["at", yearly, 2021 * 12, 5], ["at", yearly, 2026 * 12, 5],
                ["at", yearly, 2030 * 12, 5], ["at", yearly, 2019 * 12 + 11, 5],
                ["at", monthly, 2026 * 12 + 9, 1], ["at", None, 0, 1])
        self.assertEqual([x and x["v"] for x in r], [3, 1, 3, None, None, 6, None])
        self.assertEqual(r[1]["p"], 2020)   # the date shown is the value's own

    def test_labels(self):
        self.assertEqual(run(["label", "A", 2025], ["label", "Q", 2026 * 4 + 2], ["label", "M", 2026 * 12 + 9]), ["2025", "Q3 2026", "Oct 2026"])

    def test_year_before(self):
        self.assertEqual(run(["yearBefore", ["Q", 8000, [1, 2, 3, 4, 5]], 8004], ["yearBefore", ["A", 2020, [1]], 2020]), [1, None])

    def test_scale_rises_and_splits_at_zero(self):
        one, two, few, same = run(["scale", list(range(1, 200)), 0], ["scale", list(range(-50, 100)), 1],
                                  ["scale", [-1, *range(1, 60)], 1], ["scale", [100] * 50, 0])
        for s in (one, two, few):
            self.assertEqual(s["cuts"], sorted(set(s["cuts"])))
        self.assertEqual((len(one["cuts"]), one["neg"]), (5, 0))
        self.assertEqual(two["cuts"][two["neg"] - 1], 0)
        self.assertEqual((few["cuts"][0], few["neg"]), (0, 1))
        self.assertEqual(same["cuts"], [])

    def test_scale_of_skewed_values(self):
        s = run(["scale", [-(1.12 ** i) for i in range(100)] + [1.15 ** i for i in range(100)], 1])[0]
        self.assertEqual((len(s["cuts"]), s["neg"]), (5, 3))

    def test_class(self):
        self.assertEqual(run(["classOf", 1, [2, 4]], ["classOf", 2, [2, 4]], ["classOf", 9, [2, 4]]), [0, 1, 2])

    def test_written_values(self):
        for args, want in [((31.94, "pct"), "31.9%"), ((-0.04, "pct"), "−0.04%"), ((0, "pct"), "0.0%"), ((250.4, "pct"), "250%"),
                           ((-0.001, "pct"), "0.00%"), ((3.2e13, "usd"), "$32T"), ((85810, "usd"), "$85,810"), ((-4.21e11, "usd"), "−$421B"),
                           ((1.42e9, "n"), "1.42B"), ((999960, "n"), "1M"), ((1.62, "children"), "1.62"), ((1.62, "children", True), "1.62 children"),
                           ((83.2, "years"), "83.2 years"), ((None, "pct"), "–")]:
            self.assertEqual(run(["fmt", *args])[0], want, args)

    def test_change(self):
        self.assertEqual(run(["change", 3, 2.5, "pct"], ["change", 90, 100, "usd"], ["change", 3, 3.01, "pct"], ["change", 5, -5, "usd"], ["change", 5, None, "pct"]),
                         ["+0.5", "−10.0%", "0.0", "", ""])

    def test_colour_key(self):
        key = run(["legend", ["#a", "#b", "#c"], [-1, 2.5], "pct"], ["legend", ["#a"], [], "pct"])
        self.assertEqual(re.findall(r"<span>(.*?)</span>", key[0]), ["Under −1%", "−1% to 2.5%", "2.5% or more"])
        self.assertEqual(re.findall(r"<b>(.*?)</b>", key[0]), ["−1%", "2.5%"])
        self.assertEqual(re.findall(r"<span>(.*?)</span>", key[1]), ["All"])

    def test_figures_on_the_map(self):
        self.assertEqual(run(["ink", "#cbdefa"], ["ink", "#12346e"], ["ink", "#3f78d3"]), ["#101828", "#fff", "#fff"])
        self.assertEqual(run(["fits", 60, 1, "United States", "3.7%"], ["fits", 20, 1, "Turkey", "30.1%"], ["fits", 3, 1, "Portugal", "2.2%"],
                             ["fits", 3, 9, "Laos", "2.2%"]), ["nv", "v", "", "nv"])

    def test_map_has_every_country_once(self):
        with open(os.path.join(ROOT, "data", "world-macro.json"), encoding="utf-8") as f:
            m = json.load(f)
        self.assertEqual(len({c["id"] for c in m["c"]}), len(m["c"]))
        for c in m["c"]:   # a shape with a place for its figure, or a dot
            self.assertTrue((c.get("s") and 0 <= c["x"] <= m["w"] and 0 <= c["y"] <= m["h"]) or (c["d"] and len(c["l"]) == 3), c["id"])
            self.assertEqual(len(c["b"]), 4)

    def test_extent_and_ticks(self):
        data = {str(i): ["A", 1990, [1] * 30] for i in range(20)} | {"x": ["M", 1950 * 12, [1] * 912]}
        self.assertEqual(run(["extent", data])[0], {"min": 1990 * 12, "max": 1950 * 12 + 911, "step": 1})
        t = run(["ticks", 0.3, 9.1, 4], ["ticks", 5, 5, 4])
        self.assertTrue(t[0][0] <= 0.3 and t[0][-1] >= 9.1 and len(t[0]) <= 7)
        self.assertGreater(len(t[1]), 1)


if __name__ == "__main__":
    unittest.main()
