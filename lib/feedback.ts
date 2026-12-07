// Feedback on Moot's replies, for evals and for Moot itself.
//   - A tapback on a Moot message (Linq reaction.added): 👍 ❤️ ‼️ count as good; 👎 and ❓ ask
//     "What should I have said?" and the next text is saved as the reason.
//   - "feedback: <anything>" saves a note on the last reply.
// Each entry is the reply, the text it answered, the rating and the comment: a row in Postgres
// with STANOS_STORE=postgres (lib/feedback-store.ts), else one line in <data>/feedback.jsonl.
// A user's recent comments go into the agent's instructions for them.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { cacheGet, cacheSet, dataDir, onShutdown, usesPostgres } from "@/lib/cache"
import { db } from "@/lib/db/client"
import { postgresWrites, type WriteQueue } from "@/lib/db/write-behind"
import { applyFeedbackOps, readFeedbackRows, type FeedbackOp } from "@/lib/feedback-store"
import type { LiveStore, MessageRow, UserRow } from "@/lib/db/memory"
import { openAskFor } from "@/lib/intros/flow"
import { shortReply } from "@/lib/approval"

export type Rating = "good" | "bad" | "unclear" | "funny"
export type FeedbackEntry = { at: string; user_id: string; rating: Rating | null; reaction: string | null; reply: string | null; asked: string | null; comment: string | null }

const file = () => path.join(dataDir(), "feedback.jsonl")
const RATING: Record<string, Rating> = { like: "good", love: "good", emphasize: "good", dislike: "bad", question: "unclear", laugh: "funny" }

// On globalThis, like the cache's: one queue however many copies of this module are loaded.
const g = globalThis as unknown as { __stanosFeedbackWrites?: WriteQueue<FeedbackOp> }

export function logFeedback(e: FeedbackEntry): void {
  if (usesPostgres()) {
    if (!g.__stanosFeedbackWrites) {
      const writes = (g.__stanosFeedbackWrites = postgresWrites<FeedbackOp>("feedback", applyFeedbackOps))
      onShutdown(() => writes.flush())
    }
    g.__stanosFeedbackWrites.push(["feedback", e])
    return
  }
  try {
    mkdirSync(path.dirname(file()), { recursive: true })
    appendFileSync(file(), JSON.stringify(e) + "\n")
  } catch (error) { console.warn(`[feedback] not saved: ${String(error).slice(0, 120)}`) }
}

/** The newest `limit` entries, oldest first. */
export async function readFeedback(limit = 500): Promise<FeedbackEntry[]> {
  if (usesPostgres()) {
    await g.__stanosFeedbackWrites?.flush() // include entries still queued
    return readFeedbackRows(db(), limit)
  }
  if (!existsSync(file())) return []
  const out: FeedbackEntry[] = []
  for (const l of readFileSync(file(), "utf8").trim().split("\n").filter(Boolean).slice(-limit)) {
    try { out.push(JSON.parse(l) as FeedbackEntry) } catch { /* a partly written line */ }
  }
  return out
}

/** The Moot reply a reaction is on, and the text it answered. */
async function context(store: LiveStore, chatLinqId: string, reacted: MessageRow | null): Promise<{ reply: string | null; asked: string | null }> {
  const chat = await store.findChatByLinqId(chatLinqId)
  const msgs = chat ? (await store.snapshot()).messages.filter((m) => m.chat_id === chat.id).sort((a, b) => a.created_at.localeCompare(b.created_at)) : []
  // A reply split into bubbles stores the last bubble's id: fall back to the latest Moot message.
  const reply = reacted ?? [...msgs].reverse().find((m) => m.direction === "out") ?? null
  const before = reply ? [...msgs].reverse().find((m) => m.direction === "in" && m.created_at <= reply.created_at) : null
  return { reply: reply?.body ?? null, asked: before?.body ?? null }
}

/**
 * A tapback. Returns what Moot should text back, if anything: only for 👎 and ❓, asking why.
 * Reactions to messages people sent each other, or by Moot itself, are ignored.
 */
