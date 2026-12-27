"""
What a company owes, read from the balance sheet in its own filing.

SEC's companyfacts (financials job) leaves out figures a company only gives split by business (Ford and Ford
Credit) and lines it named itself (Deere), so debt can't always be read there. The filing has both: its
presentation file lists the balance sheet's lines in order, its instance the figures.

  sheet(cik) -> {"accession", "form", "filed", "end", "lines": [...]}   the newest quarterly or annual report, dollar figures
  owed(lines, day) -> (all it has borrowed, the part due after a year, [(line, figure)]) or None

run() reads every company's newest report once, then those of the companies that file, and stores what they owed
(balance_debt). The financials job takes debt from there. A company whose companyfacts debt doesn't match its own
sheets also gets its older reports read, a few hundred companies a night: until then those periods show no debt.

Leases aren't counted, except where a company only gives one figure for both. Deposits, and the overnight
repurchase agreements banks and brokers fund their trading with, aren't either.
"""
import json
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import requests

from jobs.business import ARCHIVE, SUBMISSIONS, _local, _parse_instance, labels
from jobs import sec_index
from jobs.common import log, sec_get

ANNUAL = ("10-K", "10-KT", "20-F", "40-F")
FORMS = ("10-Q", "10-QT", *ANNUAL)
PAGES = "https://data.sec.gov/submissions/{}"       # a company's older filings
PAST_YEARS = 6
XL = "{http://www.w3.org/1999/xlink}"
END = "LiabilitiesAndStockholdersEquity"
FUND_END = "AssetsNet"      # a fund's sheet ends in net assets

# A line is debt by the name of its concept, or else by its label (lines a company named itself)
NAMED = re.compile(
    r"Debt|Borrowing|NotesPayable|LoansPayable|CommercialPaper|Lines?OfCredit|ConvertibleNotes|SeniorNotes|NotesAndLoans"
    r"|FederalHomeLoanBank|JuniorSubordinated|MortgageLoansOnRealEstate|Debenture|LongTermNotes|FinancingObligation|NotesIssued"
    r"|BankOverdraft|FloorPlan|Warehouse|SecuritizationNotes|SecuredFinancing", re.I)
LABEL = re.compile(
    r"\bdebts?\b|borrowing|notes? payable|\bloans?\b|commercial paper|credit (?:facilit|agreement|line)|lines? of credit|revolv"
    r"|convertible|mortgages?\b|debenture|\bnotes\b(?! \d)|senior (?:secured |unsecured )?note|\bbonds?\b|federal home loan|fhlb"
    r"|advances from (?:the )?(?:federal|fhlb|affiliate|related|parent)|securitiz|warehouse|floor ?plan|indebtedness|promissory note|match funded|participation facilit|financing (?:obligation|liabilit)|(?:inventory|product|construction) financ|^financing agreements?\b|hmbs|asset.backed|term facility"
    r"|capital securities", re.I)
REPO = re.compile(r"repurchase agreement|agreements? to repurchase|federal ?funds|AgreementsToRepurchase|AgreementToRepurchase|Collateralized ?Financings", re.I)
NOT_CONCEPT = re.compile(
    r"Equity|AccumulatedOther|AvailableForSale|^Liabilities|Capitalization|OtherThanLongtermDebt|PreferredStock|ConvertiblePreferred|RepurchaseRight|RepurchaseObligation"
    r"|TransfersAccountedForAsSecured|DebtExcludingSecured|AffordableHousing|Royalt|DebtAndLiabilitiesOf|ObligationToReturn|InterestPayable|Derivative|Warrant|Receivable|Deposits|LiabilitiesHeldForSale|Discontinued"
    r"|DisposalGroup|DeferredT|SoldNotYetPurchased|AccountsNotesAnd|AccountsPayableAndNotes|TroubledDebt|LoansEligible|SecuritiesLoaned")
NOT_LABEL = re.compile(
    r"receivable|deposit|interest (?:payable|on)|accrued interest|derivative|warrant|preferred|forward|swap|held for sale|discontinued"
    r"|deferred|commitment|guarant|reserve|allowance|premium|loans? sold|escrow|participation(?! facilit)|servic|tax|settlement of|customer|embedded"
    r"|unfunded|funds withheld|insurance|not yet purchased|sold,? not|sold short|loan owners|debt securities|lending agree|securities loaned|trade notes"
    r"|bank acceptance|royalt|notes and accounts|loans eligible|contingent loan|revenue interest|accounts and notes", re.I)
