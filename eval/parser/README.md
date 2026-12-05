# Parser eval

How well does `parseRequest` turn real, messy texts into a goal?

- `cases.ts`: 60 labelled requests (typos, slang, emoji, caps, several asks, vague asks), plus
  15 **held-out** requests written after the rules parser was tuned and never tuned against.
  Multi-target requests list every target and only count as right when all were parsed.
- `score.ts`: per-field accuracy (kind, city, niche, follower range, platform, event link,
  handle, org, role, name, offer, targets) and precision/recall of the clarifying question,
  scored on every case (a case without `clarify` expects no question).

```
node eval/parser/score.ts              # rules parser: tuned set + held-out set
node eval/parser/score.ts --verbose    # with every failure
cd eval/parser && npm install && cd ../..
node eval/parser/score.ts --llm [--model claude-opus-5-5]   # also Claude (billed, needs `ant auth login` or ANTHROPIC_API_KEY)
```

## Results so far (rules parser)

| Set | Fully right | Notes |
| --- | --- | --- |
| Tuned (60) | 59/60 | Was 53/60 before this branch's fixes. The miss is a known gap: "a stylist in nyc and also a photographer in la" is two targets, and `requests.goal` holds one criteria object. |
| Held out (15) | 11/15 (73%) | Was 10/15; the clarifying-question fix below made "yo whos a good toronto nail artist…" pass as a side effect (not tuned on). Misses: "who do i know at Spotify in…", "pitch my ebook", "intro me to Priya Shah", "yoga teachers… workshop" |

The held-out number is the honest one. Rules do well on the shapes they've seen and break on
new phrasing, so the LLM should be the main parser and the rules only the fallback.

## The model run (`--llm`)

Every model call is classified as a valid answer, an invalid answer (fails validation), a
refusal, or a request error. Only valid answers are scored as model accuracy; the others are
counted and reported with the coverage (valid answers / all cases), and are never replaced by
rules-parser output. It hasn't been run yet (needs credentials).

## Fixes made on this branch

- Follower counts written with only a k/m suffix ("50k+", "under 30k", "20k followers is the
  min"). The suffix must end the number, so "at least 5 more months" and "under 2 kids" are not
  follower counts. A leading plus ("+50 followers") counts as a minimum.
- Plural niche words ("photographers"), roles that start with the keyword ("partnerships person
  at Lululemon"), and an offer name followed by a link.
- The clarifying question is asked only when nothing says who to reach: no niche, named person,
  city or offer. Before, "co-host a workshop around my brand deals guide with a toronto creator"
  and "promote my content planner to other creators" got an unnecessary question.
