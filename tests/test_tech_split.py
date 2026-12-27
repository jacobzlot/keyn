"""
Charts side by side: which candle a spot on one chart is on another (tech-math.js: twin), and another stock's closes laid on
these candles (align).
  python -m unittest discover tests
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DAY = 86400000

JS = """
const M = require(process.argv[1]), jobs = JSON.parse(require('fs').readFileSync(0));
console.log(JSON.stringify(jobs.map(([f, ...a]) => M[f](...a))));
"""


def run(*jobs):
    out = subprocess.run(["node", "-e", JS, os.path.join(ROOT, "tech-math.js")], input=json.dumps(jobs),
                         capture_output=True, text=True, timeout=30, check=True)
    return json.loads(out.stdout)


def ms(day, hour=0, minute=0):
    return int(dt.datetime.fromisoformat(day).replace(hour=hour, minute=minute, tzinfo=dt.timezone.utc).timestamp() * 1000)


DAYS = [ms(d) for d in ("2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24")]
WEEKS = [ms(d) for d in ("2026-12-07", "2026-12-14", "2026-12-21")]
# hourly candles of three sessions, from 14:30 UTC (9:30 in New York)
HOURS = [ms(d, 14 + h, 30) for d in ("2026-12-22", "2026-12-23", "2026-12-24") for h in range(7)]
HDAYS = [t // DAY * DAY for t in HOURS]


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class Twin(unittest.TestCase):
    def test_daily_to_hourly_is_the_first_candle_of_the_day(self):
        self.assertEqual(run(["twin", HOURS, HDAYS, 0, {"t": DAYS[4], "day": DAYS[4], "step": 1}]), [7])

    def test_hourly_to_daily_is_that_day(self):
        self.assertEqual(run(["twin", DAYS, DAYS, 1, {"t": HOURS[9], "day": HDAYS[9], "step": 0}]), [4])

    def test_weekly_to_daily_starts_in_that_week(self):
        self.assertEqual(run(["twin", DAYS, DAYS, 1, {"t": WEEKS[2], "day": WEEKS[2], "step": 7}]), [2])

    def test_a_week_that_begins_with_a_holiday_starts_on_its_first_trading_day(self):
        no_monday = [d for d in DAYS if d != ms("2026-12-21")]
        self.assertEqual(run(["twin", no_monday, no_monday, 1, {"t": WEEKS[2], "day": WEEKS[2], "step": 7}]), [2])

    def test_daily_to_weekly_is_the_week_it_falls_in(self):
        self.assertEqual(run(["twin", WEEKS, WEEKS, 7, {"t": DAYS[1], "day": DAYS[1], "step": 1}]), [1])

    def test_five_minutes_inside_an_hour(self):
        t = HOURS[8] + 25 * 60000
        self.assertEqual(run(["twin", HOURS, HDAYS, 0, {"t": t, "day": HDAYS[8], "step": 0}]), [8])

    def test_outside_these_candles_there_is_none(self):
        old, new = ms("2020-01-02"), ms("2027-02-01")
        self.assertEqual(run(["twin", DAYS, DAYS, 1, {"t": old, "day": old, "step": 1}], ["twin", DAYS, DAYS, 1, {"t": new, "day": new, "step": 1}],
                             ["twin", HOURS, HDAYS, 0, {"t": old, "day": old, "step": 1}], ["twin", HOURS, HDAYS, 0, {"t": new, "day": new, "step": 0}],
                             ["twin", [], [], 1, {"t": old, "day": old, "step": 1}]), [None] * 5)


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class Align(unittest.TestCase):
    def test_each_candle_gets_the_last_close_known_by_then(self):
        # the other stock starts a day later and did not trade on the 22nd
        self.assertEqual(run(["align", DAYS, [DAYS[1], DAYS[2], DAYS[4], DAYS[5]], [10, 11, 13, 14]]), [[None, 10, 11, 11, 13, 14]])

    def test_a_missing_close_is_a_gap(self):
        self.assertEqual(run(["align", DAYS[:3], DAYS[:3], [10, None, 12]]), [[10, None, 12]])

    def test_nothing_to_compare(self):
        self.assertEqual(run(["align", DAYS[:2], [], []]), [[None, None]])


if __name__ == "__main__":
    unittest.main()
