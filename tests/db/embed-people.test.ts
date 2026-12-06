// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). Each test rolls back.
// Seed: 10 people; Sam and Lena carry the affiliation "Toronto Tech Week"; one placeholder vector
// under the model 'seed-placeholder'.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { hashEmbedder, type Embedder } from "@/lib/embed/embedder"
import { embedPeople, peopleToEmbed } from "@/lib/network/embed-people"

const sql = db()
after(() => sql.end())

const SAM = "10000000-0000-4000-8000-000000000003", MIA = "10000000-0000-4000-8000-000000000007"

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.Sql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await body(tx as unknown as postgres.Sql); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}

/** A 384-d hash embedder that records every text it is asked to embed. */
function spy(model = "hash-384"): Embedder & { texts: string[] } {
  const inner = hashEmbedder(384)
  const texts: string[] = []
  return { model, dim: 384, texts, async embed(batch) { texts.push(...batch); return inner.embed(batch) } }
}
const stored = (tx: postgres.Sql, model: string) => tx<{ person_id: string }[]>`select person_id from person_embeddings where model = ${model} order by person_id`

describe("embedPeople", () => {
  test("a dry run counts the work and neither embeds nor saves", async () => {
    await inRollback(async (tx) => {
      const e = spy()
      assert.deepEqual(await embedPeople(tx, e, { write: false }), { people: 10, embedded: 10, unchanged: 0, deferred: 0 })
      assert.equal(e.texts.length, 0)
      assert.equal((await stored(tx, e.model)).length, 0)
    })
  })

  test("everyone is embedded once; a second run with nothing new embeds nobody", async () => {
    await inRollback(async (tx) => {
      await embedPeople(tx, spy(), { write: true })
      assert.equal((await stored(tx, "hash-384")).length, 10)
      const again = spy()
      assert.deepEqual(await embedPeople(tx, again, { write: true }), { people: 10, embedded: 0, unchanged: 10, deferred: 0 })
      assert.equal(again.texts.length, 0, "the model is never called")
    })
  })

  test("a changed bio re-embeds only that person", async () => {
    await inRollback(async (tx) => {
      await embedPeople(tx, spy(), { write: true })
      await tx`update people set bio = 'Glassblower' where id = ${SAM}`
      const e = spy()
      assert.deepEqual(await embedPeople(tx, e, { write: true }), { people: 10, embedded: 1, unchanged: 9, deferred: 0 })
      assert.match(e.texts[0], /Glassblower/)
    })
  })

  test("each model keeps its own vectors; the seed's placeholder stays", async () => {
    await inRollback(async (tx) => {
      await embedPeople(tx, spy("model-a"), { write: true })
      const b = await embedPeople(tx, spy("model-b"), { write: true })
      assert.equal(b.embedded, 10, "model-a's vectors don't count for model-b")
      assert.equal((await stored(tx, "model-a")).length, 10)
      assert.equal((await stored(tx, "seed-placeholder")).length, 1)
    })
  })

  test("limit embeds that many and leaves the rest for the next run", async () => {
    await inRollback(async (tx) => {
      assert.deepEqual(await embedPeople(tx, spy(), { write: true, limit: 4 }), { people: 10, embedded: 4, unchanged: 0, deferred: 6 })
      assert.deepEqual(await embedPeople(tx, spy(), { write: true }), { people: 10, embedded: 6, unchanged: 4, deferred: 0 })
      await assert.rejects(() => embedPeople(tx, spy(), { write: true, limit: 0 }), /limit/)
    })
  })

  test("a model that returns the wrong size saves nothing and stops the run", async () => {
    await inRollback(async (tx) => {
      const wrong: Embedder = { model: "wrong", dim: 256, embed: (t) => hashEmbedder(256).embed(t) }
      await assert.rejects(() => embedPeople(tx, wrong, { write: true }), /384/)
      assert.equal((await stored(tx, "wrong")).length, 0)
    })
  })
})

describe("peopleToEmbed", () => {
  test("an affiliate badge stands in for a missing company; a profile's own company wins", async () => {
    const people = await peopleToEmbed(sql, "hash-384")
    const text = (id: string) => people.find((p) => p.id === id)!.text
    assert.match(text(SAM), /Toronto Tech Week/)
    const lena = text("10000000-0000-4000-8000-000000000004")
    assert.match(lena, /Cohere/)
    assert.doesNotMatch(lena, /Toronto Tech Week/)
  })

  test("someone with no bio is still embedded from their name, and the hash depends on the model", async () => {
    const a = await peopleToEmbed(sql, "model-a"), b = await peopleToEmbed(sql, "model-b")
    const mia = a.find((p) => p.id === MIA)!
    assert.match(mia.text, /Mia Russo/)
    assert.notEqual(mia.hash, b.find((p) => p.id === MIA)!.hash)
  })

  test("messaging ids are never part of the text", async () => {
    await inRollback(async (tx) => {
      await tx`insert into handles (platform, handle, person_id) values ('whatsapp', '14165550123', ${MIA})`
      const mia = (await peopleToEmbed(tx, "hash-384")).find((p) => p.id === MIA)!
      assert.doesNotMatch(mia.text, /14165550123/)
    })
  })
})

describe("peopleToEmbed with posts", () => {
  test("their newest own posts are part of the text, without links", async () => {
    await inRollback(async (tx) => {
      await tx`insert into posts (platform, post_id, person_id, kind, text, published_at, source)
               values ('x', '77', ${SAM}, 'post', 'demo day recap https://t.co/xyz', now(), 'socialcrawl')`
      const sam = (await peopleToEmbed(tx, "hash-384")).find((p) => p.id === SAM)!
      assert.match(sam.text, /demo day recap/)
      assert.match(sam.text, /founders mixer/)
      assert.doesNotMatch(sam.text, /t\.co/)
      assert.ok(sam.text.indexOf("demo day recap") < sam.text.indexOf("founders mixer"), "newest first")
    })
  })

  test("a new post changes the text, so that person is re-embedded", async () => {
    await inRollback(async (tx) => {
      await embedPeople(tx, spy(), { write: true })
      await tx`insert into posts (platform, post_id, person_id, kind, text, published_at, source) values ('x', '78', ${SAM}, 'post', 'new post', now(), 'socialcrawl')`
      assert.equal((await embedPeople(tx, spy(), { write: true })).embedded, 1)
    })
  })
})
