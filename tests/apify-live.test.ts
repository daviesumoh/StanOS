// Apify in the app, with a fake Apify API: sign-up scrape, target scrape in find_paths, and the
// text-back when a scrape is slow. No credits are spent.
import assert from "node:assert/strict"
import { beforeEach, describe, it } from "node:test"
import { clearCache } from "@/lib/cache"
import seed from "@/fixtures/network.json"
import { createMemoryStore } from "@/lib/db/memory"
import { runDue } from "@/lib/jobs/runner"
import { scriptedModel } from "@/lib/agent/scripted"
import { runTool } from "@/lib/tools/live"
import { network } from "@/lib/tools/network-data"
import { resetScrapes, scrapeUserFollowing } from "@/lib/tools/scrape"

const NIA = "00000000-0000-4000-8000-000000000065"
const RINA = "00000000-0000-4000-8000-000000000066"
const PRIYA = "00000000-0000-4000-8000-00000000000a"
const ctx = { userId: seed.demo_user_id, now: new Date("2026-12-05T12:00:00Z") }

/** Fake Apify: actor run → rows, by the account asked for. */
function fakeApify(byAccount: Record<string, string[]>, delayMs = 0) {
  const calls: string[] = []
  const fetch = async (url: string, init?: { body?: string }) => {
    calls.push(url)
    const input = JSON.parse(init?.body ?? "{}") as { Account?: string[]; user_names?: string[] }
    const who = input.Account?.[0] ?? input.user_names?.[0] ?? ""
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    const rows = (byAccount[who] ?? []).map((h, i) => ({ username: h, screen_name: h, id: String(i), full_name: h }))
    return { ok: true, status: 200, json: async () => rows, headers: { get: () => null } }
  }
  return { calls, apify: { token: "test", fetch: fetch as never } }
}

beforeEach(() => { resetScrapes(); clearCache() })

describe("Apify in the app", () => {
  it("sign-up: who the user follows becomes their connections", async () => {
    const { apify, calls } = fakeApify({ newbie: ["priyashah", "brand.new.friend"] })
    const user = { id: "u-new", person_id: "p-new" }
    const n = await scrapeUserFollowing(user, { instagram: "@Newbie" }, apify)
    assert.equal(n, 2)
    assert.match(calls[0], /publicsignallabs~instagram-following/)
    const mine = network.connections.filter((c) => c.user_id === "u-new")
    assert.equal(mine.length, 2)
    assert.ok(mine.some((c) => c.person_id === PRIYA && c.i_follow)) // matched to the existing Priya
    assert.ok(network.follows.some((f) => f.follower_id === "p-new" && f.followed_id === PRIYA))
    assert.ok(network.handles.some((h) => h.handle === "brand.new.friend"))
  })

  it("find_paths: a fast target scrape makes the path right away", async () => {
    const { apify } = fakeApify({ niaglows: ["priyashah", "some.stranger"] })
    const out = await runTool(createMemoryStore(), ctx, "find_paths", { target_ids: [NIA] }, { apify, scrapeWaitMs: 2_000 })
    assert.equal(out.scraping, undefined)
    assert.equal(out.intros[0]?.friend_id, PRIYA)
    assert.match(out.intros[0].reason, /Nia follows Priya/)
  })

  it("find_paths: a slow scrape says 'checking', then texts the proposal", async () => {
    const { apify } = fakeApify({ rinabeauty: ["priyashah"] }, 100)
    const store = createMemoryStore()
    const user = store.adoptUser({ phone: "+14165550100", personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    store.createChat({ linqChatId: "c-alex", kind: "dm", userId: user.id })
    const out = await runTool(store, ctx, "find_paths", { target_ids: [RINA] }, { apify, scrapeWaitMs: 5 })
    assert.deepEqual(out.scraping, [RINA])
    assert.equal(out.intros.length, 0)
    // The scripted agent tells the user it's checking.
    const reply = await scriptedModel({
      system: "", messages: [{ role: "user", content: "I want to meet @rinabeauty" }], goal: undefined,
      callTool: (async (name: string, input: never) => {
        if (name === "lookup_person") return { people: [{ id: RINA, name: "Rina", handles: [{ platform: "instagram", handle: "rinabeauty" }] }] }
        if (name === "find_paths") return out
        return { people: [] }
      }) as never,
    })
    assert.match(reply, /Checking who @rinabeauty follows/)
    await new Promise((r) => setTimeout(r, 300))
    const sent: string[] = []
    const send = async (_to: string, text: string) => { sent.push(text); return { messageId: `m${sent.length}`, chatId: "c" } }
    await runDue(store, { send, group: send as never }, new Date(Date.now() + 60_000))
    assert.match(sent.join("\n"), /Rina follows Priya[^]*Ask Priya to introduce you to @rinabeauty\? YES or NO, or PREVIEW to see the message first\./)
    assert.ok(store.listIntros().some((i) => i.target_id === RINA && i.friend_id === PRIYA && i.status === "proposed"))
  })

  it("without a token nothing is scraped", async () => {
    const saved = process.env.APIFY_TOKEN
    delete process.env.APIFY_TOKEN
    const out = await runTool(createMemoryStore(), ctx, "find_paths", { target_ids: ["00000000-0000-4000-8000-000000000067"] })
    assert.equal(out.scraping, undefined)
    if (saved) process.env.APIFY_TOKEN = saved
  })
})
