import { createHash } from "node:crypto"
import { isPublicPerson, reach } from "@/lib/policy/reach"
import { isUserPerson, network as seed, ownsPrivateHandle } from "@/lib/tools/network-data"
import type {
  FindPathsInput,
  LoadEventInput,
  LookupPersonInput,
  MyNetworkInput,
  Offering,
  PathIntro,
  Person,
  Platform,
  SearchPeopleInput,
  SendAskInput,
  ToolContext,
  ToolInput,
  ToolOutput,
} from "@/lib/tools/types"

type SeedPerson = (typeof seed.people)[number]
type SeedHandle = (typeof seed.handles)[number]

// Rebuilt when load_event adds people at runtime.
let indexed = -1
let byPerson = new Map<string, SeedHandle[]>()
const handlesByPerson = {
  get(personId: string): SeedHandle[] | undefined {
    if (indexed !== seed.handles.length) {
      byPerson = new Map()
      for (const handle of seed.handles) {
        const list = byPerson.get(handle.person_id) ?? []
        list.push(handle)
        byPerson.set(handle.person_id, list)
      }
      indexed = seed.handles.length
    }
    return byPerson.get(personId)
  },
}

const PRIVATE_PLATFORMS = new Set(["email", "phone"])

function followerCount(row: SeedPerson): number | null {
  const listed = (handlesByPerson.get(row.id) ?? [])
    .map((handle) => ("followers" in handle && typeof handle.followers === "number" ? handle.followers : null))
    .filter((count): count is number => count != null)
  if (listed.length) return Math.max(...listed)
  return row.followers
}

export function toPerson(row: SeedPerson): Person {
  const count = followerCount(row)
  return {
    id: row.id,
    name: row.name,
    bio: row.bio,
    city: row.city,
    org: row.org,
    role: row.role,
    // Public handles only. Emails and numbers come from someone's Gmail or phone and are shared
    // only through an intro both sides agreed to (lib/intros/flow.ts), never in a reply. Search
    // still matches on them (blob below), so finding people works the same.
    handles: (handlesByPerson.get(row.id) ?? []).filter((handle) => !PRIVATE_PLATFORMS.has(handle.platform)).map((handle) => ({
      platform: handle.platform as Platform,
      handle: handle.handle,
      followers: "followers" in handle && typeof handle.followers === "number" ? handle.followers : count,
      platform_user_id: "platform_user_id" in handle && typeof handle.platform_user_id === "string" ? handle.platform_user_id : null,
    })),
    is_user: isUserPerson(row.id),
  }
}

/** What anyone may match on: public handles and profile, never email or phone. */
function publicBlob(row: SeedPerson): string {
  const handles = (handlesByPerson.get(row.id) ?? []).filter((h) => h.platform !== "email" && h.platform !== "phone").map((h) => h.handle).join(" ")
  return [row.name, row.bio, row.city, row.org, row.role, handles].filter(Boolean).join(" ").toLowerCase()
}

function blob(row: SeedPerson): string {
  const handles = (handlesByPerson.get(row.id) ?? []).map((handle) => handle.handle).join(" ")
  return [row.name, row.bio, row.city, row.org, row.role, handles].filter(Boolean).join(" ").toLowerCase()
}

function introId(friendId: string | null, targetId: string): string {
  const hex = createHash("sha256").update(`${friendId ?? "direct"}:${targetId}`).digest("hex").slice(0, 12)
  return `00000000-0000-4000-a000-${hex}`
}

async function searchPeople(ctx: ToolContext, input: SearchPeopleInput): Promise<{ people: Person[] }> {
  const tokens = input.query.toLowerCase().split(/\s+/).filter(Boolean)
  const filters = input.filters
  const friends = new Set(connectionsFor(ctx.userId).map((connection) => connection.person_id))
  const { map, self } = await reach(ctx.userId)
  const people = seed.people.filter((row) => {
    if (friends.has(row.id) || row.id === self) return false
    if (!((map.get(row.id) ?? 0) >= 2 || (!map.has(row.id) && isPublicPerson(row.id)))) return false // within reach, or public
    if (filters?.city && row.city?.toLowerCase() !== filters.city.toLowerCase()) return false
    const followers = followerCount(row) ?? 0
    if (filters?.followers_min != null && followers < filters.followers_min) return false
    if (filters?.followers_max != null && followers > filters.followers_max) return false
    if (filters?.platform && !(handlesByPerson.get(row.id) ?? []).some((handle) => handle.platform === filters.platform)) return false
    // Search never returns your own ties (they're my_network), so it matches public text only.
    const text = publicBlob(row)
    return tokens.every((token) => text.includes(token))
  })
  return { people: people.map(toPerson) }
}

