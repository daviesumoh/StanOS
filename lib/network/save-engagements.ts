import type postgres from "postgres"
import { limitStatements } from "@/lib/db/client"
import type { XEngagement, XEngagementKind, XProfile } from "@/lib/ingest/x-posts"
import { lockPeople } from "@/lib/network/save-import"

/** Where an XActivity came from: recorded on every row and field it fills. */
export type XSource = "x_api" | "socialcrawl" | "apify"
const SOURCES: XSource[] = ["x_api", "socialcrawl", "apify"]

/** X profiles from one lookup, and the engagement read from each account's recent posts. */
export type XActivity = {
  source: XSource
  profiles: XProfile[]
  /** Keyed by the author's X user id. Only accounts whose posts were read: their old rows are replaced. */
  engagements: Array<{ from_user_id: string; posts: number; rows: XEngagement[] }>
}

export type XActivitySummary = {
  /** Profiles whose username or X id is a handle we have. */
  profiles_matched: number
  /** X ids left unset because another handle already holds that id (a renamed account). */
  ids_conflicting: number
  bios_added: number
  affiliations: number
  engagements_saved: number
  /** Engagement with accounts that aren't people in the database: not saved. */
  engagements_unknown_target: number
  /** Authors that aren't people in the database: their posts were read for nothing. */
  unknown_authors: number
}

const KINDS: XEngagementKind[] = ["reply", "mention", "quote", "repost"]
const MAX_PROFILES = 1000
const MAX_ROWS = 50_000

/**
 * Saves what X says about accounts we already have. Profiles fill each handle's X id and
 * follower count, and the person's bio and name where they have none, recording the source in
 * people.field_sources; the affiliate badge replaces the person's earlier one from the same source. Engagement is saved only between two known people,
 * and replaces what was saved from that author before: count is what the latest posts read show.
 * Takes the people lock and statement timeout, like saveImport.
 */
export async function saveXActivity(sql: postgres.Sql | postgres.TransactionSql, activity: XActivity): Promise<XActivitySummary> {
  validate(activity)
  const run = (tx: postgres.TransactionSql) => save(tx, activity)
  return "savepoint" in sql ? sql.savepoint(run) : sql.begin(run)
}

function validate(a: XActivity) {
  if (!SOURCES.includes(a.source)) throw new Error(`invalid X activity: source must be one of ${SOURCES.join(", ")}`)
  if (a.profiles.length > MAX_PROFILES) throw new Error(`invalid X activity: profiles has more than ${MAX_PROFILES} entries`)
  a.profiles.forEach((p, i) => {
    if (!/^\d+$/.test(p.id)) throw new Error(`invalid X activity: profiles[${i}].id must be an X user id`)
    if (!/^\w{1,15}$/.test(p.username) || p.username !== p.username.toLowerCase()) throw new Error(`invalid X activity: profiles[${i}].username must be a lowercase X username`)
    if (p.followers != null && !(Number.isInteger(p.followers) && p.followers >= 0)) throw new Error(`invalid X activity: profiles[${i}].followers must be a count`)
  })
  let total = 0
  a.engagements.forEach((e, i) => {
    if (!/^\d+$/.test(e.from_user_id)) throw new Error(`invalid X activity: engagements[${i}].from_user_id must be an X user id`)
    if (!(Number.isInteger(e.posts) && e.posts >= 0)) throw new Error(`invalid X activity: engagements[${i}].posts must be a count`)
    e.rows.forEach((r, j) => {
      const where = `engagements[${i}].rows[${j}]`
      if (!/^\d+$/.test(r.to_user_id)) throw new Error(`invalid X activity: ${where}.to_user_id must be an X user id`)
      if (!KINDS.includes(r.kind)) throw new Error(`invalid X activity: ${where}.kind must be one of ${KINDS.join(", ")}`)
      if (!(Number.isInteger(r.count) && r.count > 0)) throw new Error(`invalid X activity: ${where}.count must be a positive whole number`)
      if (Number.isNaN(Date.parse(r.first_at)) || Number.isNaN(Date.parse(r.last_at)) || r.first_at > r.last_at) throw new Error(`invalid X activity: ${where} dates must be in order`)
    })
    total += e.rows.length
  })
  if (total > MAX_ROWS) throw new Error(`invalid X activity: more than ${MAX_ROWS} engagement rows`)
}

