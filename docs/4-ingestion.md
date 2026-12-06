# 4. Ingestion: where the network comes from

Issue #1 tasks 3–10. Everything that turns a user's accounts, exports, calendars and events into `people`, `handles`, `connections` and `follows`.

Rule: **free and official first, Apify where nothing else gives the data.** That means each user's own data exports, documented APIs (Google Calendar, Gmail and Contacts, Bluesky, GitHub, Mastodon), public event pages the user links, and screenshots the user takes. Apify fills the gap: who users and targets follow (below).

Who a *target* follows comes from people who joined: when a friend uploads their own Instagram export, their following list is theirs to share. The graph grows with every user.

## Status

| Source | Status | How | What it gives | Cost |
| --- | --- | --- | --- | --- |
| Instagram export | **Working** | `lib/ingest/meta.ts` | following, followers, close friends, 1:1 DMs (count, last), likes, comments | free |
| Facebook export | **Working** | `meta.ts` | friends (since when), Messenger 1:1 | free |
| LinkedIn export | **Working** | `linkedin.ts` | connections (company, title, email if shared), 1:1 messages | free |
| Phone contacts (.vcf) | **Working** | `contacts.ts` | names, **phone numbers** (needed to text friends), emails, social links | free |
| Calendar (.ics) | **Working** | `calendar.ts` | people met (meetings of 8 or fewer), upcoming events with Luma, Partiful, Eventbrite or Meetup links | free |
| Email (.mbox, Google Takeout) | **Working** | `mbox.ts` | people the user has written to, with counts | free |
| X archive | **Working** (ids only) | `chat-exports.ts` | following, followers, 1:1 DMs by account id | free; handles need a lookup |
| TikTok, Snapchat, Telegram, WhatsApp, Discord exports | **Working** | `chat-exports.ts` | follows, friends, 1:1 chats, Telegram contacts' phones | free |
| Bluesky, GitHub, Mastodon | **Working** | `bluesky.ts`, `github.ts`, `mastodon.ts` | full public follow graphs, for users *and targets* | free (GitHub: 60 req/h, more with a token) |
| Luma public event page | **Working** | `luma.ts`, `load-event.ts` | event, hosts, about 10 featured guests **with their Instagram, X, LinkedIn and TikTok handles**, guest count | free |
| Eventbrite, Meetup, Partiful pages | **Working** (Partiful unverified) | `eventbrite.ts`, `meetup.ts`, `partiful.ts` | event, organizer or hosts, RSVP counts; never attendees | free |
| RSS and Atom | **Working** | `rss.ts` | recent posts (Substack, Medium, YouTube), for "posted in the last N days" | free |
| Screenshots | **Working** (macOS) | `screenshot.ts`, `scripts/ocr.swift` | names and @handles from guest lists, "Followed by", LinkedIn mutuals | free (Apple Vision, about 2 s) |
| Browser agent | **Built**, tested on a local page only | `lib/ingest/browser/` | event pages the user sends (Luma), from the user's own Chrome; no Instagram or LinkedIn | free, runs locally |
| Embeddings | **Working** | `lib/embed/` | niche search over bios; fuzzy name matching | free, local model |
| Apify | **Wired** (needs `APIFY_TOKEN`) | `apify.ts`, `lib/tools/scrape.ts` | who a user follows at sign-up; who a target follows in `find_paths` | $5/month free credit, $0.50 cap per run |
| Google Calendar / Gmail / Contacts live sync | **Built** (needs `COMPOSIO_API_KEY`) | `lib/sync/` | people emailed, met, and contacts with phone numbers, every 30 min; proactive event texts | Composio free tier |
| Luma host API | Spec | below | full guest lists for events the user hosts | Luma Plus |
| Eventbrite organizer API | Spec | below | attendees of the user's own events | free |
| Spotify | Spec: skip | below | top and followed artists only, no friends | free, 5 users |

Run any of the exports locally:

```
npm run ingest -- ~/Downloads/instagram.zip ~/Downloads/Connections.csv contacts.vcf calendar.ics \
  --email you@gmail.com --name "Your Name"
```

It detects each export, merges people across sources (`merge.ts`), prints your strongest ties, and writes `data/network.json` in the seed's shape. `data/` is gitignored, and unzipped copies are deleted after parsing.

