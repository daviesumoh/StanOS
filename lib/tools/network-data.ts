// The network the tools read. By default the seed fixture. Set STANOS_NETWORK to one or more
// files written by `npm run ingest` (comma-separated) to run on real exports instead:
//
//   STANOS_NETWORK=data/luke.json,data/rohan.json npm run dev
//
// Several files are merged into one graph. The same person in two files (same handle on a
// platform, or same phone) becomes one person, and every user's connections become follows.
// That is how a friend → target link appears without scraping: Rohan's export says who Rohan
// follows, so when Luke asks for someone Rohan follows, Rohan is the path.
//
// With STANOS_STORE=postgres, the server keeps the network in Postgres instead (lib/network/
// network-store.ts): it is loaded at startup and every change is saved there, while the tools
// keep reading this in-memory copy. That needs one server instance; see issue #1.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { dataDir, onShutdown, persistent, usesPostgres } from "@/lib/cache"
import { db } from "@/lib/db/client"
import { postgresWrites, type WriteQueue } from "@/lib/db/write-behind"
import { applyNetworkOps, loadNetwork, type NetworkOp, type PrivateOwner } from "@/lib/network/network-store"
import { CONTACT_SOURCES } from "@/lib/network/save-import"
import seed from "@/fixtures/network.json"
import { parseTeam, teamNetwork } from "@/lib/demo/team.ts"

export type Network = typeof seed
export type NetPerson = Network["people"][number]
export type NetHandle = Network["handles"][number]
export type NetFollow = Network["follows"][number]
export type NetUser = Network["users"][number]
export type NetConnection = Network["connections"][number]

type Partial = {
  demo_user_id?: string
  people?: Array<Record<string, unknown> & { id: string }>
  handles?: Array<{ platform: string; handle: string; person_id: string; url?: string | null }>
  follows?: Array<{ follower_id: string; followed_id: string; platform?: string; seen_at?: string }>
  users?: Array<Record<string, unknown> & { id: string; person_id: string; phone?: string | null }>
  connections?: Array<Record<string, unknown> & { user_id: string; person_id: string; phone?: string | null; i_follow?: boolean; follows_me?: boolean }>
}

const later = (a: unknown, b: unknown) => (typeof a === "string" && (typeof b !== "string" || a > b) ? a : (b ?? a ?? null))
const num = (v: unknown) => (typeof v === "number" ? v : 0)

/**
 * One user's two rows for the same person: flags OR'd, latest dates, all sources. Counts add
 * up when both rows come from one file (separate records, e.g. Instagram and contacts), but
 * two files for the same user are snapshots, so the larger count wins.
 */
function combine(a: Record<string, unknown>, b: Record<string, unknown>, sameFile: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a }
  for (const k of ["i_follow", "follows_me"]) out[k] = Boolean(a[k]) || Boolean(b[k])
  for (const k of ["dm_count", "comment_count", "like_count", "met_count", "email_count"]) {
    if (k in a || k in b) out[k] = sameFile ? num(a[k]) + num(b[k]) : Math.max(num(a[k]), num(b[k]))
  }
  for (const k of ["last_dm_at", "last_met_at", "last_email_at", "updated_at"]) if (k in a || k in b) out[k] = later(a[k], b[k])
  out.phone = a.phone ?? b.phone ?? null
  out.sources = [...new Set([...((a.sources as string[]) ?? []), ...((b.sources as string[]) ?? [])])].sort()
  return out
}

