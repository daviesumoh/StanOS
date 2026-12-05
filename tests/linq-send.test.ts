import assert from "node:assert/strict"
import { describe, it, test } from "node:test"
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

describe("LINQ_FROM", () => {
  it("sends from the configured line, and cards text that number", async () => {
    const { sendLinqMessage } = await import("@/lib/linq/send")
    const { stanosNumber } = await import("@/lib/cards/cards")
    const saved = { key: process.env.LINQ_API_KEY, from: process.env.LINQ_FROM, only: process.env.STANOS_SEND_ONLY_TO, num: process.env.STANOS_NUMBER }
    process.env.LINQ_API_KEY = "k"
    process.env.LINQ_FROM = "+14165559999"
    process.env.STANOS_SEND_ONLY_TO = "+14165551111"
    delete process.env.STANOS_NUMBER
    const realFetch = globalThis.fetch
    let body: Record<string, unknown> = {}
    globalThis.fetch = (async (_u: string, init: { body: string }) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ message: { id: "m" }, chat: { id: "c" } }), { status: 200 }) }) as unknown as typeof fetch
    try {
      await sendLinqMessage("+14165551111", "hi")
      assert.equal(body.from, "+14165559999")
      assert.equal(stanosNumber(), "+14165559999")
    } finally {
      globalThis.fetch = realFetch
      for (const [k, v] of [["LINQ_API_KEY", saved.key], ["LINQ_FROM", saved.from], ["STANOS_SEND_ONLY_TO", saved.only], ["STANOS_NUMBER", saved.num]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
  })
})
