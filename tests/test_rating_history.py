"""The monthly ratings behind the stock page's chart (research/score/history.py)."""
import pytest

pytest.importorskip("pandas")
from research.score import history  # noqa: E402

META = {"from": "2026-09", "to": "2026-11", "live": "2026-12"}
PREV = {"as_of": "2026-12-31", "hist": META, "stocks": {"AAA": {"s": 10, "h": "789"}, "NEW": {"s": 4}, "OLD": {"h": "111"}}}


def test_nothing_to_extend():
    assert history.extend(None, "2026-12-31") is None
    assert history.extend({"as_of": "2026-12-30", "stocks": {}}, "2026-12-31") is None


def test_same_month_is_left_alone():
    h, meta = history.extend({**PREV, "as_of": "2026-12-30"}, "2026-12-31")
    assert (h, meta) == ({"AAA": "789", "OLD": "111"}, META)


def test_new_month_adds_the_last_published_rating():
    h, meta = history.extend(PREV, "2027-01-04")
    assert h == {"AAA": "789A", "NEW": "...4", "OLD": "111."}
    assert meta == {**META, "to": "2026-12"}


def test_month_without_a_run_stays_empty():
    h, meta = history.extend(PREV, "2027-02-02")
    assert h["AAA"] == "789A." and meta["to"] == "2027-01"


def test_keeps_five_years():
    full = {"as_of": "2026-12-31", "hist": {**META, "from": "2021-12"}, "stocks": {"AAA": {"s": 5, "h": "1" + "2" * 59}}}
    h, meta = history.extend(full, "2027-01-04")
    assert h["AAA"] == "2" * 59 + "5" and meta == {"from": "2022-01", "to": "2026-12", "live": "2026-12"}
