# 0001: postgres.js as the database client

**Decision:** The server talks to Supabase Postgres with [postgres.js](https://github.com/porsager/postgres), one client per process, created in `lib/db/client.ts`. No other database client is added.

**Why:**

- The data model is mostly plain SQL: aggregate queries such as friend availability, the `paths_to` function, and soon row locks for the job runner and transactions for intro state changes. postgres.js runs that SQL as written, with parameters bound by tagged templates.
- Tests need only Postgres, which CI already starts with `supabase db start`.

**Rejected:**

- **supabase-js:** it reads and writes through PostgREST over HTTP. Aggregates, locks and multi-step transactions would each need a SQL function behind an RPC call, and tests would need the full local Supabase stack. Its Storage helpers may still be worth adding for export uploads; that would be a separate decision.
- **An ORM or query builder:** a second layer over a schema that the migrations already define, with no query that needs it.

**Consequences:**

- On Vercel, `DATABASE_URL` must be the Supabase pooler's transaction-mode URL, which doesn't support prepared statements, so the client sets `prepare: false`.
- Every query sets a statement timeout (5 seconds), and connections time out after 10 seconds.
