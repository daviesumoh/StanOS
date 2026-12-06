# StanOS: Product and Architecture

An iMessage agent that turns the people you already know into intros, collabs, and sales. You text what you want. StanOS finds the person, finds a friend who can connect you, gets each person's yes in their own private thread, and opens the intro.

Related docs: [Data model](2-data-model.md) · [Agent and ranking](3-agent-and-ranking.md) · [Ingestion](4-ingestion.md) · [Onboarding](7-onboarding.md)

This page matches the server. [Data and intelligence](6-data-and-intelligence.md) is a proposal and says so at the top.

## Architecture

```mermaid
flowchart LR
    P["People<br/>iMessage or X DM"] <--> L["Linq and X Chat<br/>same gateway"]
    L <--> G["Gateway<br/>identify sender,<br/>route replies, record YES"]
    G --> A["Agent<br/>tool-calling model, or the scripted model"]
    A --> T["Tool layer<br/>scopes every call to the sender"]
    G --> Send["send_ask and open_intro<br/>only after the gateway records YES"]
    T --> J["Job runner<br/>scrapes, syncs, 3-day expiry"]
    T --> S1["Search<br/>keywords, or local MiniLM embeddings"]
    T --> S2["Following lists<br/>Apify, cached 7 days"]
    T --> S3["Exports and sync<br/>Instagram, LinkedIn, contacts,<br/>Gmail, Calendar, Outlook, Eventbrite"]
    T --> S4["Stan store page<br/>offerings and tracked links"]
    J --> S2
    S1 --> DB[("Postgres<br/>people, follows, connections,<br/>intros, messages")]
    S2 --> DB
    S3 --> DB
    S4 --> DB
```

Everyone who talks to StanOS has a private thread, over iMessage through Linq or over X. The gateway identifies the sender, works out whether the message is a new request or a reply to an open intro, and records any yes. New requests go to the agent. Every tool call runs as the sender. The model cannot call `send_ask` or `open_intro`, and it cannot stamp a yes. Scrapes and syncs that take minutes run in the job runner, and StanOS texts back when they finish.

`read_logged_in_page` is still a stub. It always returns `{ ok: false, reason: "not_connected" }`. Logged-in LinkedIn mutuals and Instagram "Followed by" are not read by a browser. Screenshots and the local Chrome helper in `lib/ingest/browser/` cover the pages that work today. The `kernel:*` values in the `accounts` check constraint are reserved and unused.

## How an intro happens

```mermaid
sequenceDiagram
    actor U as User
    participant S as StanOS
    actor F as Friend (Priya)
    actor T as Target (Jess)
    U->>S: Collab with a Toronto makeup creator, 20K–100K
    S->>U: Priya knows @glambyjess, they follow each other. Ask Priya?
    U->>S: YES
    S->>F: (Priya's thread) Introduce the user to Jess for a workshop collab?
    F->>S: YES
    S->>T: (Jess's thread) Priya wants to introduce you to the user. Connect?
    T->>S: YES
    S->>U: Group: User, Priya, Jess, StanOS
    Note over S: Intro posted in the group
```

Each person says yes in their own thread before anyone is put together. A NO, or no reply within 3 days, closes that path and StanOS offers the next one. When the target is already a StanOS user and no friend connects you, StanOS can ask the target directly.

## Reaching each person

StanOS can text anyone who has texted it, because it has their number. Everyone else is reached another way:

| Person | Channel |
| --- | --- |
| A StanOS user | iMessage, in their private thread with StanOS |
| Not a user, on X, and the user has connected X | X DM from the user's account through Composio |
| Anyone else | StanOS writes the message and the user sends it |

Group intros happen only when everyone in the group is a StanOS user. Otherwise StanOS writes a short blurb the friend forwards to the target, wherever they already talk.

## Building the user's network

1. **First text.** StanOS asks for the user's Instagram and X handles, then scrapes their public following and followers. A new user has a usable network within minutes.
2. **Exports.** The Instagram data export, LinkedIn connections CSV, and contacts add DMs, comments, likes, and phone numbers. These make ties stronger or weaker and arrive over the following hours or days.
3. **Use.** Every intro outcome is recorded and feeds back into ranking.

## Stack

