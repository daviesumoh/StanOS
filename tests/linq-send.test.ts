import assert from "node:assert/strict"
import { test } from "node:test"
import { createLinqGroup } from "@/lib/linq/send"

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
