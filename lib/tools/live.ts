// Real tool implementations where they exist, stubs for the rest (issue #3; tool registry #2).
//
// - find_paths: Luke's ranking over the network (lib/tools/network.ts).
// - search_people: hybrid embedding search (lib/embed) when STANOS_SEARCH=hybrid, else the
//   keyword stub. The local model downloads once (~25 MB) on first use.
// - load_event: reads the public event page (lib/ingest/load-event.ts), turns hosts and
//   featured guests into people, and ranks paths to them. STANOS_EVENTS=stub keeps the stub.
// - get_offerings: the products on the user's saved Stan store page (lib/stan/store-offerings.ts).

import { publicPeople, reach } from "@/lib/policy/reach"
import { guestsFromImages } from "@/lib/ingest/vision"
import { createHash } from "node:crypto"
import type { LiveStore, Store } from "@/lib/db/memory"
import { cosine, sharedEmbedder, type Embedder } from "@/lib/embed/embedder.ts"
import { semanticSearch } from "@/lib/embed/search.ts"
import { personId } from "@/lib/ingest/merge.ts"
import { loadEvent, type LoadedEvent } from "@/lib/ingest/load-event.ts"
import type { Contact } from "@/lib/ingest/types.ts"
import { proposal } from "@/lib/ranking/drafts.ts"
import { cacheGet, cacheSet, HOUR } from "@/lib/cache"
import { type ApifyOptions } from "@/lib/ingest/apify.ts"
import { saveProposed } from "@/lib/intros/flow"
import { readStore, storeUrl } from "@/lib/stan/store-offerings"
import { purposeOf } from "@/lib/intros/wording"
import { scrapeTargets } from "@/lib/tools/scrape"
import { findPathsTool } from "@/lib/tools/network"
import { addPerson, network, personByHandle, type NetHandle, type NetPerson } from "@/lib/tools/network-data"
import { callStub, connectionsFor, myNetwork, toPerson } from "@/lib/tools/stubs"
import type { MyNetworkInput, PathIntro, Person, RecordOutcomeInput, ToolContext, ToolInput, ToolName, ToolOutput } from "@/lib/tools/types"

type Fetch = Parameters<typeof loadEvent>[1]

export interface LiveDeps {
  embedder?: Embedder
  fetch?: Fetch
  apify?: ApifyOptions
  /** How long find_paths waits for a target's scrape before replying "checking" (ms). */
  scrapeWaitMs?: number
}

// The process-wide cached model, the one the boot warm-up (lib/embed/warm.ts) fills.
const embedderFor = (deps: LiveDeps) => deps.embedder ?? sharedEmbedder()
/** Rejects after `ms`, so a cold model or a huge first embed falls back to keyword search. */
const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms).unref?.())

export async function runTool<K extends ToolName>(
  store: LiveStore,
  ctx: ToolContext,
  name: K,
  input: ToolInput[K],
  deps: LiveDeps = {},
): Promise<ToolOutput[K]> {
  if (name === "find_paths") {
    const ids = (input as ToolInput["find_paths"]).target_ids
    // With Apify, fetch who each target follows first. A fast scrape is used right away; a slow
    // one is reported as `scraping`, and StanOS texts the proposal when it lands.
    const running = await scrapeTargets(ids, deps.scrapeWaitMs ?? Number(process.env.STANOS_APIFY_WAIT_MS ?? 20_000), deps.apify)
    const out = await findPathsTool(store, ctx, ids)
    const scraping = [...running.keys()].filter((t) => !out.intros.some((i) => i.target_id === t))
    const asked = (await store.listOpenRequests(ctx.userId))[0]?.id ?? null // the request this scrape answers
    for (const t of scraping) textBackAfterScrape(store, ctx, t, running.get(t)!, asked)
    return (scraping.length ? { ...out, scraping } : out) as ToolOutput[K]
  }
  if (name === "search_people" && (deps.embedder || process.env.STANOS_SEARCH === "hybrid")) {
    try {
      const found = await Promise.race([searchPeople(ctx, input as ToolInput["search_people"], embedderFor(deps)), timeout(SEARCH_TIMEOUT_MS)])
      // Nothing close enough by meaning: the keyword search below may still have an exact match.
      if (found.people.length) return found as ToolOutput[K]
    } catch (error) {
      // The model is an optional dependency; without it, keyword search still works.
      console.warn(`[search] semantic search unavailable, using keywords: ${String(error).slice(0, 200)}`)
    }
  }
  if (name === "my_network" && (input as MyNetworkInput).about?.trim() && (deps.embedder || process.env.STANOS_SEARCH === "hybrid")) {
    try {
      return (await Promise.race([myNetworkByMeaning(ctx, input as MyNetworkInput, embedderFor(deps)), timeout(MEANING_TIMEOUT_MS)])) as unknown as ToolOutput[K]
    } catch (error) {
      console.warn(`[search] semantic my_network unavailable, using keywords: ${String(error).slice(0, 200)}`)
    }
  }
  if (name === "record_outcome") {
    return await recordOutcome(store, ctx, input as RecordOutcomeInput) as ToolOutput[K]
  }
  if (name === "load_event" && (deps.fetch || process.env.STANOS_EVENTS !== "stub")) {
    const { url, images } = input as ToolInput["load_event"] & { images?: string[] }
    if (url || images?.length) return (await loadEventTool(store, ctx, url ?? "", deps.fetch, images ?? [])) as unknown as ToolOutput[K]
  }
  if (name === "get_offerings") {
    // Only the user's own store: an invented offer must never reach an ask.
    const link = (await store.listAccounts(ctx.userId)).find((account) => account.provider === "stan" && account.status === "active")?.external_id
    const url = link ? storeUrl(link) : null
    const read = url ? await readStore(url, deps.fetch as unknown as typeof fetch | undefined) : null
    const offerings = read?.ok ? [...read.offerings].sort((a, b) => a.price_cents - b.price_cents) : []
    return { offerings } as ToolOutput[K]
  }
  return await callStub(name, ctx, input)
}

