// The live network in Postgres (issue #1, "run the live app on Postgres", stage 1). The app keeps
// reading the in-memory network in lib/tools/network-data.ts; with a database it is loaded from
// here at startup, and every change it makes is queued and saved here in order, about a second
// later and at shutdown, as the overlay file was. Each change below mirrors the in-memory
// function of the same name, so a restart reads back what the app had.

import type postgres from "postgres"
import { limitStatements } from "@/lib/db/client"
import { addressOf, userColumn, type UserIdentity } from "@/lib/db/user-address"
import { applyEach } from "@/lib/db/write-behind"
import type { Platform } from "@/lib/ingest/types.ts"
import { handle as cleanHandle } from "@/lib/ingest/util.ts"
import { cleanTie } from "@/lib/network/disk-import"
import { FOLLOW_PLATFORMS, HANDLE_PLATFORMS, MAX_EMAILS } from "@/lib/network/save-import"
import type { ConnectionWrite, NetHandle, NetPerson, Network, PersonPatch, UserWrite } from "@/lib/tools/network-data"

/**
 * One change to the network, as network-data.ts records it. A connection carries the person's
 * private email and phone handles at the time of the write: the database keeps them on the
 * user's tie, never in the shared handles table.
 */
export type NetworkOp =
  | ["person", NetPerson, NetHandle[]]
  | ["connection", ConnectionWrite & { private?: Array<{ platform: string; handle: string }> }]
  | ["follow", string, string, string]
  | ["user", UserWrite]
  | ["forget", string, string[]]
  | ["update", string, PersonPatch]

/**
 * Saves the changes in order, each in its own savepoint. A change the database refuses is
 * dropped and reported by kind and error code (never its values); any other error is thrown so
 * the caller retries the batch. Every change is idempotent, so a retried batch is safe.
 */
export async function applyNetworkOps(tx: postgres.TransactionSql, ops: NetworkOp[]) {
  await limitStatements(tx)
  // The lock saveImport takes: two writers creating the same person or handle wait their turn.
  await tx`select pg_advisory_xact_lock(hashtext('stanos:save_import'))`
  return applyEach(tx, ops, applyOne)
}

type Sql = postgres.TransactionSql

async function applyOne(sql: Sql, op: NetworkOp): Promise<void> {
  switch (op[0]) {
    case "person": return savePerson(sql, op[1], op[2])
    case "connection": return saveConnection(sql, op[1])
    case "follow": return saveFollow(sql, op[1], op[2], op[3])
    case "user": return saveUser(sql, op[1])
    case "forget": return forget(sql, op[1], op[2])
    case "update": return update(sql, op[1], op[2])
  }
}

// addPerson: a new person is added; one already saved is left as it is. Public handles name one
// account, so the first person to hold one keeps it.
async function savePerson(sql: Sql, p: NetPerson, handles: NetHandle[]) {
  const person = p as unknown as Record<string, unknown>
  await sql`
    insert into people (id, name, bio, city, org, role, refreshed_at)
    values (${p.id}, ${(person.name as string) ?? null}, ${(person.bio as string) ?? null}, ${(person.city as string) ?? null},
            ${(person.org as string) ?? null}, ${(person.role as string) ?? null}, ${(person.refreshed_at as string) ?? null})
    on conflict (id) do nothing`
  const shared = handles
    .filter((h) => HANDLE_PLATFORMS.includes(h.platform as Platform))
    .map((h) => ({ platform: h.platform, handle: cleanHandle(h.handle), url: h.url ?? null }))
    .filter((h) => h.handle)
  if (!shared.length) return
  await sql`
    insert into handles (platform, handle, person_id, url, followers)
    select platform, handle, ${p.id}, url, ${(person.followers as number) ?? null}
    from jsonb_to_recordset(${sql.json(shared)}) as r (platform text, handle text, url text)
    on conflict (platform, handle) do nothing`
}

