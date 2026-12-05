# Parser eval

How well does `parseRequest` turn real, messy texts into a goal?

- `cases.ts`: 60 labelled requests (typos, slang, emoji, caps, several asks, vague asks), plus
  15 **held-out** requests written after the rules parser was tuned and never tuned against.
- `score.ts`: per-field accuracy (kind, city, niche, follower range, platform, event link,
  handle, org, role, name, offer) and precision/recall of the clarifying question.

```
node eval/parser/score.ts              # rules parser: tuned set + held-out set
node eval/parser/score.ts --verbose    # with every failure
cd eval/parser && npm install && cd ../..
node eval/parser/score.ts --llm [--model claude-opus-5-5]   # also Claude (billed, needs `ant auth login` or ANTHROPIC_API_KEY)
```

## Results so far (rules parser)

| Set | Fully right | Notes |
| --- | --- | --- |
| Tuned (60) | 60/60 | Was 53/60 before this branch's fixes |
| Held out (15) | 10/15 (67%) | Misses: casual phrasing ("yo whos a good…"), "who do i know at Spotify in…", "pitch my ebook", "intro me to Priya Shah", "yoga teachers… workshop" |

The held-out number is the honest one. Rules do well on the shapes they've seen and break on
new phrasing, so the LLM should be the main parser and the rules only the fallback. The
`--llm` run measures that on all 75 cases, with per-field accuracy, seconds per request, and
how many answers failed validation and fell back to rules. It hasn't been run yet (needs
credentials).

Fixes made on this branch: follower counts written with only a k/m suffix ("50k+", "under 30k",
"20k followers is the min"), plural niche words ("photographers"), roles that start with the
keyword ("partnerships person at Lululemon"), and an offer name followed by a link.