async function save(tx: postgres.TransactionSql, a: XActivity): Promise<XActivitySummary> {
  await limitStatements(tx)
  await lockPeople(tx)
  const profiles = a.profiles.map((p) => ({ id: p.id, username: p.username, name: p.name, bio: p.bio, followers: p.followers }))

  // A handle matches by X id; by username only while it has no id, since X hands a freed username
  // to new accounts and a handle with another id is someone else.
  const matched = await tx<{ x_id: string; handle: string; person_id: string; had_id: string | null }[]>`
    select distinct on (p.id) p.id as x_id, h.handle, h.person_id, h.platform_user_id as had_id
    from jsonb_to_recordset(${tx.json(profiles)}) as p (id text, username text)
    join handles h on h.platform = 'x' and (h.platform_user_id = p.id or (h.handle = p.username and h.platform_user_id is null))
    order by p.id, (h.platform_user_id = p.id) desc nulls last`

  const [ids] = await tx<{ set: number; conflicting: number }[]>`
    with m as (
      select m.handle, m.x_id from jsonb_to_recordset(${tx.json(matched)}) as m (handle text, x_id text, had_id text)
      where m.had_id is null
    ), updated as (
      update handles h set platform_user_id = m.x_id, updated_at = now()
      from m
      where h.platform = 'x' and h.handle = m.handle
        and not exists (select 1 from handles o where o.platform = 'x' and o.platform_user_id = m.x_id)
      returning h.handle
    )
    select (select count(*)::int from updated) as set, (select count(*)::int from m) - (select count(*)::int from updated) as conflicting`
  await tx`
    update handles h set followers = coalesce(p.followers, h.followers), profile_read_at = now()
    from jsonb_to_recordset(${tx.json(profiles)}) as p (id text, followers int)
    where h.platform = 'x' and h.platform_user_id = p.id`
  const filled = (field: string) => tx`field_sources || jsonb_build_object(${field}::text, jsonb_build_object('source', ${a.source}::text, 'at', now()))`
  const bios = await tx`
    update people pe set bio = p.bio, field_sources = ${filled("bio")}
    from jsonb_to_recordset(${tx.json(profiles)}) as p (id text, bio text)
    join handles h on h.platform = 'x' and h.platform_user_id = p.id
    where pe.id = h.person_id and coalesce(pe.bio, '') = '' and p.bio is not null
    returning pe.id`
  await tx`
    update people pe set name = p.name, field_sources = ${filled("name")}
    from jsonb_to_recordset(${tx.json(profiles)}) as p (id text, name text)
    join handles h on h.platform = 'x' and h.platform_user_id = p.id
    where pe.id = h.person_id and pe.name is null and p.name is not null`

  const personOf = new Map(matched.map((m) => [m.x_id, m.person_id]))
  const badges = a.profiles.flatMap((p) => (p.affiliation && personOf.has(p.id)
    ? [{ person_id: personOf.get(p.id)!, name: p.affiliation.name, key: p.affiliation.key }]
    : []))
  const people = [...new Set(a.profiles.flatMap((p) => (personOf.has(p.id) ? [personOf.get(p.id)!] : [])))]
  await tx`
    delete from affiliations a
    where a.source = ${a.source} and a.user_id is null and a.person_id = any(${people}::uuid[])
      and not exists (select 1 from jsonb_to_recordset(${tx.json(badges)}) as b (person_id uuid, key text) where b.person_id = a.person_id and b.key = a.key)`
  if (badges.length) {
    await tx`
      insert into affiliations (person_id, kind, name, key, source)
      select person_id, 'organization', name, key, ${a.source} from jsonb_to_recordset(${tx.json(badges)}) as b (person_id uuid, name text, key text)
      on conflict (person_id, kind, key, source) where user_id is null do update set name = excluded.name, updated_at = now()`
  }

  // Both ends of an engagement by X id, then by username for handles saved without one.
  const ends = [...new Map(a.engagements.flatMap((e) => [
    [e.from_user_id, { id: e.from_user_id, username: a.profiles.find((p) => p.id === e.from_user_id)?.username ?? null }] as const,
    ...e.rows.map((r) => [r.to_user_id, { id: r.to_user_id, username: r.to_username }] as const),
  ])).values()]
  const resolved = await tx<{ id: string; person_id: string }[]>`
    select distinct on (e.id) e.id, h.person_id
    from jsonb_to_recordset(${tx.json(ends)}) as e (id text, username text)
    join handles h on h.platform = 'x' and (h.platform_user_id = e.id or (h.handle = e.username and h.platform_user_id is null))
    order by e.id, (h.platform_user_id = e.id) desc nulls last`
  const person = new Map(resolved.map((r) => [r.id, r.person_id]))

  let unknownTarget = 0, unknownAuthors = 0
  const authors: string[] = []
  const reads: { person_id: string; posts: number }[] = []
  const rows = new Map<string, { from: string; to: string; kind: string; count: number; first_at: string; last_at: string }>()
  for (const e of a.engagements) {
    const from = person.get(e.from_user_id)
    if (!from) { unknownAuthors++; continue }
    authors.push(from)
    reads.push({ person_id: from, posts: e.posts })
    for (const r of e.rows) {
      const to = person.get(r.to_user_id)
      if (!to) { unknownTarget++; continue }
      if (to === from) continue
      // Two X accounts of one person reaching the same target: keep the sum and the widest dates.
      const k = `${from} ${to} ${r.kind}`
      const prev = rows.get(k)
      rows.set(k, prev
        ? { ...prev, count: prev.count + r.count, first_at: r.first_at < prev.first_at ? r.first_at : prev.first_at, last_at: r.last_at > prev.last_at ? r.last_at : prev.last_at }
        : { from, to, kind: r.kind, count: r.count, first_at: r.first_at, last_at: r.last_at })
    }
  }
  const saved = [...rows.values()]
  await tx`
    delete from engagements g
    where g.platform = 'x' and g.source = ${a.source} and g.from_person_id = any(${authors}::uuid[])
      and not exists (select 1 from jsonb_to_recordset(${tx.json(saved)}) as r ("from" uuid, "to" uuid, kind text)
                      where r."from" = g.from_person_id and r."to" = g.to_person_id and r.kind = g.kind)`
  if (saved.length) {
    await tx`
      insert into engagements (from_person_id, to_person_id, platform, kind, count, first_at, last_at, source)
      select "from", "to", 'x', kind, count, first_at, last_at, ${a.source}
      from jsonb_to_recordset(${tx.json(saved)}) as r ("from" uuid, "to" uuid, kind text, count int, first_at timestamptz, last_at timestamptz)
      on conflict (from_person_id, to_person_id, platform, kind) do update
        set count = excluded.count, first_at = excluded.first_at, last_at = excluded.last_at, source = excluded.source, fetched_at = now()`
  }

  if (reads.length) {
    await tx`
      insert into post_scrapes (person_id, platform, scraped_at, posts, source)
      select person_id, 'x', now(), max(posts), ${a.source} from jsonb_to_recordset(${tx.json(reads)}) as r (person_id uuid, posts int) group by person_id
      on conflict (person_id, platform) do update set scraped_at = excluded.scraped_at, posts = excluded.posts, source = excluded.source`
  }

  return {
    profiles_matched: matched.length,
    ids_conflicting: ids.conflicting,
    bios_added: bios.length,
    affiliations: badges.length,
    engagements_saved: saved.length,
    engagements_unknown_target: unknownTarget,
    unknown_authors: unknownAuthors,
  }
}

