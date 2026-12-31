"""
Portfolio analytics (plan feature "portfolio_analytics").

  POST /api/portfolio/analytics
      {"holdings": [{"symbol": "AAPL", "shares": 10, "avgCost": 182.5, "buyDate": "2024-03-01"}, ...],
       "cash": 1500}

The browser owns the portfolio (keyn_portfolio and keyn_cash in localStorage, synced to the
account; holdings from a linked brokerage have no buy date) and sends it with each request.
Nothing about it is stored and results are never cached. Only what everyone shares is: daily
price histories with dividends, each stock's profile, the S&P 500's sector weights.

  returns    time-weighted return of the holdings from their buy dates against SPY, dividends
             reinvested in both, over 1M, 3M, YTD, 1Y and since the first buy, plus the chart
  sectors    weight by sector (tickers table, else Yahoo's profile; funds split by their own
             sector weights) against the S&P 500 members' cap-weighted sector weights
  dividends  trailing 12-month income, forward annual income, yield on cost, current yield and
             the next ex-dividend dates
  risk       beta, volatility, max drawdown, Sharpe ratio and correlation with SPY of the current
             holdings over the past year, and how concentrated they are

Prices: Yahoo's daily chart (closes, adjusted closes, dividend events), stored price_daily rows
when Yahoo has nothing. Every ratio is a fraction (0.12 = 12%).
"""
import bisect
import datetime
import logging
import math
import re
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from zoneinfo import ZoneInfo

from flask import Blueprint, request

import db
from features.common import ApiError, body, ok, rate_limit, rows
from features.plans import require_feature

bp = Blueprint("portfolio", __name__)
log = logging.getLogger("keyn.portfolio")

# Set by features.register from app.py; None when the blueprint runs on its own (tests)
YAHOO_GET = None   # yahoo_get(path, params, crumb=False, timeout=8) -> JSON
CACHED = None      # cached(key, ttl, fn): shared TTL cache, one fetch at a time, stale copy on failure

MAX_ENTRIES = 400          # entries in a request (a stock held by hand and at a broker is two)
MAX_HOLDINGS = 200         # different symbols
MAX_BODY = 256 * 1024
RATE = (30, 600)           # requests per user (or address) per 10 minutes
HISTORY_TTL = 3600
INFO_TTL = 12 * 3600
BENCH_TTL = 6 * 3600
INFO_LOOKUPS = 60          # Yahoo profiles fetched per request at most, largest holdings first
DEADLINE = 20.0            # seconds to gather data before working with what came back
YEAR = 252                 # trading days
MIN_RISK_DAYS = 60
RF_FALLBACK = 0.04
BENCH = "SPY"
RF_SYMBOL = "^IRX"         # 13-week Treasury bill yield, in percent
OTHER = "Other"
SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-^=]{0,19}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RANGES = (("2y", 730), ("5y", 1826), ("10y", 3652), ("max", None))   # Yahoo range, days it covers
NY = ZoneInfo("America/New_York")

# Yahoo's sector names (profiles and fund breakdowns) as the tickers table writes them (jobs/sectors.py)
YAHOO_SECTORS = {
    "technology": "Technology", "healthcare": "Healthcare", "financial services": "Financial",
    "financial": "Financial", "consumer cyclical": "Consumer Cyclical",
    "consumer defensive": "Consumer Defensive", "basic materials": "Basic Materials",
    "communication services": "Communication Services", "energy": "Energy",
    "industrials": "Industrials", "realestate": "Real Estate", "real estate": "Real Estate",
    "utilities": "Utilities",
}

_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="portfolio")


# ── Small helpers ───────────────────────────────────────────────────────────
def _num(v):
    """A finite float from a number (or numeric text), else None."""
    if isinstance(v, bool):
        return None
    if isinstance(v, str):
        if len(v) > 40:
            return None
        try:
            v = float(v.strip())
        except ValueError:
            return None
    if isinstance(v, (int, float)) and math.isfinite(v):
        return float(v)
    return None


def _f(v, nd=6):
    """Rounded for JSON; None for missing or non-finite values."""
    return round(v, nd) if isinstance(v, (int, float)) and math.isfinite(v) else None


def _sig(v):
    """Seven significant digits: plenty for prices, and keeps cached histories small."""
    return float(f"{v:.7g}")


