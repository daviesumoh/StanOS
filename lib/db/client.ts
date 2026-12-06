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
    connection: { application_name: "stanos" },
  })
  return globalDb.__stanosDb
}

/** Gives every later statement in the transaction a 5 second timeout (code 57014 past it). */
export const limitStatements = (tx: postgres.TransactionSql) => tx`set local statement_timeout = '5s'`

/**
 * Runs one query with a 5 second statement timeout; a query that runs longer fails with
 * code 57014. The timeout is set with SET LOCAL in the query's own transaction, because
 * Supabase's transaction-mode pooler doesn't apply settings sent when a connection opens.
 * Called with a transaction, it uses a savepoint, and the timeout lasts until that
 * transaction ends.
 */
export async function withTimeout<T extends readonly postgres.MaybeRow[]>(
  sql: postgres.Sql | postgres.TransactionSql,
  query: (tx: postgres.TransactionSql) => postgres.PendingQuery<T>,
): Promise<T> {
  const run = (tx: postgres.TransactionSql) => [limitStatements(tx), query(tx)] as const
  const [, rows] = "savepoint" in sql ? await sql.savepoint(run) : await sql.begin(run)
  return rows as T
}
