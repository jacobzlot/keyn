"""
Which numbers actually show a moat? A moat means high returns that last, so every signal is
tested on whether it predicts a company's returns on capital over the NEXT five years.

For every company and year t (2012-2021) we compute the signals from filings up to t only,
then measure what happened in t+1..t+5:
  fut_ret    average return on invested capital (return on equity for banks and insurers)
  fut_gap    the same, minus the median of its industry each year
  fut_above  share of those years with returns of 10% or more
  dir_target change in the gap to the industry: fut_gap - gap over t-2..t (Moat Direction)

  python -m research.moat.backtest        -> research/moat/panel.parquet + printed report

Caveat: only companies still listed today are in the data, so companies whose moat failed
badly enough to be delisted are missing. That flatters the weakest groups the most.
"""
import os
import statistics

import numpy as np
import pandas as pd

import moat_score
from jobs.sic import sector_for
from research.score.fetch import load, path

GOOD = 0.10
FIRST, LAST = 2012, 2021
OUT = path("moat", "panel.parquet")


def _num(v):
    return v if isinstance(v, (int, float)) and np.isfinite(v) else None


def company_years(hist, financial):
    """hist rows (newest first, as stored) -> one dict per fiscal year, oldest first."""
    rows = []
    for h in sorted(hist, key=lambda r: r["period_end"]):
        r = dict(h)
        r["period_end"] = pd.Timestamp(r["period_end"]).date()
        rows.append(r)
    by_fy = {}
    for r in rows:   # keep the latest period for each fiscal year
        by_fy[r["fiscal_year"]] = r
    rows = [by_fy[k] for k in sorted(by_fy)]
    rows = moat_score._clean(rows)
    if len(rows) < 2:
        return []
    ser = moat_score.series(rows, financial)
    out = []
    for r, s in zip(rows, ser):
        rev = _num(r.get("revenue"))
        per = lambda k: _num(r.get(k)) / rev if rev and rev > 0 and _num(r.get(k)) is not None else None
        ta = _num(r.get("total_assets"))
        gi = sum(v for v in (_num(r.get("goodwill")), _num(r.get("intangibles"))) if v is not None)
        out.append({"fy": r["fiscal_year"], "ret": s["ret"], "gm": s["gm"], "om": s["om"], "growth": s["growth"],
                    "rev": rev, "rnd": per("rnd"), "sga": per("sga"), "adv": per("advertising"),
                    "defrev": per("deferred_revenue"),
                    "intang": gi / ta if ta and ta > 0 and gi else (0.0 if ta else None)})
    return out


def build():
    sic = load(path("sic.json.gz"))
    years = []
    for f in os.listdir(path("moat", "hist")):
        cik = int(f.split(".")[0])
        code, ind = (sic.get(str(cik)) or ["", ""])
        sec = sector_for(int(code)) if code.isdigit() else None
        if not ind or ind == "Blank Checks":
            continue
        fin = moat_score.is_financial(sec, ind)
        try:
            hist = load(path("moat", "hist", f))
        except Exception:
            continue
        for y in company_years(hist, fin):
            y.update(cik=cik, ind=ind, sic2=code[:2], sector=sec, fin=fin)
            years.append(y)
    df = pd.DataFrame(years)
    df = df[(df.fy >= 2005) & (df.fy <= 2026)]
    # clip absurd values (tiny denominators)
    for c, lo, hi in (("ret", -2, 3), ("gm", -2, 1), ("om", -3, 1), ("growth", -1, 5), ("rnd", 0, 3),
                      ("sga", 0, 3), ("adv", 0, 1), ("defrev", 0, 5)):
        df[c] = df[c].where(df[c].between(lo, hi))
    # industry group: the SIC industry when it has 8+ companies that year, else the 2-digit group
    n = df.groupby(["ind", "fy"]).cik.transform("count")
    df["grp"] = np.where(n >= 8, df["ind"], "sic2:" + df["sic2"].astype(str))
    for c in ("ret", "gm", "om", "rnd", "sga"):
        df[c + "_ind"] = df.groupby(["grp", "fy"])[c].transform("median")
        df[c + "_gap"] = df[c] - df[c + "_ind"]
    tot = df.groupby(["grp", "fy"]).rev.transform("sum")
    df["share"] = df.rev / tot
    df["share_rank"] = df.groupby(["grp", "fy"]).rev.rank(ascending=False)
    df["grp_n"] = df.groupby(["grp", "fy"]).cik.transform("count")
    return df.sort_values(["cik", "fy"]).reset_index(drop=True)