const firstName = (id: string | null) => network.people.find((p) => p.id === id)?.name?.split(/\s+/)[0] ?? null
const atHandle = (id: string) => {
  const h = network.handles.find((x) => x.person_id === id && x.platform === "instagram") ?? network.handles.find((x) => x.person_id === id)
  return h ? `@${h.handle}` : (firstName(id) ?? "them")
}

/** When a target's scrape finishes, rank again and text the user the best path (or that there's none). */
function textBackAfterScrape(store: LiveStore, ctx: ToolContext, target: string, done: Promise<number>, requestId: string | null): void {
  void done.then(async () => {
    const { intros } = await findPathsTool(store, ctx, [target])
    // The request that asked for this target, even if the user has moved on to a new ask since.
    // Intros need a request (#30); open one if there was none, rather than lose a path.
    const request = (requestId ? await store.findRequest(requestId) ?? undefined : undefined)
      ?? (intros.length ? await store.insertRequest({ userId: ctx.userId, text: `meet ${atHandle(target)}` }) : undefined)
    const top = intros.length ? await saveProposed(store, ctx.userId, request?.id ?? null, intros) : null
    const summary = top && intros[0]
      ? proposal({ user: "you", friend: firstName(intros[0].friend_id) ?? undefined, target: atHandle(target), reason: intros[0].reason, purpose: purposeOf(request?.goal as never), alternatives: intros.length - 1 })
      : `I checked who ${atHandle(target)} follows, and nobody in your network is connected to them yet.`
    await store.enqueueJob({ kind: "slow_tool", userId: ctx.userId, runAt: new Date().toISOString(), payload: { summary, intro_id: top?.id ?? null } })
  }).catch(() => undefined)
}

/**
 * The user already sent the message themselves. Stamp the intro so it closes
 * instead of staying open until the 3-day expiry.
 */
async function recordOutcome(store: LiveStore, ctx: ToolContext, input: RecordOutcomeInput): Promise<ToolOutput["record_outcome"]> {
  if (input.outcome !== "connected" && input.outcome !== "declined") return { ok: false }
  const intro = await store.findIntro(input.intro_id)
  if (!intro || intro.user_id !== ctx.userId) return { ok: false }
  if (intro.status !== input.outcome) await store.updateIntro(intro.id, { status: input.outcome })
  return { ok: true }
}

/**
 * "Who have I talked to about startups?" over the sender's own ties: exact matches first (as the
 * keyword tool finds them), then ties whose topics, label, bio, role or company mean the same
 * ("hackathon planning", "founder chat"). Only the sender's own threads: never another user's.
 */
