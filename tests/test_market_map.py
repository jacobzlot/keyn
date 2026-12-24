"""
The stock markets of the Market Map (market_map.py, jobs/markets.py).
  python -m unittest discover tests
"""
import unittest

import market_map as mm
from jobs import markets


def member(s, n="A Company", ind="Banks - Regional"):
    return {"symbol": s, "name": n, "sector": "Financial Services", "industry": ind}


def quote(cap=100, ch=1.0, price=10, **kw):
    return {"marketCap": cap, "regularMarketChangePercent": ch, "regularMarketPrice": price, **kw}


class Listed(unittest.TestCase):
    def test_ordinary_shares_only(self):
        for key, sym, name, want in [
                ("us", "AAPL", "Apple Inc.", True), ("us", "BRK-B", "Berkshire Hathaway Inc.", True),
                ("us", "BAC-PL", "Bank of America Corporation", False),
                ("hk", "0700.HK", "TENCENT", True), ("hk", "80700.HK", "TENCENT-R", False),
                ("ca", "RY.TO", "Royal Bank of Canada", True), ("ca", "ELF-PH.TO", "E-L Financial Corporation Limited", False), ("ca", "BIP-UN.TO", "Brookfield Infrastructure", True),
                ("ca", "AAPL.TO", "APPLE CDR (CAD HEDGED)", False),
                ("gb", "SHEL.L", "SHELL PLC ORD EUR0.07", True), ("gb", "BT-A.L", "BT GROUP PLC ORD 5P", True),
                ("gb", "0R2V.L", "Apple Inc.", False), ("gb", "BP-A.L", "BP PLC 8% CUM 1ST PRF #1", False),
                ("gb", "SAN.L", "SANTANDER UK PLC 10 3/8% NON-CU", False), ("de", "VOW3.DE", "Volkswagen AG", True),
                ("il", "TEVA.TA", "Teva", True), ("in", "M&M.NS", "Mahindra & Mahindra Limited", True),
                ("in", "BAJAJ-AUTO.NS", "Bajaj Auto Limited", True), ("in", "XYZ-SM.NS", "Small Ltd", False),
                ("hk", "6288.HK", "FAST RETAIL-DRS", False),
                ("jp", "7203.T", "TOYOTA MOTOR CORP", True), ("jp", "25935.T", "ITO EN PREF", False),
                ("cn", "600519.SS", "Kweichow Moutai Co., Ltd.", True), ("cn", "900901.SS", "INESA", False),
                ("us", "AAPL", None, False)]:
            self.assertEqual(mm.listed(key, sym, name), want, sym)


class Labels(unittest.TestCase):
    def test_short_name(self):
        for full, short in [("Toyota Motor Corporation", "Toyota Motor"), ("Kweichow Moutai Co., Ltd.", "Kweichow Moutai"),
                            ("SoftBank Group Corp.", "SoftBank"), ("Holdings Ltd", "Holdings"), ("Henkel AG & Co. KGaA", "Henkel"), ("BP p.l.c.", "BP"),
                            ("Vodafone Group Public Limited Company", "Vodafone"), ("Bank Leumi le-Israel B.M.", "Bank Leumi le-Israel"), ("", ""), (None, "")]:
            self.assertEqual(mm.short_name(full), short)

    def test_tile_label(self):
        self.assertEqual(mm.tile_label("us", "BRK-B", {}, "Berkshire"), "BRK.B")
        self.assertEqual(mm.tile_label("ca", "BBD-B.TO", {}, "Bombardier Inc."), "BBD.B")
        self.assertEqual(mm.tile_label("hk", "0700.HK", {"shortName": "TENCENT"}, "Tencent Holdings Limited"), "TENCENT")
        self.assertEqual(mm.tile_label("hk", "0700.HK", {}, "Tencent Holdings Limited"), "Tencent")


