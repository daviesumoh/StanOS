import { randomUUID } from "node:crypto"
import type postgres from "postgres"
import { limitStatements } from "@/lib/db/client"
import { EMAIL, PHONE, userColumn } from "@/lib/db/user-address"
import type { Platform, Source } from "@/lib/ingest/types.ts"
import { handle as cleanHandle } from "@/lib/ingest/util.ts"

/** One user's `npm run ingest` output (lib/ingest/network.ts), after parseImport. */
export type NetworkImport = {
  user: { id: string; person_id: string; phone: string; name: string | null }
  people: Array<{ id: string; name: string | null; bio: string | null; city: string | null; org: string | null; role: string | null }>
  handles: Array<{ platform: string; handle: string; person_id: string; url: string | null }>
  connections: Array<{
    person_id: string
    i_follow: boolean
    follows_me: boolean
    dm_count: number
    last_dm_at: string | null
    comment_count: number
    like_count: number
    met_count: number
    last_met_at: string | null
    email_count: number
    last_email_at: string | null
    phone: string | null
    sources: string[]
    /** Private to the user: what they talk about with this person (tags only) and how they know them. */
    topics: string[]
    label: string | null
    /** Private to the user, like phone: the contact's addresses from their contacts or mail. */
    emails: string[]
  }>
}

export type ImportSummary = {
  user_id: string
  user_created: boolean
  people_created: number
  people_matched: number
  /** People whose handles or phones belong to two existing people; attached to the first. */
  people_unmerged: number
  handles_added: number
  connections: number
  follows: number
  /** Incoming person ids saved as an existing person with another id: incoming id -> saved id. */
  remapped: Record<string, string>
}

// The same lists as the schema's check constraints; tests/db/save-import.test.ts compares them.
export const HANDLE_PLATFORMS: Platform[] = [
  "instagram", "x", "linkedin", "tiktok", "facebook", "snapchat", "telegram", "whatsapp",
  "discord", "bluesky", "github", "mastodon", "youtube", "threads", "luma",
]
// The scrapers (SocialCrawl, Apify) write ig_scrape; the X API writes x_scrape. Ingest never does.
type ScrapeSource = "ig_scrape" | "x_scrape"
// Written by the live app: contacts shared by text, and people the user messages in iMessage.
type TextSource = "phone_contacts" | "imessage"
export const CONNECTION_SOURCES: Array<Source | ScrapeSource | TextSource> = [
  "ig_scrape", "x_scrape", "ig_export", "linkedin", "contacts", "manual", "fb_export", "calendar", "gmail", "x_export",
  "tiktok_export", "snapchat_export", "telegram_export", "whatsapp_export", "discord_export",
  "bluesky", "github", "mastodon", "event", "screenshot", "browser", "phone_contacts", "imessage",
]
/** Sources that read the user's own contacts or messages: the only ones that can bring an email or phone. */
export const CONTACT_SOURCES: string[] = ["contacts", "phone_contacts", "gmail", "calendar", "linkedin", "imessage"]

// The import says that the user follows someone, not on which platform. The follow is stored
// on every platform its sources name, so a complete following list from one platform can't
// delete a follow that came from another.
const FOLLOW_PLATFORM: Array<[source: string, platform: string]> = [
  ["ig_scrape", "instagram"], ["ig_export", "instagram"], ["x_scrape", "x"], ["x_export", "x"], ["tiktok_export", "tiktok"], ["linkedin", "linkedin"],
  ["bluesky", "bluesky"], ["github", "github"], ["mastodon", "mastodon"],
]

