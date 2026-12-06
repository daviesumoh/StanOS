// Copies the live server's file-based network (lib/tools/network-data.ts: the demo team plus
// the replayed data/network-overlay.json) into Postgres, through the same save functions as
// any import. planDiskMigration is pure; saveDiskMigration writes the plan in one transaction.
//
// What can't be copied faithfully is counted, never guessed:
// - email and phone "handles" came from one user's contacts and would become shared facts;
// - a user whose number is an Apple ID email or a web/X sign-in has no phone the users table
//   accepts;
// - a follow with no platform, or whose followed person has no handle there, can't be named;
// - the disk never says a following list was read to the end, so every list is partial.

import type postgres from "postgres"
import type { Platform } from "@/lib/ingest/types.ts"
import {
  CONNECTION_SOURCES, FOLLOW_PLATFORMS, HANDLE_PLATFORMS, PHONE, parseImport, saveFollowingList, saveImport,
  type FollowingList, type ImportSummary,
} from "@/lib/network/save-import"

type Person = { id: string; name: string | null; bio?: string | null; city?: string | null; org?: string | null; role?: string | null }
type Handle = { platform: string; handle: string; person_id: string; url?: string | null }
type Follow = { follower_id: string; followed_id: string; platform?: string; seen_at?: string }
type User = { id: string; person_id: string; phone: string; name: string | null }
type Tie = {
  user_id: string; person_id: string; i_follow: boolean; follows_me: boolean; dm_count: number; last_dm_at: string | null
  comment_count: number; like_count: number; phone: string | null; sources: string[]
  met_count?: number; last_met_at?: string | null; email_count?: number; last_email_at?: string | null
  topics?: string[]; label?: string | null
}

/** The subset of lib/tools/network-data.ts's Network that is copied. */
export type DiskNetwork = { people: Person[]; handles: Handle[]; follows: Follow[]; users: User[]; connections: Tie[] }

/**
 * Adds the users of the conversation store (store.json) that the network doesn't list: people
 * who signed up by text after the server started get a store user, and their ties are saved
 * under that user's id. Users are matched by id; the network's own entry wins.
 */
export function withStoreUsers(net: DiskNetwork, store: { users?: unknown }): DiskNetwork {
  const extra = (Array.isArray(store.users) ? store.users as User[] : []).filter((u) => !net.users.some((n) => n.id === u.id))
  return { ...net, users: [...net.users, ...extra.map((u) => ({ id: u.id, person_id: u.person_id, phone: u.phone, name: u.name ?? null }))] }
}

export type DiskMigration = {
  /** One raw import per user, for parseImport. */
  imports: Array<Record<string, unknown>>
  /** owner_handle finds the owner again if saveImport matched them to a person with another id. */
  followingLists: Array<FollowingList & { owner_handle: string | null }>
  skipped: {
    users_without_phone: number
    private_handles: number
    unknown_platform_handles: number
    connections_without_person: number
    unknown_sources: number
    connections_without_source: number
    follows_without_platform: number
    follows_without_handle: number
    people_unreached: number
  }
}

const sharedPlatform = (p: string) => HANDLE_PLATFORMS.includes(p as Platform)
const knownSource = (s: string) => (CONNECTION_SOURCES as string[]).includes(s)

