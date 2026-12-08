"""
News collection: latest Yahoo headlines for every covered stock, stored with a
simple headline sentiment score. Run nightly; history builds up from the first
run (Yahoo only returns the most recent ~20 stories per search, so it cannot be
backfilled). Once a year or so of data exists it can be tested as a score factor.
"""
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from jobs.common import log

THREADS = 4
MAX_TAGGED = 8   # skip stories tagged with more stocks than this (market roundups)

# Headline words with a clear direction for the stock. Deliberately small and plain:
# titles are stored, so a better model can re-score them later.
POS = set("""beat beats tops topped surge surges surged soar soars soared jump jumps jumped rally rallies
rallied climb climbs climbed gain gains gained rise rises rose record upgrade upgraded upgrades
outperform raises raised boost boosts boosted strong stronger bullish breakthrough approval
approved wins win won expands expansion profit profitable rebound rebounds rebounded higher
accelerates exceeds exceeded optimistic dividend buyback repurchase partnership deal""".split())
NEG = set("""miss misses missed plunge plunges plunged plummet plummets sink sinks sank slump slumps
slumped tumble tumbles tumbled fall falls fell drop drops dropped slide slides slid decline declines
declined downgrade downgraded downgrades underperform cuts cut lowers lowered weak weaker bearish
lawsuit sued probe investigation recall fraud loss losses layoffs bankruptcy default warning
warns warned delay delayed halt halted lower slows slowdown concern concerns risk risks crash""".split())
NEGATE = {"not", "no", "fails", "failed", "despite"}
WORD = re.compile(r"[a-z']+")


def sentiment(title):
    """(#positive − #negative) / #signal words, −1 … +1; None if no signal words."""
    words = WORD.findall(title.lower())
    p = n = 0
    for i, w in enumerate(words):
        s = 1 if w in POS else -1 if w in NEG else 0
        if s and i and words[i - 1] in NEGATE:
            s = -s
        p += s > 0
        n += s < 0
    return None if p + n == 0 else round((p - n) / (p + n), 3)


def fetch(sym, yahoo_get):
    d = yahoo_get("/v1/finance/search", {"q": sym, "newsCount": 20, "quotesCount": 0}, timeout=10)
    out = []
    for n in (d or {}).get("news") or []:
        tick = n.get("relatedTickers") or []
        if sym not in tick or len(tick) > MAX_TAGGED or not n.get("uuid") or not n.get("title"):
            continue  # not about this stock, or a roundup
        t = n.get("providerPublishTime")
        if not t:
            continue
        out.append((sym, n["uuid"], datetime.fromtimestamp(int(t), timezone.utc), n["title"][:500],
                    (n.get("publisher") or "")[:120] or None, len(tick), sentiment(n["title"])))
    return out


def run(conn, limit=None, yahoo_get=None):
    if yahoo_get is None:
        from app import yahoo_get
    symbols = [r[0] for r in conn.execute("""
        SELECT t.symbol FROM tickers t JOIN quotes q USING (symbol)
        WHERE t.active AND NOT t.is_etf AND (q.analyst_rating IS NOT NULL OR q.market_cap >= 300e6)
        ORDER BY q.market_cap DESC NULLS LAST""")]
    if limit:
        symbols = symbols[:limit]
    if not symbols:
        raise RuntimeError("no covered tickers; run the prices job first")

    def work(sym):
        for attempt in range(3):
            try:
                return sym, fetch(sym, yahoo_get), None
            except Exception as e:
                err = e
                time.sleep((10 if "429" in str(e) else 2) * (attempt + 1))
        return sym, None, err

    stored = failed = 0
    with ThreadPoolExecutor(max_workers=THREADS) as ex:
        for sym, rows, err in ex.map(work, symbols):
            if err is not None:
                failed += 1
                if failed <= 10:
                    log(f"  {sym}: {type(err).__name__}: {str(err)[:160]}")
                continue
            if not rows:
                continue
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO news_headlines (symbol, uuid, published_at, title, publisher, n_tickers, "
                    "sentiment) VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT (symbol, uuid) DO NOTHING",
                    rows)
                stored += cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
            conn.commit()
    log(f"news: {stored} new headlines, {failed} failed (of {len(symbols)} stocks)")
    if failed > len(symbols) / 4:
        raise RuntimeError(f"{failed} of {len(symbols)} symbols failed")
    return stored
