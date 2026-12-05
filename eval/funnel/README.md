# Funnel and fitting

Once real intros exist, these measure the funnel and fit the point values to outcomes.

- `funnel.sql`: named queries, all taking `:since`:
  - `funnel`: counts and rates for each step (proposed → accepted → friend reply/yes → target reply/yes → connected, plus expired)
  - `time_to_connect`: median and p90 hours from request to group chat
  - `by_tier`: connect rate by friend→target points
  - `outcomes`: training rows for the fit
- `fit.ts`: logistic regression of "connected" on the user→friend and friend→target levels and
  log(yes rate). It prints fitted point tables, scaled to the doc's top value of 4, and a 5-fold
  cross-validated AUC for the doc table vs the fitted one. Under 50 outcomes, or under 10 of
  either result, it says to keep the doc table.
- Tested in PGlite (Postgres running inside Node) against `test-schema.sql`, the funnel subset of
  docs/2-data-model.md. Setup: `cd eval/funnel && npm install`, then `node --test eval/funnel/`.

**Needs a schema change: `intros.signals jsonb`.** `find_paths` now stores the four factors
(`user_friend`, `friend_target`, `availability`, `yes_rate`) on each proposed intro. Fitting
needs what ranking saw at proposal time, and `score` alone loses it.
