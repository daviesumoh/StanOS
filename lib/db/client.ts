import postgres from "postgres"

let client: postgres.Sql | undefined

/** The process-wide Postgres client. Throws if DATABASE_URL is not set. */
export function db(): postgres.Sql {
  if (client) return client
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")
  client = postgres(url, {
    // Supabase's transaction-mode pooler doesn't support prepared statements.
    prepare: false,
    max: 5,
    connect_timeout: 10,
    idle_timeout: 20,
    connection: { statement_timeout: 5000, application_name: "stanos" },
  })
  return client
}
