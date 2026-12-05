// Summarise survey results: YES rate and clarity per item and wording, with a two-proportion
// z-test so a handful of answers isn't read as a winner.
//
// Usage: node eval/drafts/analyze.ts results.json   (paste from the survey's "Copy results")

import { readFileSync } from 'node:fs';

interface Answer { item: string; variant: 'A' | 'B'; yes: 'yes' | 'maybe' | 'no'; clear: 'yes' | 'no'; off: string }
interface Response { at: string; answers: Answer[] }

export function summarise(responses: Response[]) {
  const rows = new Map<string, { A: Answer[]; B: Answer[] }>();
  for (const r of responses) for (const a of r.answers) {
    const row = rows.get(a.item) ?? { A: [], B: [] };
    row[a.variant].push(a);
    rows.set(a.item, row);
  }
  return [...rows.entries()].map(([item, { A, B }]) => {
    const rate = (xs: Answer[]) => (xs.length ? xs.filter((x) => x.yes === 'yes').length / xs.length : 0);
    const clear = (xs: Answer[]) => (xs.length ? xs.filter((x) => x.clear === 'yes').length / xs.length : 0);
    const pa = rate(A), pb = rate(B), na = A.length, nb = B.length;
    const p = (pa * na + pb * nb) / (na + nb || 1);
    const se = Math.sqrt(p * (1 - p) * (1 / (na || 1) + 1 / (nb || 1)));
    const z = se ? (pb - pa) / se : 0;
    return {
      item, nA: na, nB: nb, yesA: pa, yesB: pb, clearA: clear(A), clearB: clear(B), z,
      verdict: na < 8 || nb < 8 ? 'too few answers' : Math.abs(z) >= 1.96 ? (z > 0 ? 'B wins' : 'A wins') : 'no clear difference',
      notes: [...A, ...B].filter((x) => x.off).map((x) => `${x.variant}: ${x.off}`),
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node eval/drafts/analyze.ts results.json'); process.exit(1); }
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  for (const r of summarise(JSON.parse(readFileSync(file, 'utf8')))) {
    console.log(`${r.item}: YES A ${pct(r.yesA)} (n=${r.nA}) vs B ${pct(r.yesB)} (n=${r.nB}); clear A ${pct(r.clearA)} B ${pct(r.clearB)}; ${r.verdict}`);
    for (const n of r.notes) console.log(`   "${n}"`);
  }
}