export async function myNetworkByMeaning(ctx: ToolContext, input: MyNetworkInput, embedder: Embedder): Promise<{ people: Person[]; total: number }> {
  const about = input.about!.trim()
  const limit = Math.min(Math.max(Number.isFinite(Number(input.limit)) ? Number(input.limit) : 40, 1), 200)
  const exactAll = myNetwork(ctx, input, Number.MAX_SAFE_INTEGER)
  const exact = exactAll.people.slice(0, limit), exactTotal = exactAll.total
  const all = myNetwork(ctx, { ...input, about: undefined }, Number.MAX_SAFE_INTEGER).people
  // Each topic on its own, best match wins: "seed round" alone is close to "startups"; joined with
  // "pitch deck feedback. founder friend" it blurs (0.23 → 0.39 with MiniLM on the test ties).
  // Bios and "role at org" count too, at a higher cutoff (longer text sits nearer everything).
  // One-word labels and bare orgs ("family", "work", "Google") sit near everything ("music" vs
  // "family" 0.39), so they stay in the exact pass.
  const flat = all.flatMap((p) => tiePieces(p).map((x) => ({ id: p.id, ...x })))
  const [qv, ...vs] = flat.length ? await embedder.embed([about, ...flat.map((x) => x.text)]) : []
  const best = new Map<string, number>()
  flat.forEach((x, i) => {
    const score = cosine(qv, vs[i])
    if (score >= x.min) best.set(x.id, Math.max(best.get(x.id) ?? -1, score))
  })
  const byId = new Map(all.map((p) => [p.id, p]))
  const seen = new Set(exact.map((p) => p.id))
  const meaning = [...best].filter(([id]) => !seen.has(id)).sort((a, b) => b[1] - a[1]).slice(0, MEANING_MAX).map(([id]) => byId.get(id)!)
  const people = [...exact, ...meaning].slice(0, limit)
  return { people, total: exactTotal + meaning.length }
}
/** Cosine a tie's best topic needs to count as about the query (MiniLM: right answers 0.37–0.71 on the test ties). */
export const MEANING_MIN = 0.35
/** The same for a tie's bio or "role at org": higher, since a sentence of bio is near more queries. */
export const BIO_MIN = 0.45
/** At most this many meaning matches after the exact ones. */
export const MEANING_MAX = 15

/** The texts a tie is matched on by meaning, each with the cosine it needs. */
export function tiePieces(p: Pick<Person, "bio" | "role" | "org" | "tie">): Array<{ text: string; min: number }> {
  const out = (p.tie?.topics ?? []).filter((x) => x?.trim()).map((text) => ({ text: text.trim(), min: MEANING_MIN }))
  if (p.bio?.trim()) out.push({ text: p.bio.trim(), min: BIO_MIN })
  if (p.role?.trim()) out.push({ text: p.org?.trim() ? `${p.role.trim()} at ${p.org.trim()}` : p.role.trim(), min: BIO_MIN })
  return out
}
/** The first query embeds every topic of a big network; past this, answer with keywords instead. */
export const MEANING_TIMEOUT_MS = 3000

/** Niche search over people the user doesn't already know. */
async function searchPeople(ctx: ToolContext, input: ToolInput["search_people"], embedder: Embedder): Promise<ToolOutput["search_people"]> {
  const friends = new Set(connectionsFor(ctx.userId).map((c) => c.person_id))
  // Only people within reach (degree 2–3), or strangers with a public account: the rule in
  // lib/policy/reach.ts `searchable`, over one reach() for the whole search (as the stub does).
  // reach's self also covers a user only the store knows.
  const { map, self } = await reach(ctx.userId)
  const isPublic = publicPeople()
  const pool = network.people.filter((p) => !friends.has(p.id) && p.id !== self && (((map.get(p.id) ?? 0) >= 2) || (!map.has(p.id) && isPublic.has(p.id)))).map(toPerson)
  // Follower counts live on handles. The embedding filter still reads a single number.
  const searchable = pool.map((person) => {
    const counts = person.handles.map((handle) => handle.followers).filter((count): count is number => count != null)
    return { ...person, followers: counts.length ? Math.max(...counts) : null }
  })
  const hits = await semanticSearch(input.query, searchable, embedder, { k: 10, filters: input.filters, minScore: SEARCH_MIN })
  const byId = new Map(pool.map((p) => [p.id, p]))
  return { people: hits.map((h) => byId.get(h.id)!).filter(Boolean) }
}
/**
 * Hybrid score a search hit needs. At 0.3 the keyword boost let a bare first-name match ("Dave",
 * empty bio) in at 0.34; real matches start near 0.4 ("AI researchers" vs "Research Scientist,
 * Cohere" 0.396). With no hit, runTool falls back to keyword search.
 */
export const SEARCH_MIN = 0.35
/** Past this, search_people answers with keywords instead (cold model, first embed of a big network). */
export const SEARCH_TIMEOUT_MS = 3500

export type LiveEventOutput = ToolOutput["load_event"] & {
  /** The text the requester gets once the event is read (sent by the job runner). */
  summary: string
  /** Ranked paths to the people going; the top one is what the summary proposes. */
  intros: PathIntro[]
  needs_screenshot: boolean
}

function normalizeUrl(url: string): string {
  const u = url.trim()
  return /^https?:\/\//i.test(u) ? u : `https://${u}`
}