// addConnection: flags joined, the larger count, the later date, sources and emails joined, the
// first phone kept; topics and the label replaced by a newer read that has them.
async function saveConnection(sql: Sql, c: Extract<NetworkOp, ["connection", unknown]>[1]) {
  const own = (c.private ?? []).map((h) => ({ platform: h.platform, handle: h.handle, person_id: c.person_id }))
  const tie = cleanTie({ phone: c.phone ?? null, topics: c.topics, label: c.label ?? null }, own, () => {})
  await sql`
    insert into connections (user_id, person_id, i_follow, follows_me, dm_count, last_dm_at, comment_count, like_count,
                             met_count, last_met_at, email_count, last_email_at, phone, sources, topics, label, emails)
    values (${c.user_id}, ${c.person_id}, ${Boolean(c.i_follow)}, ${Boolean(c.follows_me)}, ${c.dm_count ?? 0}, ${c.last_dm_at ?? null},
            ${c.comment_count ?? 0}, ${c.like_count ?? 0}, ${c.met_count ?? 0}, ${c.last_met_at ?? null}, ${c.email_count ?? 0},
            ${c.last_email_at ?? null}, ${tie.phone}, ${[c.source]}::text[], ${tie.topics}::text[], ${tie.label}, ${tie.emails}::text[])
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
      topics = case when cardinality(excluded.topics) > 0 then excluded.topics else connections.topics end,
      label = coalesce(excluded.label, connections.label),
      emails = (select coalesce(array_agg(e order by first), '{}') from (
        select e, min(o) as first from unnest(connections.emails || excluded.emails) with ordinality as x (e, o) group by e
        order by min(o) limit ${MAX_EMAILS}) kept),
      updated_at = now()`
}

// addFollow: once per platform. The in-memory network also holds follows on platforms the
// follows table doesn't keep (an event's guest list); those stay in memory only.
async function saveFollow(sql: Sql, follower: string, followed: string, platform: string) {
  if (follower === followed || !FOLLOW_PLATFORMS.includes(platform)) return
  await sql`
    insert into follows (follower_id, followed_id, platform) values (${follower}, ${followed}, ${platform})
    on conflict (follower_id, followed_id, platform) do nothing`
}

// addUser: the user and their person; a name given later fills in the person's, and replaces the user's.
async function saveUser(sql: Sql, u: UserWrite) {
  const reach = userColumn(u.phone)
  // Class 22, so applyEach reports it as refused rather than retrying the batch.
  if (!reach) throw Object.assign(new Error("a user's address is no phone, Apple ID email, x:<id> or web:<token>"), { code: "22023" })
  await sql`
    insert into people (id, name, refreshed_at) values (${u.person_id}, ${u.name}, now())
    on conflict (id) do update set name = coalesce(people.name, excluded.name)`
  await sql`
    insert into users (id, person_id, ${sql(reach.column)}, name) values (${u.id}, ${u.person_id}, ${reach.value}, ${u.name})
    on conflict (id) do update set name = coalesce(excluded.name, users.name)`
}

// forgetSources: the sources go from the user's ties; a tie only they gave goes; Gmail takes its
// email counts, and the calendar its meetings unless StanOS itself recorded one (manual).
async function forget(sql: Sql, userId: string, sources: string[]) {
  await sql`delete from connections where user_id = ${userId} and sources <@ ${sources}::text[]`
  await sql`
    update connections set
      sources = array(select s from unnest(sources) s where not (s = any(${sources}::text[])) order by s),
      email_count = case when 'gmail' = any(${sources}::text[]) then 0 else email_count end,
      last_email_at = case when 'gmail' = any(${sources}::text[]) then null else last_email_at end,
      met_count = case when 'calendar' = any(${sources}::text[]) and not ('manual' = any(sources) and not 'manual' = any(${sources}::text[]))
                  then 0 else met_count end,
      last_met_at = case when 'calendar' = any(${sources}::text[]) and not ('manual' = any(sources) and not 'manual' = any(${sources}::text[]))
                    then null else last_met_at end,
      updated_at = now()
    where user_id = ${userId} and sources && ${sources}::text[]`
}