export function planDiskMigration(net: DiskNetwork): DiskMigration {
  const skipped: DiskMigration["skipped"] = {
    users_without_phone: 0, private_handles: 0, unknown_platform_handles: 0, connections_without_person: 0, unknown_sources: 0, connections_without_source: 0,
    follows_without_platform: 0, follows_without_handle: 0, people_unreached: 0,
  }
  const personById = new Map(net.people.map((p) => [p.id, p]))
  const handlesOf = Map.groupBy(net.handles.filter((h) => sharedPlatform(h.platform)), (h) => h.person_id)
  skipped.private_handles = net.handles.filter((h) => h.platform === "email" || h.platform === "phone").length
  skipped.unknown_platform_handles = net.handles.filter((h) => !sharedPlatform(h.platform)).length - skipped.private_handles
  const tiesOf = Map.groupBy(net.connections, (c) => c.user_id)
  const reached = new Set<string>()

  const imports: DiskMigration["imports"] = []
  for (const u of net.users) {
    if (!PHONE.test(u.phone)) { skipped.users_without_phone++; continue }
    const ties = (tiesOf.get(u.id) ?? []).flatMap((c) => {
      const sources = c.sources.filter(knownSource)
      skipped.unknown_sources += c.sources.length - sources.length
      if (!sources.length) { skipped.connections_without_source++; return [] }
      if (c.person_id === u.person_id) return []
      if (!personById.has(c.person_id)) { skipped.connections_without_person++; return [] }
      return [{ ...c, sources }]
    })
    const ids = [u.person_id, ...ties.map((c) => c.person_id)]
    for (const pid of ids) reached.add(pid)
    imports.push({
      users: [{ id: u.id, person_id: u.person_id, phone: u.phone, name: u.name }],
      people: ids.map((pid) => {
        const p = personById.get(pid) ?? { id: pid, name: u.name }
        return { id: p.id, name: p.name ?? null, bio: p.bio ?? null, city: p.city ?? null, org: p.org ?? null, role: p.role ?? null }
      }),
      handles: ids.flatMap((pid) => (handlesOf.get(pid) ?? []).map((h) => ({ platform: h.platform, handle: h.handle, person_id: pid, url: h.url ?? null }))),
      connections: ties.map((c) => ({
        user_id: u.id, person_id: c.person_id, i_follow: c.i_follow, follows_me: c.follows_me,
        dm_count: c.dm_count, last_dm_at: c.last_dm_at, comment_count: c.comment_count, like_count: c.like_count,
        met_count: c.met_count ?? 0, last_met_at: c.last_met_at ?? null, email_count: c.email_count ?? 0, last_email_at: c.last_email_at ?? null,
        phone: c.phone, sources: c.sources, topics: c.topics ?? [], label: c.label ?? null,
      })),
    })
  }

  const lists = new Map<string, DiskMigration["followingLists"][number]>()
  for (const f of net.follows) {
    if (!f.platform || !FOLLOW_PLATFORMS.includes(f.platform)) { skipped.follows_without_platform++; continue }
    const h = (handlesOf.get(f.followed_id) ?? []).find((x) => x.platform === f.platform)
    if (!h) { skipped.follows_without_handle++; continue }
    const key = `${f.follower_id}:${f.platform}`
    const ownerHandle = (handlesOf.get(f.follower_id) ?? []).find((x) => x.platform === f.platform)?.handle ?? null
    const list = lists.get(key) ?? lists.set(key, { owner_id: f.follower_id, owner_handle: ownerHandle, platform: f.platform, accounts: [], complete: false }).get(key)!
    list.accounts.push({ handle: h.handle, name: personById.get(f.followed_id)?.name ?? null })
    reached.add(f.follower_id).add(f.followed_id)
  }
  skipped.people_unreached = net.people.filter((p) => !reached.has(p.id)).length

  return { imports, followingLists: [...lists.values()], skipped }
}

export type DiskMigrationSummary = {
  users: number
  imports: ImportSummary[]
  lists_saved: number
  lists_without_owner: number
  follows: number
  people_created_by_lists: number
}

/**
 * Saves a plan inside the caller's transaction: every user's import, then the following lists.
 * A list's owner is found by their handle on that platform, since saveImport may have matched
 * them to an existing person with another id; a list whose owner isn't in the database is
 * counted and skipped. Running it twice changes nothing but timestamps.
 */
export async function saveDiskMigration(tx: postgres.TransactionSql, plan: DiskMigration): Promise<DiskMigrationSummary> {
  const imports: ImportSummary[] = []
  for (const file of plan.imports) imports.push(await saveImport(tx, parseImport(file)))
  const summary: DiskMigrationSummary = { users: imports.length, imports, lists_saved: 0, lists_without_owner: 0, follows: 0, people_created_by_lists: 0 }
  for (const { owner_handle, ...list } of plan.followingLists) {
    const [owner] = await tx<{ id: string }[]>`
      select id from people where id = ${list.owner_id}
      union all
      select person_id from handles where platform = ${list.platform} and handle = ${owner_handle}
      limit 1`
    if (!owner) { summary.lists_without_owner++; continue }
    const saved = await saveFollowingList(tx, { ...list, owner_id: owner.id })
    summary.lists_saved++
    summary.follows += saved.follows
    summary.people_created_by_lists += saved.people_created
  }
  return summary
}
