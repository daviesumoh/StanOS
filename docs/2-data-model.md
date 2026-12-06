# StanOS: Data Model

Supabase Postgres. Related docs: [Product and architecture](1-product-and-architecture.md) · [Agent and ranking](3-agent-and-ranking.md)

## Organization

- **Shared public cache:** `people`, `handles`, `follows`, and `following_scrapes` hold only public facts, such as profiles and who follows whom. They have no owner and are reused across all users.
- **Private data:** everything else belongs to one user. A row carries `user_id` directly or belongs to a user through its chat. Where one user's row points at another (an intro's request and group chat, a tool call's request, a sale's intro), a composite foreign key on `(id, user_id)` makes both rows belong to the same user.
- **Users are people.** Every StanOS user has a row in `people`, so the same queries work whether a friend or target is a user or not.
- **Server-only access.** Only the server reads and writes the database. RLS is enabled with no client policies. The tool layer adds the sender's `user_id` to every query, and the model never supplies it.

The key split: every private tie runs from the user to someone they know, so it is one row in `connections`. Ties between two other people, such as friend to target, come from public following lists in `follows`.

## Entity relationships

```mermaid
erDiagram
    people ||--o{ handles : "has"
    people ||--o{ follows : "follows / followed by"
    people ||--o{ following_scrapes : "following list scraped"
    people ||--o| users : "is"
    users ||--o{ accounts : "connects"
    users ||--o{ connections : "knows"
    people ||--o{ connections : "known as"
    users ||--o{ requests : "asks"
    requests ||--o{ intros : "produces"
    people ||--o{ intros : "friend / target"
    intros ||--o| chats : "group"
    users ||--o{ chats : "thread"
    chats ||--o{ messages : "contains"
    users ||--o{ events : "loads"
    users ||--o{ offerings : "sells"
    users ||--o{ sales : "sold"
    intros ||--o{ sales : "credited to"
    users ||--o{ tool_calls : "logged"
    users ||--o{ jobs : "scheduled for"
    users ||--o{ feedback : "rates replies"
```

`cache_entries` and `webhook_deliveries` reference no other table, so the diagram leaves them out.

## Tables

### Shared

**`people`**: one row per real person, public facts only.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| name | text | |
| bio | text | |
| city | text | |
| org | text | Current company, if known |
| role | text | |
| refreshed_at | timestamptz | Profiles refresh every few weeks |
| created_at | timestamptz | |

**`handles`**: links each person's accounts across platforms.

| Column | Type | Notes |
| --- | --- | --- |
| platform | text | `instagram`, `x`, `linkedin`, `tiktok`, `facebook`, `snapchat`, `telegram`, `whatsapp`, `discord`, `bluesky`, `github`, `mastodon`, `youtube`, `threads`, `luma` |
| handle | text | Lowercased |
| person_id | uuid fk → people | |
| platform_user_id | text, null | The platform's own id. Usernames change and this doesn't. Most exports give only usernames, so it can be null; the X archive gives only ids, so those rows wait for a lookup to fill `handle` |
| followers | int | Audience on this platform |
| url | text | |
| verified_at | timestamptz, null | Set when the handle came from the person's own sign-in (X, Instagram Business or Creator), so it is proven theirs. Null for a typed or scraped handle. Requires `platform_user_id` |
| updated_at | timestamptz | |

Primary key `(platform, handle)`. A handle always resolves to one person. `(platform, platform_user_id)` is unique when set, so a renamed account updates its row instead of creating a second person.

**`follows`**: scraped following lists.

| Column | Type | Notes |
| --- | --- | --- |
| follower_id | uuid fk → people | |
| followed_id | uuid fk → people | |
| platform | text | |
| seen_at | timestamptz | Last scrape that saw this follow |

Primary key `(follower_id, followed_id, platform)`. Index on `followed_id`.

**`following_scrapes`**: when each following list was last scraped, and whether completely. A missing row in `follows` means "doesn't follow" only when the follower's list was scraped completely; scrapers can stop at a page or a rate limit.

| Column | Type | Notes |
| --- | --- | --- |
| person_id | uuid fk → people | Whose following list |
| platform | text | |
| scraped_at | timestamptz | |
| complete | bool | The scrape reached the end of the list |
| row_count | int | Follows written by the scrape |

Primary key `(person_id, platform)`.

### Per user

