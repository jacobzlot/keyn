"""
What funds paid for the shares they own: an estimate, as no report says it.

Every quarter a fund tells the SEC how many shares it owns (13F). Shares it added are counted at the stock's average price
of that quarter; selling leaves the average paid per share as it was; selling everything starts it over. This is
how the sites that show such a figure work it out too. Shares it owned when the SEC's files
begin in 2013 are counted at the average price of that quarter ("early"). For a fund that first reported later
they can't be told, unless it took over from another filer (TOOK_OVER).

The first run reads every quarterly 13F file the SEC offers (from 2013, about 50 files of up to 100 MB, one at a time).
After that a quarter is added from inst_holdings once its reports are all in, so fund_costs always holds the
quarter before the newest one shown; ownership.cost() adds the newest when a page asks for it.

A company can change its CUSIP (new name, reverse split). The SEC's lists of failed trades name the ticker of every CUSIP
over time, which gives the earlier ones; they only count where the value a fund reported fits the stock's price.
"""
import csv
import io
import re
import statistics
import zipfile
from array import array
from collections import Counter
from datetime import date, datetime, timedelta

import forecast
from jobs.common import log, sec_get
from jobs.institutions import CUSIP_RE, quarter_end
from ownership import HOLLOW, factor

SITE = "https://www.sec.gov"
SETS = SITE + "/data-research/sec-markets-data/form-13f-data-sets"
FAILS = SITE + "/data-research/sec-markets-data/fails-deliver-data"
TOP = 350            # holders per stock; the page lists 300
DOLLARS = date(2023, 1, 3)   # filings before this give values in thousands
# Filers that went on under a new number, with what they owned: (name now, number before)
TOOK_OVER = [("BLACKROCK, INC", 1364742), ("VANGUARD CAPITAL MANAGEMENT", 102909), ("VANGUARD PORTFOLIO MANAGEMENT", 102909)]
MONTHS = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}
csv.field_size_limit(1 << 24)


def due_period(today=None):
    """The newest quarter whose reports are due (45 days after it ends), as the page shows it."""
    today = today or date.today()
    q = quarter_end(today)
    while (today - q).days < 46:
        q = quarter_end(q - timedelta(1))
    return q


# ── The position of every fund ───────────────────────────────────────────────

class Book:
    """The position of each wanted (fund, stock) pair, one quarter after another."""

    def __init__(self, pairs, after=None, began=None):
        """after: {fund: the one it took over from}. began: the first quarter there is, when it isn't the first one added."""
        self.after, self.old, self.began = after or {}, set((after or {}).values()), began
        pairs = {**pairs}
        for new, old in self.after.items():
            pairs[old] = sorted({*pairs.get(old, ()), *pairs.get(new, ())})
        self.at, n = {}, 0
        for cik, syms in pairs.items():
            self.at[cik] = {s: n + i for i, s in enumerate(syms)}
            n += len(syms)
        self.shares, self.paid = array("d", bytes(8 * n)), array("d", bytes(8 * n))
        self.since, self.early = array("l", bytes(array("l").itemsize * n)), bytearray(n)
        self.positions = {}   # fund -> how many positions its last full report had
        self.empty = Counter()   # fund -> almost empty reports since then
        self.gone = {}   # pair -> what it was, when the newest report leaves it out

    def step(self, period, reports, held, price, split):
        """reports: {fund: positions in its report}; held: {fund: {stock: shares}}; price: {stock: average of the quarter, in
        that quarter's shares}; split: {stock: what a share of the quarter before has become}."""
        day = period.toordinal()
        self.began = self.began or period
        for cik, rows in sorted(self.at.items(), key=lambda x: x[0] in self.old):   # before what they took over changes
            n = reports.get(cik)
            # no report, or one that keeps most of it confidential, says nothing about what was sold. Some funds
            # report in full once a year only (Norges Bank); one that stays small for longer has sold.
            silent = not n or n < HOLLOW * self.positions.get(cik, 0)
            if silent and n:
                self.empty[cik] += 1
                silent = self.empty[cik] < 4
            first = not silent and self.positions.get(cik, 0) < HOLLOW * n   # nothing, or almost nothing, reported before
            if not silent:
                self.positions[cik], self.empty[cik] = n, 0
            mine = held.get(cik) or {}
            old = self.at.get(self.after.get(cik)) if first else None
            told = not first or (period - self.began).days < 280   # what it paid before its first report
            for sym, i in rows.items():
                had, left = self.shares[i] * split.get(sym, 1.0), None if silent else self.gone.pop(i, None)
                if silent:
                    self.shares[i] = had
                    if i in self.gone:
                        self.gone[i] = (self.gone[i][0] * split.get(sym, 1.0), *self.gone[i][1:])
                    continue
                now = mine.get(sym, 0)
                # one in ten that is left out of a report is back in the next at the same size: it was never sold
                if now and left and 0.8 < now / (left[0] * split.get(sym, 1.0)) < 1.25:
                    had, self.paid[i], self.since[i], self.early[i] = left[0] * split.get(sym, 1.0), *left[1:]
                if not now:
                    if had:
                        self.gone[i] = (had, self.paid[i], self.since[i], self.early[i])
                    self.shares[i] = self.paid[i] = 0.0
                    self.since[i] = self.early[i] = 0
                    continue
                if not had and old and self.shares[old[sym]]:   # at the same average as before, however it was divided
                    j = old[sym]
                    had = min(now, self.shares[j] * split.get(sym, 1.0))
                    self.paid[i] = self.paid[j] * had / (self.shares[j] * split.get(sym, 1.0))
                    self.since[i], self.early[i] = self.since[j], self.early[j]
                elif not had:
                    self.since[i], self.early[i] = day, first and not old
                if now > had:
                    p = price.get(sym) if told or old else None
                    self.paid[i] = self.paid[i] + (now - had) * p if p else float("nan")
                elif now < had:
                    self.paid[i] *= now / had
                self.shares[i] = now

    def rows(self, period):
        for cik, rows in self.at.items():
            for sym, i in rows.items():
                if self.shares[i] > 0 and cik not in self.old:
                    paid = self.paid[i]
                    yield (sym, cik, period, self.shares[i], paid if paid == paid else None,
                           date.fromordinal(self.since[i]) if self.since[i] else None, bool(self.early[i]))


