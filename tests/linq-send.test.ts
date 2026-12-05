import assert from "node:assert/strict"
import { test } from "node:test"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"

test("group intros use automatic line selection and retain the delivered message ids", async () => {
  const originalKey = process.env.LINQ_API_KEY
  const originalFetch = globalThis.fetch
  process.env.LINQ_API_KEY = "test-key"
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).endsWith("/v3/messages"))
    const body = JSON.parse(String(init?.body))
    assert.deepEqual(body.to, ["+15555550101", "+15555550102"])
    assert.equal(body.message.parts[0].value, "Meet each other.")
    return Response.json({ chat_id: "group-chat", message: { id: "intro-message" } })
  }
  try {
    assert.deepEqual(await createLinqGroup(["+15555550101", "+15555550102"], "Meet each other."), {
      chatId: "group-chat",
      messageId: "intro-message",
    })
  } finally {
    globalThis.fetch = originalFetch
    if (originalKey === undefined) delete process.env.LINQ_API_KEY
    else process.env.LINQ_API_KEY = originalKey
  }
})

test("a person who already texted in can be replied to while the allowlist is on", async () => {
  const previousOnly = process.env.STANOS_SEND_ONLY_TO
  const previousKey = process.env.LINQ_API_KEY
  const previousPersist = process.env.STANOS_PERSIST
  const stranger = "+15555550199"
  process.env.STANOS_SEND_ONLY_TO = "+15555550100"
  process.env.STANOS_PERSIST = "0"
  delete process.env.LINQ_API_KEY
  try {
    const blocked = await sendLinqMessage(stranger, "nope")
    assert.match(blocked.messageId, /^blocked-/)
    const { getStore } = await import("@/lib/db/memory")
    getStore().createUser({ phone: stranger })
    const sent = await sendLinqMessage(stranger, "Text me your Instagram and X handles, like @name and @name.")
    assert.match(sent.messageId, /^local-/)
  } finally {
    if (previousOnly === undefined) delete process.env.STANOS_SEND_ONLY_TO
    else process.env.STANOS_SEND_ONLY_TO = previousOnly
    if (previousKey === undefined) delete process.env.LINQ_API_KEY
    else process.env.LINQ_API_KEY = previousKey
    if (previousPersist === undefined) delete process.env.STANOS_PERSIST
    else process.env.STANOS_PERSIST = previousPersist
  }
})
