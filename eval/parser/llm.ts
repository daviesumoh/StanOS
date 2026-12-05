// The model side of the parser eval: Claude via the Anthropic SDK.
// Credentials: `ant auth login`, or set ANTHROPIC_API_KEY. Every call is billed.
//
// Unlike parseRequest (which falls back to rules so production never stalls), the eval keeps
// every outcome separate: a valid model answer, an invalid one, a refusal, or a request error.
// Only valid answers are scored as model accuracy; the rest are counted and reported.

import Anthropic from '@anthropic-ai/sdk';
import { PARSE_PROMPT, validateGoal } from '../../lib/ranking/parse-request.ts';
import type { Complete, Goal } from '../../lib/ranking/parse-request.ts';

export type Outcome = 'valid' | 'invalid' | 'refusal' | 'error';

export class Refusal extends Error {}

export function claudeComplete(model: string, client = new Anthropic()): Complete {
  return async (system, user) => {
    const res = await client.beta.messages.create({
      model,
      max_tokens: 4000,
      system,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: user }],
    });
    if (res.stop_reason === 'refusal') throw new Refusal('model refused');
    return res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('');
  };
}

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
export function modelParser(model: string, complete: Complete = claudeComplete(model)) {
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
