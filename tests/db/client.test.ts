import assert from "node:assert/strict"
import { after, test } from "node:test"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { db, withTimeout } from "@/lib/db/client"

const clientUrl = pathToFileURL(path.resolve("lib/db/client.ts")).href
after(() => db().end())

test("a re-evaluated client module reuses the open pool, as after a hot reload", async () => {
  // A query string makes Node load the module again, as `next dev` does on reload.
  const first = (await import(`${clientUrl}?load=1`)) as typeof import("@/lib/db/client")
  const second = (await import(`${clientUrl}?load=2`)) as typeof import("@/lib/db/client")
  assert.notEqual(first, second, "two separate module instances")
  const sql = first.db()
  assert.equal(second.db(), sql)
  assert.equal((await sql`select 1 as one`)[0].one, 1)
})

test("withTimeout sets a 5 second statement timeout for its query only", async () => {
  const sql = db()
  const [inside] = await withTimeout(sql, (tx) => tx<{ t: string }[]>`select current_setting('statement_timeout') as t`)
  assert.equal(inside.t, "5s")
  const [outside] = await sql<{ t: string }[]>`select current_setting('statement_timeout') as t`
  assert.equal(outside.t, "0", "the client sets no timeout of its own")
})

test("withTimeout cancels a query that runs past 5 seconds", async () => {
  const started = Date.now()
  await assert.rejects(withTimeout(db(), (tx) => tx`select pg_sleep(6)`), { code: "57014" })
  const took = Date.now() - started
  assert.ok(took >= 4900 && took < 5900, `cancelled after ${took} ms`)
})

test("inside a transaction, withTimeout applies through a savepoint", async () => {
  const rollback = new Error("rollback")
  await assert.rejects(
    db().begin(async (tx) => {
      const [row] = await withTimeout(tx, (sp) => sp<{ t: string }[]>`select current_setting('statement_timeout') as t`)
      assert.equal(row.t, "5s")
      throw rollback
    }),
    rollback,
  )
})
