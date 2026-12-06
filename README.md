# StanOS

StanOS is an iMessage agent that helps people turn their existing network into introductions, collaborations, and sales. It finds relevant people, ranks possible connections, and coordinates introductions with consent from each participant.

The project uses Next.js, React, and TypeScript, with Supabase/Postgres for persistence and Linq for messaging. A local demo runs against seed data with simulated message delivery.

## Quick start

Use Node.js 24 (the version used in CI) and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open [localhost:3000](http://localhost:3000). See [.env.example](.env.example) for the available settings and integration credentials.

To try the backend introduction flow without a Linq account or database:

```sh
npm run demo
```

## Railway deployment

Set `STANOS_PUBLIC_URL` to the service's actual public HTTPS origin (Railway domain or
custom domain, without a path), `COMPOSIO_API_KEY` for users' X connections, and a
stable `AUTH_SECRET` for login cookies. Account redirects and Composio return URLs
use this origin instead of Next.js's internal listener such as `localhost:8080`.
Production rejects missing, non-HTTPS, and loopback public URL settings. Login and
connection pages redirect to the canonical domain before setting host-only cookies.
For local development set `STANOS_PUBLIC_URL=http://localhost:3000`.

X also requires `COMPOSIO_TWITTER_AUTH_CONFIG_ID` set to the project's enabled custom
Twitter OAuth config ID (`ac_...`). X has no Composio-managed OAuth app. The session
must explicitly select the custom config; a Composio API key alone is insufficient.
Register that config's exact `oauth_redirect_uri` in the X developer app. This is
Composio's provider callback, separate from the app's `/api/accounts/x/complete`
return URL and the bot's `/api/x/callback`.

Attach a persistent Railway volume at `/data` and set `STANOS_DATA_DIR=/data`.
The mount requirement in `railway.json` does not set that environment variable.
Keep `numReplicas: 1`: web accounts, connected-account mappings, and pending
connection attempts currently use files and process memory, not shared storage.
Keep `STANOS_PERSIST` enabled. Use a shared database before scaling replicas.

The user-facing X connection uses Composio and returns to
`<STANOS_PUBLIC_URL>/api/accounts/x/complete`. If using a custom OAuth app in
Composio, configure the provider redirect URI supplied by Composio. The separate
bot DM login at `/api/x/login` uses `X_CLIENT_ID`, `X_CLIENT_SECRET`, and the X
developer-portal callback `<STANOS_PUBLIC_URL>/api/x/callback`.

Before releasing a deployment:

1. Run `npm test` and `npm run build`.
2. Confirm `/api/health` reports Composio configured and persistent, writable data.
   This health check alone does not validate OAuth or the volume configuration.
3. Log in on the canonical public domain and connect X. Inspect the browser redirect
   chain: the callback and final `/connect?saved=x` must use that HTTPS domain,
   never `localhost`, `0.0.0.0`, or the service's internal port.
4. Confirm the account shows connected, then restart the service and confirm login
   and the connection survive. Also test a restart between connect and callback.
5. Test provider cancellation, an expired attempt, reconnect, and disconnect. Failed
   attempts must show an error on the public domain and must not create a connection.

## Database setup

With the Supabase CLI and Docker installed:

```sh
supabase db start
supabase db reset
```

Set `DATABASE_URL` in `.env.local` to the local Postgres connection string shown in [.env.example](.env.example). The reset command rebuilds the local database using the migrations and seed in `supabase/`. With `STANOS_STORE=postgres` as well, the server keeps users, chats, messages, intros, jobs, the network, the cache and feedback in that database. The network is loaded into memory at startup, so run one instance. Tests keep everything in memory.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server |
| `npm run build` | Build the app for production |
| `npm start` | Serve the production build |
| `npm test` | Run the main TypeScript test suite |
| `npm run test:db` | Run Postgres integration tests; requires `DATABASE_URL` |
| `supabase test db` | Run database SQL tests against local Supabase |
| `npm run demo -- --decline` | Demonstrate an introduction where the target declines |
| `npm run ingest -- <export-path>` | Import network data from an export |

## Repository guide

- `app/`: web pages and API routes, including the Linq webhook and scheduled jobs.
- `lib/`: agent, messaging, database, ranking, search, and ingestion code.
- `supabase/`: database migrations, seed data, and SQL tests.
- `tests/`: automated tests.
- `eval/`: evaluation datasets and runners.
- `fixtures/`: sample network data used by the demo.
- `scripts/`: demo and ingestion utilities.

## Documentation

- [Product and architecture](docs/1-product-and-architecture.md)
- [Data model](docs/2-data-model.md)
- [Agent and ranking](docs/3-agent-and-ranking.md)
- [Ingestion and supported data sources](docs/4-ingestion.md)

## Contributors

- **Rohan Gottipati** — contributor; README documentation.

See the repository's commit history for additional contributors and their work.
