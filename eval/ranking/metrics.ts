// Metrics for ranking against human labels.
//
// For each target a person labels every candidate friend: "ask" (would ask them), "maybe",
// or "no". A variant ranks the candidates; paths scoring 0 count as "not suggested".
//
// Ordering matches production (lib/ranking/rank.ts rankPaths): scores rounded to three
// decimals, then the more recent DM, then the friend's yes count, then friend id. So the
// baseline variant picks exactly the friend production would.

import type { EvalCandidate, Scorer } from './variants.ts';

export type Label = 'ask' | 'maybe' | 'no';
export const LABELS: readonly Label[] = ['ask', 'maybe', 'no'];

export interface LabelledTarget {
  target_id: string;
  target_name: string;
  candidates: (EvalCandidate & { label: Label })[];
}

const GAIN: Record<Label, number> = { ask: 2, maybe: 1, no: 0 };

export interface TargetResult {
  target_id: string;
  order: { friend_id: string; score: number; label: Label }[];
  top1_ask: boolean; // top suggestion is one the person would ask
  top1_ok: boolean; // top suggestion is "ask" or "maybe"
  no_in_top1: boolean; // top suggestion is someone they would NOT ask
  /** null when every candidate is "no": there is no good order to compare against. */
  ndcg3: number | null;
  /** null when no candidate is labelled "ask": recall is undefined, not perfect. */
  ask_recall: number | null;
}

function dcg(gains: number[], k: number) {
  return gains.slice(0, k).reduce((s, g, i) => s + (2 ** g - 1) / Math.log2(i + 2), 0);
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Production ordering (rank.ts): rounded score, recent DM, yes count, friend id. */
export function productionOrder<T extends { friend_id: string; score: number; c: EvalCandidate }>(xs: T[]): T[] {
  const lastDm = (c: EvalCandidate) => (c.user_friend.last_dm_at ? Date.parse(c.user_friend.last_dm_at) : 0);
  return [...xs].sort(
    (a, b) =>
      b.score - a.score ||
      lastDm(b.c) - lastDm(a.c) ||
      b.c.history.yes_count - a.c.history.yes_count ||
      a.friend_id.localeCompare(b.friend_id),
  );
}

export function evalTarget(t: LabelledTarget, score: Scorer, now: Date): TargetResult | null {
  if (!t.candidates.length) return null;
  const asks = t.candidates.filter((c) => c.label === 'ask');
  const scored = productionOrder(t.candidates.map((c) => ({ friend_id: c.friend_id, score: round3(score(c, now)), label: c.label, c })));
  const suggested = scored.filter((s) => s.score > 0);
  const ideal = t.candidates.map((c) => GAIN[c.label]).sort((a, b) => b - a);
  const idealDcg = dcg(ideal, 3);
  const top = suggested[0];
  return {
    target_id: t.target_id,
    order: scored.map(({ friend_id, score: s, label }) => ({ friend_id, score: s, label })),
    top1_ask: top?.label === 'ask',
    top1_ok: top?.label === 'ask' || top?.label === 'maybe',
    no_in_top1: top?.label === 'no',
    ndcg3: idealDcg ? dcg(suggested.map((s) => GAIN[s.label]), 3) / idealDcg : null,
    ask_recall: asks.length ? asks.filter((a) => suggested.some((s) => s.friend_id === a.friend_id)).length / asks.length : null,
  };
}

export interface Summary {
  targets: number;
  top1_ask: number;
  top1_ok: number;
  no_in_top1: number;
  /** Averaged only over targets where it's defined; null if none are. */
  ndcg3: number | null;
  ndcg3_targets: number;
  ask_recall: number | null;
  ask_recall_targets: number;
}

export function summarise(results: TargetResult[]): Summary {
  const n = results.length || 1;
  const mean = (f: (r: TargetResult) => number) => results.reduce((s, r) => s + f(r), 0) / n;
  const meanDefined = (f: (r: TargetResult) => number | null) => {
    const xs = results.map(f).filter((x): x is number => x !== null);
    return { value: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null, n: xs.length };
  };
  const nd = meanDefined((r) => r.ndcg3);
  const rc = meanDefined((r) => r.ask_recall);
  return {
    targets: results.length,
    top1_ask: mean((r) => +r.top1_ask),
    top1_ok: mean((r) => +r.top1_ok),
    no_in_top1: mean((r) => +r.no_in_top1),
    ndcg3: nd.value,
    ndcg3_targets: nd.n,
    ask_recall: rc.value,
    ask_recall_targets: rc.n,
  };
}

/**
 * Reject label files that would silently skew results: every candidate needs a valid label,
 * and files from label.html must say they're complete and match their candidate count.
 */
export function validateLabelFile(json: unknown, name = 'labels'): LabelledTarget[] {
  const fail = (why: string): never => { throw new Error(`${name}: ${why}`); };
  if (!json || typeof json !== 'object') fail('not a JSON object');
  const file = json as { complete?: unknown; candidate_count?: unknown; targets?: unknown };
  if (file.complete !== true) fail('not complete: label every candidate in label.html before downloading');
  if (!Array.isArray(file.targets) || !file.targets.length) fail('no targets');
  const targets = file.targets as LabelledTarget[];
  let count = 0;
  for (const t of targets) {
    if (!t || typeof t.target_id !== 'string' || !Array.isArray(t.candidates)) fail('a target is missing target_id or candidates');
    for (const c of t.candidates) {
      count++;
      if (!c || typeof c.friend_id !== 'string') fail(`a candidate of ${t.target_id} has no friend_id`);
      if (!LABELS.includes(c.label)) fail(`${t.target_id} / ${c.friend_id} has no valid label (got ${JSON.stringify(c.label)})`);
    }
  }
  if (typeof file.candidate_count !== 'number' || file.candidate_count !== count) {
    fail(`candidate_count ${JSON.stringify(file.candidate_count)} does not match the ${count} labelled candidates`);
  }
  return targets;
}
