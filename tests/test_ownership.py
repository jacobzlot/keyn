"""
Ownership figures on the stock page (ownership.py).
  python -m unittest discover tests
"""
import datetime
import unittest

import ownership as O
import screener_data

D = datetime.date
SPLIT = [(D(2026, 11, 23), 8.0)]


def held(**k):
    return {c: {"name": c, "shares": n, "value": n * 100} for c, n in k.items()}


class Factor(unittest.TestCase):
    def test_only_later_splits_count(self):
        self.assertEqual(O.factor(SPLIT, "2026-09-30"), 8)
        self.assertEqual(O.factor(SPLIT, D(2026, 11, 23)), 1)   # that day's shares are already the new ones
        self.assertEqual(O.factor(None, "2026-09-30"), 1)


class Funds(unittest.TestCase):
    def test_shares_in_and_out(self):
        d = O.funds(held(a=120, b=50, n=30), held(a=100, b=80, g=40, late=70), {"a", "b", "n", "g"}, {"a", "b", "g", "n", "late"}, 1000, 10, 2, 2)
        self.assertEqual(d["flow"], {"increased": 40, "new": 60, "decreased": 60, "closed": 80})   # one that hasn't reported yet sold nothing
        self.assertIsNone(O.funds(held(a=1), {}, {"a"}, set())["flow"])

    def test_split_since_the_quarter(self):   # SanDisk: 9% of the company until the shares were restated
        d = O.funds(held(a=100, b=50), held(a=80, b=50), {"a", "b"}, {"a", "b"}, 1600, 12.5, 8, 8)
        self.assertEqual((d["shares"], d["ownership_pct"], d["value"]), (1200, 75.0, 15000))
        self.assertEqual(d["list"][0], {"name": "a", "shares": 800, "value": 10000.0, "pct_out": 50.0, "status": "increased", "cik": "a", "url": None,
                                        "prev_shares": 640, "change": 160})
        self.assertEqual(d["list"][1]["status"], "unchanged")

    def test_each_fund_links_to_its_report(self):
        d = O.funds({"102909": {"name": "V", "shares": 5, "value": 5, "accession": "0000102909-26-000031"}}, {}, {"102909"}, {"102909"})
        self.assertEqual(d["list"][0]["url"], "https://www.sec.gov/Archives/edgar/data/102909/000010290926000031/0000102909-26-000031-index.htm")

    def test_split_between_the_quarters(self):
        d = O.funds(held(a=800), held(a=100), {"a"}, {"a"}, 1600, 1, 1, 8)
        self.assertEqual((d["list"][0]["status"], d["shares_change_pct"]), ("unchanged", 0))

    def test_late_filer_has_not_sold(self):   # Norges files later than most: its Apple shares were shown as sold
        d = O.funds(held(a=110), held(a=100, late=500, gone=40), {"a", "gone"}, {"a", "late", "gone"}, 1000, 1)
        self.assertEqual([c["name"] for c in d["closed"]], ["gone"])
        self.assertEqual((d["closed_positions"], d["late"]), (1, 1))
        self.assertEqual(d["shares_change_pct"], round((110 / 140 - 1) * 100, 2))

    def test_confidential_report_is_not_a_sale(self):   # Norges Bank files a near-empty report and lists its shares a year later
        was, now = {"norges": 1500, "small": 3, "none": 4}, {"norges": 2, "small": 2, "none": 0, "first": 9}
        self.assertEqual(O.reported(now, was), {"small", "first"})
        self.assertEqual(O.reported(was, now), {"norges", "small", "none"})

    def test_new_to_the_filings_is_not_a_purchase(self):
        d = O.funds(held(a=100, first=900, new=5), held(a=100), {"a", "first", "new"}, {"a", "new"}, 2000, 1)
        self.assertEqual({r["name"]: r["status"] for r in d["list"]}, {"first": None, "a": "unchanged", "new": "new"})
        self.assertEqual((d["new_positions"], d["shares_change_pct"]), (1, 5.0))

    def test_no_quarter_before(self):   # a new CUSIP after a reverse split
        d = O.funds(held(a=10), {}, {"a"}, {"a"}, 100, 2)
        self.assertEqual((d["list"][0]["status"], d["shares_change_pct"], d["closed_positions"], d["closed"]), (None, None, None, []))

    def test_nothing_known(self):
        self.assertIsNone(O.funds({}, held(a=1), set(), {"a"}))
        d = O.funds(held(a=10), {}, {"a"}, set())   # no quote: the filings' own value
        self.assertEqual((d["value"], d["ownership_pct"], d["list"][0]["value"]), (1000, None, 1000))


