"""
What funds paid for their shares, estimated from their quarterly reports (jobs/fund_costs.py, ownership.cost).
"""
import datetime
import io
import unittest
import zipfile

import ownership
from jobs import fund_costs as F

D = datetime.date
Q = [D(2025, 3, 31), D(2025, 6, 30), D(2025, 9, 30), D(2025, 12, 31)]


def book(steps, first=True):
    """steps: [(shares or None for no report, price, split, positions)]"""
    b = F.Book({1: ["A"]})
    if not first:
        b.positions[1], b.began = 10, D(2013, 6, 30)
    for q, (n, p, k, pos) in zip(Q, steps):
        b.step(q, {1: pos} if n is not None else {}, {1: {"A": n}} if n else {}, {"A": p} if p else {}, {"A": k})
    return next(iter(b.rows(Q[len(steps) - 1])), None)


class Position(unittest.TestCase):
    def test_buying_moves_the_average_and_selling_does_not(self):
        r = book([(100, 10, 1, 10), (300, 40, 1, 10), (150, 90, 1, 10)], first=False)
        self.assertEqual((r[3], r[4] / r[3], r[5], r[6]), (150, 30, Q[0], False))   # (100×10 + 200×40) / 300

    def test_owned_in_the_first_report(self):
        self.assertEqual(book([(100, 10, 1, 10)])[4:], (1000, Q[0], True))

    def test_first_report_later(self):   # what it paid for shares it already had can't be told, also after it adds some
        b = F.Book({1: ["A", "B"]}, began=D(2013, 6, 30))
        b.step(Q[0], {1: 10}, {1: {"A": 100}}, {"A": 10}, {})
        b.step(Q[1], {1: 10}, {1: {"A": 200, "B": 5}}, {"A": 10, "B": 3}, {})
        self.assertEqual([r[4] for r in b.rows(Q[1])], [None, 15])

    def test_took_over(self):   # Vanguard's holdings went on under two new filers
        b = F.Book({2: ["A"], 3: ["A"]}, {2: 1, 3: 1})
        b.step(Q[0], {1: 10}, {1: {"A": 100}}, {"A": 10}, {})
        b.step(Q[1], {1: 10}, {1: {"A": 200}}, {"A": 20}, {})
        b.step(Q[2], {2: 10, 3: 10}, {2: {"A": 240}, 3: {"A": 500}}, {"A": 9}, {"A": 2})   # split 2 for 1: 400 at 7.50
        self.assertEqual([(r[1], r[3], r[4], r[5], r[6]) for r in b.rows(Q[2])], [(2, 240, 1800, Q[0], True), (3, 500, 3000 + 900, Q[0], True)])

    def test_selling_everything_starts_over(self):
        r = book([(100, 10, 1, 10), (0, 20, 1, 10), (50, 30, 1, 10)])
        self.assertEqual((r[4] / r[3], r[5], r[6]), (30, Q[2], False))
        self.assertIsNone(book([(100, 10, 1, 10), (0, 20, 1, 10)]))

    def test_split(self):   # 4 for 1: the same money in four times the shares
        r = book([(100, 40, 1, 10), (400, 11, 4, 10), (800, 20, 1, 10)])
        self.assertEqual((r[3], r[4]), (800, 100 * 40 + 400 * 20))

    def test_left_out_of_one_report(self):
        r = book([(100, 10, 1, 10), (0, 20, 1, 10), (220, 15, 2, 10)])   # back at the same size, after a split
        self.assertEqual((r[3], r[4], r[5]), (220, 1000 + 20 * 15, Q[0]))
        self.assertEqual(book([(100, 10, 1, 10), (0, 20, 1, 10), (300, 15, 1, 10)])[4:6], (4500, Q[2]))   # sold, then bought
        self.assertEqual(book([(100, 10, 1, 10), (0, 20, 1, 10), (0, 20, 1, 10), (100, 15, 1, 10)])[4], 1500)

    def test_both_cusips(self):
        got = F.by_stock({1: {"new": 100, "old": 101}, 2: {"new": 100, "old": 40}, 3: {"old": 7}, 4: {"late": 5}},
                         {"new": "A", "old": "A", "late": "A"}, {"new": "A"}, {"old"})
        self.assertEqual(got, {1: {"A": 101}, 2: {"A": 140}, 3: {"A": 7}, 4: {}})

    def test_full_report_once_a_year(self):   # Norges Bank: one position in the other three
        b, q = F.Book({1: ["A"]}), D(2013, 3, 31)
        for i in range(9):
            full = i % 4 == 3
            b.step(q, {1: 2000 if full else 1}, {1: {"A": 100 + i}} if full else {}, {"A": 10 + i}, {})
            q = F.next_end(q + F.timedelta(1))
        (r,) = b.rows(q)
        self.assertEqual((r[3], r[4], r[5], r[6]), (107, 103 * 13 + 4 * 17, D(2013, 12, 31), True))
        for _ in range(3):   # small for a year: it sold
            b.step(q, {1: 1}, {}, {"A": 9}, {})
            q = F.next_end(q + F.timedelta(1))
        self.assertEqual(list(b.rows(q)), [])

    def test_no_report_and_a_confidential_one(self):
        for gap in ((None, 20, 1, 0), (0, 20, 1, 3)):
            r = book([(100, 10, 1, 1000), gap, (100, 30, 1, 1000)])
            self.assertEqual((r[4] / r[3], r[5]), (10, Q[0]))

    def test_no_price(self):
        self.assertIsNone(book([(100, None, 1, 10)])[4])
        self.assertEqual(book([(100, None, 1, 10), (0, 5, 1, 10), (10, 5, 1, 10)])[4], 50)


