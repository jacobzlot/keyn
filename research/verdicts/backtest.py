"""
Do the screener's verdicts hold up? Each one is scored the way the site scores it
(screener_data.py, business_score.py, moat_score.py), on every company-year back to 2009
using only what was public at the time, then checked against what happened next.

Outcomes come from later filings, which cover companies that later died (SVB, Bed Bath &
Beyond), and from prices, which cover only stocks still listed today (so price outcomes flatter
the weakest buckets). Each measure is also compared with its single strongest input: a
composite that can't beat its best part isn't earning its complexity.

  python -m research.verdicts.extract       # SEC bulk XBRL -> annual.parquet
  python -m research.verdicts.backtest      # -> data/verdicts_backtest.json + printout
"""
import gzip
import json
import math
import os
from datetime import datetime, timedelta

import numpy as np
import pandas as pd

import business_score
import moat_score
import screener_data as sd
from jobs.sic import sector_for
from phase_score import FINANCIAL_RE, PHASES, classify, metrics

BT = os.environ.get("BT_DATA", "/var/tmp/keyn_bt")
RS = os.environ.get("SCORE_DATA", "/var/tmp/keyn_research")
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "verdicts_backtest.json")
FIRST_FY, LAST_FY = 2009, 2023        # last year with 2+ years of outcomes
MIN_REV = 25e6                        # below this, mostly shells and startups


# ── Prices and monthly panel (stocks listed today) ───────────────────────────
def load_prices(tickers):
    out = {}
    for t in tickers:
        fp = os.path.join(RS, "prices", f"{t}.json.gz")
        if not os.path.exists(fp):
            continue
        p = json.load(gzip.open(fp))
        d = pd.to_datetime(np.array(p["t"]), unit="s").normalize()
        a = np.array([x if x else np.nan for x in p["a"]], dtype=float)
        ok = ~np.isnan(a)
        if ok.sum() > 300:
            out[t] = (d[ok].values, a[ok])
    return out


def price_stats(px, spy, when):
    """Trailing 1-year volatility at `when`, and the next 12 months: return vs SPY, volatility,
    worst drop from a high; plus 36-month return vs SPY."""
    d, a = px
    i = np.searchsorted(d, np.datetime64(when), side="right") - 1
    if i < 252 or i + 1 >= len(a):
        return {}
    lr = np.diff(np.log(a[i - 252:i + 1]))
    out = {"vol_1y": float(lr.std() * math.sqrt(252)), "perf_1y": float(a[i] / a[i - 252] - 1)}
    sd_, sa = spy
    j = np.searchsorted(sd_, d[i], side="right") - 1

    def xr(n):
        if i + n >= len(a) or j + n >= len(sa):
            return None
        return float((a[i + n] / a[i]) - (sa[j + n] / sa[j]))
    if i + 252 < len(a):
        w = a[i:i + 253]
        out["xret12"] = xr(252)
        out["vol_f"] = float(np.diff(np.log(w)).std() * math.sqrt(252))
        out["mdd_f"] = float((w / np.maximum.accumulate(w) - 1).min())
    out["xret36"] = xr(756)
    return out


# ── Per company-year inputs, as the site computes them ───────────────────────
def gap_row(rows, i, lo, hi):
    pe = rows[i]["period_end"]
    for j in range(i + 1, min(i + 6, len(rows))):
        g = (rows[j]["period_end"] - pe).days
        if lo <= g <= hi:
            return rows[j]
    return None


def back_row(rows, i, years):
    pe = rows[i]["period_end"]
    for j in range(i - 1, max(-1, i - years - 3), -1):
        g = (pe - rows[j]["period_end"]).days
        if 365 * years - 40 <= g <= 365 * years + 40:
            return rows[j]
    return None


def cagr(a, b, n):
    return (b / a) ** (1 / n) - 1 if a and b and a > 0 and b > 0 else None


