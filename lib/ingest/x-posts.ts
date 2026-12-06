// Engagement from an X account's own recent posts (GET /2/users/:id/tweets), and profiles from a
// user lookup (GET /2/users/by). Pure: lib/x/public.ts fetches, lib/network/save-engagements.ts saves.
//
// What a post says about its author:
// - a reply: they engaged with the person replied to. X prefixes a reply with every name in the
//   thread, so those leading names are not mentions; a name later in the text is.
// - a repost: they amplified the original author. Names inside the original are that author's.
// - a quote: they engaged with the quoted author, plus anyone they name.
// - any other post: everyone they name.
// Each post counts a person at most once per kind, and never the author themselves.

export type XEngagementKind = "reply" | "mention" | "quote" | "repost"

export interface XEngagement {
  to_user_id: string
  /** Lowercased, when X expanded the user; null otherwise. */
  to_username: string | null
  kind: XEngagementKind
  count: number
  first_at: string
  last_at: string
}

export interface XProfile {
  id: string
  username: string
  name: string | null
  bio: string | null
  followers: number | null
  protected: boolean
  /** The organisation on the account's affiliate badge. key: what two people's badges match on. */
  affiliation: { name: string; key: string } | null
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null)
const list = (v: unknown) => (Array.isArray(v) ? v : [])

function need(o: Obj, key: string, where: string): string {
  const v = o[key]
  if (typeof v !== "string" || !v) throw new Error(`invalid X response: ${where}.${key} must be non-empty text`)
  return v
}

export function engagementsFromTimeline(authorId: string, pages: unknown[]): XEngagement[] {
  const rows = new Map<string, XEngagement>()
  const add = (to: string, username: string | null, kind: XEngagementKind, at: string) => {
    if (to === authorId) return
    const key = `${to} ${kind}`
    const row = rows.get(key)
    if (!row) return void rows.set(key, { to_user_id: to, to_username: username, kind, count: 1, first_at: at, last_at: at })
    row.count++
    row.to_username ??= username
    if (at < row.first_at) row.first_at = at
    if (at > row.last_at) row.last_at = at
  }

  pages.forEach((page, p) => {
    if (!isObj(page)) throw new Error(`invalid X response: pages[${p}] must be an object`)
    const includes = isObj(page.includes) ? page.includes : {}
    const usernames = new Map<string, string>()
    for (const u of list(includes.users)) if (isObj(u) && typeof u.id === "string" && typeof u.username === "string") usernames.set(u.id, u.username.toLowerCase())
    const authors = new Map<string, string>()
    for (const t of list(includes.tweets)) if (isObj(t) && typeof t.id === "string" && typeof t.author_id === "string") authors.set(t.id, t.author_id)

    list(page.data).forEach((post, i) => {
      const where = `pages[${p}].data[${i}]`
      if (!isObj(post)) throw new Error(`invalid X response: ${where} must be an object`)
      need(post, "id", where)
      const created = Date.parse(need(post, "created_at", where))
      if (Number.isNaN(created)) throw new Error(`invalid X response: ${where}.created_at is not a date`)
      const at = new Date(created).toISOString()
      const body = typeof post.text === "string" ? post.text : ""
      const refs = list(post.referenced_tweets).filter(isObj)
      const ref = (type: string) => {
        const r = refs.find((x) => x.type === type)
        return typeof r?.id === "string" ? authors.get(r.id) ?? null : null
      }
      const person = (id: string, kind: XEngagementKind) => add(id, usernames.get(id) ?? null, kind, at)

      if (refs.some((x) => x.type === "retweeted")) {
        const original = ref("retweeted")
        if (original) person(original, "repost")
        return
      }
      const counted = new Set<string>()
      const replyTo = typeof post.in_reply_to_user_id === "string" ? post.in_reply_to_user_id : null
      if (replyTo) { person(replyTo, "reply"); counted.add(replyTo) }
      const quoted = ref("quoted")
      if (quoted) { person(quoted, "quote"); counted.add(quoted) }

      // The names X put in front of a reply: "@a @b text" → the first two.
      const lead = replyTo ? (body.match(/^(?:@\w+\s+)+/)?.[0].length ?? 0) : 0
      const entities = isObj(post.entities) ? post.entities : {}
      for (const m of list(entities.mentions)) {
        if (!isObj(m) || typeof m.id !== "string" || counted.has(m.id)) continue
        if (typeof m.start === "number" && m.start < lead) continue
        counted.add(m.id)
        add(m.id, usernames.get(m.id) ?? text(m.username)?.toLowerCase() ?? null, "mention", at)
      }
    })
  })
  return [...rows.values()]
}

export function profilesFromLookup(body: unknown): { profiles: XProfile[]; missing: string[] } {
  if (!isObj(body)) throw new Error("invalid X response: user lookup must be an object")
  const profiles = list(body.data).map((u, i): XProfile => {
    const where = `data[${i}]`
    if (!isObj(u)) throw new Error(`invalid X response: ${where} must be an object`)
    const metrics = isObj(u.public_metrics) ? u.public_metrics : {}
    const badge = isObj(u.affiliation) ? u.affiliation : null
    const orgName = text(badge?.description)
    const orgId = list(badge?.user_id).find((x): x is string => typeof x === "string" && /^\d+$/.test(x))
    return {
      id: need(u, "id", where),
      username: need(u, "username", where).toLowerCase(),
      name: text(u.name),
      bio: text(u.description),
      followers: typeof metrics.followers_count === "number" ? metrics.followers_count : null,
      protected: u.protected === true,
      affiliation: orgName && orgId ? { name: orgName, key: `x:${orgId}` } : null,
    }
  })
  const missing = list(body.errors).flatMap((e) => (isObj(e) && typeof e.value === "string" ? [e.value] : []))
  return { profiles, missing }
}
