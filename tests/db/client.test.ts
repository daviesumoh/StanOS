import assert from "node:assert/strict"
import { after, test } from "node:test"
import path from "node:path"
import { pathToFileURL } from "node:url"

const clientUrl = pathToFileURL(path.resolve("lib/db/client.ts")).href

test("a re-evaluated client module reuses the open pool, as after a hot reload", async () => {
  // A query string makes Node load the module again, as `next dev` does on reload.
  const first = (await import(`${clientUrl}?load=1`)) as typeof import("@/lib/db/client")
  const second = (await import(`${clientUrl}?load=2`)) as typeof import("@/lib/db/client")
  assert.notEqual(first, second, "two separate module instances")
  const sql = first.db()
  after(() => sql.end())
  assert.equal(second.db(), sql)
  assert.equal((await sql`select 1 as one`)[0].one, 1)
})