**`users`**: a StanOS user. Every user has at least one way StanOS reaches them: `phone`, `imessage_email`, `x_user_id` or `web_token`. The app names a user by one string (`+1…`, `a@icloud.com`, `x:<id>`, `web:<token>`), mapped to these columns by `lib/db/user-address.ts`.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| person_id | uuid fk → people, unique | |
| phone | text, null, unique | E.164; taken from the first iMessage or text |
| imessage_email | text, null, unique | Lowercased Apple ID email, for an iMessage sender with no number |
| x_user_id | text, null, unique | Digits; for a user who DMs @stanos__ on X |
| web_token | text, null, unique | 32 hex characters; for a web card sign-up, whom StanOS never texts |
| name | text | |
| city | text | |
| email | text, null, unique | Lowercased. Web sign-up and the iMessage sign-up both ask for it (`lib/auth/signup-turn.ts`). Distinct from `imessage_email`, which is an Apple ID handle |
| password_salt, password_hash | text, null | Set together, by "web login" or the web form. Never collected as a normal sign-up text, because it would sit in the chat |
| socials_skipped | bool | True when sign-up finished with SKIP instead of handles |
| intents | text[] | Any of `intros`, `collabs`, `sales`, `events`; empty by default |
| note | text, null | What the user wants, in their words; at most 1000 characters |
| onboarded | bool | False until sign-up is finished |
| created_at | timestamptz | |

**`accounts`**: services a user has connected.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid fk → users | |
| provider | text | `x`, `instagram`, `linkedin`, `gmail`, `stan`, `google_calendar`, `luma_host`, `eventbrite`, `browser:luma`, `outlook`, `contacts`; `gmail:<id>`, `google_calendar:<id>`, and `outlook:<id>`, one row per connected account; `ics:<hash>` for an Apple Calendar link; `import:<kind>` for an uploaded export. The check constraint also allows `kernel:luma`, `kernel:linkedin`, and `kernel:instagram`. Nothing in the server writes those rows, and `read_logged_in_page` does not use them |
| external_id | text | Composio connection id, or the Stan store URL. The kernel profile id this column was designed for is unused |
| status | text | `active`, `expired` (the provider stopped honouring the sign-in; ask the user to reconnect), `revoked` |
| connected_at | timestamptz | |

Primary key `(user_id, provider)`. Since the account id is part of the provider, a user can connect several Gmail, Google Calendar or Outlook accounts.

**`connections`**: one row per person the user knows, combining every source.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid fk → users | |
| person_id | uuid fk → people | |
| i_follow | bool | User follows them on any platform |
| follows_me | bool | They follow the user on any platform |
| dm_count | int | One-to-one messages, from any export (Instagram, Facebook, LinkedIn, X, TikTok, Snapchat, Telegram, WhatsApp, Discord) |
| last_dm_at | timestamptz | |
| comment_count | int | Comments either way |
| like_count | int | |
| phone | text | From contacts, if known |
| emails | text[] | Up to 10 lowercase addresses the user has for them, from contacts or Gmail; used to send an intro by email |
| met_count | int | Past calendar meetings of 8 people or fewer |
| last_met_at | timestamptz, null | |
| email_count | int | Emails both ways; only people the user has written to |
| last_email_at | timestamptz, null | |
| connected_on | timestamptz, null | When the platform says they connected (LinkedIn, Facebook, Snapchat) |
| topics | text[] | Up to 6 tags for what the user talks about with them, from a read of the user's texts; tags only, never message text |
| label | text, null | How the user knows them, e.g. "college roommate"; at most 30 characters |
| sources | text[] | `ig_scrape`, `x_scrape`, `ig_export`, `linkedin`, `contacts`, `manual`, `fb_export`, `calendar`, `gmail`, `x_export`, `tiktok_export`, `snapchat_export`, `telegram_export`, `whatsapp_export`, `discord_export`, `bluesky`, `github`, `mastodon`, `event`, `screenshot`, `browser`, `phone_contacts` (contacts shared by text; "disconnect contacts" removes these), `imessage` (people the user messages) |
| updated_at | timestamptz | |

Primary key `(user_id, person_id)`. Index on `person_id`, and on `phone` where set, so a saved import can match a person by phone. A number matches a StanOS user's own phone or one of the importing user's own contacts, never another user's contact card, which may tie the number to handles only that user knows.

`topics`, `label`, `phone` and `emails` are private to the user: a contact card's number or address stays on the tie, never in the shared `handles` table. Saving again adds new addresses after the saved ones. `paths_to` doesn't return them, so a friend's tie never shows another user what the two of them talk about. A newer read of the texts replaces both; an import without them keeps the saved ones.

**`requests`**: what the user asked for.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid fk → users | |
| text | text | The original message |
| goal | jsonb | Parsed: target criteria or named targets, purpose, event_id, offering_id |
| status | text | `open`, `done`, `cancelled` |
| created_at | timestamptz | |

