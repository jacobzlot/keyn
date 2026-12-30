"""
Valuation > Forecast on the stock page: what each Wall Street firm says now, and how the average price
target moved over the past year next to the price (/api/stock/<sym>/forecast).

Built from analyst_actions (jobs/analysts.py), one row per rating or target change. Yahoo leaves targets
from before a stock split as they were published, so they are divided by the split here.
"""
import bisect
import datetime
import math

VALID_DAYS = 365          # a target is for the next 12 months; after that it no longer counts
MIN_FIRMS = 3             # fewer targets than this don't make an average
SANE = (0.2, 5.0)         # target / price outside this: another currency or share unit, not a forecast
HISTORY_DAYS = 365
EARLIER = 3               # calls before the latest one, for the firm's card


def _split_factor(day, splits):
    """What a price quoted on `day` must be divided by to be in today's shares."""
    f = 1.0
    for d, ratio in splits:
        if day < d:
            f *= ratio
    return f


def all_splits(long_splits, profile):
    """[(date, ratio)] ascending. price_long has every split but a stock can wait days for its first row
    and a month for a refresh; the company profile knows the latest one sooner."""
    from statements import parse_splits, ratio_of
    out = parse_splits(long_splits)
    day, x = (profile or {}).get("split_date"), ratio_of((profile or {}).get("split_factor"))
    if day and x and x != 1 and not any(abs((d - day).days) <= 7 for d, _ in out):
        out.append((day, x))
    return sorted(out)


