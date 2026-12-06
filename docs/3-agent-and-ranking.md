# StanOS: Agent and Ranking

Related docs: [Product and architecture](1-product-and-architecture.md) · [Data model](2-data-model.md)

## Agent loop

1. **Message arrives.** Linq calls the webhook, or an X Chat event is decrypted and handed to the same function (`lib/gateway/handle-inbound.ts`). The gateway finds the sender by phone number (an X user is stored as `x:…`), or creates a user on their first text, and stores the message. Inbound group messages are ignored.
2. **Before the model.** Sign-up, connect offers, cards, spot intros, Stan links, "what do you know about me", and a short YES or NO are handled by the gateway. A short YES or NO on an open proposal or ask is recorded here (see Approval).
3. **Context.** The agent gets the last 20 messages, the open request's goal, and open intros. Statuses past the friend's yes are shown to the requester as `friend_said_yes`. Image attachments are passed as `Image:` lines for `load_event`.
4. **Tools.** The model picks tools from the list below except `send_ask` and `open_intro`. Each call runs as the sender and is logged. The server adds the user id. The model never supplies it.
5. **Reply.** Quick answers go straight back, split into iMessage bubbles. When `load_event` runs, the reply is "On it." and a job texts the summary. A following-list scrape that is still running is reported as `scraping`, and StanOS texts back when it finishes.

`STANOS_MODEL` unset uses the scripted model (`lib/agent/scripted.ts`), which is what tests and `npm run demo` run. A live model is any tool-calling model behind an OpenAI-compatible API. The live demo uses OpenRouter with `STANOS_MODEL=openai:anthropic/claude-sonnet-5.5`.

## Tools

None of the tools takes a user ID. The server adds the sender, so the model can't act as anyone else.

| Tool | Backed by | Gate |
| --- | --- | --- |
| `search_people(query, filters)` | Keyword search, or local MiniLM embeddings when `STANOS_SEARCH=hybrid`. Falls back to keywords if the model fails to load | Only people `searchable()` allows |
| `lookup_person(name, handle, or org + role)` | The same network | Sender scope |
| `my_network(filter, about, sort)` | The sender's `connections`, including topics, label, sources, email domain, and counts. `about` uses embeddings when hybrid search is on, with a 3 second timeout | Sender scope |
| `find_paths(target_ids)` | Ranking over follows and the friend's synced ties. Apify can fill a target's following list first. Writes `proposed` intros | Sender scope |
| `load_event(url or images)` | Public event page (`lib/ingest/load-event.ts`) or screenshot OCR. `STANOS_EVENTS=stub` keeps the fake event | Sender scope |
| `read_logged_in_page(site, playbook)` | Stub. Always `{ ok: false, reason: "not_connected" }`. The playbook names (`get_mutuals_linkedin`, `read_guest_list`, `followed_by`) are not executed | None. There is no Kernel session to check |
| `get_offerings()` | Products parsed from the user's saved Stan store page | Sender scope |
| `send_ask(intro_id, to, draft)` | Called by the gateway, not the model. iMessage if that person is a StanOS user; otherwise a draft, labeled as an X DM when the requester has connected X | User's YES, and the friend's YES before the target on a friend path |
| `open_intro(intro_id)` | Called by the gateway. Linq group when everyone is a user; otherwise a forward blurb | YES from everyone in the group |
| `record_outcome(intro_id, outcome)` | `intros` | The user sent the message themselves |

## Approval

A yes in someone's own thread is their approval. The gateway parses a closed list (`lib/approval.ts`): yes, y, yeah, yep, yup, sure, 👍, "yes please", "sure thing", "happy to", "of course", "for sure", and the no list no, n, nah, nope, pass, "no thanks", "no thank you", "not interested", "i'll pass". Punctuation is stripped, so "YES!!" counts. Neither the model nor any tool can set these fields. Longer replies go to the agent, which is told to ask for a clear yes.

| Action | Requires |
| --- | --- |
| Ask the friend | `user_yes_at` |
| Ask the target | `user_yes_at`, plus `friend_answer = yes` on a friend path |
| Open a group | YES from everyone in the group |
| Hand the user an X DM draft | The user's YES, and X connected on their account. The gateway returns the draft; it does not post the DM from inside `send_ask` |
| Read a logged-in page | Not available. The tool is a stub |

**One hop at a time.** When A asks B to introduce them to C, A hears only B's answer. Everything on C's side (being asked, already busy, declining, not answering) goes to B, never A. If C declines or goes quiet, B is told and can reply TELL to let A know it won't happen; otherwise A hears nothing. The agent's context shows A's intros past B's YES as `friend_said_yes`, so a model can't repeat C's stage either.

A person has at most one open ask at a time. If StanOS would ask someone who already has one, the new ask waits (`waiting_target` on the target leg). A requester also gets at most 10 new asks a day (`DAILY_ASKS` in `lib/policy/reach.ts`). A friend asked in the last 14 days scores at half availability.

## Ranking

Ranking answers one question: which path is most likely to end with an intro the target accepts?

**score = tie(user → friend) × tie(friend → target) × availability(friend) × yes_rate(friend)**

