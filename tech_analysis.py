"""
Technicals view for the stock page: indicators, levels, patterns and plain-English readings,
from daily bars only. Pure Python (no pandas), so it runs anywhere app.py does.

The headline rating is Keyn's backtested technical rating (technical.py). This module adds the
detail behind a chart reading: trend, momentum, volume, volatility, relative strength vs SPY,
support/resistance, candlestick patterns, divergences and an ATR-based trade frame. These readings
are descriptive. Keyn's backtest found single oscillators (RSI, MACD, crossovers) carried little
edge on their own, so nothing here is combined into a second score.

Input:  bars  {"t": [unix s], "o", "h", "l", "c", "v", "a": adjusted close}, oldest first
        bench same shape for SPY (only "t" and "a" are used), optional
Output: analyze(bars, bench) -> dict, JSON-ready (see keys at the end of analyze)
"""
import datetime
import math

YEAR = 252
SERIES_DAYS = 1260          # bars sent to the browser (~5 years: enough for the 5Y and ALL ranges)


# ── Rolling helpers (lists may hold None) ──────────────────────────────────────

def _ewm(x, alpha, minp):
    out, s, cnt = [None] * len(x), None, 0
    for i, v in enumerate(x):
        if v is None:
            continue
        s = v if s is None else s + alpha * (v - s)
        cnt += 1
        if cnt >= minp:
            out[i] = s
    return out


def ema(x, n):
    return _ewm(x, 2 / (n + 1), n)


def wilder(x, n):
    return _ewm(x, 1 / n, n)


def rolling(x, n, fn):
    out = [None] * len(x)
    for i in range(n - 1, len(x)):
        w = x[i - n + 1:i + 1]
        if None not in w:
            out[i] = fn(w)
    return out


def sma(x, n):
    return rolling(x, n, lambda w: sum(w) / n)


def _pstd(w):
    m = sum(w) / len(w)
    return math.sqrt(sum((v - m) ** 2 for v in w) / len(w))


def _sstd(w):
    m = sum(w) / len(w)
    return math.sqrt(sum((v - m) ** 2 for v in w) / (len(w) - 1))


def _zip(f, *xs):
    return [None if any(v is None for v in t) else f(*t) for t in zip(*xs)]


def _last(x):
    for v in reversed(x):
        if v is not None:
            return v
    return None


def _ago(x, k):
    """Value k non-empty steps back from the end."""
    vals = [v for v in x if v is not None]
    return vals[-1 - k] if len(vals) > k else None


def _pct(a, b):
    if a is None or b is None or b == 0:
        return None
    return (a - b) / abs(b) * 100


def _r(x, nd=2):
    if x is None or isinstance(x, bool):
        return x
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else round(x, nd)


def _money(x):
    return "n/a" if x is None else f"${x:,.2f}"


# ── Indicators ─────────────────────────────────────────────────────────────────

def rsi(c, n=14):
    d = [None] + [c[i] - c[i - 1] for i in range(1, len(c))]
    g = wilder([None if v is None else max(v, 0) for v in d], n)
    l_ = wilder([None if v is None else max(-v, 0) for v in d], n)
    return _zip(lambda a, b: 100.0 if b == 0 else 100 - 100 / (1 + a / b), g, l_)


def true_range(h, l, c):
    return [h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, len(c))]


def adx(h, l, c, n=14):
    pdm, mdm = [None], [None]
    for i in range(1, len(c)):
        up, dn = h[i] - h[i - 1], l[i - 1] - l[i]
        pdm.append(up if up > dn and up > 0 else 0.0)
        mdm.append(dn if dn > up and dn > 0 else 0.0)
    tr = wilder(true_range(h, l, c), n)
    pdi = _zip(lambda a, t: 100 * a / t if t else None, wilder(pdm, n), tr)
    mdi = _zip(lambda a, t: 100 * a / t if t else None, wilder(mdm, n), tr)
    dx = _zip(lambda p, m: 100 * abs(p - m) / (p + m) if p + m else None, pdi, mdi)
    return wilder(dx, n), pdi, mdi


def stochastic(h, l, c, n=14):
    hh, ll = rolling(h, n, max), rolling(l, n, min)
    raw = _zip(lambda x, a, b: 100 * (x - b) / (a - b) if a != b else None, c, hh, ll)
    k = sma(raw, 3)
    return k, sma(k, 3)


def mid_range(h, l, n):
    return _zip(lambda a, b: (a + b) / 2, rolling(h, n, max), rolling(l, n, min))


def swing_points(h, l, lo, hi, side=5):
    """Fractal pivots between indices lo..hi: a high (low) strictly above (below) `side` bars each way."""
    highs, lows = [], []
    for i in range(max(lo, side), min(hi, len(h)) - side):
        wh, wl = h[i - side:i + side + 1], l[i - side:i + side + 1]
        if h[i] == max(wh) and wh.count(h[i]) == 1:
            highs.append(i)
        if l[i] == min(wl) and wl.count(l[i]) == 1:
            lows.append(i)
    return highs, lows


def _cluster(prices, tol_pct):
    groups = []
    for p in sorted(prices):
        if groups and abs(p - groups[-1][-1]) / groups[-1][-1] * 100 <= tol_pct:
            groups[-1].append(p)
        else:
            groups.append([p])
    return [(sum(g) / len(g), len(g)) for g in groups]


# ── Readings ───────────────────────────────────────────────────────────────────

def _verdict(score):
    return "bullish" if score > 0 else "bearish" if score < 0 else "neutral"


