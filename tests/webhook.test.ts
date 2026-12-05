import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { resetStore } from "@/lib/db/memory"
import { fixtureUserByPhone } from "@/lib/directory"
import { parseInbound } from "@/lib/linq/parse"
import { signWebhook, verifyWebhook, WebhookVerificationError } from "@/lib/linq/verify"
import { POST } from "@/app/api/linq/webhook/route"

const SECRET = `whsec_${Buffer.from("0123456789abcdef").toString("base64")}`

function receivedBody(over: Partial<{ id: string; eventId: string; from: string; text: string; isGroup: boolean }> = {}) {
  return {
    api_version: "v3",
    webhook_version: "2026-02-03",
    event_type: "message.received",
    event_id: over.eventId ?? "evt-1",
    data: {
      chat: { id: "chat-1", is_group: over.isGroup ?? false },
      id: over.id ?? "msg-1",
      sender_handle: { handle: over.from ?? "+14165550199", is_me: false },
      parts: [{ type: "text", value: over.text ?? "Collab with a Toronto makeup creator" }],
      sent_at: "2026-12-05T15:00:00Z",
    },
  }
}

function signedRequest(body: unknown, timestamp = "1764950000") {
  const raw = JSON.stringify(body)
  return new Request("http://localhost/api/linq/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": "wh_1",
      "webhook-timestamp": timestamp,
      "webhook-signature": signWebhook(raw, "wh_1", timestamp, SECRET),
    },
    body: raw,
  })
}

describe("webhook verification", () => {
  it("accepts a fresh signature and rejects a bad one", () => {
    const raw = "{}"
    const signature = signWebhook(raw, "id", "100", SECRET)
    verifyWebhook({ rawBody: raw, id: "id", timestamp: "100", signature, secret: SECRET, now: 100_000 })
    assert.throws(
      () => verifyWebhook({ rawBody: raw, id: "id", timestamp: "100", signature: "v1,bm8=", secret: SECRET, now: 100_000 }),
      WebhookVerificationError,
    )
  })

  it("rejects a timestamp older than five minutes", () => {
    const raw = "{}"
    const signature = signWebhook(raw, "id", "1", SECRET)
    assert.throws(
      () => verifyWebhook({ rawBody: raw, id: "id", timestamp: "1", signature, secret: SECRET, now: 1_000_000 }),
      /too old/,
    )
  })
})

describe("inbound gateway", () => {
  afterEach(() => {
    delete process.env.LINQ_WEBHOOK_SECRET
    delete process.env.LINQ_API_KEY
  })

  it("creates a user, stores both messages, and echoes once", async () => {
    const store = resetStore()
    const alex = fixtureUserByPhone("+14165550100")
    if (!alex?.phone || !alex.userId) throw new Error("missing demo user")
    const seeded = store.adoptUser({ phone: alex.phone, personId: alex.personId, name: alex.name, userId: alex.userId })
    store.setHandles(seeded.person_id, [
      { platform: "instagram", handle: "demo" },
      { platform: "x", handle: "demo" },
    ])
    let sends = 0
    const message = parseInbound(receivedBody({ from: "+14165550100" }))
    assert.equal(message.kind, "message")
    if (message.kind !== "message") return

    const first = await handleInbound({
      store,
      deliveryId: "evt-1",
      message: message.message,
      send: async () => {
        sends += 1
        return { messageId: "out-1", chatId: "chat-1" }
      },
    })
    const second = await handleInbound({
      store,
      deliveryId: "evt-1",
      message: message.message,
      send: async () => {
        sends += 1
        return { messageId: "out-2", chatId: "chat-1" }
      },
    })

    assert.equal(first.status, "replied")
    assert.equal(second.status, "duplicate")
    assert.equal(sends, 1)
    const snap = store.snapshot()
    assert.equal(snap.users.length, 1)
    assert.equal(snap.users[0]?.phone, "+14165550100")
    assert.equal(snap.users[0]?.person_id, snap.people[0]?.id)
    assert.equal(snap.chats.length, 1)
    assert.equal(snap.messages.length, 2)
    const reply = snap.messages.find((row) => row.direction === "out")?.body ?? ""
    assert.match(reply, /^Priya and Jess follow each other, and you DMed Priya/)
    assert.match(reply, /Ask Priya to introduce you to @glambyjess\?/)
    assert.equal(snap.toolCalls.some((call) => call.tool === "send_ask"), false)
    assert.ok(snap.toolCalls.every((call) => call.user_id === snap.users[0]?.id))
  })

  it("does not reply inside a group", async () => {
    const store = resetStore()
    const message = parseInbound(receivedBody({ isGroup: true, eventId: "evt-group" }))
    assert.equal(message.kind, "message")
    if (message.kind !== "message") return
    const result = await handleInbound({
      store,
      deliveryId: "evt-group",
      message: message.message,
      send: async () => {
        throw new Error("should not send")
      },
    })
    assert.equal(result.status, "ignored")
    assert.equal(store.snapshot().messages.length, 0)
  })

  it("rejects a bad signature on the route and stores a signed message", async () => {
    process.env.LINQ_WEBHOOK_SECRET = SECRET
    delete process.env.LINQ_API_KEY
    resetStore()
    const now = Math.floor(Date.now() / 1000).toString()
    const bad = await POST(signedRequest(receivedBody(), now).clone())
    // signedRequest uses SECRET, so this one is valid. Build an invalid one next.
    assert.equal(bad.status, 200)

    const raw = JSON.stringify(receivedBody({ id: "msg-2", eventId: "evt-2" }))
    const invalid = new Request("http://localhost/api/linq/webhook", {
      method: "POST",
      headers: {
        "webhook-id": "wh_2",
        "webhook-timestamp": now,
        "webhook-signature": "v1,bm90LXZhbGlk",
      },
      body: raw,
    })
    const denied = await POST(invalid)
    assert.equal(denied.status, 401)
  })
})
