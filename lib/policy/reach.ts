// Who a user can see and reach through StanOS: the information hierarchy every tool enforces,
// so a model that's talked into misbehaving still has nothing to leak.
//
//   0  you
//   1  your own ties (your contacts, follows, Gmail/Calendar, people you were introduced to)
//   2  people a friend on StanOS knows        (seen as name + public profile, reached via that friend)
//   3  people a friend's friend knows          (same, reached friend → friend, each saying YES)
//   null  everyone else: never messaged (unless they opted into cold intros), and searchable only
//         if they have a public account; someone known only from another user's private data
//         (Gmail, contacts, texts) isn't searchable at all
//
// Seeing a degree-2/3 person never reveals how the friend knows them; that stays private.

import { cacheGet, cacheSet } from "@/lib/cache"
import { getStore, type LiveStore } from "@/lib/db/memory"
import { connectionsOfUser, network, networkVersion } from "@/lib/tools/network-data"

export type Degree = 0 | 1 | 2 | 3 | null
const TTL_MS = 30_000
const memo = new Map<string, { at: number; v: string; map: Map<string, 1 | 2 | 3>; self: string | null }>()

const userOf = async (store: LiveStore, personId: string) => network.users.find((u) => u.person_id === personId) ?? await store.findUserByPersonId(personId)
const personOfUser = async (store: LiveStore, userId: string) => network.users.find((u) => u.id === userId)?.person_id ?? (await store.findUserById(userId))?.person_id ?? null

/** Everyone within three degrees of a user, with their degree. Cached for 30 s per user. */
export async function reach(userId: string, store: LiveStore = getStore()): Promise<{ self: string | null; map: Map<string, 1 | 2 | 3> }> {
  // Recomputed when the network changed (an import, a disconnect) or after 30 s (new intros).
  const v = networkVersion()
  const hit = memo.get(userId)
  if (hit && hit.v === v && Date.now() - hit.at < TTL_MS) return hit
  const self = await personOfUser(store, userId)
  const map = new Map<string, 1 | 2 | 3>()
  const set = (pid: string | null | undefined, d: 1 | 2 | 3) => { if (pid && pid !== self && !map.has(pid)) map.set(pid, d) }
  // 1: own ties, plus anyone an intro connected you with.
  for (const c of connectionsOfUser(userId)) set(c.person_id, 1)
  for (const i of await store.listIntros()) {
    if (i.status !== "connected") continue
    if (i.user_id === userId) set(i.target_id, 1)
    if (i.target_id === self) set((await userOf(store, i.user_id))?.person_id, 1)
  }
  // 2: anyone a friend follows or is followed by (the follow graph that paths run on), and the
  // ties of friends on StanOS. 3: the ties of those people who are on StanOS (two hops).
  const adj = new Map<string, string[]>()
  const link = (a: string, b: string) => { const l = adj.get(a); if (l) l.push(b); else adj.set(a, [b]) }
  for (const f of network.follows) { link(f.follower_id, f.followed_id); link(f.followed_id, f.follower_id) }
  for (const [pid, d] of [...map]) if (d === 1) for (const q of adj.get(pid) ?? []) set(q, 2)
  for (const d of [2, 3] as const) {
    const via = []
    for (const [pid, x] of [...map]) if (x === d - 1) {
      const u = await userOf(store, pid)
      if (u) via.push(u)
    }
    for (const u of via) for (const c of connectionsOfUser(u.id)) set(c.person_id, d)
  }
  const out = { at: Date.now(), v, map, self }
  memo.set(userId, out)
  return out
}

const PUBLIC = new Set(["instagram", "x", "twitter", "tiktok", "linkedin", "youtube", "threads"])
/** Has a public social account, so finding them reveals nothing private. */
export const isPublicPerson = (personId: string) => network.handles.some((h) => h.person_id === personId && PUBLIC.has(h.platform) && !h.handle.startsWith("id:"))
/** Whether this user's searches may return this person. */
export async function searchable(userId: string, personId: string, store: LiveStore = getStore()): Promise<boolean> {
  const d = await degreeOf(userId, personId, store)
  return (d !== null && d >= 2) || (d === null && isPublicPerson(personId))
}

export async function degreeOf(userId: string, personId: string, store: LiveStore = getStore()): Promise<Degree> {
  const r = await reach(userId, store)
  if (personId === r.self) return 0
  return r.map.get(personId) ?? null
}

/** A person who asked to be reachable by anyone ("open to intros"). Off by default. */
export const openToCold = (personId: string) => Boolean(cacheGet<boolean>("open-to-intros", personId))
export const OPEN_COMMAND = /^\s*(open|closed?)\s+to\s+(cold\s+)?intros\s*[.!]?\s*$/i
export function setOpenness(personId: string, text: string): string {
  const open = /^\s*open/i.test(text)
  cacheSet("open-to-intros", personId, open ? true : null, open ? 365 * 86_400_000 : 1)
  return open
    ? "Done: people outside your network can now ask to meet you directly. I'll still ask you first every time. Text \"closed to intros\" to stop."
    : "Done: only people connected to you through friends can reach you."
}

/** Whether StanOS may ask this person on the user's behalf without a friend in between. */
export const directAskAllowed = async (userId: string, personId: string, store: LiveStore = getStore()) =>
  (await degreeOf(userId, personId, store)) === 1 || openToCold(personId)

/** At most this many new asks a day per person, so StanOS can't be used to spam. */
export const DAILY_ASKS = 10
export async function asksToday(userId: string, now: Date, store: LiveStore = getStore()): Promise<number> {
  const since = new Date(now.getTime() - 86_400_000).toISOString()
  return (await store.listIntros()).filter((i) => i.user_id === userId && [i.friend_asked_at, i.target_asked_at].some((t) => t && t >= since)).length
}

/** For tests: forget cached reach. */
export const resetReach = () => memo.clear()

/** A per-person daily counter (group asks, card asks, spot intros). True if still under cap. */
export function underDailyCap(kind: string, key: string, cap: number, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10)
  const n = cacheGet<number>(`cap-${kind}`, `${key}:${day}`) ?? 0
  if (n >= cap) return false
  cacheSet(`cap-${kind}`, `${key}:${day}`, n + 1, 2 * 86_400_000)
  return true
}

/**
 * Someone within `maxDegree` of the user (default 2: you know them, or a friend does), by
 * @handle or name. Null otherwise. Cards and groups use it: the named person is always asked
 * first, so a friend's friend is fine, a stranger isn't.
 */
export async function knownPersonFor(userId: string, who: string, store: LiveStore = getStore(), maxDegree = 2): Promise<string | null> {
  const w = who.trim().replace(/^@/, "").toLowerCase()
  const { map } = await reach(userId, store)
  const mine = [...map].filter(([, d]) => d <= maxDegree).sort((a, b) => a[1] - b[1]).map(([pid]) => pid)
  return mine.find((pid) => network.handles.some((h) => h.person_id === pid && h.handle.toLowerCase() === w))
    ?? mine.find((pid) => { const n = network.people.find((p) => p.id === pid)?.name?.toLowerCase(); return n === w || n?.split(/\s+/)[0] === w })
    ?? null
}