def dividend_years(divs, days, closes, today, n=10):
    """[[year, paid for each share, payments, average price, paid without specials, uneven]] ascending, the last n calendar years. divs: [[day, amount]]
    and closes: weekly, both on today's shares (price_long). A year without payments counts as 0, one whose payments are
    partly missing as None. This year is left out until it has as many payments as the last one: half a year would look
    like a cut. uneven: one payment is far above the others in most years (HSBC, CME), so it is no special, and four times
    the latest payment says nothing about a year."""
    paid = {}
    for d, a in sorted((str(d), a) for d, a in divs or [] if a and a > 0):
        paid.setdefault(int(d[:4]), []).append((d[5:], a))
    if not paid:
        return []
    count = lambda y: len(paid.get(y, []))
    usual = sorted(map(len, paid.values()))[len(paid) // 2]
    for y in range(min(paid), today.year):   # a payment some days across New Year belongs to the year that is short of one
        if count(y) == usual - 1 and count(y + 1) == usual + 1 and paid[y + 1][0][0] <= "01-15":
            paid.setdefault(y, []).append(paid[y + 1].pop(0))
        elif count(y) == usual + 1 and count(y + 1) == usual - 1 and paid[y][-1][0] >= "12-15":
            paid.setdefault(y + 1, []).insert(0, paid[y].pop())
    due = lambda y: max(1, min(usual, count(y - 1)))   # a special made last year one longer: this one isn't short
    last = today.year if count(today.year) >= due(today.year) else today.year - 1
    if 0 < count(last) < due(last):
        last -= 1
    price = {}
    for d, c in zip(days or [], closes or []):
        if c and c > 0:
            price.setdefault(int(str(d)[:4]), []).append(c)
    def big(y):
        xs = sorted(a for _, a in paid.get(y, []))
        return bool(xs) and xs[-1] > 1.5 * xs[len(xs) // 2]
    uneven = big(last) and sum(map(big, range(last - 3, last + 1))) >= 3

    def regular(y):   # specials are far above the year's usual payment, sometimes in one sum with it
        xs = sorted(a for _, a in paid.get(y, []))
        if uneven:
            return round(sum(xs), 4)
        reg = [a for a in xs if a <= 1.5 * xs[len(xs) // 2]]
        return round(sum(reg) / len(reg) * min(len(xs), max(usual, len(reg))), 4) if reg else 0
    hole = lambda y: y > min(paid) and count(y) < count(y - 1) == count(y + 1)
    return [[y, None if hole(y) else round(sum(a for _, a in paid.get(y, [])), 4), count(y),
             round(sum(price[y]) / len(price[y]), 4) if y in price else None, regular(y), uneven]
            for y in range(max(min(paid), last - n + 1), last + 1)]


def _prior(quoted, target, price, day, splits):
    """The target a firm had before this call, in today's shares. Yahoo quotes it with every call, so it is right even when
    a call in between is missing from the list. Shortly after a split it can still be from before it (JP Morgan on
    SanDisk: $2,250, then $281 after an 8-for-1 split), so the reading closest to the new target counts."""
    if not quoted:
        return None
    now = quoted / _split_factor(day, splits)
    recent = [r for d, r in splits if d <= day < d + datetime.timedelta(days=VALID_DAYS)]
    fit = [p for p in [now] + [now / r for r in recent] if not price or SANE[0] <= p / price <= SANE[1]]
    if not fit:
        return None
    p = min(fit, key=lambda p: abs(math.log(p / target)))
    return target if recent and abs(p / target - 1) < 0.005 else p   # $281.25 is a rounded $281, not a cut


def clean_actions(acts, days, closes, splits):
    """analyst_actions rows -> [{firm, day, grade, was, action, target, prior}] oldest first, targets in
    today's shares. days / closes: split-adjusted daily closes, ascending."""
    def close_on(day):
        i = bisect.bisect_right(days, day) - 1
        return closes[max(i, 0)] if days else None

    out, last = [], {}
    for a in sorted(acts, key=lambda a: a["graded_at"]):
        firm, day = (a["firm"] or "").strip(), a["graded_at"].date()
        if not firm:
            continue
        px, tgt = close_on(day), a["pt_current"] or None
        if tgt:
            tgt /= _split_factor(day, splits)
            if px and not SANE[0] <= tgt / px <= SANE[1]:
                tgt = None
        before = last.get(firm)
        prior = _prior(a["pt_prior"], tgt, px, day, splits) if tgt else None
        before = last.get(firm)
        if prior is None and before:
            prior = before["target"]
        row = {"firm": firm, "day": day, "at": a["graded_at"], "grade": a["to_grade"], "was": a["from_grade"],
               "action": a["action"], "target": tgt, "prior": prior}
        out.append(row)
        # a call without a target leaves the firm's last one standing
        last[firm] = {"target": tgt or (before and before["target"])}
    return out


def target_history(rows, days, closes, today):
    """Weekly points over the past year, ending on the last close: the price, and the average of every
    firm's latest target that was under a year old that day."""
    if not days:
        return []
    per = {}
    for r in rows:
        if r["target"]:
            per.setdefault(r["firm"], []).append((r["day"], r["target"]))
    out, day = [], days[-1]
    start = today - datetime.timedelta(days=HISTORY_DAYS)
    while day >= start and day >= days[0]:
        i = bisect.bisect_right(days, day) - 1
        live = []
        for calls in per.values():
            k = bisect.bisect_right([d for d, _ in calls], day) - 1
            if k >= 0 and (day - calls[k][0]).days <= VALID_DAYS:
                live.append(calls[k][1])
        out.append({"d": day.isoformat(), "p": round(closes[i], 4),
                    "t": round(sum(live) / len(live), 2) if len(live) >= MIN_FIRMS else None, "n": len(live)})
        day -= datetime.timedelta(days=7)
    return out[::-1]


def revisions(rows, today, days):
    """How the same firms' targets compare with `days` ago: {days, n, up, down, change}, change being the average
    target now against then. None when fewer than MIN_FIRMS had one at both times, each under a year old that day."""
    then_day = today - datetime.timedelta(days=days)
    per = {}
    for r in rows:
        if r["target"]:
            per.setdefault(r["firm"], []).append((r["day"], r["target"]))

    def at(calls, day):
        hit = [(d, t) for d, t in calls if d <= day]
        return hit[-1][1] if hit and (day - hit[-1][0]).days <= VALID_DAYS else None

    both = [(a, b) for a, b in ((at(c, then_day), at(c, today)) for c in per.values()) if a and b]
    if len(both) < MIN_FIRMS:
        return None
    return {"days": days, "n": len(both), "up": sum(b > a * 1.001 for a, b in both), "down": sum(b < a * 0.999 for a, b in both),
            "change": round(sum(b for _, b in both) / sum(a for a, _ in both) - 1, 4)}


def firms_now(rows, scores, to_rating, today):
    """Each firm's latest call from the past year, newest first. scores: {firm: analyst_scores row}."""
    from features.ratings import k_score
    latest, calls = {}, {}
    for r in rows:
        calls.setdefault(r["firm"], []).append(r)
        if (today - r["day"]).days <= VALID_DAYS:
            latest[r["firm"]] = r
    price = lambda v: v and round(v, 2)
    out = []
    for r in sorted(latest.values(), key=lambda r: r["at"], reverse=True):
        s = scores.get(r["firm"]) or {}
        out.append({"firm": r["firm"], "rating": to_rating(r["grade"]), "grade": r["grade"], "was": r["was"],
                    "action": r["action"], "at": r["at"].isoformat(),
                    "target": price(r["target"]), "prior": price(r["prior"]),
                    "k": k_score(s.get("percentile")), "rank": s.get("rank"), "right": s.get("success_rate"), "beat": s.get("avg_excess"), "calls": s.get("scored"),
                    "before": [{"at": c["at"].isoformat(), "rating": to_rating(c["grade"]), "grade": c["grade"], "was": c["was"], "action": c["action"],
                                "target": price(c["target"]), "prior": price(c["prior"])} for c in calls[r["firm"]][-1 - EARLIER:-1][::-1]]})
    return out


def top_firms(firms, last_split, price, min_k):
    """The best-scored firms' average target, by the screener's Top Target rule (screener_data._extras):
    calls since the last split, targets of a plausible size."""
    ts = [f["target"] for f in firms
          if (f["k"] or 0) >= min_k and f["rating"] and f["target"]
          and (not last_split or datetime.date.fromisoformat(f["at"][:10]) >= last_split)
          and (not price or SANE[0] * price <= f["target"] <= SANE[1] * price)]
    return {"n": len(ts), "target": round(sum(ts) / len(ts), 2)} if ts else None


def restate(rows, splits, shares_now):
    """Statements (dicts with period_end, net_income, eps_diluted, shares_out) with the per-share figures on today's
    share count. A filing gives them as they were on its day, and later filings restate only some of the older ones, for
    the splits up to their own day. So each figure gets the splits after some day, none to all since its period: those
    that bring its share count nearest to today's."""
    if not splits or not shares_now or shares_now <= 0:
        return rows
    near = lambda n: abs(math.log(n / shares_now))
    for r in rows:   # a split in the last weeks of a period can be missing from its filing too
        end = datetime.date.fromisoformat(str(r["period_end"])) - datetime.timedelta(days=45)
        fs = [1]
        for d, k in sorted(splits, reverse=True):
            if d > end and k > 0:
                fs.append(fs[-1] * k)
        if min(fs) < 1:   # reverse splits come with new shares, which look like a part of them: all or none
            fs = [1, fs[-1]]
        eps, ni, sh = r.get("eps_diluted"), r.get("net_income"), r.get("shares_out")
        if eps and ni and ni / eps > 0 and (f := min(fs, key=lambda f: near(ni / eps * f))) != 1:
            r["eps_diluted"] = round(eps / f, 4)
        if sh and sh > 0 and (f := min(fs, key=lambda f: near(sh * f))) != 1:
            r["shares_out"] = sh * f
    return rows


def load(q, sym, today=None):
    """q(sql, params) -> list of dict rows. None when no firm has made a call on the stock in three years."""
    from features.ratings import grade_to_rating
    from screener_data import TOP_K
    today = today or datetime.date.today()
    acts = q("""SELECT firm, graded_at, action, from_grade, to_grade, pt_prior, pt_current
                FROM analyst_actions WHERE symbol = %s ORDER BY graded_at""", (sym,))
    if not acts:
        return None
    px = q("""SELECT day, close FROM price_daily WHERE symbol = %s AND close > 0
              AND day >= CURRENT_DATE - 740 ORDER BY day""", (sym,))
    days, closes = [r["day"] for r in px], [r["close"] for r in px]
    ls = q("SELECT splits FROM price_long WHERE symbol = %s", (sym,))
    pr = q("SELECT split_date, split_factor FROM company_profile WHERE symbol = %s", (sym,))
    splits = all_splits(ls[0]["splits"] if ls else None, pr[0] if pr else None)
    rows = clean_actions(acts, days, closes, splits)
    names = sorted({r["firm"] for r in rows})
    scores = {r["entity"]: r for r in q("""SELECT entity, percentile, rank, success_rate, avg_excess, scored FROM analyst_scores
                                           WHERE kind = 'firm' AND entity = ANY(%s)""", (names,))}
    firms = firms_now(rows, scores, grade_to_rating, today)
    recent = [d for d, _ in splits]
    return {"symbol": sym, "firms": firms, "history": target_history(rows, days, closes, today),
            "top": top_firms(firms, recent[-1] if recent else None, closes[-1] if closes else None, TOP_K),
            "top_k": TOP_K, "revisions": [r for r in (revisions(rows, today, d) for d in (90, 365)) if r]}
