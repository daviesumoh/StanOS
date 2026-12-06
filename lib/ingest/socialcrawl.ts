// SocialCrawl (socialcrawl.dev): who an X account follows, as full profiles. One credit buys a page
// of about 67 accounts, each with its X id, bio, follower count and affiliate label, so it is the
// cheapest way to fill those for a list of people. SOCIALCRAWL_API_KEY, sent only in a header.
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

export interface SocialCrawlOptions {
  apiKey: string
  /** Credits this walk may spend in total; the list is incomplete if it runs out. */
  maxCredits: number
  fetch?: typeof fetch
  timeoutMs?: number
}

/** Who `handle` follows on X, walked page by page until the end or the credit cap. */
export async function socialcrawlXFollowing(handle: string, o: SocialCrawlOptions): Promise<{ profiles: XProfile[]; credits: number; complete: boolean }> {
  const owner = handle.replace(/^@/, "").toLowerCase()
  if (!/^\w{1,15}$/.test(owner)) throw new Error(`invalid X handle: ${JSON.stringify(handle)}`)
  if (!Number.isInteger(o.maxCredits) || o.maxCredits < 1) throw new Error("maxCredits must be a whole number of at least 1")
  const f = o.fetch ?? fetch
  const seen = new Map<string, XProfile>()
  let cursor: string | null = null
  let credits = 0
  for (;;) {
    const q: Record<string, string> = { handle: owner, max_items: "5000", max_credits: String(o.maxCredits - credits) }
    if (cursor) q.cursor = cursor
    const res = await f(`${API}/twitter/user/following?${new URLSearchParams(q)}`, {
      headers: { "x-api-key": o.apiKey }, signal: AbortSignal.timeout(o.timeoutMs ?? 120_000),
    })
    const body = (await res.json().catch(() => null)) as unknown
    if (!isObj(body) || body.success !== true) {
      const err = isObj(body) && isObj(body.error) ? body.error : {}
      throw new SocialCrawlError(res.status, `SocialCrawl ${res.status}: ${text(err.type) ?? "request refused"}${text(err.message) ? ` (${text(err.message)})` : ""}`)
    }
    const items = isObj(body.data) ? body.data.items : undefined
    if (!Array.isArray(items)) throw new SocialCrawlError(res.status, "SocialCrawl: unexpected response, no items")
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
