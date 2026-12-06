// Bridges Rohan's seed network + store to Luke's ranking (lib/ranking).
//
// Public facts (people, follows, connections) come from lib/tools/network-data.ts (the seed, or
// real exports via STANOS_NETWORK) until Davies's lib/network lands; intro history (open asks, answers, past connections) comes from the live
// store, so availability and yes rates change as the demo runs.

import { directAskAllowed, userByPerson } from "@/lib/policy/reach"
import { createHash } from "node:crypto"
import { network as seed } from "@/lib/tools/network-data"
import type { LiveStore } from "@/lib/db/memory"
import type { IntroWriter, NetworkReader, PathRow, ProposedIntro } from "@/lib/ranking/find-paths.ts"
import { findPaths } from "@/lib/ranking/find-paths.ts"
import type { History } from "@/lib/ranking/rank.ts"
import type { Tie } from "@/lib/ranking/drafts.ts"
import type { PathIntro, ToolContext } from "@/lib/tools/types"
import { usesPostgres } from "@/lib/cache"
import { db } from "@/lib/db/client"
import { socialcrawlXPairSearch } from "@/lib/ingest/socialcrawl"
import { interactionsBetween, type InteractionSources } from "@/lib/network/interactions"
import { readOwnPosts } from "@/lib/x/own-posts"

// A set, since a real export has thousands of follows; rebuilt if the list grows.
let followSet = new Set<string>()
let followCount = -1
const follows = (a: string, b: string) => {
  if (followCount !== seed.follows.length) {
    followSet = new Set(seed.follows.map((f) => `${f.follower_id}>${f.followed_id}`))
    followCount = seed.follows.length
  }
  return followSet.has(`${a}>${b}`)
}

/**
 * How well someone on StanOS knows a person, from their own synced data (Gmail, Calendar,
 * contacts, DMs, follows). Null if they aren't a user or have no tie. Never shown as how.
 */
export async function knowsTarget(store: LiveStore, personId: string, target: string): Promise<PathRow["friend_knows_target"]> {
  const u = await userByPerson(store, personId, { forTies: true }) // only u's ties are read
  if (!u) return null
  const t = seed.connections.find((c) => c.user_id === u.id && c.person_id === target) as unknown as Record<string, unknown> | undefined
  if (!t) return follows(personId, target) && follows(target, personId) ? "some" : null
  const met = Number(t.met_count ?? 0), emails = Number(t.email_count ?? 0), dms = Number(t.dm_count ?? 0)
  if (met >= 1 || emails >= 5 || dms >= 5 || (t.i_follow && t.follows_me && (emails || dms))) return "well"
  if (emails || dms || (t.i_follow && t.follows_me)) return "some"
  return ((t.sources as string[]) ?? []).some((x) => x === "contacts" || x === "phone_contacts") ? "contact" : null
}

const KNOW_SCORE = { well: 3, some: 2, contact: 1 } as const

/**
 * Two hops, when nobody the user knows knows the target: a friend on StanOS (F) who knows
 * someone on StanOS (U) who knows the target. StanOS asks F to vouch, then asks U.
 */
