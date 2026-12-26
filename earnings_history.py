"""
Past earnings reports, one row per quarter: what analysts expected per share and what the company reported.

Yahoo's profile gives the last four quarters only. The rest comes from what we kept of earlier answers
(company_profile), Yahoo's earnings calendar (years of reports, by the day they came out) and, where neither has
the quarter, the earnings per share in the company's own SEC filing. Filed earnings include one-off gains and costs
that analysts leave out, so unless the two agree wherever both are known, those rows are marked "as_filed".
"""
import re
from datetime import date, datetime, timedelta, timezone
from math import prod
from statistics import median

from leadership import calendar_quarter

KEEP = 40            # quarters: 10 years
CALENDAR = "/v1/finance/visualization"
# The calendar's figures are on today's share count for splits up to early 2023 and as reported at the time for later ones:
# checked on 50 splits, the last one adjusted is PACCAR's of February 2023, the first one not is Monster's of March 2023
CALENDAR_SPLITS_TO = date(2023, 3, 1)


def calendar_query(sym):
    return {"size": KEEP + 10, "query": {"operator": "eq", "operands": ["ticker", sym]},
            "sortField": "startdatetime", "sortType": "DESC", "entityIdType": "earnings",
            "includeFields": ["startdatetime", "timeZoneShortName", "epsestimate", "epsactual", "epssurprisepct", "eventtype"]}


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None


def _when(v):
    try:
        if isinstance(v, (int, float)):
            return datetime.fromtimestamp(v / 1000 if v > 1e11 else v, timezone.utc)
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None


def parse_calendar(d):
    """Yahoo's calendar answer -> [{"at": datetime, "a": reported, "e": expected}] newest first, past reports only."""
    out = []
    for res in ((d or {}).get("finance") or {}).get("result") or []:
        for doc in res.get("documents") or []:
            ids = [c.get("id") for c in doc.get("columns") or []]
            for r in doc.get("rows") or []:
                x = dict(zip(ids, r))
                at, a = _when(x.get("startdatetime")), _num(x.get("epsactual"))
                if at and a is not None:
                    out.append({"at": at, "a": a, "e": _num(x.get("epsestimate"))})
    return sorted(out, key=lambda x: x["at"], reverse=True)


