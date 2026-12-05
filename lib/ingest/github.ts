// GitHub's REST API: free, public follow graph. Unauthenticated: 60 requests an hour per IP.
// Set GITHUB_TOKEN (any classic or fine-grained token, no scopes) for 5,000 an hour.

import type { Contact } from "./types.ts"
import { contactsFrom, GraphError, pacer, type Fetch, type FollowingList, type GraphOptions, type Profile } from "./public-graph.ts"

const BASE = "https://api.github.com"

interface User { login: string; id: number; name?: string | null; bio?: string | null; followers?: number; following?: number; html_url?: string; email?: string | null; company?: string | null; location?: string | null; blog?: string | null; twitter_username?: string | null }

export function github(opts: GraphOptions & { token?: string } = {}) {
  const f: Fetch = opts.fetch ?? (globalThis.fetch as unknown as Fetch)
  const token = opts.token ?? process.env.GITHUB_TOKEN
  const wait = pacer(opts.gapMs ?? 250)
  const get = async <T>(path: string): Promise<T> => {
    const url = `${BASE}${path}`
    await wait()
    const res = await f(url, {
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "stanos-ingest",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    })
    if (!res.ok) throw new GraphError(res.status, url)
    return (await res.json()) as T
  }
  const clean = (h: string) => h.trim().replace(/^@/, "").toLowerCase()

  async function list(kind: "following" | "followers", login: string): Promise<FollowingList> {
    const limit = opts.limit ?? 3000
    const out: FollowingList["following"] = []
    let page = 1, truncated = true
    while (out.length < limit) {
      const rows = await get<User[]>(`/users/${encodeURIComponent(clean(login))}/${kind}?per_page=100&page=${page}`)
      for (const u of rows) out.push({ handle: u.login.toLowerCase(), platform_user_id: String(u.id), name: null })
      if (rows.length < 100) { truncated = false; break }
      page++
    }
    return { platform: "github", follower: clean(login), following: out.slice(0, limit), complete: !truncated && out.length <= limit }
  }

  return {
    async getProfile(login: string): Promise<Profile & { company: string | null; location: string | null; email: string | null; x: string | null }> {
      const u = await get<User>(`/users/${encodeURIComponent(clean(login))}`)
      return {
        platform: "github",
        handle: u.login.toLowerCase(),
        platform_user_id: String(u.id),
        name: u.name ?? null,
        bio: u.bio ?? null,
        followers: u.followers ?? null,
        following: u.following ?? null,
        url: u.html_url ?? `https://github.com/${u.login}`,
        company: u.company?.replace(/^@/, "") ?? null,
        location: u.location ?? null,
        email: u.email ?? null,
        // Linked X account: joins a GitHub person to their X handle in merge.
        x: u.twitter_username?.toLowerCase() ?? null,
      }
    },
    following: (login: string) => list("following", login),
    followers: (login: string) => list("followers", login),
    async userContacts(login: string): Promise<Contact[]> {
      const [a, b] = [await list("following", login), await list("followers", login)]
      return contactsFrom("github", "github", a.following, b.following)
    },
  }
}