/** connections.topics holds at most this many; the live app keeps the first six too. */
export const MAX_TOPICS = 6
/** The longest topic and label the live app writes (app/api/admin/ties). */
export const MAX_TOPIC_LENGTH = 40
export const MAX_LABEL_LENGTH = 30
/** connections.emails holds at most this many addresses. */
export const MAX_EMAILS = 10
export { EMAIL, PHONE }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Checks an import file's shape; the error names the first bad field. */
export function parseImport(value: unknown): NetworkImport {
  const fail = (field: string, why: string): never => {
    throw new Error(`invalid import: ${field} ${why}`)
  }
  const obj = (v: unknown, field: string) =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(field, "must be an object")
  const list = (v: unknown, field: string) => (Array.isArray(v) ? v : fail(field, "must be an array"))
  const text = (v: unknown, field: string) => (v == null ? null : typeof v === "string" ? v : fail(field, "must be text or null"))
  const uuid = (v: unknown, field: string) => (typeof v === "string" && UUID.test(v) ? v : fail(field, "must be a uuid"))
  const bool = (v: unknown, field: string) => (v == null ? false : typeof v === "boolean" ? v : fail(field, "must be true or false"))
  const count = (v: unknown, field: string) =>
    v == null ? 0 : Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(field, "must be a whole number, 0 or more")
  const time = (v: unknown, field: string) =>
    v == null ? null : typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : fail(field, "must be a date or null")
  const phone = (v: unknown, field: string) => (v == null ? null : typeof v === "string" && PHONE.test(v) ? v : fail(field, "must be an E.164 number"))
  const topics = (v: unknown, field: string) => {
    if (v == null) return []
    const tags = list(v, field).map((t, i) =>
      typeof t === "string" && t.trim().length >= 1 && t.trim().length <= MAX_TOPIC_LENGTH ? t.trim() : fail(`${field}[${i}]`, `must be text of 1 to ${MAX_TOPIC_LENGTH} characters`))
    const unique = [...new Set(tags)]
    return unique.length <= MAX_TOPICS ? unique : fail(field, `must hold at most ${MAX_TOPICS} topics`)
  }
  const emails = (v: unknown, field: string) => {
    if (v == null) return []
    const all = list(v, field).map((e, i) => {
      const a = typeof e === "string" ? e.trim().toLowerCase() : ""
      return EMAIL.test(a) ? a : fail(`${field}[${i}]`, "must be an email address")
    })
    const unique = [...new Set(all)]
    return unique.length <= MAX_EMAILS ? unique : fail(field, `must hold at most ${MAX_EMAILS} addresses`)
  }
  const label = (v: unknown, field: string) => {
    const l = text(v, field)?.trim()
    return !l ? null : l.length <= MAX_LABEL_LENGTH ? l : fail(field, `must be at most ${MAX_LABEL_LENGTH} characters`)
  }

  const root = obj(value, "file")
  const users = list(root.users, "users")
  if (users.length !== 1) fail("users", "must hold exactly the one user the import belongs to")
  const u = obj(users[0], "users[0]")
  const user = {
    id: uuid(u.id, "users[0].id"),
    person_id: uuid(u.person_id, "users[0].person_id"),
    // A number, an Apple ID email, "x:<id>" or "web:<token>": how StanOS reaches them (users columns).
    phone: typeof u.phone === "string" && userColumn(u.phone) ? u.phone : fail("users[0].phone", "must be a phone, an Apple ID email, x:<id> or web:<token>"),
    name: text(u.name, "users[0].name"),
  }

  const people = list(root.people, "people").map((v, i) => {
    const p = obj(v, `people[${i}]`)
    const f = (k: string) => text(p[k], `people[${i}].${k}`)
    return { id: uuid(p.id, `people[${i}].id`), name: f("name"), bio: f("bio"), city: f("city"), org: f("org"), role: f("role") }
  })
  const ids = new Set<string>()
  for (const [i, p] of people.entries()) {
    if (ids.has(p.id)) fail(`people[${i}].id`, "is listed twice")
    ids.add(p.id)
  }
  if (!ids.has(user.person_id)) fail("users[0].person_id", "must be one of people")
  const known = (v: unknown, field: string) => (ids.has(uuid(v, field)) ? (v as string) : fail(field, "must be one of people"))

  const owners = new Map<string, string>()
  const handles = list(root.handles, "handles").map((v, i) => {
    const h = obj(v, `handles[${i}]`)
    const platform = typeof h.platform === "string" && HANDLE_PLATFORMS.includes(h.platform as Platform) ? h.platform : fail(`handles[${i}].platform`, "is not a known platform")
    const handle = (typeof h.handle === "string" && cleanHandle(h.handle)) || fail(`handles[${i}].handle`, "must be non-empty text")
    const person_id = known(h.person_id, `handles[${i}].person_id`)
    // Saved as two people, the second would lose the handle and be left with nothing to match on.
    const owner = owners.get(key(platform, handle))
    if (owner && owner !== person_id) fail(`handles[${i}]`, `gives ${key(platform, handle)} to a second person`)
    owners.set(key(platform, handle), person_id)
    return { platform, handle, person_id, url: text(h.url, `handles[${i}].url`) }
  })

  const connections = list(root.connections, "connections").map((v, i) => {
    const c = obj(v, `connections[${i}]`)
    const at = (k: string) => `connections[${i}].${k}`
    if (c.user_id !== user.id) fail(at("user_id"), "must be users[0].id: an import holds one user's connections")
    const sources = list(c.sources, at("sources"))
    if (!sources.length) fail(at("sources"), "must not be empty")
    for (const s of sources) if (typeof s !== "string" || !CONNECTION_SOURCES.includes(s as Source | ScrapeSource | TextSource)) fail(at("sources"), `has an unknown source: ${String(s)}`)
    return {
      person_id: known(c.person_id, at("person_id")),
      i_follow: bool(c.i_follow, at("i_follow")),
      follows_me: bool(c.follows_me, at("follows_me")),
      dm_count: count(c.dm_count, at("dm_count")),
      last_dm_at: time(c.last_dm_at, at("last_dm_at")),
      comment_count: count(c.comment_count, at("comment_count")),
      like_count: count(c.like_count, at("like_count")),
      met_count: count(c.met_count, at("met_count")),
      last_met_at: time(c.last_met_at, at("last_met_at")),
      email_count: count(c.email_count, at("email_count")),
      last_email_at: time(c.last_email_at, at("last_email_at")),
      phone: phone(c.phone, at("phone")),
      sources: sources as string[],
      topics: topics(c.topics, at("topics")),
      label: label(c.label, at("label")),
      emails: emails(c.emails, at("emails")),
    }
  })

  // toNetwork writes the user's follows as connection flags; a separate list would be ambiguous.
  if (root.follows != null && list(root.follows, "follows").length) fail("follows", "must be empty: follows come from connections")
  return { user, people, handles, connections }
}

