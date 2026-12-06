# lib/ranking and lib/stan (issue #3)

No dependencies. CI uses Node 24. `npm test` runs `tests/`; `node --test lib/` runs the ranking tests that live next to the code.

| File | Issue #3 task |
| --- | --- |
| `ranking/rank.ts` | 1, 10: the score in docs/3-agent-and-ranking.md, reason lines, open-ask and 14-day cooldown, smoothed yes rate |
| `ranking/find-paths.ts` | 3: reads signals through a `NetworkReader`, ranks, inserts `proposed` intros, adds the direct path for StanOS-user targets |
| `ranking/memory-network.ts` | In-memory `NetworkReader` over rows shaped like the data model tables, mirroring the key queries; swap for `lib/network` |
| `ranking/parse-request.ts` | 2: free text → `requests.goal`; LLM (injected, any provider) with a rules fallback; 20-request test set |
| `ranking/drafts.ts` | 4: proposal, ask to friend, ask to target, forward blurb |
| `ranking/agent-instructions.md` | 5: system prompt, general guidance rather than per-flow scripts |
| `stan/stan.ts` | 9: offerings sync and `get_offerings`, `intros.link_code`, `/r/<code>` redirect, sale ingest and friend thank-you |

## Notes for the data model (Davies)

1. **Sales need a home.** Thanking a friend needs a `sales` table (order_id unique, user_id, intro_id null, amount_cents, currency, at) so Zapier retries don't double-thank. Clicks on `/r/<code>` could be a counter on `intros` or a small `link_clicks` table.
2. **One open ask covers targets too.** Updated in this PR: the friend-availability query in docs/2-data-model.md now counts open asks and the last ask as friend or target, and the yes rate from friend answers only. `memory-network.ts` matches it.
3. **Contacts score like a mutual follow.** `in_contacts` is 2 user→friend points in `lib/ranking/rank.ts`, the same band as a mutual follow. A contacts row with no other signal is no longer dropped.
4. **`comment_count` and `like_count` aren't used** by the point table. They are not a user→friend signal.

## Stan

No Stan OAuth client in this repo. "my stan is stan.store/name" reads the public page (`lib/stan/store-page.ts`). Tracked links are `/r/<code>`. Sales come in through `ingestSale()`, called by `POST /api/stan/sale` (a Zapier webhook). The sender is told when the link is opened.
