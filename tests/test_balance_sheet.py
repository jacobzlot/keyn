"""What a company owes, added up from its own balance sheet (jobs/balance_sheet.owed), and how it is used."""
from datetime import date

from jobs import balance_sheet as B, financials as F

DAY = "2026-09-30"
END = date(2026, 9, 30)


def sheet(*lines, assets=1_000_000):
    """Balance sheet lines: (concept, label, figure) or (concept, label, [(axis, member, figure)])."""
    row = lambda c, l, v: {"concept": c if ":" in c else "us-gaap:" + c, "label": l,
                           "values": {} if isinstance(v, list) else {DAY: v}, "split": {DAY: v} if isinstance(v, list) else {}}
    return [row("Assets", "Total assets", assets), *[row(*x) for x in lines], row(B.END, "Total liabilities and equity", assets)]


def owed(*lines):
    return B.owed(sheet(*lines), DAY)[:2]


def test_a_total_that_also_holds_leases():       # DTE
    assert owed(("ShortTermBorrowings", "Short-term borrowings", 737), ("LiabilitiesCurrent", "", 5000), ("OtherLongTermDebtNoncurrent", "Mortgage bonds", 21942),
                ("JuniorSubordinatedLongTermNotes", "Junior subordinated debentures", 2987), ("FinanceLeaseLiabilityNoncurrent", "Finance leases", 10),
                ("LongTermDebtAndCapitalLeaseObligations", "Total", 24939)) == (25666, 24929)


def test_a_total_of_debt_and_leases_is_not_added():       # Flowers Foods
    assert owed(("LongTermDebtCurrent", "Current maturities", 0), ("LiabilitiesCurrent", "", 635), ("LongTermDebtNoncurrent", "Noncurrent long-term debt", 1675),
                ("OperatingLeaseLiabilityNoncurrent", "Operating leases", 257), ("flo:LongTermDebtAndRightOfUseLeaseLiabilities", "Total", 1932)) == (1675, 1675)


def test_debt_can_not_be_more_than_everything_owed():
    assert not B.adds_up(sheet(("LongTermDebt", "Notes", 300), ("Liabilities", "Total liabilities", 200)), DAY)


def test_debt_split_by_business():       # Ford: no total for the whole company
    parts = lambda a, b: [("Segments", "CompanyExcludingFordCredit", a), ("Segments", "FordCreditMember", b)]
    assert owed(("DebtCurrent", "Debt payable within one year", parts(4, 49)), ("LiabilitiesCurrent", "", 110),
                ("LongTermDebtAndCapitalLeaseObligations", "Long-term debt", parts(20, 90))) == (163, 110)


def test_lines_the_company_named_itself():       # Deere, Bloom Energy
    assert owed(("DebtCurrent", "Short-term borrowings", 15), ("SecuredDebt", "Short-term securitization borrowings", 5),
                ("de:LongTermDebtAndFinanceLeasesNoncurrent", "Long-term borrowings", 40)) == (60, 60)
    assert owed(("be:RecourseDebtExcludingRelatedParty", "Recourse debt", 24)) == (24, 24)


def test_a_total_and_its_parts_count_once():
    assert owed(("SeniorNotes", "Senior notes", 60), ("LoansPayable", "Term loan", 40), ("DebtLongtermAndShorttermCombinedAmount", "Total debt", 100)) == (100, 100)
    assert owed(("LongTermDebt", "Debt", 100), ("SeniorNotes", "Senior notes", 60), ("LoansPayable", "Term loan", 40)) == (100, 100)
    parts = [("A", "One", 60), ("A", "Two", 40), ("A", "Both", 100)]
    assert owed(("LongTermDebt", "Debt", parts)) == (100, 100)


def test_every_line_split_by_group():       # Textron
    part = lambda who, v: [("LegalEntityAxis", who, v)]
    assert owed(("LongTermDebtCurrent", "Current portion of long-term debt", part("Manufacturing", 3)),
                ("LongTermDebtNoncurrent", "Long-term debt", part("Manufacturing", 31)), ("LongTermDebt", "Debt", part("Finance", 4)))[0] == 38


