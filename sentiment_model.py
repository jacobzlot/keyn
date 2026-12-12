"""Short- and long-term market sentiment composites (pure Python, no I/O).

Method
------
Each indicator is oriented so that higher = more bullish, then ranked against
its own trailing history (percentile 0–100, today vs the prior window; no
look-ahead). Indicators are averaged inside their group, groups are averaged
with equal weight, and the result is lightly smoothed (EMA). Bands:
0–20 strong bearish, 20–40 bearish, 40–60 neutral, 60–80 bullish, 80–100 strong bullish.

Short term (weeks, ranked vs 5 years): price action, volatility, safe-haven
flows, sector rotation. Long term (months, ranked vs 10 years): market trend,
financial conditions (Chicago Fed NFCI, St. Louis Fed stress index, Baa credit
spread), real economy (jobless claims, Sahm rule).

Validated 2008–2026 (research in the PR): both read strong bearish at the 2008,
2020 and 2025 lows; long term separates NBER recessions almost perfectly
(AUC 0.99); short term changes label about weekly, long term about every six weeks.
Dropped after testing: equal-weight vs cap-weight (no agreement with anything),
yield curve (reads bullish inside recessions), UMich consumer sentiment (weak
agreement, distorted by inflation), SKEW and the Buffett indicator (not mood gauges).
"""
from bisect import bisect_left, bisect_right, insort

SHORT_WIN, LONG_WIN = 252 * 5, 252 * 10
HISTORY_DAYS = 260
BANDS = [(20, 'Strong bearish'), (40, 'Bearish'), (60, 'Neutral'), (80, 'Bullish'), (101, 'Strong bullish')]


def band(score):
    for cut, name in BANDS:
        if score < cut:
            return name
    return BANDS[-1][1]


def align(days, pts):
    """Forward-fill [[t, v], ...] (sorted) onto the trading-day timestamps `days`."""
    out, j, last = [], 0, None
    for t in days:
        while j < len(pts) and pts[j][0] <= t:
            last = pts[j][1]; j += 1
        out.append(last)
    return out


def _sma(v, n):
    out, run, cnt = [None] * len(v), 0.0, 0
    for i, x in enumerate(v):
        run += x
        if i >= n:
            run -= v[i - n]
        if i >= n - 1:
            out[i] = run / n
    return out


def _ratio(a, b, sub=1.0):
    return [None if x is None or y in (None, 0) else x / y - sub for x, y in zip(a, b)]


def _ret(v, n):
    return [None if i < n or v[i] is None or not v[i - n] else v[i] / v[i - n] - 1 for i in range(len(v))]


def _diff(a, b):
    return [None if x is None or y is None else x - y for x, y in zip(a, b)]


def _neg(v):
    return [None if x is None else -x for x in v]


def _rollmax(v, n):
    out = [None] * len(v)
    for i in range(len(v)):
        w = [x for x in v[max(0, i - n + 1):i + 1] if x is not None]
        out[i] = max(w) if w else None
    return out


def pct_ranks(v, win, last_n):
    """Percentile of v[i] within the prior win-1 values, for the last `last_n` days."""
    n = len(v)
    start = max(0, n - last_n)
    lo = max(0, start - win + 1)
    window = sorted(x for x in v[lo:start] if x is not None)
    out = [None] * n
    for i in range(start, n):
        x = v[i]
        if x is not None and len(window) >= int(win * 0.6) - 1:
            out[i] = (bisect_left(window, x) + (bisect_right(window, x) - bisect_left(window, x)) / 2) / len(window) * 100
        if x is not None:
            insort(window, x)
        old = i - win + 1
        if old >= 0 and v[old] is not None:
            del window[bisect_left(window, v[old])]
    return out


def _ema(v, span):
    a, out, s = 2 / (span + 1), [], None
    for x in v:
        if x is not None:
            s = x if s is None else a * x + (1 - a) * s
        out.append(s)
    return out


