import assert from "node:assert/strict"
import { test } from "node:test"
import { SocialCrawlError, followersOf, followingOf } from "./socialcrawl.ts"

// Response envelopes in SocialCrawl's documented shape (AuthorList), with made-up accounts.
const page = (rows: unknown[], more: boolean, opts: { cursor?: string; credits?: number } = {}) => ({
  success: true, platform: "twitter", credits_used: opts.credits ?? 1, cached: false,
  data: { items: rows, walk: { stopped: more ? "max_items" : "end" } },
  pagination: { next_cursor: more ? (opts.cursor ?? "sc.next") : null, has_more: more },
})
const author = (username: unknown, extra: Record<string, unknown> = {}) => ({ author: { id: "7", username, display_name: "Name", ...extra } })
const accounts = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => author(`${prefix}${i}`))
const failure = (type: string) => ({ success: false, error: { type, message: `${type} happened` } })

type Reply = { status: number; body: unknown; headers?: Record<string, string> }
function fakeFetch(...replies: Reply[]) {
  const calls: { url: URL; headers?: Record<string, string> }[] = []
  const f = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url: new URL(url), headers: init?.headers })
    const r = replies[Math.min(calls.length - 1, replies.length - 1)]
    return { ok: r.status < 300, status: r.status, json: async () => r.body, headers: { get: (k: string) => r.headers?.[k.toLowerCase()] ?? null } }
  }
  return { f, calls }
}
const ok = (body: unknown): Reply => ({ status: 200, body })
const noSleep = async () => {}

test("a list that fits one call: the key goes in a header, never the URL, and nothing caps it", async () => {
  const { f, calls } = fakeFetch(ok(page([author("Vercel"), author("rauchg")], false)))
  const list = await followingOf("x", "@Dev_Name", { apiKey: "k", fetch: f })
  const url = calls[0].url
  assert.equal(url.origin + url.pathname, "https://www.socialcrawl.dev/v1/twitter/user/following")
  assert.equal(url.searchParams.get("handle"), "dev_name")
  assert.equal(url.searchParams.get("max_items"), "5000", "the most one call may walk")
  assert.equal(url.searchParams.get("max_credits"), null, "no credit cap unless one is asked for")
  assert.ok(![...url.searchParams.values()].includes("k"))
  assert.equal(calls[0].headers?.["x-api-key"], "k")
  assert.deepEqual(list, {
    platform: "x", follower: "dev_name", complete: true,
    following: [{ handle: "vercel", platform_user_id: "7", name: "Name" }, { handle: "rauchg", platform_user_id: "7", name: "Name" }],
  })
})

test("each list type has its own path on each platform", async () => {
  const paths: string[] = []
  for (const [fn, platform] of [[followingOf, "instagram"], [followersOf, "instagram"], [followersOf, "x"]] as const) {
    const { f, calls } = fakeFetch(ok(page([], false)))
    await fn(platform, "jess", { apiKey: "k", fetch: f })
    paths.push(calls[0].url.pathname)
  }
  assert.deepEqual(paths, ["/v1/instagram/following", "/v1/instagram/followers", "/v1/twitter/user/followers"])
})

test("a list longer than one call continues from the cursor until the end", async () => {
  const { f, calls } = fakeFetch(
    ok(page(accounts("a", 3), true, { cursor: "sc.1" })),
    ok(page(accounts("b", 2), true, { cursor: "sc.2" })),
    ok(page(accounts("c", 1), false)),
  )
  const list = await followersOf("instagram", "bigcreator", { apiKey: "k", fetch: f })
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url.searchParams.get("cursor"), null)
  assert.equal(calls[1].url.searchParams.get("cursor"), "sc.1")
  assert.equal(calls[2].url.searchParams.get("cursor"), "sc.2")
  assert.equal(list.followed, "bigcreator")
  assert.equal(list.followers.length, 6)
  assert.equal(list.complete, true)
})

test("a call that adds no new account stops the walk, leaving the list incomplete", async () => {
  const { f, calls } = fakeFetch(
    ok(page(accounts("a", 2), true, { cursor: "sc.1" })),
    ok(page(accounts("a", 2), true, { cursor: "sc.2" })),
    ok(page([author("z")], false)), // never reached: the repeated page already stopped the walk
  )
  const list = await followingOf("x", "loop", { apiKey: "k", fetch: f })
  assert.equal(calls.length, 2)
  assert.equal(list.following.length, 2)
  assert.equal(list.complete, false)
})

test("a credit budget, when given, is spent across calls and never passed", async () => {
  const { f, calls } = fakeFetch(
    ok(page(accounts("a", 3), true, { cursor: "sc.1", credits: 6 })),
    ok(page(accounts("b", 3), true, { cursor: "sc.2", credits: 4 })),
    ok(page(accounts("c", 3), false)),
  )
  const list = await followingOf("instagram", "jess", { apiKey: "k", fetch: f, maxCredits: 10 })
  assert.equal(calls[0].url.searchParams.get("max_credits"), "10")
  assert.equal(calls[1].url.searchParams.get("max_credits"), "4")
  assert.equal(calls.length, 2, "the budget is spent after two calls")
  assert.equal(list.complete, false)
})