def test_a_subsidiary_in_the_same_filing_is_not_added():       # Dominion and Virginia Electric
    assert owed(("LongTermDebt", "Long-term debt", 48), ("d:Other", "Long-term debt", [("LegalEntityAxis", "VirginiaElectric", 23)])) == (48, 48)


def test_the_printed_name_settles_a_wrong_tag():       # W. R. Berkley
    assert owed(("JuniorSubordinatedNotes", "Other liabilities", 17), ("OtherLiabilities", "Subordinated debentures", 10),
                ("wrb:SeniorNotesAndOtherDebt", "Senior notes and other debt", 18))[0] == 28
    assert owed(("DeferredTaxLiabilitiesOther", "Convertible senior notes, net of deferred financing costs", 145))[0] == 145       # CorMedix


def test_a_part_listed_apart_from_the_total():       # Regions: the home loan bank advances are inside short-term borrowings
    assert owed(("FederalHomeLoanBankAdvances", "FHLB advances", 40), ("ShortTermBorrowings", "Short-term borrowings", 45),
                ("LongTermDebt", "Long-term borrowings", 60), ("DebtAndCapitalLeaseObligations", "Total borrowed funds", 105))[0] == 105


def test_a_banks_total_that_holds_more_than_its_parts():       # First Merchants, Eastern Bankshares
    assert owed(("Deposits", "Deposits", 9000), ("FederalFundsPurchased", "Federal funds purchased", 99), ("FederalHomeLoanBankAdvances", "FHLB advances", 904),
                ("SubordinatedDebt", "Subordinated notes", 185), ("DebtLongtermAndShorttermCombinedAmount", "Total borrowings", 1188))[0] == 1089
    assert owed(("Deposits", "Deposits", 9000), ("FederalHomeLoanBankAdvances", "FHLB advances", 821), ("DebtLongtermAndShorttermCombinedAmount", "Total", 904))[0] == 904


def test_costs_are_taken_off():       # New Mountain
    lines = [("UnsecuredDebt", "Unsecured notes", 778), ("LineOfCredit", "Credit facility", 422), ("DeferredFinanceCostsNet", "Debt issuance costs", 15)]
    assert owed(*lines)[0] == owed(*lines, ("LongTermDebt", "Total debt", 1185))[0] == 1185


def test_a_sheet_without_a_liability_is_no_sheet():       # EVI Industries: not "no debt"
    assert B.owed([{"concept": "us-gaap:" + t, "label": t, "values": {DAY: 360_000_000}, "split": {}}
                   for t in ("Assets", "StockholdersEquity", "LiabilitiesAndStockholdersEquity")], DAY) is None


def test_mortgage_lenders():       # Finance of America, AG Mortgage, Claros, loanDepot
    assert owed(("SecuritiesLoanedOrSoldUnderAgreementsToRepurchaseFairValueDisclosure", "Nonrecourse debt, at fair value", 10866))[0] == 10866
    assert owed(("CollateralizedFinancings", "Collateralized financings", 6142))[0] == 6142
    assert owed(("cmtg:TermParticipationFacility", "Term participation facility", 212), ("ldi:LoansEligibleForRepurchaseLiability", "Liability for loans eligible for repurchase", 1505))[0] == 212
    assert owed(("edap:TradeAccountsPayableAndNotesPayableCurrent", "Trade accounts and notes payable", 11), ("x:PromissoryNote", "Unsecured promissory note", 19))[0] == 19


def test_notes_to_suppliers_are_not_debt():       # Li Auto, iQIYI
    assert owed(("AccountsAndNotesPayable", "Trade and notes payable", 5803), ("NotesPayableCurrent", "Accounts and notes payable (including amounts of the VIEs)", 951),
                ("ShortTermBorrowings", "Short-term borrowings", 889), ("NotesPayable", "Notes payable", 7))[0] == 896