/**
 * Saves one user's import in a single transaction. People are matched to existing rows by
 * id, then handle, then phone (a StanOS user's, then one of this user's own contacts), as
 * the in-memory network merges them. Two existing people are never merged: a person whose
 * keys point at both is attached to the first and counted in people_unmerged. Existing names and bios are
 * kept; the import only fills gaps. Re-saving the same file changes nothing but timestamps.
 * Given a transaction, it saves in a savepoint, but the people lock and the 5 second statement
 * timeout last until that whole transaction ends.
 */
export async function saveImport(sql: postgres.Sql | postgres.TransactionSql, file: NetworkImport): Promise<ImportSummary> {
  const run = (tx: postgres.TransactionSql) => save(tx, file)
  return "savepoint" in sql ? sql.savepoint(run) : sql.begin(run)
}

const key = (platform: string, handle: string) => `${platform}:${handle}`
const later = (a: string | null, b: string | null) => (a && b ? (Date.parse(a) >= Date.parse(b) ? a : b) : a ?? b)

// One lock for every writer that can create people: two saves naming the same new handle would
// otherwise each create a person for it. Waiting for it counts toward the statement timeout, so
// a save queued behind a long one fails with 57014 and the caller can retry.
const lockPeople = (tx: postgres.TransactionSql) => tx`select pg_advisory_xact_lock(hashtext('stanos:save_import'))`

