// Shared shapes for platforms whose follow graph is public and free to read (Bluesky, GitHub,
// Mastodon). A user's own lists become Contact rows; a target's following list becomes rows
// for `follows` plus one `following_scrapes` row saying whether the list was read to the end.

import type { Contact, Platform } from "./types.ts"

export type Fetch = (url: string, init?: { headers?: Record<string, string>; redirect?: "manual" | "follow" }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
  headers?: { get(name: string): string | null }
}>

export interface Profile {
  platform: Platform
  handle: string
  platform_user_id: string
  name: string | null
  bio: string | null
  followers: number | null
  following: number | null
  url: string
}

/** One account's following list, ready for `follows` and `following_scrapes`. */
export interface FollowingList {
  platform: Platform
  follower: string // handle whose list this is
  following: Array<{ handle: string; platform_user_id: string; name: string | null }>
  /** True only when the last page was reached: a missing row then means "doesn't follow". */
  complete: boolean
}

export interface GraphOptions {
  fetch?: Fetch
  /** Stop after this many accounts per list; the list is then marked incomplete. */
  limit?: number
  /** Minimum ms between requests (politeness). */
  gapMs?: number
}

/** A user's following and followers as Contact rows with i_follow / follows_me set. */
export function contactsFrom(
  source: Contact["source"],
  platform: Platform,
  following: FollowingList["following"],
  followers: FollowingList["following"],
): Contact[] {
  const by = new Map<string, Contact>()
  const row = (a: FollowingList["following"][number]) => {
    const k = a.handle.toLowerCase()
    let c = by.get(k)
    if (!c) {
      c = { source, name: a.name, handles: [{ platform, handle: k }], emails: [], phones: [] }
      by.set(k, c)
    }
    return c
  }
  for (const a of following) row(a).i_follow = true
  for (const a of followers) row(a).follows_me = true
  return [...by.values()]
}

export function pacer(gapMs: number) {
  let next = 0
  return async () => {
    const wait = next - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    next = Date.now() + gapMs
  }
}

export class GraphError extends Error {
  status: number
  constructor(status: number, url: string) {
    super(`${status} from ${url}`)
    this.status = status
  }
}
