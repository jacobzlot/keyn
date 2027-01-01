"""
What a share is worth, for the stock page (Valuation > Fair value): every method that suits the company, and
one answer from all of them.

What its industry pays for the same profit, cash or book value (industry_compare.py's middle half), what
investors have usually paid for the company itself, and what its cash, dividends or profit are worth by a formula.
A formula made for one kind of company misleads for another, so each has a test, read from the company's own
figures, and only those that fit count towards the answer:

  price / earnings, cash, EBITDA   companies with a profit, not distorted by a one-off
  price / sales                    companies without a profit
  price / book, return on equity   banks and insurers: debt is their raw material, so cash flow says little
  price / FFO                      property trusts: profit is after wear on buildings that rarely lose value
  discounted cash flow             free cash that follows profit; not oil, metals or shipping, whose good years pass
  dividends                        companies that pay out half their profit or more
  Graham formula                   steady growth, up to 20% a year
  Graham number                    worth that sits in assets
  Lynch                            growth of 10% a year or more

Tested on 92,000 past cases (2011-2025, only what was known then; survivors only), which set these rules:

  growth     an industry's price goes up for a company that grows faster, keeps more of each sale or spends more
             on research than its industry, and down for one that does less
  a boom     profit is taken halfway between today's margin and the company's usual one: neither a record year
             nor a slump is priced as if it lasts
  the vote   each kind of method has one say however many methods it has (its industry two). What investors
             usually pay for the company itself gets half of the total, and up to 80% the further that has always
             been from what the figures say: a company never priced like its industry (Tesla) isn't about to be
  past sales a bank's aren't comparable over the years, and a usual margin over 100% means they weren't read
             right: neither is used
  analysts   not counted: Wall Street has its own panel, and this answer stays independent of it

This is what a company looks worth today, not where its price is heading. So an answer far from the price stays far
from it: that is the point of it. The past cases only served to find where the methods go wrong (answers of under
half the price: 11% of stocks with the plain middle of all methods, 5% now; over twice the price: 10% and 5%).

Lynch's value and Graham's two are listed even where they don't count, with the reason. They and WACC are the
screener's own columns (screener_more.py), so both pages always agree.

  from fair_value import for_stock
  for_stock(row, {"tnx": 5.03}, peers)
  # row: one stock's screener columns; tnx: the 10-year Treasury yield in percent;
  # peers: {"pe_ttm": {"value", "low", "median", "high"}, ...} from industry_compare.for_stock()
"""
import math
import re

BANK = re.compile(r"bank|savings inst|insurance(?! agents)|credit (?:inst|agenc)|loan corresp", re.I)
COMMODITY = re.compile(r"petroleum|oil & gas|drilling|metal|mining|\bores?\b|coal|steel|alumi|freight|water trans", re.I)
PREMIUM = 0.05            # what shares have returned a year over government bonds
YEARS = 10                # how long a cash flow is followed before it grows like the economy
STEP = 0.01               # the range shown: a required return one point higher and lower
GROWTH = (("rev_fwd", 0.6, -0.2, 0.5), ("rev_3y", 0.25, -0.2, 0.5), ("rev_growth", 0.15, -0.3, 0.6))   # column, weight, limits
MAX_PS = 25               # a company without a profit that costs more than this many times its sales: nothing to be sure of
OWN = ("pe_own", "ps_own")                       # what investors usually pay for the company itself
CASH = ("dcf", "dividend", "roe")
TRUST = "Property trusts report profit after wear on buildings that rarely lose value."
ODD = "The past year's profit includes a large one-off, and this is worked out from that profit."
CYCLE = "Made for steady profit. This one rises and falls with the price of what it sells or ships."


def cost_of_equity(beta, tnx):
    """The yearly return owners ask for: the 10-year Treasury (in percent) plus beta x 5%."""
    return None if beta is None or tnx is None else tnx / 100 + max(0.5, min(2.5, beta)) * PREMIUM


def kind(r):
    """bank (insurers and lenders too), reit, utility, commodity or company."""
    ind, sector = r.get("sec_industry") or r.get("industry") or "", r.get("sec_sector") or r.get("sector")
    if "Real Estate Investment Trust" in ind:
        return "reit"
    if sector == "Financial" and (BANK.search(ind) or (r.get("op_income") is None and "Investment Advice" not in ind)):
        return "bank"
    if sector == "Utilities":
        return "utility"
    return "commodity" if sector in ("Energy", "Basic Materials", "Industrials") and COMMODITY.search(ind) else "company"


