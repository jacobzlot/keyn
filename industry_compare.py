"""
Every metric of a stock against its industry, for the stock page (Ratios, Statements, Risk).

Peers are the companies worth $300M or more in the same SEC industry, or in the sector when the industry
has too few to compare with. For each metric the page gets the stock's value, the industry's middle
(median), where the stock ranks (0-100, 100 = best), and how the whole industry is spread out, for the
small chart on hover. Metrics with no better or worse side (size, research spending) rank by value and
carry no judgement.

Unlike factor_sections.py, which feeds the Keyn Rating and compares with the whole sector, nothing here is
scored or added up.

  from industry_compare import for_stock
  for_stock(table, "NVDA", nice=tidy_name)     # table: screener_data.build() output
"""
import bisect
import math

MIN_CAP = 300e6      # companies worth less than this don't set what is normal
MIN_PEERS = 8        # fewer in the industry: compare with the sector
MIN_KNOWN = 5        # one metric known for fewer of them than this: compare that one with the sector
BINS = 24

_loss = lambda col: (lambda r: (r.get(col) is not None and r[col] <= 0))

# (column, name, better: "high" / "low" / None, format, test for "not meaningful" or None, what it means, what is normal)
# formats: usd money, x multiple, pct percent, num plain, int whole number, days, count
GROUPS = [
    ("valuation", "Price", [
        ("pe_ttm", "P/E", "low", "x", _loss("net_income"), "What you pay for $1 of the past year's profit.", "Lower is cheaper. Fast growers cost more."),
        ("pe_fwd", "Forward P/E", "low", "x", None, "What you pay for $1 of the profit analysts expect this year.", "Below the P/E means profit is expected to grow."),
        ("peg", "PEG", "low", "num", None, "The P/E divided by the growth rate: price with growth taken into account.", "Under 1 is cheap for the growth, over 2 is expensive."),
        ("ps", "Price / sales", "low", "x", None, "What you pay for $1 of the past year's sales.", "Useful when a company has little profit yet."),
        ("pb", "Price / book", "low", "x", None, "The price compared with what the company owns minus what it owes.", "Under 1 means it costs less than its net assets."),
        ("p_fcf", "Price / free cash flow", "low", "x", _loss("fcf"), "What you pay for $1 of cash left after all spending.", "Harder to flatter than the P/E, because it counts cash."),
        ("p_ocf", "Price / operating cash flow", "low", "x", _loss("ocf"), "What you pay for $1 of cash the business brings in, before investment.", "Lower is cheaper."),
        ("p_ffo", "Price / FFO", "low", "x", None, "For property trusts: the price against funds from operations, their profit before wear on buildings.", "Under 15 is cheap for most, over 20 is expensive."),
        ("ev_sales", "EV / sales", "low", "x", None, "The whole company, debt included, compared with its yearly sales.", "Fairer than price / sales when debt is large."),
        ("ev_ebitda", "EV / EBITDA", "low", "x", _loss("ebitda"), "The whole company, debt included, compared with profit before interest, tax and wear.", "Around 10 is common. Fast growers sit higher."),
        ("ev_ebit", "EV / EBIT", "low", "x", _loss("ebit"), "The whole company, debt included, compared with its operating profit.", "Stricter than EV / EBITDA, because wear counts as a cost."),
        ("fcf_yield", "Free cash flow yield", "high", "pct", None, "Cash left after all spending, as a share of the price.", "Higher is cheaper. Compare it with a bond's yield."),
    ]),
    ("profitability", "Profit", [
        ("gross_margin", "Gross margin", "high", "pct", None, "What is left of each sale after the cost of making the product.", "High and steady margins point to pricing power."),
        ("op_margin", "Operating margin", "high", "pct", None, "What is left of each sale after all the costs of running the business.", "Over 15% is strong in most industries."),
        ("ebitda_margin", "EBITDA margin", "high", "pct", None, "Profit before interest, tax and wear, as a share of sales.", "Good for comparing companies with different debt."),
        ("net_margin", "Net margin", "high", "pct", None, "What is left of each sale after every cost and tax.", "Over 10% is good in most industries."),
        ("fcf_margin", "Free cash flow margin", "high", "pct", None, "The share of each sale that ends up as spare cash.", "Close to the net margin means profit is real cash."),
        ("roe", "Return on equity", "high", "pct", None, "Profit earned on the owners' money.", "Over 15% is good. Heavy debt can push it up."),
        ("roa", "Return on assets", "high", "pct", None, "Profit earned on everything the company owns.", "Over 5% is good for most businesses."),
        ("roic", "Return on invested capital", "high", "pct", None, "Profit earned on all the money put into the business, debt included.", "Over 10% beats what that money usually costs."),
        ("gp_assets", "Gross profit / assets", "high", "pct", None, "Gross profit earned on everything the company owns.", "One of the best-tested signs of a good business."),
        ("fcf_conv", "Cash conversion", "high", "num", None, "Free cash flow divided by profit: how much of the profit arrives as cash.", "Near or above 1 is healthy."),
    ]),
    ("growth", "Growth", [
        ("rev_growth", "Sales, past year", "high", "pct", None, "Sales in the last 12 months compared with the 12 months before.", "Over 10% is fast for a large company."),
        ("rev_3y", "Sales, 3 years", "high", "pct", None, "How much sales grew each year, on average, over 3 years.", "Smooths out one good or bad year."),
        ("rev_5y", "Sales, 5 years", "high", "pct", None, "How much sales grew each year, on average, over 5 years.", "Shows whether growth lasts."),
        ("rev_fwd", "Sales, expected", "high", "pct", None, "The sales growth analysts expect this fiscal year.", "An estimate, so it can miss."),
        ("gp_growth", "Gross profit, last fiscal year", "high", "pct", None, "Gross profit in the last full fiscal year compared with the one before.", "Faster than sales means margins are widening."),
        ("oi_growth", "Operating profit, past year", "high", "pct", None, "Operating profit compared with a year earlier.", "Faster than sales means costs are under control."),
        ("eps_growth", "Earnings per share, past year", "high", "pct", None, "Profit per share compared with a year earlier.", "Swings widely when last year's profit was small."),
        ("eps_3y", "Earnings per share, 3 years", "high", "pct", None, "How much profit per share grew each year, on average, over 3 years.", "Over 10% a year is strong."),
        ("eps_fwd", "Earnings per share, expected", "high", "pct", None, "The growth in profit per share analysts expect this fiscal year.", "An estimate, so it can miss."),
        ("fcf_growth", "Free cash flow, past year", "high", "pct", None, "Free cash flow compared with a year earlier.", "Lumpy: one big investment can halve it."),
    ]),
    ("health", "Balance sheet", [
        ("current_ratio", "Current ratio", "high", "num", None, "What it can turn into cash within a year, against the bills due within a year.", "Over 1.5 is comfortable, under 1 is tight."),
        ("quick_ratio", "Quick ratio", "high", "num", None, "Like the current ratio, but without counting stock on the shelves.", "Over 1 means it can pay its bills right away."),
        ("de", "Debt / equity", "low", "num", None, "Debt compared with the owners' money in the business.", "Under 1 is moderate, over 2 is heavy."),
        ("debt_ebitda", "Debt / EBITDA", "low", "x", lambda r: (r.get("debt") or 0) > 0 and _loss("ebitda")(r), "How many years of profit before interest, tax and wear it would take to repay all debt.", "Under 2 is light, over 4 is heavy."),
        ("int_cover", "Interest coverage", "high", "x", None, "How many times operating profit covers the interest bill.", "Over 5 is safe, under 1.5 is a warning."),
        ("net_cash_pct", "Net cash / market value", "high", "pct", None, "Cash minus debt, as a share of what the company is worth.", "Above zero means more cash than debt."),
        ("altman_z", "Altman Z-score", "high", "num", None, "A bankruptcy formula built from five balance sheet and profit ratios.", "Over 3 is safe, under 1.8 is distress."),
        ("piotroski", "Piotroski score", "high", "int", None, "Nine yes-or-no checks of profit, debt and efficiency.", "7 to 9 is strong, 0 to 3 is weak."),
    ]),
    ("efficiency", "Running the business", [
        ("asset_turnover", "Asset turnover", "high", "num", None, "Sales made with each $1 the company owns.", "Shops sit above 1, utilities well below."),
        ("inv_turnover", "Inventory turnover", "high", "num", None, "How many times a year it sells through its stock.", "Falling can mean goods are piling up."),
        ("dso", "Days to get paid", "low", "days", None, "How long customers take to pay, on average.", "Rising can mean sales are being pushed."),
        ("ccc", "Cash cycle", "low", "days", None, "Days between paying suppliers and being paid by customers.", "Below zero means customers pay first."),
        ("rnd_pct", "Research / sales", None, "pct", None, "The share of sales spent on developing new products.", "High in software, chips and drugs."),
        ("sga_pct", "Overhead / sales", "low", "pct", None, "The share of sales spent on selling and running the office.", "Falling as sales grow is a good sign."),
        ("sbc_pct", "Stock pay / sales", "low", "pct", None, "The share of sales paid to staff in new shares.", "Over 10% eats into what owners keep."),
        ("capex_rev", "Investment / sales", None, "pct", None, "The share of sales spent on buildings and machines.", "High means it takes a lot of money to grow."),
        ("rev_per_emp", "Sales per employee", "high", "usd", None, "Yearly sales divided by the number of staff.", "Best compared within one industry."),
    ]),
    ("returns", "Paid to shareholders", [
        ("div_yield", "Dividend yield", None, "pct", None, "A year of dividends as a share of the price.", "Over 6% is often a sign the market expects a cut."),
        ("payout", "Payout ratio, last fiscal year", None, "pct", None, "The share of profit paid out as dividends in the last full fiscal year.", "Over 100% can't last."),
        ("div_3y", "Dividend growth, 3 years", "high", "pct", None, "How much the dividend grew each year, on average, over 3 years.", "Faster than inflation keeps its worth."),
        ("buyback_yield", "Buyback yield", "high", "pct", None, "Shares bought back in the past year, minus new ones sold, as a share of the company's value.", "Below zero means it issued more than it bought."),
        ("sh_yield", "Total yield", "high", "pct", None, "Dividends plus buybacks as a share of the company's value.", "What owners get back in a year."),
        ("shares_1y", "Share count, past year", "low", "pct", None, "How much the number of shares changed in a year.", "Falling is good: each share owns more."),
    ]),
    ("size", "Size", [
        ("market_cap", "Market value", None, "usd", None, "What all its shares are worth together.", "Over $10B is a large company."),
        ("ev", "Enterprise value", None, "usd", None, "Market value plus debt, minus cash: the cost of buying the whole company.", "Well above market value means heavy debt."),
        ("revenue", "Sales", None, "usd", None, "Everything customers paid in the last 12 months.", ""),
        ("gp", "Gross profit", None, "usd", None, "Sales minus the cost of making the product, last 12 months.", ""),
        ("ebitda", "EBITDA", None, "usd", None, "Profit before interest, tax and wear, last 12 months.", ""),
        ("net_income", "Net income", None, "usd", None, "Profit after every cost and tax, last 12 months.", ""),
        ("fcf", "Free cash flow", None, "usd", None, "Cash left after running and investing in the business, last 12 months.", ""),
        ("cash", "Cash", None, "usd", None, "Cash and equivalents at the last report.", ""),
        ("debt", "Debt", None, "usd", None, "Everything it has borrowed, at the last report.", ""),
        ("employees", "Employees", None, "count", None, "Full-time staff.", ""),
    ]),
    ("risk", "Risk", [
        ("vol_1y", "Price swings", "low", "pct", None, "How far the price typically moves in a year, up or down.", "The S&P 500 usually moves 15 to 20%."),
        ("beta_1y", "Moves with the market", "low", "num", None, "Beta: how much the stock moves when the S&P 500 moves 1%.", "1 moves with the market, over 1.5 is jumpy."),
        ("mdd_1y", "Biggest fall, past year", "high", "pct", None, "The largest drop from a high to a later low in the past 12 months.", ""),
        ("mdd_5y", "Biggest fall, 5 years", "high", "pct", None, "The largest drop from a high to a later low in the past 5 years.", ""),
        ("short_float", "Sold short", "low", "pct", None, "Shares borrowed and sold by investors betting on a fall, as a share of those that trade.", "Over 10% means many expect a fall."),
        ("profit_years", "Profitable years", "high", "int", None, "Years with a profit among the last five.", ""),
    ]),
]