async function save(tx: postgres.TransactionSql, file: NetworkImport): Promise<ImportSummary> {
  await limitStatements(tx)
  await lockPeople(tx)

  const reach = userColumn(file.user.phone)!
  const phones = [...new Set([...(reach.column === "phone" ? [reach.value] : []), ...file.connections.flatMap((c) => (c.phone ? [c.phone] : []))])]
  const [existingUser] = await tx<{ id: string; person_id: string }[]>`
    select id, person_id from users where ${tx(reach.column)} = ${reach.value}`
  const handleOwners = await tx<{ platform: string; handle: string; person_id: string }[]>`
    select h.platform, h.handle, h.person_id
    from handles h
    join unnest(${file.handles.map((h) => h.platform)}::text[], ${file.handles.map((h) => h.handle)}::text[]) as k (platform, handle)
      on h.platform = k.platform and h.handle = k.handle`
  const phoneOwners = await tx<{ phone: string; person_id: string; is_user: boolean }[]>`
    select phone, person_id, true as is_user from users where phone = any(${phones}::text[])
    union all
    -- Only this user's own contacts: another user's card ties a number to handles only they
    -- know about. A phone saved against two different people says nothing about either.
    select phone, min(person_id::text)::uuid, false from connections
    where user_id = ${existingUser?.id ?? file.user.id} and phone = any(${phones}::text[])
    group by phone having count(distinct person_id) = 1`
  const existingIds = new Set(
    (await tx<{ id: string }[]>`
      select id from people where id = any(${file.people.map((p) => p.id)}::uuid[])`).map((r) => r.id),
  )

  const byHandle = new Map(handleOwners.map((h) => [key(h.platform, h.handle), h.person_id]))
  const userByPhone = new Map(phoneOwners.filter((p) => p.is_user).map((p) => [p.phone, p.person_id]))
  const contactByPhone = new Map(phoneOwners.filter((p) => !p.is_user).map((p) => [p.phone, p.person_id]))
  const handlesOf = Map.groupBy(file.handles, (h) => h.person_id)
  const phonesOf = Map.groupBy(file.connections.filter((c) => c.phone), (c) => c.person_id)

  // Incoming person id -> the person row it will be saved as.
  const resolved = new Map<string, string>()
  let unmerged = 0
  for (const p of file.people) {
    const candidates: string[] =
      p.id === file.user.person_id && existingUser
        ? [existingUser.person_id]
        : [
            ...(existingIds.has(p.id) ? [p.id] : []),
            ...(handlesOf.get(p.id) ?? []).flatMap((h) => byHandle.get(key(h.platform, h.handle)) ?? []),
            ...(phonesOf.get(p.id) ?? []).flatMap((c) => userByPhone.get(c.phone!) ?? []),
            ...(phonesOf.get(p.id) ?? []).flatMap((c) => contactByPhone.get(c.phone!) ?? []),
          ]
    const distinct = [...new Set(candidates)]
    resolved.set(p.id, distinct[0] ?? p.id)
    if (distinct.length > 1) unmerged++
  }

  const me = resolved.get(file.user.person_id)!
  if (!existingUser) {
    const others = await tx<{ id: string; person_id: string }[]>`
      select id, person_id from users where person_id = ${me} or id = ${file.user.id}`
    if (others.some((u) => u.person_id === me)) throw new Error("invalid import: users[0] matches a person who is already a StanOS user with another phone")
    if (others.length) throw new Error("invalid import: users[0].id belongs to another StanOS user")
  }

  const created: NetworkImport["people"] = []
  const matched: NetworkImport["people"] = []
  for (const p of file.people) (resolved.get(p.id) === p.id && !existingIds.has(p.id) ? created : matched).push(p)
  if (created.length) {
    await tx`
      insert into people (id, name, bio, city, org, role, refreshed_at)
      select id, name, bio, city, org, role, now()
      from jsonb_to_recordset(${tx.json(created)})
        as r (id uuid, name text, bio text, city text, org text, role text)`
  }
  if (matched.length) {
    // Several of the file's rows can be one existing person; each fills what the others left empty.
    const fills = new Map<string, NetworkImport["people"][number]>()
    for (const p of matched) {
      const id = resolved.get(p.id)!
      const prev = fills.get(id)
      fills.set(id, prev
        ? { id, name: prev.name ?? p.name, bio: prev.bio ?? p.bio, city: prev.city ?? p.city, org: prev.org ?? p.org, role: prev.role ?? p.role }
        : { ...p, id })
    }
    await tx`
      update people p
         set name = coalesce(p.name, r.name), bio = coalesce(p.bio, r.bio), city = coalesce(p.city, r.city),
             org = coalesce(p.org, r.org), role = coalesce(p.role, r.role), refreshed_at = now()
      from jsonb_to_recordset(${tx.json([...fills.values()])}) as r (id uuid, name text, bio text, city text, org text, role text)
      where p.id = r.id`
  }

  const userId = existingUser?.id ?? file.user.id
  if (!existingUser) {
    await tx`
      insert into users (id, person_id, ${tx(reach.column)}, name) values (${userId}, ${me}, ${reach.value}, ${file.user.name})`
  } else if (file.user.name) {
    // A user created from their first text has no name yet.
    await tx`update users set name = ${file.user.name} where id = ${userId} and name is null`
  }

  const newHandles = file.handles
    .filter((h) => !byHandle.has(key(h.platform, h.handle)))
    .map((h) => ({ ...h, person_id: resolved.get(h.person_id)! }))
  const added = newHandles.length
    ? (await tx<{ platform: string }[]>`
        insert into handles (platform, handle, person_id, url)
        select platform, handle, person_id, url
        from jsonb_to_recordset(${tx.json(newHandles)}) as r (platform text, handle text, person_id uuid, url text)
        on conflict (platform, handle) do nothing
        returning platform`).length
    : 0

  // Two of the file's rows can be one person once matched: one row, flags OR'd, counts added.
  const rows = new Map<string, NetworkImport["connections"][number]>()
  for (const c of file.connections) {
    const person = resolved.get(c.person_id)!
    if (person === me) continue
    const prev = rows.get(person)
    rows.set(
      person,
      prev
        ? {
            person_id: person,
            i_follow: prev.i_follow || c.i_follow,
            follows_me: prev.follows_me || c.follows_me,
            dm_count: prev.dm_count + c.dm_count,
            last_dm_at: later(prev.last_dm_at, c.last_dm_at),
            comment_count: prev.comment_count + c.comment_count,
            like_count: prev.like_count + c.like_count,
            met_count: prev.met_count + c.met_count,
            last_met_at: later(prev.last_met_at, c.last_met_at),
            email_count: prev.email_count + c.email_count,
            last_email_at: later(prev.last_email_at, c.last_email_at),
            phone: prev.phone ?? c.phone,
            sources: [...new Set([...prev.sources, ...c.sources])].sort(),
            topics: [...new Set([...prev.topics, ...c.topics])].slice(0, MAX_TOPICS),
            label: prev.label ?? c.label,
            emails: [...new Set([...prev.emails, ...c.emails])].slice(0, MAX_EMAILS),
          }
        : { ...c, person_id: person, sources: [...new Set(c.sources)].sort() },
    )
  }
  const connections = [...rows.values()]
  if (connections.length) {
    // A saved row and a new import are two snapshots of one tie: the larger count wins.
    await tx`
      insert into connections (user_id, person_id, i_follow, follows_me, dm_count, last_dm_at, comment_count, like_count,
                               met_count, last_met_at, email_count, last_email_at, phone, sources, topics, label, emails)
      select ${userId}, person_id, i_follow, follows_me, dm_count, last_dm_at, comment_count, like_count,
             met_count, last_met_at, email_count, last_email_at, phone, sources, topics, label, emails
      from jsonb_to_recordset(${tx.json(connections)}) as r (
        person_id uuid, i_follow boolean, follows_me boolean, dm_count int, last_dm_at timestamptz, comment_count int,
        like_count int, met_count int, last_met_at timestamptz, email_count int, last_email_at timestamptz, phone text, sources text[],
        topics text[], label text, emails text[])
      on conflict (user_id, person_id) do update set
        i_follow = connections.i_follow or excluded.i_follow,
        follows_me = connections.follows_me or excluded.follows_me,
        dm_count = greatest(connections.dm_count, excluded.dm_count),
        last_dm_at = greatest(connections.last_dm_at, excluded.last_dm_at),
        comment_count = greatest(connections.comment_count, excluded.comment_count),
        like_count = greatest(connections.like_count, excluded.like_count),
        met_count = greatest(connections.met_count, excluded.met_count),
        last_met_at = greatest(connections.last_met_at, excluded.last_met_at),
        email_count = greatest(connections.email_count, excluded.email_count),
        last_email_at = greatest(connections.last_email_at, excluded.last_email_at),
        phone = coalesce(connections.phone, excluded.phone),
        sources = array(select distinct s from unnest(connections.sources || excluded.sources) s order by s),
        -- Topics and the label come from one read of the user's texts; a newer read replaces them.
        topics = case when cardinality(excluded.topics) > 0 then excluded.topics else connections.topics end,
        label = coalesce(excluded.label, connections.label),
        emails = (select coalesce(array_agg(e order by first), '{}') from (
          select e, min(o) as first from unnest(connections.emails || excluded.emails) with ordinality as x (e, o) group by e
          order by min(o) limit ${MAX_EMAILS}) kept),
        updated_at = now()`
  }

  // A connection's follow flags are merged across its sources, so the platform is unknown: the
  // follow is saved on each platform it was seen on. A complete following list from one platform
  // then removes only that platform's copy. paths_to ignores the platform, so an extra copy
  // doesn't change ranking, and that platform's own complete list clears it.
  const follows = connections.flatMap((c) => {
    const platforms = new Set(FOLLOW_PLATFORM.filter(([source]) => c.sources.includes(source)).map(([, platform]) => platform))
    return [...platforms].flatMap((platform) => [
      ...(c.i_follow ? [{ follower_id: me, followed_id: c.person_id, platform }] : []),
      ...(c.follows_me ? [{ follower_id: c.person_id, followed_id: me, platform }] : []),
    ])
  })
  if (follows.length) {
    await tx`
      insert into follows (follower_id, followed_id, platform)
      select follower_id, followed_id, platform
      from jsonb_to_recordset(${tx.json(follows)}) as r (follower_id uuid, followed_id uuid, platform text)
      on conflict (follower_id, followed_id, platform) do update set seen_at = now()`
  }

  return {
    user_id: userId,
    user_created: !existingUser,
    people_created: created.length,
    people_matched: matched.length,
    people_unmerged: unmerged,
    handles_added: added,
    connections: connections.length,
    follows: follows.length,
    remapped: Object.fromEntries([...resolved].filter(([incoming, saved]) => incoming !== saved)),
  }
}