def long_growth(tnx):
    """Growth for ever after: below what the economy grows, which the 10-year yield follows."""
    return max(0.015, min(0.03, 0.6 * tnx / 100))


def dcf(cash, growth, rate, last):
    """Worth today of a yearly cash flow: it grows at `growth` for 5 years, then slows to `last` by year 10."""
    v, c = 0.0, cash
    for y in range(1, YEARS + 1):
        c *= 1 + (growth if y <= 5 else growth + (last - growth) * (y - 5) / 5)
        v += c / (1 + rate) ** y
    return v + c * (1 + last) / (rate - last) / (1 + rate) ** YEARS


def dividends(dps, growth, rate, last):
    """Worth today of a dividend whose growth slows from `growth` to `last` over 10 years (the H-model)."""
    return dps * (1 + last + 5 * (growth - last)) / (rate - last)


def implied_growth(worth, cash, rate, last):
    """The growth that makes the cash flow worth today's price, or None outside -20% to 60% a year."""
    lo, hi = -0.2, 0.6
    if not dcf(cash, lo, rate, last) <= worth <= dcf(cash, hi, rate, last):
        return None
    for _ in range(40):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if dcf(cash, mid, rate, last) < worth else (lo, mid)
    return (lo + hi) / 2


def _hidden_debt(r):
    """It pays real interest, yet its filings gave no debt figure (Ford, Caterpillar)."""
    cover, ebit, cap = r.get("int_cover"), r.get("ebit"), r.get("market_cap")
    return r.get("debt") is None and bool(cover and ebit and cap) and abs(ebit / cover) > 0.004 * cap


def _odd_year(r):
    """Profit per share far from what it earned without one-offs (the basis analysts use), or about to halve."""
    a, b, pe, fwd = r.get("eps_ttm"), r.get("eps_adj_ttm"), r.get("pe_ttm"), r.get("pe_fwd")
    if pe and fwd and pe > 0 and fwd > 2 * pe:
        return True
    return bool(a and b and a > 0 and b > 0 and r.get("fin_cur") in (None, "USD") and not 0.5 <= a / b <= 1.5)


def _normal(margin, usual):
    """What profit would be, as a share of today's, with its margin halfway back to the usual one (0.25 to 4)."""
    if not margin or margin <= 0 or usual is None:
        return 1.0
    return max(0.25, min(4.0, (margin + max(0.0, usual)) / 2 / margin))


def _premium(r, peers):
    """How much more (or less) than its industry a company deserves to cost, as a log, and why."""
    def gap(key, lo, hi):
        m = peers.get(key) or {}
        return None if m.get("median") is None or r.get(key) is None else max(lo, min(hi, r[key])) - max(lo, min(hi, m["median"]))
    g = [(w, x) for key, w, lo, hi in GROWTH for x in [gap(key, lo, hi)] if x is not None]
    parts = {"growth": sum(w * x for w, x in g) / sum(w for w, _ in g) if g else 0.0,
             "margin": 0.5 * (gap("gross_margin", 0, 1) or 0), "research": 1.7 * (gap("rnd_pct", 0, 0.4) or 0)}
    return max(-0.8, min(0.8, sum(parts.values()))), max(parts, key=lambda k: abs(parts[k]))


