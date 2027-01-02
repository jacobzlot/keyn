import copy
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import cases  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def row(key, value, median, rank, n=20):
    return {"key": key, "value": value, "median": median, "rank": rank, "n": n}


def firm(**f):
    return {"sector": "Industrials", "industry": "Tools", "quote": {"price": 100.0, "market_cap": 1e10},
            "fundamentals": dict({"net_income_ttm": 1e9, "revenue_ttm": 1e10, "total_debt": 1e9, "cash": 1e9, "fcf_ttm": 5e8}, **f)}


def against(*rows, **more):
    return dict({"group": "Tools", "kind": "industry", "groups": [{"key": "x", "rows": list(rows)}]}, **more)


def topics(out, side):
    return [p["topic"] for p in out[side]]


def test_nothing_to_go_on_says_nothing():
    assert cases.build("X", {}) is None


def test_falling_sales_are_a_bear_point_with_the_figure():
    p = cases.build("X", firm(), against(row("rev_growth", -.044, .063, 14)))["bears"][0]
    assert p["lead"] == "Sales are falling" and p["text"] == "Down 4% in the past year, while the typical company in Tools rose 6%."


def test_ordinary_figures_make_no_point():
    assert cases.build("X", firm(), against(row("rev_growth", .05, .05, 50), row("net_margin", .1, .1, 50))) is None


def test_few_rivals_are_not_compared_with():
    out = cases.build("X", firm(), against(row("rev_growth", .2, .05, 90, n=3)))
    assert out["bulls"][0]["text"] == "Up 20% in the past year."


def test_analysts_figures_for_another_business_are_left_out():
    s = firm()
    s["analysts"] = {"estimates": [{"period": "0y", "rev_year_ago": 1e10, "eps_analysts": 9, "eps_year_ago": 2.0, "eps_avg": 1.0}]}
    assert topics(cases.build("X", s), "bears") == ["forecast"]
    s["analysts"]["estimates"][0]["rev_year_ago"] = 3e10   # not the sales it reported
    assert cases.build("X", s) is None


def test_expected_loss_is_called_a_loss():
    s = firm()
    s["analysts"] = {"estimates": [{"period": "0y", "rev_year_ago": 1e10, "eps_analysts": 9, "eps_year_ago": 1.19, "eps_avg": -2.05}]}
    p = cases.build("X", s)["bears"][0]
    assert p["lead"] == "A loss is expected" and "a loss of $2.05 a share" in p["text"]


def test_fair_value_counts_only_when_sure_and_outside_the_range():
    fair = {"answer": {"low": 110, "high": 150, "value": 130, "sure": True}}
    assert topics(cases.build("X", firm(), against(fair=fair)), "bulls") == ["price"]
    for change in ({"sure": False}, {"low": 90}):
        f = copy.deepcopy(fair)
        f["answer"].update(change)
        assert cases.build("X", firm(), against(fair=f)) is None


def test_a_lender_is_not_called_indebted():
    s, c = firm(total_debt=1e11), against(row("debt_ebitda", 18, 2, 5))
    assert topics(cases.build("F", s, c), "bears") == ["debt"]
    assert cases.build("F", dict(s, industry="Auto Manufacturers"), c) is None
    assert cases.build("F", dict(s, sector="Financial Services"), c) is None


def test_a_line_with_an_empty_name_is_skipped():
    mix = lambda label: {"mix": {"product": {"items": [{"label": label, "share": .8, "growth": .4}, {"label": "B", "share": .2, "growth": 0}]}}}
    assert cases.build("X", firm(), business=mix("Sales of products")) is None
    out = cases.build("X", firm(), business=mix("Automotive sales"))
    assert out["bulls"][0]["text"] == "Automotive brings in 80% of sales and grew 40% last fiscal year." and topics(out, "bears") == ["one line"]


def test_at_most_four_a_side_each_topic_once():
    rows = [row("rev_growth", -.2, .05, 5), row("eps_growth", -.5, .1, 5), row("net_margin", .01, .1, 5), row("shares_1y", .2, 0, 5),
            row("debt_ebitda", 9, 2, 5), row("vol_1y", .9, .3, 5), row("rev_3y", -.1, .05, 5)]
    t = topics(cases.build("X", firm(total_debt=9e9), against(*rows), glance={"risk": "Very high"}), "bears")
    assert len(t) == cases.MOST == len(set(t))


def test_every_page_a_point_opens_exists():
    src, js = open(os.path.join(ROOT, "cases.py")).read(), open(os.path.join(ROOT, "stock.js")).read()
    nav = js[js.index("const NAV = {"):js.index("const PARTS")]
    for go in set(re.findall(r', "([a-z-]+)"\)', src)) - {"go"}:
        assert f"['{go}'" in nav, go


def test_it_can_be_sent():
    json.dumps(cases.build("X", firm(net_income_ttm=-1e9), against(row("rev_growth", -.1, .1, 1))))
