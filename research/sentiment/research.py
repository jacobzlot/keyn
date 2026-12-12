"""Sentiment composite research: build candidate indicators, percentile-score them
against their own trailing history, combine, and validate."""
import json, sys, pathlib
import numpy as np, pandas as pd

D = pathlib.Path(sys.argv[1])
pd.set_option('display.width', 220); pd.set_option('display.max_columns', 40)

def yahoo(name, adj=True):
    r = json.load(open(D / f'{name}.json'))['chart']['result'][0]
    ix = pd.to_datetime(r['timestamp'], unit='s').normalize()
    q = r['indicators']
    v = (q.get('adjclose') or [{}])[0].get('adjclose') if adj and q.get('adjclose') else q['quote'][0]['close']
    s = pd.Series(v, index=ix, dtype=float).dropna()
    return s[~s.index.duplicated(keep='last')]

def fred(id_):
    f = pd.read_csv(D / f'{id_}.csv')
    f.columns = ['d', 'v']
    f['v'] = pd.to_numeric(f['v'], errors='coerce')
    return f.dropna().set_index(pd.to_datetime(f.dropna()['d']))['v']

px = {k: yahoo(k) for k in ['GSPC', 'SPY', 'TLT', 'HYG', 'IEF', 'RSP', 'XLY', 'XLP']}
vix, vix3m = yahoo('VIX', False), yahoo('VIX3M', False)
days = px['GSPC'].index
days = days[days >= '1990-01-01']
A = lambda s: s.reindex(days, method='ffill')        # align to trading days (ffill releases)

spx = A(px['GSPC'])
ret = lambda s, n: A(s) / A(s).shift(n) - 1

# ── candidate indicators, all oriented so HIGHER = MORE BULLISH ─────────────
S = pd.DataFrame(index=days)
S['momentum_125d'] = spx / spx.rolling(125).mean() - 1                   # CNN-style momentum
S['vix_vs_50d'] = -(A(vix) / A(vix).rolling(50).mean() - 1)               # volatility vs its norm
S['vix_level'] = -A(vix)
S['vix_term'] = -(A(vix) / A(vix3m))                                      # >1 = backwardation = acute fear
S['stocks_vs_bonds_20d'] = ret(px['SPY'], 20) - ret(px['TLT'], 20)        # safe-haven demand
S['junk_vs_treas_20d'] = ret(px['HYG'], 20) - ret(px['IEF'], 20)          # junk-bond demand
S['cyc_vs_def_20d'] = ret(px['XLY'], 20) - ret(px['XLP'], 20)             # risk appetite in equities
S['eqw_vs_cap_20d'] = ret(px['RSP'], 20) - ret(px['SPY'], 20)             # participation proxy
S['off_52w_high'] = spx / spx.rolling(252).max() - 1

L = pd.DataFrame(index=days)
L['trend_200d'] = spx / spx.rolling(200).mean() - 1
L['mom_12m'] = spx / spx.shift(252) - 1
L['baa_spread'] = -A(fred('BAA10Y'))
L['nfci'] = -A(fred('NFCI'))                       # Chicago Fed financial conditions (weekly)
L['stlfsi'] = -A(fred('STLFSI4'))                  # St Louis Fed financial stress (weekly)
L['curve_10y3m'] = A(fred('T10Y3M'))
claims = fred('ICSA').rolling(4).mean()
L['claims_yoy'] = -A(claims / claims.shift(52) - 1)
L['sahm'] = -A(fred('SAHMREALTIME'))
L['umich'] = A(fred('UMCSENT'))
L['off_52w_high'] = S['off_52w_high']

def pct_rank(s, win):
    """Percentile (0..100) of today's value within the trailing `win` days (no look-ahead)."""
    return s.rolling(win, min_periods=int(win * 0.6)).apply(lambda a: (a[:-1] < a[-1]).mean() * 100 + (a[:-1] == a[-1]).mean() * 50, raw=True)

usrec = A(pd.read_csv(D / 'USREC.csv', index_col=0, parse_dates=True).iloc[:, 0]) if (D / 'USREC.csv').exists() else None

if __name__ == '__main__':
    cache = D / 'scores.pkl'
    if cache.exists():
        PS, PL = pd.read_pickle(cache)
    else:
        PS = S.apply(lambda c: pct_rank(c, 252 * 5))
        PL = L.apply(lambda c: pct_rank(c, 252 * 10))
        pd.to_pickle((PS, PL), cache)
    pd.to_pickle((S, L, spx, usrec), D / 'raw.pkl')
    print('ok', PS.dropna(how='all').index[0], PL.dropna(how='all').index[0])