# Deposits and loans run through a bank's cash flow, so what these say about other companies isn't true of one
BANK = ("bank", "savings institution")
NOT_BANK = {"p_fcf", "p_ocf", "fcf_yield", "fcf_margin", "fcf_conv", "fcf_growth", "fcf", "ev", "ev_sales", "ev_ebitda",
            "ev_ebit", "ebitda", "debt_ebitda", "net_cash_pct", "int_cover", "altman_z", "current_ratio", "quick_ratio"}


def _num(v):
    if v is None or isinstance(v, bool):
        return None
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _r(v):
    """4 significant figures are plenty, and keep the answer small."""
    return None if v is None else 0 if v == 0 else float(f"{v:.4g}")


def _at(vals, q):
    """The value a share q of the way through a sorted list."""
    x = q * (len(vals) - 1)
    i = int(x)
    return vals[i] + (vals[min(i + 1, len(vals) - 1)] - vals[i]) * (x - i)


def _spread(vals):
    """How the industry is spread out: [low, high, companies per step].

    The far 5% on each side are left off, and a long tail is cut short so the middle stays readable.
    """
    lo, mid, hi = _at(vals, .05), _at(vals, .5), _at(vals, .95)
    if lo < mid < hi:
        lo, hi = max(lo, mid - 3 * (hi - mid)), min(hi, mid + 3 * (mid - lo))
    if hi <= lo:
        return None
    n = [0] * BINS
    for v in vals:
        if lo <= v <= hi:
            n[min(BINS - 1, int((v - lo) / (hi - lo) * BINS))] += 1
    return [_r(lo), _r(hi), n]


