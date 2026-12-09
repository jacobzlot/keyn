"""
Historical news sentiment from GDELT (free, open global news database, daily files back to 2015).

  python -m research.score.news fetch      # daily GKG v1 files → gdelt/<YYYY-MM>.json.gz (~30 min)
  python -m research.score.news panel      # monthly features → news_panel.parquet

GDELT tags organizations in each article and scores its tone (−100 … +100, usually −10 … +10).
We keep, per stock per day: number of articles naming the company and their average tone.
Companies are matched by exact organization name (e.g. "nvidia", "apple inc"), so coverage is
mostly mid and large caps; small caps rarely appear.
"""
import collections
import gzip
import io
import json
import os
import re
import sys
import time
import zipfile
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta

import requests

from research.score.fetch import load, log, path

START = date(2016, 1, 1)
URL = "https://data.gdeltproject.org/gkg/{}.gkg.csv.zip"
SUFFIX = {"inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "llc",
          "lp", "l p", "holdings", "holding", "group", "the", "sa", "s a", "nv", "n v", "ag", "se", "spa",
          "class a", "class b", "new", "de", "trust", "reit"}
# brand names the press uses instead of the company name
ALIAS = {"google": "GOOGL", "amazon": "AMZN", "amazon com": "AMZN", "tesla motors": "TSLA", "walmart": "WMT", "exxon": "XOM", "exxonmobil": "XOM",
         "berkshire hathaway": "BRK-B", "jpmorgan": "JPM", "jp morgan": "JPM", "coca cola": "KO",
         "pepsico": "PEP", "mcdonald": "MCD", "goldman sachs": "GS", "morgan stanley": "MS",
         "bank of america": "BAC", "wells fargo": "WFC", "citigroup": "C", "boeing": "BA", "disney": "DIS",
         "walt disney": "DIS", "netflix": "NFLX", "salesforce": "CRM", "paypal": "PYPL", "uber": "UBER"}
# bases that are ordinary words or places: too ambiguous to match on their own
STOP = {"target", "visa", "block", "ball", "fox", "news", "global", "american", "national", "first",
        "united", "general", "international", "southern", "western", "eastern", "pacific", "atlantic",
        "energy", "capital", "financial", "bank", "health", "life", "one", "gap", "apple", "amazon",
        "meta", "oracle", "intel", "shell", "delta", "alphabet", "square", "snap", "match", "zoom",
        "unity", "nike", "ford", "tesla", "chase", "progressive", "carrier", "corning", "eagle"}


# names that appear as sources or venues in unrelated stories (the exchange, newspapers)
NOT_ABOUT = {"nasdaq", "nasdaq inc", "new york times", "news corp", "associated press", "reuters",
             "bloomberg", "cnn", "fox news", "wall street journal", "dow jones", "nyse",
             "new york stock exchange", "intercontinental exchange"}


def norm(s):
    s = re.sub(r"[^a-z0-9 ]", " ", s.lower().replace("&", " and "))
    return re.sub(r"\s+", " ", s).strip()


def base(s):
    w = norm(s).split()
    while w and (w[-1] in SUFFIX or " ".join(w[-2:]) in SUFFIX):
        w = w[:-2] if " ".join(w[-2:]) in SUFFIX else w[:-1]
    while w and w[0] == "the":
        w = w[1:]
    return " ".join(w)


def name_map():
    """GDELT organization string → ticker (exact matches only; ambiguous names dropped)."""
    cands = collections.defaultdict(set)
    for t in load(path("tickers.json.gz")):
        b = base(t["name"])
        if len(b) < 3:
            continue
        keys = {norm(t["name"]), b + " inc", b + " corp", b + " corporation", b + " ltd", b + " plc",
                b + " co", b + " holdings", b + " group"}
        if b not in STOP and len(b) >= 4:
            keys.add(b)
        for k in keys:
            cands[k].add((t["cik"], t["ticker"]))
    m = {}
    for k, v in cands.items():
        ciks = {c for c, _ in v}
        if len(ciks) == 1:      # one company (several share classes → the first listed)
            m[k] = sorted(v, key=lambda x: len(x[1]))[0][1]
    m.update(ALIAS)
    return {k: v for k, v in m.items() if k not in NOT_ABOUT}


def one_day(args):
    d, names = args
    for i in range(4):
        try:
            r = requests.get(URL.format(d.strftime("%Y%m%d")), timeout=120)
            if r.status_code == 404:
                return d, None
            r.raise_for_status()
            break
        except Exception:
            if i == 3:
                return d, "error"
            time.sleep(5 * (i + 1))
    out = {}
    z = zipfile.ZipFile(io.BytesIO(r.content))
    with z.open(z.namelist()[0]) as f:
        f.readline()
        for line in io.TextIOWrapper(f, encoding="utf-8", errors="replace"):
            p = line.split("\t")
            if len(p) < 8 or not p[6]:
                continue
            hit = {names[o] for o in p[6].split(";") if o in names}
            if not hit:
                continue
            n = int(p[1] or 1)
            tone = float(p[7].split(",")[0] or 0)
            for t in hit:
                a = out.setdefault(t, [0, 0.0])
                a[0] += n
                a[1] += n * tone
    return d, {t: [a, round(s / a, 3)] for t, (a, s) in out.items()}


