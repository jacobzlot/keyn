"""The dividend per share by year on the stock page (forecast.dividend_years)."""
import datetime
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from forecast import dividend_years  # noqa: E402

TODAY = datetime.date(2026, 8, 1)


def quarters(year, amount, n=4):
    return [[f"{year}-{m:02d}-10", amount] for m in (2, 5, 8, 11)[:n]]


def years(divs, today=TODAY, **kw):
    return {y: v for y, v, *_ in dividend_years(divs, [], [], today, **kw)}


def test_sums_each_year_and_leaves_out_the_one_under_way():
    assert years(quarters(2024, 0.5) + quarters(2025, 0.6) + quarters(2026, 0.7, 2)) == {2024: 2.0, 2025: 2.4}


def test_this_year_counts_once_all_payments_are_in():
    got = years(quarters(2025, 0.6) + quarters(2026, 0.7), today=datetime.date(2026, 12, 30))
    assert got == {2025: 2.4, 2026: 2.8}


def test_a_payment_across_new_year_goes_back_to_its_own_year():
    monthly = lambda y, months: [[f"{y}-{m:02d}-28", 1.0] for m in months]
    divs = (monthly(2022, range(1, 13)) + monthly(2023, range(1, 12)) + [["2024-01-02", 1.0]] + monthly(2024, range(1, 13))
            + monthly(2025, range(1, 13)))
    assert years(divs) == {2022: 12, 2023: 12, 2024: 12, 2025: 12}


def test_a_stopped_dividend_is_zero_and_a_missing_payment_is_unknown():
    assert years(quarters(2023, 1) + quarters(2024, 1, 2)) == {2023: 4, 2024: 2, 2025: 0}
    assert years(quarters(2023, 1) + quarters(2024, 1, 3) + quarters(2025, 1)) == {2023: 4, 2024: None, 2025: 4}


def test_no_dividends_and_the_average_price():
    assert dividend_years([], [], [], TODAY) == []
    got = dividend_years(quarters(2025, 1), ["2025-01-03", "2025-06-06"], [90.0, 110.0], TODAY)
    assert got == [[2025, 4, 4, 100.0, 4, False]]


def test_a_special_counts_as_paid_but_not_as_regular():
    apart = quarters(2024, 0.15) + [["2024-02-11", 0.65]]
    in_one = [["2024-02-10", 0.8]] + quarters(2024, 0.15)[1:]
    for year in (apart, in_one):
        got = dividend_years(quarters(2022, 0.15) + quarters(2023, 0.15) + year + quarters(2025, 0.15), [], [], TODAY)
        assert [(r[1], r[4]) for r in got[2:]] == [(1.25, 0.6), (0.6, 0.6)]


def test_a_listing_abroad_is_read_from_yahoo(monkeypatch):
    import app
    at = lambda y, m: int(datetime.datetime(y, m, 15, tzinfo=datetime.timezone.utc).timestamp())
    year, asked = datetime.date.today().year, []
    chart = {"timestamp": [at(year - 2, 5), at(year - 1, 5)], "indicators": {"quote": [{"close": [100, 110]}]},
             "events": {"dividends": {str(y): {"date": at(y, 5), "amount": a} for y, a in ((year - 2, 3.4), (year - 1, 4.5))}}}
    monkeypatch.setattr(app, "_db_rows", lambda *a: [])
    monkeypatch.setattr(app, "yahoo_get", lambda path, *a, **k: asked.append(path) or {"chart": {"result": [chart]}})
    assert [r[:2] for r in app._dividend_years("0700.HK")] == [[year - 2, 3.4], [year - 1, 4.5]]
    assert app._dividend_years("NEWCO") == [] and len(asked) == 1


def test_a_large_payment_every_year_is_no_special():
    year = lambda y, big: quarters(y, 0.1)[:3] + [[f"{y}-11-10", big]]
    got = dividend_years(year(2022, 0.3) + year(2023, 0.4) + year(2024, 0.4) + year(2025, 0.45), [], [], TODAY)
    assert [(r[4], r[5]) for r in got] == [(0.6, True), (0.7, True), (0.7, True), (0.75, True)]
    assert not dividend_years(quarters(2024, 0.1) + year(2025, 0.45), [], [], TODAY)[0][5]
    stopped = dividend_years(year(2022, 0.3) + year(2023, 0.4) + year(2024, 0.4) + quarters(2025, 0.1), [], [], TODAY)
    assert [r[4] for r in stopped] == [0.4] * 4   # extras for some years, as Ford paid: the regular dividend stayed the same
