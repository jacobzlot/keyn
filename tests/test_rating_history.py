"""The past ratings behind the stock page's chart (research/score/history.py)."""
from datetime import date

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


def test_old_ratings_are_kept():
    assert run([0, 7, 100, 8, 200, 9, 900, 5], "2032-01-11", 5) == [0, 7, 100, 8, 200, 9, 900, 5]


def test_older_ratings_go_in_front():
    join = lambda old, new: history.join({"A": old} if old else {}, {"A": new} if new else {}, 1000)["A"]
    assert join([0, 7, 50, 8], [-28, 9, 40, 8]) == [0, 7, 50, 8, 1000, 9, 1040, 8]
    assert join([0, 7], [-28, 7, 40, 8]) == [0, 7, 1040, 8]                     # same rating: no change on the seam
    assert join([], [30, 5]) == [1030, 5]
    assert join([0, 7], []) == [0, 7, 1000, 0]                                  # no longer rated
    assert join([0, 7], [90, 7]) == [0, 7, 1000, 0, 1090, 7]                    # rated again much later
    assert join([0, 7, 200, 0], [90, 7]) == [0, 7, 200, 0, 1090, 7]


def test_reaching_further_back(monkeypatch):
    prev = {"past": {"A": [-28, 9]}, "hist": {"from": "2021-12-24", "live": "2026-12-24"}}
    days = (date(2021, 12, 24) - history.FIRST).days
    asked = []
    monkeypatch.setattr(history, "rebuild", lambda cy, a, b: asked.append((a, b)) or {"A": [0, 7]})
    past, meta = history.ready(prev, None, "2026-12-28")
    assert past == {"A": [0, 7, days, 9]} and meta == {"from": str(history.FIRST), "live": "2026-12-24"}
    assert asked == [(history.FIRST, date(2021, 12, 23))]
    # the next night the days without a rating are worked out, once
    past, meta = history.ready({"past": past, "hist": meta}, None, "2026-12-29")
    assert past == {"A": [0, 7, days, 9]} and meta["filled"] == history.FILLED
    assert asked[1:] == [(history.FIRST, date(2026, 12, 23))]
    assert history.ready({"past": past, "hist": meta}, None, "2026-12-30") == (past, meta) and len(asked) == 2

    def broken(*a):
        raise ValueError
    monkeypatch.setattr(history, "rebuild", broken)
    assert history.ready(prev, None, "2026-12-28") == ({"A": [-28, 9]}, prev["hist"])      # what was kept stays
