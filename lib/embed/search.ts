// Semantic people search: "beauty influencer" finds "Toronto makeup creator" although they share
// no word. Hybrid = cosine similarity plus a boost for query words that appear literally, so an
// exact niche or handle match still wins.

import type { Embedder } from "./embedder.ts"
import { cosine, words } from "./embedder.ts"

export interface SearchablePerson {
  id: string
  name?: string | null
  bio?: string | null
  role?: string | null
  org?: string | null
  city?: string | null
  followers?: number | null
  handles?: Array<{ platform: string; handle: string }>
  /** Recent post titles or captions (RSS, scrapes), newest first. */
  posts?: string[]
}

export interface SearchFilters {
  city?: string
  followers_min?: number
  followers_max?: number
  platform?: string
}

export interface Hit { id: string; score: number; semantic: number; keyword: number }

/** The text a person is embedded as. Name and handles are kept short; bio and posts carry meaning. */
export function personText(p: SearchablePerson): string {
  return [
    p.name,
    p.role,
    p.org,
    p.city,
    p.bio,
    ...(p.posts ?? []).slice(0, 5),
    (p.handles ?? []).map((h) => `${h.platform} @${h.handle}`).join(" "),
  ].filter(Boolean).join(". ")
}

export function passes(p: SearchablePerson, f: SearchFilters = {}): boolean {
  if (f.city && p.city?.toLowerCase() !== f.city.toLowerCase()) return false
  if (f.followers_min != null && (p.followers ?? 0) < f.followers_min) return false
  if (f.followers_max != null && (p.followers ?? 0) > f.followers_max) return false
  if (f.platform && !(p.handles ?? []).some((h) => h.platform === f.platform)) return false
  return true
}

/**
 * Share of query words found in the person's text. Prefixes match ("tutorial" hits "tutorials"),
 * and a word of 5+ letters also matches inside a longer one ("waterloo" in "@uwaterloo"); shorter
 * ones don't, or "cs" would match "physics".
 */
export function keywordScore(query: string, p: SearchablePerson): number {
  const q = words(query)
  if (q.length === 0) return 0
  const t = words(personText(p))
  const found = (w: string) => t.some((x) => x.startsWith(w) || (w.startsWith(x) && x.length >= 4) || (w.length >= 5 && x.includes(w)))
  return q.filter(found).length / q.length
}

/** Today's stub behaviour: every query word must appear. */
export function keywordSearch(query: string, people: SearchablePerson[], opts: { k?: number; filters?: SearchFilters } = {}): Hit[] {
  return people
    .filter((p) => passes(p, opts.filters))
    .map((p) => ({ id: p.id, keyword: keywordScore(query, p), semantic: 0, score: 0 }))
    .filter((h) => h.keyword === 1)
    .map((h) => ({ ...h, score: 1 }))
    .slice(0, opts.k ?? 10)
}

export const KEYWORD_WEIGHT = 0.3

export async function semanticSearch(
  query: string,
  people: SearchablePerson[],
  embedder: Embedder,
  opts: { k?: number; filters?: SearchFilters; keywordWeight?: number; minScore?: number } = {},
): Promise<Hit[]> {
  const pool = people.filter((p) => passes(p, opts.filters))
  if (pool.length === 0) return []
  const [qv, ...pv] = await embedder.embed([query, ...pool.map(personText)])
  const w = opts.keywordWeight ?? KEYWORD_WEIGHT
  return pool
    .map((p, i) => {
      const semantic = cosine(qv, pv[i])
      const keyword = keywordScore(query, p)
      return { id: p.id, semantic, keyword, score: semantic + w * keyword }
    })
    .filter((h) => h.score >= (opts.minScore ?? -Infinity))
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.k ?? 10)
}
