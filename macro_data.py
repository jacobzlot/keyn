"""
The indicators of the Macro page (macro.html): what they are, where they come from, how they are stored.

Sources: World Bank (yearly, nearly every country), OECD (monthly and quarterly, about 50 large economies),
IMF World Economic Outlook (government debt and budget, which the others cover for few countries). The World
Bank and OECD publish under CC BY 4.0; the IMF has its own terms (imf.org/external/terms.htm).

Several sources for one indicator are merged country by country (merge). A country's series is ["A"|"Q"|"M", first period, values]:
periods count from year 0 (a year, year * 4 + quarter, year * 12 + month, the last two from 0), and a
missing period is None. The browser reads the same format (macro.js).

Country outlines, names and codes: data/world-macro.json, drawn from world-atlas 50m (ISC), Natural Earth data
(public domain), in the Equal Earth projection so sizes compare. Crimea is drawn with Ukraine, as the statistics count it.
"""
import csv
import datetime
import io
import json
import math
import os
from functools import lru_cache

ROOT = os.path.dirname(os.path.abspath(__file__))
WB = "https://api.worldbank.org/v2/country/all/indicator/{}"
IMF = "https://www.imf.org/external/datamapper/api/v1/{}"
OECD_URL = "https://sdmx.oecd.org/public/rest/data/{}"   # 60 requests an hour per address

# key: (dataset, series within it, columns to match, yoy: turn the index into its change over a year)
_CPI, _CPI18 = "OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0", "OECD.SDD.TPS,DSD_PRICES_COICOP2018@DF_PRICES_C2018_ALL,1.0"
_STES, _HOMES = "OECD.SDD.STES,DSD_STES@{}", "OECD.ECO.MPD,DSD_AN_HOUSE_PRICES@DF_HOUSE_PRICES,1.0"
OECD = {
    "cpi": (_CPI, ".M.N.CPI.PA._T.N.GY", {}, False), "cpi-2018": (_CPI18, ".M.N.CPI.PA._T.N.GY", {}, False),   # countries are moving to the 2018 baskets
    "core": (_CPI, ".M.N.CPI.PA._TXCP01_NRG.N.GY", {}, False), "core-2018": (_CPI18, ".M.N.CPI.PA._TXCP01_NRG.N.GY", {}, False),
    "food": (_CPI, ".M.N.CPI.PA.CP01.N.GY", {}, False), "food-2018": (_CPI18, ".M.N.CPI.PA.CP01.N.GY", {}, False),
    "gdp-growth": ("OECD.SDD.NAD,DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_OECD,1.1", "Q.Y..S1..B1GQ......GY.", {}, False),
    "unemployment": ("OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,1.0", "..._Z.Y._T.Y_GE15..M", {}, False),
    "overnight": (_STES.format("DF_FINMARK,4.0"), ".M.IRSTCI.PA.....", {}, False),
    "bond": (_STES.format("DF_FINMARK,4.0"), ".M.IRLT.PA.....", {}, False),
    "consumer-confidence": (_STES.format("DF_CLI,4.1"), ".M.CCICP...AA...H", {}, False),
    "business-confidence": (_STES.format("DF_CLI,4.1"), ".M.BCICP...AA...H", {}, False),
    "house": (_HOMES, ".Q.HPI.", {}, True), "house-real": (_HOMES, ".Q.RHP.", {}, True),
    "corporate-tax": ("OECD.CTP.TPS,DSD_TAX_CIT@DF_CIT,1.0", "all", {"MEASURE": "CIT_C", "TARGETING": "ST"}, False),
    "income-tax": ("OECD.CTP.TPS,DSD_TAX_PIT@DF_PIT_TOP_EARN_THRESH,1.0", "all", {"MEASURE": "TS_PIT"}, False),
}
PER_YEAR = {"A": 1, "Q": 4, "M": 12}

CATEGORIES = ["Growth", "Prices", "Rates and money", "Jobs", "Government", "Trade", "Consumers", "Business", "People", "Energy and climate"]

