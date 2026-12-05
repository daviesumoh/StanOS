// Mutual intros on the spot: "group with @davies" → Davies says yes → Luke shows the QR → the
// scanner joins and the three are in a group (iMessage path), or starts it from their phone (web).
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES, ALICE, BOB] = ["+14165550001", "+14165550002", "+14165550003", "+14165550091", "+14165550092"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("group QR", () => {
  it("consent first, then a scan over iMessage makes the group of three", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { network } = await import("@/lib/tools/network-data")
    const store = createMemoryStore()
    const out: string[] = []
    const groups: string[][] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: "c" } }
    const group = async (phones: string[], text: string) => { groups.push(phones); out.push(`group: ${text}`); return { messageId: "g", chatId: "g" } }
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `e${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : `(${r.status})`
    }
    assert.match(await say(LUKE, "group with @davies.stanos"), /Asking Davies first/)
    assert.match(out.find((l) => l.startsWith(`${DAVIES}: `)) ?? "", /share your number[^]*YES or NO/)
    assert.match(await say(DAVIES, "yes"), /put the three of you in a group/)
    const qr = out.find((l) => l.startsWith(`${LUKE}: `) && /Davies is in/.test(l)) ?? ""
    const code = qr.match(/\/c\/([A-Z0-9]{6})/)?.[1]
    assert.ok(code, qr)

    assert.match(await say(ALICE, `Hi StanOS! Luke's group code: ${code}`), /group chat with Davies\. What's your first name\?/)
    assert.match(await say(ALICE, "Alice"), /You're in a group with Luke and Davies/)
    assert.deepEqual(new Set(groups[0]), new Set([ALICE, LUKE, DAVIES]))
    assert.match(out.find((l) => l.startsWith("group: ")) ?? "", /Luke, Davies, meet Alice! Luke started this chat on StanOS\./)
    const alice = network.users.find((u) => u.phone === ALICE)!
    const davies = network.users.find((u) => u.phone === DAVIES)!
    assert.ok(network.connections.some((c) => c.user_id === davies.id && c.person_id === alice.person_id)) // now tied
  })

  it("web scan: joins StanOS and gets a link that starts the group from their own phone", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { findCard } = await import("@/lib/cards/cards")
    const { joinGroupCard } = await import("@/lib/cards/web")
    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }
    const group = async () => { throw new Error("web sign-ups never get a StanOS-made group") }
    let n = 100
    const say = async (from: string, text: string) => {
      const id = `e${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    await say(LUKE, "chat with me and Davies")
    const code = (await (async () => { await say(DAVIES, "yes"); return out.find((l) => /Davies is in/.test(l))!.match(/\/c\/([A-Z0-9]{6})/)![1] })())
    assert.equal(findCard(code)?.armed, true)
    const r = await joinGroupCard(store, code, { name: "Bob", phone: BOB }, { send, group })
    assert.ok(r.ok)
    if (!r.ok) return
    assert.equal(r.group?.with, "Luke and Davies")
    assert.match(r.group?.link ?? "", new RegExp(`^sms:/open\\?addresses=${encodeURIComponent(LUKE)},${encodeURIComponent(DAVIES)}&body=Hi%20Luke%20and%20Davies!`))
    assert.ok(out.some((l) => l.startsWith(`${DAVIES}: `) && /Bob just scanned/.test(l)))
    assert.ok(!out.some((l) => l.startsWith(BOB))) // the typed number is never texted
  })

  it("an unarmed code waits, and a NO tells the owner", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }
    let n = 200
    const say = async (from: string, text: string) => {
      const id = `e${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    await say(LUKE, "mutual intro with @rohan.stanos")
    assert.match(await say(ROHAN, "no"), /won't share your number/)
    assert.ok(out.some((l) => l.startsWith(`${LUKE}: `) && /Rohan would rather not/.test(l)))
  })
})
