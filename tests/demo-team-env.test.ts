// STANOS_DEMO_TEAM alone (what a Railway or Render server sets): the team network is built in
// memory, and the allowlist defaults to the team's handles.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["luke@example.com", "+14165550002", "+14165550003"]
process.env.STANOS_DEMO_TEAM = `luke=Luke@Example.com,rohan=416-555-0002,davies=4165550003,davies_ig=@Davies.U`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("demo team from env", () => {
  it("builds the network and only texts the team", async () => {
    const { network } = await import("@/lib/tools/network-data")
    const { sendAllowed } = await import("@/lib/linq/send")
    assert.deepEqual(network.users.map((u) => u.phone), [LUKE, ROHAN, DAVIES])
    assert.ok(network.handles.some((h) => h.handle === "davies.u"))
    assert.equal(sendAllowed([ROHAN]), true)
    assert.equal(sendAllowed(["LUKE@example.com"]), true)
    assert.equal(sendAllowed(["+14165550101"]), false) // a seed person's made-up number

    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const sent: string[] = []
    const send = async (to: string, text: string) => { sent.push(`${to}: ${text}`); return { messageId: `m${sent.length}`, chatId: "c" } }
    const now = new Date()
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `e${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now, message: { eventId: id, messageId: id, chatId: `c-${from}`, isGroup: false, from, text, sentAt: now.toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    await say(LUKE, "luke.user@example.com")
    await say(LUKE, "correct-horse")
    await say(LUKE, "ig @luke.stanos x @luke_x")
    assert.match(await say(LUKE, "I want to meet @davies.u about a collab"), /Ask Rohan to introduce you to @davies\.u/)
  })
})
