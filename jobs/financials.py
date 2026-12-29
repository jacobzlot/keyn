"""
F-4: financial statements + ratios from SEC XBRL company facts.

For each company (CIK) we download data.sec.gov/api/xbrl/companyfacts and build
  - financials: last 6 fiscal years + last 12 quarters (Q4 derived as FY - 9M)
  - fundamentals: trailing-twelve-month totals and ratios (margins, ROE, ROA,
    debt/equity, current ratio, growth)
  - annual_history: up to 20 fiscal years of the main lines (business-quality checks)
Refreshed for companies that filed a 10-K/10-Q since the last run (SEC daily
index), plus a backfill of companies never fetched.
"""
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import requests

from jobs import renumbered, sec_index
from jobs.common import log, sec_get

FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{:010d}.json"
FORMS = {"10-K", "10-Q", "10-K/A", "10-Q/A", "10-KT", "20-F", "40-F", "20-F/A"}
REPORT_FORMS = {"10-K", "10-Q", "10-K/A", "10-Q/A", "10-KT", "20-F", "20-F/A", "40-F"}

# field -> XBRL concepts in priority order (first one with a value wins per period)
FLOWS = {
    "revenue": ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet",
                "SalesRevenueGoodsNet", "SalesRevenueServicesNet",
                "RevenuesNetOfInterestExpense", "InterestAndDividendIncomeOperating",
                "RegulatedAndUnregulatedOperatingRevenue", "RegulatedOperatingRevenue"],
    "cost_of_revenue": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold",
                        "CostOfServices"],
    "gross_profit": ["GrossProfit"],
    "operating_income": ["OperatingIncomeLoss"],
    "net_income": ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    "d_and_a": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization",
                "DepreciationAmortizationAndAccretionNet", "Depreciation"],
    "interest_expense": ["InterestExpense", "InterestExpenseNonoperating"],
    "income_tax": ["IncomeTaxExpenseBenefit"],
    "op_cash_flow": ["NetCashProvidedByUsedInOperatingActivities",
                     "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
              "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsForProceedsFromProductiveAssets",
              "PaymentsToAcquireOtherProductiveAssets", "PaymentsForCapitalImprovements",
              "PaymentsToAcquireMachineryAndEquipment", "PaymentsToDevelopRealEstateAssets",
              "PaymentsToExploreAndDevelopOilAndGasProperties",
              "PaymentsToAcquireOilAndGasPropertyAndEquipment"],
    "buybacks": ["PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity"],
    "dividends_paid": ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends",
                       "PaymentsOfOrdinaryDividends"],
    "rnd": ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
            "ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost"],
    "sga": ["SellingGeneralAndAdministrativeExpense"],
    "advertising": ["AdvertisingExpense", "MarketingAndAdvertisingExpense"],
    "sbc": ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
    "ncf_investing": ["NetCashProvidedByUsedInInvestingActivities",
                      "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations"],
    "ncf_financing": ["NetCashProvidedByUsedInFinancingActivities",
                      "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations"],
    "ncf_net": ["CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect",
                "CashAndCashEquivalentsPeriodIncreaseDecrease",
                "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect",
                "CashPeriodIncreaseDecrease"],
    "pretax_income": ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
                      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
    "debt_issued": ["ProceedsFromIssuanceOfLongTermDebt", "ProceedsFromIssuanceOfDebt",
                    "ProceedsFromDebtNetOfIssuanceCosts", "ProceedsFromIssuanceOfSeniorLongTermDebt"],
    "debt_repaid": ["RepaymentsOfLongTermDebt", "RepaymentsOfDebt", "RepaymentsOfSeniorDebt"],
    "short_debt_net": ["ProceedsFromRepaymentsOfShortTermDebt", "ProceedsFromRepaymentsOfCommercialPaper"],
}
# IFRS filers (most 20-F / 40-F): annual figures only, for annual_history
IFRS_FLOWS = {
    "revenue": ["Revenue", "RevenueFromContractsWithCustomers", "RevenueFromSaleOfGoods"],
    "cost_of_revenue": ["CostOfSales"],
    "gross_profit": ["GrossProfit"],
    "operating_income": ["ProfitLossFromOperatingActivities"],
    "net_income": ["ProfitLossAttributableToOwnersOfParent", "ProfitLoss"],
    "op_cash_flow": ["CashFlowsFromUsedInOperatingActivities"],
    "capex": ["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
              "PurchaseOfPropertyPlantAndEquipment",
              "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets"],
    "buybacks": ["PaymentsToAcquireOrRedeemEntitysShares"],
    "dividends_paid": ["DividendsPaidClassifiedAsFinancingActivities",
                       "DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities", "DividendsPaid"],
    "income_tax": ["IncomeTaxExpenseContinuingOperations"],
    "rnd": ["ResearchAndDevelopmentExpense"],
    "sga": ["SellingGeneralAndAdministrativeExpense"],
}
# year-end balances kept in annual_history (return on capital)
IFRS_INSTANTS = {
    "total_assets": ["Assets"],
    "current_liabilities": ["CurrentLiabilities"],
    "cash": ["CashAndCashEquivalents"],
    "equity": ["EquityAttributableToOwnersOfParent", "Equity"],
    "goodwill": ["Goodwill"],
    "intangibles": ["IntangibleAssetsOtherThanGoodwill"],
}
HIST_INSTANTS = ["total_assets", "current_liabilities", "cash", "equity", "goodwill", "intangibles",
                 "deferred_revenue"]
