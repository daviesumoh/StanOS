# 6. Data and intelligence

How StanOS could turn the accounts people connect into a picture of who they know, and how close they are. Also how it would use that picture to rank, match, brief, and remember.

**This is a proposal, not a description of the server.** The sources section reports API tests run on 5 and 6 December 2026. The `observations` table, the engagement score, SocialCrawl, Exa, and Kernel are not what the running agent calls.

What ships today:

- Identity joins on the same handle on one platform, the same email, or the same phone, and then on the same full name (`lib/ingest/merge.ts`). Two independent signals are not required. Full name is a weak join.
- Ranking uses follows, DMs, meetings, email counts, contacts, and whether an earlier intro connected (`lib/ranking/rank.ts`). It does not score replies, quotes, or likes.
- Search is keywords or a local MiniLM embedding. There is no Exa or SocialCrawl client in the repo.
- `read_logged_in_page` is a stub. Kernel is not connected.
- The shared public follow graph, private ties scoped to their owner, double opt-in, and outcome fields on `intros` do exist. See [Agent and ranking](3-agent-and-ranking.md) and [Ingestion](4-ingestion.md).

Related docs: [Data model](2-data-model.md) · [Agent and ranking](3-agent-and-ranking.md) · [Ingestion](4-ingestion.md)

## What makes this more than a connector app

A connector app reads your Gmail or Instagram and lets a model answer questions about it, one account at a time. Four things StanOS does need data no single connector has.

1. **One person across platforms, when the evidence allows it.** The same human can appear as an Instagram handle, an X account, an email address, and a phone number. The proposal is to join these into one `people` row only when two independent signals agree (see Identity resolution). Today one signal is enough, including a shared full name. A wrong join would text the wrong person, which is why the bar should be higher than it is.
2. **How close you are, from what you do in public.** The proposal scores tie strength from public engagement: replies, comments, mentions, reposts, and likes, weighted by recency. Today the score uses follows, DM counts, meetings, and email counts. Private message text is not a ranking feature either way. The reason line still must not reveal another user's mail or calendar (see [Agent and ranking](3-agent-and-ranking.md)).
3. **A graph shared across users.** Public facts, such as who follows whom and who works where, sit in one cache that every user's requests use. Each new user adds their public edges, and as a StanOS user they become a friend StanOS can ask directly. A path for user A can run through user B. Only B's own YES moves it forward, and A never sees B's private ties.
4. **Outcomes it learns from.** Every ask ends as yes, no, or no reply, and every intro ends connected or not. A connector app never sees those labels. They tune ranking and pick which kind of ask to send.

On top of that, StanOS acts and doesn't only answer. It runs the double opt-in over iMessage and X DM (doc 3, Approval).

## Pipeline

```mermaid
flowchart LR
    subgraph Connect
      C1["Composio sign-ins<br/>X, Instagram, Google"]
      C2["Public data<br/>SocialCrawl, Apify"]
      C3["Exports<br/>IG zip, LinkedIn CSV,<br/>contacts"]
      C4["Kernel<br/>mutuals, guest lists"]
    end
    C1 & C2 & C3 & C4 --> O["observations<br/>raw responses, source,<br/>fetched_at, cost"]
    O --> R["Resolve<br/>handle, platform id,<br/>email, phone → person"]
    R --> G["Graph<br/>follows, engagements,<br/>connections, interactions,<br/>affiliations"]
    R --> P["Profiles<br/>handles, people,<br/>embeddings, briefs"]
    G & P --> D["Decide<br/>find_paths, rank,<br/>match_people"]
    D --> A["Act<br/>asks over iMessage / X DM,<br/>YES gates"]
    A --> L["Learn<br/>intro outcomes,<br/>user_memory"]
    L --> D
```

**The rule: collect once, derive many times.**
- **Fetchers write raw results to `observations` and nothing else.** One job then turns observations into rows in the graph and profile tables.
- **Ranking, matching and briefs read only the derived tables.** They never call an API, so a request costs nothing beyond the enrichment it explicitly asks for.
- **Observations are kept 30 days,** so a bug in derivation can be fixed and replayed without paying for the data again.

