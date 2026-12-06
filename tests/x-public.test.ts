// The X API v2 client for public data (app bearer token): retries, rate limits and response checks.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { XApiError, xPublic } from "@/lib/x/public"

type Reply = { status: number; body?: unknown; headers?: Record<string, string>; throws?: Error }

function fakeX(replies: Reply[]) {
  const urls: string[] = []
  const auth: (string | undefined)[] = []
  const waits: number[] = []
  const f = (async (url: string, init?: { headers?: Record<string, string> }) => {
    urls.push(url)
    auth.push(init?.headers?.Authorization)
    const r = replies.shift()
    if (!r) throw new Error("no more replies")
    if (r.throws) throw r.throws
    const headers = new Headers({ "content-type": "application/json", ...r.headers })
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}), { status: r.status, headers })
  }) as typeof fetch
  const x = xPublic({ token: "tok", fetch: f, sleep: async (ms) => void waits.push(ms), now: () => 1_000_000, random: () => 0 })
  return { x, urls, auth, waits }
}

const user = (id: string, username: string) => ({ id, username, name: username })

describe("xPublic", () => {
  test("looks up usernames 100 at a time with the profile fields, sending the token only in a header", async () => {
    const names = Array.from({ length: 150 }, (_, i) => `u${i}`)
    const { x, urls, auth } = fakeX([
      { status: 200, body: { data: names.slice(0, 100).map((n, i) => user(String(i), n)) } },
      { status: 200, body: { data: names.slice(100).map((n, i) => user(String(100 + i), n)), errors: [{ value: "u149" }] } },
    ])
    const { profiles, missing } = await x.lookup(names)
    assert.equal(profiles.length, 150)
    assert.deepEqual(missing, ["u149"])
    assert.equal(urls.length, 2)
    const first = new URL(urls[0])
    assert.equal(first.pathname, "/2/users/by")
    assert.equal(first.searchParams.get("usernames")?.split(",").length, 100)
    assert.match(first.searchParams.get("user.fields") ?? "", /affiliation/)
    assert.doesNotMatch(urls[0], /tok/)
    assert.deepEqual(auth, ["Bearer tok", "Bearer tok"])
  })

  test("looks up known X ids 100 at a time, so a renamed account is still found", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => String(1000 + i))
    const { x, urls } = fakeX([
      { status: 200, body: { data: ids.slice(0, 100).map((id) => user(id, `n${id}`)) } },
      { status: 200, body: { errors: [{ value: "1100" }] } },
    ])
    const { profiles, missing } = await x.lookupIds(ids)
    assert.deepEqual([profiles.length, missing], [100, ["1100"]])
    const first = new URL(urls[0])
    assert.equal(first.pathname, "/2/users")
    assert.equal(first.searchParams.get("ids")?.split(",").length, 100)
    assert.match(first.searchParams.get("user.fields") ?? "", /affiliation/)
    await assert.rejects(() => x.lookupIds(["12a"]), /invalid X user id: "12a"/)
  })

  test("asks X for only as many posts as wanted: 20 is one call of 20", async () => {
    const { x, urls } = fakeX([{ status: 200, body: { data: [], meta: { next_token: "p2" } } }])
    assert.equal((await x.posts("42", 20)).length, 1)
    assert.equal(urls.length, 1)
    const url = new URL(urls[0])
    assert.equal(url.pathname, "/2/users/42/tweets")
    assert.equal(url.searchParams.get("max_results"), "20")
    assert.match(url.searchParams.get("expansions") ?? "", /referenced_tweets\.id\.author_id/)
  })

  test("more than 100 posts follows the pagination token, asking for only what is left", async () => {
    const { x, urls } = fakeX([
      { status: 200, body: { data: [], meta: { next_token: "p2" } } },
      { status: 200, body: { data: [], meta: { next_token: "p3" } } },
    ])
    assert.equal((await x.posts("42", 150)).length, 2)
    assert.deepEqual(urls.map((u) => new URL(u).searchParams.get("max_results")), ["100", "50"])
    assert.equal(new URL(urls[1]).searchParams.get("pagination_token"), "p2")
  })

  test("stops at the last page even when more posts were wanted", async () => {
    const { x, urls } = fakeX([{ status: 200, body: { meta: { result_count: 0 } } }])
    assert.equal((await x.posts("42", 300)).length, 1)
    assert.equal(urls.length, 1)
  })

  test("X's minimum page is 5 posts, so fewer is refused before any call", async () => {
    const { x, urls } = fakeX([])
    await assert.rejects(() => x.posts("42", 3), /posts must be a whole number from 5/)
    assert.equal(urls.length, 0)
  })

  test("on 429 waits until the window resets, then retries", async () => {
    const { x, waits } = fakeX([
      { status: 429, headers: { "x-rate-limit-reset": String(1_000 + 60) } },
      { status: 200, body: { data: [user("1", "a")] } },
    ])
    assert.equal((await x.lookup(["a"])).profiles.length, 1)
    assert.deepEqual(waits, [61_000]) // reset is in seconds; one more second for clock skew
  })

  test("a server error is retried with growing waits, and gives up after the cap", async () => {
    const { x, waits } = fakeX([{ status: 503 }, { status: 502 }, { status: 500 }, { status: 500 }])
    await assert.rejects(() => x.lookup(["a"]), (e) => e instanceof XApiError && e.status === 500)
    assert.deepEqual(waits, [1_000, 2_000, 4_000])
  })

  test("a timeout or dropped connection is retried", async () => {
    const { x } = fakeX([{ status: 0, throws: Object.assign(new Error("timed out"), { name: "TimeoutError" }) }, { status: 200, body: { data: [] } }])
    assert.deepEqual((await x.lookup(["a"])).profiles, [])
  })

  test("a refused request is not retried and says what X said", async () => {
    const { x, urls } = fakeX([{ status: 401, body: { title: "Unauthorized" } }])
    await assert.rejects(() => x.posts("42"), /X 401: Unauthorized/)
    assert.equal(urls.length, 1)
  })

  test("running out of credits says so, and is not retried", async () => {
    const { x, urls } = fakeX([{ status: 402, body: { title: "Payment Required", detail: "credits depleted", type: "https://api.x.com/2/problems/credits-depleted" } }])
    await assert.rejects(() => x.posts("42"), (e) => e instanceof XApiError && e.status === 402 && /credits depleted/.test(e.message))
    assert.equal(urls.length, 1)
  })

  test("a reply that isn't JSON is an error", async () => {
    const { x } = fakeX([{ status: 200, body: "<html>", headers: { "content-type": "text/html" } }])
    await assert.rejects(() => x.lookup(["a"]), /not JSON/)
  })

  test("a username X can't take is refused before any call", async () => {
    const { x, urls } = fakeX([])
    await assert.rejects(() => x.lookup(["ok", "bad name"]), /invalid X username: "bad name"/)
    assert.equal(urls.length, 0)
  })
})
