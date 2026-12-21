"""
Section scores for the stock page: every data point compared with the stock's sector peers, then
summed up per section (Valuation, Growth, Profitability, Financial Health, Momentum, Earnings
Momentum, Capital Allocation, Stability).

Each data point gets a score from 0 to 100: the share of the sector's investable stocks
($300M+ market cap) it does better than, so 50 is the typical peer and higher is always better
(a low P/E, low debt or low volatility scores high). Multiples are compared as yields (P/E as
earnings ÷ price), so a loss ("NM": not meaningful) ranks below every profitable peer instead of
looking cheap. A section's score is the average of its data points, with thin coverage pulled
toward 50, ranked again within the sector.

The Keyn Rating does not average these (research/score/v3_lab.py): it weighs the sections by how
well each predicted returns in walk-forward tests, using the data points with enough history.

  from factor_sections import Sections
  s = Sections(table)          # table: screener_data.build() output
  s.for_stock("AAPL")
"""
import bisect
import math

MIN_CAP = 300e6      # reference peers: investable stocks only, so nano caps don't set the median
MIN_PEERS = 8
NM = -1e18           # score key of a not-meaningful multiple: below every real value

# (column, label, better: "low"/"high", format, NM test on the row or None, tooltip)
# formats: x multiple, pct percent (0.12 → 12%), pp percent compared in points, num plain, ratio 2-dp
_pos = lambda col: (lambda r: (r.get(col) is not None and r[col] <= 0))
SECTIONS = [
    ("valuation", "Valuation", [
        ("pe_ttm", "P/E (TTM)", "low", "x", _pos("net_income"), "Price ÷ the last 12 months' earnings per share."),
        ("pe_fwd", "P/E (forward)", "low", "x", None, "Price ÷ analysts' estimate of this year's earnings per share."),
        ("peg", "PEG", "low", "ratio", None, "P/E ÷ earnings growth rate (in %). Under 1 means cheap for the growth."),
        ("ps", "Price / Sales", "low", "x", None, "Market value ÷ the last 12 months' revenue."),
        ("ps_fwd", "Price / Sales (forward)", "low", "x", None, "Market value ÷ analysts' revenue estimate for this year."),
        ("ev_sales", "EV / Sales", "low", "x", None, "Enterprise value (market value + debt − cash) ÷ revenue."),
        ("ev_ebitda", "EV / EBITDA", "low", "x", _pos("ebitda"), "Enterprise value ÷ earnings before interest, taxes, depreciation and amortization."),
        ("ev_ebit", "EV / EBIT", "low", "x", _pos("ebit"), "Enterprise value ÷ operating profit."),
        ("pb", "Price / Book", "low", "x", None, "Market value ÷ shareholders' equity."),
        ("p_fcf", "Price / Free Cash Flow", "low", "x", _pos("fcf"), "Market value ÷ free cash flow (operating cash flow − capital spending)."),
        ("p_ocf", "Price / Cash Flow", "low", "x", _pos("ocf"), "Market value ÷ operating cash flow."),
        ("fcf_yield", "Free Cash Flow Yield", "high", "pct", None, "Free cash flow ÷ market value: the cash return on the price."),
    ]),
    ("growth", "Growth", [
        ("rev_growth", "Revenue Growth (YoY)", "high", "pp", None, "Revenue in the last 12 months vs. the 12 months before."),
        ("rev_fwd", "Revenue Growth (forward)", "high", "pp", None, "Analysts' revenue estimate for this fiscal year vs. last year."),
        ("rev_3y", "Revenue Growth (3Y a year)", "high", "pp", None, "Compound yearly revenue growth over 3 years."),
        ("gp_growth", "Gross Profit Growth (YoY)", "high", "pp", None, "Gross profit vs. a year earlier."),
        ("oi_growth", "Operating Income Growth (YoY)", "high", "pp", None, "Operating income vs. a year earlier."),
        ("eps_growth", "EPS Growth (YoY)", "high", "pp", None, "Earnings per share, last 12 months vs. the 12 months before."),
        ("eps_fwd", "EPS Growth (forward)", "high", "pp", None, "Analysts' EPS estimate for this fiscal year vs. last year."),
        ("eps_3y", "EPS Growth (3Y a year)", "high", "pp", None, "Compound yearly EPS growth over 3 years."),
        ("ocf_growth", "Operating Cash Flow Growth (YoY)", "high", "pp", None, "Operating cash flow vs. a year earlier."),
    ]),
    ("profitability", "Profitability", [
        ("gross_margin", "Gross Margin", "high", "pp", None, "Gross profit ÷ revenue."),
        ("op_margin", "Operating Margin", "high", "pp", None, "Operating income ÷ revenue."),
        ("ebitda_margin", "EBITDA Margin", "high", "pp", None, "EBITDA ÷ revenue."),
        ("net_margin", "Net Margin", "high", "pp", None, "Net income ÷ revenue."),
        ("fcf_margin", "Free Cash Flow Margin", "high", "pp", None, "Free cash flow ÷ revenue."),
        ("roe", "Return on Equity", "high", "pp", None, "Net income ÷ shareholders' equity."),
        ("roa", "Return on Assets", "high", "pp", None, "Net income ÷ total assets."),
        ("roic", "Return on Invested Capital", "high", "pp", None, "Operating profit after tax ÷ debt and equity invested in the business."),
        ("gp_assets", "Gross Profit / Assets", "high", "pp", None, "Gross profit ÷ total assets: one of the best-tested measures of business quality."),
        ("fcf_conv", "Cash Conversion", "high", "ratio", None, "Free cash flow ÷ net income. Near or above 1 means earnings arrive as cash."),
    ]),
    ("health", "Financial Health", [
        ("net_cash_pct", "Net Cash / Market Value", "high", "pct", None, "Cash minus debt, as a share of market value. Negative: more debt than cash."),
        ("debt_ebitda", "Debt / EBITDA", "low", "x", lambda r: (r.get("debt") or 0) > 0 and (r.get("ebitda") or 0) <= 0,
         "Years of EBITDA it would take to repay all debt."),
        ("de", "Debt / Equity", "low", "ratio", None, "Total debt ÷ shareholders' equity."),
        ("int_cover", "Interest Coverage", "high", "x", None, "Operating profit ÷ interest expense."),
        ("current_ratio", "Current Ratio", "high", "ratio", None, "Current assets ÷ current liabilities: short-term bills covered."),
        ("quick_ratio", "Quick Ratio", "high", "ratio", None, "Cash, investments and receivables ÷ current liabilities."),
        ("altman_z", "Altman Z-Score", "high", "ratio", None, "Bankruptcy-risk formula: above 3 is safe, under 1.8 is distress."),
        ("piotroski", "Piotroski F-Score", "high", "int", None, "Nine pass/fail checks of profitability, debt and efficiency (9 = best)."),
        ("health_score", "Keyn Health Score", "high", "int", None, "Keyn's 0–100 financial health verdict: debt, cash, profits and cash burn."),
    ]),
    ("momentum", "Momentum", [
        ("perf_1m", "1M Price Performance", "high", "pp", None, "Price change over the last month."),
        ("perf_3m", "3M Price Performance", "high", "pp", None, "Price change over the last 3 months."),
        ("perf_6m", "6M Price Performance", "high", "pp", None, "Price change over the last 6 months."),
        ("perf_1y", "1Y Price Performance", "high", "pp", None, "Price change over the last 12 months."),
        ("mom_12m", "12-Month Momentum (ex. last month)", "high", "pp", None, "Return over the past 12 months, skipping the latest month: the classic momentum measure."),
        ("off_high", "From 52-Week High", "high", "pp", None, "How far the price is below its 52-week high."),
        ("vs_ma50", "Price vs. 50-Day Average", "high", "pp", None, "Price compared with its 50-day average."),
        ("vs_ma200", "Price vs. 200-Day Average", "high", "pp", None, "Price compared with its 200-day average."),
    ]),
    ("revisions", "Earnings Momentum", [
        ("eps_rev", "EPS Estimate Change (90d)", "high", "pp", None, "Change in analysts' next-year EPS estimate over the last 90 days."),
        ("net_rev", "Net EPS Revisions (30d)", "high", "pct", None, "Analysts raising this year's EPS estimate minus those cutting it, as a share of analysts."),
        ("eps_surprise", "Last EPS Surprise", "high", "pp", None, "Last quarter's reported EPS vs. the estimate."),
        ("beat_streak", "Earnings Beats in a Row", "high", "int", None, "Quarters in a row that EPS beat the estimate."),
        ("net_upgrades", "Analyst Upgrades − Downgrades (90d)", "high", "int", None, "Rating upgrades minus downgrades in the last 90 days."),
        ("target_chg", "Price Target Change (90d)", "high", "pp", None, "Change in the average analyst price target over 90 days."),
    ]),
    ("capital", "Capital Allocation", [
        ("shares_1y", "Share Count Change (1Y)", "low", "pp", None, "Shares outstanding vs. a year ago. Falling: buybacks; rising: dilution."),
        ("buyback_yield", "Buyback Yield", "high", "pct", None, "Net share buybacks in the last year ÷ market value."),
        ("sh_yield", "Shareholder Yield", "high", "pct", None, "Dividends plus net buybacks ÷ market value."),
        ("div_3y", "Dividend Growth (3Y a year)", "high", "pp", None, "Compound yearly dividend growth over 3 years."),
        ("roic_chg_3y", "ROIC Change (3Y)", "high", "pp", None, "Return on invested capital now vs. 3 years ago: are new investments paying off?"),
        ("ins_cap", "Insider Net Buying (90d)", "high", "pct", None, "Open-market insider purchases minus sales over 90 days, as a share of market value."),
        ("mgmt_score", "Keyn Capital Allocation Score", "high", "int", None, "Keyn's 0–100 verdict on how management uses the company's cash."),
    ]),
    ("stability", "Stability", [
        ("vol_1y", "Volatility (1Y)", "low", "pct", None, "How much the price swings in a year (annualized standard deviation of daily returns)."),
        ("beta_1y", "Beta (1Y)", "low", "ratio", None, "How much the stock moves when the S&P 500 moves 1%."),
        ("mdd_1y", "Max Drawdown (1Y)", "high", "pp", None, "Largest peak-to-trough fall in the last year."),
        ("short_float", "Short Interest (% of float)", "low", "pct", None, "Shares sold short ÷ shares that trade freely."),
        ("profit_years", "Profitable Years (of last 5)", "high", "int", None, "Years with positive net income among the last five."),
        ("risk_score", "Keyn Risk Score", "low", "int", None, "Keyn's 0–100 risk verdict (higher is riskier): swings, health, losses, steadiness."),
    ]),
]