def _iso(d):
    return d.isoformat()


def _add_months(d, months):
    m = d.month - 1 + months
    y, m = d.year + m // 12, m % 12 + 1
    last = (datetime.date(y + (m == 12), m % 12 + 1, 1) - datetime.timedelta(days=1)).day
    return datetime.date(y, m, min(d.day, last))


def _today():
    return datetime.datetime.now(NY).date()


def _symbol(v):
    if not isinstance(v, str):
        return None
    s = re.sub(r"^([A-Z]{1,5})[./ ]([A-Z])$", r"\1-\2", v.strip().upper())   # BRK.B -> BRK-B (Yahoo's form)
    return s if SYMBOL_RE.match(s) else None


def _date(v):
    if not isinstance(v, str) or not DATE_RE.match(v.strip()):
        return None
    try:
        d = datetime.date.fromisoformat(v.strip())
    except ValueError:
        return None
    return d if d.year >= 1900 else None


def _sector_name(s):
    if not s or not isinstance(s, str):
        return None
    return YAHOO_SECTORS.get(s.strip().lower().replace("_", " ")) or s.strip()


def _raw(v):
    return v.get("raw") if isinstance(v, dict) else v


def _client_ip():
    fwd = request.headers.get("X-Forwarded-For", "")
    return (fwd.split(",")[0].strip() or request.remote_addr or "unknown")[:64]


_local, _local_lock = {}, threading.Lock()


def _cache(key, ttl, fn):
    if CACHED is not None:
        return CACHED(key, ttl, fn)
    hit = _local.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    value = fn()
    with _local_lock:
        if len(_local) > 2000:
            _local.clear()
        _local[key] = (time.time() + ttl, value)
    return value


def _gather(jobs, until):
    """{key: fn()} run on the pool until the deadline; a failure or a late answer is None.
    Late jobs keep running and land in the cache for the next request."""
    futs = {_pool.submit(fn): k for k, fn in jobs.items()}
    done, _ = wait(futs, timeout=max(0.1, until - time.monotonic()))
    out = {}
    for f, k in futs.items():
        out[k] = None
        if f in done:
            try:
                out[k] = f.result()
            except Exception as e:
                log.info("portfolio data %s: %s", k, e)
    return out


# ── Input ───────────────────────────────────────────────────────────────────
def parse(data, today):
    """{"lots": [{symbol, shares, cost, buy}], "cash", "skipped"} from the request body."""
    raw = data.get("holdings")
    if not isinstance(raw, list):
        raise ApiError("holdings must be a list")
    if len(raw) > MAX_ENTRIES:
        raise ApiError(f"Analytics cover up to {MAX_HOLDINGS} holdings.")
    lots, skipped = [], []
    for h in raw:
        if not isinstance(h, dict):
            continue
        sym = _symbol(h.get("symbol"))
        if not sym:
            skipped.append({"symbol": str(h.get("symbol") or "")[:20], "reason": "Not a symbol we recognize"})
            continue
        shares = _num(h.get("shares"))
        if shares is None or not 0 < shares <= 1e10:
            skipped.append({"symbol": sym, "reason": "No share count"})
            continue
        cost = _num(h.get("avgCost"))
        if cost is not None and not 0 < cost <= 1e7:
            cost = None
        buy = _date(h.get("buyDate"))
        if buy and buy > today:
            buy = today
        lots.append({"symbol": sym, "shares": shares, "cost": cost, "buy": buy})
    if len({lot["symbol"] for lot in lots}) > MAX_HOLDINGS:
        raise ApiError(f"Analytics cover up to {MAX_HOLDINGS} different holdings.")
    cash = _num(data.get("cash"))
    return {"lots": lots, "cash": min(cash, 1e12) if cash and cash > 0 else 0.0, "skipped": skipped}


