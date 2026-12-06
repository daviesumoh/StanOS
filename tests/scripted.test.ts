import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { isNewAsk, mergeGoal } from "@/lib/agent/goal"
import { scriptedModel } from "@/lib/agent/scripted"
import { createMemoryStore } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { parseRules } from "@/lib/ranking/parse-request.ts"
import { callStub } from "@/lib/tools/stubs"
import type { SentMessage } from "@/lib/linq/send"
import seed from "@/fixtures/network.json"

type Call = { name: string; input: any }
function fakeTools(out: Record<string, any> = {}) {
  const calls: Call[] = []
  const person = (id: string, handle: string) => ({ id, name: handle, bio: null, city: null, org: null, role: null, handles: [{ platform: "instagram" as const, handle, followers: null, platform_user_id: null }], is_user: false })
  const callTool = async (name: string, input: any) => {
    calls.push({ name, input })
    if (out[name]) return out[name](input)
    if (name === "search_people") return { people: [person(`p-${input.query}`, `${input.query}acct`)] }
    if (name === "find_paths") return { intros: [{ intro_id: "i1", friend_id: null, target_id: input.target_ids[0], score: 1, reason: "Jess is on StanOS. No mutual friend, but StanOS can ask Jess directly." }] }
    if (name === "my_network") return { people: [] }
    if (name === "load_event") return { event_id: "e", title: "t", attendee_ids: [] }
    return { people: [] }
  }
  return { calls, callTool: callTool as any }
}
const run = (text: string, goal?: unknown, out?: Record<string, any>) => {
  const t = fakeTools(out)
  return scriptedModel({ system: "", messages: [{ role: "user", content: text }], goal, callTool: t.callTool }).then((reply) => ({ reply, calls: t.calls }))
}

describe("scripted agent (Qodo fixes on #13)", () => {
  it("events use the event tool, not a creator search", async () => {
    const r = await run("going to this tonight: lu.ma/ai-toronto")
    assert.deepEqual(r.calls.map((c) => c.name), ["load_event"])
    assert.equal(r.calls[0].input.url, "lu.ma/ai-toronto")
    assert.equal(r.reply, "On it.")
    const noLink = await run("at a party rn who should i talk to")
    assert.match(noLink.reply, /event link/)
    assert.equal(noLink.calls.length, 0)
  })

  it("passes the platform to search, and the stub honours it", async () => {
    const r = await run("tiktok makeup creator in toronto")
    assert.equal(r.calls[0].input.filters.platform, "tiktok")
    const ctx = { userId: seed.demo_user_id }
    assert.equal((await callStub("search_people", ctx, { query: "makeup", filters: { city: "Toronto", platform: "x" } })).people.length, 0)
    assert.ok((await callStub("search_people", ctx, { query: "makeup", filters: { city: "Toronto", platform: "instagram" } })).people.length > 0)
  })

  it("Seattle is a city", () => {
    assert.equal(parseRules("makeup creator in seattle").criteria?.city, "Seattle")
  })

  it("two niches search separately and merge", async () => {
    const r = await run("collab with makeup or skincare creators in toronto")
    const searches = r.calls.filter((c) => c.name === "search_people").map((c) => c.input.query)
    assert.deepEqual(searches.sort(), ["makeup", "skincare"])
    assert.equal(r.calls.find((c) => c.name === "find_paths")?.input.target_ids.length, 2)
  })

  it("the first proposal uses the same purpose wording as later texts", async () => {
    const r = await run("brand deal with a skincare brand")
    assert.match(r.reply, /about a brand partnership/)
  })

  it("works from the stored goal, not just the latest text", async () => {
    const goal = mergeGoal(parseRules("collab with a toronto makeup creator"), parseRules("make it 20k to 100k"))
    const r = await run("make it 20k to 100k", goal)
    assert.equal(r.calls[0].input.query, "makeup")
    assert.equal(r.calls[0].input.filters.followers_min, 20000)
    assert.equal(r.calls[0].input.filters.city, "Toronto")
  })
})

describe("requests across texts (Qodo fixes on #13)", () => {
  const harness = () => {
    const store = createMemoryStore()
    const send = async (to: string): Promise<SentMessage> => ({ messageId: `m${Math.random()}`, chatId: `c-${to}` })
    let n = 0
    const text = (body: string) => handleInbound({ store, deliveryId: `d${++n}`, send, group: send as any, now: new Date("2026-12-05T15:00:00Z"),
      message: { eventId: `e${n}`, messageId: `i${n}`, chatId: "chat-a", isGroup: false, from: "+14165550100", text: body, sentAt: "" } })
    return { store, text }
  }

  it("a follow-up refines the open request", async () => {
    const h = harness()
    await h.text("alex@example.com")
    await h.text("correct-horse")
    await h.text("ig @alexplans x @alexplans_x")
    await h.text("collab with a toronto makeup creator")
    await h.text("only 20k to 100k followers")
    const reqs = h.store.snapshot().requests
    assert.equal(reqs.length, 1)
    assert.deepEqual((reqs[0].goal as any).criteria, { city: "Toronto", niche: ["makeup"], min_followers: 20000, max_followers: 100000 })
  })

  it("a new ask closes the old request, so later texts use the new goal", async () => {
    const h = harness()
    await h.text("alex@example.com")
    await h.text("correct-horse")
    await h.text("ig @alexplans x @alexplans_x")
    await h.text("collab with a toronto makeup creator")
    await h.text("get me in front of the head of partnerships at Shopify")
    const reqs = h.store.snapshot().requests
    assert.deepEqual(reqs.map((r) => r.status), ["done", "open"])
    assert.equal((reqs[1].goal as any).kind, "sponsor")
  })

  it("isNewAsk", () => {
    assert.equal(isNewAsk(parseRules("make it 50k+")), false)
    assert.equal(isNewAsk(parseRules("intro me to @glambyjess")), true)
  })
})
