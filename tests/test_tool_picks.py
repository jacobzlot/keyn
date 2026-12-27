"""
What the Technicals and Options pages open on (tool_picks.py).
  python -m unittest discover tests
"""
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import tool_picks as T  # noqa: E402

TODAY = dt.date(2026, 12, 28)
BASE = {"name": "A company", "price": 100, "change_pct": 0.01, "market_cap": 50e9, "dollar_vol": 1e9, "options": "Yes", "primary": "Yes",
        "is_spac": "No", "rsi": 50, "vs_ma50": 0, "vs_ma200": 0, "off_high": -0.2, "rel_volume": 1, "perf_3m": 0, "keyn": 5, "technical": 3,
        "vol_1y": 0.4}


def table(*rows):
    rows = [{**BASE, "symbol": f"S{i}", "sector": f"sector {i}", **r} for i, r in enumerate(rows)]
    keys = {k for r in rows for k in r}
    return {"n": len(rows), "as_of": "2026-12-28", "cols": {k: [r.get(k) for r in rows] for k in keys}}


def syms(rows):
    return [r["s"] for r in rows]


class Signals(unittest.TestCase):
    def test_each_signal(self):
        out = T.signals(table({"off_high": -0.01, "market_cap": 10e9}, {"off_high": 0, "market_cap": 90e9}, {"rsi": 22}, {"rsi": 18}, {"rsi": 81},
                              {"rel_volume": 4}, {"vs_ma50": .1, "vs_ma200": .2, "perf_3m": .5}))["signals"]
        self.assertEqual(syms(out["highs"]["rows"]), ["S1", "S0"])       # the biggest first
        self.assertEqual(syms(out["oversold"]["rows"]), ["S3", "S2"])    # the lowest first
        self.assertEqual([syms(out[k]["rows"]) for k in ("overbought", "volume", "trend")], [["S4"], ["S5"], ["S6"]])

    def test_leaves_out_what_is_unknown_small_or_a_second_listing(self):
        out = T.signals(table({"rsi": None}, {"rsi": 10, "market_cap": 1e9}, {"rsi": 10, "market_cap": None}, {"rsi": 10, "primary": "No"},
                              {"rsi": 10, "is_spac": "Yes"}, {"rsi": 10, "price": None}))["signals"]
        self.assertEqual(out["oversold"], {"n": 0, "rows": []})

    def test_counts_all_and_shows_some(self):
        out = T.signals(table(*[{"rsi": 20}] * 30))["signals"]["oversold"]
        self.assertEqual((out["n"], len(out["rows"])), (30, T.SHOWN))

    def test_a_table_without_a_column(self):
        t = table({"off_high": 0})
        del t["cols"]["rel_volume"]
        self.assertEqual(T.signals(t)["signals"]["volume"]["rows"], [])


class Ideas(unittest.TestCase):
    def test_who_is_picked(self):
        out = T.option_ideas(table({"keyn": 9, "technical": 4.5}, {"keyn": 10, "technical": 4}, {"keyn": 9, "technical": 2}, {"keyn": 1, "technical": 1.5},
                                   {"earnings_at": "2027-01-06"}, {"earnings_at": "2027-02-20", "vol_1y": .15}), TODAY)
        self.assertEqual([syms(out[k]) for k in ("up", "down", "move", "flat")], [["S1", "S0"], ["S3"], ["S4"], ["S5"]])

    def test_the_expiry_fits_the_report(self):
        out = T.option_ideas(table({"earnings_at": "2027-01-06"}, {"earnings_at": dt.date(2027, 1, 22), "vol_1y": .1}), TODAY)
        report = next(r for r in out["move"] if r["s"] == "S0")
        self.assertEqual((report["earn"], report["after"], report["days"]), (9, 10, 12))        # after it
        self.assertEqual([(r["s"], r["days"]) for r in out["flat"]], [("S1", 23)])              # before it

    def test_only_what_trades_enough(self):
        good = {"keyn": 10, "technical": 5}
        out = T.option_ideas(table({**good, "options": "No"}, {**good, "dollar_vol": 1e6}, {**good, "dollar_vol": None}, {**good, "market_cap": 1e9}), TODAY)
        self.assertEqual(out["up"], [])

    def test_a_sector_fills_two_places(self):
        out = T.option_ideas(table(*[{"keyn": 10, "technical": 5, "sector": "Technology"}] * 5, {"keyn": 8, "technical": 4, "sector": "Energy"}), TODAY)
        self.assertEqual(syms(out["up"]), ["S0", "S1", "S5"])

    def test_a_past_or_broken_date_is_no_date(self):
        out = T.option_ideas(table({"earnings_at": "2026-12-01"}, {"earnings_at": "soon"}, {"earnings_at": None}), TODAY)
        self.assertEqual((out["move"], out["flat"]), ([], []))


if __name__ == "__main__":
    unittest.main()
