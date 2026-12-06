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

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/**
 * The live entries of a saved cache.json as changes for applyCacheOps. Ids in `idMap` (the disk
 * migration's old -> new ids) are replaced in keys and values, since entries such as feedback
 * notes and intro hand-offs are keyed by or hold user and person ids. Throws if the file isn't an
 * object; entries not shaped as lib/cache.ts saves them are counted and left out.
 */
export function cacheCopy(saved: unknown, idMap: Record<string, string>, now: number) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("cache.json is not an object of entries")
  const skipped = { expired: 0, cleared: 0, malformed: 0 }
  let rewritten = 0
  const swap = (text: string) => text.replace(UUID, (id) => idMap[id.toLowerCase()] ?? id)
  const ops: CacheOp[] = []
  for (const [stored, entry] of Object.entries(saved)) {
    const cut = stored.indexOf("\u0000")
    const e = entry as { v?: unknown; exp?: unknown } | null
    if (cut < 1 || !e || typeof e !== "object" || !(e.exp === null || typeof e.exp === "number")) { skipped.malformed++; continue }
    if (e.exp !== null && e.exp <= now) { skipped.expired++; continue }
    if (e.v == null) { skipped.cleared++; continue }
    const before = JSON.stringify([stored, e.v])
    const after = swap(before)
    if (after !== before) rewritten++
    const [key, value] = JSON.parse(after) as [string, unknown]
    const at = key.indexOf("\u0000")
    ops.push(["set", key.slice(0, at), key.slice(at + 1), value, e.exp === null ? null : new Date(e.exp).toISOString()])
  }
  return { ops, skipped, rewritten }
}