class Build(unittest.TestCase):
    def test_two_share_classes_share_the_company(self):
        got = mm.build("us", [member("GOOGL", "Alphabet Inc."), member("GOOG", "Alphabet Inc."), member("X", "Other")],
                       {"GOOGL": quote(1000), "GOOG": quote(990), "X": quote(500)})
        self.assertEqual([(t["s"], t.get("w")) for t in got], [("GOOGL", 500), ("GOOG", 495), ("X", None)])
        self.assertEqual(got[0]["mc"], 1000)   # the tooltip still tells the whole value

    def test_classes_named_apart(self):   # the S&P 500 list
        got = [{"n": "Alphabet Inc. (Class A)", "mc": 100}, {"n": "Alphabet Inc. (Class C)", "mc": 98}, {"n": "Fox", "mc": 9}]
        mm.split_classes(got)
        self.assertEqual([t.get("w") for t in got], [50, 49, None])

    def test_other_currencies(self):
        q = {"A.L": quote(100, currency="GBP"), "B.L": quote(100, currency="USD"), "C.L": quote(100, currency="EUR"),
             "D.L": quote(60, currency="GBp"), "E.L": quote(None, price=500, sharesOutstanding=10, currency="GBp")}
        self.assertEqual(mm.currencies("gb", q), ["EUR", "USD"])
        got = mm.build("gb", [member(s, s) for s in q], q, {"USD": 0.75, "EUR": None})
        # pence: the market cap is in pounds already, and is worked out from the price where it is missing
        self.assertEqual([(t["s"], t["mc"], t.get("cur")) for t in got],
                         [("A.L", 100, None), ("B.L", 75, "USD"), ("D.L", 60, "GBp"), ("E.L", 50, "GBp")])

    def test_missing_values(self):
        q = {"A": quote(None, sharesOutstanding=7), "B": quote(None), "C": quote(ch=None), "D": quote(5, 0)}
        got = mm.build("us", [member(s, s) for s in "ABCDE"], q)
        self.assertEqual([(t["s"], t["mc"], t["ch"]) for t in got], [("A", 70, 1.0), ("D", 5, 0)])


class Job(unittest.TestCase):
    """fetches against a pretend Yahoo"""
    def yahoo(self, n):
        def get(path, params=None, crumb=False, timeout=8, body=None):
            if "quoteSummary" in path:
                self.asked.append(path.rsplit("/", 1)[1])
                return {"quoteSummary": {"result": [{"assetProfile": {"sector": "S", "industry": "I"}}]}}
            at = body["offset"]
            return {"finance": {"result": [{"quotes": [{"symbol": f"{1000 + i}.HK", "longName": f"C{i}"}
                                                       for i in range(at, min(n, at + body["size"]))]}]}}
        self.asked = []
        return get

    def test_looks_up_only_new_companies(self):
        known = {f"{1000 + i}.HK": ("S0", "I0") for i in range(398)}
        rows = markets.members("hk", known, self.yahoo(700))
        self.assertEqual(len(rows), 400)
        self.assertEqual(sorted(self.asked), ["1398.HK", "1399.HK"])
        self.assertEqual((rows[0], rows[-1]), (("1000.HK", "C0", "S0", "I0"), ("1399.HK", "C399", "S", "I")))

    def test_keeps_only_home_companies(self):
        away = {"ILA1": "Israel", "ILA2": "United States", "ILA3": None, "ORA": "United States"}

        def get(path, params, body=None, **kw):
            if path.startswith("/v10"):
                who = away.get(path.split("/")[-1][:-3], "Israel")
                return {"quoteSummary": {"result": [{"assetProfile": {"sector": "S", "industry": "I", "country": who} if who else {}}]}}
            names = (list(away) + [f"I{i}" for i in range(400)])[body["offset"]:body["offset"] + body["size"]]
            return {"finance": {"result": [{"quotes": [{"symbol": s + ".TA", "longName": s} for s in names]}]}}
        out = set()
        rows = markets.members("il", {}, get, out)
        self.assertEqual([r[0] for r in rows[:3]], ["ILA1.TA", "ORA.TA", "I0.TA"])   # ORA is abroad but on the index
        self.assertEqual((len(rows), out), (200, {"ILA2.TA", "ILA3.TA"}))

    def test_a_short_list_is_refused(self):
        with self.assertRaises(RuntimeError):
            markets.members("hk", {}, self.yahoo(20))


class Seed(unittest.TestCase):
    def test_every_market_ships_a_clean_list(self):
        for key, m in mm.MARKETS.items():
            rows = mm.seed_members(key)
            self.assertGreaterEqual(len(rows), m["size"] * markets.MIN_SHARE, key)
            self.assertEqual(len(rows), len({r["symbol"] for r in rows}), key)
            for r in rows:
                self.assertTrue(mm.listed(key, r["symbol"], r["name"]) and r["sector"] and r["industry"], r)


if __name__ == "__main__":
    unittest.main()
