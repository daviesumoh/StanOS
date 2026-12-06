# StanOS

StanOS is an iMessage agent that turns the people you already know into introductions. You text who you want to meet. StanOS finds a friend who can connect you, asks each person in their own thread, and opens the intro only after every yes.

A no, or silence for three days, closes that path. StanOS then offers the next one. A group intro is created when everyone in it already uses StanOS. Otherwise the friend gets a short blurb to forward.

The app is Next.js. Messages arrive through [Linq](https://linqapp.com). Conversations, intros, and the network live in Postgres or in files under `STANOS_DATA_DIR`. The agent model is swappable. With no key set, a scripted model runs the demo and the tests.

## How a request moves

1. Someone texts StanOS. The gateway identifies them by phone number and stores the message.
2. A short yes or no on an open intro is recorded by the gateway. Any other message goes to the agent.
3. The agent searches that sender's network, ranks paths, and drafts the ask. Every tool call runs as the sender. Nothing is sent to another person until the right yes is on record: the user's yes before asking a friend, then each next person's yes before they are contacted or added to a group.
4. Work that takes minutes (following-list scrapes, exports) runs in the job runner. StanOS replies when it finishes.

| Who | How StanOS reaches them |
| --- | --- |
| A StanOS user | iMessage, in their private thread |
| Someone on X, when the user has connected X | X DM from the user's account, through Composio |
| Anyone else | A draft the user sends themselves |

The same graph is on the web: `/inbox?view=stan` to ask StanOS, `/inbox` for intros, `/inbox?view=asks` for people who need you, plus `/network`, `/people`, `/graph`, and `/connect`.

## Quick start

Use Node.js 24 (the version CI uses) and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). A blank `.env.local` is enough: the server uses the scripted model and the seed network, and message delivery is simulated.

Walk an introduction without Linq or a database:

```sh
npm run demo
npm run demo -- --decline
```

`--decline` is the path where the target says no.

Text the local agent without a phone. The dev server has to be running.

```sh
npm run text -- +16475550100 hi
```

To receive a real iMessage on this machine, leave `npm run dev` running and forward Linq in another terminal:

```sh
npm run linq:local
```

See which integrations this machine can use:

```sh
npm run doctor
npm run doctor -- https://your-host.example
```

The second form also reads that server's `/api/health`.

## Configuration

Settings live in [`.env.example`](.env.example), which documents each variable. The server starts with all of them empty. Set a row when you want that feature.

| Variables | What they turn on |
| --- | --- |
| `LINQ_API_KEY`, `LINQ_WEBHOOK_SECRET` | Real iMessage sends and signed webhooks. `LINQ_API_KEY` comes from `linq tokens show`. |
| `DATABASE_URL`, `STANOS_STORE=postgres` | Users, chats, messages, intros, jobs, the network, the cache, and feedback in Postgres. |
| `STANOS_MODEL`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` | A live model. Unset `STANOS_MODEL` keeps the scripted one. |
| `STANOS_PUBLIC_URL` | Origin for login cookies and OAuth returns. Locally, `http://localhost:3000`. |
| `AUTH_SECRET` | Login cookie signing. Required in production. |
| `COMPOSIO_API_KEY`, `COMPOSIO_TWITTER_AUTH_CONFIG_ID` | Per-user X, plus live Gmail, Calendar, and Contacts. |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_LOGIN_KEY` | DMs for the @StanOS account itself. |
| `APIFY_TOKEN` | Following-list scrapes at sign-up and inside `find_paths`. |
| `CRON_SECRET` | Bearer token for `GET /api/jobs/due`. |
| `STANOS_DATA_DIR` | File-backed state. Default `./data`. On Railway, `/data`. |
| `STANOS_NETWORK` | Network files from `npm run ingest`, comma-separated, instead of the seed. |
| `STANOS_SEARCH=hybrid` | Embedding search. Unset uses keywords. The local model is about 25 MB on first use. |

OpenRouter, for the live agent:

```sh
STANOS_MODEL=openai:anthropic/claude-sonnet-5.5
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_API_KEY=...
STANOS_REASONING_EFFORT=medium
```

`STANOS_PERSIST` defaults to on. Set it to `0` only when a process should keep state in memory (the test suite does this).

## Local database

With the Supabase CLI and Docker:

```sh
supabase db start
supabase db reset
```

Point `DATABASE_URL` at the local Postgres URL in `.env.example`:

```
postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

`supabase db reset` rebuilds the database from the migrations and seed in `supabase/`. With `STANOS_STORE=postgres` as well, the server stores users, chats, messages, intros, jobs, the network, the cache, and feedback there.