class Quarters(unittest.TestCase):
    def test_partial_first_quarter_is_dropped(self):
        rows = [{"period": D(2026, 3, 31), "holders": 39, "shares": 5.0}, {"period": D(2026, 6, 30), "holders": 1500, "shares": 100.0},
                {"period": D(2026, 9, 30), "holders": 1841, "shares": 110.0}]
        q = O.quarters(rows, SPLIT, 1000)
        self.assertEqual([(x["period"], x["shares"], x["ownership_pct"]) for x in q], [("2026-06-30", 800, 80.0), ("2026-09-30", 880, 88.0)])


class Bias(unittest.TestCase):
    def test_which_way(self):   # shares owned before the reports begin are counted at that quarter's price
        days = [D(2003, 1, 6) + datetime.timedelta(7 * i) for i in range(560)]
        at = lambda before: O.bias(days, [before if d < D(2013, 4, 1) else 40 for d in days], D(2013, 6, 30))
        self.assertEqual([at(20), at(80), at(40)], ["high", "low", None])
        self.assertIsNone(O.bias([D(2013, 3, 1), D(2013, 5, 1)], [1, 9], D(2013, 6, 30)))   # hardly any prices before


class Trades(unittest.TestCase):
    def test_in_todays_shares(self):
        r = O.trades_today([{"trade_date": "2026-11-05", "shares": 10, "price": 1600.0, "value": 16000, "shares_after": 90},
                            {"trade_date": "2026-12-01", "shares": 10, "price": 100.0, "value": 1000, "shares_after": None}], SPLIT)
        self.assertEqual((r[0]["shares"], r[0]["price"], r[0]["shares_after"], r[0]["value"]), (80, 200, 720, 16000))
        self.assertEqual((r[1]["shares"], r[1]["price"]), (10, 100))

    def test_stakes(self):
        t = lambda name, day, code, n, after, direct=True, seq=1: {"owner_name": name, "relationship": "CEO", "trade_date": day, "code": code, "shares": n,
                                                                   "value": n * 10, "shares_after": after, "direct": direct, "accession": "a", "seq": seq}
        rows = [t("X", "2026-12-02", "S", 10, 80, seq=2), t("X", "2026-12-02", "S", 10, 90, seq=1), t("X", "2026-11-01", "G", 5, 200, False),
                t("Y", "2026-12-01", "P", 5, 5), t("Z", "2026-12-01", "A", 5, 5), t("X", "2025-01-01", "S", 999, 1)]
        s = O.stakes(rows, D(2026, 12, 24))
        self.assertEqual([(p["name"], p["sold"], p["bought"], p["kept"]) for p in s], [("X", 20, 0, 280), ("Y", 0, 5, 5)])

    def test_options_sold_the_same_day(self):   # Coca-Cola's chief executive used options and sold only those shares
        t = lambda day, code, n, after, seq: {"owner_name": "X", "trade_date": day, "code": code, "acquired": code == "M", "shares": n, "value": n,
                                              "shares_after": after, "direct": True, "accession": "a", "seq": seq}
        rows = [t("2026-11-27", "S", 50, 100, 2), t("2026-11-27", "M", 50, 150, 1), t("2026-11-10", "S", 30, 100, 3), t("2026-11-10", "F", 10, 130, 2), t("2026-11-10", "M", 25, 140, 1)]
        s = O.stakes(rows, D(2026, 12, 24))[0]
        self.assertEqual((s["sold"], s["pay"], s["kept"]), (80, 65, 100))
        self.assertEqual(s["recent"], 15)   # only what they already owned: 30 sold less the 15 that arrived that day

    def test_recent_sales_apart(self):
        t = lambda day, n, after: {"owner_name": "X", "trade_date": day, "code": "S", "shares": n, "value": n, "shares_after": after, "direct": True, "accession": day, "seq": 1}
        s = O.stakes([t("2026-12-01", 10, 60), t("2026-03-01", 30, 70)], D(2026, 12, 24))[0]
        self.assertEqual((s["sold"], s["recent"], s["kept"]), (40, 10, 60))


class Short(unittest.TestCase):
    def test_split_in_the_history(self):
        h = O.short_history([("2026-11-30", 80.0, 20.0), ("2026-11-13", 10.0, 2.0)], [(D(2026, 9, 30), 125.0)], SPLIT, 800.0, 1000.0)
        self.assertEqual([(x["shares"], x["pct"], x["days"]) for x in h], [(80, 10.0, 4.0), (80, 10.0, 5.0)])

    def test_reverse_split(self):   # Beyond Meat showed 880% sold short
        h = O.short_history([("2026-08-14", 5.0, 1.0), ("2026-07-31", 120.0, 0)], [], [(D(2026, 8, 10), 1 / 30)], 16.0)
        self.assertEqual((round(h[1]["pct"], 1), h[1]["shares"], h[1]["days"]), (25.0, 4, None))

    def test_smaller_company_then(self):
        h = O.short_history([("2026-06-30", 10.0, 1.0)], [(D(2026, 9, 30), 1000.0), (D(2026, 6, 30), 800.0)], [], 500.0)
        self.assertEqual(h[0]["pct"], 2.5)

    def test_float_unknown(self):
        h = O.short_history([("2026-12-15", 10.0, 5.0)], [], [], None)
        self.assertEqual((h[0]["shares"], h[0]["pct"], h[0]["days"]), (10, None, 2.0))


