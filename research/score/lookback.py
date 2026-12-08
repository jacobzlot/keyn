"""
One-year look-back: score the 100 largest stocks as of a past month-end using
only what was known then (model trained on outcomes already realised), then
compare with what actually happened over the following 12 months.

  python -m research.score.lookback [YYYY-MM-DD]   → DATA/lookback.html + lookback.json
"""
import json
import sys

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from research.score.backtest import FACTORS, GROUPS, NOT_IN_MODEL, SI_WEIGHT, ranks
from research.score.fetch import path

LABEL = {"Momentum & trend": "Momentum", "Risk & liquidity": "Low volatility", "Growth & surprises": "Growth",
         "Quality": "Profitability", "Dilution & investment": "Low dilution", "Valuation": "Valuation",
         "Analysts": "Analysts", "Insiders": "Insiders", "Short interest": "Low short interest",
         "Institutions": "Institutions"}


def run(when=None, n=100):
    df = pd.read_parquet(path("panel.parquet"))
    df["sector"] = df["sector"].fillna("Other")
    if "elig" in df:
        df = df[df["elig"].fillna(True).astype(bool)].reset_index(drop=True)
    live = df["xret"].notna()
    F = pd.Timestamp(when) if when else df.loc[live, "date"].max()
    F = df.loc[df["date"] <= F, "date"].max()
    X = ranks(df)
    feats = [c for c in X.columns if c not in NOT_IN_MODEL]
    df["target"] = df.groupby("date")["xret"].rank(pct=True)
    train = live & (df["date"] <= F - pd.DateOffset(months=12))   # outcome known by F
    g = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.04, max_leaf_nodes=31,
                                      min_samples_leaf=500, l2_regularization=1.0, random_state=0)
    g.fit(X.loc[train, feats], df.loc[train, "target"])

    cur = df["date"] == F
    d = df[cur].copy()
    d["pred"] = g.predict(X.loc[cur, feats])
    d["pred"] = d["pred"].rank(pct=True) - SI_WEIGHT * X.loc[cur, "si_pct"].values   # same short-interest tilt as the live score
    d["score"] = np.ceil(d["pred"].rank(pct=True) * 10).clip(1, 10).astype(int)
    for grp, fs in GROUPS.items():
        if grp == "Institutions":   # not used by the score
            continue
        fs = [f for f in fs if FACTORS.get(f) and f in X]
        d["g_" + grp] = sum((X.loc[cur, f] - 0.5) * 2 * FACTORS[f] for f in fs) / len(fs)

    def bucket(s):
        return "1–3 Underperform" if s <= 3 else "8–10 Outperform" if s >= 8 else "4–7 Neutral"

    def summary(x):
        out = {}
        for b, y in x.groupby(x["score"].map(bucket)):
            out[b] = {"n": int(len(y)), "beat": round(float((y["xret"] > 0).mean()), 3),
                      "avg_excess": round(float(y["xret"].mean()), 4), "median_excess": round(float(y["xret"].median()), 4)}
        return out

    top = d.nlargest(n, "mcap").sort_values("score", ascending=False)
    spy = float(d["spy_fwd"].iloc[0])
    res = {"formed": str(F.date()), "spy_return": round(spy, 4), "trained_rows": int(train.sum()),
           "universe": summary(d), "top100": summary(top),
           "ic_universe": round(float(d["pred"].corr(d["xret"], method="spearman")), 3),
           "ic_top100": round(float(top["pred"].corr(top["xret"], method="spearman")), 3),
           "stocks": []}
    for _, r in top.iterrows():
        gs = {LABEL[k[2:]]: round(float(r[k]), 2) for k in r.index if k.startswith("g_")}
        res["stocks"].append({"ticker": r["ticker"], "sector": r["sector"], "score": int(r["score"]),
                              "ret": round(float(r["fwd"]), 4), "excess": round(float(r["xret"]), 4),
                              "pos": [k for k, v in sorted(gs.items(), key=lambda kv: -kv[1]) if v >= 0.3][:3],
                              "neg": [k for k, v in sorted(gs.items(), key=lambda kv: kv[1]) if v <= -0.3][:3]})
    with open(path("lookback.json"), "w") as f:
        json.dump(res, f)
    return res