test("a list shorter than the profile's count is incomplete, even when SocialCrawl says it ended", async () => {
  const run = async (n: number, expected: number) => {
    const { f } = fakeFetch(ok(page(accounts("f", n), false)))
    return (await followersOf("x", "me", { apiKey: "k", fetch: f, expected })).complete
  }
  assert.equal(await run(70, 73), false, "70 of 73: three were dropped")
  assert.equal(await run(73, 73), true)
  assert.equal(await run(74, 73), true, "someone followed since the count was read")
  assert.equal(await run(0, 538), false, "an empty list for a profile that follows 538 is a failure, not 'follows no one'")
  assert.equal(await run(0, 0), true, "an account that really follows no one")
})

test("rows are deduped, handles normalised, blank names become null, rows without a username skipped", async () => {
  const { f } = fakeFetch(ok(page([
    author("Priya.Glow", { id: 11, display_name: "Priya Shah" }),
    author("priya.glow", { id: 11, display_name: "Priya Shah" }),
    author("bigbrand", { id: "12", display_name: "  " }),
    author(""),
    author(42),
    { nothing: true },
  ], false)))
  const list = await followingOf("instagram", "jess", { apiKey: "k", fetch: f })
  assert.deepEqual(list.following, [
    { handle: "priya.glow", platform_user_id: "11", name: "Priya Shah" },
    { handle: "bigbrand", platform_user_id: "12", name: null },
  ])
})

test("no pagination says nothing about the end", async () => {
  const { f } = fakeFetch(ok({ success: true, data: { items: [author("a")] } }))
  assert.equal((await followingOf("x", "dev", { apiKey: "k", fetch: f })).complete, false)
})

test("an empty list that SocialCrawl says is complete means the account follows no one", async () => {
  const { f } = fakeFetch(ok(page([], false)))
  assert.deepEqual(await followingOf("x", "quiet", { apiKey: "k", fetch: f }), { platform: "x", follower: "quiet", following: [], complete: true })
})

test("rate limits and upstream errors are retried with backoff, honouring Retry-After", async () => {
  const waits: number[] = []
  const { f, calls } = fakeFetch(
    { status: 429, body: failure("RATE_LIMITED"), headers: { "retry-after": "2" } },
    { status: 502, body: failure("UPSTREAM_ERROR") },
    ok(page([author("a")], false)),
  )
  const list = await followingOf("x", "dev", { apiKey: "k", fetch: f, sleep: async (ms) => { waits.push(ms) } })
  assert.equal(calls.length, 3)
  assert.equal(list.following.length, 1)
  assert.equal(waits[0], 2000)
  assert.ok(waits[1] >= 1000 && waits[1] < 2000, `second wait ${waits[1]} is backoff with jitter`)
})

test("gives up after three attempts and names the error type", async () => {
  const { f, calls } = fakeFetch({ status: 503, body: failure("SERVICE_UNAVAILABLE") })
  await assert.rejects(followingOf("x", "dev", { apiKey: "k", fetch: f, sleep: noSleep }),
    (e: SocialCrawlError) => e.type === "SERVICE_UNAVAILABLE" && e.status === 503)
  assert.equal(calls.length, 3)
})

test("errors that a retry can't fix fail at once", async () => {
  for (const [type, status] of [["INSUFFICIENT_CREDITS", 402], ["NOT_FOUND", 404], ["INVALID_PARAMS", 400], ["UNAUTHORIZED", 401]] as const) {
    const { f, calls } = fakeFetch({ status, body: failure(type) })
    await assert.rejects(followingOf("x", "dev", { apiKey: "k", fetch: f, sleep: noSleep }), (e: SocialCrawlError) => e.type === type)
    assert.equal(calls.length, 1, type)
  }
})

test("a failure partway through a long list fails the whole list, so nothing half-read is saved as complete", async () => {
  const { f } = fakeFetch(ok(page(accounts("a", 3), true, { cursor: "sc.1" })), { status: 402, body: failure("INSUFFICIENT_CREDITS") })
  await assert.rejects(followersOf("instagram", "jess", { apiKey: "k", fetch: f, sleep: noSleep }), (e: SocialCrawlError) => e.type === "INSUFFICIENT_CREDITS")
})

test("a response without the expected shape is an error, not an empty list", async () => {
  for (const body of [null, "<html>", { success: true }, { success: true, data: { items: "x" } }]) {
    const { f } = fakeFetch(ok(body))
    await assert.rejects(followingOf("x", "dev", { apiKey: "k", fetch: f, sleep: noSleep }), /unexpected response/)
  }
})

test("a call that hangs is cut off at the timeout", async () => {
  const hang = (_url: string, init?: { signal?: AbortSignal }) => new Promise<never>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))
  })
  await assert.rejects(followingOf("x", "dev", { apiKey: "k", fetch: hang, timeoutMs: 20, sleep: noSleep }), /timed out/)
})

test("a missing key or a blank handle fails before any call", async () => {
  const saved = process.env.SOCIALCRAWL_API_KEY
  delete process.env.SOCIALCRAWL_API_KEY
  const { f, calls } = fakeFetch(ok(page([], false)))
  await assert.rejects(followingOf("x", "dev", { fetch: f }), /SOCIALCRAWL_API_KEY is not set/)
  if (saved) process.env.SOCIALCRAWL_API_KEY = saved
  await assert.rejects(followingOf("x", " @ ", { apiKey: "k", fetch: f }), /handle/)
  assert.equal(calls.length, 0)
})