def data_set(subs, cover, info):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for name, rows in (("SUBMISSION", subs), ("COVERPAGE", cover), ("INFOTABLE", info)):
            z.writestr(f"x/{name}.tsv", "\n".join("\t".join(map(str, r)) for r in rows))
    return b.getvalue()


class Files(unittest.TestCase):
    def test_read_set(self):
        subs = [("ACCESSION_NUMBER", "FILING_DATE", "SUBMISSIONTYPE", "CIK", "PERIODOFREPORT")] + [
            ("a1", "14-FEB-2022", "13F-HR", "0000000001", "31-DEC-2021"), ("a2", "20-FEB-2022", "13F-HR/A", 1, "31-DEC-2021"),
            ("b1", "10-FEB-2022", "13F-HR", 2, "31-DEC-2021"), ("b2", "11-FEB-2022", "13F-HR/A", 2, "31-DEC-2021"),
            ("n1", "11-FEB-2022", "13F-NT", 3, "31-DEC-2021"), ("o1", "11-FEB-2022", "13F-HR", 1, "30-SEP-2021"), ("u1", "11-FEB-2022", "13F-HR", 9, "31-DEC-2021")]
        cover = [("ACCESSION_NUMBER", "ISAMENDMENT", "AMENDMENTTYPE"), ("a1", "", ""), ("a2", "Y", "NEW HOLDINGS"), ("b1", "", ""), ("b2", "Y", "RESTATEMENT")]
        h = ("ACCESSION_NUMBER", "INFOTABLE_SK", "NAMEOFISSUER", "TITLEOFCLASS", "CUSIP", "VALUE", "SSHPRNAMT", "SSHPRNAMTTYPE", "PUTCALL")
        row = lambda acc, cusip, value, n, kind="SH", put="": (acc, 1, 'THE "X" CO', "COM", cusip, value, n, kind, put)
        info = [h, row("a1", "037833100", 1000, 10_000), row("a1", "037833100", 500, 5_000), row("a1", "594918104", 5, 5), row("a1", "037833100", 9, 9, put="Put"),
                row("a1", "037833100", 9, 9, "PRN"), row("a2", "88160R101", 30, 100), row("b1", "037833100", 1, 1), row("b2", "37833100", 200, 2_000),
                row("o1", "037833100", 7, 7), row("u1", "037833100", 7, 7)]
        period, reports, held, worth = F.read_set(data_set(subs, cover, info), {1: {"AAPL", "TSLA"}, 2: {"AAPL"}, 3: {"AAPL"}}, {"037833100": "AAPL", "88160R101": "TSLA"})
        self.assertEqual(period, D(2021, 12, 31))
        self.assertEqual(reports, {1: 3, 2: 1})   # a later file adds to the report, a restatement replaces it
        self.assertEqual(held, {1: {"037833100": 15_000, "88160R101": 100}, 2: {"037833100": 2_000}})
        self.assertEqual(worth["037833100"], 100)   # in thousands back then

    def test_names(self):
        self.assertEqual([F.set_start(x) for x in ("/a/2013q2_form13f.zip", "/a/01jan2024-29feb2024_form13f.zip", "/a/readme.zip")], [D(2013, 4, 1), D(2024, 1, 1), None])

    def test_earlier_cusips(self):
        lists = [{"OLD000001": "GOOG", "MSFT00001": "MSFT", "DEAD00001": "NEW"}, {"OLD000001": "GOOG", "MSFT00001": "MSFT"}, {}, {}, {},
                 {"MID000001": "GOOG", "MSFT00001": "MSFT"}, {"NOW000001": "GOOGL", "MID000001": "GOOG"}, {"NOW000001": "GOOG", "NEW000001": "NEW"}]
        now = {"NOW000001": "GOOGL", "MSFT00001": "MSFT", "NEW000001": "NEW"}
        self.assertEqual(F.earlier(now, lists), {})   # it first traded as GOOGL, which nothing did before; NEW was another company long ago
        lists[6] = {"NOW000001": "GOOG"}
        self.assertEqual(F.earlier(now, lists), {"MID000001": "GOOGL"})

    def test_due_period(self):
        self.assertEqual([F.due_period(d) for d in (D(2026, 12, 25), D(2026, 11, 14), D(2026, 11, 15))], [D(2026, 9, 30), D(2026, 6, 30), D(2026, 9, 30)])


class Newest(unittest.TestCase):
    def test_cost(self):
        b = {"shares": 100, "paid": 1000, "since": D(2020, 3, 31), "early": False}
        q = D(2026, 9, 30)
        self.assertEqual(ownership.cost(b, 200, 30, q), {"cost": 20, "since": "2020-03-31", "early": False})
        self.assertEqual(ownership.cost(b, 50, 30, q)["cost"], 10)
        self.assertEqual(ownership.cost(None, 50, 30, q, True), {"cost": 30, "since": "2026-09-30", "early": False})
        self.assertIsNone(ownership.cost(None, 50, 30, q))             # held before, but never followed
        self.assertIsNone(ownership.cost({**b, "paid": None}, 50, 30, q))
        self.assertIsNone(ownership.cost(b, 200, None, q))


if __name__ == "__main__":
    unittest.main()