/** Merge networks into one, unifying people who share a handle or a phone number. */
export function mergeNetworks(parts: Partial[], now = new Date()): Network {
  const at = now.toISOString()
  const canon = new Map<string, string>() // any person id → canonical id
  const byKey = new Map<string, string>() // "instagram:priya" or "phone:+1…" → canonical id
  const root = (id: string): string => {
    let r = id
    while (canon.has(r) && canon.get(r) !== r) r = canon.get(r)!
    return r
  }
  const claim = (key: string, id: string) => {
    const seen = byKey.get(key)
    if (!seen) byKey.set(key, root(id))
    else if (root(seen) !== root(id)) canon.set(root(id), root(seen))
  }
  for (const p of parts) {
    for (const h of p.handles ?? []) claim(`${h.platform}:${h.handle.toLowerCase()}`, h.person_id)
    for (const u of p.users ?? []) if (u.phone) claim(`phone:${u.phone}`, u.person_id)
    for (const c of p.connections ?? []) if (c.phone) claim(`phone:${c.phone}`, c.person_id)
  }

  const people = new Map<string, NetPerson>()
  const handles = new Map<string, NetHandle>()
  const follows = new Map<string, NetFollow>()
  const users = new Map<string, NetUser>()
  const connections = new Map<string, NetConnection>()
  const follow = (a: string, b: string, platform = "instagram") => {
    if (a === b) return
    const k = `${a}>${b}`
    if (!follows.has(k)) follows.set(k, { follower_id: a, followed_id: b, platform, seen_at: at })
  }
  // Per connection, one combined row per file; files are folded together at the end.
  const perFile = new Map<string, Map<number, Record<string, unknown>>>()
  for (const [fileIndex, p] of parts.entries()) {
    for (const row of p.people ?? []) {
      const id = root(row.id)
      const prev = people.get(id) as Record<string, unknown> | undefined
      const merged: Record<string, unknown> = { ...row, id }
      // Keep what the first file knew; fill gaps from later ones.
      if (prev) for (const [k, v] of Object.entries(prev)) if (v != null) merged[k] = v
      people.set(id, merged as unknown as NetPerson)
    }
    for (const h of p.handles ?? []) {
      const k = `${h.platform}:${h.handle.toLowerCase()}`
      if (!handles.has(k)) handles.set(k, { platform: h.platform, handle: h.handle, person_id: root(h.person_id), url: h.url ?? null } as NetHandle)
    }
    for (const f of p.follows ?? []) follow(root(f.follower_id), root(f.followed_id), f.platform)
    for (const u of p.users ?? []) {
      if (!users.has(u.id)) users.set(u.id, { city: null, created_at: at, name: null, ...u, person_id: root(u.person_id) } as unknown as NetUser)
    }
    const userPerson = new Map((p.users ?? []).map((u) => [u.id, root(u.person_id)]))
    for (const c of p.connections ?? []) {
      const person = root(c.person_id)
      const k = `${c.user_id}>${person}`
      // Two of a user's rows can turn out to be one person (an Instagram handle and a phone
      // contact, linked by a friend's file): combine them rather than keep only the first.
      const files = perFile.get(k) ?? perFile.set(k, new Map()).get(k)!
      const prev = files.get(fileIndex)
      files.set(fileIndex, prev ? combine(prev, c, true) : { ...c, person_id: person })
      // The user's own follows, from their export, are public facts others can route through.
      const me = userPerson.get(c.user_id)
      if (me && c.i_follow) follow(me, person)
      if (me && c.follows_me) follow(person, me)
    }
  }
  // Same user in several files = snapshots: the larger count wins, whatever the file order.
  for (const [k, files] of perFile) {
    const rows = [...files.values()]
    connections.set(k, rows.slice(1).reduce((acc, r) => combine(acc, r, false), rows[0]) as unknown as NetConnection)
  }
  for (const u of users.values()) {
    if (!people.has(u.person_id)) people.set(u.person_id, { id: u.person_id, name: u.name ?? null, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: at } as unknown as NetPerson)
  }
  return {
    demo_user_id: parts.find((p) => p.demo_user_id)?.demo_user_id ?? [...users.keys()][0] ?? "",
    people: [...people.values()],
    handles: [...handles.values()],
    follows: [...follows.values()],
    users: [...users.values()],
    connections: [...connections.values()],
  } as Network
}

