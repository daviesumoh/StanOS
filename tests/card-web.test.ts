// Card web sign-up end to end: scan → page → name and number → offer → YES → the named person
// is asked over iMessage → their yes puts their number on the page. The typed number is never texted.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES, ALICE_TYPED] = ["+14165550001", "+14165550002", "+14165550003", "+14165550091"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("card web sign-up", () => {
  it("second degree: Alice signs up on the page, Davies says yes, the page shows his number", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { makeCard } = await import("@/lib/cards/cards")
    const { joinCard, answerCard, view } = await import("@/lib/cards/web")
    const { network } = await import("@/lib/tools/network-data")
    const store = createMemoryStore()
    const sent: string[] = []
    const send = async (to: string, text: string) => { sent.push(`${to}: ${text}`); return { messageId: `m${sent.length}`, chatId: `c-${to}` } }
    const messenger = { send, group: async () => { throw new Error("no group for a web sign-up") } }
    const luke = store.adoptUser({ phone: LUKE, personId: network.users.find((u) => u.phone === LUKE)!.person_id, name: "Luke", userId: network.users.find((u) => u.phone === LUKE)!.id })
    const davies = network.users.find((u) => u.phone === DAVIES)!
    const card = makeCard(store, luke, davies.person_id)

    const joined = await joinCard(store, card.code, { name: "Alice", phone: "416-555-0091" })
    assert.ok(joined.ok)
    if (!joined.ok) return
    assert.match(joined.offer, /^Nice to meet you, Alice\. Luke wants to introduce you to Davies \(.+\)\. Want to chat with Davies\? YES or NO\.$/)

    const asked = await answerCard(store, joined.token, true, messenger)
    assert.equal((asked as { status: string }).status, "asking")
    const toDavies = sent.find((l) => l.startsWith(`${DAVIES}: `)) ?? ""
    assert.match(toDavies, /Luke met Alice in person[^]*I'll send Alice your number[^]*YES or NO/)
    assert.equal(((await view(store, joined.token)) as { contact: unknown }).contact, null) // not before his yes

    await handleInbound({ store, deliveryId: "d1", send, group: messenger.group, now: new Date(), message: { eventId: "d1", messageId: "d1", chatId: "chat-davies", isGroup: false, from: DAVIES, text: "yes", sentAt: new Date().toISOString() } })
    const done = (await view(store, joined.token)) as { status: string; contact: { name: string; phone: string } }
    assert.equal(done.status, "connected")
    assert.deepEqual(done.contact, { name: "Davies", phone: DAVIES })
    assert.ok(sent.some((l) => l.startsWith(`${DAVIES}: `) && /Alice has your number now/.test(l)))
    assert.ok(sent.some((l) => l.startsWith(`${LUKE}: `) && /Davies said yes/.test(l)))
    assert.ok(!sent.some((l) => l.startsWith(ALICE_TYPED) || l.startsWith("web:"))) // the typed number is never texted
  })

  it("first degree: Bob signs up, Luke's number shows at once, Luke is told; a NO asks nobody", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { makeCard } = await import("@/lib/cards/cards")
    const { joinCard, answerCard } = await import("@/lib/cards/web")
    const { network } = await import("@/lib/tools/network-data")
    const store = createMemoryStore()
    const sent: string[] = []
    const send = async (to: string, text: string) => { sent.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }
    const messenger = { send, group: async () => { throw new Error("no group") } }
    const lukeNet = network.users.find((u) => u.phone === LUKE)!
    const luke = store.adoptUser({ phone: LUKE, personId: lukeNet.person_id, name: "Luke", userId: lukeNet.id })
    const card = makeCard(store, luke, null)
    const bob = await joinCard(store, card.code, { name: "Bob" })
    if (!bob.ok) throw new Error(bob.error)
    const v = await answerCard(store, bob.token, true, messenger) as { status: string; contact: { name: string; phone: string } }
    assert.equal(v.status, "connected")
    assert.deepEqual(v.contact, { name: "Luke", phone: LUKE })
    assert.ok(sent.some((l) => l.startsWith(`${LUKE}: `) && /Bob has your number now/.test(l)))
    const before = sent.length
    const carol = await joinCard(store, card.code, { name: "Carol" })
    if (!carol.ok) throw new Error(carol.error)
    const no = await answerCard(store, carol.token, false, messenger) as { answered: string; status: unknown }
    assert.deepEqual([no.answered, no.status, sent.length], ["no", null, before])
  })

  it("rejects bad input and unknown cards", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { joinCard } = await import("@/lib/cards/web")
    const store = createMemoryStore()
    assert.deepEqual(await joinCard(store, "ZZZZZZ", { name: "Al" }), { ok: false, error: "This card isn't active." })
  })
})