def _sig(out, key, name, cat, value, score, detail, gauge=None):
    s = {"key": key, "name": name, "cat": cat, "value": value, "score": score,
         "verdict": _verdict(score), "detail": detail}
    if gauge and gauge[0] is not None:
        v, lo, hi, mid, zones = gauge
        s["gauge"] = {"v": _r(min(max(v, lo), hi), 3), "lo": lo, "hi": hi, "mid": mid, "zones": zones}
    out.append(s)


def _candles(o, h, l, c, atr_v, dates, trend_up):
    out, n = [], len(c)
    body = lambda i: abs(c[i] - o[i])
    rng = lambda i: max(h[i] - l[i], 1e-9)
    upper = lambda i: h[i] - max(o[i], c[i])
    lower = lambda i: min(o[i], c[i]) - l[i]
    green = lambda i: c[i] > o[i]
    for i in range(n - 3, n):
        d = dates[i]
        if body(i) <= 0.1 * rng(i) and rng(i) > 0.3 * atr_v:
            out.append(("Doji", d, "neutral", "Indecision: the session closed where it opened. It matters most after a long move."))
        small = 0.3 * max(body(i), 1e-9) + 0.1 * rng(i)
        if lower(i) >= 2 * body(i) and upper(i) <= small and body(i) > 0.05 * rng(i):
            out.append(("Hanging Man", d, "bearish", "A long lower wick after an advance: selling pressure is starting to show.") if trend_up else
                       ("Hammer", d, "bullish", "Sellers pushed it down but buyers took it back: a possible bottom in a downtrend."))
        if upper(i) >= 2 * body(i) and lower(i) <= small and body(i) > 0.05 * rng(i):
            out.append(("Shooting Star", d, "bearish", "Buyers pushed it up but sellers rejected the move: a possible top in an uptrend.") if trend_up else
                       ("Inverted Hammer", d, "bullish", "Buyers tested higher prices in a downtrend. Needs the next session to confirm."))
        p = i - 1
        if green(i) and not green(p) and c[i] >= o[p] and o[i] <= c[p] and body(i) > body(p):
            out.append(("Bullish Engulfing", d, "bullish", "An up day that fully covered the prior down day: buyers took control."))
        if not green(i) and green(p) and o[i] >= c[p] and c[i] <= o[p] and body(i) > body(p):
            out.append(("Bearish Engulfing", d, "bearish", "A down day that fully covered the prior up day: sellers took control."))
        if body(i) >= 0.9 * rng(i) and rng(i) > 1.5 * atr_v:
            out.append(("Marubozu", d, "bullish" if green(i) else "bearish", "A wide candle with almost no wicks: one side was in control all session."))
    a, b, i = n - 3, n - 2, n - 1
    if not green(a) and body(a) > 0.6 * atr_v and body(b) < 0.3 * body(a) and green(i) and c[i] > (o[a] + c[a]) / 2:
        out.append(("Morning Star", dates[i], "bullish", "A selloff, a pause, then a strong recovery: a three-day reversal."))
    if green(a) and body(a) > 0.6 * atr_v and body(b) < 0.3 * body(a) and not green(i) and c[i] < (o[a] + c[a]) / 2:
        out.append(("Evening Star", dates[i], "bearish", "A rally, a pause, then a strong decline: a three-day reversal."))
    if all(green(k) for k in (a, b, i)) and c[a] < c[b] < c[i] and all(body(k) > 0.5 * rng(k) for k in (a, b, i)):
        out.append(("Three White Soldiers", dates[i], "bullish", "Three strong up days in a row: steady buying."))
    if all(not green(k) for k in (a, b, i)) and c[a] > c[b] > c[i] and all(body(k) > 0.5 * rng(k) for k in (a, b, i)):
        out.append(("Three Black Crows", dates[i], "bearish", "Three strong down days in a row: steady selling."))
    return [{"pattern": p, "date": d, "bias": b_, "meaning": m} for p, d, b_, m in out]


def _divergences(h, l, osc, name, dates, lookback=90):
    out, n = [], len(h)
    lo = max(0, n - lookback)
    highs, lows = swing_points(h, l, lo, n, 3)
    if len(highs) >= 2:
        i1, i2 = highs[-2], highs[-1]
        if h[i2] > h[i1] and None not in (osc[i1], osc[i2]) and osc[i2] < osc[i1]:
            out.append({"type": "Bearish divergence", "bias": "bearish", "indicator": name,
                        "detail": f"Price made a higher high ({_money(h[i1])} on {dates[i1]}, then {_money(h[i2])} on {dates[i2]}) "
                                  f"while {name} made a lower high ({osc[i1]:.1f}, then {osc[i2]:.1f}). The rally is losing strength."})
    if len(lows) >= 2:
        i1, i2 = lows[-2], lows[-1]
        if l[i2] < l[i1] and None not in (osc[i1], osc[i2]) and osc[i2] > osc[i1]:
            out.append({"type": "Bullish divergence", "bias": "bullish", "indicator": name,
                        "detail": f"Price made a lower low ({_money(l[i1])} on {dates[i1]}, then {_money(l[i2])} on {dates[i2]}) "
                                  f"while {name} made a higher low ({osc[i1]:.1f}, then {osc[i2]:.1f}). The selling is losing strength."})
    return out


# ── Main ───────────────────────────────────────────────────────────────────────