def features(df):
    """Signals at each company-year from that year and earlier only, plus forward targets."""
    rows = []
    for cik, g in df.groupby("cik", sort=False):
        g = g.reset_index(drop=True)
        fy = g.fy.tolist()
        for i in range(len(g)):
            t = fy[i]
            past = g.iloc[max(0, i - 9):i + 1]
            past = past[past.fy > t - 10]
            rets = past.ret.dropna().tolist()
            if len(rets) < 2 or not (2008 <= t <= 2026):
                continue
            last5 = past[past.fy > t - 5]
            last3 = past[past.fy > t - 3]
            prev3 = past[(past.fy <= t - 3) & (past.fy > t - 6)]
            fut = g[(g.fy > t) & (g.fy <= t + 5)]
            om = past.om.dropna().tolist()
            revs = past.rev.dropna().tolist()
            cagr = None
            if len(revs) >= 3 and revs[0] > 0 and revs[-1] > 0:
                cagr = (revs[-1] / revs[0]) ** (1 / (len(revs) - 1)) - 1
            lev = None
            pr = past[["om", "rev"]].dropna()
            pr = pr[pr.rev > 0]
            if len(pr) >= 5 and pr.om.std() > 0:
                lev = float(np.corrcoef(pr.om, np.log(pr.rev))[0, 1])   # margins rise as it grows
            row = g.iloc[i]
            f = {
                "cik": cik, "fy": t, "grp": row.grp, "sector": row.sector, "fin": row.fin, "ind": row.ind,
                "n_years": len(rets),
                "ret_now": row.ret, "ret_med": statistics.median(last5.ret.dropna()) if last5.ret.notna().any() else None,
                "ret_gap": last5.ret_gap.mean(), "ret_min": last5.ret.min(),
                "above": float(np.mean([r >= GOOD for r in rets])),
                "gm_gap": last3.gm_gap.mean(), "om_gap": last3.om_gap.mean(), "gm": last3.gm.mean(), "om": last3.om.mean(),
                "om_dd": moat_score._drawdown(om) if len(om) >= 3 else None,
                "om_sd": float(np.std(om)) if len(om) >= 3 else None,
                "cagr": cagr, "rev_down": float(np.mean([x < 0 for x in past.growth.dropna()])) if past.growth.notna().any() else None,
                "share": row.share, "share_rank": row.share_rank, "grp_n": row.grp_n,
                "rnd": last3.rnd.mean(), "rnd_gap": last3.rnd_gap.mean(), "sga_gap": last3.sga_gap.mean(),
                "adv": last3.adv.mean(), "defrev": last3.defrev.mean(), "intang": row.intang, "lev": lev,
                "d_ret_gap": (last3.ret_gap.mean() - prev3.ret_gap.mean()) if len(prev3) and prev3.ret_gap.notna().any() else None,
                "d_gm_gap": (last3.gm_gap.mean() - prev3.gm_gap.mean()) if len(prev3) and prev3.gm_gap.notna().any() else None,
                "d_share": (row.share - prev3.share.iloc[-1]) if len(prev3) else None,
            }
            fr = fut.ret.dropna()
            if len(fr) >= 3 and t + 5 <= 2026:
                f["fut_ret"] = fr.mean()
                f["fut_gap"] = fut.ret_gap.dropna().mean()
                f["fut_above"] = float((fr >= GOOD).mean())
                f["dir_target"] = f["fut_gap"] - last3.ret_gap.mean()
            rows.append(f)
    return pd.DataFrame(rows)


def ic(df, col, target):
    """Average yearly Spearman rank correlation."""
    out = []
    for _, g in df.groupby("fy"):
        g = g[[col, target]].dropna()
        if len(g) >= 50:
            out.append(g[col].rank().corr(g[target].rank()))
    return np.mean(out) if out else np.nan


def main():
    df = build()
    print(f"{df.cik.nunique()} companies, {len(df)} company-years")
    F = features(df)
    F.to_parquet(OUT)
    T = F[(F.fy >= FIRST) & (F.fy <= LAST) & F.fut_ret.notna()]
    print(f"{len(T)} test rows, {T.cik.nunique()} companies, {FIRST}-{LAST}")
    cols = ["ret_now", "ret_med", "ret_gap", "ret_min", "above", "gm_gap", "om_gap", "gm", "om", "om_dd", "om_sd",
            "cagr", "rev_down", "share", "share_rank", "rnd", "rnd_gap", "sga_gap", "adv", "defrev", "intang", "lev",
            "d_ret_gap", "d_gm_gap", "d_share", "n_years"]
    print(f"{'signal':12s} {'cover':>6s} {'fut_ret':>8s} {'fut_gap':>8s} {'fut_above':>9s} {'dir':>7s}")
    for c in cols:
        print(f"{c:12s} {T[c].notna().mean():6.2f} {ic(T, c, 'fut_ret'):8.3f} {ic(T, c, 'fut_gap'):8.3f} "
              f"{ic(T, c, 'fut_above'):9.3f} {ic(T, c, 'dir_target'):7.3f}")


if __name__ == "__main__":
    main()