export type StaleXHandle = {
  handle: string
  person_id: string
  /** Known when an earlier lookup saved it; then posts can be read without a lookup. */
  x_id: string | null
  /** The profile hasn't been read within the window (or ever). */
  profile: boolean
  /** The person's posts haven't been read within the window (or ever). */
  posts: boolean
}

/**
 * X handles with anything to refresh: a profile or posts not read in the last `days` days. Never
 * read first, then oldest first, so a limited run covers the most out-of-date accounts.
 */
export async function staleXHandles(sql: postgres.Sql | postgres.TransactionSql, o: { days: number; limit?: number }): Promise<StaleXHandle[]> {
  if (!Number.isInteger(o.days) || o.days < 1) throw new Error("days must be a whole number of at least 1")
  const limit = Math.min(Math.max(o.limit ?? 10_000, 1), 10_000)
  const rows = await sql<StaleXHandle[]>`
    select h.handle, h.person_id, h.platform_user_id as x_id,
           coalesce(h.profile_read_at < now() - make_interval(days => ${o.days}), true) as profile,
           coalesce(s.scraped_at < now() - make_interval(days => ${o.days}), true) as posts
    from handles h
    left join post_scrapes s on s.person_id = h.person_id and s.platform = 'x'
    where h.platform = 'x'
      and (coalesce(h.profile_read_at < now() - make_interval(days => ${o.days}), true)
           or coalesce(s.scraped_at < now() - make_interval(days => ${o.days}), true))
    order by (h.profile_read_at is null or s.scraped_at is null) desc, least(h.profile_read_at, s.scraped_at), h.handle
    limit ${limit}`
  return [...rows]
}

