// Feedback in Postgres (the feedback table). With a database, lib/feedback.ts queues each entry
// here instead of appending it to feedback.jsonl.

import type postgres from "postgres"
import { limitStatements, withTimeout } from "@/lib/db/client"
import { applyEach } from "@/lib/db/write-behind"
import type { FeedbackEntry } from "@/lib/feedback"

export type FeedbackOp = readonly ["feedback", FeedbackEntry]

export async function applyFeedbackOps(tx: postgres.TransactionSql, ops: readonly FeedbackOp[]) {
  await limitStatements(tx)
  // An entry already saved is skipped, so a retried batch or a second migrate-disk run adds
  // nothing. The lookup uses feedback_user_idx (user_id, at).
  return applyEach(tx, [...ops], async (sql, [, e]) => sql`
    insert into feedback (user_id, at, rating, reaction, reply, asked, comment)
    select ${e.user_id}, ${e.at}, ${e.rating}, ${e.reaction}, ${e.reply}, ${e.asked}, ${e.comment}
    where not exists (
      select 1 from feedback f
      where f.user_id = ${e.user_id} and f.at = ${e.at}
        and f.rating is not distinct from ${e.rating} and f.reaction is not distinct from ${e.reaction}
        and f.reply is not distinct from ${e.reply} and f.asked is not distinct from ${e.asked}
        and f.comment is not distinct from ${e.comment})`)
}

/** The newest `limit` entries, oldest first, as feedback.jsonl lists them. */
export async function readFeedbackRows(sql: postgres.Sql | postgres.TransactionSql, limit: number): Promise<FeedbackEntry[]> {
  const rows = await withTimeout(sql, (tx) => tx<(Omit<FeedbackEntry, "at"> & { at: Date })[]>`
    select user_id, at, rating, reaction, reply, asked, comment from feedback
    order by at desc, id desc limit ${limit}`)
  return rows.reverse().map((r) => ({ at: r.at.toISOString(), user_id: r.user_id, rating: r.rating, reaction: r.reaction, reply: r.reply, asked: r.asked, comment: r.comment }))
}

/** feedback.jsonl's entries as changes, each under its user's id in the database (`users`: old -> new). */
export const feedbackCopy = (entries: FeedbackEntry[], users: Record<string, string>): FeedbackOp[] =>
  entries.map((e) => ["feedback", { ...e, user_id: users[e.user_id] ?? e.user_id }])
