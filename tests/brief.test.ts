// The walk-up brief after an intro connects: public facts only, an opener, and the event.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165550001", "+14165550002", "+14165550003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

describe("walk-up brief", () => {
  it("both sides get who, an opener, and who vouched; no private signals go to the target", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: "c" } }
    const group = async (_p: string[], text: string) => { out.push(`group: ${text}`); return { messageId: "g", chatId: "g" } }
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `b${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) await say(phone, `ig @${who}.stanos x @${who}_x`)
    await say(LUKE, "I want to meet @davies.stanos about a collab")
    await say(LUKE, "yes"); await say(LUKE, "send"); await say(ROHAN, "yes"); await say(DAVIES, "yes")
    const toLuke = out.filter((l) => l.startsWith(`${LUKE}: Before you meet`)).at(-1) ?? ""
    const toDavies = out.filter((l) => l.startsWith(`${DAVIES}: Heads-up`)).at(-1) ?? ""
    assert.match(toLuke, /Before you meet Davies: About Davies: Builds StanOS\. Data and Postgres\. Opener: ask Davies about StanOS\./)
    assert.match(toDavies, /Heads-up: Luke \(Builds StanOS\. Hockey and basketball analytics\) is keen to connect about a collab\. Rohan vouched for them\. Opener: ask Luke about StanOS\./)
    assert.doesNotMatch(toDavies, /DMed|follow each other|met you/) // no private ranking signals
  })
})

describe("on-the-spot intro", () => {
  it("\"intro Luke and Davies\" from Rohan: both asked, both yes, a group of three", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const out: string[] = []
    const groups: string[][] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: "c" } }
    const group = async (p: string[], text: string) => { groups.push(p); out.push(`group: ${text}`); return { messageId: "g", chatId: "g" } }
    let n = 500
    const say = async (from: string, text: string) => {
      const id = `s${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    assert.match(await say(ROHAN, "intro Luke and @davies.stanos"), /Asking Luke and Davies/)
    assert.match(out.find((l) => l.startsWith(`${LUKE}: `)) ?? "", /Rohan wants to introduce you to Davies \(Builds StanOS[^)]*\)\. OK if I put the three of you in a group chat\? YES or NO\./)
    assert.match(await say(LUKE, "yes"), /Waiting on Davies/)
    assert.match(await say(DAVIES, "yes"), /group now/)
    assert.deepEqual(new Set(groups[0]), new Set([LUKE, DAVIES, ROHAN]))
    assert.match(out.find((l) => l.startsWith("group: ")) ?? "", /^group: Luke, meet Davies! Rohan introduced you on StanOS\.\nLuke: Builds StanOS/)
  })

  it("a NO stops it and tells only the friend", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }
    let n = 600
    const say = async (from: string, text: string) => {
      const id = `t${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    await say(ROHAN, "introduce Luke to Davies")
    assert.match(await say(DAVIES, "no"), /won't share your number/)
    assert.ok(out.some((l) => l.startsWith(`${ROHAN}: `) && /Davies can't do it right now/.test(l)))
  })
})
