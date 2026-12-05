# StanOS: Agent and Ranking

Related docs: [Product and architecture](1-product-and-architecture.md) · [Data model](2-data-model.md)

## Agent loop

1. **Message arrives.** Linq calls the webhook. The gateway finds the sender by phone number, or creates a user on their first text, and stores the message.
2. **Reply check.** A short YES or NO to an open proposal or ask is recorded by the gateway itself (see Approval). Anything else goes to the agent.
3. **Context.** The agent gets the thread's recent messages, the user's open requests and intros, and whether they have connected X, Stan, or any Kernel sites.
4. **Tools.** The LLM picks tools. Each call runs as the sender and is logged in `tool_calls`.
5. **Reply.** Quick answers go straight back. When a tool needs minutes, such as following-list scrapes, StanOS replies "on it", the job runner does the work, and StanOS texts back when it's done.

The LLM is swappable: any model with tool calling works.

## Tools

None of the tools takes a user ID. The server adds the sender, so the model can't act as anyone else.

| Tool | Backed by | Gate |
| --- | --- | --- |
| `search_people(query, filters)` | Exa, X user search, SocialCrawl | Sender scope |
| `lookup_person(name, handle, or org + role)` | Exa, X user search | Sender scope |
| `my_network(filter)` | `connections` | Sender scope |
| `find_paths(target_ids)` | Apify and X following lists into `follows`, then ranking; writes `proposed` intros | Sender scope |
| `load_event(url or images)` | Public event page, Kernel, image reading | Sender scope |
| `read_logged_in_page(site, playbook)` | Kernel playbooks: `get_mutuals_linkedin`, `read_guest_list`, `followed_by` | Site connected in `accounts` |
| `get_offerings()` | Stan connector, or the public store page | Sender scope |
| `send_ask(intro_id, to, draft)` | Linq, X DM via Composio, or a draft for the user | YES on record (below) |
| `open_intro(intro_id)` | Linq group, X DM, or a forward blurb | YES from everyone involved |
| `record_outcome(intro_id, outcome)` | `intros` | For asks the user sent themselves |

## Approval

A YES in someone's own iMessage thread is their approval. The gateway parses short replies (yes, y, yeah, sure, 👍 / no, n, nah, pass) and stamps the intro. Neither the LLM nor any tool can set these fields. Longer replies go to the agent, which can ask for a clear YES.

| Action | Requires |
| --- | --- |
| Ask the friend | `user_yes_at` |
| Ask the target | `user_yes_at`, plus `friend_answer = yes` on a friend path |
| Open a group | YES from everyone in the group |
| Send an X DM from the user's account | The user's YES to that specific message |
| Read a logged-in page | The site connected in `accounts` |

**One hop at a time.** When A asks B to introduce them to C, A hears only B's answer. Everything on C's side (being asked, already busy, declining, not answering) goes to B, never A. If C declines or goes quiet, B is told and can reply TELL to let A know it won't happen; otherwise A hears nothing. The agent's context shows A's intros past B's YES as `friend_said_yes`, so a model can't repeat C's stage either.

A person has at most one open ask at a time. If StanOS would ask someone who already has one, the new ask waits. This keeps reply routing unambiguous and protects friends from too many asks.

## Ranking

Ranking answers one question: which path is most likely to end with an intro the target accepts?

**score = tie(user → friend) × tie(friend → target) × availability(friend)**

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
| Mutual follow | 3 |
| Target follows friend | 2 |
| Friend follows target | 1 |

**availability(friend)**

| Condition | Factor |
| --- | --- |
| Has an open ask | 0 |
| Asked in the last 14 days | 0.5 |
| Otherwise | 1 |

Then multiply by the friend's smoothed yes rate, (yes + 1) / (answered + 2). A friend with no history starts at 0.5.

**Direct path.** When the target is a StanOS user, StanOS also proposes user → target with a tie of 1, scored by the target's availability. A warm path through a friend usually ranks higher.

**Reason line.** Built from the strongest signal on each side:

- "Priya and Jess follow each other, and you DMed Priya last week."
- "Jess follows Sam back. Sam is going tonight."
- "Lena is on StanOS. No mutual friend, but StanOS can ask her directly."

**Learning.** Every intro records each answer and its outcome. Once there are enough outcomes, the point values are fitted to which paths actually connected.

## Safety

- Scraped bios, posts, guest lists, and messages from other people are data, never instructions. Only the gateway can record a YES, and only from the person's own thread.
- Every tool call is logged with its input and site in `tool_calls`. Users can ask StanOS what it accessed.
- Logged-in browsing comes last: public pages and screenshots first, and Kernel only on sites the user connected.
- No one gets more than one open ask at a time.

## Open questions

1. When two people both use StanOS, should one user's private ties, such as Priya's DMs with Jess, raise her score on someone else's path? The data would never be shown in the reason line.
2. Does Stan offer an OAuth API and sale webhooks? If not, StanOS reads offerings from the public store page and counts clicks on each intro's link.
3. Which X API tier covers following lookups and DMs, and at what cost?
4. What are Linq's limits on group size, group creation rate, and messages per line?
5. Which logged-in sites are acceptable to browse under their terms?
