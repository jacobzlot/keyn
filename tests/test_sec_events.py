"""The IPO facts read from a prospectus cover (jobs/sec_events.py), on the wording of real ones."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from jobs import sec_events as E  # noqa: E402

COVERS = {
    "Circle": (31.0, 39_100_000, "34,000,000 shares Class A common stock We are offering 14,800,000 shares of Class A common stock and the selling "
               "stockholders identified in this prospectus are offering 19,200,000 shares. Initial public offering price $31.00 $1,054,000,000.00 "
               "We have granted the underwriters an option for a period of 30 days to purchase up to 5,100,000 additional shares of Class A common stock"),
    "CoreWeave": (40.0, 43_125_000, "37,500,000 Shares CoreWeave, Inc. Class A Common Stock We are offering 36,590,000 shares of our Class A common stock and "
                  "the selling stockholders identified in this prospectus are offering 910,000 shares. Initial public offering price $ 40.00 $ 1,500,000,000 "
                  "option for a period of 30 days from the date of this prospectus to purchase up to an additional 5,625,000 shares"),
    "Klarna": (40.0, 39_457_965, "34,311,274 Ordinary Shares We are offering 5,000,000 ordinary shares. The initial public offering price per ordinary share is "
               "$40.00. Initial public offering price $ 40.00 $ 1,372,450,960 to purchase up to 5,146,691 additional ordinary shares"),
    "Cerebras": (185.0, 34_500_000, "30,000,000 Shares Class A Common Stock The initial public offering price per share of our Class A common stock is $185.00. "
                 "Price to Public Per Share $185.00 $4.3475 $180.6525 Total $5,550,000,000 $130,425,000 $5,419,575,000 "
                 "the right to purchase up to an additional 4,500,000 shares"),
    "Arm": (51.0, 102_500_000, "95,500,000 American Depositary Shares (Representing 95,500,000 Ordinary Shares) Initial public offering price $51.00 "
            "$4,870,500,000 option to purchase up to an additional 7,000,000 ADSs"),
}


class Cover(unittest.TestCase):
    def test_real_covers(self):
        for name, (price, shares, text) in COVERS.items():
            with self.subTest(name):
                self.assertEqual(E.offer_price(text), price)
                self.assertEqual(E.offer_shares(text, price), shares)

    def test_nothing_that_adds_up(self):   # a count that does not match the total in the table is not trusted
        self.assertIsNone(E.offer_shares("10,000,000 Shares. Initial public offering price $20.00 $150,000,000", 20.0))
        self.assertIsNone(E.offer_shares("10,000,000 Shares", None))


if __name__ == "__main__":
    unittest.main()
