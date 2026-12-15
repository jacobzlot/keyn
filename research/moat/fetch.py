"""
Annual history for every company in the research set, with the moat fields
(R&D, SG&A, advertising, goodwill, intangibles, deferred revenue), built by the same
extract the site uses (jobs/financials.py). One file per company:
  <research>/moat/hist/<cik>.json.gz

  python -m research.moat.fetch
"""
import os
from concurrent.futures import ThreadPoolExecutor

os.environ.setdefault("SEC_USER_AGENT", "KEYN Dashboard research@example.com")

from jobs import financials  # noqa: E402  (reads the User-Agent at import)
from research.score.fetch import path, save  # noqa: E402


def one(cik):
    out = path("moat", "hist", f"{cik}.json.gz")
    if os.path.exists(out):
        return 0
    cik, facts, err = financials.fetch(cik)
    if err is not None or facts is None:
        return 1
    _, _, hist = financials.extract(facts) if facts else ([], None, [])
    save(out, [{k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in h.items()} for h in hist])
    return 0


def main():
    os.makedirs(path("moat", "hist"), exist_ok=True)
    ciks = sorted({int(f.split(".")[0]) for f in os.listdir(path("facts"))})
    with ThreadPoolExecutor(max_workers=6) as ex:
        bad = sum(ex.map(one, ciks))
    print(f"{len(ciks)} companies, {bad} failed")


if __name__ == "__main__":
    main()
