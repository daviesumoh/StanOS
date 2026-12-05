// Metrics for ranking against human labels.
//
// For each target a person labels every candidate friend: "ask" (would ask them), "maybe",
// or "no". A variant ranks the candidates; paths scoring 0 count as "not suggested".

import type { EvalCandidate, Scorer } from './variants.ts';

export type Label = 'ask' | 'maybe' | 'no';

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
  ndcg3: number;
  ask_recall: number; // share of "ask" friends that get suggested at all (score > 0)
  no_in_top1: boolean; // top suggestion is someone they would NOT ask
}

function dcg(gains: number[], k: number) {
  return gains.slice(0, k).reduce((s, g, i) => s + (2 ** g - 1) / Math.log2(i + 2), 0);
}

export function evalTarget(t: LabelledTarget, score: Scorer, now: Date): TargetResult | null {
  const asks = t.candidates.filter((c) => c.label === 'ask');
  // A target nobody would ask through can't tell variants apart.
  if (!t.candidates.some((c) => c.label !== 'no')) return null;
  const scored = t.candidates
    .map((c) => ({ friend_id: c.friend_id, score: score(c, now), label: c.label }))
    .sort((a, b) => b.score - a.score || a.friend_id.localeCompare(b.friend_id));
  const suggested = scored.filter((s) => s.score > 0);
  const ideal = [...t.candidates].map((c) => GAIN[c.label]).sort((a, b) => b - a);
  const top = suggested[0];
  return {
    target_id: t.target_id,
    order: scored,
    top1_ask: top?.label === 'ask',
    top1_ok: top?.label === 'ask' || top?.label === 'maybe',
    ndcg3: dcg(ideal, 3) ? dcg(suggested.map((s) => GAIN[s.label]), 3) / dcg(ideal, 3) : 0,
    ask_recall: asks.length ? asks.filter((a) => suggested.some((s) => s.friend_id === a.friend_id)).length / asks.length : 1,
    no_in_top1: top?.label === 'no',
  };
}

export interface Summary {
  targets: number;
  top1_ask: number;
  top1_ok: number;
  ndcg3: number;
  ask_recall: number;
  no_in_top1: number;
}

export function summarise(results: TargetResult[]): Summary {
  const n = results.length || 1;
  const mean = (f: (r: TargetResult) => number) => results.reduce((s, r) => s + f(r), 0) / n;
  return {
    targets: results.length,
    top1_ask: mean((r) => +r.top1_ask),
    top1_ok: mean((r) => +r.top1_ok),
    ndcg3: mean((r) => r.ndcg3),
    ask_recall: mean((r) => r.ask_recall),
    no_in_top1: mean((r) => +r.no_in_top1),
  };
}
