import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRules } from '../../lib/ranking/parse-request.ts';
import { CASES, HELD_OUT } from './cases.ts';
import { checkFields, score } from './score.ts';

test('the 60 tuned cases stay fully right (regression guard)', async () => {
  const s = await score(parseRules);
  assert.equal(s.cases, 60);
  assert.deepEqual(s.failures.map((f) => f.text), []);
});

test('held-out set is separate and scored, not asserted', async () => {
  assert.equal(HELD_OUT.length, 15);
  assert.ok(!HELD_OUT.some(([t]) => CASES.some(([c]) => c === t)));
  const s = await score(parseRules, HELD_OUT);
  assert.equal(s.cases, 15);
});

test('checkFields only checks listed fields', () => {
  const r = checkFields({ kind: 'collab', purpose: 'x', criteria: { city: 'Toronto' } }, { kind: 'collab', city: 'toronto' });
  assert.deepEqual(r, { kind: true, city: true });
  assert.deepEqual(checkFields({ kind: 'intro', purpose: 'x' }, { clarify: true }), { clarify: false });
});
