"""
Research panel for the technical rating: month-end technical signals for every US common stock
since 1999 (Sharadar, delisted stocks included) and the returns that followed.

  SHARADAR_DIR=/var/tmp/sharadar TECH_DATA=/var/tmp/keyn_tech python -m research.score.tech_lab

Writes $TECH_DATA/panel.parquet: one row per stock-month (price >= $3, a year of history), with
  liquidity   dv63 (median daily dollar volume, 3 months), px (unadjusted close), sector
  signals     see FEATURES below, all computed from split-adjusted daily OHLCV as of that day
  outcomes    f1, f3, f6, f12: total return over the next 1/3/6/12 months (21/63/126/252 trading
              days). A stock delisted inside the window keeps its last trade, cut 30% for bankruptcy
              or forced/voluntary delisting (as research/score/sharadar.py), held flat after.
Raw Sharadar tables stay in $SHARADAR_DIR (licensed data: never commit them).
"""
import os
from multiprocessing import Pool

import numpy as np
import pandas as pd
import pyarrow.compute as pcc
import pyarrow.csv as pc

RAW = os.environ.get("SHARADAR_DIR", "/var/tmp/sharadar")
OUT = os.environ.get("TECH_DATA", "/var/tmp/keyn_tech")
START = "1997-06-01"
Y = 252
H = {"f1": 21, "f3": 63, "f6": 126, "f12": 252}
PERF = {"bankruptcyliquidation", "regulatorydelisting", "voluntarydelisting"}

G = {}   # arrays shared with forked workers


def load():
    t = pd.read_csv(os.path.join(RAW, "x", "tickers.csv"), low_memory=False)
    t = t[(t["table"] == "stocks") & t["category"].str.startswith("Domestic Common Stock", na=False)]
    meta = t.drop_duplicates("ticker").set_index("ticker")[["sector", "isdelisted", "lastpricedate"]]
    tab = pc.read_csv(os.path.join(RAW, "x", "stocks.csv"), convert_options=pc.ConvertOptions(
        include_columns=["ticker", "date", "open", "high", "low", "close", "volume", "closeadj", "closeunadj"],
        column_types={"date": "string", "open": "float64", "high": "float64", "low": "float64", "close": "float64",
                      "volume": "float64", "closeadj": "float64", "closeunadj": "float64"}))
    tab = tab.filter(pcc.greater_equal(tab["date"], START))
    tab = tab.filter(pcc.is_in(tab["ticker"], value_set=pa_array(list(meta.index))))
    df = tab.to_pandas()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["ticker", "date"], kind="stable").reset_index(drop=True)
    a = pd.read_csv(os.path.join(RAW, "x", "actions.csv"))
    pen = set(a.loc[a["action"].isin(PERF), "ticker"])
    return df, meta, pen


def pa_array(x):
    import pyarrow as pa
    return pa.array(x)


def wilder(x, n):
    return pd.Series(x).ewm(alpha=1 / n, adjust=False, min_periods=n).mean().values


def ema(x, n):
    return pd.Series(x).ewm(span=n, adjust=False, min_periods=n).mean().values


def sma(x, n):
    return pd.Series(x).rolling(n, min_periods=n).mean().values


def r2_slope(y):
    """R² and annualised slope of a least-squares line through log prices."""
    n = len(y)
    x = np.arange(n, dtype=float)
    xm, ym = x.mean(), y.mean()
    sxx = ((x - xm) ** 2).sum()
    b = ((x - xm) * (y - ym)).sum() / sxx
    res = y - (ym + b * (x - xm))
    sst = ((y - ym) ** 2).sum()
    return (1 - (res ** 2).sum() / sst if sst > 0 else 0.0), b * Y


