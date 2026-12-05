# Draft eval

Would people say yes to our texts, and do the texts ever say something they shouldn't?

## Automatic checks: `lint.ts`

Every draft (proposal, friend ask, target ask, forward blurb) across 648 combinations of tie,
offer, direct path, name length and handle is checked for:

- fits in a text (≤ 320 characters), no template leaks (`undefined`), no stray spacing
- asks end with a clear YES/NO question; the forward blurb doesn't
- the right names are present
- no relationship the data doesn't show ("you know Jess", "best friends"); a conditional
  "if you know Jess well enough" is allowed
- no private signals (DMs, "last week") and no reason line sent to anyone but the user
- the offer is named when there is one; links are only the tracked link, and never in the
  user's own proposal

`node eval/drafts/lint.ts` prints any issues; the test suite fails on any.

## People: `survey.html`

`variants.ts` has a second wording (B: warmer, shorter, "quick favour") for the friend and
target asks. `node eval/drafts/make-survey.ts` writes `survey.html`: open it, hand the laptop
around, and each person answers 4 texts as the recipient. Each person sees A or B at random per
text and answers: would you reply YES, is it clear, does anything feel off.

Open "Results", copy them into a file, then `node eval/drafts/analyze.ts results.json` gives
the YES rate per wording and a z-test. It says "too few answers" under 8 per side. About 20
people give a rough read on big differences only.
