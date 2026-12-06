// The bug: Luke's phone had a stranger record ("hi") from before it was a team phone, so StanOS
// onboarded him onto his own card and opened a chat with himself. Plus /reset and /team.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165557001", "+14165557002", "+14165557003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY
delete process.env.COMPOSIO_API_KEY

async function setup() {
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const store = createMemoryStore()
  const groups: string[][] = []
  const send = async () => ({ messageId: "m", chatId: "c" })
  const group = async (p: string[]) => { groups.push(p); return { messageId: "g", chatId: "g" } }
  let n = 0
  const say = async (from: string, text: string) => {
    const id = `si${++n}-${Math.random()}`
    const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
    return r.status === "replied" ? r.reply : ""
  }
  return { store, say, groups }
}

describe("no intros with yourself", () => {
  it("a stale stranger record on a team phone gives way to the team identity", async () => {
    const { store, say, groups } = await setup()
    const card = (await say(LUKE, "my card")).match(/\/c\/([A-HJ-NP-Z2-9]{6})/)?.[1]
    assert.ok(card, "Luke has a card code")
    // A stranger record for Luke's phone, named "hi", mid-way through his own card.
    const team = store.findUserByPhone(LUKE)!
    store.forgetPhone(LUKE)
    const stranger = store.createUser({ phone: LUKE }).user
    store.renameUser(stranger.id, "hi")
    assert.notEqual(stranger.person_id, team.person_id)
    const reply = await say(LUKE, `card ${card}`)
    assert.match(reply, /your own card/)
    assert.equal(store.findUserByPhone(LUKE)?.person_id, team.person_id)
    assert.equal(groups.length, 0)
  })

  it("/reset tests onboarding as a stranger, can't open a chat with yourself, and /team restores", async () => {
    const { store, say, groups } = await setup()
    const card = (await say(LUKE, "my card")).match(/\/c\/([A-HJ-NP-Z2-9]{6})/)?.[1]!
    const team = store.findUserByPhone(LUKE)!
    assert.match(await say(LUKE, "/reset"), /forgotten you/)
    assert.match(await say(LUKE, "hi"), /name/i)
    assert.notEqual(store.findUserByPhone(LUKE)?.person_id, team.person_id)
    // Scanning your own card while testing is still you: no chat with yourself.
    assert.match(await say(LUKE, `card ${card}`), /your own card/)
    assert.equal(groups.length, 0)
    assert.equal(await say(ROHAN, "/reset") !== "", true)
    assert.match(await say(LUKE, "/team"), /back on the team/)
    await say(LUKE, "what do you know about me")
    assert.equal(store.findUserByPhone(LUKE)?.person_id, team.person_id)
  })

  it("/reset is team-only", async () => {
    const { say } = await setup()
    assert.doesNotMatch(await say("+14165557999", "/reset"), /forgotten/)
  })

  it("a greeting is never used as a name", async () => {
    const { offer } = await import("@/lib/cards/cards")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    const user = { id: "u-hi", person_id: "p-hi", phone: "+1", name: "hi" } as never
    assert.match(offer(store, user, { code: "ZZZZZZ", owner: "nobody", introTo: null }, new Date()), /^Nice to meet you!/)
  })
})
