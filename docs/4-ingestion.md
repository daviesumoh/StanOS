# 4. Ingestion: where the network comes from

Issue #1 tasks 3–10. Everything that turns a user's accounts, exports, calendars and events into `people`, `handles`, `connections` and `follows`.

Rule of thumb: **free and official first**. A user's own data exports and public pages cost nothing and break no terms. Paid scrapers (Apify) cover only what nothing else gives: who a *target* follows. A browser agent covers pages the user can see while signed in.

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
| Browser agent | **Built**, tested on a local page only | `lib/ingest/browser/` | what a signed-in page loads (network responses), plus screenshots | free, runs locally |
| Embeddings | **Working** | `lib/embed/` | niche search over bios; fuzzy name matching | free, local model |
| Apify | **Built**, needs `APIFY_TOKEN` | `apify.ts` | **who a target follows** on Instagram, TikTok, X; Instagram profiles | $5/month free credit |
| Google Calendar / Gmail live sync | Spec | below | the same as the .ics and .mbox imports, kept fresh | free (Google app in testing mode) |
| Luma host API | Spec | below | full guest lists for events the user hosts | Luma Plus |
| Eventbrite organizer API | Spec | below | attendees of the user's own events | free |
| Spotify | Spec: skip | below | top and followed artists only, no friends | free, 5 users |

Run any of the exports locally:

```
npm run ingest -- ~/Downloads/instagram.zip ~/Downloads/Connections.csv contacts.vcf calendar.ics \
  --email you@gmail.com --name "Your Name"
```

It detects each export, merges people across sources (`merge.ts`), prints your strongest ties, and writes `data/network.json` in the seed's shape. `data/` is gitignored, and unzipped copies are deleted after parsing.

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
  A["Apify<br/>target following lists"] --> F[("follows,<br/>following_scrapes")]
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

## Specs for what isn't built

### Apify: target following lists (task 5)

This is the one paid piece, because nothing free tells us who a creator on Instagram follows.

