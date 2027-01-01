"""
How well does each way of finding rivals agree with the written list in rivals.py?

  size    the closest in size within the same SEC industry, then the same sector (the site's method until December 2026)
  text    rivals.match(): how alike the business descriptions are (used for companies the list doesn't cover)

For every listed company of $1B or more, each method names five rivals without seeing the list. Counted: how often the
closest listed rival is among the five, how often any listed rival is, and how many of the five are listed.
Needs DATABASE_URL; text also needs company_text filled (jobs/profiles.py).

  python -m research.rivals_backtest [--least 0.12]
"""
import argparse
import math

import db
import rivals


def by_size(me, pool, k=5):
    out = []
    for col, lo, hi in (("sic", 20, 20), ("sector", 20, 20)):
        near = [p for p in pool if p[col] and p[col] == me[col] and p is not me and me["cap"] / lo <= p["cap"] <= me["cap"] * hi
                and p["symbol"] not in out]
        out += [p["symbol"] for p in sorted(near, key=lambda p: abs(math.log(p["cap"] / me["cap"])))]
        if len(out) >= k:
            break
    return out[:k]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--least", type=float, default=0.12, help="how alike two descriptions must be")
    least = ap.parse_args().least
    with db.connect() as conn:
        cols = ("symbol", "sic", "sector", "cap", "summary", "industry")
        rows = [dict(zip(cols, r)) for r in conn.execute(
            """SELECT t.symbol, t.sec_industry, t.sec_sector, q.market_cap::float8, ct.summary, ct.yahoo_industry
               FROM tickers t JOIN quotes q USING (symbol) LEFT JOIN company_text ct USING (symbol)
               WHERE t.active AND NOT t.is_etf AND q.market_cap > 5e7""")]
    have = {r["symbol"] for r in rows}
    told = [(r, [s for s in rivals.LISTED.get(r["symbol"], []) if s in have]) for r in rows if r["cap"] >= 1e9]
    told = [(r, want) for r, want in told if want]
    texts = [r for r in rows if r["summary"]]

    def by_text(me):
        if not me["summary"]:
            return None
        pool = [p for p in texts if p is not me and p["cap"] >= max(5e7, me["cap"] / 200) and (p["industry"] == me["industry"] or p["sic"] == me["sic"])]
        return rivals.match(me, pool, k=5, least=least)

    print(f"{len(told)} listed companies of $1B or more, {len(texts)} descriptions")
    for name, fn in (("size", lambda me: by_size(me, rows)), ("text", by_text)):
        got = [(fn(r), want) for r, want in told]
        got = [(g, w) for g, w in got if g is not None]
        if not got:
            print(f"{name:5} not measured: no descriptions in this database")
            continue
        n = len(got)
        named = sum(len(g) for g, _ in got) or 1
        print(f"{name:5} closest rival found {sum(w[0] in g for g, w in got) / n:4.0%}   any rival found {sum(bool(set(g) & set(w)) for g, w in got) / n:4.0%}"
              f"   right among those named {sum(len(set(g) & set(w)) for g, w in got) / named:4.0%}   ({n} companies)")


if __name__ == "__main__":
    main()