# id: (category, name, what it says in plain words, unit, source, options)
#   unit    pct | usd | n (a count) | anything else is written after the number
#   source  wb:CODE, imf:CODE or oecd:KEY (OECD below); several, best first, are merged
#   options div: values above and below zero get their own colours · stale: years a value may be old and still be shown (default 5)
#           real: the lowest and highest value it can have; the sources hold some in the wrong unit (Somalia's revenue: 84,106% of GDP)
INDICATORS = {
    # ── Growth ──
    "gdp-growth": ("Growth", "GDP growth", "How much bigger the economy is than a year earlier, after inflation.", "pct", "oecd:gdp-growth wb:NY.GDP.MKTP.KD.ZG", {"div": 1}),
    "gdp": ("Growth", "GDP", "Everything the country produced in a year, in US dollars.", "usd", "wb:NY.GDP.MKTP.CD", {}),
    "gdp-per-capita": ("Growth", "GDP per person", "Yearly output divided by the population.", "usd", "wb:NY.GDP.PCAP.CD", {}),
    "gdp-per-capita-ppp": ("Growth", "GDP per person at purchasing power", "Output per person adjusted for local prices.", "usd", "wb:NY.GDP.PCAP.PP.CD", {}),
    "gdp-real": ("Growth", "Real GDP", "Yearly output in 2015 US dollars, so price rises are taken out.", "usd", "wb:NY.GDP.MKTP.KD", {}),
    "gdp-ppp": ("Growth", "GDP at purchasing power", "Yearly output adjusted for what money buys in each country.", "usd", "wb:NY.GDP.MKTP.PP.CD", {}),
    "investment": ("Growth", "Fixed investment", "Spending on buildings, machines and infrastructure as a share of GDP.", "pct", "wb:NE.GDI.FTOT.ZS", {}),
    "savings": ("Growth", "National savings", "Income that is not consumed as a share of GDP.", "pct", "wb:NY.GNS.ICTR.ZS", {"div": 1}),
    "productivity": ("Growth", "Output per worker", "GDP per employed person, adjusted for local prices.", "usd", "wb:SL.GDP.PCAP.EM.KD", {}),
    # ── Prices ──
    "inflation": ("Prices", "Inflation rate", "How much more consumers pay than a year earlier.", "pct", "oecd:cpi oecd:cpi-2018 wb:FP.CPI.TOTL.ZG", {}),
    "core-inflation": ("Prices", "Core inflation", "Inflation without food and energy, whose prices jump around.", "pct", "oecd:core oecd:core-2018", {}),
    "food-inflation": ("Prices", "Food inflation", "How much more food costs than a year earlier.", "pct", "oecd:food oecd:food-2018", {}),
    "house-prices-real": ("Prices", "Real house prices", "How much home prices changed over the year, after inflation.", "pct", "oecd:house-real", {"div": 1}),
    "house-prices": ("Prices", "House prices", "How much home prices changed over the year.", "pct", "oecd:house", {"div": 1}),
    "gdp-deflator": ("Prices", "GDP deflator", "Price change across the whole economy, not only what consumers buy.", "pct", "wb:NY.GDP.DEFL.KD.ZG", {"div": 1}),
    "cpi": ("Prices", "Consumer price index", "The price of a typical basket of goods. 2010 is 100.", "", "wb:FP.CPI.TOTL", {}),
    # ── Rates and money ──
    "interest-rate": ("Rates and money", "Interest rate", "What banks pay each other to borrow overnight. It follows the central bank's rate closely.", "pct", "oecd:overnight", {}),
    "bond-yield": ("Rates and money", "10-year bond yield", "What the government pays to borrow for about ten years.", "pct", "oecd:bond", {}),
    "lending-rate": ("Rates and money", "Bank lending rate", "What banks charge companies for short and medium loans.", "pct", "wb:FR.INR.LEND", {}),
    "deposit-rate": ("Rates and money", "Bank deposit rate", "What banks pay on savings.", "pct", "wb:FR.INR.DPST", {}),
    "real-interest-rate": ("Rates and money", "Real interest rate", "The bank lending rate after inflation.", "pct", "wb:FR.INR.RINR", {"div": 1}),
    "money-growth": ("Rates and money", "Money supply growth", "How much cash and bank deposits grew over the year.", "pct", "wb:FM.LBL.BMNY.ZG", {"div": 1}),
    "money-supply": ("Rates and money", "Money supply", "Cash and bank deposits as a share of GDP.", "pct", "wb:FM.LBL.BMNY.GD.ZS", {}),
    "private-credit": ("Rates and money", "Credit to companies and households", "Loans to the private sector as a share of GDP.", "pct", "wb:FS.AST.PRVT.GD.ZS", {}),
    "reserves": ("Rates and money", "Foreign reserves", "Foreign currency and gold held by the central bank.", "usd", "wb:FI.RES.TOTL.CD", {}),
    # ── Jobs ──
    "unemployment": ("Jobs", "Unemployment rate", "People without a job who are looking for one, as a share of the workforce.", "pct", "oecd:unemployment wb:SL.UEM.TOTL.ZS", {}),
    "youth-unemployment": ("Jobs", "Youth unemployment rate", "The unemployment rate of people aged 15 to 24.", "pct", "wb:SL.UEM.1524.ZS", {}),
    "employment": ("Jobs", "Employment rate", "People over 15 who have a job.", "pct", "wb:SL.EMP.TOTL.SP.ZS", {}),
    "participation": ("Jobs", "Labor force participation", "People over 15 who work or look for work.", "pct", "wb:SL.TLF.CACT.ZS", {}),
    "participation-women": ("Jobs", "Women in the labor force", "Women over 15 who work or look for work.", "pct", "wb:SL.TLF.CACT.FE.ZS", {}),
    # ── Government ──
    "government-debt": ("Government", "Government debt to GDP", "Everything the government owes, as a share of GDP. This year is an IMF estimate.", "pct", "imf:GGXWDG_NGDP", {}),
    "budget-balance": ("Government", "Budget balance to GDP", "What the government takes in minus what it spends, as a share of GDP. This year is an IMF estimate.", "pct", "imf:GGXCNL_NGDP", {"div": 1}),
    "government-revenue": ("Government", "Government revenue", "Central government income without grants as a share of GDP.", "pct", "wb:GC.REV.XGRT.GD.ZS", {"real": (0.1, 200)}),
    "government-spending": ("Government", "Government spending", "Central government running costs as a share of GDP.", "pct", "wb:GC.XPN.TOTL.GD.ZS", {"real": (0.1, 200)}),
    "interest-burden": ("Government", "Interest on government debt", "The share of government revenue that goes to interest.", "pct", "wb:GC.XPN.INTP.RV.ZS", {}),
    "tax-revenue": ("Government", "Tax revenue", "Taxes collected by the central government as a share of GDP.", "pct", "wb:GC.TAX.TOTL.GD.ZS", {"real": (0, 100)}),
    "corporate-tax": ("Government", "Corporate tax rate", "The standard tax rate on company profits, with local taxes.", "pct", "oecd:corporate-tax", {}),
    "income-tax": ("Government", "Top income tax rate", "The highest tax rate on personal income, with local taxes.", "pct", "oecd:income-tax", {"real": (1, 100)}),
    "income-taxes": ("Government", "Income and profit taxes", "Taxes on income, profits and capital gains, as a share of government revenue.", "pct", "wb:GC.TAX.YPKG.RV.ZS", {}),
    "sales-taxes": ("Government", "Sales taxes", "Taxes on goods and services, as a share of government revenue.", "pct", "wb:GC.TAX.GSRV.RV.ZS", {}),
    "military-spending": ("Government", "Military spending", "Yearly military spending.", "usd", "wb:MS.MIL.XPND.CD", {}),
    "military-spending-gdp": ("Government", "Military spending to GDP", "Military spending as a share of GDP.", "pct", "wb:MS.MIL.XPND.GD.ZS", {}),
    # ── Trade ──
    "current-account": ("Trade", "Current account to GDP", "Money earned from abroad minus money paid abroad, as a share of GDP.", "pct", "wb:BN.CAB.XOKA.GD.ZS", {"div": 1}),
    "current-account-usd": ("Trade", "Current account", "Money earned from abroad minus money paid abroad.", "usd", "wb:BN.CAB.XOKA.CD", {"div": 1}),
    "trade-balance": ("Trade", "Trade balance", "Exports minus imports.", "usd", "wb:NE.RSB.GNFS.CD", {"div": 1}),
    "exports": ("Trade", "Exports", "Goods and services sold abroad in a year.", "usd", "wb:NE.EXP.GNFS.CD", {}),
    "exports-gdp": ("Trade", "Exports to GDP", "Goods and services sold abroad as a share of GDP.", "pct", "wb:NE.EXP.GNFS.ZS", {}),
    "imports": ("Trade", "Imports", "Goods and services bought abroad in a year.", "usd", "wb:NE.IMP.GNFS.CD", {}),
    "imports-gdp": ("Trade", "Imports to GDP", "Goods and services bought abroad as a share of GDP.", "pct", "wb:NE.IMP.GNFS.ZS", {}),
    "high-tech-exports": ("Trade", "High-tech exports", "Electronics, aerospace, pharma and similar goods sold abroad.", "usd", "wb:TX.VAL.TECH.CD", {}),
    "tariffs": ("Trade", "Import tariffs", "The average tariff on imports, weighted by what is imported.", "pct", "wb:TM.TAX.MRCH.WM.AR.ZS", {"real": (0, 150)}),
    "fdi": ("Trade", "Foreign direct investment", "New money foreign companies put into businesses there.", "usd", "wb:BX.KLT.DINV.CD.WD", {"div": 1}),
    "remittances": ("Trade", "Remittances", "Money sent home by people working abroad as a share of GDP.", "pct", "wb:BX.TRF.PWKR.DT.GD.ZS", {}),
    "external-debt": ("Trade", "External debt", "What the country owes abroad, as a share of its income. Developing countries only.", "pct", "wb:DT.DOD.DECT.GN.ZS", {}),
    # ── Consumers ──
    "consumer-confidence": ("Consumers", "Consumer confidence", "How households feel about their money and the economy. 100 is the long-term average.", "", "oecd:consumer-confidence", {}),
    "consumer-spending": ("Consumers", "Consumer spending", "What households spend in a year.", "usd", "wb:NE.CON.PRVT.CD", {}),
    "consumer-spending-growth": ("Consumers", "Consumer spending growth", "How much household spending grew over the year, after inflation.", "pct", "wb:NE.CON.PRVT.KD.ZG", {"div": 1}),
    "consumer-spending-gdp": ("Consumers", "Consumer spending to GDP", "Household spending as a share of GDP.", "pct", "wb:NE.CON.PRVT.ZS", {}),
    "gni-per-capita": ("Consumers", "Income per person", "National income per person, including income from abroad.", "usd", "wb:NY.GNP.PCAP.CD", {}),
    "inequality": ("Consumers", "Income inequality", "The Gini index: 0 means everyone earns the same, 100 means one person earns everything.", "", "wb:SI.POV.GINI", {"stale": 10}),
    "internet": ("Consumers", "Internet users", "People who used the internet in the last three months.", "pct", "wb:IT.NET.USER.ZS", {}),
    # ── Business ──
    "business-confidence": ("Business", "Business confidence", "How companies see orders and output. 100 is the long-term average.", "", "oecd:business-confidence", {}),
    "market-cap": ("Business", "Stock market to GDP", "The value of listed companies, as a share of GDP.", "pct", "wb:CM.MKT.LCAP.GD.ZS", {}),
    "listed-companies": ("Business", "Listed companies", "Domestic companies on the stock exchange.", "n", "wb:CM.MKT.LDOM.NO", {}),
    "industry-growth": ("Business", "Industrial growth", "How much industrial output grew over the year, after inflation.", "pct", "wb:NV.IND.TOTL.KD.ZG", {"div": 1}),
    "manufacturing": ("Business", "GDP from manufacturing", "Factory output as a share of GDP.", "pct", "wb:NV.IND.MANF.ZS", {}),
    "industry": ("Business", "GDP from industry", "Factories, mines, utilities and construction as a share of GDP.", "pct", "wb:NV.IND.TOTL.ZS", {}),
    "services": ("Business", "GDP from services", "Services as a share of GDP.", "pct", "wb:NV.SRV.TOTL.ZS", {}),
    "agriculture": ("Business", "GDP from agriculture", "Farming, forestry and fishing as a share of GDP.", "pct", "wb:NV.AGR.TOTL.ZS", {}),
    "research-spending": ("Business", "Research and development", "Spending on research as a share of GDP.", "pct", "wb:GB.XPD.RSDV.GD.ZS", {"stale": 8, "real": (0, 20)}),
    "patents": ("Business", "Patent applications", "Patents applied for by residents in a year.", "n", "wb:IP.PAT.RESD", {"stale": 8}),
    "new-businesses": ("Business", "New businesses", "New limited companies per 1,000 working-age people.", "per 1,000", "wb:IC.BUS.NDNS.ZS", {"stale": 8}),
    # ── People ──
    "population": ("People", "Population", "How many people live there.", "n", "wb:SP.POP.TOTL", {}),
    "population-growth": ("People", "Population growth", "How much the population changed over the year.", "pct", "wb:SP.POP.GROW", {"div": 1}),
    "population-65": ("People", "Population over 65", "People aged 65 and older, as a share of everyone.", "pct", "wb:SP.POP.65UP.TO.ZS", {}),
    "fertility": ("People", "Fertility rate", "Children per woman. About 2.1 keeps a population steady.", "children", "wb:SP.DYN.TFRT.IN", {}),
    "migration": ("People", "Net migration", "People moving in minus people moving out, over the year.", "n", "wb:SM.POP.NETM", {"div": 1}),
    "urban": ("People", "City population", "People who live in cities and towns.", "pct", "wb:SP.URB.TOTL.IN.ZS", {}),
    "life-expectancy": ("People", "Life expectancy", "Years a newborn can expect to live.", "years", "wb:SP.DYN.LE00.IN", {}),
    "health-spending": ("People", "Health spending", "Public and private health spending as a share of GDP.", "pct", "wb:SH.XPD.CHEX.GD.ZS", {}),
    "education-spending": ("People", "Education spending", "Public spending on education as a share of GDP.", "pct", "wb:SE.XPD.TOTL.GD.ZS", {"stale": 8, "real": (0, 40)}),
    # ── Energy and climate ──
    "electricity-use": ("Energy and climate", "Electricity use per person", "Electricity used per person in a year.", "kWh", "wb:EG.USE.ELEC.KH.PC", {}),
    "energy-use": ("Energy and climate", "Energy use per person", "Energy used per person in a year, in kilograms of oil.", "kg", "wb:EG.USE.PCAP.KG.OE", {}),
    "energy-imports": ("Energy and climate", "Energy imports", "Imported energy as a share of use. Below zero means the country exports more than it imports.", "pct", "wb:EG.IMP.CONS.ZS", {"div": 1}),
    "renewables": ("Energy and climate", "Renewable energy", "The share of energy use that comes from renewable sources.", "pct", "wb:EG.FEC.RNEW.ZS", {}),
    "fossil": ("Energy and climate", "Fossil fuels", "The share of energy use that comes from coal, oil and gas.", "pct", "wb:EG.USE.COMM.FO.ZS", {"stale": 10}),
    "co2": ("Energy and climate", "CO₂ emissions", "Million tonnes of CO₂ emitted in a year, without land use.", "Mt", "wb:EN.GHG.CO2.MT.CE.AR5", {}),
    "co2-per-capita": ("Energy and climate", "CO₂ per person", "Tonnes of CO₂ emitted per person in a year, without land use.", "t", "wb:EN.GHG.CO2.PC.CE.AR5", {}),
    "air-pollution": ("Energy and climate", "Air pollution", "Fine dust (PM2.5) people breathe on average. The WHO's limit is 5.", "µg/m³", "wb:EN.ATM.PM25.MC.M3", {"stale": 8}),
}
# The page opens on the first of these; the rest are its pills
FEATURED = ["inflation", "interest-rate", "gdp-growth", "unemployment", "government-debt", "bond-yield", "gdp", "current-account"]


