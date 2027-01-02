"""Bulls say, Bears say: the strongest points for and against a company, from figures the site already shows.

Every point is one plain claim with the figure behind it, and opens the page that shows it. Nothing is guessed and no one is
quoted: a rule that lacks its figure, or whose figure is close to ordinary, says nothing. Each topic can speak once per side.
"""
import re

MOST = 4
FEW = 2   # with fewer than this on a side, the milder points (weight under 3) may speak too
VAGUE = re.compile(r"^(net )?(sales|revenues?|products?|services?|total)\b|other", re.I)   # "Sales of products" says nothing about what is sold
LENDERS = ("Auto Manufacturers", "Farm & Heavy Construction Machinery")   # most of their debt is lent on to customers


def pct(v, d=0):
    """12%, 0.4%, −3%: whole numbers, one decimal below 1%."""
    v = v * 100
    s = f"{abs(v):,.{1 if abs(v) < 1 and not d else d}f}"
    return ("−" if v < 0 and s.strip("0.") else "") + s + "%"


def money(v):
    a = abs(v)
    for size, unit in ((1e12, "T"), (1e9, "B"), (1e6, "M"), (1e3, "K")):
        if a >= size:
            return f"${a / size:.3g}{unit}" if a / size < 1000 else f"${a / size:,.0f}{unit}"
    return f"${a:,.0f}"


def times(v):
    return f"{v:.1f}".rstrip("0").rstrip(".") + "×"


# milder points: how the business ranks among its rivals on one figure. (key, topic, when it ranks high, when it ranks low, page, how to write it)
MILD = (
    ("rev_growth", "sales", "Sales are growing faster than rivals’", "Sales are growing slower than rivals’", "growth", pct),
    ("rev_3y", "sales", "Sales have grown faster than rivals’", "Sales have grown slower than rivals’", "growth", pct),
    ("net_margin", "margin", "The business keeps more of each sale", "The business keeps less of each sale", "summary", pct),
    ("debt_ebitda", "debt", "Less debt than rivals", "More debt than rivals", "summary", times),
    ("fcf_margin", "cash", "More cash from each sale than rivals", "Less cash from each sale than rivals", "summary", pct),
    ("pe_ttm", "price", "The stock costs less than rivals’", "The stock costs more than rivals’", "ratios", times),
)
MILD_TEXT = {"rev_3y": "{} a year over 3 years", "net_margin": "{} of sales is left as profit", "debt_ebitda": "{} a year’s profit before interest, tax and depreciation",
             "fcf_margin": "{} of sales is left as free cash", "pe_ttm": "{} a year’s profit"}


