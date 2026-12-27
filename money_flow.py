"""
Money going into and out of a stock, estimated from its 5-minute bars, and from hourly ones before those.

Every trade has a buyer and a seller, and only paid data says who was in the hurry. The usual estimate
("bulk volume classification", Easley, López de Prado and O'Hara) splits each bar's trading by its price
move: a bar that rose much more than bars usually do was mostly buying, one that didn't move was half and half.
The opening and closing auctions fill huge orders at one price, so the part of a bar far above the day's usual
size also counts as half and half; otherwise a single bar would decide the day.
"""
import datetime
import math
import statistics
from zoneinfo import ZoneInfo

OPEN, CLOSE = datetime.time(9, 30), datetime.time(16, 0)
BIG = 5   # times the day's median bar


def _share_bought(z):
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def by_day(ts, opens, closes, volumes, tz="America/New_York", keep=21):
    """[{"d": day, "in": dollars, "out": dollars}] of regular trading, oldest first."""
    zone, bars, prev = ZoneInfo(tz), [], None
    for t, o, c, v in zip(ts, opens, closes, volumes):
        at = datetime.datetime.fromtimestamp(t, zone)
        if not c or not v or not OPEN <= at.time() < CLOSE:
            continue
        day = at.date().isoformat()
        start = prev[1] if prev and prev[0] == day else o   # the jump overnight is nobody's trading
        prev = (day, c)
        if start:
            bars.append((day, c / start - 1, c * v))
    sizes = {}
    for day, _, m in bars:
        sizes.setdefault(day, []).append(m)
    cap = {day: BIG * statistics.median(x) for day, x in sizes.items()}
    traded = sum(min(m, cap[day]) for day, _, m in bars)
    if not traded:
        return []
    usual = math.sqrt(sum(r * r * min(m, cap[day]) for day, r, m in bars) / traded)
    days = {}
    for day, r, m in bars:
        k = min(m, cap[day])
        bought = k * _share_bought(r / usual if usual else 0) + (m - k) / 2
        x = days.setdefault(day, [0.0, 0.0])
        x[0] += bought
        x[1] += m - bought
    return [{"d": d, "in": round(a), "out": round(b)} for d, (a, b) in sorted(days.items())][-(keep or 0):]


def join(fine, coarse):
    """Days from 5-minute bars, with the days before them from hourly bars.

    Yahoo keeps 5-minute bars for 60 days and hourly ones for two years. Both lean the same way on a day, but fewer
    bars cancel out less, so the hourly lean is brought to the usual size of the 5-minute one on the days that have both.
    """
    if not fine or not coarse:
        return fine or coarse
    lean = lambda x: (x["in"] - x["out"]) / ((x["in"] + x["out"]) or 1)
    old = {x["d"]: x for x in coarse}
    both = [(lean(x), lean(old[x["d"]])) for x in fine if x["d"] in old]
    a, b = (math.sqrt(sum(p[i] ** 2 for p in both)) for i in (0, 1))
    k = min(1, a / b) if b else 1
    out = []
    for x in coarse:
        if x["d"] < fine[0]["d"]:
            total = x["in"] + x["out"]
            bought = round(total * (1 + lean(x) * k) / 2)
            out.append({"d": x["d"], "in": bought, "out": total - bought})
    return out + fine


def by_period(days, start, keep):
    """The days added up by the period each falls in; start(date) is the first date of that period."""
    out = {}
    for x in days:
        p = out.setdefault(start(datetime.date.fromisoformat(x["d"])).isoformat(), [0, 0])
        p[0] += x["in"]
        p[1] += x["out"]
    return [{"d": d, "in": a, "out": b} for d, (a, b) in sorted(out.items())][-keep:]


def periods(fine, coarse):
    """{"days", "weeks", "months"}, oldest first: a month of days, half a year of weeks and a year of months."""
    days = join(fine, coarse)
    weeks = by_period(days, lambda d: d - datetime.timedelta(days=d.weekday()), 27)
    months = by_period(days, lambda d: d.replace(day=1), 13)
    if not coarse:   # 60 days start in the middle of a week and a month
        weeks, months = weeks[1:], months[1:]
    return {"days": days[-21:], "weeks": weeks[-26:], "months": months[-12:]}
