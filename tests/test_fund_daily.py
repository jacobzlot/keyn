from datetime import date, timedelta

import pytest

import funds
from jobs import fund_daily as fd

D = date.today() - timedelta(days=2)
US, ISO, MON = D.strftime("%m/%d/%Y"), D.isoformat(), D.strftime("%b %d, %Y")


def test_source():
    assert fd.source("SOXL", "Direxion Daily Semiconductor Bull 3X ETF") == "direxion"
    assert fd.source("TQQQ", "ProShares UltraPro QQQ") == "proshares"
    assert fd.source("ARKK", "ARK Innovation ETF") == "ark"
    assert fd.source("SPY", "State Street SPDR S&P 500 ETF Trust") == "ssga"
    assert fd.source("VOO", "Vanguard S&P 500 ETF") is None and fd.source("X", None) is None


def test_direxion_swaps_are_not_holdings():
    f = fd.direxion(f'''Direxion Shares\n\n"TradeDate","AccountTicker","StockTicker","SecurityDescription","Shares","Price","MarketValue","Cusip","HoldingsPercent"
"{US}","SOXL","AVGO","BROADCOM INC","1","300","300","11135F101","54.0"
"{US}","SOXL","","GOLDMAN SACHS TRSY INST","9","1.00","9","38141W323","46.0"
"{US}","SOXL","","ICE SEMICONDUCTOR SWAP ASSET LEG","1","1","1","","246.0"
''')
    assert f["n"] == 1 and f["kinds"] == {"stock": 0.54, "cash": 0.46} and f["swaps"] == 2.46 and f["day"] == ISO
    assert f["top"][0]["t"] == "AVGO" and f["top"][0]["cusip"] == "11135F101"


def test_proshares_one_file_for_all():
    f = fd.proshares(f'''ProShares\nHOLDINGS AS OF {US}\n\nFund Ticker,Fund Name,Security Ticker,Sedol,Description,Coupon,Maturity Date,Shares/Contracts,Exposure Value,Market Value
TQQQ,UltraPro QQQ,AAPL,2,APPLE INC,,,1,,60
TQQQ,UltraPro QQQ,,,Net Other Assets / Cash,,,,,40
TQQQ,UltraPro QQQ,,,NASDAQ 100 INDEX SWAP GOLDMAN,,,1,240,
SQQQ,UltraPro Short QQQ,,,TREASURY BILL,0,{ISO},1,,100
SQQQ,UltraPro Short QQQ,,,NASDAQ 100 INDEX SWAP UBS,,,1,-300,
''')
    assert f["TQQQ"]["kinds"] == {"stock": 0.6, "cash": 0.4} and f["TQQQ"]["swaps"] == 2.4 and f["TQQQ"]["n"] == 1
    assert f["SQQQ"]["n"] == 0 and f["SQQQ"]["swaps"] == -3


def ishares(rows, day=MON):
    return f'iShares\nFund Holdings as of,"{day}"\n\nTicker,Name,Sector,Asset Class,Market Value,Weight (%),Location,Exchange,Coupon (%),Maturity,CUSIP\n' + rows


def test_ishares():
    f = fd.ishares(ishares('AAPL,APPLE INC,Tech,Equity,"60",60,United States,NASDAQ,,,\nASML,ASML HOLDING NV,Tech,Equity,"39",39,Netherlands,Euronext Amsterdam,,,\n'
                           'USD,USD CASH,Cash,Cash,"1",1,United States,-,,,\nESH7,S&P FUT,Cash,Futures,"0",0,-,CME,,,\n'))
    assert f["n"] == 2 and f["kinds"] == {"stock": 0.99, "cash": 0.01}
    assert [(h["t"], h["c"]) for h in f["top"]] == [("AAPL", "US"), (None, "NL")]   # a foreign listing's ticker is not one of ours
    far = (D + timedelta(days=9000)).strftime("%b %d, %Y")
    b = fd.ishares(ishares(f'-,TREASURY BOND (2OLD),Treasuries,Fixed Income,"100",100,United States,-,4.5,"{far}",912810XX1\n'))
    assert b["top"][0]["n"] == "US Treasury Bond" and b["issuers"] == {"treasury": 1} and b["due"][-1] == 1


