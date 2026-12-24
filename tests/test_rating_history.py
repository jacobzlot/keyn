"""The past ratings behind the stock page's chart (research/score/history.py)."""
from research.score import history

META = {"from": "2026-01-01", "live": "2026-12-01"}


def run(h, day, rating):
    return history.add({"AAA": list(h)}, dict(META), day, {"AAA": rating} if rating else {})[0].get("AAA")


def test_nothing_to_load():
    assert history.load(None) is None
    assert history.load({"stocks": {}}) is None


def test_only_changes_are_kept():
    assert run([0, 7], "2026-01-11", 7) == [0, 7]
    assert run([0, 7], "2026-01-11", 8) == [0, 7, 10, 8]


def test_new_stock_starts_on_its_first_day():
    past, meta = history.add({}, {"from": "2026-01-01"}, "2026-01-11", {"NEW": 4})
    assert past == {"NEW": [10, 4]} and meta["live"] == "2026-01-11"


def test_second_run_on_a_day_replaces_the_first():
    assert run([0, 7, 10, 8], "2026-01-11", 9) == [0, 7, 10, 9]
    assert run([0, 7, 10, 8], "2026-01-11", 7) == [0, 7]


def test_missing_for_a_night_or_for_good():
    gap = run([0, 7], "2026-01-11", None)
    assert gap == [0, 7, 10, 0]
    assert run(gap, "2026-01-12", 7) == [0, 7]              # back the next day: no gap
    assert run(gap, "2026-03-12", 7) == [0, 7, 10, 0, 70, 7]


def test_keeps_five_years():
    # 2032-01-11 less five years is day 375: the rating in force then stays, older ones go
    assert run([0, 7, 100, 8, 200, 9, 900, 5], "2032-01-11", 5) == [200, 9, 900, 5]
