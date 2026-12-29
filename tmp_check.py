import json
from jobs import renumbered as R, financials as F, business as B, balance_sheet, sec_events as E
from datetime import date
P={"XOM":(2115436,34088),"SYY":(2134688,96021),"BN":(2161815,1001085),"BIP":(2155396,1406234),"NVGS":(2152859,1581804),"CAAS":(2037400,1157762),"REAX":(2136387,1862461),
 "VNOM":(2074176,1602065),"PNFP":(2082866,1115055),"SKYD":(2041610,813828),"UNIT":(2020795,1620280),"NVRI":(2104052,45876),"NAVI":(2152623,1593538),"SMC":(2024218,1549922),
 "PBT":(2142855,319654),"CLBK":(2115119,1723596),"XPRO":(2126198,1575828),"LSBK":(2059653,1341318),"wrong":(2115436,96021)}
for t,(n,o) in P.items():
    try:
        a,b=R._record(n),R._record(o); ok=R.took_over(a,b); print("==",t,ok,"|",a.get("name"),a.get("sic"),"|",b.get("name"),b.get("sic"),"|",sorted({f for f in a["filings"]["recent"]["form"] if f.startswith("8-K1")}))
        if t=="wrong": continue
        fa,fb=F._company(n),F._company(o); print("   books",R.same_books(fa,fb))
        R._before.clear(); alone=F.extract(F.fetch(n)[1]); R._before[n]=o; _,facts,err=F.fetch(n); p,f,h=F.extract(facts)
        print("   alone A/Q/hist",sum(x["period_type"]=="A" for x in alone[0]),sum(x["period_type"]=="Q" for x in alone[0]),len(alone[2]),"-> joined",sum(x["period_type"]=="A" for x in p),sum(x["period_type"]=="Q" for x in p),len(h),err)
        print("   quarters",[(str(x["period_end"]),round((x.get("revenue") or 0)/1e9,1)) for x in p if x["period_type"]=="Q"][:9]); print("   years",[(x["fiscal_year"],round((x.get("revenue") or 0)/1e9,1),round((x.get("net_income") or 0)/1e9,2)) for x in h][:20])
        if f: print("   ttm",{k:f[k] for k in ("revenue_ttm","net_income_ttm","revenue_growth","total_debt","equity")})
        if t in("XOM","SYY","BN","BIP"):
            c,d,found,err=B.fetch(n); print("   business",found and found[:3],err,d and d.get("revenue"),d and len(d["rows"]))
            v=E.read(n,date(1990,1,1),{"ipo_checked":True}); print("   events",{k:str(x) for k,x in v.items()})
    except Exception as e: print("   ERR",t,type(e).__name__,e)
