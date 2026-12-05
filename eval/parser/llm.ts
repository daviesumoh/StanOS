// The model side of the parser eval: Claude via the Anthropic SDK.
// Credentials: `ant auth login`, or set ANTHROPIC_API_KEY. Every call is billed.
//
// Unlike parseRequest (which falls back to rules so production never stalls), the eval keeps
// every outcome separate: a valid model answer, an invalid one, a refusal, or a request error.
// Only valid answers are scored as model accuracy; the rest are counted and reported.

import Anthropic from '@anthropic-ai/sdk';
import type { Complete } from '../../lib/ranking/parse-request.ts';
import { Refusal } from './model-parse.ts';
export { classify, modelParser, Refusal } from './model-parse.ts';
export type { Outcome } from './model-parse.ts';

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