# key, name, group, how to show the raw value
SHORT_SPEC = [
    ('momentum_50d', 'S&P 500 vs 50-day average', 'price', 'pct'),
    ('off_52w_high', 'S&P 500 from 52-week high', 'price', 'pct'),
    ('vix_level', 'VIX', 'vol', 'vix'),
    ('vix_vs_50d', 'VIX vs its 50-day average', 'vol', 'pct_inv'),
    ('vix_term', 'VIX ÷ 3-month VIX', 'vol', 'ratio_inv'),
    ('stocks_vs_bonds', 'Stocks vs Treasuries, 20 days', 'flows', 'pts'),
    ('junk_vs_treas', 'Junk bonds vs Treasuries, 20 days', 'flows', 'pts'),
    ('cyc_vs_def', 'Cyclicals vs defensives, 20 days', 'rotation', 'pts'),
]
LONG_SPEC = [
    ('trend_200d', 'S&P 500 vs 200-day average', 'trend', 'pct'),
    ('mom_12m', 'S&P 500, 12-month return', 'trend', 'pct'),
    ('nfci', 'Chicago Fed financial conditions', 'financial', 'nfci'),
    ('stlfsi', 'St. Louis Fed financial stress', 'financial', 'nfci'),
    ('baa_spread', 'Corporate credit spread (Baa)', 'financial', 'spread'),
    ('claims_yoy', 'Jobless claims vs a year ago', 'economy', 'pct_inv'),
    ('sahm', 'Sahm recession indicator', 'economy', 'sahm'),
]
GROUPS = {
    'price': 'Price action', 'vol': 'Volatility', 'flows': 'Safe-haven flows', 'rotation': 'Sector rotation',
    'trend': 'Market trend', 'financial': 'Financial conditions', 'economy': 'Economy',
}
INFO = {
    'momentum_50d': 'How far the S&P 500 is above or below its 50-day moving average.',
    'off_52w_high': 'How far the S&P 500 sits below its highest close of the past year.',
    'vix_level': "The market's expected 30-day volatility, priced from S&P 500 options. Higher means more fear.",
    'vix_vs_50d': 'Whether fear is rising or fading relative to its recent norm.',
    'vix_term': 'Near-term vs 3-month expected volatility. Above 1 means traders fear the next few weeks most, a classic panic signal.',
    'stocks_vs_bonds': 'S&P 500 return minus long-term Treasury return over 20 trading days. Investors buy Treasuries when scared.',
    'junk_vs_treas': 'High-yield bond return minus Treasury return over 20 trading days. Demand for junk bonds signals risk appetite.',
    'cyc_vs_def': 'Consumer discretionary vs consumer staples stocks over 20 trading days. Investors rotate to staples when worried.',
    'trend_200d': 'How far the S&P 500 is above or below its 200-day moving average, the standard bull/bear trend line.',
    'mom_12m': "The S&P 500's price change over the past year.",
    'nfci': "Chicago Fed index of 105 measures of US money, debt and equity markets. Below 0 means looser-than-average conditions.",
    'stlfsi': 'St. Louis Fed index of 18 rates, spreads and volatility measures. Below 0 means below-average stress.',
    'baa_spread': 'Extra yield on Baa-rated corporate bonds over 10-year Treasuries. Widens when lenders get nervous.',
    'claims_yoy': 'Four-week average of new unemployment claims vs a year earlier. Rising claims are an early sign of layoffs.',
    'sahm': "Rise in the 3-month unemployment rate above its 12-month low. 0.5 or more has marked every US recession since 1970.",
}


