// recall@k and reciprocal rank for one ranked list of ids.

export function recallAt(ranked: string[], relevant: string[], k: number): number {
  if (relevant.length === 0) return 0
  const top = new Set(ranked.slice(0, k))
  return relevant.filter((r) => top.has(r)).length / Math.min(relevant.length, k)
}

export function reciprocalRank(ranked: string[], relevant: string[]): number {
  const i = ranked.findIndex((id) => relevant.includes(id))
  return i < 0 ? 0 : 1 / (i + 1)
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0
}
