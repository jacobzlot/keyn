"""
Which expiry day a trade idea is priced from (app._near_expiry).
  python -m unittest discover tests
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import _near_expiry  # noqa: E402

DAY, NOW = 86400, 1_800_000_000
DAYS = [NOW + n * DAY for n in (-1, 2, 9, 16, 30, 58, 400)]


class NearExpiry(unittest.TestCase):
    def left(self, *a):
        d = _near_expiry(DAYS, NOW, *a)
        return d and (d - NOW) // DAY

    def test_the_closest(self):
        self.assertEqual([self.left(n) for n in (30, 12, 40, 700)], [30, 9, 30, 400])

    def test_not_before_the_report(self):
        self.assertEqual([self.left(12, 10), self.left(20, 18)], [16, 30])

    def test_never_one_that_expired(self):
        self.assertEqual(self.left(1), 2)
        self.assertIsNone(_near_expiry([NOW - DAY], NOW, 30))
        self.assertIsNone(_near_expiry([], NOW, 30))


if __name__ == "__main__":
    unittest.main()
