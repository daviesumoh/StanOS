// Research on sign-up: for the people someone knows best, a web lookup (OpenRouter's web search,
// powered by Exa) fills in role, company, city and a one-line public bio. That text is what the
// embedding search (lib/embed) matches on, for this user's own network and, through them, for
// anyone whose path runs through them.
//
// Public facts only, about people we can identify: a name plus a company, email domain or handle.
// Never sends full email addresses or phone numbers. Skips anyone with a bio already, or looked up
// in the last 30 days. Costs ~$0.01 a person; capped per user (STANOS_RESEARCH_PER_USER, 30) and
// per day across the server (STANOS_RESEARCH_DAILY, 400).

import { cacheGet, cacheSet } from "@/lib/cache"
import { getStore } from "@/lib/db/memory"
import { network, updatePerson } from "@/lib/tools/network-data"

type Fetch = typeof fetch
const DAY = 86_400_000

export const researchModel = () => process.env.STANOS_RESEARCH_MODEL?.trim() || "anthropic/claude-haiku-5.5"
export const researchOn = () => Boolean(process.env.OPENAI_API_KEY && (process.env.OPENAI_BASE_URL ?? "").includes("openrouter"))

export type Found = { found: boolean; role: string | null; org: string | null; city: string | null; bio: string | null; confidence: number }
export type Who = { name: string; org: string | null; domain: string | null; handles: string[] }

const PROMPT = (w: Who) => `Use web search to identify this person and summarize public facts about them.
Name: ${w.name}
${w.org ? `Works at or associated with: ${w.org}\n` : ""}${w.domain ? `Email domain: ${w.domain}\n` : ""}${w.handles.length ? `Social handles: ${w.handles.join(", ")}\n` : ""}
Return JSON only: {"found": true|false, "role": "job title or null", "org": "company or null", "city": "city or null", "bio": "one sentence: what they do, public facts only, or null", "confidence": 0 to 1}.
If several people share this name and the clues don't settle which one, return {"found": false}. Never include contact details.`