function load(): Network {
  // Filled from Postgres at startup (loadNetworkFromDatabase); the team is in the database.
  if (usesPostgres()) return { demo_user_id: "", people: [], handles: [], follows: [], users: [], connections: [] } as unknown as Network
  const files = (process.env.STANOS_NETWORK ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  // A missing or broken file is skipped with a warning: it must never stop the server starting.
  const parts: Partial[] = files.flatMap((f) => {
    try { return [JSON.parse(readFileSync(f, "utf8")) as Partial] } catch (e) {
      console.warn(`[network] skipping STANOS_NETWORK file ${f}: ${(e as Error).message}`)
      return []
    }
  })
  // STANOS_DEMO_TEAM builds the live demo's team network from handles (lib/demo/team.ts),
  // so a server needs no file. It goes first: its user is the demo user.
  if (process.env.STANOS_DEMO_TEAM) parts.unshift(teamNetwork(parseTeam(process.env.STANOS_DEMO_TEAM)) as Partial)
  if (!parts.length) return seed
  return mergeNetworks(parts)
}

// Next.js bundles instrumentation.ts apart from the routes, so one process can load this module
// twice. Everything that changes lives here, on globalThis, so both copies share the network the
// startup load filled, its index, and the queue of unsaved changes.
type NetworkState = {
  network: Network
  ops: Op[]
  seenOps: Set<string> // a re-sync repeats identical writes; log each once
  replaying: boolean
  saveTimer: ReturnType<typeof setTimeout> | null
  writes: WriteQueue<NetworkOp> | null
  idx: Index | null
  // Forgetting and loading change rows in place, which the lengths can miss.
  rewrites: number
  // Whose private email or phone handles are whose (privateKey -> user ids): uploads put a
  // user's contact email on a shared public person, and only that user's tie may save it.
  privateOwners: PrivateOwners
}
export type PrivateOwners = Map<string, Set<string>>
const privateKey = (personId: string, platform: string, handle: string) => `${personId}|${platform}|${handle.toLowerCase()}`
const isPrivate = (platform: string) => platform === "email" || platform === "phone"

/** Ownership as loadNetwork reads it from ties. */
export function privateOwnersOf(owners: PrivateOwner[]): PrivateOwners {
  const map: PrivateOwners = new Map()
  for (const o of owners) {
    const k = privateKey(o.person_id, o.platform, o.handle)
    const set = map.get(k)
    if (set) set.add(o.user_id); else map.set(k, new Set([o.user_id]))
  }
  return map
}
const shared = globalThis as unknown as { __stanosNetwork?: NetworkState }
const firstCopy = !shared.__stanosNetwork
const state: NetworkState = (shared.__stanosNetwork ??= {
  network: load(), ops: [], seenOps: new Set(), replaying: false, saveTimer: null, writes: null, idx: null, rewrites: 0, privateOwners: new Map(),
})
export const network: Network = state.network

type Rows = Pick<Network, "people" | "handles" | "follows" | "users" | "connections">

/** Replaces the network's rows in place: other modules hold its arrays. */
export function fillNetwork(net: Network, rows: Rows & { owners?: PrivateOwner[] }): void {
  state.privateOwners = privateOwnersOf(rows.owners ?? [])
  for (const k of ["people", "handles", "follows", "users", "connections"] as const) {
    const into = net[k] as unknown[]
    into.length = 0
    for (const row of rows[k] as unknown[]) into.push(row)
  }
  // The index notices only a change in a list's length.
  state.idx = null
  state.rewrites++
}

/** Loads the network from Postgres, before the server takes requests (instrumentation-node.ts). */
export async function loadNetworkFromDatabase(): Promise<void> {
  fillNetwork(network, await loadNetwork(db()))
  console.log(`[network] loaded from Postgres: ${network.people.length} people, ${network.connections.length} connections, ${network.follows.length} follows`)
}

// ---- Saved writes. Scrapes, Google sync and event guests change the network at runtime. Each
// change is saved to Postgres a moment later (usesPostgres), or else logged to
// data/network-overlay.json and replayed at startup, so a restart keeps them. In memory only
// under tests or STANOS_PERSIST=0.

type Op = ["person", NetPerson, NetHandle[], owner?: string] | ["connection", ConnectionWrite] | ["follow", string, string, string] | ["user", UserWrite] | ["forget", string, string[]] | ["update", string, PersonPatch]
const overlayFile = () => path.join(dataDir(), "network-overlay.json")

/**
 * A change as Postgres saves it: a connection carries its person's private email and phone
 * handles, which the database keeps on the user's tie rather than in the shared handles table.
 */
export function toDatabaseOp(op: Op, handles: Network["handles"] = network.handles, owners: PrivateOwners = state.privateOwners): NetworkOp {
  if (op[0] === "person") return ["person", op[1], op[2]]
  if (op[0] !== "connection") return op
  const { user_id, person_id } = op[1]
  const own = handles
    .filter((h) => h.person_id === person_id && isPrivate(h.platform) && owners.get(privateKey(person_id, h.platform, h.handle))?.has(user_id))
    .map((h) => ({ platform: h.platform, handle: h.handle }))
  return ["connection", own.length ? { ...op[1], private: own } : op[1]]
}

function databaseWrites(): WriteQueue<NetworkOp> {
  if (state.writes) return state.writes
  const writes = (state.writes = postgresWrites<NetworkOp>("network", applyNetworkOps))
  onShutdown(() => writes.flush())
  return writes
}

/** For /api/health: where the network is saved, and changes not saved yet. */
export function networkStoreStatus() {
  return { store: usesPostgres() ? "postgres" : "files", pending_writes: state.writes?.pending ?? 0, write_error: state.writes?.lastError ?? null }
}

/** A durable import must save its page before advancing its queued cursor. */
export async function flushNetworkWrites(): Promise<void> {
  if (!persistent()) return
  if (!usesPostgres()) { saveOverlay(); return }
  if (!state.writes) return
  await state.writes.flush()
  if (state.writes.pending || state.writes.lastError) throw new Error("Network writes are still pending")
}

function record(op: Op): void {
  if (state.replaying) return
  const dbOp = usesPostgres() ? toDatabaseOp(op) : null
  const saved = dbOp ?? op
  // A repeated disconnect undoes the reconnect before it, so it is never skipped. A connection
  // is compared with the private handles it carries: an email learned since is a new write.
  if (op[0] !== "forget") {
    const key = JSON.stringify(saved[0] === "connection" ? ["connection", { ...saved[1], updated_at: undefined }] : saved)
    if (state.seenOps.has(key)) return
    state.seenOps.add(key)
  }
  if (dbOp) {
    databaseWrites().push(dbOp)
    return
  }
  state.ops.push(op)
  if (!persistent() || state.saveTimer) return
  state.saveTimer = setTimeout(saveOverlay, 1000)
  state.saveTimer.unref?.()
  onShutdown(saveOverlay)
}

function saveOverlay(): void {
  if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null }
  if (!persistent() || !state.ops.length) return
  mkdirSync(path.dirname(overlayFile()), { recursive: true })
  writeFileSync(`${overlayFile()}.tmp`, JSON.stringify(state.ops))
  renameSync(`${overlayFile()}.tmp`, overlayFile())
}