def company(rows, fin, ctx):
    """One output row per fiscal year with inputs, verdicts and outcomes."""
    out = []
    hist = [{**r, "fiscal_year": r["fy"]} for r in rows]
    ser = moat_score.series(hist, fin)
    ret_by_end = {r["period_end"]: s["ret"] for r, s in zip(hist, ser)}
    for i, r in enumerate(rows):
        if not FIRST_FY <= r["fy"] <= LAST_FY or (r.get("revenue") or 0) < MIN_REV:
            continue
        pe = r["period_end"]
        avail = r["filed"] if r["filed"] is not None and r["filed"] <= pe + timedelta(400) else pe + timedelta(90)
        x = {"cik": r["cik"], "fy": r["fy"], "avail": avail, "fin": fin, "revenue": r["revenue"], "fx": r.get("fx", 1)}
        debt, cash = r.get("total_debt"), r.get("cash")
        ni, eb, fcf = r.get("net_income"), r.get("ebitda"), r.get("free_cash_flow")
        ie, oi = r.get("interest_expense"), r.get("operating_income")
        x.update(debt=debt, cash=cash, net_income=ni, ebitda=eb, fcf=fcf,
                 net_debt=debt - cash if None not in (debt, cash) else None,
                 current_ratio=r["current_assets"] / r["current_liabilities"]
                 if r.get("current_assets") is not None and (r.get("current_liabilities") or 0) > 0 else None,
                 int_cover=oi / ie if ie and ie > 0 and oi is not None else None,
                 cash_runway=cash / -fcf if fcf is not None and fcf < 0 and cash is not None else None,
                 debt_ebitda=debt / eb if debt is not None and eb and eb > 0 else None)
        last5 = [q for q in rows[max(0, i - 4):i + 1] if (pe - q["period_end"]).days < 5 * 365 - 30]
        x["profit_years"] = (sum(q["net_income"] > 0 for q in last5)
                             if len(last5) == 5 and all(q.get("net_income") is not None for q in last5) else None)
        b1, b3 = back_row(rows, i, 1), back_row(rows, i, 3)
        x["rev_growth"] = cagr(b1 and b1.get("revenue"), r.get("revenue"), 1)
        x["rev_3y"] = cagr(b3 and b3.get("revenue"), r.get("revenue"), 3)
        sh0, sh1 = b3 and b3.get("shares_diluted"), r.get("shares_diluted")
        x["shares_3y"] = (sh1 / sh0) ** (1 / 3) - 1 if sh0 and sh1 and 0.4 < sh1 / sh0 < 2.5 else None
        x["fcf_conv"] = fcf / ni if fcf is not None and ni and ni > 0 and -5 <= fcf / ni <= 5 else None
        x["roic"] = None if fin else ret_by_end.get(pe)
        x["roe"] = ni / r["equity"] if ni is not None and (r.get("equity") or 0) > 0 else None
        x["roic_3y_ago"] = ret_by_end.get(b3["period_end"]) if b3 else None
        h = hist[:i + 1]
        x["predictability"] = sd.PREDICT.get(business_score.predictability(h)["grade"])
        x["recession"] = business_score.worst_recession_growth(h)
        pm = [q for q in h if q.get("revenue") is not None or q.get("net_income") is not None]
        p = classify(metrics(pm, len(pm) - 1, fin)) if pm else None
        x["phase"] = PHASES[p][0] if p else None
        dv = r.get("dividends_paid") or 0
        x["pays"] = dv > 0
        streak = 0
        for k in range(i, -1, -1):
            if (rows[k].get("dividends_paid") or 0) <= 0 or (k < i and (rows[k + 1]["period_end"] - rows[k]["period_end"]).days > 430):
                break
            streak += 1
        b5 = back_row(rows, i, 5)
        dps = lambda q: q and (q.get("dividends_per_share") or None)
        d3, d5 = cagr(dps(b3), dps(r), 3), cagr(dps(b5), dps(r), 5)
        if dv <= 0:
            x["div_status"] = "None"
        elif d3 is not None and d3 < -0.02:
            x["div_status"] = "Cut"
        elif streak >= 10 and (d5 or 0) > 0:
            x["div_status"] = "Grower"
        elif streak >= 5:
            x["div_status"] = "Established"
        else:
            x["div_status"] = "Starter"
        s1 = b1 and b1.get("shares_diluted")
        x["shares_1y"] = sh1 / s1 - 1 if s1 and sh1 and 0.5 < sh1 / s1 < 2 else None
        x["ebit"] = oi
        # outcomes from later filings
        n1, n2, n3 = gap_row(rows, i, 300, 430), gap_row(rows, i, 665, 800), gap_row(rows, i, 1030, 1170)
        x["stopped"] = n1 is None and n2 is None
        if n2:
            s2 = n2.get("shares_diluted")
            x["dilute25"] = s2 / sh1 - 1 >= 0.25 if s2 and sh1 else None
            if dv > 0:
                fut = [q.get("dividends_paid") or 0 for q in (n1, n2) if q]
                x["div_cut"] = min(fut) < 0.75 * dv
            eq = [q.get("equity") for q in (n1, n2) if q and q.get("equity") is not None]
            if (r.get("equity") or 0) > 0 and eq:
                x["eq_neg"] = min(eq) < 0
        if n1 and ni is not None and ni > 0 and n1.get("net_income") is not None:
            x["to_loss"] = n1["net_income"] < 0
        x["distress"] = (bool(x.get("dilute25") or x.get("div_cut") or x.get("eq_neg"))
                         if any(k in x for k in ("dilute25", "div_cut", "eq_neg")) else None)
        fr = [ret_by_end.get(q["period_end"]) for q in (n1, n2, n3) if q]
        fr = [v for v in fr if v is not None]
        x["roic_f"] = float(np.mean(fr)) if len(fr) >= 2 else None
        x["rev_f3"] = cagr(r.get("revenue"), n3 and n3.get("revenue"), 3)
        fut = [q for q in rows[i:i + 7] if q["period_end"] <= pe + timedelta(5 * 365 + 60)]
        g = [v for _, v in business_score._yoy(fut)]
        x["gsd_f"] = float(np.std(g)) if len(g) >= 4 else None
        out.append(x)
    return out


