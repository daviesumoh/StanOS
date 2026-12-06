// Stan payment links: read the store page, send a tracked link to someone on StanOS, track opens.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165558001", "+14165558002", "+14165558003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY

// A store page shaped like stan.store's: Next.js payload chunks with each product.
const chunk = (s: string) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`
const PAGE = `<html>${chunk('x:{"id":1,"store_id":9,"slug":"coaching","type":"meeting","order":1,"status":2,"data":{"button":{"title":"Book"},"product":{"id":11,"type":"meeting","title":"1:1 Coaching","price":{"amount":50,"currency":"USD"}}}}')}${chunk('y:{"id":2,"store_id":9,"slug":"brand-kit","type":"digital-download","order":2,"status":2,"data":{"product":{"id":12,"type":"digital-download","title":"Brand Deal Kit","price":{"amount":19.5,"currency":"USD"}}}}')}</html>`

globalThis.fetch = (async (url: string) => {
  const u = String(url)
  if (u === "https://stan.store/lukeb") return { ok: true, status: 200, text: async () => PAGE }
  return { ok: false, status: 404, text: async () => "" }
}) as unknown as typeof fetch

describe("Stan links", () => {
  it("parses products and checkout links from the page", async () => {
    const { parseStanStore } = await import("@/lib/stan/store-page")
    assert.deepEqual(parseStanStore(PAGE, "lukeb").map((p) => [p.title, p.price_cents, p.url]), [
      ["1:1 Coaching", 5000, "https://stan.store/lukeb/p/coaching"],
      ["Brand Deal Kit", 1950, "https://stan.store/lukeb/p/brand-kit"],
    ])
  })

  it("connect, send a tracked link to someone on StanOS, and hear when it's opened", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { openStanLink } = await import("@/lib/stan/links")
    const store = createMemoryStore()
    const out: string[] = []
    const send = async (to: string, text: string) => { out.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `st${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group: send as never, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
      return r.status === "replied" ? r.reply : ""
    }
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN]]) await say(phone, `ig @${who}.stanos x @${who}_x`)
    assert.match(await say(LUKE, "my stan is stan.store/lukeb"), /Got your Stan store[^]*1\. 1:1 Coaching \(\$50\)\n2\. Brand Deal Kit \(\$19\.50\)/)
    const luke = store.findUserByPhone(LUKE)!
    assert.deepEqual(store.listAccounts(luke.id).filter((a) => a.provider === "stan").map((a) => a.external_id), ["https://stan.store/lukeb"], "texting your store also connects it on the web")
    assert.match(await say(LUKE, "send Rohan my link"), /^Which one\?/)
    assert.match(await say(LUKE, "send Rohan my coaching link"), /^Sent Rohan your 1:1 Coaching link/)
    const msg = out.find((l) => l.startsWith(`${ROHAN}: Luke sent you 1:1 Coaching ($50) on Stan: `)) ?? ""
    const code = msg.match(/\/r\/([\w-]+)$/)?.[1]
    assert.ok(code, msg)
    const notes: string[] = []
    const to = await openStanLink(code!, async (p, t) => { notes.push(`${p}: ${t}`) })
    assert.equal(to, `https://stan.store/lukeb/p/coaching?ref=${code}`)
    await openStanLink(code!, async (p, t) => { notes.push(`${p}: ${t}`) })
    assert.deepEqual(notes, [`${LUKE}: Rohan just opened your 1:1 Coaching link.`])
    // Someone not on StanOS: the link to send yourself, nobody texted.
    const before = out.length
    assert.match(await say(LUKE, "send Zelda my coaching link"), /only text people you're connected with on StanOS[^]*https:\/\/stan\.store\/lukeb\/p\/coaching/)
    assert.ok(out.slice(before).every((l) => l.startsWith(`${LUKE}: `)), "only Luke hears back")
  })

  it("a store that doesn't exist", async () => {
    const { connectStan } = await import("@/lib/stan/links")
    assert.match(await connectStan({ id: "u" } as never, "stan.store/nobodyhere", new Date()), /couldn't find stan\.store\/nobodyhere/)
  })
})

describe("Stan link products", () => {
  it("use their own http(s) link only, never the next product's", async () => {
    const { parseStanStore } = await import("@/lib/stan/store-page")
    const product = (title: string, url: string) =>
      `{"slug":"$undefined","type":"link","order":1,"status":2,"data":{"location":"store","product":{"id":1,"type":"link","title":"${title}","price":{},"link":{"url":"${url}"}}}}`
    const page = `[${product("Blog", "javascript:alert(1)")},${product("Course", "https://course.example.com/buy")},${product("Site", "www.no-scheme.com")}]`
    assert.deepEqual(parseStanStore(page, "luke").map((p) => [p.title, p.url]), [["Course", "https://course.example.com/buy"]])
  })
})
