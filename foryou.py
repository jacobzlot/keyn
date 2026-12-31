"""
"For you" picks for the search dropdown: stocks and ETFs related to what a visitor holds, lists and views.

Input: seeds, {symbol: weight}. The browser weighs them (a holding counts more than a stock viewed once).
For each candidate stock:
    affinity = sum over seeds of  weight x (1 for the same Yahoo industry + 0.35 per shared theme, max 0.7)
    fit      = half its size (log market cap, $2B -> 0, $3T -> 1), half closeness in size to the seed
               it is most like (a $3T seed's peers are big companies, a $5B seed's are not)
    busy     = 1 + 0.2 x (today's volume / 3-month average - 1), between 1 and 1.4: names in play today rise,
               without one heavy day (an index rebalance) beating a much closer peer
    home     = 0.85 when the company is based in another country than that seed (BAC before BMO for JPM)
    rated    = 1 + 0.06 x (Keyn rating - 5.5): a mild lean toward better-rated stocks
    score    = affinity x fit x busy x home x rated
Picks are greedy by score with at most two per seed, so one heavy holding can't fill the list. ETFs come from
fixed maps (industry, theme, sector -> ETF), weighed the same way. Seeds and other share classes of a seed
(same CIK) are never suggested.
"""
import math

MAX_PER_SEED = 2

# Yahoo industry -> (ETF, label)
INDUSTRY_ETF = {
    "Semiconductors": ("SMH", "Semiconductor ETF"),
    "Semiconductor Equipment & Materials": ("SOXX", "Semiconductor ETF"),
    "Software - Application": ("IGV", "Software ETF"),
    "Software - Infrastructure": ("IGV", "Software ETF"),
    "Biotechnology": ("XBI", "Biotech ETF"),
    "Banks - Regional": ("KRE", "Regional banks ETF"),
    "Oil & Gas E&P": ("XOP", "Oil & gas ETF"),
    "Oil & Gas Midstream": ("AMLP", "Pipelines ETF"),
    "Oil & Gas Equipment & Services": ("OIH", "Oil services ETF"),
    "Gold": ("GDX", "Gold miners ETF"),
    "Silver": ("SIL", "Silver miners ETF"),
    "Copper": ("COPX", "Copper miners ETF"),
    "Uranium": ("URA", "Uranium ETF"),
    "Steel": ("SLX", "Steel ETF"),
    "Aerospace & Defense": ("ITA", "Defense ETF"),
    "Residential Construction": ("ITB", "Homebuilders ETF"),
    "Internet Retail": ("FDN", "Internet ETF"),
    "Internet Content & Information": ("FDN", "Internet ETF"),
    "Medical Devices": ("IHI", "Med-tech ETF"),
    "Medical Instruments & Supplies": ("IHI", "Med-tech ETF"),
    "Drug Manufacturers - General": ("IHE", "Pharma ETF"),
    "Drug Manufacturers - Specialty & Generic": ("IHE", "Pharma ETF"),
    "Airlines": ("JETS", "Airlines ETF"),
    "Solar": ("TAN", "Solar ETF"),
    "Specialty Retail": ("XRT", "Retail ETF"),
    "Apparel Retail": ("XRT", "Retail ETF"),
    "Insurance - Property & Casualty": ("KIE", "Insurance ETF"),
    "Insurance - Life": ("KIE", "Insurance ETF"),
    "Insurance Brokers": ("KIE", "Insurance ETF"),
    "Capital Markets": ("IAI", "Brokers ETF"),
    "Railroads": ("IYT", "Transport ETF"),
    "Trucking": ("IYT", "Transport ETF"),
    "Integrated Freight & Logistics": ("IYT", "Transport ETF"),
    "Gambling": ("BETZ", "Betting ETF"),
}
INDUSTRY_PREFIX_ETF = (("REIT", ("VNQ", "Real estate ETF")),)

