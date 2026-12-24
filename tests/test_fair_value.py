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
    vals = sorted(x["value"] for x in m.values() if x["fits"])
    assert out["answer"]["n"] == len(vals) == 5 and out["answer"]["value"] == vals[2] and out["answer"]["sure"]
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


def test_foreign_company_and_missing_figures():
    out, m = run(fin_cur="EUR")          # filings in euros next to a price in dollars
    assert "dcf" not in m and "graham_num" not in m
    bare = f.for_stock({"price": 10.0, "market_cap": 1e9, "sector": "Technology", "industry": None}, None)
    assert bare["models"] == [] and "answer" not in bare
    assert f.for_stock({"price": None, "market_cap": 1e9}, RATES) is None


def test_unknown_debt_stops_the_cash_flow():
    _, m = run(debt=None, int_cover=5.0, ebit=10e9)    # it pays $2B of interest, so it has debt
    assert "dcf" not in m
