"""
Extra candidate factors for the KEYN Score research (industry, location, market/macro).

  SEC_RATE=1.5 python -m research.score.extra fetch   # company locations (SEC), ETF prices (Yahoo), FRED
  python -m research.score.extra build     # → extra_panel.parquet, keyed by (date, ticker) like panel.parquet

Every value uses only data known at the panel date.
"""
import csv
import os
import sys
import threading
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from jobs.common import log, sec_get
from research.score.fetch import START, _pool, _tick, load, path, save, yahoo

# country/region index ETFs (company HQ → its home market) and cross-asset ETFs (macro sensitivities)
COUNTRY_ETF = {"CN": "MCHI", "HK": "EWH", "IL": "EIS", "CA": "EWC", "GB": "EWU", "DE": "EWG", "FR": "EWQ",
               "NL": "EWN", "CH": "EWL", "IE": "EIRL", "JP": "EWJ", "KR": "EWY", "TW": "EWT", "IN": "INDA",
               "BR": "EWZ", "MX": "EWW", "AU": "EWA", "SG": "EWS", "AR": "ARGT", "US": "SPY", "EU": "VGK",
               "LATAM": "ILF", "EM": "EEM", "XX": "ACWX"}
MACRO_ETF = ["TLT", "UUP", "USO", "GLD", "HYG", "IWM", "EEM", "XLE", "XLK", "XLF", "SOXX"]
FRED = ["VIXCLS", "DGS10", "DGS2", "BAA10Y", "DCOILWTICO", "DTWEXBGS", "FEDFUNDS"]

# SEC EDGAR state/country codes → ISO-ish country (US states are 2 letters A–Z handled separately)
EDGAR_COUNTRY = {"F4": "CN", "K3": "HK", "L3": "IL", "A0": "CA", "A1": "CA", "A2": "CA", "A3": "CA", "A4": "CA",
                 "A5": "CA", "A6": "CA", "A7": "CA", "A8": "CA", "A9": "CA", "B0": "CA", "Z4": "CA", "X0": "GB",
                 "2M": "DE", "I0": "FR", "P7": "NL", "V8": "CH", "L2": "IE", "M0": "JP", "M5": "KR", "F5": "TW",
                 "K7": "IN", "D5": "BR", "O5": "MX", "C3": "AU", "U0": "SG", "C1": "AR", "D0": "BM", "E9": "KY",
                 "D8": "VG", "N4": "LU", "G7": "DK", "V7": "SE", "Q8": "NO", "H9": "FI", "C4": "AT", "C9": "BE",
                 "S3": "ES", "L6": "IT", "R1": "PT", "L0": "IS", "1E": "GR", "Q2": "NZ", "H1": "CL", "F8": "CO",
                 "R5": "PE", "W8": "TR", "1M": "ZA", "Y9": "CY", "K8": "ID", "N8": "MY", "R6": "PH", "W1": "TH",
                 "Q0": "VN", "T3": "RU", "1F": "PL", "2C": "HU", "2N": "CZ", "1A": "UA", "C5": "BS", "N2": "MH",
                 "N5": "MC", "Y3": "JE", "Y7": "GG", "Y8": "IM", "X1": "GB", "G4": "EG", "M2": "JO", "L9": "IL"}
EUROPE = {"GB", "DE", "FR", "NL", "CH", "IE", "LU", "DK", "SE", "NO", "FI", "AT", "BE", "ES", "IT", "PT", "IS", "GR",
          "CY", "PL", "HU", "CZ", "JE", "GG", "IM", "MC"}
LATAM = {"BR", "MX", "AR", "CL", "CO", "PE"}


def country(code):
    if not code:
        return None
    if len(code) == 2 and code.isalpha() and code.isupper() and code not in EDGAR_COUNTRY:
        return "US"  # EDGAR uses 2-letter US state codes
    return EDGAR_COUNTRY.get(code, "XX")


