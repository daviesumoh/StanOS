# StanOS: Data Model

Supabase Postgres. Related docs: [Product and architecture](1-product-and-architecture.md) · [Agent and ranking](3-agent-and-ranking.md)

## Organization

- **Shared public cache:** `people`, `handles`, and `follows` hold only public facts, such as profiles and who follows whom. They have no owner and are reused across all users.
- **Private data:** everything else belongs to one user. A row carries `user_id` directly or belongs to a user through its chat or intro.
- **Users are people.** Every StanOS user has a row in `people`, so the same queries work whether a friend or target is a user or not.
- **Server-only access.** Only the server reads and writes the database. RLS is enabled with no client policies. The tool layer adds the sender's `user_id` to every query, and the model never supplies it.

The key split: every private tie runs from the user to someone they know, so it is one row in `connections`. Ties between two other people, such as friend to target, come from public following lists in `follows`.

## Entity relationships

```mermaid
erDiagram
    people ||--o{ handles : "has"
    people ||--o{ follows : "follows / followed by"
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
    users ||--o{ tool_calls : "logged"
```

## Tables

### Shared

**`people`**: one row per real person, public facts only.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| name | text | |
| bio | text | |
| city | text | |
| followers | int | Largest audience across platforms |
| org | text | Current company, if known |
| role | text | |
| refreshed_at | timestamptz | Profiles refresh every few weeks |

**`handles`**: links each person's accounts across platforms.

| Column | Type | Notes |
| --- | --- | --- |
| platform | text | `instagram`, `x`, `linkedin`, `tiktok` |
| handle | text | Lowercased |
| person_id | uuid fk → people | |
| url | text | |

Primary key `(platform, handle)`. A handle always resolves to one person.

**`follows`**: scraped following lists.

| Column | Type | Notes |
| --- | --- | --- |
| follower_id | uuid fk → people | |
| followed_id | uuid fk → people | |
| platform | text | |
| seen_at | timestamptz | Last scrape that saw this follow |

Primary key `(follower_id, followed_id, platform)`. Index on `followed_id`.

### Per user

**`users`**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| person_id | uuid fk → people, unique | |
| phone | text, unique | E.164; taken from the first iMessage |
| name | text | |
| city | text | |
| created_at | timestamptz | |

**`accounts`**: services a user has connected.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid fk → users | |
| provider | text | `x`, `gmail`, `stan`, `kernel:luma`, `kernel:linkedin`, `kernel:instagram` |
| external_id | text | Composio connection id, Stan account id, or Kernel profile id |
| status | text | `active`, `revoked` |
| connected_at | timestamptz | |

Primary key `(user_id, provider)`.

**`connections`**: one row per person the user knows, combining every source.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid fk → users | |
| person_id | uuid fk → people | |
| i_follow | bool | User follows them on any platform |
| follows_me | bool | They follow the user on any platform |
| dm_count | int | From the Instagram export |
| last_dm_at | timestamptz | |
| comment_count | int | Comments either way |
| like_count | int | |
| phone | text | From contacts, if known |
| sources | text[] | `ig_scrape`, `x_scrape`, `ig_export`, `linkedin`, `contacts`, `manual` |
| updated_at | timestamptz | |

Primary key `(user_id, person_id)`. Index on `person_id`.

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
| user_yes_at | timestamptz | |
| friend_asked_at | timestamptz | |
| friend_answer | text | `yes`, `no`, null |
| target_asked_at | timestamptz | |
| target_answer | text | `yes`, `no`, null |
| chat_id | uuid fk → chats, null | The group, once opened |
| link_code | text, unique | Tracked link for Stan sales |
| signals | jsonb | Ranking factors at proposal time: `user_friend`, `friend_target`, `availability`, `yes_rate`. Used to fit the point values to outcomes |
| created_at | timestamptz | |

Index on `(friend_id, status)` and `(target_id, status)`.

**`chats`**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| linq_chat_id | text, unique | |
| kind | text | `dm` (one user and StanOS) or `group` |
| user_id | uuid fk → users, null | Set for `dm` |
| intro_id | uuid fk → intros, null | Set for `group` |
| created_at | timestamptz | |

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

## Intro lifecycle

```mermaid
stateDiagram-v2
    [*] --> proposed: find_paths
    proposed --> approved: user YES
    proposed --> skipped: user picks another
    approved --> asking_friend: send_ask (friend)
    approved --> asking_target: send_ask (direct path)
    asking_friend --> asking_target: friend YES, target is a user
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

A `declined` or `expired` intro prompts StanOS to offer the next `proposed` intro for the same request.

## Key queries

**Paths to a target.** Which of the user's connections are linked to the target, and how strongly:

```sql
select c.person_id as friend_id,
       c.i_follow, c.follows_me, c.dm_count, c.last_dm_at,
       exists (select 1 from follows f
               where f.follower_id = :target and f.followed_id = c.person_id) as target_follows_friend,
       exists (select 1 from follows f
               where f.follower_id = c.person_id and f.followed_id = :target) as friend_follows_target
from connections c
where c.user_id = :user
  and exists (select 1 from follows f
              where (f.follower_id = :target and f.followed_id = c.person_id)
                 or (f.follower_id = c.person_id and f.followed_id = :target));
```

**Routing a reply.** A person has at most one open ask at a time, so a reply from them matches exactly one intro:

```sql
select * from intros
where (status = 'asking_friend' and friend_id = :sender and friend_answer is null)
   or (status = 'asking_target' and target_id = :sender and target_answer is null)
limit 1;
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
| `messages`, `intros`, `tool_calls` | Kept while the account exists |
