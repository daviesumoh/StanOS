// Merged contacts → the seed network's shape (fixtures/network.json), so a real import can
// stand in for the seed in `npm run demo` until Davies's Postgres store is wired up.

import type { Merged } from "./merge.ts"
import { personId } from "./merge.ts"

export interface NetworkJson {
  demo_user_id: string
  people: { id: string; name: string | null; bio: string | null; city: string | null; followers: number | null; org: string | null; role: string | null; refreshed_at: string }[]
  handles: { platform: string; handle: string; person_id: string; url: string | null }[]
  follows: { follower_id: string; followed_id: string }[]
  users: { id: string; person_id: string; phone: string | null; name?: string }[]
  connections: {
    user_id: string; person_id: string; i_follow: boolean; follows_me: boolean; dm_count: number; last_dm_at: string | null
    comment_count: number; like_count: number; phone: string | null; sources: string[]; updated_at: string
    met_count: number; last_met_at: string | null; email_count: number; last_email_at: string | null
  }[]
}

const URL: Record<string, (h: string) => string> = {
  instagram: (h) => `https://instagram.com/${h}`, x: (h) => (h.startsWith("id:") ? `https://x.com/i/user/${h.slice(3)}` : `https://x.com/${h}`),
  linkedin: (h) => `https://linkedin.com/in/${h}`, tiktok: (h) => `https://tiktok.com/@${h}`, github: (h) => `https://github.com/${h}`,
  bluesky: (h) => `https://bsky.app/profile/${h}`, threads: (h) => `https://threads.net/@${h}`,
}

export function toNetwork(
  merged: Merged[],
  user: { id: string; name?: string; phone?: string | null; handles?: { platform: string; handle: string }[] },
  now = new Date(),
): NetworkJson {
  const at = now.toISOString()
  const selfPerson = personId(`user:${user.id}`)
  const net: NetworkJson = {
    demo_user_id: user.id,
    people: [{ id: selfPerson, name: user.name ?? null, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: at }],
    handles: [], follows: [],
    users: [{ id: user.id, person_id: selfPerson, phone: user.phone ?? null, name: user.name }],
    connections: [],
  }
  // The user's own handles, so a friend's export that follows them links to this person.
  for (const h of user.handles ?? []) net.handles.push({ platform: h.platform, handle: h.handle, person_id: selfPerson, url: URL[h.platform]?.(h.handle) ?? null })
  for (const m of merged) {
    // A name-only key ("n:sam lee") identifies nobody outside this user's import, so it's
    // scoped to the user: two people's exports with different Sam Lees stay two people.
    const id = personId(m.key.startsWith("n:") ? `${user.id}|${m.key}` : m.key)
    net.people.push({ id, name: m.name, bio: null, city: null, followers: null, org: m.org, role: m.role, refreshed_at: at })
    for (const h of m.handles) net.handles.push({ platform: h.platform, handle: h.handle, person_id: id, url: URL[h.platform]?.(h.handle) ?? null })
    net.connections.push({
      user_id: user.id, person_id: id, i_follow: m.i_follow, follows_me: m.follows_me, dm_count: m.dm_count, last_dm_at: m.last_dm_at,
      comment_count: m.comment_count, like_count: m.like_count, phone: m.phones[0] ?? null, sources: m.sources, updated_at: at,
      met_count: m.met_count, last_met_at: m.last_met_at, email_count: m.email_count, last_email_at: m.last_email_at,
    })
  }
  return net
}
