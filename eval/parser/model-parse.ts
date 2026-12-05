// Classifying model answers for the parser eval. No SDK import, so tests run without
// `npm install` in eval/parser; the Claude client lives in llm.ts.

import { PARSE_PROMPT, validateGoal } from '../../lib/ranking/parse-request.ts';
import type { Complete, Goal } from '../../lib/ranking/parse-request.ts';

export type Outcome = 'valid' | 'invalid' | 'refusal' | 'error';

export class Refusal extends Error {}

/** One model call, classified. */
export async function classify(complete: Complete, text: string): Promise<{ outcome: Outcome; goal: Goal | null; error?: string }> {
  let raw: string;
  try {
    raw = await complete(PARSE_PROMPT, text);
  } catch (e) {
    if (e instanceof Refusal) return { outcome: 'refusal', goal: null };
    return { outcome: 'error', goal: null, error: e instanceof Error ? e.message : String(e) };
  }
  try {
    const goal = validateGoal(JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)));
    return goal ? { outcome: 'valid', goal } : { outcome: 'invalid', goal: null };
  } catch {
    return { outcome: 'invalid', goal: null };
  }
}

/** A parse function for score() that returns null for anything but a valid model answer. */
export function modelParser(complete: Complete) {
  const outcomes: Record<Outcome, number> = { valid: 0, invalid: 0, refusal: 0, error: 0 };
  const errors: string[] = [];
  const parse = async (text: string): Promise<Goal | null> => {
    const r = await classify(complete, text);
    outcomes[r.outcome]++;
    if (r.error) errors.push(r.error);
    return r.goal;
  };
  return { parse, outcomes, errors };
}