def _peers(cols, i, nice):
    """Row numbers of the companies to compare with, and what to call them."""
    cap, primary = cols["market_cap"], cols.get("primary")
    for col, kind in (("industry", "industry"), ("sector", "sector")):
        v = cols[col][i]
        if not v:
            continue
        rows = [j for j, w in enumerate(cols[col]) if w == v and (cap[j] or 0) >= MIN_CAP and (not primary or primary[j])]
        if len([j for j in rows if j != i]) >= MIN_PEERS:
            return rows, (nice(v) if nice and kind == "industry" else v), kind
    return None, None, None


# Scores the page draws as a hill of every company, with this one marked: (column, lowest, highest)
HILLS = {"moat": ("moat", 0, 10), "risk": ("risk_score", 0, 100)}


def hills(table):
    """How many companies sit at each step of each score, over all companies worth $300M or more."""
    cols, out = table["cols"], {}
    cap, primary = cols["market_cap"], cols.get("primary")
    for name, (col, lo, hi) in HILLS.items():
        n = [0] * 20
        for j, v in enumerate(cols.get(col) or []):
            v = _num(v)
            if v is not None and (cap[j] or 0) >= MIN_CAP and (not primary or primary[j]):
                n[min(19, max(0, int((v - lo) / (hi - lo) * 20)))] += 1
        if sum(n) >= 100:
            out[name] = [lo, hi, n]
    return out


