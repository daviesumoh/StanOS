# People search: keyword vs embeddings

`npm run eval:search` (or `node eval/search/run.ts --hash` offline) runs 15 labelled niche
queries over the 41 seed people and compares three ways to rank them:

- **keyword:** today's `search_people` stub, where every query word must appear.
- **embedding:** cosine similarity on local `Xenova/all-MiniLM-L6-v2` vectors (`lib/embed`).
- **hybrid:** cosine plus 0.3 × the share of query words found literally.

## Results (Dec 5 2026, all-MiniLM-L6-v2 q8)

| method | recall@5 | MRR | queries with no hit |
|---|---|---|---|
| keyword | 0.133 | 0.067 | 13 / 15 |
| embedding | 0.783 | 0.833 | 2 / 15 |
| hybrid | **0.917** | **0.900** | 0 / 15 |

**Caveats.** The queries were written after reading the seed bios, and 13 of the 15 deliberately
use words the bios don't contain. The win is therefore large by construction. What the result
does show is that synonyms ("beauty influencer" for "makeup creator", "VC" for "invests in
marketplaces") work with no keys and no cost. Re-run on real scraped bios with labels from the
ranking labelling page before tuning the 0.3 weight.

## Cost

- **Model:** 24 MB, downloaded once to `~/.cache/stanos-models`.
- **Speed:** cold start about 6 s (download plus load); warm load about 150 ms; 40 bios embed in about 35 ms on an M-series Mac.
- **Dependency:** `@huggingface/transformers` is an optional dependency and is imported only when `embed()` runs, so a normal Next request does not load onnxruntime. `STANOS_SEARCH=hybrid` is what turns semantic `search_people` on. Vectors can also be stored in `person_embeddings` (pgvector, migration `20261205120000`).

## Proposed uses not wired in yet

- **Ranking relevance (`rank.ts`, Luke's call):** multiply the score by `relevance = clamp((sim(goal, target) − 0.2) / 0.4, 0.25, 1)`, so a strong path to an off-niche target loses to a slightly weaker path to an on-niche one. Fit it with the funnel eval before shipping.
- **Merge candidates (`lib/embed/match.ts`):** similar names plus similar profiles are shown for confirmation. Never merge automatically; `lib/ingest/merge.ts` merges only on shared handles, emails or phones, or a non-conflicting full name.
- **Screenshot and OCR names (`matchName`):** "Priya S." matches "Priya Shah", and a handle matches exactly. Trigram similarity beats sentence embeddings for names, so this part uses no model.
