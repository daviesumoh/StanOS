// The end of an intro when the target isn't on StanOS and the friend has no email for them.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165557001", "+14165557002", "+14165557003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY

async function setup(id: string) {
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { blankIntro } = await import("@/lib/intros/flow")
  const { network, addPerson } = await import("@/lib/tools/network-data")
  const store = createMemoryStore()
  const luke = network.users.find((u) => u.phone === LUKE)!, rohan = network.users.find((u) => u.phone === ROHAN)!, davies = network.users.find((u) => u.phone === DAVIES)!
  store.adoptUser({ phone: LUKE, personId: luke.person_id, name: "Luke", userId: luke.id })
  addPerson({ id: `p-${id}`, name: "Maya Chen", bio: null, city: null, followers: null, org: null, role: null, refreshed_at: null } as never, [])
  const request = store.insertRequest({ userId: luke.id, text: "a makeup artist for a brand shoot" })
  const intro = store.insertIntro({ ...blankIntro({ id: `i-${id}`, userId: luke.id, requestId: request.id, path: { intro_id: "", friend_id: rohan.person_id, target_id: `p-${id}`, score: 1, reason: "" } }), status: "asking_target", friend_answer: "yes", target_answer: "yes" } as never)
  const sent: string[] = []
  const messenger = { send: async (to: string, text: string) => { sent.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }, group: async () => { throw new Error("no group") } }
  return { store, intro, sent, messenger, davies }
}

describe("intro to someone not on StanOS", () => {
  it("the friend gets a note to send and the requester's number; the requester hears who's reaching out", async () => {
    const { openIntro } = await import("@/lib/intros/flow")
    const { store, intro, sent, messenger } = await setup("one")
    const toLuke = await openIntro({ store, intro, messenger })
    const toRohan = sent.find((l) => l.startsWith(`${ROHAN}: `)) ?? ""
    assert.match(toRohan, /Maya isn't on StanOS yet, so here's an intro you can send/)
    assert.match(toRohan, /Hey Maya! My friend Luke would love to chat with you/)
    assert.match(toRohan, new RegExp(`start a group chat with Luke: \\${LUKE}`))
    assert.match(toLuke, /^Rohan is reaching out to Maya for you, and has your number/)
    assert.ok(!sent.some((l) => /group-text|Forward this/.test(l)))
    assert.equal((await store.findIntro(intro.id))?.status, "connected")
  })

  it("two hops: the friend-of-a-friend's note says whose friend the requester is", async () => {
    const { openIntro } = await import("@/lib/intros/flow")
    const { cacheSet } = await import("@/lib/cache")
    const { store, intro, sent, messenger, davies } = await setup("two")
    cacheSet("vouched-by", intro.id, davies.person_id, 60_000)
    await openIntro({ store, intro, messenger })
    const toRohan = sent.find((l) => l.startsWith(`${ROHAN}: `)) ?? ""
    assert.match(toRohan, /Hey Maya! Davies's friend Luke would love to chat/)
    assert.doesNotMatch(toRohan, /My friend Luke/)
  })
})