## Identity resolution

This is the hardest part of the design. Today `lib/ingest/merge.ts` joins records that share a handle on the same platform, an email or a phone, and then joins records with the same full name. Email and phone link a contact to their Gmail and calendar records. They rarely link to a social account, so today an Instagram account and an X account are joined only by full name.

What can link one person's accounts, strongest first:

| Signal | Where it comes from | Strength | Public or private | Tested |
| --- | --- | --- | --- | --- |
| Same platform id or handle | Any two sources on one platform | Proof | Public | Yes, used today |
| Same email or phone | Contacts, Google, LinkedIn export, iMessage sender | Proof | Private | Yes, used today |
| A profile links to the other account | X profile `url` and bio links; Instagram bio link | Proof | Public | Checked on 14 X accounts: none linked to Instagram |
| The same personal website on both profiles | X profile `url`; Instagram bio link | Strong | Public | 10 of the 14 X accounts link a personal site. The Instagram side is not checked yet |
| A contact card listing social profiles | Phone and Google contacts | Strong | Private | No |
| A cross-platform lookup service | SocialCrawl `prism/find-accounts` (6 credits a call) | Strong, if accurate | Public | No |
| Same handle on both platforms | Two following lists | Weak: common handles collide | Public | No |
| Same full name | Any two sources | Weak | Public | Yes, used today |
| The user confirmed it | The confirm question below | Proof | Private | No |

**Rules:**
- **Joining on its own:** one proof signal, or two strong or weak signals from independent sources, joins two records.
- **One weak signal:** it is stored as a candidate pair (`person_id`, `other_id`, `signals`, `score`). A candidate can rank a path, but StanOS never messages someone because of it.
- **When a candidate decides the path:** if a candidate pair is the only thing linking a proposed path, StanOS asks the user to confirm ("Is @jess_ig on Instagram the same Jess as @jess on X?"). The answer is saved as a proof signal.
- **Undoing a join:** every join records its signals, so a wrong one can be split again.
- **Private evidence stays with its owner.** A signal is private when it came from one user's data: their contacts, email, uploads, or their answer to the confirm question. A join or candidate that needs a private signal is stored with that user's `user_id` and used only in that user's own paths, ranking and prompts. It never merges rows in the shared `people` table. Otherwise, if Alice's contacts tied a public profile to someone's private second account, Bob's path search or confirm question could reveal the tie. Only links made from public signals alone are shared and merge `people` for everyone. One exception: a user's own accounts, proved by their own sign-ins, are joined for everyone, because the person is vouching for themselves.

## Engagement, not DMs

Paths and ranking use public engagement, not private messages:
- **Anyone can see it.** It shows how people relate in public, so a person isn't surprised that it counts.
- **It works in both directions,** and between two people who aren't users. Whether a target comments on a friend's posts can be read from public posts. A DM between them never can.
- **DMs are fragile.** X DMs moved to encrypted X Chat can't be read (#60), and Instagram's messaging API is meant for business replies, not mapping relationships.

DM counts from a user's own data export (already parsed) can still be kept for the private half of a person brief ("you message Jess often"). They are never used in paths, ranking or reason lines. StanOS never sends from a user's account; asks come from StanOS's own iMessage line or @stanos__.