def components(days, s):
    """s: dict of aligned daily lists. Returns (short, long) dicts of oriented series (higher = bullish)."""
    spx = s['spx']
    short = {
        'momentum_50d': _ratio(spx, _sma(spx, 50)),
        'off_52w_high': _ratio(spx, _rollmax(spx, 252)),
        'vix_level': _neg(s['vix']),
        'vix_vs_50d': _neg(_ratio(s['vix'], _sma_safe(s['vix'], 50))),
        'vix_term': _neg(_ratio(s['vix'], s['vix3m'], 0.0)),
        'stocks_vs_bonds': _diff(_ret(s['spy'], 20), _ret(s['tlt'], 20)),
        'junk_vs_treas': _diff(_ret(s['hyg'], 20), _ret(s['ief'], 20)),
        'cyc_vs_def': _diff(_ret(s['xly'], 20), _ret(s['xlp'], 20)),
    }
    long = {
        'trend_200d': _ratio(spx, _sma(spx, 200)),
        'mom_12m': _ret(spx, 252),
        'nfci': _neg(s['nfci']),
        'stlfsi': _neg(s['stlfsi']),
        'baa_spread': _neg(s['baa']),
        'claims_yoy': _neg(s['claims_yoy']),
        'sahm': _neg(s['sahm']),
    }
    return short, long


def _sma_safe(v, n):
    if any(x is None for x in v):
        out = [None] * len(v)
        for i in range(n - 1, len(v)):
            w = v[i - n + 1:i + 1]
            if all(x is not None for x in w):
                out[i] = sum(w) / n
        return out
    return _sma(v, n)


def composite(comps, spec, win, span):
    pct = {k: pct_ranks(comps[k], win, HISTORY_DAYS + span * 4) for k, *_ in spec}
    groups = []
    for k, *_ in spec:
        g = next(x[2] for x in spec if x[0] == k)
        if g not in groups:
            groups.append(g)
    n = len(next(iter(comps.values())))
    raw, gscores = [None] * n, {g: [None] * n for g in groups}
    for i in range(n):
        gs = []
        for g in groups:
            vals = [pct[k][i] for k, _, gg, _ in spec if gg == g and pct[k][i] is not None]
            if vals:
                gscores[g][i] = sum(vals) / len(vals)
                gs.append(gscores[g][i])
        if gs:
            raw[i] = sum(gs) / len(gs)
    return _ema(raw, span), pct, gscores


def _fmt(kind, x):
    if x is None:
        return None
    if kind in ('pct', 'pct_inv', 'pts'):
        x = -x if kind == 'pct_inv' else x
        v = x * 100
        return ('+' if v > 0 else '') + f'{v:.1f}' + ('%' if kind != 'pts' else ' pts')
    if kind == 'vix':
        return f'{-x:.1f}'
    if kind == 'ratio_inv':
        return f'{-x:.2f}'
    if kind == 'nfci':
        return f'{-x:.2f}'
    if kind == 'spread':
        return f'{-x:.2f}%'
    if kind == 'sahm':
        return f'{-x:.2f}'
    return str(x)


def build(days, series):
    """days: trading-day unix timestamps. series: aligned lists (see components)."""
    short_c, long_c = components(days, series)
    out = {}
    for key, comps, spec, win, span, years in (('short', short_c, SHORT_SPEC, SHORT_WIN, 3, 5),
                                               ('long', long_c, LONG_SPEC, LONG_WIN, 10, 10)):
        score, pct, gscores = composite(comps, spec, win, span)
        last = max(i for i, x in enumerate(score) if x is not None)
        hist = [[days[i], round(score[i], 1)] for i in range(max(0, last - HISTORY_DAYS + 1), last + 1) if score[i] is not None]
        groups = []
        for g, gs in gscores.items():
            items = []
            for k, name, gg, kind in spec:
                if gg != g:
                    continue
                p = pct[k][last]
                items.append({'key': k, 'name': name, 'value': _fmt(kind, comps[k][last]),
                              'pct': None if p is None else round(p), 'info': INFO[k]})
            gv = gs[last]
            groups.append({'key': g, 'name': GROUPS[g], 'score': None if gv is None else round(gv), 'items': items})
        s = round(score[last], 1)
        out[key] = {'score': s, 'label': band(s), 'years': years, 'asof': days[last],
                    'week': _back(hist, 5), 'month': _back(hist, 21), 'history': hist, 'groups': groups}
    return out


def _back(hist, n):
    return hist[-1 - n][1] if len(hist) > n else None
