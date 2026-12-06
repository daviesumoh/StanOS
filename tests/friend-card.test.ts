// A friend's StanOS card: Luke knows Rohan directly, so "Rohan's card" gets Rohan's plain card.
// Davies (a friend of Rohan's, second degree), someone Luke knows who isn't on StanOS, and a
// stranger all get the same neutral answer, so nobody can probe who is on StanOS.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["luke@example.com", "+14165550002", "+14165550003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

async function harness() {
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const store = createMemoryStore()
  const send = async () => ({ messageId: "m", chatId: "c" })
  let n = 0
  const say = async (from: string, text: string) => {
    const id = `fc${++n}-${Math.random()}`
    const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
    return r.status === "replied" ? r.reply : `(${r.status})`
  }
  return { store, say }
}

describe("friend cards", () => {
  it("the command matches the asks and leaves \"my card\" / \"card for X\" alone", async () => {
    const { FRIEND_CARD_COMMAND } = await import("@/lib/cards/friend")
    const { CARD_COMMAND } = await import("@/lib/cards/cards")
    for (const t of ["Rohan's card", "rohan’s card", "show me Davies's card", "Davies' card", "card of @rohan.stanos", "pull up @rohan.stanos's stanos card", "Rohan Gottipati's card?"]) {
      assert.ok(FRIEND_CARD_COMMAND.test(t), t)
      assert.ok(!CARD_COMMAND.test(t), t)
    }
    for (const t of ["my card", "card for @davies.stanos", "card", "my stanos card", "Rohan's card for Davies", "what's the card thing"]) assert.ok(!FRIEND_CARD_COMMAND.test(t), t)
  })

  it("first degree on StanOS: Luke gets Rohan's plain card link, by name or handle; no phone number", async () => {
    const { say } = await harness()
    const { plainCardCode } = await import("@/lib/cards/cards")
    const { network } = await import("@/lib/tools/network-data")
    const rohan = network.users.find((u) => u.phone === ROHAN)!
    const code = plainCardCode(rohan.id)
    for (const ask of ["Rohan's card", "show me Rohan's card", "card of @rohan.stanos"]) {
      const reply = await say(LUKE, ask)
      assert.match(reply, new RegExp(`^Rohan's StanOS card: https?://\\S+/c/${code}\\nWhoever scans it gets offered a chat with Rohan\\.$`), ask)
      assert.ok(!reply.includes(ROHAN.slice(2)), "no phone number")
    }
    // Rohan knows both Luke and Davies directly.
    assert.match(await say(ROHAN, "Davies's card"), /^Davies's StanOS card: /)
  })

  it("second degree, not on StanOS, strangers, and yourself all get one neutral reply", async () => {
    const { say } = await harness()
    const { FRIEND_CARD_DENIED } = await import("@/lib/cards/friend")
    const { addConnection, addPerson, network } = await import("@/lib/tools/network-data")
    const luke = network.users.find((u) => u.phone === LUKE)!
    // Luke knows Mira directly, but she isn't on StanOS.
    addPerson({ id: "person-mira-fc", name: "Mira Test", bio: null, city: null, followers: null, org: null, role: null, refreshed_at: null } as never, [])
    addConnection({ user_id: luke.id, person_id: "person-mira-fc", source: "manual" } as never)
    const { resetReach } = await import("@/lib/policy/reach")
    resetReach()
    for (const ask of ["Davies's card", "card of @davies.stanos", "Mira's card", "Zelda's card", "Luke's card"]) {
      assert.equal(await say(LUKE, ask), FRIEND_CARD_DENIED, ask)
    }
  })

  it("web: only first-degree StanOS users get a card code", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { friendCardCodes } = await import("@/lib/cards/friend")
    const { plainCardCode } = await import("@/lib/cards/cards")
    const { network } = await import("@/lib/tools/network-data")
    const [luke, rohan, davies] = [LUKE, ROHAN, DAVIES].map((p) => network.users.find((u) => u.phone === p)!)
    const codes = await friendCardCodes(luke.id, createMemoryStore())
    assert.equal(codes.get(rohan.person_id), plainCardCode(rohan.id))
    assert.ok(!codes.has(davies.person_id))
    assert.ok(!codes.has("person-mira-fc"))
    assert.ok(!codes.has(luke.person_id))
  })
})