| Engagement | Direction | Where it comes from | Tested |
| --- | --- | --- | --- |
| The user replied to, quoted, reposted or mentioned someone on X | user → person | The user's own posts, `GET /2/users/:id/tweets` with referenced posts and mentions (user's X sign-in, `tweet.read`) | Yes: each post says whether it's a reply, quote or repost, and of whom |
| Someone replied to or mentioned the user on X | person → user | `GET /2/users/:id/mentions` (user's X sign-in) | Yes: 13 mentions from 12 people, going back to 2017. Replies auto-mention everyone in a thread, so count the author, not every name mentioned |
| The user liked someone's posts on X | user → person | `GET /2/users/:id/liked_tweets` (needs `like.read`) | Yes: each liked post with its author. No date of the like, so the post's date stands in for recency |
| Someone reposted or quoted the user's post on X | person → user | `GET /2/tweets/:id/retweeted_by` and `/quote_tweets`, one call per post | Yes, on a friend's post: reposts listed in full. A quote from a private account or a deleted post is left out, so lists can be shorter than the post's counts |
| Someone liked the user's post on X | person → user | `GET /2/tweets/:id/liking_users`, one call per post | Only for the signed-in user's own posts. X made likes private in 2024: the same call on a friend's post with 40 likes returned no one |
| Someone commented on the user's Instagram posts | person → user | Composio Instagram, comments on the user's media (Business and Creator accounts) | No |
| The user commented on or liked someone's Instagram posts | user → person | Instagram export only (`comment_count`, `like_count` today); the API doesn't give it | Yes, export parser |
| A target comments on, replies to, quotes or reposts a friend's posts | target → friend | Public posts: X replies, quotes and reposts of the friend's posts; SocialCrawl post comments on Instagram. On X, likes only when the friend connected X to StanOS: X shows a post's likers to its author alone | Reposts on X, yes. The rest, no |

Count the rows returned, never a post's totals: the totals include people the API won't name.

**When engagement is fetched.** Not at sign-up. Once a request has candidate paths, `find_paths` checks friend → target engagement for the top 3 routes only (built; doc 3 has the scores): one SocialCrawl search of the target's posts naming the friend (`twitter/search/tweets`, 1 credit), and, when the friend connected X, the friend's own last 5 posts read as them, likes included. Results go to `engagements` and each read is reused for 30 days (`interaction_reads`). User → friend engagement isn't fetched yet.

**What isn't fetched.** Likes on anyone else's posts: X doesn't show them. The X API stays for sending as @stanos__.

## Sources, tested

Each source does one job. "Tested" means a real call was made on 5 or 6 December 2026, on a team member's account or a public profile.

| Source | What it gives StanOS | Limits found | Cost | Status |
| --- | --- | --- | --- | --- |
| **X, via Composio** (StanOS's own X app) | Who the user follows, as full profile rows. The user's posts and mentions (engagement). DM read and send also work, but StanOS doesn't use them. | The classic DM API returns only the last 30 days, and nothing from conversations X has moved to encrypted X Chat (#60). The test account's inbox came back empty, so X DM counts can't be relied on at sign-up. A DM to someone who doesn't follow the user can be refused, depending on their settings. | X bills per item returned; $0.01 per DM event (#53) | Tested: sign-in, following, DM read (empty), DM send |
| **Instagram, via Composio** | Comments on the user's posts (engagement). Profile and media. DM threads also readable, but not used. | Business and Creator accounts only. Sending only within 24 hours of the other person's last message. No following list. | Free | Tested: DMs, profile, send |
| **Google, via Composio** | Email and meeting counts per person, and contacts | Headers only, never message bodies | Free | In `lib/sync` (Luke) |
| **SocialCrawl** | Following lists for Instagram and X, profiles (with engagement rate and category), LinkedIn people search | No LinkedIn connections or mutuals | Instagram following: 5 credits a page (~50–75 rows). X: 1 credit a page. Profile: 1 credit. LinkedIn search: 10 credits per 10 people. About $0.003 a credit | Tested: matched 100% of Apify's rows on the same list |
| **Apify** | Instagram and X following lists | Slower. Profile scraper costs more ($2.60 per 1,000) | ~$0.0005 a row | In `lib/ingest/apify.ts` (Luke); keep as backup |
| **Exports** | Instagram comments, likes and DMs; LinkedIn connections with company and title; phone contacts | The user has to download and send a file | Free | Parsers in `lib/ingest` |
| **Kernel** | LinkedIn mutuals, Instagram "Followed by", Luma guest lists | A logged-in browser per user; slow | Per browser minute | Not tested; last resort, one target at a time |
| **Exa, Apollo** | Open-web people search; company and role lookup | Not tested | Not measured | Need `EXA_API_KEY`, `APOLLO_API_KEY` |

What was left out, and why:
- **Composio LinkedIn:** returns only the user's own profile.
- **Instagram business discovery:** the Instagram Login token is refused.
- **X following lists without the user signing in:** the user's own sign-in covers their list. For a target's list, SocialCrawl's 1 credit a page is cheaper.

## Spending only where it matters

A person moves up a tier only when the product is about to use them.

| Tier | What we hold | Triggered by | Cost per person |
| --- | --- | --- | --- |
| 0 | Handle and name from a list | Appears in anyone's following list or export | Free |
| 1 | Profile: bio, counts, location, category | Shown to a user as a candidate | 1 credit |
| 2 | Recent posts and topics, embedded | Proposed as a target | ~5 credits |
| 3 | Following list; engagement with the candidate friend; LinkedIn role; mutuals | A path to them is being ranked | 1–20 credits |

**Sign-up fetches only who the user follows.** That's from SocialCrawl, about 1 credit per ~67 accounts on X and 5 per ~60 on Instagram. Followers, posts, mentions and likes wait until a request needs them. Following and mutual follows are enough for the user's side of every path. Each following list is shared across users, so a person already fetched for one user costs nothing for the next.

The same data through the X API would cost about $12 per user. X charges $0.01 per account for following and follower lists, $0.005 per post and $0.001 per like. X also caps pay-per-use at 3 million post reads a month.

| | Cost |
| --- | --- |
| Sign-up, ~500 accounts followed on X | ~8 credits, about $0.03 |
| Sign-up, ~500 on Instagram as well | ~40 credits, about $0.12 |
| A request: the target's following list (if not saved) and engagement checks | ~3–20 credits, about $0.01–0.06 |
| 1,000 StanOS users making 5 requests each | roughly $80–$450 |

`api_usage` records every paid call. A per-user and a per-request cap are checked before each call, and a call over a cap is refused and logged, not retried.

## How each feature uses the data

### Ranking

Doc 3's formula stays: tie(user → friend) × tie(friend → target) × availability. What changes is where the ties come from:
- **user → friend** starts from the user's `connections` row (follow flags, contact, sources), then adds public engagement between them from `engagements` and private ties from `interactions`, with recency decay. Engagement in both directions counts most: replies, comments and mentions, then reposts and quotes, then the user's own likes. Meetings and email (headers only, doc 4) count as well. Then a mutual follow, then a one-way follow. DM counts are never read here. A friend with no interactions falls back to doc 3's follow points.
- **friend → target** comes from `follows` (now with a source per follow), public engagement between them (the target comments on or replies to the friend's posts), shared `affiliations` (same company or school), and past intros between them.
- **availability** is unchanged.

**Reason line.** It names the strongest real signal: "you reply to Jess's posts most weeks, and Priya comments on hers". Each signal in it comes from a row we can point to, never from the model.

**Learning.** Once there are outcomes, a logistic regression over the same signals replaces the hand-set points, refitted weekly.

### Paths

- **Direct:** the target is a StanOS user.
- **Two hops:** user → friend → target through `connections`, `follows` and `engagements`. This is `paths_to` today, plus engagement.
- **Shared context:** the friend and target share a company or school in `affiliations`. This is a weaker edge, used when there's no follow path.
- **Mutuals from Kernel:** only for the target being proposed, and only when the other paths are thin.

### Match (pgvector)

`person_embeddings` and `match_people` already exist: a 384-dimension embedding from a local model, so embeddings cost nothing. The proposal adds:
- **A second embedding per person,** built from their recent posts and topics (Tier 2), next to the profile one. Matching averages the two when both exist.
- **Requests embedded the same way.** "Toronto skincare creator, 20k–100k" becomes a vector search plus filters (city, follower range, platform) over people StanOS already knows. Only if that returns too few does it search outside, with SocialCrawl or Exa.
- **Look-alikes:** "more people like Priya" is a nearest-neighbour search on Priya's vector.
- **Users who should meet:** for each user, the other users closest to their goals, with a warm path between them.

### Person brief (the contact card)

Shown when StanOS proposes someone. Named "brief" because "card" already means the StanOS QR card (#45). The public half is the same kind of text as the walk-up brief sent after an intro connects (`lib/intros/brief.ts`, #61), so both should read from `person_briefs` instead of writing their own.

- **Public half (`person_briefs`, shared):**
  - who they are and what they post about;
  - audience size and location;
  - links.

  A model writes it from the profile and posts. It's stored with a hash of its inputs and rewritten only when they change.
- **Private half (computed on read, never stored):**
  - how this user knows them, from `connections`, `engagements`, `interactions` and `affiliations` ("you've replied to her 9 times since October; both worked at Shopify");
  - mutual friends;
  - your last interaction;
  - past intros involving them.

### Memory

`user_memory` holds what StanOS learns about each user:
- **preferences:** "prefers brand collabs to paid shoutouts";
- **avoid:** "don't ask Priya again";
- **goals:** "10 sponsor intros by March";
- **facts about people:** "Jess is moving to LA in January".

**Writing.** The agent saves a memory with a tool (`remember`). Each memory points to the message that taught it, so the user can ask "what do you know about me" and delete any of it.

**Reading.** The 8 memories closest to the current message are added to the agent's context.

**Effects on ranking and drafts.** An `avoid` memory removes that person from ranking. A `goal` memory shapes what proactive suggestions StanOS makes.

## Schema changes

These add to doc 2. Shared tables hold public facts only. Private tables carry `user_id`, and the tool layer scopes every query to the sender, as today.

**`observations`** (kept 30 days): raw API responses. Public scrapes are shared; anything from a user's sign-in or upload belongs to that user.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| source | text | `socialcrawl`, `apify`, `composio:x`, `composio:instagram`, `export`, `kernel` |
| kind | text | `following`, `profile`, `posts`, `comments`, `mentions`, `guest_list` |
| subject | text | `platform:handle` or platform id the call was about |
| user_id | uuid fk → users, null | Required when the data came from a user: their sign-in (`composio:*`), an upload (`export`) or a logged-in browser (`kernel`). Null only for public scrapes (`socialcrawl`, `apify`). A check constraint enforces this, and a private row is only ever read for its owner, so an uploaded export's participants and dates never reach the shared cache |
| payload | jsonb | The response, minus message text |
| credits | numeric | |
| fetched_at | timestamptz | |
| expires_at | timestamptz | |

Index on `(source, kind, subject, fetched_at desc)`, so a fresh public observation can be reused before calling again. Only rows with a null `user_id` are reused across users. This replaces `cache.json`.

**`follows`**: add `source text not null` and the source to the primary key: `(follower_id, followed_id, platform, source)`. A complete list from one source deletes only that source's rows. This is the exact fix for the second Codex finding on #48.

**`connections`** stays a table, as in doc 2: one row for everyone the user knows, including someone they only follow or only have as a contact, with the follow flags, the contact's phone and the sources. `saveImport` and `paths_to` keep using it unchanged. Ranking reads the counts below and joins them onto `connections`; it doesn't replace it.

**`engagements`** (shared): public engagement between any two people. A user is also a person, so one table covers user ↔ friend and friend ↔ target, including two people who aren't users.

| Column | Type | Notes |
| --- | --- | --- |
| from_person_id | uuid fk → people | Who engaged |
| to_person_id | uuid fk → people | Whose post or account it was about |
| platform | text | `x`, `instagram` |
| kind | text | `reply`, `comment`, `mention`, `quote`, `repost` |
| count | int | Rows counted, never a post's totals |
| first_at, last_at | timestamptz | Dates of the posts |
| source | text | `x_api` (built: `npm run x-engagements`), `socialcrawl`, `composio:x`, `composio:instagram` |
| fetched_at | timestamptz | Reused for 30 days |

Primary key `(from_person_id, to_person_id, platform, kind)`. Index on `to_person_id`. Only public engagement goes here: everything in it can be seen on the platform by anyone.

**`interactions`** (private): ties only the user can see, one row per user, person and channel.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid fk → users | |
| person_id | uuid fk → people | |
| channel | text | `like` (X likes are private to the liker; Instagram likes come from the export), `email`, `meeting`, `card_scan`, and `dm_export` (from an uploaded export; shown in the private brief, never used in ranking) |
| count | int | |
| first_at | timestamptz | |
| last_at | timestamptz | |
| direction | text | `from_user`, `to_user` or `both`; engagement that only ever goes one way is a weaker tie |
| source | text | Where it came from |

Primary key `(user_id, person_id, channel)`. Today's count columns on `connections` (`met_count`, `email_count` and so on) keep working; new writers add rows here, and the columns can move over one at a time.

**`affiliations`**: companies, schools and communities.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| person_id | uuid fk → people | |
| kind | text | `company`, `school`, `community`, `organization` (an X affiliate badge, which doesn't say which kind it is) |
| name | text | |
| key | text | Normalised name or platform id (LinkedIn company id), so two people at one company match |
| role | text, null | |
| starts_on, ends_on | date, null | |
| user_id | uuid fk → users, null | Null for a public fact (a LinkedIn job). Set when only that user's private data revealed it (their contacts' companies); such rows are used only in that user's own ranking. |
| source | text | |

Index on `(kind, key)`.

**`person_embeddings`**: add `kind` (`profile`, `content`) and make the primary key `(person_id, model, kind)`.

**`person_briefs`** (shared): `person_id` pk, `text`, `inputs_hash`, `model`, `written_at`.

**`user_memory`** (private): `id`, `user_id`, `kind` (`preference`, `avoid`, `goal`, `person_fact`), `text`, `person_id` (null), `embedding vector(384)`, `source_message_id`, `created_at`, `expires_at`. HNSW index on `embedding`, like `person_embeddings`.

**`api_usage`** (private): `id`, `user_id`, `request_id` (null), `provider`, `operation`, `units`, `cost_usd`, `at`. Per-user and per-request totals are summed from it before each paid call.

**`identity_links`** (shared or private): how two records were judged to be the same person. Columns: `person_id`, `other_id`, `user_id` (null), `signals` (jsonb list of signal, source and whether it is public), `score`, `status` (`joined`, `candidate`, `rejected`), `decided_at`. `user_id` is null only when every signal is public; a check constraint enforces this, and a row with a `user_id` is read only for that user. A shared `joined` row merges the two `people` rows; a private one is applied when that user's network is read, as an alias from one id to the other. A `joined` row records why a join happened, and a `rejected` row stops the same pair from being suggested again, for everyone if shared and for that user if private.

**`people`**: add `suppressed_at timestamptz`. When someone asks to be left out, StanOS stops fetching data about them and they never appear as a candidate.

### Privacy rules

- **No message text is stored,** only counts, times and who spoke last. Observations drop message text before they are saved.
- **Private rows never decide what another user sees.** That covers `connections`, `interactions`, private `observations`, user-scoped `affiliations`, private `identity_links` and `user_memory`. They can decide whom StanOS asks, because that person answers for themselves. This settles doc 3's open question 1, if the team agrees.
- **Users can see and delete their own data:** connected sites, memories, and the data that came from their sign-ins.

## Demo: "connect once, StanOS already knows your world"

A connector-app demo would show "ask about your inbox". This one shows that StanOS understands relationships across platforms and acts on them with consent. It runs with the three of us, on our real accounts.

1. **Connect.** Luke texts StanOS. It replies with one link that connects X and Instagram through Composio, using the StanOS X app.
2. **"Here's your world."** Within a minute, StanOS texts back what it worked out, not a list of what it imported:
   > You follow 480 people. 60 follow you back, including Rohan and Davies, who are on StanOS and can make intros for you. Most of who you follow are Toronto founders and creators.

   This is the first moment that sets StanOS apart: one connection, and StanOS already knows who in your network can help, at a sign-up cost of a few cents. Engagement isn't fetched yet; it comes in at step 3, for the few people on a path. For the three of us, X and Instagram accounts are joined through the handles listed in `STANOS_DEMO_TEAM`, which counts as proof. For anyone else, the rules in Identity resolution apply, and a join StanOS can't prove shows up as a question to the user instead.
3. **Ask.** Luke: "find me a Toronto skincare creator, 20k–100k, for a collab."
   - StanOS matches against people it already knows, with pgvector plus filters (free).
   - It returns three candidates, each with a brief and the best warm path. Before ranking, it checks engagement for the few friends on those paths (a handful of credits).
   - One path runs through **Davies's** network, not Luke's. That's the shared graph at work: Luke never sees Davies's private ties, only "Davies can introduce you".
4. **Consent loop.** Luke says YES, and StanOS asks Davies in Davies's own thread. Davies says YES, and StanOS asks the creator. In the demo, the creator is Rohan playing the target, reached by X DM. Rohan says YES, and the group opens. This is the flow from doc 5, unchanged.
5. **It remembers.** Luke: "don't suggest anyone with under 10k again." StanOS saves the memory. Asking again gives a different list, and StanOS says why.
6. **It learns.** The intro is marked connected. Davies's yes rate and the Davies → Rohan edge go up. The next ranking for Luke shows this in the score.

### What it takes to build

| Piece | Exists | To build | Owner |
| --- | --- | --- | --- |
| Connect link for X and Instagram | Composio sign-in (`lib/sync/composio.ts`), StanOS X app | One link page for both toolkits; save the connection in `accounts` | Davies |
| Sign-up import | `saveFollowingList`, `saveImport` (#48) | Who the user follows on X and Instagram, from SocialCrawl, saved with `saveFollowingList` and as `connections` | Davies |
| Engagement checks for candidate paths | Ranking signals in `rank.ts` | One SocialCrawl search per candidate pair → `engagements` | Davies (fetch), Luke (score) |
| "Here's your world" message | Ranking signals in `rank.ts` | A summary that orders people by tie strength and names the top affiliations | Luke |
| Identity rules | Merge on handle, email, phone, full name (`lib/ingest/merge.ts`) | Personal-website signal, `identity_links` with private links scoped to their user, the confirm question; check that `merge.ts` never joins shared `people` rows on one user's private signals (email, phone, contact cards) | Davies |
| Match over known people | `person_embeddings`, `match_people`, local embedder | Embed every person at import; filters from the parsed request | Davies |
| Ranking without DMs | `rank.ts` scores "DMed in the last 90 days" from `dm_count` (doc 3) | Score replies, comments and mentions instead; stop reading `dm_count` in ranking and `paths_to` | Luke |
| Person brief | Model access | `person_briefs` writer; private half from `connections`, `engagements` and `interactions` | Luke |
| Consent loop over iMessage and X DM | Doc 5 flow, X DMs (#52) | Nothing new | Rohan, Luke |
| Memory | Agent loop | `remember` tool, `user_memory`, retrieval into context | Rohan |
| Outcomes into ranking | `intros` answers, yes rate | Edge bonus for a connected intro (doc 3 already scores it) | Luke |

The demo needs the store in Postgres (#2), because the import writes to Postgres. Until then, the import can also write into the network overlay the in-memory store reads, as the Apify sign-up scrape does today.

**What can wait until after the demo:**
- **Learned weights:** they need dozens of outcomes first.
- **Kernel mutuals.**
- **Exa and Apollo.**
- **Content embeddings:** post text costs credits per person.
- **Observations replay:** start writing observations now, and add replay when a derivation bug needs it.

## Open questions

1. **SocialCrawl for X posts and mentions.** The page sizes, and whether its mentions search finds what X's own mentions endpoint does, are untested (about 4 credits to check).
2. **One X app or two.** Luke's app sends @StanOS's DMs and Davies's app handles user sign-in through Composio. Asked on #1.
3. **Private ties across users.** Can user B's private ties decide that StanOS asks B on user A's behalf (rule above)?
4. **Instagram for personal accounts.** Composio's Instagram works only for Business and Creator accounts. Personal accounts fall back to SocialCrawl for following, and to the Instagram export for comments and likes.
