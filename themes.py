"""
Investment themes (AI, Semiconductors, Nuclear & Uranium, ...) for each company, from its Yahoo business
summary and Yahoo industry. Shown as the screener's Tags column.

Rules, per theme:
- a strong phrase ("electric vehicles", "gene therapy") tags on one mention;
- weak words ("battery", "cloud") only add weight to a theme a strong phrase, the industry or the fuel mix
  already gives, and count as weak when the company's industry is outside the theme's home industries or
  in its away list (a bank's "payments", a department store's "pet supplies");
- the industry alone tags some themes (Semiconductors industry -> Semiconductors);
- a utility's fuel list counts only its first two fuels ("nuclear, wind, solar, natural gas" -> Nuclear,
  Renewable), so a coal-heavy utility that also lists wind isn't a Renewable Energy stock;
- a mention in the first two sentences scores extra; partnerships ("collaboration with X") and former
  names don't count;
- themes scoring under a third of the company's top theme are dropped; at most four are kept.
Checked by hand against random samples of every theme over about 5,800 US stocks.
"""
import re

SKIP_INDUSTRIES = {"Shell Companies", "Asset Management"}
GENERAL_RETAIL = {"Discount Stores", "Department Stores", "Grocery Stores", "Home Improvement Retail",
                  "Pharmaceutical Retailers", "Conglomerates", "Insurance - Diversified"}
BANKS = {"Banks - Regional", "Banks - Diversified", "Mortgage Finance", "REIT - Mortgage"}
MINING = {"Other Industrial Metals & Mining", "Uranium", "Specialty Chemicals", "Gold", "Silver", "Copper",
          "Other Precious Metals & Mining", "Aluminum", "Steel", "Coking Coal", "Chemicals", "Thermal Coal"}
TECH = {"Software - Application", "Software - Infrastructure", "Information Technology Services",
        "Internet Content & Information", "Health Information Services", "Communication Equipment",
        "Computer Hardware", "Electronic Gaming & Multimedia", "Internet Retail", "Advertising Agencies",
        "Credit Services", "Financial Data & Stock Exchanges", "Capital Markets", "Telecom Services"}

