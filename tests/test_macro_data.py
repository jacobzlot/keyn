"""
The Macro page's data: reading each source, merging them, storing them (macro_data.py, jobs/macro.py).
  python -m unittest discover tests
"""
import unittest
from unittest import mock

import macro_data as md
from jobs import macro as job

CSV = "DATAFLOW,REF_AREA,MEASURE,TIME_PERIOD,OBS_VALUE\n"


class Reply:
    def __init__(self, json=None, text=""):
        self._json, self.text = json, text

    def json(self):
        return self._json


class Sources(unittest.TestCase):
    def test_periods(self):
        self.assertEqual([md.period(t) for t in ("2025", "2026-Q3", "2026-11")], [("A", 2025), ("Q", 2026 * 4 + 2), ("M", 2026 * 12 + 10)])

    def test_pack_fills_gaps(self):
        self.assertEqual(md.pack("A", {"US": {2022: 1.234567, 2020: 3.0}, "DE": {2020: float("nan")}}), {"US": ["A", 2020, [3, None, 1.2346]]})

    def test_world_bank_skips_groups_blanks_and_the_future(self):
        row = lambda c, y, v: {"country": {"id": c}, "date": y, "value": v}
        obs = md.parse_world_bank([row("US", "2020", 1), row("ZH", "2020", 9), row("US", "2021", None), row("DE", "2090", 5), row("DE", "x", 5)], 2026)
        self.assertEqual(obs, {"US": {2020: 1.0}})

    def test_world_bank_error_answer(self):
        with self.assertRaises(md.SourceError):
            md.world_bank("X", lambda *a, **k: Reply([{"message": [{"value": "invalid"}]}]))

    def test_imf(self):
        got = md.imf("D", lambda *a, **k: Reply({"values": {"D": {"USA": {"2020": 100, "2099": 5}, "UVK": {"2020": 20}, "WEOWORLD": {"2020": 1}}}}))
        self.assertEqual(got, {"US": ["A", 2020, [100]], "XK": ["A", 2020, [20]]})
        with self.assertRaises(md.SourceError):
            md.imf("D", lambda *a, **k: Reply({"api": {}}))

    def test_oecd(self):
        text = CSV + "x,USA,A,2020-Q1,100\nx,USA,A,2021-Q1,110\nx,USA,B,2021-Q1,7\nx,EA20,A,2021-Q1,7\nx,DEU,A,2021-Q1,\n"
        self.assertEqual(md.parse_oecd(text, {"MEASURE": "A"}, yoy=True), {"US": ["Q", 8084, [10]]})
        with self.assertRaises(md.SourceError):
            md.parse_oecd(CSV + "x,USA,A,2020,1\nx,USA,A,2020-01,1\n")
        with self.assertRaises(md.SourceError):
            md.oecd("cpi", lambda *a, **k: Reply(text="Not enough key values"))


class Merge(unittest.TestCase):
    def test_same_frequency_is_joined_and_the_newer_source_wins(self):
        a, b = {"TR": ["M", 100, [1, 2, 3]]}, {"TR": ["M", 102, [9, 4]]}
        for parts in ([a, b], [b, a]):
            self.assertEqual(md.merge(parts), {"TR": ["M", 100, [1, 2, 9, 4]]})

    def test_monthly_unless_it_stopped(self):
        yearly = {"SA": ["A", 2020, [1] * 6], "RU": ["A", 2020, [1] * 6], "XK": ["A", 2020, [1]]}
        monthly = {"SA": ["M", 2024 * 12, [5] * 19], "RU": ["M", 2020 * 12, [5] * 27]}
        got = md.merge([monthly, yearly])
        self.assertEqual({c: s[0] for c, s in got.items()}, {"SA": "M", "RU": "A", "XK": "A"})

    def test_a_failed_source(self):
        ok = {"US": ["A", 2020, [1]]}
        with mock.patch.object(md, "oecd", side_effect=md.SourceError("down")), mock.patch.object(md, "world_bank", return_value=ok):
            self.assertEqual(md.fetch("inflation", None, partial=True), ok)
            with self.assertRaises(md.SourceError):   # the nightly job keeps its stored copy instead
                md.fetch("inflation", None)
            with self.assertRaises(md.SourceError):
                md.fetch("bond-yield", None, partial=True)


    def test_impossible_values_are_dropped(self):
        d = {"SO": ["A", 2020, [43438, 55913]], "LV": ["A", 2020, [0, 31, 0]]}
        self.assertEqual(md.within(d, (1, 200)), {"LV": ["A", 2021, [31]]})
        self.assertIs(md.within(d, None), d)


class Catalog(unittest.TestCase):
    def test_every_indicator_is_complete(self):
        cat = md.catalog()
        self.assertEqual(cat["featured"], md.FEATURED)
        self.assertEqual({x["cat"] for x in cat["indicators"]}, set(md.CATEGORIES))
        for x in cat["indicators"]:
            self.assertTrue(x["name"] and x["about"].endswith("."), x["id"])
        for v in md.INDICATORS.values():
            for spec in v[4].split():
                source, code = spec.split(":")
                self.assertTrue(source in ("wb", "imf") or code in md.OECD, spec)
        self.assertEqual((md.yearly("gdp"), md.yearly("inflation"), md.yearly("corporate-tax")), (True, False, True))


class Save(unittest.TestCase):
    def test_a_shrunken_copy_is_refused(self):
        conn = mock.Mock()
        conn.execute.return_value.fetchone.return_value = (100,)
        with self.assertRaises(md.SourceError):
            job.save(conn, "gdp", {str(i): 1 for i in range(60)})
        job.save(conn, "gdp", {str(i): 1 for i in range(80)})


if __name__ == "__main__":
    unittest.main()
