# Onboarding and opting in data

How someone goes from a first text to a StanOS that knows their network, with every source opt-in,
explained in one line, and removable by text. Code: `lib/onboarding/optin.ts`, `lib/sync/*`.
This is a living spec: amend the "Later" table as sources land (Davies, #1 and #62).

## The first texts

On mobile, the site's entry point opens Messages. Login, signup, and profile onboarding URLs
show the same messaging handoff instead of web forms. The agent gets the phone identity from
the incoming message, then asks for the remaining details below; no web account or password
is required to start or resume the conversation. Desktop web authentication remains available.

1. **"What's your name?"**, then **"What's your email?"**.
2. **Handles:** "Send whichever you want to connect: LinkedIn, X, Instagram, or TikTok", or SKIP.
   Instagram + X start the public following-list read (Apify, cached 7 days).
3. **The offer**, in the same reply as the last step:
   > Want better intros? Connect what you'd like me to use (reply 1, 2, both, or SKIP):
   > 1. Google: who you email and meet (names and dates only, never what you wrote). I'll also spot the Luma, Eventbrite and Partiful events on your calendar.
   > 2. Eventbrite: your upcoming tickets, so I can line up intros before you go.
   > Text "what do you know about me" anytime to see or remove it.
4. A pick sends Composio sign-in links. When the sync finishes, StanOS texts what it found
   ("Google is synced: 214 people you've emailed, 38 you've met").

**No password over text.** It would sit in the chat history. Someone who wants the web app texts
**"web login"** and sets one then.

Only a pure pick answers the offer ("1", "google", "both", "connect eventbrite"). Anything else,
including "disconnect google" or a question that mentions Google, goes on to the normal flow. The
offer lasts 12 hours and is answered once.

## Asking at the right moment

When StanOS finds no way in ("nobody in your network is connected to them yet"), it adds once:
"Want me to look harder? Text "connect google" and I'll check who you've emailed and met."

## Sources today

| Source | How | What's read | What it gives ranking |
|---|---|---|---|
| Gmail | Composio (Google sign-in) | Sent mail headers for a year: who and when, never bodies | `email_count`, `last_email_at` per person |
| Google Calendar | Composio | Events: attendees (meetings of 8 or fewer), times, links | `met_count`, `last_met_at`; upcoming event links |
| Google Contacts | Composio (with Gmail) | Names, emails, phones | `in_contacts`, phone numbers |
| Eventbrite | Composio (OAuth) | `users/me/orders`, future only: event name, date, URL | Event heads-ups (below) |
| Luma, Partiful, Meetup, Eventbrite pages | Calendar invites carry the link; or the user texts it | The public event page | Hosts and visible guests → paths |
| Instagram, X following lists | Handles at sign-up; Apify | Public following lists | `follows` both ways |

**Event heads-ups:** an event on the calendar within two days, or an Eventbrite ticket within
three, gets one text: who's going that's worth meeting and who can introduce you (the same reader
as a pasted link, `lib/tools/live.ts`).

**Luma has no sign-in** (no Composio toolkit, and its API is for calendar owners). Calendar invites
cover the events someone RSVPed to.

## Seeing and removing

- **"what do you know about me"**: name and handles, each source connected or not, counts per
  source, and the size of their network.
- **"disconnect google"** / **"disconnect eventbrite"**: stops the sync, deletes the Composio
  connection (the tokens), and drops what that source added. A tie only that source gave is
  removed; email counts go with Gmail, meetings with Calendar. Ties from other sources stay.
  Logged in the network overlay, so a restart doesn't bring it back.
- **Gap:** person rows created from Gmail (a contact's name and email) stay until the Postgres
  store (#2) can delete people no one else references.

## Later (amend as sources land)

| Source | Route | Blocker / owner |
|---|---|---|
| X via Composio (per user) | Sign-in, following list, DMs (30 days) | Built and tested by Davies; one X app or two (#1) |
| Instagram via Composio | DMs and send (24-hour window) | Business/creator accounts only; Davies (#62) |
| LinkedIn | Data export upload (Connections.csv, messages) | Export takes ~24 h; upload page |
| Instagram / X / TikTok exports | Upload the archive zip | `npm run ingest` exists; needs a web upload |
| Phone contacts | Share a contact card (vCard) in iMessage | Linq attachment parsing |
| Event look-ahead | Public Luma city pages and Eventbrite search for the user's topics | Discovery, not sign-in; ~2–3 h |
| Engagement ties (replies, quotes, mentions) | X API, Composio | Davies's ranking proposal (#62) |
