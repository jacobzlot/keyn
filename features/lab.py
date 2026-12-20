"""
Laboratory: raw data tables.

Pick a dataset, pick companies (or a group: sector, industry, size), get the raw numbers back
as rows. Every dataset, column, operator and sort is whitelisted here: requests name them by
key and values only ever reach SQL as parameters.

  GET /api/lab/datasets       catalog (datasets, columns) and the choices for groups
  GET /api/lab/table          rows of one dataset            (plan feature "lab")
  GET /api/lab/export.csv     the same rows as a CSV file    (plan feature "lab_export")

Table / export parameters:
  dataset    key from the catalog
  symbols    AAPL,MSFT,...  (up to MAX_SYMBOLS)
             or a group instead: sector=, industry=, size=mega,large,... (largest companies first)
  period     A | Q                    datasets with fiscal periods (default A)
  from, to   YYYY-MM-DD               datasets with a date
  columns    col,col,...              default: the dataset's default columns
  filters    JSON [[col, op, value], ...] or [{"col", "op", "value"}, ...]
             ops: gt gte lt lte eq ne (numbers, dates), eq ne contains starts (text), empty notempty
  sort       col or -col (descending), comma-separated, up to 3
  limit      rows, up to MAX_ROWS
  layout     statement  (export only: one company, periods as columns, like a 10-K table)

Percent columns are fractions everywhere (0.25 = 25%), whatever unit the source table uses.
"""
import csv
import datetime
import decimal
import io
import json
import math
import re
import threading
import time

from flask import Response, Blueprint, request

from features.common import ApiError, ok, rate_limit, require_db, rows
from features.plans import require_feature

bp = Blueprint("lab", __name__)

MAX_SYMBOLS = 50          # companies picked by name
GROUP_COMPANIES = 50      # companies taken from a group (largest first) for datasets with many rows each
GROUP_SNAPSHOT = 500      # ... and for one-row-per-company datasets
MAX_ROWS = 5000
MAX_FILTERS = 12
MAX_SORT = 3
SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-^=]{0,19}$")
SIZES = {  # key: (label, min market cap, max market cap): same bands as the stock page and screener
    "mega": ("Mega", 200e9, None), "large": ("Large", 10e9, 200e9), "mid": ("Mid", 2e9, 10e9),
    "small": ("Small", 300e6, 2e9), "micro": ("Micro", 50e6, 300e6), "nano": ("Nano", 0, 50e6),
}


# ── Catalog ─────────────────────────────────────────────────────────────────
# unit: text | date | bool | usd (dollar amounts) | usd_ps (per share) | pct (fraction)
#       x (multiple) | ratio | shares | count | rating (1 Strong Buy ... 5 Strong Sell)
def col(key, label, sql, unit="usd", group=None, default=False, desc=None, order=None):
    kind = {"text": "text", "date": "date", "bool": "bool"}.get(unit, "number")
    return {"key": key, "label": label, "sql": sql, "unit": unit, "type": kind, "group": group,
            "default": default, "desc": desc, "order": order}


def div(a, b):
    """SQL for a / b that is NULL instead of an error when b is 0 or NULL."""
    return f"(({a})::float8 / NULLIF(({b})::float8, 0))"


def pos_div(a, b):
    """a / b only when b is positive (price multiples on losses mean nothing)."""
    return f"(CASE WHEN ({b}) > 0 THEN ({a})::float8 / ({b})::float8 END)"


def growth(now, before):
    return f"(CASE WHEN ({before}) <> 0 THEN (({now}) - ({before}))::float8 / abs(({before})::float8) END)"


SYMBOL = col("symbol", "Symbol", "t.symbol", "text", "Company")


def company(name_default=False):
    return [col("name", "Company", "t.name", "text", "Company", name_default),
            col("sector", "Sector", "t.sector", "text", "Company"),
            col("industry", "Industry", "t.industry", "text", "Company", desc="From the company's SEC filing code"),
            col("exchange", "Exchange", "t.exchange", "text", "Company")]


FY_LABEL = "'FY ' || COALESCE(x.fiscal_year::text, to_char(x.period_end, 'YYYY'))"

# One year earlier, same kind of period: the row growth columns compare against
FIN_PRIOR = """LEFT JOIN LATERAL (
        SELECT p.revenue, p.net_income, p.eps_diluted, p.free_cash_flow, p.operating_income FROM financials p
        WHERE p.cik = x.cik AND p.period_type = x.period_type
          AND p.period_end BETWEEN x.period_end - 380 AND x.period_end - 350
        ORDER BY p.period_end DESC LIMIT 1) py ON true"""
HIST_PRIOR = """LEFT JOIN LATERAL (
        SELECT p.revenue, p.net_income, p.op_cash_flow, p.capex FROM annual_history p
        WHERE p.cik = x.cik AND p.period_end BETWEEN x.period_end - 380 AND x.period_end - 350
        ORDER BY p.period_end DESC LIMIT 1) py ON true"""

INSIDER_TYPES = ("CASE x.code WHEN 'P' THEN 'Buy' WHEN 'S' THEN 'Sale' WHEN 'A' THEN 'Award' "
                 "WHEN 'M' THEN 'Option exercise' WHEN 'X' THEN 'Option exercise' WHEN 'F' THEN 'Tax withholding' "
                 "WHEN 'G' THEN 'Gift' WHEN 'D' THEN 'Return to issuer' WHEN 'C' THEN 'Conversion' "
                 "WHEN 'W' THEN 'Inheritance' WHEN 'I' THEN 'Discretionary' WHEN 'J' THEN 'Other' ELSE x.code END")
RATING_LABEL = ("CASE x.rating_key WHEN 'strong_buy' THEN 'Strong Buy' WHEN 'buy' THEN 'Buy' WHEN 'hold' THEN 'Hold' "
                "WHEN 'underperform' THEN 'Underperform' WHEN 'sell' THEN 'Sell' WHEN 'strong_sell' THEN 'Strong Sell' "
                "ELSE x.rating_key END")
EST_PERIODS = "ARRAY['0q', '+1q', '0y', '+1y']"
EST_LABEL = ("CASE x.period WHEN '0q' THEN 'This quarter' WHEN '+1q' THEN 'Next quarter' "
             "WHEN '0y' THEN 'This year' WHEN '+1y' THEN 'Next year' ELSE x.period END")
