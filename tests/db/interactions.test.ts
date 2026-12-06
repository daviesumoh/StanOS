// Reading and saving what a target did toward a friend on X (lib/network/interactions.ts), against
// a database loaded with supabase/seed.sql. Each test rolls back.
// Seed: Sam (@sam_okafor_demo, X id 800000003) has replied to Lena (@lena_ortiz_demo) 4 times.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import type { OwnPostsRead } from "@/lib/ingest/x-interactions"
import { interactionsBetween, type InteractionSources } from "@/lib/network/interactions"

const sql = db()
after(() => sql.end())

const SAM = "10000000-0000-4000-8000-000000000003", LENA = "10000000-0000-4000-8000-000000000004"
const AVERY = "10000000-0000-4000-8000-000000000001"

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await body(tx); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}

const reply = (at: string) => ({ post: { published_at: at, author: { username: "sam_okafor_demo" }, ext: { in_reply_to_username: "lena_ortiz_demo" } } })
const quote = { post: { published_at: "2026-12-01T00:00:00.000Z", author: { username: "sam_okafor_demo" }, ext: { quoted_post: { author: { username: "lena_ortiz_demo" } } } } }
const lenaPosts: OwnPostsRead = {
  ownerId: "800000004",
  posts: [{ id: "p1", created_at: "2026-12-02T00:00:00.000Z" }, { id: "p2", created_at: "2026-12-03T00:00:00.000Z" }],
  likers: { p1: { data: [{ id: "800000003", username: "sam_okafor_demo" }, { id: "999", username: "stranger" }] }, p2: { data: [{ id: "800000003" }] } },
  reposters: {}, quotes: {}, replies: {},
}

function counting(over: Partial<InteractionSources> = {}) {
  const calls = { search: [] as string[], own: [] as string[] }
  const sources: InteractionSources = {
    searchPair: async (t, f) => { calls.search.push(`${t}>${f}`); return [reply("2026-12-04T00:00:00.000Z"), quote] },
    ownPosts: async (p) => { calls.own.push(p); return lenaPosts },
    log: () => undefined,
    ...over,
  }
  return { calls, sources }
}

describe("interactionsBetween", () => {
  test("searches the target's posts and reads the friend's own posts, then sums what the target did", async () => {
    await inRollback(async (tx) => {
      const { calls, sources } = counting()
      const got = await interactionsBetween(tx, LENA, SAM, sources)
      assert.deepEqual(calls.search, ["sam_okafor_demo>lena_ortiz_demo"])
      assert.deepEqual(calls.own, [LENA])
      // The seed's 4 replies are more than the search's 1, so 4 stays; the search adds a quote; Sam liked 2 posts.
      assert.deepEqual({ ...got, last_at: null }, { replies: 4, mentions: 0, quotes: 1, reposts: 0, likes: 2, last_at: null })
      assert.equal(got.last_at, "2026-12-04T00:00:00.000Z")
    })
  })

  test("reads run once in 30 days, even when they found nothing", async () => {
    await inRollback(async (tx) => {
      const { calls, sources } = counting({ searchPair: async (t, f) => { calls.search.push(`${t}>${f}`); return [] } })
      await interactionsBetween(tx, LENA, SAM, sources)
      await interactionsBetween(tx, LENA, SAM, sources)
      assert.equal(calls.search.length, 1)
      assert.equal(calls.own.length, 1, "the friend's posts are read once for every target")
      await interactionsBetween(tx, LENA, AVERY, sources)
      assert.equal(calls.own.length, 1)

      await tx`update interaction_reads set read_at = now() - interval '31 days'`
      await interactionsBetween(tx, LENA, SAM, sources)
      assert.equal(calls.search.length, 2)
      assert.equal(calls.own.length, 2)
    })
  })

  test("two routes asking at once pay for one read", async () => {
    await inRollback(async (tx) => {
      const { calls, sources } = counting()
      await Promise.all([interactionsBetween(tx, LENA, SAM, sources), interactionsBetween(tx, LENA, SAM, sources)])
      assert.equal(calls.search.length, 1)
      assert.equal(calls.own.length, 1)
    })
  })

  test("a failed read is logged and tried again next time; what is saved still counts", async () => {
    await inRollback(async (tx) => {
      const logs: string[] = []
      const failing = counting({ searchPair: async () => { throw new Error("SocialCrawl 402: INSUFFICIENT_CREDITS") }, log: (l) => logs.push(l) })
      const got = await interactionsBetween(tx, LENA, SAM, failing.sources)
      assert.equal(got.replies, 4, "the seed's replies")
      assert.match(logs.join("\n"), /INSUFFICIENT_CREDITS/)
      const { calls, sources } = counting()
      await interactionsBetween(tx, LENA, SAM, sources)
      assert.equal(calls.search.length, 1, "retried")
    })
  })

  test("a friend who hasn't connected X isn't marked as read, so a later connection is read", async () => {
    await inRollback(async (tx) => {
      const first = counting({ ownPosts: async () => null })
      await interactionsBetween(tx, LENA, SAM, first.sources)
      const { calls, sources } = counting()
      await interactionsBetween(tx, LENA, SAM, sources)
      assert.equal(calls.own.length, 1)
    })
  })

  test("without sources, only what is already saved is used; nobody without an X handle is searched", async () => {
    await inRollback(async (tx) => {
      assert.deepEqual(await interactionsBetween(tx, LENA, SAM, {}), { replies: 4, mentions: 0, quotes: 0, reposts: 0, likes: 0, last_at: (await tx<{ t: Date }[]>`select last_at t from engagements where from_person_id = ${SAM} and to_person_id = ${LENA}`)[0].t.toISOString() })
      const { calls, sources } = counting()
      const none = await interactionsBetween(tx, LENA, AVERY, sources)
      assert.deepEqual(calls.search, [], "Avery has no X handle in the seed")
      assert.deepEqual(none, { replies: 0, mentions: 0, quotes: 0, reposts: 0, likes: 0, last_at: null })
    })
  })

  test("likes from people we don't know aren't saved", async () => {
    await inRollback(async (tx) => {
      await interactionsBetween(tx, LENA, SAM, counting().sources)
      const likers = await tx<{ n: number }[]>`select count(*)::int n from engagements where to_person_id = ${LENA} and kind = 'like'`
      assert.equal(likers[0].n, 1, "only Sam: the stranger has no handle here")
    })
  })
})