# ── Data: price histories, profiles, S&P 500 sectors ────────────────────────
def _parse_chart(d):
    """Yahoo's chart reply as {"d": [YYYY-MM-DD], "c": [close], "a": [adjusted close],
    "div": [[ex-date, amount per share]], "currency"}. Days are the exchange's own."""
    r = (((d or {}).get("chart") or {}).get("result") or [None])[0] or {}
    meta = r.get("meta") or {}
    off = meta.get("gmtoffset") or 0
    ts = r.get("timestamp") or []
    ind = r.get("indicators") or {}
    close = ((ind.get("quote") or [{}])[0] or {}).get("close") or []
    adj = ((ind.get("adjclose") or [{}])[0] or {}).get("adjclose") or close
    epoch = datetime.datetime(1970, 1, 1)

    def day(t):
        return (epoch + datetime.timedelta(seconds=t + off)).date().isoformat()

    ds, cs, adjs = [], [], []
    for t, c, a in zip(ts, close, adj):
        c, a = _num(c), _num(a)
        if t is None or not c or not a or c <= 0 or a <= 0:
            continue
        k = day(t)
        if ds and k <= ds[-1]:
            if k == ds[-1]:     # today's bar repeated: keep the later one
                cs[-1], adjs[-1] = _sig(c), _sig(a)
            continue
        ds.append(k)
        cs.append(_sig(c))
        adjs.append(_sig(a))
    divs = []
    for e in ((r.get("events") or {}).get("dividends") or {}).values():
        amt, t = _num((e or {}).get("amount")), (e or {}).get("date")
        if amt and amt > 0 and isinstance(t, (int, float)):
            divs.append([day(int(t)), _sig(amt)])
    divs.sort()
    return {"d": ds, "c": cs, "a": adjs, "div": divs, "currency": meta.get("currency")}


def _history_db(sym, start):
    """Stored daily closes (no dividends). Rows without an adjusted close carry the last factor forward."""
    if not db.enabled():
        return None
    try:
        rs = rows("SELECT day, close, adj_close FROM price_daily WHERE symbol = %s AND day >= %s ORDER BY day",
                  (sym, start))
    except Exception as e:
        log.warning("price_daily %s: %s", sym, e)
        return None
    out, factor = {"d": [], "c": [], "a": [], "div": [], "currency": "USD", "stored": True}, 1.0
    for r in rs:
        c = _num(r["close"])
        if not c or c <= 0:
            continue
        a = _num(r["adj_close"])
        if a and a > 0:
            factor = a / c
        out["d"].append(r["day"].isoformat())
        out["c"].append(c)
        out["a"].append(a if a and a > 0 else c * factor)
    return out if len(out["d"]) >= 2 else None


def _history(sym, rng, start):
    if YAHOO_GET is not None:
        try:
            h = _cache(f"chart:{sym}:1d:{rng}:div", HISTORY_TTL, lambda: _parse_chart(YAHOO_GET(
                f"/v8/finance/chart/{sym}", {"interval": "1d", "range": rng, "events": "div"}, timeout=10)))
            if h and len(h["d"]) >= 2:
                return h
        except Exception as e:
            log.info("history %s %s: %s", sym, rng, e)
    return _history_db(sym, start)


def _info(sym):
    """Sector, industry, fund sector breakdown, forward dividend rate and ex-dividend date (Yahoo)."""
    def load():
        d = YAHOO_GET(f"/v10/finance/quoteSummary/{sym}",
                      {"modules": "assetProfile,summaryDetail,calendarEvents,topHoldings,quoteType"},
                      crumb=True, timeout=8)
        r = ((d.get("quoteSummary") or {}).get("result") or [None])[0] or {}
        ap, sd, qt = r.get("assetProfile") or {}, r.get("summaryDetail") or {}, r.get("quoteType") or {}
        funds = {}
        for item in (r.get("topHoldings") or {}).get("sectorWeightings") or []:
            for k, v in (item or {}).items():
                w = _num(_raw(v))
                if w and w > 0:
                    name = _sector_name(k)
                    funds[name] = funds.get(name, 0.0) + w
        ex = _num(_raw((r.get("calendarEvents") or {}).get("exDividendDate"))) or _num(_raw(sd.get("exDividendDate")))
        return {"type": qt.get("quoteType"), "name": qt.get("longName") or qt.get("shortName"),
                "sector": _sector_name(ap.get("sector")), "industry": ap.get("industry") or None,
                "funds": [[k, round(w, 6)] for k, w in sorted(funds.items(), key=lambda kv: -kv[1])] or None,
                "divRate": _num(_raw(sd.get("dividendRate"))),
                "exDiv": datetime.datetime.fromtimestamp(ex, datetime.timezone.utc).date().isoformat() if ex else None}
    return _cache(f"profile:{sym}:pf", INFO_TTL, load)


