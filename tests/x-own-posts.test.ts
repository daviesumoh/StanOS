// Reading a StanOS user's own last X posts as them, through their Composio X connection
// (lib/x/own-posts.ts): who liked, reposted, quoted and replied to each.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { createMemoryStore } from "@/lib/db/memory"
import { readOwnPosts } from "@/lib/x/own-posts"

type Call = { endpoint: string; query: Record<string, string>; user: string; account: string }

/** A Composio proxy that answers by X endpoint; `fail` endpoints get the given provider status. */
function fakeComposio(fail: Record<string, number> = {}) {
  const calls: Call[] = []
  const fetch = async (_url: string, init?: { body?: string }) => {
    const b = JSON.parse(init!.body!) as { endpoint: string; user_id: string; connected_account_id: string; parameters: Array<{ name: string; value: string }> }
    const endpoint = b.endpoint.replace("https://api.x.com/2", "")
    calls.push({ endpoint, user: b.user_id, account: b.connected_account_id, query: Object.fromEntries(b.parameters.map((p) => [p.name, p.value])) })
    const bad = Object.entries(fail).find(([k]) => endpoint.startsWith(k))
    const data =
      endpoint === "/users/me" ? { data: { id: "100", username: "luke" } }
      : endpoint === "/users/100/tweets" ? { data: [{ id: "1001", created_at: "2026-12-01T00:00:00.000Z" }, { id: "1002", created_at: "2026-12-02T00:00:00.000Z" }] }
      : endpoint.endsWith("/liking_users") ? { data: [{ id: "7", username: "sam" }] }
      : endpoint.endsWith("/retweeted_by") ? { meta: { result_count: 0 } }
      : endpoint.endsWith("/quote_tweets") ? { meta: { result_count: 0 } }
      : endpoint === "/tweets/search/recent" ? { data: [{ id: "r1", author_id: "7", created_at: "2026-12-03T00:00:00.000Z" }], includes: { users: [{ id: "7", username: "sam" }] } }
      : null
    const body = bad ? { status: bad[1], data: { title: "Forbidden" } } : { status: 200, data }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
  }
  return { calls, options: { apiKey: "test-key", fetch } }
}

function setup(connected = true) {
  const store = createMemoryStore()
  const { user } = store.createUser({ phone: "+15550002222" })
  if (connected) store.upsertAccount({ userId: user.id, provider: "x", externalId: "ca_luke" })
  return { store, user }
}

describe("readOwnPosts", () => {
  test("reads the friend's last 5 posts and, for each, likers, reposters, quotes and replies, as the friend", async () => {
    const { store, user } = setup()
    const { calls, options } = fakeComposio()
    const read = await readOwnPosts(store, user.person_id, options)
    assert.ok(read)
    assert.equal(read.ownerId, "100")
    assert.deepEqual(read.posts.map((p) => p.id), ["1001", "1002"])
    assert.deepEqual(read.likers["1001"], { data: [{ id: "7", username: "sam" }] })
    assert.equal(read.replies["1002"]?.data && (read.replies["1002"].data as unknown[]).length, 1)
    assert.ok(calls.every((c) => c.user === user.id && c.account === "ca_luke"), "every call is made as the friend")
    const timeline = calls.find((c) => c.endpoint === "/users/100/tweets")!
    assert.equal(timeline.query.max_results, "5")
    assert.equal(timeline.query.exclude, "retweets,replies")
    assert.equal(calls.find((c) => c.endpoint === "/tweets/search/recent")!.query.query, "conversation_id:1001 is:reply")
    assert.equal(calls.length, 2 + 2 * 4, "me, timeline, then 4 reads per post")
  })

  test("a friend without an active X connection isn't read", async () => {
    const { store, user } = setup(false)
    const { calls, options } = fakeComposio()
    assert.equal(await readOwnPosts(store, user.person_id, options), null)
    assert.equal(calls.length, 0)
    const revoked = setup()
    revoked.store.revokeAccount(revoked.user.id, "x")
    assert.equal(await readOwnPosts(revoked.store, revoked.user.person_id, options), null)
  })

  test("someone who isn't a StanOS user isn't read", async () => {
    const { store } = setup()
    const { calls, options } = fakeComposio()
    assert.equal(await readOwnPosts(store, "00000000-0000-4000-8000-00000000dead", options), null)
    assert.equal(calls.length, 0)
  })

  test("one refused list leaves that list empty; the rest are still used", async () => {
    const { store, user } = setup()
    const { options } = fakeComposio({ "/tweets/search/recent": 403 })
    const logs: string[] = []
    const read = await readOwnPosts(store, user.person_id, { ...options, log: (l) => logs.push(l) })
    assert.ok(read)
    assert.deepEqual(read.replies, {})
    assert.deepEqual(read.likers["1001"], { data: [{ id: "7", username: "sam" }] })
    assert.match(logs[0], /403/)
  })

  test("a refused timeline is an error: there is nothing to read", async () => {
    const { store, user } = setup()
    const { options } = fakeComposio({ "/users/100/tweets": 429 })
    await assert.rejects(() => readOwnPosts(store, user.person_id, options), /429/)
  })
})
