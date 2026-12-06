// Copying feedback.jsonl into Postgres (feedbackCopy in lib/feedback-store.ts), as migrate-disk
// does: each entry under the user's id in the database. No database.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { feedbackCopy } from "@/lib/feedback-store"
import type { FeedbackEntry } from "@/lib/feedback"

const OLD = "aaaaaaaa-0000-4000-8000-000000000001", NEW = "bbbbbbbb-0000-4000-8000-000000000001"
const KEPT = "cccccccc-0000-4000-8000-000000000003"
const entry = (user_id: string): FeedbackEntry =>
  ({ at: "2026-12-06T09:00:00.000Z", user_id, rating: "good", reaction: "like", reply: "r", asked: "a", comment: null })

describe("feedbackCopy", () => {
  test("an entry from a user saved under a new id moves to that id; others keep theirs", () => {
    assert.deepEqual(feedbackCopy([entry(OLD), entry(KEPT)], { [OLD]: NEW }), [["feedback", entry(NEW)], ["feedback", entry(KEPT)]])
  })

  test("no entries, no changes", () => {
    assert.deepEqual(feedbackCopy([], { [OLD]: NEW }), [])
  })
})