function replay(): void {
  if (!persistent() || usesPostgres() || !existsSync(overlayFile())) return
  let saved: Op[] = []
  try { saved = JSON.parse(readFileSync(overlayFile(), "utf8")) as Op[] } catch { return }
  state.replaying = true
  try {
    for (const op of saved) {
      if (op[0] === "person") addPerson(op[1], op[2], op[3])
      else if (op[0] === "connection") addConnection(op[1])
      else if (op[0] === "user") addUser(op[1])
      else if (op[0] === "forget") forgetSources(op[1], op[2])
      else if (op[0] === "update") updatePerson(op[1], op[2])
      else addFollow(op[1], op[2], op[3])
    }
  } finally {
    state.replaying = false
  }
  for (const op of saved) { state.ops.push(op); state.seenOps.add(JSON.stringify(op)) }
}

// ---- Indexes. An import adds tens of thousands of records; scanning the lists for each one
// made it quadratic (a 30,000-row LinkedIn export froze the server for minutes). Maps are kept
// current by the add* functions, and rebuilt if a list's length changed some other way.
type Index = {
  lens: number[]
  handles: Map<string, NetHandle[]> // "platform:handle" (lowercase)
  people: Map<string, NetPerson>
  conns: Map<string, NetConnection> // "user|person"
  byUser: Map<string, NetConnection[]>
  byPerson: Map<string, NetConnection[]>
  byUserPhone: Map<string, NetConnection> // "user|phone"
  users: Map<string, NetUser> // by id
  usersByPhone: Map<string, NetUser> // phone or iMessage email, lowercase
  userPersons: Set<string> // person ids of StanOS users
  usersByPerson: Map<string, NetUser> // by person id, first match wins
  follows: Set<string> // "follower>followed"
}
const lens = () => [network.handles.length, network.people.length, network.connections.length, network.users.length, network.follows.length]
const hkey = (platform: string, handle: string) => `${platform}:${handle.toLowerCase()}`
function index(): Index {
  const now = lens()
  if (state.idx && state.idx.lens.every((v, i) => v === now[i])) return state.idx
  const i: Index = { lens: now, handles: new Map(), people: new Map(), conns: new Map(), byUser: new Map(), byPerson: new Map(), byUserPhone: new Map(), users: new Map(), usersByPhone: new Map(), userPersons: new Set(), usersByPerson: new Map(), follows: new Set() }
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]) }
  for (const h of network.handles) push(i.handles, hkey(h.platform, h.handle), h)
  for (const p of network.people) if (!i.people.has(p.id)) i.people.set(p.id, p)
  for (const c of network.connections) { i.conns.set(`${c.user_id}|${c.person_id}`, c); push(i.byUser, c.user_id, c); push(i.byPerson, c.person_id, c); if (c.phone && !i.byUserPhone.has(`${c.user_id}|${c.phone}`)) i.byUserPhone.set(`${c.user_id}|${c.phone}`, c) }
  // First match wins, as users.find did.
  for (const u of network.users) { i.users.set(u.id, u); i.userPersons.add(u.person_id); if (!i.usersByPerson.has(u.person_id)) i.usersByPerson.set(u.person_id, u); const k = String(u.phone ?? "").toLowerCase(); if (k && !i.usersByPhone.has(k)) i.usersByPhone.set(k, u) }
  for (const f of network.follows) i.follows.add(`${f.follower_id}>${f.followed_id}`)
  state.idx = i
  return i
}
/** After an add* pushed to a list it keeps indexed itself. */
const synced = () => { if (state.idx) state.idx.lens = lens() }

