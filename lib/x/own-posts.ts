// A StanOS user's own last X posts, read as them through their Composio X connection, with who
// liked, reposted, quoted and replied to each (parsed in lib/ingest/x-interactions.ts). Likes are
// the reason to read as them: X shows a post's likers to its author alone.
//
// One read is 2 + 4 calls per post, 22 for 5 posts. X bills per item returned, so the lists are
// capped at 100 each. Replies come from recent search, which covers the last 7 days only.

import type { LiveStore } from "@/lib/db/memory"
import type { OwnPostsRead, XPage } from "@/lib/ingest/x-interactions"
import { userByPerson } from "@/lib/policy/reach"
import { proxyGet, type ComposioOptions } from "@/lib/sync/composio"

const X = "https://api.x.com/2"
export const OWN_POSTS = 5

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)

/** null when the person isn't a StanOS user with an active X connection. */
export async function readOwnPosts(store: LiveStore, personId: string, o: ComposioOptions & { log?: (line: string) => void } = {}): Promise<OwnPostsRead | null> {
  const user = await userByPerson(store, personId)
  if (!user) return null
  const account = (await store.listAccounts(user.id)).find((a) => a.provider === "x" && a.status === "active")
  if (!account) return null
  const log = o.log ?? ((line: string) => console.warn(line))
  const get = (endpoint: string, query: Record<string, string | number> = {}) => proxyGet<unknown>(user.id, account.external_id, `${X}${endpoint}`, query, o)

  const me = await get("/users/me")
  const ownerId = isObj(me) && isObj(me.data) && typeof me.data.id === "string" && /^\d+$/.test(me.data.id) ? me.data.id : null
  if (!ownerId) throw new Error("invalid X response: /users/me has no numeric id")
  const timeline = await get(`/users/${ownerId}/tweets`, { max_results: OWN_POSTS, exclude: "retweets,replies", "tweet.fields": "created_at" })
  const posts = (isObj(timeline) && Array.isArray(timeline.data) ? timeline.data : [])
    .filter((p): p is { id: string; created_at: string } => isObj(p) && typeof p.id === "string" && /^\d+$/.test(p.id) && typeof p.created_at === "string")
    .slice(0, OWN_POSTS)
    .map((p) => ({ id: p.id, created_at: p.created_at }))

  const read: OwnPostsRead = { ownerId, posts, likers: {}, reposters: {}, quotes: {}, replies: {} }
  const authored = { expansions: "author_id", "tweet.fields": "created_at", "user.fields": "username", max_results: 100 }
  const lists: Array<[keyof Omit<OwnPostsRead, "ownerId" | "posts">, (id: string) => Promise<unknown>]> = [
    ["likers", (id) => get(`/tweets/${id}/liking_users`, { max_results: 100 })],
    ["reposters", (id) => get(`/tweets/${id}/retweeted_by`, { max_results: 100 })],
    ["quotes", (id) => get(`/tweets/${id}/quote_tweets`, authored)],
    ["replies", (id) => get("/tweets/search/recent", { ...authored, query: `conversation_id:${id} is:reply` })],
  ]
  // A list X refuses (a tier without search, say) leaves that list empty; the others still count.
  await Promise.all(posts.flatMap((p) => lists.map(async ([key, fetchList]) => {
    try {
      read[key][p.id] = (await fetchList(p.id)) as XPage
    } catch (e) {
      log(`[own-posts] ${key} read failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  })))
  return read
}
