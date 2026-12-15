# Moat: adding written evidence with Claude Haiku 5.5 (before launch)

The Moat section is numbers-only today (`moat_score.py`, tested by `research/moat/backtest.py`).
The numbers judge returns, pricing power, cost edge, lock-in and scale well. They cannot see
**network effects** or **counter-positioning**, and they can't name the reason behind an edge
(a patent, a regulated licence, cheap power). Those need the 10-K text. This is the plan to add it.

## What the model does

For each company, once per new 10-K:

1. **Input**
   - 10-K Item 1 (Business) and Item 7 (MD&A), trimmed to about 25k tokens. Fetched from
     `www.sec.gov` using the accession number already in `business_facts`.
   - Our numbers for the company as a short JSON block: returns vs industry, margins vs
     industry, lock-in, scale, the five source verdicts, size and direction.
   - The numbers are given as facts the model must not contradict. It explains and adds
     evidence. It does not overrule a verdict the numbers settled.
2. **Output** is structured JSON (`output_config.format`, validated against a schema):
   - `network_effects`, `counter_positioning`: verdict (`none|some|strong`) and 2–3 bullets,
     each citing the filing.
   - For each of the 5 number-based sources: up to 2 bullets naming the cause, e.g.
     "Power bought under a regulated tariff in British Columbia".
   - `watch`: up to 3 things that would change the verdict.
   - `quotes`: the exact filing sentences each bullet rests on. These are checked by string
     match, and any bullet whose quote isn't found is dropped. This guards against made-up claims.
3. **Stored** in a new `moat_ai` table: `(cik, accession, model, created_at, json)`. The API
   merges it into `/api/stock/<sym>/moat` as `ai`. The page already has a slot for it:
   bullets under each source card, plus two more source cards.

## Model and cost

- **Model:** `claude-haiku-5-5`, effort `low`, adaptive thinking.
- **Batching:** submitted through the Message Batches API (half price), with the system
  prompt and schema in a cached prefix.
- **Per company:** about 25k input and 1.5k output tokens.
- **Full pass over ~5,000 companies:** about $10–20. After that, only companies with a new
  10-K are re-run (about 5,000 a year, spread out).

## Steps before launch

1. Add `ANTHROPIC_API_KEY` as a GitHub Actions secret (repo settings). Nothing else needs it.
2. Add `research/moat/ai.py`:
   - Pick companies whose latest 10-K accession differs from `moat_ai.accession`.
   - Build the requests, submit a batch, poll, validate and store the results.
3. Add a step to `score-refresh.yml` after the score export. It submits the day's batch and
   collects the previous day's results.
4. **Quality gate:** run it on 50 hand-checked companies (mega caps, recent IPOs, banks,
   miners). Compare against our own reading and keep a scorecard in this folder before
   enabling it for all.
5. **Show it:** the source cards render `ai` bullets with a small "From the 10-K" label.
   Network effects and counter-positioning cards appear only when `ai` exists.

## Rules

- **The numbers win.** If the model's verdict on a number-based source disagrees, keep ours
  and log the disagreement for review.
- **Only text the company filed.** No news, no web.
- **No investment advice wording.**
