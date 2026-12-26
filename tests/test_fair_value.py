"""Fair value (fair_value.py): the formulas, which of them suit which company, and the answer."""
import fair_value as f

RATES = {"tnx": 5.0}
BASE = {"price": 100.0, "market_cap": 100e9, "sector": "Technology", "industry": "Electronic Computers", "fin_cur": "USD",
        "eps_ttm": 5.0, "eps_adj_ttm": 5.0, "bvps": 10.0, "net_income": 5e9, "fcf_sbc": 5e9, "op_income": 6e9, "net_cash": 0.0, "debt": 1e9,
        "beta_2y": 1.0, "wacc": 0.1, "rev_g_2y": 0.08, "rev_3y": 0.07, "eps_g_2y": 0.1, "eps_5y": 0.12, "roic": 0.3,
        "graham_fv": 90.0, "graham_num": 33.5, "lynch_fv": 60.0, "target": 120.0, "target_low": 80.0, "target_high": 150.0, "analysts": 20}
PEERS = {"pe_ttm": {"value": 20.0, "low": 10.0, "median": 15.0, "high": 30.0}, "ps": {"value": 5.0, "low": 1.0, "median": 2.0, "high": 4.0}}


def run(peers=PEERS, **kw):
    out = f.for_stock(dict(BASE, **kw), RATES, peers)
    return out, {m["key"]: m for m in out["models"]}


def test_steady_cash_flow_matches_the_textbook_formula():
    # one growth rate for ever is cash x (1 + g) / (r - g), and so is a dividend's
    assert abs(f.dcf(100, 0.03, 0.10, 0.03) - 100 * 1.03 / 0.07) < 1e-6
    assert abs(f.dividends(2, 0.03, 0.08, 0.03) - 2 * 1.03 / 0.05) < 1e-9


def test_priced_in_growth_undoes_the_cash_flow():
    g = f.implied_growth(f.dcf(100, 0.12, 0.09, 0.03), 100, 0.09, 0.03)
    assert abs(g - 0.12) < 1e-6
    assert f.implied_growth(1e9, 100, 0.09, 0.03) is None


def test_kinds():
    k = lambda s, i, op=1: f.kind({"sector": s, "industry": i, "op_income": op})
    assert k("Financial", "National Commercial Banks") == "bank" == k("Financial", "Fire, Marine & Casualty Insurance")
    assert k("Financial", "Security Brokers, Dealers & Flotation Companies", None) == "bank"   # Goldman Sachs
    assert k("Financial", "Insurance Agents, Brokers & Service") == "company" == k("Financial", "Investment Advice", None)
    assert k("Real Estate", "Real Estate Investment Trusts") == "reit"
    assert k("Energy", "Petroleum Refining") == "commodity" and k("Utilities", "Electric Services") == "utility"
    assert k("Technology", "Services-Prepackaged Software") == "company"


def test_company():
    out, m = run()
    assert m["pe_ttm"]["value"] == 75 and (m["pe_ttm"]["low"], m["pe_ttm"]["high"]) == (50, 150)
    assert "ps" not in m                                    # it has a profit to go by
    assert m["dcf"]["low"] < m["dcf"]["value"] < m["dcf"]["high"]
    assert m["graham_fv"]["fits"] and m["lynch_fv"]["fits"]
    assert not m["graham_num"]["fits"] and m["graham_num"]["why"]   # earns 50% on its book value
    vals = [x["value"] for x in m.values() if x["fits"] and x["group"] != "street"]
    a = out["answer"]
    assert a["n"] == len(vals) == 4 and a["sure"] and min(vals) < a["value"] < 100 and a["low"] < a["value"] < a["high"]
    assert run(target=500.0)[0]["answer"] == a              # Wall Street has its own panel
    assert out["needs"]["what"] == "growth" and out["cost"] == {"what": "roic", "ret": 0.3, "cost": 0.1}