def ic(df, a, b):
    """Mean yearly Spearman correlation between a and b, and its t-stat over years."""
    v = []
    for _, g in df[[a, b, "fy"]].dropna().groupby("fy"):
        if len(g) >= 30:
            v.append(g[a].rank().corr(g[b].rank()))
    if len(v) < 3:
        return None
    v = np.array(v)
    return {"ic": round(float(v.mean()), 3), "t": round(float(v.mean() / (v.std(ddof=1) / math.sqrt(len(v)))), 1),
            "years": len(v)}


def table(df, label, order, outs):
    rows = []
    for lv in order:
        g = df[df[label] == lv]
        row = {"label": lv, "n": int(len(g))}
        for o in outs:
            s = g[o].dropna()
            if o.startswith("xret"):   # a few 10-baggers would swamp the average
                s = s.astype(float).clip(-1, 2)
            row[o] = round(float(s.astype(float).mean()), 4) if len(s) >= 20 else None
            row[o + "_n"] = int(len(s))
        rows.append(row)
    return rows


def main():
    an = pd.read_parquet(os.path.join(BT, "annual.parquet"))
    an = an.sort_values(["cik", "period_end", "filed"]).drop_duplicates(["cik", "period_end"], keep="last")
    an["period_end"] = an["period_end"].dt.date
    an["filed"] = an["filed"].dt.date
    an = an.astype(object).where(an.notna(), None)
    sic = json.load(gzip.open(os.path.join(RS, "sic.json.gz")))
    recs = []
    for cik, g in an.groupby("cik"):
        rows = g.to_dict("records")
        code, ind = (sic.get(str(cik)) or ["", ""])
        fin = bool(rows[-1].get("bank")) or (sector_for(int(code)) == "Financial" if code else False) and bool(FINANCIAL_RE.search(ind or ""))
        recs += company(rows, fin, None)
    df = pd.DataFrame(recs)
    print("company-years", len(df), "companies", df.cik.nunique(), flush=True)

    # prices and panel for stocks listed today
    panel = pd.read_parquet(os.path.join(RS, "panel.parquet"), columns=["date", "ticker", "cik", "mcap", "si_pct", "ins_net_90", "xret"])
    tick = panel.sort_values("date").groupby("cik")["ticker"].last()
    px = load_prices(list(tick.unique()) + ["SPY"])
    spy = px["SPY"]
    pstat = []
    for i, r in df.iterrows():
        t = tick.get(r["cik"])
        pstat.append(price_stats(px[t], spy, r["avail"]) if t in px else {})
    df = pd.concat([df, pd.DataFrame(pstat, index=df.index)], axis=1)
    pn = panel.dropna(subset=["cik"]).sort_values("date")
    df["avail_dt"] = pd.to_datetime(df["avail"]).astype("datetime64[ns]")
    pn["date"] = pn["date"].astype("datetime64[ns]")
    m = pd.merge_asof(df.sort_values("avail_dt"), pn.rename(columns={"date": "avail_dt"})[["avail_dt", "cik", "mcap", "si_pct", "ins_net_90"]]
                      .astype({"cik": "int64"}), on="avail_dt", by="cik", direction="backward", tolerance=pd.Timedelta(days=45))
    df = m
    df["market_cap"] = df["mcap"]
    df["short_pct"] = df["si_pct"]
    df["ins_net"] = df["ins_net_90"] * df["mcap"]
    df["top_customer"] = None

    # the verdicts, exactly as the screener scores them
    H, R, M = [], [], []
    for r in df.to_dict("records"):
        r = {k: (None if isinstance(v, float) and math.isnan(v) else v) for k, v in r.items()}
        h = sd.health_score({**r, "market_cap": 1}, r["fin"])
        r["health_score"] = h
        H.append(h)
        R.append(sd.risk_score(r) if r.get("vol_1y") is not None else None)
        M.append(sd.mgmt_score(r, {"roic": r["roic"] if r["roic"] is not None else r["roe"], "roic_3y_ago": r["roic_3y_ago"]}) if r.get("roic") is not None or r.get("roe") is not None else None)
    df["health_score"], df["risk_score"], df["mgmt_score"] = H, R, M
    lab = lambda s, cuts: s.map(lambda v: None if v is None or (isinstance(v, float) and math.isnan(v)) else next(l for t, l in cuts if v >= t))
    df["health"] = lab(df.health_score, [(80, "Strong"), (60, "Solid"), (40, "Fair"), (20, "Weak"), (0, "Distressed")])
    df["risk"] = lab(df.risk_score, [(60, "Very high"), (40, "High"), (20, "Moderate"), (0, "Low")])
    df["mgmt"] = lab(df.mgmt_score, [(75, "Excellent"), (55, "Good"), (35, "Mixed"), (0, "Poor")])
    g = df[["rev_growth", "rev_3y"]].mean(axis=1, skipna=True)
    df["growth_view"] = lab(g, [(0.4, "Hypergrowth"), (0.15, "Fast"), (0.05, "Steady"), (0, "Slow"), (-9, "Shrinking")])
    df.to_parquet(os.path.join(BT, "verdicts.parquet"))
    report(df)


