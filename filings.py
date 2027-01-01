"""
What the Filings page shows, from EDGAR's list of a company's filings. Pure functions; app.py fetches the list.

Insider forms are left out (they have their own page), and so is what a company files about others: a bank reports its
stakes in hundreds of companies under its own number, and those rows carry no file number of their own.
"""
import datetime
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
MAX = 150
BONDS = 40      # a company with more routine prospectuses than this is a bank selling notes every day: they would hide the rest
ROUTINE = {"424B2", "424B3", "424B8", "FWP"}

# form: (kind, title, what is in it). Kinds: report, earnings, news, vote, stock, holder, other
FORMS = {
    "10-K": ("report", "Annual report", "The business, its risks and the full year’s results"),
    "20-F": ("report", "Annual report", "The business, its risks and the full year’s results"),
    "40-F": ("report", "Annual report", "The business, its risks and the full year’s results"),
    "10-KT": ("report", "Annual report", "Covers a change of financial year"),
    "10-Q": ("report", "Quarterly report", "Three months of results in full"),
    "10-QT": ("report", "Quarterly report", "Covers a change of financial year"),
    "ARS": ("report", "Annual report for shareholders", "The version sent out before the yearly vote"),
    "NT 10-K": ("report", "Annual report will be late", ""),
    "NT 10-Q": ("report", "Quarterly report will be late", ""),
    "6-K": ("news", "Company update", ""),
    "DEF 14A": ("vote", "Shareholder vote", "Executive pay, the board and what is being voted on"),
    "DEFA14A": ("vote", "Shareholder vote, extra material", ""),
    "PRE 14A": ("vote", "Shareholder vote, draft", ""),
    "S-1": ("stock", "Plan to sell shares", ""), "F-1": ("stock", "Plan to sell shares", ""),
    "S-3": ("stock", "Permission to sell stock or debt", "May be used later, or never"),
    "S-3ASR": ("stock", "Permission to sell stock or debt", "May be used later, or never"),
    "F-3": ("stock", "Permission to sell stock or debt", "May be used later, or never"),
    "S-4": ("stock", "Shares issued for a merger", ""),
    "S-8": ("stock", "Shares for employees", "Set aside for pay plans"),
    "424B2": ("stock", "Stock or debt for sale", "The terms offered to buyers"), "424B3": ("stock", "Stock or debt for sale", "The terms offered to buyers"),
    "424B4": ("stock", "Stock or debt for sale", "The terms offered to buyers"), "424B5": ("stock", "Stock or debt for sale", "The terms offered to buyers"),
    "424B8": ("stock", "Stock or debt for sale", "The terms offered to buyers"), "FWP": ("stock", "Stock or debt for sale", "A summary of the terms"),
    "SC 13D": ("holder", "", "Owns over 5% and may want a say in the business"), "SCHEDULE 13D": ("holder", "", "Owns over 5% and may want a say in the business"),
    "SC 13G": ("holder", "", "Needed once an investor owns over 5%"), "SCHEDULE 13G": ("holder", "", "Needed once an investor owns over 5%"),
    "SD": ("other", "Conflict minerals report", "Where metals such as tin and gold come from"),
}
# what an 8-K reports, most telling first
ITEMS = (("2.02", "Earnings release"), ("1.03", "Bankruptcy"), ("4.02", "Past financials can’t be relied on"),
         ("3.01", "Delisting notice"), ("5.01", "Change of control"), ("2.01", "Bought or sold a business"),
         ("1.05", "Cybersecurity incident"), ("2.06", "Asset write-down"), ("2.05", "Restructuring or layoffs"),
         ("4.01", "Changed auditor"), ("5.02", "Executive or board change"), ("1.01", "Major agreement"),
         ("1.02", "Major agreement ended"), ("2.03", "New debt"), ("2.04", "Debt due early"),
         ("3.02", "Sold shares privately"), ("3.03", "Change to shareholder rights"), ("5.07", "Shareholder vote results"),
         ("5.03", "Bylaws changed"), ("7.01", "Investor update"), ("8.01", "Company news"))


def first_day(accepted):
    """The first day the market could trade on it: the next one for anything that came after the close, in New York."""
    try:
        t = datetime.datetime.fromisoformat(accepted.replace("Z", "+00:00")).astimezone(NY)
    except (AttributeError, ValueError):
        return None
    return (t.date() + datetime.timedelta(days=t.hour >= 16)).isoformat()


def rows(recent, cik):
    """EDGAR's column lists -> (the rows the page shows, newest first; how many routine prospectuses were left out)."""
    n, out = len(recent.get("form") or []), []
    col = lambda k: recent.get(k) or [""] * n
    bonds = sum(f in ROUTINE for f in col("form"))
    for form, filed, period, acc, doc, items, at, number in zip(*map(col, (
            "form", "filingDate", "reportDate", "accessionNumber", "primaryDocument", "items", "acceptanceDateTime", "fileNumber"))):
        base = form.removesuffix("/A")
        if base in ROUTINE and bonds > BONDS:
            continue
        r = {"form": form, "filed": filed, "amended": base != form,
             "url": f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{doc or ''}"}
        if base == "8-K":
            have = set((items or "").split(","))
            names = [t for k, t in ITEMS if k in have] or ["Company update"]
            r.update(kind="earnings" if "2.02" in have else "news", title=names[0], about=" and ".join(n if i == 0 else n[0].lower() + n[1:] for i, n in enumerate(names[1:3])), day=first_day(at))
        elif base in FORMS:
            kind, title, about = FORMS[base]
            if kind == "holder" and not number:
                continue
            r.update(kind=kind, title=title or "A big investor reported its stake", about=about)
            if kind == "holder":
                r["by"] = int(acc[:10]) if acc[:10].isdigit() else None   # who sent it in: the investor, or a filing agent
            if base == "6-K":
                r["day"] = first_day(at)
            if base in ("10-K", "20-F", "40-F", "10-Q") and period:
                r["period"] = period
        else:
            continue
        out.append(r)
        if len(out) >= MAX:
            break
    return out, bonds if bonds > BONDS else 0


def named(rows, names):
    """Puts the investor's name on the stakes it reported itself. names: {filer number: name}, from the funds' own reports."""
    for r in rows:
        who = names.get(r.pop("by", None))
        if who:
            r["who"] = who
    return rows
