"""SEC EDGAR daily form index: which companies filed what on a given day."""
import re
from datetime import date, timedelta

import requests

from jobs.common import sec_get

FORM_RE = re.compile(r"^(\S+(?: \S+)?)\s{2,}")
URL = "https://www.sec.gov/Archives/edgar/daily-index/{y}/QTR{q}/form.{d:%Y%m%d}.idx"


def filings(day):
    """[(form, cik, filename)] for one day, or None if SEC has no index (yet)."""
    try:
        text = sec_get(URL.format(y=day.year, q=(day.month - 1) // 3 + 1, d=day)).text
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code in (403, 404):
            return None
        raise
    out, started = [], False
    for line in text.splitlines():
        if line.startswith("---"):
            started = True
            continue
        if not started or not line.strip():
            continue
        parts = line.split()
        # form type can contain spaces ("SC 13G"), so parse from the right
        filename, _filed, cik = parts[-1], parts[-2], parts[-3]
        m = FORM_RE.match(line)
        form = m.group(1) if m else parts[0]
        if cik.isdigit():
            out.append((form, int(cik), filename))
    return out


def pending_days(conn, job, lookback):
    """Days in the last `lookback` days (to yesterday) not yet processed by `job`."""
    today = date.today()
    days = [today - timedelta(d) for d in range(lookback, 0, -1)]
    days = [d for d in days if d.weekday() < 5]
    done = {r[0] for r in conn.execute(
        "SELECT day FROM sec_index_done WHERE job = %s AND day >= %s", (job, days[0] if days else today))}
    return [d for d in days if d not in done]


def mark_done(conn, job, day):
    conn.execute("INSERT INTO sec_index_done (job, day) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                 (job, day))
    conn.commit()


def missing_ok(day):
    """An index still missing 3+ days later is a holiday: safe to mark done."""
    return (date.today() - day).days >= 3
