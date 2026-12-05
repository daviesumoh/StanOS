// Mastodon: each instance's API is public for public accounts. `user@instance` handles.
//   GET /api/v1/accounts/lookup?acct=name           → account id
//   GET /api/v1/accounts/:id/following?limit=80     → paged by the Link header (max_id)
// Accounts can hide their follow lists; the API then returns an empty page, so an empty list
// from an account whose profile says it follows people is marked incomplete.

import type { Contact } from "./types.ts"
import { contactsFrom, GraphError, pacer, type Fetch, type FollowingList, type GraphOptions, type Profile } from "./public-graph.ts"

interface Account { id: string; acct: string; username: string; display_name?: string; note?: string; followers_count?: number; following_count?: number; url: string }

export function splitAcct(handle: string): { user: string; host: string } {
  const [user, host] = handle.trim().replace(/^@/, "").toLowerCase().split("@")
  if (!user || !host) throw new Error(`expected user@instance, got ${handle}`)
  return { user, host }
}

const stripHtml = (s?: string) => (s ?? "").replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim()

/** Rejects localhost, private and link-local addresses and internal names. */
export function publicHost(host: string): boolean {
  // A bare host[:port] only: no path, query or userinfo smuggled in through the handle.
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return false
  // Let the URL parser normalise first, as fetch will: "127.1" and "2130706433" are 127.0.0.1.
  let h: string
  try { h = new URL(`https://${host}`).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "") } catch { return false }
  // Names that resolve to private addresses (DNS) aren't caught here. This adapter runs in the
  // local import CLI on the user's own handles, not on input from texts.
  if (!h.includes(".") || /\.(local|internal|localhost|lan|home|corp)$/.test(h) || h === "localhost") return false
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number)
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false
  }
  if (h.includes(":")) return false // IPv6 literals: not needed for Mastodon instances
  return true
}

function sameHttpsHost(url: string, host: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === "https:" && u.host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

export function mastodon(opts: GraphOptions = {}) {
  const f: Fetch = opts.fetch ?? (globalThis.fetch as unknown as Fetch)
  const wait = pacer(opts.gapMs ?? 300)
  const get = async (url: string) => {
    await wait()
    // No automatic redirects: an instance could bounce us to an internal address.
    const res = await f(url, { headers: { accept: "application/json" }, redirect: "manual" })
    if (res.status >= 300 && res.status < 400) throw new GraphError(res.status, `redirect refused: ${url}`)
    if (!res.ok) throw new GraphError(res.status, url)
    return res
  }
  const full = (a: Account, host: string) => (a.acct.includes("@") ? a.acct : `${a.acct}@${host}`).toLowerCase()

  async function lookup(handle: string) {
    const { user, host } = splitAcct(handle)
    if (!publicHost(host)) throw new GraphError(400, `not a public Mastodon host: ${host}`)
    const a = (await (await get(`https://${host}/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`)).json()) as Account
    return { a, host }
  }

  async function list(kind: "following" | "followers", handle: string): Promise<FollowingList> {
    const { a, host } = await lookup(handle)
    const limit = opts.limit ?? 3000
    const out: FollowingList["following"] = []
    let url: string | null = `https://${host}/api/v1/accounts/${a.id}/${kind}?limit=80`
    let refused = false // an off-host next link means the rest is unknown, not absent
    while (url && out.length < limit) {
      const res = await get(url)
      for (const x of (await res.json()) as Account[]) out.push({ handle: full(x, host), platform_user_id: x.url, name: x.display_name || null })
      // Follow the server's next link only on the same host over https: a hostile instance
      // could otherwise point us at internal addresses.
      const next = res.headers?.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null
      if (next && !sameHttpsHost(next, host)) refused = true
      url = next && sameHttpsHost(next, host) ? next : null
    }
    const expected = kind === "following" ? a.following_count : a.followers_count
    const hidden = out.length === 0 && (expected ?? 0) > 0
    return { platform: "mastodon", follower: full(a, host), following: out.slice(0, limit), complete: !url && !refused && !hidden && out.length <= limit }
  }

  return {
    async getProfile(handle: string): Promise<Profile> {
      const { a, host } = await lookup(handle)
      return { platform: "mastodon", handle: full(a, host), platform_user_id: a.url, name: a.display_name || null, bio: stripHtml(a.note) || null, followers: a.followers_count ?? null, following: a.following_count ?? null, url: a.url }
    },
    following: (h: string) => list("following", h),
    followers: (h: string) => list("followers", h),
    async userContacts(handle: string): Promise<Contact[]> {
      const [a, b] = [await list("following", handle), await list("followers", handle)]
      return contactsFrom("mastodon", "mastodon", a.following, b.following)
    },
  }
}
