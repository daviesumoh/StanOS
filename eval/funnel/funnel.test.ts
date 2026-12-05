import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { loadQueries } from './queries.ts';
import { auc, checkRows, crossValidate, docScore, logistic, permutation, pointTables, tableScore } from './fit.ts';
import type { Row } from './fit.ts';

const Q = loadQueries();
const SINCE = '2026-12-01T00:00:00Z';
const at = (h: number) => new Date(Date.parse('2026-12-05T00:00:00Z') + h * 3_600_000).toISOString();

async function db() {
  const d = new PGlite();
  await d.exec(readFileSync(fileURLToPath(new URL('./test-schema.sql', import.meta.url)), 'utf8'));
  await d.exec(`
    insert into people values ('me','Luke'),('priya','Priya'),('sam','Sam'),('omar','Omar'),('jess','Jess'),('lena','Lena');
    insert into users values ('u1','me','${at(-100)}');
    insert into requests values ('r1','u1','collab',null,'open','${at(0)}');`);
  // 10 intros through the funnel, plus one from before :since that must not count.
  const rows: [string, string | null, string, string, Record<string, string | null>, object][] = [
    ['i1', 'priya', 'jess', 'connected', { user_yes_at: at(1), friend_asked_at: at(1), friend_answer: 'yes', target_asked_at: at(3), target_answer: 'yes' }, { user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5 }],
    ['i2', 'sam', 'jess', 'connected', { user_yes_at: at(1), friend_asked_at: at(2), friend_answer: 'yes', target_asked_at: at(5), target_answer: 'yes' }, { user_friend: 3, friend_target: 2, availability: 1, yes_rate: 0.5 }],
    ['i3', 'omar', 'jess', 'declined', { user_yes_at: at(1), friend_asked_at: at(2), friend_answer: 'no' }, { user_friend: 1, friend_target: 1, availability: 1, yes_rate: 0.5 }],
    ['i4', 'priya', 'lena', 'declined', { user_yes_at: at(1), friend_asked_at: at(2), friend_answer: 'yes', target_asked_at: at(4), target_answer: 'no' }, { user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5 }],
    ['i5', 'sam', 'lena', 'expired', { user_yes_at: at(1), friend_asked_at: at(2) }, { user_friend: 3, friend_target: 1, availability: 1, yes_rate: 0.5 }],
    ['i6', 'omar', 'lena', 'asking_friend', { user_yes_at: at(1), friend_asked_at: at(2) }, { user_friend: 1, friend_target: 2, availability: 1, yes_rate: 0.5 }],
    ['i7', 'priya', 'sam', 'approved', { user_yes_at: at(1) }, { user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5 }],
    ['i8', 'omar', 'sam', 'proposed', {}, { user_friend: 1, friend_target: 1, availability: 1, yes_rate: 0.5 }],
    ['i9', 'sam', 'omar', 'skipped', {}, { user_friend: 3, friend_target: 2, availability: 1, yes_rate: 0.5 }],
    ['i10', null, 'lena', 'expired', { user_yes_at: at(1), target_asked_at: at(2) }, { user_friend: 1, friend_target: 1, availability: 1, yes_rate: 0.5 }],
  ];
  for (const [id, friend, target, status, t, signals] of rows) {
    await d.query(
      `insert into intros (id, request_id, user_id, friend_id, target_id, status, user_yes_at, friend_asked_at, friend_answer, target_asked_at, target_answer, signals, link_code, created_at)
       values ($1,'r1','u1',$2,$3,$4,$5,$6,$7,$8,$9,$10,$1,$11)`,
      [id, friend, target, status, t.user_yes_at ?? null, t.friend_asked_at ?? null, t.friend_answer ?? null, t.target_asked_at ?? null, t.target_answer ?? null, JSON.stringify(signals), at(0.5)],
    );
  }
  await d.query(`insert into intros (id, request_id, user_id, friend_id, target_id, status, created_at) values ('old','r1','u1','priya','jess','connected','2026-11-01T00:00:00Z')`);
  await d.exec(`insert into chats values ('c1','group',null,'${at(6)}'), ('c2','group',null,'${at(30)}');`);
  await d.exec(`update intros set chat_id = 'c1' where id = 'i1'; update intros set chat_id = 'c2' where id = 'i2';`);
  return d;
}

test('funnel counts each step and the rates between them', async () => {
  const d = await db();
  const [f] = (await d.query<Record<string, unknown>>(Q.funnel, [SINCE])).rows;
  const n = (k: string) => Number(f[k]);
  assert.equal(n('proposed'), 10);
  assert.equal(n('user_yes'), 8);
  assert.equal(n('friend_asked'), 6);
  assert.equal(n('friend_answered'), 4);
  assert.equal(n('friend_yes'), 3);
  assert.equal(n('target_asked'), 4);
  assert.equal(n('target_yes'), 2);
  assert.equal(n('connected'), 2);
  assert.equal(n('expired'), 2);
  assert.equal(n('accept_rate'), 0.8);
  assert.equal(n('friend_yes_rate'), 0.75);
  assert.equal(n('target_yes_rate'), 0.667, '2 yes of 3 answered');
  assert.equal(n('connect_rate'), 0.25);
  assert.equal(n('expire_rate'), Math.round((2 / 7) * 1000) / 1000, 'friend asks + direct target asks');
});

