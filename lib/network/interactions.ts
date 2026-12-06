// What a target did toward a friend on X, for ranking a route (lib/ranking/find-paths.ts). Two
// paid reads, each run at most once in 30 days and recorded in interaction_reads:
// - a SocialCrawl search of the target's posts naming the friend (1 credit per pair);
// - the friend's own last posts, read as the friend through their X connection (once per friend,
//   covering every target). X shows likes only to the post's author, so likes need this read.
// Results are saved in engagements, from the target to the friend, so later routes are free.
// A read that fails is logged and released, so the next route tries again; the routes still rank
// on what was already saved.

import type postgres from "postgres"
import { interactorsFromOwnPosts, pairFromSearch, type OwnPostsRead } from "@/lib/ingest/x-interactions"
import type { Interactions } from "@/lib/ranking/rank.ts"

export const READ_EVERY_DAYS = 30

export interface InteractionSources {
  /** SocialCrawl search items for the target's posts naming the friend; absent without a key. */
  searchPair?: (targetHandle: string, friendHandle: string) => Promise<unknown[]>
  /** The friend's own last posts, read as them; null when they haven't connected X. */
  ownPosts?: (friendPersonId: string) => Promise<OwnPostsRead | null>
  log?: (line: string) => void
}

type Sql = postgres.Sql | postgres.TransactionSql
type ReadKind = "own_posts" | "pair_search"
type EngagementRow = { from_person_id: string; to_person_id: string; kind: string; count: number; first_at: string; last_at: string; source: string }

export async function interactionsBetween(sql: Sql, friend: string, target: string, sources: InteractionSources): Promise<Interactions> {
  const log = sources.log ?? ((line: string) => console.warn(line))
  const handles = await sql<{ person_id: string; handle: string }[]>`
    select distinct on (person_id) person_id, handle from handles
    where platform = 'x' and person_id in (${friend}, ${target}) order by person_id, handle`
  const handleOf = (id: string) => handles.find((h) => h.person_id === id)?.handle

  const targetHandle = handleOf(target), friendHandle = handleOf(friend)
  if (sources.searchPair && targetHandle && friendHandle) {
    await readOnce(sql, target, friend, "pair_search", log, async () => {
      const rows = pairFromSearch(targetHandle, friendHandle, await sources.searchPair!(targetHandle, friendHandle))
      await saveEngagements(sql, rows.map((r) => ({ ...r, from_person_id: target, to_person_id: friend, source: "socialcrawl" })))
      return true
    })
  }
  if (sources.ownPosts) {
    await readOnce(sql, friend, null, "own_posts", log, async () => {
      const read = await sources.ownPosts!(friend)
      if (!read) return false
      await saveInteractors(sql, friend, read)
      return true
    })
  }

  const rows = await sql<{ kind: string; n: number; last: Date }[]>`
    select kind, sum(count)::int as n, max(last_at) as last from engagements
    where from_person_id = ${target} and to_person_id = ${friend} and platform = 'x'
    group by kind`
  const n = (kind: string) => rows.find((r) => r.kind === kind)?.n ?? 0
  const last = rows.reduce<Date | null>((m, r) => (!m || r.last > m ? r.last : m), null)
  return { replies: n("reply"), mentions: n("mention"), quotes: n("quote"), reposts: n("repost"), likes: n("like"), last_at: last?.toISOString() ?? null }
}

/**
 * Runs `read` when this read hasn't run in 30 days. The row is claimed first, so two routes asking
 * at once pay once. A read that fails, or finds nothing to read (returns false), gives the claim
 * back so a later route tries again.
 */
async function readOnce(sql: Sql, person: string, other: string | null, kind: ReadKind, log: (line: string) => void, read: () => Promise<boolean>) {
  const claimed = await sql`
    insert into interaction_reads (person_id, other_id, kind) values (${person}, ${other}, ${kind})
    on conflict (person_id, other_id, kind) do update set read_at = now()
      where interaction_reads.read_at < now() - make_interval(days => ${READ_EVERY_DAYS})
    returning 1`
  if (!claimed.length) return
  const release = () => sql`delete from interaction_reads where person_id = ${person} and other_id is not distinct from ${other} and kind = ${kind}`
  try {
    if (!(await read())) await release()
  } catch (e) {
    log(`[interactions] ${kind} read failed: ${e instanceof Error ? e.message : String(e)}`)
    await release()
  }
}

/** People we know who liked, reposted, quoted or replied to the friend's posts, saved toward the friend. */
async function saveInteractors(sql: Sql, friend: string, read: OwnPostsRead) {
  const rows = interactorsFromOwnPosts(read)
  if (!rows.length) return
  const ids = [...new Set(rows.map((r) => r.x_id))]
  const names = [...new Set(rows.flatMap((r) => (r.username ? [r.username] : [])))]
  // By X id; by username only while the handle has no X id, since X gives freed names to new accounts.
  const known = await sql<{ person_id: string; platform_user_id: string | null; handle: string }[]>`
    select person_id, platform_user_id, handle from handles
    where platform = 'x' and (platform_user_id = any(${ids}) or (platform_user_id is null and handle = any(${names})))`
  const personOf = (r: { x_id: string; username: string | null }) =>
    known.find((k) => k.platform_user_id === r.x_id)?.person_id ?? known.find((k) => !k.platform_user_id && k.handle === r.username)?.person_id
  await saveEngagements(sql, rows.flatMap((r) => {
    const from = personOf(r)
    return from && from !== friend ? [{ from_person_id: from, to_person_id: friend, kind: r.kind, count: r.count, first_at: r.first_at, last_at: r.last_at, source: "composio:x" }] : []
  }))
}

/**
 * One row per pair and kind. Two reads can see the same kind (a reply found by the search and on
 * the friend's post), so the larger count is kept rather than added.
 */
async function saveEngagements(sql: Sql, rows: EngagementRow[]) {
  if (!rows.length) return
  const merged = new Map<string, EngagementRow>()
  for (const r of rows) {
    const key = `${r.from_person_id} ${r.kind}`
    const m = merged.get(key)
    if (!m || r.count > m.count) merged.set(key, { ...r, first_at: m && m.first_at < r.first_at ? m.first_at : r.first_at, last_at: m && m.last_at > r.last_at ? m.last_at : r.last_at })
  }
  await sql`
    insert into engagements ${sql([...merged.values()].map((r) => ({ ...r, platform: "x" })), "from_person_id", "to_person_id", "platform", "kind", "count", "first_at", "last_at", "source")}
    on conflict (from_person_id, to_person_id, platform, kind) do update set
      count = greatest(engagements.count, excluded.count),
      first_at = least(engagements.first_at, excluded.first_at),
      last_at = greatest(engagements.last_at, excluded.last_at),
      source = case when excluded.count >= engagements.count then excluded.source else engagements.source end,
      fetched_at = now()`
}