/**
 * Batches of about `size` handles in which one person's handles are never split: saving a batch
 * replaces each of its people's engagement whole, so a person's other account in a later batch
 * would wipe what this one saved. A person with more handles than `size` gets a batch of their own.
 */
export function batchByPerson<T extends { person_id: string }>(items: T[], size: number): T[][] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const g = groups.get(item.person_id)
    if (g) g.push(item); else groups.set(item.person_id, [item])
  }
  const batches: T[][] = []
  let current: T[] = []
  for (const g of groups.values()) {
    if (current.length && current.length + g.length > size) { batches.push(current); current = [] }
    current.push(...g)
  }
  if (current.length) batches.push(current)
  return batches
}

/**
 * X ids already known from elsewhere (a cached following list) for handles that have none. Only
 * the id: the profile still counts as unread. A handle whose id is set already is left as it is,
 * and an id another handle holds is never given to a second one.
 */
export async function saveXIds(sql: postgres.Sql | postgres.TransactionSql, ids: Array<{ handle: string; x_id: string }>): Promise<{ set: number; already: number; conflicting: number; unknown: number }> {
  if (ids.length > 10_000) throw new Error("invalid X ids: more than 10000 entries")
  ids.forEach((r, i) => {
    if (typeof r.handle !== "string" || !/^\w{1,15}$/.test(r.handle) || r.handle !== r.handle.toLowerCase()) throw new Error(`invalid X ids: ids[${i}].handle must be a lowercase X username`)
    if (typeof r.x_id !== "string" || !/^\d+$/.test(r.x_id)) throw new Error(`invalid X ids: ids[${i}].x_id must be an X user id`)
  })
  const run = async (tx: postgres.TransactionSql) => {
    await limitStatements(tx)
    await lockPeople(tx)
    const [counts] = await tx<{ set: number; already: number; conflicting: number; unknown: number }[]>`
      with r as (
        select distinct on (handle) handle, x_id from jsonb_to_recordset(${tx.json(ids)}) as r (handle text, x_id text)
      ), known as (
        select r.handle, r.x_id, h.platform_user_id from r join handles h on h.platform = 'x' and h.handle = r.handle
      ), claim as (
        -- One handle per id: a renamed account can appear under its old and new name in one call.
        select distinct on (x_id) handle, x_id from known where platform_user_id is null order by x_id, handle
      ), updated as (
        update handles h set platform_user_id = k.x_id, updated_at = now()
        from claim k
        where h.platform = 'x' and h.handle = k.handle
          and not exists (select 1 from handles o where o.platform = 'x' and o.platform_user_id = k.x_id)
        returning h.handle
      )
      select (select count(*)::int from updated) as set,
             (select count(*)::int from known where platform_user_id is not null) as already,
             (select count(*)::int from known where platform_user_id is null) - (select count(*)::int from updated) as conflicting,
             (select count(*)::int from r) - (select count(*)::int from known) as unknown`
    return counts
  }
  return "savepoint" in sql ? sql.savepoint(run) : sql.begin(run)
}
