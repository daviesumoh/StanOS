import assert from "node:assert/strict"
import { beforeEach, describe, it } from "node:test"
import { clearCache } from "@/lib/cache"
import seed from "@/fixtures/network.json"
import { createMemoryStore } from "@/lib/db/memory"
import { hashEmbedder } from "@/lib/embed/embedder.ts"
import { handleInbound, type HandleResult } from "@/lib/gateway/handle-inbound"
import { runDue } from "@/lib/jobs/runner"
import type { SentMessage } from "@/lib/linq/send"
import { loadEventTool, runTool } from "@/lib/tools/live"
import { mergeNetworks } from "@/lib/tools/network-data"

const ALEX = "+14165550100"
const ctx = { userId: seed.demo_user_id, now: new Date("2026-12-05T12:00:00Z") }

const lumaPage = (guests: Array<Record<string, string>>) => `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
  props: { pageProps: { initialData: { data: {
    event: { api_id: "evt-1", name: "Glam Night", start_at: "2026-12-06T23:00:00.000Z", url: "glam", geo_address_info: { city_state: "Toronto" } },
    hosts: [{ name: "Hana Host", instagram_handle: "hana.hosts" }],
    featured_guests: guests,
    guest_count: 40,
  } } } },
})}</script></body></html>`
const fakeFetch = (html: string) => async () => ({ ok: true, status: 200, text: async () => html })

