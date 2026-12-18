"""
Survivorship-free research data from Sharadar (Prices plan): every US common stock since 2010,
delisted ones included, in the same per-ticker format as fetch.py, so build.py runs on it unchanged.

  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.sharadar   (key: SHARADAR_API_KEY or a network secret)
  SCORE_DATA=/var/tmp/keyn_sf KEEP_SMALL=1 FIRST=2012-12-31 python -m research.score.build
  SCORE_DATA=/var/tmp/keyn_sf python -m research.score.sf_lab

Raw tables stay in $SHARADAR_DIR (licensed data: never commit them). SEC facts come from the bulk
companyfacts.zip, which keeps dead filers; insiders are refetched for every CIK (fetch.insiders).
Delisted stocks carry a penalty on their last trade: −30% for bankruptcy, forced or voluntary
delisting (Shumway 1997), none for takeovers; build.py then holds the proceeds in SPY.
"""
import gzip
import json
import os
import shutil
import zipfile

import pandas as pd
import pyarrow.compute as pcc
import pyarrow.csv as pc
import requests

from research.score.fetch import extract_facts

RAW = os.environ.get("SHARADAR_DIR", "/var/tmp/sharadar")
OUT = os.environ.get("SCORE_DATA", "/var/tmp/keyn_sf")
OLD = os.environ.get("RESEARCH_DATA", "/var/tmp/keyn_research")
BT = os.environ.get("BT_DATA", "/var/tmp/keyn_bt")
API = "https://api.sharadar.com/v1.0/data/{}"
TABLES = ["tickers", "actions", "stocks"]
PERF = {"bankruptcyliquidation": "bankrupt", "regulatorydelisting": "forced", "voluntarydelisting": "voluntary"}
DEAL = {"acquisitionby", "mergerto", "spacmerger", "acquisitioncash", "acquisitionstock",
        "acquisitionelectcash", "acquisitionelectstock"}
PENALTY = {"bankrupt": -0.3, "forced": -0.3, "voluntary": -0.3, "deal": 0.0, "other": 0.0}


def _dump(p, obj):
    with gzip.open(p, "wt") as f:
        json.dump(obj, f)


def download():
    os.makedirs(RAW, exist_ok=True)
    key = os.environ.get("SHARADAR_API_KEY")
    for t in TABLES:
        z = os.path.join(RAW, f"{t}.zip")
        if not os.path.exists(z):
            with requests.get(API.format(t), params={"years": "full", **({"api_key": key} if key else {})},
                              stream=True, timeout=600) as r:
                r.raise_for_status()
                with open(z + ".tmp", "wb") as f:
                    shutil.copyfileobj(r.raw, f, 1 << 20)
            os.replace(z + ".tmp", z)
        with zipfile.ZipFile(z) as zf:
            zf.extractall(os.path.join(RAW, "x"))


def universe():
    t = pd.read_csv(os.path.join(RAW, "x", "tickers.csv"), low_memory=False)
    t = t[(t["table"] == "stocks") & t["category"].str.startswith("Domestic Common Stock", na=False)].copy()
    t["cik"] = pd.to_numeric(t["secfilings"].str.extract(r"CIK=(\d+)")[0], errors="coerce")
    return t[t["cik"].notna()]