def html(res):
    pct = lambda v: f"{v * 100:+.1f}%"
    rows = "".join(
        f"<tr><td><a href='https://keyndash.up.railway.app/stock.html?s={s['ticker']}'>{s['ticker']}</a></td><td>{s['sector']}</td>"
        f"<td class='sc s{('lo' if s['score'] <= 3 else 'hi' if s['score'] >= 8 else 'mid')}'>{s['score']}</td>"
        f"<td class='{'up' if s['ret'] > 0 else 'dn'}'>{pct(s['ret'])}</td><td class='{'up' if s['excess'] > 0 else 'dn'}'>{pct(s['excess'])}</td>"
        f"<td>{'✓' if (s['excess'] > 0) == (s['score'] >= 6) else '✗'}</td>"
        f"<td class='f'>{', '.join(s['pos']) or '–'}</td><td class='f'>{', '.join(s['neg']) or '–'}</td></tr>"
        for s in res["stocks"])

    def summ(title, sm):
        return (f"<h3>{title}</h3><table class='sum'><tr><th>Score</th><th>Stocks</th><th>Beat S&amp;P</th><th>Avg vs S&amp;P</th><th>Median vs S&amp;P</th></tr>"
                + "".join(f"<tr><td>{b}</td><td>{v['n']}</td><td>{v['beat'] * 100:.0f}%</td><td>{pct(v['avg_excess'])}</td><td>{pct(v['median_excess'])}</td></tr>"
                          for b, v in sorted(sm.items())) + "</table>")
    return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KEYN Score look-back</title><style>
body{{background:#0d0d17;color:#fff;font:15px/1.5 system-ui,sans-serif;margin:0;padding:24px 16px}}main{{max-width:1100px;margin:auto}}
h1{{font-size:28px;margin:0 0 4px}}p.s{{color:#86868b;margin:0 0 20px}}h3{{margin:24px 0 8px}}
table{{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}}th,td{{text-align:left;padding:7px 10px;border-bottom:1px solid #2a2a35}}
th{{color:#86868b;font-weight:600;font-size:13px}}a{{color:#98bcff;text-decoration:none}}.up{{color:#2bff00}}.dn{{color:#ff1a1a}}
.sc{{font-weight:800;text-align:center}}.slo{{color:#ff1a1a}}.shi{{color:#2bff00}}.smid{{color:#c9c9cf}}.f{{color:#c9c9cf;font-size:13px}}
.sum{{width:auto}}.wrap{{overflow-x:auto}}</style></head><body><main>
<h1>KEYN Score: one year ago</h1>
<p class="s">Scored on {res['formed']} using only data public then (model trained on {res['trained_rows']:,} stock-months with known outcomes). S&amp;P 500 (SPY) returned {pct(res['spy_return'])} over the next 12 months. Rank correlation: {res['ic_top100']:+.2f} for these 100, {res['ic_universe']:+.2f} for all stocks.</p>
{summ('100 largest stocks', res['top100'])}{summ('All stocks ≥ $300M', res['universe'])}
<h3>The 100 largest stocks</h3><p class="s">✓ = the score called it (6–10 and beat the S&amp;P, or 1–5 and lagged it).</p>
<div class="wrap"><table><tr><th>Stock</th><th>Sector</th><th>Score</th><th>12-mo return</th><th>vs S&amp;P</th><th>Call</th><th>Strengths</th><th>Weaknesses</th></tr>{rows}</table></div>
</main></body></html>"""


if __name__ == "__main__":
    res = run(sys.argv[1] if len(sys.argv) > 1 else None)
    with open(path("lookback.html"), "w") as f:
        f.write(html(res))
    print(json.dumps({k: res[k] for k in ("formed", "spy_return", "ic_top100", "ic_universe", "top100", "universe")}, indent=1))
