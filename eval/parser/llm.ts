// The LLM side of parseRequest, for the eval: Claude via the Anthropic SDK.
// Credentials: `ant auth login`, or set ANTHROPIC_API_KEY. Every call is billed.

import Anthropic from '@anthropic-ai/sdk';
import { parseRequest } from '../../lib/ranking/parse-request.ts';
import type { Complete, Goal } from '../../lib/ranking/parse-request.ts';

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
    if (res.stop_reason === 'refusal') return '';
    return res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('');
  };
}

/** A parse function for score(): the LLM, with parseRequest's validation and rules fallback. */
export async function llmParser(model: string): Promise<(text: string) => Promise<Goal>> {
  const complete = claudeComplete(model);
  let fellBack = 0;
  const parse = async (text: string) => {
    const r = await parseRequest(text, complete);
    if (r.via === 'rules') fellBack++;
    return r.goal;
  };
  process.on('exit', () => { if (fellBack) console.log(`  (${fellBack} answers failed validation and fell back to rules)`); });
  return parse;
}