class SourceError(Exception):
    """A source answered, but not with data we can use."""


@lru_cache(maxsize=1)
def countries():
    with open(os.path.join(ROOT, "data", "world-macro.json"), encoding="utf-8") as f:
        return {c["id"]: c for c in json.load(f)["c"]}


def catalog():
    """What the page needs to know about every indicator, without its data."""
    return {"categories": CATEGORIES, "featured": [k for k in FEATURED if k in INDICATORS],
            "indicators": [{"id": k, "cat": cat, "name": name, "about": about, "unit": unit,
                            "src": sorted({x.split(":")[0] for x in src.split()}),
                            **{o: v for o, v in opt.items() if o != "real"}}
                           for k, (cat, name, about, unit, src, opt) in INDICATORS.items()]}


def tidy(v):
    """5 significant digits: more than any of these are measured to, at half the size."""
    if v is None or not math.isfinite(v):
        return None
    r = float(f"{v:.5g}")
    return int(r) if r == int(r) else r


def pack(freq, obs):
    """{country: {period: value}} -> {country: [freq, first period, [value or None, ...]]}"""
    out = {}
    for c, by in obs.items():
        by = {p: t for p, v in by.items() if (t := tidy(v)) is not None}
        if by:
            lo, hi = min(by), max(by)
            out[c] = [freq, lo, [by.get(p) for p in range(lo, hi + 1)]]
    return out


