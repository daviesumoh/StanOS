# Funnel and fitting

Once real intros exist, these measure the funnel and fit the point values to outcomes.

- `funnel.sql`: named queries, all taking `:since`:
  - `funnel`: counts and rates for each step (proposed → accepted → friend reply/yes → target reply/yes → connected, plus expired)
  - `time_to_connect`: median and p90 hours from request to group chat
  - `by_tier`: connect rate by friend→target points
  - `outcomes`: training rows for the fit
- `fit.ts`: logistic regression of "connected" on the user→friend and friend→target levels plus
  log(availability) and log(yes rate). It prints a deployable table: point levels scaled to the
  doc's top value of 4 and rounded to 0.1, plus exponents for availability and yes rate, so the
  fitted score is `UF[uf] × FT[ft] × availability^a × yes_rate^b`, the same shape as `rank.ts`.
  - **Comparison:** 5-fold cross-validation (seeded Fisher–Yates folds) fits a table on each
    training fold and scores the held-out rows with that rounded table and with the doc table.
    AUC is computed per fold, skipping folds without both outcomes, and averaged weighted by
    each fold's (connected × not-connected) pairs.
  - **Rejected rows:** rows with availability 0 throw an error, since an open ask is never sent
    and can't have an outcome.
  - **Too little data:** under 50 outcomes, or under 10 of either result, it says to keep the doc
    table.
- Tested in PGlite (Postgres running inside Node) against `test-schema.sql`, the funnel subset of
  docs/2-data-model.md. Setup: `cd eval/funnel && npm install`, then `node --test eval/funnel/`.

**Needs a schema change: `intros.signals jsonb`.** `find_paths` stores the four factors
(`user_friend`, `friend_target`, `availability`, `yes_rate`) on each proposed intro, because
fitting needs what ranking saw at proposal time and `score` alone loses it. The column is in
`docs/2-data-model.md`. Davies's migration (#15) must add it before these queries run against
the real database; until then they run only against `test-schema.sql`.