OTHER = re.compile(r"Other(?!Long|Short|Notes|Loans|Borrow)|Accrued|AccountsPay")
# where the printed name plainly says one thing and the concept another, the name is right (W. R. Berkley swapped two)
PLAIN_NOT = re.compile(r"(?:trade|accounts?)(?: accounts?)? (?:and|&) (?:notes|bills) payables?\b|notes payables\b|(?:total )?(?:other (?:long.term |non.?current |current )?liabilities|liabilities from investment contracts|policyholder[\w ]*|accounts payable\W+floor plan|accounts payable|(?:structured|supplier|supply chain)[\w ]*(?:payable|financ)[\w ]*|accrued (?:expenses|liabilities))\W*$|.*royalt", re.I)
PLAIN = re.compile(r"(?:subordinated (?:debentures|notes|debt)|(?:long|short).term (?:debt|borrowings)|(?:convertible )?senior notes|convertible notes|non-?recourse debt"
                   r"|notes payable|borrowings)\b(?!.*(?:receivable|interest|lease|warrant|equity|tax))", re.I)
# breakdowns a sheet itself is split by; one by loan or lender comes from the notes and may be incomplete
SPLITS = re.compile(r"Segment|RecourseStatus|ProductOrService|BusinessGroup|ConsolidatedEntities|ConsolidationItems|RelatedParty|LegalEntity|CounterpartyName")
PARENT = "ParentCompanyMember"
VIE = "VariableInterestEntityPrimaryBeneficiaryMember"      # the part owed by funds it only runs or controls
COSTS = re.compile(r"(?:Unamortized|DebtInstrumentUnamortized|DeferredFinanceCosts|DeferredDebt|Debt(?:Issuance|Financing)Costs)")   # taken off the debt
TOTAL = ("DebtAndCapitalLeaseObligations", "DebtLongtermAndShorttermCombinedAmount")
FUNDED = re.compile(r"^Deposits|DepositLiabilities|PayablesToCustomers|SecuritiesLoaned|BrokeragePayables")   # a bank or broker
SHELL = 10_000   # dollars of assets: a company set up for an offering, whose business isn't in it yet
HEADING = re.compile(r"(?:Table|LineItems|Axis|Domain|Member)$")   # what a sheet is split by, named above its lines (NHP's share classes)
SHORT = 0.03     # liabilities may exceed the lines read by this share


def filings(cik, n=1):
    """The newest n quarterly or annual reports: [(accession, form, filed, period end)]."""
    try:
        sub = sec_get(SUBMISSIONS.format(cik), timeout=30).json().get("filings") or {}
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return []
        raise
    out = _reports(sub.get("recent") or {})
    since = (date.today() - timedelta(days=366 * PAST_YEARS)).isoformat()
    for p in sub.get("files") or []:       # the first list holds 1,000 filings or a year: weeks of a big bank's
        if len(out) >= n or p.get("filingTo", "") < since:
            break
        out += _reports(sec_get(PAGES.format(p["name"]), timeout=30).json())
    return out[:n]


def _reports(r):
    return [(r["accessionNumber"][i], f, r["filingDate"][i], r["reportDate"][i])
            for i, f in enumerate(r.get("form") or []) if f in FORMS and r["isXBRL"][i]]


def order(pre_bytes):
    """The balance sheet's lines in order, from the presentation file: [(concept with prefix, label role)].
    The statement is the first list that ends in total liabilities and equity and isn't a note about it."""
    best = None
    for link in ET.fromstring(pre_bytes).iter():
        if _local(link.tag) != "presentationLink":
            continue
        loc, kids, tops = {}, {}, set()
        for el in link:
            t = _local(el.tag)
            if t == "loc":
                loc[el.get(XL + "label")] = el.get(XL + "href", "").split("#", 1)[-1].replace("_", ":", 1)
            elif t == "presentationArc" and el.get("use") != "prohibited":
                kids.setdefault(el.get(XL + "from"), []).append(
                    (float(el.get("order") or 0), el.get(XL + "to"), (el.get("preferredLabel") or "").rsplit("/", 1)[-1]))
                tops.add(el.get(XL + "to"))
        tags = {c.split(":", 1)[-1] for c in loc.values()}
        if END not in tags and not {"Assets", "Liabilities", FUND_END} <= tags:
            continue
        out, seen = [], set()

        def walk(node, role):
            if node in seen:
                return
            seen.add(node)
            out.append((loc.get(node, ""), role))
            for _, kid, r in sorted(kids.get(node, []), key=lambda x: x[0]):
                walk(kid, r)
        for node in kids:
            if node not in tops:
                walk(node, "")
        role = link.get(XL + "role", "").lower()
        rank = (END not in tags, "detail" in role or "parent" in role or "condensedfinancialinformation" in role)
        if best is None or rank < best[0]:
            best = (rank, out)
    return best[1] if best else []