| Layer | Tool | Job |
| --- | --- | --- |
| iMessage | Linq | Private threads and group intros. The line is +1 (949) 232-2007 unless `STANOS_NUMBER` or `LINQ_FROM` overrides it |
| X | Composio for a user's account; X Chat (`@xdevplatform/chat-xdk-server`) for @StanOS | Same gateway as iMessage. Classic DM polling remains in `lib/x/poll.ts` |
| App | Next.js 15 on one long-lived Node process (Railway: `numReplicas: 1`, volume at `/data`) | Pages, Linq webhook, export upload, account connect. `vercel.json` only schedules `GET /api/jobs/due` |
| Jobs | `lib/jobs/runner.ts` | Scrapes, Google, Outlook, Eventbrite, research, ask expiry. One run at a time per process |
| Agent | OpenAI-compatible tool calling, or the scripted model when `STANOS_MODEL` is unset | Reads the request, picks tools, drafts the reply. Does not send |
| Data | Postgres via postgres.js. Supabase CLI for local migrations. Files in `STANOS_DATA_DIR` when `STANOS_STORE` is unset | People, follows, connections, intros, messages, cache, feedback |
| Accounts | Composio | Per-user X, Gmail, Google Calendar, Google Contacts, Outlook, Eventbrite. X needs `COMPOSIO_TWITTER_AUTH_CONFIG_ID` |
| Search | Keyword match, or `Xenova/all-MiniLM-L6-v2` when `STANOS_SEARCH=hybrid` | Local embeddings, about 23 MB, no search API. Optional web research through OpenRouter when that key is set |
| Following lists | Apify | Who a user or a target follows. Cached 7 days. `$0.50` cap per run in the client |
| User's network | Exports (`lib/ingest/detect.ts`), public graphs (Bluesky, GitHub, Mastodon), live sync | Parsed into `people`, `handles`, `connections`, `follows` |
| Pages that need a login | Screenshots (`lib/ingest/screenshot.ts`, macOS) and `lib/ingest/browser/` for a Luma page in the user's own Chrome | `read_logged_in_page` does not run |
| Stan store | Public `stan.store` page, `/r/<code>` redirect, `POST /api/stan/sale` | Offerings in an ask; a sale with the ref thanks the friend |

## Stan store

Creators connect their Stan store, and StanOS reads their offerings (title, type, price, link).

- A collab ask can name a concrete offer when the goal is about one. The prompt tells the model not to push a product into an intro that is not about one.
- "my stan is stan.store/yourname" reads the public page. "send Maya my coaching link" texts a StanOS user `/r/<code>`, which redirects to the product with `?ref=<code>`.
- The sender is told when the link is opened. A sale posted to `/api/stan/sale` with that ref is credited to the intro.

## Core flows

All three flows use the same tools and the same intro lifecycle. They differ only in how targets are found.

### 1. Creator collab (Instagram)

"I want to collab with a Toronto makeup creator, 20K to 100K followers. Someone I know should intro me."

1. `search_people` matches the niche against people already in the network. With `STANOS_SEARCH=hybrid` that is a local embedding; otherwise every query word has to appear. Filters cover city, follower range, platform, and how recently they posted.
2. `find_paths` ranks friends. With `APIFY_TOKEN` it starts a following-list scrape for the targets and can text back when a slow scrape finishes. The score is in [Agent and ranking](3-agent-and-ranking.md).
3. StanOS texts one path, with the reason line from ranking, and asks for YES or NO. It does not list every path.
4. The user's YES is recorded by the gateway. The gateway then asks the friend in their thread if they are a StanOS user. If they are not, the user gets a draft to send. When the user has connected X, that draft is labeled as an X DM.
5. The friend says yes. If the target is a StanOS user, StanOS asks them. Once they say yes, the gateway opens the group. Otherwise the friend gets a blurb to forward.
6. `get_offerings` can name one of the user's Stan products in the ask when the goal calls for it.

### 2. Event room radar

"Going to this tonight: luma.com/xyz. Who should I meet?"

1. `load_event` reads the public event page (Luma featured guests and hosts, plus Eventbrite, Meetup, and Partiful pages). A guest list that is not public can be a screenshot. The tool replies "On it." and a job texts the summary. `STANOS_EVENTS=stub` keeps the fake event.
2. Paths are ranked to the people that page actually names. A public Luma page is hosts plus about ten featured guests, not the full room.
3. StanOS texts the top path and asks for YES or NO.
4. The same yes chain as a collab. A calendar event within two days, or an Eventbrite ticket within three, can also produce one heads-up without the user pasting a link.
5. "intro Alice and Maya" (`lib/intros/spot.ts`) is the in-person version: both people are already StanOS users the sender knows, both say yes, then a group of three opens. Cap of 10 a day.

### 3. Sponsor intro on X

"Get me in front of Vercel's creator partnerships team."

1. `lookup_person` finds a named person, handle, org, or role in the network the sender is allowed to search (`lib/policy/reach.ts`). Someone known only from another user's Gmail is not searchable.
2. `find_paths` ranks friends, and can wait on an Apify following list.
3. The ask names who the user is and what the intro is for, clipped by the user's share level (`lib/account/about-me.ts`). It does not invent a closer relationship than the signals show.
4. On YES, the gateway asks the friend in their StanOS thread, or returns a draft for the user to send. A connected X account labels that draft as an X DM.
5. On the friend's yes, the target is asked, or the friend gets a blurb. No reply for 3 days expires the ask and StanOS offers the next path. A decline goes to the friend, who can reply TELL before the asker hears that it will not happen.