_n = lambda k: k[0] * 4 + k[1] - 1          # (year, quarter) as one running number, and back
_k = lambda n: (n // 4, n % 4 + 1)


def on_todays_shares(cal, splits):
    """The calendar's per-share figures after the splits it missed. splits: [(date, ratio)]."""
    out = []
    for x in cal:
        f = prod(r for d, r in splits or [] if d >= CALENDAR_SPLITS_TO and r > 0 and x["at"].date() < d)
        out.append(x if f == 1 else dict(x, a=round(x["a"] / f, 4), e=None if x["e"] is None else round(x["e"] / f, 4)))
    return out


def _calendar_quarters(cal, ends):
    """Which quarter each report was for: the last one that had ended by then, or, before the quarters we know,
    one quarter back for every three months between reports."""
    out, prev = {}, None
    for x in cal:
        day = x["at"].date()
        end = max((e for e in ends if timedelta(5) <= day - e <= timedelta(130)), default=None)
        if end:
            n = _n(calendar_quarter(end.isoformat()))
        elif prev:
            n = prev[0] - round((prev[1] - day).days / 91.3)
        else:
            n = _n(calendar_quarter((day - timedelta(35)).isoformat()))
        if prev and n >= prev[0]:
            continue   # the same report listed twice
        out[_k(n)], prev = x, (n, day)
    return out


def past(yahoo, kept, cal, filings):
    """yahoo: the profile's last four, [{period_end, reported, actual, estimate, fiscal_quarter}] (Unix times).
    kept: leadership.quarters() of those we stored, [{"q", "a", "e"}]. cal: parse_calendar(). filings: rows of the
    financials table on today's share count, [{period_end, eps_diluted, fiscal_year, fiscal_period, filed}].
    -> [{quarter: "3Q2026", fiscal_quarter, reported, actual, estimate, filed, as_filed}] oldest first."""
    day = lambda t: datetime.fromtimestamp(t, timezone.utc).date()
    sec = {}
    for f in filings:
        end = f["period_end"] if isinstance(f["period_end"], date) else date.fromisoformat(f["period_end"])
        if _num(f.get("eps_diluted")) is not None:
            sec[calendar_quarter(end.isoformat())] = dict(f, end=end)
    ya = {calendar_quarter(day(x["period_end"]).isoformat()): x for x in yahoo if x.get("period_end")}
    ends = [f["end"] for f in sec.values()] + [day(x["period_end"]) for x in ya.values()]
    rows = {k: {"actual": x["a"], "estimate": x["e"], "reported": int(x["at"].timestamp())}
            for k, x in _calendar_quarters(cal, ends).items()}
    for x in kept or []:
        r = rows.setdefault(calendar_quarter(x["q"]), {"reported": None, "estimate": None})
        r.update(actual=x["a"], estimate=x["e"] if x.get("e") is not None else r["estimate"])
    for k, x in ya.items():
        if x.get("actual") is not None:
            rows[k] = {"actual": x["actual"], "estimate": x["estimate"], "reported": x["reported"]}
    both = [(sec[k]["eps_diluted"], rows[k]["actual"]) for k in rows if k in sec]
    agree = len(both) >= 2 and all(abs(a - b) <= max(0.021, 0.03 * abs(b)) for a, b in both)
    for k, f in sec.items():
        if k not in rows:
            rows[k] = {"actual": round(f["eps_diluted"], 4), "estimate": None, "reported": None, "as_filed": not agree}
        if not rows[k]["reported"] and f.get("filed"):
            rows[k]["filed"] = str(f["filed"])
    # fiscal quarters run at a fixed distance from the calendar's
    fiscal = {k: x["fiscal_quarter"] for k, x in ya.items() if x.get("fiscal_quarter")}
    gaps = [_n((int(m[2]), int(m[1]))) - _n(k) for k, v in fiscal.items() if (m := re.fullmatch(r"([1-4])Q(\d{4})", v))]
    gap = round(median(gaps)) if gaps else None
    name = lambda k: f"{k[1]}Q{k[0]}"
    return [{"quarter": name(k), "fiscal_quarter": fiscal.get(k) or (name(_k(_n(k) + gap)) if gap is not None else None),
             "filed": None, "as_filed": False, **rows[k]} for k in sorted(rows)][-KEEP:]


PERIODIC = ("10-Q", "10-K", "10-QT", "10-KT", "20-F", "40-F")


def reports(lists, cik, since):
    """Where to read each report. lists: EDGAR's column lists of a company's filings, from `since` (ISO date) on.
    -> {"filings": [{period, quarter, form, filed, url}], "releases": [{filed, url}]} newest first. A release is the 8-K
    with the results in it, out on the day itself; the 10-Q or 10-K comes with it or some days later."""
    filings, releases = {}, {}
    for r in lists:
        col = lambda k: r.get(k) or []
        for form, filed, period, acc, doc, items in zip(col("form"), col("filingDate"), col("reportDate"),
                                                         col("accessionNumber"), col("primaryDocument"), col("items")):
            if filed < since:
                continue
            url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{doc or ''}"
            if form in PERIODIC and period:
                y, q = calendar_quarter(period)
                filings.setdefault(acc, {"period": period, "quarter": f"{q}Q{y}", "form": form, "filed": filed, "url": url})
            elif form == "8-K" and "2.02" in (items or "").split(","):
                releases.setdefault(acc, {"filed": filed, "url": url})
    newest = lambda d: sorted(d.values(), key=lambda x: x["filed"], reverse=True)
    return {"filings": newest(filings), "releases": newest(releases)}
