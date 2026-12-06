// Feedback in Postgres (lib/feedback-store.ts), against a database loaded with supabase/seed.sql.
// Each test rolls back.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { applyFeedbackOps, readFeedbackRows } from "@/lib/feedback-store"
import type { FeedbackEntry } from "@/lib/feedback"

const sql = db()
after(() => sql.end())

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await body(tx); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}

const AVERY = "20000000-0000-4000-8000-000000000001"
const entry = (over: Partial<FeedbackEntry>): FeedbackEntry =>
  ({ at: "2026-12-06T09:00:00.000Z", user_id: AVERY, rating: "bad", reaction: "dislike", reply: "Ask Priya?", asked: "who knows Jess", comment: null, ...over })

describe("feedback in Postgres", () => {
  test("an entry is saved as given and read back the same", async () => {
    await inRollback(async (tx) => {
      await tx`delete from feedback`
      const saved = entry({ comment: "too long" })
      assert.deepEqual(await applyFeedbackOps(tx, [["feedback", saved]]), { applied: 1, refused: [] })
      assert.deepEqual(await readFeedbackRows(tx, 10), [saved])
    })
  })

  test("reads the newest entries, oldest first, up to the limit", async () => {
    await inRollback(async (tx) => {
      await tx`delete from feedback`
      await applyFeedbackOps(tx, ["09", "11", "10"].map((h) => ["feedback", entry({ at: `2026-12-06T${h}:00:00.000Z`, comment: h })] as const))
      assert.deepEqual((await readFeedbackRows(tx, 2)).map((e) => e.comment), ["10", "11"])
      assert.deepEqual(await readFeedbackRows(tx, 0), [])
    })
  })

  test("an entry for a user the database doesn't have, or with a comment over 500 characters, is refused; the rest are saved", async () => {
    await inRollback(async (tx) => {
      await tx`delete from feedback`
      const result = await applyFeedbackOps(tx, [
        ["feedback", entry({ user_id: "99999999-0000-4000-8000-000000000001" })],
        ["feedback", entry({ comment: "x".repeat(501) })],
        ["feedback", entry({ rating: "great" as never })],
        ["feedback", entry({ comment: "kept" })],
      ])
      assert.deepEqual(result.refused, [{ op: "feedback", code: "23503" }, { op: "feedback", code: "23514" }, { op: "feedback", code: "23514" }])
      assert.deepEqual((await readFeedbackRows(tx, 10)).map((e) => e.comment), ["kept"])
    })
  })

  test("a rating, reaction, reply or question may be missing", async () => {
    await inRollback(async (tx) => {
      await tx`delete from feedback`
      const bare = entry({ rating: null, reaction: null, reply: null, asked: null, comment: "a note" })
      await applyFeedbackOps(tx, [["feedback", bare]])
      assert.deepEqual(await readFeedbackRows(tx, 10), [bare])
    })
  })
})