def build(sym, stock, compare=None, moat=None, glance=None, business=None, extras=None):
    """{bulls: [{topic, lead, text, go}], bears: […]}, the strongest first, or None when there is too little to say."""
    compare, moat, glance, business, extras = compare or {}, moat or {}, glance or {}, business or {}, extras or {}
    C = {r["key"]: r for g in compare.get("groups") or [] for r in g["rows"]}
    F, G = stock.get("fundamentals") or {}, glance.get
    cons = (stock.get("analysts") or {}).get("consensus") or {}
    est = {e["period"]: e for e in (stock.get("analysts") or {}).get("estimates") or []}
    price = (stock.get("quote") or {}).get("price")
    fair = compare.get("fair") or {}
    bank = bool(moat.get("financial")) or (stock.get("sector") or "") == "Financial Services"
    peers = f"the typical company in {compare['group']}" if compare.get("group") and compare.get("kind") == "industry" else "the typical company in its sector"
    out = {"bulls": [], "bears": []}

    def val(k):
        return (C.get(k) or {}).get("value")

    def rank(k):
        r = C.get(k) or {}
        return r.get("rank") if (r.get("n") or 0) >= 6 else None

    def than(k, show=pct):
        m = (C.get(k) or {}).get("median")
        return f", against {show(m)} for {peers}" if m is not None and rank(k) is not None else ""

    def rose(k):   # "while the typical company in Restaurants rose 6%", for figures that are a change
        m = (C.get(k) or {}).get("median")
        return f", while {peers} {'rose' if m >= 0 else 'fell'} {pct(abs(m))}" if m is not None and rank(k) is not None else ""

    def say(side, weight, topic, lead, text, go):
        out[side].append({"w": weight, "topic": topic, "lead": lead, "text": text, "go": go})

    # ── the moat: how well the business earns on its money, and whether that lead lasts ──
    level, way = moat.get("level"), moat.get("trend")
    nums = {n["key"]: n for n in (moat.get("direction") or {}).get("nums") or []}
    roic, cost = (fair.get("cost") or {}).get("ret"), (fair.get("cost") or {}).get("cost")
    earns = "on shareholders’ money" if bank else "on the money invested in the business"
    if level == "Wide":
        lead = next((p["text"] for p in (moat.get("size") or {}).get("points") or [] if p["lead"].startswith("Returns")), None)
        say("bulls", 9, "moat", "The moat is wide", f"{sym} earned {pct(roic)} in the past year {earns}, and has beaten its rivals for years."
            if roic and roic > .1 and lead else "The business has earned more than its rivals for years.", "moat")
        if way == "Widening":
            out["bulls"][-1]["lead"] = "The moat is wide and widening"
    elif level == "None" and G("moat_level") == "None":
        say("bears", 6, "moat", "There is no moat", "Nothing in the past years’ figures shows an edge that rivals could not copy.", "moat")
    elif level == "Thin":
        say("bears", 3.4, "moat", "The moat is thin", "Little in the past years’ figures shows an edge that rivals could not copy.", "moat")
    if way == "Narrowing" and level in ("Wide", "Narrow"):
        r = nums.get("ret")
        say("bears", 8 if level == "Wide" else 6, "moat", "The moat is narrowing", "The lead over rivals in return on invested capital shrank from "
            f"{r['then'] * 100:.0f} to {r['now'] * 100:.0f} points." if r and r["now"] < r["then"] - .01 and r["now"] > 0 and not bank and (roic or 0) > (cost or 0) else "The lead over rivals has been shrinking in recent years.", "moat")
    elif way == "Widening" and level == "Narrow":
        say("bulls", 5, "moat", "The moat is widening", "The lead over rivals has grown in recent years.", "moat")
    if roic is not None and cost and level != "Wide":
        if roic > cost + .05:
            say("bulls", 5, "return", "The business earns well on its money", f"{pct(roic)} in the past year {earns}. Investors ask for about {pct(cost)}.", "moat")
        elif 0 < roic < cost - .03:
            say("bears", 5, "return", "The business earns too little on its money", f"{pct(roic)} in the past year {earns}. Investors ask for about {pct(cost)}.", "moat")

    # ── sales and profit ──
    g, rev = val("rev_growth"), F.get("revenue_ttm")
    loses = (F.get("net_income_ttm") or 0) < 0
    if g is not None and g < -.02:
        say("bears", 7 + min(3, -g * 10), "sales", "Sales are falling", f"Down {pct(-g)} in the past year{rose('rev_growth')}.", "growth")
    elif g is not None and g > .08 and (rank("rev_growth") is None or rank("rev_growth") >= 60 and g > (C["rev_growth"].get("median") or 0) + .02):
        say("bulls", 5 + min(4, g * 8), "sales", "Sales are growing fast" if g > .15 else "Sales are growing faster than rivals’" if rank("rev_growth") is not None else "Sales are growing", f"Up {pct(g)} in the past year{rose('rev_growth')}.", "growth")
    elif g is not None and g < .05 and rank("rev_growth") is not None and rank("rev_growth") <= 25:
        say("bears", 5, "sales", "Sales are growing slower than rivals’", f"{'Up' if g >= 0 else 'Down'} {pct(abs(g))} in the past year{rose('rev_growth')}.", "growth")
    if loses:
        burn = F.get("fcf_ttm")
        say("bears", 9, "profit", "The business loses money", f"A loss of {money(F['net_income_ttm'])} in the past year"
            + (f", and {money(burn)} of cash went out." if burn is not None and burn < 0 else "."), "summary")
    else:
        m, r = val("net_margin"), rank("net_margin")
        if m is not None and r is not None and not bank:
            if r >= 75 and m > .1:
                say("bulls", 4 + min(3, m * 8), "margin", "The business keeps more of each sale", f"{pct(m)} of sales is left as profit{than('net_margin')}.", "summary")
            elif r <= 25 and m < .1:
                say("bears", 4, "margin", "The business keeps less of each sale", f"{pct(m)} of sales is left as profit{than('net_margin')}.", "summary")

    eg = val("eps_growth")
    if not loses and eg is not None and eg < -.1:
        say("bears", 4 + min(2, -eg * 2), "profit", "Profit has fallen", f"Profit per share is down {pct(-eg)} in the past year{rose('eps_growth')}.", "summary")

    # ── what analysts expect: only when their yearly figures are about the same business as the reported ones ──
    now, nxt = est.get("0y") or {}, est.get("+1y") or {}
    same = rev and now.get("rev_year_ago") and .7 < now["rev_year_ago"] / rev < 1.3 and (now.get("eps_analysts") or 0) >= 4
    a, b = now.get("eps_year_ago"), now.get("eps_avg")
    if same and a and b is not None:
        if a > 0 and b < a * .9:
            say("bears", 6 + min(2, (1 - b / a) * 3), "forecast", "Profit is expected to fall" if b > 0 else "A loss is expected",
                f"Analysts expect a {'profit' if b > 0 else 'loss'} of ${abs(b):.2f} a share this fiscal year, after a profit of ${a:.2f}.", "forecast")
        elif a > 0 and b > a * 1.12 and (nxt.get("eps_avg") or 0) >= b:
            say("bulls", 5 + min(2.5, (b / a - 1) * 4), "forecast", "Profit is expected to grow", f"Analysts expect ${b:.2f} a share this fiscal year, up from ${a:.2f}.", "forecast")
    was, e = nxt.get("eps_90d_ago"), nxt.get("eps_avg")
    if same and was and e is not None and was > .1:
        if e < was * .93:
            say("bears", 5 + min(3, (1 - e / was) * 8), "cuts", "Analysts are cutting their forecasts", f"For next fiscal year they expect ${e:.2f} a share. Three months ago it was ${was:.2f}.", "forecast")
        elif e > was * 1.05:
            say("bulls", 4 + min(3, (e / was - 1) * 8), "cuts", "Analysts are raising their forecasts", f"For next fiscal year they expect ${e:.2f} a share. Three months ago it was ${was:.2f}.", "forecast")

    # ── what sells, and how much hangs on it ──
    mix = business.get("mix") or {}
    items = [x for x in (mix.get("product") or mix.get("segment") or {}).get("items") or [] if not VAGUE.search(x["label"])]
    if items:
        top = dict(items[0], label=re.sub(r"\s+(sales|revenues?)$", "", items[0]["label"], flags=re.I))
        tg = top.get("growth")
        if tg is not None and top["share"] >= .3:
            if tg > .2:
                say("bulls", 5.5 + min(2, tg * 2), "product", "The biggest line is growing fast", f"{top['label']} brings in {pct(top['share'])} of sales and grew {pct(tg)} last fiscal year.", "business")
            elif tg < -.03:
                say("bears", 5.5 + min(2, -tg * 10), "product", "The biggest line is shrinking", f"{top['label']} brings in {pct(top['share'])} of sales and fell {pct(-tg)} last fiscal year.", "business")
        if .6 <= top["share"] < .97 and mix.get("product"):
            say("bears", 3 + top["share"], "one line", "Much depends on one line", f"{top['label']} brings in {pct(top['share'])} of sales.", "business")
    china = next((x for x in (mix.get("geo") or {}).get("items") or [] if x["label"] in ("China", "Greater China")), None)
    if china and china["share"] >= .1:
        cg = china.get("growth")
        if cg is not None and cg < -.03:
            say("bears", 6, "china", "China is a weak spot", f"{pct(china['share'])} of sales come from China, and they fell {pct(-cg)} last fiscal year.", "business")
        elif china["share"] >= .15:
            say("bears", 4.2, "china", "Much depends on China", f"{pct(china['share'])} of sales come from there.", "business")

    # ── debt and cash ──
    debt, cash, ebitda, fcf = F.get("total_debt"), F.get("cash"), F.get("ebitda_ttm"), F.get("fcf_ttm")
    cap = (stock.get("quote") or {}).get("market_cap")
    if not bank and stock.get("industry") not in LENDERS and debt is not None and cash is not None:
        load = val("debt_ebitda")
        if cash > debt and cash - debt > .02 * (cap or 0) and not loses:
            say("bulls", 4 + min(2, 10 * (cash - debt) / cap) if cap else 4, "debt", "More cash than debt", f"{money(cash)} of cash against {money(debt)} of debt.", "summary")
        elif load is not None and load > 4 and (rank("debt_ebitda") or 0) <= 50 and (stock.get("sector") not in ("Real Estate", "Utilities") or load > 8):
            say("bears", 5 + min(2, load / 8), "debt", "The debt is heavy", f"{money(debt)}, or {times(load)} a year’s profit before interest, tax and depreciation{than('debt_ebitda', times)}.", "summary")
    if not bank and fcf and rev and fcf > 0 and rank("fcf_margin") is not None and rank("fcf_margin") >= 75 and fcf / rev > .12:
        say("bulls", 4.5, "cash", "The business brings in a lot of cash", f"{money(fcf)} in the past year, {pct(fcf / rev)} of sales{than('fcf_margin')}.", "summary")

    # ── what shareholders get ──
    years, pay = G("div_years") or 0, val("payout")
    if G("div_status") in ("Grower", "King", "Aristocrat") and years >= 10:
        say("bulls", 4 + min(2, years / 25), "dividend", "The dividend keeps rising", f"Raised {years} years in a row.", "dividends")
    if G("div_status") == "Cutter":
        say("bears", 5, "dividend", "The dividend was cut", "Shareholders are paid less than before.", "dividends")
    paid = ((stock.get("quote") or {}).get("div_rate") or 0) * (F.get("shares_out") or 0)
    sh = val("shares_1y")
    if sh is not None and sh > .04:
        say("bears", 4 + min(3, sh * 15), "shares", "New shares water down owners", f"The share count rose {pct(sh)} in the past year, so each share owns less of the business.", "dividends" if paid else "summary")
    elif sh is not None and sh < -.025:
        say("bulls", 4 + min(1.5, -sh * 20), "shares", "The business buys back its shares", f"The share count fell {pct(-sh)} in the past year, so each share owns more of the business.", "dividends" if paid else "summary")

    # ── the price ──
    worth = (fair.get("answer") or {})
    if price and worth.get("value") and worth.get("sure"):
        lo, hi = worth["low"], worth["high"]
        if price < lo:
            say("bulls", 6 + min(2, (worth["value"] / price - 1) * 3), "price", "The price is below fair value", f"Our estimate of fair value is {money0(worth['value'])}. The price is {money0(price)}.", "valuation")
        elif price > hi:
            say("bears", 6 + min(2.5, (price / worth["value"] - 1) * 3), "price", "The price is above fair value", f"Our estimate of fair value is {money0(worth['value'])}. The price is {money0(price)}.", "valuation")

    pe, mid = val("pe_ttm"), (C.get("pe_ttm") or {}).get("median")
    if pe and mid and rank("pe_ttm") is not None and not any(p["topic"] == "price" for s in out.values() for p in s):
        if rank("pe_ttm") <= 30 and pe > mid * 1.25:
            say("bears", 4, "price", "The stock costs more than rivals’", f"{times(pe)} a year’s profit{than('pe_ttm', times)}.", "ratios")
        elif rank("pe_ttm") >= 70 and pe < mid * .8:
            say("bulls", 4, "price", "The stock costs less than rivals’", f"{times(pe)} a year’s profit{than('pe_ttm', times)}.", "ratios")
    soon = nxt.get("rev_growth")
    if same and g is not None and g > .12 and soon is not None and soon < g * .6:
        say("bears", 4.5, "slowing", "Growth is expected to slow", f"Analysts expect sales to rise {pct(soon)} next fiscal year, after {pct(g)} in the past year." if soon > 0
            else f"Analysts expect sales to fall next fiscal year, after a rise of {pct(g)} in the past year.", "forecast")

    # ── other people’s money ──
    n = sum(cons.get(k) or 0 for k in ("strong_buy", "buy", "hold", "sell", "strong_sell"))
    if n >= 8:
        buy, sell = ((cons.get("strong_buy") or 0) + (cons.get("buy") or 0)) / n, ((cons.get("sell") or 0) + (cons.get("strong_sell") or 0)) / n
        if buy >= .7:
            say("bulls", 3 + 2 * buy, "analysts", "Most analysts say buy", f"{round(buy * n)} of {n}.", "forecast")
        elif sell >= .2:
            say("bears", 4 + 3 * sell, "analysts", "Many analysts say sell", f"{round(sell * n)} of {n}, and only {round(buy * n)} say buy." if buy < .35 else f"{round(sell * n)} of {n}.", "forecast")
    short = (extras.get("short_interest") or {}).get("current_pct")
    if short and short >= 10:
        say("bears", 4 + min(3, short / 10), "short", "Many traders bet against the stock", f"{short:.0f}% of the shares are sold short.", "short")
    ins = stock.get("insider_summary") or {}
    b1, s1 = ins.get("buys_182") or 0, ins.get("sells_182") or 0
    if b1 > 5e5 and b1 > 2 * s1:
        say("bulls", 5, "insiders", "Insiders are buying", f"They bought {money(b1)} of shares in the past 6 months and sold {money(s1) if s1 else 'none'}.", "insiders")
    vol = val("vol_1y")
    swings = f"A typical year moves it by {pct(vol)}{than('vol_1y') if vol > ((C['vol_1y'].get('median') or 9) * 1.1) else ''}." if vol else ""
    if G("risk") == "Very high" and val("vol_1y"):
        say("bears", 4.5, "swings", "The price swings a lot", swings, "risk")

    # ── milder points, heard only when a side has little else ──
    if G("risk") == "High" and val("vol_1y"):
        say("bears", 2.5, "swings", "The price swings a lot", swings, "risk")
    fell = val("mdd_1y")
    if fell is not None and fell < -.3:
        say("bears", 2, "fall", "The price has fallen hard before", f"Down {pct(-fell)} at worst in the past year.", "risk")
    pyears = C.get("profit_years") or {}
    if pyears.get("value") == 5 and not loses:
        say("bulls", 2, "steady", "The business makes money every year", "A profit in each of the past 5 years.", "summary")
    if G("risk") == "Low":
        say("bulls", 1.8, "calm", "The price is calmer than most", f"A typical year moves it by {pct(val('vol_1y'))}." if val("vol_1y") else "Its swings are smaller than those of most stocks.", "risk")

    for key, topic, good, bad, go, show in MILD:
        v, r = val(key), rank(key)
        if v is None or r is None or (bank and key in ("net_margin", "debt_ebitda", "fcf_margin")) or (key == "debt_ebitda" and stock.get("industry") in LENDERS):
            continue
        if not than(key, show) or show(v) == show(C[key]["median"]):   # the same figure once rounded: no point to make
            continue
        text = f"{'Up' if v >= 0 else 'Down'} {pct(abs(v))} in the past year{rose(key)}." if key == "rev_growth" else f"{MILD_TEXT[key].format(show(v))}{than(key, show)}."
        if r >= 65 and not loses:
            say("bulls", 1 + r / 100, topic, good, text, go)
        elif r <= 35:
            say("bears", 2 - r / 100, topic, bad, text, go)

    for side in out:
        main = {p["topic"] for p in out[side] if p["w"] >= 3}
        if len(main) >= FEW:
            out[side] = [p for p in out[side] if p["w"] >= 3]
        best = {}
        for p in sorted(out[side], key=lambda p: -p["w"]):
            best.setdefault(p["topic"], p)
        out[side] = [{k: p[k] for k in ("topic", "lead", "text", "go")} for p in list(best.values())[:MOST]]
    return out if out["bulls"] or out["bears"] else None


def money0(v):
    return f"${v:,.0f}" if v >= 20 else f"${v:,.2f}"