def read(inst_bytes, pre_bytes, lab_bytes, end):
    """[{concept, label, values: {date: figure}, split: {date: [(axis, member, figure)]}}] in the sheet's order.
    split only for a line the sheet doesn't total (an axis like "A+B": split two ways at once)."""
    contexts, units, facts = _parse_instance(inst_bytes, typed=True)
    names = labels(lab_bytes) if lab_bytes else {}
    rows = order(pre_bytes)
    want = {c.split(":", 1)[-1] for c, _ in rows}
    whole, split = {}, {}
    for tag, ctx, unit, v in facts:
        if tag not in want or ctx not in contexts or units.get(unit) != "USD":      # foreign companies often give both
            continue
        start, at, dims = contexts[ctx]
        if start or any(m.startswith("typed:") for _, m in dims):
            continue
        day = at.isoformat()
        if not dims:      # the first is the statement's own: notes repeat it, some rounded
            whole.setdefault(tag, {}).setdefault(day, v)
        else:
            key = ("+".join(a for a, _ in dims), "+".join(m.split(":")[-1] for _, m in dims))
            split.setdefault(tag, {}).setdefault(day, {}).setdefault(key, v)
    out = []
    for c, _ in rows:
        tag = c.split(":", 1)[-1]
        parts = {d: [(a, m, v) for (a, m), v in sorted(x.items())] for d, x in split.get(tag, {}).items()
                 if d not in whole.get(tag, {})}
        if c and not HEADING.search(tag):
            out.append({"concept": c, "label": names.get(c) or tag, "values": whole.get(tag, {}), "split": parts})      # neither: no figure for the whole line
    return out


def sheet(cik, filing=None):
    filing = filing or next(iter(filings(cik)), None)
    if not filing:
        return None
    acc, form, filed, end = filing
    base = dict(cik=cik, acc=acc.replace("-", ""))
    idx = sec_get(ARCHIVE.format(name="index.json", **base), timeout=30).json()
    files = [x["name"] for x in idx["directory"]["item"]]
    inst = next((f for f in files if f.endswith("_htm.xml")), None) or next(
        (f for f in files if f.endswith(".xml") and not re.search(r"_(cal|def|lab|pre)\.xml$|FilingSummary", f)), None)
    # newer filings carry both lists inside their schema file
    pre, lab = (next((f for f in files if f.endswith(x)), None) or next((f for f in files if f.endswith(".xsd")), None)
                for x in ("_pre.xml", "_lab.xml"))
    if not inst or not pre:
        return None
    got = {name: sec_get(ARCHIVE.format(name=name, **base), timeout=60).content for name in {inst, pre, lab} if name}
    return {"accession": acc, "form": form, "filed": filed, "end": end,
            "lines": read(got[inst], got[pre], got.get(lab), date.fromisoformat(end))}


def _same(a, b):
    """The same amount, but for rounding in the unit the sheet is in: a line that equals its neighbours is their total."""
    unit = next((u for u in (1e6, 1e5, 1e3) if a % u == b % u == 0), 1)
    return abs(a - b) <= 3 * unit


def _figure(line, day, entities=False, vie_apart=False):
    """The line's figure, or the sum of its parts where the sheet gives no total. Parts by legal entity count
    only if asked: they're mostly a subsidiary that files along with its parent (Dominion), whose lines hold them already."""
    if day in line["values"]:
        return line["values"][day]
    given = line["split"].get(day) or ()
    return _sum(given, entities, vie_apart) or _sum([_plain(*p) for p in given], entities, vie_apart)