def report(df):
    res = {"meta": {"company_years": int(len(df)), "companies": int(df.cik.nunique()),
                    "first_fy": int(df.fy.min()), "last_fy": int(df.fy.max()),
                    "priced": int(df.xret12.notna().sum())}}
    D = ["distress", "dilute25", "div_cut", "eq_neg", "to_loss", "stopped", "xret12", "mdd_f", "vol_f"]
    nf = df[~df.fin]
    res["health"] = {"table": table(nf, "health", ["Strong", "Solid", "Fair", "Weak", "Distressed"], D),
                     "ic": {o: ic(nf, "health_score", o) for o in ["distress", "to_loss", "xret12", "mdd_f"]},
                     "vs": {"net debt / EBITDA": ic(nf.assign(x=-nf.debt_ebitda), "x", "distress"),
                            "interest cover": ic(nf, "int_cover", "distress")}}
    R = ["vol_f", "mdd_f", "xret12", "distress", "stopped"]
    res["risk"] = {"table": table(df, "risk", ["Low", "Moderate", "High", "Very high"], R),
                   "ic": {o: ic(df, "risk_score", o) for o in ["vol_f", "mdd_f", "xret12"]},
                   "vs": {"volatility alone (vol_f)": ic(df, "vol_1y", "vol_f"), "volatility alone (mdd_f)": ic(df, "vol_1y", "mdd_f")}}
    Mo = ["roic_f", "xret12", "xret36", "distress"]
    res["mgmt"] = {"table": table(df, "mgmt", ["Excellent", "Good", "Mixed", "Poor"], Mo),
                   "ic": {o: ic(df, "mgmt_score", o) for o in ["roic_f", "xret12", "xret36"]},
                   "vs": {"ROIC alone (roic_f)": ic(df, "roic", "roic_f"), "ROIC alone (xret12)": ic(df, "roic", "xret12")}}
    res["growth_view"] = {"table": table(df, "growth_view", ["Hypergrowth", "Fast", "Steady", "Slow", "Shrinking"], ["rev_f3", "xret12", "distress"])}
    res["predictability"] = {"table": table(df, "predictability", ["Steady", "Mixed", "Volatile"], ["gsd_f", "mdd_f", "xret12"])}
    res["phase"] = {"table": table(df, "phase", [v[0] for v in PHASES.values()], ["rev_f3", "roic_f", "distress", "xret12"])}
    # resilience: the 2008-09 verdict against sales in the 2020 recession (out of sample)
    a = df[(df.fy >= 2010) & (df.fy <= 2012)].groupby("cik")["recession"].last()
    b = df[(df.fy >= 2021) & (df.fy <= 2023)].groupby("cik")["recession"].last()
    j = pd.concat([a.rename("r08"), b.rename("r20")], axis=1).dropna()
    j = j[j.r20 != j.r08]
    j["label"] = j.r08.map(lambda v: "Resilient" if v >= -0.02 else "Cyclical" if v >= -0.12 else "Highly cyclical")
    res["resilience"] = {"n": int(len(j)), "spearman": round(float(j.r08.rank().corr(j.r20.rank())), 3),
                         "table": [{"label": l, "n": int((j.label == l).sum()), "sales_2020": round(float(j[j.label == l].r20.median()), 3)}
                                   for l in ["Resilient", "Cyclical", "Highly cyclical"]]}
    res["div_status"] = {"table": table(df, "div_status", ["Grower", "Established", "Starter", "Cut", "None"], ["div_cut", "xret12", "distress"])}
    # KEYN Formulas: rank correlation with the next 12 months' return vs SPY, and top-minus-bottom fifth
    mc = df.market_cap
    ev = mc + df.debt - df.cash.fillna(0)
    f = pd.DataFrame({"fy": df.fy, "xret12": df.xret12,
                      "net_cash_pct": ((df.cash - df.debt) / mc).clip(lower=-5),
                      "adj_fcf_yield": df.fcf / mc - df.shares_1y.clip(lower=0),
                      "rps_3y": (1 + df.rev_3y) / (1 + df.shares_3y) - 1,
                      "ret_risk": df.perf_1y / df.vol_1y,
                      "gevs": -((ev / df.revenue) / (df.rev_growth * 100)).where(df.rev_growth > 0.01),
                      "ins_cap": df.ins_net_90,
                      "ey": (df.ebit / ev).where((df.ebit > 0) & (ev > 0))})
    f["quality_value"] = (f.groupby("fy").ey.rank(pct=True) + df.roic.where(f.ey.notna()).groupby(df.fy).rank(pct=True)) / 2
    res["formulas"] = {}
    for k in ["quality_value", "adj_fcf_yield", "net_cash_pct", "rps_3y", "ret_risk", "gevs", "ins_cap"]:
        g = f[[k, "xret12", "fy"]].dropna()
        g = g[g.groupby("fy")[k].transform("size") >= 50]
        g = g.assign(q=(g.groupby("fy")[k].rank(pct=True) * 5).clip(upper=4.999).astype(int))
        qm = g.groupby("q").xret12.apply(lambda v: v.clip(-1, 2).mean())
        res["formulas"][k] = {"ic": ic(g, k, "xret12"), "fifths": [round(float(v), 4) for v in qm],
                              "spread": round(float(qm.iloc[-1] - qm.iloc[0]), 4), "n": int(len(g))}
    res["moat_direction"] = moat_direction()
    res["grades"] = grades()
    with open(OUT, "w") as f:
        json.dump(res, f, indent=1, default=str)
    print(json.dumps(res, indent=1, default=str))