def parse_world_bank(rows, this_year):
    known, obs = countries(), {}
    for r in rows:
        c, v = (r.get("country") or {}).get("id"), r.get("value")
        if v is None or c not in known:   # the list also holds groups of countries ("Euro area")
            continue
        try:
            year = int(r["date"])
            if year <= this_year:
                obs.setdefault(c, {})[year] = float(v)
        except (KeyError, TypeError, ValueError):
            continue
    return obs


def world_bank(code, get):
    rows, page, pages = [], 1, 1
    while page <= pages:
        r = get(WB.format(code), params={"format": "json", "per_page": 20000, "page": page}, timeout=40).json()
        # an error is a one-item list: [{"message": [...]}]
        if not isinstance(r, list) or len(r) < 2 or not isinstance(r[1], list):
            raise SourceError(f"World Bank {code}: {str(r)[:200]}")
        rows += r[1]
        pages, page = min(int(r[0].get("pages") or 1), 5), page + 1
    return pack("A", parse_world_bank(rows, datetime.date.today().year))


def iso3():
    """ISO 3166 three-letter code -> our id. The IMF has its own for Kosovo and Palestine."""
    return {**{c["a"]: k for k, c in countries().items()}, "UVK": "XK", "WBG": "PS"}


def imf(code, get):
    r = get(IMF.format(code), timeout=40).json()
    by_country = (r.get("values") or {}).get(code)
    if not isinstance(by_country, dict):
        raise SourceError(f"IMF {code}: {str(r)[:200]}")
    ids, this_year, obs = iso3(), datetime.date.today().year, {}
    for a, by in by_country.items():
        if a in ids:   # the rest are groups of countries; later years are forecasts
            obs[ids[a]] = {int(y): float(v) for y, v in by.items() if v is not None and int(y) <= this_year}
    return pack("A", obs)


