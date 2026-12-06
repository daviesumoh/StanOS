// Tapbacks and verbal feedback on StanOS's replies.
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"

process.env.STANOS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "stanos-fb-"))
delete process.env.STANOS_NETWORK

describe("feedback", () => {
  it("parses a reaction.added webhook, and skips StanOS's own", async () => {
    const { parseReaction } = await import("@/lib/linq/parse")
    const body = { event_type: "reaction.added", event_id: "ev1", data: { chat_id: "c1", message_id: "m-out", reaction_type: "dislike", is_from_me: false, from: "+14165559900", reacted_at: "2026-12-06T08:00:00Z" } }
    assert.deepEqual(parseReaction(body), { eventId: "ev1", chatId: "c1", messageId: "m-out", type: "dislike", from: "+14165559900", at: "2026-12-06T08:00:00Z" })
    assert.equal(parseReaction({ ...body, data: { ...body.data, is_from_me: true } }), null)
    assert.equal(parseReaction({ event_type: "message.received" }), null)
  })

  it("👎 asks why; the answer is saved with the reply and the question, and steers the agent", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { onReaction, readFeedback, feedbackNotes } = await import("@/lib/feedback")
    const store = createMemoryStore()
    const me = "+14165559900"
    let k = 0
    const send = async () => ({ messageId: `out-${++k}`, chatId: "c1" })
    const say = async (text: string) => {
      const id = `in-${++k}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: "c1", isGroup: false, from: me, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    await say("hi")
    const user = store.findUserByPhone(me)!
    const out = store.snapshot().messages.filter((m) => m.direction === "out").at(-1)!
    assert.equal(await onReaction(store, { user, chatLinqId: "c1", messageLinqId: out.linq_message_id!, type: "like", now: new Date() }), null)
    assert.equal(await onReaction(store, { user, chatLinqId: "c1", messageLinqId: out.linq_message_id!, type: "dislike", now: new Date() }), "Thanks for flagging that. What should I have said?")
    assert.equal(await say("way too formal, just ask my name casually"), "Got it, thanks. I'll keep that in mind.")
    const log = await readFeedback()
    assert.equal(log.length, 2)
    assert.deepEqual([log[0].rating, log[1].rating], ["good", "bad"])
    assert.equal(log[1].asked, "hi")
    assert.equal(log[1].reply, out.body)
    assert.equal(log[1].comment, "way too formal, just ask my name casually")
    assert.deepEqual(feedbackNotes(user.id), ["way too formal, just ask my name casually"])
    // The next text is handled normally again.
    assert.notEqual(await say("Sam"), "Got it, thanks. I'll keep that in mind.")
    assert.equal(await say("feedback: love the short replies"), "Got it, thanks. I'll keep that in mind.")
    assert.equal((await readFeedback()).at(-1)?.comment, "love the short replies")
  })
})

describe("feedback review fixes", () => {
  it("a password, a YES or a command after a 👎 is never saved as feedback", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { onReaction, feedbackText, readFeedback } = await import("@/lib/feedback")
    const { cacheSet } = await import("@/lib/cache")
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165559911" })
    const chat = store.createChat({ linqChatId: "dm-9911", kind: "dm", userId: user.id })
    store.insertMessage({ chatId: chat.id, senderId: null, direction: "out", body: "Reply with a password", linqMessageId: "o-9911" })
    const before = (await readFeedback()).length
    await onReaction(store, { user, chatLinqId: "dm-9911", messageLinqId: "o-9911", type: "question", now: new Date() })
    cacheSet("pw-ask", user.id, true, 60_000)
    assert.equal(await feedbackText(store, user, "hunter2-secret", new Date()), null)
    cacheSet("pw-ask", user.id, null, 1)
    assert.equal(await feedbackText(store, user, "YES", new Date()), null)
    assert.equal(await feedbackText(store, user, "/reset", new Date()), null)
    assert.equal((await readFeedback()).length, before)
  })

  it("a reaction in a group, on someone else's message, is ignored", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { onReaction } = await import("@/lib/feedback")
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165559912" })
    store.createChat({ linqChatId: "group-1", kind: "group", userId: user.id })
    assert.equal(await onReaction(store, { user, chatLinqId: "group-1", messageLinqId: "friend-msg", type: "dislike", now: new Date() }), null)
    assert.equal(await onReaction(store, { user, chatLinqId: "unknown-chat", messageLinqId: "x", type: "dislike", now: new Date() }), null)
  })

  it("a corrupt line doesn't break the log", async () => {
    const { appendFileSync } = await import("node:fs")
    const { readFeedback, logFeedback } = await import("@/lib/feedback")
    appendFileSync(`${process.env.STANOS_DATA_DIR}/feedback.jsonl`, '{"at":"2026-12-06","user_id":"u","rat\n')
    logFeedback({ at: "2026-12-06T09:00:00Z", user_id: "u2", rating: "good", reaction: "like", reply: "r", asked: "a", comment: null })
    assert.equal((await readFeedback()).at(-1)?.user_id, "u2")
  })

  it("the admin log needs the admin key, and a limit that isn't a number reads the default 500", async () => {
    const { GET } = await import("@/app/api/admin/feedback/route")
    process.env.STANOS_ADMIN_KEY = "test-admin-key"
    const get = (query: string, key?: string) => GET(new Request(`http://test/api/admin/feedback${query}`, { headers: key ? { "x-admin-key": key } : {} }))
    assert.equal((await get("")).status, 403)
    assert.equal((await get("", "wrong-key-12345")).status, 403)
    const all = (await (await get("?limit=abc", "test-admin-key")).json()) as { feedback: unknown[] }
    assert.ok(all.feedback.length >= 2)
    const one = (await (await get("?limit=1", "test-admin-key")).json()) as { feedback: Array<{ user_id: string }> }
    assert.deepEqual(one.feedback.map((e) => e.user_id), ["u2"])
    delete process.env.STANOS_ADMIN_KEY
  })
})

describe("feedback guard, second review", () => {
  it("after a 👎 on an open proposal, answers and commands go to their handlers", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { onReaction, feedbackText } = await import("@/lib/feedback")
    const { blankIntro } = await import("@/lib/intros/flow")
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165559913" })
    const chat = store.createChat({ linqChatId: "dm-9913", kind: "dm", userId: user.id })
    store.insertMessage({ chatId: chat.id, senderId: null, direction: "out", body: "Ask Ben to introduce you to Maya? YES or NO.", linqMessageId: "o-9913" })
    const req = store.insertRequest({ userId: user.id, text: "meet Maya" })
    store.insertIntro(blankIntro({ id: "i-9913", userId: user.id, requestId: req.id, path: { intro_id: "", friend_id: "p-ben", target_id: "p-maya", score: 1, reason: "r" } }))
    await onReaction(store, { user, chatLinqId: "dm-9913", messageLinqId: "o-9913", type: "dislike", now: new Date() })
    for (const t of ["yes please", "sure thing", "of course", "no thanks", "pass", "👍", "Yes, ask Ben", "web login", "connect google", "my card", "research my network"]) {
      assert.equal(await feedbackText(store, user, t, new Date()), null, t)
    }
    assert.match(await feedbackText(store, user, "feedback: shorter please", new Date()) ?? "", /Got it/)
  })
})