## Running the agent on real data

The tools read `lib/tools/network-data.ts`: the seed by default, or real files when `STANOS_NETWORK` is set.

```
npm run ingest -- instagram.zip Connections.csv contacts.vcf --name "Luke" \
  --phone +14165550001 --handle instagram:luke.b --out data/luke.json
npm run ingest -- ... --name "Rohan" --phone +14165550002 --handle instagram:rohan.g --out data/rohan.json
STANOS_NETWORK=data/luke.json,data/rohan.json STANOS_SEARCH=hybrid npm run dev
```

- **Merging:** people in different files are the same person when they share a handle on a platform or a phone number. `--phone` and `--handle` identify you, so a friend whose export follows you, or has your number, links to you.
- **Follows:** every user's connections become follows. So Rohan's export says who Rohan follows, and when Luke asks for one of them, Rohan is the path. This is the friend → target graph from friends' own data, alongside Apify's following lists.
- **search_people:** `STANOS_SEARCH=hybrid` uses the embedding search (`lib/embed`). The first query loads the local model (about 1.6 s), later ones take milliseconds. Without the model it falls back to keyword search.
- **Saving to Postgres:** `npm run save-network -- data/luke.json data/rohan.json` saves each file to the database in `DATABASE_URL` (`lib/network/save-import.ts`), one transaction per file. It follows the merging rules above: a person in the file is an existing person when they share an id, a handle on a platform, or a phone number: a StanOS user's own, or one in this user's own contacts. Another user's contact card never matches, because it can tie a number to handles only that user knows. Two existing people are never merged: a person whose handles or phones point at both is saved under the first and counted. Existing names and bios are kept, and saving a file again keeps the larger of each count. The user's follows go into `follows` on every platform the person came from, since a connection's follow flags don't say which; their following list is not marked complete, so a missing follow stays unknown to ranking. A scraped following list is saved with `saveFollowingList` (same file): it records the list in `following_scrapes`, and a complete list replaces the person's follows on that platform. When the list is a StanOS user's own, their `connections` follow it too: each account they follow gets a connection with `i_follow` and the scrape source (`ig_scrape`, `x_scrape`), added to any row they had, so a phone contact keeps its phone, and `follows_me` when that person's own list already has the user. Any list, a target's too, sets `follows_me` on the connections its owner has from the users it follows. After an unfollow, `i_follow` stays only while they follow that person on another platform, the source goes once no follow is left between them on that platform, and the row goes once no source and no follow on any platform is left. LinkedIn, TikTok and Threads lists add no source, so a row that only such a follow holds keeps the source it had. The running server reads these rows at startup with `STANOS_STORE=postgres` (below).
- **X profiles, cheaply:** `npm run x-profiles` fills X data for people already in the database. It is a dry run unless given `--write`. With `--write` it first copies the X ids that the cached Apify following lists (`cache_entries`, namespace `apify:following`) already hold onto handles without one, which costs nothing. With `--socialcrawl=<handle>` it also reads who that X account follows from SocialCrawl (`lib/ingest/socialcrawl.ts`, `SOCIALCRAWL_API_KEY`), about 67 profiles per credit, stopping at `--max-credits` (default 3). It saves each profile's X id, follower count, bio (only where the person has none) and affiliate label (an `affiliations` row with `key` `name:<lowercased label>`), all with source `socialcrawl`; `people.field_sources` records which source filled each bio and name, and when. Only accounts already in the database are matched; the rest are counted and dropped, so a list longer than what we hold still spends credits on accounts that aren't saved. Calls are not retried, since each costs credits. On Dec 6, 2026 it ran on two team members' lists: about 22 credits for 1,119 accounts, giving 1,075 bios and 188 affiliate labels. The live app loads the network at startup, so it sees new bios after a restart.
- **X profiles and engagement:** `npm run x-engagements` (dry run unless given `--write`) looks up every X handle in the database through X API v2 with `X_BEARER_TOKEN`, 100 per call, then reads each public account's latest 20 posts (`--posts`, which X bills per post). It touches only accounts whose profile or posts were not read in the last 30 days (`--days`; `handles.profile_read_at` and `post_scrapes` record when), and skips the lookup when the X id is already saved. It matches an account to a handle by X id, or by username only while the handle has no X id (X gives freed usernames to new accounts). It fills each handle's X id and follower count, a person's bio and name only where they have none, and the person's X affiliate badge in `affiliations` (`key` `x:<organisation's X id>`, replacing their earlier one from the same source). From the posts (`lib/ingest/x-posts.ts`) it counts replies (the person replied to, not the names X puts at the front of a thread), reposts (the original author only), quotes and mentions, and saves them in `engagements` only when both people are already in the database; others are counted. A refetch replaces an author's rows, so `count` is what their latest posts show. Each 100 accounts are saved in one transaction (`lib/network/save-engagements.ts`). It stops on any refusal about our own access, such as X's 402 when the account's credits run out.
- **X posts, for search:** `npm run x-posts` reads the newest page of posts (10 to 20) of every X account whose posts were not read in the last 30 days (`--days`), from SocialCrawl's `twitter/user/tweets` at 1 credit per account. The dry run makes no calls and prints the credit estimate. `--write` requires `--max-credits` and stops there, or at the first refusal other than a missing account. Only the account's own words are kept, as original posts and quotes, in `posts`. Reposts are dropped because the text is someone else's. The Posts tab has no replies. Each read replaces that person's earlier posts from the same source and is recorded in `post_scrapes`, including reads that found no posts. Accounts match handles by the same X id rule as above (`lib/network/save-posts.ts`). On Dec 6, 2026, 1,122 X accounts had never been read.
- **Search vectors:** `npm run embed-people` (dry run unless given `--write`) stores one vector per person in `person_embeddings` for `--model` (default `Xenova/all-MiniLM-L6-v2`). The vector is built from the same text search embeds: name, role, company (or affiliation names when the profile names none), city, bio, the five newest posts without links, and public handles. Messaging ids are left out. A person is embedded again only when that text or the model changed (`text_hash`). It runs locally, costs nothing, and takes about 25 s for 1,700 people (`lib/network/embed-people.ts`). On Dec 6, 2026, production holds 1,700 vectors for `Xenova/bge-small-en-v1.5`. Search doesn't read them yet. `npm run search-eval -- <cases.json>` compares models on real queries. Its cases name real accounts, so they are kept outside the repo.
- **The live network on Postgres:** with `STANOS_STORE=postgres` and `DATABASE_URL` set (and not under tests; `STANOS_STORE=postgres` without `DATABASE_URL` stops the server), the server loads the whole network from Postgres before it serves (`instrumentation-node.ts`); if the read fails it doesn't start. Tools still read the in-memory copy, so no call site changed. Each change (`addConnection`, `addFollow`, `forget`, ...) lands in memory first, then joins a queue (`WriteQueue` in `lib/db/write-behind.ts`) that saves it a quarter-second later, in order, in one transaction with a savepoint per change. A change the database refuses (a check or key violation) is dropped and logged by kind and SQLSTATE code, never by content; any other error keeps the batch first in line and retries it, waiting twice as long each time up to a minute. Shutdown waits up to 5 seconds for the queue. `/api/health` reports `store`, `pending_writes` and `write_error` under `network`. The memory copy and the queue assume one server instance. They live on `globalThis`, because Next.js bundles `instrumentation.ts` apart from the routes and one process can hold two copies of the module. A contact's private email or phone is saved only to the tie of the user it came from: `addPerson` takes that user as its owner (Google sync and uploads pass it), and the startup load reads owners from the ties. Otherwise the server keeps `network-overlay.json` as before. `DATABASE_URL` alone doesn't switch it on. The same switch moves the store (`getStore`), so users, their ties and their feedback are always in the same place. The cache (`cache_entries`) and feedback (`feedback`) are saved the same way, through the same queue (`postgresWrites`); the cache loads at startup with the network, before X starts, and `/api/health` shows its pending writes under `cache`.
- **Moving the live server's network to Postgres:** `npm run migrate-disk -- <copy of STANOS_DATA_DIR>` rebuilds the network the server holds in memory (the `STANOS_DEMO_TEAM` network plus the replayed `network-overlay.json`), adds the users who exist only in `store.json` (people who signed up by text), and saves it with the functions above: one import per user, then each follower's follows as a partial following list. It is a dry run unless given `--write`, saves everything in one transaction, and prints only counts. Email and phone handles from contacts, users whose address is no phone, Apple ID email, X id or web token, follows that can't be named by a handle, and fields the database would refuse (a contact phone not in E.164, a blank handle, a handle a second person holds once lowercased, a topic or label that is too long) are counted and left out, so one bad row can't stop the run. A user who appears in both the network and `store.json` under two ids is found by phone and saved once, with both ids' ties. A tie's private topics, label, phone and email addresses are copied with it. The files don't say whose contacts an email or phone handle came from, so it goes on the one tie to that person from a contact source (contacts, phone contacts, Gmail, calendar, LinkedIn, iMessage); with none it is counted (`private_handles`), and with several it goes on neither and is counted (`private_handles_ambiguous`), and addresses that aren't valid are counted (`bad_emails`). It sets `STANOS_STORE=memory` so it reads the files even with `DATABASE_URL` set. In the same transaction it copies the live entries of `cache.json` (expired and cleared ones are counted and left out) and `feedback.jsonl`; feedback already saved is skipped, so a second run copies nothing twice. Some disk ids are saved under other ids: a person matched to an existing person by handle or phone, a person a following list found or created by handle, and a `store.json` user matched to a network user by phone. Ids in cache keys and values, and feedback's user ids, are rewritten to the saved ones. With `--write`, `--id-map=<file>` writes, once the transaction commits, those ids as `{ "people": { old: new }, "users": { old: new } }`. Web accounts (`accounts.json`) and conversations (`store.json`) are not copied: accounts wait on how login is stored, and copying conversations into the Postgres store needs the id map and is not built yet.
- **load_event:** reads the public event page, matches hosts and featured guests to the network by handle, adds the rest as people, ranks paths, and texts back a summary: "Glam Night: I can see 3 of 40 people going. You already know Priya. … Ask Priya to introduce you to @glambyjess? YES or NO." A YES sends the introduction request; PREVIEW opens optional draft review. `STANOS_EVENTS=stub` keeps the fake tool.