def test_one_business_under_two_names():       # Caterpillar
    assert owed(("LongTermDebtNoncurrent", "Long-term debt due after one year", [("ProductOrServiceAxis", "FinancialProductsMember", 18787),
                 ("ProductOrServiceAxis", "FinancialServicesMember", 18787), ("ProductOrServiceAxis", "MachineryMember", 8564)]))[0] == 27351


def test_debt_backed_by_receivables():       # American Electric Power
    assert owed(("TransfersAccountedForAsSecuredBorrowingsAssociatedLiabilitiesCarryingAmount", "Short-term – Securitized Debt of Receivables", 900),
                ("ShortTermBankLoansAndNotesPayable", "Other Short-term Debt", 975), ("ShortTermBorrowings", "Short-Term Debt", 1875))[0] == 1875


def test_segment_parts_with_a_second_tag():       # Ford until 2025
    axis = "ConsolidationItemsAxis+StatementBusinessSegmentsAxis"
    debt = ("DebtCurrent", "Total debt payable within one year", [(axis, "OperatingSegmentsMember+CompanyExcludingFordCreditMember", 477),
                                                                  (axis, "OperatingSegmentsMember+FordCreditMember", 49192)])
    assert owed(debt)[0] == 49669


def test_the_parents_own_debt_is_not_added():       # Ameriprise
    axis = "ConsolidatedEntitiesAxis"
    assert owed(("LongTermDebt", "Long-term debt", [(axis, "ConsolidatedEntityExcludingVariableInterestEntitiesVIEMember", 3399),
                                                    (axis, "ParentCompanyMember", 3398), (axis, B.VIE, 2155)]))[0] == 5554


def test_the_parent_can_be_a_part():       # Ares
    axis = "ConsolidatedEntitiesAxis"
    assert owed(("LongTermDebt", "Debt", [(axis, "ParentCompanyMember", 4778), (axis, "ConsolidatedEntityExcludingVieMember", 900)]))[0] == 5678


def test_a_heading_does_not_end_the_check():       # KKR: every line after "Liabilities and Equity" went unchecked
    lines = sheet(("LiabilitiesAndStockholdersEquityAbstract", "Liabilities and Equity", []), ("LongTermDebt", "Debt obligations", [("A+B", "x+y", 530)]),
                  ("AccountsPayableCurrent", "Payables", 200), ("Liabilities", "Total liabilities", 730))
    assert not B.adds_up(lines, DAY)


def test_debt_left_out_does_not_count_as_found():       # Ares until 2022: its funds' loans
    lines = sheet(("LongTermDebt", "Debt", [("ConsolidatedEntitiesAxis", "ParentCompanyMember", 150)]), ("AccountsPayableCurrent", "Payables", 40),
                  ("ares:LoanObligations", "Loan obligations", [("LegalEntityAxis", "ConsolidatedFundsMember", 1066)]), ("Liabilities", "Total liabilities", 1256))
    assert not B.adds_up(lines, DAY)


def test_pieced_together_debt_must_fit_the_total():
    axis = "ConsolidationItemsAxis+StatementBusinessSegmentsAxis"
    debt = ("LongTermDebt", "Debt", [(axis, "OperatingSegmentsMember+A", 500), (axis, "OperatingSegmentsMember+B", 400)])
    assert B.adds_up(sheet(debt, ("AccountsPayableCurrent", "Payables", 100), ("Liabilities", "Total liabilities", 1000)), DAY)
    assert not B.adds_up(sheet(debt, ("AccountsPayableCurrent", "Payables", 400), ("Liabilities", "Total liabilities", 1000)), DAY)


def test_the_same_line_twice():       # American Water, First Commonwealth
    assert owed(("LongTermDebtNoncurrent", "Long-term debt", 13987), ("awk:LongTermDebtIncludesPreferredStock", "Long-term debt", 13990))[0] == 13987
    assert owed(("SubordinatedDebt", "Subordinated debentures", 122), ("LongTermDebtAndCapitalLeaseObligations", "Total long-term debt", 122))[0] == 122


