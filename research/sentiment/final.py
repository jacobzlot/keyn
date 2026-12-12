import sys, pathlib
import numpy as np, pandas as pd
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from analyze import auc, runs, EP, at
D = pathlib.Path(sys.argv[1])
pd.set_option('display.width', 250)
PS, PL = pd.read_pickle(D / 'scores.pkl')
S, L, spx, usrec = pd.read_pickle(D / 'raw.pkl')
from research import pct_rank, A, vix
PS['momentum_50d'] = pct_rank(spx / spx.rolling(50).mean() - 1, 252 * 5)

def block_mean(P, blocks):
    return pd.concat([P[b].mean(axis=1) for b in blocks.values()], axis=1).mean(axis=1)

SB = {'price': ['momentum_50d', 'off_52w_high'], 'vol': ['vix_level', 'vix_vs_50d', 'vix_term'],
      'flows': ['stocks_vs_bonds_20d', 'junk_vs_treas_20d'], 'rotation': ['cyc_vs_def_20d']}
LB = {'trend': ['trend_200d', 'mom_12m'], 'financial': ['nfci', 'stlfsi', 'baa_spread'], 'economy': ['claims_yoy', 'sahm']}
short_raw = block_mean(PS, SB)
long_raw = block_mean(PL, LB)
W = '2008-01-01'
for nm, x in {'short raw': short_raw, 'short ema3': short_raw.ewm(span=3).mean(), 'short ema5': short_raw.ewm(span=5).mean(),
              'long raw': long_raw, 'long ema10': long_raw.ewm(span=10).mean()}.items():
    x = x[W:].dropna(); lab = pd.cut(x, [-1, 20, 40, 60, 80, 101], labels=False)
    print(f'{nm:12s} run={runs(lab):5.1f}d  strong={((lab==0)|(lab==4)).mean():.2f}  recAUC={1-auc(x, usrec[W:].reindex(x.index)):.2f}  '
          f'dist={np.bincount(lab.astype(int), minlength=5) / len(lab)}')
short = short_raw.ewm(span=3).mean(); long = long_raw.ewm(span=10).mean()
out = pd.DataFrame({'short': short, 'long': long})
print(pd.DataFrame({k: at(out, d) for k, d in EP.items()}).T.round(0).to_string())
print('\nlatest blocks:')
print({k: round(PS[v].iloc[-1].mean()) for k, v in SB.items()}, {k: round(PL[v].ffill().iloc[-1].mean()) for k, v in LB.items()})
print('\nlast 30 days short/long:'); print(out.iloc[-30::3].round(0).T.to_string())