def moat_direction():
    """Moat Direction from the moat research set (research/moat): does a Widening edge keep
    widening, or slip back toward the industry?"""
    T = pd.read_parquet(os.path.join(RS, "moat", "scored.parquet"))
    def lab(r):
        moves = []
        if pd.notna(r.d_ret_gap):
            moves.append(1 if r.d_ret_gap >= 0.03 else -1 if r.d_ret_gap <= -0.03 else 0)
        if pd.notna(r.d_gm_gap) and not r.fin:
            moves.append(1 if r.d_gm_gap >= 0.02 else -1 if r.d_gm_gap <= -0.02 else 0)
        if pd.notna(r.d_share) and pd.notna(r.share):
            sa = r.share - r.d_share
            if max(sa, r.share) >= 0.005:
                step = max(0.005, 0.1 * sa)
                moves.append(1 if r.d_share >= step else -1 if r.d_share <= -step else 0)
        if not moves:
            return None
        m = sum(moves)
        return ("Widening" if m >= 2 or (m >= 1 and -1 not in moves) else
                "Narrowing" if m <= -2 or (m <= -1 and 1 not in moves) else "Stable")
    T["dir"] = T.apply(lab, axis=1)
    T = T[T.fut_gap.notna()]
    out = table(T, "dir", ["Widening", "Stable", "Narrowing"], ["dir_target", "fut_gap", "ret_gap"])
    return {"table": out, "years": f"{int(T.fy.min())}-{int(T.fy.max())}"}