# themes.py theme -> (ETF, label)
THEME_ETF = {
    "AI": ("AIQ", "AI ETF"),
    "Semiconductors": ("SMH", "Semiconductor ETF"),
    "Cloud Software": ("SKYY", "Cloud ETF"),
    "Cybersecurity": ("CIBR", "Cybersecurity ETF"),
    "Quantum Computing": ("QTUM", "Quantum ETF"),
    "Robotics": ("BOTZ", "Robotics ETF"),
    "Space": ("UFO", "Space ETF"),
    "Defense": ("ITA", "Defense ETF"),
    "Electric Vehicles": ("DRIV", "EV ETF"),
    "Autonomous Vehicles": ("DRIV", "EV ETF"),
    "Batteries & Storage": ("LIT", "Lithium ETF"),
    "Renewable Energy": ("ICLN", "Clean energy ETF"),
    "Nuclear & Uranium": ("URA", "Uranium ETF"),
    "Electrification & Grid": ("GRID", "Grid ETF"),
    "Crypto & Blockchain": ("IBIT", "Bitcoin ETF"),
    "Fintech & Payments": ("ARKF", "Fintech ETF"),
    "Video Games": ("ESPO", "Gaming ETF"),
    "Gambling & Betting": ("BETZ", "Betting ETF"),
    "Cannabis": ("MSOS", "Cannabis ETF"),
    "Gene & Cell Therapy": ("XBI", "Biotech ETF"),
    "Genomics": ("ARKG", "Genomics ETF"),
    "Water": ("PHO", "Water ETF"),
    "Critical Minerals": ("REMX", "Rare earths ETF"),
    "3D Printing": ("PRNT", "3D printing ETF"),
}

# tickers.sector (jobs/sectors.py names) -> (ETF, label)
SECTOR_ETF = {
    "Technology": ("XLK", "Tech sector ETF"),
    "Healthcare": ("XLV", "Healthcare ETF"),
    "Financial": ("XLF", "Financials ETF"),
    "Energy": ("XLE", "Energy ETF"),
    "Industrials": ("XLI", "Industrials ETF"),
    "Consumer Cyclical": ("XLY", "Consumer ETF"),
    "Consumer Defensive": ("XLP", "Staples ETF"),
    "Utilities": ("XLU", "Utilities ETF"),
    "Basic Materials": ("XLB", "Materials ETF"),
    "Real Estate": ("XLRE", "Real estate ETF"),
    "Communication Services": ("XLC", "Communications ETF"),
}


def industry_etf(industry):
    if not industry:
        return None
    if industry in INDUSTRY_ETF:
        return INDUSTRY_ETF[industry]
    for pre, etf in INDUSTRY_PREFIX_ETF:
        if industry.startswith(pre):
            return etf
    return None


def etf_symbols():
    """Every ETF the maps can suggest (to look up names and prices in one query)."""
    out = {e for e, _ in INDUSTRY_ETF.values()} | {e for e, _ in THEME_ETF.values()} | {e for e, _ in SECTOR_ETF.values()}
    return sorted(out | {e for _, (e, _) in INDUSTRY_PREFIX_ETF})


def _num(v):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _size(mcap):
    return min(1.0, max(0.0, (math.log10(mcap) - 9.3) / 3.2)) if mcap and mcap > 0 else 0.0


def _closeness(a, b):
    if not a or not b or a <= 0 or b <= 0:
        return 0.3
    return math.exp(-abs(math.log(a) - math.log(b)) / 3)


def _busy(volume, avg):
    v, a = _num(volume), _num(avg)
    if not v or not a or a <= 0:
        return 1.0
    return 1 + 0.2 * min(2.0, max(0.0, v / a - 1))


def _home(cand, seed):
    a, b = cand.get("country"), seed.get("country")
    return 0.85 if a and b and a != b else 1.0


def _rated(s):
    s = _num(s)
    return 1.0 if s is None else 1 + 0.06 * (s - 5.5)


def _link(seed, cand):
    """(affinity of one seed with one candidate, why): same industry, then shared themes."""
    same = bool(seed.get("yahoo_industry")) and seed.get("yahoo_industry") == cand.get("yahoo_industry")
    shared = [t for t in (seed.get("themes") or []) if t in set(cand.get("themes") or [])]
    a = (1.0 if same else 0.0) + min(0.7, 0.35 * len(shared))
    if not a:
        return 0.0, None
    return a, ("Peer of " + seed["symbol"]) if same else f"{shared[0]}, like {seed['symbol']}"