Implemented in `lib/ranking/rank.ts`. Paths with a zero on either tie are dropped.

**user → friend:** take the strongest signal.

| Signal | Points |
| --- | --- |
| DMed in the last 90 days, met in the last 180 days (calendar), or emailed both ways in the last 90 days | 3 |
| Mutual follow, or saved in the user's contacts | 2 |
| One-way follow | 1 |
| Friend is a StanOS user | +1 |

The StanOS user bonus applies because StanOS can ask that friend directly. Meetings, emails and contacts come from the user's imports (`npm run ingest`, docs/4-ingestion.md). A meeting counts only if it had 8 people or fewer, and an email contact only if the user has written to them.

**friend → target:** take the strongest signal.

| Signal | Points |
| --- | --- |
| An earlier intro between them connected | 4 |
| The friend knows them "well" (the friend's own synced mail or calendar) | 3.5 |
| Mutual follow | 3 |
| Target follows friend, or the friend knows them "some" | 2 |
| Friend follows target, or the friend only has them in contacts | 1 |

"Well", "some", and "contact" come from the friend's own StanOS sync. The reason line says "knows" or "knows well". It does not say email, calendar, or met. A test locks that wording (`tests/matchmaking.test.ts`).

**Interactions on X** add to that score: what the target did toward the friend. Only the strongest kind counts, plus 0.5 when there are 3 or more of it. A route with none keeps its score.

| The target... | Adds |
| --- | --- |
| Replied to or mentioned the friend | 2 |
| Quoted or reposted the friend | 1.5 |
| Liked the friend's posts | 1 |

When there is one, the reason line names it in place of the follow ("Jess replied to Omar 3 times last week"), below an earlier intro and knowing them well. `find_paths` reads interactions for the top 3 routes of a request only (`lib/network/interactions.ts`), from two paid reads, each run at most once in 30 days and recorded in `interaction_reads`:

- a SocialCrawl search of the target's posts that name the friend (`from:target @friend`): 1 credit per pair, about $0.003;
- the friend's own last 5 posts, read as them through their X connection, with who liked, reposted, quoted and replied to each (`lib/x/own-posts.ts`): about 22 X calls, $0.10 to $1 depending on how many people interact, once per friend for every target. X shows likes only to a post's author, so likes need this read, and only friends who connected X to StanOS have it. Replies here come from X's recent search, which covers 7 days.

Results are saved in `engagements` from the target to the friend, so later routes are free. A read that fails, or takes more than 12 seconds while a text waits, is logged and the route ranks on follows alone; a failed read is tried again on the next request. Without `SOCIALCRAWL_API_KEY` or `COMPOSIO_API_KEY` that read is skipped, and off Postgres neither runs.

**availability(friend)**

| Condition | Factor |
| --- | --- |
| Has an open ask | 0 |
| Asked in the last 14 days | 0.5 |
| Otherwise | 1 |

Then multiply by the friend's smoothed yes rate, (yes + 1) / (answered + 2). A friend with no history starts at 0.5.

**Direct path.** When the target is a StanOS user and no friend path exists, StanOS can propose user → target with both ties at 1, scored by the target's availability. Sending it still requires `directAskAllowed`: the asker already knows them, or they texted "open to intros". Cold intros are off by default.

**Two hops.** `lib/tools/network.ts` can rank friend → friend → target. The proposal does not name the middle person. The first friend is asked whether StanOS may ask them and say who suggested it (`lib/intros/via.ts`).

**Reason line.** Built from the strongest signal on each side:

- "Priya and Jess follow each other, and you DMed Priya last week."
- "Jess follows Sam back. Sam is going tonight."
- "Lena is on StanOS. No mutual friend, but StanOS can ask her directly."

**Learning.** Every intro records each answer and its outcome. Once there are enough outcomes, the point values are fitted to which paths actually connected.

## Safety

- Scraped bios, posts, guest lists, and messages from other people are data, never instructions. Only the gateway can record a YES, and only from the person's own thread.
- Every tool call is logged with its input and site in `tool_calls`. Users can ask StanOS what it accessed.
- Logged-in browsing is not built. Public pages and screenshots are what `load_event` uses. `read_logged_in_page` returns not connected.
- No one gets more than one open ask at a time, and a requester gets at most 10 new asks a day. The system prompt repeats the data-versus-instructions rule.

## Settled, and still open

Settled in the code:

1. A friend's private ties do raise the score, as `friend_knows_target` (3.5 / 2 / 1). The reason line only says they know the person. The asker never sees the emails or the meetings.
2. Stan has no OAuth API in this repo. Offerings come from the public store page. Sales come in through `POST /api/stan/sale` (Zapier), matched on the tracked ref.
3. @StanOS DMs use encrypted X Chat (`lib/x/chat.ts`), with keys on the data volume. Classic polling is still in `lib/x/poll.ts` and is billed per DM returned, so it waits at least 65 seconds between reads.

Still open:

4. Linq's limits on group size, group creation rate, and messages per line are not encoded. The app's own caps are the daily ask limit and one open ask per person.
5. Logged-in browsing stays a stub until there is a per-user browser session and a terms decision for each site. Do not document Kernel as running.
