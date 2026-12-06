// A card scan tells the owner at once, and again with who it was once sign-up finishes.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES, EVE] = ["+14165556001", "+14165556002", "+14165556003", "+14165556094"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("card owner notifications", () => {
  it("scan → owner told; sign-up done → owner told who, once", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: "c" } }
    const group = async () => ({ messageId: "g", chatId: "g" })
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `n${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : `(${r.status})`
    }
    const toLuke = () => out.filter((l) => l.startsWith(`${LUKE}: `))
    const code = (await say(LUKE, "my card")).match(/\/c\/([A-Z0-9]{6})/)![1]
    await say(EVE, `Hi StanOS! Luke's card: ${code}`)
    assert.deepEqual(toLuke().filter((l) => /scanned your StanOS card/.test(l)), [`${LUKE}: Someone just scanned your StanOS card. I'll text you who they are once they sign up.`])
    assert.match(await say(EVE, "Eve"), /group with Eve, Luke/)
    // Sign-up continues; the owner hears who it was once it's done, and only once.
    let reply = await say(EVE, "ig @eve.makes x @eve_x")
    for (let i = 0; i < 3 && !toLuke().some((l) => /finished signing up/.test(l)); i++) {
      if (/email/i.test(reply)) reply = await say(EVE, "eve@example.com")
      else if (/accounts do you have/i.test(reply)) reply = await say(EVE, "ig @eve.makes x @eve_x")
      else break
    }
    const told = toLuke().filter((l) => /finished signing up/.test(l))
    assert.equal(told.length, 1, out.join("\n"))
    assert.match(told[0], /Eve just finished signing up on StanOS \(ig @eve\.makes, x @eve_x\)/)
    // A second scan by the same person doesn't re-notify.
    await say(EVE, `Hi StanOS! Luke's card: ${code}`)
    assert.equal(toLuke().filter((l) => /just scanned/.test(l)).length, 1)
  })
})