def _answer(models, p, firm=True):
    """One value from every method that fits: see "the vote" above. Averages are of ratios (logs). firm: its figures
    are something to go by."""
    x = {m["key"]: (m["group"], max(-2.5, min(2.5, math.log(m["value"] / p)))) for m in models if m["fits"] and m["group"] != "street"}
    if not x:
        return None

    def mean(test):
        v = [v for k, (group, v) in x.items() if test(k, group)]
        return sum(v) / len(v) if v else None
    own = mean(lambda k, g: k in OWN)
    kinds = [(w, v) for w, v in ((2, mean(lambda k, g: g == "industry" and k not in OWN)), (1, mean(lambda k, g: k in CASH)),
                                 (1, mean(lambda k, g: g == "formula" and k not in CASH))) if v is not None]
    figures = sum(w * v for w, v in kinds) / sum(w for w, _ in kinds) if kinds else None
    if own is None or figures is None:
        share, at = (1.0, own) if figures is None else (0.0, figures)
    else:
        share = 0.5 + 0.3 * min(1.0, abs(own - figures) / 1.4)
        at = own * share + figures * (1 - share)
    all_ = ([(share, own)] if own is not None else []) + [((1 - share) * w / sum(k for k, _ in kinds), v) for w, v in kinds]
    spread = math.sqrt(sum(w * (v - at) ** 2 for w, v in all_))
    half = max(0.08, 0.67 * spread)
    out = lambda v: _r(p * math.exp(v))
    # sure: the kinds are within reach of each other (its past and its figures within 3.5 times), or, with no past
    # to go by, the answer is near the price
    near = abs(at) < 0.7 if own is None or figures is None else abs(own - figures) < 1.25
    sure = firm and len(x) > 1 and spread < 0.8 and near
    return {"value": out(at), "low": out(at - half), "high": out(at + half), "n": len(x), "sure": sure}


