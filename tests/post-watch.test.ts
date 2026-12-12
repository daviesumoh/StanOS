// Reading a user's own X posts for intros they're already asking for (lib/onboarding/post-watch.ts):
// which posts are read, when a suggestion is texted, and how the daily run carries on.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { createMemoryStore } from "@/lib/db/memory"
import type { XPost } from "@/lib/ingest/socialcrawl"
import type { AgentModel } from "@/lib/agent/run"
import { NO_ASK, agentSuggester, goodTime, isPostWatchJob, postPrompt, postsToRead, queuePostWatch, runPostWatch, type PostSuggester } from "@/lib/onboarding/post-watch"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves

const post = (id: string, text = `post ${id}`): XPost => ({ id, text, kind: "post", published_at: "2026-12-06T15:00:00.000Z" })
// 2026-12-06 is EST (UTC-5): 15:00Z is 10:00 in Toronto, 02:00Z is 21:00 the evening before.
const NOON_TORONTO = new Date("2026-12-06T17:00:00Z")

function setup() {
  const store = createMemoryStore()
  const { user } = store.createUser({ phone: "+15550001111" })
  return { store, user }
}
const jobs = (store: ReturnType<typeof createMemoryStore>) => store.snapshot().jobs.filter((j) => !j.done_at)
const asked: string[] = []
const suggestOn = (ids: string[]): PostSuggester => async (_u, p) => { asked.push(p.id); return ids.includes(p.id) ? { text: `Saw your post about ${p.id}`, introId: `intro-${p.id}` } : null }

describe("postsToRead", () => {
  test("the first run reads the 3 newest posts", () => {
    assert.deepEqual(postsToRead([post("5"), post("9"), post("7"), post("8")], null).map((p) => p.id), ["9", "8", "7"])
  })

  test("later runs read only posts newer than the last one seen, by X id order", () => {
    assert.deepEqual(postsToRead([post("100"), post("99"), post("1000")], "99").map((p) => p.id), ["1000", "100"], "1000 is newer than 99 though it sorts first as text")
    assert.deepEqual(postsToRead([post("5")], "5"), [])
  })

  test("a burst of new posts is capped at 5 a day", () => {
    assert.equal(postsToRead(Array.from({ length: 9 }, (_, i) => post(String(10 + i))), "1").length, 5)
  })
})

describe("goodTime", () => {
  test("during the day and away from the last message, now", () => {
    assert.equal(goodTime(NOON_TORONTO, null).toISOString(), NOON_TORONTO.toISOString())
  })

  test("not within 30 minutes of the user's last message", () => {
    const last = new Date(NOON_TORONTO.getTime() - 10 * 60_000)
    assert.equal(goodTime(NOON_TORONTO, last).toISOString(), new Date(last.getTime() + 30 * 60_000).toISOString())
  })

  test("overnight waits until 10:00 Toronto time", () => {
    assert.equal(goodTime(new Date("2026-12-07T02:00:00Z"), null).toISOString(), "2026-12-07T15:00:00.000Z")
  })
})