/** Who one account follows on one platform, as a scraper or API returned it. */
export type FollowingList = {
  /** The person whose list this is. */
  owner_id: string
  platform: string
  accounts: Array<{ handle: string; name: string | null }>
  /** True when the scraper reached the end of the list, not a page or a rate limit. */
  complete: boolean
}

export type FollowingSummary = { people_created: number; follows: number; follows_removed: number }

// The platforms a following list is scraped from (following_scrapes).
export const FOLLOW_PLATFORMS = ["instagram", "x", "linkedin", "tiktok", "bluesky", "github", "mastodon", "threads"]
// The platforms the follows table keeps: those, plus follows an export upload or a card adds
// (lib/ingest/upload.ts, lib/cards/cards.ts). Ranking reads a follow on any of them.
export const FOLLOW_EDGE_PLATFORMS = [...FOLLOW_PLATFORMS, "facebook", "snapchat", "telegram", "whatsapp", "discord", "youtube", "contacts", "manual"]
// A scraper's list is capped (STANOS_APIFY_MAX_RUNS, limit 1000 per list); this bounds one call.
export const MAX_FOLLOWING = 10_000
// The connections source a scraped list stands for, per platform. Platforms without one write no connections.
const SCRAPE_SOURCE: Record<string, string> = { instagram: "ig_scrape", x: "x_scrape", bluesky: "bluesky", github: "github", mastodon: "mastodon" }

