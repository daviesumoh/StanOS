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

export function mastodon(opts: GraphOptions = {}) {
  const f: Fetch = opts.fetch ?? (globalThis.fetch as unknown as Fetch)
  const wait = pacer(opts.gapMs ?? 300)
  const get = async (url: string) => {
    await wait()
    const res = await f(url, { headers: { accept: "application/json" } })
    if (!res.ok) throw new GraphError(res.status, url)
    return res
  }
  const full = (a: Account, host: string) => (a.acct.includes("@") ? a.acct : `${a.acct}@${host}`).toLowerCase()

  async function lookup(handle: string) {
    const { user, host } = splitAcct(handle)
    const a = (await (await get(`https://${host}/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`)).json()) as Account
    return { a, host }
  }

  async function list(kind: "following" | "followers", handle: string): Promise<FollowingList> {
    const { a, host } = await lookup(handle)
    const limit = opts.limit ?? 3000
    const out: FollowingList["following"] = []
    let url: string | null = `https://${host}/api/v1/accounts/${a.id}/${kind}?limit=80`
    while (url && out.length < limit) {
      const res = await get(url)
      for (const x of (await res.json()) as Account[]) out.push({ handle: full(x, host), platform_user_id: x.url, name: x.display_name || null })
      url = res.headers?.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null
    }
    const expected = kind === "following" ? a.following_count : a.followers_count
    const hidden = out.length === 0 && (expected ?? 0) > 0
    return { platform: "mastodon", follower: full(a, host), following: out.slice(0, limit), complete: !url && !hidden }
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