def _db_meta(syms):
    if not db.enabled() or not syms:
        return {}
    try:
        rs = rows("SELECT symbol, name, sector, industry, is_etf FROM tickers WHERE symbol = ANY(%s)", (list(syms),))
    except Exception as e:
        log.warning("tickers lookup: %s", e)
        return {}
    return {r["symbol"]: {"name": r["name"], "sector": r["sector"], "industry": r["industry"], "etf": r["is_etf"]}
            for r in rs}


def _bench_members():
    """S&P 500 sector weights from its members' market caps, in the tickers table's sector names
    (so they compare with the holdings like for like). None until enough members are priced."""
    def load():
        rs = rows("""SELECT t.sector, sum(q.market_cap)::float8 AS cap, count(*) AS n
                     FROM index_members im
                     JOIN tickers t ON t.symbol = im.symbol
                     JOIN quotes q ON q.symbol = im.symbol
                     WHERE im.index_code = 'sp500' AND q.market_cap > 0 AND t.sector IS NOT NULL
                     GROUP BY t.sector""")
        n, total = sum(r["n"] for r in rs), sum(r["cap"] or 0 for r in rs)
        if n < 400 or total <= 0:
            return None
        return {r["sector"]: r["cap"] / total for r in rs}
    if not db.enabled():
        return None
    try:
        w = _cache("pfbench:sp500", BENCH_TTL, load)
    except Exception as e:
        log.warning("S&P 500 sectors: %s", e)
        return None
    return {"source": "members", "weights": w} if w else None


def _pays(h, today):
    cut = _iso(today - datetime.timedelta(days=400))
    return any(d > cut for d, _ in (h or {}).get("div") or [])


def _risk_free(irx, start):
    """(annual rate, how it was set): the average 13-week Treasury bill yield since start."""
    if irx:
        vals = [c for d, c in zip(irx["d"], irx["c"]) if d >= start]
        if len(vals) >= 20:
            return sum(vals) / len(vals) / 100, "bills"
    return RF_FALLBACK, "assumed"


# ── The numbers (no I/O below) ──────────────────────────────────────────────
def _align(h, days):
    """Closes and adjusted closes on each day of the calendar: the last one on or before it,
    None before the first."""
    ds, cs, adjs = h["d"], h["c"], h["a"]
    c_out, a_out = [None] * len(days), [None] * len(days)
    j, last_c, last_a = 0, None, None
    for k, day in enumerate(days):
        while j < len(ds) and ds[j] <= day:
            last_c, last_a = cs[j], adjs[j]
            j += 1
        c_out[k], a_out[k] = last_c, last_a
    return c_out, a_out


def _day_return(holding, C, A, k):
    """Value-weighted return on day k of {symbol: shares}, using closes for the weights and
    adjusted closes for the returns. None when nothing held has prices on both days."""
    num = den = 0.0
    for s, sh in holding.items():
        c0, a0, a1 = C[s][k - 1], A[s][k - 1], A[s][k]
        if c0 is None or a0 is None or a1 is None:
            continue
        w = sh * c0
        den += w
        num += w * (a1 / a0 - 1)
    return num / den if den > 0 else None


def _twr(lots, C, A, days):
    """Time-weighted growth of the holdings from their buy dates: index per day (1.0 the day before
    the first return), None before. A lot counts from the close on (or after) its buy date; one
    with no buy date counts from the start."""
    n = len(days)
    joins = {}
    for lot in lots:
        e = 0 if lot["buy"] is None else bisect.bisect_left(days, _iso(lot["buy"]))
        if e < n - 1:
            joins.setdefault(e + 1, []).append((lot["symbol"], lot["shares"]))
    P, held = [None] * n, {}
    for k in range(min(joins, default=n), n):
        for s, sh in joins.get(k, ()):
            held[s] = held.get(s, 0.0) + sh
        r = _day_return(held, C, A, k)
        if P[k - 1] is None:
            if r is None:
                continue
            P[k - 1] = 1.0
        P[k] = P[k - 1] * (1 + r) if r is not None else P[k - 1]
    return P


def _drawdown(V, days):
    peak, peak_i, worst, at = V[0], 0, 0.0, None
    for i, v in enumerate(V):
        if v > peak:
            peak, peak_i = v, i
        dd = v / peak - 1
        if dd < worst:
            worst, at = dd, (peak_i, i)
    return {"value": _f(worst), "peak": days[at[0]] if at else None, "trough": days[at[1]] if at else None}


