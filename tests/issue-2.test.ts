import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { runAgent } from "@/lib/agent/run"
import { OpenAskConflict, createMemoryStore } from "@/lib/db/memory"
import { sendAsk } from "@/lib/intros/flow"
import { parseInbound } from "@/lib/linq/parse"
import { runTool } from "@/lib/tools/live"

const JESS = "00000000-0000-4000-8000-000000000064"

function intro(over: Record<string, unknown> = {}) {
  return {
    id: "intro-1",
    user_id: "user-1",
    request_id: "req-1",
    friend_id: "00000000-0000-4000-8000-00000000000a",
    target_id: JESS,
    score: 1,
    reason: "because",
    status: "asking_target" as const,
    channel: "manual" as const,
    user_yes_at: "2026-12-01T00:00:00Z",
    friend_asked_at: "2026-12-01T00:00:00Z",
    friend_answer: "yes" as const,
    target_asked_at: "2026-12-02T00:00:00Z",
    target_answer: null,
    chat_id: null,
    draft: "ask",
    ...over,
  }
}

describe("issue #2 comments", () => {
  it("record_outcome closes the sender's intro", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550100" })
    const request = store.insertRequest({ userId: user.id, text: "collab" })
    store.insertIntro(intro({ id: "mine", user_id: user.id, request_id: request.id, status: "proposed" }))
    const saved = await runTool(store, { userId: user.id }, "record_outcome", { intro_id: "mine", outcome: "connected" })
    assert.equal(saved.ok, true)
    assert.equal(store.findIntro("mine")?.status, "connected")

    const other = store.createUser({ phone: "+14165550199" }).user
    const missed = await runTool(store, { userId: other.id }, "record_outcome", { intro_id: "mine", outcome: "declined" })
    assert.equal(missed.ok, false)
    assert.equal(store.findIntro("mine")?.status, "connected")
  })

  it("rejects a message the database check would reject", () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550100" })
    const chat = store.createChat({ linqChatId: "c", kind: "dm", userId: user.id })
    assert.throws(
      () => store.insertMessage({ chatId: chat.id, senderId: user.person_id, direction: "out", body: "hi", linqMessageId: "a" }),
      /sender_id/,
    )
    assert.throws(
      () => store.insertMessage({ chatId: chat.id, senderId: null, direction: "in", body: "hi", linqMessageId: "b" }),
      /sender_id/,
    )
  })

  it("keeps an intro and a tool call on the same user as their request", () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550100" })
    const other = store.createUser({ phone: "+14165550199" }).user
    const request = store.insertRequest({ userId: user.id, text: "collab" })
    assert.throws(() => store.insertIntro(intro({ user_id: other.id, request_id: request.id })), /request_id/)
    assert.throws(
      () => store.insertToolCall({ userId: other.id, requestId: request.id, tool: "search_people", input: {} }),
      /request_id/,
    )
    const job = store.enqueueJob({ kind: "reminder", userId: user.id, runAt: "2026-12-05T00:00:00Z", payload: {} })
    assert.equal(typeof job.created_at, "string")
  })

  it("queues when claiming the ask hits the one-open-ask constraint", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550100" })
    const busyRequest = store.insertRequest({ userId: user.id, text: "busy" })
    const nextRequest = store.insertRequest({ userId: user.id, text: "next" })
    // Answered, but still asking_target: openAskFor ignores it, the unique index does not.
    store.insertIntro(intro({ id: "busy", user_id: user.id, request_id: busyRequest.id, target_answer: "yes" }))
    store.insertIntro(intro({
      id: "next",
      user_id: user.id,
      request_id: nextRequest.id,
      status: "approved",
      target_asked_at: null,
      friend_id: "00000000-0000-4000-8000-00000000000b",
    }))
    assert.throws(() => store.updateIntro("next", { status: "asking_target" }), OpenAskConflict)
    const result = await sendAsk({
      store,
      intro: store.findIntro("next")!,
      to: "target",
      draft: "ask jess",
      messenger: { send: async () => ({ messageId: "m", chatId: "c" }), group: async () => ({ messageId: "g", chatId: "gc" }) },
      now: new Date("2026-12-05T15:00:00Z"),
    })
    assert.equal(result.waiting, true)
    assert.equal(store.findIntro("next")?.status, "waiting_target")
    assert.equal(store.findIntro("busy")?.status, "asking_target")
  })

  it("keeps Linq image URLs on the message the agent reads", async () => {
    const parsed = parseInbound({
      event_type: "message.received",
      event_id: "evt",
      data: {
        id: "msg",
        chat: { id: "chat" },
        sender_handle: { handle: "+14165550100" },
        parts: [
          { type: "text", value: "guest list" },
          { type: "media", id: "att-1", mime_type: "image/jpeg", url: "https://cdn.linqapp.com/attachments/guest.jpg" },
          { type: "media", mime_type: "audio/mp4", url: "https://cdn.linqapp.com/attachments/note.m4a" },
        ],
      },
    })
    assert.equal(parsed.kind, "message")
    if (parsed.kind !== "message") return
    assert.deepEqual(parsed.message.images, [{ url: "https://cdn.linqapp.com/attachments/guest.jpg", id: "att-1", mimeType: "image/jpeg" }])

    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550100" })
    const chat = store.createChat({ linqChatId: "chat", kind: "dm", userId: user.id })
    store.insertMessage({
      chatId: chat.id,
      senderId: user.person_id,
      direction: "in",
      body: parsed.message.text,
      linqMessageId: "msg",
      attachments: parsed.message.images.map((image) => ({ type: "image", url: image.url, id: image.id, mime_type: image.mimeType })),
    })
    const reply = await runAgent({
      store,
      userId: user.id,
      chatId: chat.id,
      model: async (input) => input.messages.at(-1)?.content ?? "",
    })
    assert.match(reply.reply, /Image: https:\/\/cdn\.linqapp\.com\/attachments\/guest\.jpg/)
  })
})
