import assert from "node:assert/strict"
import { test } from "node:test"
import { bluesky } from "./bluesky.ts"
import { github } from "./github.ts"
import { mastodon, splitAcct } from "./mastodon.ts"
import { mergeContacts } from "./merge.ts"
import { GraphError, type Fetch } from "./public-graph.ts"

/** Fake fetch from a URL → body table; records the calls. Unknown URLs are 404s. */
function fake(routes: Record<string, unknown>, headers: Record<string, Record<string, string>> = {}) {
  const calls: Array<{ url: string; headers?: Record<string, string> }> = []
  const f: Fetch = async (url, init) => {
    calls.push({ url, headers: init?.headers })
    const body = routes[url]
    return {
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      json: async () => body,
      headers: { get: (k: string) => headers[url]?.[k.toLowerCase()] ?? null },
    }
  }
  return { f, calls }
}

const B = "https://public.api.bsky.app/xrpc"

test("bluesky: follows paginate by cursor and mark the list complete", async () => {
  const { f, calls } = fake({
    [`${B}/app.bsky.graph.getFollows?actor=noor.bsky.social&limit=100`]: { follows: [{ did: "did:plc:1", handle: "Priya.bsky.social", displayName: "Priya" }], cursor: "c1" },
    [`${B}/app.bsky.graph.getFollows?actor=noor.bsky.social&limit=100&cursor=c1`]: { follows: [{ did: "did:plc:2", handle: "sam.bsky.social" }] },
  })
  const list = await bluesky({ fetch: f, gapMs: 0 }).following("@Noor.bsky.social")
  assert.equal(calls.length, 2)
  assert.deepEqual(list, {
    platform: "bluesky",
    follower: "noor.bsky.social",
    following: [
      { handle: "priya.bsky.social", platform_user_id: "did:plc:1", name: "Priya" },
      { handle: "sam.bsky.social", platform_user_id: "did:plc:2", name: null },
    ],
    complete: true,
  })
})

test("bluesky: stopping at the limit leaves the list incomplete", async () => {
  const { f } = fake({
    [`${B}/app.bsky.graph.getFollows?actor=noor.bsky.social&limit=100`]: { follows: [{ did: "d1", handle: "a.bsky.social" }, { did: "d2", handle: "b.bsky.social" }], cursor: "more" },
  })
  const list = await bluesky({ fetch: f, gapMs: 0, limit: 1 }).following("noor.bsky.social")
  assert.equal(list.following.length, 1)
  assert.equal(list.complete, false)
})

test("bluesky: user contacts set i_follow and follows_me, and merge with other sources", async () => {
  const { f } = fake({
    [`${B}/app.bsky.graph.getFollows?actor=me.bsky.social&limit=100`]: { follows: [{ did: "d1", handle: "priya.bsky.social", displayName: "Priya Shah" }, { did: "d2", handle: "sam.bsky.social" }] },
    [`${B}/app.bsky.graph.getFollowers?actor=me.bsky.social&limit=100`]: { followers: [{ did: "d1", handle: "priya.bsky.social", displayName: "Priya Shah" }, { did: "d3", handle: "lena.bsky.social" }] },
  })
  const rows = await bluesky({ fetch: f, gapMs: 0 }).userContacts("me.bsky.social")
  const by = Object.fromEntries(rows.map((r) => [r.handles[0].handle, [r.i_follow ?? false, r.follows_me ?? false]]))
  assert.deepEqual(by, { "priya.bsky.social": [true, true], "sam.bsky.social": [true, false], "lena.bsky.social": [false, true] })
  const merged = mergeContacts([...rows, { source: "contacts", name: "Priya Shah", handles: [], emails: [], phones: ["+14165550101"] }])
  const priya = merged.find((m) => m.name === "Priya Shah")!
  assert.deepEqual(priya.sources, ["bluesky", "contacts"])
  assert.equal(priya.phones[0], "+14165550101")
})