def test_parts_from_the_notes_need_the_sheets_total():       # Carlyle Secured Lending
    debt = ("LineOfCredit", "Borrowings", [("CreditFacilityAxis", "One", 300), ("CreditFacilityAxis", "Two", 100)])
    assert B.adds_up(sheet(debt, ("Liabilities", "", 405)), DAY) and not B.adds_up(sheet(debt), DAY)


def test_what_is_not_borrowing():
    assert owed(("OperatingLeaseLiability", "Operating leases", 9), ("InterestPayableCurrent", "Accrued interest on debt", 9),
                ("x:CustomerNotes", "Notes receivable sold", 9), ("x:Royalty", "Liability from sale of future royalties, long-term debt", 9),
                ("x:DebtAndLiabilitiesOfVariableInterestEntities", "Liabilities of consolidated funds", 9),
                ("ShortTermBorrowings", "Structured accounts payable arrangements", 9),       # Mosaic: paying suppliers later
                ("AccountsPayableCurrent", "Accounts payable", 9)) == (0, 0)


def test_overnight_funding_is_not_debt_for_a_bank_but_is_for_a_mortgage_fund():
    repo = ("SecuritiesSoldUnderAgreementsToRepurchase", "Repurchase agreements", 50)
    assert owed(("Deposits", "Deposits", 500), repo, ("LongTermDebt", "Long-term debt", 30))[0] == 30
    assert owed(repo)[0] == 50


def test_a_day_the_sheet_does_not_cover():
    assert B.owed(sheet(), "2025-09-30") is None
    lines = sheet(("LongTermDebt", "Debt", 50), ("AccountsPayableCurrent", "Payables", 9), ("StockholdersEquity", "Equity", 9), ("Liabilities", "", 9))
    for x in lines[:1] + lines[-1:]:
        x["values"]["2025-09-30"] = 900_000        # only the totals, from a note: not "no debt"
    assert B.owed(lines, "2025-09-30") is None


def test_a_shell_says_nothing_about_the_business():       # set up for an offering, before the company is in it
    assert B.owed(sheet(assets=1), DAY) is None


def test_utility_sheets_list_equity_first():       # Atmos, American Water
    assert owed(("StockholdersEquity", "Equity", 400), ("LongTermDebtNoncurrent", "Long-term debt", 300), ("ShortTermBorrowings", "Short-term debt", 20),
                ("LongTermDebtCurrent", "Current maturities", 5), ("LiabilitiesCurrent", "Current liabilities", 90))[0] == 325


# --- how the financials job uses it

FACTS = {END: (100, 80), date(2026, 6, 30): (90, 70)}
ASSETS = {END: 1000}


def use(sheets, facts=FACTS, soon=0):
    debt = lambda d: facts.get(d, (None, None))
    debt.soon = lambda d: soon
    return F._verified(debt, {d: (*v, *(True, False, 0)[len(v) - 2:]) for d, v in sheets.items()}, ASSETS)


def test_overnight_funding_once_part_of_a_banks_debt():       # Wells Fargo until 2025
    at = use({END: (193, 175, True, False, 233), date(2025, 9, 30): (408, 178)})
    assert at(END) == (193, 175) and at(date(2025, 9, 30)) == (None, None)
    lines = sheet(("Deposits", "Deposits", 1300), ("SecuritiesSoldUnderAgreementsToRepurchase", "Securities sold under agreements to repurchase", 233), ("ShortTermBorrowings", "Short-term borrowings", 18))
    assert B.overnight(lines, DAY) == 233 and B.owed(lines, DAY)[0] == 18


def test_the_sheet_wins():
    assert use({END: (163, 110)})(END) == (163, 110)
    assert use({END: (0, 0)}, {END: (50, 50)})(END) == (0, 0)


def test_other_dates_show_only_if_the_two_agree():
    assert use({END: (101, 80)})(date(2026, 6, 30)) == (90, 70)
    assert use({END: (163, 110)})(date(2026, 6, 30)) == (None, None)
    assert use({END: (163, 110)}, {})(date(2026, 6, 30)) == (None, None)