def one(k):
    s, e = G["bounds"][k]
    tk = G["tickers"][k]
    d = G["date"][s:e]
    o, h, l, c, v, a, u = (G[c][s:e] for c in ("open", "high", "low", "close", "volume", "closeadj", "closeunadj"))
    n = len(c)
    if n < Y + 2:
        return None
    h = np.where(np.isfinite(h) & (h > 0), h, c)
    l = np.where(np.isfinite(l) & (l > 0), l, c)
    v = np.nan_to_num(v)
    # month-end rows: last trading day of each calendar month (and the very last day)
    mo = d.astype("datetime64[M]")
    ends = np.flatnonzero(np.r_[mo[1:] != mo[:-1], True])
    ends = ends[ends >= Y]
    if not len(ends):
        return None

    lr = np.r_[np.nan, np.diff(np.log(a))]
    ret = np.r_[np.nan, np.diff(c) / c[:-1]]
    s20, s50, s200 = sma(c, 20), sma(c, 50), sma(c, 200)
    hi252 = pd.Series(c).rolling(Y, min_periods=Y).max().values
    lo252 = pd.Series(c).rolling(Y, min_periods=Y).min().values
    hi63 = pd.Series(c).rolling(63, min_periods=63).max().values
    dv = pd.Series(c * v).rolling(63, min_periods=40).median().values
    vol1y = pd.Series(lr).rolling(Y, min_periods=200).std(ddof=0).values * np.sqrt(Y)
    vol3m = pd.Series(lr).rolling(63, min_periods=50).std(ddof=0).values * np.sqrt(Y)
    dn = np.where(lr < 0, lr, 0.0)
    dvol = pd.Series(dn ** 2).rolling(Y, min_periods=200).mean().values ** 0.5 * np.sqrt(Y)
    # RSI 14 (Wilder)
    ch = np.r_[0.0, np.diff(c)]
    ag, al = wilder(np.maximum(ch, 0), 14), wilder(np.maximum(-ch, 0), 14)
    rsi = np.where(al > 0, 100 - 100 / (1 + ag / np.where(al > 0, al, 1)), 100.0)
    # MACD 12/26/9
    macd = ema(c, 12) - ema(c, 26)
    hist = macd - ema(np.nan_to_num(macd), 9)
    # ADX 14
    pc_ = np.r_[c[0], c[:-1]]
    tr = np.maximum(h - l, np.maximum(abs(h - pc_), abs(l - pc_)))
    up, dw = np.r_[0, np.diff(h)], np.r_[0, -np.diff(l)]
    pdm = np.where((up > dw) & (up > 0), up, 0.0)
    mdm = np.where((dw > up) & (dw > 0), dw, 0.0)
    atr = wilder(tr, 14)
    pdi = 100 * wilder(pdm, 14) / np.where(atr > 0, atr, np.nan)
    mdi = 100 * wilder(mdm, 14) / np.where(atr > 0, atr, np.nan)
    dx = 100 * abs(pdi - mdi) / np.where(pdi + mdi > 0, pdi + mdi, np.nan)
    adx = wilder(np.nan_to_num(dx), 14)
    # volume: OBV, up/down volume, Chaikin money flow
    sgn = np.sign(np.nan_to_num(ret))
    obv = np.cumsum(sgn * v)
    vs63 = pd.Series(v).rolling(63, min_periods=40).sum().values
    upv = pd.Series(np.where(sgn > 0, v, 0.0)).rolling(50, min_periods=40).sum().values
    dnv = pd.Series(np.where(sgn < 0, v, 0.0)).rolling(50, min_periods=40).sum().values
    rng = h - l
    mfm = np.where(rng > 0, ((c - l) - (h - c)) / np.where(rng > 0, rng, 1), 0.0)
    cmf = pd.Series(mfm * v).rolling(20, min_periods=15).sum().values / np.maximum(
        pd.Series(v).rolling(20, min_periods=15).sum().values, 1)
    v20, v120 = sma(v, 20), sma(v, 120)
    above50 = pd.Series((c > s50).astype(float)).rolling(63, min_periods=63).mean().values
    pos = pd.Series((np.nan_to_num(lr) > 0).astype(float)).rolling(231, min_periods=200).mean().values
    neg = pd.Series((np.nan_to_num(lr) < 0).astype(float)).rolling(231, min_periods=200).mean().values
    cross = np.sign(s50 - s200)

    last = n - 1
    delisted = G["delisted"][k]
    pen = G["penalty"][k]
    rows = []
    for i in ends:
        if not (u[i] and u[i] >= 3) or not a[i] or not np.isfinite(a[i]):
            continue
        r = {"ticker": tk, "date": d[i], "px": u[i], "dv63": dv[i]}
        ai = a[i]
        g = lambda j: a[j] if j >= 0 else np.nan
        r["r1"] = ai / g(i - 21) - 1
        r["r3"] = ai / g(i - 63) - 1
        r["r6"] = ai / g(i - 126) - 1
        r["r12"] = ai / g(i - 252) - 1
        r["r12_1"] = g(i - 21) / g(i - 252) - 1
        r["r6_1"] = g(i - 21) / g(i - 126) - 1
        r["hi52"] = c[i] / hi252[i]
        r["lo52"] = c[i] / lo252[i] - 1
        r["hi63"] = c[i] / hi63[i]
        r["px20"] = c[i] / s20[i] - 1
        r["px50"] = c[i] / s50[i] - 1
        r["px200"] = c[i] / s200[i] - 1
        r["x50_200"] = s50[i] / s200[i] - 1
        r["sl50"] = s50[i] / s50[i - 21] - 1
        r["sl200"] = s200[i] / s200[i - 21] - 1
        r["above50"] = above50[i]
        # days since the last 50/200 cross (signed: + golden, - death), capped at a year
        cs = cross[max(0, i - Y):i + 1]
        flips = np.flatnonzero(np.diff(cs) != 0)
        age = (len(cs) - 1 - flips[-1]) if len(flips) else Y
        r["cross"] = cross[i]
        r["cross_age"] = min(age, Y)
        r["rsi"] = rsi[i]
        r["macd"] = macd[i] / c[i]
        r["macdh"] = hist[i] / c[i]
        r["adx"] = adx[i]
        r["di"] = (pdi[i] - mdi[i]) if np.isfinite(pdi[i]) else np.nan
        r["atr"] = atr[i] / c[i]
        r["vol1y"] = vol1y[i]
        r["vol3m"] = vol3m[i]
        r["dvol"] = dvol[i]
        w = c[i - Y + 1:i + 1]
        r["mdd"] = (w / np.maximum.accumulate(w) - 1).min()
        la = np.log(a[i - Y + 1:i + 1])
        if np.isfinite(la).all():
            r["r2_12"], r["slope12"] = r2_slope(la)
            r["r2_6"], r["slope6"] = r2_slope(la[-126:])
        r["fip"] = np.sign(r["r12_1"]) * (neg[i - 21] - pos[i - 21]) if i >= 21 else np.nan
        r["obv"] = (obv[i] - obv[i - 63]) / vs63[i] if vs63[i] else np.nan
        r["updn"] = np.log(upv[i] / dnv[i]) if upv[i] and dnv[i] else np.nan
        r["cmf"] = cmf[i]
        r["rvol"] = np.log(v20[i] / v120[i]) if v20[i] and v120[i] else np.nan
        for name, hz in H.items():
            j = i + hz
            if j <= last:
                r[name] = a[j] / ai - 1
            elif delisted:
                f = a[last] / ai - 1
                r[name] = (1 + f) * (1 - 0.3) - 1 if pen else f
            else:
                r[name] = np.nan
        rows.append(r)
    return rows


