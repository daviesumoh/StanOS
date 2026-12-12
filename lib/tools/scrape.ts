// Apify scrapes (lib/ingest/apify.ts) wired into the app, when APIFY_TOKEN is set:
//
// - At sign-up, who the user follows on Instagram (and X) becomes their network: one person per
//   account, a connection with i_follow, and a follow edge others can route through.
// - In find_paths, who a target follows, so "the target follows your friend" paths appear.
//   Only accounts already in the network are kept: the rest can't be a path.
//
// Budget: every run is capped at $0.50 (runActor), and STANOS_APIFY_MAX_RUNS (default 30) caps
// runs per server process. A target is scraped at most once per process.

import { DAY, remember } from "@/lib/cache"
import { followingOf, xFollowersOf, type ApifyOptions } from "@/lib/ingest/apify.ts"
import { personId } from "@/lib/ingest/merge.ts"
import { handle as norm } from "@/lib/ingest/util.ts"
import { addConnection, addFollow, addPerson, network, personByHandle, type NetHandle, type NetPerson } from "@/lib/tools/network-data"
import { paidKey } from "@/lib/paid"

type Platform = "instagram" | "x"
const URLS: Record<Platform, (h: string) => string> = { instagram: (h) => `https://instagram.com/${h}`, x: (h) => `https://x.com/${h}` }

let runs = 0
const maxRuns = () => Number(process.env.STANOS_APIFY_MAX_RUNS ?? 30)
export const apifyOn = (o: ApifyOptions = {}) => Boolean(o.token ?? paidKey("APIFY_TOKEN"))

/** Who an account follows: cached 7 days (data/cache.json), so a restart or a second ask doesn't pay again. */
async function following(platform: Platform, handle: string, limit: number, o: ApifyOptions) {
  return remember("apify:following", `${platform}:${handle}:${limit}`, 7 * DAY, async () => {
    if (runs >= maxRuns()) throw new Error(`Apify run cap (${maxRuns()}) reached`)
    runs++
    return followingOf(platform, handle, limit, o)
  })
}

/** Who follows an X account: cached 7 days, under the same run cap. */
async function xFollowers(handle: string, limit: number, o: ApifyOptions) {
  return remember("apify:followers", `x:${handle}:${limit}`, 7 * DAY, async () => {
    if (runs >= maxRuns()) throw new Error(`Apify run cap (${maxRuns()}) reached`)
    runs++
    return xFollowersOf(handle, limit, o)
  })
}

/** The person for an account, found by handle or added. */
function personFor(platform: Platform, handle: string, name: string | null): string {
  const found = personByHandle(platform, handle)
  if (found) return found.id
  const id = personId(`${platform}:${handle}`)
  addPerson(
    // Some accounts have no display name; the handle stands in, so drafts always have a name.
    { id, name: name || handle, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: new Date().toISOString() } as unknown as NetPerson,
    [{ platform, handle, person_id: id, url: URLS[platform](handle) } as unknown as NetHandle],
  )
  return id
}

/**
 * A user's own follows and followers: high enough for a real account (Luke follows ~1,119 on X, and
 * the old 1,000 cap silently dropped the rest). Target lookups keep their smaller limits.
 */
export const USER_NETWORK_LIMIT = 5000

/** Sign-up: who the user follows becomes their connections. Returns how many accounts. */
export async function scrapeUserFollowing(
  user: { id: string; person_id: string },
  handles: Partial<Record<Platform, string>>,
  o: ApifyOptions & { limit?: number } = {},
): Promise<number> {
  return (await scrapeUserNetwork(user, handles, o)).following
}

/**
 * Sign-up: who the user follows (Instagram, X) and who follows them on X. Following → i_follow;
 * a follower → follows_me; both → a mutual, the strongest public tie. Returns the counts.
 */
