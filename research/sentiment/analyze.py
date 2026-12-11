import sys, pathlib
import numpy as np, pandas as pd
D = pathlib.Path(sys.argv[1])
pd.set_option('display.width', 250); pd.set_option('display.max_columns', 40); pd.set_option('display.precision', 2)
PS, PL = pd.read_pickle(D / 'scores.pkl')
S, L, spx, usrec = pd.read_pickle(D / 'raw.pkl')

def alpha(df):
    df = df.dropna(); k = df.shape[1]
    return k / (k - 1) * (1 - df.var().sum() / df.sum(axis=1).var())

def item_rest(df):
    df = df.dropna()
    return pd.Series({c: df[c].corr(df.drop(columns=c).mean(axis=1)) for c in df})

def auc(score, y):
    m = score.notna() & y.notna(); s, y = score[m], y[m]
    r = s.rank(); n1 = (y == 1).sum(); n0 = (y == 0).sum()
    return (r[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0)

def runs(lbl):
    l = lbl.dropna(); ch = (l != l.shift()).sum()
    return len(l) / max(ch, 1)

def label(x):
    return pd.cut(x, [-1, 20, 40, 60, 80, 101], labels=['StrongBear', 'Bear', 'Neutral', 'Bull', 'StrongBull'])

EP = {'2008-10-10 Lehman panic': '2008-10-10', '2009-03-09 GFC bottom': '2009-03-09', '2010-05-20 flash crash': '2010-05-20',
      '2011-08-08 US downgrade': '2011-08-08', '2013-05-21 calm bull': '2013-05-21', '2015-08-24 China deval': '2015-08-24',
      '2016-02-11 oil bust low': '2016-02-11', '2017-12-29 calm bull': '2017-12-29', '2018-02-08 Volmageddon': '2018-02-08',
      '2018-12-24 Fed selloff low': '2018-12-24', '2019-12-27 bull': '2019-12-27', '2020-02-19 pre-Covid peak': '2020-02-19',
      '2020-03-23 Covid low': '2020-03-23', '2021-01-08 stimulus mania': '2021-01-08', '2021-11-19 peak': '2021-11-19',
      '2022-06-16 bear': '2022-06-16', '2022-10-12 bear low': '2022-10-12', '2023-03-13 SVB': '2023-03-13',
      '2023-10-27 rate scare': '2023-10-27', '2024-03-28 AI rally': '2024-03-28', '2024-08-05 yen carry': '2024-08-05',
      '2025-02-19 peak': '2025-02-19', '2025-04-08 tariff low': '2025-04-08', 'LATEST': None}

def at(df, d):
    if d is None: return df.dropna(how='all').iloc[-1]
    return df.loc[:d].iloc[-1]

if __name__ == '__main__':
    W = '2008-01-01'
    print('=== SHORT: correlations of percentile scores (2008+) ===')
    print(PS[W:].corr().round(2))
    print('item-rest r:\n', item_rest(PS[W:]).round(2).to_string(), '\nalpha', round(alpha(PS[W:]), 2))
    print('\n=== LONG: correlations (2008+) ===')
    print(PL[W:].corr().round(2))
    print('item-rest r:\n', item_rest(PL[W:]).round(2).to_string(), '\nalpha', round(alpha(PL[W:]), 2))
    print('\n=== LONG components: recession AUC (low score in recession → AUC<0.5 means bearish in recessions; report 1-AUC) ===')
    for c in PL: print(f'  {c:16s} {1 - auc(PL[c]["1996":], usrec["1996":]):.2f}')
    print('\n=== Episodes: SHORT component percentiles ===')
    print(pd.DataFrame({k: at(PS, d) for k, d in EP.items()}).T.round(0).astype('Int64').to_string())
    print('\n=== Episodes: LONG component percentiles ===')
    print(pd.DataFrame({k: at(PL, d) for k, d in EP.items()}).T.round(0).astype('Int64').to_string())