## How the pieces fit

```mermaid
flowchart LR
  E["User's exports<br/>IG, FB, LinkedIn, X, TikTok,<br/>Snapchat, Telegram, WhatsApp,<br/>Discord, contacts, .ics, .mbox"] --> P[parsers]
  G["Public graphs<br/>Bluesky, GitHub, Mastodon"] --> P
  EV["Event pages<br/>Luma, Eventbrite, Meetup, Partiful"] --> P
  S["Screenshots<br/>Apple Vision OCR"] --> P
  B["Browser agent<br/>user's own Chrome"] --> P
  P -->|Contact rows| M["merge.ts<br/>one person per human"]
  M --> DB[("people, handles,<br/>connections")]
  FE["Friends' own exports<br/>(who they follow)"] --> F[("follows")]
  G --> F
  DB --> R[find_paths ranking]
  F --> R
  EM["Embeddings<br/>person_embeddings"] --> SP[search_people]
```

**Merging (task 3).** Rows from different sources are the same person when they share a handle on the same platform, an email or a phone number. Groups with the same full name (two or more words) then merge, unless they hold different handles on one platform. One-word names never merge on name alone. Each name-only merge is flagged `merged_by_name` for review. Embeddings add a *suggestion* list of likely duplicates (`lib/embed/match.ts`); it never merges automatically.

