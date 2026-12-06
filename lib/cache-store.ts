// The cache in Postgres (cache_entries). lib/cache.ts keeps reading its in-memory map; with a
// database the map is loaded from here at startup, and each change is queued and saved here, as
// cache.json was saved a second after each change.

import type postgres from "postgres"
import { limitStatements } from "@/lib/db/client"
import { applyEach } from "@/lib/db/write-behind"

/** A change to the cache. An expiry is an ISO time; null never expires. */
export type CacheOp =
  | ["set", string, string, unknown, string | null]
  | ["delete", string, string]
  | ["clear", string | null]

export async function applyCacheOps(tx: postgres.TransactionSql, ops: CacheOp[]) {
  await limitStatements(tx)
  return applyEach(tx, ops, applyOne)
}

async function applyOne(sql: postgres.TransactionSql, op: CacheOp): Promise<void> {
  switch (op[0]) {
    case "set": {
      const [, namespace, key, value, expiresAt] = op
      await sql`
        insert into cache_entries (namespace, key, value, expires_at)
        values (${namespace}, ${key}, ${sql.json(value as postgres.JSONValue)}, ${expiresAt})
        on conflict (namespace, key) do update
          set value = excluded.value, expires_at = excluded.expires_at, updated_at = now()`
      return
    }
    case "delete":
      await sql`delete from cache_entries where namespace = ${op[1]} and key = ${op[2]}`
      return
    case "clear":
      if (op[1] == null) await sql`delete from cache_entries`
      else await sql`delete from cache_entries where namespace = ${op[1]}`
  }
}

export type CacheRow = { namespace: string; key: string; value: unknown; exp: number | null }

/** Deletes expired entries, then returns the rest (124 KB on the live server in Dec 2026). */
export async function loadCache(sql: postgres.Sql | postgres.TransactionSql): Promise<CacheRow[]> {
  const run = async (tx: postgres.TransactionSql) => {
    await limitStatements(tx)
    await tx`delete from cache_entries where expires_at <= now()`
    return tx<{ namespace: string; key: string; value: unknown; expires_at: Date | null }[]>`
      select namespace, key, value, expires_at from cache_entries`
  }
  const rows = "savepoint" in sql ? await sql.savepoint(run) : await sql.begin(run)
  return rows.map((r) => ({ namespace: r.namespace, key: r.key, value: r.value, exp: r.expires_at ? r.expires_at.getTime() : null }))
}