def _stats(h, m, rf):
    """Risk figures from daily returns h (portfolio) and m (benchmark, may be None)."""
    N = len(h)
    mh = sum(h) / N
    vh = sum((x - mh) ** 2 for x in h) / (N - 1)
    out = {"volatility": math.sqrt(vh * YEAR),
           "sharpe": (mh - rf / YEAR) / math.sqrt(vh) * math.sqrt(YEAR) if vh > 0 else None,
           "beta": None, "correlation": None}
    if m:
        mm = sum(m) / N
        vm = sum((x - mm) ** 2 for x in m) / (N - 1)
        cov = sum((x - mh) * (y - mm) for x, y in zip(h, m)) / (N - 1)
        out["beta"] = cov / vm if vm > 0 else None
        out["correlation"] = cov / math.sqrt(vh * vm) if vh > 0 and vm > 0 else None
    return out


def _risk(pos, C, A, S, days, rf, since):
    """Current holdings (today's share counts, as if held all along) over the days after `since`."""
    held = {s: p["shares"] for s, p in pos.items()}
    j = max(0, bisect.bisect_right(days, since) - 1)
    h, m, V, Vm, when = [], [], [1.0], [1.0], [days[j]]
    for k in range(j + 1, len(days)):
        r = _day_return(held, C, A, k)
        if r is None:
            continue
        rm = S[k] / S[k - 1] - 1 if S and S[k] and S[k - 1] else None
        if S and rm is None:
            continue
        h.append(r)
        V.append(V[-1] * (1 + r))
        if rm is not None:
            m.append(rm)
            Vm.append(Vm[-1] * (1 + rm))
        when.append(days[k])
    if len(h) < MIN_RISK_DAYS:
        return None
    mine = _stats(h, m if S else None, rf[0])
    out = {"from": days[j], "to": days[-1], "days": len(h),
           "beta": _f(mine["beta"], 4), "correlation": _f(mine["correlation"], 4),
           "volatility": _f(mine["volatility"]), "sharpe": _f(mine["sharpe"], 4),
           "maxDrawdown": _drawdown(V, when), "return": _f(V[-1] - 1),
           "riskFree": {"rate": _f(rf[0]), "source": rf[1]}, "spy": None}
    if S:
        theirs = _stats(m, None, rf[0])
        out["spy"] = {"volatility": _f(theirs["volatility"]), "sharpe": _f(theirs["sharpe"], 4),
                      "maxDrawdown": _drawdown(Vm, when), "return": _f(Vm[-1] - 1)}
    return out


def _concentration(pos, total):
    ranked = sorted(pos.values(), key=lambda p: -p["value"])
    w = [p["value"] / total for p in ranked]
    return {"top": {"symbol": ranked[0]["symbol"], "weight": _f(w[0])}, "top5": _f(sum(w[:5])),
            "effective": _f(1 / sum(x * x for x in w), 3), "count": len(w)}


def _sectors(pos, meta, total, bench):
    """[{name, weight, bench, industries: [{name, weight, holdings: [{symbol, weight, fund}]}]}]."""
    groups = {}
    for s, p in pos.items():
        m = meta.get(s) or {}
        if m.get("funds"):          # a fund: split by its own sector weights
            tot = sum(w for _, w in m["funds"])
            scale = 1 / tot if tot > 1 else 1.0
            parts = [(name, w * scale, "Through funds", True) for name, w in m["funds"]]
            if tot < 0.995:
                parts.append((OTHER, 1 - tot, "Through funds", True))     # bonds, cash and the rest
        else:
            ind = m.get("industry") or ("Funds" if m.get("etf") else "Not classified")
            parts = [(m.get("sector") or OTHER, 1.0, ind, False)]
        for name, frac, ind, fund in parts:
            g = groups.setdefault(name, {})
            key = (ind, s, fund)
            g[key] = g.get(key, 0.0) + p["value"] * frac / total
    weights = (bench or {}).get("weights") or {}
    out = []
    for name, g in groups.items():
        inds = {}
        for (ind, s, fund), w in g.items():
            inds.setdefault(ind, []).append({"symbol": s, "weight": _f(w), "fund": fund})
        industries = [{"name": k, "weight": _f(sum(x["weight"] for x in v)),
                       "holdings": sorted(v, key=lambda x: -x["weight"])} for k, v in inds.items()]
        industries.sort(key=lambda x: -x["weight"])
        out.append({"name": name, "weight": _f(sum(g.values())), "bench": _f(weights.get(name)) if bench else None,
                    "industries": industries})
    have = {x["name"] for x in out}
    out += [{"name": k, "weight": 0.0, "bench": _f(v), "industries": []}
            for k, v in weights.items() if k not in have and v >= 0.001]
    out.sort(key=lambda x: (x["name"] == OTHER, -x["weight"], -(x["bench"] or 0)))
    return out


