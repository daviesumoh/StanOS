// The fixed QR (/q/<plain code>): it opens the owner's latest card, which they switch by texting StanOS.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165554001", "+14165554002", "+14165554003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("fixed QR", () => {
  it("opens the plain card, then whichever card the owner made last; unknown codes 404", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { plainCardCode } = await import("@/lib/cards/cards")
    const { network } = await import("@/lib/tools/network-data")
    const { GET } = await import("@/app/q/[code]/route")
    const store = createMemoryStore()
    const send = async () => ({ messageId: "m", chatId: "c" })
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `q${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : `(${r.status})`
    }
    const scan = async (code: string) => {
      const r = await GET(new Request(`http://x/q/${code}`), { params: Promise.resolve({ code }) })
      return { status: r.status, body: await r.text() }
    }
    const fixed = plainCardCode(network.users.find((u) => u.phone === LUKE)!.id)

    // Before any command: the plain card.
    let r = await scan(fixed)
    assert.equal(r.status, 200)
    assert.ok(r.body.includes(`Luke&#39;s%20card%3A%20${fixed}`), r.body)

    // "card for Davies" → the same fixed QR now opens the Davies card.
    const made = await say(LUKE, "card for @davies.stanos")
    const davies = made.match(/\/c\/([A-Z0-9]{6})/)![1]
    assert.notEqual(davies, fixed)
    assert.match(made, new RegExp(`/q/${fixed}\\) now opens this card`))
    r = await scan(fixed)
    assert.ok(r.body.includes(`card%3A%20${davies}`), r.body)

    // "my card" → back to the plain card.
    await say(LUKE, "my card")
    assert.ok((await scan(fixed)).body.includes(`card%3A%20${fixed}`))

    // An intro card's own code isn't a fixed QR, and junk is rejected.
    assert.equal((await scan(davies)).status, 404)
    assert.equal((await scan("ZZZZZZ")).status, 404)
    assert.equal((await scan("<b>x")).status, 404)

    // A scan by someone already connected leaves that tie's label alone.
    const { addConnection } = await import("@/lib/tools/network-data")
    const rohan = network.users.find((u) => u.phone === ROHAN)!
    const luke = network.users.find((u) => u.phone === LUKE)!
    addConnection({ user_id: luke.id, person_id: rohan.person_id, source: "contacts", label: "cofounder" })
    await say(ROHAN, `Hi StanOS! Luke's card: ${fixed}`)
    const tie = network.connections.find((c) => c.user_id === luke.id && c.person_id === rohan.person_id) as { label?: string }
    assert.equal(tie.label, "cofounder")
  })
})
