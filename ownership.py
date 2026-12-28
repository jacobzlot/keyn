"""
Ownership on the stock page: who owns the company (13F filings), what insiders trade (Form 4) and how
much is sold short (FINRA).

Every one of these reports gives share counts as they were on its day. After a stock split they are not
comparable with today's shares, so they are brought to today's count here (SanDisk's 8-for-1 split in
November 2026 made funds look like they owned 9% of it instead of 73%).
"""
import datetime
import math

def filing_url(cik, accession):
    """A filing's own page on SEC.gov."""
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/{accession}-index.htm" if cik and accession else None


HOLLOW = 0.1      # a filing with under a tenth of the positions of the quarter next to it leaves most of them out
PARTIAL = 0.5     # a quarter with under half the funds of the next one was only partly collected


def _day(d):
    return d if isinstance(d, datetime.date) else datetime.date.fromisoformat(str(d)[:10])


def factor(splits, day):
    """What a share of `day` is in today's shares. splits: [(date, ratio)]."""
    return math.prod(k for d, k in splits or () if d > _day(day))


def trades_today(rows, splits):
    """Form 4 rows in today's shares and prices (values don't change)."""
    for r in rows if splits else ():
        day = r.get("trade_date") or r.get("filed_date")
        f = factor(splits, day) if day else 1
        if f == 1:
            continue
        for k in ("shares", "shares_after"):
            if r.get(k) is not None:
                r[k] = r[k] * f
        if r.get("price"):
            r["price"] = r["price"] / f
    return rows


def reported(filers, beside):
    """The filers whose report for a quarter lists what they own. filers, beside: {filer: positions} for the quarter and the
    one next to it. Some may keep their holdings confidential for a year and file an almost empty report until
    then (Norges Bank, every second quarter): that says nothing about what they sold."""
    return {c for c, n in filers.items() if n and n >= HOLLOW * (beside.get(c) or 0)}


def funds(cur, prev, filed, filed_prev, shares_out=None, price=None, f_cur=1, f_prev=1):
    """The funds that own a stock this quarter and how they changed since the last.
    cur, prev: {filer: {name, shares, value, accession}}. filed, filed_prev: the filers that reported each quarter at all; one
    that hasn't reported yet has not sold, and one that is new to the filings has not bought.
    f_cur, f_prev: the two quarters' shares in today's."""
    if not cur:
        return None
    now = {c: r["shares"] * f_cur for c, r in cur.items() if r["shares"]}
    was = {c: r["shares"] * f_prev for c, r in prev.items() if r["shares"]}
    worth = lambda c: now[c] * price if price else cur[c]["value"]
    known = bool(was)

    def status(c):
        if not known or c not in filed_prev:
            return None
        if c not in was:
            return "new"
        d = now[c] / was[c] - 1
        return "increased" if d > 0.0005 else "decreased" if d < -0.0005 else "unchanged"
    st = {c: status(c) for c in now}
    gone = [c for c in was if c not in now and c in filed]
    # the change is like for like: only funds that reported both quarters
    a, b = sum(v for c, v in was.items() if c in filed), sum(v for c, v in now.items() if c in filed_prev)
    count = lambda s: sum(1 for x in st.values() if x == s) if known else None
    order = sorted(now, key=now.get, reverse=True)
    pct = lambda v: round(v / shares_out * 100, 3) if shares_out else None
    grew = lambda s: round(sum(abs(now[c] - was.get(c, 0)) for c, x in st.items() if x == s))
    total = sum(now.values())
    return {
        "holders": len(now), "shares": round(total), "ownership_pct": pct(total),
        "value": round(total * price) if price else sum(r["value"] or 0 for r in cur.values()),
        "shares_change_pct": round((b / a - 1) * 100, 2) if known and a else None,
        "new_positions": count("new"), "closed_positions": len(gone) if known else None,
        "increased": count("increased"), "decreased": count("decreased"), "unchanged": count("unchanged"),
        # the shares behind those counts: what came in and what went out, in today's shares
        "flow": {"increased": grew("increased"), "new": grew("new"), "decreased": grew("decreased"),
                 "closed": round(sum(was[c] for c in gone))} if known else None,
        "late": sum(1 for c in was if c not in now and c not in filed) if known else None,
        "top10_pct": pct(sum(now[c] for c in order[:10])),
        "list": [{"name": cur[c]["name"], "shares": round(now[c]), "value": worth(c), "pct_out": pct(now[c]), "status": st[c], "cik": c,
                  "url": filing_url(c, cur[c].get("accession")),
                  "prev_shares": round(was[c]) if c in was else None,
                  "change": round(now[c] - was[c]) if c in was else None} for c in order],
        "closed": [{"name": prev[c]["name"], "prev_shares": round(was[c]), "prev_pct": pct(was[c]),
                    "url": filing_url(c, prev[c].get("accession"))}
                   for c in sorted(gone, key=was.get, reverse=True)],
    }