def rank_stocks(seeds, seed_rows, cands, ratings=None, n=6):
    """seeds {sym: w}; seed_rows / cands: dicts with symbol, cik, yahoo_industry, themes, market_cap (+ volume,
    avg_volume_3m, name, change_pct for cands); ratings {sym: 1-10}. The top n, best first, each with a why."""
    ratings = ratings or {}
    seed_rows = [r for r in seed_rows if r.get("symbol") in seeds]
    seed_ciks = {r.get("cik") for r in seed_rows if r.get("cik")}
    scored, best_by_cik = [], {}
    for c in cands:
        sym = c.get("symbol")
        if not sym or sym in seeds or (c.get("cik") and c["cik"] in seed_ciks):
            continue
        total, top = 0.0, (0.0, None, None)
        for s in seed_rows:
            a, why = _link(s, c)
            if not a:
                continue
            w = a * seeds[s["symbol"]]
            total += w
            if w > top[0]:
                top = (w, why, s)
        if not total:
            continue
        mcap = _num(c.get("market_cap"))
        fit = 0.5 * _size(mcap) + 0.5 * _closeness(mcap, _num(top[2].get("market_cap")))
        score = total * fit * _busy(c.get("volume"), c.get("avg_volume_3m")) * _home(c, top[2]) * _rated(ratings.get(sym))
        item = {"symbol": sym, "name": c.get("name") or sym, "change_pct": _num(c.get("change_pct")),
                "why": top[1], "anchor": top[2]["symbol"], "score": round(score, 4)}
        cik = c.get("cik")
        if cik:                          # one share class per company: the better-scored one
            prev = best_by_cik.get(cik)
            if prev and prev["score"] >= score:
                continue
            if prev:
                scored.remove(prev)
            best_by_cik[cik] = item
        scored.append(item)
    scored.sort(key=lambda x: (-x["score"], x["symbol"]))
    out, per = [], {}
    for it in scored:
        if per.get(it["anchor"], 0) >= MAX_PER_SEED:
            continue
        per[it["anchor"]] = per.get(it["anchor"], 0) + 1
        out.append(it)
        if len(out) >= n:
            break
    return out


def rank_etfs(seeds, seed_rows, etf_rows, n=2):
    """ETFs for the seeds' industries, themes and sectors. etf_rows: {sym: row with name, change_pct}."""
    pts, why = {}, {}

    def add(etf, label, w):
        if not etf or etf in seeds or etf not in etf_rows:
            return
        pts[etf] = pts.get(etf, 0.0) + w
        if w > why.get(etf, (0, None))[0]:
            why[etf] = (w, label)

    for s in seed_rows:
        w = seeds.get(s.get("symbol"), 0)
        if not w:
            continue
        ind = industry_etf(s.get("yahoo_industry"))
        if ind:
            add(ind[0], ind[1], w * 1.0)
        for t in (s.get("themes") or [])[:2]:
            if t in THEME_ETF:
                add(THEME_ETF[t][0], THEME_ETF[t][1], w * 0.6)
        if s.get("sector") in SECTOR_ETF:
            e, lbl = SECTOR_ETF[s["sector"]]
            add(e, lbl, w * 0.5)
    top = sorted(pts, key=lambda e: (-pts[e], e))[:n]
    return [{"symbol": e, "name": etf_rows[e].get("name") or e, "change_pct": _num(etf_rows[e].get("change_pct")),
             "why": why[e][1], "etf": True} for e in top]


def top_sector(seeds, seed_rows):
    """The sector carrying the most seed weight (for the dropdown's sector screen), or None."""
    tot = {}
    for s in seed_rows:
        if s.get("sector") and s.get("symbol") in seeds:
            tot[s["sector"]] = tot.get(s["sector"], 0) + seeds[s["symbol"]]
    return max(tot, key=lambda k: (tot[k], k)) if tot else None