def _sum(parts, entities, vie_apart):
    axes = {}
    who = {m: v for a, m, v in parts if a == "ConsolidatedEntitiesAxis"}
    again = set()
    if any(m != PARENT and abs(v - who.get(PARENT, 0)) < 0.02 * v for m, v in who.items()):
        again.add(PARENT)        # the parent's own debt is in there (Ameriprise); with Ares it's a part of its own
    if any(m != VIE and re.search("VariableInterestEntit.*Primar", m) for m in who):
        again.add(VIE)           # AIG gave them twice
    parts = [p for p in parts if p[0] != "ConsolidatedEntitiesAxis" or p[1] not in again]
    for axis, member, v in parts:
        if "+" in axis or axis.startswith("FairValue") or axis == "LegalEntityAxis" and not entities or member == VIE and vie_apart:
            continue
        axes.setdefault(axis, []).append(v)
    best = 0
    for axis, vs in axes.items():
        if SPLITS.search(axis):
            vs = list(dict.fromkeys(vs))      # the same business under two names (Caterpillar's annual report)
        total = sum(vs)
        if len(vs) > 2 and _same(total, 2 * max(vs)):
            total = max(vs)      # one of the parts is the total of the others
        best = max(best, total)
    return best


def _plain(axis, member, v):
    """Without the tag that only says "a segment, before eliminations" (Ford's older reports: that and Ford Credit)."""
    if axis.count("+") != member.count("+"):
        return axis, member, v
    pairs = [(a, m) for a, m in zip(axis.split("+"), member.split("+")) if (a, m.split(":")[-1]) != ("ConsolidationItemsAxis", "OperatingSegmentsMember")]
    return ("+".join(a for a, _ in pairs), "+".join(m for _, m in pairs), v) if pairs and "+" in axis else (axis, member, v)


def _is_debt(line, bank):
    tag, label = line["concept"].split(":")[-1], line["label"]
    if PLAIN.match(label) and (not REPO.search(tag) or "recourse" in label.lower()):
        return True
    if re.search("securitized debt", label, re.I):       # also "of receivables" (AEP)
        return True
    if NOT_CONCEPT.search(tag) or PLAIN_NOT.match(label):
        return False
    if REPO.search(tag) or REPO.search(label):
        return not bank
    if re.search("lease", tag + label, re.I) and not re.search("debt|borrow|note|loan", tag + label, re.I):
        return False
    if NAMED.search(tag):
        return True
    plain = re.sub(r"\(.*|,? (?:net|less|including|excluding)\b.*", "", label)      # "Notes (net of deferred costs)" are notes
    return bool(LABEL.search(plain)) and not OTHER.match(tag) and not NOT_LABEL.search(plain)


def owed(lines, day):
    """What the company had borrowed on `day` ("2026-09-30"). None if the sheet has no figures for that day."""
    o = _owed(lines, day)
    return _owed(lines, day, True) if o and not o[0] else o      # Textron gives every line split by group