The network is loaded into memory at startup, so run one server process. `npm test` uses an in-memory store. `npm run test:db` is the suite that needs `DATABASE_URL`.

Import your own exports into a network file:

```sh
npm run ingest -- ~/Downloads/instagram.zip ~/Downloads/Connections.csv contacts.vcf \
  --email you@gmail.com --name "Your Name"
```

Set `STANOS_NETWORK` to the file it writes (under `data/`, which is gitignored). Several files merge into one graph.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Next.js development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm test` | TypeScript tests in `tests/` |
| `npm run test:db` | Postgres integration tests. Requires `DATABASE_URL` |
| `supabase test db` | SQL tests against local Supabase |
| `npm run demo` | Introduction flow on the seed network |
| `npm run demo -- --decline` | Same flow, with the target declining |
| `npm run text -- <from> <message>` | Inbound message without Linq. Requires `npm run dev` |
| `npm run linq:local` | Forward Linq webhooks to `http://127.0.0.1:3000/api/linq/webhook` |
| `npm run ingest -- <paths…>` | Parse exports into a network file |
| `npm run doctor` | Print which local settings and keys are usable |

## Deploy

Production is one long-lived process. Web accounts, connected-account mappings, and pending OAuth attempts are files and process memory, and the network is loaded once at startup. `railway.json` pins `numReplicas: 1`, requires a volume at `/data`, and health-checks `/api/health`. The volume mount does not set the directory the app writes to: set `STANOS_DATA_DIR=/data` yourself. Add a shared database before running more than one replica.

`STANOS_PUBLIC_URL` is the HTTPS origin people actually open (Railway domain or custom domain, no path). Login cookies, account redirects, and Composio return URLs are built from it. Production rejects a missing value, a non-HTTPS value, and a loopback host. Login and connection pages redirect to that origin before they set a host-only cookie.

Two X callbacks are easy to mix up:

- **A user's X connection** uses Composio and returns to `<STANOS_PUBLIC_URL>/api/accounts/x/complete`. X has no Composio-managed OAuth app, so `COMPOSIO_TWITTER_AUTH_CONFIG_ID` must be the project's custom Twitter auth config (`ac_…`). A Composio API key alone is not enough. Register that config's `oauth_redirect_uri` in the X developer app. That URI is Composio's provider callback.
- **The @StanOS bot** logs in at `/api/x/login` with `X_CLIENT_ID` and `X_CLIENT_SECRET`. Its developer-portal callback is `<STANOS_PUBLIC_URL>/api/x/callback`.

`/api/health` reports whether Composio is configured and whether the data directory is persistent and writable. It does not exercise OAuth or prove the volume is the one you mounted. Check those by hand:

1. `npm test` and `npm run build`.
2. Open `/api/health` and confirm Composio and the data directory.
3. Log in on the public HTTPS domain and connect X. Follow the redirects: the callback and the final `/connect?saved=x` stay on that domain.
4. Restart the service and confirm login and the connection are still there. Repeat with a restart between connect and the callback.
5. Cancel at the provider, let an attempt expire, reconnect, and disconnect. A failed attempt shows an error on the public domain and leaves no connection behind.

The iMessage demo deploy, team allowlist, and model settings are in [Live demo](docs/5-live-demo.md).

## Repository

| Path | What it holds |
| --- | --- |
| `app/` | Pages and routes: Linq webhook, auth, account connect, jobs, health |
| `lib/` | Gateway, agent, intros, ranking, ingestion, messaging, database |
| `components/` | Landing page and the workspace UI |
| `supabase/` | Migrations, seed data, SQL tests |
| `tests/` | Automated tests |
| `eval/` | Evaluation sets and runners (search, ranking, safety, drafts, parser, funnel) |
| `fixtures/` | Seed network used by `npm run demo` |
| `scripts/` | Demo, ingest, doctor, and local text |

## Documentation

- [Product and architecture](docs/1-product-and-architecture.md) — channels, the intro sequence, and the three product flows
- [Data model](docs/2-data-model.md) — people, follows, connections, intros, and what is private
- [Agent and ranking](docs/3-agent-and-ranking.md) — tools and the yes gate
- [Ingestion](docs/4-ingestion.md) — which exports and APIs work today
- [Live demo](docs/5-live-demo.md) — running the team demo over iMessage
- [Data and intelligence](docs/6-data-and-intelligence.md) — identity, tie strength, and the shared graph
- [Onboarding](docs/7-onboarding.md) — the first texts and what each connected source adds