def _schedule(divs, today):
    """How a holding pays: {"freq", "gap" (days), "last", "per" (regular payment), "trailing", "stopped"}."""
    cut = _iso(today - datetime.timedelta(days=800))
    recent = [(d, a) for d, a in divs if d > cut]
    if not recent:
        return None
    dates = [datetime.date.fromisoformat(d) for d, _ in recent]
    gaps = [(b - a).days for a, b in zip(dates, dates[1:]) if (b - a).days > 5]
    gap = statistics.median(gaps) if gaps else 365
    freq = 12 if gap < 45 else 4 if gap < 135 else 2 if gap < 270 else 1
    typical = statistics.median(a for _, a in recent[-freq:])
    last_amt = recent[-1][1]
    year_ago = _iso(today - datetime.timedelta(days=365))
    return {"freq": freq, "gap": 365.25 / freq, "last": dates[-1],
            "per": last_amt if last_amt <= typical * 1.5 else typical,       # a special dividend isn't the rate
            "trailing": sum(a for d, a in divs if d > year_ago),
            "stopped": (today - dates[-1]).days > gap * 1.5 + 30}


def _dividends(pos, hist, meta, today, total):
    t_iso, year_ago = _iso(today), _iso(today - datetime.timedelta(days=365))
    ttm = fwd = inc_on_cost = cost = 0.0
    items, upcoming = [], []
    for s, p in pos.items():
        divs, m = hist[s].get("div") or [], meta.get(s) or {}
        got = 0.0
        for lot in p["lots"]:       # only dividends whose ex-date came after the buy
            b = _iso(lot["buy"]) if lot["buy"] else None
            got += lot["shares"] * sum(a for d, a in divs if year_ago < d <= t_iso and (b is None or b < d))
        sch = _schedule(divs, today)
        if sch and sch["stopped"]:
            rate = 0.0
        elif sch and (m.get("etf") or m.get("funds")):
            rate = sch["trailing"]          # funds' payouts vary: use the last 12 months
        elif m.get("divRate") and m["divRate"] > 0:
            rate = m["divRate"]             # Yahoo's forward annual rate
        elif sch:
            rate = sch["per"] * sch["freq"]
        else:
            rate = 0.0
        ttm += got
        fwd += rate * p["shares"]
        for lot in p["lots"]:
            if lot["cost"]:
                inc_on_cost += rate * lot["shares"]
                cost += lot["cost"] * lot["shares"]
        if rate <= 0 and got <= 0:
            continue
        nxt = None
        if rate > 0:
            per = rate / sch["freq"] if sch else None
            if m.get("exDiv") and m["exDiv"] >= t_iso:
                nxt = {"date": m["exDiv"], "estimated": False}
            elif sch:
                d = sch["last"] + datetime.timedelta(days=round(sch["gap"]))
                while d < today:
                    d += datetime.timedelta(days=round(sch["gap"]))
                nxt = {"date": _iso(d), "estimated": True}
            if nxt:
                nxt.update(symbol=s, perShare=_f(per, 4), amount=_f(per * p["shares"], 2) if per else None)
                upcoming.append(nxt)
        items.append({"symbol": s, "shares": _f(p["shares"]), "rate": _f(rate, 4), "income": _f(rate * p["shares"], 2),
                      "ttm": _f(got, 2), "yield": _f(rate / p["price"]) if p["price"] else None,
                      "yieldOnCost": _f(rate * p["costShares"] / p["cost"]) if p["cost"] else None,
                      "frequency": sch["freq"] if sch else None,
                      "lastEx": _iso(sch["last"]) if sch else None, "next": nxt and nxt["date"]})
    items.sort(key=lambda x: (-(x["income"] or 0), -(x["ttm"] or 0)))
    upcoming.sort(key=lambda x: x["date"])
    return {"ttm": _f(ttm, 2), "forward": _f(fwd, 2), "yieldOnCost": _f(inc_on_cost / cost) if cost else None,
            "currentYield": _f(fwd / total) if total else None, "payers": sum(1 for x in items if x["rate"]),
            "holdings": items, "upcoming": upcoming}