def test_old_or_partial_files_are_refused():
    row = 'AAPL,APPLE INC,Tech,Equity,"60",{},United States,NASDAQ,,,\n'
    with pytest.raises(ValueError, match="file is from"):
        fd.ishares(ishares(row.format(100), "Jan 05, 2020"))
    with pytest.raises(ValueError, match="inside the funds"):
        fd.ishares(ishares(row.format(100) + row.format(80)))
    with pytest.raises(ValueError, match="add up to"):
        d = fd.Daily(D); d.add("stock", 0.2, "One"); d.done()


def names(cusip, known, home):
    n = fd.Names.__new__(fd.Names)
    n.cusip, n.known, n.home = cusip, known, home
    return n


def test_names():
    n = names({"67066G104": "NVDA"}, {"BRK-B", "DSY", "NVDA", "TSM"}, {"TSM": "TW"})
    assert n.symbol({"t": "BRKB"}) == "BRK-B" and n.symbol({"t": "BRK.B"}) == "BRK-B"
    assert n.symbol({"t": "DSY FP"}) is None and n.symbol({"cusip": "67066G104"}) == "NVDA" and n.symbol({}) is None
    f = n.settle("X", {"top": [{"w": 0.6, "k": "stock", "cusip": "67066G104", "c": None}, {"w": 0.4, "k": "stock", "t": "TSM", "c": None}]})
    assert f["countries"] == {"US": 0.6, "TW": 0.4} and "cusip" not in f["top"][0]
    assert n.settle("X", {"top": [{"w": 1, "k": "stock", "t": None, "c": None}]})["countries"] is None


def test_newest():
    sec = {"n": 9, "kinds": {"stock": 1}, "top": [], "countries": {"US": 1}, "issuers": {}, "due": None, "net": 5}
    new = {"n": 3, "kinds": {"stock": 0.5}, "top": [1], "swaps": 2.5, "day": ISO, "countries": None, "issuers": {}, "due": [0] * 6}
    f = funds.newest(sec, new)
    assert f["n"] == 3 and f["countries"] == {"US": 1} and f["net"] == 5
    assert funds.newest(sec, None) is sec and funds.newest(None, new)["n"] == 3
    bills = {"kinds": {"bond": 1}}
    assert funds.newest(bills, dict(new, kinds={"cash": 1})) is bills   # a Treasury bill fund is not all cash


def closes(n, step, end=date(2026, 12, 24)):
    return {(end - timedelta(days=n - 1 - i)).isoformat(): 100 * (1 + step) ** i for i in range(n)}


def test_growth():
    fund, index = closes(1200, 0.001), closes(1200, 0.0005)
    g = funds.growth(fund, index)
    since = {k: (a, b) for k, a, b in g["since"]}
    assert set(g["starts"]) == {"1Y", "3Y", "ALL"} and "5Y" not in since
    assert since["1Y"][0] == pytest.approx(1.001 ** 365 - 1, abs=1e-3) and since["1Y"][1] < since["1Y"][0]
    assert g["falls"]["1Y"] == 0 and g["path"][-1][0] == "2026-12-24"
    assert funds.growth(closes(10, 0.01)) is None
    assert all(b is None for _, _, b in funds.growth(fund)["since"])


def test_growth_worst_fall():
    fund = closes(400, 0)
    for i, d in enumerate(sorted(fund)):
        fund[d] = 200 if i == 200 else 50 if i == 250 else 100
    assert funds.growth(fund)["falls"]["1Y"] == -0.75


def test_moves_with():
    a, b, s, f = {}, {}, 100, 100
    for i in range(200):
        m = 0.01 if i % 3 else -0.015
        s, f = s * (1 + m), f * (1 + 3 * m)
        a[(D - timedelta(days=200 - i)).isoformat()], b[(D - timedelta(days=200 - i)).isoformat()] = f, s
    assert funds.moves_with(a, b) == pytest.approx(3) and funds.moves_with(a, {}) is None


def test_names_without_share_kinds_and_bond_terms():
    for raw, want in (("SIEMENS N AG", "Siemens AG"), ("ROCHE PS PAR AG", "Roche AG"), ("SHOPIFY INC CLASS A", "Shopify Inc"), ("MICHELIN (CGDE)", "Michelin"),
                      ("CHINA CONSTRUCTION BANK CORP H", "China Construction Bank Corp"), ("SOFTBANK GROUP CORP Sr Unsecured 144A 04/34 9.75", "SoftBank Group Corp"),
                      ("US Treasury Note", "US Treasury Note"), ("BROADCOM INC", "Broadcom Inc")):
        assert funds._title(fd.NOISE.sub("", raw).strip()) == want