def grades():
    """Valuation, Growth, Profitability and Momentum grades, rebuilt monthly from the score panel
    the way research/score/export.py builds them, against the next 12 months' return vs SPY."""
    from research.score.backtest import FACTORS, GROUPS
    P = pd.read_parquet(os.path.join(RS, "panel.parquet"))
    P = P[P.elig & P.xret.notna() & P.sector.notna()]
    names = {"Valuation": "Valuation", "Growth & surprises": "Growth", "Quality": "Profitability", "Momentum & trend": "Momentum"}
    out = {}
    g = P.groupby("date")
    for grp, name in names.items():
        fs = [f for f in GROUPS[grp] if FACTORS[f]]
        sig = sum((g[f].rank(pct=True).fillna(0.5) - 0.5) * 2 * FACTORS[f] for f in fs) / len(fs)
        pct = sig.groupby([P.date, P.sector]).rank(pct=True)
        band = pd.cut(pct, [0, 0.2, 0.4, 0.6, 0.8, 1.0001], labels=["F–D", "D+–C", "C+–B-", "B–B+", "A-–A+"], include_lowest=True)
        m = P.xret.clip(-1, 2).groupby(band, observed=True).mean()
        out[name] = {"by_grade": {str(k): round(float(v), 4) for k, v in m.items()},
                     "ic": ic(pd.DataFrame({"fy": P.date.dt.year, "s": pct, "y": P.xret}), "s", "y")}
    return out


if __name__ == "__main__":
    import sys
    if "--report" in sys.argv:   # re-run the checks on the saved company-years
        report(pd.read_parquet(os.path.join(BT, "verdicts.parquet")))
    else:
        main()
