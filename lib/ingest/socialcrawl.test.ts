import assert from "node:assert/strict"
import { test } from "node:test"
import { SocialCrawlError, followingOf } from "./socialcrawl.ts"

// Response envelopes in SocialCrawl's documented shape (AuthorList), with made-up accounts.
const page = (rows: unknown[], more: boolean, stopped = more ? "max_items" : "end") => ({
  success: true, platform: "twitter", credits_used: 2, cached: false,
  data: { items: rows, total: 3, walk: { stopped } },
  pagination: { next_cursor: more ? "sc.next" : null, has_more: more },
})
const author = (username: unknown, extra: Record<string, unknown> = {}) => ({ author: { id: "7", username, display_name: "Name", ...extra } })
const failure = (type: string, status: number) => ({ success: false, error: { type, message: `${type} happened` }, status })

type Reply = { status: number; body: unknown; headers?: Record<string, string> }
function fakeFetch(...replies: Reply[]) {
  const calls: { url: string; headers?: Record<string, string> }[] = []
  const f = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers })
    const r = replies[Math.min(calls.length - 1, replies.length - 1)]
    return { ok: r.status < 300, status: r.status, json: async () => r.body, headers: { get: (k: string) => r.headers?.[k.toLowerCase()] ?? null } }
  }
  return { f, calls }
}
const noSleep = async () => {}

test("X following: one call walks pages up to the limit, with the key in a header and a credit cap", async () => {
  const { f, calls } = fakeFetch({ status: 200, body: page([author("Vercel"), author("rauchg")], false) })
  const list = await followingOf("x", "@Dev_Name", 500, { apiKey: "k", fetch: f, maxCredits: 12 })
  const url = new URL(calls[0].url)
  assert.equal(url.origin + url.pathname, "https://www.socialcrawl.dev/v1/twitter/user/following")
  assert.equal(url.searchParams.get("handle"), "dev_name")
  assert.equal(url.searchParams.get("max_items"), "500")
  assert.equal(url.searchParams.get("max_credits"), "12")
  assert.doesNotMatch(calls[0].url, /k(ey)?=k\b|api_key/) // never in the URL, where logs keep it
  assert.equal(calls[0].headers?.["x-api-key"], "k")
  assert.equal(list.platform, "x")
  assert.equal(list.follower, "dev_name")
  assert.deepEqual(list.following.map((a) => a.handle), ["vercel", "rauchg"])
  assert.equal(list.complete, true)
})

test("Instagram following uses its own path and default cap", async () => {
  const { f, calls } = fakeFetch({ status: 200, body: page([author("priya.glow")], false) })
  await followingOf("instagram", "jess", 1000, { apiKey: "k", fetch: f })
  const url = new URL(calls[0].url)
  assert.equal(url.pathname, "/v1/instagram/following")
  assert.equal(url.searchParams.get("max_credits"), "100") // 5 a page: about 20 pages
})

test("rows are deduped, handles normalised, blank names become null, rows without a username skipped", async () => {
  const { f } = fakeFetch({ status: 200, body: page([
    author("Priya.Glow", { id: 11, display_name: "Priya Shah" }),
    author("priya.glow", { id: 11, display_name: "Priya Shah" }),
    author("bigbrand", { id: "12", display_name: "  " }),
    author(""),
    author(42),
    { nothing: true },
  ], false) })
  const list = await followingOf("instagram", "jess", 100, { apiKey: "k", fetch: f })
  assert.deepEqual(list.following, [
    { handle: "priya.glow", platform_user_id: "11", name: "Priya Shah" },
    { handle: "bigbrand", platform_user_id: "12", name: null },
  ])
})

