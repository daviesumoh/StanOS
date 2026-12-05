# lib/ranking and lib/stan (issue #3)

No dependencies. Node 23.6+ runs the `.ts` files directly: `node --test lib/`.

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
2. **One open ask covers targets too.** The availability query in the doc counts only `friend_id` rows. The rule "a person has at most one open ask" also applies when they're the target of an `asking_target` intro, so `memory-network.ts` counts both. Worth matching in the SQL.
3. **Contacts-only friends score 0.** A `connections` row from contacts with no follow or DM gets 0 user→friend points, so ranking drops it. Suggest "in contacts" = 2 (same as mutual follow).
4. **`comment_count` and `like_count` aren't used** by the doc's point table yet. Easy to add later as a user→friend signal if we want it.

## Stan

No public developer API or sale webhooks found; Zapier has Stan triggers. Offerings come through an `OfferingSource` (mock or the public store page); sales come in through `ingestSale()`, called by a Zapier webhook or the demo's "simulate sale" button.
