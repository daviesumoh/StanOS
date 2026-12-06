// SocialCrawl: who an account follows and who follows it, on Instagram and X, for a new user's
// network at sign-up and a target's list in find_paths (issue #1 tasks 4 and 5). Chosen over
// Apify on price and because it has follower lists (docs/6-data-and-intelligence.md).
//
// Lists are read whole: each call walks up to 5,000 accounts (`max_items`), and the next call
// continues from its cursor until SocialCrawl says there is nothing more. A list is complete only
// when it reached the end and, if the profile's count is known, holds at least that many accounts:
// on a real account SocialCrawl once ended 3 short of 73 followers while reporting no more pages.
// Prices: X 1 credit a page (~67 accounts), Instagram 5 a page (~50 followers, up to ~380
// following). Identical calls within 15 minutes are served from SocialCrawl's cache for free.

import type { FollowingList } from "./public-graph.ts"
import { handle as norm } from "./util.ts"

type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
  headers?: { get(name: string): string | null }
}>

export interface SocialCrawlOptions {
  apiKey?: string // SOCIALCRAWL_API_KEY
  fetch?: Fetch
  /** Most credits one list may spend. None by default: lists are read whole. */
  maxCredits?: number
  /** The profile's following or follower count, if known. A list with fewer accounts is incomplete. */
  expected?: number
  /** Per attempt. Default 120 s: a long walk reads many pages. */
  timeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export class SocialCrawlError extends Error {
  type: string
  status: number
  constructor(type: string, status: number, message: string) { super(message); this.type = type; this.status = status }
}

const BASE = "https://www.socialcrawl.dev/v1"
const PATHS = {
  following: { instagram: "instagram/following", x: "twitter/user/following" },
  followers: { instagram: "instagram/followers", x: "twitter/user/followers" },
} as const
type Platform = keyof typeof PATHS.following
const PER_CALL = 5000 // SocialCrawl's most accounts per call
// The error types SocialCrawl says are safe to retry; anything else (no credits, bad handle, bad key) won't change.
const RETRYABLE = new Set(["RATE_LIMITED", "CONCURRENCY_LIMIT", "UPSTREAM_ERROR", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"])
const ATTEMPTS = 3

type Envelope = {
  success?: boolean
  credits_used?: number
  error?: { type?: string; message?: string }
  data?: { items?: unknown }
  pagination?: { has_more?: boolean; next_cursor?: string | null }
}

type Account = FollowingList["following"][number]

/** Who follows a person on one platform; the counterpart of FollowingList. */
export interface FollowersList {
  platform: Platform
  followed: string
  followers: Account[]
  complete: boolean
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null)

async function getOnce(f: Fetch, url: string, key: string, timeoutMs: number): Promise<{ status: number; body: Envelope | null; retryAfter: string | null }> {
  const signal = AbortSignal.timeout(timeoutMs)
  let res: Awaited<ReturnType<Fetch>>
  try {
    res = await f(url, { headers: { "x-api-key": key }, signal })
  } catch (e) {
    if (signal.aborted) throw new SocialCrawlError("TIMEOUT", 0, `socialcrawl ${new URL(url).pathname} timed out after ${timeoutMs} ms`)
    throw e
  }
  const body = await res.json().catch(() => null)
  return { status: res.status, body: body && typeof body === "object" ? (body as Envelope) : null, retryAfter: res.headers?.get("retry-after") ?? null }
}

/** GET one endpoint, retrying only the error types SocialCrawl marks as transient. */
async function call(path: string, query: Record<string, string>, o: SocialCrawlOptions): Promise<Envelope> {
  const key = o.apiKey ?? process.env.SOCIALCRAWL_API_KEY
  if (!key) throw new SocialCrawlError("UNAUTHORIZED", 401, "SOCIALCRAWL_API_KEY is not set")
  const f = o.fetch ?? (globalThis.fetch as unknown as Fetch)
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const url = `${BASE}/${path}?${new URLSearchParams(query)}`
  for (let attempt = 0; ; attempt++) {
    const { status, body, retryAfter } = await getOnce(f, url, key, o.timeoutMs ?? 120_000)
    if (body?.success === true) return body
    if (status < 300) throw new SocialCrawlError("UNEXPECTED", status, `socialcrawl ${path}: unexpected response`)
    const type = body?.error?.type ?? (status >= 500 ? "UPSTREAM_ERROR" : "UNEXPECTED")
    if (!RETRYABLE.has(type) || attempt + 1 >= ATTEMPTS) {
      throw new SocialCrawlError(type, status, `socialcrawl ${path} → ${status} ${type}${body?.error?.message ? `: ${body.error.message}` : ""}`)
    }
    const after = Number(retryAfter)
    await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : 500 * 2 ** attempt + Math.random() * 500 * 2 ** attempt)
  }
}

/** Every account in one list, call after call, until the end, a credit budget, or a call that adds nothing. */
async function walk(direction: keyof typeof PATHS, platform: Platform, target: string, o: SocialCrawlOptions) {
  const handle = norm(target)
  if (!handle) throw new SocialCrawlError("INVALID_PARAMS", 400, "socialcrawl: handle must be non-empty")
  const path = PATHS[direction][platform]
  const seen = new Map<string, Account>()
  let cursor: string | null = null
  let spent = 0
  for (;;) {
    const query: Record<string, string> = { handle, max_items: String(PER_CALL) }
    if (cursor) query.cursor = cursor
    if (o.maxCredits != null) query.max_credits = String(o.maxCredits - spent)
    const env = await call(path, query, o)
    const items = env.data?.items
    if (!Array.isArray(items)) throw new SocialCrawlError("UNEXPECTED", 200, `socialcrawl ${path}: unexpected response`)
    const before = seen.size
    for (const row of items) {
      const a = (row as { author?: Record<string, unknown> } | null)?.author
      const h = str(a?.username)
      if (!a || !h || seen.has(norm(h))) continue
      seen.set(norm(h), { handle: norm(h), platform_user_id: a.id == null ? "" : String(a.id), name: str(a.display_name) })
    }
    spent += env.credits_used ?? 0
    const ended = env.pagination?.has_more === false
    cursor = env.pagination?.next_cursor ?? null
    const stuck = seen.size === before && items.length > 0
    const broke = o.maxCredits != null && spent >= o.maxCredits
    if (ended || !cursor || stuck || broke) {
      const short = o.expected != null && seen.size < o.expected
      return { handle, accounts: [...seen.values()], complete: ended && !short }
    }
  }
}

/** Who `target` follows: the whole list unless `maxCredits` stops it, in which case it is incomplete. */
export async function followingOf(platform: Platform, target: string, o: SocialCrawlOptions = {}): Promise<FollowingList> {
  const w = await walk("following", platform, target, o)
  return { platform, follower: w.handle, following: w.accounts, complete: w.complete }
}

/** Who follows `target`: the whole list unless `maxCredits` stops it, in which case it is incomplete. */
export async function followersOf(platform: Platform, target: string, o: SocialCrawlOptions = {}): Promise<FollowersList> {
  const w = await walk("followers", platform, target, o)
  return { platform, followed: w.handle, followers: w.accounts, complete: w.complete }
}
