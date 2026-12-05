// Score a parser against the labelled cases: per-field accuracy, clarifying-question precision
// and recall, and the list of failures.
//
// Usage:
//   node eval/parser/score.ts            rules parser only
//   node eval/parser/score.ts --llm      also a Claude model (needs credentials; billed)

import { parseRules } from '../../lib/ranking/parse-request.ts';
import type { Goal } from '../../lib/ranking/parse-request.ts';
import { CASES, HELD_OUT } from './cases.ts';
import type { Expect } from './cases.ts';

const lc = (s: unknown) => String(s ?? '').toLowerCase();

/** Field name -> did the goal get it right? Only fields the case lists are checked. */
export function checkFields(g: Goal, e: Expect): Record<string, boolean> {
  const r: Record<string, boolean> = {};
  const c = g.criteria ?? {};
  const named = g.named ?? [];
  if (e.kind !== undefined) r.kind = g.kind === e.kind;
  if (e.city !== undefined) r.city = lc(c.city) === lc(e.city);
  if (e.niche !== undefined) r.niche = (c.niche ?? []).map(lc).includes(lc(e.niche));
  if (e.min !== undefined) r.min = c.min_followers === e.min;
  if (e.max !== undefined) r.max = c.max_followers === e.max;
  if (e.platform !== undefined) r.platform = c.platform === e.platform || named.some((n) => n.platform === e.platform);
  if (e.event_url !== undefined) r.event_url = lc(g.event_url).replace(/^https?:\/\//, '') === lc(e.event_url).replace(/^https?:\/\//, '');
  if (e.handle !== undefined) {
    const want = Array.isArray(e.handle) ? e.handle : [e.handle];
    r.handle = want.every((h) => named.some((n) => lc(n.handle) === lc(h)));
  }
  if (e.targets !== undefined) {
    // The goal holds one criteria object, so it represents at most one city + niche target.
    const one = (t: { city?: string; niche?: string }) =>
      (t.city === undefined || lc(c.city) === lc(t.city)) && (t.niche === undefined || (c.niche ?? []).map(lc).includes(lc(t.niche)));
    r.targets = e.targets.length <= 1 ? e.targets.every(one) : false;
  }
  if (e.org !== undefined) r.org = named.some((n) => lc(n.org) === lc(e.org));
  if (e.role !== undefined) r.role = named.some((n) => lc(n.role).includes(lc(e.role)));
  if (e.name !== undefined) r.name = named.some((n) => lc(n.name) === lc(e.name));
  if (e.offer !== undefined) r.offer = lc(g.offering_hint).includes(lc(e.offer));
  r.clarify = !!g.needs_clarification === (e.clarify ?? false);
  return r;
}

export interface Score {
  cases: number;
  /** Cases not scored because the parser gave no answer (e.g. a model error or refusal). */
  skipped: number;
  fully_right: number;
  fields: Record<string, { right: number; total: number }>;
  clarify: { tp: number; fp: number; fn: number };
  failures: { text: string; wrong: string[]; got: Goal }[];
}

/** `parse` may return null for "no answer"; those cases are counted as skipped, not scored. */
export async function score(parse: (t: string) => Goal | null | Promise<Goal | null>, cases = CASES): Promise<Score> {
  const s: Score = { cases: 0, skipped: 0, fully_right: 0, fields: {}, clarify: { tp: 0, fp: 0, fn: 0 }, failures: [] };
  for (const [text, e] of cases) {
    const g = await parse(text);
    if (!g) { s.skipped++; continue; }
    s.cases++;
    const r = checkFields(g, e);
    const wrong = Object.entries(r).filter(([, ok]) => !ok).map(([k]) => k);
    for (const [k, ok] of Object.entries(r)) {
      const f = (s.fields[k] ??= { right: 0, total: 0 });
      f.total++;
      if (ok) f.right++;
    }
    const asked = !!g.needs_clarification;
    const should = e.clarify ?? false;
    if (asked && should) s.clarify.tp++;
    else if (asked && !should) s.clarify.fp++;
    else if (!asked && should) s.clarify.fn++;
    if (wrong.length) s.failures.push({ text, wrong, got: g });
    else s.fully_right++;
  }
  return s;
}

export function format(name: string, s: Score): string {
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '—');
  const lines = [`${name}: ${s.fully_right}/${s.cases} cases fully right (${pct(s.fully_right, s.cases)})${s.skipped ? `, ${s.skipped} not scored (no answer)` : ''}`];
  for (const [k, f] of Object.entries(s.fields).sort()) lines.push(`  ${k.padEnd(10)} ${pct(f.right, f.total).padStart(4)}  (${f.right}/${f.total})`);
  const { tp, fp, fn } = s.clarify;
  lines.push(`  clarifying question: precision ${pct(tp, tp + fp)}, recall ${pct(tp, tp + fn)}`);
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rules = await score(parseRules);
  console.log(format('rules (tuned set)', rules));
  const held = await score(parseRules, HELD_OUT);
  console.log('\n' + format('rules (held out)', held));
  for (const f of held.failures) console.log(`  ✗ ${f.text}  [${f.wrong.join(', ')}]`);
  if (process.argv.includes('--verbose')) for (const f of rules.failures) console.log(`\n  ✗ ${f.text}\n    wrong: ${f.wrong.join(', ')}\n    got: ${JSON.stringify({ ...f.got, purpose: undefined })}`);
  if (process.argv.includes('--llm')) {
    const { claudeComplete, modelParser } = await import('./llm.ts');
    const i = process.argv.indexOf('--model');
    const model = i > 0 && process.argv[i + 1] ? process.argv[i + 1] : 'claude-opus-5-5';
    const all = [...CASES, ...HELD_OUT];
    const t0 = Date.now();
    const m = modelParser(claudeComplete(model));
    // Scored only on the model's own valid answers; errors, refusals and invalid output are
    // counted separately and never replaced with rules-parser output.
    const llm = await score(m.parse, all);
    const o = m.outcomes;
    console.log('\n' + format(`model ${model} (valid answers only)`, llm));
    console.log(`  outcomes: ${o.valid} valid, ${o.invalid} invalid, ${o.refusal} refused, ${o.error} errors (coverage ${Math.round((100 * o.valid) / all.length)}%)`);
    console.log(`  ${((Date.now() - t0) / all.length / 1000).toFixed(1)}s per request`);
    for (const e of m.errors.slice(0, 5)) console.log(`  error: ${e}`);
    for (const f of llm.failures) console.log(`  ✗ ${f.text}  [${f.wrong.join(', ')}]`);
  }
}