/** An event guest as a network person: matched by handle, or added with a stable id. */
function personFor(c: Contact): string | null {
  for (const h of c.handles) {
    const found = personByHandle(h.platform, h.handle)
    if (found) return found.id
  }
  const key = c.handles[0] ? `${c.handles[0].platform}:${c.handles[0].handle}` : c.name ? `name:${c.name}` : null
  if (!key) return null
  const id = personId(`event:${key}`)
  addPerson(
    { id, name: c.name, bio: c.role ?? null, city: null, followers: null, org: c.org ?? null, role: c.role ?? null, refreshed_at: new Date().toISOString() } as unknown as NetPerson,
    c.handles.map((h) => ({ platform: h.platform, handle: h.handle, person_id: id, url: null }) as unknown as NetHandle),
  )
  return id
}

export async function loadEventTool(store: LiveStore, ctx: ToolContext, url: string, fetchImpl?: Fetch, images: string[] = []): Promise<LiveEventOutput> {
  // Successful reads are cached for an hour: the same link from several people is one fetch.
  const page = url ? normalizeUrl(url) : ""
  let ev = page ? cacheGet<LoadedEvent>("event", page) : null
  if (!ev && page) {
    ev = await loadEvent(page, fetchImpl)
    if (ev.title) cacheSet("event", page, ev, HOUR)
  }
  // Guest-list screenshots (lib/ingest/vision.ts) add whoever the page doesn't show.
  let fromShots = 0
  if (images.length) {
    const shot = await guestsFromImages(images)
    const base: LoadedEvent = ev?.title ? ev : { site: null, title: ev?.title || "That event", start_at: null, place: null, hosts: [], guests: [], guest_count: null, needs_screenshot: false }
    const key = (c: { name: string | null; handles: { handle: string }[] }) => (c.handles[0]?.handle ?? c.name ?? "").toLowerCase()
    const have = new Set([...base.hosts, ...base.guests].map(key))
    const added = shot.filter((c) => key(c) && !have.has(key(c)))
    fromShots = added.length
    ev = { ...base, guests: [...base.guests, ...added], needs_screenshot: shot.length === 0 && base.needs_screenshot }
    if (page && ev.title) cacheSet("event", page, ev, HOUR)
    if (!shot.length && !base.hosts.length && !base.guests.length) {
      return { event_id: "", title: "", attendee_ids: [], intros: [], needs_screenshot: true,
        summary: "I couldn't read any names in that screenshot. Try one zoomed in on the guest list?" }
    }
  }
  if (!ev) ev = await loadEvent(page, fetchImpl)
  const eventId = `00000000-0000-4000-b000-${createHash("sha256").update(url || images.join(",")).digest("hex").slice(0, 12)}`
  if (!ev.title) {
    return { event_id: eventId, title: "", attendee_ids: [], intros: [], needs_screenshot: true,
      summary: "I couldn't read that event page. Send me a screenshot of the guest list and I'll check who you can meet." }
  }
  const ids = [...new Set([...ev.hosts, ...ev.guests].map(personFor).filter((id): id is string => Boolean(id)))]
  const self = network.users.find((u) => u.id === ctx.userId)?.person_id
  const friends = new Set(connectionsFor(ctx.userId).map((c) => c.person_id))
  const attendees = ids.filter((id) => id !== self)
  const known = attendees.filter((id) => friends.has(id))
  const strangers = attendees.filter((id) => !friends.has(id))
  const { intros } = strangers.length ? await findPathsTool(store, ctx, strangers) : { intros: [] as PathIntro[] }

  const name = (id: string | null) => network.people.find((p) => p.id === id)?.name?.split(/\s+/)[0] ?? null
  const handleOf = (id: string) => network.handles.find((h) => h.person_id === id && h.platform === "instagram")?.handle
  const lines: string[] = []
  const shown = ev.hosts.length + ev.guests.length
  // Some events hide the count (0 or missing); never say "3 of 0".
  const total = Math.max(ev.guest_count ?? 0, shown)
  lines.push(total > shown ? `${ev.title}: I can see ${shown} of ${total} people going.` : `${ev.title}: I can see ${shown} people going${fromShots ? ` (${fromShots} from your screenshot)` : ""}.`)
  if (known.length) {
    const names = known.map(name).filter(Boolean).slice(0, 3)
    if (names.length) lines.push(`You already know ${names.join(", ")}.`)
  }
  const top = intros[0]
  if (top) {
    const target = handleOf(top.target_id) ? `@${handleOf(top.target_id)}` : (name(top.target_id) ?? "them")
    lines.push(proposal({ user: "you", friend: name(top.friend_id) ?? undefined, target, reason: top.reason, purpose: "meeting up at the event", alternatives: intros.length - 1 }))
  } else if (ev.needs_screenshot && !fromShots) {
    lines.push("Nobody you can reach on the public list. Screenshot the full guest list and send it to me, and I'll check again.")
  } else {
    lines.push("Nobody on the list is connected to your network yet.")
  }
  return { event_id: eventId, title: ev.title, attendee_ids: attendees, intros, needs_screenshot: ev.needs_screenshot, summary: lines.join(" ") }
}
