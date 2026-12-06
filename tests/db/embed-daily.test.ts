// The daily embed in the live server (lib/network/embed-daily.ts), against a database loaded with
// supabase/seed.sql: only people whose text changed are embedded, and two servers never run it at once.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import { db } from "@/lib/db/client"
import { hashEmbedder, type Embedder } from "@/lib/embed/embedder"
import { embedChangedPeople } from "@/lib/network/embed-daily"

const sql = db()
const MODEL = "hash-daily-test"
after(async () => {
  await sql`delete from person_embeddings where model = ${MODEL}`
  await sql.end()
})

/** A 384-d hash embedder that can be held mid-batch, to overlap two runs. */
function slow(gate?: Promise<void>): Embedder & { texts: number } {
  const inner = hashEmbedder(384)
  const e = { model: MODEL, dim: 384, texts: 0, async embed(batch: string[]) { e.texts += batch.length; await gate; return inner.embed(batch) } }
  return e
}

describe("embedChangedPeople", () => {
  test("embeds everyone once, then nobody until a text changes", async () => {
    await sql`delete from person_embeddings where model = ${MODEL}`
    const first = await embedChangedPeople(sql, slow())
    assert.equal(first?.embedded, 10)
    const again = await embedChangedPeople(sql, slow())
    assert.deepEqual(again, { people: 10, embedded: 0, unchanged: 10, deferred: 0 })
    await sql.begin(async (tx) => {
      await tx`update people set bio = 'Now a pastry chef' where id = '10000000-0000-4000-8000-000000000007'`
      const changed = await embedChangedPeople(tx, slow())
      assert.equal(changed?.embedded, 1)
      throw new Error("rollback")
    }).catch((e: Error) => { if (e.message !== "rollback") throw e })
  })

  test("a second run while one is going skips instead of embedding twice", async () => {
    await sql`delete from person_embeddings where model = ${MODEL}`
    let open!: () => void
    const gate = new Promise<void>((r) => { open = r })
    const held = slow(gate)
    const running = embedChangedPeople(sql, held)
    while (held.texts === 0) await new Promise((r) => setTimeout(r, 10))
    assert.equal(await embedChangedPeople(sql, slow()), null, "skipped: the first holds the lock")
    open()
    assert.equal((await running)?.embedded, 10)
  })
})
