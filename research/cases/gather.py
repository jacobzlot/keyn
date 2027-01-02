"""What a company itself has published lately, trimmed to the parts that carry an argument.

Only papers filed with the SEC: the last two results releases, the slides filed with them, other news it
had to report in the last half year, and the latest quarterly and annual reports. Free, no AI."""
import html
import re
from datetime import date, timedelta

from jobs.common import log, sec_get

TICKERS = "https://www.sec.gov/files/company_tickers.json"
SUBMISSIONS = "https://data.sec.gov/submissions/CIK{:010d}.json"
FOLDER = "https://www.sec.gov/Archives/edgar/data/{}/{}/"
COLS = ("form", "filingDate", "reportDate", "accessionNumber", "primaryDocument", "items")
ANNUAL, QUARTER = ("10-K", "10-KT", "20-F", "40-F"), ("10-Q",)
# characters kept of each paper: about 40,000 tokens a company in all
KEEP = {"results": 36_000, "results before": 22_000, "slides": 14_000, "news": 7_000,
        "quarter": 18_000, "business": 10_000, "risks": 18_000, "outlook": 14_000}
TOTAL = 150_000
NEWS_ITEMS = {"1.01", "1.02", "1.03", "2.01", "2.03", "2.05", "2.06", "3.01", "4.02", "7.01", "8.01"}

BLOCK = re.compile(r"</?(?:p|div|tr|li|h[1-6]|br|table)\b[^>]*>", re.I)
ROW = re.compile(r"<tr[^>]*>(.*?)</tr>", re.I | re.S)
CELL = re.compile(r"<td[^>]*>(.*?)</td>", re.I | re.S)


