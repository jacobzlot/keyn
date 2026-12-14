"""
Portfolio backtest of a monthly rating: each month-end, equal-weight every eligible stock
by its label, hold one month, compare the compounded result with the S&P 500 (SPY, total return).

  from research.score.portfolio import monthly, summary
"""
import numpy as np
import pandas as pd

from research.score.fetch import load, path


def next_month(panel):
    """Panel rows with r1 = the stock's return over the following month (NaN if it stopped trading)."""
    p = panel.sort_values(["ticker", "date"]).copy()
    nxt = p.groupby("ticker")["date"].shift(-1)
    r = p.groupby("ticker")["rev_1m"].shift(-1)
    gap = (nxt - p["date"]).dt.days
    p["r1"] = r.where(gap.between(20, 40))
    return p


def spy_monthly(dates):
    d = load(path("etf", "SPY.json.gz"))
    s = pd.Series(d["a"], index=pd.to_datetime(np.array(d["t"]), unit="s").normalize()).dropna()
    idx = s.index.searchsorted(pd.DatetimeIndex(sorted(set(dates))), side="right") - 1
    m = pd.Series(s.values[idx], index=sorted(set(dates)))
    return (m.shift(-1) / m - 1).rename("spy")


def monthly(df, col, cost=0.0):
    """Monthly equal-weight return per label in `col` (columns) and the SPY return.
    cost: one-way trading cost per unit of turnover (e.g. 0.002 = 0.2%)."""
    d = df.dropna(subset=["r1", col])
    ret = d.groupby(["date", col], observed=True)["r1"].mean().unstack()
    if cost:
        for lab in ret.columns:
            held = d[d[col] == lab].groupby("date")["ticker"].apply(set)
            prev = held.shift(1)
            turn = [1.0 if not isinstance(b, set) else 1 - len(a & b) / max(len(a), 1) for a, b in zip(held, prev)]
            ret[lab] = ret[lab] - cost * 2 * pd.Series(turn, index=held.index).reindex(ret.index).fillna(1)
    ret["S&P 500"] = spy_monthly(d["date"]).reindex(ret.index)
    return ret.dropna(how="all")


def summary(ret):
    """Total return, yearly return, yearly gap vs the S&P 500, worst drop and share of years ahead."""
    out = {}
    yrs = len(ret) / 12
    spy = ret["S&P 500"].fillna(0)
    for c in ret.columns:
        r = ret[c].fillna(0)
        cum = (1 + r).cumprod()
        by_year = (1 + r).groupby(r.index.year).prod() - 1
        spy_y = (1 + spy).groupby(spy.index.year).prod() - 1
        out[c] = {
            "total": round(float(cum.iloc[-1] - 1), 3),
            "cagr": round(float(cum.iloc[-1] ** (1 / yrs) - 1), 4),
            "vs_spy_yr": round(float(cum.iloc[-1] ** (1 / yrs) - (1 + spy).prod() ** (1 / yrs)), 4),
            "max_dd": round(float((cum / cum.cummax() - 1).min()), 3),
            "years_ahead": round(float((by_year > spy_y).mean()), 2),
            "sharpe": round(float(r.mean() / r.std() * np.sqrt(12)), 2) if r.std() else None,
        }
    return pd.DataFrame(out).T