# name: strong= / weak= patterns, ind= Yahoo industries that imply it, neg= phrases removed first,
# home= the only industries where strong phrases are strong, away= industries where they are weak
RAW = {
    "AI": dict(
        strong=r"artificial intelligence|generative AI|\bgen ?AI\b|machine learning|large language models?|\bLLMs?\b|"
               r"(?-i:\bAI)[- ](?:powered|driven|native|agents?|platforms?|infrastructure|compute|inference|models?|"
               r"chips?|accelerat\w+|workloads?|data cent\w+|solutions|applications|software|training|factor\w+|"
               r"servers?|systems)|agentic|computer vision|conversational AI",
        weak=r"(?-i:\bAI\b)|deep learning|neural networks?"),
    "Semiconductors": dict(
        ind={"Semiconductors", "Semiconductor Equipment & Materials"},
        strong=r"semiconductor (?:devices|products|chips|solutions|companies|company)|"
               r"designs?,? (?:develops?,? )?(?:and )?"
               r"(?:markets?|sells?|manufactures?) (?:\w+ ){0,3}(?:semiconductors|chips|integrated circuits)|"
               r"fabless|chipsets?|\bGPUs?\b|\bFPGAs?\b|\bASICs?\b|microcontrollers?|analog and mixed-signal",
        weak=r"semiconductors?|(?<!potato )(?<!tortilla )(?<!blue )(?<!blue-)\bchips\b|integrated circuits?|\bwafers?\b"),
    "Cloud Software": dict(
        home=TECH - {"Computer Hardware", "Internet Retail", "Credit Services", "Capital Markets"},
        strong=r"cloud[- ](?:based|native|computing|platforms?|software|infrastructure|solutions?|offerings?|"
               r"applications?|delivered|first|services?)|(?:public|private|hybrid|multi)[- ]cloud|"
               r"software[- ]as[- ]a[- ]service|\bSaaS\b|platform[- ]as[- ]a[- ]service|"
               r"infrastructure[- ]as[- ]a[- ]service",
        weak=r"\bcloud\b|subscription software|software subscriptions?"),
    "Cybersecurity": dict(
        strong=r"cyber ?security|cyber[- ](?:threats?|attacks?|defen[cs]e|resilience)|endpoint (?:protection|security)|"
               r"network security|identity (?:security|protection|threat)|zero[- ]trust|firewalls?|"
               r"threat (?:detection|intelligence|prevention|hunting)|security operations|data security|cloud security|"
               r"application security|email security|privileged access|ransomware|\bSIEM\b|\bXDR\b",
        weak=r"\bcyber\b|security software|secure access"),
    "Quantum Computing": dict(
        strong=r"quantum (?:comput\w+|processors?|technolog\w+|hardware|software|annealing|networking|cryptograph\w+|"
               r"sensing|advantage|chips?|key distribution|information)|qubits?|post-quantum",
        weak=r"quantum"),
    "Robotics": dict(
        strong=r"robot(?:s|ics)\b|robotic|cobots?|humanoid|surgical systems?|da Vinci|autonomous mobile robots?",
        weak=r"\brobot\b|industrial automation|factory automation|motion control|machine vision|automation (?:solutions|"
             r"products|systems|technolog\w+)"),
    "Space": dict(
        neg=r"(?:direct )?broadcast satellite|satellite (?:and|or) (?:cable|telecom\w*)|cable(?:,| and| or) satellite|"
            r"satellite (?:radio|television|tv|operators|offices?|locations?|campus\w*|clinics?|facilit\w+|sites?|stores?|"
            r"branches|hospitals?|pharmac\w+|centers?|programs?)",
        strong=r"satellites?|spacecraft|space(?:[- ]based| exploration| systems| launch| economy| infrastructure| vehicles?|"
               r" technolog\w*| stations?| industry| domain| solutions| missions?| situational| force| sector| access)|"
               r"launch (?:vehicles?|services)|rockets?|lunar|in-orbit|on-orbit|low earth orbit|\bLEO\b|orbital",
        weak=r"\bspace\b(?! (?:heat|heaters|planning|utilization|rental|leases?|lease))"),
    "Defense": dict(
        strong=r"defen[cs]e (?:industry|contractors?|systems|electronics|programs?|markets?|customers|applications|sector|"
               r"agencies|departments?|technolog\w*|products|solutions|platforms?|primes?|and (?:intelligence|security|"
               r"aerospace|government|space))|department of (?:defense|war)|\bDoD\b|military (?:aircraft|vehicles|programs|"
               r"systems|platforms|communications|equipment|and government contracts?)|armed forces|"
               r"national security|munitions|missiles?|warfare|weapons? systems?|homeland security|"
               r"aerospace and defen[cs]e|defen[cs]e and aerospace|U\.S\. (?:Army|Navy|Air Force)|intelligence community",
        weak=r"\bdefen[cs]e\b|government customers|military"),
    "Drones": dict(
        strong=r"drones?\b|unmanned (?:aircraft|aerial|systems?|vehicles?)|\bs?UAS\b|\bUAVs?\b|counter-drone|"
               r"loitering munitions?|uncrewed",
        weak=r"autonomous aircraft"),
    "Electric Vehicles": dict(
        strong=r"electric vehicles?|battery[- ]electric|EV charging|(?:electric vehicle|EV) (?:charging|batter\w+)|"
               r"charging (?:stations?|infrastructure|networks?)|electrified (?:vehicles|powertrains?)|plug-in hybrid|"
               r"e-mobility|electric (?:trucks?|buses|motorcycles?|cars?|scooters?|boats?|powertrains?|SUVs?|pickups?|"
               r"bikes?|bicycles)",
        weak=r"\bEVs?\b|electrification of|hybrid vehicles?"),
    "Autonomous Vehicles": dict(
        strong=r"autonomous (?:driving|vehicles?|trucks?|trucking|mobility)|self-driving|robotaxis?|\bADAS\b|lidar",
        weak=r"driver[- ]assist\w*|autonomous"),
    "Batteries & Storage": dict(
        strong=r"energy storage|battery storage|lithium[- ]ion|solid[- ]state batter\w+|grid[- ]scale storage|"
               r"battery (?:cells?|materials|packs?|recycling|technolog\w+|systems|manufactur\w+|energy)|"
               r"(?:rechargeable|lithium) batter\w+",
        weak=r"batter(?:y|ies)|\blithium\b"),
    "Renewable Energy": dict(
        ind={"Solar", "Utilities - Renewable"},
        strong=r"solar (?:energy|power|panels?|modules?|cells?|projects?|farms?|installations?|systems|inverters?|"
               r"generation|trackers?|solutions|developer)|photovoltaic|wind (?:energy|power|farms?|turbines?|projects?|"
               r"generation)|renewable (?:energy|power|electricity|generation|natural gas|fuels?|diesel)|clean energy|"
               r"geothermal (?:energy|power)|green hydrogen|biofuels?|offshore wind",
        weak=r"\bsolar\b|renewables|\bwind\b|hydroelectric|geothermal"),
    "Nuclear & Uranium": dict(
        ind={"Uranium"}, neg=r"nuclear (?:medicine|magnetic|imaging|cardiology|pharmac\w+)",
        strong=r"nuclear (?:power|energy|reactors?|fuel|plants?|generation|stations?|facilities|technolog\w*|fission|"
               r"fusion|industry|units?|generating|electricity|navy|components|services|propulsion|fleet)|"
               r"uranium|small modular reactors?|\bSMRs?\b|fusion (?:energy|power)|microreactors?|enrichment",
        weak=r"\bnuclear\b"),
    "Hydrogen & Fuel Cells": dict(
        neg=r"hydrogen (?:peroxide|sulfide)",
        strong=r"fuel cells?|electrolyz\w+|green hydrogen|hydrogen (?:fuel|production|economy|energy|solutions|"
               r"infrastructure|generation|refueling)",
        weak=r"hydrogen"),
    "Electrification & Grid": dict(
        strong=r"electrification|(?:power|electric|electrical) grids?|grid (?:modernization|infrastructure|equipment|"
               r"reliability|scale|resilience|edge|interconnection)|transmission and distribution|switchgear|"
               r"power (?:transformers|distribution equipment|quality|conversion)|electrical (?:infrastructure|"
               r"distribution)|substations?|high[- ]voltage",
        weak=r"transformers|electrical (?:equipment|products)|power management|utility customers"),
    "Data Centers": dict(
        strong=r"data cent(?:er|re)s?|hyperscal\w+|colocation|liquid cooling|AI (?:factories|infrastructure)",
        weak=r"server racks?|interconnection|\bservers\b"),
    "Crypto & Blockchain": dict(
        strong=r"bitcoin|blockchain|crypto(?:currenc(?:y|ies)|[- ]assets?|[- ]mining)?\b|ethereum|\bether\b|"
               r"stablecoins?|"
               r"web3|hash ?rate|solana|digital asset (?:treasury|mining|exchange|platform|trading|custody)",
        weak=r"digital assets?|tokeniz\w+|decentralized"),
    "Fintech & Payments": dict(
        strong=r"payments? (?:processing|platforms?|solutions|network|technolog\w*|acceptance|processor)|"
               r"digital payments?|mobile payments?|merchant acquiring|buy now,? pay later|\bBNPL\b|fintech|"
               r"financial technology|digital wallets?|peer-to-peer (?:payments?|lending)|remittance (?:services|platforms?)|"
               r"cross-border remittances?|neobank|"
               r"digital (?:and core )?bank\w*|core banking|banking[- ]as[- ]a[- ]service|online lending|lending platforms?|"
               r"insurtech|embedded finance|mobile-first|financial services (?:platform|app)|investing app",
        weak=r"payments?|point[- ]of[- ]sale|money transfers?|online brokerage|trading platform|mobile app",
        away=BANKS),
    "E-commerce": dict(
        ind={"Internet Retail"},
        strong=r"e-?commerce (?:platforms?|company|marketplaces?|websites?|business|sales)|online (?:marketplace|"
               r"shopping|retail) (?:platforms?|company|business|websites?)|marketplace platform|operates? (?:an? )?"
               r"(?:online|e-?commerce) (?:\w+ ){0,3}(?:platforms?|marketplaces?|stores?|retailers?)|"
               r"commerce (?:technology|platform|software)|"
               r"(?:online|web) storefronts?|operates? (?:as )?an? (?:online|e-?commerce)",
        weak=r"e-?commerce|online|websites?|direct[- ]to[- ]consumer|mobile app\w*|marketplaces?"),
    "Streaming": dict(
        neg=r"data streaming|event streaming|streaming (?:data|analytics)|streaming devices",
        strong=r"streaming (?:services?|platforms?|content|video|music|entertainment|subscriptions?|television|tv|"
               r"networks?|apps?|media)|(?:video|music|audio|live|subscription) streaming|video[- ]on[- ]demand|\bSVOD\b|"
               r"\bAVOD\b|podcasts?",
        weak=r"streaming|on[- ]demand (?:video|content)"),
    "Social Media": dict(
        strong=r"social (?:media (?:platforms?|apps?|company)|network(?:ing)? (?:platforms?|services?|sites?|apps?)|"
               r"platforms?|apps?|discovery)|digital communit\w+|online communit\w+|messaging (?:apps?|applications?)|"
               r"visual (?:search and )?discovery|user-generated content|dating (?:apps?|products|platforms?|services)",
        weak=r"social media|social network\w*|share (?:photos|videos|content)|communities"),
    "Video Games": dict(
        ind={"Electronic Gaming & Multimedia"},
        strong=r"video ?games?|interactive entertainment|esports|game (?:developers?|engines?|publish\w+|consoles?|"
               r"studios?|titles|franchises)|mobile games?|console games?|\bPC games?|gaming (?:consoles?|PCs?|"
               r"peripherals|laptops|monitors|headsets|mice|keyboards|community)",
        weak=r"\bgames\b|gamers?"),
    "Gambling & Betting": dict(
        ind={"Gambling", "Resorts & Casinos"},
        strong=r"sports ?betting|sportsbooks?|iGaming|online (?:casinos?|gaming|betting|poker|lotter\w+)|"
               r"wagering|slot machines?|(?-i:casinos?)|gaming machines|pari-mutuel|racinos?|lotter(?:y|ies) (?:systems|"
               r"operations|"
               r"games|tickets)",
        weak=r"lotter(?:y|ies)|horse racing|bingo|gaming"),
    "Digital Advertising": dict(
        strong=r"digital advertising|programmatic|advertising (?:technology|platforms?|solutions|software|network|"
               r"products|campaigns)|ad[- ]tech|\bad (?:network|exchange|platform|tech|server|auction)|"
               r"demand[- ]side platform|supply[- ]side platform|performance marketing|retail media|connected TV|\bCTV\b",
        weak=r"advertis\w+|digital marketing|\bads\b"),
    "Cannabis": dict(
        strong=r"cannabis|marijuana|\bhemp\b|\bCBD\b|cannabinoid|\bTHC\b|dispensar\w+",
        weak=r"\bhemp"),
    "Obesity & GLP-1": dict(
        strong=r"obesity|GLP-1|semaglutide|tirzepatide|Zepbound|Wegovy|incretin|amylin|weight loss",
        weak=r"weight management|\bMASH\b|cardiometabolic"),
    "Gene & Cell Therapy": dict(
        strong=r"gene (?:therapy|therapies|editing|silencing|medicine)|CRISPR|cell therap\w+|CAR[- ]T|base editing|"
               r"\bRNAi\b|siRNA|antisense|oligonucleotides?|genetic medicines?|gene-edit\w+|\bAAV\b|"
               r"\bmRNA (?:therap\w+|vaccines?|medicines?|platform)",
        weak=r"\bmRNA\b|gene expression|engineered cells?"),
    "Genomics": dict(
        strong=r"genomic (?:testing|tests|sequencing|analysis|data|medicine|profiling|information)|genome sequencing|"
               r"DNA sequencing|next-generation sequencing|sequencing (?:systems|platforms?|instruments)|"
               r"genetic testing|liquid biops\w+|multi-omic\w*|spatial biology|proteomic\w*",
        weak=r"genomic\w*|genomes?|\bsequencing|genetic tests?|\bDNA\b"),
    "Digital Health": dict(
        strong=r"telehealth|telemedicine|virtual (?:care|visits?|primary care|health|consultations?)|digital health|"
               r"remote patient monitoring|digital therapeutics|connects? (?:consumers|patients) (?:to|with) "
               r"(?:licensed )?(?:healthcare|medical) (?:professionals|providers)",
        weak=r"online (?:pharmacy|consultations?)|health app"),
    "Water": dict(
        ind={"Utilities - Regulated Water"},
        strong=r"water (?:utilit\w+|treatment|infrastructure|technolog\w*|purification|filtration|solutions|quality|"
               r"management|systems|and wastewater|reuse|meters)|wastewater|desalination",
        weak=r"\bwater\b"),
    "Critical Minerals": dict(
        home=MINING,
        strong=r"rare earths?|critical (?:minerals|metals)|lithium (?:projects?|properties|mining|brine|deposits?|"
               r"exploration|hydroxide|carbonate|resources?)|graphite|cobalt|\bnickel|antimony|tungsten|vanadium|"
               r"gallium|germanium|manganese|uranium",
        weak=r"\blithium\b|copper|minerals"),
    "Pet Care": dict(
        strong=r"\bpet (?:food|care|products|owners|parents|insurance|health|specialty|treats|medications|pharmacy|"
               r"retailer|supplies retailer)|animal health (?:company|products|industry|business)|veterinar\w+|"
               r"companion animals?",
        weak=r"\bdogs\b|\bcats\b|\bpets\b|animal health|pet supplies",
        away={"Food Distribution", "Internet Content & Information"}),
    "3D Printing": dict(strong=r"3D print\w*|additive manufacturing", weak=r"3D"),
}
NEG_ALL = re.compile(r"formerly known as [^.]*\.|(?:partnerships?|collaborations?|agreements?|alliances?|"
                     r"joint venture) with [^.;]{0,120}", re.I)