def test_bank_goes_by_book_value():
    peers = dict(PEERS, pb={"value": 2.0, "low": 0.8, "median": 1.2, "high": 1.6})
    out, m = run(peers, sector="Financial", industry="National Commercial Banks", bvps=50.0, roe=0.17, roe_5y=0.15, op_income=None)
    assert m["pb"]["value"] == 60 and "dcf" not in m and "p_fcf" not in m
    assert abs(m["roe"]["value"] - 50 * (0.16 - 0.03) / (0.10 - 0.03)) < 0.01
    assert m["graham_num"]["fits"] and not m["graham_fv"]["fits"]
    assert out["cost"]["cost"] == 0.1 and out["needs"]["what"] == "roe"


def test_property_trust_goes_by_ffo_and_dividend():
    out, m = run(dict(PEERS, p_ffo={"value": 16.0, "low": 12.0, "median": 14.0, "high": 18.0}), sector="Real Estate",
                 industry="Real Estate Investment Trusts", ffo=6.25e9, dps=5.0, div_years=20, div_5y=0.03)
    assert m["p_ffo"]["value"] == 87.5 and "pe_ttm" not in m and "dcf" not in m
    assert abs(m["dividend"]["value"] - 5 * 1.03 / 0.07) < 0.01
    assert not any(m[k]["fits"] for k in ("graham_fv", "graham_num", "lynch_fv"))
    # the growth priced in, put back in, gives today's price
    assert abs(f.dividends(5.0, out["needs"]["need"], 0.10, 0.03) - 100) < 0.01


def test_oil_company_gets_no_cash_flow_from_one_good_year():
    _, m = run(sector="Energy", industry="Petroleum Refining")
    assert "dcf" not in m and not m["graham_fv"]["fits"] and not m["lynch_fv"]["fits"]


def test_one_off_profit_counts_nowhere():
    for kw in ({"eps_adj_ttm": 2.0}, {"eps_adj_ttm": None, "pe_ttm": 4.0, "pe_fwd": 12.0}):
        _, m = run(**kw)
        assert "pe_ttm" not in m and not any(m[k]["fits"] for k in ("graham_fv", "graham_num", "lynch_fv"))


def test_loss_maker_gets_no_verdict_from_two_methods_far_apart():
    out, m = run(eps_ttm=-2.0, net_income=-2e9, fcf_sbc=-3e9, graham_fv=None, graham_num=None, lynch_fv=None)
    assert set(m) == {"ps", "target"} and not out["answer"]["sure"]


def row(key, value, group="industry"):
    return {"key": key, "group": group, "value": value, "fits": True}


def test_a_company_never_priced_like_its_industry():
    near = f._answer([row("pe_ttm", 100), row("ps_own", 110)], 100)["value"]
    assert 100 < near < 110
    # its industry says $10, its own past $80: the past gets 80% of the say, and the answer stays unsure
    far = f._answer([row("pe_ttm", 10), row("ev_ebitda", 10), row("pe_fwd", 10), row("ps_own", 80)], 100)
    assert 50 < far["value"] < 80 and not far["sure"]
    # four methods of one kind have one say, like one
    one = f._answer([row("pe_ttm", 10), row("ps_own", 80)], 100)
    assert abs(one["value"] - far["value"]) < 0.01


def test_an_answer_is_never_moved_towards_the_price():
    for v in (20, 90, 100, 300, 500):
        a = f._answer([row("pe_ttm", v), row("ps_own", v)], 100)
        assert abs(a["value"] - v) < 0.01 and a["sure"]
    # its past and its figures five times apart: hard to say
    assert not f._answer([row("pe_ttm", 100), row("ps_own", 20)], 100)["sure"]


def test_past_sales_that_cannot_be_right_are_not_used():
    base = run()[1]
    broken = run(revenue=25e9, nm_5y=1.2, ps_rel=2.0)[1]    # "usually keeps 120% of its sales"
    assert "ps_own" not in broken and broken["pe_ttm"]["value"] == base["pe_ttm"]["value"]
    assert run(ps_rel=2.0)[1]["ps_own"]["value"] == 200
    bank = run(sector="Financial", industry="State Commercial Banks", revenue=25e9, nm_5y=0.02, ps_rel=2.0)[1]
    assert "ps_own" not in bank and bank["pe_ttm"]["value"] == run(sector="Financial", industry="State Commercial Banks")[1]["pe_ttm"]["value"]