/**
 * Saves a scraped following list. Accounts are matched to people by handle, or added. A complete
 * list replaces the owner's follows on that platform, so someone they unfollowed drops out; a
 * partial list only adds. following_scrapes records the latest scrape, which paths_to reads to
 * tell "doesn't follow" from "unknown". When the owner is a user, their connections follow the
 * list too: see saveConnections. Locks and timeouts as saveImport.
 */
export async function saveFollowingList(sql: postgres.Sql | postgres.TransactionSql, list: FollowingList): Promise<FollowingSummary> {
  if (!UUID.test(list.owner_id)) throw new Error("invalid following list: owner_id must be a uuid")
  if (!FOLLOW_PLATFORMS.includes(list.platform)) throw new Error(`invalid following list: platform ${list.platform} has no follows`)
  if (list.accounts.length > MAX_FOLLOWING) throw new Error(`invalid following list: accounts has more than ${MAX_FOLLOWING} entries`)
  const accounts = new Map<string, string | null>()
  for (const [i, a] of list.accounts.entries()) {
    const handle = typeof a.handle === "string" ? cleanHandle(a.handle) : ""
    if (!handle) throw new Error(`invalid following list: accounts[${i}].handle must be non-empty text`)
    const name = typeof a.name === "string" ? a.name.trim() || null : null
    if (accounts.get(handle) == null) accounts.set(handle, name)
  }
  const run = (tx: postgres.TransactionSql) => saveFollowing(tx, list, accounts)
  return "savepoint" in sql ? sql.savepoint(run) : sql.begin(run)
}

