"""What a company owes, read from SEC filings (jobs/financials._debt), and how an unknown debt is treated."""
from datetime import date

import screener_data
from jobs import financials as F

END = date(2025, 12, 31)


def gaap(year=None, **lines):
    """companyfacts "us-gaap" with one balance sheet at END; year: amounts over the fiscal year."""
    fact = lambda v, **k: {"units": {"USD": [{"end": "2025-12-31", "val": v, "form": "10-K", "fp": "FY", "fy": 2025, "filed": "2026-02-01", **k}]}}
    return {**{t: fact(v) for t, v in {"Assets": 1000, **lines}.items()},
            **{t: fact(v, start="2025-01-01") for t, v in (year or {}).items()}}


def debt(bank=False, **k):
    return F._debt(gaap(**k), bank)(END)[0]


def test_reads_debt_under_any_name():
    assert debt(LongTermDebtNoncurrent=300, LongTermDebtCurrent=20, ShortTermBorrowings=5) == 325
    assert debt(LongTermNotesAndLoans=300, NotesPayableCurrent=20) == 320                      # Oracle
    assert debt(NotesPayable=260, LoansPayable=28, CommercialPaper=15) == 303                  # Realty Income
    assert debt(LongTermNotesPayable=278) == 278                                               # GameStop
    assert debt(LongTermDebt=100, LongTermDebtCurrent=10) == 100                               # the total already holds what is due


def test_long_term_part():
    assert F._debt(gaap(LongTermDebtNoncurrent=300, LongTermDebtCurrent=20))(END) == (320, 300)
    assert F._debt(gaap(LongTermDebt=100, LongTermDebtCurrent=10))(END) == (100, 90)


def test_partial_figure_is_not_the_debt():
    # 15 of debt can't cost 32 a year in interest
    assert debt(DebtCurrent=15, year={"InterestPaidNet": 32}) is None
    assert debt(ShortTermBorrowings=15, LongTermDebtFairValue=400, year={"InterestPaidNet": 32}) == 400


def test_none_owed_and_unknown_differ():
    assert debt() == 0                                                     # no debt, no interest
    assert debt(year={"InterestExpense": 1}) == 0                          # a trace of interest
    assert debt(year={"InterestExpense": 40}) is None                      # Ford: pays interest, gives no total
    assert debt(year={"RepaymentsOfDebt": 90}) is None
    assert debt(LongTermDebt=0, year={"RepaymentsOfDebt": 90}) == 0        # paid back
    assert debt(bank=True) is None
    assert debt(bank=True, ShortTermBorrowings=50) is None


ROW = dict(market_cap=100, ebitda=10, fcf=5, current_ratio=1.6, profit_years=5, net_income=5, int_cover=None, cash_runway=None)


def test_unknown_debt_is_no_debt_free_score():
    score = lambda **k: screener_data.health_score({**ROW, **k}, False)
    assert score(debt=None, net_debt=None) < score(debt=0, net_debt=-20)
    assert score(debt=None, net_debt=None) > score(debt=90, net_debt=90, int_cover=1)
