// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). Each test rolls back.
// Seed: Sam (@sam_okafor_demo, X id 800000003) has two posts from SocialCrawl and was read a week
// ago; Lena (@lena_ortiz_demo, X id 800000004) was never read.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import type { XPost } from "@/lib/ingest/socialcrawl"
import { saveXPosts } from "@/lib/network/save-posts"

const sql = db()
after(() => sql.end())

const SAM = "10000000-0000-4000-8000-000000000003", LENA = "10000000-0000-4000-8000-000000000004"

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await body(tx); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}
const post = (id: string, text = `post ${id}`, kind: XPost["kind"] = "post"): XPost => ({ id, text, kind, published_at: "2026-11-20T00:00:00.000Z" })
const postsOf = (tx: postgres.TransactionSql, person: string) =>
  tx<{ post_id: string; text: string }[]>`select post_id, text from posts where person_id = ${person} order by post_id`

describe("saveXPosts", () => {
  test("a read replaces the person's posts from that source and records when it ran", async () => {
    await inRollback(async (tx) => {
      const got = await saveXPosts(tx, "socialcrawl", [{ handle: "sam_okafor_demo", authorId: "800000003", posts: [post("1900000000000000002", "edited"), post("3")] }])
      assert.deepEqual(got, { people: 1, posts: 2, unknown: 0 })
      assert.deepEqual([...await postsOf(tx, SAM)], [{ post_id: "1900000000000000002", text: "edited" }, { post_id: "3", text: "post 3" }],
        "the post that fell off the page is gone; the one still there is updated")
      const [s] = await tx<{ posts: number; source: string; fresh: boolean }[]>`
        select posts, source, scraped_at > now() - interval '1 minute' as fresh from post_scrapes where person_id = ${SAM} and platform = 'x'`
      assert.deepEqual({ ...s }, { posts: 2, source: "socialcrawl", fresh: true })
    })
  })

  test("an account with no posts is still recorded as read, so it isn't paid for again", async () => {
    await inRollback(async (tx) => {
      assert.deepEqual(await saveXPosts(tx, "socialcrawl", [{ handle: "lena_ortiz_demo", authorId: null, posts: [] }]), { people: 1, posts: 0, unknown: 0 })
      const [s] = await tx<{ posts: number }[]>`select posts from post_scrapes where person_id = ${LENA}`
      assert.equal(s.posts, 0)
    })
  })

  test("another source's posts are left alone", async () => {
    await inRollback(async (tx) => {
      await saveXPosts(tx, "x_api", [{ handle: "sam_okafor_demo", authorId: "800000003", posts: [post("4")] }])
      assert.deepEqual((await postsOf(tx, SAM)).map((r) => r.post_id), ["1900000000000000001", "1900000000000000002", "4"])
    })
  })

  test("a username X gave to a new account doesn't put its posts on the old person", async () => {
    await inRollback(async (tx) => {
      const got = await saveXPosts(tx, "socialcrawl", [{ handle: "sam_okafor_demo", authorId: "999", posts: [post("5")] }])
      assert.deepEqual(got, { people: 0, posts: 0, unknown: 1 })
      assert.equal((await postsOf(tx, SAM)).length, 2, "Sam's posts are untouched")
    })
  })

  test("a renamed account still matches by its X id", async () => {
    await inRollback(async (tx) => {
      const got = await saveXPosts(tx, "socialcrawl", [{ handle: "sam_new_name", authorId: "800000003", posts: [post("6")] }])
      assert.deepEqual(got, { people: 1, posts: 1, unknown: 0 })
    })
  })

  test("bad input is refused before anything is written", async () => {
    await inRollback(async (tx) => {
      await assert.rejects(() => saveXPosts(tx, "socialcrawl", [{ handle: "not a handle", authorId: null, posts: [] }]), /reads\[0\]\.handle/)
      await assert.rejects(() => saveXPosts(tx, "socialcrawl", [{ handle: "sam_okafor_demo", authorId: "12a", posts: [] }]), /reads\[0\]\.authorId/)
      assert.deepEqual(await saveXPosts(tx, "socialcrawl", []), { people: 0, posts: 0, unknown: 0 })
      assert.equal((await postsOf(tx, SAM)).length, 2)
    })
  })
})
