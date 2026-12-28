"""What the Technicals and Options pages start from, picked from the screener table (screener_data.build).

signals(table)              stocks in a notable technical state, for technicals.html
option_ideas(table, today)  stocks whose ratings, calm or earnings date suit an option trade, for options.html. The trade
                            itself, its price and its odds are worked out in the browser from live quotes (options.js).

No network and no database here; checked by tests/test_tool_picks.py.
"""
import datetime as dt

SHOWN = 12          # rows of one signal
IDEAS = 6           # stocks for one expectation
PER_SECTOR = 2      # of one sector among them, so a good month for chips doesn't fill the list
EARN_LAST = 30      # days ahead an earnings report may be for a "big move"
CALM_FREE = 24      # days without a report that a "stays put" trade needs


def _rows(table, keys):
    cols = table["cols"]
    lists = [cols.get(k) or [None] * table["n"] for k in keys]
    return [dict(zip(keys, v)) for v in zip(*lists)]


def _company(r):
    """A company's main share class: no blank-cheque companies, no second listing of the same one."""
    return r["primary"] != "No" and r["is_spac"] != "Yes" and (r["price"] or 0) > 1


SIGNAL_KEYS = ("symbol", "name", "price", "change_pct", "market_cap", "rsi", "vs_ma50", "vs_ma200", "off_high",
               "rel_volume", "perf_3m", "primary", "is_spac")
# id -> (what a row needs, what it is sorted by). Every column named in a rule must be there
SIGNALS = {
    "highs": (("off_high",), lambda r: r["off_high"] >= -0.02, lambda r: -r["market_cap"]),
    "trend": (("vs_ma50", "vs_ma200", "perf_3m"), lambda r: r["vs_ma50"] > 0 and r["vs_ma200"] > 0 and r["perf_3m"] > 0.1,
              lambda r: -r["perf_3m"]),
    "oversold": (("rsi",), lambda r: r["rsi"] <= 30, lambda r: r["rsi"]),
    "overbought": (("rsi",), lambda r: r["rsi"] >= 70, lambda r: -r["rsi"]),
    "volume": (("rel_volume",), lambda r: r["rel_volume"] >= 1.5, lambda r: -r["rel_volume"]),
}


def signals(table, least=5e9):
    rows = [r for r in _rows(table, SIGNAL_KEYS) if _company(r) and (r["market_cap"] or 0) >= least]
    out = {}
    for key, (needs, rule, order) in SIGNALS.items():
        hits = sorted((r for r in rows if all(r[k] is not None for k in needs) and rule(r)), key=order)
        out[key] = {"n": len(hits), "rows": [{
            "s": r["symbol"], "n": r["name"], "p": r["price"], "c": r["change_pct"], "rsi": r["rsi"], "m50": r["vs_ma50"],
            "m200": r["vs_ma200"], "hi": r["off_high"], "vol": r["rel_volume"]} for r in hits[:SHOWN]]}
    return {"as_of": table.get("as_of"), "signals": out}


IDEA_KEYS = ("symbol", "name", "price", "change_pct", "market_cap", "dollar_vol", "sector", "options", "keyn", "technical",
             "vol_1y", "earnings_at", "primary", "is_spac")


def _day(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    try:
        return dt.date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def option_ideas(table, today):
    """{"up" | "down" | "flat" | "move": [stock, ...]}. A stock says which expiry suits it: about `days` from now, and
    with `after`, not before that many days (the report has to be out)."""
    rows = [r for r in _rows(table, IDEA_KEYS)
            # traded enough for its options to have fair prices
            if _company(r) and r["options"] == "Yes" and (r["market_cap"] or 0) >= 10e9 and (r["dollar_vol"] or 0) >= 1.5e8]
    for r in rows:
        day = _day(r["earnings_at"]) if r["earnings_at"] else None
        r["in"] = (day - today).days if day and day >= today else None
    has = lambda r, *ks: all(r[k] is not None for k in ks)

    def take(rule, order, when):
        out, sectors = [], {}
        for r in sorted((r for r in rows if rule(r)), key=order):
            if sectors.get(r["sector"], 0) >= PER_SECTOR:
                continue
            sectors[r["sector"]] = sectors.get(r["sector"], 0) + 1
            out.append({"s": r["symbol"], "n": r["name"], "p": r["price"], "c": r["change_pct"], "keyn": r["keyn"],
                        "tech": r["technical"], "vol": r["vol_1y"], "earn": r["in"], **when(r)})
            if len(out) == IDEAS:
                break
        return out

    month = lambda r: {"days": 30}
    return {
        "as_of": table.get("as_of"),
        "up": take(lambda r: has(r, "keyn", "technical") and r["keyn"] >= 8 and r["technical"] >= 3.5,
                   lambda r: (-r["keyn"], -r["technical"], -r["dollar_vol"]), month),
        "down": take(lambda r: has(r, "keyn", "technical") and r["keyn"] <= 3 and r["technical"] <= 2.5,
                     lambda r: (r["keyn"], r["technical"], -r["dollar_vol"]), month),
        "flat": take(lambda r: has(r, "vol_1y", "in") and r["in"] >= CALM_FREE and r["vol_1y"] > 0,
                     lambda r: r["vol_1y"], lambda r: {"days": min(30, r["in"] - 2)}),
        "move": take(lambda r: has(r, "in", "vol_1y") and 2 <= r["in"] <= EARN_LAST,
                     lambda r: -r["dollar_vol"], lambda r: {"days": r["in"] + 3, "after": r["in"] + 1}),
    }