describe("runPostWatch", () => {
  test("a post with a route is queued as a proposal for a good time; tomorrow's run starts after the newest post", async () => {
    const { store, user } = setup()
    const got = await runPostWatch(store, user, { xPosts: { handle: "me", after: null } }, NOON_TORONTO, {
      read: async () => ({ posts: [post("3"), post("2"), post("1")] }), suggest: suggestOn(["2"]),
    })
    assert.deepEqual(got, { read: 3, suggested: true })
    const [tell, next] = [jobs(store).find((j) => j.kind === "slow_tool")!, jobs(store).find((j) => j.kind === "scrape")!]
    assert.deepEqual(tell.payload, { summary: "Saw your post about 2", intro_id: "intro-2" })
    assert.equal(tell.run_at, NOON_TORONTO.toISOString())
    assert.deepEqual(next.payload, { xPosts: { handle: "me", after: "3" } })
    assert.equal(next.run_at, new Date(NOON_TORONTO.getTime() + 86_400_000).toISOString())
  })

  test("at most one suggestion a run, from the oldest post that has one", async () => {
    const { store, user } = setup()
    asked.length = 0
    await runPostWatch(store, user, { xPosts: { handle: "me", after: null } }, NOON_TORONTO, {
      read: async () => ({ posts: [post("3"), post("2"), post("1")] }), suggest: suggestOn(["2", "3"]),
    })
    assert.deepEqual(asked, ["1", "2"], "post 3 isn't asked once 2 has a suggestion")
    assert.equal(jobs(store).filter((j) => j.kind === "slow_tool").length, 1)
  })

  test("posts that ask for nobody send nothing, and the watch carries on", async () => {
    const { store, user } = setup()
    const got = await runPostWatch(store, user, { xPosts: { handle: "me", after: "1" } }, NOON_TORONTO, { read: async () => ({ posts: [post("2")] }), suggest: suggestOn([]) })
    assert.deepEqual(got, { read: 1, suggested: false })
    assert.deepEqual(jobs(store).map((j) => j.kind), ["scrape"])
  })

  test("a failed read is logged and retried tomorrow from the same post, so nothing is skipped", async () => {
    const { store, user } = setup()
    const logs: string[] = []
    const got = await runPostWatch(store, user, { xPosts: { handle: "me", after: "7" } }, NOON_TORONTO, {
      read: async () => { throw new Error("SocialCrawl 402: INSUFFICIENT_CREDITS") }, suggest: suggestOn([]), log: (l) => logs.push(l),
    })
    assert.deepEqual(got, { read: 0, suggested: false })
    assert.deepEqual(jobs(store)[0].payload, { xPosts: { handle: "me", after: "7" } })
    assert.match(logs[0], /INSUFFICIENT_CREDITS/)
  })

  test("an agent error on one post skips that post, not the others", async () => {
    const { store, user } = setup()
    const suggest: PostSuggester = async (_u, p) => { if (p.id === "1") throw new Error("model timeout"); return { text: "Saw your post", introId: "i2" } }
    const got = await runPostWatch(store, user, { xPosts: { handle: "me", after: null } }, NOON_TORONTO, { read: async () => ({ posts: [post("2"), post("1")] }), suggest, log: () => undefined })
    assert.equal(got.suggested, true)
  })

  test("no posts at all keeps the marker where it was", async () => {
    const { store, user } = setup()
    await runPostWatch(store, user, { xPosts: { handle: "me", after: "4" } }, NOON_TORONTO, { read: async () => ({ posts: [] }), suggest: suggestOn([]) })
    assert.deepEqual(jobs(store)[0].payload, { xPosts: { handle: "me", after: "4" } })
  })
})

describe("queuePostWatch and the prompt", () => {
  test("without a SocialCrawl key nothing is watched", async () => {
    const { store, user } = setup()
    const saved = process.env.SOCIALCRAWL_API_KEY
    delete process.env.SOCIALCRAWL_API_KEY
    await queuePostWatch(store, user.id, "davies_x", NOON_TORONTO)
    if (saved !== undefined) process.env.SOCIALCRAWL_API_KEY = saved
    assert.equal(jobs(store).length, 0)
  })

  test("queues a first run now for a valid handle, and nothing for a bad one", async () => {
    const { store, user } = setup()
    process.env.SOCIALCRAWL_API_KEY ??= "test-key"
    await queuePostWatch(store, user.id, "@Davies_X", NOON_TORONTO)
    await queuePostWatch(store, user.id, "not a handle", NOON_TORONTO)
    const queued = jobs(store)
    assert.equal(queued.length, 1)
    assert.deepEqual(queued[0].payload, { xPosts: { handle: "davies_x", after: null } })
    assert.ok(isPostWatchJob(queued[0].payload))
    assert.equal(isPostWatchJob({ research: {} }), false)
  })

  test("the post goes to the agent marked as the user's own post, with the way to say there's no ask", () => {
    const p = postPrompt(post("1", "who here works at linq? need that internship"))
    assert.match(p, /<post>\nwho here works at linq\? need that internship\n<\/post>/)
    assert.match(p, new RegExp(NO_ASK))
    assert.match(p, /Saw your post about/)
  })
})

describe("agentSuggester", () => {
  test("a post that asks for nobody closes its request and sends nothing; the agent sees only the post", async () => {
    const { store, user } = setup()
    const seen: string[] = []
    const model: AgentModel = async ({ messages }) => { seen.push(...messages.map((m) => m.content)); return NO_ASK }
    assert.equal(await agentSuggester(store, model)(user, post("1", "great day at the park")), null)
    assert.deepEqual(store.snapshot().requests.map((r) => r.status), ["done"])
    assert.equal(seen.length, 1)
    assert.match(seen[0], /great day at the park/)
  })

  test("a reply without a saved path sends nothing, even if it reads like a proposal", async () => {
    const { store, user } = setup()
    const model: AgentModel = async () => "Saw your post about Linq. Ask Sam? YES or NO."
    assert.equal(await agentSuggester(store, model)(user, post("1", "who works at linq")), null)
  })
})