def test_debt_due_soon_that_only_the_notes_give():       # Amazon: inside accrued expenses
    assert use({END: (173, 173, True, True)}, soon=7)(END) == (180, 173)
    assert use({END: (173, 173, True, True)}, soon=175)(END) == (173, 173)       # Neogen: the same debt again
    lines = lambda *soon: sheet(*soon, ("LiabilitiesCurrent", "", 90), ("LongTermDebtNoncurrent", "Long-term debt", 173))
    assert B.long_only(lines(), DAY)
    assert not B.long_only(lines(("LongTermDebtCurrent", "Current maturities", 0)), DAY)       # stated as none
    assert not B.long_only(sheet(("LongTermDebt", "Debt", 173)), DAY)       # no such parts


def test_a_sheet_with_a_line_missing_shows_nothing():
    assert use({END: (101, 80, False, False)})(END) == (None, None)       # NHP: the other source misses the same line
    assert use({END: (101, 80, False, False)})(date(2026, 6, 30)) == (None, None)
    assert use({END: (163, 110, False, False)})(END) == (None, None)


def test_no_sheet_to_check_with():       # NetEase: companyfacts reads 0
    assert use({})(END) == (None, None)
    assert F._verified("not read yet", None, ASSETS) == "not read yet"


def test_a_fund_ends_in_net_assets():       # Prospect Capital
    lines = sheet(("LineOfCredit", "Credit facility", 80), ("Liabilities", "Total liabilities", 90))
    lines[-1]["concept"] = "us-gaap:AssetsNet"
    assert B.owed(lines, DAY)[0] == 80


XBRL = """<xbrl xmlns:g="http://fasb.org/us-gaap/2026" xmlns:d="http://xbrl.org/2006/xbrldi">
<context id="now"><period><instant>2026-09-30</instant></period></context>
<context id="part"><entity><segment><d:typedMember dimension="g:YearAxis"><x>2027</x></d:typedMember></segment></entity><period><instant>2026-09-30</instant></period></context>
<unit id="usd"><measure>iso4217:USD</measure></unit><unit id="cny"><measure>iso4217:CNY</measure></unit>
<g:Assets contextRef="now" unitRef="cny">7000000</g:Assets><g:Assets contextRef="now" unitRef="usd">1000000</g:Assets>
<g:LongTermDebt contextRef="now" unitRef="cny">700</g:LongTermDebt><g:LongTermDebt contextRef="now" unitRef="usd">100</g:LongTermDebt>
<g:LongTermDebt contextRef="part" unitRef="usd">9</g:LongTermDebt>
<g:LiabilitiesAndStockholdersEquity contextRef="now" unitRef="usd">1000000</g:LiabilitiesAndStockholdersEquity></xbrl>"""
PRE = """<linkbase xmlns:l="http://www.w3.org/1999/xlink"><presentationLink l:role="http://x/BalanceSheet">
<loc l:label="a" l:href="s.xsd#us-gaap_Assets"/><loc l:label="b" l:href="s.xsd#us-gaap_LongTermDebt"/>
<loc l:label="c" l:href="s.xsd#us-gaap_LiabilitiesAndStockholdersEquity"/><loc l:label="r" l:href="s.xsd#us-gaap_StatementAbstract"/>
<presentationArc l:from="r" l:to="a" order="1"/><presentationArc l:from="r" l:to="b" order="2"/><presentationArc l:from="r" l:to="c" order="3"/>
</presentationLink></linkbase>"""


def test_reading_a_filing_takes_dollars_and_whole_lines_only():
    lines = B.read(XBRL.encode(), PRE.encode(), None, END)
    assert B.owed(lines, DAY)[0] == 100


def test_a_missing_line_is_noticed():
    lines = lambda total: sheet(("AccountsPayableCurrent", "", 20), ("DebtCurrent", "", 10), ("LiabilitiesCurrent", "", 30),
                                ("LongTermDebtNoncurrent", "", 50), ("DeferredTax", "", 5), ("LiabilitiesNoncurrent", "", 55), ("Liabilities", "", total))
    assert B.adds_up(lines(85), DAY) and not B.adds_up(lines(120), DAY)
    empty = lambda c, label: {"concept": "x:" + c, "label": label, "values": {}, "split": {}}
    short = lines(120)
    assert B.adds_up(short[:2] + [empty("Derivatives", "Derivative liabilities")] + short[2:], DAY)       # not debt
    assert not B.adds_up(short[:2] + [empty("TermLoan", "Term loan")] + short[2:], DAY)


