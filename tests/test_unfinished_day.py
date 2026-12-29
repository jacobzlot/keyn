"""The nightly score run only uses finished trading days, however late GitHub starts it."""
from datetime import date, datetime, timedelta

import pytest

pytest.importorskip("pandas")   # the site itself runs without it
from research.score import fetch, refresh

NY = fetch.NY
DAYS = [date(2026, 12, d) for d in (17, 18, 21, 22, 23, 24, 28, 29, 30)]
stamp = lambda d, h=9, m=30: int(datetime(d.year, d.month, d.day, h, m, tzinfo=NY).timestamp())
at = lambda d, h, m=0: datetime(2026, 12, d, h, m, tzinfo=NY)


def stored(n, closes=None, adj=None):
    c = closes or [100.0] * n
    return {"t": [stamp(d) for d in DAYS[:n]], "c": c[:], "a": (adj or c)[:], "v": [1000] * n}


def test_a_day_counts_once_it_is_over():
    t = stamp(date(2026, 12, 29), 11, 40)
    assert not fetch.finished(t, at(29, 11, 40)) and not fetch.finished(t, at(29, 16, 5))
    assert fetch.finished(t, at(29, 17)) and fetch.finished(t, at(30, 3))


def test_a_run_with_the_market_open_leaves_today_out():
    P = stored(7)
    refresh.merge(P, [stamp(d) for d in DAYS[3:7]] + [stamp(DAYS[7], 11, 40)], [100.0] * 4 + [90.0], [100.0] * 4 + [90.0], [1000] * 4 + [50], at(29, 11, 40))
    assert len(P["t"]) == 7 and P["c"][-1] == 100


def test_a_half_day_already_stored_is_put_right():
    P = stored(8, [100.0] * 7 + [90.0])
    P["v"][-1] = 50
    ts = [stamp(d) for d in DAYS[4:8]] + [stamp(DAYS[8], 11, 40)]          # late again, on the 30th
    refresh.merge(P, ts, [100.0] * 3 + [102.0, 80.0], [100.0] * 3 + [102.0, 80.0], [1000] * 4 + [50], at(30, 11, 40))
    assert P["c"] == P["a"] == [100.0] * 7 + [102.0]                       # and the older closes are not stretched to fit it
    assert P["v"] == [1000] * 8


def test_a_stored_day_still_running_is_dropped():
    P = stored(8)
    refresh.merge(P, [stamp(d) for d in DAYS[4:7]] + [stamp(DAYS[7], 13)], [100.0] * 4, [100.0] * 4, [1000] * 4, at(29, 13))
    assert len(P["t"]) == len(P["c"]) == len(P["a"]) == len(P["v"]) == 7


def test_a_dividend_adjusts_the_older_closes():
    P = stored(7)
    refresh.merge(P, [stamp(d) for d in DAYS[3:8]], [100.0] * 5, [98.0] * 4 + [100.0], [1000] * 5, at(30, 4))
    assert P["a"] == [98.0] * 7 + [100.0] and P["c"] == [100.0] * 8


def test_new_stock(monkeypatch, tmp_path):
    now = datetime.now(NY)
    days = [now - timedelta(days=k) for k in (3, 2)] + [now + timedelta(days=1)]   # the last one: a day that is not over
    res = {"timestamp": [int(d.timestamp()) for d in days], "meta": {}, "indicators": {"quote": [{"close": [1, 2, 3], "volume": [1, 2, 3]}]}}
    saved = {}
    monkeypatch.setattr(fetch, "path", lambda *p: str(tmp_path.joinpath("-".join(p))))
    monkeypatch.setattr(fetch, "save", lambda p, o: saved.__setitem__(p, o))
    monkeypatch.setattr(fetch, "_tick", lambda: [])
    monkeypatch.setattr(fetch, "_pool", lambda one, items, *a: [one(t) for t in items])
    monkeypatch.setattr(fetch, "yahoo", lambda *a, **k: {"chart": {"result": [res]}})
    fetch.prices()
    assert [x["c"] for x in saved.values()] == [[1, 2]]
    saved.clear()
    res["timestamp"] = [int((now + timedelta(days=k)).timestamp()) for k in (1, 2, 3)]
    fetch.prices()
    assert not saved
