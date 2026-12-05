// Compare ranking variants on labelled targets.
//
// Usage: node eval/ranking/run.ts <labels.json> [<labels2.json> ...]
// Several files (one per person) are pooled. Prints each variant's metrics and, for every
// variant, the paired difference from baseline with a bootstrap 90% interval, so a small
// labelled set doesn't get read as a real improvement.

import { readFileSync } from 'node:fs';
import { evalTarget, summarise } from './metrics.ts';
import type { LabelledTarget, TargetResult } from './metrics.ts';
import { VARIANTS } from './variants.ts';

export function runAll(targets: LabelledTarget[], now = new Date()) {
  const per: Record<string, TargetResult[]> = {};
  for (const [name, v] of Object.entries(VARIANTS)) {
    per[name] = targets.map((t) => evalTarget(t, v.score, now)).filter((r): r is TargetResult => r !== null);
  }
  return per;
}

/** Paired bootstrap: mean difference in NDCG@3 vs baseline, with a 90% interval. */
export function pairedDiff(a: TargetResult[], b: TargetResult[], iters = 2000, seed = 7) {
  const d = a.map((r, i) => r.ndcg3 - b[i].ndcg3);
  if (!d.length) return { mean: 0, lo: 0, hi: 0 };
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const means: number[] = [];
  for (let k = 0; k < iters; k++) {
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[Math.floor(rnd() * d.length)];
    means.push(sum / d.length);
  }
  means.sort((x, y) => x - y);
  return { mean: d.reduce((x, y) => x + y, 0) / d.length, lo: means[Math.floor(iters * 0.05)], hi: means[Math.floor(iters * 0.95)] };
}

const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(5);

export function report(targets: LabelledTarget[], now = new Date()): string {
  const per = runAll(targets, now);
  const lines = [
    `${per.baseline.length} labelled targets with at least one friend worth asking`,
    '',
    'variant           top1=ask  top1 ok  NDCG@3  ask recall  top1=no   ΔNDCG vs baseline (90% CI)',
  ];
  for (const [name, results] of Object.entries(per)) {
    const s = summarise(results);
    const d = name === 'baseline' ? null : pairedDiff(results, per.baseline);
    lines.push(
      `${name.padEnd(17)} ${pct(s.top1_ask)}    ${pct(s.top1_ok)}   ${s.ndcg3.toFixed(2).padStart(5)}   ${pct(s.ask_recall)}      ${pct(s.no_in_top1)}    ` +
        (d ? `${d.mean >= 0 ? '+' : ''}${d.mean.toFixed(3)} [${d.lo.toFixed(3)}, ${d.hi.toFixed(3)}]` : '—'),
    );
  }
  lines.push('', ...Object.entries(VARIANTS).map(([n, v]) => `${n}: ${v.about}`));
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('usage: node eval/ranking/run.ts <labels.json> [more.json ...]');
    process.exit(1);
  }
  const targets: LabelledTarget[] = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).targets ?? JSON.parse(readFileSync(f, 'utf8')));
  console.log(report(targets));
}
