import postgres from "postgres"

// On globalThis, not in module scope: `next dev` re-evaluates modules on every
// hot reload, and a module-scoped client would leave its pool open each time.
const globalDb = globalThis as unknown as { __stanosDb?: postgres.Sql }

/** The process-wide Postgres client. Throws if DATABASE_URL is not set. */
export function db(): postgres.Sql {
  if (globalDb.__stanosDb) return globalDb.__stanosDb
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")
  globalDb.__stanosDb = postgres(url, {
    // Supabase's transaction-mode pooler doesn't support prepared statements.
    prepare: false,
    max: 5,
    connect_timeout: 10,
    idle_timeout: 20,
    connection: { statement_timeout: 5000, application_name: "stanos" },
  })
  return globalDb.__stanosDb
}
