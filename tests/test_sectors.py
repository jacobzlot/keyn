"""Each stock's sector: Yahoo's industry first, the SEC code's for what kind of business it is."""
import json
import pathlib
import re

import fair_value
import foryou
from jobs.sic import sector_for

ROOT = pathlib.Path(__file__).resolve().parent.parent
SQL = (ROOT / "migrations/045_yahoo_sectors.sql").read_text()
SECTOR = dict(re.findall(r"\('([^']+)', '([^']+)'\)", SQL.split("VALUES")[1].split(";")[0]))


def test_industries_are_in_yahoos_own_sector():
    listed = {r[3]: r[2].replace("Financial Services", "Financial")
              for key, rows in json.loads((ROOT / "data/market_members.json").read_text()).items() if key != "left_out" for r in rows}
    assert len(listed) > 140
    assert {i: SECTOR.get(i) for i in listed} == listed


def test_sectors_are_the_sites_eleven():
    assert set(SECTOR.values()) == set(foryou.SECTOR_ETF)


def test_nike_is_not_a_materials_company():
    assert sector_for(3021) == "Basic Materials"      # what the SEC code says
    assert SECTOR["Footwear & Accessories"] == "Consumer Cyclical"


def test_the_kind_of_business_stays_with_the_sec_code():
    kind = lambda sector, sec, industry: fair_value.kind({"sector": sector, "sec_sector": sec, "industry": industry, "op_income": 1})
    ratings = "Services-Consumer Credit Reporting, Collection Agencies"      # S&P Global, Moody's
    assert kind("Financial", "Industrials", ratings) == kind("Industrials", "Industrials", ratings) == "company"
    assert kind("Energy", "Utilities", "Natural Gas Transmission") == "utility"
    assert kind("Financial", None, "State Commercial Banks") == "bank"       # a table saved before the column existed


def test_every_industry_has_one_name_of_its_own():
    sql = (ROOT / "migrations/046_yahoo_industries.sql").read_text()
    names = dict(re.findall(r"\('([^']+)', '([^']+)'\)", sql.split("VALUES")[1].split(") AS v")[0]))
    assert set(names) <= set(SECTOR)
    shown = [names.get(i, i) for i in SECTOR]
    assert len(set(shown)) == len(shown) and not any(" - " in n for n in shown)


def test_words_of_the_sec_industry_still_decide():
    row = {"sector": "Real Estate", "sec_sector": "Real Estate", "industry": "Retail REITs", "sec_industry": "Real Estate Investment Trusts"}
    assert fair_value.kind(row) == "reit"