def _c(p):
    return re.compile(p, re.I) if p else None


THEMES = {k: dict(strong=_c(v["strong"]), weak=_c(v.get("weak")), neg=_c(v.get("neg")), ind=v.get("ind", set()),
                  home=v.get("home"),
                  away=v.get("away", set()) | BANKS | (GENERAL_RETAIL if k != "E-commerce" else set()))
          for k, v in RAW.items()}
NAMES = list(THEMES)
SENT_RE = re.compile(r"(?<=[a-z0-9)])\.\s+(?=[A-Z])")

# utilities list their fuels: "consisting of nuclear, wind, solar, natural gas, and hydroelectric"
FUELS = r"(?:natural gas|coal|nuclear(?: fuel)?|wind|solar|hydroelectric|hydro|geothermal|oil|biomass|renewables?|" \
        r"battery storage|lignite|fuel oil)"
MIX_RE = re.compile(rf"\b({FUELS}(?:,? (?:and |or )?{FUELS}){{2,}})", re.I)
# hydro is left out: old dams don't make a utility a renewables stock
MIX_THEME = {"nuclear": "Nuclear & Uranium", "wind": "Renewable Energy", "solar": "Renewable Energy",
             "geothermal": "Renewable Energy", "renewable": "Renewable Energy", "renewables": "Renewable Energy"}


