import io
import unittest
from datetime import date, timedelta

from jobs import etf_holdings as E


def sec(cusip="80004C200", pct="1.5", val="1000000", cat="EC", side="Long"):
    return (f"<invstOrSec><name>X</name><cusip>{cusip}</cusip><valUSD>{val}</valUSD><pctVal>{pct}</pctVal>"
            f"<payoffProfile>{side}</payoffProfile><assetCat>{cat}</assetCat></invstOrSec>")


def report(*secs):
    return io.BytesIO(('<?xml version="1.0"?><edgarSubmission xmlns="http://www.sec.gov/edgar/nport"><formData><genInfo>'
                       "<repPdEnd>2026-12-31</repPdEnd><repPdDate>2026-09-30</repPdDate></genInfo><invstOrSecs>"
                       + "".join(secs) + "</invstOrSecs></formData></edgarSubmission>").encode())


class Report(unittest.TestCase):
    def test_owned_shares_only(self):
        period, h, _ = E.parse(report(sec(), sec("037833100", cat="DE"), sec("594918104", side="Short"), sec("000000000"),
                                   sec("N/A"), sec("023135106", pct="N/A"), sec("67066G104", pct="-0.1", val="-5")))
        self.assertEqual(period, date(2026, 9, 30))   # the day of the holdings, not the end of the fund's year
        self.assertEqual(list(h), ["80004C200"])
        self.assertAlmostEqual(h["80004C200"][0], 0.015)

    def test_a_stock_listed_twice_is_added_up(self):
        _, h, _ = E.parse(report(sec(pct="1", val="100"), sec(pct="2", val="200")))
        self.assertAlmostEqual(h["80004C200"][0], 0.03)
        self.assertEqual(h["80004C200"][1], 300)

    def test_no_date(self):
        with self.assertRaises(ValueError):
            E.parse(io.BytesIO(b"<a><b/></a>"))


class Due(unittest.TestCase):
    def test_when_to_look_again(self):
        t = date(2026, 12, 23)
        self.assertTrue(E.is_due(None, None, t))                                        # never looked
        self.assertFalse(E.is_due(date(2026, 9, 30), date(2026, 11, 28), t))            # the next one comes in February
        self.assertTrue(E.is_due(date(2026, 7, 31), date(2026, 12, 10), t))             # the October report is due
        self.assertFalse(E.is_due(date(2026, 7, 31), t - timedelta(days=1), t))         # looked yesterday
        self.assertFalse(E.is_due(None, t - timedelta(days=5), t))                      # files none: once a month
        self.assertTrue(E.is_due(None, t - timedelta(days=31), t))


if __name__ == "__main__":
    unittest.main()