def fetch_locations():
    p = path("locations.json.gz")
    have = load(p) if os.path.exists(p) else {}
    lock = threading.Lock()

    def one(cik):
        if str(cik) in have:
            return
        d = sec_get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json").json()
        b = (d.get("addresses") or {}).get("business") or {}
        with lock:
            have[str(cik)] = [b.get("stateOrCountry"), d.get("stateOfIncorporation"), d.get("category")]
    _pool(one, sorted({t["cik"] for t in _tick()}), 4, "locations")
    save(p, have)


def fetch_etfs():
    def one(sym):
        p = path("etf", sym + ".json.gz")
        d = yahoo(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                  {"period1": START, "period2": int(datetime.now().timestamp()), "interval": "1d"})
        res = (((d or {}).get("chart") or {}).get("result") or [None])[0]
        if res and res.get("timestamp"):
            adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose") or res["indicators"]["quote"][0]["close"]
            save(p, {"t": res["timestamp"], "a": adj})
    _pool(one, sorted(set(COUNTRY_ETF.values()) | set(MACRO_ETF)), 4, "etfs")


def fetch_fred():
    import requests
    for sid in FRED:
        r = requests.get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd=2005-01-01", timeout=60)
        r.raise_for_status()
        with open(path("macro", sid + ".csv"), "w") as f:
            f.write(r.text)


def _series(p):
    P = load(p)
    s = pd.Series(P["a"], index=pd.to_datetime([datetime.fromtimestamp(x, timezone.utc).date() for x in P["t"]]), dtype=float)
    return s[~s.index.duplicated(keep="last")].dropna()


def macro_daily():
    """Daily macro levels from FRED (forward-filled, lagged a day: FRED posts after the close)."""
    cols = {}
    for sid in FRED:
        df = pd.read_csv(path("macro", sid + ".csv"))
        df.columns = ["d", "v"]
        cols[sid] = pd.Series(pd.to_numeric(df["v"], errors="coerce").values, index=pd.to_datetime(df["d"]))
    m = pd.DataFrame(cols).sort_index().ffill().shift(1)
    return m


# ── per-stock price features ────────────────────────────────────────────────────────────────
def _stock(args):
    tick, dates, etf = args
    p = path("prices", tick + ".json.gz")
    if not os.path.exists(p):
        return []
    P = load(p)
    if not P.get("t") or len(P["t"]) < 60:
        return []
    idx = pd.to_datetime([datetime.fromtimestamp(x, timezone.utc).date() for x in P["t"]])
    df = pd.DataFrame({"c": P["c"], "a": P["a"], "v": P["v"]}, index=idx, dtype=float)
    df = df[~df.index.duplicated(keep="last")].dropna(subset=["a"])
    r = df["a"].pct_change()
    X = etf.reindex(df.index).ffill().pct_change()   # daily ETF returns aligned to this stock's days
    wk = pd.concat([df["a"], etf.reindex(df.index).ffill()], axis=1).resample("W-FRI").last().pct_change()
    out = []
    for t in dates:
        i = df.index.searchsorted(t, side="right")
        if i < 60:
            continue
        rr = r.iloc[max(1, i - 252):i]
        sp = X["SPY"].iloc[max(1, i - 252):i]
        ok = rr.notna() & sp.notna()
        rr, sp = rr[ok], sp[ok]
        if len(rr) < 60:
            continue
        var = sp.var()
        beta = rr.cov(sp) / var if var > 0 else np.nan
        resid = rr - beta * sp
        last21 = r.iloc[max(1, i - 21):i]
        dv = (df["c"] * df["v"]).iloc[max(0, i - 63):i]
        amihud = (r.iloc[max(1, i - 63):i].abs() / dv.reindex(r.iloc[max(1, i - 63):i].index).replace(0, np.nan)).mean()
        v21, v252 = df["v"].iloc[max(0, i - 21):i].mean(), df["v"].iloc[max(0, i - 252):i].mean()
        row = {"date": t, "ticker": tick, "beta": beta, "idio_vol": resid.std() * np.sqrt(252),
               "max_ret": last21.max(), "skew": rr.skew(), "corr_spy": rr.corr(sp),
               "amihud": np.log(amihud * 1e6) if amihud and amihud > 0 else np.nan,
               "vol_chg": np.log(v21 / v252) if v21 and v252 else np.nan,
               "log_price": np.log(df["c"].iloc[i - 1]) if df["c"].iloc[i - 1] > 0 else np.nan,
               "dd_52w": df["a"].iloc[i - 1] / df["a"].iloc[max(0, i - 252):i].max() - 1}
        # weekly sensitivities over 2 years: stock vs market plus one macro asset at a time
        w = wk.loc[:t].iloc[-105:]
        if len(w) >= 52 and w["a"].notna().sum() >= 52:
            for m in ("TLT", "UUP", "USO", "GLD", "HYG", "IWM"):
                z = w[["a", "SPY", m]].dropna()
                if len(z) >= 52 and z[m].std() > 0:
                    A = np.column_stack([np.ones(len(z)), z["SPY"].values, z[m].values])
                    coef = np.linalg.lstsq(A, z["a"].values, rcond=None)[0]
                    row["b_" + m.lower()] = coef[2]
        out.append(row)
    return out