def _tidy(cols):
    """Columns put right. Operating cash flow of the last 12 months, and the price against it. The screener's own p_ocf uses the last
    full fiscal year, which next to price / free cash flow (12 months) can come out the wrong way round. And price / book only where our own
    filings back it: for other foreign companies it mixes currencies and share bundles (TSM 67x, ASML 1,159x). And
    what is worked out from debt only where the debt is known: the screener counts a missing one as none, which makes
    Oracle, Ford and Realty Income look free of debt."""
    fcf, rev, capex, cap = (cols.get(k) for k in ("fcf", "revenue", "capex_rev", "market_cap"))
    if not (fcf and rev and capex and cap):
        return cols
    pb = [b if r else None for b, r in zip(cols.get("pb") or [None] * len(rev), rev)]
    ocf = [None if None in (f, r, c) else f + c * r for f, r, c in zip(fcf, rev, capex)]
    debt = cols.get("debt") or [None] * len(rev)
    known = {k: [v if d is not None else None for v, d in zip(cols[k], debt)]
             for k in ("ev", "ev_sales", "ev_ebitda", "ev_ebit", "net_cash_pct") if k in cols}
    return {**cols, **known, "pb": pb, "ocf": ocf, "p_ocf": [m / o if o and o > 0 and m else None for m, o in zip(cap, ocf)]}