/** Changes whenever the network does: lets caches of derived data (reach) notice. */
export const networkVersion = () => `${lens().join(".")}.${state.rewrites}`

export const personById = (id: string): NetPerson | null => index().people.get(id) ?? null
export const connectionOf = (userId: string, personId: string): NetConnection | null => index().conns.get(`${userId}|${personId}`) ?? null
export const connectionsOfUser = (userId: string): NetConnection[] => index().byUser.get(userId) ?? []

/**
 * Whether a user may see or use a handle. Public handles are everyone's. An email or phone is
 * the user's whose contacts it came from: as recorded when it was added or loaded, or, for one
 * saved before owners were recorded, theirs only if theirs is the one tie to the person from a
 * contact source (the rule migrate-disk uses).
 */
export function ownsPrivateHandle(userId: string, h: { platform: string; handle: string; person_id: string }): boolean {
  if (!isPrivate(h.platform)) return true
  const owners = state.privateOwners.get(privateKey(h.person_id, h.platform, h.handle))
  if (owners) return owners.has(userId)
  const fromContacts = new Set((index().byPerson.get(h.person_id) ?? [])
    .filter((c) => (c.sources as string[]).some((s) => CONTACT_SOURCES.includes(s))).map((c) => c.user_id))
  return fromContacts.size === 1 && fromContacts.has(userId)
}
export const isUserPerson = (personId: string): boolean => index().userPersons.has(personId)
/** The StanOS user who is this person, from memory (network.users; addUser keeps it current). */
export const userOfPerson = (personId: string): NetUser | null => index().usersByPerson.get(personId) ?? null
/**
 * Whether some user with ties in memory isn't in network.users (joined since the network loaded,
 * without addUser). When false, a user found only in the store has no ties here to follow.
 */