def test_older_reports_are_the_periods_shown():
    today = date.today()
    q = [(str(i), "10-K" if i % 4 == 0 else "10-Q", "", date.fromordinal(today.toordinal() - 91 * i).isoformat()) for i in range(40)]
    got = B.past(q)
    assert sum(r[1] == "10-Q" for r in got) == 9 and sum(r[1] == "10-K" for r in got) == 7


def test_older_reports_of_a_company_with_many_filings(monkeypatch):       # Goldman Sachs: a thousand filings in weeks
    page = lambda forms, day: {"accessionNumber": [f"{day}-{i}" for i in range(len(forms))], "form": forms, "filingDate": [day] * len(forms),
                               "reportDate": [day] * len(forms), "isXBRL": [1] * len(forms)}
    old = lambda k: (B.date.today() - B.timedelta(days=k)).isoformat()
    got = {"CIK": {"filings": {"recent": page(["424B2", "10-Q"], old(30)),
                               "files": [{"name": "p1", "filingTo": old(60)}, {"name": "p2", "filingTo": old(5000)}]}},
           "p1": page(["10-K", "8-K"], old(200))}
    asked = []

    class R:
        def __init__(self, url): self.url = url
        def json(self): return got["CIK" if "CIK" in self.url else self.url.rsplit("/", 1)[1]]
    monkeypatch.setattr(B, "sec_get", lambda url, **k: asked.append(url) or R(url))
    assert [r[1] for r in B.filings(886982)] == ["10-Q"] and len(asked) == 1
    assert [r[1] for r in B.filings(886982, 60)] == ["10-Q", "10-K"]


def test_a_share_class_above_the_sheet_does_not_end_the_check():       # NHP, Ford's older reports
    top = {"concept": "us-gaap:CommonStockMember", "label": "Common stock", "values": {}, "split": {}}
    short = [("SecuredDebt", "Secured debt", 250), ("LineOfCredit", "Credit line", [("A+B", "X+Y", 305), ("A+B", "X+Z", 297)]), ("Liabilities", "", 990)]
    whole = [("SecuredDebt", "Secured debt", 900), ("AccountsPayableCurrent", "Payables", 90), ("Liabilities", "", 990)]
    assert not B.adds_up([top] + sheet(*short), DAY)
    assert B.adds_up([top] + sheet(*whole), DAY)


def test_headings_are_not_lines():
    pre = PRE.replace('</presentationLink>', '<loc l:label="m" l:href="s.xsd#us-gaap_CommonStockMember"/><presentationArc l:from="r" l:to="m" order="0"/></presentationLink>')
    got = lambda p: [x["concept"] for x in B.read(XBRL.encode(), p.encode(), None, END)]
    assert "CommonStockMember" in pre and got(pre) == got(PRE)


def test_reading_reports_once_more(monkeypatch):
    monkeypatch.setattr(B, "filings", lambda cik, n=1: [(a, "10-Q", "2026-11-01", DAY) for a in "abc"])
    monkeypatch.setattr(B, "sheet", lambda cik, r: {"accession": r[0]})
    assert B.fetch((1, False, (), ["b", "gone"])) == (1, False, [("b", {"accession": "b"}), ("gone", None)], None)


def test_a_damaged_file_counts_as_unreadable(monkeypatch):       # Brookfield Business
    def broken(cik, r): raise B.ET.ParseError("not well-formed")
    monkeypatch.setattr(B, "filings", lambda cik, n=1: [("a", "40-F", "2026-03-01", "2025-12-31")])
    monkeypatch.setattr(B, "sheet", broken)
    assert B.fetch((1, False, ())) == (1, False, [("a", None)], None)
