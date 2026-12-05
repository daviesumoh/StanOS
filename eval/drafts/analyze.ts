// Summarise survey results: YES rate and clarity per item and wording.
//
// The verdict uses Fisher's exact test (two-sided) on YES vs not-YES, which is valid for the
// small samples a hackathon survey gets, unlike a normal-approximation z-test. The survey has 4
// items, so a winner needs p < 0.05 / 4 (Bonferroni), and under 8 answers per side it doesn't
// try at all.
//
// Usage: node eval/drafts/analyze.ts results.json   (paste from the survey's "Copy results")

import { readFileSync } from 'node:fs';

interface Answer { item: string; variant: 'A' | 'B'; yes: 'yes' | 'maybe' | 'no'; clear: 'yes' | 'no'; off: string }
interface Response { at: string; answers: Answer[] }

export const ITEM_COUNT = 4;
export const ALPHA = 0.05 / ITEM_COUNT;
export const MIN_PER_SIDE = 8;

function logFactorial(n: number): number {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}

/**
 * Two-sided Fisher's exact test for a 2x2 table [[a, b], [c, d]]: sums the probabilities of
 * every table with the same margins that is no more likely than the observed one.
 */
export function fisherExact(a: number, b: number, c: number, d: number): number {
  const r1 = a + b, r2 = c + d, c1 = a + c, n = a + b + c + d;
  const logP = (x: number) =>
    logFactorial(r1) + logFactorial(r2) + logFactorial(c1) + logFactorial(n - c1) -
    (logFactorial(x) + logFactorial(r1 - x) + logFactorial(c1 - x) + logFactorial(r2 - c1 + x) + logFactorial(n));
  const observed = logP(a);
  let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) {
    const lp = logP(x);
    if (lp <= observed + 1e-9) p += Math.exp(lp);
  }
  return Math.min(1, p);
}

export function summarise(responses: Response[]) {
  const rows = new Map<string, { A: Answer[]; B: Answer[] }>();
  for (const r of responses) for (const a of r.answers) {
    const row = rows.get(a.item) ?? { A: [], B: [] };
    row[a.variant].push(a);
    rows.set(a.item, row);
  }
  return [...rows.entries()].map(([item, { A, B }]) => {
    const yes = (xs: Answer[]) => xs.filter((x) => x.yes === 'yes').length;
    const rate = (xs: Answer[]) => (xs.length ? yes(xs) / xs.length : 0);
    const clear = (xs: Answer[]) => (xs.length ? xs.filter((x) => x.clear === 'yes').length / xs.length : 0);
    const na = A.length, nb = B.length, pa = rate(A), pb = rate(B);
    const p = fisherExact(yes(A), na - yes(A), yes(B), nb - yes(B));
    const verdict =
      na < MIN_PER_SIDE || nb < MIN_PER_SIDE ? 'too few answers'
      : p < ALPHA ? (pb > pa ? 'B wins' : 'A wins')
      : 'no clear difference';
    return {
      item, nA: na, nB: nb, yesA: pa, yesB: pb, clearA: clear(A), clearB: clear(B), p, verdict,
      notes: [...A, ...B].filter((x) => x.off).map((x) => `${x.variant}: ${x.off}`),
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node eval/drafts/analyze.ts results.json'); process.exit(1); }
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  console.log(`Fisher's exact test, two-sided; a winner needs p < ${ALPHA} (0.05 across ${ITEM_COUNT} items).`);
  for (const r of summarise(JSON.parse(readFileSync(file, 'utf8')))) {
    console.log(`${r.item}: YES A ${pct(r.yesA)} (n=${r.nA}) vs B ${pct(r.yesB)} (n=${r.nB}); clear A ${pct(r.clearA)} B ${pct(r.clearB)}; p=${r.p.toFixed(3)}; ${r.verdict}`);
    for (const n of r.notes) console.log(`   "${n}"`);
  }
}