# share counts (unit "shares"), for dilution / buyback effect
SHARE_CONCEPTS = {"us-gaap": ["WeightedAverageNumberOfDilutedSharesOutstanding",
                              "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"],
                  "ifrs-full": ["AdjustedWeightedAverageShares", "WeightedAverageShares"]}
PER_SHARE = {
    "eps_basic": ["EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted"],
    "eps_diluted": ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"],
    "dividends_per_share": ["CommonStockDividendsPerShareDeclared",
                            "CommonStockDividendsPerShareCashPaid"],
}
INSTANTS = {
    "total_assets": ["Assets"],
    "current_assets": ["AssetsCurrent"],
    "total_liabilities": ["Liabilities"],
    "current_liabilities": ["LiabilitiesCurrent"],
    "equity": ["StockholdersEquity",
               "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue",
             "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash"],
    "goodwill": ["Goodwill"],
    "intangibles": ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"],
    "deferred_revenue": ["ContractWithCustomerLiability", "DeferredRevenue", "ContractWithCustomerLiabilityCurrent",
                         "DeferredRevenueCurrent"],
    "inventory": ["InventoryNet", "InventoryNetOfAllowancesCustomerAdvancesAndProgressBillings"],
    "receivables": ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent", "AccountsNotesAndLoansReceivableNetCurrent"],
    "payables": ["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"],
    "ppe": ["PropertyPlantAndEquipmentNet",
            "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization"],
    "retained_earnings": ["RetainedEarningsAccumulatedDeficit"],
    "short_investments": ["MarketableSecuritiesCurrent", "ShortTermInvestments",
                          "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
    "liab_equity": ["LiabilitiesAndStockholdersEquity"],
    "equity_total": ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
}
# Borrowings go by many names: every line that can hold them (see _debt)
DEBT_TAGS = [
    "LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermDebt",
    "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities", "DebtLongtermAndShorttermCombinedAmount",
    "DebtAndCapitalLeaseObligations", "DebtCurrent", "LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent",
    "ShortTermBorrowings", "CommercialPaper", "LinesOfCreditCurrent", "OtherShortTermBorrowings",
    "NotesPayableCurrent", "SeniorNotesCurrent", "NotesAndLoansPayableCurrent", "LoansPayableCurrent",
    "ConvertibleNotesPayableCurrent", "ConvertibleDebtCurrent", "LongTermNotesAndLoans", "LongTermNotesPayable",
    "SeniorLongTermNotes", "ConvertibleLongTermNotesPayable", "ConvertibleDebtNoncurrent", "LongTermLoansPayable",
    "LongTermLineOfCredit", "NotesPayable", "SeniorNotes", "UnsecuredDebt", "UnsecuredLongTermDebt",
    "SecuredDebt", "SecuredLongTermDebt", "ConvertibleNotesPayable",
    "ConvertibleDebt", "LoansPayable", "BankLoans", "NotesPayableToBank", "SubordinatedDebt", "JuniorSubordinatedNotes",
    "NotesAndLoansPayable", "DebtInstrumentCarryingAmount", "LongTermDebtFairValue", "LineOfCredit",
    "DebtInstrumentFaceAmount", "DebtInstrumentFairValue"]
# signs of borrowing: interest over a year, and money borrowed or paid back
INTEREST = ["InterestExpenseDebt", "InterestExpense", "InterestExpenseNonoperating", "InterestAndDebtExpense"]
INTEREST_PAID = ["InterestPaidNet", "InterestPaid"]
BORROWING = ["RepaymentsOfDebt", "RepaymentsOfLongTermDebt", "ProceedsFromIssuanceOfLongTermDebt",
             "ProceedsFromIssuanceOfDebt", "RepaymentsOfNotesPayable", "RepaymentsOfSeniorDebt",
             "RepaymentsOfLinesOfCredit", "RepaymentsOfConvertibleDebt"]
MAX_RATE = 0.18   # a debt figure on which the interest would be more than this misses most of the debt
MATERIAL = 0.01   # borrowing worth more than this share of the assets rules out "no debt"
COLUMNS = ["revenue", "cost_of_revenue", "gross_profit", "operating_income", "net_income",
           "ebitda", "d_and_a", "interest_expense", "income_tax", "eps_basic", "eps_diluted",
           "op_cash_flow", "capex", "free_cash_flow", "dividends_per_share", "total_assets",
           "current_assets", "total_liabilities", "current_liabilities", "equity", "cash",
           "total_debt", "shares_out",
           # added for the screener (015)
           "sbc", "ncf_investing", "ncf_financing", "ncf_net", "net_borrowing", "pretax_income", "inventory",
           "receivables", "payables", "ppe", "retained_earnings", "short_investments", "long_debt", "goodwill",
           "intangibles", "rnd", "buybacks", "dividends_paid", "shares_diluted", "filed"]
KEEP_ANNUAL, KEEP_QUARTERS, KEEP_HISTORY = 11, 12, 20   # 11 years: 10-year growth
HISTORY_COLS = ["revenue", "gross_profit", "operating_income", "net_income", "op_cash_flow", "capex",
                "buybacks", "dividends_paid", "shares_diluted", "income_tax", "rnd", "sga", "advertising",
                *HIST_INSTANTS]
VERSION = 11  # bump when extract() changes so every company is re-fetched once


def _d(s):
    return date.fromisoformat(s)


def _facts(gaap, concept, unit):
    """Usable facts for one concept/unit, newest filing last."""
    facts = ((gaap.get(concept) or {}).get("units") or {}).get(unit) or []
    return sorted((f for f in facts if f.get("form") in FORMS and f.get("val") is not None),
                  key=lambda f: f.get("filed", ""))


def _durations(gaap, concepts, unit):
    """{(start, end): (val, fy, fp)} merged across concepts by priority.
    Later filings overwrite earlier (restatements), except fy/fp come from the
    first filing that reported the period (that filing's own fiscal labels)."""
    out = {}
    for concept in concepts:
        found = {}
        for f in _facts(gaap, concept, unit):
            if "start" not in f:
                continue
            key = (_d(f["start"]), _d(f["end"]))
            prev = found.get(key)
            found[key] = (f["val"], *(prev[1:] if prev else (f.get("fy"), f.get("fp"))))
        for key, v in found.items():
            out.setdefault(key, v)
    return out


def _filed(gaap, concepts, unit="USD"):
    """{period end: date of the first filing that reported it}, from duration facts."""
    out = {}
    for concept in concepts:
        for f in _facts(gaap, concept, unit):
            if "start" in f and f.get("filed"):
                e, fd = _d(f["end"]), _d(f["filed"])
                if e not in out or fd < out[e]:
                    out[e] = fd
    return out


def _instants(gaap, concepts, unit="USD"):
    out = {}
    for concept in concepts:
        found = {}
        for f in _facts(gaap, concept, unit):
            if "start" not in f:
                found[_d(f["end"])] = f["val"]
        for k, v in found.items():
            out.setdefault(k, v)
    return out


def _kind(start, end):
    days = (end - start).days
    if 80 <= days <= 100:
        return "Q"
    if 350 <= days <= 380:
        return "A"
    return None


def _split(durs):
    """Duration map -> ({end: (val, fy, fp, start)} annual, {end: (start, val, fy, fp)} quarterly).
    Missing quarters are derived from year-to-date figures sharing a start date
    (Q2 = 6M - 3M, Q3 = 9M - 6M, Q4 = FY - 9M): cash-flow statements and many
    Q4s are only reported cumulatively."""
    annual, quarter, by_start = {}, {}, {}
    for (s, e), v in durs.items():
        k = _kind(s, e)
        if k == "A" and v[2] in ("FY", None):
            # fiscal years only: some companies (e.g. Amazon) also report
            # trailing-12-month totals in 10-Qs, labelled Q1-Q3
            annual[e] = (v[0], v[1], "FY", s)
        elif k == "Q":
            quarter[e] = (s, *v)
        if (e - s).days <= 380:
            by_start.setdefault(s, []).append((e, v))
    for s, items in by_start.items():
        items.sort(key=lambda x: x[0])
        for (e0, v0), (e1, v1) in zip(items, items[1:]):
            if e1 in quarter or not 80 <= (e1 - e0).days <= 100:
                continue
            n = round((e1 - s).days / 91.3)  # 2, 3 or 4 quarters in
            fp = v1[2] if v1[2] in ("Q2", "Q3") else ("Q4" if n == 4 else f"Q{n}")
            quarter[e1] = (e0 + timedelta(1), v1[0] - v0[0], v1[1], fp)
    return annual, quarter


def _near(mapping, end, tol=7):
    """Value at `end`, or at a date within `tol` days (instants can be off by a day)."""
    if end in mapping:
        return mapping[end]
    for k, v in mapping.items():
        if abs((k - end).days) <= tol:
            return v
    return None


def _debt(gaap, bank=False):
    """at(period end) -> (total debt, long-term debt) on that balance sheet, leases left out.
    The balance sheet's own lines first, then the notes, loans and credit lines by kind. A figure too
    small for the interest the company pays is passed over: some lines cover only part of the debt
    (Deere, T-Mobile). 0 means it owes nothing; None means it borrows but gives no total the SEC's data
    can read (Ford, GM and Berkshire only give it split by business). Banks fund themselves with
    deposits, so their interest says nothing about debt."""
    inst = {t: _instants(gaap, [t]) for t in DEBT_TAGS if t in gaap}
    assets = _instants(gaap, INSTANTS["total_assets"])
    split = {t: _split(_durations(gaap, [t], "USD")) for t in INTEREST + INTEREST_PAID + BORROWING if t in gaap}

    def yearly(tags, end, quarters=False):
        """The largest of these lines over the last fiscal year known at `end`."""
        out = [0]
        for t in tags:
            annual, quarter = split.get(t, ({}, {}))
            near = [e for e in annual if -7 <= (end - e).days <= 460]
            if near:
                out.append(annual[max(near)][0])
            if quarters and end in quarter:
                out.append(4 * quarter[end][1])
        return max(out)

    def at(end):
        g = {t: v for t, m in inst.items() if (v := _near(m, end)) is not None}

        def first(*tags):
            return next((g[t] for t in tags if (g.get(t) or 0) > 0), None)

        def add(*vals):
            return sum(v for v in vals if v) or None

        def most(*vals):
            return max((v for v in vals if v), default=None)

        short = most(first("ShortTermBorrowings"),
                     add(first("CommercialPaper"), first("LinesOfCreditCurrent"), first("OtherShortTermBorrowings")))
        due = first("LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent") or most(
            add(first("NotesPayableCurrent", "SeniorNotesCurrent"), first("LoansPayableCurrent"),
                first("ConvertibleNotesPayableCurrent", "ConvertibleDebtCurrent")), first("NotesAndLoansPayableCurrent"))
        same = lambda a, b: a and b and 0.97 < a / b < 1.03   # one figure under two names
        current = first("DebtCurrent") or add(due, None if same(due, short) else short)
        later = first("LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations")
        if same(current, later):
            current = None
        whole = first("LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities", "LongTermDebt")
        combined = first("DebtLongtermAndShorttermCombinedAmount", "DebtAndCapitalLeaseObligations")
        sheet = add(later, current) if later else add(whole, short) if whole else combined
        terms = first("LongTermNotesAndLoans") or add(
            first("LongTermNotesPayable", "SeniorLongTermNotes"), first("LongTermLoansPayable"),
            first("ConvertibleLongTermNotesPayable", "ConvertibleDebtNoncurrent"), first("LongTermLineOfCredit"))
        by_term = add(terms, current) if terms else None
        notes, loans = first("NotesPayable"), first("LoansPayable", "BankLoans", "NotesPayableToBank")
        by_kind = most(current, add(
            most(notes, first("SeniorNotes"), first("UnsecuredDebt", "UnsecuredLongTermDebt")), loans, first("CommercialPaper"),
            None if notes else first("ConvertibleNotesPayable", "ConvertibleDebt"),
            None if first("LoansPayable") else first("SecuredDebt", "SecuredLongTermDebt"),
            first("SubordinatedDebt", "JuniorSubordinatedNotes")))
        carrying = first("DebtInstrumentCarryingAmount")
        need = 0 if bank else max(yearly(INTEREST, end, True), yearly(INTEREST_PAID, end)) / MAX_RATE
        found = [sheet, combined, by_term, by_kind, first("NotesAndLoansPayable"), carrying,
                 first("LongTermDebtFairValue"), first("LineOfCredit")]
        total = next((v for v in found if v and v >= need), None)
        if bank and total and total == current:   # only what is due within a year: the rest isn't given
            total = None
        if total is None:
            if bank:
                return None, None
            size, part = _near(assets, end) or 0, most(sheet, combined, by_term, by_kind, carrying)
            if need > MATERIAL * size or (part and need > 1.5 * part):
                return None, None
            if part is None:
                none_owed = any(g.get(t) == 0 for t in ("LongTermDebt", "LongTermDebtNoncurrent", "DebtInstrumentCarryingAmount",
                                                        "DebtLongtermAndShorttermCombinedAmount"))
                signs = max(yearly(BORROWING, end), g.get("DebtInstrumentFaceAmount") or 0, g.get("DebtInstrumentFairValue") or 0)
                if signs > MATERIAL * size and not none_owed:
                    return None, None
            total = part or 0
        return total, min(total, later) if later else max(0, total - (current or 0))

    def soon(end):
        """Debt due within a year, where a filing states it as such."""
        g = lambda *tags: next((v for t in tags if t in inst and (v := _near(inst[t], end))), 0)
        return g("DebtCurrent") or (g("LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent")
                                    + g("ShortTermBorrowings", "CommercialPaper", "LinesOfCreditCurrent"))
    at.soon = soon
    return at


def _verified(debt, sheets, assets):
    """at(period end) -> (total debt, long-term debt). The company's own balance sheets come first (`sheets`, read by the
    balance_sheet job: {date: (total, long-term, whether its lines add up, whether it leaves out what is due within a
    year, a bank's overnight funding it leaves out)}); what is due within a year is then added from the notes. Sheets from
    before a bank listed that funding on its own hold it (Wells Fargo until 2025): not comparable, so not shown. Nor
    is a sheet with a line missing: companyfacts may well miss the same line (NHP's credit line). For a date without a
    sheet, companyfacts' figure counts only if it matches the sheets on every date they share. Otherwise the debt is
    unknown, never a guess. None: the job hasn't got to this company yet; empty: it has no sheet that can be read."""
    if sheets is None:
        return debt
    soon = lambda day, total: v if (v := debt.soon(day)) < total / 2 else 0      # as large as the rest: the same debt under another name
    newest = max(sheets, default=None)
    apart = newest and sheets[newest][4] > 0.03 * sheets[newest][0]
    mixed = {d for d, s in sheets.items() if apart and not s[4]}
    sheets = {d: (total + (soon(d, total) if long_only else 0), later, sure) for d, (total, later, sure, long_only, _) in sheets.items()}

    def matches(day):
        v, total = debt(day)[0], sheets[day][0]
        return v is not None and abs(v - total) <= max(0.03 * total, 0.002 * (_near(assets, day) or 0))
    good = {day for day in sheets if sheets[day][2] and matches(day)}

    def at(end):
        day = next((d for d in sheets if abs((d - end).days) <= 7), None)
        if day:
            return sheets[day][:2] if day not in mixed and sheets[day][2] else (None, None)
        return debt(end) if sheets and not mixed and len(good) == len(sheets) else (None, None)
    return at


def extract(facts, sheets=None):
    """companyfacts JSON -> (periods, fundamentals, history) or ([], None, []) if no usable data."""
    gaap = (facts.get("facts") or {}).get("us-gaap") or {}
    if not gaap:
        return [], None, _foreign_history(facts)
    flows = {f: _split(_durations(gaap, c, "USD")) for f, c in FLOWS.items()}
    sd = _durations(gaap, SHARE_CONCEPTS["us-gaap"], "shares")
    # share counts are averages, not sums: no quarter derived from year-to-date counts
    flows["shares_diluted"] = (_split(sd)[0], {e: (s, *v) for (s, e), v in sd.items() if _kind(s, e) == "Q"})
    per_share = {f: _split(_durations(gaap, c, "USD/shares")) for f, c in PER_SHARE.items()}
    inst = {f: _instants(gaap, c) for f, c in INSTANTS.items()}
    dei = (facts.get("facts") or {}).get("dei") or {}
    shares = _instants(dei, ["EntityCommonStockSharesOutstanding"], "shares")
    bank = "Deposits" in gaap or "InterestAndDividendIncomeOperating" in gaap
    filed = _filed(gaap, FLOWS["net_income"] + FLOWS["revenue"])
    debt = _verified(_debt(gaap, bank), sheets, inst["total_assets"])

    # Period list comes from revenue / net income (whichever the company reports)
    anchors = [flows["net_income"], flows["revenue"]]
    periods = []
    for ptype, idx in (("A", 0), ("Q", 1)):
        ends = sorted({e for a in anchors for e in a[idx]}, reverse=True)
        ends = ends[:KEEP_ANNUAL if ptype == "A" else KEEP_QUARTERS]
        for end in ends:
            row = {"period_type": ptype, "period_end": end}
            for field, split in {**flows, **per_share}.items():
                m = split[idx]
                if end in m:
                    v = m[end]
                    if ptype == "A":
                        row[field], row["fiscal_year"] = v[0], v[1]
                        row["period_start"] = v[3]
                        row.setdefault("fiscal_period", "FY")
                    else:
                        row[field] = v[1]
                        row["period_start"] = v[0]
                        row["fiscal_year"] = row.get("fiscal_year") or v[2]
                        row["fiscal_period"] = row.get("fiscal_period") or v[3]
            for field, m in inst.items():
                row[field] = _near(m, end)
            row["shares_out"] = _near(shares, end, tol=120)
            row["filed"] = filed.get(end)
            row["total_debt"], row["long_debt"] = debt(end)
            _derive(row, bank)
            periods.append(row)
    # some foreign filers once reported in USD and now in their own currency: keep the newer series
    history = _history(flows, {f: inst[f] for f in HIST_INSTANTS})
    other = _foreign_history(facts)
    def score(h):  # newest year first, then whether it has revenue
        return (h[0]["period_end"], h[0].get("revenue") is not None) if h else (date.min, False)
    if other and (not history or score(other) > score(history)
                  or (history[0].get("revenue") is None and other[0].get("revenue") is not None)):
        history = other
    return periods, _fundamentals(periods, shares, sheets is not None), history


def _main_unit(tax, flow_map):
    """Currency the company reports revenue / profit in (most annual facts)."""
    counts = {}
    for concept in flow_map["revenue"] + flow_map["net_income"]:
        for unit, fs in ((tax.get(concept) or {}).get("units") or {}).items():
            if re.fullmatch(r"[A-Z]{3}", unit):
                counts[unit] = counts.get(unit, 0) + len(fs)
    return max(counts, key=counts.get) if counts else None


def _foreign_history(facts):
    """Annual history for companies that report in another currency (US GAAP) or
    under IFRS. Kept in their own currency: the scorecard only uses ratios. A
    company that moved from US GAAP to IFRS (e.g. Toyota in 2021) gets both, merged."""
    series = []
    for tax_name, flow_map in (("us-gaap", FLOWS), ("ifrs-full", IFRS_FLOWS)):
        tax = (facts.get("facts") or {}).get(tax_name) or {}
        unit = _main_unit(tax, flow_map)
        if not unit or (tax_name == "us-gaap" and unit == "USD"):
            continue
        flows = {f: _split(_durations(tax, flow_map[f], unit)) for f in flow_map}
        flows["shares_diluted"] = _split(_durations(tax, SHARE_CONCEPTS[tax_name], "shares"))
        imap = IFRS_INSTANTS if tax_name == "ifrs-full" else INSTANTS
        h = _history(flows, {f: _instants(tax, imap[f], unit) for f in HIST_INSTANTS if f in imap})
        if h:
            series.append((h[0]["period_end"], unit, h))
    if not series:
        return []
    series.sort(key=lambda x: x[0], reverse=True)
    unit = series[0][1]
    merged = {}
    for _, u, h in reversed(series):  # oldest series first, newer ones overwrite
        if u == unit:
            merged.update({r["period_end"]: r for r in h})
    return [merged[k] for k in sorted(merged, reverse=True)][:KEEP_HISTORY]


def _history(flows, inst=None):
    history = []
    anchors = [flows["net_income"], flows["revenue"]]
    for end in sorted({e for a in anchors for e in a[0]}, reverse=True)[:KEEP_HISTORY]:
        # companyfacts "fy" is the filing's year, not the period's: label by period end
        row = {"period_end": end, "fiscal_year": end.year}
        for field in HISTORY_COLS:
            v = flows.get(field, ({}, {}))[0].get(end)
            if v is not None:
                row[field] = v[0]
        for field, m in (inst or {}).items():
            row[field] = _near(m, end)
        if row.get("gross_profit") is None and row.get("revenue") is not None:
            cor = flows["cost_of_revenue"][0].get(end)
            if cor is not None:
                row["gross_profit"] = row["revenue"] - cor[0]
        history.append(row)
    return history


def _derive(row, bank=False):
    """Computed lines. EBITDA is left empty for banks, where it means nothing."""
    g = row.get
    if g("gross_profit") is None and g("revenue") is not None and g("cost_of_revenue") is not None:
        row["gross_profit"] = row["revenue"] - row["cost_of_revenue"]
    if g("operating_income") is not None and g("d_and_a") is not None:
        row["ebitda"] = row["operating_income"] + row["d_and_a"]
    elif not bank and None not in (g("net_income"), g("income_tax"), g("d_and_a")):
        # companies without an operating-income line (e.g. oil majors)
        row["ebitda"] = (row["net_income"] + row["income_tax"] + (g("interest_expense") or 0)
                         + row["d_and_a"])
    if g("op_cash_flow") is not None:
        row["free_cash_flow"] = row["op_cash_flow"] - (g("capex") or 0)
    if g("total_liabilities") is None and g("liab_equity") is not None:
        eq = g("equity_total") if g("equity_total") is not None else g("equity")
        if eq is not None and g("liab_equity") - eq >= 0:
            row["total_liabilities"] = g("liab_equity") - eq
    if g("total_assets") is None and g("liab_equity") is not None:
        row["total_assets"] = row["liab_equity"]
    parts = [g("debt_issued"), g("debt_repaid"), g("short_debt_net")]
    if any(v is not None for v in parts):
        row["net_borrowing"] = (parts[0] or 0) - (parts[1] or 0) + (parts[2] or 0)


def _ratio(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def _ttm(quarters, field, offset=0):
    """Sum of 4 consecutive quarters starting at `offset` (newest first)."""
    qs = quarters[offset:offset + 4]
    if len(qs) < 4:
        return None
    for newer, older in zip(qs, qs[1:]):
        if abs((newer["period_start"] - older["period_end"]).days) > 10:
            return None  # gap: not a contiguous year
    vals = [q.get(field) for q in qs]
    return sum(vals) if all(v is not None for v in vals) else None


def _fundamentals(periods, shares, on_sheet=False):
    quarters = [p for p in periods if p["period_type"] == "Q" and p.get("period_start")]
    annual = [p for p in periods if p["period_type"] == "A"]
    if not quarters and not annual:
        return None
    latest_q = quarters[0] if quarters else None
    latest_a = annual[0] if annual else None
    # Use TTM from quarters when the latest quarter is newer than the latest annual
    use_q = latest_q and (not latest_a or latest_q["period_end"] >= latest_a["period_end"])

    def ttm(field, prior=False):
        if use_q:
            v = _ttm(quarters, field, 4 if prior else 0)
            if v is not None or prior:
                return v
        if prior:
            return annual[1].get(field) if len(annual) > 1 else None
        return latest_a.get(field) if latest_a else None

    bs = latest_q if use_q else latest_a  # most recent balance sheet
    debt = bs.get("total_debt")
    if debt is None and not on_sheet and latest_a and 0 <= (bs["period_end"] - latest_a["period_end"]).days <= 380:
        # some only list their debt in the annual report (Chevron); not used once the interest has halved: paid back since
        now, then = bs.get("interest_expense"), latest_a.get("interest_expense")
        if None in (now, then) or 4 * now >= 0.5 * then:
            debt = latest_a.get("total_debt")
    f = {
        "period_end": bs["period_end"],
        "revenue_ttm": ttm("revenue"),
        "gross_profit_ttm": ttm("gross_profit"),
        "operating_income_ttm": ttm("operating_income"),
        "net_income_ttm": ttm("net_income"),
        "ebitda_ttm": ttm("ebitda"),
        "eps_ttm": ttm("eps_diluted"),
        "fcf_ttm": ttm("free_cash_flow"),
        "total_debt": debt,
        "cash": bs.get("cash"),
        "equity": bs.get("equity"),
        "shares_out": bs.get("shares_out") or (shares[max(shares)] if shares else None),
    }
    rev_prior, eps_prior = ttm("revenue", prior=True), ttm("eps_diluted", prior=True)
    # EPS sums of derived quarters carry float noise (0.05 - 0.05 = 7e-18), which made growth 10^16 %:
    # round to the cent fractions filings use, and skip growth from a base under a cent
    f["eps_ttm"] = round(f["eps_ttm"], 4) if f["eps_ttm"] is not None else None
    eps_prior = round(eps_prior, 4) if eps_prior is not None and abs(eps_prior) >= 0.01 else None
    f.update({
        "gross_margin": _ratio(f["gross_profit_ttm"], f["revenue_ttm"]),
        "operating_margin": _ratio(f["operating_income_ttm"], f["revenue_ttm"]),
        "net_margin": _ratio(f["net_income_ttm"], f["revenue_ttm"]),
        "roe": _ratio(f["net_income_ttm"], bs.get("equity")) if (bs.get("equity") or 0) > 0 else None,
        "roa": _ratio(f["net_income_ttm"], bs.get("total_assets")),
        "debt_to_equity": _ratio(debt, bs.get("equity"))
        if (bs.get("equity") or 0) > 0 else None,
        "current_ratio": _ratio(bs.get("current_assets"), bs.get("current_liabilities")),
        "revenue_growth": _ratio(f["revenue_ttm"] - rev_prior, abs(rev_prior))
        if f["revenue_ttm"] is not None and rev_prior else None,
        "eps_growth": _ratio(f["eps_ttm"] - eps_prior, abs(eps_prior))
        if f["eps_ttm"] is not None and eps_prior else None,
    })
    return f


FUND_COLS = ["period_end", "revenue_ttm", "gross_profit_ttm", "operating_income_ttm",
             "net_income_ttm", "ebitda_ttm", "eps_ttm", "fcf_ttm", "gross_margin",
             "operating_margin", "net_margin", "roe", "roa", "debt_to_equity", "current_ratio",
             "revenue_growth", "eps_growth", "total_debt", "cash", "equity", "shares_out"]


def save(conn, cik, periods, fund, history=()):
    cols = ["period_start", "fiscal_year", "fiscal_period", *COLUMNS]
    with conn.cursor() as cur:
        cur.execute("DELETE FROM annual_history WHERE cik = %s", (cik,))
        if history:
            hcols = ["period_end", "fiscal_year", *HISTORY_COLS]
            cur.executemany(
                f"INSERT INTO annual_history (cik, {', '.join(hcols)}) "
                f"VALUES ({', '.join(['%s'] * (len(hcols) + 1))}) ON CONFLICT DO NOTHING",
                [(cik, *[h.get(c) for c in hcols]) for h in history])
        cur.execute("DELETE FROM financials WHERE cik = %s", (cik,))
        if periods:
            cur.executemany(
                f"INSERT INTO financials (cik, period_type, period_end, {', '.join(cols)}) "
                f"VALUES ({', '.join(['%s'] * (len(cols) + 3))}) ON CONFLICT DO NOTHING",
                [(cik, p["period_type"], p["period_end"], *[p.get(c) for c in cols])
                 for p in periods])
        if fund:
            upd = ", ".join(f"{c} = EXCLUDED.{c}" for c in FUND_COLS)
            cur.execute(
                f"INSERT INTO fundamentals (cik, {', '.join(FUND_COLS)}) "
                f"VALUES ({', '.join(['%s'] * (len(FUND_COLS) + 1))}) "
                f"ON CONFLICT (cik) DO UPDATE SET {upd}, updated_at = now()",
                (cik, *[fund.get(c) for c in FUND_COLS]))
        else:
            cur.execute("DELETE FROM fundamentals WHERE cik = %s", (cik,))
        cur.execute("INSERT INTO sec_facts_state (cik, fetched_at, periods, version, debt_gaps) VALUES (%s, now(), %s, %s, %s) "
                    "ON CONFLICT (cik) DO UPDATE SET fetched_at = now(), periods = EXCLUDED.periods, "
                    "version = EXCLUDED.version, debt_gaps = EXCLUDED.debt_gaps",
                    (cik, len(periods), VERSION, any(p.get("total_debt") is None for p in periods)))
    conn.commit()


def _company(cik):
    """SEC's figures of everything filed under a number."""
    try:
        return sec_get(FACTS_URL.format(cik), timeout=60).json()
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return {}  # company files no XBRL (e.g. many foreign issuers)
        raise


def fetch(cik):
    try:
        facts, old = _company(cik), renumbered.before(cik)
        if old:   # its years under an earlier number
            past = _company(old)
            if renumbered.same_books(facts, past):
                renumbered.add_facts(facts, past.get("facts") or {})
        return cik, facts, None
    except Exception as e:
        return cik, None, e


def companies_to_refresh(conn, lookback, backfill_limit):
    known = {r[0] for r in conn.execute(
        "SELECT DISTINCT cik FROM tickers WHERE active AND NOT is_etf AND cik IS NOT NULL")}
    todo = set()
    for day in sec_index.pending_days(conn, "financials", lookback):
        rows = sec_index.filings(day)
        if rows is None:
            if sec_index.missing_ok(day):
                sec_index.mark_done(conn, "financials", day)
            continue
        todo |= {cik for form, cik, _ in rows if form in REPORT_FORMS and cik in known}
        sec_index.mark_done(conn, "financials", day)
    never = [r[0] for r in conn.execute(
        """SELECT DISTINCT t.cik FROM tickers t LEFT JOIN sec_facts_state s ON s.cik = t.cik
           WHERE t.active AND NOT t.is_etf AND t.cik IS NOT NULL
             AND (s.cik IS NULL OR s.version < %s)
           ORDER BY t.cik""", (VERSION,))]
    return sorted(todo), never[:backfill_limit]


def run(conn, limit=None, ciks=None, lookback=10, backfill_limit=8000):
    if ciks is None:
        recent, backfill = companies_to_refresh(conn, lookback, backfill_limit)
        ciks = sorted(set(recent) | set(backfill))
        log(f"financials: {len(recent)} new filers, {len(backfill)} to backfill")
    if limit:
        ciks = ciks[:limit]
    sheets = {r[0]: {} for r in conn.execute("SELECT DISTINCT cik FROM balance_sheets_read WHERE cik = ANY(%s)", (ciks,))}
    for cik, day, *row in conn.execute("SELECT cik, period_end, total, long_term, adds_up, long_only, overnight FROM balance_debt WHERE cik = ANY(%s)", (ciks,)):
        sheets.setdefault(cik, {})[day] = tuple(row)
    done = failed = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        for cik, facts, err in ex.map(fetch, ciks):
            if err is not None:
                failed += 1
                log(f"  CIK {cik}: {type(err).__name__}: {err}")
                continue
            try:
                periods, fund, history = extract(facts, sheets.get(cik))
                save(conn, cik, periods, fund, history)
                done += 1
            except Exception as e:
                conn.rollback()
                failed += 1
                log(f"  CIK {cik}: parse failed: {type(e).__name__}: {e}")
            if done and done % 500 == 0:
                log(f"  {done}/{len(ciks)} companies")
    log(f"financials: {done} companies updated, {failed} failed")
    if ciks and failed > max(20, len(ciks) // 5):
        raise RuntimeError(f"{failed} of {len(ciks)} companies failed")
    return done