def main():
    os.makedirs(OUT, exist_ok=True)
    df, meta, pen = load()
    print("rows", len(df), "tickers", df["ticker"].nunique(), flush=True)
    tick = df["ticker"].values
    starts = np.flatnonzero(np.r_[True, tick[1:] != tick[:-1]])
    bounds = list(zip(starts, np.r_[starts[1:], len(df)]))
    tickers = tick[starts]
    end = df["date"].max()
    lp = pd.to_datetime(meta["lastpricedate"], errors="coerce")
    G.update(bounds=bounds, tickers=tickers, date=df["date"].values.astype("datetime64[D]"))
    for col in ("open", "high", "low", "close", "volume", "closeadj", "closeunadj"):
        G[col] = df[col].values
    G["delisted"] = [bool(meta["isdelisted"].get(t) == "Y" or (pd.notna(lp.get(t)) and lp.get(t) < end - pd.Timedelta(days=10)))
                     for t in tickers]
    G["penalty"] = [t in pen for t in tickers]
    del df
    out = []
    with Pool(4) as p:
        for k, rows in enumerate(p.imap(one, range(len(tickers)), chunksize=64)):
            if rows:
                out.extend(rows)
            if k % 2000 == 0:
                print(k, len(out), flush=True)
    panel = pd.DataFrame(out)
    panel["sector"] = panel["ticker"].map(meta["sector"])
    panel.to_parquet(os.path.join(OUT, "panel.parquet"))
    print("panel", panel.shape, panel["date"].min(), panel["date"].max())


if __name__ == "__main__":
    main()
