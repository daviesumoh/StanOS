# StanOS: Product and Architecture

An iMessage agent that turns the people you already know into intros, collabs, and sales. You text what you want. StanOS finds the person, finds a friend who can connect you, gets each person's yes in their own private thread, and opens the intro.

Related docs: [Data model](2-data-model.md) · [Agent and ranking](3-agent-and-ranking.md)

## Architecture

```mermaid
flowchart LR
    P["People<br/>user, friends, targets<br/>on iMessage"] <--> L["Linq<br/>iMessage API"]
    L <--> G["Gateway<br/>identify sender,<br/>route replies, record YES"]
    G --> A["Agent (any LLM)<br/>picks tools, drafts messages"]
    A --> T["Tool layer<br/>scopes every call to the sender,<br/>sends only after YES"]
    T --> J["Job runner<br/>scrapes that take minutes"]
    T --> S1["Search<br/>Exa, X via Composio"]
    T --> S2["Public profiles<br/>SocialCrawl, Apify following lists"]
    T --> S3["User's exports<br/>Instagram, LinkedIn, contacts"]
    T --> S4["Stan connector<br/>offerings, sales"]
    T -.-> S5["Kernel browser<br/>logged-in pages,<br/>connected sites only"]
    J --> S2
    S1 --> DB[("Supabase<br/>people, follows, connections,<br/>intros, messages")]
    S2 --> DB
    S3 --> DB
    S4 --> DB
    S5 -.-> DB
    T --> X["X DM<br/>via Composio"]
```

Everyone who talks to StanOS has a private iMessage thread with it, reached through Linq. The gateway identifies the sender from their phone number, works out whether the message is a new request or a reply to an open intro, and records any YES. New requests go to the agent, which calls tools. Every tool call runs as the sender, and nothing that messages another person is sent without the right YES on record. Scrapes that take minutes run in the job runner, and StanOS texts back when they finish. The Kernel browser (dashed) runs only on sites the user has connected.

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
| Messaging | Linq (iMessage API) | Private threads with every user, group intros |
| App and webhooks | Next.js on Vercel (Cloudflare Tunnel for local dev) | Message webhook, export upload, account connect pages |
| Jobs | Durable job runner | Scrapes and exports that take minutes; reminders and expiry |
| Agent | Any LLM with tool calling (swappable) | Reads requests, picks tools, drafts messages |
| Data | Supabase (Postgres, Storage) | People, follows, connections, intros, messages |
| OAuth | Composio (own X app, branded connect page) | X search, follows, DMs; Gmail and Calendar; Exa |
| People search | Exa, X user search | Exa for Instagram and TikTok niches; X for tech, founders, writers |
| Instagram profiles | SocialCrawl (backup: ScrapeCreators) | Public followers, bio, posts, comments |
| Following lists | Apify following scraper | Who a target follows, to find friends they follow back |
| User's network | Public scrape, Instagram export, LinkedIn CSV, contacts | Parsed into the user's connections |
| Logged-in pages | Kernel (persistent browser per user; Davies, #1 task 10), plus the local browser agent (`lib/ingest/browser/`) for Luma pages | Instagram "Followed by", LinkedIn mutuals, signed-in Luma guest lists; the user's screenshots as a fallback |
| Stan store | Stan connector | The creator's offerings; credits the friend whose intro led to a sale |

## Stan store

Creators connect their Stan store, and StanOS reads their offerings (title, type, price, link).

- Collab asks name a concrete offer: "co-host a workshop around my content planner."
- Event intros can suggest a joint meetup ticket or link the creator's product.
- Each intro gets its own link. A sale through it sends a thank-you to the friend who made the intro.

## Core flows

All three flows use the same tools and the same intro lifecycle. They differ only in how targets are found.

### 1. Creator collab (Instagram)

"I want to collab with a Toronto makeup creator, 20K to 100K followers. Someone I know should intro me."

1. `search_people`: Exa returns handles, and SocialCrawl confirms followers, bio, and recent posts. Filter to Toronto, 20K to 100K followers, posted in the last month.
2. `find_paths`: Apify pulls each top creator's following list. StanOS intersects it with the user's connections and ranks the paths.
3. StanOS texts: "Priya knows @glambyjess, and Jess follows her back. Ask Priya?"
4. The user replies YES. `send_ask` asks Priya in her thread if she's a StanOS user. If not, StanOS writes the message for the user to send.
5. Priya says yes. If Jess is a StanOS user, StanOS asks her. Once she says yes, `open_intro` creates the group. Otherwise Priya gets a blurb to forward to Jess.
6. `get_offerings` lets the ask name a specific product or a joint meetup ticket.

### 2. Event room radar

"Going to this tonight: luma.com/xyz. Who should I meet?"

1. `load_event` reads the public guest list. If the page needs sign-in, the user connects Luma once in Kernel. Screenshots of the guest list work as a fallback.
2. `my_network` matches attendees against the user's connections: "You know 4 people going."
3. `find_paths` on the attendees who fit the user's goal finds which friend at the event knows them.
4. StanOS texts: "Sam is going and knows Lena from Cohere. Ask Sam to introduce you there?"
5. On yes from Sam and Lena, StanOS sends a reminder during the event: "Sam's ready, he's by the stage."
6. Afterwards, a voice note records the new connection and schedules a follow-up.

### 3. Sponsor intro on X

"Get me in front of Vercel's creator partnerships team."

1. `lookup_person` uses X user search and Exa to find people in that role, confirming they still work there.
2. `find_paths` pulls each target's following list and intersects it with the user's connections.
3. The agent drafts a three-line pitch the friend can forward, using the user's profile and top posts.
4. On YES, `send_ask` reaches the friend: in their StanOS thread if they're a user, otherwise by X DM through Composio.
5. On the friend's yes, `open_intro` starts the intro. If 3 days pass with no reply, StanOS offers the next path.