def cost(before, shares, price, period, bought_in=False):
    """What a fund paid a share, estimated: {cost, since, early} in today's shares, or None when it can't be told.
    before: its position a quarter earlier from fund_costs {shares, paid, since, early} (shares in today's), or None.
    price: the stock's average over the quarter `period`, at which the shares it added are counted."""
    if not shares:
        return None
    if not before:
        return {"cost": price, "since": str(period), "early": False} if bought_in and price else None
    had, paid = before["shares"], before["paid"]
    if paid is None or (shares > had and not price):
        return None
    paid = paid + (shares - had) * price if shares > had else paid * shares / had
    return {"cost": paid / shares, "since": str(before["since"]) if before["since"] else None, "early": bool(before["early"])} if paid > 0 else None


def bias(days, closes, since):
    """Shares owned before a fund's reports begin are counted at the price of that first quarter, `since`. "high" when the
    stock was usually cheaper in the ten years before (it likely paid less), "low" when it was dearer, None when it can't be told."""
    start = datetime.date(since.year, since.month - 2, 1)
    then = [c for d, c in zip(days, closes) if start <= d <= since]
    ago = [c for d, c in zip(days, closes) if start.replace(year=start.year - 10) <= d < start]
    if not then or len(ago) < 26:   # weekly closes: half a year
        return None
    k = (sum(ago) / len(ago)) / (sum(then) / len(then))
    return "high" if k < 0.95 else "low" if k > 1.05 else None


def quarters(rows, splits, shares_out=None):
    """[{period, holders, shares, ownership_pct}] oldest first, without a first quarter that was only partly collected."""
    out = []
    for r in rows:
        n = r["shares"] * factor(splits, r["period"])
        out.append({"period": str(r["period"]), "holders": r["holders"], "shares": round(n),
                    "ownership_pct": round(n / shares_out * 100, 2) if shares_out else None})
    while len(out) > 1 and out[0]["holders"] < out[1]["holders"] * PARTIAL:
        out.pop(0)
    return out


def stakes(rows, today=None, days=365, n=12, recent=90):
    """What each insider bought and sold on the market over the past year next to what they still hold, the biggest first.
    rows: Form 4 rows newest first, in today's shares. Shares held directly and through a trust are reported apart,
    each with its own balance, so the latest of each is added up. pay: the part of `sold` that came from options used or
    shares received the same day (less what was kept back for tax), so it never was part of what they held.
    recent: how much of what they did hold went in the past `recent` days."""
    today = today or datetime.date.today()
    since, new, by = today - datetime.timedelta(days=days), str(today - datetime.timedelta(days=recent)), {}
    for r in rows:
        if not r.get("trade_date") or _day(r["trade_date"]) < since:
            continue
        p = by.setdefault(r["owner_name"], {"name": r["owner_name"], "role": r.get("relationship"), "sold": 0, "bought": 0,
                                            "sold_value": 0, "bought_value": 0, "last": None, "held": {}, "days": {}})
        key = (str(r["trade_date"]), r.get("accession") or "", r.get("seq") or 0)
        side = r.get("direct") is not False
        if r.get("shares_after") is not None and (side not in p["held"] or key > p["held"][side][0]):
            p["held"][side] = (key, r["shares_after"])
        d = p["days"].setdefault(str(r["trade_date"]), {"got": 0, "sold": 0})
        if r.get("code") in ("M", "X", "A") and r.get("acquired") is not False:
            d["got"] += r.get("shares") or 0
        elif r.get("code") == "F":
            d["got"] -= r.get("shares") or 0
        elif r.get("code") == "S":
            d["sold"] += r.get("shares") or 0
        if r.get("code") in ("P", "S"):
            k = "sold" if r["code"] == "S" else "bought"
            p[k] += r.get("shares") or 0
            p[k + "_value"] += r.get("value") or 0
            p["last"] = max(p["last"] or "", str(r["trade_date"]))
    out = [{**{k: v for k, v in p.items() if k not in ("held", "days")},
            "pay": sum(min(d["sold"], max(0, d["got"])) for d in p["days"].values()),
            "recent": sum(max(0, d["sold"] - max(0, d["got"])) for day, d in p["days"].items() if day >= new), "kept": sum(v for _, v in p["held"].values()) if p["held"] else None}
           for p in by.values() if p["last"]]
    return sorted(out, key=lambda p: -(p["sold_value"] + p["bought_value"]))[:n]


