// Runs against a database with the migrations applied (DATABASE_URL).
import assert from "node:assert/strict"
import { after, test } from "node:test"
import { INTENTS } from "@/lib/auth/types"
import { db } from "@/lib/db/client"

const sql = db()
after(() => sql.end())

test("the intents the web form offers are the ones users.intents accepts", async () => {
  const [row] = await sql<{ def: string }[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'users_intents_check'`
  assert.deepEqual([...row.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort(), [...INTENTS].sort())
})