test("bluesky: profile and search", async () => {
  const { f } = fake({
    [`${B}/app.bsky.actor.getProfile?actor=jess.bsky.social`]: { did: "d9", handle: "jess.bsky.social", displayName: "Jess", description: "Makeup", followersCount: 12, followsCount: 3 },
    [`${B}/app.bsky.actor.searchActors?q=makeup+toronto&limit=25`]: { actors: [{ did: "d9", handle: "jess.bsky.social" }] },
  })
  const b = bluesky({ fetch: f, gapMs: 0 })
  assert.deepEqual(await b.getProfile("jess.bsky.social"), {
    platform: "bluesky", handle: "jess.bsky.social", platform_user_id: "d9", name: "Jess", bio: "Makeup",
    followers: 12, following: 3, url: "https://bsky.app/profile/jess.bsky.social",
  })
  assert.equal((await b.search("makeup toronto"))[0].handle, "jess.bsky.social")
})

test("errors carry the status", async () => {
  const { f } = fake({})
  await assert.rejects(bluesky({ fetch: f, gapMs: 0 }).getProfile("nobody"), (e: unknown) => e instanceof GraphError && e.status === 404)
})

const G = "https://api.github.com"
const users = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ login: `U${from + i}`, id: from + i }))

test("github: pages of 100 until a short page; token goes in the header", async () => {
  const { f, calls } = fake({
    [`${G}/users/octo/following?per_page=100&page=1`]: users(100),
    [`${G}/users/octo/following?per_page=100&page=2`]: users(3, 100),
  })
  const list = await github({ fetch: f, gapMs: 0, token: "t0k" }).following("Octo")
  assert.equal(list.following.length, 103)
  assert.equal(list.following[0].handle, "u0")
  assert.equal(list.complete, true)
  assert.equal(calls[0].headers?.authorization, "Bearer t0k")
})

test("github: a limit mid-list is incomplete", async () => {
  const { f } = fake({ [`${G}/users/octo/following?per_page=100&page=1`]: users(100) })
  const list = await github({ fetch: f, gapMs: 0, limit: 100, token: "" }).following("octo")
  assert.equal(list.complete, false)
})

test("github: profile keeps company, location and linked X handle", async () => {
  const { f } = fake({ [`${G}/users/octo`]: { login: "Octo", id: 7, name: "Octo Cat", bio: "hi", followers: 5, following: 2, company: "@github", location: "Toronto", twitter_username: "OctoCat", html_url: "https://github.com/Octo" } })
  const p = await github({ fetch: f, gapMs: 0, token: "" }).getProfile("octo")
  assert.equal(p.company, "github")
  assert.equal(p.x, "octocat")
  assert.equal(p.platform_user_id, "7")
})

test("mastodon: lookup, Link-header paging, user@instance handles", async () => {
  const H = "https://mastodon.social/api/v1"
  const { f } = fake(
    {
      [`${H}/accounts/lookup?acct=noor`]: { id: "42", acct: "noor", username: "noor", url: "https://mastodon.social/@noor", following_count: 2 },
      [`${H}/accounts/42/following?limit=80`]: [{ id: "1", acct: "priya@fosstodon.org", username: "priya", url: "https://fosstodon.org/@priya" }],
      [`${H}/accounts/42/following?limit=80&max_id=1`]: [{ id: "2", acct: "sam", username: "sam", url: "https://mastodon.social/@sam" }],
    },
    { [`${H}/accounts/42/following?limit=80`]: { link: `<${H}/accounts/42/following?limit=80&max_id=1>; rel="next"` } },
  )
  const list = await mastodon({ fetch: f, gapMs: 0 }).following("@noor@mastodon.social")
  assert.deepEqual(list.following.map((x) => x.handle), ["priya@fosstodon.org", "sam@mastodon.social"])
  assert.equal(list.complete, true)
  assert.throws(() => splitAcct("noor"))
})

test("mastodon: a hidden follow list is not proof of no follows", async () => {
  const H = "https://mastodon.social/api/v1"
  const { f } = fake({
    [`${H}/accounts/lookup?acct=quiet`]: { id: "9", acct: "quiet", username: "quiet", url: "u", following_count: 50 },
    [`${H}/accounts/9/following?limit=80`]: [],
  })
  assert.equal((await mastodon({ fetch: f, gapMs: 0 }).following("quiet@mastodon.social")).complete, false)
})