**`intros`**: one path to one target, from suggestion to outcome.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| request_id | uuid fk → requests | |
| user_id | uuid fk → users | |
| friend_id | uuid fk → people, null | Null for a direct path |
| target_id | uuid fk → people | |
| score | real | From ranking |
| reason | text | One line shown to the user |
| channel | text | `imessage`, `x_dm`, `manual` |
| status | text | See lifecycle below |
| draft | text | The message for the current ask, kept so a queued ask goes out as approved |
| user_yes_at | timestamptz | |
| friend_asked_at | timestamptz | |
| friend_answer | text | `yes`, `no`, null |
| target_asked_at | timestamptz | |
| target_answer | text | `yes`, `no`, null |
| chat_id | uuid fk → chats, null | The group, once opened |
| link_code | text, unique | Tracked link for Stan sales |
| link_clicks | int | Clicks on the tracked link |
| awaiting_id | uuid, generated | Who the intro is waiting on; see below |
| signals | jsonb, null | Ranking factors at proposal time: `user_friend` and `friend_target` (whole points, 1 to 4), `availability` (0 to 1) and `yes_rate` (0 to 1). Used to fit the point values to outcomes. Null for intros not proposed by ranking |
| relay | text, null | `queued`, `pending`, `told`, `kept`: the friend's choice about telling the requester after the target declined or went quiet (one hop) |
| relay_reason | text, null | `declined`, `expired`, `never_sent`, so a retried prompt says the right thing |
| waiting_since | timestamptz, null | When a `waiting_target` intro started waiting; its expiry counts from here |
| created_at | timestamptz | |

`awaiting_id` is generated from the status: the friend while `asking_friend`, the target while `asking_target`, otherwise null. A unique index on it means a person has at most one open ask across both roles, even when two senders race.

**`chats`**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| linq_chat_id | text, unique | |
| kind | text | `dm` (one user and StanOS) or `group` |
| user_id | uuid fk → users | The user in a `dm` (one per user); for a `group`, the user whose request it was, so deleting that user deletes the group record |
| created_at | timestamptz | |

A group chat is found from its intro through `intros.chat_id`.

**`messages`**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| chat_id | uuid fk → chats | |
| sender_id | uuid fk → people, null | Null when StanOS sent it |
| direction | text | `in`, `out` |
| body | text | |
| attachments | jsonb | Images, voice notes, contact cards |
| intro_id | uuid fk → intros, null | Set on proposals and asks, so a reply can be matched |
| linq_message_id | text, unique | Makes webhook retries safe |
| created_at | timestamptz | |

**`events`**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid fk → users | |
| url | text | |
| title | text | |
| starts_at | timestamptz | |
| attendee_ids | uuid[] | People on the guest list |
| delete_after | timestamptz | The day after the event |

**`offerings`**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid fk → users | |
| title | text | |
| type | text | Course, product, booking, membership |
| price_cents | int | |
| currency | text | |
| url | text | |
| source | text | `stan` or `store_page` |
| updated_at | timestamptz | |

**`sales`**: one row per store order, so a retried sale webhook can't thank a friend twice.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid fk → users | The seller |
| intro_id | uuid fk → intros, null | Set when the sale came through an intro's link |
| order_id | text | Unique per user |
| amount_cents | int | |
| currency | text | |
| sold_at | timestamptz | |

**`jobs`**: work the job runner does later: scrapes, slow tools, reminders.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| kind | text | `scrape`, `slow_tool`, `reminder` |
| user_id | uuid fk → users | Who gets the result |
| run_at | timestamptz | Not before this time |
| payload | jsonb | Kind-specific input |
| done_at | timestamptz, null | Null until finished |
| created_at | timestamptz | |

Partial index on `run_at` for unfinished jobs, so finding due work stays cheap.

**`webhook_deliveries`**: Linq delivery ids already handled. Inserting the id claims the delivery, so a retried webhook is processed once even across server instances. Primary key `delivery_id`, plus `received_at`.

**`tool_calls`**: what StanOS looked at and sent for each user.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid fk → users | |
| request_id | uuid fk → requests, null | |
| tool | text | |
| input | jsonb | |
| site | text, null | For logged-in reads |
| created_at | timestamptz | |

**`feedback`**: a user's tapback or "feedback: …" on a StanOS reply, for evals and for the agent's per-user instructions (`lib/feedback.ts`).

| Column | Type | Notes |
| --- | --- | --- |
| id | bigint pk | |
| user_id | uuid fk → users | Deleting the user deletes their feedback |
| at | timestamptz | |
| rating | text, null | `good`, `bad`, `unclear`, `funny`; null for a reaction with no rating |
| reaction | text, null | Linq's reaction type, e.g. `dislike` |
| reply | text, null | The StanOS reply the feedback is on |
| asked | text, null | The user's message that reply answered |
| comment | text, null | Why, at most 500 characters |

