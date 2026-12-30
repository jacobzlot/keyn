"""
Insider trades from SEC's quarterly files (jobs/insiders.py).
  python -m unittest discover tests
"""
import io
import unittest
import zipfile
from datetime import date, timedelta
from unittest import mock

from jobs import insiders as I

SUB = "ACCESSION_NUMBER FILING_DATE DOCUMENT_TYPE ISSUERCIK ISSUERTRADINGSYMBOL".split()
OWN = "ACCESSION_NUMBER RPTOWNERCIK RPTOWNERNAME RPTOWNER_RELATIONSHIP RPTOWNER_TITLE RPTOWNER_TXT".split()
TX = ("ACCESSION_NUMBER NONDERIV_TRANS_SK TRANS_DATE TRANS_CODE TRANS_SHARES TRANS_PRICEPERSHARE TRANS_ACQUIRED_DISP_CD "
      "SHRS_OWND_FOLWNG_TRANS DIRECT_INDIRECT_OWNERSHIP").split()


def file(subs, owners, trades):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for name, head, rows in (("SUBMISSION.tsv", SUB, subs), ("REPORTINGOWNER.tsv", OWN, owners), ("NONDERIV_TRANS.tsv", TX, trades)):
            z.writestr(name, "\n".join("\t".join(r) for r in [head, *rows]))
    return b.getvalue()


ONE = file([["a1", "17-FEB-2026", "4", "320193", "AAPL"], ["a2", "18-FEB-2026", "4", "999", "ZZZ"], ["a3", "19-FEB-2026", "3", "320193", "AAPL"],
            ["a4", "20-FEB-2026", "4/A", "320193", "AAPL"]],
           [["a1", "7", "DOE JANE", "Director,Officer", 'CFO "acting"', ""], ["a4", "7", "DOE JANE", "TenPercentOwner", "", ""]],
           [["a1", "1", "15-FEB-2026", "S", "100", "10.5", "D", "900", "D"], ["a1", "2", "15-FEB-2026", "A", "50", "", "A", "950", "I"],
            ["a2", "3", "15-FEB-2026", "P", "1", "1", "A", "1", "D"], ["a3", "4", "15-FEB-2026", "P", "1", "1", "A", "1", "D"],
            ["a4", "5", "15-FEB-2026", "S", "100", "10.5", "D", "900", "D"], ["a4", "6", "16-FEB-2026", "P", "20", "10", "A", "920", "D"]])


class Conn:
    """The few statements backfill() runs, on plain lists."""
    def __init__(self, first=None, done=(), have=()):
        self.first, self.done, self.have, self.rows = first, set(done), have, []

    def execute(self, sql, args=()):
        if sql.startswith("INSERT INTO sec_index_done"):
            self.done.add(args[1])
        out = [(self.first,)] if "min(day)" in sql else [(d,) for d in self.done] if "day FROM" in sql else [(a,) for a in self.have]
        return mock.Mock(fetchone=lambda: out[0], __iter__=None) if "min(day)" in sql else out

    def cursor(self):
        c = mock.MagicMock()
        c.__enter__.return_value.executemany = lambda sql, rows: self.rows.extend(rows)
        return c

    def commit(self):
        pass


class Quarter(unittest.TestCase):
    def test_rows_match_the_nightly_ones(self):
        rows = I.parse_quarter(ONE, {320193: 320193})
        self.assertEqual(rows[0], ("a1", 0, 320193, "AAPL", "DOE JANE", 7, 'CFO "acting", Director', date(2026, 2, 15), date(2026, 2, 17),
                                   "S", False, 100.0, 10.5, 1050.0, 900.0, True))
        self.assertEqual((rows[1][1], rows[1][13], rows[1][15]), (1, None, False))   # a grant has no price, so no value

    def test_other_companies_and_forms_stay_out(self):
        self.assertEqual({r[0] for r in I.parse_quarter(ONE, {320193: 320193})}, {"a1", "a4"})

    def test_an_amendment_does_not_count_a_sale_twice(self):
        rows = I.parse_quarter(ONE, {320193: 320193})
        self.assertEqual([r[9] for r in rows if r[0] == "a4"], ["P"])
        self.assertEqual(sum(r[13] or 0 for r in rows if r[9] == "S"), 1050)


    def test_a_company_under_a_new_number(self):
        rows = I.parse_quarter(ONE, {999: 1000, 1000: 1000})          # its trades from before count as today's company's
        self.assertEqual([(r[0], r[2]) for r in rows], [("a2", 1000)])
        now = {"ZZZ": 1000, "AAPL": 320193}
        self.assertEqual(I.moved(ONE, now, {320193: 320193, 1000: 1000}), {(1000, 999)})
        self.assertEqual(I.moved(ONE, now, {320193: 320193, 1000: 1000, 999: 1000}), set())   # known already