export async function twoHopPaths(store: LiveStore, userId: string, target: string, self: string | null): Promise<PathIntro[]> {
  const mine = seed.connections.filter((c) => c.user_id === userId)
  const out: PathIntro[] = []
  const name = (p: string) => (seed.people.find((x) => x.id === p)?.name ?? "them").split(/\s+/)[0]
  const vias = []
  for (const u of seed.users.filter((u) => u.id !== userId && u.person_id !== self && u.person_id !== target)) {
    const k = await knowsTarget(store, u.person_id, target)
    if (k === "well" || k === "some") vias.push({ u, k })
  }
  for (const { u, k } of vias) {
    for (const c of mine) {
      if (c.person_id === u.person_id || c.person_id === target || c.person_id === self) continue
      const fk = await knowsTarget(store, c.person_id, u.person_id)
      if (!fk) continue
      const row = c as unknown as Record<string, unknown>
      const uf = Number(row.met_count ?? 0) || Number(row.email_count ?? 0) || Number(row.dm_count ?? 0) ? 3 : row.i_follow && row.follows_me ? 2 : 1
      const score = Math.round(uf * Math.min(KNOW_SCORE[fk!], KNOW_SCORE[k!]) * 0.5 * 1000) / 1000
      out.push({
        intro_id: introId(`${c.person_id}>${u.person_id}`, target), friend_id: c.person_id, via_id: u.person_id, via: name(u.person_id), target_id: target, score,
        reason: `${name(c.person_id)} knows someone who knows ${name(target)}.`,
      })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3)
}

export class SeedNetwork implements NetworkReader {
  constructor(private store: LiveStore) {}

  async personOf(user: string) {
    return seed.users.find((u) => u.id === user)?.person_id ?? (await this.store.findUserById(user))?.person_id ?? null
  }

  async ensureFollowing() {
    // Davies's following-list job. The seed already has every follow.
  }

  async pathsTo(user: string, target: string): Promise<PathRow[]> {
    const rows = []
    for (const c of seed.connections.filter((row) => row.user_id === user && row.person_id !== target)) {
      const k = await knowsTarget(this.store, c.person_id, target)
      if (!(k || follows(target, c.person_id) || follows(c.person_id, target))) continue
      const row = c as typeof c & { met_count?: number; last_met_at?: string | null; email_count?: number; last_email_at?: string | null }
      rows.push({
        friend_id: row.person_id,
        i_follow: row.i_follow,
        follows_me: row.follows_me,
        dm_count: row.dm_count,
        last_dm_at: row.last_dm_at,
        met_count: row.met_count,
        last_met_at: row.last_met_at,
        email_count: row.email_count,
        last_email_at: row.last_email_at,
        in_contacts: row.sources.includes("contacts"),
        target_follows_friend: follows(target, row.person_id),
        friend_follows_target: follows(row.person_id, target),
        friend_knows_target: k,
      })
    }
    return rows
  }

  async connectedBefore(friend: string, target: string) {
    return (await this.store.listIntros()).some((i) => i.friend_id === friend && i.target_id === target && i.status === "connected")
  }

  /** Open asks and last ask count the person as friend or target; yes rate counts friend answers. */
  async history(person: string): Promise<History> {
    let open = 0, last: string | null = null, yes = 0, answered = 0
    for (const i of await this.store.listIntros()) {
      if (i.friend_id === person) {
        if (i.status === "asking_friend" && i.friend_answer == null) open++
        if (i.friend_asked_at && (!last || i.friend_asked_at > last)) last = i.friend_asked_at
        if (i.friend_answer) { answered++; if (i.friend_answer === "yes") yes++ }
      }
      if (i.target_id === person && i.target_asked_at) {
        if (i.status === "asking_target" && i.target_answer == null) open++
        if (!last || i.target_asked_at > last) last = i.target_asked_at
      }
    }
    return { open_asks: open, last_asked_at: last, yes_count: yes, answered_count: answered }
  }

  async isUser(person: string) {
    return Boolean(await userByPerson(this.store, person))
  }

  async name(person: string) {
    return seed.people.find((p) => p.id === person)?.name ?? "Someone"
  }

  /** On Postgres only: the saved interactions and read records are there, keyed by its person ids. */
  async interactions(friend: string, target: string) {
    if (!usesPostgres()) return null
    return interactionsBetween(db(), friend, target, liveInteractionSources(this.store))
  }
}

/** The paid reads the live app can make: each only when its key or connection is configured. */
export function liveInteractionSources(store: LiveStore, env: Record<string, string | undefined> = process.env): InteractionSources {
  const apiKey = env.SOCIALCRAWL_API_KEY
  return {
    searchPair: apiKey ? (target, friend) => socialcrawlXPairSearch(target, friend, { apiKey, timeoutMs: 15_000 }) : undefined,
    ownPosts: env.COMPOSIO_API_KEY ? (person) => readOwnPosts(store, person) : undefined,
  }
}

/** The friend → target signal behind a path, for wording the friend's ask. */
export async function tieFor(store: LiveStore, friendId: string, targetId: string): Promise<Tie> {
  if ((await store.listIntros()).some((i) => i.friend_id === friendId && i.target_id === targetId && i.status === "connected")) return "connected_before"
  const tf = follows(targetId, friendId), ff = follows(friendId, targetId)
  if (tf && ff) return "mutual_follow"
  if (tf) return "target_follows_friend"
  return "friend_follows_target"
}

function introId(friendId: string | null, targetId: string): string {
  const hex = createHash("sha256").update(`${friendId ?? "direct"}:${targetId}`).digest("hex").slice(0, 12)
  return `00000000-0000-4000-a000-${hex}`
}

/** find_paths tool: Luke's ranking over the seed network and the live store's history. */
export async function findPathsTool(store: LiveStore, ctx: ToolContext, targetIds: string[]): Promise<{ intros: PathIntro[] }> {
  const collected: ProposedIntro[] = []
  const writer: IntroWriter = { async insertProposed(rows) { collected.push(...rows) } }
  const result = await findPaths(
    { user_id: ctx.userId, request_id: "tool", target_ids: targetIds },
    new SeedNetwork(store),
    writer, // Rohan's saveProposed writes the rows; this collects their link codes and signals
    // A text is waiting: a slow read is cut off and ranks on follows; it still finishes and is saved.
    { now: ctx.now ?? new Date(), perTarget: 3, interactionsTimeoutMs: 12_000 },
  )
  // insertProposed gets the rows in result.paths order; they carry the link code and signals.
  const direct = result.paths.map((p, i) => ({
      intro_id: introId(p.friend_id, p.target_id),
      friend_id: p.friend_id,
      target_id: p.target_id,
      score: p.score,
      reason: p.reason,
      signals: collected[i]?.signals ?? p.breakdown,
      link_code: collected[i]?.link_code,
    }))
  // Nobody you know knows them: ask someone you know to ask someone they know.
  const self = seed.users.find((u) => u.id === ctx.userId)?.person_id ?? (await store.findUserById(ctx.userId))?.person_id ?? null
  const reached = new Set(direct.map((p) => p.target_id))
  const twoHop = (await Promise.all(targetIds.filter((t) => !reached.has(t)).map((t) => twoHopPaths(store, ctx.userId, t, self)))).flat()
  // No cold asks: StanOS asks someone directly only if they're your own tie or opted in.
  const allowed = []
  for (const p of direct) {
    if (p.friend_id || await directAskAllowed(ctx.userId, p.target_id, store)) allowed.push(p)
  }
  return { intros: [...allowed, ...twoHop] }
}
