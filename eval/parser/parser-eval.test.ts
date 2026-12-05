import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRules } from '../../lib/ranking/parse-request.ts';
import type { Goal } from '../../lib/ranking/parse-request.ts';
import { CASES, HELD_OUT, KNOWN_GAPS } from './cases.ts';
import { checkFields, score } from './score.ts';
import { classify, modelParser, Refusal } from './model-parse.ts';

test('the tuned cases stay fully right, apart from documented gaps (regression guard)', async () => {
  const s = await score(parseRules);
  assert.equal(s.cases, 60);
  assert.deepEqual(s.failures.map((f) => f.text).sort(), [...KNOWN_GAPS].sort());
});

test('held-out set is separate and scored, not asserted', async () => {
  assert.equal(HELD_OUT.length, 15);
  assert.ok(!HELD_OUT.some(([t]) => CASES.some(([c]) => c === t)));
  const s = await score(parseRules, HELD_OUT);
  assert.equal(s.cases, 15);
});

test('checkFields checks listed fields, and always the clarifying question', () => {
  const r = checkFields({ kind: 'collab', purpose: 'x', criteria: { city: 'Toronto' } }, { kind: 'collab', city: 'toronto' });
  assert.deepEqual(r, { kind: true, city: true, clarify: true });
  assert.deepEqual(checkFields({ kind: 'intro', purpose: 'x' }, { clarify: true }), { clarify: false });
});

test('multi-target cases need every target', () => {
  const both = { kind: 'collab' as const, purpose: 'x', named: [{ handle: 'noahcooks' }, { handle: 'mia.eats' }] };
  const one = { kind: 'collab' as const, purpose: 'x', named: [{ handle: 'noahcooks' }] };
  assert.equal(checkFields(both, { handle: ['noahcooks', 'mia.eats'] }).handle, true);
  assert.equal(checkFields(one, { handle: ['noahcooks', 'mia.eats'] }).handle, false);
  const g: Goal = { kind: 'intro', purpose: 'x', criteria: { city: 'New York', niche: ['fashion'] } };
  assert.equal(checkFields(g, { targets: [{ city: 'New York', niche: 'fashion' }, { city: 'Los Angeles', niche: 'photography' }] }).targets, false);
});

test('an unnecessary clarifying question counts as a false positive', async () => {
  const asker = (): Goal => ({ kind: 'intro', purpose: 'x', needs_clarification: 'Who?' });
  const s = await score(asker, [['collab with a toronto makeup creator', { niche: 'makeup' }], ['help', { clarify: true }]]);
  assert.deepEqual(s.clarify, { tp: 1, fp: 1, fn: 0 });
});

test('model outcomes are kept apart and only valid answers are scored', async () => {
  const replies: Record<string, () => Promise<string>> = {
    ok: async () => '{"kind":"collab","purpose":"collab","criteria":{"city":"Toronto","niche":["makeup"]}}',
    bad: async () => '{"kind":"party","purpose":""}',
    no: async () => { throw new Refusal('refused'); },
    err: async () => { throw new Error('timeout'); },
  };
  const complete = async (_s: string, user: string) => replies[user]();
  assert.equal((await classify(complete, 'ok')).outcome, 'valid');
  assert.equal((await classify(complete, 'bad')).outcome, 'invalid');
  assert.equal((await classify(complete, 'no')).outcome, 'refusal');
  assert.equal((await classify(complete, 'err')).outcome, 'error');
  const m = modelParser(complete);
  const s = await score(m.parse, [['ok', { city: 'Toronto' }], ['bad', { city: 'Toronto' }], ['no', {}], ['err', {}]]);
  assert.equal(s.cases, 1);
  assert.equal(s.skipped, 3);
  assert.deepEqual(m.outcomes, { valid: 1, invalid: 1, refusal: 1, error: 1 });
  assert.deepEqual(m.errors, ['timeout']);
});
