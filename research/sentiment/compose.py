import sys, pathlib
import numpy as np, pandas as pd
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from analyze import auc, runs, EP, at, item_rest, alpha
D = pathlib.Path(sys.argv[1])
pd.set_option('display.width', 250); pd.set_option('display.max_columns', 40)
PS, PL = pd.read_pickle(D / 'scores.pkl')
S, L, spx, usrec = pd.read_pickle(D / 'raw.pkl')
from research import pct_rank, A, vix

# extra short-horizon momentum
s50 = spx / spx.rolling(50).mean() - 1
PS['momentum_50d'] = pct_rank(s50, 252 * 5)

def block_mean(P, blocks):
    return pd.concat([P[b].mean(axis=1, skipna=True) for b in blocks.values()], axis=1).mean(axis=1, skipna=True)

SHORT = {
  'A_flat7': {c: [c] for c in ['momentum_50d', 'vix_vs_50d', 'vix_term', 'stocks_vs_bonds_20d', 'junk_vs_treas_20d', 'cyc_vs_def_20d', 'off_52w_high']},
  'B_blocks': {'price': ['momentum_50d', 'off_52w_high'], 'options': ['vix_vs_50d', 'vix_term'],
               'flows': ['stocks_vs_bonds_20d', 'junk_vs_treas_20d'], 'rotation': ['cyc_vs_def_20d']},
  'C_cnnlike': {c: [c] for c in ['momentum_125d', 'off_52w_high', 'vix_vs_50d', 'stocks_vs_bonds_20d', 'junk_vs_treas_20d']},
}
LONG = {
  'A_flat': {c: [c] for c in ['trend_200d', 'mom_12m', 'baa_spread', 'nfci', 'stlfsi', 'claims_yoy', 'sahm']},
  'B_blocks': {'trend': ['trend_200d', 'mom_12m'], 'financial': ['nfci', 'stlfsi', 'baa_spread'], 'economy': ['claims_yoy', 'sahm']},
  'C_mkt_fin': {'trend': ['trend_200d', 'mom_12m'], 'financial': ['nfci', 'stlfsi', 'baa_spread']},
}
fwd = lambda n: spx.shift(-n) / spx - 1
W = '2008-01-01'
res = {}
for nm, b in SHORT.items():
    c = block_mean(PS, b); res['S_' + nm] = c
for nm, b in LONG.items():
    c = block_mean(PL, b); res['L_' + nm] = c
R = pd.DataFrame(res)
R.to_pickle(D / 'composites.pkl')

print('=== composite summary (2008+) ===')
rows = []
for c in R:
    x = R[c][W:].dropna()
    lab = pd.cut(x, [-1, 20, 40, 60, 80, 101], labels=False)
    rows.append({'name': c, 'mean': x.mean(), 'sd': x.std(), 'p5': x.quantile(.05), 'p95': x.quantile(.95),
                 'share_strong': ((lab == 0) | (lab == 4)).mean(), 'avg_run_days': runs(lab),
                 'rec_auc': 1 - auc(R[c]['1996':], usrec['1996':]),
                 'corr_vix': x.corr(-A(vix)[W:].reindex(x.index)),
                 'fwd21_corr': x.corr(fwd(21)[W:].reindex(x.index)), 'fwd126_corr': x.corr(fwd(126)[W:].reindex(x.index))})
print(pd.DataFrame(rows).set_index('name').round(2).to_string())
print('\ncorr short vs long composites (2008+):')
print(R[W:].corr().round(2).loc[[c for c in R if c.startswith('S_')], [c for c in R if c.startswith('L_')]])
print('\n=== Episodes ===')
print(pd.DataFrame({k: at(R, d) for k, d in EP.items()}).T.round(0).to_string())