**Ranking.** Imports add three user → friend signals that rank alongside DMs (docs/3-agent-and-ranking.md):
- a meeting in the last 180 days, from the calendar;
- an email exchange in the last 90 days;
- being in the user's contacts.

The columns are in `20261205130000_ingest_sources.sql`.

## Live sources and the gaps

### Apify: sign-up and target following lists

`lib/tools/scrape.ts`, only when `APIFY_TOKEN` is set:

- **Sign-up:** after a user sends an Instagram or X handle, the scrape job pulls who they follow. Each account becomes a person and a connection (`i_follow`), plus a follow edge others can route through. The thread says "Got it: … On it." immediately. When the job finishes it says "You're set up. I can see N accounts you follow." Without a token the job still closes sign-up with "You're set up."
- **Targets:** `find_paths` pulls who each target follows (Instagram, else X), keeping accounts already in the network. If the run finishes within `STANOS_APIFY_WAIT_MS` (20 seconds), the path is used immediately. Otherwise the scripted model says it is checking who they follow and will text back. When the run lands, StanOS ranks again and texts the proposal.
- **Budget:** $0.50 cap per run; `STANOS_APIFY_MAX_RUNS` (30) per server process; each target at most once per process.
- **Writes:** go through `addConnection` and `addFollow` in `lib/tools/network-data.ts`, which save to Postgres with `STANOS_STORE=postgres`.
- **Actors:** in `ACTORS` (`lib/ingest/apify.ts`), one line each to swap. The Instagram following actor claims to work without a login; check it on one account first.