def analyze(lots, cash, hist, meta, bench, rf, today, start):
    """Everything the page shows. lots: parsed holdings; hist: {symbol: _parse_chart shape} with SPY;
    meta: {symbol: {name, sector, industry, etf, funds, divRate, exDiv}}; bench: _bench_members shape;
    rf: (rate, source); start: first day of history needed."""
    notes, skipped = [], []
    syms = sorted({lot["symbol"] for lot in lots})
    priced = [s for s in syms if hist.get(s) and hist[s]["d"] and hist[s]["d"][0] <= _iso(today)]
    skipped += [{"symbol": s, "reason": "No prices available right now"} for s in syms if s not in priced]
    lots = [lot for lot in lots if lot["symbol"] in priced]
    if not lots:
        return {"noData": True, "skipped": skipped, "notes": notes}

    spy = hist.get(BENCH)
    first_day = _iso(start)
    days = [d for d in (spy["d"] if spy else sorted(set().union(*(hist[s]["d"] for s in priced)))) if d >= first_day]
    if len(days) < 2:
        return {"noData": True, "skipped": skipped, "notes": notes}
    n = len(days)
    C, A = {}, {}
    for s in priced:
        C[s], A[s] = _align(hist[s], days)
    S = _align(spy, days)[1] if spy else None

    # Positions: everything held in each symbol, priced at the last close
    pos = {}
    for lot in lots:
        p = pos.setdefault(lot["symbol"], {"symbol": lot["symbol"], "shares": 0.0, "costShares": 0.0, "cost": 0.0, "lots": []})
        p["shares"] += lot["shares"]
        p["lots"].append(lot)
        if lot["cost"] is not None:
            p["costShares"] += lot["shares"]
            p["cost"] += lot["shares"] * lot["cost"]
    for p in pos.values():
        p["price"] = C[p["symbol"]][-1]
        p["value"] = p["shares"] * p["price"]
    total = sum(p["value"] for p in pos.values())

    # Returns against SPY
    P = _twr(lots, C, A, days)
    asof = datetime.date.fromisoformat(days[-1])
    begins = [("1M", _add_months(asof, -1)), ("3M", _add_months(asof, -3)),
              ("YTD", datetime.date(asof.year - 1, 12, 31)), ("1Y", _add_months(asof, -12))]
    dated = [lot["buy"] for lot in lots if lot["buy"]]
    windows, bases = [], []

    def window(key, j):
        mine = P[-1] / P[j] - 1 if j is not None and P[j] and P[-1] else None
        theirs = S[-1] / S[j] - 1 if j is not None and S and S[j] and S[-1] else None
        if j is not None:
            bases.append(j)
        windows.append({"key": key, "start": days[j] if j is not None else None,
                        "portfolio": _f(mine), "spy": _f(theirs)})

    for key, d0 in begins:
        j = bisect.bisect_right(days, _iso(d0)) - 1
        window(key, j if j >= 0 else None)
    first_p = next((k for k in range(n) if P[k] is not None), None)
    if dated and first_p is not None:
        window("ALL", max(min(bisect.bisect_left(days, _iso(min(dated))), n - 1), first_p))
    if first_p is None:
        notes.append("Returns start the trading day after your first buy.")
    k0 = min(bases) if bases else 0
    recent = _iso(asof - datetime.timedelta(days=400))
    keep = set(bases) | {n - 1}
    idx = [k for k in range(k0, n) if days[k] >= recent or (k - k0) % 5 == 0 or k in keep]
    chart = {"d": [days[k] for k in idx], "p": [_f(P[k]) for k in idx],
             "s": [_f(S[k] / S[k0]) if S and S[k] and S[k0] else None for k in idx]}

    undated = sum(1 for lot in lots if not lot["buy"])
    if undated:
        notes.append(f"{undated} holding{'s have' if undated != 1 else ' has'} no buy date, "
                     f"so {'they count' if undated != 1 else 'it counts'} as held for the whole period.")

    return {
        "asOf": days[-1],
        "summary": {"value": _f(total, 2), "cash": _f(cash, 2), "holdings": len(pos),
                    "cashShare": _f(cash / (total + cash)) if total + cash > 0 else None},
        "returns": {"windows": windows, "chart": chart, "benchmark": BENCH if spy else None},
        "sectors": {"items": _sectors(pos, meta, total, bench) if total > 0 else [],
                    "bench": (bench or {}).get("source")},
        "dividends": _dividends(pos, hist, meta, today, total),
        "risk": _risk(pos, C, A, S, days, rf, _iso(_add_months(asof, -12))),
        "concentration": _concentration(pos, total) if total > 0 else None,
        "notes": notes, "skipped": skipped,
    }


