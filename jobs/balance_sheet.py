"""
What a company owes, read from the balance sheet in its own filing.

SEC's companyfacts (financials job) leaves out figures a company only gives split by business (Ford and Ford
Credit) and lines it named itself (Deere), so debt can't always be read there. The filing has both: its
presentation file lists the balance sheet's lines in order, its instance the figures.

  sheet(cik) -> {"accession", "form", "filed", "end", "lines": [...]}   the newest 10-Q or 10-K
"""
import re
import xml.etree.ElementTree as ET
from datetime import date

import requests

from jobs.business import ARCHIVE, SUBMISSIONS, _local, _parse_instance, labels
from jobs.common import sec_get

FORMS = ("10-Q", "10-K", "10-KT", "10-QT")
XL = "{http://www.w3.org/1999/xlink}"
END = "LiabilitiesAndStockholdersEquity"


def filings(cik, n=1):
    """The newest n quarterly or annual reports: [(accession, form, filed, period end)]."""
    try:
        sub = sec_get(SUBMISSIONS.format(cik), timeout=30).json()
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return []
        raise
    r = (sub.get("filings") or {}).get("recent") or {}
    return [(r["accessionNumber"][i], f, r["filingDate"][i], r["reportDate"][i])
            for i, f in enumerate(r.get("form") or []) if f in FORMS and r["isXBRL"][i]][:n]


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
        if not any(c.endswith(":" + END) for c in loc.values()):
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
        rank = ("detail" in role or "parent" in role or "condensedfinancialinformation" in role, )
        if best is None or rank < best[0]:
            best = (rank, out)
    return best[1] if best else []


def read(inst_bytes, pre_bytes, lab_bytes, end):
    """[{concept, label, values: {date: figure}, split: {date: [(axis, member, figure)]}}] in the sheet's order.
    split only for a line the sheet doesn't total."""
    contexts, units, facts = _parse_instance(inst_bytes)
    names = labels(lab_bytes) if lab_bytes else {}
    rows = order(pre_bytes)
    want = {c.split(":", 1)[-1] for c, _ in rows}
    whole, split = {}, {}
    for tag, ctx, unit, v in facts:
        if tag not in want or ctx not in contexts or not unit:
            continue
        start, at, dims = contexts[ctx]
        if start:
            continue
        if not dims:
            whole.setdefault(tag, {})[at.isoformat()] = v
        elif len(dims) == 1:
            split.setdefault(tag, {}).setdefault(at.isoformat(), {})[dims[0]] = v
    out = []
    for c, _ in rows:
        tag = c.split(":", 1)[-1]
        parts = {d: [(a, m, v) for (a, m), v in sorted(x.items())] for d, x in split.get(tag, {}).items()
                 if d not in whole.get(tag, {})}
        if tag in whole or parts:
            out.append({"concept": c, "label": names.get(c) or tag, "values": whole.get(tag, {}), "split": parts})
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