def for_stock(r, rates, peers=None):
    p, cap, tnx = r.get("price"), r.get("market_cap"), (rates or {}).get("tnx")
    if not p or not cap:
        return None
    peers, k, shares = peers or {}, kind(r), cap / p
    eps, ni = r.get("eps_ttm"), r.get("net_income")
    earns, odd, home = bool(eps and eps > 0), _odd_year(r), r.get("fin_cur") in (None, "USD")
    bv = r.get("bvps") if home else None
    beta = r.get("beta_5y") if r.get("beta_5y") is not None else r.get("beta_2y")
    coe, wacc = cost_of_equity(beta, tnx), r.get("wacc")
    last = long_growth(tnx) if tnx is not None else None
    sales = next((r[x] for x in ("rev_g_2y", "rev_3y") if r.get(x) is not None), None)
    models, out = [], {"kind": k}

    def add(group, key, name, what, v, lo=None, hi=None, fits=True, why=None):
        if v is not None and 0 < v < 50 * p:
            lo, hi = (v if lo is None else max(0.0, lo)), (v if hi is None else hi)
            tidy = lambda t: t.replace("'", "\u2019")
            models.append({"group": group, "key": key, "name": tidy(name), "what": tidy(what), "value": _r(v), "low": _r(min(lo, hi)),
                           "high": _r(max(lo, hi)), "fits": bool(fits), "why": None if fits else tidy(why)})

    # ── the price if it cost what the middle half of its industry does
    rev = r.get("revenue")
    margin = ni / rev if ni is not None and rev and rev > 0 else None
    # its usual margin: its own over 5 years, or its industry's when it hasn't reported that long
    # A bank's sales aren't comparable over the years, and a usual margin over 100% means past sales weren't read right
    usual, broken = r.get("nm_5y"), (r.get("nm_5y") or 0) > 1
    if usual is None or broken:
        usual = (peers.get("net_margin") or {}).get("median")
    if k == "bank":
        usual = None
    normal = _normal(margin, usual)
    ahead = cap / r["pe_fwd"] / (rev * (1 + (r.get("rev_fwd") or 0))) if r.get("pe_fwd") and margin is not None and home else margin
    normal_fwd = _normal(ahead, usual)
    extra, driver = _premium({**r, "rev_3y": None, "rev_growth": None} if k == "bank" or broken else r, peers)
    if normal < 0.8:
        extra = min(0.0, extra)      # a boom's growth is the same boom, not a reason to pay more
    more = math.exp(extra)

    def note(f, premium=True):
        out = ""
        if premium and abs(more - 1) >= 0.05:
            out += (f" That is {abs(more - 1) * 100:.0f}% {'more' if more > 1 else 'less'} than its industry, because it "
                    + {"growth": "grows faster" if more > 1 else "grows more slowly", "margin": f"keeps {'more' if more > 1 else 'less'} of each sale",
                       "research": f"spends {'more' if more > 1 else 'less'} on research"}[driver] + ".")
        if abs(f - 1) >= 0.1:
            out += f" Its profit is far {'above' if f < 1 else 'below'} its usual level, so only half of the difference is counted."
        return out

    def like(key, name, of, at=None, f=1.0, premium=True):
        m = peers.get(key) or {}
        v, a, mid, b = (m.get(x) for x in ("value", "low", "median", "high"))
        if v and mid and v > 0 and a is not None and a > 0:
            at, k_ = at or (lambda x: p * x / v), more if premium else 1.0
            a, mid, b = a * k_, mid * k_, b * k_
            add("industry", key, name, f"The price if it cost {a:.3g} to {b:.3g} times {of}, like the middle half of its industry."
                + note(f, premium) + f" It costs {v:.3g} times now.", at(mid * f), at(a * f), at(b * f))

    cash = r.get("fcf_sbc") if r.get("fcf_sbc") is not None else r.get("fcf")   # after the cost of paying staff in shares
    follows = bool(home and cash and ni and cash > 0 and ni > 0 and 0.5 <= cash / ni <= 3 and cash / cap <= 0.15)
    if k == "reit":
        like("p_ffo", "Price / FFO", "its FFO (profit before wear on its buildings)", premium=False)
    else:
        if earns and not odd:
            like("pe_ttm", "P/E", "its profit", f=normal)
        like("pe_fwd", "Forward P/E", "the profit analysts expect", f=normal_fwd)
    if k == "bank":
        like("pb", "Price / book", "its book value", premium=False)
    elif not earns:
        like("ps", "Price / sales", "its sales")
    elif k in ("company", "commodity") and follows:
        like("p_fcf", "Price / free cash flow", "its free cash flow")
    eb, ev = (peers.get("ev_ebitda") or {}).get("value"), r.get("ev")
    if k != "bank" and eb and eb > 0 and ev and r.get("debt") is not None:
        like("ev_ebitda", "EV / EBITDA", "its EBITDA, debt counted in", lambda x: (ev * x / eb - (ev - cap)) / shares, f=normal)
    own, pe = r.get("pe_avg_5y"), r.get("pe_ttm")
    if own and pe and own > 0 and pe > 0 and own < 60 and not odd and k not in ("reit", "commodity"):
        add("industry", "pe_own", "Its usual P/E", f"The price at {own:.3g} times its profit, its average over 5 years."
            + note(normal, False) + f" It costs {pe:.3g} times now.", p * own / pe * normal)
    rel, ps = r.get("ps_rel"), r.get("ps")
    if rel and k != "bank" and not broken:
        add("industry", "ps_own", "Its usual price / sales", (f"The price at {ps * rel:.3g} times its sales, the middle of the past 3 to 5 years. "
            f"It costs {ps:.3g} times now." if ps else "The price if its sales cost what they usually have over the past 3 to 5 years."), p * rel)

    # ── what its own cash, dividend or profit is worth
    pay = lambda x: f"{x * 100:.1f}%"
    net = r.get("net_cash")
    if (k == "company" and wacc and last is not None and follows and net is not None and sales is not None
            and not _hidden_debt(r) and not ((r.get("sec_sector") or r.get("sector")) == "Financial" and r.get("op_income") is None)):
        rate, g = max(wacc, last + 0.035), max(-0.05, min(0.25, sales))
        at = lambda x: (dcf(cash, g, max(x, last + 0.025), last) + net) / shares
        add("formula", "dcf", "Discounted cash flow", f"All its future free cash, in today's money. Cash grows {pay(g)} a year for 5 years, "
            f"slowing to {pay(last)} by year 10, at a required return of {pay(rate)} (WACC). The range is one point either way.",
            at(rate), at(rate + STEP), at(rate - STEP))
        out["needs"] = {"what": "growth", "need": _r(implied_growth(cap - net, cash, rate, last)),
                        "over": cap - net > dcf(cash, 0.6, rate, last), "expect": _r(r.get("rev_g_2y")), "past": _r(r.get("rev_3y"))}
    dps, out_share = r.get("dps"), r.get("payout")
    if k == "reit":
        out_share = dps * shares / r["ffo"] if dps and r.get("ffo") and r["ffo"] > 0 else None
    d_g = next((r[x] for x in ("div_5y", "div_3y") if r.get(x) is not None), last)
    if (dps and coe and out_share and 0.5 <= out_share <= 1.05 and dps / p >= 0.015 and (r.get("div_years") or 0) >= 5
            and d_g > -0.02 and (k not in ("company", "commodity") or (sales is not None and sales < 0.1))):
        g, rate = max(0.0, min(0.1, d_g)), max(coe, last + 0.035)
        at = lambda x: dividends(dps, g, max(x, last + 0.025), last)
        add("formula", "dividend", "Dividends", f"All its future dividends, in today's money. They grow {pay(g)} a year at first, then {pay(last)}, "
            f"at a required return of {pay(rate)}. The range is one point either way.", at(rate), at(rate + STEP), at(rate - STEP))
        if "needs" not in out:   # the first growth that makes the dividends worth today's price
            out["needs"] = {"what": "dividend", "need": _r(last + (p * (rate - last) / dps - 1 - last) / 5), "over": False,
                            "expect": None, "past": _r(d_g)}
    roes = [x for x in (r.get("roe"), r.get("roe_5y")) if x is not None]
    if k == "bank" and bv and bv > 0 and coe and roes:
        roe, rate = min(0.25, sum(roes) / len(roes)), max(coe, last + 0.035)
        at = lambda x: bv * (roe - last) / (max(x, last + 0.025) - last)
        if roe > last + 0.01:
            add("formula", "roe", "Return on equity", f"Book value is worth more the more a bank or insurer earns on it. It earns {pay(roe)} a year, "
                f"and owners ask for {pay(rate)}. The range is one point either way.", at(rate), at(rate + STEP), at(rate - STEP))
        out["needs"] = {"what": "roe", "need": _r(last + p / bv * (rate - last)), "over": False,
                        "expect": _r(r.get("roe")), "past": _r(r.get("roe_5y"))}
    g = r["eps_g_2y"] if r.get("eps_g_2y") is not None else r.get("eps_5y")
    why = (TRUST if k == "reit" else "It gives banks and insurers far too high a price for their profit." if k == "bank" else CYCLE if k == "commodity"
           else ODD if odd else "Made for steady growth. Its profit is shrinking." if g is not None and g < 0
           else "Made for steady growth. Its profit is rising too fast, and the formula counts 15% a year at most.")
    add("formula", "graham_fv", "Graham formula", "Benjamin Graham's price for a growing company: its profit times 8.5 plus twice its growth, "
        "adjusted for today's bond yields.", r.get("graham_fv"), why=why,
        fits=k in ("company", "utility") and not odd and g is not None and 0 <= g <= 0.2)
    roe = eps / bv if eps and bv and bv > 0 else None
    fast = sales is not None and sales >= 0.15 and k != "bank"
    if home:
        add("formula", "graham_num", "Graham number", "The most Benjamin Graham would pay for a safe company: 15 times its profit and 1.5 times its book value, combined.",
            r.get("graham_num"), fits=k != "reit" and not odd and not fast and roe is not None and roe <= 0.2,
            why=TRUST if k == "reit" else ODD if odd else "Made for steady companies. This one is growing too fast." if fast and (roe or 0) <= 0.2
            else "Made for companies whose worth is in what they own. This one earns far more than its assets suggest.")
    g5 = r.get("eps_5y")
    add("formula", "lynch_fv", "Lynch fair value", "Peter Lynch's rule: a fair P/E equals the yearly growth in profit, held between 5 and 25.", r.get("lynch_fv"),
        fits=k in ("company", "bank") and not odd and (g5 or 0) >= 0.1 and (sales or 0) >= 0.07,
        why="Made for growing companies. A property trust pays out its profit instead." if k == "reit" else CYCLE if k == "commodity" else ODD if odd
        else "Made for companies that keep growing 10% or more a year.")

    # ── Wall Street
    n = r.get("analysts")
    add("street", "target", "Analysts' targets", "Where analysts expect the price in 12 months, from the lowest to the highest"
        + (f". {int(n)} analysts." if n else "."), r.get("target"), r.get("target_low"), r.get("target_high"))

    out["models"] = models
    answer = _answer(models, p, earns or (r.get("ps") or 0) <= MAX_PS)
    if answer:
        out["answer"] = answer
    # what its money earns against what that money costs
    ret, cost = (r.get("roe"), coe) if k == "bank" else (None, None) if k == "reit" else (r.get("roic"), wacc)
    if ret is not None and cost is not None:
        out["cost"] = {"what": "roe" if k == "bank" else "roic", "ret": _r(ret), "cost": _r(cost)}
    out["wacc"] = _r(wacc)
    return out


def _r(v):
    return None if v is None else float(f"{v:.5g}")