def prices(t):
    os.makedirs(os.path.join(OUT, "prices"), exist_ok=True)
    keep = set(t["ticker"])
    tab = pc.read_csv(os.path.join(RAW, "x", "stocks.csv"), convert_options=pc.ConvertOptions(
        include_columns=["ticker", "date", "close", "volume", "closeadj"], column_types={"date": "string"}))
    df = tab.filter(pcc.greater_equal(tab["date"], "2009-01-01")).to_pandas()
    df = df[df["ticker"].isin(keep)].sort_values(["ticker", "date"])
    a = pd.read_csv(os.path.join(RAW, "x", "actions.csv"))
    sp = a[(a["action"] == "split") & (a["value"] > 0)]
    splits = {k: [[int(pd.Timestamp(d).timestamp()), float(v)] for d, v in zip(g["date"], g["value"])]
              for k, g in sp.groupby("ticker")}
    for tk, g in df.groupby("ticker", sort=False):
        ts = pd.to_datetime(g["date"]).values.astype("datetime64[s]").astype("int64").tolist()
        _dump(os.path.join(OUT, "prices", f"{tk}.json.gz"),
              {"t": ts, "c": g["close"].round(6).tolist(), "a": g["closeadj"].round(6).tolist(),
               "v": g["volume"].fillna(0).tolist(), "splits": sorted(splits.get(tk, [])), "type": "EQUITY"})
    for sub in ("prices", "etf"):   # benchmark from the research copy
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)
        shutil.copy(os.path.join(OLD, sub, "SPY.json.gz"), os.path.join(OUT, sub, "SPY.json.gz"))


def delistings(t):
    """Why each delisted ticker left: a takeover, bankruptcy, forced or voluntary delisting."""
    a = pd.read_csv(os.path.join(RAW, "x", "actions.csv"))
    a = a[a["ticker"].isin(set(t["ticker"]))]
    a["date"] = pd.to_datetime(a["date"])
    last = pd.to_datetime(t.set_index("ticker")["lastpricedate"])
    lo = a["ticker"].map(last) - pd.Timedelta(days=45)
    a = a[(a["date"] >= lo) & (a["date"] <= lo + pd.Timedelta(days=135))]
    why = {}
    for tk, g in a.groupby("ticker"):
        acts = set(g["action"])
        why[tk] = "deal" if acts & DEAL else next((PERF[x] for x in PERF if x in acts), "other")
    return why


def meta(t):
    t = t[t["lastpricedate"] >= "2010-01-01"].drop_duplicates("ticker")
    why = delistings(t)
    rows = []
    for r in t.itertuples():
        w = why.get(r.ticker, "other") if r.isdelisted == "Y" else None
        rows.append({"cik": int(r.cik), "ticker": r.ticker, "name": r.name, "exchange": r.exchange,
                     "delisted": r.isdelisted == "Y", "last": r.lastpricedate, "why": w,
                     # a SPAC that winds down hands back its trust cash: no loss
                     "delist_pen": (0.0 if r.siccode == 6770 else PENALTY[w]) if w else None})
    _dump(os.path.join(OUT, "tickers.json.gz"), rows)
    sic = {str(int(c)): [str(int(s)), n] for c, s, n in zip(t["cik"], t["siccode"], t["sicindustry"]) if pd.notna(s)}
    _dump(os.path.join(OUT, "sic.json.gz"), sic)
    for sub in ("insiders_daily", "macro"):
        if not os.path.exists(os.path.join(OUT, sub)):
            shutil.copytree(os.path.join(OLD, sub), os.path.join(OUT, sub))
    return t


def facts(t):
    """SEC facts per CIK: the research copy where there is one, else the bulk file (keeps dead filers)."""
    os.makedirs(os.path.join(OUT, "facts"), exist_ok=True)
    z = zipfile.ZipFile(os.path.join(BT, "companyfacts.zip"))
    names = set(z.namelist())
    for cik in sorted(set(t["cik"].astype(int))):
        dst = os.path.join(OUT, "facts", f"{cik}.json.gz")
        src = os.path.join(OLD, "facts", f"{cik}.json.gz")
        if os.path.exists(dst):
            continue
        if os.path.exists(src):
            shutil.copy(src, dst)
            continue
        nm = f"CIK{cik:010d}.json"
        _dump(dst, extract_facts(json.loads(z.read(nm))) if nm in names else {})


def main():
    from research.score import fetch
    if fetch.DATA != OUT:
        raise SystemExit("set SCORE_DATA to the survivorship-free data dir (e.g. /var/tmp/keyn_sf)")
    download()
    t = meta(universe())
    prices(t)
    facts(t)
    fetch.insiders()   # every CIK in the new universe


if __name__ == "__main__":
    main()