def _day(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date().isoformat()


def _short(d):
    return datetime.date.fromisoformat(d).strftime("%b %-d")


def analyze(bars, bench=None):
    rows = [r for r in zip(bars["t"], bars["o"], bars["h"], bars["l"], bars["c"], bars["v"], bars["a"])
            if r[4] and r[2] and r[3]]
    if len(rows) < 60:
        return None
    t, o, h, l, c, v, a = (list(z) for z in zip(*rows))
    o = [x or c[i] for i, x in enumerate(o)]
    v = [x or 0 for x in v]
    a = [x or c[i] for i, x in enumerate(a)]
    n = len(c)
    dates = [_day(x) for x in t]
    sd = [_short(d) for d in dates]
    price, prev = c[-1], c[-2]

    # indicators
    S = {"sma20": sma(c, 20), "sma50": sma(c, 50), "sma200": sma(c, 200), "ema9": ema(c, 9), "ema21": ema(c, 21)}
    sd20 = rolling(c, 20, _pstd)
    S["bb_mid"] = S["sma20"]
    S["bb_up"] = _zip(lambda m, s: m + 2 * s, S["sma20"], sd20)
    S["bb_lo"] = _zip(lambda m, s: m - 2 * s, S["sma20"], sd20)
    S["rsi"] = rsi(c)
    e12, e26 = ema(c, 12), ema(c, 26)
    S["macd"] = _zip(lambda x, y: x - y, e12, e26)
    S["macd_sig"] = ema(S["macd"], 9)
    S["macd_hist"] = _zip(lambda x, y: x - y, S["macd"], S["macd_sig"])
    S["stoch_k"], S["stoch_d"] = stochastic(h, l, c)
    S["adx"], S["pdi"], S["mdi"] = adx(h, l, c)
    atr = wilder(true_range(h, l, c), 14)
    obv, run = [], 0.0
    for i in range(n):
        if i:
            run += v[i] if c[i] > c[i - 1] else -v[i] if c[i] < c[i - 1] else 0
        obv.append(run)
    S["obv"] = obv
    mfv = [((c[i] - l[i]) - (h[i] - c[i])) / (h[i] - l[i]) * v[i] if h[i] != l[i] else 0.0 for i in range(n)]
    S["cmf"] = _zip(lambda x, y: x / y if y else None, rolling(mfv, 20, sum), rolling(v, 20, sum))
    tp = [(h[i] + l[i] + c[i]) / 3 for i in range(n)]
    pos = [tp[i] * v[i] if i and tp[i] > tp[i - 1] else 0.0 for i in range(n)]
    neg = [tp[i] * v[i] if i and tp[i] < tp[i - 1] else 0.0 for i in range(n)]
    S["mfi"] = _zip(lambda p, q: 100 - 100 / (1 + p / q) if q else 100.0, rolling(pos, 14, sum), rolling(neg, 14, sum))
    tpm = sma(tp, 20)
    md = rolling(tp, 20, lambda w: sum(abs(x - sum(w) / 20) for x in w) / 20)
    cci = _zip(lambda x, m, d: (x - m) / (0.015 * d) if d else None, tp, tpm, md)
    hh14, ll14 = rolling(h, 14, max), rolling(l, 14, min)
    willr = _zip(lambda x, a_, b_: -100 * (a_ - x) / (a_ - b_) if a_ != b_ else None, c, hh14, ll14)
    tenkan, kijun, span_b = mid_range(h, l, 9), mid_range(h, l, 26), mid_range(h, l, 52)
    lr = [None] + [math.log(a[i] / a[i - 1]) for i in range(1, n)]
    S["hv20"] = [None if x is None else x * math.sqrt(YEAR) * 100 for x in rolling(lr, 20, _sstd)]
    S["bbw"] = _zip(lambda u, lo_, m: (u - lo_) / m * 100 if m else None, S["bb_up"], S["bb_lo"], S["sma20"])
    S["dd"] = [(c[i] / max(c[max(0, i - YEAR + 1):i + 1]) - 1) * 100 for i in range(n)]
    vol50 = sma(v, 50)
    S["vol_avg"] = vol50

    L = {k: _last(S[k]) for k in S}
    atr_v = _last(atr) or price * 0.02
    atr_pct = atr_v / price * 100
    sig = []

    # ── Trend ──
    for key, label, span in (("sma20", "20-day average", 15), ("sma50", "50-day average", 25), ("sma200", "200-day average", 40)):
        short = {"sma20": "20D", "sma50": "50D", "sma200": "200D"}[key]
        m = L[key]
        if m is None:
            continue
        d = _pct(price, m)
        sc = (2 if key == "sma200" else 1) * (1 if price > m else -1)
        _sig(sig, f"vs_{key}", f"vs {short}", "trend", f"{d:+.1f}%", sc,
             f"Price is {abs(d):.1f}% {'above' if d > 0 else 'below'} its {label} ({_money(m)}).", (d, -span, span, 0, None))
    cross = None
    if L["sma50"] is not None and L["sma200"] is not None:
        last_sign, k_ = None, None
        for i in range(n):
            if S["sma50"][i] is None or S["sma200"][i] is None:
                continue
            sg = S["sma50"][i] > S["sma200"][i]
            if last_sign is not None and sg != last_sign:
                k_ = (i, sg)
            last_sign = sg
        if k_:
            cross = {"type": "Golden Cross" if k_[1] else "Death Cross", "date": dates[k_[0]], "days_ago": n - 1 - k_[0]}
        up = L["sma50"] > L["sma200"]
        det = (f"The 50-day ({_money(L['sma50'])}) is {'above' if up else 'below'} the 200-day ({_money(L['sma200'])}), "
               f"so the long-term trend is {'up' if up else 'down'}.")
        if cross and cross["days_ago"] <= 60:
            det += f" A {cross['type'].lower()} happened {cross['days_ago']} sessions ago."
        _sig(sig, "ma_cross", "50D / 200D", "trend", "Golden" if up else "Death", 2 if up else -2, det)
    stack = [L["ema9"], L["ema21"], L["sma50"], L["sma200"]]
    if None not in stack:
        if price > stack[0] > stack[1] > stack[2] > stack[3]:
            _sig(sig, "stack", "MA stack", "trend", "All rising", 2,
                 "Price is above the 9, 21, 50 and 200-day averages, each above the next: every timeframe points up.")
        elif price < stack[0] < stack[1] < stack[2] < stack[3]:
            _sig(sig, "stack", "MA stack", "trend", "All falling", -2,
                 "Price is below the 9, 21, 50 and 200-day averages, each below the next: every timeframe points down.")
    slope = _pct(L["sma200"], _ago(S["sma200"], 20)) if L["sma200"] else None
    if slope is not None:
        sc = 1 if slope > 0.5 else -1 if slope < -0.5 else 0
        _sig(sig, "slope200", "200D slope", "trend", f"{slope:+.2f}%", sc,
             f"The 200-day average is {'rising' if sc > 0 else 'falling' if sc < 0 else 'flat'}: {slope:+.2f}% over the last 20 sessions.", (slope, -5, 5, 0, None))
    if L["adx"] is not None:
        ax, p_, m_ = L["adx"], L["pdi"], L["mdi"]
        strength = "very strong" if ax >= 40 else "strong" if ax >= 25 else "weak" if ax >= 20 else "absent: the stock is moving sideways"
        sc = 0 if ax < 20 else (2 if ax >= 25 else 1) * (1 if p_ > m_ else -1)
        _sig(sig, "adx", "ADX", "trend", f"{ax:.0f}", sc,
             f"Trend strength is {strength}. {'Buyers' if p_ > m_ else 'Sellers'} lead: +DI {p_:.0f} vs −DI {m_:.0f}.", (ax, 0, 60, None, [20, 25]))
    if n > 80 and _ago(tenkan, 26) is not None and _ago(span_b, 26) is not None:
        sa = (_ago(tenkan, 26) + _ago(kijun, 26)) / 2
        sb = _ago(span_b, 26)
        top, bot = max(sa, sb), min(sa, sb)
        state, sc = ("above", 1) if price > top else ("below", -1) if price < bot else ("inside", 0)
        _sig(sig, "cloud", "Ichimoku", "trend", state.title(), sc,
             f"Price is {state} the cloud ({_money(bot)} to {_money(top)}). Above it is an uptrend, inside it is undecided.")
    lo180 = max(0, n - 180)
    sh, sl = swing_points(h, l, lo180, n, 5)
    structure = "Not enough swings"
    if len(sh) >= 2 and len(sl) >= 2:
        hh_, hl_ = h[sh[-1]] > h[sh[-2]], l[sl[-1]] > l[sl[-2]]
        structure, short, sc = (("Higher highs and higher lows", "Uptrend", 2) if hh_ and hl_ else
                                ("Lower highs and lower lows", "Downtrend", -2) if not hh_ and not hl_ else
                                ("Higher high, lower low", "Widening", 0) if hh_ else
                                ("Lower high, higher low", "Narrowing", 0))
        _sig(sig, "structure", "Structure", "trend", short, sc,
             f"{structure} over the last ~9 months. Last swing high {_money(h[sh[-1]])}, last swing low {_money(l[sl[-1]])}.")
    w0 = max(0, n - YEAR)
    hi52, lo52 = max(h[w0:]), min(l[w0:])
    pos52 = (price - lo52) / (hi52 - lo52) * 100 if hi52 != lo52 else 50
    _sig(sig, "range52", "52W range", "trend", f"{pos52:.0f}%", 1 if pos52 >= 80 else -1 if pos52 <= 20 else 0,
         f"{_pct(price, hi52):+.1f}% from the 52-week high ({_money(hi52)}), {_pct(price, lo52):+.1f}% from the low ({_money(lo52)}).",
         (pos52, 0, 100, None, [20, 80]))

    # ── Momentum ──
    r_ = L["rsi"]
    if r_ is not None:
        sc, txt = ((-2, "very overbought: a pullback is more likely than usual") if r_ >= 80 else
                   (-1, "overbought: strong, but stretched") if r_ >= 70 else
                   (1, "in bullish territory with room to run") if r_ >= 55 else
                   (0, "neutral") if r_ > 45 else
                   (-1, "in bearish territory") if r_ > 30 else
                   (1, "oversold: bounces get more likely") if r_ > 20 else
                   (2, "very oversold: sharp bounces are common from here"))
        r5 = _ago(S["rsi"], 5)
        _sig(sig, "rsi", "RSI", "momentum", f"{r_:.0f}", sc,
             f"RSI is {txt}." + (f" It was {r5:.0f} a week ago." if r5 is not None else ""), (r_, 0, 100, None, [30, 70]))
    m, ms, mh = L["macd"], L["macd_sig"], L["macd_hist"]
    if None not in (m, ms, mh):
        rising = mh > (_ago(S["macd_hist"], 1) or mh)
        sc = (1 if m > ms else -1) + (1 if m > ms and rising else -1 if m < ms and not rising else 0)
        hs = [x for x in S["macd_hist"] if x is not None]
        flip = next((k for k in range(1, min(len(hs), 30)) if (hs[-k] >= 0) != (hs[-k - 1] >= 0)), None)
        det = f"MACD is {'above' if m > ms else 'below'} its signal line and {'above' if m > 0 else 'below'} zero; the gap is {'widening' if (mh > 0) == rising else 'narrowing'}."
        if flip is not None and flip <= 10:
            det += f" It crossed {'up' if m > ms else 'down'} {flip} session{'s' if flip != 1 else ''} ago."
        _sig(sig, "macd", "MACD", "momentum", f"{mh:+.2f}", sc, det, (mh / atr_v * 100, -40, 40, 0, None))
    k, d_ = L["stoch_k"], L["stoch_d"]
    if k is not None and d_ is not None:
        sc = (-1 if k < d_ else 0) if k > 80 else (1 if k > d_ else 0) if k < 20 else (1 if k > d_ else -1)
        zone = "overbought" if k > 80 else "oversold" if k < 20 else "mid-range"
        _sig(sig, "stoch", "Stochastic", "momentum", f"{k:.0f}", sc,
             f"%K {k:.0f}, %D {d_:.0f}: {zone}, with %K {'above' if k > d_ else 'below'} %D.", (k, 0, 100, None, [20, 80]))
    cc = _last(cci)
    if cc is not None:
        sc = -1 if cc > 200 else 1 if cc > 100 else 1 if cc < -200 else -1 if cc < -100 else 0
        _sig(sig, "cci", "CCI", "momentum", f"{round(cc) + 0:.0f}", sc,
             "Above +100 is strong momentum; beyond ±200 is often exhaustion." if abs(cc) > 100 else "Within its normal ±100 band.",
             (cc, -300, 300, None, [-100, 100]))
    wr = _last(willr)
    if wr is not None:
        _sig(sig, "willr", "Williams %R", "momentum", f"{wr:.0f}", -1 if wr > -10 else 1 if wr < -90 else 0,
             f"The close is in the {'top' if wr > -20 else 'bottom' if wr < -80 else 'middle'} of its 14-day range.", (wr, -100, 0, None, [-80, -20]))
    perf = {}
    for lbl, back in (("1W", 5), ("1M", 21), ("3M", 63), ("6M", 126), ("1Y", 252), ("3Y", 756), ("5Y", 1260)):
        perf[lbl] = _pct(a[-1], a[max(0, n - 1 - back)]) if n > back * 0.98 else None   # "5y" of bars is a few short of 1260
    ytd0 = next((i for i, d in enumerate(dates) if d[:4] == dates[-1][:4]), None)
    perf["YTD"] = _pct(a[-1], a[ytd0 - 1] if ytd0 else a[0]) if ytd0 is not None else None
    if perf["3M"] is not None:
        _sig(sig, "roc3m", "3M return", "momentum", f"{perf['3M']:+.1f}%", 1 if perf["3M"] > 5 else -1 if perf["3M"] < -5 else 0,
             f"Total return over the last 63 sessions: {perf['3M']:+.1f}%.", (perf["3M"], -30, 30, 0, None))

    # ── Volatility ──
    vol = {}
    if L["bb_up"] is not None:
        bu, bl = L["bb_up"], L["bb_lo"]
        pb = (price - bl) / (bu - bl) if bu != bl else 0.5
        bw = [x for x in S["bbw"][-126:] if x is not None]
        rank = sum(1 for x in bw if x < L["bbw"]) / len(bw) * 100 if bw else None
        squeeze = rank is not None and rank <= 10
        det = f"Price sits at {pb:.2f} of the band (0 = lower {_money(bl)}, 1 = upper {_money(bu)})."
        if squeeze:
            det += " The bands are squeezed tight: a big move often follows, in the direction of the breakout."
        _sig(sig, "bb", "Bollinger %B", "volatility", f"{pb:.2f}", -1 if pb > 1 else 1 if pb < 0 else 0, det, (pb, -0.25, 1.25, None, [0, 1]))
        vol.update(pct_b=_r(pb), bandwidth=_r(L["bbw"]), bandwidth_rank=_r(rank, 0), squeeze=squeeze)
    hv = [x for x in S["hv20"][-YEAR:] if x is not None]
    hv_rank = sum(1 for x in hv if x < L["hv20"]) / len(hv) * 100 if hv and L["hv20"] is not None else None
    yr = [x for x in lr[-YEAR:] if x is not None]
    dd_yr = S["dd"][-YEAR:]
    vol.update(atr=_r(atr_v), atr_pct=_r(atr_pct), hv20=_r(L["hv20"], 1), hv1y=_r(_sstd(yr) * math.sqrt(YEAR) * 100, 1) if len(yr) > 20 else None,
               hv_rank=_r(hv_rank, 0), regime="high" if (hv_rank or 0) >= 75 else "low" if (hv_rank or 0) <= 25 else "normal",
               max_dd=_r(min(dd_yr), 1), dd=_r(S["dd"][-1], 1), beta=None, corr=None)

    # ── Volume ──
    up_v = sum(v[i] for i in range(max(1, n - 50), n) if c[i] > c[i - 1])
    dn_v = sum(v[i] for i in range(max(1, n - 50), n) if c[i] < c[i - 1])
    ud = up_v / dn_v if dn_v else None
    if ud is not None:
        sc = 1 if ud > 1.2 else -1 if ud < 0.8 else 0
        _sig(sig, "updown", "Up / down volume", "volume", f"{ud:.2f}x", sc,
             f"Over 50 sessions, volume on up days is {ud:.2f}x volume on down days: {'buyers are accumulating' if sc > 0 else 'sellers are distributing' if sc < 0 else 'flows are balanced'}.",
             (ud, 0, 2, 1, None))
    if n > 21:
        obv_up = obv[-1] > obv[-21]
        p20 = _pct(price, c[-21]) or 0
        sc, det = (1, "rising with price: volume confirms the move.") if obv_up and p20 >= 0 else \
                  (-1, "falling with price: volume confirms the move.") if not obv_up and p20 < 0 else \
                  (-1, "falling while price rose: the rally lacks volume behind it.") if not obv_up else \
                  (1, "rising while price fell: quiet buying may be underway.")
        _sig(sig, "obv", "OBV", "volume", "Rising" if obv_up else "Falling", sc, "Over 20 sessions, on-balance volume is " + det)
    if L["cmf"] is not None:
        cm = L["cmf"]
        sc = 1 if cm > 0.05 else -1 if cm < -0.05 else 0
        _sig(sig, "cmf", "CMF", "volume", f"{cm:+.2f}", sc,
             f"Closes are landing {'near the day’s high' if cm > 0 else 'near the day’s low'} on volume: {'buying' if sc > 0 else 'selling' if sc < 0 else 'no clear'} pressure.",
             (cm, -0.4, 0.4, 0, None))
    if L["mfi"] is not None:
        mf = L["mfi"]
        sc = -1 if mf > 80 else 1 if mf < 20 else (1 if mf > 60 else -1 if mf < 40 else 0)
        _sig(sig, "mfi", "MFI", "volume", f"{mf:.0f}", sc,
             "A volume-weighted RSI. " + ("Overbought (above 80)." if mf > 80 else "Oversold (below 20)." if mf < 20 else "Within its normal range."),
             (mf, 0, 100, None, [20, 80]))
    if vol50[-1]:
        vr = v[-1] / vol50[-1]
        chg = _pct(price, prev)
        _sig(sig, "lastvol", "Relative volume", "volume", f"{vr:.1f}x", (1 if chg > 0 else -1) if vr >= 1.5 else 0,
             f"{vr:.1f}x the 50-day average on a {chg:+.2f}% day" + (": a heavy, institution-size session." if vr >= 1.5 else "."),
             (vr, 0, 3, None, [1, 1.5]))

    # anchored VWAPs from the 52-week low and high
    i_lo = w0 + l[w0:].index(lo52)
    i_hi = w0 + h[w0:].index(hi52)

    def avwap(i0):
        pv = sum(tp[i] * v[i] for i in range(i0, n))
        vv = sum(v[i] for i in range(i0, n))
        return pv / vv if vv else None
    av_lo, av_hi = avwap(i_lo), avwap(i_hi)

    # ── Relative strength vs SPY ──
    rel, spy = {}, [None] * n
    if bench:
        bm = {_day(tt): aa for tt, aa in zip(bench["t"], bench["a"]) if aa}
        last_b = None
        for i, d in enumerate(dates):
            last_b = bm.get(d, last_b)
            spy[i] = last_b
        for lbl, back in (("1M", 21), ("3M", 63), ("6M", 126), ("1Y", 252)):
            if n > back and spy[-1] and spy[-1 - back]:
                s_, b_ = perf[lbl], _pct(spy[-1], spy[-1 - back])
                rel[lbl] = {"stock": _r(s_, 1), "spy": _r(b_, 1), "excess": _r(s_ - b_, 1) if s_ is not None else None}
        if ytd0 is not None and spy[ytd0 - 1 if ytd0 else 0] and perf["YTD"] is not None:
            b_ = _pct(spy[-1], spy[ytd0 - 1 if ytd0 else 0])
            rel["YTD"] = {"stock": _r(perf["YTD"], 1), "spy": _r(b_, 1), "excess": _r(perf["YTD"] - b_, 1)}
        pairs = [(lr[i], math.log(spy[i] / spy[i - 1])) for i in range(max(1, n - YEAR), n)
                 if lr[i] is not None and spy[i] and spy[i - 1]]
        if len(pairs) > 60:
            xs, ys = [p[1] for p in pairs], [p[0] for p in pairs]
            mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
            cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
            vx, vy = sum((x - mx) ** 2 for x in xs), sum((y - my) ** 2 for y in ys)
            if vx and vy:
                vol["beta"], vol["corr"] = _r(cov / vx), _r(cov / math.sqrt(vx * vy))
        ex = [rel[kk]["excess"] for kk in ("3M", "6M") if rel.get(kk, {}).get("excess") is not None]
        if ex:
            av = sum(ex) / len(ex)
            sc = 2 if av > 10 else 1 if av > 2 else -2 if av < -10 else -1 if av < -2 else 0
            _sig(sig, "rs", "vs S&P 500", "relative", f"{av:+.1f}%", sc,
                 f"Over the last 3 to 6 months the stock has {'beaten' if av > 0 else 'trailed'} the S&P 500 by {abs(av):.1f} points on average.",
                 (av, -30, 30, 0, None))

    # ── Levels ──
    shy, sly = swing_points(h, l, w0, n, 4)
    tol = max(atr_pct * 0.6, 0.8)
    levels = []
    for lvl, touches in _cluster([h[i] for i in shy] + [l[i] for i in sly] + [hi52, lo52], tol):
        levels.append({"price": _r(lvl), "touches": touches, "kind": "swing",
                       "label": "Swing level", "strength": "strong" if touches >= 3 else "moderate" if touches == 2 else "minor"})
    for val, lab in ((L["sma50"], "50-day avg"), (L["sma200"], "200-day avg"), (av_lo, "VWAP from low"), (av_hi, "VWAP from high")):
        if val is not None:
            levels.append({"price": _r(val), "touches": None, "kind": "dynamic", "label": lab, "strength": "moving"})
    for lv in levels:
        lv["dist"] = _r(_pct(lv["price"], price), 1)
    sup = sorted([x for x in levels if x["price"] < price], key=lambda x: -x["price"])[:5]
    res = sorted([x for x in levels if x["price"] >= price], key=lambda x: x["price"])[:5]
    ph, pl, pc = h[-2], l[-2], c[-2]
    pp = (ph + pl + pc) / 3
    pivots = {"R3": ph + 2 * (pp - pl), "R2": pp + (ph - pl), "R1": 2 * pp - pl, "P": pp,
              "S1": 2 * pp - ph, "S2": pp - (ph - pl), "S3": pl - 2 * (ph - pp)}
    up_swing = i_lo < i_hi
    span = hi52 - lo52
    fib = [{"ratio": rr, "price": _r(hi52 - span * rr if up_swing else lo52 + span * rr)} for rr in (0, 0.236, 0.382, 0.5, 0.618, 0.786, 1)]

    # ── Patterns ──
    trend_up = bool(L["sma50"] and L["sma200"] and L["sma50"] > L["sma200"] and price > L["sma50"])
    candles = _candles(o, h, l, c, atr_v, sd, trend_up)
    divs = _divergences(h, l, S["rsi"], "RSI", sd) + _divergences(h, l, S["macd_hist"], "MACD", sd)
    for dv in divs:
        _sig(sig, "div_" + dv["indicator"].lower(), f"{dv['indicator']} divergence", "pattern", dv["type"].split()[0],
             1 if dv["bias"] == "bullish" else -1, dv["detail"])
    for cd in candles:
        if cd["bias"] != "neutral":
            _sig(sig, "candle", cd["pattern"], "pattern", cd["date"], 1 if cd["bias"] == "bullish" else -1, cd["meaning"])

    tally = {}
    for s in sig:
        tc = tally.setdefault(s["cat"], {"bullish": 0, "bearish": 0, "neutral": 0})
        tc[s["verdict"]] += 1

    # ── Trade frame (long side, reference levels only) ──
    near_s = sup[0]["price"] if sup else price - 2 * atr_v
    near_r = res[0]["price"] if res else price + 2 * atr_v
    stop = max(price - 2 * atr_v, near_s - 0.5 * atr_v) if near_s < price else price - 2 * atr_v
    stop = min(stop, price - atr_v)
    risk = price - stop
    res_p = sorted(x["price"] for x in res)
    t1 = next((x for x in res_p if x - price >= 1.5 * risk), price + 2 * risk)
    t2 = next((x for x in res_p if x - t1 >= risk), max(t1 + risk, price + 3 * risk))
    hv20 = L["hv20"] or 0
    trade = {"stop": _r(stop), "risk": _r(risk), "risk_pct": _r(risk / price * 100), "t1": _r(t1), "t2": _r(t2),
             "rr1": _r((t1 - price) / risk) if risk > 0 else None, "rr2": _r((t2 - price) / risk) if risk > 0 else None,
             "bull": _r(near_r), "bear": _r(near_s), "entry": [_r(max(near_s, price - atr_v)), _r(price)],
             "move_1w": _r(price * hv20 / 100 * math.sqrt(5 / YEAR)), "move_1m": _r(price * hv20 / 100 * math.sqrt(21 / YEAR))}

    # ── Short write-up ──
    s200 = L["sma200"]
    notes = []
    if s200:
        notes.append(("Trend", f"Price ({_money(price)}) is {abs(_pct(price, s200)):.1f}% {'above' if price > s200 else 'below'} the 200-day average, "
                               f"so the long-term trend is {'up' if price > s200 else 'down'}. {structure}."))
    if r_ is not None:
        notes.append(("Momentum", " ".join([f"RSI {r_:.0f}; MACD {'above' if (m or 0) > (ms or 0) else 'below'} its signal line."]
                                           + [f"{dv['type']} on {dv['indicator']}." for dv in divs])))
    notes.append(("Risk", f"Typical daily range {_money(atr_v)} ({atr_pct:.1f}% of price); volatility is {vol['regime']} for this stock. "
                          f"{abs(vol['dd'] or 0):.1f}% below its 1-year high."))
    notes.append(("Levels", f"A daily close above {_money(near_r)} clears the nearest resistance; below {_money(near_s)} breaks the nearest support."))

    # ── Series for the charts: the main chart and its panes get every bar; section charts get the last year ──
    k0, k1 = max(0, n - SERIES_DAYS), max(0, n - YEAR)
    col = lambda x, nd=2, k=k0: [_r(y, nd) for y in x[k:]]
    series = {"d": dates[k0:], "o": col(o), "h": col(h), "l": col(l), "c": col(c), "v": [int(x) for x in v[k0:]],
              "spy": col(spy)}
    for key, nd in (("sma20", 2), ("sma50", 2), ("sma200", 2), ("bb_up", 2), ("bb_lo", 2),
                    ("rsi", 1), ("macd", 3), ("macd_sig", 3), ("macd_hist", 3), ("stoch_k", 1), ("stoch_d", 1),
                    ("adx", 1), ("pdi", 1), ("mdi", 1)):
        series[key] = col(S[key], nd)
    series["obv"] = [int(x) for x in obv[k0:]]
    recent = {"d": dates[k1:]}
    for key, nd in (("cmf", 3), ("mfi", 1), ("hv20", 1), ("bbw", 2), ("dd", 2)):
        recent[key] = col(S[key], nd, k1)
    crosses = []
    prev_s = None
    for i in range(k0, n):
        if S["sma50"][i] is None or S["sma200"][i] is None:
            continue
        s_ = S["sma50"][i] > S["sma200"][i]
        if prev_s is not None and s_ != prev_s:
            crosses.append({"i": i - k0, "kind": "golden" if s_ else "death"})
        prev_s = s_

    return {
        "as_of": dates[-1], "price": _r(price), "change": _r(price - prev), "change_pct": _r(_pct(price, prev)),
        "signals": sig, "tally": tally,
        "performance": {kk: _r(vv, 1) for kk, vv in perf.items()}, "relative": rel, "volatility": vol,
        "levels": {"supports": sup, "resistances": res, "pivots": {kk: _r(vv) for kk, vv in pivots.items()}, "fib": fib,
                   "fib_from": _r(lo52 if up_swing else hi52), "fib_to": _r(hi52 if up_swing else lo52),
                   "high_52w": _r(hi52), "low_52w": _r(lo52), "pos_52w": _r(pos52, 0), "vwap_low": _r(av_lo), "vwap_high": _r(av_hi)},
        "patterns": {"candles": candles, "divergences": divs, "structure": structure, "cross": cross},
        "trade": trade, "notes": [{"title": tt, "text": tx} for tt, tx in notes],
        "series": series, "recent": recent, "crosses": crosses,
    }


# ── Chart studies for any candle size (intraday, weekly, monthly) ──────────────

def chart_series(t, o, h, l, c, v, keep_from=0, session=None):
    """The main chart's studies computed on every bar given, returned from keep_from on, so the
    averages are already warmed up at the first bar shown. session(t) names each bar's trading day:
    with it, a VWAP that restarts each session is added."""
    rows = [r for r in zip(t, o, h, l, c, v) if r[4] is not None and r[2] is not None and r[3] is not None]
    if len(rows) < 2:
        return None
    k_t = t[keep_from] if keep_from < len(t) else t[-1]
    t, o, h, l, c, v = (list(z) for z in zip(*rows))
    o = [x if x is not None else c[i] for i, x in enumerate(o)]
    v = [x or 0 for x in v]
    n = len(c)
    k = next((i for i, x in enumerate(t) if x >= k_t), n - 1)
    nd = 2 if abs(c[-1]) >= 10 else 4
    S = {"sma20": sma(c, 20), "sma50": sma(c, 50), "sma200": sma(c, 200)}
    sd20 = rolling(c, 20, _pstd)
    S["bb_up"] = _zip(lambda m, s: m + 2 * s, S["sma20"], sd20)
    S["bb_lo"] = _zip(lambda m, s: m - 2 * s, S["sma20"], sd20)
    S["rsi"] = rsi(c)
    S["macd"] = _zip(lambda x, y: x - y, ema(c, 12), ema(c, 26))
    S["macd_sig"] = ema(S["macd"], 9)
    S["macd_hist"] = _zip(lambda x, y: x - y, S["macd"], S["macd_sig"])
    S["stoch_k"], S["stoch_d"] = stochastic(h, l, c)
    S["adx"], S["pdi"], S["mdi"] = adx(h, l, c)
    obv, run = [0.0], 0.0
    for i in range(1, n):
        run += v[i] if c[i] > c[i - 1] else -v[i] if c[i] < c[i - 1] else 0
        obv.append(run)
    if session:
        vw, day, pv, vv = [], None, 0.0, 0.0
        for i in range(n):
            d = session(t[i])
            if d != day:
                day, pv, vv = d, 0.0, 0.0
            pv += (h[i] + l[i] + c[i]) / 3 * v[i]
            vv += v[i]
            vw.append(pv / vv if vv else None)
        S["vwap"] = vw
    col = lambda x, p=2: [_r(y, p) for y in x[k:]]
    out = {"t": t[k:], "o": col(o, nd), "h": col(h, nd), "l": col(l, nd), "c": col(c, nd), "v": [int(x) for x in v[k:]],
           "obv": [int(x) for x in obv[k:]], "base": _r(c[k - 1], nd) if k else None}
    for key, p in (("sma20", nd), ("sma50", nd), ("sma200", nd), ("bb_up", nd), ("bb_lo", nd), ("vwap", nd),
                   ("rsi", 1), ("macd", 4), ("macd_sig", 4), ("macd_hist", 4), ("stoch_k", 1), ("stoch_d", 1),
                   ("adx", 1), ("pdi", 1), ("mdi", 1)):
        if key in S:
            out[key] = col(S[key], p)
    return out


def candles(t, o, h, l, c, v, first, before, session=None):
    """The candles alone, for a chart that works out its own studies: up to `before` of them ahead of the
    range so it can be dragged back and its averages are warm. "from" is where the range starts, "base" the
    close before it. session(t) as in chart_series: with it, the VWAP of each trading day is added."""
    rows = [r for r in zip(t, o, h, l, c, v) if r[4] is not None and r[2] is not None and r[3] is not None]
    if len(rows) < 2:
        return None
    t0 = t[first] if first < len(t) else t[-1]
    start = next((i for i, r in enumerate(rows) if r[0] >= t0), len(rows) - 1)
    k = max(0, start - before)
    base = rows[start - 1][4] if start else None
    nd = 2 if abs(rows[-1][4]) >= 10 else 4
    t, o, h, l, c, v = (list(z) for z in zip(*rows[k:]))
    out = {"t": t, "o": [_r(x if x is not None else c[i], nd) for i, x in enumerate(o)], "h": [_r(x, nd) for x in h], "l": [_r(x, nd) for x in l],
           "c": [_r(x, nd) for x in c], "v": [int(x or 0) for x in v], "from": start - k, "base": _r(base, nd)}
    if session:
        vw, day, pv, vv = [], None, 0.0, 0.0
        for i, x in enumerate(t):
            if session(x) != day:
                day, pv, vv = session(x), 0.0, 0.0
            pv += (h[i] + l[i] + c[i]) / 3 * (v[i] or 0)
            vv += v[i] or 0
            vw.append(_r(pv / vv, nd) if vv else None)
        out["vwap"] = vw
    return out
