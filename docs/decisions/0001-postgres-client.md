# 0001: postgres.js as the database client

**Decision:** The server talks to Supabase Postgres with [postgres.js](https://github.com/porsager/postgres), one client per process, created in `lib/db/client.ts`. No other database client is added.

**Why:**

- The data model is mostly plain SQL: aggregate queries such as friend availability, the `paths_to` function, and soon row locks for the job runner and transactions for intro state changes. postgres.js runs that SQL as written, with parameters bound by tagged templates.
- Tests need only Postgres, which CI already starts with `supabase db start`.

**Rejected:**

- **supabase-js:** it reads and writes through PostgREST over HTTP. Aggregates, locks and multi-step transactions would each need a SQL function behind an RPC call, and tests would need the full local Supabase stack. Its Storage helpers may still be worth adding for export uploads; that would be a separate decision.
- **An ORM or query builder:** a second layer over a schema that the migrations already define, with no query that needs it.

**Consequences:**

- Production is one long-lived Railway process, not a Vercel function. `DATABASE_URL` is still often Supabase's transaction-mode pooler, which does not support prepared statements, so the client sets `prepare: false`. That setting is harmless on a direct connection.
- Queries run through `withTimeout`, which sets a 5 second statement timeout with `SET LOCAL` inside the query's own transaction. Supabase's transaction-mode pooler doesn't apply settings sent when a connection opens, so a timeout set on the client would only hold locally. Each query costs a `BEGIN` and a `COMMIT` more.
- Connecting times out after 10 seconds.
