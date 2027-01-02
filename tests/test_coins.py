import datetime
import math
import os
import sys
from unittest import mock

os.environ.pop("DATABASE_URL", None)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as A  # noqa: E402
import coin_words  # noqa: E402
import coins  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def days(n, f, end="2026-12-31"):
    last = datetime.date.fromisoformat(end)
    return {(last - datetime.timedelta(days=n - 1 - i)).isoformat(): f(i) for i in range(n)}


def test_every_coin_is_explained_and_has_a_logo():
    assert set(coins.COINS) == set(coin_words.WORDS)
    for t, w in coin_words.WORDS.items():
        assert 0 <= w[0] < len(coin_words.USE) and len(w) == 1 + len(coin_words.ASKS) and all(w[1:])
        assert os.path.exists(os.path.join(ROOT, "svg", "coins", t.lower() + ".svg"))


def test_ticker_leaves_out_yahoos_number():
    assert [coins.ticker(s) for s in ("BTC-USD", "UNI7083-USD", "PEPE24478-USD", "KAS-USD", "1INCH-USD")] == ["BTC", "UNI", "PEPE", "KAS", "1INCH"]


def test_one_bad_day_is_dropped_but_a_real_jump_stays():
    c = days(10, lambda i: 100.0)
    ks = sorted(c)
    c[ks[4]] = 1.0
    assert ks[4] not in coins.clean(c) and len(coins.clean(c)) == 9
    jump = {d: (100.0 if i < 5 else 900.0) for i, d in enumerate(ks)}
    assert coins.clean(jump) == jump


def test_steady_is_only_a_dollar_coin():
    assert coins.is_steady(days(400, lambda i: 1 + 0.001 * (i % 3)))
    assert not coins.is_steady(days(400, lambda i: 1 + i / 400))


def test_index_is_carried_over_the_weekend_but_not_for_weeks():
    assert coins.every_day({"2026-12-24": 5.0}, ["2026-12-23", "2026-12-25", "2026-12-27", "2027-01-15"]) == {"2026-12-25": 5.0, "2026-12-27": 5.0}


def test_growth_of_a_coin_that_costs_next_to_nothing():
    g = coins.growth(days(800, lambda i: 1e-9 * (1 + i / 800)), days(800, lambda i: 100.0))
    assert abs(dict((r[0], r[1]) for r in g["since"])["1Y"] - 0.296) < 0.01


def test_risk_figures():
    c = days(2000, lambda i: 100 * math.exp(0.03 * (-1) ** i) * (0.5 if i > 1900 else 1))
    f = coins.figures(c, {})
    assert f["vol_1y"] > 1 and -0.55 < f["mdd_1y"] < -0.5 and coins.risk(f["vol_1y"]) == "Very high"
    assert coins.figures(days(100, lambda i: 1.0), {})["vol_1y"] is None and coins.risk(None) is None


def test_falls_say_when_it_was_back():
    path = [100] * 100 + [50] * 50 + [120] * 50 + [60] * 30
    c = days(len(path), lambda i: float(path[i]))
    ks = sorted(c)
    f = coins.falls(c)
    assert f["now"] == -0.5 and [r["fell"] for r in f["rows"]] == [-0.5, -0.5]
    assert f["rows"][0]["back"] is None and f["rows"][1]["back"] == ks[150]


def test_falls_start_after_a_higher_earlier_peak():
    c = days(400, lambda i: 10.0 + i)
    assert coins.falls(c, before=100)["since"] == sorted(c)[91]


def test_years_need_a_whole_year():
    c = days(800, lambda i: 1.0 + i)
    assert [r[0] for r in coins.years(c, {}, datetime.date(2026, 12, 31))] == [2025, 2026]


def test_compare_ranks_the_safer_side_higher():
    others = [{"vol_1y": v / 10, "cap": v * 1e9} for v in range(1, 21)]
    rows = {r["key"]: r for g in coins.compare({"vol_1y": 0.05, "cap": 5e10}, others)["groups"] for r in g["rows"]}
    assert rows["vol_1y"]["rank"] == 100 and rows["cap"]["rank"] == 100 and set(rows) == {"vol_1y", "cap"}


def test_only_funds_that_hold_the_coin():
    rows = [{"symbol": s, "name": n} for s, n in (("IBIT", "iShares Bitcoin Trust ETF"), ("BITO", "ProShares Bitcoin ETF"), ("BITX", "2x Bitcoin Strategy ETF"),
                                                  ("SBIT", "ProShares UltraShort Bitcoin ETF"), ("X", "Bitcoin & Ether Equal Weight ETF"), ("BCHG", "Grayscale Bitcoin Cash Trust"))]
    assert coins.held_by("Bitcoin", rows) == ["IBIT"]


def test_news_of_a_small_coin_is_filled_up():
    def found(path, params=None, **k):
        n = {"title": "Bitcoin falls", "link": "https://a/1", "publisher": "P", "providerPublishTime": 1, "relatedTickers": ["BTC-USD"]}
        return {"news": [n] if params["q"] == "Bitcoin" else []}
    with mock.patch.object(A, "yahoo_get", side_effect=found), mock.patch.object(A, "cached", side_effect=lambda k, t, f: f()):
        j = A.app.test_client().get("/api/stock/LTC-USD/news").get_json()
    assert j["wide"] and [n["title"] for n in j["news"]] == ["Bitcoin falls"]


def test_not_a_coin():
    assert A.app.test_client().get("/api/stock/NKE/coin").status_code == 404