# ── SEC files ────────────────────────────────────────────────────────────────

def _links(page, pattern):
    return sorted(set(re.findall(r'href="([^"]*' + pattern + r')"', sec_get(page, timeout=60).text, re.I)))


def _url(link):
    return link if link.startswith("http") else SITE + link


def set_start(link):
    """First day of the filings in a 13F data set, from its name: 2013q2_form13f.zip or 01jan2024-29feb2024_form13f.zip."""
    name = link.rsplit("/", 1)[-1].lower()
    m = re.match(r"(\d{4})q([1-4])", name)
    if m:
        return date(int(m[1]), int(m[2]) * 3 - 2, 1)
    m = re.match(r"(\d{2})([a-z]{3})(\d{4})", name)
    return date(int(m[3]), MONTHS[m[2]], int(m[1])) if m and m[2] in MONTHS else None


def _day(s):
    s = (s or "").strip()
    for f in ("%d-%b-%Y", "%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(s, f).date()
        except ValueError:
            pass
    return None


def _table(z, name):
    f = next((n for n in z.namelist() if n.upper().rsplit("/", 1)[-1] == name), None)
    if not f:
        raise KeyError(f"no {name} in the file")
    rows = csv.reader(io.TextIOWrapper(z.open(f), encoding="utf-8", errors="replace", newline=""), delimiter="\t", quoting=csv.QUOTE_NONE)
    return {h.strip().upper(): i for i, h in enumerate(next(rows))}, rows


def _get(row, i):
    return row[i].strip() if i is not None and i < len(row) else ""


def read_set(content, funds, cusips):
    """One quarterly file -> (quarter, {fund: positions}, {fund: {cusip: shares}}, {cusip: median price a share}).
    funds: {fund: its wanted stocks}; cusips: {cusip: stock}. Prices are in dollars."""
    z = zipfile.ZipFile(io.BytesIO(content))
    col, rows = _table(z, "SUBMISSION.TSV")
    subs = []
    for r in rows:
        if not _get(r, col["SUBMISSIONTYPE"]).upper().startswith("13F-HR"):
            continue
        cik, period, filed = _get(r, col["CIK"]), _day(_get(r, col["PERIODOFREPORT"])), _day(_get(r, col["FILING_DATE"]))
        if cik.isdigit() and period and filed:
            subs.append((filed, _get(r, col["ACCESSION_NUMBER"]), int(cik), period, _get(r, col["SUBMISSIONTYPE"]).upper()))
    if not subs:
        raise KeyError("no filings in the file")
    period = Counter(s[3] for s in subs).most_common(1)[0][0]
    col, rows = _table(z, "COVERPAGE.TSV")
    adds = {_get(r, col["ACCESSION_NUMBER"]) for r in rows if "NEW" in _get(r, col.get("AMENDMENTTYPE")).upper()}
    use = {}   # fund -> the filings that make up its report: the last full one and what was added to it
    for filed, acc, cik, p, form in sorted(subs):
        if p == period and cik in funds:
            if form == "13F-HR/A" and acc in adds and cik in use:
                use[cik].append(acc)
            else:
                use[cik] = [acc]
    owner = {acc: cik for cik, accs in use.items() for acc in accs}
    filed = {s[1]: s[0] for s in subs}
    col, rows = _table(z, "INFOTABLE.TSV")
    a, c, n, v, t, o = (col[k] for k in ("ACCESSION_NUMBER", "CUSIP", "SSHPRNAMT", "VALUE", "SSHPRNAMTTYPE", "PUTCALL"))
    count, held, worth, acc, seen = Counter(), {}, {}, None, set()
    for r in rows:
        cik = owner.get(r[a]) if len(r) > a else None
        if cik is None or _get(r, o) or _get(r, t).upper() not in ("SH", ""):
            continue
        cusip = _get(r, c).upper().zfill(9)
        if r[a] != acc:   # one filing's rows follow each other
            if acc:
                count[owner[acc]] += len(seen)
            acc, seen = r[a], set()
        seen.add(cusip)
        if cusip not in cusips:
            continue
        try:
            shares, value = float(_get(r, n) or 0), float(_get(r, v) or 0)
        except ValueError:
            continue
        if shares <= 0:
            continue
        w = worth.setdefault(cusip, [])
        if value and len(w) < 200:
            w.append(value * (1000 if filed[acc] < DOLLARS else 1) / shares)
        if cusips[cusip] in funds[cik]:
            mine = held.setdefault(cik, {})
            mine[cusip] = mine.get(cusip, 0) + shares
    if acc:
        count[owner[acc]] += len(seen)
    return period, dict(count), held, {k: statistics.median(w) for k, w in worth.items() if w}


def by_stock(by_cusip, cusips, now, fits):
    """{fund: {cusip: shares}} -> {fund: {stock: shares}}, from the CUSIPs of today and the earlier ones that fit."""
    held = {}
    for cik, by in by_cusip.items():
        mine, before = held.setdefault(cik, {}), {}
        for c, n in by.items():
            if c in now or c in fits:
                to = mine if c in now else before
                to[cusips[c]] = to.get(cusips[c], 0) + n
        for s, n in before.items():   # in the quarter it changes some list the same shares under both
            m = mine.get(s, 0)
            mine[s] = max(m, n) if m and abs(m - n) < 0.02 * m else m + n
    return held


def fails_symbols(content):
    """One list of failed trades -> {cusip: ticker}."""
    z = zipfile.ZipFile(io.BytesIO(content))
    out = {}
    for line in io.TextIOWrapper(z.open(z.namelist()[0]), encoding="latin-1"):
        p = line.split("|")
        if len(p) > 3 and p[0].strip().isdigit() and CUSIP_RE.match(p[1].strip().upper()):
            out[p[1].strip().upper()] = p[2].strip().upper()
    return out


def earlier(cusips, lists):
    """The CUSIPs a stock had before. cusips: {cusip: symbol} now; lists: [{cusip: ticker}] oldest first.
    -> {old cusip: symbol}: the one that traded under the same ticker right before this one first did."""
    first, last = {}, {}
    for i, l in enumerate(lists):
        for c, s in l.items():
            first.setdefault(c, (i, s))
            last[c] = (i, s)
    ends = {}
    for c, (i, s) in last.items():
        ends.setdefault(s, []).append((i, c))
    out = {}
    for cusip, sym in cusips.items():
        c = cusip
        for _ in range(5):
            if c not in first or not first[c][0]:
                break
            i, s = first[c]
            before = [(j, d) for j, d in ends.get(s, ()) if d != c and i - 3 <= j < i and d not in cusips and d not in out]
            if not before:
                break
            c = max(before)[1]
            out[c] = sym
    return out


# ── Prices ───────────────────────────────────────────────────────────────────

class Prices:
    """Each stock's average close per quarter, and its splits."""

    def __init__(self, conn, symbols):
        self.avg, self.end, self.splits = {}, {}, {}
        prof = {r[0]: {"split_date": r[1], "split_factor": r[2]} for r in conn.execute(
            "SELECT symbol, split_date, split_factor FROM company_profile WHERE symbol = ANY(%s)", (symbols,))}
        for i in range(0, len(symbols), 200):
            part = symbols[i:i + 200]
            for sym, days, closes, splits in conn.execute(
                    "SELECT symbol, days, closes, splits FROM price_long WHERE symbol = ANY(%s)", (part,)):
                self.add(sym, zip(days, closes))
                self.splits[sym] = forecast.all_splits(splits, prof.get(sym))
            left = [s for s in part if s not in self.avg]   # listed too recently for weekly prices
            by = {}
            for sym, day, close in conn.execute("SELECT symbol, day, close FROM price_daily WHERE symbol = ANY(%s) ORDER BY day", (left,)):
                by.setdefault(sym, []).append((day, close))
            for sym, rows in by.items():
                self.add(sym, rows)

    def add(self, sym, rows):
        by = {}
        for day, close in rows:
            if close and close > 0:
                q = next_end(day)
                by.setdefault(q, []).append(close)
        self.avg[sym] = {q: sum(v) / len(v) for q, v in by.items()}
        self.end[sym] = {q: v[-1] for q, v in by.items()}

    def raw(self, table, sym, period):
        """In the shares of that quarter's end."""
        p = table.get(sym, {}).get(period)
        return p * factor(self.splits.get(sym), period) if p else None

    def step(self, prev, period):
        price = {s: p for s in self.avg if (p := self.raw(self.avg, s, period))}
        split = {s: k for s, l in self.splits.items() if l and prev and (k := factor(l, prev) / factor(l, period)) != 1}
        return price, split


def next_end(day):
    """Last day of the quarter a day is in."""
    m = (day.month - 1) // 3 * 3 + 4
    return (date(day.year + 1, 1, 1) if m > 12 else date(day.year, m, 1)) - timedelta(1)


# ── Job ──────────────────────────────────────────────────────────────────────

def holders(conn, period):
    """{stock: {fund: shares}} of the biggest holders, from the reports we store."""
    out = {}
    for sym, cik, shares in conn.execute("""
            SELECT symbol, filer_cik, shares FROM (
                SELECT m.symbol, f.filer_cik, sum(h.shares)::float8 AS shares,
                       row_number() OVER (PARTITION BY m.symbol ORDER BY sum(h.shares) DESC) AS n
                FROM inst_holdings h JOIN inst_filings f USING (accession) JOIN cusip_map m USING (cusip)
                WHERE f.effective AND f.period = %s AND m.symbol IS NOT NULL AND h.shares > 0
                GROUP BY 1, 2) x WHERE n <= %s""", (period, TOP)):
        out.setdefault(sym, {})[cik] = shares
    return out


def stored(conn, period, book):
    """One quarter from the reports we store -> (reports, held) for Book.step."""
    reports = dict(conn.execute("SELECT filer_cik, sum(positions)::int FROM inst_filings WHERE effective AND period = %s GROUP BY 1",
                                (period,)).fetchall())
    held = {}
    for cik, sym, shares in conn.execute("""
            SELECT f.filer_cik, m.symbol, sum(h.shares)::float8 FROM inst_holdings h
            JOIN inst_filings f USING (accession) JOIN cusip_map m USING (cusip)
            WHERE f.effective AND f.period = %s AND m.symbol IS NOT NULL GROUP BY 1, 2""", (period,)):
        if sym in book.at.get(cik, ()):
            held.setdefault(cik, {})[sym] = shares
    return reports, held


def save(conn, book, period):
    n = 0
    with conn.cursor() as cur:
        cur.execute("DELETE FROM fund_costs")
        with cur.copy("COPY fund_costs (symbol, filer_cik, period, shares, paid, since, early) FROM STDIN") as cp:
            for row in book.rows(period):
                cp.write_row(row)
                n += 1
    conn.commit()
    return n


def pairs_of(top):
    pairs = {}
    for sym, by in top.items():
        for cik in by:
            pairs.setdefault(cik, []).append(sym)
    return pairs


def backfill(conn, target, newest):
    """Every quarterly file the SEC offers, up to the quarter `target`."""
    top = holders(conn, newest)
    if not top:
        log("  fund costs: no holdings stored yet")
        return 0
    after = {cik: old for cik, name in conn.execute("SELECT DISTINCT filer_cik, upper(filer_name) FROM inst_filings WHERE period = %s", (newest,))
             for start, old in TOOK_OVER if name.startswith(start) and cik != old}
    book, prices = Book(pairs_of(top), after), Prices(conn, sorted(top))
    now = {c: s for c, s in conn.execute("SELECT cusip, symbol FROM cusip_map WHERE symbol IS NOT NULL").fetchall() if s in top}
    conn.commit()   # nothing stays open while the files load
    sets = sorted((d, l) for l in _links(SETS, r"form13f\.zip") if (d := set_start(l)))
    if len(sets) < 40:
        raise RuntimeError(f"only {len(sets)} quarterly 13F files are listed")
    lists = []
    for link in _links(FAILS, r"cnsfails\d{6}b\.zip"):
        ym = re.search(r"cnsfails(\d{4})(\d{2})b", link, re.I)
        if int(ym[2]) % 3 == 0 and int(ym[1]) >= 2013:
            lists.append((ym[1] + ym[2], link))
    lists = [fails_symbols(sec_get(_url(l), timeout=120).content) for _, l in sorted(lists)]
    old = earlier(now, lists)
    log(f"  fund costs: {len(top)} stocks, {sum(map(len, top.values()))} positions, {len(old)} earlier CUSIPs, {len(sets)} files")
    cusips, prev = {**old, **now}, None
    for start, link in sets:
        period, reports, by_cusip, worth = read_set(sec_get(_url(link), timeout=300).content, book.at, cusips)
        if period > target:
            break
        if prev and period <= prev:
            log(f"  fund costs: {link.rsplit('/', 1)[-1]} is for {period}, which is done")
            continue
        if prev and next_end(prev + timedelta(1)) != period:
            log(f"  fund costs: no file between {prev} and {period}")
        fits = {c for c in old if (p := prices.raw(prices.end, old[c], period)) and c in worth and 0.7 < worth[c] / p < 1.4}
        held = by_stock(by_cusip, cusips, now, fits)
        book.step(period, reports, held, *prices.step(prev, period))
        prev = period
        log(f"  fund costs {period}: {len(reports)} funds, {sum(map(len, held.values()))} positions, {len(fits)} under an earlier CUSIP")
    return finish(conn, book, prices, prev, target)


def finish(conn, book, prices, prev, target):
    """The quarters after `prev` from the reports we store."""
    while prev < target:
        period = next_end(prev + timedelta(1))
        reports, held = stored(conn, period, book)
        if len(reports) < 1000:
            raise RuntimeError(f"the reports for {period} are missing")
        book.step(period, reports, held, *prices.step(prev, period))
        prev = period
    n = save(conn, book, prev)
    told = sum(1 for r in book.rows(prev) if r[4] is not None)
    log(f"  fund costs: {n} positions as of {prev}, {told} with what was paid")
    return n


def advance(conn, prev, target, newest):
    """Adds the quarters since the last run."""
    top = holders(conn, newest)
    rows = conn.execute("SELECT symbol, filer_cik, shares, paid, since, early FROM fund_costs").fetchall()
    for sym, cik, *_ in rows:
        if sym in top:
            top[sym].setdefault(cik, 0)
    book, prices = Book(pairs_of(top), began=date.min), Prices(conn, sorted(top))
    _, held = stored(conn, prev, book)
    known = set()
    for cik, n in conn.execute("""SELECT filer_cik, sum(positions)::int FROM inst_filings WHERE effective AND period <= %s
                                  GROUP BY filer_cik, period""", (prev,)):   # the last report may be an almost empty one
        book.positions[cik] = max(n or 0, book.positions.get(cik, 0))
    for sym, cik, shares, paid, since, early in rows:
        i = book.at.get(cik, {}).get(sym)
        if i is None:
            continue
        known.add((cik, sym))
        book.positions.setdefault(cik, 0)
        book.shares[i], book.paid[i], book.early[i] = shares, float("nan") if paid is None else paid, early
        book.since[i] = since.toordinal() if since else 0
    for cik, by in held.items():   # it was too small to be followed until now: what it paid can't be told
        for sym, n in by.items():
            if (cik, sym) not in known:
                i = book.at[cik][sym]
                book.shares[i], book.paid[i] = n, float("nan")
    return finish(conn, book, prices, prev, target)


def run(conn, limit=None):
    newest = due_period()
    target = quarter_end(newest - timedelta(1))
    prev = conn.execute("SELECT max(period) FROM fund_costs").fetchone()[0]
    if prev is None:
        return backfill(conn, target, newest)
    return advance(conn, prev, target, newest) if prev < target else 0
