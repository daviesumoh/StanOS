// Engagement read from an X account's recent posts, and profiles from a user lookup. Shapes follow
// X API v2 (GET /2/users/:id/tweets with expansions, GET /2/users/by).
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { engagementsFromTimeline, profilesFromLookup } from "@/lib/ingest/x-posts"

const ME = "100"
const users = [
  { id: "200", username: "Jess_M", name: "Jess" },
  { id: "300", username: "sam", name: "Sam" },
  { id: "400", username: "lena", name: "Lena" },
]
const post = (id: string, at: string, more: Record<string, unknown> = {}) => ({ id, author_id: ME, created_at: at, text: "", ...more })
const mention = (text: string, username: string, id: string) => ({ start: text.indexOf(`@${username}`), end: text.indexOf(`@${username}`) + username.length + 1, username, id })
const page = (data: unknown[], tweets: unknown[] = []) => ({ data, includes: { users, tweets }, meta: { result_count: data.length } })
const kinds = (rows: { to_user_id: string; kind: string; count: number }[]) => rows.map((r) => `${r.to_user_id} ${r.kind} ${r.count}`).sort()

describe("engagementsFromTimeline", () => {
  test("a reply counts the person replied to, not everyone X put at the front of the thread", () => {
    const text = "@Jess_M @sam agreed, see you there"
    const rows = engagementsFromTimeline(ME, [page([post("1", "2026-11-01T00:00:00Z", {
      text, in_reply_to_user_id: "200", entities: { mentions: [mention(text, "Jess_M", "200"), mention(text, "sam", "300")] },
    })])])
    assert.deepEqual(kinds(rows), ["200 reply 1"])
  })

  test("a name written in the body of a reply is a mention", () => {
    const text = "@Jess_M great idea, ask @lena too"
    const rows = engagementsFromTimeline(ME, [page([post("1", "2026-11-01T00:00:00Z", {
      text, in_reply_to_user_id: "200", entities: { mentions: [mention(text, "Jess_M", "200"), mention(text, "lena", "400")] },
    })])])
    assert.deepEqual(kinds(rows), ["200 reply 1", "400 mention 1"])
  })

  test("replying to or mentioning yourself is not engagement", () => {
    const text = "@me part two, with @me again"
    const rows = engagementsFromTimeline(ME, [page([post("1", "2026-11-01T00:00:00Z", {
      text, in_reply_to_user_id: ME, entities: { mentions: [{ start: 0, end: 3, username: "me", id: ME }, { start: 18, end: 21, username: "me", id: ME }] },
    })])])
    assert.deepEqual(rows, [])
  })

  test("a repost counts the original author only; names inside the original are theirs, not ours", () => {
    const text = "RT @sam: thanks @lena for hosting"
    const rows = engagementsFromTimeline(ME, [page([post("1", "2026-11-01T00:00:00Z", {
      text, referenced_tweets: [{ type: "retweeted", id: "9" }], entities: { mentions: [mention(text, "sam", "300"), mention(text, "lena", "400")] },
    })], [{ id: "9", author_id: "300" }])])
    assert.deepEqual(kinds(rows), ["300 repost 1"])
  })

  test("a quote counts the quoted author once, even when the quote also names them", () => {
    const text = "this, from @sam and @lena"
    const rows = engagementsFromTimeline(ME, [page([post("1", "2026-11-01T00:00:00Z", {
      text, referenced_tweets: [{ type: "quoted", id: "9" }], entities: { mentions: [mention(text, "sam", "300"), mention(text, "lena", "400")] },
    })], [{ id: "9", author_id: "300" }])])
    assert.deepEqual(kinds(rows), ["300 quote 1", "400 mention 1"])
  })

  test("counts and dates add up across posts and pages", () => {
    const rows = engagementsFromTimeline(ME, [
      page([post("3", "2026-11-20T00:00:00Z", { in_reply_to_user_id: "200" }), post("2", "2026-11-10T00:00:00Z", { in_reply_to_user_id: "200" })]),
      page([post("1", "2026-10-01T00:00:00Z", { in_reply_to_user_id: "200" })]),
    ])
    assert.deepEqual(rows, [{ to_user_id: "200", to_username: "jess_m", kind: "reply", count: 3, first_at: "2026-10-01T00:00:00.000Z", last_at: "2026-11-20T00:00:00.000Z" }])
  })

  test("someone X didn't expand is kept by id, with no username", () => {
    const rows = engagementsFromTimeline(ME, [page([post("1", "2026-11-01T00:00:00Z", { in_reply_to_user_id: "999" })])])
    assert.deepEqual(rows.map((r) => [r.to_user_id, r.to_username]), [["999", null]])
  })

  test("an account with no posts gives nothing", () => {
    assert.deepEqual(engagementsFromTimeline(ME, [{ meta: { result_count: 0 } }]), [])
  })

  test("a post without a date is refused, naming the field", () => {
    assert.throws(() => engagementsFromTimeline(ME, [page([{ id: "1", author_id: ME, text: "" }])]), /pages\[0\]\.data\[0\]\.created_at/)
    assert.throws(() => engagementsFromTimeline(ME, ["nope"]), /pages\[0\] must be an object/)
  })
})

describe("profilesFromLookup", () => {
  test("keeps the id, lowercased username, bio, followers and the affiliate badge's organisation", () => {
    const { profiles, missing } = profilesFromLookup({
      data: [
        { id: "200", username: "Jess_M", name: "Jess", description: "Makeup tutorials", protected: false, public_metrics: { followers_count: 64000 },
          affiliation: { description: "Glow Studio", user_id: ["555"], url: "https://twitter.com/glow", badge_url: "https://x" } },
        { id: "300", username: "sam", name: "Sam", description: "", protected: true, public_metrics: { followers_count: 12 } },
      ],
      errors: [{ value: "gone_account", title: "Not Found Error" }],
    })
    assert.deepEqual(profiles, [
      { id: "200", username: "jess_m", name: "Jess", bio: "Makeup tutorials", followers: 64000, protected: false, affiliation: { name: "Glow Studio", org_user_id: "555" } },
      { id: "300", username: "sam", name: "Sam", bio: null, followers: 12, protected: true, affiliation: null },
    ])
    assert.deepEqual(missing, ["gone_account"])
  })

  test("a badge without an organisation id is dropped, since nothing could match it", () => {
    const { profiles } = profilesFromLookup({ data: [{ id: "1", username: "a", name: "A", affiliation: { description: "Somewhere" } }] })
    assert.equal(profiles[0].affiliation, null)
  })

  test("a lookup without data is refused", () => {
    assert.throws(() => profilesFromLookup({ data: [{ username: "a" }] }), /data\[0\]\.id/)
  })
})
