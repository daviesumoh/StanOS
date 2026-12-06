// The cache's saves and its load at startup (lib/cache-store.ts), against a database loaded with
// supabase/seed.sql. Each change mirrors what lib/cache.ts does in memory. Each test rolls back.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { applyCacheOps, loadCache } from "@/lib/cache-store"
import { db } from "@/lib/db/client"

const sql = db()
after(() => sql.end())

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await body(tx); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}

const rows = (tx: postgres.TransactionSql, namespace: string) =>
  tx<{ key: string; value: unknown; expires_at: Date | null }[]>`select key, value, expires_at from cache_entries where namespace = ${namespace} order by key`
const later = "2027-01-01T00:00:00.000Z"

describe("applyCacheOps", () => {
  test("a set saves the value as json with its expiry, and a second set replaces both", async () => {
    await inRollback(async (tx) => {
      await applyCacheOps(tx, [
        ["set", "t-cache", "card", { name: "Maya", links: ["a", "b"], n: 3 }, later],
        ["set", "t-cache", "flag", true, null],
        ["set", "t-cache", "text", "plain words", null],
      ])
      assert.deepEqual([...await rows(tx, "t-cache")], [
        { key: "card", value: { name: "Maya", links: ["a", "b"], n: 3 }, expires_at: new Date(later) },
        { key: "flag", value: true, expires_at: null },
        { key: "text", value: "plain words", expires_at: null },
      ])
      await applyCacheOps(tx, [["set", "t-cache", "card", [1, 2], null]])
      assert.deepEqual((await rows(tx, "t-cache"))[0], { key: "card", value: [1, 2], expires_at: null })
    })
  })

  test("a delete removes one key; a clear removes one namespace, or every entry", async () => {
    await inRollback(async (tx) => {
      await applyCacheOps(tx, [
        ["set", "t-a", "1", 1, null], ["set", "t-a", "2", 2, null], ["set", "t-b", "1", 1, null],
        ["delete", "t-a", "1"],
      ])
      assert.deepEqual((await rows(tx, "t-a")).map((r) => r.key), ["2"])
      await applyCacheOps(tx, [["clear", "t-a"]])
      assert.deepEqual([(await rows(tx, "t-a")).length, (await rows(tx, "t-b")).length], [0, 1])
      await applyCacheOps(tx, [["clear", null]])
      assert.equal((await tx`select count(*)::int as n from cache_entries`)[0].n, 0)
    })
  })

  test("deleting a key that isn't saved is not an error", async () => {
    await inRollback(async (tx) => {
      const result = await applyCacheOps(tx, [["delete", "t-none", "missing"], ["clear", "t-none"]])
      assert.deepEqual(result, { applied: 2, refused: [] })
    })
  })

  test("a change the database refuses is skipped by its kind and code; the rest are saved", async () => {
    await inRollback(async (tx) => {
      const result = await applyCacheOps(tx, [
        ["set", "Bad Name", "k", 1, null],
        ["set", "t-cache", "nul", "a\u0000b", null],
        ["set", "t-cache", "kept", 1, null],
      ])
      assert.deepEqual(result.refused, [{ op: "set", code: "23514" }, { op: "set", code: "22P05" }])
      assert.equal(result.applied, 1)
      assert.deepEqual((await rows(tx, "t-cache")).map((r) => r.key), ["kept"])
    })
  })

  test("an empty batch saves nothing", async () => {
    await inRollback(async (tx) => assert.deepEqual(await applyCacheOps(tx, []), { applied: 0, refused: [] }))
  })
})

describe("loadCache", () => {
  test("returns live entries with their expiry in ms, and deletes expired ones", async () => {
    await inRollback(async (tx) => {
      await tx`delete from cache_entries`
      await applyCacheOps(tx, [
        ["set", "t-load", "live", { v: 1 }, later],
        ["set", "t-load", "forever", "x", null],
        ["set", "t-load", "gone", 1, "2020-01-01T00:00:00.000Z"],
      ])
      const loaded = await loadCache(tx)
      assert.deepEqual(loaded.sort((a, b) => a.key.localeCompare(b.key)), [
        { namespace: "t-load", key: "forever", value: "x", exp: null },
        { namespace: "t-load", key: "live", value: { v: 1 }, exp: Date.parse(later) },
      ])
      assert.deepEqual((await rows(tx, "t-load")).map((r) => r.key), ["forever", "live"])
    })
  })

  test("reads the seed's entries", async () => {
    const loaded = await loadCache(sql)
    assert.deepEqual(loaded.find((e) => e.namespace === "optin"), { namespace: "optin", key: "+14165550101", value: true, exp: null })
  })
})