export function tieOwnersMissing(): boolean {
  const i = index()
  for (const id of i.byUser.keys()) if (!i.users.has(id)) return true
  return false
}
export const userByPhone = (phone: string): NetUser | null => index().usersByPhone.get(phone.toLowerCase()) ?? null
/** This user's tie that carries this phone number (their own contacts only). */
export const connectionByPhone = (userId: string, phone: string): NetConnection | null => index().byUserPhone.get(`${userId}|${phone}`) ?? null
export const handlesFor = (platform: string, handle: string): NetHandle[] => index().handles.get(hkey(platform, handle)) ?? []

/**
 * People added at runtime (event guests not in anyone's network yet). `owner` is the user whose
 * contacts the email and phone handles came from; without one they are saved to no one's tie.
 */
export function addPerson(person: NetPerson, personHandles: NetHandle[], owner?: string): void {
  if (owner) {
    for (const h of personHandles) {
      if (!isPrivate(h.platform)) continue
      const k = privateKey(h.person_id, h.platform, h.handle)
      const set = state.privateOwners.get(k)
      if (set) set.add(owner); else state.privateOwners.set(k, new Set([owner]))
    }
  }
  record(owner ? ["person", person, personHandles, owner] : ["person", person, personHandles])
  const i = index()
  if (!i.people.has(person.id)) { network.people.push(person); i.people.set(person.id, person) }
  for (const h of personHandles) {
    // Public handles name one account, so one person each. An email or phone is private to the
    // user whose contacts it came from: each user's person for it keeps its own copy.
    const perPerson = h.platform === "email" || h.platform === "phone"
    const same = i.handles.get(hkey(h.platform, h.handle)) ?? []
    if (!same.some((x) => !perPerson || x.person_id === h.person_id)) {
      network.handles.push(h)
      if (same.length) same.push(h); else i.handles.set(hkey(h.platform, h.handle), [h])
    }
  }
  synced()
}

export function personByHandle(platform: string, handle: string): NetPerson | null {
  const h = handlesFor(platform, handle)[0]
  return h ? personById(h.person_id) : null
}

// ---- Writes from scrapes (lib/tools/scrape.ts). In memory until the Postgres write side lands
// (Davies, #2 step 3); scrape code only calls these two.

/** A user's tie to a person, e.g. from their Instagram following. Merges into an existing row. */
export type ConnectionWrite = {
  user_id: string
  person_id: string
  source: string
  i_follow?: boolean
  follows_me?: boolean
  phone?: string | null
  /** Totals over a sync's window: a re-sync replaces them (the larger value wins). */
  email_count?: number
  last_email_at?: string | null
  met_count?: number
  last_met_at?: string | null
  dm_count?: number
  last_dm_at?: string | null
  comment_count?: number
  like_count?: number
  /** Private to user_id: what they talk about (tags only, never messages) and how they know them. */
  topics?: string[]
  label?: string | null
}

export function addConnection(row: ConnectionWrite): void {
  record(["connection", row])
  const i = index()
  let prev = i.conns.get(`${row.user_id}|${row.person_id}`) as Record<string, unknown> | undefined
  if (!prev) {
    prev = {
      user_id: row.user_id, person_id: row.person_id, i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0,
      phone: null, sources: [], updated_at: new Date().toISOString(), met_count: 0, last_met_at: null, email_count: 0, last_email_at: null,
    }
    network.connections.push(prev as unknown as NetConnection)
    i.conns.set(`${row.user_id}|${row.person_id}`, prev as unknown as NetConnection)
    const list = i.byUser.get(row.user_id)
    if (list) list.push(prev as unknown as NetConnection); else i.byUser.set(row.user_id, [prev as unknown as NetConnection])
    const others = i.byPerson.get(row.person_id)
    if (others) others.push(prev as unknown as NetConnection); else i.byPerson.set(row.person_id, [prev as unknown as NetConnection])
    synced()
  }
  if (row.i_follow) prev.i_follow = true
  if (row.follows_me) prev.follows_me = true
  if (row.phone && !prev.phone) {
    prev.phone = row.phone
    if (!i.byUserPhone.has(`${row.user_id}|${row.phone}`)) i.byUserPhone.set(`${row.user_id}|${row.phone}`, prev as unknown as NetConnection)
  }
  for (const k of ["email_count", "met_count", "dm_count", "comment_count", "like_count"] as const) if (row[k] != null) prev[k] = Math.max(Number(prev[k] ?? 0), row[k]!)
  for (const k of ["last_email_at", "last_met_at", "last_dm_at"] as const) if (row[k] && (!prev[k] || String(prev[k]) < row[k]!)) prev[k] = row[k]
  if (row.topics?.length) prev.topics = row.topics.slice(0, 6)
  if (row.label) prev.label = row.label
  prev.sources = [...new Set([...((prev.sources as string[]) ?? []), row.source])].sort()
  prev.updated_at = new Date().toISOString()
}

