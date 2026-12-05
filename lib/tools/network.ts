// Bridges Rohan's seed network + store to Luke's ranking (lib/ranking).
//
// Public facts (people, follows, connections) come from lib/tools/network-data.ts (the seed, or
// real exports via STANOS_NETWORK) until Davies's lib/network lands; intro history (open asks, answers, past connections) comes from the live
// store, so availability and yes rates change as the demo runs.

import { createHash } from "node:crypto"
import { network as seed } from "@/lib/tools/network-data"
import type { Store } from "@/lib/db/memory"
import type { IntroWriter, NetworkReader, PathRow, ProposedIntro } from "@/lib/ranking/find-paths.ts"
import { findPaths } from "@/lib/ranking/find-paths.ts"
import type { History } from "@/lib/ranking/rank.ts"
import type { Tie } from "@/lib/ranking/drafts.ts"
import type { PathIntro, ToolContext } from "@/lib/tools/types"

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

export class SeedNetwork implements NetworkReader {
  constructor(private store: Store) {}

  async personOf(user: string) {
    return seed.users.find((u) => u.id === user)?.person_id ?? this.store.findUserById(user)?.person_id ?? null
  }

  async ensureFollowing() {
    // Davies's following-list job. The seed already has every follow.
  }

  async pathsTo(user: string, target: string): Promise<PathRow[]> {
    return seed.connections
      .filter((c) => c.user_id === user && (follows(target, c.person_id) || follows(c.person_id, target)))
      .map((row) => {
        // Imported networks (npm run ingest) carry these; the seed doesn't.
        const c = row as typeof row & { met_count?: number; last_met_at?: string | null; email_count?: number; last_email_at?: string | null }
        return {
        friend_id: c.person_id,
        i_follow: c.i_follow,
        follows_me: c.follows_me,
        dm_count: c.dm_count,
        last_dm_at: c.last_dm_at,
        met_count: c.met_count,
        last_met_at: c.last_met_at,
        email_count: c.email_count,
        last_email_at: c.last_email_at,
        in_contacts: c.sources.includes("contacts"),
        target_follows_friend: follows(target, c.person_id),
        friend_follows_target: follows(c.person_id, target),
        }
      })
  }

  async connectedBefore(friend: string, target: string) {
    return this.store.listIntros().some((i) => i.friend_id === friend && i.target_id === target && i.status === "connected")
  }

  /** Open asks and last ask count the person as friend or target; yes rate counts friend answers. */
  async history(person: string): Promise<History> {
    let open = 0, last: string | null = null, yes = 0, answered = 0
    for (const i of this.store.listIntros()) {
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
    return seed.users.some((u) => u.person_id === person) || Boolean(this.store.findUserByPersonId(person))
  }

  async name(person: string) {
    return seed.people.find((p) => p.id === person)?.name ?? "Someone"
  }
}

/** The friend → target signal behind a path, for wording the friend's ask. */
export function tieFor(store: Store, friendId: string, targetId: string): Tie {
  if (store.listIntros().some((i) => i.friend_id === friendId && i.target_id === targetId && i.status === "connected")) return "connected_before"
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
export async function findPathsTool(store: Store, ctx: ToolContext, targetIds: string[]): Promise<{ intros: PathIntro[] }> {
  const collected: ProposedIntro[] = []
  const writer: IntroWriter = { async insertProposed(rows) { collected.push(...rows) } }
  const result = await findPaths(
    { user_id: ctx.userId, request_id: "tool", target_ids: targetIds },
    new SeedNetwork(store),
    writer, // Rohan's saveProposed writes the rows; this collects their link codes and signals
    { now: ctx.now ?? new Date(), perTarget: 3 },
  )
  // insertProposed gets the rows in result.paths order; they carry the link code and signals.
  return {
    intros: result.paths.map((p, i) => ({
      intro_id: introId(p.friend_id, p.target_id),
      friend_id: p.friend_id,
      target_id: p.target_id,
      score: p.score,
      reason: p.reason,
      signals: collected[i]?.signals ?? p.breakdown,
      link_code: collected[i]?.link_code,
    })),
  }
}