def _lead_len(text):
    """End of the second sentence: where a summary says what the company does."""
    ends = [m.end() for m in SENT_RE.finditer(text)]
    return ends[1] if len(ends) > 1 else len(text)


def score(text, industry):
    """{theme: score} for a business summary and Yahoo industry."""
    out = {}
    text = text or ""
    if industry in SKIP_INDUSTRIES:
        return out
    text = NEG_ALL.sub(" ", text)
    # fuel lists: only the first two fuels say what the company is; drop the list from the text
    mix = {}
    for m in MIX_RE.finditer(text):
        items = [x.strip().lower() for x in re.split(r",|\band\b|\bor\b", m.group(1)) if x.strip()]
        for x in items[:2]:
            th = MIX_THEME.get(x.replace(" fuel", ""))
            if th:
                mix[th] = 2
    text = MIX_RE.sub(" ", text)
    ld = _lead_len(text)
    for name, th in THEMES.items():
        t = th["neg"].sub(" ", text) if th["neg"] else text
        strong = [m.start() for m in th["strong"].finditer(t)]
        weak = [m.start() for m in th["weak"].finditer(t)] if th["weak"] else []
        weak = [w for w in weak if not any(s <= w < s + 40 for s in strong)]
        if (th["home"] is not None and industry not in th["home"]) or industry in th["away"]:
            weak, strong = sorted(weak + strong), []
        base = (3 if industry in th["ind"] else 0) + mix.get(name, 0)
        if not strong and not base:
            continue
        lead = 1 if any(p < ld for p in strong + weak) else 0
        out[name] = 2 * min(len(strong), 4) + min(len(weak), 2) + lead + base
    if out:
        top = max(out.values())
        out = {k: v for k, v in out.items() if v >= max(2, top / 3)}
    return out


def tags(text, industry, top=4):
    """Themes, strongest first."""
    sc = score(text, industry)
    return [k for k, _ in sorted(sc.items(), key=lambda kv: -kv[1])[:top]]
