"""Prints today's data/score.json next to the committed one, for a look before a change to the rating goes live:

  python -m research.score.compare      (the preview step of .github/workflows/score-refresh.yml)

One line per stock whose rating, size tier or Valuation changed, one per stock whose past ratings did, then the whole
file (gzip, base64) between two markers, so the site can be run on it."""
import base64
import gzip
import json
import subprocess


def lines(old, new):
    a, b = old["stocks"], new["stocks"]
    for t in sorted(set(a) | set(b)):
        x, y = ([s.get("s"), s.get("n"), s.get("z"), (s.get("sec") or {}).get("Valuation")] for s in (a.get(t) or {}, b.get(t) or {}))
        if [x[0], *x[2:]] != [y[0], *y[2:]]:
            yield "RATING " + json.dumps([t, x, y], separators=(",", ":"))
    p, q = old.get("past") or {}, new.get("past") or {}
    for t in sorted(set(p) | set(q)):
        if p.get(t) != q.get(t):
            yield "PAST " + json.dumps([t, p.get(t), q.get(t)], separators=(",", ":"))


def main():
    raw = open("data/score.json", "rb").read()
    old = json.loads(subprocess.run(["git", "show", "HEAD:data/score.json"], capture_output=True, check=True).stdout)
    for x in lines(old, json.loads(raw)):
        print(x)
    print("SCORE BEGIN")
    s = base64.b64encode(gzip.compress(raw, 9)).decode()
    for i in range(0, len(s), 4000):
        print(s[i:i + 4000])
    print("SCORE END")


if __name__ == "__main__":
    main()
