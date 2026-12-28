"""Share counts, currencies and gap filling behind the Keyn rating (research/score)."""
from datetime import date

import pytest

import screener_data

pytest.importorskip("pandas")   # the site itself runs without it
from research.score import build, compare, fetch, history

D = date


def fact(end, val, form="40-F"):
    return {"end": end, "val": val, "filed": end, "form": form}


def test_labels_split_in_thirds():
    assert [screener_data.keyn_label(s) for s in range(1, 11)] == \
        ["Strong Sell"] * 2 + ["Sell"] * 2 + ["Hold"] * 2 + ["Buy"] * 2 + ["Strong Buy"] * 2


def test_share_count_between_two_filings_and_today():
    pts = [(D(2020, 1, 1), 100.0), (D(2022, 1, 1), 120.0)]
    n = lambda t, now=130.0: build.share_count(pts, now, D(2026, 1, 1), t)
    assert n(D(2019, 1, 1)) is None                       # before the first one: unknown
    assert abs(n(D(2021, 1, 1)) - 110) < 0.1
    assert abs(n(D(2024, 1, 1)) - 125) < 0.1              # after the last one: toward today's
    assert n(D(2026, 1, 1)) == 130
    assert n(D(2024, 1, 1), 1300.0) is None               # not the same thing any more
    assert n(D(2024, 1, 1), None) is None and n(D(2026, 1, 1), None) is None


def test_exchange_rate_of_the_day(monkeypatch):
    day = (D(2026, 1, 5) - D(1970, 1, 1)).days
    monkeypatch.setattr(build, "_FX", {"": 1, "EUR": [[day, 0.9], [day + 7, 0.8]]})
    assert build.fx_rate("EUR", D(2026, 1, 9)) == 0.9
    assert build.fx_rate("EUR", D(2026, 1, 12)) == 0.8
    assert build.fx_rate("EUR", D(2026, 1, 1)) is None and build.fx_rate("EUR", D(2026, 6, 1)) is None
    assert build.fx_rate("XXX", D(2026, 1, 9)) is None


def test_figures_stay_in_one_currency():
    # Alibaba's kind: everything in yuan, a few figures also in dollars for convenience, listed first
    cny = [fact(f"20{y}-03-31", 100 + y) for y in range(20, 27)]
    d = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [fact("2026-03-31", 18)], "CNY": cny}},
                               "Assets": {"units": {"USD": [fact("2026-03-31", 9)]}}},
                   "ifrs-full": {"AdjustedWeightedAverageShares": {"units": {"shares": [fact("2026-03-31", 5)]}}}}}
    out = fetch.extract_facts(d)
    assert out["_ccy"] == "CNY" and [r[2] for r in out["NetIncomeLoss"]] == [100 + y for y in range(20, 27)]
    assert "Assets" not in out                            # dollars only: not mixed in
    assert out["WeightedAverageNumberOfDilutedSharesOutstanding"][0][2] == 5


def test_currency_changed_to_dollars():
    d = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {
        "CAD": [fact(f"20{y}-12-31", y) for y in range(10, 20)], "USD": [fact("2024-12-31", 7), fact("2025-12-31", 8)]}}}}}
    out = fetch.extract_facts(d)
    assert "_ccy" not in out and [r[2] for r in out["NetIncomeLoss"]] == [7, 8]
    assert "_ccy" not in fetch.extract_facts({})


def test_fill_only_touches_days_without_a_rating():
    fill = history.fill
    assert fill({"A": [0, 7, 100, 0, 200, 6]}, {"A": [0, 3, 150, 5]}, 200) == {"A": [0, 7, 100, 3, 150, 5, 200, 6]}
    assert fill({"A": [0, 7]}, {"A": [0, 3]}, 200) == {"A": [0, 7]}
    assert fill({"A": [0, 7, 100, 0]}, {"A": [0, 3]}, 200) == {"A": [0, 7, 100, 3, 200, 0]}     # live days stay as they were
    assert fill({}, {"B": [20, 4]}, 200) == {"B": [20, 4, 200, 0]}
    assert fill({"A": [0, 7, 100, 0, 200, 6]}, {}, 200) == {"A": [0, 7, 100, 0, 200, 6]}


def test_compare_lists_what_changed():
    a = {"stocks": {"A": {"s": 6, "n": 600, "sec": {"Valuation": 50}}, "B": {"s": 2, "n": 80, "sec": {}}}, "past": {"A": [0, 6]}}
    b = {"stocks": {"A": {"s": 7, "n": 700, "z": "Large", "sec": {"Valuation": 80}}, "B": {"s": 2, "n": 81, "sec": {}}}, "past": {"A": [0, 6]}}
    assert list(compare.lines(a, b)) == ['RATING ["A",[6,600,null,50],[7,700,"Large",80]]']


def test_todays_shares_come_from_the_site(monkeypatch):
    class Reply:
        raise_for_status = staticmethod(lambda: None)
        json = staticmethod(lambda: {"cols": {"symbol": ["A", "B", "C"], "price": [10, 5, None], "market_cap": [1000, 50, 7]}})
    kept = {}
    monkeypatch.setattr(fetch.requests, "get", lambda *a, **k: Reply)
    monkeypatch.setattr(fetch, "save", lambda p, o: kept.update(o))
    monkeypatch.setattr(fetch.os.path, "exists", lambda p: False)
    monkeypatch.setattr(fetch, "_tick", lambda: [{"ticker": t} for t in ("A", "B", "C")])
    fetch.shares()
    assert {t: v[0] for t, v in kept.items()} == {"A": 100, "B": 10}
    monkeypatch.setattr(fetch, "_tick", lambda: [{"ticker": t} for t in "ABCDEFG"])
    with pytest.raises(RuntimeError):                     # a mostly empty answer never replaces yesterday's
        fetch.shares()
