"""
Trending news for a signed-in member: stories about their own stocks first, then the market
headlines everyone gets (/api/trending/news in app.py).

  GET /api/me/trending/news   {"news": [{...story, "mine": {"symbol": "NVDA", "why": "holding"}}, ...]}
                              "mine" is only on stories about one of the member's stocks

Their stocks, and "why" (the first that applies):
  holding  in their portfolio, typed in or from a linked brokerage
  rated    they rated it and the rating is still inside its horizon (3, 6 or 12 months)
  list     on any of their lists

Yahoo has no multi-stock news query, so each stock is one search, shared by all members for
NEWS_TTL. MAX_SYMBOLS caps the searches per member: each group's most relevant stocks take turns
(largest holding, latest rating, latest list addition).
"""
import logging
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor, wait
from itertools import chain, zip_longest

from flask import Blueprint

from features.accounts import current_user, login_required
from features.common import ApiError, ok, rows

log = logging.getLogger("keyn.news")
bp = Blueprint("news", __name__)

CACHED = None                # set by features.register: app.cached
YAHOO_NEWS = None            #   app._yahoo_news(query) -> stories
TRENDING_NEWS = None         #   app._trending_news() -> {"news": the market headlines}

MAX_SYMBOLS = 20
MAX_STORIES = 40
MAX_MINE = 20                # leaves room for market headlines below
PER_SYMBOL = 4               # one busy stock can't fill the feed
MAX_TAGGED = 8               # a story tagged with more stocks than this is a roundup, not about any of them
MAIN_TAGS = 3                # Yahoo tags a story's main stocks first; later tags are passing mentions
MAX_AGE_S = 7 * 86400
NEWS_TTL = 600
WAIT_S = 4                   # a search slower than this misses this response; the next one has it cached
SYM_RE = re.compile(r"^[A-Z0-9.^=-]{1,12}$")

_searches = ThreadPoolExecutor(max_workers=10, thread_name_prefix="member-news")


# ── The member's stocks ─────────────────────────────────────────────────────
def _sym(entry):
    s = str(entry.get("ticker") or "").upper().strip() if isinstance(entry, dict) else ""
    return s if SYM_RE.match(s) else None


def _num(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0.0
    return n if math.isfinite(n) else 0.0


def _items(v):
    return v if isinstance(v, list) else []


def _holdings(portfolio):
    """Tickers held, largest position first. The browser writes this value, so nothing in it is trusted."""
    shares, cost = {}, {}
    for p in _items(portfolio):
        s = _sym(p)
        if s and _num(p.get("shares")) > 0:
            shares[s] = shares.get(s, 0) + _num(p["shares"])
            cost[s] = _num(p.get("avgPrice"))
    if not shares:
        return []
    price = {r["symbol"]: r["price"] for r in
             rows("SELECT symbol, price FROM quotes WHERE symbol = ANY(%s)", (list(shares),))}
    return sorted(shares, key=lambda s: -shares[s] * (price.get(s) or cost[s]))


def _listed(lists, old_shortlist):
    """Tickers on any list, latest added first. Before named lists there was one shortlist."""
    items = [i for l in _items(lists) if isinstance(l, dict) for i in _items(l.get("items"))]
    if lists is None:
        items = _items(old_shortlist)
    items = [i for i in items if _sym(i)]
    items.sort(key=lambda i: str(i.get("addedAt") or ""), reverse=True)
    return list(dict.fromkeys(_sym(i) for i in items))


def rated_symbols(uid):
    """Stocks they rated, still inside the rating's horizon, latest first."""
    return [r["symbol"] for r in rows(
        """SELECT symbol, max(created_at) AS at FROM ratings
           WHERE user_id = %s AND created_at > now() - make_interval(days => horizon_days)
           GROUP BY symbol ORDER BY at DESC""", (uid,))]


def member_symbols(uid):
    """{symbol: why}, at most MAX_SYMBOLS."""
    st = {r["key"]: r["value"] for r in rows(
        "SELECT key, value FROM user_state WHERE user_id = %s AND key = ANY(%s)",
        (uid, ["keyn_portfolio", "keyn_lists", "keyn_shortlist"]))}
    groups = {"holding": _holdings(st.get("keyn_portfolio")), "rated": rated_symbols(uid),
              "list": _listed(st.get("keyn_lists"), st.get("keyn_shortlist"))}
    why = {}
    for reason, syms in groups.items():
        for s in syms:
            why.setdefault(s, reason)
    turns = dict.fromkeys(s for s in chain.from_iterable(zip_longest(*groups.values())) if s)
    return {s: why[s] for s in list(turns)[:MAX_SYMBOLS]}


# ── The feed ────────────────────────────────────────────────────────────────
def _title_key(story):
    return story["title"].strip().lower()


def rank(why, own, market, now):
    """Recent stories about the member's stocks, newest first, then the market headlines."""
    mine, seen, used = [], set(), {}
    for n in sorted([*own, *market], key=lambda n: -(n.get("time") or 0)):
        tags = n.get("tickers") or []
        if len(mine) >= MAX_MINE or (n.get("time") or 0) < now - MAX_AGE_S:
            break
        if len(tags) > MAX_TAGGED or _title_key(n) in seen:
            continue
        s = next((t for t in tags[:MAIN_TAGS] if t in why and used.get(t, 0) < PER_SYMBOL), None)
        if s is None:
            continue
        used[s] = used.get(s, 0) + 1
        seen.add(_title_key(n))
        mine.append({**n, "tickers": [s, *(t for t in tags if t != s)], "mine": {"symbol": s, "why": why[s]}})
    rest = [n for n in market if _title_key(n) not in seen]
    return (mine + rest)[:MAX_STORIES]


def _own_stories(symbols, searches):
    done, late = wait(searches, timeout=WAIT_S)
    for f in late:
        f.cancel()           # drops the ones still queued, so a hanging Yahoo can't build a backlog
    failed = [f for f in done if f.exception()]
    if late or failed:
        log.warning("member news: %d of %d searches late, %d failed%s", len(late), len(symbols), len(failed),
                    f" ({failed[0].exception()})" if failed else "")
    return [n for f in done if not f.exception() for n in f.result()]


@bp.route("/api/me/trending/news")
@login_required
def api_my_trending_news():
    why = member_symbols(current_user()["id"])
    searches = [_searches.submit(CACHED, f"trending:sym:{s}", NEWS_TTL, lambda s=s: YAHOO_NEWS(s, 20)) for s in why]
    try:
        market = TRENDING_NEWS()["news"]
    except Exception as e:
        log.warning("market headlines: %s", e)
        market = []
    news = rank(why, _own_stories(why, searches), market, time.time())
    if not news:
        raise ApiError("Headlines are unavailable right now.", 503)
    return ok({"news": news})