def _owed(lines, day, entities=False):
    ends = (":Assets", ":" + (END if any(x["concept"].endswith(":" + END) for x in lines) else FUND_END))
    filled = lambda d: sum(d in x["values"] or d in x["split"] for x in lines)
    filled_line = lambda x: day in x["values"] or day in x["split"]
    if max((x["values"].get(day) or 0 for x in lines if x["concept"].endswith(ends)), default=0) < SHELL \
            or not any(filled_line(x) and not re.search("Assets|Equity|CommonStock|RetainedEarnings", x["concept"]) for x in lines) \
            or filled(day) < 0.6 * max(filled(d) for x in lines for d in x["values"]):
        return None      # a few figures of another day come from the notes: that's no balance sheet; nor is one without a liability
    found, on, seen, aside, last = [], False, set(), 0, ""
    alone = lambda x: [m for a, m, _ in x["split"].get(day) or () if a == "ConsolidatedEntitiesAxis"]
    # Corebridge gives those funds' debt on a line of its own, and again as a part of the main one
    vie_apart = any(_is_debt(x, False) and len(alone(x)) == 1 and alone(x) != [VIE] and "Exclud" not in alone(x)[0] for x in lines)
    bank = any(FUNDED.search(x["concept"].split(":")[-1]) for x in lines)
    later = not any(x["concept"].endswith(":LiabilitiesCurrent") and day in x["values"] for x in lines)   # no such split: all of it
    for x in lines:
        tag = x["concept"].split(":")[-1]
        if tag == "Assets":
            on = True
        elif tag == "LiabilitiesCurrent":
            later, aside = True, 0
        elif tag in (END, FUND_END) and on:
            break
        elif on and tag not in seen and _is_debt(x, bank):
            seen.add(tag)
            v = _figure(x, day, entities, vie_apart)
            if v and COSTS.match(tag):
                v = -abs(v) if found else 0
            if not v or "FaceAmount" in tag and day not in x["values"]:
                continue
            if found and v == found[-1][1] and day not in x["values"]:
                continue             # the line above again, by its parts (DTE)
            part = sum(f[1] for f in found if f[2] == later)
            if aside and part and _same(part + aside, v):
                continue             # a total of the debt and what isn't counted here (Flowers Foods' leases, a bank's repurchase agreements)
            if found and later == found[-1][2] and (v == found[-1][1] and tag.startswith(("LongTermDebtAndCapitalLease", *TOTAL))
                                                    or tag[:12] == "LongTermDebt" == last[:12] and abs(v - found[-1][1]) < 0.001 * v):
                continue             # the line above again (American Water's, with $3M of preferred stock)
            if bank and tag.startswith(TOTAL) and v >= sum(f[1] for f in found):      # a bank's total, some parts left out here
                found = []
            for j in range(len(found) - 2, -1, -1):      # the total of the lines just above it
                run = sum(f[1] for f in found[j:])
                # DTE's total also holds a few finance leases
                if _same(run, v) or "Lease" in tag and 0 < v - run < 0.01 * v and all(f[2] == later for f in found[j:]):
                    del found[0 if tag.startswith(TOTAL) else j:]
                    break
            found.append((x["label"], v, later))
            last = tag
        elif on and tag not in seen and (re.search("Lease.*Liabilit|LeaseObligation", tag) or REPO.search(tag)):
            seen.add(tag)
            aside += _figure(x, day, entities) or 0
    for j, (_, v, _) in enumerate(found):                # or of the lines just below it
        run = 0
        for n in range(j + 1, len(found)):
            run += found[n][1]
            if n - j >= 2 and _same(run, v):
                del found[j + 1:n + 1]
                break
        else:
            continue
        break
    return sum(f[1] for f in found), sum(f[1] for f in found if f[2]), [f[:2] for f in found]


def long_only(lines, day):
    """True if the sheet parts what is due within a year from the rest and has debt lines only in the rest: what's due
    soon is then inside another line (Amazon's accrued expenses) and only the notes give it."""
    split = next((i for i, x in enumerate(lines) if x["concept"].endswith(":LiabilitiesCurrent") and day in x["values"]), None)
    start = next((i for i, x in enumerate(lines) if x["concept"].endswith(":Assets")), 0)
    o = owed(lines, day)
    return bool(split and o and o[0] and o[0] == o[1] and not any(_is_debt(x, False) for x in lines[start:split]))


def overnight(lines, day):
    """What owed() leaves out for a bank or broker: its repurchase agreements and overnight loans."""
    if not any(FUNDED.search(x["concept"].split(":")[-1]) for x in lines):
        return 0
    seen = {x["concept"]: _figure(x, day) for x in lines if REPO.search(x["concept"].split(":")[-1] + " " + x["label"])
            and not re.search("Asset|Resell|Receivable|resell", x["concept"] + x["label"])}
    return max(seen.values(), default=0)