def fetch():
    names = name_map()
    log(f"news: {len(names)} organization names → tickers")
    os.makedirs(path("gdelt"), exist_ok=True)
    end = date.today() - timedelta(days=1)
    months = collections.defaultdict(list)
    d = START
    while d <= end:
        months[d.strftime("%Y-%m")].append(d)
        d += timedelta(days=1)
    todo = [(m, ds) for m, ds in sorted(months.items())
            # the last ~5 weeks are always re-read: a month file written mid-month is incomplete
            if not os.path.exists(path("gdelt", m + ".json.gz")) or m >= (end - timedelta(days=35)).strftime("%Y-%m")]
    with ProcessPoolExecutor(6) as ex:
        for m, ds in todo:
            res, bad = {}, 0
            for d, v in ex.map(one_day, [(d, names) for d in ds]):
                if v == "error":
                    bad += 1
                elif v:
                    res[str(d)] = v
            if bad == len(ds):
                log(f"news: {m} all days failed; stopping")
                break
            p = path("gdelt", m + ".json.gz")
            with gzip.open(p + ".tmp", "wt") as f:
                json.dump(res, f)
            os.replace(p + ".tmp", p)
            log(f"news: {m} {len(res)} days, {sum(len(v) for v in res.values())} stock-days, {bad} failed")


def panel():
    """Month-end features per stock, using only news published up to that month end:
    news_tone   article-weighted tone, last 30 days
    news_tone_chg  30-day tone minus the stock's own tone over the prior 6 months (abnormal tone)
    news_attn   log(articles last 30 days / average 30-day count over the prior 6 months)"""
    import numpy as np
    import pandas as pd
    rows = []
    for f in sorted(os.listdir(path("gdelt"))):
        if f.endswith(".json.gz"):
            for d, v in load(path("gdelt", f)).items():
                for t, (a, tone) in v.items():
                    rows.append((d, t, a, tone))
    df = pd.DataFrame(rows, columns=["day", "ticker", "arts", "tone"])
    df["day"] = pd.to_datetime(df["day"])
    df["ts"] = df["arts"] * df["tone"]
    daily = df.pivot_table(index="day", columns="ticker", values=["arts", "ts"], aggfunc="sum").fillna(0)
    daily = daily.asfreq("D", fill_value=0)
    a30, s30 = daily["arts"].rolling(30).sum(), daily["ts"].rolling(30).sum()
    a180, s180 = daily["arts"].shift(30).rolling(180).sum(), daily["ts"].shift(30).rolling(180).sum()
    me = daily.index[daily.index.is_month_end]
    tone = (s30 / a30.where(a30 >= 3)).loc[me]
    prior = (s180 / a180.where(a180 >= 10)).loc[me]
    attn = np.log((a30.loc[me] + 1) / (a180.loc[me] / 6 + 1))
    out = pd.concat({"news_tone": tone.stack(), "news_tone_chg": (tone - prior).stack(),
                     "news_attn": attn.where(a180.loc[me] + a30.loc[me] > 0).stack()}, axis=1).reset_index()
    out.columns = ["date", "ticker", "news_tone", "news_tone_chg", "news_attn"]
    out.to_parquet(path("news_panel.parquet"))
    log(f"news panel: {len(out):,} stock-months, {out['ticker'].nunique()} stocks")


def latest(days=30, prior=180):
    """Per ticker: articles and article-weighted tone in the last `days` days, and that tone minus
    the stock's own tone over the `prior` days before (so famous, often-criticised companies
    are judged against their usual coverage, not against other stocks)."""
    import pandas as pd
    fs = sorted(f for f in os.listdir(path("gdelt")) if f.endswith(".json.gz"))[-8:]
    rows = [(d, t, a, tone) for f in fs for d, v in load(path("gdelt", f)).items() for t, (a, tone) in v.items()]
    df = pd.DataFrame(rows, columns=["day", "ticker", "arts", "tone"])
    df["day"] = pd.to_datetime(df["day"])
    df["ts"] = df["arts"] * df["tone"]
    end = df["day"].max()
    now = df[df["day"] > end - pd.Timedelta(days=days)].groupby("ticker")[["arts", "ts"]].sum()
    old = df[(df["day"] <= end - pd.Timedelta(days=days))
             & (df["day"] > end - pd.Timedelta(days=days + prior))].groupby("ticker")[["arts", "ts"]].sum()
    out = now.join(old, rsuffix="_old", how="inner")
    out = out[out["arts_old"] >= 10]
    out["tone"] = out["ts"] / out["arts"]
    out["chg"] = out["tone"] - out["ts_old"] / out["arts_old"]
    return out[["arts", "tone", "chg"]]


if __name__ == "__main__":
    {"fetch": fetch, "panel": panel}[sys.argv[1]]()
