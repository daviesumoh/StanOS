// SocialCrawl's X following list as profiles (bio, X id, followers, affiliate label), and the
// client's paging, credit cap and error handling. Shapes follow /v1/twitter/user/following.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { SocialCrawlError, profileFromSocialCrawl, socialcrawlXFollowing } from "@/lib/ingest/socialcrawl"

const author = (id: string, username: string, more: Record<string, unknown> = {}) => ({
  id, username, display_name: username.toUpperCase(), bio: `bio of ${username}`, followers: 10, private: false, ext: { affiliate_label: null }, ...more,
})
const page = (authors: unknown[], more: { has_more: boolean; next_cursor?: string | null }, credits = 1) =>
  ({ success: true, credits_used: credits, data: { items: authors.map((a) => ({ author: a })) }, pagination: more })

function fakeSC(replies: Array<{ status?: number; body: unknown }>) {
  const urls: string[] = []
  const keys: (string | undefined)[] = []
  const f = (async (url: string, init?: { headers?: Record<string, string> }) => {
    urls.push(url)
    keys.push(init?.headers?.["x-api-key"])
    const r = replies.shift()
    if (!r) throw new Error("no more replies")
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } })
  }) as typeof fetch
  return { f, urls, keys }
}

describe("profileFromSocialCrawl", () => {
  test("keeps the X id, lowercased username, bio, followers and the affiliate label as an organisation", () => {
    assert.deepEqual(profileFromSocialCrawl(author("14091091", "NASAHubble", { ext: { affiliate_label: " NASA " } })), {
      id: "14091091", username: "nasahubble", name: "NASAHUBBLE", bio: "bio of NASAHubble", followers: 10, protected: false,
      affiliation: { name: "NASA", key: "name:nasa" },
    })
  })

  test("an empty bio or label is none, and a private account is protected", () => {
    const p = profileFromSocialCrawl(author("1", "a", { bio: "  ", private: true, followers: null }))
    assert.deepEqual([p?.bio, p?.affiliation, p?.protected, p?.followers], [null, null, true, null])
  })

  test("a row without a numeric id or a valid username is skipped", () => {
    assert.equal(profileFromSocialCrawl(author("", "a")), null)
    assert.equal(profileFromSocialCrawl(author("1", "not a handle")), null)
    assert.equal(profileFromSocialCrawl(null), null)
  })
})

describe("socialcrawlXFollowing", () => {
  test("walks the pages with the cursor, sending the key only in a header", async () => {
    const { f, urls, keys } = fakeSC([
      { body: page([author("1", "a"), author("2", "b")], { has_more: true, next_cursor: "c2" }) },
      { body: page([author("3", "c")], { has_more: false, next_cursor: null }) },
    ])
    const got = await socialcrawlXFollowing("Owner_1", { apiKey: "k", maxCredits: 5, fetch: f })
    assert.deepEqual(got.profiles.map((p) => p.username), ["a", "b", "c"])
    assert.deepEqual([got.credits, got.complete], [2, true])
    const first = new URL(urls[0])
    assert.equal(first.pathname, "/v1/twitter/user/following")
    assert.equal(first.searchParams.get("handle"), "owner_1")
    assert.equal(first.searchParams.get("max_credits"), "5")
    assert.equal(new URL(urls[1]).searchParams.get("cursor"), "c2")
    assert.equal(new URL(urls[1]).searchParams.get("max_credits"), "4", "the cap is what is left")
    assert.doesNotMatch(urls.join(" "), /[?&]k(&|$)|api_key/)
    assert.deepEqual(keys, ["k", "k"])
  })

  test("stops at the credit cap and says the list is not complete", async () => {
    const { f, urls } = fakeSC([{ body: page([author("1", "a")], { has_more: true, next_cursor: "c2" }, 2) }])
    const got = await socialcrawlXFollowing("owner", { apiKey: "k", maxCredits: 2, fetch: f })
    assert.deepEqual([got.profiles.length, got.credits, got.complete, urls.length], [1, 2, false, 1])
  })

  test("a page that repeats only accounts already seen ends the walk instead of paying forever", async () => {
    const { f, urls } = fakeSC([
      { body: page([author("1", "a")], { has_more: true, next_cursor: "c2" }) },
      { body: page([author("1", "a")], { has_more: true, next_cursor: "c3" }) },
    ])
    const got = await socialcrawlXFollowing("owner", { apiKey: "k", maxCredits: 10, fetch: f })
    assert.deepEqual([got.profiles.length, got.complete, urls.length], [1, false, 2])
  })

  test("a refusal names SocialCrawl's error type and is not retried, since calls cost credits", async () => {
    const { f, urls } = fakeSC([{ status: 402, body: { success: false, error: { type: "INSUFFICIENT_CREDITS", message: "no" } } }])
    await assert.rejects(() => socialcrawlXFollowing("owner", { apiKey: "k", maxCredits: 2, fetch: f }),
      (e) => e instanceof SocialCrawlError && e.status === 402 && /INSUFFICIENT_CREDITS/.test(e.message))
    assert.equal(urls.length, 1)
  })

  test("a reply without items is an error, not an empty list", async () => {
    const { f } = fakeSC([{ body: { success: true, credits_used: 1, data: {} } }])
    await assert.rejects(() => socialcrawlXFollowing("owner", { apiKey: "k", maxCredits: 2, fetch: f }), /unexpected response/)
  })

  test("bad arguments are refused before any call", async () => {
    const { f, urls } = fakeSC([])
    await assert.rejects(() => socialcrawlXFollowing("bad handle", { apiKey: "k", maxCredits: 2, fetch: f }), /handle/)
    await assert.rejects(() => socialcrawlXFollowing("owner", { apiKey: "k", maxCredits: 0, fetch: f }), /maxCredits/)
    assert.equal(urls.length, 0)
  })
})
