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

## Database setup

With the Supabase CLI and Docker installed:

```sh
supabase db start
supabase db reset
```

Set `DATABASE_URL` in `.env.local` to the local Postgres connection string shown in [.env.example](.env.example). The reset command rebuilds the local database using the migrations and seed in `supabase/`.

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
