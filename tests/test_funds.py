import io
import unittest
from datetime import date

import funds as F
from jobs import etf_holdings as E


def report(body, flows="", net="100"):
    return io.BytesIO(('<?xml version="1.0"?><edgarSubmission xmlns="http://www.sec.gov/edgar/nport"><formData><genInfo>'
                       "<repPdDate>2026-07-31</repPdDate></genInfo><fundInfo><netAssets>" + net + "</netAssets>" + flows
                       + "</fundInfo><invstOrSecs>" + body + "</invstOrSecs></formData></edgarSubmission>").encode())


def sec(name="NVIDIA CORP", pct="10", cat="EC", country="US", cusip="67066G104", more=""):
    kind = f"<assetCat>{cat}</assetCat>" if cat else ""
    return f"<invstOrSec><name>{name}</name><title>{name}</title><cusip>{cusip}</cusip><valUSD>5</valUSD><pctVal>{pct}</pctVal><payoffProfile>Long</payoffProfile>{kind}<invCountry>{country}</invCountry>{more}</invstOrSec>"


FLOWS = ('<returnInfo><monthlyTotReturns><monthlyTotReturn rtn1="50" rtn2="25" rtn3="-50"/></monthlyTotReturns></returnInfo>'
         '<mon1Flow redemption="1" reinvestment="0" sales="3"/><mon2Flow redemption="0" reinvestment="1" sales="9"/><mon3Flow redemption="5" reinvestment="0" sales="25"/>')


class Report(unittest.TestCase):
    def test_kinds_countries_and_names(self):
        _, owned, f = E.parse(report(sec() + sec("Taiwan Semi", "5", country="TW", cusip="N/A") + sec("Fund X", "60", "STIV") + sec("Swap", "-20", "DO")
                                     + sec("U.S. Treasury Bonds", "25", "DBT", cusip="912810UK2", more='<issuerCat>UST</issuerCat><debtSec><maturityDt>2055-05-15</maturityDt><annualizedRt>4.75</annualizedRt></debtSec>')))
        self.assertEqual(list(owned), ["67066G104"])
        self.assertEqual(f["n"], 5)
        self.assertEqual(f["kinds"], {"cash": 0.6, "bond": 0.25, "swap": -0.2, "stock": 0.15})
        self.assertEqual(f["countries"], {"US": 0.35, "TW": 0.05})          # cash and swaps are nowhere
        self.assertEqual(f["issuers"], {"treasury": 0.25})
        self.assertEqual(f["due"], [0, 0, 0, 0, 0, 0.25])
        self.assertEqual([h["n"] for h in f["top"]], ["U.S. Treasury Bonds", "Nvidia Corp", "Taiwan Semi"])
        self.assertEqual((f["top"][0]["due"], f["top"][0]["rate"]), ("2055-05-15", 4.75))

    def test_names_are_put_in_small_letters(self):
        for a, b in (("NVIDIA CORP", "Nvidia Corp"), ("SAP SE", "SAP SE"), ("ASML HOLDING NV", "ASML Holding NV"), ("BP PLC", "BP Plc"), ("Bank of Nova Scotia/The", "Bank of Nova Scotia"), ("THE GAP INC", "The Gap Inc"), ("KLA", "KLA")):
            self.assertEqual(F._title(a), b)

    def test_category_given_as_other(self):
        _, _, f = E.parse(report(sec(cat="", more='<assetConditional desc="x" assetCat="OTHER"/>')))
        self.assertEqual(f["kinds"], {"other": 0.1})

    def test_months_and_their_net_assets(self):
        got = E.parse_flows(report("", FLOWS))
        self.assertEqual(got["2026-07"], [25, 5, 100])
        self.assertEqual(got["2026-06"], [10, 0, 160])     # 100 less 20 new money, before halving
        self.assertEqual(got["2026-05"], [3, 1, 120])      # 160 less 10, before gaining a quarter

    def test_january_goes_back_into_the_year_before(self):
        x = report("", FLOWS).getvalue().replace(b"2026-07-31", b"2026-01-31")
        self.assertEqual(sorted(E.parse_flows(io.BytesIO(x))), ["2025-11", "2025-12", "2026-01"])


class Due(unittest.TestCase):
    def test_a_report_kept_without_its_facts_is_read_again(self):
        t, p = date(2026, 12, 23), date(2026, 9, 30)
        self.assertTrue(E.is_due(p, t, t, facts=False))
        self.assertFalse(E.is_due(None, t, t, facts=False))   # files no report: nothing to read


