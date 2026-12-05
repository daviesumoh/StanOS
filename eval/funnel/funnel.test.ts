import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { loadQueries } from './queries.ts';
import { auc, crossValidate, docScore, logistic, pointTables } from './fit.ts';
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
  await d.exec(`insert into chats values ('c1','group',null,'i1','${at(6)}'), ('c2','group',null,'i2','${at(30)}');`);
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

test('fit recovers a known effect from simulated outcomes', () => {
  // Truth: friend→target matters a lot, user→friend barely, yes rate as in the doc.
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const rows: Row[] = [];
  for (let i = 0; i < 1500; i++) {
    const uf = 1 + Math.floor(rnd() * 4), ft = 1 + Math.floor(rnd() * 4), yr = 0.25 + rnd() * 0.6;
    const p = 1 / (1 + Math.exp(-(-3 + 0.9 * ft + 0.05 * uf + 1.5 * Math.log(yr) + 1)));
    rows.push({ user_friend: uf, friend_target: ft, availability: 1, yes_rate: yr, connected: rnd() < p ? 1 : 0 });
  }
  const t = pointTables(logistic(rows));
  assert.ok(t.friend_target[4] > t.friend_target[3] && t.friend_target[3] > t.friend_target[2] && t.friend_target[2] > t.friend_target[1], JSON.stringify(t));
  const ufSpread = Math.max(...Object.values(t.user_friend)) - Math.min(...Object.values(t.user_friend));
  const ftSpread = Math.max(...Object.values(t.friend_target)) - Math.min(...Object.values(t.friend_target));
  assert.ok(ftSpread > ufSpread * 2, 'friend→target should dominate');
  assert.ok(t.yes_rate_exponent > 0.5);
  const cv = crossValidate(rows);
  assert.ok(cv.fitted_auc > cv.doc_auc, `fitted ${cv.fitted_auc} vs doc ${cv.doc_auc}`);
});

test('auc basics', () => {
  assert.equal(auc([0.9, 0.8, 0.1], [1, 1, 0]), 1);
  assert.equal(auc([0.1, 0.9], [1, 0]), 0);
  assert.equal(auc([0.5, 0.5], [1, 0]), 0.5);
  assert.equal(docScore({ user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5, connected: 1 }), 4.5);
});