- **Where it runs:** `NetworkReader.ensureFollowing(target)` (#17) enqueues a `scrape` job. The job calls `followingOf(platform, handle)` and writes:
  - `follows` rows;
  - one `following_scrapes` row with `complete` = whether the actor reached the end of the list.
  `find_paths` replies "on it" and texts back, as it already does for slow tools.
- **Cache:** skip a target whose list is under 7 days old (`following_scrapes.scraped_at`). Lists are public facts, shared across users, so each one is paid for once.
- **Budget:**
  - Every run has `maxTotalChargeUsd` (default $0.50).
  - Add a daily cap in the job runner. Check `estimateUsd` before a batch.
  - Rough costs: 20 Instagram targets × 1,000 following ≈ **$10**; 200 Instagram profiles ≈ $0.52; X is about 4× cheaper than Instagram per row.
  - The $5 free credit covers a demo of about 10 targets. Starter ($19) covers a real weekend.
- **Actors** (prices as listed by vendors, Dec 2026; ids are in `ACTORS`, one line each to swap):

  | Need | Actor | Price | Note |
  | --- | --- | --- | --- |
  | IG following | `publicsignallabs/instagram-following` | ~$0.50/1k | claims no login; free users capped at 5 runs/month |
  | IG following, fallback | `futurizerush/instagram-following-scraper` | ~$1/1k | needs a session cookie: **burner account only**, never a teammate's |
  | IG profiles | `apify/instagram-profile-scraper` (official) | ~$2.60/1k | bio, followers, category; no city |
  | TikTok following | `clockworks/tiktok-followers-scraper` | $1/1k | Apify-maintained |
  | X following | `kaitoeasyapi/premium-x-follower-scraper-following-data` | ~$0.14/1k | min 30 rows; the official X API is $0.01 *per user* (~$200 per 20k) |
  | LinkedIn search | `harvestapi/linkedin-profile-search` | $0.10 per 25 | free users capped at 10 runs |

- **Instagram caveat:** Instagram returns `401 require_login` for following lists to logged-out requests. Test the no-login actor on one account before the demo.
- **Alternatives:**
  - ScrapeCreators: 100 free credits; has TikTok following, no Instagram or X following.
  - SocialCrawl: 100 free credits; profiles and search.
- **Terms:**
  - Logged-out scraping of public profiles is the lower-risk path.
  - Logged-in scraping breaks Meta's and LinkedIn's terms and gets accounts banned.
  - Show users only the intro path, never the scraped list.

### Google Calendar and Gmail live sync

The `.ics` and `.mbox` imports already work. Live sync only keeps them fresh.

- **Auth:**
  - OAuth with `calendar.readonly`, plus `gmail.metadata` (headers only).
  - In testing mode, a Google Cloud app takes up to 100 named test users with no verification. That's enough for the demo. `gmail.metadata` is a restricted scope and needs Google's security review before public launch.
  - Store the tokens as an `accounts` row with provider `google_calendar` or `gmail`.
- **Calendar:**
  - `events.list` with `singleEvents=true`, `timeMin` a year back, then `syncToken` for increments.
  - Map each event to `IcsEvent` and reuse `calendarContacts` and `upcomingEventLinks`.
- **Proactive hook:** for each upcoming event with a Luma or Partiful link in the next 48 hours, text the user: "You're at *X* tomorrow. Want me to see who's going?" This runs `load_event` and `find_paths` on the hosts and featured guests.
- **Gmail:**
  - `users.messages.list` with `q=in:sent newer_than:1y`, then `messages.get(format=metadata, metadataHeaders=[From,To,Cc,Date])`.
  - Reuse `parseMbox`'s rules: people the user wrote to, 5 recipients or fewer, bulk senders dropped.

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
  - Mutual connections with a target come from the browser agent's `linkedin` playbook, or a screenshot of the target's "mutual connections" page.
- **Instagram "Followed by …"** on a target's profile is the cheapest friend → target signal there is. Use the browser playbook, or a screenshot read by OCR, then `lib/embed/match.ts` to match names to the user's connections.

### Browser agent: fast, and the user's own browser

`lib/ingest/browser/` drives the user's installed Chrome with a persistent profile, so it carries the user's own sign-ins.

- **Data first:** it records the JSON responses the page loads for that user (the "network tab"). It takes screenshots too, and falls back to OCR when nothing matches.
- **Pace:**
  - Human pace: 0.8–2.5 s pauses, one tab, about one page every few seconds.
  - **No stealth plugins, fingerprint changes, CAPTCHA solving, proxy rotation or fake accounts.** It is the real user, in their own browser, looking at pages they can see. That is what keeps accounts safe.
- **Speed without RL:** each playbook is data: URL pattern, response pattern, an extractor, and the OCR fallback. Once a response pattern is known, a run is a page load plus a parse, with no model in the loop, which is about as fast as the site allows.
- **Learning later:** every capture logs a trajectory (url, responses matched, ms) to `data/`.
  - Those logs are the training data for a learned agent: reward = correct rows per second.
  - A model only needs to step in when a playbook stops matching. It proposes a new response pattern, which is checked against the screenshot's OCR.
  - We don't need RL this weekend.
- **Hosted version (later):** Kernel or Browserbase with a per-user persistent profile, the same playbooks, and `accounts.browser:*` grants per site.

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

`lib/embed/` runs `all-MiniLM-L6-v2` locally (24 MB, about 150 ms per load after the first, 40 bios in about 35 ms). It's an optional dependency, for the job runner rather than Vercel functions.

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
- **Secrets:** API keys (`APIFY_TOKEN`, Google OAuth, Luma) live in server env only. Never commit them; gitleaks scans every PR.

## PRs

- #20 `luke/ingest-exports`: shared types, merge, every export parser, `npm run ingest`, this doc.
- #21 `luke/ingest-events`: event pages, RSS, screenshots and OCR, browser agent.
- #22 `luke/embeddings`: embeddings, search eval, pgvector, Bluesky, GitHub and Mastodon.
- #23 `luke/ingest-apify`: the Apify client.
- #24 `luke/schema-ingest`: the `connections` columns and new source, platform and provider values.
- #25 `luke/ranking-real-world-ties`: meetings, emails and contacts in ranking.