def _range_for(start, today):
    days = (today - start).days
    for rng, covers in RANGES:
        if covers is None or days <= covers - 5:
            return rng
    return "max"


def run(req, today):
    lots = req["lots"]
    first = min((lot["buy"] for lot in lots if lot["buy"]), default=None)
    start = today - datetime.timedelta(days=380)
    if first and first < start:
        start = first
    start -= datetime.timedelta(days=10)
    rng = _range_for(start, today)
    syms = sorted({lot["symbol"] for lot in lots})
    until = time.monotonic() + DEADLINE

    jobs = {s: (lambda s=s: _history(s, rng, start)) for s in dict.fromkeys(syms + [BENCH])}
    jobs[RF_SYMBOL] = lambda: _history(RF_SYMBOL, "2y", today - datetime.timedelta(days=400))
    hist = _gather(jobs, until)
    dbm = _db_meta(syms)
    bench = _bench_members()

    # Yahoo profiles: sectors the tickers table lacks, fund breakdowns, dividend rates and dates
    info = {}
    if YAHOO_GET is not None:
        shares = {}
        for lot in lots:
            shares[lot["symbol"]] = shares.get(lot["symbol"], 0.0) + lot["shares"]
        size = {s: shares[s] * (hist[s]["c"][-1] if hist.get(s) else 0) for s in syms}
        want = [s for s in syms if hist.get(s) and (not (dbm.get(s) or {}).get("sector")
                                                    or (dbm.get(s) or {}).get("etf") or _pays(hist[s], today))]
        want = sorted(want, key=lambda s: -size[s])[:INFO_LOOKUPS]
        if bench is None:
            want.append(BENCH)
        info = _gather({s: (lambda s=s: _info(s)) for s in dict.fromkeys(want)}, until)
    if bench is None and (info.get(BENCH) or {}).get("funds"):
        bench = {"source": "spy", "weights": dict(info[BENCH]["funds"])}

    meta = {}
    for s in syms:
        d, y = dbm.get(s) or {}, info.get(s) or {}
        etf = bool(d.get("etf")) or y.get("type") in ("ETF", "MUTUALFUND")
        meta[s] = {"name": d.get("name") or y.get("name") or s, "etf": etf,
                   "sector": d.get("sector") or y.get("sector"), "industry": d.get("industry") or y.get("industry"),
                   "funds": y.get("funds") if etf else None, "divRate": y.get("divRate"), "exDiv": y.get("exDiv")}

    rf = _risk_free(hist.get(RF_SYMBOL), _iso(today - datetime.timedelta(days=365)))
    out = analyze(lots, req["cash"], hist, meta, bench, rf, today, start)
    out["skipped"] = req["skipped"] + out["skipped"]
    out["names"] = {s: meta[s]["name"] for s in syms}
    return out


# ── Endpoint ────────────────────────────────────────────────────────────────
@bp.route("/api/portfolio/analytics", methods=["POST"])
@require_feature("portfolio_analytics")
def api_analytics():
    from features.accounts import current_user
    if (request.content_length or 0) > MAX_BODY:
        raise ApiError("That portfolio is too large to analyze.", 413)
    user = current_user(required=False)
    if db.enabled():
        rate_limit("portfolio:" + (user["id"] if user else "ip:" + _client_ip()), *RATE)
    today = _today()
    req = parse(body(), today)
    if not req["lots"]:
        return ok({"empty": True, "skipped": req["skipped"], "notes": []})
    return ok(run(req, today))
