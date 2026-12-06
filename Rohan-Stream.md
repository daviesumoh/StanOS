# Rohan — Issue #2

**Status:** the nine tasks below shipped. The gateway, tool types, agent loop, job runner, reply routing, `send_ask`, `open_intro`, sign-up, and account connect are in `lib/gateway`, `lib/agent`, `lib/intros`, `lib/jobs`, and `lib/auth`. This note is the original plan. Where it says "stubs" or "until the migration exists," trust the code and [Agent and ranking](docs/3-agent-and-ranking.md). `read_logged_in_page` is still the stub this plan described. Production is one Railway process, not "Next.js on Vercel" as the whole app.

Messaging and the agent: Linq gateway, agent loop, approvals, and sending.

You own the tool registry and the loop that calls it. Each tool's implementation belongs to whoever owns that area. Davies owns the schema, scrapers, and network reads ([issue #1](https://github.com/daviesumoh/StanOS/issues/1)). Luke owns ranking, `find_paths`, drafts, the system prompt, and the Stan connector ([issue #3](https://github.com/daviesumoh/StanOS/issues/3)).

Source of truth: `docs/1-product-and-architecture.md`, `docs/2-data-model.md`, `docs/3-agent-and-ranking.md` on `origin/main`.

## What changed from the first design

There is no passkey and no ticket. A YES in someone's own iMessage thread is their approval. The gateway parses short replies and stamps `user_yes_at`, `friend_answer`, or `target_answer`. The model cannot set those fields.

An intro is three yeses when everyone is a StanOS user: the user, then the friend, then the target, then a group. If the target is not a user, the friend gets a blurb to forward. A group exists only when every participant is a StanOS user.

| Old name | Now |
| --- | --- |
| `find_people` | `search_people` (Davies) |
| `get_network` | `my_network` (Davies) |
| `get_mutuals` + `rank_paths` | `find_paths` (Luke). It writes `proposed` intros |
| `ask_friend` | `send_ask` (you). Friend, or the target on a direct path |
| `make_intro` | `open_intro` (you). Group, X DM, or a forward blurb |
| `asks` / `tickets` | `intros`, `requests`, `chats`, `messages` |

Also new, and not yours to implement: `lookup_person` (Davies), `record_outcome` (the user sent the message themselves), `get_offerings` (Luke).

## The nine tasks

| # | Task | Start |
| --- | --- | --- |
| 1 | Next.js on Vercel and the Linq webhook. Verify the request, create a user on their first text, store `chats` and `messages` deduped on `linq_message_id`, echo a reply | Now. Use the table shapes in the data model doc until Davies's migration and Supabase project exist |
| 2 | Tool input and output types, plus stubs that return seed-shaped data | Now. This is what Davies and Luke are waiting on |
| 3 | Agent loop. Load recent messages and open requests and intros, call the LLM, reply, log every call in `tool_calls`. Every call runs as the sender | After 1 and 2 |
| 4 | Job runner. Long tools reply "on it", finish in the background, and text the result. Also reminders and the 3-day expiry | After 3 |
| 5 | Reply routing. Match a reply to the open proposal or ask, parse short YES/NO, stamp the intro. Only the gateway writes those stamps | After 1. Can be built on seed intros |
| 6 | `send_ask`. iMessage in that person's thread, X DM via Composio from the user's account, or a draft the user sends. One open ask per person. Requires the YES rules below | After 5 |
| 7 | `open_intro`. Linq group when everyone is a user, otherwise a forward blurb. On expire or NO, offer the next proposed intro | After 6 |
| 8 | First text. Ask for Instagram and X handles and start Davies's network scrape (his task 4) | After 1. The job can be a stub |
| 9 | Account connects. X via Composio's branded page, export upload, Stan connect, stored in `accounts` | After 1. The pages can store a row before the OAuth apps exist |

Real storage waits on Davies's task 1. Everything else runs on stubs.

## Approval, enforced by you

Short replies only: yes, y, yeah, sure, 👍 / no, n, nah, pass. Longer text goes to the agent, which asks for a clear YES.

| Action | Requires |
| --- | --- |
| Ask the friend | `user_yes_at` |
| Ask the target | `user_yes_at`, and `friend_answer = yes` on a friend path |
| Open a group | YES from everyone in the group |
| X DM from the user's account | The user's YES to that specific message |

A person has at most one open ask. A new ask for someone who already has one waits. Route a reply with the query in the data model doc: one `asking_friend` or `asking_target` intro for that sender.

Lifecycle you drive: `proposed` (Luke inserts these) → `approved` on the user's YES → `asking_friend` or `asking_target` from `send_ask` → `connected` from `open_intro`, or `declined` / `expired`. On decline or expiry, offer the next `proposed` intro for that request.

## What to do before the others land

**Tool types first.** Put them in `lib/tools/types.ts` and agree them on day one. Suggested shapes, matching the data model:

```ts
search_people({ query: string, filters?: { city?: string, followers_min?: number, followers_max?: number, posted_within_days?: number } })
  -> { people: Person[] }

lookup_person({ name?: string, handle?: string, org?: string, role?: string })
  -> { people: Person[] }

my_network({ filter?: { city?: string, platform?: string } })
  -> { people: Person[] }

find_paths({ target_ids: string[] })
  -> { intros: Array<{ intro_id: string, friend_id: string | null, target_id: string, score: number, reason: string }> }

load_event({ url?: string, images?: string[] })
  -> { event_id: string, title: string, attendee_ids: string[] }

read_logged_in_page({ site: string, playbook: "get_mutuals_linkedin" | "read_guest_list" | "followed_by" })
  -> { ok: false, reason: "not_connected" } // until Kernel exists

get_offerings()
  -> { offerings: Array<{ id: string, title: string, type: string, price_cents: number, url: string }> }

send_ask({ intro_id: string, to: "friend" | "target", draft: string })
  -> { channel: "imessage" | "x_dm" | "manual", sent: boolean }

open_intro({ intro_id: string })
  -> { channel: "imessage" | "manual", chat_id: string | null }

record_outcome({ intro_id: string, outcome: "connected" | "declined" })
  -> { ok: true }
```

No tool takes a user id. The server adds the sender. Stubs read a fixture with the same columns as `people`, `handles`, `follows`, `connections`, and `intros`. Include the scripted path: Priya knows @glambyjess, they follow each other.

**Webhook second.** Verify Linq's `message.received` signature, dedupe on `linq_message_id`, upsert `users` by E.164 phone (and a `people` row, because users are people), upsert `chats` on `linq_chat_id`, insert `messages`, and echo a reply with `POST /v3/messages`. Ignore group chats. Return 200 within 10 seconds.

That echo is task 1 done. Tasks 5 through 8 hang off the same route: if the body is a short YES/NO, stamp and return; otherwise call the agent.

## Leave to the others

- Schema, seed, scrapers, `search_people`, `lookup_person`, `my_network`, `load_event`, export parsing: Davies.
- Ranking math, `find_paths` body, request parsing into `requests.goal`, the four drafts, the system prompt, Stan, availability: Luke.
- You call `find_paths` and send Luke's draft. You do not score paths or write the pitch.

## Done

A first text creates the user and asks for their handles. A collab text on seed data gets "Ask Priya?". YES stamps `user_yes_at` and texts Priya in her thread. Her YES, then Jess's YES, opens a Linq group. A NO or three silent days offers the next proposed intro. Every tool call is a row in `tool_calls`.