// updatePerson: research fills only empty fields; refreshed_at always moves.
async function update(sql: Sql, id: string, patch: PersonPatch) {
  const v = (k: "bio" | "role" | "org" | "city") => (patch[k] ? patch[k] : null)
  await sql`
    update people set
      bio  = case when coalesce(bio, '')  = '' then coalesce(${v("bio")}, bio)   else bio  end,
      role = case when coalesce(role, '') = '' then coalesce(${v("role")}, role) else role end,
      org  = case when coalesce(org, '')  = '' then coalesce(${v("org")}, org)   else org  end,
      city = case when coalesce(city, '') = '' then coalesce(${v("city")}, city) else city end,
      refreshed_at = coalesce(${patch.refreshed_at ?? null}::timestamptz, refreshed_at)
    where id = ${id}`
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : (v as string | null) ?? null)

/**
 * The whole network, for the in-memory copy at startup. A tie's emails and phone come back as
 * that person's private handles, as network-data.ts holds them. Reads every row: at 1,700
 * people this takes well under a second; stage 2 replaces it with queries before it gets large.
 */
/** A user's own email or phone for a person, from their tie: never copied to another user's. */
export type PrivateOwner = { user_id: string; person_id: string; platform: string; handle: string }

type LoadedNetwork = Pick<Network, "people" | "handles" | "follows" | "users" | "connections"> & { owners: PrivateOwner[] }

/**
 * The whole network, read in one read-only repeatable-read transaction so every table comes
 * from the same moment. Given a transaction, it reads in a savepoint of it.
 */
export async function loadNetwork(sql: postgres.Sql | postgres.TransactionSql): Promise<LoadedNetwork> {
  const run = async (tx: postgres.TransactionSql) => { await limitStatements(tx); return readNetwork(tx) }
  return "savepoint" in sql ? sql.savepoint(run) : sql.begin("isolation level repeatable read read only", run)
}

async function readNetwork(sql: postgres.TransactionSql): Promise<LoadedNetwork> {
  const people = await sql<Record<string, unknown>[]>`
    select p.id, p.name, p.bio, p.city, p.org, p.role, p.refreshed_at, h.followers
    from people p left join (select person_id, max(followers) as followers from handles group by person_id) h on h.person_id = p.id`
  const handles = await sql<Record<string, unknown>[]>`select platform, handle, person_id, url from handles`
  const follows = await sql<Record<string, unknown>[]>`select follower_id, followed_id, platform, seen_at from follows`
  // The app names a user by one string, whichever column holds it.
  const users = (await sql<Array<UserIdentity & { id: string; person_id: string; name: string | null; city: string | null; created_at: Date }>>`
    select id, person_id, phone, imessage_email, x_user_id, web_token, name, city, created_at from users`)
    .map((u) => ({ id: u.id, person_id: u.person_id, phone: addressOf(u), name: u.name, city: u.city, created_at: u.created_at }))
  const ties = await sql<Record<string, unknown>[]>`
    select user_id, person_id, i_follow, follows_me, dm_count, last_dm_at, comment_count, like_count, met_count, last_met_at,
           email_count, last_email_at, phone, sources, topics, label, emails, updated_at
    from connections`

  const privateHandles = new Map<string, Record<string, unknown>>()
  const owners: PrivateOwner[] = []
  for (const t of ties) {
    const own = [...(t.emails as string[]).map((e) => ["email", e]), ...(t.phone ? [["phone", t.phone as string]] : [])]
    for (const [platform, handle] of own) {
      privateHandles.set(`${platform}:${handle}:${t.person_id}`, { platform, handle, person_id: t.person_id, url: null })
      owners.push({ user_id: t.user_id as string, person_id: t.person_id as string, platform, handle })
    }
  }
  return {
    people: people.map((p) => ({ ...p, refreshed_at: iso(p.refreshed_at) })),
    handles: [...handles, ...privateHandles.values()],
    follows: follows.map((f) => ({ ...f, seen_at: iso(f.seen_at) })),
    users: users.map((u) => ({ ...u, created_at: iso(u.created_at) })),
    connections: ties.map(({ emails: _private, ...t }) => ({
      ...t, last_dm_at: iso(t.last_dm_at), last_met_at: iso(t.last_met_at), last_email_at: iso(t.last_email_at), updated_at: iso(t.updated_at),
    })),
    owners,
  } as unknown as LoadedNetwork
}