def for_stock(table, sym, at=None, nice=None, hill=None):
    cols = table["cols"]
    i = at.get(sym) if at is not None else next((k for k, s in enumerate(cols["symbol"]) if s == sym), None)
    if i is None:
        return None
    peers, name, kind = _peers(cols, i, nice)
    marks = {k: [_num(cols[c][i])] + v for k, v in (hill or {}).items() for c in [HILLS[k][0]] if _num(cols[c][i]) is not None}
    if not peers:
        return {"symbol": sym, "groups": [], "hills": marks} if marks else None
    others = [j for j in peers if j != i]
    cols = _tidy(cols)
    need = ("net_income", "ebitda", "ebit", "fcf", "ocf", "debt")
    row = lambda j: {c: _num(cols[c][j]) for c in need if c in cols}
    mine, rows = row(i), {j: row(j) for j in others}
    wider = []                        # the sector, only looked up when a metric needs it

    def known(col, bad, among):
        # the values worth comparing with, and how many have none because of a loss: those rank under everyone
        vals, below = [], 0
        for j in among:
            w = _num(cols[col][j])
            if w is not None:
                vals.append(w)
            elif bad:
                if j not in rows:
                    rows[j] = row(j)
                below += bool(bad(rows[j]))
        return sorted(vals), below
    bank = any(w in str(cols["industry"][i] or "").lower() for w in BANK)
    out = []
    for gkey, gname, ms in GROUPS:
        items = []
        for col, label, better, fmt, bad, what, rule in ms:
            if col not in cols or (bank and col in NOT_BANK):
                continue
            c = cols[col]
            v = _num(c[i])
            loss = v is None and bool(bad and bad(mine))
            if v is None and not loss:
                continue
            vals, below = known(col, bad, others)
            m = {"key": col, "name": label, "better": better, "fmt": fmt, "what": what, "rule": rule, "value": _r(v), "loss": loss}
            if len(vals) < MIN_KNOWN and kind == "industry" and cols["sector"][i]:
                if not wider:
                    prim = cols.get("primary")
                    wider = [j for j, w in enumerate(cols["sector"]) if w == cols["sector"][i] and j != i
                             and (cols["market_cap"][j] or 0) >= MIN_CAP and (not prim or prim[j])]
                more, under = known(col, bad, wider)
                if len(more) >= MIN_PEERS:
                    vals, below, m["of"] = more, under, cols["sector"][i]
            if len(vals) >= MIN_KNOWN:
                m["median"] = _r(_at(vals, .5))
                m["low"], m["high"] = _r(_at(vals, .25)), _r(_at(vals, .75))   # the middle half of the industry
                m["n"] = len(vals) + below
                if loss:
                    m["rank"] = round(below / 2 / (len(vals) + below) * 100)
                else:
                    lo, hi = bisect.bisect_left(vals, v), bisect.bisect_right(vals, v)
                    beaten = (lo + hi) / 2 if better != "low" else len(vals) - (lo + hi) / 2
                    m["rank"] = round((beaten + below) / (len(vals) + below) * 100)
                m["spread"] = _spread(vals)
            items.append(m)
        if items:
            out.append({"key": gkey, "name": gname, "rows": items})
    return {"symbol": sym, "group": name, "kind": kind, "peers": len(others), "as_of": table.get("as_of"),
            "groups": out, "hills": marks}