export async function onReaction(store: LiveStore, input: { user: UserRow; chatLinqId: string; messageLinqId: string; type: string; now: Date }): Promise<string | null> {
  const reacted = await store.findMessageByLinqId(input.messageLinqId)
  if (reacted && reacted.direction !== "out") return null
  // An unknown message is only Moot's if it's in the user's own thread with Moot (an earlier
  // bubble of a split reply). In a group it's someone else's message: not feedback on Moot.
  if (!reacted) {
    const chat = await store.findChatByLinqId(input.chatLinqId)
    if (!chat || chat.kind !== "dm" || chat.user_id !== input.user.id) return null
  }
  const rating = RATING[input.type] ?? null
  const ctx = await context(store, input.chatLinqId, reacted)
  const entry: FeedbackEntry = { at: input.now.toISOString(), user_id: input.user.id, rating, reaction: input.type, reply: ctx.reply, asked: ctx.asked, comment: null }
  if (rating === "bad" || rating === "unclear") {
    cacheSet("feedback-why", input.user.id, entry, 15 * 60_000)
    return rating === "bad" ? "Thanks for flagging that. What should I have said?" : "What was unclear? Tell me and I'll do better."
  }
  logFeedback(entry)
  return null
}

/** The reply to "What should I have said?", or "feedback: …". Null if the text is neither. */
export async function feedbackText(store: LiveStore, user: UserRow, text: string, now: Date): Promise<string | null> {
  // Never take a password, an answer to an ask, or a command as feedback: those go on to their
  // own handlers, and a pending "why" quietly expires.
  if (cacheGet("pw-ask", user.id)) return null
  // Only the explicit "feedback: …" form while anything is open (a proposal, an ask to them).
  const busy = Boolean(await openAskFor(store, user.person_id) || (await store.listOpenIntros(user.id)).length)
  const looksLikeAnAnswer = shortReply(text) !== null || /^\s*(\/\w+|tell|don'?t tell|send|cancel|skip|preview|\d{1,2}|[\p{Emoji}\s]+)\s*[.!]*\s*$/iu.test(text)
  const looksLikeACommand = /^\s*(web login|web|connect|disconnect|my card|card|my stan|send |intro |research|sync|add contacts|what do you know|feedback\b)/i.test(text)
  const explicitOnly = busy || looksLikeAnAnswer || looksLikeACommand
  const explicit = text.match(/^\s*(?:feedback|note to stanos|stanos feedback|note to moot|moot feedback)\s*[:\-]\s*([^]+)$/i)?.[1]
  const pending = cacheGet<FeedbackEntry>("feedback-why", user.id)
  if (!explicit && (!pending || explicitOnly)) return null
  if (pending) cacheSet("feedback-why", user.id, null, 1)
  const base = pending ?? await (async () => {
    const chat = await store.findDmByUser(user.id)
    const ctx = chat ? await context(store, chat.linq_chat_id, null) : { reply: null, asked: null }
    return { at: now.toISOString(), user_id: user.id, rating: null, reaction: null, reply: ctx.reply, asked: ctx.asked, comment: null } as FeedbackEntry
  })()
  const comment = (explicit ?? text).trim().slice(0, 500)
  logFeedback({ ...base, at: now.toISOString(), comment })
  remember(user.id, comment)
  return "Got it, thanks. I'll keep that in mind."
}

/** A user's recent feedback, kept for the agent's instructions (lib/agent/run.ts). */
function remember(userId: string, comment: string): void {
  const notes = [...(cacheGet<string[]>("feedback-notes", userId) ?? []), comment].slice(-5)
  cacheSet("feedback-notes", userId, notes, 90 * 86_400_000)
}
export const feedbackNotes = (userId: string) => cacheGet<string[]>("feedback-notes", userId) ?? []
/** "/reset": a fresh start forgets style notes too. */
export function forgetFeedback(userId: string): void { cacheSet("feedback-notes", userId, null, 1); cacheSet("feedback-why", userId, null, 1) }
