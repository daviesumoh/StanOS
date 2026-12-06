import type postgres from "postgres"

/** Resolves once some session is waiting on an advisory lock, so a test knows a save is blocked. */
export async function blockedOnLock(sql: postgres.Sql) {
  for (const deadline = Date.now() + 5000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 10))) {
    const waiting = await sql`select 1 from pg_locks where locktype = 'advisory' and not granted`
    if (waiting.length) return
  }
  throw new Error("no save started waiting on the lock within 5 s")
}