Friends' own exports and the Bluesky, GitHub and Mastodon APIs still add follows for free.

### Google live sync (Gmail, Calendar, Contacts) — built

`lib/sync/`, through Composio (`COMPOSIO_API_KEY`). Composio hosts Google's sign-in and holds the tokens; our code calls Google's APIs through its proxy and reuses the `.mbox` and `.ics` parsers.

- **Connect:** the user texts "connect google" (or "sync my calendar"). StanOS replies with two Connect Links, Gmail and Calendar. Asks like "connect me with someone at Google" don't trigger it.
- **Sync:** a background `scrape` job with a `google` payload polls until the user signs in, then syncs:
  - **Gmail:** headers only (From, To, Cc, Date) of messages sent in the last year, up to 300, through `parseMbox`. People the user wrote to, 5 recipients or fewer.
  - **Google Contacts:** names, emails and **phone numbers**, through the People API (in the Gmail connection's default scopes).
  - **Calendar:** a year back to two weeks ahead, through `calendarContacts` (meetings of 8 or fewer).
- **Matching:** each synced person is matched by email, then phone, then full name, or added. The counts land on the user's connections (`email_count`, `met_count`, `phone`), which ranking already scores.
- **Re-sync:** every 30 minutes.
- **Proactive:** when the calendar has an event page in the next 48 hours, StanOS reads it with `load_event` and texts "You're going to X soon. … Ask Priya to introduce you to @y? YES or NO", once per event.
- **Scopes:** Composio's managed Google app. Gmail's default config asks for full mail access; we only read headers. Use a custom auth config with `gmail.metadata` for production.

### Luma beyond the public page

- **Public page (working):** hosts and about 10 featured guests, with handles.
- **Hosts (spec):**
  - A Stan creator who hosts on Luma Plus pastes a calendar API key, stored as `accounts.luma_host`.
  - `GET /v1/event/get-guests` with header `x-luma-api-key` returns the full guest list. 200 requests a minute per calendar.
  - Check the path against docs.luma.com first: third-party docs disagree on `event/get-guests` vs `events/guests/list`.
- **Attendees:** the guest list is visible only to registered guests, when the host allows it. Use the browser agent's `luma` playbook, which reads the guest list the user's own browser loads, or a screenshot.
- **We don't call Luma's internal API directly.** We only read what a page shows its viewer.

### Eventbrite

Attendee lists are never public, and public event search was shut down in 2019. Organizers can connect over OAuth, and `GET /v3/events/{id}/attendees/` (50 per page) gives their own attendees. Everyone else gets the event page (working) and screenshots.

### LinkedIn and Instagram beyond exports

- **LinkedIn:**
  - The Connections.csv export works today.
  - Reportedly, **from Dec 20, 2026** the export drops emails, company and title. Export ours before then.
  - Mutual connections with a target come from a screenshot of the target's "mutual connections" page, taken by the user.
- **Instagram "Followed by …"** on a target's profile is the cheapest friend → target signal there is. The user screenshots it; OCR reads it, then `lib/embed/match.ts` matches names to the user's connections.
- There is no hosted browser session. `read_logged_in_page` always returns not connected. Until something actually connects those sites, the user's screenshot is the path.

### Browser agent: fast, and the user's own browser

`lib/ingest/browser/` drives the user's installed Chrome with a persistent profile, so it carries the user's own sign-ins. It has playbooks for event pages the user sends (Luma). It does not log into Instagram or LinkedIn. Those "Followed by" and mutuals screens are screenshots, read by `lib/ingest/screenshot.ts` on macOS. The helper is tested against a local page.

- **Data first:** it records the JSON responses the page loads for that user (the "network tab"). It takes screenshots too, and falls back to OCR when nothing matches.
- **Pace:**
  - Human pace: 0.8–2.5 s pauses, one tab, about one page every few seconds.
  - **No stealth plugins, fingerprint changes, CAPTCHA solving, proxy rotation or fake accounts.** It is the real user, in their own browser, looking at pages they can see. That is what keeps accounts safe.
- **Speed without RL:** each playbook is data: URL pattern, response pattern, an extractor, and the OCR fallback. Once a response pattern is known, a run is a page load plus a parse, with no model in the loop, which is about as fast as the site allows.
- **Learning later:** every capture logs a trajectory (url, responses matched, ms) to `data/`.
  - Those logs are the training data for a learned agent: reward = correct rows per second.
  - A model only needs to step in when a playbook stops matching. It proposes a new response pattern, which is checked against the screenshot's OCR.
  - We don't need RL this weekend.
- **Hosted version:** not built. A per-user persistent profile would need its own decision. The `kernel:*` account providers in the schema are unused.

### Spotify

Skip for now. Since February 2026, development mode needs Premium, allows 5 users per app and has fewer endpoints, and there is no friend data at all. The most it could add is a shared-taste line in a draft ("you both listen to …"), using top artists over `user-top-read`.

### More sources worth adding

| Source | How | Why |
| --- | --- | --- |
| Threads | Inside the Instagram export (`your_instagram_activity/threads`) | Same people, a text-first graph |
| YouTube subscriptions | Google Takeout `subscriptions.csv` | Which creators the user follows |
| Partiful, Posh | Public page (Partiful done); screenshots for guests | Where creator events live |
| Substack | `<name>.substack.com/feed` (RSS) and the subscriptions export | Writers and their recent posts |
| Strava, Discord servers | Exports | Clubs and communities (low priority) |
| iMessage itself | The contact card a user texts StanOS | The fastest way to add one person |

## Embeddings

`lib/embed/` runs `Xenova/all-MiniLM-L6-v2` locally (about 23 MB, q8, cached under `~/.cache/stanos-models`). It is an optional dependency and is imported only when something calls `embed()`, so the Next server does not load onnxruntime on ordinary requests. `STANOS_SEARCH=hybrid` turns it on for `search_people`. Without it, search is keywords. The eval numbers below are from the seed, not from production traffic.

Search eval on the seed (15 niche queries, `npm run eval:search`):

| Method | Recall@5 | MRR |
| --- | --- | --- |
| Keyword (today) | 0.13 | 0.07 |
| Embedding | 0.78 | 0.83 |
| Hybrid | **0.92** | **0.90** |

The queries were written after reading the seed bios and mostly use synonyms, so re-check on real bios.

- **Storage:** `person_embeddings` (pgvector, HNSW cosine) and `match_people(query, k, filters)`, server-only.
- **Proposed ranking factor (not built):** relevance = `clamp((sim(goal, target) − 0.2) / 0.4, 0.25, 1)`, multiplied into the score. Fit it with the funnel eval before using it.
- **Other uses:** matching OCR'd names to people; suggesting likely duplicates.

## Privacy

- **Exports:** parsed locally or in the job runner, then deleted. Unzipped copies are removed in a `finally`, and `data/` is gitignored.
- **What's kept:**
  - DM *counts and dates*, never message text.
  - Public facts (`people`, `handles`, `follows`) are shared across users.
  - Everything from a user's own exports stays in their `connections`.
- **Screenshots:** read and discarded; only names and handles are kept.
- **Secrets:** API keys (Google OAuth, Luma) live in server env only. Never commit them; gitleaks scans every PR.

## PRs

- #20 `luke/ingest-exports`: shared types, merge, every export parser, `npm run ingest`, this doc.
- #21 `luke/ingest-events`: event pages, RSS, screenshots and OCR, browser agent.
- #22 `luke/embeddings`: embeddings, search eval, pgvector, Bluesky, GitHub and Mastodon.
- #23 `luke/ingest-apify`: the Apify client. Closed, then brought back and wired in by #37 (cached by #39).
- #24 `luke/schema-ingest`: the `connections` columns and new source, platform and provider values.
- #25 `luke/ranking-real-world-ties`: meetings, emails and contacts in ranking.