def free_float(told, shares, total=None, insiders=None, short=None, short_pct=None, ipo=None, listed=None, today=None):
    """The shares that trade freely, or None when nobody can say. Yahoo's count (told) is right for most stocks but can
    be in other units: home-market shares for a foreign listing, every class together for a company with several, or a
    number from before the listing for a new one. So it has to fit the other counts:

      shares, total      this class, and every class in this class's units
      insiders           the part insiders hold (0 to 1)
      short, short_pct   Yahoo's shares sold short and their part of the float (0 to 1): together a second float
      ipo, listed        shares sold in the IPO in today's shares, and the first day of trading"""
    age = ((today or datetime.date.today()) - _day(listed)).days if listed else None
    if not shares or shares <= 0:
        return told or None
    total = max(total or 0, shares)
    f = told if told and told > 0 else None
    if f and f > total * 1.05:
        f = None                          # more than there are: other units
    elif f and f > shares * 1.05:
        f = f / total * shares            # every class together: this one's part
    tiny, crowded = f and f < shares * 0.1 and (insiders or 0) < 0.5, f and short and short > f / 2
    second = short / short_pct if short and short_pct else None
    if tiny or crowded:   # tiny without a big insider, or over half of it sold short: only if Yahoo's second float agrees
        if not second or not 0.5 < second / f < 2:
            f = None
    if f is None and (age is None or age > 365):   # by then whoever was locked up can sell
        f = shares * (1 - min(max(insiders or 0, 0), 0.95))
        if second and short > f / 2:      # insiders counted by votes or with another class
            f = min(max(second, f), shares)
    if ipo and age is not None and age <= 730:     # what the public bought in the IPO trades from the first day
        f = max(f or 0, min(ipo, shares))
    return f


def short_history(reports, filings, splits, float_now, shares_now=None):
    """[{date, shares, pct, days}] newest first: the shares sold short in today's shares, as a share of those that trade
    freely. reports: [(date, shares short, average daily volume)]. Past floats are today's scaled by the shares
    outstanding at the time (filings: [(period end, shares)], newest first). No pct when the float isn't known."""
    so = []
    for d, n in filings:
        f = factor(splits, d)   # some filings already count a split that came after their period
        near = lambda x: abs(math.log(x / shares_now)) if shares_now else 0
        so.append((_day(d), n * f if f != 1 and shares_now and near(n * f) < near(n) else n))

    def float_at(day):
        if not so:
            return float_now
        k = next((n for d, n in so if d <= day), so[-1][1]) / so[0][1]
        return float_now * k if 0.5 < k < 2 else float_now
    out = []
    for d, q, vol in reports:
        day = _day(d)
        n = q * factor(splits, day)
        out.append({"date": str(d), "shares": round(n), "pct": n / float_at(day) * 100 if float_now else None,
                    "days": round(q / vol, 2) if vol else None})
    return out
