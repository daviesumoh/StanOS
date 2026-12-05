// Bluesky's public AppView: documented, no auth, free. https://docs.bsky.app/docs/category/http-reference
//
//   getProfile(handle)          bio, follower counts
//   following(handle)           who they follow (target lists → `follows`)
//   userContacts(handle)        a user's follows + followers as Contact rows
//   search(query)               people search by name, handle or bio words

import type { Contact } from "./types.ts"
import { contactsFrom, GraphError, pacer, type Fetch, type FollowingList, type GraphOptions, type Profile } from "./public-graph.ts"

const BASE = "https://public.api.bsky.app/xrpc"

interface Actor { did: string; handle: string; displayName?: string; description?: string; followersCount?: number; followsCount?: number }

export function bluesky(opts: GraphOptions = {}) {
  const f: Fetch = opts.fetch ?? (globalThis.fetch as unknown as Fetch)
  const wait = pacer(opts.gapMs ?? 200) // ≤ 5 requests a second
  const get = async <T>(method: string, params: Record<string, string | number | undefined>): Promise<T> => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
    const url = `${BASE}/${method}?${q}`
    await wait()
    const res = await f(url, { headers: { accept: "application/json" } })
    if (!res.ok) throw new GraphError(res.status, url)
    return (await res.json()) as T
  }
  const clean = (h: string) => h.trim().replace(/^@/, "").toLowerCase()

  async function list(method: "app.bsky.graph.getFollows" | "app.bsky.graph.getFollowers", handle: string): Promise<FollowingList> {
    const key = method.endsWith("getFollows") ? "follows" : "followers"
    const limit = opts.limit ?? 5000
    const out: FollowingList["following"] = []
    let cursor: string | undefined
    do {
      const page = await get<{ cursor?: string } & Record<string, Actor[]>>(method, { actor: clean(handle), limit: 100, cursor })
      for (const a of page[key] ?? []) out.push({ handle: a.handle.toLowerCase(), platform_user_id: a.did, name: a.displayName || null })
      cursor = page.cursor
    } while (cursor && out.length < limit)
    return { platform: "bluesky", follower: clean(handle), following: out.slice(0, limit), complete: !cursor && out.length <= limit }
  }

  const profile = (a: Actor): Profile => ({
    platform: "bluesky",
    handle: a.handle.toLowerCase(),
    platform_user_id: a.did,
    name: a.displayName || null,
    bio: a.description || null,
    followers: a.followersCount ?? null,
    following: a.followsCount ?? null,
    url: `https://bsky.app/profile/${a.handle}`,
  })

  return {
    async getProfile(handle: string): Promise<Profile> {
      return profile(await get<Actor>("app.bsky.actor.getProfile", { actor: clean(handle) }))
    },
    following: (handle: string) => list("app.bsky.graph.getFollows", handle),
    followers: (handle: string) => list("app.bsky.graph.getFollowers", handle),
    async userContacts(handle: string): Promise<Contact[]> {
      const [a, b] = [await list("app.bsky.graph.getFollows", handle), await list("app.bsky.graph.getFollowers", handle)]
      return contactsFrom("bluesky", "bluesky", a.following, b.following)
    },
    async search(query: string, limit = 25): Promise<Profile[]> {
      const r = await get<{ actors: Actor[] }>("app.bsky.actor.searchActors", { q: query, limit })
      return r.actors.map(profile)
    },
  }
}