async function saveFollowing(tx: postgres.TransactionSql, list: FollowingList, accounts: Map<string, string | null>): Promise<FollowingSummary> {
  await limitStatements(tx)
  await lockPeople(tx)
  const [owner] = await tx<{ id: string }[]>`select id from people where id = ${list.owner_id}`
  if (!owner) throw new Error("invalid following list: owner_id is not a known person")

  const handles = [...accounts.keys()]
  const known = await tx<{ handle: string; person_id: string }[]>`
    select handle, person_id from handles where platform = ${list.platform} and handle = any(${handles}::text[])`
  const personOf = new Map(known.map((h) => [h.handle, h.person_id]))

  const created = handles.filter((h) => !personOf.has(h)).map((handle) => ({ id: randomUUID(), handle, name: accounts.get(handle) }))
  if (created.length) {
    await tx`
      insert into people (id, name, refreshed_at)
      select id, name, now() from jsonb_to_recordset(${tx.json(created)}) as r (id uuid, name text)`
    await tx`
      insert into handles (platform, handle, person_id)
      select ${list.platform}, handle, id from jsonb_to_recordset(${tx.json(created)}) as r (id uuid, handle text)`
    for (const c of created) personOf.set(c.handle, c.id)
  }
  const named = known.flatMap((h) => (accounts.get(h.handle) ? [{ id: h.person_id, name: accounts.get(h.handle) }] : []))
  if (named.length) {
    await tx`
      update people p set name = r.name
      from jsonb_to_recordset(${tx.json(named)}) as r (id uuid, name text)
      where p.id = r.id and p.name is null`
  }

  const followed = [...new Set(handles.map((h) => personOf.get(h)!))].filter((id) => id !== list.owner_id)
  if (followed.length) {
    await tx`
      insert into follows (follower_id, followed_id, platform)
      select ${list.owner_id}, id, ${list.platform} from unnest(${followed}::uuid[]) as id
      on conflict (follower_id, followed_id, platform) do update set seen_at = now()`
  }
  const removed = list.complete
    ? (await tx<{ followed_id: string }[]>`
        delete from follows
        where follower_id = ${list.owner_id} and platform = ${list.platform} and followed_id <> all(${followed}::uuid[])
        returning followed_id`).map((r) => r.followed_id)
    : []
  await saveConnections(tx, list, followed, removed)
  await tx`
    insert into following_scrapes (person_id, platform, scraped_at, complete, row_count)
    values (${list.owner_id}, ${list.platform}, now(), ${list.complete}, ${followed.length})
    on conflict (person_id, platform) do update
      set scraped_at = excluded.scraped_at, complete = excluded.complete, row_count = excluded.row_count`

  return { people_created: created.length, follows: followed.length, follows_removed: removed.length }
}