class Backfill(unittest.TestCase):
    def run_it(self, conn, today=date(2026, 12, 24), **kw):
        got = []
        def get(url, **_):
            got.append(url.rsplit("/", 1)[1][:6])
            if kw.get("fail") == got[-1]:
                raise I.requests.HTTPError("404")
            return mock.Mock(content=ONE)
        with mock.patch.object(I, "sec_get", get), mock.patch.object(I, "log"):
            return I.backfill(conn, {320193: 320193}, today), got

    def test_the_quarters_before_the_daily_filings(self):
        c = Conn(first=date(2026, 11, 3))
        (written, failed), got = self.run_it(c)
        self.assertEqual(got, ["2026q3", "2026q2", "2026q1", "2025q4", "2025q3", "2025q2", "2025q1"])
        self.assertEqual((written, failed), (len(c.rows), []))
        self.assertEqual(self.run_it(c), ((0, []), []))      # once each

    def test_older_quarters_keep_only_buys_and_sales(self):
        c = Conn(first=date(2026, 11, 3))
        self.run_it(c)
        grants = [r for r in c.rows if r[9] == "A"]          # one in the file, read for each of 7 quarters
        self.assertEqual(len(grants), 4)
        self.assertEqual(len([r for r in c.rows if r[9] == "S"]), 7)

    def test_nothing_to_load_once_daily_filings_cover_the_year(self):
        self.assertEqual(self.run_it(Conn(first=date(2025, 1, 1))), ((0, []), []))

    def test_a_missing_file_is_tried_again(self):
        c = Conn(first=date(2026, 11, 3))
        (_, failed), got = self.run_it(c, fail="2026q3")
        self.assertEqual((failed, len(got)), (["2026q3: HTTPError: 404"], 7))   # the others still load
        self.assertEqual(self.run_it(c)[1], ["2026q3"])

    def test_the_job_fails_when_a_file_does(self):   # so that the nightly run tries again
        with mock.patch.object(I, "_known", lambda c: {}), mock.patch.object(I, "_tickers", lambda c: {}), mock.patch.object(I, "run") as days, \
                mock.patch.object(I, "backfill", lambda c, k, now: (5, ["2026q3: HTTPError: 404"])):
            self.assertRaises(RuntimeError, I.past, None)
            days.assert_called_once()

    def test_filings_already_held_are_skipped(self):
        c = Conn(first=date(2026, 11, 3), done=[d for d in I.quarter_starts(date(2026, 12, 24)) if d != date(2026, 1, 1)], have=["a1"])
        self.run_it(c)
        self.assertEqual({r[0] for r in c.rows}, {"a4"})

    def test_daily_filings_reach_back_over_a_missing_quarterly_file(self):
        class Db:
            def execute(self, sql, args=()):
                return mock.Mock(fetchone=lambda: (date(2026, 1, 1),))
        for today, days in ((date(2026, 12, 25), 268), (date(2026, 4, 5), 30)):
            with mock.patch.object(I, "_known", lambda c: {}), mock.patch.object(I, "log"), \
                    mock.patch.object(I, "date", mock.Mock(wraps=date, today=lambda t=today: t)), \
                    mock.patch.object(I.sec_index, "pending_days", return_value=[]) as pending:
                I.run(Db())
            self.assertEqual(pending.call_args[0][2], days)       # from 1 April, or the usual 30

    def test_a_day_with_a_failed_filing_is_read_again_at_first(self):
        for age, again in ((1, True), (10, False)):
            day, marked = date.today() - timedelta(age), []
            conn = mock.Mock(); conn.execute.return_value.fetchone.return_value = (None,); conn.execute.return_value.__iter__ = lambda s: iter([])
            with mock.patch.object(I, "_known", lambda c: {1: 1}), mock.patch.object(I, "log"), \
                    mock.patch.object(I.sec_index, "pending_days", return_value=[day]), \
                    mock.patch.object(I.sec_index, "filings", return_value=[("4", 1, "x/a1.txt")]), \
                    mock.patch.object(I.sec_index, "mark_done", lambda c, j, d: marked.append(d)), \
                    mock.patch.object(I, "fetch", lambda item: (item[0], None, ValueError("cut off"))):
                I.run(conn)
            self.assertEqual(marked == [], again)

    def test_a_quarter_held_only_in_part_ends_the_chart(self):
        import app
        starts = I.quarter_starts(date(2026, 12, 25)) + [date(2026, 10, 1)]
        def quarters(daily, loaded):
            rows = [{"start": s, "trades": 1} for s in starts]
            with mock.patch.object(app, "_db_rows", side_effect=[[{"daily": daily, "quarters": loaded}], rows]):
                q = app._insider_quarters(1)
            return len(q["quarters"]), q["quarters_from"]
        old = starts[:5]                                          # up to the first quarter of 2026
        self.assertEqual(quarters(date(2026, 6, 8), old), (3, "2026-06-08"))
        self.assertEqual(quarters(date(2026, 4, 1), old), (8, "2025-01-01"))
        self.assertEqual(quarters(date(2026, 6, 8), old + [date(2026, 4, 1)]), (8, "2025-01-01"))
        self.assertEqual(quarters(date(2026, 11, 3), []), (1, "2026-11-03"))

    def test_quarters_over_a_year_end(self):
        self.assertEqual(I.quarter_starts(date(2027, 1, 5))[-4], date(2026, 1, 1))
        self.assertEqual(I.next_quarter(date(2026, 10, 1)), date(2027, 1, 1))


if __name__ == "__main__":
    unittest.main()
