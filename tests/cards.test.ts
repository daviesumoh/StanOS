// Moot cards end to end, with the demo team: Luke's card for Davies is scanned by Alice (second
// degree), and Luke's plain card by Bob (first degree).
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES, ALICE, BOB] = ["luke@example.com", "+14165550002", "+14165550003", "+14165550091", "+14165550092"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("Moot cards", () => {
  it("second degree: Luke's card for Davies → Alice scans → Davies says yes → a group of three", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { findCard, smsLink } = await import("@/lib/cards/cards")
    const store = createMemoryStore()
    const out: string[] = []
    const groups: string[][] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: `c-${to}` } }
    const group = async (phones: string[], text: string) => { groups.push(phones); out.push(`group: ${text}`); return { messageId: "g", chatId: `g${groups.length}` } }
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `e${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : `(${r.status})`
    }

    const made = await say(LUKE, "card for @davies.stanos")
    const code = made.match(/\/c\/([A-Z0-9]{6})/)?.[1]
    assert.ok(code, made)
    assert.match(made, /offered a chat with Davies/)
    const card = findCard(code!)!
    assert.match(smsLink(card), /^sms:\+19492322007&body=Hi%20Moot!%20Luke's%20card%3A%20[A-Z0-9]{6}$/)

    assert.equal(await say(ALICE, `Hi Moot! Luke's card: ${code}`), "Hey! Luke shared their Moot card with you. What's your first name?")
    assert.match(await say(ALICE, "I'm Alice"), /^Nice to meet you, Alice\. Luke wants to introduce you to Davies \(.+\)\. Want to chat with Davies\? YES or NO\.$/)
    const asked = await say(ALICE, "yes")
    assert.match(asked, /^Asking Davies/)
    const toDavies = out.find((l) => l.startsWith(`${DAVIES}: `))
    assert.match(toDavies ?? "", /Luke wants to introduce you to Alice/)
    await say(DAVIES, "yes")
    assert.deepEqual(new Set(groups[0]), new Set([ALICE, LUKE, DAVIES]))
    assert.match(out.find((l) => l.startsWith("group: ")) ?? "", /Alice, meet Davies\. Luke made the intro\./)
  })

  it("first degree: Luke's plain card → Bob scans → a chat with Luke right away; Bob is in Luke's network", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { network } = await import("@/lib/tools/network-data")
    const store = createMemoryStore()
    const groups: string[][] = []
    const send = async (_to: string, _t: string) => ({ messageId: "m", chatId: "c" })
    const group = async (phones: string[]) => { groups.push(phones); return { messageId: "g", chatId: "g" } }
    let n = 100
    const say = async (from: string, text: string) => {
      const id = `e${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : `(${r.status})`
    }
    const code = (await say(LUKE, "my card")).match(/\/c\/([A-Z0-9]{6})/)![1]
    await say(BOB, `Hi Moot! Luke's card: ${code}`)
    // The scan is a referral: Bob and Luke are linked both ways before Bob answers anything.
    const bob = network.users.find((u) => u.phone === BOB)!
    const luke = network.users.find((u) => u.phone === LUKE)!
    const tie = (a: { id: string }, p: string) => network.connections.find((c) => c.user_id === a.id && c.person_id === p) as { met_count?: number; label?: string } | undefined
    assert.equal(tie(luke, bob.person_id)?.met_count, 1)
    assert.equal(tie(bob, luke.person_id)?.label, "met via Luke's Moot card")
    // His name, then the chat opens at once (no YES: he scanned, Luke shared), then sign-up.
    const done = await say(BOB, "Bob")
    assert.match(done, /^Nice to meet you, Bob! You're in a group with Bob, Luke/)
    assert.match(done, /Instagram and X handles/)
    assert.deepEqual(new Set(groups[0]), new Set([BOB, LUKE]))
    assert.match(await say(BOB, "ig @bobby x @bobby_x"), /On it|email/) // then normal sign-up continues
  })

  it("unknown codes and your own card are handled", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const send = async () => ({ messageId: "m", chatId: "c" })
    const say = async (from: string, text: string, id: string) => {
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    assert.match(await say(ALICE, "Hi Moot! Luke's card: ZZZZZZ", "x1"), /don't recognise that card/)
    const code = (await say(LUKE, "my card", "x2")).match(/\/c\/([A-Z0-9]{6})/)![1]
    assert.match(await say(LUKE, `Hi Moot! Luke's card: ${code}`, "x3"), /your own card/)
    // QR codes printed before the rename still prefill "Hi StanOS!": they must keep working.
    assert.match(await say(LUKE, `Hi StanOS! Luke's card: ${code}`, "x4"), /your own card/)
    assert.equal(await say("+14165550077", `Hi StanOS! Luke's card: ${code}`, "x5"), "Hey! Luke shared their Moot card with you. What's your first name?")
  })
})

describe("card sign-up guards", () => {
  it("doesn't take a greeting as a name, and never onboards the owner onto their own card", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { cacheSet } = await import("@/lib/cache")
    const { network } = await import("@/lib/tools/network-data")
    const store = createMemoryStore()
    const send = async () => ({ messageId: "m", chatId: "c" })
    let n = 900
    const say = async (from: string, text: string) => {
      const id = `g${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    const code = (await say(LUKE, "my card")).match(/\/c\/([A-Z0-9]{6})/)![1]
    await say("+14165550093", `Hi Moot! Luke's card: ${code}`)
    assert.equal(await say("+14165550093", "hi!"), "Hey! What's your first name?")
    assert.match(await say("+14165550093", "Dana"), /Nice to meet you, Dana!/)
    // Left-over state for the owner (from before they were recognised) is ignored.
    const luke = network.users.find((u) => u.phone === LUKE)!
    cacheSet("card-onboard", luke.id, { code, step: "name" }, 3_600_000)
    assert.doesNotMatch(await say(LUKE, "hi"), /Nice to meet you/)
  })
})
