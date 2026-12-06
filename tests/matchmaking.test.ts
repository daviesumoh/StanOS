// Matchmaking: a friend's own synced ties (Gmail, Calendar, contacts) make paths, worded as "knows".
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165554001", "+14165554002", "+14165554003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK

describe("friend's own ties make paths", () => {
  it("Rohan has met Maya (his Calendar): Luke's path to Maya runs through Rohan", async () => {
    const { network, addPerson, addConnection } = await import("@/lib/tools/network-data")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { findPathsTool } = await import("@/lib/tools/network")
    const luke = network.users.find((u) => u.phone === LUKE)!, rohan = network.users.find((u) => u.phone === ROHAN)!
    addPerson({ id: "p-maya", name: "Maya Artiste", bio: "Makeup artist for brand shoots", city: "Toronto", followers: null, org: null, role: null, refreshed_at: null } as never, [])
    addConnection({ user_id: rohan.id, person_id: "p-maya", source: "calendar", met_count: 2, last_met_at: "2026-11-20T00:00:00Z" })
    const store = createMemoryStore()
    const out = await findPathsTool(store, { userId: luke.id, now: new Date("2026-12-06") }, ["p-maya"])
    const top = out.intros[0]
    assert.equal(top?.friend_id, rohan.person_id)
    assert.match(top!.reason, /^Rohan knows Maya well/)
    assert.doesNotMatch(top!.reason, /met|email|calendar/i, "how Rohan knows her stays private")
  })

  it("a contact-only tie ranks below a well-known one", async () => {
    const { friendTargetTie } = await import("@/lib/ranking/rank")
    const base = { connected_before: false, target_follows_friend: false, friend_follows_target: false }
    assert.ok(friendTargetTie({ ...base, friend_knows_target: "well" }) > friendTargetTie({ ...base, target_follows_friend: true, friend_follows_target: true }))
    assert.ok(friendTargetTie({ ...base, friend_knows_target: "contact" }) < friendTargetTie({ ...base, friend_knows_target: "some" }))
    assert.equal(friendTargetTie(base), 0)
  })
})

describe("asking people to ask people", () => {
  it("Ana → Ben (vouches) → Cleo (introduces) → Maya", async () => {
    const { network, addPerson, addUser, addConnection } = await import("@/lib/tools/network-data")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const [ANA, BEN, CLEO] = ["+14165553101", "+14165553102", "+14165553103"]
    process.env.STANOS_SEND_ONLY_TO = [ANA, BEN, CLEO].join(",")
    for (const [id, name, phone] of [["ana", "Ana Ames", ANA], ["ben", "Ben Bose", BEN], ["cleo", "Cleo Cruz", CLEO]]) {
      addPerson({ id: `p-${id}`, name, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: null } as never, [{ platform: "instagram", handle: `${id}.test`, person_id: `p-${id}`, url: null } as never])
      addUser({ id: `u-${id}`, person_id: `p-${id}`, phone, name: name.split(" ")[0] })
    }
    addPerson({ id: "p-maya2", name: "Maya Glow", bio: "Makeup artist", city: null, followers: null, org: null, role: null, refreshed_at: null } as never, [{ platform: "instagram", handle: "mayaglow.test", person_id: "p-maya2", url: null } as never])
    addConnection({ user_id: "u-ana", person_id: "p-ben", source: "gmail", email_count: 8, last_email_at: new Date().toISOString() })
    addConnection({ user_id: "u-ben", person_id: "p-cleo", source: "calendar", met_count: 3, last_met_at: new Date().toISOString() })
    addConnection({ user_id: "u-cleo", person_id: "p-maya2", source: "calendar", met_count: 2, last_met_at: new Date().toISOString() })
    assert.ok(!network.connections.some((c) => c.user_id === "u-ana" && (c.person_id === "p-cleo" || c.person_id === "p-maya2")))

    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: "c" } }
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `h${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    for (const [p, h] of [[ANA, "ana"], [BEN, "ben"], [CLEO, "cleo"]]) await say(p, `ig @${h}.test`)
    const proposal = await say(ANA, "I want to meet @mayaglow.test about a brand shoot")
    assert.match(proposal, /Ben/, proposal)
    await say(ANA, "yes")
    const sendReply = await say(ANA, "send")
    const toBen = out.filter((l) => l.startsWith(`${BEN}: `)).at(-1) ?? ""
    assert.match(toBen + sendReply, /Your friend Cleo knows Maya\. OK if I ask Cleo to introduce them, and say you suggested it\? YES or NO\./, toBen + " | " + sendReply)
    assert.match(await say(BEN, "yes"), /I'll ask Cleo and say you suggested it/)
    const toCleo = out.filter((l) => l.startsWith(`${CLEO}: `)).at(-1) ?? ""
    assert.match(toCleo, /Ben suggested you: Ana wants to meet Maya[^]*OK to make the intro\? YES or NO\./)
    assert.ok(out.some((l) => l.startsWith(`${ANA}: `) && /Ben is in\. I'm asking Cleo now\./.test(l)))
    const last = await say(CLEO, "yes")
    assert.ok(last.length > 0)
    delete process.env.STANOS_SEND_ONLY_TO
  })
})