It quotes the user's conversation, so it is private to them like `messages`. Saving an entry identical to one already saved adds nothing, so a retried save keeps one row. Feedback from a user who isn't in `users` is refused and logged; until the store moves to Postgres (#66), a user only `store.json` knows is one. Indexes on `(user_id, at)` and `at`.

**`cache_entries`**: the app's key-value cache (`lib/cache.ts`), with an optional expiry. Besides real caches it holds state that must survive a restart: cards, intro hand-offs, opt-ins, sign-in attempts, and @StanOS's own X access and refresh tokens (`x-auth`), which only the server can read like every table here. With `STANOS_STORE=postgres` the server loads every live entry at startup and saves each change a moment later. Primary key `(namespace, key)`; a namespace is a lowercase name with at most one colon part (`gmail:headers`); `value` is jsonb and never null, since a cleared key is deleted. Partial index on `expires_at` for removing expired rows.

## Intro lifecycle

```mermaid
stateDiagram-v2
    [*] --> proposed: find_paths
    proposed --> approved: user YES
    proposed --> reviewing: user PREVIEW (optional)
    reviewing --> reviewing: user feedback (draft revised)
    reviewing --> approved: user SEND
    reviewing --> skipped: user cancels
    proposed --> skipped: user picks another
    approved --> asking_friend: send_ask (friend)
    approved --> asking_target: send_ask (direct path)
    asking_friend --> asking_target: friend YES, target is a user
    asking_friend --> waiting_target: friend YES, target has an open ask
    waiting_target --> asking_target: target's open ask closes
    waiting_target --> expired: 3 days
    asking_friend --> connected: friend YES, forward blurb
    asking_target --> connected: target YES, group opened
    asking_friend --> declined: NO
    asking_target --> declined: NO
    asking_friend --> expired: 3 days, no reply
    asking_target --> expired: 3 days, no reply
    connected --> [*]
    declined --> [*]
    expired --> [*]
    skipped --> [*]
```

A `declined` or `expired` intro prompts StanOS to offer the next `proposed` intro for the same request. In `waiting_target` nobody has been asked yet, so `awaiting_id` is null and the intro doesn't count as an open ask.

## Key queries

**Paths to a target.** The database function `paths_to(user_id, target_id)` (in `supabase/migrations/`) returns each of the user's connections with a known tie to the target, with their tie signals:

| Column | Meaning |
| --- | --- |
| friend_id | A person the user knows |
| i_follow, follows_me, dm_count, last_dm_at | The user's tie to them, from `connections` |
| met_count, last_met_at, email_count, last_email_at | Meetings and emails with them, from `connections` |
| in_contacts | True when `contacts` or `phone_contacts` is one of the connection's `sources` |
| target_follows_friend | True if a follow row exists; false only if the target's following list was scraped completely; otherwise null (unknown) |
| friend_follows_target | Same, using the friend's following list |

A scrape that stopped early proves nothing about the rows it didn't reach, so ranking should treat null as unknown, not as no tie. The user's own person is never returned. Only the server can call it.

**Routing a reply.** A person has at most one open ask at a time, so a reply from them matches exactly one intro:

```sql
select * from intros
where awaiting_id = :sender;
```

A user's YES to a proposal applies to the `intro_id` on the latest outbound message in their thread.

**Friend availability.** Counted across all users, so no one is asked too often. Open asks and the last ask count the person as friend or as target, since a person has at most one open ask; the yes rate counts only their answers as a friend:

```sql
select count(*) filter (where (friend_id = :person and status = 'asking_friend')
                           or (target_id = :person and status = 'asking_target')) as open_asks,
       greatest(max(friend_asked_at) filter (where friend_id = :person),
                max(target_asked_at) filter (where target_id = :person)) as last_asked_at,
       count(*) filter (where friend_id = :person and friend_answer = 'yes') as yes_count,
       count(*) filter (where friend_id = :person and friend_answer is not null) as answered_count
from intros
where friend_id = :person or target_id = :person;
```

## Retention

| Data | Kept |
| --- | --- |
| Public profiles (`people`, `handles`) | Refreshed every few weeks |
| Following lists (`follows`) | Refreshed when a target is ranked again |
| Event guest lists | Deleted at `delete_after` |
| Uploaded exports | Deleted from Storage once parsed into `connections` |
| `jobs` | Kept while the account exists; deleting a user deletes them |
| `webhook_deliveries` | Kept; nothing prunes them yet |
| `messages`, `intros`, `sales`, `tool_calls`, `feedback` | Kept while the account exists; deleting a user deletes them |
| `cache_entries` | Until `expires_at`, deleted at the next startup; entries with no expiry are kept until the app clears them |
