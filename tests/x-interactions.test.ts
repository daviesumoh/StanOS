// What a target did toward a friend on X, from two reads (lib/ingest/x-interactions.ts):
// a SocialCrawl search of the target's posts naming the friend, and the friend's own last posts
// with who liked, reposted, quoted and replied to them.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { interactorsFromOwnPosts, pairFromSearch, type OwnPostsRead } from "@/lib/ingest/x-interactions"

// The shape SocialCrawl's twitter/search/tweets returned for one real post (trimmed).
const item = (over: { author?: string; text?: string; at?: string; replyTo?: string | null; quoted?: string | null; mentions?: string[]; deleted?: boolean }) => ({
  post: {
    id: String(Math.floor(Math.random() * 1e15)),
    published_at: over.at ?? "2026-11-20T10:00:00.000Z",
    author: { username: over.author ?? "Sam_Target" },
    content: { text: over.text ?? "hello" },
    ext: {
      in_reply_to_username: over.replyTo ?? null,
      mentions: over.mentions ?? [],
      quoted_post: over.quoted ? { author: { id: "1", username: over.quoted } } : null,
    },
    flags: { deleted: over.deleted ?? false },
  },
})

describe("pairFromSearch", () => {
  test("counts the target's replies, quotes and mentions of the friend, each post once", () => {
    const rows = pairFromSearch("sam_target", "luke_friend", [
      item({ replyTo: "Luke_Friend", mentions: ["@luke_friend"], at: "2026-11-01T00:00:00.000Z" }),
      item({ replyTo: "luke_friend", at: "2026-11-21T00:00:00.000Z" }),
      item({ quoted: "luke_friend", mentions: ["@luke_friend"] }),
      item({ mentions: ["@someone", "@LUKE_FRIEND"] }),
    ])
    assert.deepEqual(rows, [
      { kind: "reply", count: 2, first_at: "2026-11-01T00:00:00.000Z", last_at: "2026-11-21T00:00:00.000Z" },
      { kind: "quote", count: 1, first_at: "2026-11-20T10:00:00.000Z", last_at: "2026-11-20T10:00:00.000Z" },
      { kind: "mention", count: 1, first_at: "2026-11-20T10:00:00.000Z", last_at: "2026-11-20T10:00:00.000Z" },
    ])
  })

  test("ignores other authors, deleted and undated posts, and replies to someone else", () => {
    assert.deepEqual(pairFromSearch("sam_target", "luke_friend", [
      item({ author: "someone_else", replyTo: "luke_friend" }),
      item({ replyTo: "luke_friend", deleted: true }),
      item({ replyTo: "luke_friend", at: "not a date" }),
      item({ replyTo: "omar" }),
      { post: null }, "junk", null,
    ]), [])
  })

  test("an empty search is no interactions", () => {
    assert.deepEqual(pairFromSearch("sam_target", "luke_friend", []), [])
  })

  test("refuses handles X wouldn't allow", () => {
    assert.throws(() => pairFromSearch("bad handle", "luke_friend", []), /invalid X handle/)
  })
})

const read = (over: Partial<OwnPostsRead> = {}): OwnPostsRead => ({
  ownerId: "100",
  posts: [{ id: "p1", created_at: "2026-11-10T00:00:00.000Z" }, { id: "p2", created_at: "2026-11-20T00:00:00.000Z" }],
  likers: { p1: { data: [{ id: "7", username: "Sam_Target" }, { id: "8", username: "omar" }] }, p2: { data: [{ id: "7", username: "sam_target" }] } },
  reposters: { p1: { data: [{ id: "8", username: "omar" }] } },
  quotes: { p2: { data: [{ id: "q1", author_id: "7", created_at: "2026-11-22T00:00:00.000Z" }], includes: { users: [{ id: "7", username: "sam_target" }] } } },
  replies: { p1: { data: [{ id: "r1", author_id: "7", created_at: "2026-11-11T00:00:00.000Z" }, { id: "r2", author_id: "100", created_at: "2026-11-12T00:00:00.000Z" }], includes: { users: [{ id: "7", username: "sam_target" }] } } },
  ...over,
})

describe("interactorsFromOwnPosts", () => {
  test("counts each person's likes, reposts, quotes and replies across the friend's posts", () => {
    const rows = interactorsFromOwnPosts(read())
    const sam = rows.filter((r) => r.x_id === "7").map((r) => [r.kind, r.count, r.first_at, r.last_at])
    assert.deepEqual(sam, [
      ["like", 2, "2026-11-10T00:00:00.000Z", "2026-11-20T00:00:00.000Z"],
      ["quote", 1, "2026-11-22T00:00:00.000Z", "2026-11-22T00:00:00.000Z"],
      ["reply", 1, "2026-11-11T00:00:00.000Z", "2026-11-11T00:00:00.000Z"],
    ])
    assert.deepEqual(rows.filter((r) => r.x_id === "8").map((r) => [r.kind, r.count]), [["like", 1], ["repost", 1]])
    assert.equal(rows.find((r) => r.x_id === "7")!.username, "sam_target")
  })

  test("the friend's own replies in the thread aren't counted", () => {
    assert.ok(!interactorsFromOwnPosts(read()).some((r) => r.x_id === "100"))
  })

  test("posts nobody touched give nothing", () => {
    assert.deepEqual(interactorsFromOwnPosts(read({ likers: {}, reposters: {}, quotes: {}, replies: {} })), [])
  })

  test("a page X sent without data, or a user without a numeric id, is skipped, not fatal", () => {
    const rows = interactorsFromOwnPosts(read({ likers: { p1: { data: [{ id: "x", username: "omar" }, { id: "9" }] }, p2: {} }, reposters: { p1: null }, quotes: {}, replies: {} }))
    assert.deepEqual(rows.map((r) => [r.x_id, r.username]), [["9", null]], "matched later by X id alone")
  })
})