describe("load_event on a real page", () => {
  beforeEach(() => clearCache("event")) // each test serves its own page for the same URL

  it("matches guests to the network by handle and proposes the best path", async () => {
    const store = createMemoryStore()
    const ev = await loadEventTool(store, ctx, "lu.ma/glam", fakeFetch(lumaPage([
      { name: "Jess Glam", instagram_handle: "glambyjess" },
      { name: "Priya Shah", instagram_handle: "priyashah" },
    ])))
    assert.equal(ev.title, "Glam Night")
    assert.equal(ev.attendee_ids.length, 3) // Hana (new), Jess, Priya
    assert.equal(ev.needs_screenshot, true) // 3 of 40 shown
    assert.match(ev.summary, /^Glam Night: I can see 3 of 40 people going\./)
    assert.match(ev.summary, /You already know Priya\./)
    assert.match(ev.summary, /Ask Priya to introduce you to @glambyjess\? YES or NO, or PREVIEW to see the message first\./)
    assert.equal(ev.intros[0].target_id, "00000000-0000-4000-8000-000000000064")
  })

  it("doesn't say \"3 of 0\" when the event hides its count (seen on a live page)", async () => {
    const html = lumaPage([{ name: "Jess Glam", instagram_handle: "glambyjess" }]).replace('"guest_count":40', '"guest_count":0')
    const ev = await loadEventTool(createMemoryStore(), ctx, "lu.ma/glam", fakeFetch(html))
    assert.match(ev.summary, /^Glam Night: I can see 2 people going\./)
  })

  it("asks for a screenshot when the page can't be read", async () => {
    const ev = await loadEventTool(createMemoryStore(), ctx, "https://lu.ma/x", async () => ({ ok: false, status: 404, text: async () => "" }))
    assert.equal(ev.attendee_ids.length, 0)
    assert.match(ev.summary, /screenshot/)
  })

  it("texts the summary later, and a YES sends the introduction request", async () => {
    const store = createMemoryStore()
    const alex = store.adoptUser({ phone: ALEX, personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    store.setHandles(alex.person_id, [{ platform: "instagram", handle: "alexplans" }, { platform: "x", handle: "alexplans_x" }])
    const sent: string[] = []
    const send = async (to: string, body: string): Promise<SentMessage> => { sent.push(body); return { messageId: `m${sent.length}`, chatId: "c" } }
    const group = async (): Promise<SentMessage> => ({ messageId: "g", chatId: "g" })
    const now = new Date("2026-12-05T15:00:00Z")
    const say = (body: string, id: string) => handleInbound({
      store, deliveryId: id, send, group, now,
      message: { eventId: id, messageId: id, chatId: "chat-alex", isGroup: false, from: ALEX, text: body, sentAt: now.toISOString() },
    })
    const reply = (r: HandleResult) => (r.status === "replied" ? r.reply : `(${r.status})`)

    const realFetch = globalThis.fetch
    globalThis.fetch = fakeFetch(lumaPage([{ name: "Jess Glam", instagram_handle: "glambyjess" }])) as unknown as typeof fetch
    try {
      assert.equal(reply(await say("going to lu.ma/glam tonight, who should I meet?", "e1")), "On it.")
    } finally {
      globalThis.fetch = realFetch
    }
    await runDue(store, { send, group }, new Date(Date.now() + 60_000)) // the job is queued at wall-clock time
    assert.match(sent.at(-1) ?? "", /Ask Priya to introduce you to @glambyjess\? YES or NO, or PREVIEW to see the message first\./)
    const yes = reply(await say("yes", "e2"))
    assert.match(yes, /Priya/)
    assert.match(yes, /Asking Priya/)
    assert.equal(store.listIntros().some((intro) => intro.status === "reviewing"), false)
  })
})

describe("search_people with embeddings", () => {
  it("finds people by meaning and skips the user's own connections", async () => {
    const out = await runTool(createMemoryStore(), ctx, "search_people", { query: "makeup creator", filters: { city: "Toronto" } }, { embedder: hashEmbedder() })
    const names = out.people.map((p) => p.name)
    assert.ok(names.includes("Jess"))
    const friends = new Set(seed.connections.map((c) => c.person_id))
    assert.ok(out.people.every((p) => !friends.has(p.id)))
    assert.ok(out.people.every((p) => p.city === "Toronto"))
  })
})

describe("merging several people's exports", () => {
  // Luke follows Rohan; Rohan (from his own export) follows Tara. Neither file alone links
  // Luke to Tara; merged, Rohan is the path.
  const luke = {
    demo_user_id: "u-luke",
    users: [{ id: "u-luke", person_id: "p-luke", phone: "+14165550001", name: "Luke" }],
    people: [{ id: "p-luke", name: "Luke" }, { id: "p-rohan-in-luke", name: "Rohan G" }],
    handles: [{ platform: "instagram", handle: "rohan.g", person_id: "p-rohan-in-luke" }],
    follows: [],
    connections: [{ user_id: "u-luke", person_id: "p-rohan-in-luke", i_follow: true, follows_me: true, dm_count: 3, last_dm_at: "2026-12-01T00:00:00Z", phone: "+14165550002" }],
  }
  const rohan = {
    demo_user_id: "u-rohan",
    users: [{ id: "u-rohan", person_id: "p-rohan", phone: "+14165550002", name: "Rohan" }],
    people: [{ id: "p-rohan", name: "Rohan" }, { id: "p-tara", name: "Tara" }],
    handles: [{ platform: "instagram", handle: "Rohan.G", person_id: "p-rohan" }, { platform: "instagram", handle: "tara.makes", person_id: "p-tara" }],
    follows: [],
    connections: [{ user_id: "u-rohan", person_id: "p-tara", i_follow: true, follows_me: false, dm_count: 0, last_dm_at: null, phone: null }],
  }

  it("unifies people by handle or phone and turns connections into follows", () => {
    const net = mergeNetworks([luke, rohan])
    assert.equal(net.demo_user_id, "u-luke")
    const rohanIds = new Set(net.handles.filter((h) => h.handle.toLowerCase() === "rohan.g").map((h) => h.person_id))
    assert.equal(rohanIds.size, 1)
    const rohanId = [...rohanIds][0]
    assert.equal(net.users.find((u) => u.id === "u-rohan")?.person_id, rohanId)
    const has = (a: string, b: string) => net.follows.some((f) => f.follower_id === a && f.followed_id === b)
    assert.ok(has("p-luke", rohanId) && has(rohanId, "p-luke"))
    assert.ok(has(rohanId, "p-tara"))
    assert.equal(net.connections.find((c) => c.user_id === "u-luke")?.person_id, rohanId)
  })

  it("combines a user's two rows for one person instead of dropping one (Codex on #29)", () => {
    // Luke has Rohan twice: an Instagram follow and a phone contact. Rohan's file links them.
    const twoRows = {
      ...luke,
      people: [...luke.people, { id: "p-rohan-phone", name: "Rohan" }],
      connections: [
        { user_id: "u-luke", person_id: "p-rohan-in-luke", i_follow: true, follows_me: false, dm_count: 3, last_dm_at: "2026-12-01T00:00:00Z", phone: null, sources: ["ig_export"] },
        { user_id: "u-luke", person_id: "p-rohan-phone", i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, phone: "+14165550002", sources: ["contacts"] },
      ],
    }
    const net = mergeNetworks([twoRows, rohan])
    const mine = net.connections.filter((c) => c.user_id === "u-luke")
    assert.equal(mine.length, 1)
    const c = mine[0] as (typeof mine)[number] & { sources: string[] }
    assert.equal(c.phone, "+14165550002")
    assert.equal(c.dm_count, 3)
    assert.deepEqual(c.sources, ["contacts", "ig_export"])
  })

  it("two snapshots of one user's export don't double-count (Codex on #31)", () => {
    const older = { ...luke, connections: [{ ...luke.connections[0], dm_count: 10 }] }
    const newer = { ...luke, connections: [{ ...luke.connections[0], dm_count: 12 }] }
    const net = mergeNetworks([older, newer])
    assert.equal(net.connections.filter((c) => c.user_id === "u-luke")[0].dm_count, 12)
  })

  it("sums rows within a snapshot before comparing snapshots, in any file order", () => {
    const older = { ...luke, connections: [{ ...luke.connections[0], dm_count: 1 }] }
    const newer = {
      ...luke,
      people: [...luke.people, { id: "p-rohan-phone", name: "Rohan" }],
      connections: [
        { ...luke.connections[0], dm_count: 10, phone: null },
        { ...luke.connections[0], person_id: "p-rohan-phone", dm_count: 20, phone: "+14165550002" },
      ],
    }
    for (const order of [[older, newer, rohan], [newer, older, rohan]]) {
      const net = mergeNetworks(order)
      assert.equal(net.connections.filter((c) => c.user_id === "u-luke")[0].dm_count, 30)
    }
  })

  it("unifies by phone when there's no shared handle", () => {
    const noHandle = { ...rohan, handles: [{ platform: "instagram", handle: "tara.makes", person_id: "p-tara" }] }
    const net = mergeNetworks([luke, noHandle])
    assert.equal(net.connections.find((c) => c.user_id === "u-luke")?.person_id, net.users.find((u) => u.id === "u-rohan")?.person_id)
  })
})