async function lookupPerson(ctx: ToolContext, input: LookupPersonInput): Promise<{ people: Person[] }> {
  const { map, self } = await reach(ctx.userId)
  const handle = input.handle?.replace(/^@/, "").toLowerCase()
  const within = (id: string) => id === self || map.has(id)
  const PUBLIC_PLATFORMS = new Set(["instagram", "x", "twitter", "tiktok", "linkedin", "youtube", "threads"])
  const people = seed.people.filter((row) => {
    const handles = handlesByPerson.get(row.id) ?? []
    if (!within(row.id)) {
      // Beyond reach: only an exact public @handle finds them, and nothing else is matched on
      // (an email, a company or a role must not confirm a guess about someone's private data).
      return Boolean(handle) && handles.some((item) => item.handle.toLowerCase() === handle && PUBLIC_PLATFORMS.has(item.platform)) && isPublicPerson(row.id)
    }
    // An email or phone matches only for your own ties, and only if it came from your own
    // contacts: another user's tie to the same person may have brought it. Friends' people: public handles only.
    const own = row.id === self || map.get(row.id) === 1
    const matches = (item: SeedHandle) =>
      PUBLIC_PLATFORMS.has(item.platform) || (own && (row.id === self || ownsPrivateHandle(ctx.userId, item)))
    if (handle && !handles.some((item) => item.handle.toLowerCase() === handle && matches(item))) return false
    if (input.name && !row.name?.toLowerCase().includes(input.name.toLowerCase())) return false
    if (input.org && !row.org?.toLowerCase().includes(input.org.toLowerCase())) return false
    if (input.role && !`${row.role ?? ""} ${row.bio ?? ""}`.toLowerCase().includes(input.role.toLowerCase())) return false
    return Boolean(handle || input.name || input.org || input.role)
  })
  return { people: people.map(toPerson) }
}

export function connectionsFor(userId: string) {
  return seed.connections.filter((connection) => connection.user_id === userId)
}