ACTION_LABEL = ("CASE x.action WHEN 'up' THEN 'Upgrade' WHEN 'down' THEN 'Downgrade' WHEN 'main' THEN 'Maintain' "
                "WHEN 'init' THEN 'Initiate' WHEN 'reit' THEN 'Reiterate' ELSE x.action END")

# Keys of each dataset (the columns every row is identified by) come first and are always returned.
DATASETS = [
    {
        "id": "snapshot", "label": "Key stats", "group": "Company",
        "desc": "One row per company: price, valuation, the last 12 months of results, margins and balance sheet.",
        "source": "Prices from the latest market snapshot; company figures from SEC filings.",
        "from": "tickers t LEFT JOIN quotes q ON q.symbol = t.symbol LEFT JOIN fundamentals f ON f.cik = t.cik",
        "keys": ["symbol"], "sort": [("market_cap", True)], "per_company": 1,
        "columns": [SYMBOL, *company(True),
            col("price", "Price", "q.price", "usd_ps", "Market", True),
            col("change_pct", "Change", "q.change_pct / 100.0", "pct", "Market", True, "Price change on the last trading day"),
            col("market_cap", "Market cap", "q.market_cap::float8", "usd", "Market", True),
            col("ev", "Enterprise value", "q.market_cap + COALESCE(f.total_debt, 0) - COALESCE(f.cash, 0)", "usd", "Market",
                desc="Market cap plus debt, minus cash"),
            col("volume", "Volume", "q.volume::float8", "shares", "Market"),
            col("avg_volume", "Avg volume (3M)", "q.avg_volume_3m::float8", "shares", "Market"),
            col("high_52w", "52W high", "q.high_52w", "usd_ps", "Market"),
            col("low_52w", "52W low", "q.low_52w", "usd_ps", "Market"),
            col("off_high", "From 52W high", f"{div('q.price', 'q.high_52w')} - 1", "pct", "Market"),
            col("ma50", "50D average", "q.ma50", "usd_ps", "Market"),
            col("ma200", "200D average", "q.ma200", "usd_ps", "Market"),
            col("earnings_at", "Next earnings", "(q.earnings_at AT TIME ZONE 'America/New_York')::date", "date", "Market"),
            col("pe_ttm", "P/E", "q.pe_ttm", "x", "Valuation", True, "Price over the last 12 months of earnings per share"),
            col("pe_fwd", "Forward P/E", "q.pe_fwd", "x", "Valuation"),
            col("ps", "Price / sales", pos_div("q.market_cap", "f.revenue_ttm"), "x", "Valuation"),
            col("pb", "Price / book", "q.price_to_book", "x", "Valuation"),
            col("ev_sales", "EV / sales", pos_div("q.market_cap + COALESCE(f.total_debt, 0) - COALESCE(f.cash, 0)", "f.revenue_ttm"), "x", "Valuation"),
            col("ev_ebitda", "EV / EBITDA", pos_div("q.market_cap + COALESCE(f.total_debt, 0) - COALESCE(f.cash, 0)", "f.ebitda_ttm"), "x", "Valuation"),
            col("p_fcf", "Price / FCF", pos_div("q.market_cap", "f.fcf_ttm"), "x", "Valuation"),
            col("fcf_yield", "FCF yield", div("f.fcf_ttm", "q.market_cap"), "pct", "Valuation"),
            col("dividend_yield", "Dividend yield", "q.dividend_yield / 100.0", "pct", "Valuation"),
            col("revenue_ttm", "Revenue", "f.revenue_ttm", "usd", "Last 12 months", True),
            col("gross_profit_ttm", "Gross profit", "f.gross_profit_ttm", "usd", "Last 12 months"),
            col("operating_income_ttm", "Operating income", "f.operating_income_ttm", "usd", "Last 12 months"),
            col("ebitda_ttm", "EBITDA", "f.ebitda_ttm", "usd", "Last 12 months"),
            col("net_income_ttm", "Net income", "f.net_income_ttm", "usd", "Last 12 months", True),
            col("fcf_ttm", "Free cash flow", "f.fcf_ttm", "usd", "Last 12 months"),
            col("eps_ttm", "EPS (diluted)", "f.eps_ttm", "usd_ps", "Last 12 months"),
            col("gross_margin", "Gross margin", "f.gross_margin", "pct", "Margins and returns"),
            col("operating_margin", "Operating margin", "f.operating_margin", "pct", "Margins and returns"),
            col("net_margin", "Net margin", "f.net_margin", "pct", "Margins and returns", True),
            col("fcf_margin", "FCF margin", div("f.fcf_ttm", "f.revenue_ttm"), "pct", "Margins and returns"),
            col("roe", "Return on equity", "f.roe", "pct", "Margins and returns"),
            col("roa", "Return on assets", "f.roa", "pct", "Margins and returns"),
            col("revenue_growth", "Revenue growth", "f.revenue_growth", "pct", "Growth", True,
                "Last 12 months against the 12 before"),
            col("eps_growth", "EPS growth", "f.eps_growth", "pct", "Growth", desc="Last 12 months against the 12 before"),
            col("cash", "Cash", "f.cash", "usd", "Balance sheet"),
            col("total_debt", "Total debt", "f.total_debt", "usd", "Balance sheet"),
            col("net_debt", "Net debt", "f.total_debt - f.cash", "usd", "Balance sheet", desc="Debt minus cash"),
            col("equity", "Equity", "f.equity", "usd", "Balance sheet"),
            col("debt_to_equity", "Debt / equity", "f.debt_to_equity", "ratio", "Balance sheet"),
            col("current_ratio", "Current ratio", "f.current_ratio", "ratio", "Balance sheet"),
            col("shares_out", "Shares outstanding", "COALESCE(q.shares_out::float8, f.shares_out)", "shares", "Balance sheet"),
            col("fin_through", "Financials through", "f.period_end", "date", "Balance sheet",
                desc="End of the latest period in the company figures"),
        ],
    },
    {
        "id": "financials", "label": "Financial statements", "group": "Company",
        "desc": "Income statement, cash flow and balance sheet for each fiscal year or quarter.",
        "source": "SEC filings (XBRL). The last 6 fiscal years and 12 quarters.",
        "from": f"financials x JOIN tickers t ON t.cik = x.cik {FIN_PRIOR}",
        "periods": "x.period_type", "date": "period_end", "statement": True,
        "keys": ["symbol", "period", "period_end"], "sort": [("symbol", False), ("period_end", True)],
        "per_company": 18,
        "columns": [SYMBOL, *company(),
            col("period", "Period", f"CASE WHEN x.period_type = 'A' THEN {FY_LABEL} "
                "ELSE COALESCE(x.fiscal_period, 'Q') || ' ' || COALESCE(x.fiscal_year::text, '') END", "text", "Period",
                order="x.period_end"),
            col("period_end", "Period end", "x.period_end", "date", "Period"),
            col("period_start", "Period start", "x.period_start", "date", "Period"),
            col("revenue", "Revenue", "x.revenue", "usd", "Income statement", True),
            col("cost_of_revenue", "Cost of revenue", "x.cost_of_revenue", "usd", "Income statement"),
            col("gross_profit", "Gross profit", "x.gross_profit", "usd", "Income statement", True),
            col("operating_income", "Operating income", "x.operating_income", "usd", "Income statement", True),
            col("ebitda", "EBITDA", "x.ebitda", "usd", "Income statement", desc="Operating income plus depreciation and amortization"),
            col("d_and_a", "Depreciation and amortization", "x.d_and_a", "usd", "Income statement"),
            col("interest_expense", "Interest expense", "x.interest_expense", "usd", "Income statement"),
            col("income_tax", "Income tax", "x.income_tax", "usd", "Income statement"),
            col("net_income", "Net income", "x.net_income", "usd", "Income statement", True),
            col("eps_basic", "EPS (basic)", "x.eps_basic", "usd_ps", "Income statement"),
            col("eps_diluted", "EPS (diluted)", "x.eps_diluted", "usd_ps", "Income statement", True),
            col("dividends_per_share", "Dividends per share", "x.dividends_per_share", "usd_ps", "Income statement"),
            col("op_cash_flow", "Operating cash flow", "x.op_cash_flow", "usd", "Cash flow", True),
            col("capex", "Capital expenditure", "x.capex", "usd", "Cash flow", desc="Spending on property and equipment"),
            col("free_cash_flow", "Free cash flow", "x.free_cash_flow", "usd", "Cash flow", True,
                "Operating cash flow minus capital expenditure"),
            col("total_assets", "Total assets", "x.total_assets", "usd", "Balance sheet", True),
            col("current_assets", "Current assets", "x.current_assets", "usd", "Balance sheet"),
            col("total_liabilities", "Total liabilities", "x.total_liabilities", "usd", "Balance sheet", True),
            col("current_liabilities", "Current liabilities", "x.current_liabilities", "usd", "Balance sheet"),
            col("equity", "Equity", "x.equity", "usd", "Balance sheet", True),
            col("cash", "Cash", "x.cash", "usd", "Balance sheet", True),
            col("total_debt", "Total debt", "x.total_debt", "usd", "Balance sheet", True),
            col("shares_out", "Shares outstanding", "x.shares_out", "shares", "Balance sheet"),
            col("gross_margin", "Gross margin", div("x.gross_profit", "x.revenue"), "pct", "Ratios"),
            col("operating_margin", "Operating margin", div("x.operating_income", "x.revenue"), "pct", "Ratios"),
            col("net_margin", "Net margin", div("x.net_income", "x.revenue"), "pct", "Ratios"),
            col("fcf_margin", "FCF margin", div("x.free_cash_flow", "x.revenue"), "pct", "Ratios"),
            col("current_ratio", "Current ratio", div("x.current_assets", "x.current_liabilities"), "ratio", "Ratios"),
            col("debt_to_equity", "Debt / equity", f"(CASE WHEN x.equity > 0 THEN {div('x.total_debt', 'x.equity')} END)",
                "ratio", "Ratios"),
            col("revenue_yoy", "Revenue growth", growth("x.revenue", "py.revenue"), "pct", "Growth",
                desc="Against the same period a year earlier"),
            col("operating_income_yoy", "Operating income growth", growth("x.operating_income", "py.operating_income"), "pct",
                "Growth", desc="Against the same period a year earlier"),
            col("net_income_yoy", "Net income growth", growth("x.net_income", "py.net_income"), "pct", "Growth",
                desc="Against the same period a year earlier"),
            col("eps_yoy", "EPS growth", growth("x.eps_diluted", "py.eps_diluted"), "pct", "Growth",
                desc="Against the same period a year earlier"),
            col("fcf_yoy", "FCF growth", growth("x.free_cash_flow", "py.free_cash_flow"), "pct", "Growth",
                desc="Against the same period a year earlier"),
        ],
    },
    {
        "id": "history", "label": "20-year history", "group": "Company",
        "desc": "Up to 20 fiscal years of results, spending and balance sheet items, for long-run trends.",
        "source": "SEC annual reports (XBRL). A few foreign companies report in their own currency.",
        "from": f"annual_history x JOIN tickers t ON t.cik = x.cik {HIST_PRIOR}",
        "date": "period_end", "statement": True,
        "keys": ["symbol", "period", "period_end"], "sort": [("symbol", False), ("period_end", True)],
        "per_company": 20,
        "columns": [SYMBOL, *company(),
            col("period", "Period", FY_LABEL, "text", "Period", order="x.period_end"),
            col("period_end", "Period end", "x.period_end", "date", "Period"),
            col("revenue", "Revenue", "x.revenue", "usd", "Income statement", True),
            col("gross_profit", "Gross profit", "x.gross_profit", "usd", "Income statement", True),
            col("operating_income", "Operating income", "x.operating_income", "usd", "Income statement", True),
            col("net_income", "Net income", "x.net_income", "usd", "Income statement", True),
            col("income_tax", "Income tax", "x.income_tax", "usd", "Income statement"),
            col("rnd", "Research and development", "x.rnd", "usd", "Income statement"),
            col("sga", "Selling, general and admin", "x.sga", "usd", "Income statement"),
            col("advertising", "Advertising", "x.advertising", "usd", "Income statement"),
            col("op_cash_flow", "Operating cash flow", "x.op_cash_flow", "usd", "Cash flow", True),
            col("capex", "Capital expenditure", "x.capex", "usd", "Cash flow"),
            col("free_cash_flow", "Free cash flow", "x.op_cash_flow - COALESCE(x.capex, 0)", "usd", "Cash flow", True,
                "Operating cash flow minus capital expenditure"),
            col("buybacks", "Buybacks", "x.buybacks", "usd", "Cash flow", desc="Cash spent buying back shares"),
            col("dividends_paid", "Dividends paid", "x.dividends_paid", "usd", "Cash flow"),
            col("total_assets", "Total assets", "x.total_assets", "usd", "Balance sheet"),
            col("current_liabilities", "Current liabilities", "x.current_liabilities", "usd", "Balance sheet"),
            col("cash", "Cash", "x.cash", "usd", "Balance sheet"),
            col("equity", "Equity", "x.equity", "usd", "Balance sheet"),
            col("goodwill", "Goodwill", "x.goodwill", "usd", "Balance sheet"),
            col("intangibles", "Intangible assets", "x.intangibles", "usd", "Balance sheet"),
            col("deferred_revenue", "Deferred revenue", "x.deferred_revenue", "usd", "Balance sheet",
                desc="Money customers paid ahead for goods and services not yet delivered"),
            col("shares_diluted", "Diluted shares", "x.shares_diluted", "shares", "Balance sheet",
                desc="Average diluted share count for the year"),
            col("gross_margin", "Gross margin", div("x.gross_profit", "x.revenue"), "pct", "Ratios"),
            col("operating_margin", "Operating margin", div("x.operating_income", "x.revenue"), "pct", "Ratios"),
            col("net_margin", "Net margin", div("x.net_income", "x.revenue"), "pct", "Ratios", True),
            col("fcf_margin", "FCF margin", div("x.op_cash_flow - COALESCE(x.capex, 0)", "x.revenue"), "pct", "Ratios"),
            col("rnd_pct", "R&D % of revenue", div("x.rnd", "x.revenue"), "pct", "Ratios"),
            col("revenue_yoy", "Revenue growth", growth("x.revenue", "py.revenue"), "pct", "Growth", True,
                "Against the year before"),
            col("net_income_yoy", "Net income growth", growth("x.net_income", "py.net_income"), "pct", "Growth",
                desc="Against the year before"),
            col("fcf_yoy", "FCF growth", growth("x.op_cash_flow - COALESCE(x.capex, 0)",
                                                "py.op_cash_flow - COALESCE(py.capex, 0)"), "pct", "Growth",
                desc="Against the year before"),
        ],
    },
    {
        "id": "prices", "label": "Daily prices", "group": "Market",
        "desc": "Open, high, low, close and volume for every trading day.",
        "source": "Daily bars, about the last 2 years.",
        "from": """(SELECT p.*, p.close::float8 / NULLIF(lag(p.close) OVER w, 0) - 1 AS chg
                    FROM price_daily p WHERE p.symbol = ANY(%(syms)s)
                    WINDOW w AS (PARTITION BY p.symbol ORDER BY p.day)) x
                   JOIN tickers t ON t.symbol = x.symbol""",
        "date": "day", "range_days": 182,
        "keys": ["symbol", "day"], "sort": [("symbol", False), ("day", True)], "per_company": 520,
        "columns": [SYMBOL, *company(),
            col("day", "Date", "x.day", "date", "Price"),
            col("open", "Open", "x.open", "usd_ps", "Price", True),
            col("high", "High", "x.high", "usd_ps", "Price", True),
            col("low", "Low", "x.low", "usd_ps", "Price", True),
            col("close", "Close", "x.close", "usd_ps", "Price", True),
            col("adj_close", "Adjusted close", "x.adj_close", "usd_ps", "Price",
                desc="Close adjusted for dividends and splits"),
            col("change", "Change", "x.chg", "pct", "Price", True, "Close against the day before"),
            col("range", "Day range", div("x.high - x.low", "x.low"), "pct", "Price", desc="High over low, minus 1"),
            col("volume", "Volume", "x.volume::float8", "shares", "Volume", True),
            col("dollar_volume", "Dollar volume", "x.close * x.volume", "usd", "Volume", desc="Close times volume"),
        ],
    },
    {
        "id": "consensus", "label": "Analyst consensus", "group": "Analysts",
        "desc": "Wall Street's average rating and price targets, one row per day.",
        "source": "Brokerage analysts, collected nightly.",
        "from": "analyst_consensus x JOIN tickers t ON t.symbol = x.symbol",
        "date": "day", "range_days": 91,
        "keys": ["symbol", "day"], "sort": [("symbol", False), ("day", True)], "per_company": 365,
        "columns": [SYMBOL, *company(),
            col("day", "Date", "x.day", "date", "Rating"),
            col("rating", "Rating", RATING_LABEL, "text", "Rating", True),
            col("rating_mean", "Average rating", "x.rating_mean", "rating", "Rating", True,
                "1 is Strong Buy, 5 is Strong Sell"),
            col("analysts", "Analysts", "x.analysts", "count", "Rating", True),
            col("strong_buy", "Strong Buy", "x.strong_buy", "count", "Rating"),
            col("buy", "Buy", "x.buy", "count", "Rating"),
            col("hold", "Hold", "x.hold", "count", "Rating"),
            col("sell", "Sell", "x.sell", "count", "Rating"),
            col("strong_sell", "Strong Sell", "x.strong_sell", "count", "Rating"),
            col("price", "Price", "x.price", "usd_ps", "Price target", True),
            col("target_mean", "Average target", "x.target_mean", "usd_ps", "Price target", True),
            col("target_median", "Median target", "x.target_median", "usd_ps", "Price target"),
            col("target_high", "High target", "x.target_high", "usd_ps", "Price target"),
            col("target_low", "Low target", "x.target_low", "usd_ps", "Price target"),
            col("upside", "Upside", f"{div('x.target_mean', 'x.price')} - 1", "pct", "Price target", True,
                "Average target against the price that day"),
        ],
    },
    {
        "id": "estimates", "label": "Analyst estimates", "group": "Analysts",
        "desc": "Expected EPS and revenue for this and next quarter and year, with recent revisions.",
        "source": "Brokerage analysts, collected nightly. Without dates: the latest set.",
        "from": "analyst_estimates x JOIN tickers t ON t.symbol = x.symbol",
        "date": "day", "latest": "x.day = (SELECT max(e.day) FROM analyst_estimates e WHERE e.symbol = x.symbol)",
        "keys": ["symbol", "day", "period"], "sort": [("symbol", False), ("day", True), ("period", False)],
        "per_company": 4,
        "columns": [SYMBOL, *company(),
            col("day", "As of", "x.day", "date", "Period"),
            col("period", "Period", EST_LABEL, "text", "Period", order=f"array_position({EST_PERIODS}, x.period)"),
            col("end_date", "Period end", "x.end_date", "date", "Period", True),
            col("eps_avg", "EPS estimate", "x.eps_avg", "usd_ps", "EPS", True),
            col("eps_low", "EPS low", "x.eps_low", "usd_ps", "EPS"),
            col("eps_high", "EPS high", "x.eps_high", "usd_ps", "EPS"),
            col("eps_year_ago", "EPS a year ago", "x.eps_year_ago", "usd_ps", "EPS"),
            col("eps_growth", "EPS growth", "x.eps_growth", "pct", "EPS", True),
            col("eps_analysts", "EPS analysts", "x.eps_analysts", "count", "EPS"),
            col("rev_avg", "Revenue estimate", "x.rev_avg", "usd", "Revenue", True),
            col("rev_low", "Revenue low", "x.rev_low", "usd", "Revenue"),
            col("rev_high", "Revenue high", "x.rev_high", "usd", "Revenue"),
            col("rev_year_ago", "Revenue a year ago", "x.rev_year_ago", "usd", "Revenue"),
            col("rev_growth", "Revenue growth", "x.rev_growth", "pct", "Revenue", True),
            col("rev_analysts", "Revenue analysts", "x.rev_analysts", "count", "Revenue"),
            col("eps_7d_ago", "EPS estimate 7D ago", "x.eps_7d_ago", "usd_ps", "Revisions"),
            col("eps_30d_ago", "EPS estimate 30D ago", "x.eps_30d_ago", "usd_ps", "Revisions"),
            col("eps_90d_ago", "EPS estimate 90D ago", "x.eps_90d_ago", "usd_ps", "Revisions"),
            col("eps_rev_90d", "EPS revision (90D)", growth("x.eps_avg", "x.eps_90d_ago"), "pct", "Revisions", True,
                "Change in the EPS estimate over 90 days"),
            col("up_30d", "Raised (30D)", "x.up_30d", "count", "Revisions", desc="Analysts who raised their EPS estimate"),
            col("down_30d", "Cut (30D)", "x.down_30d", "count", "Revisions", desc="Analysts who cut their EPS estimate"),
            col("up_7d", "Raised (7D)", "x.up_7d", "count", "Revisions"),
            col("down_7d", "Cut (7D)", "x.down_7d", "count", "Revisions"),
        ],
    },
    {
        "id": "actions", "label": "Analyst rating changes", "group": "Analysts",
        "desc": "Every upgrade, downgrade and price target change by firm.",
        "source": "Brokerage research notes, collected nightly.",
        "from": "analyst_actions x JOIN tickers t ON t.symbol = x.symbol",
        "date": "date", "keys": ["symbol", "date"], "sort": [("date", True), ("symbol", False)], "per_company": 100,
        "columns": [SYMBOL, *company(),
            col("date", "Date", "(x.graded_at AT TIME ZONE 'America/New_York')::date", "date", "Rating", order="x.graded_at"),
            col("firm", "Firm", "x.firm", "text", "Rating", True),
            col("action", "Action", ACTION_LABEL, "text", "Rating", True),
            col("from_grade", "From", "x.from_grade", "text", "Rating", True),
            col("to_grade", "To", "x.to_grade", "text", "Rating", True),
            col("pt_action", "Target action", "x.pt_action", "text", "Price target"),
            col("pt_prior", "Prior target", "x.pt_prior", "usd_ps", "Price target", True),
            col("pt_current", "New target", "x.pt_current", "usd_ps", "Price target", True),
            col("pt_change", "Target change", f"{div('x.pt_current', 'x.pt_prior')} - 1", "pct", "Price target", True),
        ],
    },
    {
        "id": "insiders", "label": "Insider trades", "group": "Ownership",
        "desc": "Purchases, sales, awards and option exercises by officers, directors and large holders.",
        "source": "SEC Form 4 filings.",
        "from": "insider_trades x JOIN tickers t ON t.cik = x.issuer_cik",
        "date": "trade_date", "keys": ["symbol", "trade_date"], "sort": [("trade_date", True), ("symbol", False)],
        "per_company": 100,
        "columns": [SYMBOL, *company(),
            col("trade_date", "Trade date", "x.trade_date", "date", "Trade"),
            col("filed_date", "Filed", "x.filed_date", "date", "Trade"),
            col("owner_name", "Insider", "x.owner_name", "text", "Trade", True),
            col("relationship", "Role", "x.relationship", "text", "Trade", True),
            col("type", "Type", INSIDER_TYPES, "text", "Trade", True),
            col("code", "Form 4 code", "x.code", "text", "Trade", desc="P purchase, S sale, A award, M option exercise, F tax"),
            col("shares", "Shares", "x.shares", "shares", "Trade", True),
            col("price", "Price", "x.price", "usd_ps", "Trade", True),
            col("value", "Value", "x.value", "usd", "Trade", True),
            col("shares_after", "Shares after", "x.shares_after", "shares", "Trade", True),
            col("acquired", "Acquired", "x.acquired", "bool", "Trade", desc="Shares acquired (yes) or disposed of (no)"),
            col("direct", "Direct", "x.direct", "bool", "Trade", desc="Held directly (yes) or through a trust or family (no)"),
        ],
    },
    {
        "id": "institutions", "label": "Institutional ownership", "group": "Ownership",
        "desc": "Funds holding each stock at every quarter end, with changes from the quarter before.",
        "source": "SEC 13F filings. A quarter fills in until filings are due, 45 days after it ends.",
        "from": """(SELECT s.*, s.shares::float8 / NULLIF(lag(s.shares) OVER w, 0) - 1 AS shares_chg,
                           s.holders - lag(s.holders) OVER w AS holders_chg
                    FROM inst_summary s WHERE s.symbol = ANY(%(syms)s)
                    WINDOW w AS (PARTITION BY s.symbol ORDER BY s.period)) x
                   JOIN tickers t ON t.symbol = x.symbol LEFT JOIN quotes q ON q.symbol = x.symbol""",
        "date": "period", "keys": ["symbol", "period"], "sort": [("symbol", False), ("period", True)], "per_company": 40,
        "columns": [SYMBOL, *company(),
            col("period", "Quarter end", "x.period", "date", "Holdings"),
            col("holders", "Funds", "x.holders", "count", "Holdings", True, "Institutions reporting a position"),
            col("holders_chg", "Funds change", "x.holders_chg", "count", "Holdings", True),
            col("shares", "Shares held", "x.shares::float8", "shares", "Holdings", True),
            col("shares_chg", "Shares change", "x.shares_chg", "pct", "Holdings", True),
            col("value", "Value", "x.value::float8", "usd", "Holdings", True),
            col("pct_out", "% of shares", div("x.shares", "q.shares_out"), "pct", "Holdings", True,
                "Shares held against today's shares outstanding"),
        ],
    },
]
BY_ID = {d["id"]: d for d in DATASETS}
for _d in DATASETS:
    _d["cols"] = {c["key"]: c for c in _d["columns"]}
    assert all(k in _d["cols"] for k in _d["keys"]) and all(k in _d["cols"] for k, _ in _d["sort"])


