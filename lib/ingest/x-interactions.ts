// What a target did toward a friend on X, from two reads. Pure: lib/network/interactions.ts
// fetches and saves.
// - A SocialCrawl search of the target's posts that name the friend (`from:target @friend`):
//   replies to the friend, quotes of the friend's posts, and other mentions. Each post counts once,
//   as the strongest of those.
// - The friend's own last posts, read as the friend: who liked, reposted, quoted and replied to
//   them. X shows likes only to a post's author, so this read needs the friend's own X connection.

export type InteractionKind = "reply" | "mention" | "quote" | "repost" | "like"

export interface PairInteraction {
  kind: Exclude<InteractionKind, "repost" | "like">
  count: number
  first_at: string
  last_at: string
}

/** One person's interactions of one kind with the friend's posts. username is null when X didn't send it. */
export interface Interactor {
  x_id: string
  username: string | null
  kind: Exclude<InteractionKind, "mention">
  count: number
  first_at: string
  last_at: string
}

/** A page of X v2 users (liking_users, retweeted_by), or of posts with their authors expanded. */
export type XPage = { data?: unknown; includes?: { users?: unknown } } | null | undefined

/** The friend's last posts and, per post id, what X returned about them. */
export interface OwnPostsRead {
  ownerId: string
  posts: Array<{ id: string; created_at: string }>
  likers: Record<string, XPage>
  reposters: Record<string, XPage>
  quotes: Record<string, XPage>
  replies: Record<string, XPage>
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const list = (v: unknown) => (Array.isArray(v) ? v : [])
const xId = (v: unknown) => (typeof v === "string" && /^\d{1,25}$/.test(v) ? v : null)
const username = (v: unknown) => (typeof v === "string" && /^\w{1,15}$/.test(v) ? v.toLowerCase() : null)
const iso = (v: unknown) => {
  const t = typeof v === "string" ? Date.parse(v) : NaN
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export function xHandle(handle: string): string {
  const h = handle.replace(/^@/, "").toLowerCase()
  if (!/^\w{1,15}$/.test(h)) throw new Error(`invalid X handle: ${JSON.stringify(handle)}`)
  return h
}

/** Grows a row per key: count, earliest and latest time. */
function tally<R extends { count: number; first_at: string; last_at: string }>(rows: Map<string, R>, key: string, at: string, make: () => R) {
  const row = rows.get(key)
  if (!row) return void rows.set(key, make())
  row.count++
  if (at < row.first_at) row.first_at = at
  if (at > row.last_at) row.last_at = at
}

/** The target's replies to, quotes of and mentions of the friend, from SocialCrawl search items. */
export function pairFromSearch(target: string, friend: string, items: unknown[]): PairInteraction[] {
  const t = xHandle(target), f = xHandle(friend)
  const rows = new Map<string, PairInteraction>()
  for (const item of items) {
    const p = isObj(item) && isObj(item.post) ? item.post : null
    if (!p || !isObj(p.author) || username(p.author.username) !== t) continue
    if (isObj(p.flags) && p.flags.deleted === true) continue
    const at = iso(p.published_at)
    if (!at) continue
    const ext = isObj(p.ext) ? p.ext : {}
    const quoted = isObj(ext.quoted_post) && isObj(ext.quoted_post.author) ? username(ext.quoted_post.author.username) : null
    const kind: PairInteraction["kind"] | null =
      username(ext.in_reply_to_username) === f ? "reply"
      : quoted === f ? "quote"
      : list(ext.mentions).some((m) => typeof m === "string" && username(m.replace(/^@/, "")) === f) ? "mention"
      : null
    if (kind) tally(rows, kind, at, () => ({ kind, count: 1, first_at: at, last_at: at }))
  }
  const order = ["reply", "quote", "mention"]
  return [...rows.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
}

/** Who liked, reposted, quoted and replied to the friend's posts, one row per person and kind. */
export function interactorsFromOwnPosts(read: OwnPostsRead): Interactor[] {
  const rows = new Map<string, Interactor>()
  const add = (id: string | null, name: string | null, kind: Interactor["kind"], at: string) => {
    if (!id || id === read.ownerId) return
    tally(rows, `${id} ${kind}`, at, () => ({ x_id: id, username: name, kind, count: 1, first_at: at, last_at: at }))
    const row = rows.get(`${id} ${kind}`)!
    row.username ??= name
  }
  for (const post of read.posts) {
    const postedAt = iso(post.created_at)
    if (!postedAt) continue
    // X gives no time for a like or repost; the post's time stands in for it.
    for (const [kind, pages] of [["like", read.likers], ["repost", read.reposters]] as const) {
      for (const u of list(pages[post.id]?.data)) if (isObj(u)) add(xId(u.id), username(u.username), kind, postedAt)
    }
    for (const [kind, pages] of [["quote", read.quotes], ["reply", read.replies]] as const) {
      const page = pages[post.id]
      const names = new Map(list(page?.includes?.users).filter(isObj).map((u) => [xId(u.id), username(u.username)]))
      for (const p of list(page?.data)) {
        if (!isObj(p)) continue
        const author = xId(p.author_id)
        add(author, names.get(author) ?? null, kind, iso(p.created_at) ?? postedAt)
      }
    }
  }
  const order = ["like", "quote", "reply", "repost"]
  return [...rows.values()].sort((a, b) => a.x_id.localeCompare(b.x_id) || order.indexOf(a.kind) - order.indexOf(b.kind))
}