/**
 * A user disconnected a source: drop it from their ties. A tie only that source gave is removed;
 * email counts go with gmail, meetings with calendar. Returns how many ties changed.
 */
export function forgetSources(userId: string, sources: string[]): number {
  record(["forget", userId, sources])
  state.rewrites++
  // A later re-sync would log identical writes again; let them through.
  for (const k of [...state.seenOps]) if (k.startsWith('["connection"') && k.includes(`"user_id":${JSON.stringify(userId)}`)) state.seenOps.delete(k)
  const drop = new Set(sources)
  let n = 0
  // In place: other modules hold this array.
  const kept = network.connections.filter((c) => {
    if (c.user_id !== userId) return true
    const had = (c.sources as string[]) ?? []
    if (!had.some((s) => drop.has(s))) return true
    n++
    const left = had.filter((s) => !drop.has(s))
    const row = c as unknown as Record<string, unknown>
    if (drop.has("gmail")) { row.email_count = 0; row.last_email_at = null }
    if (drop.has("calendar") && !left.includes("manual")) { row.met_count = 0; row.last_met_at = null }
    c.sources = left
    return left.length > 0
  })
  network.connections.splice(0, network.connections.length, ...kept)
  return n
}

export type PersonPatch = { bio?: string | null; role?: string | null; org?: string | null; city?: string | null; refreshed_at?: string }

/** Fill in what research found. Only empty fields are set: nothing someone wrote is replaced. */
export function updatePerson(id: string, patch: PersonPatch): void {
  const p = personById(id) as unknown as Record<string, unknown> | undefined
  if (!p) return
  record(["update", id, patch])
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "") continue
    if (k === "refreshed_at" || !p[k]) p[k] = v
  }
}

/** follower → followed, once. */
export function addFollow(follower: string, followed: string, platform: string): void {
  if (follower === followed) return
  const i = index()
  if (i.follows.has(`${follower}>${followed}`)) return
  record(["follow", follower, followed, platform])
  network.follows.push({ follower_id: follower, followed_id: followed, platform, seen_at: new Date().toISOString() } as NetFollow)
  i.follows.add(`${follower}>${followed}`)
  synced()
}

export type UserWrite = { id: string; person_id: string; phone: string; name: string | null }

/** A StanOS user joining the network at runtime (onboarded from a card): texts and intros use it. */
export function addUser(u: UserWrite): void {
  record(["user", u])
  if (!network.people.some((p) => p.id === u.person_id)) {
    network.people.push({ id: u.person_id, name: u.name, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: new Date().toISOString() } as unknown as NetPerson)
  } else if (u.name) {
    const p = network.people.find((x) => x.id === u.person_id) as Record<string, unknown>
    if (!p.name) p.name = u.name
  }
  const existing = network.users.find((x) => x.id === u.id) as Record<string, unknown> | undefined
  if (existing) { if (u.name) existing.name = u.name; return }
  network.users.push({ id: u.id, person_id: u.person_id, phone: u.phone, name: u.name, city: null, created_at: new Date().toISOString() } as unknown as NetUser)
}

// Once per process: a second copy shares the network the first one replayed into.
if (firstCopy) replay()