def period(text):
    """OECD dates: "2025", "2026-Q3", "2026-11" -> (freq, period)."""
    y, _, rest = text.partition("-")
    if not rest:
        return "A", int(y)
    if rest[0] == "Q":
        return "Q", int(y) * 4 + int(rest[1:]) - 1
    return "M", int(y) * 12 + int(rest) - 1


def parse_oecd(text, match=None, yoy=False):
    ids, obs, freqs = iso3(), {}, set()
    for r in csv.DictReader(io.StringIO(text)):
        c, v = ids.get(r.get("REF_AREA")), r.get("OBS_VALUE")
        if not c or not v or any(r.get(k) != want for k, want in (match or {}).items()):
            continue
        f, p = period(r["TIME_PERIOD"])
        freqs.add(f)
        obs.setdefault(c, {})[p] = float(v)
    if len(freqs) != 1:
        raise SourceError(f"OECD: expected one frequency, got {sorted(freqs)}")
    f = freqs.pop()
    if yoy:
        n = PER_YEAR[f]
        obs = {c: {p: (v / by[p - n] - 1) * 100 for p, v in by.items() if by.get(p - n)} for c, by in obs.items()}
    return pack(f, obs)


def oecd(key, get):
    flow, series, match, yoy = OECD[key]
    r = get(OECD_URL.format(f"{flow}/{series}"), params={"format": "csvfile"}, timeout=40)
    if not r.text.startswith("DATAFLOW"):
        raise SourceError(f"OECD {key}: {r.text[:200]}")
    return parse_oecd(r.text, match, yoy)