/**
 * A user's own list also updates who they know. Everyone they follow gets a connection with
 * i_follow and the platform's scrape source, merged into any row they had (a phone contact keeps
 * its phone), and follows_me when a follow back is already stored. For someone they unfollowed:
 * i_follow stays true only while they still follow them on another platform; the source goes once
 * no follow is left between them on this platform either way; and the row goes once no source and
 * no follow on any platform is left. LinkedIn, TikTok and Threads lists add no source, so a row that
 * only such a follow still holds keeps the source it had. Any list, a target's too, marks the
 * connections that users it follows have to its owner as following them.
 */
async function saveConnections(tx: postgres.TransactionSql, list: FollowingList, followed: string[], removed: string[]) {
  if (followed.length) {
    await tx`
      update connections c set follows_me = true, updated_at = now()
      from users u
      where u.id = c.user_id and u.person_id = any(${followed}::uuid[]) and c.person_id = ${list.owner_id} and not c.follows_me`
  }
  const source = SCRAPE_SOURCE[list.platform]
  const [user] = source ? await tx<{ id: string }[]>`select id from users where person_id = ${list.owner_id}` : []
  if (!user) return
  if (followed.length) {
    await tx`
      insert into connections (user_id, person_id, i_follow, follows_me, sources)
      select ${user.id}, id, true,
             exists (select 1 from follows f where f.follower_id = id and f.followed_id = ${list.owner_id}),
             array[${source}]
      from unnest(${followed}::uuid[]) as id
      on conflict (user_id, person_id) do update
        set i_follow = true,
            follows_me = connections.follows_me or excluded.follows_me,
            sources = (select array_agg(distinct s order by s) from unnest(connections.sources || excluded.sources) as s),
            updated_at = now()
        where not connections.i_follow or not (${source} = any(connections.sources)) or (excluded.follows_me and not connections.follows_me)`
  }
  if (!removed.length) return
  const between = (platform: postgres.PendingQuery<postgres.Row[]>) => tx`exists (select 1 from follows f where ${platform}
    and ((f.follower_id = ${list.owner_id} and f.followed_id = c.person_id) or (f.follower_id = c.person_id and f.followed_id = ${list.owner_id})))`
  const onThisPlatform = between(tx`f.platform = ${list.platform}`)
  await tx`
    delete from connections c
    where c.user_id = ${user.id} and c.person_id = any(${removed}::uuid[]) and c.sources <@ array[${source}]::text[]
      and not ${between(tx`true`)}`
  await tx`
    update connections c
    set i_follow = exists (select 1 from follows f where f.follower_id = ${list.owner_id} and f.followed_id = c.person_id),
        sources = case when ${onThisPlatform} or c.sources <@ array[${source}]::text[] then c.sources else array_remove(c.sources, ${source}::text) end,
        updated_at = now()
    where c.user_id = ${user.id} and c.person_id = any(${removed}::uuid[])`
}
