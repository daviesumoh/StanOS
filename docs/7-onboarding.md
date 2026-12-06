# Onboarding and opting in data

How someone goes from a first text to a StanOS that knows their network, with every source opt-in,
explained in one line, and removable by text. Code: `lib/onboarding/optin.ts`, `lib/sync/*`.
The offer text is built in `offerConnections`. Amend the "Later" table when a source in it ships.

## The first texts

On mobile, the site's text button opens Messages to +1 (949) 232-2007. Desktop sign-up and login stay on the web (`/signup`, `/login`). The phone identity comes from the incoming message. `lib/auth/signup-turn.ts` asks for the rest. No password is required to start.

1. A greeting ("hi") also offers web sign-up, once, with a link to `/signup` and the network map. Then **"What's your name?"** A name that is not a greeting is accepted and the next question is **"What's your email?"**
2. **Handles.** The exact ask lists each app on its own line: `ig @name`, `x @name`, `tiktok @name`, `linkedin.com/in/name`, or SKIP. A bare `@name` gets "Which app is @name on?" Instagram or X enqueues a `scrape` job. With `APIFY_TOKEN`, public following lists are cached 7 days.
3. **The offer**, appended when that step finishes and Composio is configured. It is not sent when `COMPOSIO_API_KEY` is missing. The reply choices are the numbers, "all", or SKIP:
   > 1. Google: who you email and meet (names and dates only, never what you wrote). I'll also spot the Luma, Eventbrite and Partiful events on your calendar.
   > 2. Outlook: who you email and meet in Outlook (names and dates only).
   > 3. Eventbrite: your upcoming tickets, so I can line up intros before you go.
   > 4. Your phone contacts: text "add contacts" and I'll show you how.
   > Text "what do you know about me" anytime to see or remove it.
4. A pick sends Composio sign-in links, except contacts, which returns the vCard instructions. When a sync finishes, StanOS texts what it found.

**No password over text.** It would sit in the chat history. Someone who wants the web app texts
**"web login"** and sets one then.

Only a pure pick answers the offer ("1", "google", "all", "connect eventbrite"). Anything else,
including "disconnect google" or a question that mentions Google, goes on to the normal flow. The
offer lasts 12 hours and is answered once.

## Asking at the right moment

When StanOS finds no way in ("nobody in your network is connected to them yet"), it adds once:
"Want me to look harder? Text "connect google" and I'll check who you've emailed and met."

## Reading your own posts

When a user gives their X handle at sign-up, StanOS reads their last 3 posts, then once a day any newer ones, up to 5 (`lib/onboarding/post-watch.ts`). Only the user's own words are read: SocialCrawl's Posts tab has no replies, and reposts are dropped. That costs 1 SocialCrawl credit per user per day, and nothing is read without `SOCIALCRAWL_API_KEY`.

The agent reads each post as the user's own words, not as a text to StanOS. A post that asks for someone, such as "who here works at Linq… need that internship", becomes a request. The agent then searches and finds paths as usual. If it finds a path, StanOS texts the proposal ("Saw your post about Linq…") at a good time: 10:00 to 20:00 Toronto time, and not within 30 minutes of the user's last message. The user answers YES or NO as usual. If a post asks for nobody, or has no path, nothing is sent and its request is closed.

A run sends at most one suggestion. A failed read is retried the next day from the same post, so no post is skipped. Users who signed up earlier are started with `npm run watch-posts -- --write`, but only once the live app has this code. An older job loop would read the watch job as a sign-up and text the user a sign-up message.

## Sources today

| Source | How | What's read | What it gives ranking |
|---|---|---|---|
| Gmail | Composio (Google sign-in) | Sent mail headers for a year: who and when, never bodies | `email_count`, `last_email_at` per person |
| Google Calendar | Composio | Events: attendees (meetings of 8 or fewer), times, links | `met_count`, `last_met_at`; upcoming event links |
| Google Contacts | Composio (with Gmail) | Names, emails, phones | `in_contacts`, phone numbers |
| Outlook mail and calendar | Composio | Names and dates only, same rule as Google | `outlook` / `outlook_calendar` ties |
| Eventbrite | Composio (OAuth) | `users/me/orders`, future only: event name, date, URL | Event heads-ups (below) |
| Phone contacts | vCard attached in iMessage, or the export steps from "add contacts" | Names, numbers, emails. Matched by phone or email, never by name alone | `phone_contacts`. "disconnect contacts" removes them |
| Luma, Partiful, Meetup, Eventbrite pages | Calendar invites carry the link; or the user texts it | The public event page | Hosts and the guests that page shows → paths |
| Instagram, X following lists | Handles at sign-up; Apify | Public following lists | `follows` both ways |

**Event heads-ups:** an event on the calendar within two days, or an Eventbrite ticket within
three, gets one text: who's going that's worth meeting and who can introduce you (the same reader
as a pasted link, `lib/tools/live.ts`).

**Luma has no sign-in** (no Composio toolkit, and its API is for calendar owners). Calendar invites
cover the events someone RSVPed to.

## Seeing and removing

- **"what do you know about me"**: name and handles, each source connected or not, counts per
  source, and the size of their network.
- **"disconnect google"**, **"disconnect outlook"**, **"disconnect eventbrite"**, **"disconnect contacts"**: stops that sync, deletes the Composio connection when there is one, and drops ties that source added. Ties from other sources stay.
- **Gap:** person rows created only from Gmail (a name and an email) are not deleted just because the source is disconnected, if another row still references them.

## Sources that were still ahead of the first spec

| Source | Route | Where it stands |
|---|---|---|
| X via Composio (per user) | Sign-in at `/connect` and `/api/accounts/x/complete`. Needs `COMPOSIO_TWITTER_AUTH_CONFIG_ID` | Built. Separate from the @StanOS bot at `/api/x/login` |
| @StanOS DMs | Encrypted X Chat, keys on the data volume (`lib/x/chat.ts`) | Built. Classic polling is still in `lib/x/poll.ts` |
| Export upload | `/connect/export` and `lib/ingest/upload.ts`, same parsers as `npm run ingest` | Built for the kinds in `lib/ingest/detect.ts`, including LinkedIn, Instagram, X, and TikTok |
| Phone contacts | vCard in the thread (`lib/onboarding/contacts.ts`) | Built. "add contacts" explains the iPhone export |
| Instagram DMs via Composio | Send inside the 24-hour window | Not built. Business and creator accounts only, if it is added |
| Event look-ahead | Public Luma city pages and Eventbrite search | Not built. A pasted link and calendar invites work |
| Engagement ties (replies, quotes, mentions) | Would feed `rank.ts` | Not built. See [Data and intelligence](6-data-and-intelligence.md), which is a proposal |
| Logged-in LinkedIn or Instagram pages | `read_logged_in_page` | Stub. Screenshots work |