def build():
    pn = pd.read_parquet(path("panel.parquet"), columns=["date", "ticker", "cik", "sector", "mcap", "mom_12_1",
                                                         "mom_6_1", "rev_1m", "sales_g", "ey", "si_pct", "roe"])
    etf = pd.DataFrame({s: _series(path("etf", s + ".json.gz")) for s in MACRO_ETF if os.path.exists(path("etf", s + ".json.gz"))})
    etf["SPY"] = _series(path("prices", "SPY.json.gz"))
    etf = etf.sort_index()
    cache = path("extra_stock.parquet")   # slow part (daily prices); delete it after a panel rebuild
    if os.path.exists(cache) and os.path.getmtime(cache) > os.path.getmtime(path("panel.parquet")):
        X = pd.read_parquet(cache)
    else:
        jobs = [(t, sorted(g["date"].unique()), etf) for t, g in pn.groupby("ticker")]
        rows = []
        with ProcessPoolExecutor(max(1, os.cpu_count() - 1)) as ex:
            for i, r in enumerate(ex.map(_stock, jobs, chunksize=20)):
                rows.extend(r)
                if i % 1000 == 0:
                    log(f"extra: {i}/{len(jobs)} stocks")
        X = pd.DataFrame(rows)
        X.to_parquet(cache)
    df = pn.merge(X, on=["date", "ticker"], how="left")

    # industry (SIC) features: peers' momentum, growth and short interest, and the stock vs its peers
    sic = load(path("sic.json.gz"))
    df["sic"] = df["cik"].map(lambda c: (sic.get(str(c)) or [None])[0])
    df["sic"] = pd.to_numeric(df["sic"], errors="coerce")
    df["sic3"] = (df["sic"] // 10).where(df["sic"].notna())
    df["sic2"] = (df["sic"] // 100).where(df["sic"].notna())
    for lvl in ("sic3", "sic2"):
        g = df.groupby(["date", lvl])
        n = g["ticker"].transform("count")
        for f in ("mom_12_1", "mom_6_1", "rev_1m", "sales_g", "si_pct"):
            s, c = g[f].transform("sum"), g[f].transform("count")
            peer = (s - df[f].fillna(0)) / (c - df[f].notna()).replace(0, np.nan)   # excluding the stock itself
            df[f"{lvl}_{f}"] = peer.where(n >= 5)
    for f in ("mom_12_1", "mom_6_1", "rev_1m", "sales_g", "si_pct"):
        df["ind_" + f] = df["sic3_" + f].fillna(df["sic2_" + f])
    df["mom_vs_ind"] = df["mom_12_1"] - df["ind_mom_12_1"]
    df["ey_vs_ind"] = df["ey"] - df.groupby(["date", "sic2"])["ey"].transform("median")
    df["roe_vs_ind"] = df["roe"] - df.groupby(["date", "sic2"])["roe"].transform("median")

    # location: HQ country, its home market's momentum
    loc = load(path("locations.json.gz")) if os.path.exists(path("locations.json.gz")) else {}
    df["country"] = df["cik"].map(lambda c: country((loc.get(str(c)) or [None])[0]))
    df["foreign"] = (df["country"].notna() & (df["country"] != "US")).astype(float).where(df["country"].notna())
    reg = lambda c: c if c in COUNTRY_ETF else ("EU" if c in EUROPE else "LATAM" if c in LATAM else "XX" if c else None)
    df["mkt_etf"] = df["country"].map(lambda c: COUNTRY_ETF.get(reg(c)) if c else None)
    cty = {s: _series(path("etf", s + ".json.gz")) for s in set(COUNTRY_ETF.values()) if os.path.exists(path("etf", s + ".json.gz"))}
    cty["SPY"] = etf["SPY"]
    for k, (a, b) in {"cty_mom_12": (252, 21), "cty_mom_1": (21, 0)}.items():
        vals = {}
        for s, ser in cty.items():
            ser = ser.sort_index()
            for d in df["date"].unique():
                j = ser.index.searchsorted(d, side="right")
                if j > a:
                    vals[(d, s)] = ser.iloc[j - 1 - b] / ser.iloc[j - 1 - a] - 1
        df[k] = [vals.get((d, s)) for d, s in zip(df["date"], df["mkt_etf"])]

    # market regime (same for every stock on a date): the model can learn which stocks do well when
    m = macro_daily()
    def at(d, col, lag=0):
        s = m[col].loc[:d].dropna()
        if len(s) <= lag:
            return np.nan
        return s.iloc[-1 - lag]
    reg_rows = {}
    for d in df["date"].unique():
        reg_rows[d] = {"vix": at(d, "VIXCLS"), "vix_chg": at(d, "VIXCLS") - at(d, "VIXCLS", 63),
                       "term": at(d, "DGS10") - at(d, "DGS2"), "y10_chg": at(d, "DGS10") - at(d, "DGS10", 126),
                       "credit": at(d, "BAA10Y"), "credit_chg": at(d, "BAA10Y") - at(d, "BAA10Y", 126),
                       "oil_chg": np.log(at(d, "DCOILWTICO") / at(d, "DCOILWTICO", 126)) if at(d, "DCOILWTICO", 126) and at(d, "DCOILWTICO", 126) > 0 and at(d, "DCOILWTICO") > 0 else np.nan,
                       "usd_chg": np.log(at(d, "DTWEXBGS") / at(d, "DTWEXBGS", 126)) if at(d, "DTWEXBGS", 126) else np.nan,
                       "ffr": at(d, "FEDFUNDS")}
        spy = etf["SPY"].loc[:d]
        reg_rows[d]["spy_12"] = spy.iloc[-1] / spy.iloc[-253] - 1 if len(spy) > 253 else np.nan
        reg_rows[d]["spy_dd"] = spy.iloc[-1] / spy.iloc[-253:].max() - 1 if len(spy) > 253 else np.nan
    R = pd.DataFrame.from_dict(reg_rows, orient="index")
    R.index.name = "date"
    df = df.merge(R.reset_index(), on="date", how="left")
    # sensitivity × recent move: the stock's expected push from what rates, oil and the dollar just did
    df["rate_push"] = -df.get("b_tlt") * df["y10_chg"]
    df["oil_push"] = df.get("b_uso") * df["oil_chg"]
    df["usd_push"] = df.get("b_uup") * df["usd_chg"]
    keep = [c for c in df.columns if c not in ("cik", "sector", "mcap", "mom_12_1", "mom_6_1", "rev_1m", "sales_g", "ey",
                                                 "si_pct", "roe", "mkt_etf")]
    df[keep].to_parquet(path("extra_panel.parquet"))
    log(f"extra panel: {len(df):,} rows, {len(keep) - 2} columns")


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "fetch":
        fetch_fred()
        fetch_etfs()
        fetch_locations()
    else:
        build()