def test_a_boom_is_not_priced_as_if_it_lasts():
    kw = dict(revenue=25e9, nm_5y=0.02)                     # keeps 20% of its sales, usually 2%
    assert abs(run(**kw)[1]["pe_ttm"]["value"] - 75 * 0.55) < 0.01
    assert "above its usual level" in run(**kw)[1]["pe_ttm"]["what"]
    grow = dict(PEERS, rev_3y={"value": 0.4, "low": 0.0, "median": 0.05, "high": 0.1})
    assert run(grow, rev_3y=0.4, revenue=25e9, nm_5y=0.2)[1]["pe_ttm"]["value"] > 100      # steady and faster than its industry
    assert run(grow, rev_3y=0.4, **kw)[1]["pe_ttm"]["value"] < 42                          # a boom's growth earns nothing extra
    # a new company without a past of its own: its industry's usual margin
    young = run(dict(PEERS, net_margin={"value": 0.2, "low": 0.0, "median": 0.02, "high": 0.1}), revenue=25e9)
    assert abs(young[1]["pe_ttm"]["value"] - 75 * 0.55) < 0.01


def test_usual_price_to_sales():
    from datetime import date, timedelta
    import statements
    from jobs.pricestats import ps_rel
    days = [date(2020, 1, 3) + timedelta(days=7 * i) for i in range(364)]
    A = [{"period_end": date(y, 12, 31), "revenue": 100.0 * 1.2 ** (y - 2019), "shares_diluted": 10, "filed": date(y + 1, 2, 10)} for y in range(2019, 2026)]
    sales = statements.sales_history(A, [], [])
    assert sales[0] == (date(2019, 12, 31), 10.0) and len(sales) == 7
    flat = ps_rel(days, [50.0] * 364, sales)                # sales grew under a flat price: it used to cost more
    assert 1.3 < flat < 1.5
    up = ps_rel(days, [50.0] * 363 + [100.0], sales)
    assert abs(up - flat / 2) < 1e-6                        # twice today's price: half the way back
    assert ps_rel(days[-30:], [50.0] * 30, sales) is None   # listed half a year ago
    assert ps_rel(days[-97:], [50.0] * 97, sales) is None   # under two years, like SanDisk
    assert ps_rel(days[-180:], [50.0] * 180, sales)
    Q = [{"period_end": date(2026, 3 * q, 28), "revenue": 90.0, "shares_diluted": 10, "filed": date(2026, 11, 1)} for q in (1, 2, 3)]
    Q.append({"period_end": date(2025, 12, 28), "revenue": 90.0, "shares_diluted": 10, "filed": date(2026, 2, 1)})
    assert statements.sales_history(A, Q, [])[-1] == (date(2026, 9, 28), 36.0)


def test_borrowing_rate():
    from screener_more import _borrowing_rate as rate
    assert rate(5e9, 100e9, 4.0) == 0.05
    assert rate(1.4e9, 163e9, 4.0) == rate(None, 163e9, 4.0) == rate(0, 0, 4.0) == 0.055       # Ford: without Ford Credit's
    assert rate(9e9, 10e9, 4.0) == 0.15


def test_foreign_company_and_missing_figures():
    out, m = run(fin_cur="EUR")          # filings in euros next to a price in dollars
    assert "dcf" not in m and "graham_num" not in m
    bare = f.for_stock({"price": 10.0, "market_cap": 1e9, "sector": "Technology", "industry": None}, None)
    assert bare["models"] == [] and "answer" not in bare
    assert f.for_stock({"price": None, "market_cap": 1e9}, RATES) is None


def test_unknown_debt_stops_the_cash_flow():
    _, m = run(debt=None, int_cover=5.0, ebit=10e9)    # it pays $2B of interest, so it has debt
    assert "dcf" not in m
