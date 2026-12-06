// SocialCrawl: who an account follows on Instagram or X, for a new user's network at sign-up and a
// target's list in find_paths (issue #1 tasks 4 and 5). Chosen over Apify for cost and speed: on
// the same list it returned every account Apify did (docs/6-data-and-intelligence.md).
//
// One GET per list: `max_items` walks pages inside the call and `max_credits` caps what it may
// spend. The walk reports why it stopped; only `has_more: false` means the whole list was read.
// Prices: X 1 credit per ~67 accounts, Instagram 5 per ~50-75. Identical calls within 15 minutes
// are served from SocialCrawl's cache for free, so a retried call doesn't pay twice.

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
  /** Most credits one list may spend. Default 20 for X, 100 for Instagram. */
  maxCredits?: number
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
const PATHS = { instagram: "instagram/following", x: "twitter/user/following" } as const
const DEFAULT_CREDITS = { instagram: 100, x: 20 } as const
// The error types SocialCrawl says are safe to retry; anything else (no credits, bad handle, bad key) won't change.
const RETRYABLE = new Set(["RATE_LIMITED", "CONCURRENCY_LIMIT", "UPSTREAM_ERROR", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"])
const ATTEMPTS = 3

type Envelope = {
  success?: boolean
  error?: { type?: string; message?: string }
  data?: { items?: unknown }
  pagination?: { has_more?: boolean }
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

/**
 * Who `target` follows, up to about `limit` accounts. `complete` is true only when SocialCrawl
 * says there is nothing more; a walk stopped by the limit, the credit cap or its time budget is
 * incomplete, so an account missing from it may still be followed.
 */
export async function followingOf(platform: keyof typeof PATHS, target: string, limit = 1000, o: SocialCrawlOptions = {}): Promise<FollowingList> {
  const handle = norm(target)
  if (!handle) throw new SocialCrawlError("INVALID_PARAMS", 400, "socialcrawl: handle must be non-empty")
  const env = await call(PATHS[platform], {
    handle,
    max_items: String(limit),
    max_credits: String(o.maxCredits ?? DEFAULT_CREDITS[platform]),
  }, o)
  const items = env.data?.items
  if (!Array.isArray(items)) throw new SocialCrawlError("UNEXPECTED", 200, `socialcrawl ${PATHS[platform]}: unexpected response`)
  const seen = new Map<string, FollowingList["following"][number]>()
  for (const row of items) {
    const a = (row as { author?: Record<string, unknown> } | null)?.author
    const h = str(a?.username)
    if (!a || !h || seen.has(norm(h))) continue
    seen.set(norm(h), { handle: norm(h), platform_user_id: a.id == null ? "" : String(a.id), name: str(a.display_name) })
  }
  return { platform, follower: handle, following: [...seen.values()], complete: env.pagination?.has_more === false }
}
