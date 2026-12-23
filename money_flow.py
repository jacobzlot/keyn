"""
Money going into and out of a stock, estimated from its 5-minute bars.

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
    return [{"d": d, "in": round(a), "out": round(b)} for d, (a, b) in sorted(days.items())][-keep:]