class Page(unittest.TestCase):
    def test_times(self):
        for name, k in (("Direxion Daily Semiconductor Bull 3X ETF", 3), ("Direxion Daily Semiconductor Bear 3X Shares", -3), ("ProShares UltraPro QQQ", 3),
                        ("ProShares UltraPro Short QQQ", -3), ("ProShares Ultra Semiconductors", 2), ("GraniteShares 2x Long NVDA Daily ETF", 2),
                        ("State Street SPDR S&P 500 ETF Trust", None), ("PIMCO Ultra Short Term Bond ETF", None), ("ProShares Short S&P500 -1x Shares", -1)):
            self.assertEqual(F.times(name), k, name)

    def test_mix_fills_up_with_cash_and_drops_swap_losses(self):
        self.assertEqual(F.mix({"stock": 0.9}), [["stock", 0.9], ["cash", 0.1]])
        self.assertEqual(F.mix({"stock": 0.6, "cash": 0.6, "swap": -0.2}), [["stock", 0.5], ["cash", 0.5]])
        self.assertEqual(F.mix({}), [])

    def test_overlap_counts_only_the_stocks(self):
        self.assertAlmostEqual(F.overlap({"A": .2, "B": .2}, {"A": .5, "C": .5}), .5)
        self.assertEqual(F.overlap({}, {"A": 1}), 0)

    def test_alike_prefers_the_same_stocks(self):
        q = {"BIG": {"size": 9e10}, "SMALL": {"size": 2e7}, "FAR": {"size": 9e11}, "NOSIZE": {"size": None}}
        rows = F.alike({"BIG": 1, "SMALL": 1, "FAR": .1, "NOSIZE": 1}, q)
        self.assertEqual([r["symbol"] for r in rows], ["BIG", "SMALL"])

    def test_bond_funds_by_issuer_and_length(self):
        fund = lambda due, who="treasury": {"kinds": {"bond": .98}, "issuers": {who: .98}, "due": due, "countries": {"US": .98}}
        kind, got = F.like_mix(fund([0, 0, 0, 0, 0, 1]), {"LONG": fund([0, 0, 0, 0, .1, .9]), "SHORT": fund([1, 0, 0, 0, 0, 0]), "CORP": fund([0, 0, 0, 0, 0, 1], "corporate"),
                                                         "STOCKS": {"kinds": {"stock": 1}, "countries": {"US": 1}}})
        self.assertEqual((kind, {k: round(v, 2) for k, v in got.items()}), ("bonds", {"LONG": .9, "SHORT": 0, "CORP": 0}))

    def test_foreign_funds_by_country(self):
        fund = lambda **c: {"kinds": {"stock": .99}, "countries": c}
        self.assertEqual(F.like_mix(fund(JP=.5, GB=.5), {"X": fund(JP=.5, US=.5)}), ("countries", {"X": .5}))
        self.assertEqual(F.like_mix(fund(US=1), {"X": fund(US=1)}), (None, {}))      # US funds are compared by their stocks

    def test_money_market_funds_are_cash(self):
        _, _, f = E.parse(report(sec("ProShares GENIUS Money Market ETF", "70", "EC") + sec("Apple Inc", "30")))
        self.assertEqual(f["kinds"], {"cash": .7, "stock": .3})

    def test_weights_follow_prices(self):
        rows = F.to_today([{"s": "A", "w": .5}, {"s": "B", "w": .4}, {"s": None, "w": .1}], {"A": 1.1, "B": 2.2}, 1.1)
        self.assertEqual([(r["s"], r["w"]) for r in rows], [("B", .8), ("A", .5), (None, .1)])

    def test_industries_of_a_sector_fund(self):
        top, known = [{"s": "A", "w": .4}, {"s": "B", "w": .3}, {"s": "C", "w": .2}, {"s": None, "w": .1}], {"A": "Chips", "B": "Tools", "C": "Chips"}
        self.assertEqual(F.industries(top, known, 1), [["Chips", .6], ["Tools", .3]])
        self.assertEqual(F.industries(top, {"A": "Chips", "B": "Tools"}, 1), [])       # a third is unknown
        self.assertEqual(F.industries(top, dict.fromkeys("ABC", "Chips"), 1), [])      # nothing to split

    def test_often(self):
        self.assertEqual(F.often(["2026-09-22", "2026-06-24", "2026-03-25"]), 4)
        self.assertEqual(F.often(["2026-12-01", "2026-11-03", "2026-10-01"]), 12)
        self.assertIsNone(F.often(["2026-12-01"]))

    def test_compare_needs_half_a_year(self):
        d = [f"2026-{m:02d}-{n:02d}" for m in range(1, 7) for n in range(1, 26)]
        c = F.compare({x: 100 + i for i, x in enumerate(d)}, {x: 10 for x in d}, 3)
        self.assertEqual((c["fund"][0], c["fund"][-1], c["index"][-1], c["days"][-1]), (0, 1.49, 0, d[-1]))
        self.assertIsNone(F.compare({"2026-01-01": 1}, {"2026-01-01": 1}, 3))

    def test_a_company_is_no_fund(self):
        self.assertIsNone(F.about({"defaultKeyStatistics": {"yield": None}}, lambda v: v))


if __name__ == "__main__":
    unittest.main()
