"""How a stock went through past market crashes (business_score.crashes)."""
import os
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from business_score import crashes  # noqa: E402

PEAK, BOTTOM = date(2022, 1, 3), date(2022, 10, 12)


def series(points, until=date(2024, 6, 3)):
    """A close every weekday from the first point on, straight lines between the points."""
    out, ps = {}, sorted(points.items())
    d = ps[0][0]
    while d <= until:
        if d.weekday() < 5:
            a = max((p for p in ps if p[0] <= d), key=lambda p: p[0])
            b = min((p for p in ps if p[0] > d), key=lambda p: p[0], default=a)
            out[d] = a[1] + (b[1] - a[1]) * ((d - a[0]).days / max(1, (b[0] - a[0]).days))
        d += timedelta(days=1)
    return out


SPX = series({PEAK: 100, BOTTOM: 75, date(2024, 1, 3): 101})


def test_the_fall_the_way_back_and_the_path():
    got, = crashes(series({PEAK: 50, BOTTOM: 30, date(2023, 7, 3): 50}), SPX)
    assert (got["name"], got["fell"], got["market"], got["months"]) == ("2022 selloff", -0.4, -0.25, 18)
    assert got["path"][0] == ["2022-01-03", 0, 0] and [BOTTOM.isoformat(), -0.4, -0.25] in got["path"]
    assert got["path"][-1][0] == "2023-10-13" and 100 < len(got["path"]) < 260


def test_not_back_yet_and_never_fell():
    assert crashes(series({PEAK: 50, BOTTOM: 30, date(2024, 6, 3): 49}), SPX)[0]["months"] is None
    assert crashes(series({PEAK: 50, BOTTOM: 60}), SPX)[0]["months"] == 0


def test_a_crash_counts_only_when_the_stock_traded_through_it():
    assert crashes(series({date(2022, 3, 1): 50, BOTTOM: 30}), SPX) == []
    assert crashes(series({PEAK: 50}, until=date(2022, 6, 1)), SPX) == []
    assert crashes({}, SPX) == []


def test_a_day_without_a_trade_at_the_peak():
    px = series({date(2021, 12, 27): 50, BOTTOM: 25})
    del px[PEAK]
    assert crashes(px, series({date(2021, 12, 27): 100, BOTTOM: 75}))[0]["fell"] < -0.45
