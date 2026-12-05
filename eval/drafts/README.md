# Draft eval

Would people say yes to our texts, and do the texts ever say something they shouldn't?

## Automatic checks: `lint.ts`

Every draft (proposal, friend ask, target ask, forward blurb) across 1,296 combinations of tie,
offer, direct path, name length, handle and whether the user has a blurb is checked for:

- fits in a text (≤ 320 characters), no template leaks (`undefined`), no stray spacing
- asks end with a clear YES/NO question; the forward blurb doesn't
- the right names in their roles, as whole words ("Jessica" doesn't count as "Jess"), and the
  user's name in every text sent to someone else
- no relationship the data doesn't show ("you know Jess", "best friends"); a conditional
  "if you know Jess well enough" is allowed
- no private signals (DMs, "last week") and no part of the reason line (any "you …" clause, even
  an excerpt) sent to anyone but the user
- the offer is named when there is one; every link, with or without `https://`, must be exactly
  the tracked link, and that link never goes in the user's own proposal

`node eval/drafts/lint.ts` prints any issues; the test suite fails on any.

## People: `survey.html`

`variants.ts` has a second wording (B: warmer, shorter, "quick favour") for the friend and
target asks. `node eval/drafts/make-survey.ts` writes `survey.html`: open it, hand the laptop
around, and each person answers 4 texts as the recipient. Each person sees A or B at random per
text and answers: would you reply YES, is it clear, does anything feel off.

If the browser can't save answers, the page says so and the count reads "NOT saved". Copy the
results after each person then. If the Copy button can't reach the clipboard, it selects the
results text so you can copy it by hand.

Open "Results", copy them into a file, then `node eval/drafts/analyze.ts results.json` gives
the YES rate per wording and Fisher's exact test (two-sided), which holds up at small sample
sizes. With 4 texts compared at once, a winner needs p < 0.0125 (0.05 / 4). It says "too few
answers" under 8 per side. About 20 people give a rough read on big differences only: 4 of 8
vs 8 of 8, for example, is not enough to call a winner.