def public_col(c):
    out = {k: c[k] for k in ("key", "label", "type", "unit", "group")}
    if c["default"]:
        out["default"] = True
    if c["desc"]:
        out["desc"] = c["desc"]
    return out


def public_dataset(d):
    return {"id": d["id"], "label": d["label"], "group": d["group"], "desc": d["desc"], "source": d["source"],
            "keys": d["keys"], "periods": bool(d.get("periods")), "date": d.get("date"),
            "rangeDays": d.get("range_days"), "statement": bool(d.get("statement")),
            "latestByDefault": bool(d.get("latest")), "perCompany": d["per_company"],
            "sort": [[k, desc] for k, desc in d["sort"]],
            "columns": [public_col(c) for c in d["columns"]]}


# ── Small TTL cache (per process) ───────────────────────────────────────────
_cache, _cache_lock = {}, threading.Lock()
CACHE_ENTRIES = 150


def cached(key, ttl, fn, keep=None):
    """fn() kept for ttl seconds; keep(value) can turn caching off for big results."""
    now = time.time()
    hit = _cache.get(key)
    if hit and hit[0] > now:
        return hit[1]
    value = fn()
    if keep is None or keep(value):
        with _cache_lock:
            if len(_cache) >= CACHE_ENTRIES:   # drop expired entries, else the oldest third
                old = [k for k, v in _cache.items() if v[0] <= now] or list(_cache)[:CACHE_ENTRIES // 3]
                for k in old:
                    _cache.pop(k, None)
            _cache[key] = (now + ttl, value)
    return value


# ── Request parsing ─────────────────────────────────────────────────────────
def _arg(name, max_len=200):
    v = request.args.get(name, "")
    if len(v) > max_len:
        raise ApiError(f"{name} is too long")
    return v.strip()


def _date(name):
    v = _arg(name, 10)
    if not v:
        return None
    try:
        d = datetime.date.fromisoformat(v)
    except ValueError:
        raise ApiError(f"{name} must be a date like 2024-01-31")
    if not datetime.date(1980, 1, 1) <= d <= datetime.date.today() + datetime.timedelta(days=3650):
        raise ApiError(f"{name} is out of range")
    return d


def _symbols():
    raw = _arg("symbols", 1000)
    out = []
    for s in re.split(r"[\s,]+", raw.upper()):
        if not s:
            continue
        s = s.replace(".", "-") if not s.startswith("^") else s
        if not SYMBOL_RE.match(s):
            raise ApiError(f'"{s[:20]}" is not a ticker symbol')
        if s not in out:
            out.append(s)
    if len(out) > MAX_SYMBOLS:
        raise ApiError(f"Pick up to {MAX_SYMBOLS} companies at a time", code="too_many_symbols")
    return out


def _group():
    g = {"sector": _arg("sector", 120) or None, "industry": _arg("industry", 200) or None, "size": []}
    for s in filter(None, _arg("size", 80).lower().split(",")):
        if s not in SIZES:
            raise ApiError(f'Unknown size "{s[:20]}"')
        if s not in g["size"]:
            g["size"].append(s)
    return g if (g["sector"] or g["industry"] or g["size"]) else None


def _columns(ds):
    raw = _arg("columns", 3000)
    keys = [k for k in raw.split(",") if k] if raw else [c["key"] for c in ds["columns"] if c["default"]]
    out = list(ds["keys"])
    for k in keys:
        if k not in ds["cols"]:
            raise ApiError(f'Unknown column "{k[:40]}"', code="bad_column")
        if k not in out:
            out.append(k)
    return [ds["cols"][k] for k in out]


TEXT_OPS = {"eq", "ne", "contains", "starts", "empty", "notempty"}
ORDER_OPS = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<=", "eq": "=", "ne": "<>"}


def _filters(ds):
    raw = _arg("filters", 4000)
    if not raw:
        return []
    try:
        items = json.loads(raw)
    except ValueError:
        raise ApiError("filters must be JSON")
    if not isinstance(items, list):
        raise ApiError("filters must be a list")
    if len(items) > MAX_FILTERS:
        raise ApiError(f"Use up to {MAX_FILTERS} filters")
    out = []
    for f in items:
        if isinstance(f, dict):
            f = [f.get("col"), f.get("op"), f.get("value")]
        if not isinstance(f, list) or len(f) not in (2, 3):
            raise ApiError("Each filter is [column, operator, value]")
        key, op, val = (f + [None])[:3]
        c = ds["cols"].get(key) if isinstance(key, str) else None
        if c is None:
            raise ApiError(f'Unknown column "{str(key)[:40]}"', code="bad_column")
        if op in ("empty", "notempty"):
            out.append((c, op, None))
            continue
        ok_ops = TEXT_OPS if c["type"] == "text" else {"eq", "ne"} if c["type"] == "bool" else set(ORDER_OPS)
        if op not in ok_ops:
            raise ApiError(f'"{str(op)[:20]}" does not work on {c["label"]}', code="bad_operator")
        out.append((c, op, _value(c, val)))
    return out


def _value(c, v):
    if c["type"] == "number":
        try:
            n = float(v)
        except (TypeError, ValueError):
            raise ApiError(f"{c['label']} needs a number")
        if not math.isfinite(n):
            raise ApiError(f"{c['label']} needs a number")
        return n
    if c["type"] == "date":
        try:
            return datetime.date.fromisoformat(str(v))
        except ValueError:
            raise ApiError(f"{c['label']} needs a date like 2024-01-31")
    if c["type"] == "bool":
        if isinstance(v, bool):
            return v
        if str(v).lower() in ("true", "yes", "1"):
            return True
        if str(v).lower() in ("false", "no", "0"):
            return False
        raise ApiError(f"{c['label']} is yes or no")
    if not isinstance(v, (str, int, float)) or isinstance(v, bool) or not str(v).strip():
        raise ApiError(f"{c['label']} needs some text")
    v = str(v).strip()
    if len(v) > 100:
        raise ApiError("Filter text is too long")
    return v


def _sort(ds):
    raw = _arg("sort", 200)
    if not raw:
        return [(ds["cols"][k], d) for k, d in ds["sort"]]
    out = []
    for part in raw.split(",")[:MAX_SORT]:
        desc = part.startswith("-")
        c = ds["cols"].get(part.lstrip("-"))
        if c is None:
            raise ApiError(f'Unknown column "{part[:40]}"', code="bad_column")
        out.append((c, desc))
    return out


def _limit():
    raw = _arg("limit", 6)
    if not raw:
        return MAX_ROWS
    if not raw.isdigit() or not 1 <= int(raw) <= MAX_ROWS:
        raise ApiError(f"limit is 1 to {MAX_ROWS}")
    return int(raw)


def parse():
    """Everything a table request asks for, checked against the catalog."""
    ds = BY_ID.get(_arg("dataset", 40))
    if ds is None:
        raise ApiError("Unknown dataset", code="bad_dataset")
    period = _arg("period", 1).upper() or "A"
    if period not in ("A", "Q"):
        raise ApiError("period is A (annual) or Q (quarterly)")
    d_from, d_to = _date("from"), _date("to")
    if d_from and d_to and d_from > d_to:
        d_from, d_to = d_to, d_from
    syms = _symbols()
    group = None if syms else _group()
    if not syms and not group:
        raise ApiError("Pick at least one company or a group", code="no_companies")
    return {"ds": ds, "symbols": syms, "group": group, "period": period if ds.get("periods") else None,
            "from": d_from if ds.get("date") else None, "to": d_to if ds.get("date") else None,
            "cols": _columns(ds), "filters": _filters(ds), "sort": _sort(ds), "limit": _limit()}


# ── Queries ─────────────────────────────────────────────────────────────────
def _group_symbols(group, n):
    """The n largest companies in a group (one listing per company)."""
    where, params = ["t.active", "NOT t.is_etf", "q.market_cap > 0"], []
    if group["sector"]:
        where.append("t.sector = %s")
        params.append(group["sector"])
    if group["industry"]:
        where.append("t.industry = %s")
        params.append(group["industry"])
    if group["size"]:
        bands = []
        for s in group["size"]:
            _, lo, hi = SIZES[s]
            bands.append("(q.market_cap >= %s" + (" AND q.market_cap < %s)" if hi else ")"))
            params += [lo] + ([hi] if hi else [])
        where.append("(" + " OR ".join(bands) + ")")
    found = rows(f"""SELECT t.symbol, t.cik FROM tickers t JOIN quotes q ON q.symbol = t.symbol
                     WHERE {' AND '.join(where)} ORDER BY q.market_cap DESC, t.symbol LIMIT %s""",
                 (*params, n * 2 + 10))
    out, seen, more = [], set(), False
    for r in found:
        if r["cik"] is not None and r["cik"] in seen:
            continue                # GOOG and GOOGL: keep the larger listing
        if len(out) >= n:
            more = True
            break
        seen.add(r["cik"])
        out.append(r["symbol"])
    return out, more


def _filter_sql(c, op, p):
    """SQL for one filter; its value (if any) is the parameter named p."""
    expr = f"({c['sql']})"
    if op == "empty":
        return f"{expr} IS NULL"
    if op == "notempty":
        return f"{expr} IS NOT NULL"
    if c["type"] == "text":
        if op in ("contains", "starts"):
            return f"{expr} ILIKE %({p})s"
        return f"lower({expr}) {'=' if op == 'eq' else '<>'} lower(%({p})s)"
    return f"{expr} {ORDER_OPS[op]} %({p})s"


def query(req):
    ds = req["ds"]
    params = {"syms": req["symbols"]}
    where = ["t.symbol = ANY(%(syms)s)"]
    if req["period"]:
        where.append(f"{ds['periods']} = %(period)s")
        params["period"] = req["period"]
    if ds.get("date"):
        dc = ds["cols"][ds["date"]]["sql"]
        if req["from"]:
            where.append(f"({dc}) >= %(dfrom)s")
            params["dfrom"] = req["from"]
        if req["to"]:
            where.append(f"({dc}) <= %(dto)s")
            params["dto"] = req["to"]
        if not (req["from"] or req["to"]) and ds.get("latest"):
            where.append(ds["latest"])
    for i, (c, op, v) in enumerate(req["filters"]):
        if op in ("contains", "starts"):   # the text itself, not LIKE wildcards
            v = v.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            v = ("%" if op == "contains" else "") + v + "%"
        params[f"f{i}"] = v
        where.append(_filter_sql(c, op, f"f{i}"))
    select = ", ".join(f"{c['sql']} AS {c['key']}" for c in req["cols"])
    order = ", ".join(f"{c['order'] or c['sql']} {'DESC' if d else 'ASC'} NULLS LAST" for c, d in req["sort"])
    order += ", t.symbol" if not any(c["key"] == "symbol" for c, _ in req["sort"]) else ""
    params["lim"] = req["limit"] + 1
    sql = f"SELECT {select} FROM {ds['from']} WHERE {' AND '.join(where)} ORDER BY {order} LIMIT %(lim)s"
    return rows(sql, params)


def _num(v):
    if isinstance(v, decimal.Decimal):
        v = float(v)
    if isinstance(v, float):
        if not math.isfinite(v):
            return None
        return round(v, 2) if abs(v) >= 1e5 else float(f"{v:.6g}")
    return v


def _cell(v):
    if isinstance(v, (datetime.date, datetime.datetime)):
        return v.isoformat()
    return _num(v)


def run(req):
    """The table for a parsed request (cached briefly: the data changes nightly)."""
    ds = req["ds"]
    key = json.dumps([ds["id"], req["symbols"], req["group"], req["period"], str(req["from"]), str(req["to"]),
                      [c["key"] for c in req["cols"]], [[c["key"], op, str(v)] for c, op, v in req["filters"]],
                      [[c["key"], d] for c, d in req["sort"]], req["limit"]])

    def load():
        syms, group_more = req["symbols"], False
        if req["group"]:
            n = GROUP_SNAPSHOT if ds["per_company"] == 1 else GROUP_COMPANIES
            syms, group_more = _group_symbols(req["group"], n)
        known = {r["symbol"]: r for r in rows(
            "SELECT symbol, name, sector, industry, is_etf FROM tickers WHERE symbol = ANY(%s)", (syms,))} if syms else {}
        out_rows = query(dict(req, symbols=list(known))) if known else []
        truncated = len(out_rows) > req["limit"]
        cols = [c["key"] for c in req["cols"]]
        data = [[_cell(r[k]) for k in cols] for r in out_rows[:req["limit"]]]
        present = {r["symbol"] for r in out_rows}
        return {
            "dataset": ds["id"],
            "columns": [public_col(c) for c in req["cols"]],
            "rows": data, "count": len(data), "truncated": truncated, "limit": req["limit"],
            "symbols": syms, "missing": [s for s in syms if s not in known],
            "empty": [s for s in known if s not in present and not req["filters"] and not truncated],
            "companies": {s: {"name": r["name"], "sector": r["sector"], "industry": r["industry"]}
                          for s, r in known.items()},
            "group": dict(req["group"], companies=len(syms), more=group_more) if req["group"] else None,
            "period": req["period"],
            "from": req["from"].isoformat() if req["from"] else None,
            "to": req["to"].isoformat() if req["to"] else None,
            "sort": [[c["key"], d] for c, d in req["sort"]],
        }
    return cached("t:" + key, 120, load, keep=lambda t: t["count"] <= 2000)


# ── CSV ─────────────────────────────────────────────────────────────────────
UNIT_SUFFIX = {"usd": " ($)", "usd_ps": " ($)", "pct": " (%)", "x": " (x)"}


def _csv_value(col, v):
    if v is None:
        return ""
    if col["unit"] == "pct":
        v = round(v * 100, 4)
    if isinstance(v, float) and v.is_integer():
        return int(v)                       # 391035000000, not 391035000000.0
    if col["type"] == "bool":
        return "Yes" if v else "No"
    if col["type"] == "text":
        v = str(v)
        return "'" + v if v[:1] in ("=", "+", "-", "@", "\t", "\r") else v   # never a spreadsheet formula
    return v


def to_csv(table, layout=None):
    cols = table["columns"]
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\r\n")
    if layout == "statement":
        # periods across, one line per measure, oldest period first (like a 10-K table)
        keys = [c["key"] for c in cols]
        data = sorted(table["rows"], key=lambda r: r[keys.index("period_end")] or "")
        w.writerow(["Measure"] + [f"{r[keys.index('period')]} ({r[keys.index('period_end')]})" for r in data])
        for i, c in enumerate(cols):
            if c["key"] in ("symbol", "period", "period_end") or c["type"] in ("text", "date"):
                continue            # same measures as the on-screen statement
            w.writerow([c["label"] + UNIT_SUFFIX.get(c["unit"], "")] + [_csv_value(c, r[i]) for r in data])
    else:
        w.writerow([c["label"] + UNIT_SUFFIX.get(c["unit"], "") for c in cols])
        for r in table["rows"]:
            w.writerow([_csv_value(c, v) for c, v in zip(cols, r)])
    return "\ufeff" + buf.getvalue()   # BOM: Excel reads the file as UTF-8


# ── Endpoints ───────────────────────────────────────────────────────────────
def _groups():
    def load():
        found = rows("""SELECT t.sector, t.industry, count(*) AS n FROM tickers t JOIN quotes q ON q.symbol = t.symbol
                        WHERE t.active AND NOT t.is_etf AND q.market_cap > 0 AND t.sector IS NOT NULL
                        GROUP BY t.sector, t.industry ORDER BY t.sector, t.industry""")
        sectors = {}
        for r in found:
            s = sectors.setdefault(r["sector"], {"name": r["sector"], "count": 0, "industries": []})
            s["count"] += r["n"]
            if r["industry"]:
                s["industries"].append({"name": r["industry"], "count": r["n"]})
        return list(sectors.values())
    return cached("groups", 600, load)


@bp.route("/api/lab/datasets")
def api_datasets():
    require_db()
    resp = ok({"datasets": [public_dataset(d) for d in DATASETS],
               "groups": {"sectors": _groups(),
                          "sizes": [{"key": k, "label": v[0], "min": v[1], "max": v[2]} for k, v in SIZES.items()]},
               "limits": {"symbols": MAX_SYMBOLS, "groupCompanies": GROUP_COMPANIES,
                          "groupSnapshot": GROUP_SNAPSHOT, "rows": MAX_ROWS, "filters": MAX_FILTERS}})
    resp.headers["Cache-Control"] = "public, max-age=300"   # the same for everyone
    return resp


@bp.route("/api/lab/table")
@require_feature("lab")
def api_table():
    require_db()
    return ok(run(parse()))


@bp.route("/api/lab/export.csv")
@require_feature("lab")
@require_feature("lab_export")
def api_export():
    require_db()
    from features.accounts import current_user
    user = current_user(required=False)
    if user:
        rate_limit(f"lab_export:{user['id']}", 30, 600)
    req = parse()
    layout = _arg("layout", 20) or None
    if layout not in (None, "table", "statement"):
        raise ApiError("layout is table or statement")
    if layout == "statement" and not (req["ds"].get("statement") and len(req["symbols"]) == 1):
        raise ApiError("The statement layout needs one company and a statement dataset")
    if layout == "statement":   # the pivot needs the period columns
        have = {c["key"] for c in req["cols"]}
        req["cols"] += [req["ds"]["cols"][k] for k in ("period", "period_end") if k not in have]
    table = run(req)
    who = req["symbols"][0] if len(req["symbols"]) == 1 else (
        "group" if req["group"] else f"{len(req['symbols'])}-companies")
    name = re.sub(r"[^A-Za-z0-9\-]+", "-", f"keyn-{req['ds']['id']}-{who}-{datetime.date.today().isoformat()}")
    return Response(to_csv(table, layout), mimetype="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}.csv"',
                             "Cache-Control": "private, no-store"})
