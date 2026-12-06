// Copies the live server's file-based network (lib/tools/network-data.ts: the demo team plus
// the replayed data/network-overlay.json) into Postgres, through the same save functions as
// any import. planDiskMigration is pure; saveDiskMigration writes the plan in one transaction.
//
// What can't be copied faithfully is counted, never guessed:
// - email and phone "handles" came from one user's contacts: they go onto each user's own tie to
//   that person (connections.emails and phone), never into the shared handles table; one on a
//   person nobody is tied to has nowhere to go and is counted;
// - a field the database would refuse (a contact phone not in E.164, a blank handle, a handle two
//   people hold once lowercased, an overlong topic or label) is dropped, so one bad row can't
//   stop the run;
// - a user whose number is an Apple ID email or a web/X sign-in has no phone the users table
//   accepts;
// - a follow with no platform, or whose followed person has no handle there, can't be named;
// - the disk never says a following list was read to the end, so every list is partial.

import type postgres from "postgres"
import { userColumn } from "@/lib/db/user-address"
import type { PrivateOwner } from "@/lib/network/network-store"
import type { Platform } from "@/lib/ingest/types.ts"
import { handle as cleanHandle } from "@/lib/ingest/util.ts"
import {
  CONNECTION_SOURCES, CONTACT_SOURCES, EMAIL, FOLLOW_PLATFORMS, HANDLE_PLATFORMS, MAX_EMAILS, MAX_LABEL_LENGTH, MAX_TOPIC_LENGTH, MAX_TOPICS, PHONE, parseImport,
  saveFollowingList, saveImport,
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

const privateKey = (personId: string, platform: string, handle: string) => `${personId}|${platform}|${handle.toLowerCase()}`
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * Whose contacts brought each email and phone, from network-overlay.json's changes. A person
 * saved since owners were recorded names its owner; before that, Google sync and uploads saved
 * the contact's person and then, as the very next change, the user's contact tie to them.
 */
export function privateOwnersFromOverlay(ops: unknown): PrivateOwner[] {
  if (!Array.isArray(ops)) return []
  const found: PrivateOwner[] = []
  ops.forEach((op, i) => {
    if (!Array.isArray(op) || op[0] !== "person" || !isRecord(op[1]) || !Array.isArray(op[2])) return
    const personId = op[1].id
    if (typeof personId !== "string") return
    const next: unknown = ops[i + 1]
    const tie = Array.isArray(next) && next[0] === "connection" && isRecord(next[1]) ? next[1] : null
    const tieSources = tie ? [tie.source, ...(Array.isArray(tie.sources) ? tie.sources : [])] : []
    const owner = typeof op[3] === "string" ? op[3]
      : tie && tie.person_id === personId && typeof tie.user_id === "string" && tieSources.some((s) => typeof s === "string" && CONTACT_SOURCES.includes(s)) ? tie.user_id
      : null
    if (!owner) return
    for (const h of op[2]) {
      if (isRecord(h) && (h.platform === "email" || h.platform === "phone") && typeof h.handle === "string") {
        found.push({ user_id: owner, person_id: personId, platform: h.platform, handle: h.handle })
      }
    }
  })
  return found
}

export type DiskMigration = {
  /** One raw import per user, for parseImport. */
  imports: Array<Record<string, unknown>>
  /**
   * owner_handle finds the owner again if saveImport matched them to a person with another id;
   * account_ids are the disk ids of the accounts, in order, for the id map.
   */
  followingLists: Array<FollowingList & { owner_handle: string | null; account_ids: string[] }>
  skipped: {
    /** Users whose address is no phone, Apple ID email, X id or web token. */
    users_without_address: number
    /** Emails and phones nothing says whose contacts brought. */
    private_handles: number
    /** Emails and phones whose user no longer has the person in their contacts (disconnected). */
    private_handles_owner_gone: number
    unknown_platform_handles: number
    connections_without_person: number
    unknown_sources: number
    connections_without_source: number
    follows_without_platform: number
    follows_without_handle: number
    people_unreached: number
    bad_phones: number
    bad_handles: number
    handles_of_another_person: number
    bad_topics: number
    bad_labels: number
    bad_emails: number
  }
}

const sharedPlatform = (p: string) => HANDLE_PLATFORMS.includes(p as Platform)
const knownSource = (s: string) => (CONNECTION_SOURCES as string[]).includes(s)

export function planDiskMigration(net: DiskNetwork, owners: PrivateOwner[] = []): DiskMigration {
  const skipped: DiskMigration["skipped"] = {
    users_without_address: 0, private_handles: 0, private_handles_owner_gone: 0, unknown_platform_handles: 0, connections_without_person: 0, unknown_sources: 0, connections_without_source: 0,
    follows_without_platform: 0, follows_without_handle: 0, people_unreached: 0,
    bad_phones: 0, bad_handles: 0, handles_of_another_person: 0, bad_topics: 0, bad_labels: 0, bad_emails: 0,
  }
  const personById = new Map(net.people.map((p) => [p.id, p]))
  // Handles as the database stores them, each owned by the first person that has it.
  const owner = new Map<string, string>()
  const shared = net.handles.filter((h) => sharedPlatform(h.platform)).flatMap((h) => {
    const handle = cleanHandle(h.handle)
    if (!handle) { skipped.bad_handles++; return [] }
    const key = `${h.platform}:${handle}`
    if ((owner.get(key) ?? h.person_id) !== h.person_id) { skipped.handles_of_another_person++; return [] }
    if (owner.has(key)) return []
    owner.set(key, h.person_id)
    return [{ ...h, handle }]
  })
  const handlesOf = Map.groupBy(shared, (h) => h.person_id)
  const privateHandles = net.handles.filter((h) => h.platform === "email" || h.platform === "phone")
  // An email or phone goes on the tie of each user whose contacts brought it (owners), while
  // that user still has the person from a contact source. Being the only contact tie left is no
  // proof: the user who brought it may have disconnected since.
  const contactTie = new Set(net.connections.filter((c) => c.sources.some((s) => CONTACT_SOURCES.includes(s))).map((c) => `${c.user_id}|${c.person_id}`))
  const ownersOf = Map.groupBy(owners, (o) => privateKey(o.person_id, o.platform, o.handle))
  const privateOf = new Map<string, Handle[]>()
  for (const h of privateHandles) {
    const by = new Set((ownersOf.get(privateKey(h.person_id, h.platform, h.handle)) ?? []).map((o) => o.user_id))
    if (!by.size) { skipped.private_handles++; continue }
    const still = [...by].filter((u) => contactTie.has(`${u}|${h.person_id}`))
    if (!still.length) { skipped.private_handles_owner_gone++; continue }
    for (const u of still) privateOf.set(`${u}|${h.person_id}`, [...(privateOf.get(`${u}|${h.person_id}`) ?? []), h])
  }
  skipped.unknown_platform_handles = net.handles.filter((h) => !sharedPlatform(h.platform)).length - privateHandles.length
  const tiesOf = Map.groupBy(net.connections, (c) => c.user_id)
  const reached = new Set<string>()

  const imports: DiskMigration["imports"] = []
  for (const u of net.users) {
    if (!userColumn(u.phone)) { skipped.users_without_address++; continue }
    const ties = (tiesOf.get(u.id) ?? []).flatMap((c) => {
      const sources = c.sources.filter(knownSource)
      skipped.unknown_sources += c.sources.length - sources.length
      if (!sources.length) { skipped.connections_without_source++; return [] }
      if (c.person_id === u.person_id) return []
      if (!personById.has(c.person_id)) { skipped.connections_without_person++; return [] }
      return [{ ...c, sources, ...cleanTie(c, privateOf.get(`${u.id}|${c.person_id}`) ?? [], (reason, n = 1) => { skipped[reason] += n }) }]
    })
    const ids = [...new Set([u.person_id, ...ties.map((c) => c.person_id)])]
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
        phone: c.phone, sources: c.sources, topics: c.topics, label: c.label, emails: c.emails,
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
    const list = lists.get(key) ?? lists.set(key, { owner_id: f.follower_id, owner_handle: ownerHandle, platform: f.platform, accounts: [], account_ids: [], complete: false }).get(key)!
    list.accounts.push({ handle: h.handle, name: personById.get(f.followed_id)?.name ?? null })
    list.account_ids.push(f.followed_id)
    reached.add(f.follower_id).add(f.followed_id)
  }
  skipped.people_unreached = net.people.filter((p) => !reached.has(p.id)).length

  return { imports, followingLists: [...lists.values()], skipped }
}

/** What cleanTie drops, so the caller can count it. */
export type DroppedTieField = "bad_phones" | "bad_topics" | "bad_labels" | "bad_emails"

/**
 * The tie's phone, emails, topics and label as the connections table accepts them; what it
 * would refuse is dropped and reported. The person's private email and phone handles (`own`)
 * fill in the user's tie. Used by migrate-disk and by the live network's writes.
 */
export function cleanTie(
  c: Pick<Tie, "phone" | "topics" | "label">, own: Handle[], dropped: (reason: DroppedTieField, n?: number) => void,
) {
  const valid = (p: string | null | undefined) => (p && PHONE.test(p) ? p : null)
  if (c.phone != null && !valid(c.phone)) dropped("bad_phones")
  const phone = valid(c.phone) ?? own.filter((h) => h.platform === "phone").map((h) => valid(h.handle)).find(Boolean) ?? null
  const addresses = own.filter((h) => h.platform === "email").map((h) => h.handle.trim().toLowerCase())
  const goodAddresses = [...new Set(addresses.filter((a) => EMAIL.test(a)))]
  const badEmails = addresses.filter((a) => !EMAIL.test(a)).length + Math.max(0, goodAddresses.length - MAX_EMAILS)
  if (badEmails) dropped("bad_emails", badEmails)
  const emails = goodAddresses.slice(0, MAX_EMAILS)
  const tags = (c.topics ?? []).map((t) => (typeof t === "string" ? t.trim() : ""))
  const fit = tags.filter((t) => t.length >= 1 && t.length <= MAX_TOPIC_LENGTH)
  const topics = [...new Set(fit)].slice(0, MAX_TOPICS)
  const badTopics = tags.length - fit.length + Math.max(0, new Set(fit).size - MAX_TOPICS)
  if (badTopics) dropped("bad_topics", badTopics)
  const trimmed = typeof c.label === "string" ? c.label.trim() : ""
  if (trimmed.length > MAX_LABEL_LENGTH) dropped("bad_labels")
  return { phone, emails, topics, label: trimmed && trimmed.length <= MAX_LABEL_LENGTH ? trimmed : null }
}

export type DiskMigrationSummary = {
  users: number
  imports: ImportSummary[]
  lists_saved: number
  lists_without_owner: number
  follows: number
  people_created_by_lists: number
  /**
   * Disk ids saved under another id (old -> new), for copying what refers to them: conversations
   * (store.json) and the cache. Ids saved as they were are left out.
   */
  id_map: { people: Record<string, string>; users: Record<string, string> }
}

/**
 * Saves a plan inside the caller's transaction: every user's import, then the following lists.
 * A list's owner is found by their handle on that platform, since saveImport may have matched
 * them to an existing person with another id; a list whose owner isn't in the database is
 * counted and skipped. Running it twice changes nothing but timestamps.
 */
export async function saveDiskMigration(tx: postgres.TransactionSql, plan: DiskMigration): Promise<DiskMigrationSummary> {
  const imports: ImportSummary[] = []
  const people: Record<string, string> = {}
  const users: Record<string, string> = {}
  for (const file of plan.imports) {
    const parsed = parseImport(file)
    const saved = await saveImport(tx, parsed)
    imports.push(saved)
    Object.assign(people, saved.remapped)
    if (saved.user_id !== parsed.user.id) users[parsed.user.id] = saved.user_id
  }
  const summary: DiskMigrationSummary = {
    users: imports.length, imports, lists_saved: 0, lists_without_owner: 0, follows: 0, people_created_by_lists: 0, id_map: { people, users },
  }
  for (const { owner_handle, account_ids, ...list } of plan.followingLists) {
    const [owner] = await tx<{ id: string | null }[]>`
      select coalesce(
        (select id from people where id = ${list.owner_id}),
        (select person_id from handles where platform = ${list.platform} and handle = ${owner_handle})) as id`
    if (!owner.id) { summary.lists_without_owner++; continue }
    const saved = await saveFollowingList(tx, { ...list, owner_id: owner.id })
    if (owner.id !== list.owner_id) people[list.owner_id] ??= owner.id
    // A list matches its accounts by handle, and creates the ones it doesn't know under new ids.
    const found = await tx<{ handle: string; person_id: string }[]>`
      select handle, person_id from handles where platform = ${list.platform} and handle = any(${list.accounts.map((a) => a.handle)}::text[])`
    const byHandle = new Map(found.map((h) => [h.handle, h.person_id]))
    list.accounts.forEach((a, i) => {
      const now = byHandle.get(a.handle)
      if (now && now !== account_ids[i]) people[account_ids[i]] ??= now
    })
    summary.lists_saved++
    summary.follows += saved.follows
    summary.people_created_by_lists += saved.people_created
  }
  return summary
}