def adds_up(lines, day):
    """False if the debt comes to more than all the company owes, or if the lines read come to clearly less than the sheet's own total (current) liabilities and the line that is
    missing may be debt: it's named like debt, or it can't be told which one it is."""
    o = owed(lines, day)
    all_owed = next((x["values"][day] for x in lines if x["concept"].endswith(":Liabilities") and day in x["values"]), None)
    if o and all_owed is not None and o[0] > all_owed * 1.005:
        return False
    # parts from the notes count only where the sheet's total bears them out
    sure = not any(_is_debt(x, False) and day not in x["values"] and _figure(x, day) and not any(
        SPLITS.search(a) for a, _, _ in x["split"][day]) for x in lines)
    pieced = any(_is_debt(x, False) and day not in x["values"] and not _sum(x["split"].get(day) or (), True, False)
                 and _figure(x, day, True) for x in lines)
    both = not (_owed(lines, day) or (0,))[0]
    parts, plain, blank, on = [], 0, [], False
    for x in lines:
        tag = x["concept"].split(":")[-1]
        if tag == "Assets":
            on = True
        elif tag.endswith("Abstract"):
            continue
        elif on and (tag in (END, FUND_END) or re.search("StockholdersEquity|CommonStock", tag)):
            return sure          # equity listed first, or no total to compare with
        elif on:
            v = _figure(x, day, both or not _is_debt(x, False))      # debt just as owed() counted it
            if tag in ("Liabilities", "LiabilitiesCurrent"):
                if v and pieced and sum(parts) > (1 + SHORT) * v:
                    return False         # something was counted twice
                if v and min(v - sum(parts), abs(v - plain)) > SHORT * v:
                    return sure and bool(blank) and not any(_is_debt(b, False) for b in blank)
                if tag == "Liabilities":
                    return True
                parts, plain = [v or 0], v or 0
                continue
            if day not in x["values"] and not v and not re.search("Abstract|LineItems|Axis|Domain|Member|Table", tag):
                blank.append(x)
            plain += v or 0
            for j in range(len(parts) - 1):
                if v and _same(sum(parts[j:]), v):      # a subtotal
                    del parts[j:]
                    break
            parts.append(v or 0)
    return sure


NONE, PAST = "none", "past"      # markers in balance_sheets_read: no report at all / older reports read
GAPS_A_NIGHT = 400
AGAIN_A_NIGHT = 5000      # sheets, about an hour


def store(conn, cik, got):
    """Saves what one filing's sheet shows for each of its dates; the newest filing wins, as it may restate."""
    new = False
    for day in sorted({d for x in got["lines"] for d in x["values"]}):
        o = owed(got["lines"], day)
        if o is None:
            continue
        new = True
        conn.execute("""INSERT INTO balance_debt (cik, period_end, total, long_term, adds_up, long_only, overnight, lines, accession, filed)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (cik, period_end) DO UPDATE SET total = EXCLUDED.total, long_term = EXCLUDED.long_term,
                          adds_up = EXCLUDED.adds_up, long_only = EXCLUDED.long_only, overnight = EXCLUDED.overnight, lines = EXCLUDED.lines, accession = EXCLUDED.accession, filed = EXCLUDED.filed
                        WHERE balance_debt.filed <= EXCLUDED.filed""",
                     (cik, day, o[0], o[1], adds_up(got["lines"], day), long_only(got["lines"], day), overnight(got["lines"], day),
                      json.dumps([[n[:120], v] for n, v in o[2]]), got["accession"], got["filed"]))
    return new


def past(reports):
    """The reports that hold the periods the site shows: six annual reports and twelve quarters."""
    since = (date.today() - timedelta(days=366 * PAST_YEARS)).isoformat()
    return [r for i, r in enumerate(reports) if r[3] >= since and (r[1] in ANNUAL or i < 12)]


def fetch(job):
    """(cik, whether to read the older reports, accessions read before) -> (cik, older, [(accession, sheet or None)], error)
    With a fourth item, the accessions to read once more, only those are read."""
    cik, older, seen, *again = job
    out = []
    try:
        if again:
            left = dict.fromkeys(again[0])         # one that can't be found any more counts as unreadable
            for r in filings(cik, 60):
                if r[0] in left:
                    left.pop(r[0])
                    try:
                        out.append((r[0], sheet(cik, r)))
                    except ET.ParseError:
                        out.append((r[0], None))
            return cik, older, out + list(left.items()), None
        reports = filings(cik, 60) if older else filings(cik)
        for r in past(reports) if older else reports:
            if r[0] not in seen:
                try:
                    out.append((r[0], sheet(cik, r)))
                except ET.ParseError:          # a damaged file stays damaged
                    out.append((r[0], None))
        return cik, older, out or ([] if reports else [(NONE, None)]), None
    except Exception as e:
        return cik, older, out, e


