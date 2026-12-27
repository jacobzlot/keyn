"""
One expiry day read into a chain, and trades written into addresses (options-chain.js).
  python -m unittest discover tests
"""
import json
import os
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = """
const C = require(process.argv[1] + '/options-chain.js'), S = require(process.argv[1] + '/options-strategies.js'), M = require(process.argv[1] + '/options-math.js');
const exp = Math.floor(Date.now() / 864e5 + 30) * 86400, F = ['strike', 'bid', 'ask', 'lastPrice', 'volume', 'openInterest', 'impliedVolatility'];
const t = (exp * 1000 + 21 * 36e5 - Date.now()) / 864e5 / 365, side = (type, wide = 0.02) => [80, 85, 90, 95, 100, 105, 110, 115, 120].map(k => { const v = M.value(type, 100, k, t, 0.4); return [k, v * (1 - wide), v * (1 + wide), v, 10, 10, 0.4]; });
const day = { exp, calls: side('call'), puts: side('put') }, chain = d => C.read(C.unpack(F, d || day, { regularMarketPrice: 100 }));
console.log(JSON.stringify((() => { %s })()));
"""


def run(body):
    return json.loads(subprocess.run(["node", "-e", JS % body, ROOT], capture_output=True, text=True, check=True).stdout)


@unittest.skipUnless(shutil.which("node"), "node isn't installed")
class Chain(unittest.TestCase):
    def test_reads_the_day(self):
        c = run("const c = chain(); return { p: c.p, atm: c.atm, vol: c.vol, move: c.move, buy: c.buy('call', 100), sell: c.sell('call', 100), mid: c.price('call', 100), n: c.strikes('put').length }")
        self.assertEqual((c["p"], c["atm"], c["n"]), (100, 100, 9))
        self.assertAlmostEqual(c["vol"], 0.4, 1)
        self.assertTrue(c["sell"] < c["mid"] < c["buy"])
        self.assertTrue(0.05 < c["move"] < 0.15)

    def test_a_newer_share_price_wins(self):
        self.assertEqual(run("return C.read(C.unpack(F, day, { regularMarketPrice: 100 }), 104).p"), 104)

    def test_without_quotes_the_last_price_counts(self):
        r = run("const z = l => l.map(r => [r[0], 0, 0, r[3], 0, 0, 0]), c = chain({ exp, calls: z(day.calls), puts: z(day.puts) }); return [c.buy('call', 100), c.sell('call', 100), c.price('call', 100)]")
        self.assertTrue(r[0] == r[1] == r[2] > 0)

    def test_no_share_price_is_an_error(self):
        self.assertEqual(run("try { C.read(C.unpack(F, day, {})); return 'read'; } catch (e) { return e.message; }"), "no price")

    def test_a_trade_survives_its_address(self):
        r = run("""const c = chain(); return S.LIST.map(x => { const legs = S.place(x, c); if (!legs) return null; const bare = legs.map(({ side, n, type, k }) => ({ side, n, type, k }));
          const b = C.fromLink(C.link(c.exp, legs)); return [x.id, JSON.stringify(bare) === JSON.stringify(b.legs) && b.exp === c.exp]; }).filter(Boolean)""")
        self.assertGreater(len(r), 20)
        self.assertEqual([x for x, ok in r if not ok], [])
        self.assertEqual(run("return C.fromLink('1798416000.b1p347_5').legs"), [{"side": 1, "n": 1, "type": "put", "k": 347.5}])

    def test_a_broken_address_is_no_trade(self):
        for bad in ("", "x", "1798416000", "1798416000.b1c", "1798416000.z1c100", "1798416000.b0c100", "1798416000.b1c100.<b>", "5.b1c100", "1798416000" + ".b1c100" * 9):
            self.assertIsNone(run("return C.fromLink(%s)" % json.dumps(bad)), bad)
        self.assertIsNone(run("return C.fromLink(null)"))

    def test_words(self):
        self.assertEqual(run("return C.words([{ side: 1, n: 1, type: 'call', k: 100 }, { side: -1, n: 2, type: 'put', k: 90 }, { side: 1, n: 1, type: 'stock', k: null }], v => '$' + v)"),
                         "Buy $100 call, sell 2 × $90 put, buy 100 shares")


if __name__ == "__main__":
    unittest.main()