def _end(s):
    """The month after a series' last period: when what it says stops being current."""
    return (s[1] + len(s[2])) * (12 // PER_YEAR[s[0]])


def merge(parts):
    """One series per country from several sources, best first. The same frequency is joined, the source that
    reaches further winning where both have a value. Between frequencies the finer one is kept, unless it
    stopped a year or more before the other did (some countries no longer send monthly figures)."""
    out = {}
    for part in parts:
        for c, s in part.items():
            had = out.get(c)
            if not had:
                out[c] = s
            elif had[0] == s[0]:
                old, new = sorted((had, s), key=_end)
                by = {**{old[1] + i: v for i, v in enumerate(old[2]) if v is not None},
                      **{new[1] + i: v for i, v in enumerate(new[2]) if v is not None}}
                out[c] = pack(s[0], {c: by})[c]
            else:
                fine, coarse = sorted((had, s), key=lambda x: -PER_YEAR[x[0]])
                out[c] = coarse if _end(coarse) - _end(fine) >= 12 else fine
    return out


def within(data, real):
    """Without the values outside `real` (lowest, highest)."""
    if not real:
        return data
    out = {}
    for c, (f, start, vals) in data.items():
        out.update(pack(f, {c: {start + i: v for i, v in enumerate(vals) if v is not None and real[0] <= v <= real[1]}}))
    return out


def yearly(key):
    return all(x.startswith(("wb:", "imf:")) or x.endswith("-tax") for x in INDICATORS[key][4].split())


def fetch(key, get, partial=False):
    """Every country's history of one indicator. get: jobs.common.get, or anything that takes (url, params, timeout).
    partial: when one of several sources fails, answer with the others instead of raising."""
    parts, error = [], None
    for spec in INDICATORS[key][4].split():
        source, code = spec.split(":")
        try:
            parts.append({"wb": world_bank, "imf": imf, "oecd": oecd}[source](code, get))
        except Exception as e:
            if not partial:
                raise
            error = e
    data = within(merge(parts), INDICATORS[key][5].get("real"))
    if not data:
        raise SourceError(f"{key}: no values") from error
    return data


def dumps(data):
    return json.dumps(data, separators=(",", ":"))