test('time to connect, outcome by tier, and training rows', async () => {
  const d = await db();
  const [t] = (await d.query<Record<string, unknown>>(Q.time_to_connect, [SINCE])).rows;
  assert.equal(Number(t.connected), 2);
  assert.equal(Number(t.median_hours), 18);
  const tiers = (await d.query<Record<string, unknown>>(Q.by_tier, [SINCE])).rows.map((r) => [Number(r.friend_target_points), Number(r.resolved), Number(r.connected)]);
  assert.deepEqual(tiers, [[3, 2, 1], [2, 1, 1], [1, 2, 0]]);
  const rows = (await d.query<Record<string, unknown>>(Q.outcomes, [SINCE])).rows;
  assert.equal(rows.length, 5, 'resolved friend paths only');
  assert.deepEqual(rows.find((r) => r.id === 'i1'), { id: 'i1', user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5, connected: 1 });
});

function simulate(n: number, seed = 3): Row[] {
  // Truth: friend→target matters a lot, user→friend barely, yes rate and availability as in the doc.
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const uf = 1 + Math.floor(rnd() * 4), ft = 1 + Math.floor(rnd() * 4), yr = 0.25 + rnd() * 0.6;
    const av = rnd() < 0.3 ? 0.5 : 1;
    const p = 1 / (1 + Math.exp(-(-3 + 0.9 * ft + 0.05 * uf + 1.5 * Math.log(yr) + 1.2 * Math.log(av) + 1)));
    rows.push({ user_friend: uf, friend_target: ft, availability: av, yes_rate: yr, connected: rnd() < p ? 1 : 0 });
  }
  return rows;
}

test('fit recovers a known effect, including availability', () => {
  const rows = simulate(1500);
  const t = pointTables(logistic(rows));
  assert.ok(t.friend_target[4] > t.friend_target[3] && t.friend_target[3] > t.friend_target[2] && t.friend_target[2] > t.friend_target[1], JSON.stringify(t));
  const ufSpread = Math.max(...Object.values(t.user_friend)) - Math.min(...Object.values(t.user_friend));
  const ftSpread = Math.max(...Object.values(t.friend_target)) - Math.min(...Object.values(t.friend_target));
  assert.ok(ftSpread > ufSpread * 2, 'friend→target should dominate');
  assert.ok(t.yes_rate_exponent > 0.5);
  assert.ok(t.availability_exponent > 0.5, `availability exponent ${t.availability_exponent}`);
  assert.ok(Object.values(t.friend_target).every((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9), 'rounded to 0.1');
  const cv = crossValidate(rows);
  assert.equal(cv.folds_used, 5);
  assert.ok(cv.fitted_auc > cv.doc_auc, `fitted ${cv.fitted_auc} vs doc ${cv.doc_auc}`);
});

test("CV scores held-out rows with each fold's rounded table, not model probabilities", () => {
  const rows = simulate(400, 9);
  const cv = crossValidate(rows);
  const perm = permutation(rows.length, 11);
  for (const f of cv.folds) {
    const held = perm.filter((_, i) => i % 5 === f.fold);
    const lab = held.map((i) => rows[i].connected);
    assert.equal(f.fitted_auc, auc(held.map((i) => tableScore(f.tables, rows[i])), lab));
    assert.equal(f.doc_auc, auc(held.map((i) => docScore(rows[i])), lab));
  }
  const total = cv.folds.reduce((s, f) => s + f.pairs, 0);
  assert.ok(Math.abs(cv.doc_auc - cv.folds.reduce((s, f) => s + f.doc_auc * f.pairs, 0) / total) < 1e-12, 'weighted by pairs');
});

test('folds without both outcomes are skipped', () => {
  const rows = simulate(60, 5).map((r, i) => ({ ...r, connected: (i === 0 ? 1 : 0) as 0 | 1 }));
  const cv = crossValidate(rows);
  assert.equal(cv.folds_used, 1);
  assert.ok(Number.isFinite(cv.doc_auc));
});

test('availability 0 is rejected: an open ask never reaches an outcome', () => {
  assert.throws(() => checkRows([{ user_friend: 3, friend_target: 3, availability: 0, yes_rate: 0.5, connected: 0 }]), /availability 0/);
  assert.throws(() => crossValidate([{ user_friend: 3, friend_target: 3, availability: 0, yes_rate: 0.5, connected: 1 }]));
});

test('seeded Fisher–Yates gives a valid, reproducible permutation', () => {
  const p = permutation(1000, 11);
  assert.deepEqual([...p].sort((a, b) => a - b), Array.from({ length: 1000 }, (_, i) => i));
  assert.deepEqual(p, permutation(1000, 11));
  assert.notDeepEqual(p, permutation(1000, 12));
});

test('rank-based AUC equals the pairwise definition, ties counting half', () => {
  const pairwise = (sc: number[], lb: number[]) => {
    let w = 0, pos = 0, neg = 0;
    for (let i = 0; i < sc.length; i++) for (let j = 0; j < sc.length; j++) if (lb[i] === 1 && lb[j] === 0) w += sc[i] > sc[j] ? 1 : sc[i] === sc[j] ? 0.5 : 0;
    for (const l of lb) l ? pos++ : neg++;
    return w / (pos * neg);
  };
  let s = 17;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let trial = 0; trial < 20; trial++) {
    const sc = Array.from({ length: 200 }, () => Math.round(rnd() * 10) / 2); // many ties
    const lb = sc.map(() => (rnd() < 0.4 ? 1 : 0));
    assert.ok(Math.abs(auc(sc, lb) - pairwise(sc, lb)) < 1e-12);
  }
});

test('auc basics', () => {
  assert.equal(auc([0.9, 0.8, 0.1], [1, 1, 0]), 1);
  assert.equal(auc([0.1, 0.9], [1, 0]), 0);
  assert.equal(auc([0.5, 0.5], [1, 0]), 0.5);
  assert.ok(Number.isNaN(auc([0.5, 0.4], [1, 1])));
  assert.equal(docScore({ user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5, connected: 1 }), 4.5);
});