def recheck(conn, known):
    """Jobs for the reports to read once more: every company's newest first, then the older ones, the largest first."""
    rank = {c: i for i, c in enumerate(known)}
    newest, older = {}, {}
    for cik, acc, last in conn.execute(
            """SELECT r.cik, r.accession, EXISTS (SELECT 1 FROM balance_debt b WHERE b.cik = r.cik AND b.accession = r.accession
                 AND b.period_end = (SELECT max(period_end) FROM balance_debt WHERE cik = r.cik))
               FROM balance_sheets_read r WHERE r.again ORDER BY 2 DESC"""):
        (newest if last else older).setdefault(cik, []).append(acc)
    jobs, n = [], 0
    for group in (newest, older):
        for cik in sorted(group, key=lambda c: rank.get(c, len(rank))):
            if n < AGAIN_A_NIGHT:
                jobs.append((cik, False, (), group[cik]))
                n += len(group[cik])
    return jobs


def run(conn, ciks=None, lookback=10, limit=None):
    known = [r[0] for r in conn.execute(
        """SELECT t.cik FROM tickers t LEFT JOIN quotes q ON q.symbol = t.symbol
           WHERE t.active AND NOT t.is_etf AND t.cik IS NOT NULL GROUP BY t.cik ORDER BY max(q.market_cap) DESC NULLS LAST""")]
    seen = {}
    for cik, acc in conn.execute("SELECT cik, accession FROM balance_sheets_read"):
        seen.setdefault(cik, set()).add(acc)
    days, filed = [], set()
    if ciks is None:
        for day in sec_index.pending_days(conn, "balance_sheet", lookback):
            rows = sec_index.filings(day)
            if rows is not None:
                filed |= {cik for form, cik, _ in rows if form in FORMS}
            if rows is not None or sec_index.missing_ok(day):
                days.append(day)
        gaps = {r[0] for r in conn.execute("SELECT cik FROM sec_facts_state WHERE debt_gaps")}
        newest = [c for c in known if c in filed or c not in seen]
        older = [c for c in known if c in gaps and c in seen and PAST not in seen[c] and NONE not in seen[c]][:GAPS_A_NIGHT]
    else:
        newest, older = list(ciks), []
    again = recheck(conn, known) if ciks is None else []
    if again:            # figures that may be wrong go before blanks
        older = []
        log(f"balance_sheet: reading {sum(len(j[3]) for j in again)} reports once more")
    jobs = [(c, False, seen.get(c, ())) for c in newest[:limit]] + [(c, True, seen.get(c, ())) for c in older[:limit]] + again[:limit]
    log(f"balance_sheet: {len(newest)} newest reports, older reports of {len(older)} companies")
    done = read_ = 0
    failed = set()
    with ThreadPoolExecutor(max_workers=6) as ex:
        for job, (cik, was_older, got, err) in zip(jobs, ex.map(fetch, jobs)):
            changed = cik not in seen and bool(got)      # with no sheet to read, its debt goes blank
            for acc, s in got:
                ok = bool(s) and store(conn, cik, s)
                changed |= ok
                read_ += ok
                conn.execute("INSERT INTO balance_sheets_read (cik, accession, ok) VALUES (%s, %s, %s) "
                             "ON CONFLICT (cik, accession) DO UPDATE SET again = false", (cik, acc, ok))
                if len(job) > 3 and not ok:      # what it gave can't be confirmed
                    conn.execute("UPDATE balance_debt SET adds_up = false WHERE cik = %s AND accession = %s", (cik, acc))
                    changed = True
            if err is not None:
                failed.add(cik)
                log(f"  CIK {cik}: {type(err).__name__}: {err}")
            elif was_older:
                conn.execute("INSERT INTO balance_sheets_read (cik, accession, ok) VALUES (%s, %s, true) ON CONFLICT DO NOTHING",
                             (cik, PAST))
            if changed:      # the financials job works this company out again
                conn.execute("UPDATE sec_facts_state SET version = 0 WHERE cik = %s", (cik,))
            conn.commit()
            done += 1
            if done % 500 == 0:
                log(f"  {done}/{len(jobs)} companies")
    if not failed & filed:       # otherwise those days are gone through again; what was read is skipped
        for day in days:
            sec_index.mark_done(conn, "balance_sheet", day)
    log(f"balance_sheet: {read_} sheets read, {len(failed)} companies failed")
    if len(failed) > max(20, len(jobs) // 5):
        raise RuntimeError(f"{len(failed)} of {len(jobs)} companies failed")
    return read_