def lines(markup):
    """A filing's text, one paragraph or table row to a line."""
    t = re.sub(r"<(script|style|ix:header)\b.*?</\1>", " ", markup, flags=re.I | re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", BLOCK.sub("\n", re.sub(r"\s+", " ", re.sub(r"</t[dh]>", " ", t, flags=re.I)))))
    out = (re.sub(r"\s+", " ", x).strip() for x in t.replace("\u200b", "").split("\n"))
    return [x for x in out if len(x) > 1]


def clip(rows, room):
    """Whole lines from the top, as many as fit."""
    out, n = [], 0
    for x in rows:
        if n + len(x) + 1 > room:
            break
        out.append(x)
        n += len(x) + 1
    return "\n".join(out)


def section(rows, start, end):
    """The lines between two headings. The same headings stand in the table of contents, so the longest stretch is the real one."""
    best = []
    for i, x in enumerate(rows):
        if len(x) < 200 and re.match(start, x, re.I):
            stop = next((j for j in range(i + 1, len(rows)) if len(rows[j]) < 200 and re.match(end, rows[j], re.I)), len(rows))
            if stop - i > len(best):
                best = rows[i + 1:stop]
    return best


def attachments(page):
    """(type, file name) of each paper in a filing, from its index page."""
    out = []
    for row in ROW.findall(page):
        cells = CELL.findall(row)
        name = re.search(r"/([^/\"?]+\.html?)\"", row, re.I)
        if len(cells) >= 4 and name:
            kind = re.sub(r"<[^>]+>", "", cells[3]).strip().upper()
            out.append((kind, name.group(1)))
    return out


def ciks(symbols):
    rows = sec_get(TICKERS).json().values()
    have = {r["ticker"].upper(): (int(r["cik_str"]), r["title"]) for r in rows}
    return {s: have[s] for s in symbols if s in have}


def _rows(recent):
    return [{k: (recent.get(k) or [None] * len(recent["form"]))[i] for k in COLS} for i in range(len(recent["form"]))]


def _folder(cik, f):
    return FOLDER.format(cik, f["accessionNumber"].replace("-", ""))


def _exhibits(cik, f):
    """The press releases and slides attached to a filing: [(type, url, lines)]."""
    base = _folder(cik, f)
    page = sec_get(f"{base}{f['accessionNumber']}-index.htm").text
    return [(kind, base + name, lines(sec_get(base + name).text)) for kind, name in attachments(page) if kind.startswith("EX-99")][:3]


def company(cik, today=None):
    """[{id, what, day, url, text}] for one company, most telling first."""
    today = today or date.today()
    rows = _rows(sec_get(SUBMISSIONS.format(cik)).json()["filings"]["recent"])
    docs = []

    def add(what, f, url, text):
        room = TOTAL - sum(len(d["text"]) for d in docs)
        text = clip(text, min(KEEP[what], room)) if isinstance(text, list) else text[:room]
        if len(text) > 400:
            docs.append({"id": f"D{len(docs) + 1}", "what": what, "form": f["form"], "day": f["filingDate"], "url": url, "text": text})

    results = [f for f in rows if f["form"] == "8-K" and "2.02" in (f["items"] or "").split(",")][:2]
    foreign = not results
    if foreign:   # a foreign company's releases come as 6-K, with nothing to say which one holds the results
        for f in [f for f in rows if f["form"] == "6-K"][:12]:
            ex = _exhibits(cik, f) or [("6-K", _folder(cik, f) + f["primaryDocument"], lines(sec_get(_folder(cik, f) + f["primaryDocument"]).text))]
            hit = [e for e in ex if re.search(r"(first|second|third|fourth|half|full)[- ](quarter|year)|\bQ[1-4]\b", " ".join(e[2][:40]), re.I)]
            if hit:
                results.append(f)
                add("results" if len(results) == 1 else "results before", f, hit[0][1], hit[0][2])
            if len(results) == 2:
                break
    else:
        for n, f in enumerate(results):
            for j, (_, url, text) in enumerate(_exhibits(cik, f)):
                if j == 0:
                    add("results before" if n else "results", f, url, text)
                elif not n:
                    add("slides", f, url, text)

    since = (today - timedelta(days=180)).isoformat()
    news = [f for f in rows if f["form"] == "8-K" and f not in results and f["filingDate"] >= since and NEWS_ITEMS & set((f["items"] or "").split(","))]
    for f in news[:4]:
        ex = _exhibits(cik, f)
        url = ex[0][1] if ex else _folder(cik, f) + f["primaryDocument"]
        add("news", f, url, ex[0][2] if ex else lines(sec_get(url).text))

    annual = next((f for f in rows if f["form"] in ANNUAL), None)
    quarter = next((f for f in rows if f["form"] in QUARTER and (not annual or f["filingDate"] > annual["filingDate"])), None)
    if quarter:
        url = _folder(cik, quarter) + quarter["primaryDocument"]
        add("quarter", quarter, url, section(lines(sec_get(url).text), r"(item\s*2\.?\s*)?management.s discussion and analysis", r"item\s*3\b"))
    if annual:
        url = _folder(cik, annual) + annual["primaryDocument"]
        text = lines(sec_get(url).text)
        add("risks", annual, url, section(text, r"(item\s*(1a|3\.?\s*d)\.?\s*)?risk factors", r"item\s*(1b|1c|2|4)\b|unresolved staff"))
        add("business", annual, url, section(text, r"item\s*(1|4)\.?\s*(our )?(business|information on)|^business$", r"item\s*(1a|4a|5)\b|risk factors"))
        if not quarter:
            add("outlook", annual, url, section(text, r"(item\s*(7|5)\.?\s*)?(management.s discussion and analysis|operating and financial review)", r"item\s*(7a|8|6)\b"))
    return docs


def gather(symbols):
    out = {}
    for sym, (cik, name) in ciks(symbols).items():
        try:
            docs = company(cik)
        except Exception as e:   # one company's odd filing mustn't stop the others
            log(f"{sym}: {type(e).__name__} {e}")
            continue
        out[sym] = {"cik": cik, "name": name, "docs": docs}
        log(f"{sym}: {sum(len(d['text']) for d in docs):,} characters: " + ", ".join(f"{d['what']} {d['day']} ({len(d['text']):,})" for d in docs))
    for s in symbols:
        if s not in out:
            log(f"{s}: nothing collected")
    return out