def _key(v, better, nm):
    """Score key: higher is always better."""
    if nm:
        return NM
    if v is None:
        return None
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v):
        return None
    if better == "high":
        return v
    return -v


def _pct(ref, k):
    lo, hi = bisect.bisect_left(ref, k), bisect.bisect_right(ref, k)
    return (lo + hi) / 2 / len(ref)


class Sections:
    def __init__(self, table):
        cols, n = table["cols"], table["n"]
        self.cols = cols
        self.idx = {s: i for i, s in enumerate(cols["symbol"])}
        sector, cap = cols["sector"], cols["market_cap"]
        self.sector = sector
        rows = [None] * n
        need = {c for _, _, ms in SECTIONS for c, *_ in ms}
        need |= {"net_income", "ebitda", "ebit", "fcf", "ocf", "debt"}
        have = [c for c in need if c in cols]
        self.missing = sorted(need - set(cols))
        for i in range(n):
            rows[i] = {c: cols[c][i] for c in have}
        self.rows = rows
        ref = [i for i in range(n) if sector[i] and (cap[i] or 0) >= MIN_CAP]
        by_sec = {}
        for i in ref:
            by_sec.setdefault(sector[i], []).append(i)
        self.peers = {s: len(v) for s, v in by_sec.items()}
        # per sector and data point: sorted keys of the peers, and the median shown
        self.ref, self.median = {}, {}
        for s, members in by_sec.items():
            for _, _, ms in SECTIONS:
                for col, _, better, fmt, nmf, _ in ms:
                    if col not in cols:
                        continue
                    keys, vals = [], []
                    for i in members:
                        r = rows[i]
                        nm = bool(nmf and r.get(col) is None and nmf(r))
                        k = _key(r.get(col), better, nm)
                        if k is None:
                            continue
                        keys.append(k)
                        if not nm:
                            vals.append(float(r[col]))
                    if len(keys) >= MIN_PEERS:
                        keys.sort()
                        vals.sort()
                        self.ref[(s, col)] = keys
                        self.median[(s, col)] = _median(vals)
        # section scores of every peer, so a stock's section can be ranked against them
        self.sec_ref = {}
        for s, members in by_sec.items():
            for skey, _, ms in SECTIONS:
                raw = [r for r in (self._raw(i, s, ms) for i in members) if r is not None]
                if len(raw) >= MIN_PEERS:
                    self.sec_ref[(s, skey)] = sorted(raw)

    def _points(self, i, s, ms):
        r, out = self.rows[i], []
        for col, label, better, fmt, nmf, tip in ms:
            ref = self.ref.get((s, col))
            if ref is None:
                continue
            nm = bool(nmf and r.get(col) is None and nmf(r))
            k = _key(r.get(col), better, nm)
            out.append((col, label, better, fmt, tip, r.get(col), nm, None if k is None else _pct(ref, k)))
        return out

    def _raw(self, i, s, ms):
        ps = [p[-1] for p in self._points(i, s, ms) if p[-1] is not None]
        if not ps:
            return None
        n = len([1 for col, *_ in ms if (s, col) in self.ref])
        cov = min(1.0, len(ps) / max(1, min(4, n)))
        return 0.5 + (sum(ps) / len(ps) - 0.5) * math.sqrt(cov)

    def for_stock(self, sym):
        i = self.idx.get(sym)
        if i is None:
            return None
        s = self.sector[i]
        if not s or s not in self.peers or self.peers[s] < MIN_PEERS:
            return None
        out = []
        for skey, name, ms in SECTIONS:
            rows = []
            for col, label, better, fmt, tip, v, nm, p in self._points(i, s, ms):
                med = self.median.get((s, col))
                rows.append({"key": col, "name": label, "better": better, "fmt": fmt, "tip": tip,
                             "value": None if nm or v is None else _round(v), "nm": nm,
                             "median": _round(med), "diff": _diff(v, med, fmt) if not nm else None,
                             "score": None if p is None else round(p * 100)})
            raw = self._raw(i, s, ms)
            ref = self.sec_ref.get((s, skey))
            score = round(_pct(ref, raw) * 100) if raw is not None and ref else None
            have = sum(r["score"] is not None for r in rows)
            out.append({"key": skey, "name": name, "score": score, "have": have, "of": len(rows), "rows": rows})
        return {"sector": s, "peers": self.peers[s], "sections": out}


def _median(v):
    if not v:
        return None
    m = len(v) // 2
    return v[m] if len(v) % 2 else (v[m - 1] + v[m]) / 2


def _round(v):
    if v is None:
        return None
    v = float(v)
    if not math.isfinite(v):
        return None
    return round(v, 4 if abs(v) < 100 else 1)


def _diff(v, med, fmt):
    """Difference to the sector median: in points for percents, relative for multiples."""
    if v is None or med is None:
        return None
    v, med = float(v), float(med)
    if fmt in ("pp", "pct", "int"):
        return round(v - med, 4)
    if med == 0 or (med < 0) != (v < 0):
        return None
    return round(v / med - 1, 4)