class Float(unittest.TestCase):
    T = D(2026, 12, 28)

    def test_kept(self):   # Apple, and Reddit-like companies with small floats Yahoo's second figure confirms
        self.assertEqual(O.free_float(14507.9e6, 14.6e9, 14.6e9, 0.02, 150e6, 0.0103, None, D(1980, 12, 12), self.T), 14507.9e6)
        self.assertEqual(O.free_float(5.0, 100.0, 100.0, 0.1, 1.0, 0.2, today=self.T), 5.0)

    def test_new_listing(self):   # Anthropic showed 87.6% sold short: Yahoo's float was from before the listing
        a = (224034042, 7730103996, 13.4e9, 0.2169, 113e6, 0.0271)
        self.assertIsNone(O.free_float(*a, None, D(2026, 11, 19), self.T))   # prospectus not read yet: no guess
        f = O.free_float(*a, 1127000000, D(2026, 11, 19), self.T)
        self.assertEqual(round(196307913 / f * 100, 1), 17.4)

    def test_ipo_is_a_floor(self):
        self.assertEqual(O.free_float(60.0, 100.0, 100.0, 0, None, None, 20, D(2026, 1, 5), self.T), 60.0)
        self.assertEqual(O.free_float(15.0, 100.0, 100.0, 0, None, None, 20, D(2026, 1, 5), self.T), 20)
        self.assertEqual(O.free_float(15.0, 100.0, 100.0, 0, None, None, 20, D(2020, 1, 5), self.T), 15.0)

    def test_other_units(self):
        self.assertEqual(O.free_float(37843e6, 5186e6, 5190e6, 0, None, None, None, D(1997, 10, 9), self.T), 5186e6)   # TSMC: Taiwan's shares
        self.assertAlmostEqual(O.free_float(1000.0, 550.0, 1100.0, 0, today=self.T), 500.0)    # Alphabet: both classes
        self.assertAlmostEqual(O.free_float(1.2, 1400.0, 2200.0, 0.01, 8.0, 0.0099, None, D(1996, 5, 9), self.T), 1386.0)   # Berkshire B

    def test_too_crowded(self):   # Rumble: 180% of Yahoo's float sold short, 22% by its own percentage
        self.assertEqual(round(O.free_float(20.0, 100.0, 100.0, 0.8, 21.8, 0.218, None, D(2021, 4, 14), self.T)), 100)     # insiders by votes
        self.assertEqual(O.free_float(60.0, 100.0, 100.0, 0.4, 40.0, 0.62, None, D(2021, 4, 14), self.T), 60.0)   # Lucid: really that high

    def test_nothing_known(self):
        self.assertIsNone(O.free_float(None, None))


class Screener(unittest.TestCase):
    def test_one_quarter_funds(self):   # Norges Bank's near-empty report made whole markets look sold
        now, was = D(2026, 9, 30), D(2026, 6, 30)
        filings = {now: {"norges": 2, "a": 100, "new": 50}, was: {"norges": 1500, "a": 90, "late": 80}}
        asked = {}

        def q(sql, args):
            if "FROM inst_filings\n" in sql:
                return [{"period": p, "filer_cik": c, "n": n} for p in args for c, n in filings[p].items()]
            asked[args[0]] = args[1]
            return [{"symbol": "AAPL", "holders": len(args[1]), "shares": 10}]
        out = screener_data._one_quarter_funds(q, now, was)
        self.assertEqual(asked, {now: ["new"], was: ["late", "norges"]})
        self.assertEqual(out["AAPL", was]["holders"], 2)

    def test_change_is_like_for_like(self):
        now, was = D(2026, 9, 30), D(2026, 6, 30)
        x = {"ins_cov": set(), "periods": (now, was), "closes": {}, "tgt_then": {}, "moves": {}, "top": {},
             "inst": {"AAPL": {now: {"holders": 9, "shares": 1010, "value": 1}, was: {"holders": 12, "shares": 1200, "value": 1}}},
             "one_quarter": {("AAPL", now): {"holders": 1, "shares": 10}, ("AAPL", was): {"holders": 2, "shares": 200}}}
        row = {}
        screener_data._extra_cols(row, x, "AAPL", 1, None, None, False)
        self.assertEqual((row["inst_chg"], row["inst_holders_chg"]), (0.0, 8 / 10 - 1))


if __name__ == "__main__":
    unittest.main()
