// Keyword vs embedding vs hybrid people search on the seed network.
//
//   node eval/search/run.ts            # local MiniLM model (downloads ~23 MB once)
//   node eval/search/run.ts --hash     # offline hashing embedder (exact words only)

import seed from "../../fixtures/network.json" with { type: "json" }
import { cached, hashEmbedder, localEmbedder, type Embedder } from "../../lib/embed/embedder.ts"
import { keywordSearch, semanticSearch, type SearchablePerson } from "../../lib/embed/search.ts"
import { CASES } from "./cases.ts"
import { mean, recallAt, reciprocalRank } from "./metrics.ts"

export function seedPeople(): SearchablePerson[] {
  return seed.people.map((p) => ({
    id: p.id.slice(-3),
    name: p.name,
    bio: p.bio,
    role: p.role,
    org: p.org,
    city: p.city,
    followers: p.followers,
    handles: seed.handles.filter((h) => h.person_id === p.id).map((h) => ({ platform: h.platform, handle: h.handle })),
  }))
}

export interface Row { method: string; recall5: number; mrr: number; zeroHit: number }

export async function evaluate(embedder: Embedder): Promise<{ rows: Row[]; perQuery: Record<string, Record<string, number>> }> {
  const people = seedPeople()
  const perQuery: Record<string, Record<string, number>> = {}
  const scores: Record<string, { r: number[]; rr: number[] }> = { keyword: { r: [], rr: [] }, embedding: { r: [], rr: [] }, hybrid: { r: [], rr: [] } }
  for (const c of CASES) {
    const ranked = {
      keyword: keywordSearch(c.query, people, { k: 5 }).map((h) => h.id),
      embedding: (await semanticSearch(c.query, people, embedder, { k: 5, keywordWeight: 0 })).map((h) => h.id),
      hybrid: (await semanticSearch(c.query, people, embedder, { k: 5 })).map((h) => h.id),
    }
    perQuery[c.query] = {}
    for (const [m, ids] of Object.entries(ranked)) {
      const r = recallAt(ids, c.relevant, 5)
      scores[m].r.push(r)
      scores[m].rr.push(reciprocalRank(ids, c.relevant))
      perQuery[c.query][m] = r
    }
  }
  const rows = Object.entries(scores).map(([method, s]) => ({
    method,
    recall5: mean(s.r),
    mrr: mean(s.rr),
    zeroHit: s.r.filter((x) => x === 0).length,
  }))
  return { rows, perQuery }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const embedder = cached(process.argv.includes("--hash") ? hashEmbedder() : localEmbedder())
  const { rows, perQuery } = await evaluate(embedder)
  console.log(`model: ${embedder.model}, ${CASES.length} queries, ${seedPeople().length} people\n`)
  console.table(rows.map((r) => ({ ...r, recall5: r.recall5.toFixed(3), mrr: r.mrr.toFixed(3) })))
  console.table(Object.fromEntries(Object.entries(perQuery).map(([q, m]) => [q, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.toFixed(2)]))])))
}
