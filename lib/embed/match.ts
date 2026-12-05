// Fuzzy matching that feeds a human or a later check, never an automatic write.
//
// matchName: an OCR'd or typed name ("Priya S.", "PRIYA SHAH") → the known people it could be.
// mergeCandidates: two merged people who might be one (similar names and similar bios). The
// importer only merges on shared handles, emails or phones (lib/ingest/merge.ts); these pairs
// are shown for confirmation.

import type { Embedder } from "./embedder.ts"
import { cosine } from "./embedder.ts"
import { personText, type SearchablePerson } from "./search.ts"

export function normName(s: string | null | undefined): string {
  return (s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim()
}

function trigrams(s: string): Set<string> {
  const t = `  ${s} `
  const out = new Set<string>()
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3))
  return out
}

/** 0..1: trigram overlap, with initials honoured ("priya s" fits "priya shah"). */
export function nameSimilarity(a: string, b: string): number {
  const x = normName(a), y = normName(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const xs = x.split(" "), ys = y.split(" ")
  // First names equal and the shorter's other words are initials of the longer's.
  if (xs[0] === ys[0] && xs.length > 1 && ys.length > 1) {
    const [s, l] = xs.length <= ys.length ? [xs, ys] : [ys, xs]
    if (s.slice(1).every((w, i) => l[i + 1] && (l[i + 1] === w || (w.length === 1 && l[i + 1].startsWith(w))))) return 0.9
  }
  const A = trigrams(x), B = trigrams(y)
  let inter = 0
  for (const g of A) if (B.has(g)) inter++
  return inter / (A.size + B.size - inter)
}

export interface NameMatch { id: string; name: string; score: number }

export function matchName(name: string, people: Array<{ id: string; name: string | null; handles?: Array<{ handle: string }> }>, min = 0.5): NameMatch[] {
  const h = name.trim().replace(/^@/, "").toLowerCase()
  return people
    .map((p) => {
      const byHandle = (p.handles ?? []).some((x) => x.handle.toLowerCase() === h) ? 1 : 0
      return { id: p.id, name: p.name ?? "", score: Math.max(byHandle, nameSimilarity(name, p.name ?? "")) }
    })
    .filter((m) => m.score >= min)
    .sort((a, b) => b.score - a.score)
}

export interface MergeCandidate { a: string; b: string; name: number; text: number }

/** Pairs worth asking about: names at least `minName` alike and profiles at least `minText` alike. */
export async function mergeCandidates(
  people: SearchablePerson[],
  embedder: Embedder,
  opts: { minName?: number; minText?: number } = {},
): Promise<MergeCandidate[]> {
  const minName = opts.minName ?? 0.5, minText = opts.minText ?? 0.6
  const pairs: Array<[number, number, number]> = []
  for (let i = 0; i < people.length; i++)
    for (let j = i + 1; j < people.length; j++) {
      const n = nameSimilarity(people[i].name ?? "", people[j].name ?? "")
      if (n >= minName) pairs.push([i, j, n])
    }
  if (pairs.length === 0) return []
  const idx = [...new Set(pairs.flatMap(([i, j]) => [i, j]))]
  const vecs = new Map(idx.map((i, k) => [i, k]))
  const v = await embedder.embed(idx.map((i) => personText({ ...people[i], name: null })))
  return pairs
    .map(([i, j, n]) => ({ a: people[i].id, b: people[j].id, name: n, text: cosine(v[vecs.get(i)!], v[vecs.get(j)!]) }))
    .filter((c) => c.text >= minText)
    .sort((x, y) => y.name + y.text - (x.name + x.text))
}
