// SocialCrawl (socialcrawl.dev), for X:
// - who an account follows, as full profiles. One credit buys a page of about 67 accounts, each
//   with its X id, bio, follower count and affiliate label: the cheapest way to fill those.
// - an account's recent posts (its Posts tab, so no replies). One credit buys a page of 10 to 20.
// - one person's posts that name another, for ranking a route through them. One credit a search.
// SOCIALCRAWL_API_KEY, sent only in a header.
//
// Calls are not retried: each one costs credits whether or not we use the reply.

import type { XProfile } from "@/lib/ingest/x-posts"

const API = "https://www.socialcrawl.dev/v1"

export class SocialCrawlError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null)

/** One following row's author as an X profile; null when it has no usable id or username. */
export function profileFromSocialCrawl(author: unknown): XProfile | null {
  if (!isObj(author)) return null
  const id = author.id == null ? "" : String(author.id)
  const username = typeof author.username === "string" ? author.username.toLowerCase() : ""
  if (!/^\d+$/.test(id) || !/^\w{1,15}$/.test(username)) return null
  const label = text(isObj(author.ext) ? author.ext.affiliate_label : null)
  return {
    id,
    username,
    name: text(author.display_name),
    bio: text(author.bio),
    followers: typeof author.followers === "number" && Number.isInteger(author.followers) && author.followers >= 0 ? author.followers : null,
    protected: author.private === true,
    // SocialCrawl gives the organisation's name only, so two badges match on the lowercased name.
    affiliation: label ? { name: label, key: `name:${label.toLowerCase()}` } : null,
  }
}

export interface SocialCrawlRequest {
  apiKey: string
  fetch?: typeof fetch
  timeoutMs?: number
}

export interface SocialCrawlOptions extends SocialCrawlRequest {
  /** Credits this walk may spend in total; the list is incomplete if it runs out. */
  maxCredits: number
}

/** One GET. A refusal, or a reply without an items list, is an error naming SocialCrawl's reason. */
async function call(endpoint: string, q: Record<string, string>, o: SocialCrawlRequest): Promise<{ body: Obj; items: unknown[] }> {
  const res = await (o.fetch ?? fetch)(`${API}/${endpoint}?${new URLSearchParams(q)}`, {
    headers: { "x-api-key": o.apiKey }, signal: AbortSignal.timeout(o.timeoutMs ?? 120_000),
  })
  const body = (await res.json().catch(() => null)) as unknown
  if (!isObj(body) || body.success !== true) {
    const err = isObj(body) && isObj(body.error) ? body.error : {}
    throw new SocialCrawlError(res.status, `SocialCrawl ${res.status}: ${text(err.type) ?? "request refused"}${text(err.message) ? ` (${text(err.message)})` : ""}`)
  }
  const items = isObj(body.data) ? body.data.items : undefined
  if (!Array.isArray(items)) throw new SocialCrawlError(res.status, "SocialCrawl: unexpected response, no items")
  return { body, items }
}

function ownerHandle(handle: string): string {
  const owner = handle.replace(/^@/, "").toLowerCase()
  if (!/^\w{1,15}$/.test(owner)) throw new Error(`invalid X handle: ${JSON.stringify(handle)}`)
  return owner
}

/** Who `handle` follows on X, walked page by page until the end or the credit cap. */
export async function socialcrawlXFollowing(handle: string, o: SocialCrawlOptions): Promise<{ profiles: XProfile[]; credits: number; complete: boolean }> {
  const owner = ownerHandle(handle)
  if (!Number.isInteger(o.maxCredits) || o.maxCredits < 1) throw new Error("maxCredits must be a whole number of at least 1")
  const seen = new Map<string, XProfile>()
  let cursor: string | null = null
  let credits = 0
  for (;;) {
    const q: Record<string, string> = { handle: owner, max_items: "5000", max_credits: String(o.maxCredits - credits) }
    if (cursor) q.cursor = cursor
    const { body, items } = await call("twitter/user/following", q, o)
    const before = seen.size
    for (const item of items) {
      const p = profileFromSocialCrawl(isObj(item) ? item.author : null)
      if (p && !seen.has(p.id)) seen.set(p.id, p)
    }
    credits += typeof body.credits_used === "number" ? body.credits_used : 0
    const pagination = isObj(body.pagination) ? body.pagination : {}
    const ended = pagination.has_more === false
    cursor = typeof pagination.next_cursor === "string" && pagination.next_cursor ? pagination.next_cursor : null
    const stuck = seen.size === before && items.length > 0
    if (ended || !cursor || stuck || credits >= o.maxCredits) return { profiles: [...seen.values()], credits, complete: ended }
  }
}

/** A post in the account's own words: an original post, or a quote with their comment. */
export interface XPost {
  id: string
  text: string
  published_at: string
  kind: "post" | "quote"
}

/**
 * The owner's posts from a Posts-tab page. Reposts are dropped (the text is the original author's),
 * as are deleted, empty and undated rows, and rows by anyone but the owner.
 */
export function postsFromSocialCrawl(owner: string, items: unknown[]): { posts: XPost[]; authorId: string | null } {
  const posts = new Map<string, XPost>()
  let authorId: string | null = null
  for (const item of items) {
    const p = isObj(item) && isObj(item.post) ? item.post : null
    if (!p) continue
    const ext = isObj(p.ext) ? p.ext : {}
    const author = isObj(p.author) && typeof p.author.username === "string" ? p.author.username.toLowerCase() : ""
    const id = typeof p.id === "string" ? p.id : ""
    const body = isObj(p.content) ? text(p.content.text) : null
    const at = typeof p.published_at === "string" ? Date.parse(p.published_at) : NaN
    if (author !== owner || !/^[0-9A-Za-z_-]{1,64}$/.test(id) || !body || Number.isNaN(at)) continue
    if ((isObj(p.flags) && p.flags.deleted === true) || isObj(ext.retweeted_post)) continue
    if (typeof ext.author_id === "string" && /^\d+$/.test(ext.author_id)) authorId ??= ext.author_id
    if (!posts.has(id)) posts.set(id, { id, text: body.slice(0, 4000), published_at: new Date(at).toISOString(), kind: isObj(ext.quoted_post) ? "quote" : "post" })
  }
  return { posts: [...posts.values()], authorId }
}

/** The first page of an X account's posts: 1 credit. */
export async function socialcrawlXPosts(handle: string, o: SocialCrawlRequest): Promise<{ posts: XPost[]; authorId: string | null; credits: number }> {
  const owner = ownerHandle(handle)
  const { body, items } = await call("twitter/user/tweets", { handle: owner, max_pages: "1" }, o)
  return { ...postsFromSocialCrawl(owner, items), credits: typeof body.credits_used === "number" ? body.credits_used : 0 }
}

/**
 * One page of the target's latest posts that name the friend (`from:target @friend`): their
 * replies to, quotes of and mentions of the friend. 1 credit. Handles are checked first, so
 * nothing else can reach the search query.
 */
export async function socialcrawlXPairSearch(target: string, friend: string, o: SocialCrawlRequest): Promise<unknown[]> {
  const query = `from:${ownerHandle(target)} @${ownerHandle(friend)}`
  return (await call("twitter/search/tweets", { query, sort: "latest", max_pages: "1" }, o)).items
}