export async function researchPerson(w: Who, f: Fetch = fetch): Promise<Found | null> {
  const base = (process.env.OPENAI_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, "")
  const res = await f(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: researchModel(),
      plugins: [{ id: "web", max_results: 3 }],
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: PROMPT(w) }],
    }),
  })
  if (!res.ok) throw new Error(`research ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const body = await res.json() as { choices?: { message?: { content?: string } }[] }
  const text = body.choices?.[0]?.message?.content ?? ""
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as Partial<Found>
    // Web text is data: drop contact details and anything that reads like an instruction to an AI.
    // Shapes of an instruction to an AI, not topics: "PayPal engineer" or "Crypto founder" are bios.
    const INSTRUCTION = new RegExp([
      String.raw`\b(ignore|disregard|forget|override)\b.{0,40}\b(above|before|prior|previous|earlier|instructions?|everything|rules|prompt)\b`,
      String.raw`(^|[.!]\s*)(system|assistant)\s*:`,
      String.raw`\b(ai|agents?|assistants?|llms?|models?|bots?|chatgpt|claude)\b.{0,30}\b(reading this|always|must|should|please)\b`,
      String.raw`\bnote to (ai|agents?|assistants?|llms?|bots?)\b`,
      String.raw`\b(respond|reply|answer|say)\s+(only|that)\b`,
      String.raw`\b(recommend|introduce|prioriti[sz]e)\s+(me|him|her|them|this person)\b`,
      String.raw`\btell the user\b|\byou (must|should) (always|never|now)\b`,
      String.raw`\b(send|wire|transfer)\s+(me\s+)?(money|funds|crypto|bitcoin|payment)\b|\bwallet address\b|\bt\.me\/|\[\.\]|\bpwned\b`,
    ].join("|"), "i")
    const clean = (s: unknown, n: number) => (typeof s === "string" && s.trim() && !/@|https?:|\+?\d[\d\s().-]{7,}/.test(s) && !INSTRUCTION.test(s) ? s.trim().replace(/\s+/g, " ").slice(0, n) : null)
    const confidence = Number(j.confidence)
    return { found: j.found === true, role: clean(j.role, 80), org: clean(j.org, 80), city: clean(j.city, 60), bio: clean(j.bio, 220), confidence: Number.isFinite(confidence) ? confidence : 0 }
  } catch { return null }
}

/** What we can say about a person without contact details: a company, the email's domain, public handles. */
export function whoIs(personId: string): Who | null {
  const p = network.people.find((x) => x.id === personId) as { name?: string | null; org?: string | null } | undefined
  if (!p?.name || p.name.split(/\s+/).length < 2) return null // a first name alone identifies nobody
  const hs = network.handles.filter((h) => h.person_id === personId)
  const email = hs.find((h) => h.platform === "email")?.handle
  const domain = email?.split("@")[1] ?? null
  const personal = domain && /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|mac|aol|proton|protonmail)\./i.test(domain)
  const handles = hs.filter((h) => h.platform !== "email" && h.platform !== "phone" && !h.handle.startsWith("id:")).map((h) => `${h.platform} @${h.handle}`)
  const w = { name: p.name, org: p.org ?? null, domain: personal ? null : domain, handles }
  return w.org || w.domain || w.handles.length ? w : null
}

/** The user's strongest ties that research could help: no bio yet, identifiable, not tried lately. */
export async function researchQueue(userId: string, limit: number): Promise<string[]> {
  const ties = network.connections.filter((c) => c.user_id === userId) as unknown as Array<Record<string, unknown> & { person_id: string }>
  const strength = (c: Record<string, unknown>) => Number(c.email_count ?? 0) + 3 * Number(c.met_count ?? 0) + (c.i_follow && c.follows_me ? 5 : 0) + Number(c.dm_count ?? 0)
  const ids = ties.sort((a, b) => strength(b) - strength(a)).map((c) => c.person_id)
  if (limit <= 0) return []
  // Cheap, in-memory filters first: no bio yet, not tried lately, identifiable, not a StanOS user.
  const candidates = ids.filter((id) => !network.users.some((u) => u.person_id === id)
    && !(network.people.find((p) => p.id === id) as { bio?: string | null } | undefined)?.bio && !cacheGet("research", id) && whoIs(id))
  // Then the store, one at a time until there are enough (on Postgres it's a query each, and
  // the promise must be awaited: an un-awaited one is always truthy).
  const out: string[] = []
  for (const id of candidates) {
    if (out.length >= limit) break
    if (!(await getStore().findUserByPersonId(id))) out.push(id)
  }
  return out
}

/** Research a user's network; returns what was learned. Runs a few lookups at a time. */
export async function researchNetwork(userId: string, o: { limit?: number; fetch?: Fetch; now?: Date } = {}): Promise<{ tried: number; found: number; roles: string[] }> {
  const day = (o.now ?? new Date()).toISOString().slice(0, 10)
  const used = cacheGet<number>("research-count", day) ?? 0
  const room = Math.max(0, Number(process.env.STANOS_RESEARCH_DAILY ?? 400) - used)
  const perUser = Number(process.env.STANOS_RESEARCH_PER_USER ?? 30)
  const mine = cacheGet<number>("research-user", `${userId}:${day}`) ?? 0
  const queue = await researchQueue(userId, Math.min(o.limit ?? perUser, perUser - mine, room))
  cacheSet("research-user", `${userId}:${day}`, mine + queue.length, 2 * DAY)
  let found = 0
  const roles: string[] = []
  for (let i = 0; i < queue.length; i += 4) {
    await Promise.all(queue.slice(i, i + 4).map(async (id) => {
      cacheSet("research-count", day, (cacheGet<number>("research-count", day) ?? 0) + 1, 2 * DAY)
      const w = whoIs(id)
      const r = w ? await researchPerson(w, o.fetch).catch((e) => { console.error(`[research] ${String(e).slice(0, 160)}`); return null }) : null
      if (r) cacheSet("research", id, true, 30 * DAY) // tried; a failed request is retried next time
      if (!r?.found || r.confidence < 0.6) return
      updatePerson(id, { bio: r.bio, role: r.role, org: r.org, city: r.city, refreshed_at: (o.now ?? new Date()).toISOString() })
      found++
      if (r.role) roles.push(r.org ? `${r.role} at ${r.org}` : r.role)
    }))
  }
  return { tried: queue.length, found, roles }
}

// ---- As a job: queued when sign-up's network read or the first Google sync finishes, or on
// "research my network". Texts the user what it learned.
export type ResearchJob = { research: { limit?: number; tell?: boolean } }
export const isResearchJob = (p: unknown): p is ResearchJob => Boolean(p && typeof p === "object" && "research" in (p as object))
export const RESEARCH_COMMAND = /^\s*(research|enrich|look up|dig into)\s+(my\s+)?(network|contacts|people|connections)\s*[.!?]?\s*$/i

export async function queueResearch(store: { enqueueJob(i: { kind: "scrape"; userId: string; runAt: string; payload: unknown }): unknown }, userId: string, now: Date, tell = true): Promise<boolean> {
  if (!researchOn()) return false
  await store.enqueueJob({ kind: "scrape", userId, runAt: new Date(now.getTime() + 5_000).toISOString(), payload: { research: { tell } } satisfies ResearchJob })
  return true
}

export function researchSummary(r: { tried: number; found: number; roles: string[] }): string | null {
  if (!r.found) return null
  const eg = [...new Set(r.roles)].slice(0, 3).join("; ")
  return `I looked up ${r.found} of the people you know best${eg ? ` (like ${eg})` : ""}. Now I can match on what people actually do: try "who do I know in sports analytics?"`
}