export async function scrapeUserNetwork(
  user: { id: string; person_id: string },
  handles: Partial<Record<Platform, string>>,
  o: ApifyOptions & { limit?: number } = {},
): Promise<{ following: number; followers: number; mutuals: number }> {
  let n = 0
  const iFollow = new Set<string>()
  for (const platform of ["instagram", "x"] as const) {
    const h = handles[platform]
    if (!h) continue
    const list = await following(platform, norm(h), o.limit ?? USER_NETWORK_LIMIT, o)
    for (const acct of list.following) {
      const pid = personFor(platform, acct.handle, acct.name)
      if (pid === user.person_id) continue
      addConnection({ user_id: user.id, person_id: pid, i_follow: true, source: platform === "instagram" ? "ig_scrape" : "x_scrape" }) // the schema's connections.sources values
      addFollow(user.person_id, pid, platform)
      if (platform === "x") iFollow.add(pid)
      n++
    }
  }
  let followers = 0, mutuals = 0
  if (handles.x) {
    try {
      const list = await xFollowers(norm(handles.x), o.limit ?? USER_NETWORK_LIMIT, o)
      for (const acct of list.following) {
        const pid = personFor("x", acct.handle, acct.name)
        if (pid === user.person_id) continue
        addConnection({ user_id: user.id, person_id: pid, follows_me: true, source: "x_scrape" })
        addFollow(pid, user.person_id, "x")
        followers++
        if (iFollow.has(pid)) mutuals++
      }
    } catch { /* following alone still counts */ }
  }
  return { following: n, followers, mutuals }
}

const targetScrapes = new Map<string, Promise<{ following: { handle: string }[] }>>() // person id → their list

/** The target's handle we can scrape: Instagram first, then X. */
function scrapeHandle(target: string): { platform: Platform; handle: string } | null {
  for (const platform of ["instagram", "x"] as const) {
    const h = network.handles.find((x) => x.person_id === target && x.platform === platform && !x.handle.startsWith("id:"))
    if (h) return { platform, handle: h.handle }
  }
  return null
}

/** Adds target → X follows for every account in the target's list that's now in the network. */
function matchTarget(target: string, platform: Platform, list: { following: { handle: string }[] }): number {
  let added = 0
  for (const acct of list.following) {
    const known = personByHandle(platform, acct.handle)
    if (!known || known.id === target) continue
    addFollow(target, known.id, platform)
    added++
  }
  return added
}

/**
 * Who a target follows, kept where it's someone in the network. The run happens once per target
 * (and is cached 7 days); later calls re-match the same list, so a friend who joins the network
 * after the scrape still shows up as a path.
 */
export function scrapeTarget(target: string, o: ApifyOptions & { limit?: number } = {}): Promise<number> | null {
  if (!apifyOn(o)) return null
  const h = scrapeHandle(target)
  if (!h) return null
  const existing = targetScrapes.get(target)
  const list = existing ?? following(h.platform, h.handle, o.limit ?? 500, o)
  if (!existing) {
    targetScrapes.set(target, list)
    list.catch(() => targetScrapes.delete(target)) // a failed run can be retried later
  }
  return list.then((l) => matchTarget(target, h.platform, l))
}

/** Starts scrapes for the targets and waits up to waitMs. Returns the ones still running. */
export async function scrapeTargets(targets: string[], waitMs: number, o: ApifyOptions & { limit?: number } = {}): Promise<Map<string, Promise<number>>> {
  const running = new Map<string, Promise<number>>()
  for (const t of targets) {
    const p = scrapeTarget(t, o)
    if (p) running.set(t, p.catch(() => 0))
  }
  if (!running.size) return running
  const settled = new Set<string>()
  for (const [t, p] of running) void p.then(() => settled.add(t))
  await Promise.race([Promise.all(running.values()), new Promise((r) => setTimeout(r, waitMs))])
  for (const t of settled) running.delete(t)
  return running
}

export function resetScrapes(): void {
  runs = 0
  targetScrapes.clear()
}
