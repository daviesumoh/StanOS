// Boot warm-up (opt-in, STANOS_EMBED_WARMUP=1): embed the whole network once, in the background, so the first search_people or
// my_network-by-meaning after a deploy answers from cached vectors instead of timing out into
// keyword search. Never blocks start-up; errors are logged and ignored.

import { personText } from "@/lib/embed/search.ts"
import { sharedEmbedder, type Embedder } from "@/lib/embed/embedder.ts"
import { tiePieces } from "@/lib/tools/live"
import { network } from "@/lib/tools/network-data"
import { toPerson } from "@/lib/tools/stubs"

// Small batches with a pause between them: each MiniLM batch holds the event loop, and the Linq
// webhook must still answer within its window while the warm-up runs.
const BATCH = 32
const PAUSE_MS = 50

/** Every text search embeds: each person as search_people sees them, and each tie's topic/bio pieces. */
export function warmTexts(): string[] {
  const texts = new Set<string>()
  for (const p of network.people) texts.add(personText(toPerson(p)))
  const people = new Map(network.people.map((p) => [p.id, p]))
  const tied = new Set<string>()
  for (const c of network.connections as Array<{ person_id: string; topics?: string[] }>) {
    for (const t of c.topics ?? []) if (t?.trim()) texts.add(t.trim())
    tied.add(c.person_id)
  }
  for (const id of tied) {
    const p = people.get(id)
    if (p) for (const x of tiePieces({ bio: p.bio, role: p.role, org: p.org })) texts.add(x.text)
  }
  return [...texts]
}

export async function warmEmbeddings(embedder: Embedder = sharedEmbedder()): Promise<number> {
  const texts = warmTexts()
  const started = Date.now()
  for (let i = 0; i < texts.length; i += BATCH) {
    await embedder.embed(texts.slice(i, i + BATCH))
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS)) // let requests in between batches
  }
  console.log(`[embed] warmed ${texts.length} texts in ${Math.round((Date.now() - started) / 1000)}s`)
  return texts.length
}

/** Opt-in (STANOS_EMBED_WARMUP=1): embedding the whole network takes minutes of CPU. */
export const warmupEnabled = (env: Record<string, string | undefined> = process.env) => env.STANOS_EMBED_WARMUP === "1"

/** Starts the warm-up without waiting for it, if enabled. */
export function startWarmup(): void {
  if (!warmupEnabled()) return
  setImmediate(() => { void warmEmbeddings().catch((error) => console.warn(`[embed] warm-up failed: ${String(error).slice(0, 200)}`)) })
}