export function myNetwork(ctx: ToolContext, input: MyNetworkInput, cap = 200): { people: Person[]; total: number } {
  // The sender's own ties, with how they know each person (dates, counts, the email's domain):
  // their own data. Other users' contacts never appear here.
  type Tie = NonNullable<Person["tie"]>
  const ties = new Map<string, Tie>()
  for (const c of connectionsFor(ctx.userId) as Array<Record<string, unknown> & { person_id: string }>) {
    const email = (handlesByPerson.get(c.person_id) ?? []).find((h) => h.platform === "email" && ownsPrivateHandle(ctx.userId, h))?.handle
    ties.set(c.person_id, {
      topics: (c.topics as string[] | undefined) ?? undefined, label: (c.label as string | undefined) ?? null,
      sources: (c.sources as string[]) ?? [], email_domain: email?.split("@")[1] ?? null,
      email_count: Number(c.email_count ?? 0), last_email_at: (c.last_email_at as string) ?? null,
      dm_count: Number(c.dm_count ?? 0), last_dm_at: (c.last_dm_at as string) ?? null,
      met_count: Number(c.met_count ?? 0), last_met_at: (c.last_met_at as string) ?? null,
      i_follow: Boolean(c.i_follow), follows_me: Boolean(c.follows_me),
    })
  }
  const latest = (t: Tie) => [t.last_email_at, t.last_met_at, t.last_dm_at].filter(Boolean).sort().at(-1) ?? ""
  const strength = (t: Tie) => t.email_count + 3 * t.met_count + (t.dm_count ?? 0) / 5 + (t.i_follow && t.follows_me ? 5 : 0)
  const rows = [...ties.keys()]
    .map((id) => seed.people.find((row) => row.id === id))
    .filter((row): row is SeedPerson => Boolean(row))
    .filter((row) => {
      if (input.filter?.city && row.city?.toLowerCase() !== input.filter.city.toLowerCase()) return false
      if (input.filter?.platform) {
        const handles = handlesByPerson.get(row.id) ?? []
        if (!handles.some((handle) => handle.platform === input.filter?.platform)) return false
      }
      if (input.about) {
        const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(ing|es|s)$/, "")
        const words = input.about.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length >= 2 && !/^(an|in|at|on|of|to|or|my|me|the|and|who|for|about)$/.test(w)).map((w) => (w.length > 4 ? stem(w) : w))
        const t = ties.get(row.id)!
        const text = [...(t.topics ?? []), t.label, row.bio, row.role, row.org].filter(Boolean).join(" ").toLowerCase()
        // A word start, so "art" doesn't match "startup"; a stem may continue ("hackathon" → "hackathons").
        if (words.length && !words.every((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.+#]/g, "\\$&")}`).test(text))) return false
      }
      return true
    })
    .sort((a, b) => {
      const ta = ties.get(a.id)!, tb = ties.get(b.id)!
      return input.sort === "strongest" ? strength(tb) - strength(ta) : latest(tb).localeCompare(latest(ta)) || strength(tb) - strength(ta)
    })
  const limit = Math.min(Math.max(Number.isFinite(Number(input.limit)) ? Number(input.limit) : 40, 1), cap)
  return { people: rows.slice(0, limit).map((row) => ({ ...toPerson(row), tie: ties.get(row.id) })), total: rows.length }
}

function findPaths(ctx: ToolContext, input: FindPathsInput): { intros: PathIntro[] } {
  const intros: PathIntro[] = []
  const connections = connectionsFor(ctx.userId)
  for (const targetId of input.target_ids) {
    const target = seed.people.find((row) => row.id === targetId)
    if (!target) continue
    for (const connection of connections) {
      const friendFollows = seed.follows.some(
        (follow) => follow.follower_id === connection.person_id && follow.followed_id === targetId,
      )
      const targetFollows = seed.follows.some(
        (follow) => follow.follower_id === targetId && follow.followed_id === connection.person_id,
      )
      if (!friendFollows && !targetFollows) continue
      const friend = seed.people.find((row) => row.id === connection.person_id)
      const friendName = friend?.name ?? "A friend"
      const targetName = target.name ?? "them"
      const mutual = friendFollows && targetFollows
      const dmed = connection.dm_count > 0
      let score = mutual ? 6 : friendFollows ? 2 : 1
      if (dmed) score += 3
      let reason = `${friendName} follows ${targetName}.`
      if (mutual && dmed) reason = `${friendName} and ${targetName} follow each other, and you DMed ${friendName} last week.`
      else if (mutual) reason = `${friendName} and ${targetName} follow each other.`
      else if (targetFollows) reason = `${targetName} follows ${friendName}.`
      intros.push({
        intro_id: introId(connection.person_id, targetId),
        friend_id: connection.person_id,
        target_id: targetId,
        score,
        reason,
      })
    }
  }
  intros.sort((a, b) => b.score - a.score)
  return { intros }
}

function loadEvent(_ctx: ToolContext, _input: LoadEventInput): ToolOutput["load_event"] {
  return {
    event_id: "00000000-0000-4000-b000-000000000001",
    title: "Seed event",
    attendee_ids: seed.connections.slice(0, 4).map((connection) => connection.person_id),
  }
}

function getOfferings(): { offerings: Offering[] } {
  return {
    offerings: [
      {
        id: "00000000-0000-4000-c000-000000000001",
        title: "Content planner",
        type: "product",
        price_cents: 2900,
        url: "https://stan.store/alexplans/content-planner",
      },
    ],
  }
}

type Handlers = { [K in keyof ToolInput]: (ctx: ToolContext, input: ToolInput[K]) => ToolOutput[K] | Promise<ToolOutput[K]> }

export const toolStubs: Handlers = {
  search_people: searchPeople,
  lookup_person: lookupPerson,
  my_network: myNetwork,
  find_paths: findPaths,
  load_event: loadEvent,
  read_logged_in_page: () => ({ ok: false as const, reason: "not_connected" as const }),
  get_offerings: getOfferings,
  send_ask: (_ctx: ToolContext, _input: SendAskInput) => ({ channel: "manual" as const, sent: false }),
  open_intro: () => ({ channel: "manual" as const, chat_id: null }),
  record_outcome: () => ({ ok: true as const }),
}

export async function callStub<K extends keyof ToolInput>(name: K, ctx: ToolContext, input: ToolInput[K]): Promise<ToolOutput[K]> {
  return toolStubs[name](ctx, input)
}
