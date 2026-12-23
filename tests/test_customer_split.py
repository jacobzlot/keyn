"""
Customer shares from annual reports (customer_split.py): the parts never overlap and never pass 100%.
  python -m unittest discover tests
"""
import unittest

from customer_split import floor, largest, split


def parts(*raw):
    s = split([{"label": label, "pct": pct / 100} for label, pct in raw])
    return s and [(p["name"], p["pct"]) for p in s["parts"]]


class Split(unittest.TestCase):
    def test_group_and_a_share_of_something_else(self):
        # Sandisk: ten customers are 44% of sales; the "three customers" are a share of money owed, not of sales
        self.assertEqual(parts(("Top Ten Customers", 44), ("Three Customer", 10)), [("Ten largest customers", 44)])

    def test_members_come_out_of_their_group(self):
        self.assertEqual(parts(("Top Ten Customers", 73), ("Customer A", 16), ("Customer B", 15), ("Customer C", 13)),
                         [("Largest customer", 16), ("2nd largest customer", 15), ("3rd largest customer", 13),
                          ("Rest of the top ten", 29)])

    def test_group_equal_to_its_members_is_dropped(self):
        self.assertEqual(parts(("Three Largest Customers", 43), ("Dell Inc.", 19), ("Lenovo Group Limited", 12), ("HP Inc.", 12)),
                         [("Dell", 19), ("Lenovo", 12), ("HP", 12)])

    def test_names_are_cleaned(self):
        self.assertEqual(parts(("Wal-Mart Stores, Inc. and Affiliates", 20), ("Mc Kesson Corporation", 11),
                               ("U.S. Federal Government", 10)),
                         [("Walmart", 20), ("McKesson", 11), ("US government", 10)])

    def test_two_added_together(self):
        self.assertEqual(parts(("Walmart and Kroger", 36), ("Walmart", 21), ("The Kroger Co.", 15)),
                         [("Walmart", 21), ("Kroger", 15)])

    def test_kinds_of_customer_only_without_single_ones(self):
        self.assertEqual(parts(("Channel Partners", 85), ("Direct Customers", 15)), [("Channel partners", 85), ("Direct customers", 15)])
        self.assertEqual(parts(("Retail Customers", 60), ("Costco", 12)), [("Costco", 12)])

    def test_none(self):
        self.assertEqual(split([]), {"parts": [], "none": .1})
        self.assertEqual(split([{"label": "No Customer", "pct": .05}]), {"parts": [], "none": .05})

    def test_shares_that_cannot_be_sales(self):
        self.assertIsNone(parts(("Customer A", 55), ("Customer C", 46), ("Customer B", 35)))

    def test_never_past_100(self):
        for raw in ([("Customer A", 33.5), ("Customer B", 33.5), ("Customer C", 33)], [("Government", 99.6), ("Shell", 1.4)]):
            self.assertLessEqual(sum(p for _, p in parts(*raw)), 100)


class Largest(unittest.TestCase):
    def one(self, f, *raw):
        return f([{"label": label, "pct": pct / 100} for label, pct in raw])

    def test_single(self):
        self.assertEqual(self.one(largest, ("Customer A", 16), ("Top Ten Customers", 73)), (.16, None))
        self.assertEqual(self.one(largest, ("Apple Inc.", 62)), (.62, "Apple"))

    def test_a_group_is_no_single_customer(self):
        self.assertIsNone(self.one(largest, ("Top Ten Customers", 44)))
        self.assertIsNone(self.one(floor, ("Top Ten Customers", 44)))
        self.assertAlmostEqual(self.one(floor, ("Three Customers", 60)), .2)


if __name__ == "__main__":
    unittest.main()