test("a walk that stopped before the end is incomplete, so a missing follow proves nothing", async () => {
  for (const stopped of ["max_items", "max_credits", "time_budget", "page_error"]) {
    const { f } = fakeFetch({ status: 200, body: page([author("a")], true, stopped) })
    const list = await followingOf("x", "dev", 1, { apiKey: "k", fetch: f })
    assert.equal(list.complete, false, stopped)
  }
  const { f } = fakeFetch({ status: 200, body: { success: true, data: { items: [author("a")] } } })
  assert.equal((await followingOf("x", "dev", 1, { apiKey: "k", fetch: f })).complete, false, "no pagination says nothing about the end")
})

test("an empty complete list means the account follows no one", async () => {
  const { f } = fakeFetch({ status: 200, body: page([], false) })
  const list = await followingOf("x", "quiet", 100, { apiKey: "k", fetch: f })
  assert.deepEqual(list, { platform: "x", follower: "quiet", following: [], complete: true })
})

test("rate limits and upstream errors are retried with backoff, honouring Retry-After", async () => {
  const waits: number[] = []
  const { f, calls } = fakeFetch(
    { status: 429, body: failure("RATE_LIMITED", 429), headers: { "retry-after": "2" } },
    { status: 502, body: failure("UPSTREAM_ERROR", 502) },
    { status: 200, body: page([author("a")], false) },
  )
  const list = await followingOf("x", "dev", 10, { apiKey: "k", fetch: f, sleep: async (ms) => { waits.push(ms) } })
  assert.equal(calls.length, 3)
  assert.equal(list.following.length, 1)
  assert.equal(waits[0], 2000)
  assert.ok(waits[1] >= 1000 && waits[1] < 2000, `second wait ${waits[1]} is backoff with jitter`)
})

test("gives up after three attempts and names the error type", async () => {
  const { f, calls } = fakeFetch({ status: 503, body: failure("SERVICE_UNAVAILABLE", 503) })
  await assert.rejects(followingOf("x", "dev", 10, { apiKey: "k", fetch: f, sleep: noSleep }),
    (e: SocialCrawlError) => e.type === "SERVICE_UNAVAILABLE" && e.status === 503)
  assert.equal(calls.length, 3)
})

test("errors that a retry can't fix fail at once", async () => {
  for (const [type, status] of [["INSUFFICIENT_CREDITS", 402], ["NOT_FOUND", 404], ["INVALID_PARAMS", 400], ["UNAUTHORIZED", 401]] as const) {
    const { f, calls } = fakeFetch({ status, body: failure(type, status) })
    await assert.rejects(followingOf("x", "dev", 10, { apiKey: "k", fetch: f, sleep: noSleep }), (e: SocialCrawlError) => e.type === type)
    assert.equal(calls.length, 1, type)
  }
})

test("a response without the expected shape is an error, not an empty list", async () => {
  for (const body of [null, "<html>", { success: true }, { success: true, data: { items: "x" } }]) {
    const { f } = fakeFetch({ status: 200, body })
    await assert.rejects(followingOf("x", "dev", 10, { apiKey: "k", fetch: f, sleep: noSleep }), /unexpected response/)
  }
})

test("a call that hangs is cut off at the timeout", async () => {
  const hang = (_url: string, init?: { signal?: AbortSignal }) => new Promise<never>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))
  })
  await assert.rejects(followingOf("x", "dev", 10, { apiKey: "k", fetch: hang, timeoutMs: 20, sleep: noSleep }), /timed out/)
})

test("a missing key or a blank handle fails before any call", async () => {
  const saved = process.env.SOCIALCRAWL_API_KEY
  delete process.env.SOCIALCRAWL_API_KEY
  const { f, calls } = fakeFetch({ status: 200, body: page([], false) })
  await assert.rejects(followingOf("x", "dev", 10, { fetch: f }), /SOCIALCRAWL_API_KEY is not set/)
  if (saved) process.env.SOCIALCRAWL_API_KEY = saved
  await assert.rejects(followingOf("x", " @ ", 10, { apiKey: "k", fetch: f }), /handle/)
  assert.equal(calls.length, 0)
})
